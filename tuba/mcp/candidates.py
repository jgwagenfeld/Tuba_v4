"""Candidate design-session, diagnosis, comparison, and promotion actions for MCP."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from tuba.analysis.code_aster_artifacts import import_code_aster_artifacts
from tuba.project import load_project
from tuba.project.evidence import evidence_verdict, study_artifact_dir
from tuba.project.freshness import expected_identity
from tuba.search.decision_report import export_decision_report
from tuba.search.diagnosis import diagnose_candidate_run, diagnose_recorded_candidate
from tuba.search.session import (
    add_steering_note,
    compare_design_candidates,
    evaluate_design_candidate,
    inspect_design_session,
    promote_design_candidate,
    read_active_session_pointer,
    start_design_session,
)


def _require_project_root(active_path: Path | None) -> Path:
    if active_path is None:
        raise RuntimeError("No model session: call init_session with the path of a model.py first.")
    return active_path.parent.resolve()


def resolve_session_dir(active_path: Path | None, session_dir: str | None) -> Path:
    if session_dir:
        return Path(session_dir).resolve()
    root = _require_project_root(active_path)
    found = read_active_session_pointer(root)
    if found is None:
        raise RuntimeError(
            "No active design session for this project. Call start_design_task first "
            "or pass an explicit session_dir."
        )
    return found


def start_design_task_action(
    *,
    active_path: Path | None,
    requirements: dict[str, Any] | None = None,
    session_dir: str | None = None,
    max_solver_calls: int = 20,
    title: str | None = None,
    evaluate_baseline: bool = False,
    studio_hint_fn: Callable[[], dict[str, Any]],
    solver: Any = None,
) -> dict[str, Any]:
    """Initialize a frozen-requirements design session for the active project."""
    project_root = _require_project_root(active_path)
    info = start_design_session(
        project_root,
        session_dir=session_dir,
        requirements=requirements,
        max_solver_calls=max_solver_calls,
        title=title,
        set_active_pointer=True,
    )
    if evaluate_baseline:
        info["baseline"] = evaluate_design_candidate(
            info["session_dir"],
            candidate_id="baseline",
            intent="Evaluate initial starter model against frozen design requirements.",
            model_code=None,
            solver=solver,
        )
    info["studio"] = studio_hint_fn()
    return info


def evaluate_candidate_action(
    *,
    active_path: Path | None,
    candidate_id: str,
    intent: str,
    model_code: str | None = None,
    parent_id: str | None = None,
    dependencies: Sequence[str] | None = None,
    session_dir: str | None = None,
    write_review: bool = True,
    studio_hint_fn: Callable[[], dict[str, Any]],
    solver: Any = None,
) -> dict[str, Any]:
    """Evaluate a candidate in an isolated attempt with real Code_Aster + physics diagnosis."""
    resolved = resolve_session_dir(active_path, session_dir)
    result = evaluate_design_candidate(
        resolved,
        candidate_id=candidate_id,
        intent=intent,
        model_code=model_code,
        parent_id=parent_id,
        dependencies=tuple(dependencies or ()),
        solver=solver,
        write_review=write_review,
    )
    result["session_dir"] = str(resolved)
    result["studio"] = studio_hint_fn()
    return result


def diagnose_candidate_action(
    *,
    active_path: Path | None,
    fresh_namespace_fn: Callable[[], dict[str, Any]],
    candidate_id: str | None = None,
    evaluation_id: str | None = None,
    session_dir: str | None = None,
) -> dict[str, Any]:
    """Return deterministic physics diagnosis for a session candidate or current project evidence."""
    resolved: Path | None = None
    if session_dir:
        resolved = Path(session_dir).resolve()
    elif active_path is not None:
        resolved = read_active_session_pointer(active_path.parent)

    if resolved is not None and (resolved / "history.sqlite3").is_file():
        session = inspect_design_session(resolved)
        target_id = candidate_id or (session["candidates"][-1]["id"] if session["candidates"] else None)
        if target_id is not None:
            packet = diagnose_recorded_candidate(resolved, target_id, evaluation_id=evaluation_id)
            packet["session_dir"] = str(resolved)
            packet["steering_notes"] = session["steering_notes"]
            return packet
        if candidate_id is not None:
            raise ValueError(f"Unknown candidate: {candidate_id!r}")

    if candidate_id is not None:
        raise RuntimeError("No active design session found; call start_design_task or pass session_dir.")

    # Fallback: diagnose the active project's current verified evidence without needing a session.
    project_root = _require_project_root(active_path)
    namespace = fresh_namespace_fn()
    model = namespace["model"]
    project = load_project(project_root)
    settings = project.load_settings()
    runs: dict[str, Any] = {}
    artifact_root = settings.artifact_dir or study_artifact_dir(project.root, settings.operations)
    for op in settings.operations:
        op_dir = artifact_root / op if (artifact_root / op).is_dir() else artifact_root
        identity = expected_identity(
            model,
            op,
            solver_options=settings.solver_options,
            volume_export=settings.volume_export,
        )
        verdict = evidence_verdict(op_dir, identity)
        if verdict.reusable:
            runs[op] = import_code_aster_artifacts(model=model, work_dir=op_dir, expected_identity=identity)
    packet = diagnose_candidate_run(model, checks=(), runs=runs)
    packet["project_root"] = str(project.root)
    packet["note"] = (
        "Diagnosed from current verified project evidence."
        if runs
        else "No current verified Code_Aster evidence found; run solve_model or evaluate_candidate first."
    )
    return packet


def compare_candidates_action(
    *,
    active_path: Path | None,
    candidate_a: str,
    candidate_b: str,
    session_dir: str | None = None,
) -> dict[str, Any]:
    """Compare two recorded candidates across checks, objectives, metrics, and model.py diff."""
    resolved = resolve_session_dir(active_path, session_dir)
    result = compare_design_candidates(resolved, candidate_a, candidate_b, include_geometry=False)
    result["session_dir"] = str(resolved)
    return result


def list_candidates_action(
    *,
    active_path: Path | None,
    session_dir: str | None = None,
    studio_hint_fn: Callable[[], dict[str, Any]],
) -> dict[str, Any]:
    """Return the compact candidate matrix, budget, and active engineer steering notes."""
    resolved = resolve_session_dir(active_path, session_dir)
    session = inspect_design_session(resolved)
    compact_rows: list[dict[str, Any]] = []
    for row in session["candidates"]:
        diag = row.get("diagnosis") or {}
        compact_rows.append(
            {
                "id": row["id"],
                "parent_ids": row["parent_ids"],
                "intent": row["intent"],
                "outcome": row["outcome"],
                "promoted": row["promoted"],
                "pass_count": row["pass_count"],
                "fail_count": row["fail_count"],
                "unknown_count": row["unknown_count"],
                "objectives": row["objectives"],
                "metrics": row["metrics"],
                "worst_constraint_id": (diag.get("summary") or {}).get("worst_constraint_id"),
                "worst_exceedance_ratio": (diag.get("summary") or {}).get("worst_exceedance_ratio"),
                "review_bundle": row["review_bundle"],
            }
        )
    return {
        "session_id": session["session_id"],
        "session_dir": session["session_dir"],
        "title": session["title"],
        "operations": session["operations"],
        "requirements": session["requirements"],
        "solver_calls_used": session["solver_calls_used"],
        "remaining_solver_budget": session["remaining_solver_budget"],
        "promoted_candidate_id": session["promoted_candidate_id"],
        "feasible_candidate_ids": session["feasible_candidate_ids"],
        "candidates": compact_rows,
        "steering_notes": session["steering_notes"],
        "studio": studio_hint_fn(),
    }


def add_steering_note_action(
    *,
    active_path: Path | None,
    message: str,
    author: str = "engineer",
    entity_ref: str | None = None,
    constraint_id: str | None = None,
    candidate_id: str | None = None,
    session_dir: str | None = None,
) -> dict[str, Any]:
    """Record a persistent steering note in the active design session."""
    resolved = resolve_session_dir(active_path, session_dir)
    result = add_steering_note(
        resolved,
        message=message,
        author=author,
        entity_ref=entity_ref,
        constraint_id=constraint_id,
        candidate_id=candidate_id,
    )
    result["session_dir"] = str(resolved)
    return result


def promote_candidate_action(
    *,
    active_path: Path | None,
    candidate_id: str,
    force: bool = False,
    session_dir: str | None = None,
    reload_session_fn: Callable[[Path], dict[str, Any]],
) -> dict[str, Any]:
    """Promote a verified candidate's model.py to the project folder and rebind the MCP session."""
    resolved = resolve_session_dir(active_path, session_dir)
    target = active_path.resolve() if active_path is not None else None
    result = promote_design_candidate(resolved, candidate_id, target_model_path=target, force=force)
    reloaded = reload_session_fn(Path(result["target_path"]))
    result["session_dir"] = str(resolved)
    result["studio"] = reloaded.get("studio")
    return result


def export_decision_report_action(
    *,
    active_path: Path | None,
    output_path: str | None = None,
    session_dir: str | None = None,
) -> dict[str, Any]:
    """Export a self-contained offline Decision Film HTML report for the active design session."""
    resolved = resolve_session_dir(active_path, session_dir)
    result = export_decision_report(resolved, output_path=output_path)
    result["session_dir"] = str(resolved)
    return result
