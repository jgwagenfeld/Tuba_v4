"""Generated model scripts: the ``model.py`` an authoring session writes for its model.

A generated model script starts with ``GENERATED_HEADER``; any other script is authored,
and tools read it but never rewrite it. A generated script writes geometry in creation
order: each pipe run the model remembers as the builder steps that built it, and one public
call per other node, element and support, so every element and support links to a line in
the studio. Other records are public calls where a call reproduces the record exactly, and
literals otherwise (groups, specs other than insulation, I-beam properties). Running it
rebuilds a model that serialises to the same JSON text as the model it was generated from.
"""

from __future__ import annotations

import ast
import inspect
import json
import math
from dataclasses import fields
from pathlib import Path
from typing import Any

import numpy as np

from tuba.builder import BuildStep, BuiltRun, PipingBuilder
from tuba.model import (
    BarSection,
    CableSection,
    IBeamSection,
    PipeSection,
    RectangularSection,
    TubaModel,
)
from tuba.project.source import SourceConflict, replace_source, source_lock
from tuba.refs import EntityRef
from tuba.script_lint import (
    GENERATED_HEADER,
    is_generated,
)
from tuba.script_lint import RAW_STRUCTURE_BUDGET as RAW_STRUCTURE_BUDGET
from tuba.script_lint import check_model_script as check_model_script
from tuba.script_lint import require_model_script_style as require_model_script_style


class AuthoredModelScript(ValueError):
    """The file holds an authored model script, which tools never rewrite."""


class ModelScriptChanged(RuntimeError):
    """The file changed since it was last read or written, so writing over it would lose that edit."""


def same_model(first: TubaModel, second: TubaModel) -> bool:
    """Whether two models serialise to the same JSON text, key order included."""
    return _json_text(first) == _json_text(second)


def call_span(call: dict[str, Any]) -> tuple[tuple[int, int, int], tuple[int, int, int]]:
    """The record span an invocation covers, as (start, end) index triples."""
    return (
        (call["node0"], call["element0"], call["support0"]),
        (call["node1"], call["element1"], call["support1"]),
    )


def format_call(call: dict[str, Any]) -> str:
    """One invocation replayed as the call that built it."""
    arguments = ", ".join([f"{_literal(call['ref'])}"] + [f"{key}={_literal(value)}" for key, value in call["params"].items()])
    return f"assemble(model, {arguments})"


def owned_records(calls: list[dict[str, Any]]) -> tuple[dict[str, set], dict[str, list[tuple[int, int]]]]:
    """Records replayed invocations rebuild: skipped keyed names and list index ranges."""
    keyed: dict[str, set] = {}
    ranges: dict[str, list[tuple[int, int]]] = {}

    def skip_keyed(kind: str, names: list) -> None:
        if names:
            keyed.setdefault(kind, set()).update(names)

    def skip_range(kind: str, span: list) -> None:
        ranges.setdefault(kind, []).append((span[0], span[1]))

    for call in calls:
        created = call.get("created") or {}
        for kind, names in (created.get("keyed") or {}).items():
            skip_keyed(kind, names)
        for kind, span in (created.get("lists") or {}).items():
            skip_range(kind, span)
        for kind, names in (created.get("specs") or {}).items():
            skip_keyed(f"specs:{kind}", names)
    return keyed, ranges


def range_skipped(ranges: dict[str, list[tuple[int, int]]], kind: str, index: int) -> bool:
    return any(start <= index < end for start, end in ranges.get(kind, []))


def _reorder_list_line(kind: str, count: int, owned_ranges: dict[str, list[tuple[int, int]]]) -> str | None:
    """Restore original append-only list order when free items preceded replayed unit calls."""
    if not owned_ranges.get(kind):
        return None
    owned_idx = [i for i in range(count) if range_skipped(owned_ranges, kind, i)]
    free_idx = [i for i in range(count) if not range_skipped(owned_ranges, kind, i)]
    rebuilt = owned_idx + free_idx
    if rebuilt == list(range(count)):
        return None
    positions = {orig: pos for pos, orig in enumerate(rebuilt)}
    restore = [positions[orig] for orig in range(count)]
    return f"model.{kind} = [model.{kind}[index] for index in {_literal(restore)}]"


