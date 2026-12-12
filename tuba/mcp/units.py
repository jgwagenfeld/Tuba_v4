"""Construction-unit authoring, replay, and snippet execution helpers for MCP."""

from __future__ import annotations

import contextlib
import copy
import shutil
import sys
from pathlib import Path
from typing import Any, Callable, Dict, Optional

from tuba.assemblies import assemble, check_unit_style
from tuba.mcp.inspection import clash_warnings_for_new
from tuba.model import TubaModel
from tuba.project import run_model_script as _default_run_model_script
from tuba.project.execution import project_namespace
from tuba.project.script import prologue_namespace, prologue_nodes, same_model
from tuba.project.source import SourceConflict, read_source, save_source


def unit_ref(name: str, func: str, where: str) -> str:
    return f"units.{name}:{func}" if where == "units" else func


def save_unit_action(
    *,
    active_path: Optional[Path],
    script_text: Optional[str],
    get_model_fn: Callable[[], TubaModel],
    require_unchanged_fn: Callable[[], None],
    run_model_script_fn: Callable[[Path], Dict[str, Any]] = _default_run_model_script,
    name: str,
    code: str,
    func: str = "build",
    where: str = "units",
    params: Optional[Dict[str, Any]] = None,
) -> tuple[Dict[str, Any], Optional[str]]:
    """Validate and save a reusable construction unit; returns (payload, updated_script_text)."""
    require_unchanged_fn()
    if where not in ("units", "model"):
        raise ValueError(f'Unit location must be "units" or "model", got {where!r}.')
    if not name.isidentifier():
        raise ValueError(f"Unit name must be a Python identifier, got {name!r}.")
    try:
        compile(code, f"<unit {name}>", "exec")
    except SyntaxError as exc:
        raise ValueError(f"Unit {name!r} does not parse: {exc}") from exc
    if active_path is None:  # pragma: no cover - tools hold a session
        raise RuntimeError("No model session: call init_session with the path of a model.py first.")

    updated_script = script_text
    with project_namespace(active_path, run_name="tuba_unit_check") as namespace:
        try:
            exec(compile(code, f"<unit {name}>", "exec"), namespace)
        except Exception as exc:
            raise ValueError(f"Unit {name!r} failed ({type(exc).__name__}: {exc}); nothing was saved.") from exc
        if not callable(namespace.get(func)):
            raise ValueError(f"Unit {name!r} defines no callable {func!r}; nothing was saved.")
        check_unit_style(name, code, func)
        ref = unit_ref(name, func, where)
        written_unit: Path | None = None
        made_unit_dir = False
        if where == "units":
            # Written before the dry-run so the dry-run imports the real file; removed again on failure.
            target = active_path.parent / "units" / f"{name}.py"
            made_unit_dir = not target.parent.exists()
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(code if code.endswith("\n") else code + "\n", encoding="utf-8", newline="")
            written_unit = target
        if params is not None:
            from tuba.validation import validate_model

            trial = copy.deepcopy(get_model_fn())
            try:
                assemble(trial, ref if where == "units" else func, _namespace=namespace, **params)
                validate_model(trial)
            except Exception as exc:
                if written_unit is not None:
                    written_unit.unlink(missing_ok=True)
                    if made_unit_dir:
                        shutil.rmtree(written_unit.parent, ignore_errors=True)
                raise ValueError(f"Unit {ref!r} dry-run failed ({type(exc).__name__}: {exc}); nothing was saved.") from exc
        if where == "model":
            with project_namespace(active_path, run_name="tuba_unit_prologue_check") as prologue:
                if func in prologue_namespace(script_text, prologue):
                    raise ValueError(f"model.py already defines {func!r}; edit or remove it by hand first.")
            source = read_source(active_path) if active_path.exists() else None
            current = source["code"] if source else None
            normalized_current = current.replace("\r\n", "\n").replace("\r", "\n") if current is not None else None
            if normalized_current != script_text:
                raise RuntimeError(
                    f"{active_path} changed elsewhere; call init_session to continue from the edited file first."
                )
            # The def belongs to the prologue (leading imports/defs), where the writer carries
            # it over; appended after the state it would be rewritten away on the next save.
            _, insert_at, _, _ = prologue_nodes(current or "")
            before = (current or "").splitlines(keepends=True)
            head = "".join(before[:insert_at])
            rest = "".join(before[insert_at:]).lstrip("\n")
            if head and not head.endswith("\n"):
                head += "\n"
            updated = head + "\n" + code.strip("\n") + "\n\n" + rest
            try:
                revision = save_source(active_path, updated, source["source_revision"] if source else None)
            except SourceConflict as exc:
                raise RuntimeError(f"{exc} Call init_session to continue from the edited file first.") from exc
            try:
                with contextlib.redirect_stdout(sys.stderr):
                    rebuilt = run_model_script_fn(active_path)["model"]
                if not same_model(rebuilt, get_model_fn()):
                    raise ValueError("the appended defs changed the model")
            except Exception as exc:
                try:
                    save_source(active_path, current or "", revision)
                except SourceConflict as conflict:
                    raise RuntimeError(
                        f"{conflict} The failed unit was not rolled back over the outside edit; call init_session."
                    ) from conflict
                raise ValueError(
                    f"Appending the unit changed or broke the model ({exc}); model.py was left as it was."
                ) from exc
            updated_script = updated.replace("\r\n", "\n").replace("\r", "\n")
        return {"status": "saved", "ref": ref, "where": where, "dry_run": params is not None}, updated_script


