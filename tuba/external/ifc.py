"""tuba.external.ifc — IFC (Industry Foundation Classes) Importer & Exporter.

Leverages IfcOpenShell to exchange piping geometry, structural support frames,
and enrich elements with FEA stress analysis Property Sets.
"""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np

from tuba.external.ifc_placements import (
    create_local_placement,
    frame_from_local_placement,
    placement_for_target,
    product_local_points,
)
from tuba.placements import PlacementAssignment

if TYPE_CHECKING:
    from tuba.analysis.fea_results import FEAResults
    from tuba.analysis.results import ResultState
    from tuba.clash.types import ClashResult
    from tuba.model import TubaModel

try:
    import ifcopenshell
    import ifcopenshell.guid
    import ifcopenshell.util.representation
except ImportError:
    _HAS_IFCOPENSHELL = False
else:
    from tuba.external.ifc_mapping import IfcGuidRegistry, ifc_property
    from tuba.external.ifc_pipes import OPERATING_BODY_IDENTIFIER, export_pipe_products

    _HAS_IFCOPENSHELL = True


def _require_ifcopenshell():
    if not _HAS_IFCOPENSHELL:
        raise ImportError(
            "ifcopenshell is required for IFC integration. "
            "Install it via: pip install 'tuba[ifc]'"
        )


