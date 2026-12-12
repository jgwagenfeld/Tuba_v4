"""tuba.solver.aster_comm — Code_Aster command file (.comm) generation.

Split out of tuba.solver.aster (behaviour-preserving). ``_CommWriterMixin`` is
mixed into ``CodeAsterSolver`` and keeps ``self`` access to mesh helpers.
"""
from __future__ import annotations

import logging
import math
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from tuba.model import (
    BarSection,
    CableSection,
    IBeamSection,
    LoadCase,
    PipeSection,
    RectangularSection,
    TubaModel,
    resolve_buckling_options,
)
from tuba.physical import _fluid_density_by_element, _physical_properties_for_element
from tuba.solver.aster_buckling import write_buckling_analysis
from tuba.solver.aster_contact import (
    attachment_equations,
    shoes,
    write_contact_solve,
    write_contact_tables,
    write_shoe_anchor,
    write_tie,
)
from tuba.solver.aster_loads import (
    group_ma_value,
    has_pressure_load,
    has_wind_load,
    node_temperature_entries,
    resolve_line_load_groups,
    resolve_operation_field_groups,
    resolve_wind_field_groups,
    tuyau_wind_rows,
    write_line_load,
    write_pressure_load,
    write_thermal_load,
    write_tuyau_wind_load,
    write_wind_load,
)
from tuba.solver.aster_loads import (
    has_temperature_load as has_thermal_load,
)
from tuba.solver.code_aster_runtime import write_artifact_text
from tuba.solver.modelisation import (
    PipeModelization,
    discrete_support_group,
    modelisation_assignments,
    needs_discrete_element,
    spring_links,
)

logger = logging.getLogger(__name__)


def _held_dofs(support) -> list[str]:
    """The DOFs a two-way support holds: every axis its restraint fixes (one projection of it)."""
    names = ["DX", "DY", "DZ", "DRX", "DRY", "DRZ"]
    return [name for name, state in zip(names, support.restraint().states) if state == "fixed"]


def _spring_stiffness(support) -> list[float]:
    """The six global stiffnesses [Kx, Ky, Kz, Krx, Kry, Krz] of a spring support."""
    return list(support.restraint().spring_stiffness)


def _pipe_orientation_vector(model: TubaModel, pipe_straights: list, pipe_bends: list) -> tuple[float, float, float]:
    directions = []
    for elem in pipe_straights:
        directions.append(np.asarray(model.nodes[elem.n2].coords, dtype=float) - np.asarray(model.nodes[elem.n1].coords, dtype=float))
    for elem in pipe_bends:
        if elem.bend_geometry is not None:
            directions.append(np.asarray(elem.bend_geometry.start_tangent, dtype=float))
            directions.append(np.asarray(elem.bend_geometry.end_tangent, dtype=float))
        else:
            directions.append(np.asarray(model.nodes[elem.n2].coords, dtype=float) - np.asarray(model.nodes[elem.n1].coords, dtype=float))

    unit_directions = []
    for direction in directions:
        norm = float(np.linalg.norm(direction))
        if norm > 1e-12:
            unit_directions.append(direction / norm)

    if not unit_directions:
        return (0.0, 0.0, 1.0)

    candidates = [
        (0.0, 0.0, 1.0),
        (0.0, 1.0, 0.0),
        (1.0, 0.0, 0.0),
        (1.0, 1.0, 1.0),
        (1.0, -1.0, 1.0),
        (1.0, 2.0, 3.0),
    ]
    for candidate in candidates:
        vector = np.asarray(candidate, dtype=float)
        vector_norm = float(np.linalg.norm(vector))
        if vector_norm <= 1e-12:
            continue
        unit_vector = vector / vector_norm
        if all(float(np.linalg.norm(np.cross(unit_vector, direction))) > 1e-8 for direction in unit_directions):
            return candidate

    for x in range(-3, 4):
        for y in range(-3, 4):
            for z in range(-3, 4):
                vector = np.asarray((float(x), float(y), float(z)), dtype=float)
                vector_norm = float(np.linalg.norm(vector))
                if vector_norm <= 1e-12:
                    continue
                unit_vector = vector / vector_norm
                if all(float(np.linalg.norm(np.cross(unit_vector, direction))) > 1e-8 for direction in unit_directions):
                    return (float(x), float(y), float(z))

    return (1.0, 2.0, 3.0)


@dataclass(frozen=True)
class _CommContext:
    model: TubaModel
    load_case: LoadCase
    pipe_straights: list[Any]
    pipe_bends: list[Any]
    beam_elems: list[Any]
    bar_elems: list[Any]
    cable_elems: list[Any]
    straight_elems: list[Any]
    bend_elems: list[Any]
    beam_pipes: bool
    has_pipe_stress: bool
    beam_stress: bool
    map_name: Callable[[str], str]
    contacts: list[Any]
    links: list[Any]
    native_path: bool
    used_mat_names: list[str]
    cable_mats: set[str]
    used_sec_names: list[str]
    has_poi1: bool
    is_nonlinear: bool


@dataclass(frozen=True)
class _ResolvedLoads:
    pressure_fields: Any
    temperature_fields: Any
    node_temperatures: Any
    beam_winds: list[Any]
    tuyau_winds: list[Any]
    line_loads: Any
    nodal_forces: list[Any]
    has_pressure: bool
    has_temperature: bool
    has_wind: bool
    has_tuyau_wind: bool
    has_line_load: bool
    has_nodal_forces: bool