def _call_owns_scope(outer: dict[str, Any], inner: dict[str, Any]) -> bool:
    """Native-span containment alone does not own an adjacent mixed-only unit."""
    outer_keys, outer_ranges = owned_records([outer])
    inner_keys, inner_ranges = owned_records([inner])
    return all(names <= outer_keys.get(kind, set()) for kind, names in inner_keys.items()) and all(
        any(os <= start and end <= oe for os, oe in outer_ranges.get(kind, ()))
        for kind, ranges in inner_ranges.items() for start, end in ranges
    )


def prologue_nodes(text: str | None) -> tuple[list[str], int, list[ast.stmt], list[ast.stmt]]:
    """One walk of the leading prologue a generated script carries over verbatim.

    The prologue is the leading run of docstring/import/def statements. It returns the
    segment source the writer re-emits, the line just past the run where a new def
    belongs, the executable import/def nodes a snippet resolves its units against, and
    the statements that follow (a generated script's first is ``model = ...``). ``None``
    (no previous file) yields ``([], 0, [], [])``; a syntax error raises ``ValueError``.
    """
    if text is None:
        return [], 0, [], []
    try:
        tree = ast.parse(text)
    except SyntaxError as exc:
        raise ValueError(f"The model script does not parse, so its prologue cannot be read: {exc}") from exc
    segments: list[str] = []
    runnable: list[ast.stmt] = []
    rest: list[ast.stmt] = []
    insert_at = 0
    for node in tree.body:
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
            insert_at = node.end_lineno  # the module docstring (the generated header) is re-emitted canonically
            continue
        if not rest and isinstance(node, (ast.Import, ast.ImportFrom, ast.FunctionDef, ast.AsyncFunctionDef)):
            segment = ast.get_source_segment(text, node)
            if segment is None:  # pragma: no cover - ast always recovers segments it parsed
                raise ValueError("A def or import in the model script cannot be read back; edit it by hand instead.")
            segments.append(segment)
            runnable.append(node)
            insert_at = node.end_lineno
        else:
            rest.append(node)
    return segments, insert_at, runnable, rest


def _prologue_segments(text: str | None) -> list[str]:
    """Import and def blocks a generated script carries over verbatim.

    Construction units live here: ``def`` blocks in model.py itself, and imports of
    ``units/`` modules. Only the leading run of docstring/import/def statements is read;
    everything from the first other statement on is regenerated state and is rewritten
    from the model (edits made elsewhere are absorbed through ``init_session`` reload,
    as before). A non-docstring statement *inside* the leading run is refused loudly
    rather than silently dropped, so the writer never destroys code it cannot reproduce.
    ``None`` (no previous file) carries nothing over.
    """
    segments, _, _, rest = prologue_nodes(text)
    if rest and not (
        isinstance(rest[0], ast.Assign)
        and any(isinstance(target, ast.Name) and target.id == "model" for target in rest[0].targets)
    ):
        raise ValueError(
            f"The model script holds {type(rest[0]).__name__} code among its defs and imports "
            f"(line {rest[0].lineno}), which the writer does not preserve: move construction logic "
            "into a def or a units/ module, or keep the file hand-written."
        )
    return segments