class IfcExporter:
    """Exports Tuba piping networks, structural frames, and supports to IFC4."""

    OPERATING_STATE_PSET = "Pset_TubaOperatingState"

    def __init__(self) -> None:
        _require_ifcopenshell()

    def export_model(
        self,
        model: TubaModel,
        file_path: str | Path,
        results: FEAResults | None = None,
        result_state: ResultState | None = None,
        operating_clash_results: list[ClashResult] | None = None,
    ) -> None:
        """Create a new IFC4 file containing the piping model, supports, structural frames, and stress results."""
        ifc_file = ifcopenshell.file(schema="IFC4")

        # 1. Setup Project, Site, Building structure
        project = ifc_file.create_entity("IfcProject", GlobalId=ifcopenshell.guid.new(), Name=model.project_name)
        origin = ifc_file.create_entity("IfcCartesianPoint", Coordinates=(0.0, 0.0, 0.0))
        world = ifc_file.create_entity("IfcAxis2Placement3D", Location=origin)
        context = ifc_file.create_entity("IfcGeometricRepresentationContext", ContextIdentifier="Model",
                                         ContextType="Model", CoordinateSpaceDimension=3,
                                         Precision=1e-6, WorldCoordinateSystem=world)
        project.RepresentationContexts = [context]
        metre = ifc_file.create_entity("IfcSIUnit", UnitType="LENGTHUNIT", Name="METRE")
        project.UnitsInContext = ifc_file.create_entity("IfcUnitAssignment", Units=[metre])
        site = ifc_file.create_entity("IfcSite", GlobalId=ifcopenshell.guid.new(), Name="Tuba Site")
        building = ifc_file.create_entity("IfcBuilding", GlobalId=ifcopenshell.guid.new(), Name="Tuba Plant Section")
        storey = ifc_file.create_entity("IfcBuildingStorey", GlobalId=ifcopenshell.guid.new(), Name="Ground Floor Level")

        # Spatial Containment Relations
        ifc_file.create_entity("IfcRelAggregates", GlobalId=ifcopenshell.guid.new(), RelatingObject=project, RelatedObjects=[site])
        ifc_file.create_entity("IfcRelAggregates", GlobalId=ifcopenshell.guid.new(), RelatingObject=site, RelatedObjects=[building])
        ifc_file.create_entity("IfcRelAggregates", GlobalId=ifcopenshell.guid.new(), RelatingObject=building, RelatedObjects=[storey])

        # Store product objects created
        created_elements: dict[str, ifcopenshell.entity_instance] = {}
        registry = IfcGuidRegistry()
        created_elements.update(
            export_pipe_products(ifc_file, model, storey, context, registry, result_state)
        )

        # Default 2D position for profiles
        origin_2d = ifc_file.create_entity("IfcCartesianPoint", Coordinates=[0.0, 0.0])
        position_2d = ifc_file.create_entity("IfcAxis2Placement2D", Location=origin_2d)

        # 2. Export elements (pipes, bends, beams, etc.)
        for elem in model.elements:
            if elem.type in ("pipe_straight", "pipe_bend"):
                continue

            p1 = model.nodes[elem.n1].coords
            p2 = model.nodes[elem.n2].coords

            # Determine IFC entity class
            if elem.type == "beam":
                # Classify by verticality. Z is up in Tuba: up_axis "Z" is
                # what the reporting model and every scene declare.
                v = p2 - p1
                L = np.linalg.norm(v)
                is_vertical = L > 1e-6 and abs(v[2]) / L > 0.8
                elem_type = "IfcColumn" if is_vertical else "IfcBeam"
            else:
                elem_type = "IfcPipeSegment"

            # Create the IFC object
            ifc_elem = ifc_file.create_entity(
                elem_type,
                GlobalId=ifcopenshell.guid.new(),
                Name=elem.id,
                Description=f"Material: {elem.material}, Section: {elem.section}"
            )
            frame = placement_for_target(model, f"element:{elem.id}")
            if frame is not None:
                ifc_elem.ObjectPlacement = create_local_placement(ifc_file, frame)
            world_p1, world_p2 = p1, p2
            p1, p2 = product_local_points((p1, p2), frame)
            created_elements[elem.id] = ifc_elem

            # Spatial containment relation (contained in storey)
            ifc_file.create_entity(
                "IfcRelContainedInSpatialStructure",
                GlobalId=ifcopenshell.guid.new(),
                RelatingStructure=storey,
                RelatedElements=[ifc_elem]
            )

            # 3. Create representation geometry
            try:
                sec = model.sections.get(elem.section)
                if sec is None:
                    raise ValueError(f"Element {elem.id!r} references undefined section {elem.section!r}.")
                solid = None
                operating_solid = None
                rep_type = "SweptSolid"

                # For beams, bars, cables, use IfcExtrudedAreaSolid
                if elem.type in ("beam", "bar", "cable") and sec:
                    placement, L = _extrusion_placement(ifc_file, p1, p2)
                    extruded_dir = ifc_file.create_entity("IfcDirection", DirectionRatios=[0.0, 0.0, 1.0])

                    profile = None
                    # Dynamic profile definition matching Tuba section type
                    from tuba.model import (
                        BarSection,
                        CableSection,
                        IBeamSection,
                        RectangularSection,
                    )
                    if isinstance(sec, IBeamSection):
                        from tuba.geometry.profiles import profile_for_section

                        dimensions = profile_for_section(sec).dimensions
                        h, b, tw, tf = (float(dimensions[key]) for key in ("H", "B", "Tw", "Tf"))
                        r = sec.properties.get("R", 0.0)
                        profile = ifc_file.create_entity(
                            "IfcIShapeProfileDef",
                            ProfileType="AREA",
                            ProfileName=sec.name,
                            Position=position_2d,
                            OverallWidth=float(b),
                            OverallDepth=float(h),
                            WebThickness=float(tw),
                            FlangeThickness=float(tf),
                            FilletRadius=float(r)
                        )
                    elif isinstance(sec, RectangularSection):
                        xdim = sec.height_z
                        ydim = sec.height_y
                        thickness = max(sec.thickness_y, sec.thickness_z)
                        if thickness > 0.0:
                            profile = ifc_file.create_entity(
                                "IfcRectangleHollowProfileDef",
                                ProfileType="AREA",
                                ProfileName=sec.name,
                                Position=position_2d,
                                XDim=float(xdim),
                                YDim=float(ydim),
                                WallThickness=float(thickness)
                            )
                        else:
                            profile = ifc_file.create_entity(
                                "IfcRectangleProfileDef",
                                ProfileType="AREA",
                                ProfileName=sec.name,
                                Position=position_2d,
                                XDim=float(xdim),
                                YDim=float(ydim)
                            )
                    elif isinstance(sec, BarSection):
                        od = sec.OD
                        wt = sec.WT
                        if wt > 0.0:
                            profile = ifc_file.create_entity(
                                "IfcCircleHollowProfileDef",
                                ProfileType="AREA",
                                ProfileName=sec.name,
                                Position=position_2d,
                                Radius=float(od / 2.0),
                                WallThickness=float(wt)
                            )
                        else:
                            profile = ifc_file.create_entity(
                                "IfcCircleProfileDef",
                                ProfileType="AREA",
                                ProfileName=sec.name,
                                Position=position_2d,
                                Radius=float(od / 2.0)
                            )
                    elif isinstance(sec, CableSection):
                        profile = ifc_file.create_entity(
                            "IfcCircleProfileDef",
                            ProfileType="AREA",
                            ProfileName=sec.name,
                            Position=position_2d,
                            Radius=float(sec.radius)
                        )

                    if profile is not None:
                        solid = ifc_file.create_entity(
                            "IfcExtrudedAreaSolid",
                            SweptArea=profile,
                            Position=placement,
                            ExtrudedDirection=extruded_dir,
                            Depth=float(L)
                        )
                        rep_type = "SweptSolid"
                        # Same profile, re-placed on the operating endpoints.
                        operating_ends = _operating_ends(elem, result_state, world_p1, world_p2)
                        if operating_ends is not None:
                            operating_ends = product_local_points(operating_ends, frame)
                            hot_placement, hot_length = _extrusion_placement(ifc_file, *operating_ends)
                            operating_solid = ifc_file.create_entity(
                                "IfcExtrudedAreaSolid",
                                SweptArea=profile,
                                Position=hot_placement,
                                ExtrudedDirection=extruded_dir,
                                Depth=float(hot_length),
                            )

                # For pipe-like sections, create an IfcSweptDiskSolid from explicit section data.
                if solid is None and sec:
                    if not hasattr(sec, "OD"):
                        raise ValueError(
                            f"Element {elem.id!r} section {elem.section!r} cannot be exported as a swept disk."
                        )
                    radius = sec.OD / 2.0
                    inner_radius = (sec.OD - 2.0 * sec.WT) / 2.0 if hasattr(sec, "WT") else 0.0

                    pt1 = ifc_file.create_entity("IfcCartesianPoint", Coordinates=p1.tolist())
                    pt2 = ifc_file.create_entity("IfcCartesianPoint", Coordinates=p2.tolist())
                    line = ifc_file.create_entity("IfcPolyline", Points=[pt1, pt2])

                    solid = ifc_file.create_entity(
                        "IfcSweptDiskSolid",
                        Directrix=line,
                        Radius=radius,
                        InnerRadius=inner_radius
                    )
                    rep_type = "SweptSolid"
                    operating_ends = _operating_ends(elem, result_state, world_p1, world_p2)
                    if operating_ends is not None:
                        operating_ends = product_local_points(operating_ends, frame)
                        operating_solid = ifc_file.create_entity(
                            "IfcSweptDiskSolid",
                            Directrix=_polyline(ifc_file, operating_ends),
                            Radius=radius,
                            InnerRadius=inner_radius,
                        )

                if solid is not None:
                    # Shape representation
                    rep = ifc_file.create_entity(
                        "IfcShapeRepresentation",
                        ContextOfItems=context,
                        RepresentationIdentifier="Body",
                        RepresentationType=rep_type,
                        Items=[solid]
                    )
                    representations = [rep]
                    if operating_solid is not None:
                        representations.append(
                            ifc_file.create_entity(
                                "IfcShapeRepresentation",
                                ContextOfItems=context,
                                RepresentationIdentifier=OPERATING_BODY_IDENTIFIER,
                                RepresentationType=rep_type,
                                Items=[operating_solid],
                            )
                        )
                    product_rep = ifc_file.create_entity(
                        "IfcProductDefinitionShape", Representations=representations
                    )
                    ifc_elem.Representation = product_rep
            except Exception as exc:
                raise RuntimeError(f"Failed to create IFC representation for element {elem.id!r}.") from exc

        # 4. Export supports as mechanical fasteners
        for i, sup in enumerate(model.supports):
            if sup.node not in model.nodes:
                continue
            coords = model.nodes[sup.node].coords

            ifc_sup = ifc_file.create_entity(
                "IfcMechanicalFastener",
                GlobalId=ifcopenshell.guid.new(),
                Name=f"Support_{sup.node}_{i}",
                Description=f"Type: {sup.type}"
            )
            support_ref = f"support:{sup.id}" if sup.id is not None else None
            frame = placement_for_target(model, support_ref) if support_ref is not None else None
            if frame is not None:
                ifc_sup.ObjectPlacement = create_local_placement(ifc_file, frame)
            coords = product_local_points((coords,), frame)[0]

            # Contained in storey
            ifc_file.create_entity(
                "IfcRelContainedInSpatialStructure",
                GlobalId=ifcopenshell.guid.new(),
                RelatingStructure=storey,
                RelatedElements=[ifc_sup]
            )

            # Simple box geometry representation
            try:
                pt = ifc_file.create_entity("IfcCartesianPoint", Coordinates=coords.tolist())
                box = ifc_file.create_entity("IfcBoundingBox", Corner=pt, XDim=0.2, YDim=0.2, ZDim=0.2)
                rep = ifc_file.create_entity(
                    "IfcShapeRepresentation",
                    ContextOfItems=context,
                    RepresentationIdentifier="Box",
                    RepresentationType="BoundingBox",
                    Items=[box]
                )
                product_rep = ifc_file.create_entity("IfcProductDefinitionShape", Representations=[rep])
                ifc_sup.Representation = product_rep
            except Exception:
                pass

            friction_coeff = getattr(sup, "friction_coefficient", 0.0)
            support_props = [
                ifc_file.create_entity("IfcPropertySingleValue", Name="SupportType", NominalValue=ifc_file.create_entity("IfcLabel", sup.type)),
                ifc_file.create_entity("IfcPropertySingleValue", Name="FrictionCoefficient", NominalValue=ifc_file.create_entity("IfcReal", float(friction_coeff))),
            ]
            support_pset = ifc_file.create_entity("IfcPropertySet", GlobalId=ifcopenshell.guid.new(),
                                                  Name="Pset_TubaSupport", HasProperties=support_props)
            ifc_file.create_entity("IfcRelDefinesByProperties", GlobalId=ifcopenshell.guid.new(),
                                   RelatedObjects=[ifc_sup], RelatingPropertyDefinition=support_pset)

            node_res = results.node_results.get(sup.node) if results is not None else None
            reaction = node_res.reaction_force if node_res is not None else None
            if reaction is None:
                continue
            r_forc = reaction[:3]
            r_moment = reaction[3:]
            props = [
                ifc_file.create_entity("IfcPropertySingleValue", Name="VerticalReaction_N", NominalValue=ifc_file.create_entity("IfcReal", float(r_forc[2]))),
                ifc_file.create_entity("IfcPropertySingleValue", Name="LateralReaction_N", NominalValue=ifc_file.create_entity("IfcReal", float(r_forc[1]))),
                ifc_file.create_entity("IfcPropertySingleValue", Name="AxialReaction_N", NominalValue=ifc_file.create_entity("IfcReal", float(r_forc[0]))),
                ifc_file.create_entity("IfcPropertySingleValue", Name="TorsionalMoment_Nm", NominalValue=ifc_file.create_entity("IfcReal", float(r_moment[0]))),
                *support_props,
            ]
            pset = ifc_file.create_entity(
                "IfcPropertySet",
                GlobalId=ifcopenshell.guid.new(),
                Name="Pset_TubaSupportForces",
                HasProperties=props
            )
            ifc_file.create_entity(
                "IfcRelDefinesByProperties",
                GlobalId=ifcopenshell.guid.new(),
                RelatedObjects=[ifc_sup],
                RelatingPropertyDefinition=pset
            )

        # 5. Export obstacles as building element proxies
        for obs in model.obstacles:
            obs_id = obs.get("id", "Unnamed")
            obs_type = obs.get("type", "cuboid")
            ifc_obs = ifc_file.create_entity(
                "IfcBuildingElementProxy",
                GlobalId=ifcopenshell.guid.new(),
                Name=obs_id,
                Description=f"Obstacle type: {obs_type}"
            )
            # Obstacles are world-axis bounds; rotating a local IfcBoundingBox
            # would change nonsquare extents. Keep its representation in world coordinates.

            # Contained in storey
            ifc_file.create_entity(
                "IfcRelContainedInSpatialStructure",
                GlobalId=ifcopenshell.guid.new(),
                RelatingStructure=storey,
                RelatedElements=[ifc_obs]
            )

            # Build box geometry for cuboids
            if obs_type == "cuboid" and "min_point" in obs and "max_point" in obs:
                try:
                    pmin = np.asarray(obs["min_point"], dtype=float)
                    pmax = np.asarray(obs["max_point"], dtype=float)
                    dims = pmax - pmin
                    pt = ifc_file.create_entity("IfcCartesianPoint", Coordinates=pmin.tolist())
                    box = ifc_file.create_entity("IfcBoundingBox", Corner=pt, XDim=float(dims[0]), YDim=float(dims[1]), ZDim=float(dims[2]))
                    rep = ifc_file.create_entity(
                        "IfcShapeRepresentation",
                        ContextOfItems=context,
                        RepresentationIdentifier="Box",
                        RepresentationType="BoundingBox",
                        Items=[box]
                    )
                    product_rep = ifc_file.create_entity("IfcProductDefinitionShape", Representations=[rep])
                    ifc_obs.Representation = product_rep
                except Exception as exc:
                    raise RuntimeError(f"Failed to create IFC representation for obstacle {obs_id!r}.") from exc

        # 6. Enrich elements with FEA stress property sets
        if results:
            for res in results.element_results.values():
                ifc_elem = created_elements.get(res.element_id)
                if not ifc_elem:
                    continue
                # ElementResult.max_von_mises defaults to NaN, and stays NaN for
                # every element the solver reports no wall stress for - beams,
                # bars, cables. IFC doubles must be finite, so an unanalysed
                # element gets no stress property rather than a NaN one.
                if not np.isfinite(res.max_von_mises):
                    continue

                props = [
                    ifc_file.create_entity("IfcPropertySingleValue", Name="MaxVonMisesStress_Pa", NominalValue=ifc_file.create_entity("IfcReal", float(res.max_von_mises))),
                ]

                pset = ifc_file.create_entity(
                    "IfcPropertySet",
                    GlobalId=ifcopenshell.guid.new(),
                    Name="Pset_TubaStressAnalysis",
                    HasProperties=props
                )
                ifc_file.create_entity(
                    "IfcRelDefinesByProperties",
                    GlobalId=ifcopenshell.guid.new(),
                    RelatedObjects=[ifc_elem],
                    RelatingPropertyDefinition=pset
                )

        if result_state is not None or operating_clash_results:
            self._add_operating_state_property_sets(
                ifc_file=ifc_file,
                model=model,
                created_elements=created_elements,
                result_state=result_state,
                operating_clash_results=list(operating_clash_results or []),
            )

        # Write file
        ifc_file.write(str(file_path))

    def _add_operating_state_property_sets(
        self,
        *,
        ifc_file: Any,
        model: TubaModel,
        created_elements: dict[str, Any],
        result_state: ResultState | None,
        operating_clash_results: list[ClashResult],
    ) -> None:
        clashes_by_element: dict[str, list[Any]] = {}
        for clash in operating_clash_results:
            for ref in (clash.left, clash.right):
                if ref.kind == "element":
                    clashes_by_element.setdefault(ref.id, []).append(clash)

        for elem in model.elements:
            ifc_elem = created_elements.get(elem.id)
            if ifc_elem is None:
                continue
            clashes = clashes_by_element.get(elem.id, [])
            if result_state is None and not clashes:
                continue
            load_case = result_state.load_case if result_state is not None else _first_clash_metadata(clashes, "load_case", "")
            result_state_id = result_state.id if result_state is not None else _first_clash_metadata(clashes, "result_state_id", "")
            props = [
                _ifc_property(ifc_file, "LoadCase", load_case),
                _ifc_property(ifc_file, "ResultStateId", result_state_id),
                _ifc_property(ifc_file, "OperatingClashCount", len(clashes)),
                _ifc_property(ifc_file, "MaxOperatingPenetrationM", max((clash.penetration_m for clash in clashes), default=0.0)),
            ]
            if result_state is not None:
                props.extend(
                    [
                        _ifc_property(ifc_file, "SolverName", result_state.solver_name),
                        _ifc_property(ifc_file, "StudyId", result_state.study_id),
                        _ifc_property(ifc_file, "MeshId", result_state.mesh_id),
                    ]
                )
                props.append(_ifc_property(ifc_file, "MaxNodeDisplacementM", _max_element_displacement(model, elem, result_state)))
            if clashes:
                props.append(_ifc_property(ifc_file, "GeometryState", _first_clash_metadata(clashes, "geometry_state", "")))
                props.append(_ifc_property(ifc_file, "MinColdDistanceM", min(clash.metadata.get("cold_distance_m", 0.0) for clash in clashes)))
                props.append(
                    _ifc_property(
                        ifc_file,
                        "MinOperatingDistanceM",
                        min(clash.metadata.get("operating_distance_m", 0.0) for clash in clashes),
                    )
                )

            pset = ifc_file.create_entity(
                "IfcPropertySet",
                GlobalId=ifcopenshell.guid.new(),
                Name=self.OPERATING_STATE_PSET,
                HasProperties=props,
            )
            ifc_file.create_entity(
                "IfcRelDefinesByProperties",
                GlobalId=ifcopenshell.guid.new(),
                RelatedObjects=[ifc_elem],
                RelatingPropertyDefinition=pset,
            )


