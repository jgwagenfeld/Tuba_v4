"""JSON dictionary codecs for :class:`tuba.model.TubaModel`.

Kept strictly downward-only (never imports :mod:`tuba.model`) so serialization
and deserialization logic stays isolated from the model facade without introducing
a circular import.
"""

from __future__ import annotations

import copy
import json
from collections.abc import Callable
from typing import Any

import numpy as np

from tuba.attributes import AttributeAssignment, InsulationSpec
from tuba.mixed import (
    AnalysisRegion,
    CadAsset,
    CouplingSpec,
    ImportedComponent,
    MeshGroup,
    Port,
)
from tuba.placements import PlacementAssignment, PlacementFrame


def section_to_dict(section: Any) -> dict[str, Any]:
    """Serialize a polymorphic cross-section dataclass to its schema dict."""
    kind = type(section).__name__
    if kind == "PipeSection":
        return {
            "type": "pipe",
            "OD": section.OD,
            "WT": section.WT,
            "corrosion_allowance": section.corrosion_allowance,
        }
    if kind == "BarSection":
        return {
            "type": "bar",
            "OD": section.OD,
            "WT": section.WT,
        }
    if kind == "CableSection":
        return {
            "type": "cable",
            "radius": section.radius,
            "pretension": section.pretension,
            "compression_modulus_ratio": section.compression_modulus_ratio,
        }
    if kind == "RectangularSection":
        return {
            "type": "rectangular",
            "height_y": section.height_y,
            "height_z": section.height_z,
            "thickness_y": section.thickness_y,
            "thickness_z": section.thickness_z,
        }
    if kind == "IBeamSection":
        return {
            "type": "ibeam",
            "profile_name": section.profile_name,
            "properties": section.properties,
        }
    return {}