def generate_model_script(model: TubaModel, *, pipe_runs: bool = True, prologue: list[str] | None = None) -> str:
    """The generated model script that rebuilds *model*.

    With *pipe_runs*, each pipe run the model remembers is written as its builder steps
    where a block reproduces it; ``pipe_runs=False`` writes every node, element and
    support as one call. Recorded assembly invocations replay as ``assemble()`` calls
    in either variant. *prologue* (from :func:`_prologue_segments`) is re-emitted
    verbatim above the regenerated state, so units defined in model.py survive.
    """
    from tuba.attributes import InsulationSpec

    node_ids = list(model.nodes)
    if node_ids != [f"N{index}" for index in range(len(node_ids))]:
        raise ValueError(
            "A generated model script writes nodes as add_node calls, which number them N0, N1, ... in order; "
            "this model's node ids are not in that sequence."
        )
    data = model.to_dict()
    calls = list(model.assembly_calls) if pipe_runs else []
    lines = [
        GENERATED_HEADER,
        "",
        "from tuba.model import BendGeometry, IBeamSection, TubaModel",
        "from tuba.placements import PlacementAssignment, PlacementFrame",
    ]
    prologue = list(prologue or [])
    if calls:
        lines.append("from tuba.assemblies import assemble")
    emitted = {line.strip() for line in lines}
    lines.append("")
    for segment in prologue:
        # The canonical imports above are always emitted; a carried-over single-line copy
        # would duplicate them. Multi-line segments pass through untouched.
        stripped = segment.strip()
        if "\n" not in stripped and stripped in emitted:
            continue
        lines.append(segment)
        lines.append("")
    lines.append(
        f"model = TubaModel(project_name={_literal(model.project_name)}, standard={_literal(model.standard)})"
    )
    for name, material in model.materials.items():
        lines.append(
            f"model.add_material({_literal(name)}, E={_literal(material.E)}, nu={_literal(material.nu)}, "
            f"rho={_literal(material.rho)}, alpha={_literal(material.alpha)}, "
            f"allowable_stress={_literal(dict(material.allowable_stress))})"
        )
    for name, section in model.sections.items():
        lines.append(_section_line(name, section))
    geometry, replayed = _geometry_lines(model, data, model.pipe_runs if pipe_runs else [], calls)
    owned_keyed, owned_ranges = owned_records(replayed)
    mixed_methods = (
        ("cad_assets", "add_cad_asset"),
        ("imported_components", "add_imported_component"),
        ("analysis_regions", "add_analysis_region"),
        ("ports", "add_port"),
        ("mesh_groups", "add_mesh_group"),
        ("couplings", "add_coupling"),
    )
    # Public record constructors permit forward references. Their definitions
    # must be available when a unit validates an existing port or DIS_TR point.
    for kind, method in mixed_methods:
        lines.extend(
            f"model.{method}({_record_keywords(record)})"
            for name, record in getattr(model, kind).items()
            if name not in owned_keyed.get(kind, ())
        )
    lines.extend(geometry)
    element_snapshots = getattr(model, "_assembly_element_snapshots", {})
    for call in replayed:
        recorded = element_snapshots.get(id(call))
        if not recorded:
            continue
        for element in model.elements[call["element0"] : call["element1"]]:
            initial = recorded.get(element.id)
            if initial is None:
                continue
            for field_name in ("material", "section", "route_id", "twist_angle"):
                current = getattr(element, field_name)
                if current != initial[field_name]:
                    lines.append(
                        f"model.get_element({_literal(element.id)}).{field_name} = {_literal(current)}"
                    )
    for name, case in model.load_cases.items():
        if name in owned_keyed.get("load_cases", ()):
            continue  # rebuilt by its invocation call above
        lines.append(
            f"model.define_load_case({_literal(name)}, gravity={_literal(case.gravity)}, "
            f"pressure={_literal(case.internal_pressure)}, temperature={_literal(case.temperature)}, "
            f"ref_temperature={_literal(case.ref_temperature)}"
            + (f", fields={_literal(data['load_cases'][name]['fields'])}" if case.fields else "")
            + (f", buckling={_literal(_buckling_payload(case))}" if case.buckling is not None else "")
            + ")"
        )
        for force in case.nodal_forces:
            lines.append(
                f"model.load_cases[{_literal(name)}].add_nodal_force({_literal(force.node)}, {_literal(force.components)})"
            )
    for name, operation in model.operations.items():
        if name in owned_keyed.get("operations", ()):
            continue  # rebuilt by its invocation call above
        lines.append(
            f"model.define_operation({_literal(name)}, gravity={_literal(operation.gravity)}, "
            f"pressure={_literal(operation.internal_pressure)}, temperature={_literal(operation.temperature)}, "
            f"ref_temperature={_literal(operation.ref_temperature)}, metadata={_literal(operation.metadata)}, "
            f"fields={_literal(data['operations'][name]['fields'])}"
            + (f", buckling={_literal(_buckling_payload(operation))}" if operation.buckling is not None else "")
            + ")"
        )
        for force in operation.nodal_forces:
            lines.append(
                f"model.operations[{_literal(name)}].add_nodal_force({_literal(force.node)}, {_literal(force.components)})"
            )
    for node_id, tee in model.tees.items():
        if node_id in owned_keyed.get("tees", ()):
            continue  # rebuilt by its invocation call above
        lines.append(
            f"model.define_tee({_literal(node_id)}, type={_literal(tee.type)}, pad_thickness={_literal(tee.pad_thickness)})"
        )
    for index, obstacle in enumerate(model.obstacles):
        if range_skipped(owned_ranges, "obstacles", index):
            continue  # rebuilt by its invocation call above
        lines.append(f"model.add_obstacle({_keywords(obstacle)})")
    if (reorder := _reorder_list_line("obstacles", len(model.obstacles), owned_ranges)) is not None:
        lines.append(reorder)
    # No public call reproduces every group exactly (patch-created groups gain keys), so groups are literals.
    for name, group in model.groups.items():
        if name in owned_keyed.get("groups", ()):
            continue  # rebuilt by its invocation call above
        lines.append(f"model.groups[{_literal(name)}] = {_literal(group)}")
    for name, frame in model.placement_frames.items():
        if name in owned_keyed.get("placement_frames", ()):
            continue  # rebuilt by its invocation call above
        lines.append(f"model.add_placement_frame(PlacementFrame({_record_keywords(frame)}))")
    for index, assignment in enumerate(model.placement_assignments):
        if range_skipped(owned_ranges, "placement_assignments", index):
            continue  # rebuilt by its invocation call above
        lines.append(f"model.assign_placement(PlacementAssignment({_record_keywords(assignment)}))")
    if (
        reorder := _reorder_list_line("placement_assignments", len(model.placement_assignments), owned_ranges)
    ) is not None:
        lines.append(reorder)
    for kind, entries in model.specs.items():
        remaining = {name: entry for name, entry in entries.items() if name not in owned_keyed.get(f"specs:{kind}", ())}
        if kind == "insulation" and remaining and all(isinstance(spec, InsulationSpec) for spec in remaining.values()):
            lines.extend(f"model.add_insulation_spec({_record_keywords(spec)})" for spec in remaining.values())
        elif not remaining and entries:
            continue  # rebuilt by its invocation call above
        else:
            lines.append(f"model.specs[{_literal(kind)}] = {_literal(dict(remaining))}")
    for index, assignment in enumerate(model.attributes):
        if range_skipped(owned_ranges, "attributes", index):
            continue  # rebuilt by its invocation call above
        lines.append(
            f"model.assign_attribute({_literal(str(assignment.target))}, {_literal(assignment.key)}, "
            f"{_literal(assignment.value)}, source={_literal(assignment.source)}, metadata={_literal(assignment.metadata)})"
        )
    if (reorder := _reorder_list_line("attributes", len(model.attributes), owned_ranges)) is not None:
        lines.append(reorder)
    for kind, _ in mixed_methods:
        records = getattr(model, kind)
        owned = owned_keyed.get(kind, ())
        if owned and any(name not in owned for name in records):
            # Predeclared records and replayed units interleave in the authored
            # mapping. Reorder existing values; unexpected unit-created keys
            # raise instead of being silently discarded.
            lines.append(f"model.{kind} = dict(sorted(model.{kind}.items(), key=lambda item: {_literal(list(records))}.index(item[0])))")
    if model.mesh_settings:
        lines.append(f"model.mesh_settings = {_literal(model.mesh_settings)}")
    for refinement_id, refinement in model.mesh_refinements.items():
        if refinement_id not in owned_keyed.get("mesh_refinements", ()):
            lines.append(
                f"model.add_mesh_refinement({_literal(refinement_id)}, {_keywords({k: v for k, v in refinement.items() if k != 'id'})})"
            )
    return "\n".join(lines) + "\n"


