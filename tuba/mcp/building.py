"""Transactional rack, pipe-run, load-case, and patch builders for MCP."""

from __future__ import annotations

from typing import Any, Callable, Dict, List, Optional

from tuba.assemblies import RackCorner, RackRow
from tuba.builder import BuildStep, PipeRunRecipe
from tuba.mcp.inspection import clash_warnings_for_new
from tuba.model import TubaModel
from tuba.patches import ModelPatch, ModelTransaction


def parse_shoe_specs(shoes: Optional[List[Dict[str, Any]]], bays: int) -> List[tuple]:
    """Shoe entries to ``(pipe node id, station)`` pairs, or a usage error."""
    shoe_specs: List[tuple] = []
    for entry in shoes or []:
        try:
            shoe_specs.append((entry["node"], int(entry["station"])))
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(
                f"Each shoe needs {{'node': <pipe node id>, 'station': <0..{bays}>}}, got {entry!r}."
            ) from exc
    return shoe_specs


def check_shoes_centred(model: TubaModel, row: Any, shoe_specs: List[tuple]) -> None:
    """Refuse pipe nodes that do not ride the row's hanger midpoints."""
    for pipe_node, station in shoe_specs:
        if pipe_node not in model.nodes:
            raise ValueError(f"Shoe pipe node {pipe_node!r} does not exist in the model.")
        here = model.nodes[pipe_node].coords
        want = row.station_point(station)
        if abs(float(here[0]) - want[0]) > 1e-3 or abs(float(here[1]) - want[1]) > 1e-3:
            raise ValueError(
                f"Pipe node {pipe_node!r} at [{here[0]:.4f}, {here[1]:.4f}] is not above "
                f"the rack midpoint at [{want[0]:.4f}, {want[1]:.4f}] (station {station}): "
                "route the pipe along the rack centreline first."
            )


def build_rack_action(
    *,
    edit_fn: Callable[[Callable[[TubaModel], Any]], Any],
    get_model_fn: Callable[[], TubaModel],
    material: str,
    section: str,
    name_prefix: str = "rack",
    origin: Optional[List[float]] = None,
    direction: str = "X",
    bays: int = 1,
    bay_length: float = 2.0,
    width: float = 2.0,
    height: float = 3.0,
    level: float = 2.75,
    column_section: Optional[str] = None,
    longitudinal_section: Optional[str] = None,
    transverse_section: Optional[str] = None,
    shoes: Optional[List[Dict[str, Any]]] = None,
    friction_coefficient: float = 0.3,
    anchor_feet: bool = True,
    zone: Optional[str] = None,
) -> Dict[str, Any]:
    base = tuple(origin) if origin is not None else (0.0, 0.0, 0.0)
    if len(base) != 3:
        raise ValueError(f"Rack origin must be [x, y, z], got {list(base)!r}.")
    shoe_specs = parse_shoe_specs(shoes, bays)
    row = RackRow(
        name_prefix=name_prefix,
        origin=base,
        material=material,
        section=section,
        direction=direction,
        bays=bays,
        bay_length=bay_length,
        width=width,
        height=height,
        levels=(level,),
        shoe_level=level if shoe_specs else None,
        shoes=tuple(shoe_specs),
        anchor_feet=anchor_feet,
        friction_coefficient=friction_coefficient,
        zone=zone,
        column_section=column_section,
        longitudinal_section=longitudinal_section,
        transverse_section=transverse_section,
    )

    def build(model: TubaModel) -> Any:
        check_shoes_centred(model, row, shoe_specs)
        return ModelTransaction(model).apply(row.to_patch(), validate=True)

    result = edit_fn(build)
    model = get_model_fn()
    return {
        "status": "success",
        "bays": [f"{name_prefix}{bay}" for bay in range(bays)],
        "stations": [list(row.station_point(station)) for station in range(bays + 1)],
        "shoe_count": len(shoe_specs),
        "support_count": result.support_count,
        "total_nodes": len(model.nodes),
        "total_elements": len(model.elements),
        "clash_warnings": clash_warnings_for_new(
            model,
            element_ids=result.element_ids.values(),
            node_ids=result.node_ids.values(),
        ),
    }