def apply_unit_action(
    *,
    active_path: Optional[Path],
    script_text: Optional[str],
    get_model_fn: Callable[[], TubaModel],
    edit_fn: Callable[[Callable[[TubaModel], Any]], Any],
    require_unchanged_fn: Callable[[], None],
    ref: str,
    params: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    require_unchanged_fn()
    with project_namespace(active_path, run_name="tuba_unit_apply") as namespace:
        prologue_namespace(script_text, namespace)
        before = get_model_fn()
        counts_before = (len(before.nodes), len(before.elements), len(before.supports))
        elements_before = {element.id for element in before.elements}
        nodes_before = set(before.nodes)
        calls_before = len(before.assembly_calls)
        result = edit_fn(lambda model: assemble(model, ref, _namespace=namespace, **(params or {})))
    after = get_model_fn()
    counts_after = (len(after.nodes), len(after.elements), len(after.supports))
    return {
        "status": "success",
        "ref": ref,
        "added_nodes": counts_after[0] - counts_before[0],
        "added_elements": counts_after[1] - counts_before[1],
        "added_supports": counts_after[2] - counts_before[2],
        "invocations": len(after.assembly_calls) - calls_before,
        "result": str(result),
        "clash_warnings": clash_warnings_for_new(
            after,
            element_ids={element.id for element in after.elements} - elements_before,
            node_ids=set(after.nodes) - nodes_before,
        ),
    }


def run_model_code_action(
    *,
    active_path: Optional[Path],
    script_text: Optional[str],
    get_model_fn: Callable[[], TubaModel],
    edit_fn: Callable[[Callable[[TubaModel], Any]], Any],
    require_unchanged_fn: Callable[[], None],
    code: str,
) -> Dict[str, Any]:
    require_unchanged_fn()
    before = get_model_fn()
    counts_before = (len(before.nodes), len(before.elements), len(before.supports))
    elements_before = {element.id for element in before.elements}
    nodes_before = set(before.nodes)
    try:
        with project_namespace(active_path, run_name="tuba_model_code") as namespace:
            prologue_namespace(script_text, namespace)
            namespace.update(model=copy.deepcopy(before), assemble=assemble)
            exec(compile(code, "<mcp run_model_code>", "exec"), namespace)
    except Exception as exc:
        raise RuntimeError(
            f"run_model_code failed ({type(exc).__name__}: {exc}); the session model and its script are unchanged."
        ) from exc
    changed = namespace.get("model")
    if not isinstance(changed, TubaModel):
        raise RuntimeError(
            f"run_model_code must leave 'model' a TubaModel, got {type(changed).__name__}; "
            "the session model and its script are unchanged."
        )

    def adopt(_model: TubaModel) -> None:
        _model.replace_with(changed)

    edit_fn(adopt)
    after = get_model_fn()
    counts_after = (len(after.nodes), len(after.elements), len(after.supports))
    return {
        "status": "success",
        "nodes": counts_after[0],
        "elements": counts_after[1],
        "supports": counts_after[2],
        "added_nodes": counts_after[0] - counts_before[0],
        "added_elements": counts_after[1] - counts_before[1],
        "added_supports": counts_after[2] - counts_before[2],
        "clash_warnings": clash_warnings_for_new(
            after,
            element_ids={element.id for element in after.elements} - elements_before,
            node_ids=set(after.nodes) - nodes_before,
        ),
    }