def write_model_script(path: str | Path, model: TubaModel, *, last_text: str | None) -> str:
    """Write the generated script for *model* to *path* and return the text written.

    *last_text* is the text this caller last read from, or wrote to, *path* (None when the
    file did not exist), as ``Path.read_text(encoding="utf-8")`` returns it or as this
    function returned it. The text with pipe-run blocks is written when running it rebuilds
    *model*, otherwise the text with single calls. Nothing is written when the file holds an
    authored script, when it changed since *last_text*, or when neither text rebuilds *model*.
    """
    target = Path(path)
    expected_revision = _check_rewritable(target, last_text)
    text = _rebuilding_text(model, _prologue_segments(last_text), script_dir=target.parent)
    if text is None:
        raise ValueError(f"The generated script for {target} does not rebuild the model exactly, so it was not written.")
    # The proof takes time: repeat authored/stale guards while cooperating writers are locked.
    with source_lock(target):
        actual_revision = _check_rewritable(target, last_text)
        if actual_revision != expected_revision:
            raise ModelScriptChanged(f"{target} changed since it was last read or written, so this change was not saved.")
        try:
            replace_source(target, text, expected_revision)
        except SourceConflict as exc:
            raise ModelScriptChanged(f"{target} changed since it was last read or written, so this change was not saved.") from exc
    return text