def _write_result_table(
    w: Callable[[str], None],
    *,
    table_name: str,
    field_name: str,
    components: str,
    unite: int,
    scope: str = "TOUT='OUI'",
    include_final_instant: bool = False,
) -> None:
    w(f"# ----- Text table for {field_name} -----")
    w(f"{table_name} = CREA_TABLE(")
    w("    RESU=_F(")
    w("        RESULTAT=RESU,")
    w(f"        NOM_CHAM='{field_name}',")
    w(f"        {scope},")
    w(f"        NOM_CMP={components},")
    if include_final_instant:
        w("        INST=1.0,")
    w("    ),")
    w(");")
    w()
    w("IMPR_TABLE(")
    w(f"    TABLE={table_name},")
    w(f"    UNITE={unite},")
    w("    FORMAT='TABLEAU',")
    w("    FORMAT_R='1PE24.16',")
    w("    SEPARATEUR=',',")
    w(");")
    w()


def _write_ddl_impo(
    w: Callable[[str], None],
    char_name: str,
    grp_name: str,
    entries: list[str],
) -> None:
    w(f"{char_name} = AFFE_CHAR_MECA(")
    w("    MODELE=MODELE,")
    w("    DDL_IMPO=_F(")
    w(f"        GROUP_NO='{grp_name}',")
    for entry in entries:
        w(f"        {entry}")
    w("    ),")
    w(");")
    w()


