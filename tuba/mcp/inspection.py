"""Model inspection, clash classification, and verification payload builders for MCP."""

from __future__ import annotations

import json
from typing import Any, Dict, List

from tuba.model import TubaModel


def json_safe(value: Any) -> Any:
    """Best-effort JSON payload: literals pass through, anything else stringifies."""
    try:
        json.dumps(value)
        return value
    except (TypeError, ValueError):
        if isinstance(value, dict):
            return {str(key): json_safe(item) for key, item in value.items()}
        if isinstance(value, (list, tuple)):
            return [json_safe(item) for item in value]
        return repr(value)


def clash_warnings_for_new(
    model: TubaModel, *, element_ids: Any = (), node_ids: Any = ()
) -> List[Dict[str, Any]]:
    """Clash results touching freshly built records, for inline tool feedback."""
    from tuba.clash import ClashEngine

    engine = ClashEngine()
    return [
        clash.to_dict()
        for clash in engine.check_new(model, new_element_ids=element_ids, new_node_ids=node_ids)
    ]


def element_inspection(element: Any) -> Dict[str, Any]:
    """One element in the builder's vocabulary: route and station range included."""
    view: Dict[str, Any] = {
        "id": element.id,
        "type": element.type,
        "n1": element.n1,
        "n2": element.n2,
        "section": element.section,
        "material": element.material,
    }
    if element.type == "pipe_bend":
        view["bend_radius"] = element.bend_radius
        view["bend_angle"] = element.bend_angle
    if element.route_id is not None:
        view["route_id"] = element.route_id
    if element.station_start is not None:
        view["station_start"] = element.station_start
    if element.station_end is not None:
        view["station_end"] = element.station_end
    return view


def support_inspection(support: Any) -> Dict[str, Any]:
    """One support named the way ``add_support`` names it."""
    view: Dict[str, Any] = {"id": support.id, "node": support.node, "type": support.type}
    if support.direction:
        view["direction"] = support.direction
    if support.attached_to is not None:
        view["attached_to"] = support.attached_to
        if support.attachment_mode != "rigid_offset":
            view["attachment_mode"] = support.attachment_mode
            view["blocked_dof"] = support.blocked_dof
    if support.friction_coefficient:
        view["friction_coefficient"] = support.friction_coefficient
    return view


def route_inspection(model: TubaModel) -> Dict[str, Any]:
    """Route id -> its elements, section and material, and station span (min start, max end)."""
    routes: Dict[str, Any] = {}
    for element in model.elements:
        if element.route_id is None:
            continue
        route = routes.setdefault(
            element.route_id,
            {
                "elements": [],
                "section": element.section,
                "material": element.material,
                "station_start": None,
                "station_end": None,
            },
        )
        route["elements"].append(element.id)
        if element.station_start is not None:
            route["station_start"] = (
                element.station_start
                if route["station_start"] is None
                else min(route["station_start"], element.station_start)
            )
        if element.station_end is not None:
            route["station_end"] = (
                element.station_end
                if route["station_end"] is None
                else max(route["station_end"], element.station_end)
            )
    return routes


def attachment_points_inspection(group: Dict[str, Any]) -> Dict[str, str]:
    """A group's named attachment points, with the ``node:`` ref prefix stripped."""
    points = group.get("metadata", {}).get("attachment_points", {})
    return {
        name: (ref.split(":", 1)[1] if isinstance(ref, str) and ":" in ref else ref)
        for name, ref in points.items()
    }


def build_inspect_model_payload(
    model: TubaModel,
    *,
    project_root: str,
    studio: Dict[str, Any],
) -> Dict[str, Any]:
    """Serialize *model* in the builder/authored vocabulary for MCP inspection."""
    def mixed_records(records: Dict[str, Any]) -> Dict[str, Any]:
        return {
            key: {
                **record.to_dict(),
                **{
                    field: getattr(record, field)
                    for field in ("source_line", "source_call_line")
                    if getattr(record, field, None) is not None
                },
            }
            for key, record in records.items()
        }

    return {
        "project_root": project_root,
        "studio": studio,
        "project_name": model.project_name,
        "standard": model.standard,
        "nodes": {nid: node.coords.tolist() for nid, node in model.nodes.items()},
        "elements": [element_inspection(element) for element in model.elements],
        "supports": [support_inspection(support) for support in model.supports],
        "routes": route_inspection(model),
        "groups": {
            name: {
                "nodes": list(group.get("nodes", [])),
                "elements": list(group.get("elements", [])),
                "metadata": json_safe(dict(group.get("metadata", {}))),
                **(
                    {"attachment_points": attachment_points_inspection(group)}
                    if group.get("metadata", {}).get("attachment_points")
                    else {}
                ),
            }
            for name, group in model.groups.items()
        },
        "assembly_calls": [
            {"ref": call.get("ref"), "params": json_safe(dict(call.get("params", {})))}
            for call in model.assembly_calls
        ],
        "load_cases": {
            name: {
                "internal_pressure_mpa": lc.internal_pressure / 1e6,
                "temperature_celsius": lc.temperature,
                "gravity": lc.gravity,
                "nodal_forces_count": len(lc.nodal_forces),
            }
            for name, lc in {**model.load_cases, **model.operations}.items()
        },
        "materials": list(model.materials.keys()),
        "cad_assets": mixed_records(model.cad_assets),
        "imported_components": mixed_records(model.imported_components),
        "ports": mixed_records(model.ports),
        "analysis_regions": mixed_records(model.analysis_regions),
        "couplings": mixed_records(model.couplings),
        "mesh_groups": mixed_records(model.mesh_groups),
        "mesh_settings": json_safe(model.mesh_settings),
        "mesh_refinements": json_safe(model.mesh_refinements),
        "sections": list(model.sections.keys()),
    }


def build_check_clashes_payload(
    model: TubaModel,
    *,
    clearance_m: float = 0.0,
    include_self: bool = True,
    include_duplicate_nodes: bool = True,
) -> Dict[str, Any]:
    """Run join-aware clash detection and partition results for MCP reporting."""
    from tuba.clash import ClashEngine

    engine = ClashEngine()
    obstacle: List[Dict[str, Any]] = []
    self_clashes: List[Dict[str, Any]] = []
    duplicates: List[Dict[str, Any]] = []
    for clash in engine.check_all(model, clearance_m=clearance_m):
        kind = clash.metadata.get("check")
        if clash.right.kind == "obstacle":
            obstacle.append(clash.to_dict())
        elif kind == "duplicate_node":
            if include_duplicate_nodes:
                duplicates.append(clash.to_dict())
        elif include_self:
            self_clashes.append(clash.to_dict())
    return {
        "status": "success",
        "passed": not (obstacle or self_clashes or duplicates),
        "obstacle_clashes": obstacle,
        "self_clashes": self_clashes,
        "duplicate_nodes": duplicates,
        "counts": {
            "obstacle": len(obstacle),
            "self": len(self_clashes),
            "duplicate_nodes": len(duplicates),
        },
    }


def build_verify_model_payload(
    model: TubaModel,
    *,
    script_text: str,
    clearance_m: float = 0.0,
) -> Dict[str, Any]:
    """Run the cold-model verification gate and decorate its report for MCP."""
    from tuba.verify import verify_model as _verify

    report = _verify(model, clearance_m=clearance_m, script=script_text)
    payload = report.to_dict()
    payload["script_style_blocks_solve"] = bool(report.script_findings)
    payload["solve_ready"] = bool(report.passed and not report.script_findings)
    return payload