def _rebuilding_text(model: TubaModel, prologue: list[str] | None = None, *, script_dir: str | Path | None = None) -> str | None:
    """The generated text that rebuilds *model*: with pipe-run blocks when that one does, else with single calls."""
    if model.pipe_runs or model.assembly_calls:
        # ponytail: one run that replays inexactly flattens the whole script; prove runs one by one if that matters.
        try:
            text = generate_model_script(model, prologue=prologue)
            if _rebuilds(model, text, script_dir):
                return text
        except Exception:  # a block that cannot even run is a failed proof too
            pass
    text = generate_model_script(model, pipe_runs=False, prologue=prologue)
    return text if _rebuilds(model, text, script_dir) else None


def _rebuilds(model: TubaModel, text: str, script_dir: str | Path | None = None) -> bool:
    from tuba.project.execution import project_namespace

    script = Path(script_dir or Path.cwd()) / "model.py"
    with project_namespace(script, run_name="tuba_generated_model_check") as namespace:
        exec(compile(text, "<generated model script>", "exec"), namespace)
    return same_model(model, namespace["model"])


def _check_rewritable(target: Path, last_text: str | None) -> str | None:
    from tuba.project.source import read_source

    try:
        snapshot = read_source(target)
        current = snapshot["code"].replace("\r\n", "\n").replace("\r", "\n")
    except FileNotFoundError:
        snapshot, current = None, None
    if current is not None and not is_generated(current):
        raise AuthoredModelScript(f"{target} is an authored model script, which tools never rewrite.")
    if current != last_text:
        raise ModelScriptChanged(f"{target} changed since it was last read or written, so this change was not saved.")
    return snapshot["source_revision"] if snapshot is not None else None


def _buckling_payload(case: Any) -> dict[str, Any]:
    """The buckling options of a load case as the dict a generated script passes.

    Emitted as a literal dict rather than a ``BucklingOptions(...)`` call so a
    generated script needs no new import, and so it round-trips through
    ``define_operation``'s own coercion.
    """
    from tuba.model import resolve_buckling_options

    return resolve_buckling_options(case.buckling).to_dict()


def _section_line(name: str, section: Any) -> str:
    kind = type(section)
    if kind is PipeSection:
        return (
            f"model.add_pipe_section({_literal(name)}, OD={_literal(section.OD)}, WT={_literal(section.WT)}, "
            f"corrosion_allowance={_literal(section.corrosion_allowance)})"
        )
    if kind is BarSection:
        return f"model.add_bar_section({_literal(name)}, OD={_literal(section.OD)}, WT={_literal(section.WT)})"
    if kind is CableSection:
        return (
            f"model.add_cable_section({_literal(name)}, radius={_literal(section.radius)}, "
            f"pretension={_literal(section.pretension)}, "
            f"compression_modulus_ratio={_literal(section.compression_modulus_ratio)})"
        )
    if kind is RectangularSection:
        return (
            f"model.add_rectangular_section({_literal(name)}, height_y={_literal(section.height_y)}, "
            f"height_z={_literal(section.height_z)}, thickness_y={_literal(section.thickness_y)}, "
            f"thickness_z={_literal(section.thickness_z)})"
        )
    if kind is IBeamSection:
        # Literal properties, not add_ibeam_section: a later profile-catalog change must not change this model.
        return (
            f"model.sections[{_literal(name)}] = IBeamSection(name={_literal(name)}, "
            f"profile_name={_literal(section.profile_name)}, properties={_literal(dict(section.properties))})"
        )
    raise TypeError(f"A generated model script cannot write a {kind.__name__} section.")