def _extrusion_placement(ifc_file: Any, start: np.ndarray, end: np.ndarray) -> tuple[Any, float]:
    """Axis placement and depth for a profile extruded from start to end."""
    vector = np.asarray(end, dtype=float) - np.asarray(start, dtype=float)
    length = float(np.linalg.norm(vector))
    z_dir = vector / length if length > 1e-6 else np.array([0.0, 0.0, 1.0])
    if abs(z_dir[1]) < 0.9:
        ref_x = np.cross(np.array([0.0, 1.0, 0.0]), z_dir)
    else:
        ref_x = np.cross(np.array([0.0, 0.0, 1.0]), z_dir)
    ref_x = ref_x / np.linalg.norm(ref_x)
    placement = ifc_file.create_entity(
        "IfcAxis2Placement3D",
        Location=ifc_file.create_entity(
            "IfcCartesianPoint", Coordinates=[float(value) for value in np.asarray(start, dtype=float)]
        ),
        Axis=ifc_file.create_entity("IfcDirection", DirectionRatios=[float(value) for value in z_dir]),
        RefDirection=ifc_file.create_entity("IfcDirection", DirectionRatios=[float(value) for value in ref_x]),
    )
    return placement, length


def _operating_ends(
    elem: Any, result_state: ResultState | None, p1: np.ndarray, p2: np.ndarray
) -> tuple[np.ndarray, np.ndarray] | None:
    """The element's two endpoints moved onto their solved operating position."""
    if result_state is None:
        return None
    from tuba.analysis.projection import displace_polyline

    start, end = displace_polyline(element=elem, result_state=result_state, points=[p1, p2])
    return np.asarray(start, dtype=float), np.asarray(end, dtype=float)


