"""Deterministic, evidence-backed physics diagnosis for piping design candidates.

Every quantity reported here comes strictly from the authored ``TubaModel``,
verified Code_Aster ``ResultState`` / ``AnalysisRun`` outputs, hydraulic
``CheckResult`` records, and geometric obstacle/bound extents. Proposed repair
directions are labeled as ``hypotheses_to_test`` and never presented as
verified outcomes.
"""

from __future__ import annotations

import json
import math
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from tuba.analysis.code_aster_artifacts import import_code_aster_artifacts
from tuba.analysis.derived import interpolate_allowable_stress
from tuba.analysis.provenance import SolverInputIdentity
from tuba.model import TubaModel
from tuba.physical import element_length
from tuba.refs import EntityRef

from .artifacts import ArtifactStore
from .contracts import CheckResult, json_copy
from .export import inspect_history

DIAGNOSIS_SCHEMA = "tuba.search.diagnosis.v1"
_AXES = (("X", 0), ("Y", 1), ("Z", 2))


def _is_finite(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def _vec3(values: Sequence[Any] | None) -> tuple[float, float, float] | None:
    if values is None or len(values) < 3:
        return None
    if not all(_is_finite(v) for v in values[:3]):
        return None
    return (float(values[0]), float(values[1]), float(values[2]))


def _norm3(vec: tuple[float, float, float]) -> float:
    return math.sqrt(vec[0] * vec[0] + vec[1] * vec[1] + vec[2] * vec[2])


def _dominant_axis(vec: tuple[float, float, float]) -> tuple[str | None, float]:
    mag = _norm3(vec)
    if mag <= 1e-12:
        return None, 0.0
    best_name, best_idx = max(_AXES, key=lambda item: abs(vec[item[1]]))
    comp = vec[best_idx]
    sign = "+" if comp >= 0 else "-"
    return f"{sign}{best_name}", round(abs(comp) / mag, 4)


def _node_coords(model: TubaModel, node_id: str) -> tuple[float, float, float] | None:
    node = model.nodes.get(node_id)
    if node is None:
        return None
    coords = getattr(node, "coords", None)
    if coords is None or len(coords) < 3:
        return None
    return (float(coords[0]), float(coords[1]), float(coords[2]))


def _source_line(obj: Any) -> int | None:
    if obj is None:
        return None
    for attr in ("source_line", "source_call_line"):
        line = getattr(obj, attr, None)
        if isinstance(line, int) and line > 0:
            return line
    return None


def _source_lines_for_refs(model: TubaModel, entity_refs: Sequence[str]) -> dict[str, int]:
    """Map entity references back to authored model.py line numbers when recorded."""
    elements_by_id = {e.id: e for e in model.elements}
    supports_by_id = {s.id: s for s in model.supports}
    supports_by_node: dict[str, list[Any]] = {}
    for sup in model.supports:
        supports_by_node.setdefault(sup.node, []).append(sup)

    lines: dict[str, int] = {}
    for raw in entity_refs:
        try:
            ref = EntityRef.parse(raw)
        except ValueError:
            continue
        if ref.kind == "element" and ref.id in elements_by_id:
            line = _source_line(elements_by_id[ref.id])
            if line is not None:
                lines[raw] = line
        elif ref.kind == "support" and ref.id in supports_by_id:
            line = _source_line(supports_by_id[ref.id])
            if line is not None:
                lines[raw] = line
        elif ref.kind == "node":
            node_line = _source_line(model.nodes.get(ref.id))
            if node_line is not None:
                lines[raw] = node_line
                continue
            for sup in supports_by_node.get(ref.id, ()):
                line = _source_line(sup)
                if line is not None:
                    lines[raw] = line
                    break
            if raw not in lines:
                for elem in model.elements:
                    if ref.id in (elem.n1, elem.n2):
                        line = _source_line(elem)
                        if line is not None:
                            lines[raw] = line
                            break
    return lines


def _check_dict(check: CheckResult | Mapping[str, Any]) -> dict[str, Any]:
    return check.to_dict() if isinstance(check, CheckResult) else dict(check)


def _exceedance_ratio(check: Mapping[str, Any]) -> float | None:
    measured = check.get("measured_value")
    limit = check.get("limit")
    comp = check.get("comparator")
    if not (_is_finite(measured) and _is_finite(limit)):
        return None
    m, lim = float(measured), float(limit)
    if comp == "max":
        if lim > 0:
            return round(m / lim, 4)
        return None
    if comp == "min":
        if m > 0:
            return round(lim / m, 4)
        return None
    return None


def _operation_delta_t(model: TubaModel, operation: str | None) -> float | None:
    if not operation:
        return None
    op = model.operations.get(operation) or model.load_cases.get(operation)
    if op is None:
        return None
    temp = getattr(op, "temperature", None)
    ref = getattr(op, "ref_temperature", 20.0)
    if _is_finite(temp) and _is_finite(ref):
        return float(temp) - float(ref)
    return None


def _connected_component_elements(model: TubaModel, start_node: str) -> list[Any]:
    """Return pipe elements reachable from *start_node* via shared pipe nodes."""
    adj: dict[str, list[Any]] = {}
    for elem in model.elements:
        if elem.type not in {"pipe_straight", "pipe_bend"}:
            continue
        adj.setdefault(elem.n1, []).append(elem)
        adj.setdefault(elem.n2, []).append(elem)

    visited_nodes = {start_node}
    visited_elems: dict[str, Any] = {}
    queue = [start_node]
    while queue:
        nid = queue.pop(0)
        for elem in adj.get(nid, ()):
            if elem.id in visited_elems:
                continue
            visited_elems[elem.id] = elem
            nxt = elem.n2 if elem.n1 == nid else elem.n1
            if nxt not in visited_nodes:
                visited_nodes.add(nxt)
                queue.append(nxt)
    return list(visited_elems.values())


def _run_thermal_growth(model: TubaModel, start_node: str, operation: str | None) -> dict[str, Any] | None:
    """Compute free thermal expansion vector of the pipe component attached to *start_node*."""
    elems = _connected_component_elements(model, start_node)
    if not elems:
        return None
    delta_t = _operation_delta_t(model, operation)
    start_xyz = _node_coords(model, start_node)
    if start_xyz is None:
        return None

    # Find the furthest anchor / endpoint on the same pipe component.
    comp_nodes = {n for e in elems for n in (e.n1, e.n2)}
    other_anchors = [
        s.node
        for s in model.supports
        if s.node in comp_nodes and s.node != start_node and s.type == "anchor"
    ]
    far_node = None
    if other_anchors:
        far_node = max(
            other_anchors,
            key=lambda nid: _norm3(
                tuple(_node_coords(model, nid)[i] - start_xyz[i] for i in range(3))  # type: ignore[index]
            ),
        )
    else:
        far_node = max(
            comp_nodes,
            key=lambda nid: _norm3(
                tuple(_node_coords(model, nid)[i] - start_xyz[i] for i in range(3))  # type: ignore[index]
            ),
        )

    far_xyz = _node_coords(model, far_node)
    if far_xyz is None:
        return None
    span = (far_xyz[0] - start_xyz[0], far_xyz[1] - start_xyz[1], far_xyz[2] - start_xyz[2])
    total_pipe_length = sum(element_length(model, e) for e in elems)
    straight_span = _norm3(span)

    mat_name = elems[0].material
    mat = model.materials.get(mat_name) if mat_name else None
    alpha = float(mat.alpha) if (mat is not None and _is_finite(mat.alpha)) else None

    growth_vec = None
    growth_mag = None
    if alpha is not None and delta_t is not None:
        growth_vec = tuple(round(alpha * delta_t * c, 6) for c in span)
        growth_mag = round(_norm3(growth_vec), 6)

    return {
        "from_node": start_node,
        "to_node": far_node,
        "span_vector_m": [round(c, 4) for c in span],
        "straight_span_m": round(straight_span, 4),
        "total_pipe_length_m": round(total_pipe_length, 4),
        "bend_count": sum(1 for e in elems if e.type == "pipe_bend"),
        "alpha_per_k": alpha,
        "delta_t_c": round(delta_t, 3) if delta_t is not None else None,
        "free_thermal_growth_m": list(growth_vec) if growth_vec is not None else None,
        "free_thermal_growth_mag_m": growth_mag,
    }


def _collect_contact_summary(runs: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    """Aggregate peak contact behavior per support_id across solved states."""
    summary: dict[str, dict[str, Any]] = {}
    for op, run in runs.items():
        states = getattr(run, "result_states", None) or (getattr(run, "result_state", None),)
        for state in states:
            if state is None:
                continue
            for support_id, contact in (getattr(state, "contact_results", None) or {}).items():
                tang = _norm3(_vec3(contact.tangential_force) or (0.0, 0.0, 0.0))
                util = float(contact.utilization) if _is_finite(contact.utilization) else None
                entry = summary.setdefault(
                    support_id,
                    {
                        "support_id": support_id,
                        "operation": op,
                        "statuses_seen": [],
                        "final_status": contact.status,
                        "max_normal_force_n": 0.0,
                        "max_tangential_force_n": 0.0,
                        "max_utilization": None,
                        "lifted_off": False,
                        "slid": False,
                        "over_limit": False,
                    },
                )
                if contact.status not in entry["statuses_seen"]:
                    entry["statuses_seen"].append(contact.status)
                entry["final_status"] = contact.status
                if _is_finite(contact.normal_force):
                    entry["max_normal_force_n"] = max(entry["max_normal_force_n"], round(float(contact.normal_force), 3))
                entry["max_tangential_force_n"] = max(entry["max_tangential_force_n"], round(tang, 3))
                if util is not None:
                    prev = entry["max_utilization"]
                    entry["max_utilization"] = round(util if prev is None else max(prev, util), 4)
                    if util > 1.0001:
                        entry["over_limit"] = True
                if contact.status == "open":
                    entry["lifted_off"] = True
                elif contact.status == "sliding":
                    entry["slid"] = True
    return summary


def _reaction_attributions(
    model: TubaModel,
    checks: Sequence[dict[str, Any]],
    runs: Mapping[str, Any],
    contact_by_support: Mapping[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """Attribute failing (or peak) node reactions to thermal growth and restraints."""
    target_pairs: list[tuple[str, str]] = []
    for check in checks:
        if check["verdict"] != "fail":
            continue
        op = check.get("operation")
        cid = str(check.get("constraint_id", ""))
        qty = str((check.get("details") or {}).get("quantity", ""))
        is_reac = "reaction" in qty or "force" in cid or "moment" in cid
        if not (op and is_reac and op in runs):
            continue
        for raw_ref in check.get("entity_refs") or ():
            try:
                parsed = EntityRef.parse(raw_ref)
            except ValueError:
                continue
            if parsed.kind == "node" and (op, parsed.id) not in target_pairs:
                target_pairs.append((op, parsed.id))

    # If no reaction failed, include the single highest-force supported node per operation.
    if not target_pairs:
        for op, run in runs.items():
            state = getattr(run, "result_state", None)
            if state is None:
                continue
            best_node, best_mag = None, -1.0
            for nid, vec in (state.node_reactions or {}).items():
                f = _vec3(vec)
                if f is None:
                    continue
                mag = _norm3(f)
                if mag > best_mag:
                    best_mag, best_node = mag, nid
            if best_node and best_mag > 0:
                target_pairs.append((op, best_node))

    attributions: list[dict[str, Any]] = []
    supports_by_node: dict[str, list[Any]] = {}
    for sup in model.supports:
        supports_by_node.setdefault(sup.node, []).append(sup)

    for op, node_id in target_pairs[:6]:
        run = runs.get(op)
        state = getattr(run, "result_state", None) if run is not None else None
        raw_reac = (state.node_reactions or {}).get(node_id) if state is not None else None
        if raw_reac is None:
            continue
        f_vec = _vec3(raw_reac[:3])
        m_vec = _vec3(raw_reac[3:6]) if len(raw_reac) >= 6 else None
        if f_vec is None:
            continue

        f_mag = _norm3(f_vec)
        m_mag = _norm3(m_vec) if m_vec is not None else None
        f_axis, f_share = _dominant_axis(f_vec)
        m_axis, m_share = _dominant_axis(m_vec) if m_vec is not None else (None, 0.0)

        thermal = _run_thermal_growth(model, node_id, op)
        alignment = None
        if thermal and thermal.get("free_thermal_growth_m") and f_mag > 1e-9:
            g = tuple(float(v) for v in thermal["free_thermal_growth_m"])
            g_mag = _norm3(g)
            if g_mag > 1e-12:
                dot = abs(f_vec[0] * g[0] + f_vec[1] * g[1] + f_vec[2] * g[2])
                alignment = round(dot / (f_mag * g_mag), 4)

        # Interior supports on the same connected pipe component.
        comp_elems = _connected_component_elements(model, node_id)
        comp_nodes = {n for e in comp_elems for n in (e.n1, e.n2)}
        interior_supports = []
        for sup in model.supports:
            if sup.node not in comp_nodes or sup.node == node_id:
                continue
            item = {
                "support_id": sup.id,
                "node": sup.node,
                "type": sup.type,
                "direction": list(sup.direction) if getattr(sup, "direction", None) is not None else None,
                "friction_coefficient": getattr(sup, "friction_coefficient", None),
                "attached_to": getattr(sup, "attached_to", None),
                "source_line": _source_line(sup),
            }
            if sup.id in contact_by_support:
                item["contact"] = contact_by_support[sup.id]
            interior_supports.append(item)

        attributions.append(
            {
                "operation": op,
                "node_id": node_id,
                "coords_m": list(_node_coords(model, node_id) or ()),
                "force_n": [round(c, 3) for c in f_vec],
                "force_magnitude_n": round(f_mag, 3),
                "dominant_force_axis": f_axis,
                "dominant_force_share": f_share,
                "moment_nm": [round(c, 3) for c in m_vec] if m_vec is not None else None,
                "moment_magnitude_nm": round(m_mag, 3) if m_mag is not None else None,
                "dominant_moment_axis": m_axis,
                "dominant_moment_share": m_share,
                "thermal_growth": thermal,
                "thermal_force_alignment_cos": alignment,
                "node_supports": [
                    {
                        "support_id": s.id,
                        "type": s.type,
                        "source_line": _source_line(s),
                    }
                    for s in supports_by_node.get(node_id, ())
                ],
                "connected_interior_supports": interior_supports[:8],
            }
        )
    return attributions


def _element_temperature_c(model: TubaModel, op_name: str, elem: Any) -> float | None:
    """Resolve an element's metal temperature [C] from Operation fields, fluid mapping, or scalar case."""
    op = model.operations.get(op_name)
    if op is not None:
        flm = (getattr(op, "metadata", None) or {}).get("fluid_load_mapping") or {}
        for row in flm.get("elements") or ():
            if isinstance(row, Mapping) and row.get("element_id") == elem.id and _is_finite(row.get("wall_temperature_c")):
                return float(row["wall_temperature_c"])
        field_temps: list[float] = []
        for fld in getattr(op, "fields", None) or ():
            qty = getattr(fld, "quantity", None) if not isinstance(fld, Mapping) else fld.get("quantity")
            val = getattr(fld, "value", None) if not isinstance(fld, Mapping) else fld.get("value")
            if qty != "temperature" or not _is_finite(val):
                continue
            eids = getattr(fld, "element_ids", None) if not isinstance(fld, Mapping) else fld.get("element_ids")
            nids = getattr(fld, "node_ids", None) if not isinstance(fld, Mapping) else fld.get("node_ids")
            if (eids and elem.id in eids) or (nids and (elem.n1 in nids or elem.n2 in nids)):
                field_temps.append(float(val))
        if field_temps:
            return max(field_temps)
        temp = getattr(op, "temperature", None)
        return float(temp) if _is_finite(temp) else None
    lc = model.load_cases.get(op_name)
    if lc is not None:
        temp = lc.get("temperature") if isinstance(lc, Mapping) else getattr(lc, "temperature", None)
        return float(temp) if _is_finite(temp) else None
    return None


def _stress_and_displacement_summary(model: TubaModel, runs: Mapping[str, Any]) -> dict[str, Any]:
    elements_by_id = {e.id: e for e in model.elements}
    stress_rows: list[dict[str, Any]] = []
    peak_disp: dict[str, Any] | None = None

    for op, run in runs.items():
        state = getattr(run, "result_state", None)
        if state is None:
            continue
        for nid, disp in (state.node_displacements or {}).items():
            vec = _vec3(disp)
            if vec is None:
                continue
            mag = _norm3(vec)
            if peak_disp is None or mag > peak_disp["magnitude_m"]:
                axis, share = _dominant_axis(vec)
                peak_disp = {
                    "operation": op,
                    "node_id": nid,
                    "coords_m": list(_node_coords(model, nid) or ()),
                    "displacement_m": [round(c, 6) for c in vec],
                    "magnitude_m": round(mag, 6),
                    "dominant_axis": axis,
                    "dominant_share": share,
                }
        for elem_id, payload in (state.element_results or {}).items():
            if not isinstance(payload, Mapping):
                continue
            vmis = payload.get("max_von_mises")
            if vmis is None:
                vmis = payload.get("von_mises")
            max_bend = None
            max_torsion = None
            for end_key in ("forces_n1", "forces_n2"):
                vec = payload.get(end_key)
                if isinstance(vec, Sequence) and len(vec) >= 6 and all(_is_finite(v) for v in vec[:6]):
                    bend = math.hypot(float(vec[4]), float(vec[5]))
                    tors = abs(float(vec[3]))
                    max_bend = bend if max_bend is None else max(max_bend, bend)
                    max_torsion = tors if max_torsion is None else max(max_torsion, tors)
            if not _is_finite(vmis) and max_bend is None:
                continue
            elem = elements_by_id.get(elem_id)
            op_temp = _element_temperature_c(model, op, elem) if elem is not None else None
            allowable_pa = (
                interpolate_allowable_stress(model, elem.material, op_temp)
                if (elem is not None and op_temp is not None)
                else None
            )
            stress_ratio = (
                round(float(vmis) / allowable_pa, 4)
                if (_is_finite(vmis) and allowable_pa is not None and allowable_pa > 0)
                else None
            )
            stress_rows.append(
                {
                    "operation": op,
                    "element_id": elem_id,
                    "element_type": elem.type if elem else None,
                    "section": elem.section if elem else None,
                    "length_m": round(element_length(model, elem), 4) if elem else None,
                    "source_line": _source_line(elem),
                    "max_von_mises_pa": round(float(vmis), 2) if _is_finite(vmis) else None,
                    "user_allowable_stress_pa": round(float(allowable_pa), 2) if allowable_pa is not None else None,
                    "user_stress_ratio": stress_ratio,
                    "max_bending_moment_nm": round(max_bend, 3) if max_bend is not None else None,
                    "max_torsion_nm": round(max_torsion, 3) if max_torsion is not None else None,
                }
            )

    stress_rows.sort(
        key=lambda row: (
            row["max_von_mises_pa"] if row["max_von_mises_pa"] is not None else -1.0,
            row["max_bending_moment_nm"] if row["max_bending_moment_nm"] is not None else -1.0,
        ),
        reverse=True,
    )
    return {
        "top_stressed_elements": stress_rows[:6],
        "peak_displacement": peak_disp,
    }


def _corridor_headroom(
    model: TubaModel,
    centerline_bounds_m: Sequence[Sequence[float]] | None = None,
) -> dict[str, Any]:
    """Compute available clearance around the pipe envelope in all 6 cardinal directions."""
    pipe_nodes = [
        _node_coords(model, nid)
        for e in model.elements
        if e.type in {"pipe_straight", "pipe_bend"}
        for nid in (e.n1, e.n2)
    ]
    pts = [p for p in pipe_nodes if p is not None]
    if not pts:
        return {"pipe_bounds_m": None, "directions": {}}

    pmin = [min(p[i] for p in pts) for i in range(3)]
    pmax = [max(p[i] for p in pts) for i in range(3)]

    directions: dict[str, dict[str, Any]] = {}
    for axis_name, idx in _AXES:
        for sign, key in ((1, f"+{axis_name}"), (-1, f"-{axis_name}")):
            bound_clear: float | None = None
            if (
                centerline_bounds_m is not None
                and len(centerline_bounds_m) == 2
                and len(centerline_bounds_m[0]) >= 3
                and len(centerline_bounds_m[1]) >= 3
            ):
                if sign > 0:
                    bound_clear = float(centerline_bounds_m[1][idx]) - pmax[idx]
                else:
                    bound_clear = pmin[idx] - float(centerline_bounds_m[0][idx])

            obs_clear: float | None = None
            blocking_obs: str | None = None
            other_axes = [j for j in range(3) if j != idx]
            for obs in model.obstacles:
                omin = obs.get("min_point")
                omax = obs.get("max_point")
                if not (isinstance(omin, Sequence) and isinstance(omax, Sequence) and len(omin) >= 3 and len(omax) >= 3):
                    continue
                # Consider obstacles whose projection overlaps the pipe envelope on orthogonal axes.
                overlaps_orth = all(float(omax[j]) >= pmin[j] - 0.15 and float(omin[j]) <= pmax[j] + 0.15 for j in other_axes)
                if not overlaps_orth:
                    continue
                gap = (float(omin[idx]) - pmax[idx]) if sign > 0 else (pmin[idx] - float(omax[idx]))
                if gap >= -1e-6 and (obs_clear is None or gap < obs_clear):
                    obs_clear = gap
                    blocking_obs = str(obs.get("id", "obstacle"))

            effective = None
            limiting = None
            if bound_clear is not None and obs_clear is not None:
                if bound_clear <= obs_clear:
                    effective, limiting = bound_clear, "centerline_bounds"
                else:
                    effective, limiting = obs_clear, f"obstacle:{blocking_obs}"
            elif bound_clear is not None:
                effective, limiting = bound_clear, "centerline_bounds"
            elif obs_clear is not None:
                effective, limiting = obs_clear, f"obstacle:{blocking_obs}"

            directions[key] = {
                "available_m": round(max(0.0, effective), 4) if effective is not None else None,
                "limiting_factor": limiting,
                "bound_headroom_m": round(bound_clear, 4) if bound_clear is not None else None,
                "nearest_obstacle_m": round(obs_clear, 4) if obs_clear is not None else None,
                "nearest_obstacle_id": blocking_obs,
            }

    return {
        "pipe_bounds_m": [[round(v, 4) for v in pmin], [round(v, 4) for v in pmax]],
        "directions": directions,
    }


def _clash_and_hydraulic_summaries(checks: Sequence[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    clashes: list[dict[str, Any]] = []
    hydraulics: list[dict[str, Any]] = []
    for check in checks:
        details = check.get("details") or {}
        if check.get("basis") in {"pandapipes", "openmodelica"}:
            hydraulics.append(
                {
                    "constraint_id": check["constraint_id"],
                    "verdict": check["verdict"],
                    "basis": check["basis"],
                    "measured_value": check.get("measured_value"),
                    "limit": check.get("limit"),
                    "unit": check.get("unit"),
                    "comparator": check.get("comparator"),
                    "exceedance_ratio": _exceedance_ratio(check),
                    "entity_refs": list(check.get("entity_refs") or ()),
                }
            )
        for item in details.get("clashes") or ():
            if not isinstance(item, Mapping):
                continue
            clashes.append(
                {
                    "constraint_id": check["constraint_id"],
                    "operation": check.get("operation") or "cold",
                    "left": item.get("left"),
                    "right": item.get("right"),
                    "severity": item.get("severity"),
                    "distance_m": item.get("distance_m"),
                    "penetration_m": item.get("penetration_m"),
                    "location": item.get("location"),
                }
            )
    return clashes, hydraulics


def _hydraulic_bottlenecks(
    model: TubaModel,
    hydraulics: Sequence[dict[str, Any]],
    process_review: Mapping[str, Any] | None,
) -> dict[str, Any]:
    """Attribute hydraulic velocity and pressure-drop bottlenecks from verified pandapipes/OpenModelica outputs."""
    elements_by_id = {e.id: e for e in model.elements}
    velocity_limits: dict[str, float] = {}
    for item in hydraulics:
        cid = str(item.get("constraint_id", ""))
        if cid.startswith("flow.velocity.") and _is_finite(item.get("limit")):
            for ref in item.get("entity_refs") or ():
                if isinstance(ref, str) and ref.startswith("element:"):
                    velocity_limits[ref.removeprefix("element:")] = float(item["limit"])
    fallback_v_max = next(
        (float(h["limit"]) for h in hydraulics if str(h.get("constraint_id", "")).startswith("flow.velocity.") and _is_finite(h.get("limit"))),
        None,
    )

    segments_raw = (process_review or {}).get("segments") or ()
    seg_rows: list[dict[str, Any]] = []
    total_dp = 0.0
    for seg in segments_raw:
        if not isinstance(seg, Mapping):
            continue
        eid = seg.get("element_id")
        vel = seg.get("velocity_m_s")
        p_in = seg.get("inlet_pressure_pa")
        p_out = seg.get("outlet_pressure_pa")
        dp = (float(p_in) - float(p_out)) if (_is_finite(p_in) and _is_finite(p_out)) else None
        if dp is not None and dp > 0:
            total_dp += dp
        elem = elements_by_id.get(str(eid)) if eid else None
        sec = model.sections.get(elem.section) if elem else None
        bore_id_m = float(getattr(sec, "ID", 0.0)) if sec is not None else None
        v_lim = velocity_limits.get(str(eid), fallback_v_max) if eid else fallback_v_max
        req_id_m = None
        if bore_id_m and bore_id_m > 0 and _is_finite(vel) and float(vel) > 0 and v_lim and v_lim > 0:
            req_id_m = bore_id_m * math.sqrt(float(vel) / v_lim)
        seg_rows.append(
            {
                "segment_id": seg.get("segment_id"),
                "element_id": eid,
                "section": elem.section if elem else None,
                "bore_id_m": round(bore_id_m, 5) if bore_id_m else None,
                "velocity_m_s": round(float(vel), 4) if _is_finite(vel) else None,
                "velocity_limit_m_s": round(v_lim, 4) if v_lim else None,
                "required_min_id_m": round(req_id_m, 5) if req_id_m else None,
                "pressure_drop_pa": round(dp, 2) if dp is not None else None,
                "mass_flow_kg_s": round(float(seg["mass_flow_kg_s"]), 4) if _is_finite(seg.get("mass_flow_kg_s")) else None,
                "source_line": _source_line(elem),
            }
        )

    for row in seg_rows:
        dp = row.get("pressure_drop_pa")
        row["pressure_drop_share"] = round(dp / total_dp, 4) if (dp is not None and total_dp > 1e-6) else None

    seg_rows.sort(
        key=lambda r: (
            (r["velocity_m_s"] or 0.0) / (r["velocity_limit_m_s"] or 1.0),
            r["pressure_drop_pa"] or 0.0,
        ),
        reverse=True,
    )
    return {
        "basis": (process_review or {}).get("basis"),
        "total_pipe_pressure_drop_pa": round(total_dp, 2) if seg_rows else None,
        "top_segments": seg_rows[:6],
    }


def _build_hypotheses(
    governing: Sequence[dict[str, Any]],
    reactions: Sequence[dict[str, Any]],
    stress_disp: Mapping[str, Any],
    corridor: Mapping[str, Any],
    clashes: Sequence[dict[str, Any]],
    hydraulics: Sequence[dict[str, Any]],
    contacts: Mapping[str, dict[str, Any]],
    hydraulic_bottlenecks: Mapping[str, Any] | None = None,
) -> list[str]:
    """Synthesize concrete, measurement-grounded repair hypotheses to test next."""
    notes: list[str] = []

    if clashes:
        worst = max(clashes, key=lambda c: float(c.get("penetration_m") or 0.0))
        notes.append(
            f"Clash in {worst['operation']}: {worst.get('left')} vs {worst.get('right')} "
            f"(penetration {worst.get('penetration_m')} m at {worst.get('location')}). "
            "Reroute or shift the clashing leg clear of the obstacle before optimizing stress."
        )

    hydraulic_fails = [h for h in hydraulics if h["verdict"] == "fail"]
    if hydraulic_fails:
        top_segs = (hydraulic_bottlenecks or {}).get("top_segments") or []
        vel_fails = [h for h in hydraulic_fails if str(h["constraint_id"]).startswith("flow.velocity.")]
        if vel_fails and top_segs and top_segs[0].get("required_min_id_m"):
            s0 = top_segs[0]
            notes.append(
                f"Hydraulic velocity on {s0.get('element_id') or s0.get('segment_id')} is "
                f"{s0['velocity_m_s']:.2f} m/s vs max {s0['velocity_limit_m_s']:.2f} m/s "
                f"(current ID={s0['bore_id_m'] * 1000.0:.1f} mm); continuity requires "
                f"ID >= {s0['required_min_id_m'] * 1000.0:.1f} mm at current flow (step up nominal pipe bore)."
            )
        else:
            top_h = hydraulic_fails[0]
            notes.append(
                f"Hydraulic limit failed ({top_h['constraint_id']}: {top_h['measured_value']} vs "
                f"{top_h['comparator']} {top_h['limit']} {top_h['unit']}). Avoid shrinking pipe ID or adding "
                "unnecessary elbows; test a larger nominal bore or shorter route."
            )
        p_fails = [h for h in hydraulic_fails if h["constraint_id"] in {"flow.source_pressure", "flow.sink_pressure"}]
        if p_fails:
            pf = p_fails[0]
            over_kpa = (
                abs(float(pf["measured_value"]) - float(pf["limit"])) / 1000.0
                if _is_finite(pf.get("measured_value")) and _is_finite(pf.get("limit"))
                else None
            )
            over_hint = f" (overrun {over_kpa:.1f} kPa)" if over_kpa is not None else ""
            notes.append(
                f"Hydraulic pressure budget failed ({pf['constraint_id']}{over_hint}); "
                "increasing pipe bore cuts frictional dP ~ 1/D^5, though a larger pipe increases thermal anchor thrust."
            )

    for attr in reactions:
        node = attr["node_id"]
        f_mag = attr["force_magnitude_n"]
        axis = attr["dominant_force_axis"]
        share = attr["dominant_force_share"]
        align = attr.get("thermal_force_alignment_cos")
        tg = attr.get("thermal_growth") or {}
        growth_mm = (
            round(float(tg["free_thermal_growth_mag_m"]) * 1000.0, 1)
            if _is_finite(tg.get("free_thermal_growth_mag_m"))
            else None
        )
        # Find best orthogonal expansion direction with positive headroom.
        dirs = corridor.get("directions") or {}
        orth_candidates = []
        if axis:
            axis_letter = axis[-1]
            for d_key, d_info in dirs.items():
                if d_key[-1] != axis_letter and _is_finite(d_info.get("available_m")) and float(d_info["available_m"]) > 0.15:
                    orth_candidates.append((d_key, float(d_info["available_m"]), d_info.get("limiting_factor")))
        orth_candidates.sort(key=lambda item: item[1], reverse=True)

        if align is not None and align >= 0.75 and growth_mm is not None:
            headroom_hint = ""
            if orth_candidates:
                best_dir, best_m, best_lim = orth_candidates[0]
                headroom_hint = f" Available orthogonal headroom: {best_dir} has {best_m:.2f} m (limited by {best_lim})."
            notes.append(
                f"Node {node} reaction |F| = {f_mag:.0f} N is {int(round(share * 100))}% along {axis} "
                f"(cos={align:.2f} with {growth_mm:.1f} mm free thermal growth over {tg.get('straight_span_m')} m). "
                f"Test adding or deepening an expansion offset/loop perpendicular to {axis}.{headroom_hint}"
            )
            if hydraulic_fails or any(h["verdict"] == "pass" and (h.get("exceedance_ratio") or 0) > 0.85 for h in hydraulics):
                notes.append(
                    "Cross-domain trade-off: hydraulic checks are active/tight, so increase loop flexibility "
                    "rather than reducing pipe diameter."
                )

        # Check interior supports that may be locking thermal travel.
        sticking = [
            s for s in attr.get("connected_interior_supports") or ()
            if s.get("type") == "guide" or (s.get("contact") or {}).get("over_limit")
        ]
        if sticking and any(g["verdict"] == "fail" for g in governing):
            sup_names = ", ".join(f"{s['support_id']}({s['type']}@{s['node']})" for s in sticking[:3])
            notes.append(
                f"Interior restraints on the hot run ({sup_names}) restrict lateral/axial motion; "
                "verify guide spacing and direction do not lock the expansion loop."
            )

    for sid, cinfo in contacts.items():
        if cinfo.get("over_limit"):
            notes.append(
                f"Support {sid} exceeded its Coulomb friction limit (max u = {cinfo['max_utilization']}); "
                "inspect normal load or reduce friction coefficient / guide restraint."
            )
        elif cinfo.get("lifted_off"):
            notes.append(
                f"Support {sid} lifted off (status=open) during the load path; verify vertical hold-down or hanger travel."
            )

    top_stress = (stress_disp.get("top_stressed_elements") or [])[:1]
    if top_stress and any(g["verdict"] == "fail" for g in governing):
        el = top_stress[0]
        if el.get("max_von_mises_pa") is not None:
            line_hint = f" (model.py:{el['source_line']})" if el.get("source_line") else ""
            ratio_hint = (
                f", user reference ratio {el['user_stress_ratio']:.2f}x"
                if el.get("user_stress_ratio") is not None
                else ""
            )
            notes.append(
                f"Peak FE Von Mises stress concentrates at {el['element_id']} ({el['element_type']}{line_hint}, "
                f"{el['max_von_mises_pa'] / 1e6:.1f} MPa{ratio_hint}); larger bend radius or longer flexible legs reduce bending strain."
            )

    if not notes and not any(g["verdict"] in {"fail", "unknown"} for g in governing):
        notes.append("All declared checks passed on verified solver evidence; focus next revisions on reducing route length, bend count, or support count.")
    return notes


def diagnose_candidate_run(
    model: TubaModel,
    checks: Sequence[CheckResult | Mapping[str, Any]],
    *,
    runs: Mapping[str, Any] | None = None,
    centerline_bounds_m: Sequence[Sequence[float]] | None = None,
    process_review: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Produce a compact, deterministic physics diagnosis packet from real model and solver data."""
    solved_runs = dict(runs or {})
    norm_checks = [_check_dict(c) for c in checks]

    passed = sum(1 for c in norm_checks if c["verdict"] == "pass")
    failed = sum(1 for c in norm_checks if c["verdict"] == "fail")
    unknown = sum(1 for c in norm_checks if c["verdict"] == "unknown")

    governing: list[dict[str, Any]] = []
    for c in norm_checks:
        if c["verdict"] not in {"fail", "unknown"}:
            continue
        refs = tuple(c.get("entity_refs") or ())
        governing.append(
            {
                "constraint_id": c["constraint_id"],
                "verdict": c["verdict"],
                "required": bool(c.get("required", True)),
                "basis": c.get("basis"),
                "operation": c.get("operation"),
                "reason_code": c.get("reason_code"),
                "message": c.get("message"),
                "entity_refs": list(refs),
                "source_lines": _source_lines_for_refs(model, refs),
                "measured_value": c.get("measured_value"),
                "limit": c.get("limit"),
                "unit": c.get("unit"),
                "comparator": c.get("comparator"),
                "exceedance_ratio": _exceedance_ratio(c),
            }
        )
    governing.sort(
        key=lambda row: (
            0 if row["required"] else 1,
            0 if row["verdict"] == "fail" else 1,
            -(row["exceedance_ratio"] if row["exceedance_ratio"] is not None else 0.0),
        )
    )

    contacts = _collect_contact_summary(solved_runs)
    reactions = _reaction_attributions(model, norm_checks, solved_runs, contacts)
    stress_disp = _stress_and_displacement_summary(model, solved_runs)
    corridor = _corridor_headroom(model, centerline_bounds_m=centerline_bounds_m)
    clashes, hydraulics = _clash_and_hydraulic_summaries(norm_checks)
    hyd_bottlenecks = _hydraulic_bottlenecks(model, hydraulics, process_review)
    hypotheses = _build_hypotheses(
        governing,
        reactions,
        stress_disp,
        corridor,
        clashes,
        hydraulics,
        contacts,
        hyd_bottlenecks,
    )

    if failed > 0:
        status = "cold_rejected" if (not solved_runs and not process_review) else "constraint_violation"
    elif unknown > 0:
        status = "incomplete_evidence"
    else:
        status = "feasible"

    return json_copy(
        {
            "schema": DIAGNOSIS_SCHEMA,
            "status": status,
            "summary": {
                "passed_checks": passed,
                "failed_checks": failed,
                "unknown_checks": unknown,
                "worst_constraint_id": governing[0]["constraint_id"] if governing else None,
                "worst_exceedance_ratio": governing[0]["exceedance_ratio"] if governing else None,
                "solved_operations": sorted(solved_runs),
            },
            "governing_failures": governing,
            "reaction_attribution": reactions,
            "stress_and_flexibility": stress_disp,
            "contact_summary": list(contacts.values()),
            "corridor_headroom": corridor,
            "clashes": clashes,
            "hydraulics": hydraulics,
            "hydraulic_bottlenecks": hyd_bottlenecks,
            "hypotheses_to_test": hypotheses,
        }
    )


def diagnose_recorded_candidate(
    run_dir: Path,
    candidate_id: str,
    *,
    evaluation_id: str | None = None,
) -> dict[str, Any]:
    """Re-import verified native artifacts for a retained candidate and compute its diagnosis."""
    archive = ArtifactStore(Path(run_dir).absolute())
    snapshot = inspect_history(run_dir, candidate_id=candidate_id)
    if not snapshot["candidates"]:
        raise ValueError(f"Unknown candidate: {candidate_id}")
    row = snapshot["candidates"][0]
    build = row.get("build")
    if not build or not build.get("model_ref"):
        return json_copy(
            {
                "schema": DIAGNOSIS_SCHEMA,
                "candidate_id": candidate_id,
                "status": "build_failed",
                "summary": {
                    "passed_checks": 0,
                    "failed_checks": 0,
                    "unknown_checks": 0,
                    "worst_constraint_id": None,
                    "worst_exceedance_ratio": None,
                    "solved_operations": [],
                },
                "governing_failures": [],
                "decisions": row.get("decisions", []),
                "hypotheses_to_test": ["Candidate model.py failed before building a valid TubaModel; fix the build error first."],
            }
        )

    model = TubaModel.from_dict(json.loads(archive.path(build["model_ref"]).read_text(encoding="utf-8")))
    evaluations = row.get("evaluations") or []
    evaluation = (
        next((e for e in evaluations if e["id"] == evaluation_id), None)
        if evaluation_id
        else (evaluations[-1] if evaluations else None)
    )
    checks = evaluation.get("checks", []) if evaluation else []

    runs: dict[str, Any] = {}
    if evaluation:
        attempt_id = evaluation["attempt_id"]
        op_events = [
            e["payload"]
            for e in snapshot["events"]
            if e["candidate_id"] == candidate_id
            and e["kind"] in {"operation.completed", "operation.reused"}
            and e["payload"].get("attempt_id") == attempt_id
        ]
        identities = build.get("solver_identities") or {}
        for payload in op_events:
            op = payload.get("operation")
            art_dir = payload.get("artifact_dir")
            raw_id = identities.get(op)
            if not (op and art_dir and raw_id):
                continue
            try:
                expected_id = SolverInputIdentity.from_dict(raw_id)
                runs[op] = import_code_aster_artifacts(
                    model=model,
                    work_dir=archive.path(art_dir),
                    expected_identity=expected_id,
                )
            except Exception:
                # If sealed artifact import fails, leave operation absent rather than fabricating results.
                continue

    process_review = None
    if evaluation:
        pr_path = archive.path(f"attempts/{evaluation['attempt_id']}/process_review.json")
        if pr_path.is_file():
            try:
                process_review = json.loads(pr_path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                process_review = None

    reqs = (snapshot.get("run") or {}).get("requirements") or {}
    bounds = reqs.get("centerline_bounds_m")
    packet = diagnose_candidate_run(
        model,
        checks,
        runs=runs,
        centerline_bounds_m=bounds,
        process_review=process_review,
    )
    packet["candidate_id"] = candidate_id
    packet["evaluation_id"] = evaluation["id"] if evaluation else None
    packet["outcome"] = row.get("outcome")
    return packet