def _element_line(element: dict[str, Any]) -> str:
    record = dict(element)  # to_dict() can hand out live objects; never mutate them
    geometry = record.pop("bend_geometry", None)
    text = _keywords(record)
    if geometry is not None:
        text += f", bend_geometry=BendGeometry({_keywords(geometry)})"
    return f"model.add_element({text})"


# Steps whose first argument reads as the step itself: start([...]), run(5.0), beam(1.5).
_POSITIONAL_STEPS = frozenset({"start", "run", "run_element", "beam", "bar", "cable", "set_direction", "bend_to"})
_DEFAULT_UP_VECTOR = (0.0, 0.0, 1.0)


def prologue_namespace(text: str | None, namespace: dict[str, Any]) -> dict[str, Any]:
    """Execute model.py's leading defs and imports into its isolated project namespace.

    Snippets and bare unit refs resolve model.py-defined construction units through
    this; only import/def statements run, so it cannot mutate any model.
    """
    if not text:
        return namespace
    _, _, runnable, _ = prologue_nodes(text)
    if not runnable:
        return namespace
    module = ast.Module(body=runnable, type_ignores=[])
    ast.fix_missing_locations(module)
    try:
        exec(compile(module, "<model.py prologue>", "exec"), namespace)
    except Exception as exc:
        raise RuntimeError(f"The session model.py prologue failed ({type(exc).__name__}: {exc}); nothing was changed.") from exc
    return namespace


def _geometry_lines(
    model: TubaModel, data: dict[str, Any], runs: list[BuiltRun], calls: list[dict[str, Any]]
) -> list[str]:
    """Nodes, elements and supports in creation order: replayable pipe runs as step blocks,
    recorded assembly invocations as assemble() calls, everything else as single calls.

    Calls win over runs: a run executed inside a unit replays as part of the call, and a
    run spanning a call flattens to singles around it, so nothing is ever built twice.
    Partially overlapping spans cannot replay exactly and are refused loudly.
    """
    nodes = list(model.nodes.values())
    sequences = (
        [node.id for node in nodes],
        [element.id for element in model.elements],
        [support.id for support in model.supports],
    )
    totals = tuple(len(sequence) for sequence in sequences)
    blocks: list[tuple[tuple[int, int, int], tuple[int, int, int], str, Any]] = []
    for run in _replayable_runs(runs, sequences):
        blocks.append((run.offsets, _run_end(run), "run", run))
    for call in calls:
        start, end = call_span(call)
        if start == end and not any(owned_records([call])):
            continue  # a unit that built nothing leaves no call behind
        blocks.append((start, end, "call", call))
    for (start, end, _kind, _) in blocks:
        if not all(s <= e for s, e in zip(start, end)) or any(e > t for e, t in zip(end, totals)):
            raise ValueError("An assembly invocation covers records outside the model; rebuild it by hand instead.")
    # A mixed-only call at a block's starting boundary precedes that block.
    # Equal mixed-only spans retain recorded call order until scope ownership
    # below absorbs genuine nested invocations.
    blocks.sort(key=lambda block: (block[0], block[0] != block[1]))
    kept: list[tuple[tuple[int, int, int], tuple[int, int, int], str, Any]] = []
    for block in blocks:
        start, end, kind, obj = block
        drop_new = False
        remove: list[int] = []
        for index, (kept_start, kept_end, kept_kind, kept_obj) in enumerate(kept):
            dims = list(zip(kept_start, start, end, kept_end))
            new_in_kept = all(ks <= s and e <= ke for ks, s, e, ke in dims)
            kept_in_new = all(s <= ks and ke <= e for ks, s, e, ke in dims)
            if kind == kept_kind == "call":
                new_in_kept = new_in_kept and _call_owns_scope(kept_obj, obj)
                kept_in_new = kept_in_new and _call_owns_scope(obj, kept_obj)
            elif start == end and start in (kept_start, kept_end):
                continue  # an independent call at a run boundary is not inside it
            elif kept_start == kept_end and kept_start in (start, end):
                continue
            if not new_in_kept and not kept_in_new:
                if any(s < ke and ks < e for ks, s, e, ke in dims):
                    raise ValueError(
                        "A pipe run and an assembly invocation partially overlap, so neither replays "
                        "inside the other and the script cannot be regenerated. "
                        "Rebuild the overlap by hand instead."
                    )
                continue
            if new_in_kept and kept_in_new:
                # Identical spans reference the same created records: the call replays them.
                if kind == "call" or kept_kind == "call":
                    if kind == "call":
                        remove.append(index)
                    else:
                        drop_new = True
                    if drop_new:
                        break
                    continue
                continue  # run-in-run keeps the legacy behavior below
            if new_in_kept:
                if kept_kind == "call":
                    drop_new = True  # nested: the outer call replays it (run or call alike)
                    break
                if kind == "call":
                    remove.append(index)  # the call replays; the run it sits in flattens to singles
                # run-in-run keeps the legacy behavior below
            else:  # kept_in_new
                if kind == "call":
                    remove.append(index)  # the outer call replays everything inside, runs included
                elif kept_kind == "call":
                    drop_new = True  # the new run flattens around the kept call
                # run-in-run keeps the legacy behavior below
        for index in sorted(remove, reverse=True):
            del kept[index]
        if not drop_new:
            kept.append(block)
    lines: list[str] = []
    written = (0, 0, 0)
    for start, end, kind, obj in kept:
        lines.extend(_single_calls(nodes, data, written, start))
        if kind == "call":
            lines.append(_call_summary(obj, model))
            lines.append(format_call(obj))
        else:
            lines.extend(_block_lines(obj))
        written = end
    lines.extend(_single_calls(nodes, data, written, totals))
    return lines, [obj for _, _, kind, obj in kept if kind == "call"]