def build_rack_corner_action(
    *,
    edit_fn: Callable[[Callable[[TubaModel], Any]], Any],
    get_model_fn: Callable[[], TubaModel],
    material: str,
    section: str,
    name_prefix: str = "rack_B",
    first_origin: Optional[List[float]] = None,
    first_direction: str = "X",
    first_bays: int = 1,
    first_bay_length: float = 2.0,
    first_width: float = 2.0,
    first_height: float = 3.0,
    first_level: float = 2.75,
    turn: str = "left",
    bays: int = 1,
    bay_length: Optional[float] = None,
    column_section: Optional[str] = None,
    longitudinal_section: Optional[str] = None,
    transverse_section: Optional[str] = None,
    shoes: Optional[List[Dict[str, Any]]] = None,
    friction_coefficient: float = 0.3,
    anchor_feet: bool = True,
    zone: Optional[str] = None,
) -> Dict[str, Any]:
    first_base = tuple(first_origin) if first_origin is not None else (0.0, 0.0, 0.0)
    if len(first_base) != 3:
        raise ValueError(f"First-row origin must be [x, y, z], got {list(first_base)!r}.")
    shoe_specs = parse_shoe_specs(shoes, bays)
    first = RackRow(
        name_prefix=f"{name_prefix}_first",
        origin=first_base,
        material=material,
        section=section,
        direction=first_direction,
        bays=first_bays,
        bay_length=first_bay_length,
        width=first_width,
        height=first_height,
        levels=(first_level,),
    )
    corner = RackCorner(
        name_prefix=name_prefix,
        first=first,
        turn=turn,
        bays=bays,
        bay_length=bay_length,
        shoes=tuple(shoe_specs),
        zone=zone,
        column_section=column_section,
        longitudinal_section=longitudinal_section,
        transverse_section=transverse_section,
        friction_coefficient=friction_coefficient,
        anchor_feet=anchor_feet,
    )
    second = corner.second_row()
    post = corner.corner_post()

    def build(model: TubaModel) -> Any:
        if model.find_node_by_point(post) is None:
            raise ValueError(
                f"No first-row corner post at [{post[0]:.4f}, {post[1]:.4f}, {post[2]:.4f}]: "
                "pass the built first row's origin/direction/bays so the corner lands on "
                "its end post instead of overlapping it."
            )
        check_shoes_centred(model, second, shoe_specs)
        return ModelTransaction(model).apply(corner.second_patch(), validate=True)

    result = edit_fn(build)
    model = get_model_fn()
    return {
        "status": "success",
        "corner_post": [float(value) for value in post],
        "direction": second.direction,
        "bays": [f"{name_prefix}{bay}" for bay in range(bays)],
        "stations": [list(second.station_point(station)) for station in range(bays + 1)],
        "shoe_count": len(shoe_specs),
        "support_count": result.support_count,
        "total_nodes": len(model.nodes),
        "total_elements": len(model.elements),
        "clash_warnings": clash_warnings_for_new(
            model,
            element_ids=result.element_ids.values(),
            node_ids=result.node_ids.values(),
        ),
    }


def build_pipe_run_action(
    *,
    edit_fn: Callable[[Callable[[TubaModel], Any]], Any],
    get_model_fn: Callable[[], TubaModel],
    section: str,
    material: str,
    steps: List[Dict[str, Any]],
    route_id: Optional[str] = None,
) -> Dict[str, Any]:
    parsed_steps = []
    for step in steps:
        op = step["op"]
        if "params" in step and isinstance(step["params"], dict):
            params = dict(step["params"])
        else:
            params = {k: v for k, v in step.items() if k != "op"}
        parsed_steps.append(BuildStep(op=op, params=params))

    recipe = PipeRunRecipe(
        section=section,
        material=material,
        steps=parsed_steps,
        route_id=route_id,
    )
    built = edit_fn(recipe.build)
    model = get_model_fn()

    return {
        "status": "success",
        "created_node_ids": built.node_ids,
        "created_element_ids": built.element_ids,
        "total_nodes": len(model.nodes),
        "total_elements": len(model.elements),
    }


def configure_load_case_action(
    *,
    edit_fn: Callable[[Callable[[TubaModel], Any]], Any],
    get_model_fn: Callable[[], TubaModel],
    ensure_study_fn: Callable[[TubaModel], Dict[str, Any]],
    name: str,
    internal_pressure_mpa: float,
    temperature_celsius: float,
    gravity: bool = True,
    ref_temperature_celsius: float = 20.0,
    nodal_forces: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    def configure(model: TubaModel) -> None:
        case = model.define_load_case(
            name=name,
            gravity=gravity,
            pressure=internal_pressure_mpa * 1e6,
            temperature=temperature_celsius,
            ref_temperature=ref_temperature_celsius,
        )
        for force in nodal_forces or []:
            case.add_nodal_force(
                node=force["node"],
                force=force.get("force", [0.0, 0.0, 0.0]),
                moment=force.get("moment", [0.0, 0.0, 0.0]),
            )

    edit_fn(configure)
    try:
        study = ensure_study_fn(get_model_fn())
    except OSError as exc:
        raise RuntimeError(
            f"Load case {name!r} was saved to model.py, but study.py could not be synced ({exc}); "
            "add the case to study.py LOAD_CASES by hand so the studio shows its .comm tab."
        ) from exc
    return {
        "status": "success",
        "load_case": name,
        "internal_pressure_mpa": internal_pressure_mpa,
        "temperature_celsius": temperature_celsius,
        "gravity": gravity,
        "study": study,
    }


def apply_model_patch_action(
    *,
    edit_fn: Callable[[Callable[[TubaModel], Any]], Any],
    operations: List[Dict[str, Any]],
    provenance: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    patch = ModelPatch.from_dict(
        {
            "operations": operations,
            "provenance": provenance or {"source": "mcp_coding_agent"},
        }
    )
    result = edit_fn(lambda model: ModelTransaction(model).apply(patch, validate=True))
    return {
        "status": "success",
        "created_node_ids": result.node_ids,
        "created_element_ids": result.element_ids,
        "support_count": result.support_count,
    }