def serialize_specs(specs: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    serialized: dict[str, dict[str, Any]] = {}
    for kind, entries in specs.items():
        serialized[kind] = {}
        for spec_id, spec in entries.items():
            if hasattr(spec, "to_dict"):
                serialized[kind][spec_id] = spec.to_dict()
            else:
                serialized[kind][spec_id] = spec
    return serialized


def deserialize_specs(data: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    specs: dict[str, dict[str, Any]] = {}
    for kind, entries in data.items():
        if kind == "insulation":
            specs[kind] = {
                spec_id: InsulationSpec.from_dict(spec_id, spec_data)
                for spec_id, spec_data in entries.items()
            }
        else:
            specs[kind] = dict(entries)
    return specs


def serialize_model(
    model: Any,
    *,
    version: str,
    resolve_buckling: Callable[[Any], Any],
) -> dict[str, Any]:
    """Serialize *model* to a plain dict matching the Tuba JSON schema."""
    return {
        "meta": {
            "project_name": model.project_name,
            "standard": model.standard,
            "version": version,
        },
        "materials": {
            name: {
                "E": m.E,
                "nu": m.nu,
                "rho": m.rho,
                "alpha": m.alpha,
                "allowable_stress": {str(k): v for k, v in m.allowable_stress.items()},
            }
            for name, m in model.materials.items()
        },
        "sections": {name: section_to_dict(s) for name, s in model.sections.items()},
        "nodes": {nid: n.coords.tolist() for nid, n in model.nodes.items()},
        "elements": [e.to_dict() for e in model.elements],
        "supports": [s.to_dict() for s in model.supports],
        "load_cases": {
            name: {
                "gravity": lc.gravity,
                "internal_pressure": lc.internal_pressure,
                "temperature": lc.temperature,
                "ref_temperature": lc.ref_temperature,
                **({"fields": [record.to_dict() for record in lc.fields]} if lc.fields else {}),
                **({"nodal_forces": [force.to_dict() for force in lc.nodal_forces]} if lc.nodal_forces else {}),
                **({"buckling": resolve_buckling(lc.buckling).to_dict()} if lc.buckling is not None else {}),
            }
            for name, lc in model.load_cases.items()
        },
        "operations": {
            name: {
                "gravity": op.gravity,
                "internal_pressure": op.internal_pressure,
                "temperature": op.temperature,
                "ref_temperature": op.ref_temperature,
                "metadata": op.metadata,
                "fields": [field_record.to_dict() for field_record in op.fields],
                **({"nodal_forces": [force.to_dict() for force in op.nodal_forces]} if op.nodal_forces else {}),
                **({"buckling": resolve_buckling(op.buckling).to_dict()} if op.buckling is not None else {}),
            }
            for name, op in model.operations.items()
        },
        "obstacles": copy.deepcopy(model.obstacles),
        "tees": {node: tee.to_dict() for node, tee in model.tees.items()},
        "groups": copy.deepcopy(model.groups),
        "placement_frames": {
            frame_id: frame.to_dict()
            for frame_id, frame in model.placement_frames.items()
        },
        "placement_assignments": [
            assignment.to_dict()
            for assignment in model.placement_assignments
        ],
        "specs": serialize_specs(model.specs),
        "attributes": [assignment.to_dict() for assignment in model.attributes],
        "cad_assets": {
            asset_id: asset.to_dict()
            for asset_id, asset in model.cad_assets.items()
        },
        "imported_components": {
            component_id: component.to_dict()
            for component_id, component in model.imported_components.items()
        },
        "analysis_regions": {
            region_id: region.to_dict()
            for region_id, region in model.analysis_regions.items()
        },
        "ports": {
            port_id: port.to_dict()
            for port_id, port in model.ports.items()
        },
        "mesh_groups": {
            group_id: mesh_group.to_dict()
            for group_id, mesh_group in model.mesh_groups.items()
        },
        "couplings": {
            coupling_id: coupling.to_dict()
            for coupling_id, coupling in model.couplings.items()
        },
        **({"mesh_settings": copy.deepcopy(model.mesh_settings)} if model.mesh_settings else {}),
        **({"mesh_refinements": copy.deepcopy(model.mesh_refinements)} if model.mesh_refinements else {}),
    }


def deserialize_model(
    model_cls: type,
    data: dict[str, Any],
    *,
    node_cls: type,
    bend_geometry_cls: type,
    ibeam_section_cls: type,
    nodal_force_cls: type,
) -> Any:
    """Reconstruct a model instance from a schema-validated dict."""
    from tuba.schema import validate_model_dict

    validate_model_dict(data)
    meta = data.get("meta", {})
    model = model_cls(
        project_name=meta.get("project_name", "Untitled"),
        standard=meta.get("standard", ""),
    )

    for name, m in data.get("materials", {}).items():
        model.add_material(
            name=name,
            E=m["E"],
            nu=m["nu"],
            rho=m.get("rho", 7850.0),
            alpha=m.get("alpha", 0.0),
            allowable_stress={float(k): v for k, v in m.get("allowable_stress", {}).items()},
        )

    for name, s in data.get("sections", {}).items():
        t = s.get("type", "pipe")
        if t == "pipe":
            model.add_pipe_section(
                name=name,
                OD=s["OD"],
                WT=s["WT"],
                corrosion_allowance=s.get("corrosion_allowance", 0.0),
            )
        elif t == "bar":
            model.add_bar_section(
                name=name,
                OD=s["OD"],
                WT=s["WT"],
            )
        elif t == "cable":
            model.add_cable_section(
                name=name,
                radius=s["radius"],
                pretension=s.get("pretension", 0.0),
                compression_modulus_ratio=s.get("compression_modulus_ratio", 1.0),
            )
        elif t == "rectangular":
            model.add_rectangular_section(
                name=name,
                height_y=s["height_y"],
                height_z=s["height_z"],
                thickness_y=s.get("thickness_y", 0.0),
                thickness_z=s.get("thickness_z", 0.0),
            )
        elif t == "ibeam":
            sec = ibeam_section_cls(name=name, profile_name=s["profile_name"], properties=s.get("properties", {}))
            model.sections[name] = sec

    for nid, coords in data.get("nodes", {}).items():
        model.nodes[nid] = node_cls(id=nid, coords=np.array(coords))
        model._index_node(nid)
        # Keep counter in sync
        num = int(nid.lstrip("N")) if nid.startswith("N") and nid[1:].isdigit() else 0
        model._node_counter = max(model._node_counter, num + 1)

    for e in data.get("elements", []):
        element_data = dict(e)
        if isinstance(element_data.get("bend_geometry"), dict):
            element_data["bend_geometry"] = bend_geometry_cls.from_dict(element_data["bend_geometry"])
        model.add_element(**element_data)

    for s in data.get("supports", []):
        model.add_support(**s)

    for name, lc in data.get("load_cases", {}).items():
        load_case = model.define_load_case(
            name=name,
            gravity=lc.get("gravity", True),
            pressure=lc.get("internal_pressure", 0.0),
            temperature=lc.get("temperature", 20.0),
            ref_temperature=lc.get("ref_temperature", 20.0),
            fields=lc.get("fields", []),
            buckling=lc.get("buckling"),
        )
        for force_data in lc.get("nodal_forces", []):
            load_case.nodal_forces.append(nodal_force_cls.from_dict(force_data))

    for name, op in data.get("operations", {}).items():
        operation = model.define_operation(
            name=name,
            gravity=op.get("gravity", True),
            pressure=op.get("internal_pressure", 0.0),
            temperature=op.get("temperature", 20.0),
            ref_temperature=op.get("ref_temperature", 20.0),
            metadata=op.get("metadata", {}),
            fields=op.get("fields", []),
            buckling=op.get("buckling"),
        )
        for force_data in op.get("nodal_forces", []):
            operation.nodal_forces.append(nodal_force_cls.from_dict(force_data))

    for obs in data.get("obstacles", []):
        model.add_obstacle(**obs)

    for node_id, tee_info in data.get("tees", {}).items():
        model.define_tee(
            node=node_id,
            type=tee_info.get("type", "unreinforced_tee"),
            pad_thickness=tee_info.get("pad_thickness", 0.0),
        )

    model.groups = data.get("groups", {})
    model.placement_frames = {
        frame_id: PlacementFrame.from_dict(frame_data)
        for frame_id, frame_data in data.get("placement_frames", {}).items()
    }
    model.placement_assignments = [
        PlacementAssignment.from_dict(item)
        for item in data.get("placement_assignments", [])
    ]
    model.specs = deserialize_specs(data.get("specs", {}))
    model.attributes = [
        AttributeAssignment.from_dict(assignment)
        for assignment in data.get("attributes", [])
    ]
    model.cad_assets = {
        asset_id: CadAsset.from_dict(asset)
        for asset_id, asset in data.get("cad_assets", {}).items()
    }
    model.imported_components = {
        component_id: ImportedComponent.from_dict(component)
        for component_id, component in data.get("imported_components", {}).items()
    }
    model.analysis_regions = {
        region_id: AnalysisRegion.from_dict(region)
        for region_id, region in data.get("analysis_regions", {}).items()
    }
    model.ports = {
        port_id: Port.from_dict(port)
        for port_id, port in data.get("ports", {}).items()
    }
    model.mesh_groups = {
        group_id: MeshGroup.from_dict(mesh_group)
        for group_id, mesh_group in data.get("mesh_groups", {}).items()
    }
    model.couplings = {
        coupling_id: CouplingSpec.from_dict(coupling)
        for coupling_id, coupling in data.get("couplings", {}).items()
    }

    model.mesh_settings = json.loads(json.dumps(data.get("mesh_settings", {})))
    model.mesh_refinements = json.loads(json.dumps(data.get("mesh_refinements", {})))
    if model.mesh_settings or model.mesh_refinements:
        from tuba.meshing.policy import resolve_mesh_policy

        resolve_mesh_policy(model)

    return model