def _replayable_runs(runs: list[BuiltRun], sequences: tuple[list[str], list[str], list[str]]) -> list[BuiltRun]:
    """The runs a block reproduces: in order, filling the positions after their offsets, with the default up vector."""
    replayable: list[BuiltRun] = []
    reached = (0, 0, 0)
    for run in runs:
        created = (run.node_ids, run.element_ids, run.support_ids)
        fills = all(
            sequence[offset:offset + len(ids)] == list(ids)
            for sequence, offset, ids in zip(sequences, run.offsets, created)
        )
        in_order = all(offset >= end for offset, end in zip(run.offsets, reached))
        if fills and in_order and tuple(run.recipe.up_vector) == _DEFAULT_UP_VECTOR:
            replayable.append(run)
            reached = _run_end(run)
    return replayable


def _run_end(run: BuiltRun) -> tuple[int, int, int]:
    created = (run.node_ids, run.element_ids, run.support_ids)
    return tuple(offset + len(ids) for offset, ids in zip(run.offsets, created))


def _single_calls(nodes: list[Any], data: dict[str, Any], start: tuple[int, ...], end: tuple[int, ...]) -> list[str]:
    lines = [f"model.add_node({_literal(node.coords.tolist())})" for node in nodes[start[0]:end[0]]]
    lines.extend(_element_line(element) for element in data["elements"][start[1]:end[1]])
    lines.extend(f"model.add_support({_keywords(support)})" for support in data["supports"][start[2]:end[2]])
    return lines


#: A run of at least this many identical builder steps replays as a loop.
_LOOP_MIN_RUN = 3


def _block_lines(run: BuiltRun) -> list[str]:
    recipe = run.recipe
    route = "" if recipe.route_id is None else f", route={_literal(recipe.route_id)}"
    steps = [f"builder.{_step_call(step)}" for step in recipe.steps]
    body: list[str] = []
    index = 0
    while index < len(steps):
        end = index + 1
        while end < len(steps) and steps[end] == steps[index]:
            end += 1
        if end - index >= _LOOP_MIN_RUN:
            body.append(f"    for _ in range({end - index}):")
            body.append(f"        {steps[index]}")
        else:
            body.extend(f"    {step}" for step in steps[index:end])
        index = end
    return [
        f"with model.pipe(section={_literal(recipe.section)}, material={_literal(recipe.material)}{route}) as builder:",
        *body,
    ]