class _CommWriterMixin:
    def _build_comm_context(
        self,
        model: TubaModel,
        load_case: LoadCase,
        *,
        name_map: Callable[[str], str] | None = None,
        beam_stress: bool = False,
    ) -> _CommContext:
        pipe_straights = [e for e in model.elements if e.type == "pipe_straight"]
        pipe_bends = [e for e in model.elements if e.type == "pipe_bend"]
        beam_elems = [e for e in model.elements if e.type == "beam"]
        bar_elems = [e for e in model.elements if e.type == "bar"]
        cable_elems = [e for e in model.elements if e.type == "cable"]
        beam_pipes = self.pipe_modelization is PipeModelization.POU_D_T
        has_pipe_stress = bool(pipe_straights or pipe_bends) and not beam_pipes
        contacts = shoes(model, self.pipe_modelization)
        links = spring_links(model)
        native_path = self.load_path is not None
        if native_path and (not beam_pipes or cable_elems):
            raise ValueError("Native contact load paths require beam piping without cables.")
        # Shoes and cables are nonlinear by construction. A shoe opens and
        # closes (every rest is one, and friction exists only on rests). A cable
        # carries no compression and starts from N_INIT, so MECA_STATIQUE would
        # solve it as a bar that pushes back and drops the pretension entirely.
        return _CommContext(
            model=model,
            load_case=load_case,
            pipe_straights=pipe_straights,
            pipe_bends=pipe_bends,
            beam_elems=beam_elems,
            bar_elems=bar_elems,
            cable_elems=cable_elems,
            straight_elems=pipe_straights + beam_elems + bar_elems + cable_elems,
            bend_elems=pipe_bends,
            beam_pipes=beam_pipes,
            has_pipe_stress=has_pipe_stress,
            beam_stress=beam_stress,
            map_name=name_map or (lambda value: value),
            contacts=contacts,
            links=links,
            native_path=native_path,
            used_mat_names=sorted({e.material for e in model.elements}),
            cable_mats={e.material for e in model.elements if e.type == "cable"},
            used_sec_names=sorted({e.section for e in model.elements}),
            has_poi1=any(needs_discrete_element(s) for s in model.supports),
            is_nonlinear=bool(contacts) or bool(cable_elems),
        )

    def _resolve_comm_loads(self, ctx: _CommContext) -> _ResolvedLoads:
        model, load_case = ctx.model, ctx.load_case
        pressure_fields = resolve_operation_field_groups(model, load_case, "pressure")
        temperature_fields = resolve_operation_field_groups(model, load_case, "temperature")
        node_temperatures = node_temperature_entries(model, load_case, temperature_fields, self._element_solver_nodes)
        wind_fields = resolve_wind_field_groups(model, load_case)
        # Wind reaches Code_Aster through the command its element's modelization
        # accepts: VENT on beam-modelled elements, Tuba's cross-flow rule on
        # TUYAU_3M pipes, which refuse VENT.
        element_types = {element.id: element.type for element in model.elements}
        beam_winds = [row for row in wind_fields if ctx.beam_pipes or element_types[row[0][0]] == "beam"]
        tuyau_winds = tuyau_wind_rows(
            model,
            [row for row in wind_fields if not (ctx.beam_pipes or element_types[row[0][0]] == "beam")],
            lambda element: self._get_bend_geometry(model, element)[:2],
        )
        line_loads = resolve_line_load_groups(model, load_case)
        nodal_forces = list(getattr(load_case, "nodal_forces", []))
        return _ResolvedLoads(
            pressure_fields=pressure_fields,
            temperature_fields=temperature_fields,
            node_temperatures=node_temperatures,
            beam_winds=beam_winds,
            tuyau_winds=tuyau_winds,
            line_loads=line_loads,
            nodal_forces=nodal_forces,
            has_pressure=has_pressure_load(load_case, pressure_fields),
            has_temperature=has_thermal_load(load_case, temperature_fields, node_temperatures),
            has_wind=has_wind_load(beam_winds),
            has_tuyau_wind=bool(tuyau_winds),
            has_line_load=bool(line_loads),
            has_nodal_forces=bool(nodal_forces),
        )

    def _write_mesh_and_model(self, w: Callable[[str], None], ctx: _CommContext) -> None:
        w("DEBUT(PAR_LOT='NON');")
        w()
        w("# ----- Read mesh -----")
        w("MAIL0 = LIRE_MAILLAGE(FORMAT='ASTER',")
        w("                      UNITE=20);")
        w()

        if ctx.has_poi1:
            w("# ----- Create POI1 elements for discrete springs/masses -----")
            w("MAIL = CREA_MAILLAGE(")
            w("    MAILLAGE=MAIL0,")
            w("    CREA_POI1=(")
            for s in ctx.model.supports:
                if needs_discrete_element(s):
                    w(
                        f"        _F(NOM_GROUP_MA='{ctx.map_name(discrete_support_group(s.node))}', "
                        f"GROUP_NO='{ctx.map_name(f'GN_{s.node}')}'),"
                    )
            w("    ),")
            w(");")
        else:
            w("MAIL = MAIL0;")
        w()

        w("# ----- Model definition -----")
        w("MODELE = AFFE_MODELE(")
        w("    MAILLAGE=MAIL,")
        w("    AFFE=(")
        for group_name, modelisation in modelisation_assignments(ctx.model, self.pipe_modelization).items():
            w("        _F(")
            w(f"            GROUP_MA='{ctx.map_name(group_name)}',")
            w("            PHENOMENE='MECANIQUE',")
            w(f"            MODELISATION='{modelisation}',")
            w("        ),")
        w("    ),")
        w(");")
        w()

    def _write_materials(self, w: Callable[[str], None], ctx: _CommContext) -> tuple[list[str], _ResolvedLoads]:
        model, load_case, map_name = ctx.model, ctx.load_case, ctx.map_name
        w("# ----- Material definitions -----")
        # SIPO_ELNO refuses a material that also carries CABLE. A material the
        # cables share with beams is written twice, so the beams' copy is ELAS
        # only and the cables keep theirs through a per-cable override below.
        shared_cable_mats = {
            name
            for name in ctx.cable_mats
            if ctx.beam_stress and any(e.material == name and e.type != "cable" for e in model.elements)
        }
        # Indexed, so no authored material's MAT_ name can collide with it.
        cable_copies = {name: f"MC{index}" for index, name in enumerate(sorted(shared_cable_mats))}
        mat_specs = [
            (
                name,
                name in ctx.cable_mats and name not in shared_cable_mats,
                f"MAT_{name.upper().replace(' ', '_').replace('-', '_')}",
            )
            for name in ctx.used_mat_names
        ] + [(name, True, copy) for name, copy in cable_copies.items()]

        for mat_name, cable_law, var in mat_specs:
            mat = model.materials[mat_name]
            w(f"{var} = DEFI_MATERIAU(")
            w("    ELAS=_F(")
            w(f"        E={mat.E:.6E},")
            w(f"        NU={mat.nu:.6E},")
            w(f"        RHO={mat.rho:.6E},")
            w(f"        ALPHA={mat.alpha:.6E},")
            w("    ),")
            if cable_law:
                # EC_SUR_E is a material property in Code_Aster but a
                # per-cable modelling choice here, so a material shared by two
                # idealisations has no single answer and must say so.
                ratios = {
                    section.compression_modulus_ratio
                    for section in model.sections.values()
                    if isinstance(section, CableSection)
                    and any(
                        e.section == section.name and e.material == mat_name
                        for e in model.elements
                        if e.type == "cable"
                    )
                }
                if len(ratios) > 1:
                    raise ValueError(
                        f"Material {mat_name!r} carries cable sections with different "
                        f"compression modulus ratios {sorted(ratios)}; EC_SUR_E is a "
                        "material property, so give each idealisation its own material."
                    )
                w(f"    CABLE=_F(EC_SUR_E={ratios.pop() if ratios else 1.0}),")
            w(");")
            w()

        for index, contact in enumerate(ctx.contacts):
            w(
                f"CM{index} = DEFI_MATERIAU(DIS_CONTACT=_F("
                f"RIGI_NOR={contact.kn!r},RIGI_TAN={contact.kt!r},"
                f"COULOMB={contact.support.friction_coefficient!r},DIST_1=1.0))"
            )

        w("# ----- Material assignment -----")
        material_element_groups: dict[str, list[str]] = {}
        for elem in model.elements:
            if elem.type == "pipe_bend":
                material_element_groups.setdefault(elem.material, []).extend(
                    f"{elem.id}_s{i}" for i in range(self._segment_count(elem, self._BEND_SEGMENTS))
                )
            else:
                material_element_groups.setdefault(elem.material, []).append(elem.id)

        loads = self._resolve_comm_loads(ctx)

        affe_entries: list[str] = []
        all_material_element_ids = {
            element_id for element_ids in material_element_groups.values() for element_id in element_ids
        }
        for mat_name, element_ids in material_element_groups.items():
            var = f"MAT_{mat_name.upper().replace(' ', '_').replace('-', '_')}"
            if set(element_ids) == all_material_element_ids and not ctx.contacts:
                group_spec = "TOUT='OUI',"
            else:
                group_spec = f"GROUP_MA='{map_name(self._material_group_name(mat_name))}',"
            affe_entries.append(
                f"        _F(\n"
                f"            {group_spec}\n"
                f"            MATER={var},\n"
                f"        ),"
            )

        for elem in model.elements:
            if elem.type == "cable" and elem.material in cable_copies:
                affe_entries.append(f"        _F(GROUP_MA='{map_name(elem.id)}', MATER={cable_copies[elem.material]}),")

        # Carry non-structural insulation mass on the steel section. E, NU,
        # ALPHA and wall geometry stay unchanged; RHO supplies static gravity.
        fluid_densities = _fluid_density_by_element(model, load_case)
        for index, elem in enumerate(model.elements):
            if model.get_insulation(f"element:{elem.id}") is None and not fluid_densities.get(elem.id):
                continue
            props = _physical_properties_for_element(model, elem, fluid_densities.get(elem.id, 0.0))
            if load_case.gravity and props.insulation_thickness_m > 0 and props.insulation_mass_kg_per_m <= 0:
                raise ValueError(f"Insulation on {elem.id!r} requires a positive density for gravity loading.")
            if props.insulation_mass_kg_per_m + props.fluid_mass_kg_per_m <= 0:
                continue
            mat = model.materials[elem.material]
            density = props.mass_kg_per_m / props.metal_area_m2
            var = f"IM{index}"
            w(f"# Insulation mass for {elem.id}: {props.insulation_mass_kg_per_m:.12E} kg/m")
            if props.fluid_mass_kg_per_m:
                w(f"# Fluid contents mass for {elem.id}: {props.fluid_mass_kg_per_m:.12E} kg/m")
            w(
                f"{var} = DEFI_MATERIAU(ELAS=_F(E={mat.E:.12E}, NU={mat.nu:.12E}, "
                f"RHO={density:.12E}, ALPHA={mat.alpha:.12E}));"
            )
            affe_entries.append(f"        _F(GROUP_MA='{map_name(elem.id)}', MATER={var}),")

        for index, contact in enumerate(ctx.contacts):
            affe_entries.append(f"_F(GROUP_MA='{map_name(contact.group)}',MATER=CM{index}),")

        w("CHMAT = AFFE_MATERIAU(")
        w("    MAILLAGE=MAIL,")
        w("    AFFE=(")
        for entry in affe_entries:
            w(entry)
        w("    ),")
        w(");")
        w()
        return affe_entries, loads

    def _build_poutre_entries(self, ctx: _CommContext) -> list[str]:
        model, map_name = ctx.model, ctx.map_name
        poutre_entries: list[str] = []
        for sec_name in ctx.used_sec_names:
            sec = model.sections[sec_name]
            sec_straights = [
                e.id for e in ctx.straight_elems if e.section == sec_name and e.type in ("pipe_straight", "beam")
            ]
            if not sec_straights:
                continue
            section_group = f"'{map_name(self._section_group_name(sec_name))}'"
            if isinstance(sec, (PipeSection, BarSection)):
                r_ext = sec.OD / 2.0
                ep = sec.WT
                poutre_entries.append(
                    f"        _F(\n"
                    f"            GROUP_MA={section_group},\n"
                    f"            SECTION='CERCLE',\n"
                    f"            CARA=('R', 'EP'),\n"
                    f"            VALE=({r_ext:.8E}, {ep:.8E}),\n"
                    f"        ),"
                )
            elif isinstance(sec, RectangularSection):
                h_y, h_z = sec.height_y, sec.height_z
                t_y, t_z = sec.thickness_y, sec.thickness_z
                if t_y == 0.0 and t_z == 0.0:
                    poutre_entries.append(
                        f"        _F(\n"
                        f"            GROUP_MA={section_group},\n"
                        f"            SECTION='RECTANGLE',\n"
                        f"            CARA=('HY', 'HZ'),\n"
                        f"            VALE=({h_y:.8E}, {h_z:.8E}),\n"
                        f"        ),"
                    )
                else:
                    poutre_entries.append(
                        f"        _F(\n"
                        f"            GROUP_MA={section_group},\n"
                        f"            SECTION='RECTANGLE',\n"
                        f"            CARA=('HY', 'HZ', 'EPY', 'EPZ'),\n"
                        f"            VALE=({h_y:.8E}, {h_z:.8E}, {t_y:.8E}, {t_z:.8E}),\n"
                        f"        ),"
                    )
            elif isinstance(sec, IBeamSection):
                props = sec.properties
                beam_cara = ["A", "IY", "IZ", "AY", "AZ", "EY", "EZ", "JX", "JG", "IYR2", "IZR2", "RY", "RZ", "RT"]
                vals = [props.get(k, 0.0) for k in beam_cara]
                poutre_entries.append(
                    f"        _F(\n"
                    f"            GROUP_MA={section_group},\n"
                    f"            SECTION='GENERALE',\n"
                    f"            CARA=({', '.join(repr(k) for k in beam_cara)}),\n"
                    f"            VALE=({', '.join(f'{v:.8E}' for v in vals)}),\n"
                    f"        ),"
                )

        for elem in ctx.bend_elems:
            sec = model.sections[elem.section]
            r_ext = sec.OD / 2.0
            ep = sec.WT
            bend_group = f"'{map_name(elem.id)}'"
            poutre_entries.append(
                f"        _F(\n"
                f"            GROUP_MA={bend_group},\n"
                f"            SECTION='CERCLE',\n"
                f"            CARA=('R', 'EP'),\n"
                f"            VALE=({r_ext:.8E}, {ep:.8E}),\n"
                f"        ),"
            )
            if ctx.beam_pipes:
                from tuba.solver.flexibility import elbow_flexibility

                flexibility = elbow_flexibility(elem, model)
                if flexibility is None:
                    raise ValueError("POU_D_T requires a qualified isotropic elbow flexibility factor.")
                # U4.42.01: COEF_FLEX divides I by k. A flexibility factor is
                # not a stress intensification factor and is never used as one.
                poutre_entries.append(
                    f"        _F(GROUP_MA={bend_group}, SECTION='COUDE', "
                    f"COEF_FLEX={flexibility.k:.10E}),"
                )
            else:
                poutre_entries.append(f"        _F(GROUP_MA={bend_group}, SECTION='COUDE'),")
        return poutre_entries

    def _build_barre_and_cable_entries(self, ctx: _CommContext) -> tuple[list[str], list[str]]:
        model, map_name = ctx.model, ctx.map_name
        barre_entries: list[str] = []
        cable_entries: list[str] = []
        for sec_name in ctx.used_sec_names:
            sec = model.sections[sec_name]
            sec_bars = [e.id for e in ctx.straight_elems if e.section == sec_name and e.type == "bar"]
            if sec_bars:
                group_list = ", ".join(f"'{map_name(eid)}'" for eid in sec_bars)
                grp = f"({group_list})" if len(sec_bars) > 1 else f"'{map_name(sec_bars[0])}'"
                r_ext = sec.OD / 2.0
                ep = sec.WT if hasattr(sec, "WT") else 0.0
                if ep == 0.0:
                    ep = r_ext  # Solid bar
                barre_entries.append(
                    f"        _F(\n"
                    f"            GROUP_MA={grp},\n"
                    f"            SECTION='CERCLE',\n"
                    f"            CARA=('R', 'EP'),\n"
                    f"            VALE=({r_ext:.8E}, {ep:.8E}),\n"
                    f"        ),"
                )
            sec_cables = [e.id for e in ctx.straight_elems if e.section == sec_name and e.type == "cable"]
            if sec_cables:
                group_list = ", ".join(f"'{map_name(eid)}'" for eid in sec_cables)
                grp = f"({group_list})" if len(sec_cables) > 1 else f"'{map_name(sec_cables[0])}'"
                cable_entries.append(
                    f"        _F(\n"
                    f"            GROUP_MA={grp},\n"
                    f"            SECTION={sec.area:.8E},\n"
                    f"            N_INIT={sec.pretension:.8E},\n"
                    f"        ),"
                )
        return barre_entries, cable_entries

    def _build_discret_and_orientation_entries(self, ctx: _CommContext) -> tuple[list[str], list[str]]:
        model, map_name = ctx.model, ctx.map_name
        discret_entries: list[str] = []
        for contact in ctx.contacts:
            discret_entries.append(f"_F(GROUP_MA='{map_name(contact.group)}',REPERE='LOCAL',CARA='K_T_D_L',VALE=(0.,0.,0.)),")
        for s in model.supports:
            if s.type == "spring" and s.attached_to is None and (s.stiffness_matrix is not None or s.stiffness is not None):
                k = _spring_stiffness(s)
                discret_entries.append(
                    f"        _F(\n"
                    f"            GROUP_MA='{map_name(f'DIS_{s.node}')}',\n"
                    f"            REPERE='GLOBAL',\n"
                    f"            CARA='K_TR_D_N',\n"
                    f"            VALE=({k[0]:.8E}, {k[1]:.8E}, {k[2]:.8E}, {k[3]:.8E}, {k[4]:.8E}, {k[5]:.8E}),\n"
                    f"        ),"
                )
                if s.mass <= 0.0:
                    discret_entries.append(
                        f"        _F(\n"
                        f"            GROUP_MA='{map_name(f'DIS_{s.node}')}',\n"
                        f"            CARA='M_TR_D_N',\n"
                        f"            VALE=(0.00000000E+00, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0),\n"
                        f"        ),"
                    )
            if s.mass > 0.0:
                discret_entries.append(
                    f"        _F(\n"
                    f"            GROUP_MA='{map_name(f'DIS_{s.node}')}',\n"
                    f"            CARA='M_TR_D_N',\n"
                    f"            VALE=({s.mass:.8E}, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0),\n"
                    f"        ),"
                )
        for link in ctx.links:
            k = _spring_stiffness(link.support)
            discret_entries.append(
                f"        _F(\n"
                f"            GROUP_MA='{map_name(link.group)}',\n"
                f"            REPERE='GLOBAL',\n"
                f"            CARA='K_TR_D_L',\n"
                f"            VALE=({k[0]:.8E}, {k[1]:.8E}, {k[2]:.8E}, {k[3]:.8E}, {k[4]:.8E}, {k[5]:.8E}),\n"
                f"        ),"
            )

        orientation_entries: list[str] = []
        for contact in ctx.contacts:
            orientation_entries.append(f"_F(GROUP_MA='{map_name(contact.group)}',CARA='VECT_Y',VALE={contact.tangent!r}),")
        if (ctx.pipe_straights or ctx.pipe_bends) and not ctx.beam_pipes:
            orientation = _pipe_orientation_vector(model, ctx.pipe_straights, ctx.pipe_bends)
            orientation_entries.append(
                "        _F(\n"
                f"            GROUP_NO='{map_name('PipeOrientationNodes')}',\n"
                "            CARA='GENE_TUYAU',\n"
                f"            VALE=({orientation[0]:.8E}, {orientation[1]:.8E}, {orientation[2]:.8E}),\n"
                "        ),"
            )
        if ctx.beam_pipes:
            for elem in ctx.pipe_straights + ctx.pipe_bends:
                orientation_entries.append(
                    f"        _F(GROUP_MA='{map_name(elem.id)}', CARA='ANGL_VRIL', VALE=0.0),"
                )
        if ctx.beam_elems:
            for elem in ctx.beam_elems:
                angle = getattr(elem, "twist_angle", 0.0)
                orientation_entries.append(
                    f"        _F(\n"
                    f"            GROUP_MA='{map_name(elem.id)}',\n"
                    f"            CARA='ANGL_VRIL',\n"
                    f"            VALE={angle:.4f},\n"
                    f"        ),"
                )
        return discret_entries, orientation_entries

    def _write_cara_elem(self, w: Callable[[str], None], ctx: _CommContext) -> None:
        w("# ----- Cross-section properties -----")
        w("CARA = AFFE_CARA_ELEM(")
        w("    MODELE=MODELE,")

        poutre_entries = self._build_poutre_entries(ctx)
        barre_entries, cable_entries = self._build_barre_and_cable_entries(ctx)
        discret_entries, orientation_entries = self._build_discret_and_orientation_entries(ctx)

        for keyword, entries in (
            ("POUTRE", poutre_entries),
            ("BARRE", barre_entries),
            ("CABLE", cable_entries),
            ("DISCRET", discret_entries),
            ("ORIENTATION", orientation_entries),
        ):
            if entries:
                w(f"    {keyword}=(")
                for entry in entries:
                    w(entry)
                w("    ),")

        w(");")
        w()

    def _write_boundary_conditions(self, w: Callable[[str], None], ctx: _CommContext) -> list[str]:
        model, map_name = ctx.model, ctx.map_name
        w("# ----- Boundary conditions -----")
        active_bcs: list[str] = []
        pipe_nodes_with_warping = {
            node_id
            for elem in ([] if ctx.beam_pipes else ctx.pipe_straights + ctx.pipe_bends)
            for node_id in (elem.n1, elem.n2)
        }

        for i, sup in enumerate(model.supports):
            grp_name = map_name(f"GN_{sup.node}")
            char_name = f"BC_{i}"

            if sup.attached_to is not None and sup.type not in ("rest", "spring"):
                dofs = _held_dofs(sup)
                if not dofs:
                    continue
                w(f"{char_name} = AFFE_CHAR_MECA(")
                w("    MODELE=MODELE,")
                w("    LIAISON_DDL=(")
                for equation in attachment_equations(model, sup, f"GN_{sup.node}", dofs, map_name):
                    w(f"        {equation},")
                w("    ),")
                if sup.node in pipe_nodes_with_warping:
                    w("    DDL_IMPO=_F(")
                    w(f"        GROUP_NO='{grp_name}',")
                    w("        WO=0.0,")
                    w("    ),")
                w(");")
                w()
                active_bcs.append(char_name)
                continue

            ddl_entries: list[str] | None = None
            if sup.blocked_dof is not None:
                blocked = _held_dofs(sup)
                if blocked:
                    ddl_entries = [f"{dof}=0.0," for dof in blocked]
            elif sup.type == "anchor":
                ddl_entries = ["BLOCAGE=('DEPLACEMENT', 'ROTATION'),"]
            elif sup.type == "rest":
                # A rest is a contact shoe (aster_contact.shoes), never a
                # bilateral DDL_IMPO. It still owes the warping restraint every
                # support gets: a TUYAU node needs WO fixed; a beam node has none.
                if sup.node in pipe_nodes_with_warping:
                    ddl_entries = []
            elif sup.type == "spring":
                ddl_entries = None
            else:
                ddl_entries = [f"{dof}=0.0," for dof in _held_dofs(sup)]

            if ddl_entries is not None:
                if sup.node in pipe_nodes_with_warping:
                    ddl_entries.append("WO=0.0,")
                _write_ddl_impo(w, char_name, grp_name, ddl_entries)
                active_bcs.append(char_name)

        if not ctx.native_path:
            for index, contact in enumerate(ctx.contacts):
                active_bcs.append(write_shoe_anchor(w, index, contact, map_name, model))
        for index, link in enumerate(ctx.links):
            write_tie(
                w,
                f"SPRING{index}",
                link.helper,
                link.support,
                ("DX", "DY", "DZ", "DRX", "DRY", "DRZ"),
                map_name,
                model,
            )
            active_bcs.append(f"SPRING{index}")
        return active_bcs

    def _write_loads_and_solve(
        self,
        w: Callable[[str], None],
        ctx: _CommContext,
        loads: _ResolvedLoads,
        affe_entries: list[str],
        active_bcs: list[str],
    ) -> None:
        model, load_case, map_name = ctx.model, ctx.load_case, ctx.map_name
        if ctx.native_path:
            write_contact_solve(
                w, model, load_case, self.load_path, ctx.contacts, map_name, affe_entries, active_bcs, self.load_step
            )
            return

        if load_case.gravity:
            w("# ----- Gravity -----")
            w("GRAVITY = AFFE_CHAR_MECA(")
            w("    MODELE=MODELE,")
            w("    PESANTEUR=_F(")
            w("        GRAVITE=9.81,")
            w("        DIRECTION=(0.0, 0.0, -1.0),")
            w("    ),")
            w(");")
            w()

        if loads.has_pressure:
            write_pressure_load(
                w,
                map_name=map_name,
                load_case=load_case,
                pressure_fields=loads.pressure_fields,
            )
        if loads.has_wind:
            write_wind_load(w, map_name=map_name, wind_fields=loads.beam_winds)
        if loads.has_tuyau_wind:
            write_tuyau_wind_load(w, map_name=map_name, rows=loads.tuyau_winds)
        if loads.has_line_load:
            write_line_load(w, map_name=map_name, line_loads=loads.line_loads)

        if loads.has_nodal_forces:
            component_names = ("FX", "FY", "FZ", "MX", "MY", "MZ")
            w("# ----- Concentrated nodal forces -----")
            w("POINT_FORCE = AFFE_CHAR_MECA(")
            w("    MODELE=MODELE,")
            w("    FORCE_NODALE=(")
            for force in loads.nodal_forces:
                w("        _F(")
                w(f"            GROUP_NO='{map_name(f'GN_{force.node}')}',")
                for name, value in zip(component_names, force.components):
                    w(f"            {name}={float(value):.8E},")
                w("        ),")
            w("    ),")
            w(");")
            w()

        has_discrete_supports = (
            bool(ctx.contacts) or bool(ctx.links) or any(needs_discrete_element(s) for s in model.supports)
        )
        structural_groups = [
            group
            for group, present in (
                ("AllPipes", bool(ctx.pipe_straights or ctx.pipe_bends)),
                ("G_TUBE", bool(ctx.beam_elems)),
                ("G_BAR", bool(ctx.bar_elems)),
                ("G_CABLE", bool(ctx.cable_elems)),
            )
            if present
        ]
        if loads.has_temperature:
            write_thermal_load(
                w,
                map_name=map_name,
                load_case=load_case,
                temperature_fields=loads.temperature_fields,
                node_temperatures=loads.node_temperatures,
                affe_entries=affe_entries,
                is_nonlinear=ctx.is_nonlinear,
                varc_groups=structural_groups if has_discrete_supports else None,
            )

        w("# ----- Solve -----")
        excit_entries: list[str] = [f"        _F(CHARGE={char_name})," for char_name in active_bcs]
        for enabled, charge in (
            (load_case.gravity, "GRAVITY"),
            (loads.has_pressure, "PRESSURE"),
            (loads.has_wind, "WIND"),
            (loads.has_tuyau_wind, "WIND_TUY"),
            (loads.has_line_load, "LINELOAD"),
            (loads.has_nodal_forces, "POINT_FORCE"),
        ):
            if enabled:
                excit_entries.append(f"        _F(CHARGE={charge}),")

        if ctx.is_nonlinear:
            if ctx.contacts:
                # Mechanical loads act in full from the first increment; only the
                # temperature ramps over the load_step increments.
                w(
                    f"lst_inst = DEFI_LIST_REEL(DEBUT=0.0, "
                    f"INTERVALLE=_F(JUSQU_A=1.0, NOMBRE={math.ceil(1 / self.load_step)}));"
                )
            else:
                w("lst_inst = DEFI_LIST_REEL(VALE=(0.0, 1.0));")
            w("times = DEFI_LIST_INST(DEFI_LIST=_F(LIST_INST=lst_inst));")
            w()
            w("RESU = STAT_NON_LINE(")
            w("    MODELE=MODELE,")
            w("    CHAM_MATER=CHMAT,")
            w("    CARA_ELEM=CARA,")
            w("    EXCIT=(")
            for entry in excit_entries:
                w(entry)
            w("    ),")
            if ctx.cable_elems or ctx.contacts:
                elastic_groups: list[str] = []
                if ctx.pipe_straights or ctx.pipe_bends:
                    elastic_groups.append("AllPipes")
                if ctx.beam_elems:
                    elastic_groups.append("G_TUBE")
                if ctx.bar_elems:
                    elastic_groups.append("G_BAR")
                for support in model.supports:
                    if needs_discrete_element(support):
                        elastic_groups.append(discrete_support_group(support.node))
                elastic_groups.extend(link.group for link in ctx.links)
                w("    COMPORTEMENT=(")
                if elastic_groups:
                    w("        _F(")
                    w(f"            GROUP_MA={group_ma_value(elastic_groups, map_name)},")
                    w("            RELATION='ELAS',")
                    w("        ),")
                if ctx.cable_elems:
                    w("        _F(")
                    w(f"            GROUP_MA='{map_name('G_CABLE')}',")
                    w("            RELATION='CABLE',")
                    w("            DEFORMATION='GROT_GDEP',")
                    w("        ),")
                for contact in ctx.contacts:
                    w(f"        _F(GROUP_MA='{map_name(contact.group)}', RELATION='DIS_CHOC', RESI_INTE=1e-9),")
                w("    ),")
            else:
                w("    COMPORTEMENT=_F(")
                w("        TOUT='OUI',")
                w("        RELATION='ELAS',")
                w("    ),")
            w("    INCREMENT=_F(")
            w("        LIST_INST=times,")
            w("    ),")
            if ctx.contacts:
                # As tight as a load path (aster_contact.py): the default RESI_GLOB_RELA=1e-6 is
                # relative to the anchors' thermal reactions and left shoe forces ~30 N out of balance.
                w(f"    CONVERGENCE=_F(RESI_GLOB_RELA=1e-8, ITER_GLOB_MAXI={100 if ctx.cable_elems else 50}),")
            elif ctx.cable_elems:
                w("    CONVERGENCE=_F(ITER_GLOB_MAXI=100),")
            if ctx.cable_elems:
                w("    RECH_LINEAIRE=_F(METHODE='CORDE'),")
            w("    METHODE='NEWTON',")
            w(");")
        else:
            w("RESU = MECA_STATIQUE(")
            w("    MODELE=MODELE,")
            w("    CHAM_MATER=CHMAT,")
            w("    CARA_ELEM=CARA,")
            w("    EXCIT=(")
            for entry in excit_entries:
                w(entry)
            w("    ),")
            w(");")
        w()

    def _write_postprocessing(
        self,
        w: Callable[[str], None],
        ctx: _CommContext,
        active_bcs: list[str],
    ) -> None:
        w("# ----- Derived fields -----")
        w("RESU = CALC_CHAMP(")
        w("    reuse=RESU,")
        w("    RESULTAT=RESU,")
        w("    CONTRAINTE=('EFGE_ELNO', 'SIEF_ELNO'),")
        if ctx.has_pipe_stress:
            w("    CRITERES=('SIEQ_ELGA', 'SIEQ_ELNO'),")
        w("    FORCE='REAC_NODA',")
        w(");")
        w()
        beam_group = f"('{ctx.map_name('G_TUBE')}',)"
        if ctx.beam_stress:
            if not ctx.beam_elems:
                raise ValueError("Beam stress was requested for a model without beam elements.")
            # Frame members only: TUYAU_3M cannot compute SIPO_ELNO, and the
            # whole-model call above would fail on it (parse_sipo_table).
            w("RESU = CALC_CHAMP(")
            w("    reuse=RESU,")
            w("    RESULTAT=RESU,")
            w(f"    GROUP_MA={beam_group},")
            w("    CONTRAINTE=('SIPO_ELNO',),")
            w(");")
            w()

        w("# ----- Write MED results file -----")
        w("IMPR_RESU(")
        w("    FORMAT='MED',")
        w("    UNITE=80,")
        w("    RESU=_F(")
        w("        RESULTAT=RESU,")
        # A load-path history keeps every increment; a single-operation shoe
        # study keeps only its final state, in the MED file and in every table.
        if ctx.contacts and not ctx.native_path:
            w("        INST=1.0,")
        if ctx.has_pipe_stress:
            w("        CARA_ELEM=CARA,")
            w("        NOM_CHAM=('DEPL', 'SIEQ_ELGA', 'SIEQ_ELNO', 'EFGE_ELNO', 'REAC_NODA'),")
        else:
            w("        NOM_CHAM=('DEPL', 'EFGE_ELNO', 'REAC_NODA'),")
        w("    ),")
        w(");")
        w()

        include_final_instant = ctx.is_nonlinear and not ctx.native_path
        _write_result_table(
            w,
            table_name="TAB_EFFO",
            field_name="EFGE_ELNO",
            components="('N', 'VY', 'VZ', 'MT', 'MFY', 'MFZ')",
            unite=38,
            include_final_instant=include_final_instant,
        )
        _write_result_table(
            w,
            table_name="TAB_DEPL",
            field_name="DEPL",
            components="('DX', 'DY', 'DZ', 'DRX', 'DRY', 'DRZ')",
            unite=39,
            include_final_instant=include_final_instant,
        )
        _write_result_table(
            w,
            table_name="TAB_REAC",
            field_name="REAC_NODA",
            components="('DX', 'DY', 'DZ', 'DRX', 'DRY', 'DRZ')",
            unite=40,
            include_final_instant=include_final_instant,
        )
        if ctx.has_pipe_stress:
            _write_result_table(
                w,
                table_name="TAB_SIEQ",
                field_name="SIEQ_ELNO",
                components="('VMIS',)",
                unite=41,
                include_final_instant=include_final_instant,
            )
        if ctx.beam_stress:
            _write_result_table(
                w,
                table_name="TAB_SIPO",
                field_name="SIPO_ELNO",
                components="('SN', 'SMFY', 'SMFZ')",
                unite=43,
                scope=f"GROUP_MA={beam_group}",
                include_final_instant=include_final_instant,
            )

        if ctx.load_case.buckling is not None:
            # Must precede FIN(): FIN closes the jeveux memory manager and any
            # command after it fails with "memory manager is not started".
            if ctx.is_nonlinear:
                raise ValueError(
                    f"Operation {ctx.load_case.name!r}: buckling analysis is unsupported on a "
                    "nonlinear solve (contact or cable). The geometric stiffness is built from "
                    "a single SIEF_ELGA of a linear run, so on a nonlinear history it would "
                    "read one increment as if it were the whole prestress."
                )
            write_buckling_analysis(
                w,
                resolve_buckling_options(ctx.load_case.buckling),
                boundary_conditions=list(active_bcs),
            )
        if ctx.contacts:
            write_contact_tables(w, ctx.contacts, ctx.map_name, instant=None if ctx.native_path else 1.0)
        w("FIN();")

    def _write_comm(
        self,
        model: TubaModel,
        load_case: LoadCase,
        path: Path,
        *,
        name_map: Callable[[str], str] | None = None,
        beam_stress: bool = False,
    ) -> None:
        """Generate the Code_Aster command file for static piping analysis.

        Uses ``MODELISATION='TUYAU_3M'`` for pipe elements, ``'POU_D_T'`` for beams,
        ``'BARRE'`` for bars, and ``'CABLE'`` for cables.
        """
        ctx = self._build_comm_context(model, load_case, name_map=name_map, beam_stress=beam_stress)
        comm: list[str] = []

        def w(text: str = "") -> None:
            comm.append(text)

        self._write_mesh_and_model(w, ctx)
        affe_entries, loads = self._write_materials(w, ctx)
        self._write_cara_elem(w, ctx)
        active_bcs = self._write_boundary_conditions(w, ctx)
        self._write_loads_and_solve(w, ctx, loads, affe_entries, active_bcs)
        self._write_postprocessing(w, ctx, active_bcs)

        write_artifact_text(path, "\n".join(comm))
        logger.info("Wrote command file: %s", path)