def _polyline(ifc_file: Any, points: Any) -> Any:
    return ifc_file.create_entity(
        "IfcPolyline",
        Points=[
            ifc_file.create_entity(
                "IfcCartesianPoint", Coordinates=[float(value) for value in np.asarray(point, dtype=float)]
            )
            for point in points
        ],
    )


def _ifc_property(ifc_file: Any, name: str, value: Any) -> Any:
    return ifc_property(ifc_file, name, value)


def _first_clash_metadata(clashes: list[Any], key: str, default: Any) -> Any:
    for clash in clashes:
        if key in clash.metadata:
            return clash.metadata[key]
    return default


def _max_element_displacement(model: Any, elem: Any, result_state: Any) -> float:
    max_displacement = 0.0
    for node_id in (elem.n1, elem.n2):
        values = result_state.node_displacements.get(node_id)
        if values is None:
            continue
        max_displacement = max(max_displacement, float(np.linalg.norm(np.asarray(values[:3], dtype=float))))
    return max_displacement


class IfcImporter:
    """Imports piping layout, support structures, supports, and obstacles from IFC files."""

    def __init__(self) -> None:
        _require_ifcopenshell()

    def import_model(self, file_path: str | Path) -> TubaModel:
        """Import untrusted IFC with the same bounded worker as reference imports."""
        from tuba._worker import read_source, run_native
        from tuba.model import TubaModel
        model = TubaModel.from_dict(run_native("ifc_model", read_source(file_path)))
        model.project_name = Path(file_path).stem
        return model

    def _import_model_native(self, file_path: str | Path) -> TubaModel:
        """Parse an IFC file and extract piping, beams, columns, supports, and obstacles into a TubaModel."""
        from tuba.model import (
            SUPPORT_TYPES,
            BarSection,
            IBeamSection,
            RectangularSection,
            TubaModel,
        )

        ifc_file = ifcopenshell.open(str(file_path))
        from tuba.external.ifc_reference import validate_file_budget
        validate_file_budget(ifc_file)
        model = TubaModel(project_name=Path(file_path).stem)

        # Add default material and section specs
        model.add_material("S235JR", E=2.1e11, nu=0.3, rho=7850.0, allowable_stress={20.0: 137e6})
        model.add_pipe_section("StandardPipe", OD=0.1143, WT=0.00602)

        node_map: dict[tuple[float, float, float], str] = {}

        def get_or_create_node(coords: np.ndarray | tuple[float, float, float] | list[float]) -> str:
            # Round coords to 1mm to collapse overlapping endpoints
            c = np.asarray(coords, dtype=float)
            key = (round(c[0], 3), round(c[1], 3), round(c[2], 3))
            if key not in node_map:
                nid = model.add_node(c)
                node_map[key] = nid
            return node_map[key]

        def get_element_material(elem_inst) -> str:
            try:
                for assoc in getattr(elem_inst, "HasAssociations", []):
                    if assoc.is_a("IfcRelAssociatesMaterial"):
                        rel_mat = assoc.RelatingMaterial
                        if rel_mat.is_a("IfcMaterial"):
                            mat_name = rel_mat.Name
                            if mat_name not in model.materials:
                                model.add_material(mat_name, E=2.1e11, nu=0.3, rho=7850.0, allowable_stress={20.0: 137e6})
                            return mat_name
            except Exception:
                pass
            return "S235JR"

        def get_or_create_section(swept_area) -> str:
            if not swept_area:
                return "StandardPipe"
            sec_name = swept_area.ProfileName if swept_area.ProfileName else f"Profile_{swept_area.id()}"
            if sec_name in model.sections:
                return sec_name

            try:
                if swept_area.is_a("IfcIShapeProfileDef"):
                    h = float(swept_area.OverallDepth)
                    b = float(swept_area.OverallWidth)
                    tw = float(swept_area.WebThickness)
                    tf = float(swept_area.FlangeThickness)
                    r = float(swept_area.FilletRadius) if swept_area.FilletRadius else 0.0
                    props = {"H": h, "B": b, "Tw": tw, "Tf": tf, "R": r}
                    try:
                        model.add_ibeam_section(sec_name, sec_name)
                    except ValueError:
                        model.sections[sec_name] = IBeamSection(name=sec_name, profile_name=sec_name, properties=props)
                    return sec_name

                elif swept_area.is_a("IfcRectangleProfileDef") or swept_area.is_a("IfcRectangleHollowProfileDef"):
                    xdim = float(swept_area.XDim)
                    ydim = float(swept_area.YDim)
                    thickness = float(swept_area.WallThickness) if swept_area.is_a("IfcRectangleHollowProfileDef") else 0.0
                    model.sections[sec_name] = RectangularSection(
                        name=sec_name, height_y=ydim, height_z=xdim, thickness_y=thickness, thickness_z=thickness
                    )
                    return sec_name

                elif swept_area.is_a("IfcCircleProfileDef") or swept_area.is_a("IfcCircleHollowProfileDef"):
                    r = float(swept_area.Radius)
                    wt = float(swept_area.WallThickness) if swept_area.is_a("IfcCircleHollowProfileDef") else 0.0
                    model.sections[sec_name] = BarSection(name=sec_name, OD=r * 2.0, WT=wt)
                    return sec_name
            except Exception:
                pass
            return "StandardPipe"

        def get_pset_values(product, pset_name: str) -> dict[str, object]:
            values = {}
            for definition in getattr(product, "IsDefinedBy", []):
                if not definition.is_a("IfcRelDefinesByProperties"):
                    continue
                pset = definition.RelatingPropertyDefinition
                if not pset.is_a("IfcPropertySet") or pset.Name != pset_name:
                    continue
                for prop in pset.HasProperties:
                    if prop.is_a("IfcPropertySingleValue") and prop.NominalValue is not None:
                        values[prop.Name] = prop.NominalValue.wrappedValue
            return values

        def get_or_create_pipe_section(pipe_props: dict[str, object]) -> str:
            sec_name = str(pipe_props.get("SectionName", "StandardPipe"))
            if sec_name not in model.sections and "OuterDiameterM" in pipe_props and "WallThicknessM" in pipe_props:
                model.add_pipe_section(
                    sec_name,
                    OD=float(pipe_props["OuterDiameterM"]),
                    WT=float(pipe_props["WallThicknessM"]),
                )
            return sec_name

        def extract_points_from_representation(product) -> list[np.ndarray] | None:
            reprs = product.Representation
            if not reprs:
                return None

            for representation in reprs.Representations:
                if representation.RepresentationIdentifier == "Axis":
                    for item in representation.Items:
                        if item.is_a("IfcPolyline"):
                            pts = [[float(x) for x in p.Coordinates] for p in item.Points]
                            return [np.array(p) for p in pts]

            for representation in reprs.Representations:
                if representation.RepresentationIdentifier in ("Body", "Box"):
                    for item in representation.Items:
                        if item.is_a("IfcSweptDiskSolid"):
                            directrix = item.Directrix
                            if directrix.is_a("IfcPolyline"):
                                pts = [[float(x) for x in p.Coordinates] for p in directrix.Points]
                                return [np.array(p) for p in pts]
                        elif item.is_a("IfcExtrudedAreaSolid"):
                            position = item.Position
                            depth = float(item.Depth)

                            loc = [0.0, 0.0, 0.0]
                            if position.Location:
                                loc = [float(x) for x in position.Location.Coordinates]

                            z_axis = [0.0, 0.0, 1.0]
                            if position.Axis:
                                z_axis = [float(x) for x in position.Axis.DirectionRatios]

                            p1 = np.array(loc)
                            p2 = p1 + np.array(z_axis) * depth
                            return [p1, p2]
                        elif item.is_a("IfcBoundingBox"):
                            loc = [float(x) for x in item.Corner.Coordinates]
                            return [np.array(loc)]
            return None

        def get_absolute_placement_coords(product) -> np.ndarray | None:
            placement = product.ObjectPlacement
            if not placement:
                return None
            coords = np.zeros(3)
            curr = placement
            while curr:
                if curr.is_a("IfcLocalPlacement"):
                    rel = curr.RelativePlacement
                    if rel and rel.is_a("IfcAxis2Placement3D"):
                        loc = rel.Location
                        if loc:
                            coords += np.array([float(x) for x in loc.Coordinates])
                    curr = curr.PlacementRelTo
                else:
                    break
            return coords

        def preserve_product_placement(product, target: str) -> None:
            placement = getattr(product, "ObjectPlacement", None)
            if placement is None or not placement.is_a("IfcLocalPlacement"):
                return
            frame_id = f"ifc_product_{product.id()}_placement"
            if frame_id not in model.placement_frames:
                model.placement_frames[frame_id] = frame_from_local_placement(frame_id, placement)
            model.placement_assignments.append(
                PlacementAssignment(
                    target=target,
                    frame=f"placement_frame:{frame_id}",
                    role="object_placement",
                    source="ifc",
                    metadata={"ifc_product_id": int(product.id())},
                )
            )

        # 1. Import Pipe segments and fittings
        elem_counter = 0
        for pipe in ifc_file.by_type("IfcPipeSegment"):
            pts = extract_points_from_representation(pipe)
            if pts and len(pts) >= 2:
                pipe_props = get_pset_values(pipe, "Pset_TubaPipe")
                mat = str(pipe_props.get("MaterialName", get_element_material(pipe)))
                sec_name = get_or_create_pipe_section(pipe_props)

                for idx in range(len(pts) - 1):
                    n1 = get_or_create_node(pts[idx])
                    n2 = get_or_create_node(pts[idx + 1])
                    element_id = f"pipe_str_{elem_counter}"
                    model.add_element(
                        id=element_id,
                        type="pipe_straight",
                        n1=n1,
                        n2=n2,
                        section=sec_name,
                        material=mat
                    )
                    preserve_product_placement(pipe, f"element:{element_id}")
                    elem_counter += 1

        for fitting in ifc_file.by_type("IfcPipeFitting"):
            pts = extract_points_from_representation(fitting)
            if pts and len(pts) >= 2:
                pipe_props = get_pset_values(fitting, "Pset_TubaPipe")
                bend_props = get_pset_values(fitting, "Pset_TubaPipeBend")
                mat = str(pipe_props.get("MaterialName", get_element_material(fitting)))
                sec_name = get_or_create_pipe_section(pipe_props)
                bend_radius = float(bend_props.get("BendRadiusM", 0.15))
                bend_angle = float(bend_props.get("BendAngleDeg", 90.0))
                n1 = get_or_create_node(pts[0])
                n2 = get_or_create_node(pts[-1])
                element_id = f"pipe_bend_{elem_counter}"
                model.add_element(
                    id=element_id,
                    type="pipe_bend",
                    n1=n1,
                    n2=n2,
                    section=sec_name,
                    material=mat,
                    bend_radius=bend_radius,
                    bend_angle=bend_angle,
                )
                preserve_product_placement(fitting, f"element:{element_id}")
                elem_counter += 1

        # 2. Import Beams and Columns
        for beam in list(ifc_file.by_type("IfcBeam")) + list(ifc_file.by_type("IfcColumn")):
            pts = extract_points_from_representation(beam)
            if pts and len(pts) >= 2:
                mat = get_element_material(beam)
                sec_name = "StandardPipe"
                try:
                    reprs = beam.Representation
                    if reprs:
                        for representation in reprs.Representations:
                            for item in representation.Items:
                                if item.is_a("IfcExtrudedAreaSolid"):
                                    sec_name = get_or_create_section(item.SweptArea)
                except Exception:
                    pass

                for idx in range(len(pts) - 1):
                    n1 = get_or_create_node(pts[idx])
                    n2 = get_or_create_node(pts[idx + 1])
                    element_id = f"beam_{elem_counter}"
                    model.add_element(
                        id=element_id,
                        type="beam",
                        n1=n1,
                        n2=n2,
                        section=sec_name,
                        material=mat
                    )
                    preserve_product_placement(beam, f"element:{element_id}")
                    elem_counter += 1

        # 3. Import Supports (IfcMechanicalFastener)
        for fastener in ifc_file.by_type("IfcMechanicalFastener"):
            pos = get_absolute_placement_coords(fastener)
            if pos is None:
                pts = extract_points_from_representation(fastener)
                if pts:
                    pos = pts[0]
            if pos is not None:
                closest_node = None
                min_dist = float("inf")
                for nid, n in model.nodes.items():
                    d = np.linalg.norm(n.coords - pos)
                    if d < min_dist:
                        min_dist = d
                        closest_node = nid

                if closest_node and min_dist < 0.2:
                    sup_type = "rest"
                    friction_coeff = 0.0
                    for definition in fastener.IsDefinedBy:
                        if definition.is_a("IfcRelDefinesByProperties"):
                            prop_def = definition.RelatingPropertyDefinition
                            if prop_def.is_a("IfcPropertySet") and prop_def.Name in ("Pset_TubaSupport", "Pset_TubaSupportForces"):
                                for prop in prop_def.HasProperties:
                                    if prop.is_a("IfcPropertySingleValue"):
                                        if prop.Name == "SupportType":
                                            sup_type = str(prop.NominalValue.wrappedValue)
                                        elif prop.Name == "FrictionCoefficient":
                                            friction_coeff = float(prop.NominalValue.wrappedValue)

                    if not any(t in sup_type for t in ["anchor", "guide", "rest", "spring", "hanger"]):
                        desc = (fastener.Description or "").lower()
                        name = (fastener.Name or "").lower()
                        for t in ["anchor", "guide", "rest", "spring", "hanger"]:
                            if t in desc or t in name:
                                sup_type = t
                                break

                    sup_type = next((known for known in SUPPORT_TYPES if known in sup_type), "rest")
                    model.add_support(node=closest_node, type=sup_type, friction_coefficient=friction_coeff)

        # 4. Import Obstacles (IfcBuildingElementProxy)
        for proxy in ifc_file.by_type("IfcBuildingElementProxy"):
            min_pt, max_pt = None, None
            reprs = proxy.Representation
            if reprs:
                for representation in reprs.Representations:
                    for item in representation.Items:
                        if item.is_a("IfcBoundingBox"):
                            pmin = np.array([float(x) for x in item.Corner.Coordinates])
                            dims = np.array([float(item.XDim), float(item.YDim), float(item.ZDim)])
                            min_pt = pmin.tolist()
                            max_pt = (pmin + dims).tolist()

            if min_pt is None or max_pt is None:
                pos = get_absolute_placement_coords(proxy)
                if pos is not None:
                    min_pt = (pos - np.array([0.5, 0.5, 0.5])).tolist()
                    max_pt = (pos + np.array([0.5, 0.5, 0.5])).tolist()

            if min_pt is not None and max_pt is not None:
                model.add_obstacle(
                    id=proxy.Name if proxy.Name else f"Obstacle_{proxy.id()}",
                    type="cuboid",
                    min_point=min_pt,
                    max_point=max_pt
                )

        return model