def _call_summary(call: dict[str, Any], model: TubaModel) -> str:
    """A comment above an invocation call saying what it builds (supports included)."""
    _, end = call_span(call)
    nodes = end[0] - call["node0"]
    elements = end[1] - call["element0"]
    supports = model.supports[call["support0"] : end[2]]
    kinds: dict[str, int] = {}
    for support in supports:
        kinds[support.type] = kinds.get(support.type, 0) + 1
    breakdown = ", ".join(f"{count} {kind}" for kind, count in sorted(kinds.items()))
    what = f"{nodes} nodes, {elements} elements, {len(supports)} supports"
    return f"# {call['ref']}: {what}" + (f" ({breakdown})" if breakdown else "")


def _step_call(step: BuildStep) -> str:
    """One builder step as source: the main argument positional, the rest keywords, empty defaults left out."""
    method, params = step.op, dict(step.params)
    kind = params.get("element_type")
    # beam(), bar() and cable() record themselves as run_element; write them back by name when that replays identically.
    if method == "run_element" and (
        kind == "beam" or (kind in ("bar", "cable") and _is_empty_default(params.get("twist_angle"), 0.0))
    ):
        method = params.pop("element_type")
        if method != "beam":
            params.pop("twist_angle")
    parameters = list(inspect.signature(getattr(PipingBuilder, method)).parameters.values())[1:]  # without self
    arguments = []
    for index, parameter in enumerate(parameters):
        if parameter.name not in params or _is_empty_default(params[parameter.name], parameter.default):
            continue
        value = _literal(params[parameter.name])
        arguments.append(value if index == 0 and method in _POSITIONAL_STEPS else f"{parameter.name}={value}")
    return f"{method}({', '.join(arguments)})"


def _is_empty_default(value: Any, default: Any) -> bool:
    """Whether *value* is exactly its None or float *default* (``-0.0`` is not ``0.0``), so it can be left out."""
    if default is None:
        return value is None
    return type(default) is float and type(value) is float and repr(value) == repr(default)


def _keywords(record: dict[str, Any]) -> str:
    return ", ".join(f"{key}={_literal(value)}" for key, value in record.items())


def _record_keywords(record: Any) -> str:
    return ", ".join(
        f"{item.name}={_literal(getattr(record, item.name))}" for item in fields(record)
        if item.name not in {"source_line", "source_call_line"}
    )


def _literal(value: Any) -> str:
    """Python source that evaluates to *value*: floats by repr, NaN and infinity spelled out, tuples kept."""
    kind = type(value)
    if value is None or kind in (bool, int, str):
        return repr(value)
    if kind is float or isinstance(value, np.floating):
        number = float(value)  # repr(np.float64) is "np.float64(...)", which is not valid here
        if math.isnan(number):
            return 'float("nan")'
        if math.isinf(number):
            return 'float("inf")' if number > 0 else 'float("-inf")'
        return repr(number)
    if isinstance(value, np.integer):
        return repr(int(value))
    if isinstance(value, np.bool_):
        return repr(bool(value))
    if kind is list:
        return "[" + ", ".join(_literal(item) for item in value) + "]"
    if kind is tuple:
        return "(" + ", ".join(_literal(item) for item in value) + ("," if len(value) == 1 else "") + ")"
    if kind is dict:
        return "{" + ", ".join(f"{_literal(key)}: {_literal(item)}" for key, item in value.items()) + "}"
    if isinstance(value, EntityRef):
        return repr(str(value))
    raise TypeError(f"A generated model script cannot write a {kind.__name__} value.")


def _json_text(model: TubaModel) -> str:
    return json.dumps(model.to_dict(), default=_plain)


def _plain(value: Any) -> Any:
    if hasattr(value, "tolist"):  # numpy scalars and arrays
        return value.tolist()
    raise TypeError(f"{type(value).__name__} is not JSON serializable")
