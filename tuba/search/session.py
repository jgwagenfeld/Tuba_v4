"""Agentic design session store unifying tuba.search, MCP tools, and Studio review.

A design session freezes engineering requirements and study settings in an
append-only ``history.sqlite3`` archive outside the authored project tree.
Each candidate is evaluated in an isolated attempt using real cold verification,
optional pandapipes hydraulics, and native Code_Aster solving, retaining
immutable evidence, physics diagnosis, source diffs, human steering notes, and
self-contained 3D review bundles.
"""

from __future__ import annotations

import difflib
import json
import math
import re
import shutil
import sqlite3
import tempfile
import uuid
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from tuba.analysis.code_aster_artifacts import import_code_aster_artifacts
from tuba.analysis.derived import (
    allowable_unavailable_reason,
    interpolate_allowable_stress,
)
from tuba.analysis.provenance import SolverInputIdentity
from tuba.model import TubaModel
from tuba.physical import element_length, physical_properties_for_element
from tuba.project import load_project
from tuba.project.execution import project_namespace
from tuba.project.freshness import expected_identity
from tuba.project.source import save_source, source_revision
from tuba.project.study import StudySettings, study_settings
from tuba.visualization import (
    SceneBuildOptions,
    SceneRequest,
    build_visualization_scene,
    write_scene_bundle,
)

from .artifacts import ArtifactStore, atomic_json, digest_file, no_links
from .checks import compare_scalar
from .contracts import (
    Candidate,
    CheckResult,
    CheckSpec,
    Decision,
    EvaluationContext,
    decide,
    finite,
    json_copy,
    safe_id,
)
from .diagnosis import _element_temperature_c, diagnose_recorded_candidate
from .evaluate import evaluate_candidate
from .export import inspect_history, write_candidate_review
from .history import SCHEMA, History
from .process import evaluate_process_candidate
from .run import EvidenceCache, SearchSolverPort, coordinator, digest, objective_values

SESSION_MODE = "agentic-design"
POINTER_SCHEMA = "tuba.design_session.pointer.v1"
ACTIVE_POINTER_REL = Path(".tuba") / "active_design_session.json"


def _slug(text: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_.-]+", "-", str(text).strip()).strip("-.")
    return cleaned or "project"


def default_session_dir(project_root: Path, session_id: str | None = None) -> Path:
    root = Path(project_root).resolve()
    sid = safe_id(session_id or ("S" + uuid.uuid4().hex[:10]))
    return Path.home() / ".tuba" / "design_sessions" / f"{_slug(root.name)}-{sid}"


def write_active_session_pointer(project_root: Path, session_dir: Path, session_id: str) -> Path:
    pointer = Path(project_root).resolve() / ACTIVE_POINTER_REL
    pointer.parent.mkdir(parents=True, exist_ok=True)
    atomic_json(
        pointer,
        {
            "schema": POINTER_SCHEMA,
            "session_id": session_id,
            "session_dir": str(Path(session_dir).resolve()),
            "project_root": str(Path(project_root).resolve()),
        },
        replace=True,
    )
    return pointer


def read_active_session_pointer(project_root: Path) -> Path | None:
    pointer = Path(project_root).resolve() / ACTIVE_POINTER_REL
    if not pointer.is_file():
        return None
    try:
        payload = json.loads(pointer.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    raw_dir = payload.get("session_dir")
    if not isinstance(raw_dir, str) or not raw_dir:
        return None
    candidate = Path(raw_dir).resolve()
    return candidate if (candidate / "history.sqlite3").is_file() else None


def _normalize_requirements(raw: Mapping[str, Any] | None, operations: Sequence[str]) -> dict[str, Any]:
    req = dict(raw or {})
    ops = tuple(safe_id(str(op)) for op in (req.get("operations") or operations))
    if not ops:
        raise ValueError("Design session requires at least one declared Code_Aster operation.")

    cold_clear = finite(req.get("cold_clearance_m", 0.0), "cold_clearance_m")
    if cold_clear < 0:
        raise ValueError("cold_clearance_m must be nonnegative.")

    op_clear = req.get("operating_clearance_m")
    if op_clear is not None:
        op_clear = finite(op_clear, "operating_clearance_m")
        if op_clear < 0:
            raise ValueError("operating_clearance_m must be nonnegative.")
    op_env = str(req.get("operating_envelope", "bare"))
    if op_env not in {"bare", "insulation", "clearance", "maintenance"}:
        raise ValueError(f"Unsupported operating_envelope: {op_env!r}")

    def _limit_map(value: Any, name: str) -> dict[str, float]:
        if value is None:
            return {}
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            lim = finite(value, name)
            if lim < 0:
                raise ValueError(f"{name} must be nonnegative.")
            return {"*": lim}
        if isinstance(value, Mapping):
            out: dict[str, float] = {}
            for k, v in value.items():
                lim = finite(v, f"{name}[{k}]")
                if lim < 0:
                    raise ValueError(f"{name}[{k}] must be nonnegative.")
                out[str(k)] = lim
            return out
        raise ValueError(f"{name} must be a nonnegative number or node->limit mapping.")

    bounds = req.get("centerline_bounds_m")
    if bounds is not None:
        if (
            not isinstance(bounds, Sequence)
            or len(bounds) != 2
            or any(not isinstance(corner, Sequence) or len(corner) != 3 for corner in bounds)
        ):
            raise ValueError("centerline_bounds_m must be [[xmin, ymin, zmin], [xmax, ymax, zmax]].")
        bmin = [finite(v, "centerline_bounds_m[0]") for v in bounds[0]]
        bmax = [finite(v, "centerline_bounds_m[1]") for v in bounds[1]]
        if any(lo > hi for lo, hi in zip(bmin, bmax)):
            raise ValueError("centerline_bounds_m min corner must be <= max corner.")
        bounds = [bmin, bmax]

    max_vmis = req.get("max_von_mises_pa")
    if max_vmis is not None:
        max_vmis = finite(max_vmis, "max_von_mises_pa")
        if max_vmis <= 0:
            raise ValueError("max_von_mises_pa must be positive.")

    max_stress_ratio = req.get("max_user_stress_ratio")
    if max_stress_ratio is not None:
        max_stress_ratio = finite(max_stress_ratio, "max_user_stress_ratio")
        if max_stress_ratio <= 0:
            raise ValueError("max_user_stress_ratio must be positive.")

    max_len = req.get("max_pipe_length_m")
    if max_len is not None:
        max_len = finite(max_len, "max_pipe_length_m")
        if max_len <= 0:
            raise ValueError("max_pipe_length_m must be positive.")

    max_el = req.get("max_elements")
    if max_el is not None:
        if type(max_el) is not int or max_el < 1:
            raise ValueError("max_elements must be a positive integer.")

    fixed_endpoints: dict[str, list[float]] = {}
    for nid, xyz in (req.get("fixed_endpoints") or {}).items():
        if not isinstance(xyz, Sequence) or len(xyz) != 3:
            raise ValueError(f"fixed_endpoints[{nid!r}] must be [x, y, z].")
        fixed_endpoints[str(nid)] = [finite(c, f"fixed_endpoints[{nid}]") for c in xyz]

    return json_copy(
        {
            "operations": list(ops),
            "cold_clearance_m": cold_clear,
            "operating_clearance_m": op_clear,
            "operating_envelope": op_env,
            "reaction_force_limits_n": _limit_map(req.get("reaction_force_limits_n"), "reaction_force_limits_n"),
            "reaction_moment_limits_nm": _limit_map(req.get("reaction_moment_limits_nm"), "reaction_moment_limits_nm"),
            "max_displacement_m": _limit_map(req.get("max_displacement_m"), "max_displacement_m"),
            "max_von_mises_pa": max_vmis,
            "max_user_stress_ratio": max_stress_ratio,
            "centerline_bounds_m": bounds,
            "max_elements": max_el,
            "max_pipe_length_m": max_len,
            "fixed_endpoints": fixed_endpoints,
            "endpoint_tolerance_m": finite(req.get("endpoint_tolerance_m", 1e-4), "endpoint_tolerance_m"),
            "solver_options": dict(req.get("solver_options") or {}),
            "wall_temperature_model": req.get("wall_temperature_model"),
        }
    )


def _load_study_defaults(project_root: Path, namespace: Mapping[str, Any], requirements: Mapping[str, Any]) -> StudySettings:
    project = load_project(project_root)
    study = project.load_study()
    if study is not None:
        base = study_settings(study)
        ops = tuple(requirements.get("operations") or base.operations)
        opts = {**base.solver_options, **dict(requirements.get("solver_options") or {})}
        return StudySettings(ops, opts, base.volume_export)
    model = namespace["model"]
    ops = tuple(requirements.get("operations") or list(model.operations) or list(model.load_cases))
    if not ops:
        raise ValueError("Model declares no operations/load cases and no study.py exists.")
    return StudySettings(ops, dict(requirements.get("solver_options") or {}), None)


def start_design_session(
    project_root: str | Path,
    *,
    session_dir: str | Path | None = None,
    requirements: Mapping[str, Any] | None = None,
    max_solver_calls: int = 20,
    title: str | None = None,
    set_active_pointer: bool = True,
) -> dict[str, Any]:
    """Create a frozen-requirements agentic design session outside *project_root*."""
    project = load_project(project_root)
    no_links(project.root)
    if type(max_solver_calls) is not int or max_solver_calls < 0:
        raise ValueError("max_solver_calls must be a nonnegative integer.")

    namespace = project.run_model()
    study = project.load_study()
    default_ops: list[str] = []
    if study is not None:
        default_ops = list(study_settings(study).operations)
    else:
        model = namespace["model"]
        default_ops = list(model.operations) or list(model.load_cases)

    norm_req = _normalize_requirements(requirements, default_ops)
    if norm_req.get("wall_temperature_model") is None and study is not None:
        wtm = study.get("WALL_TEMPERATURE_MODEL") if isinstance(study, Mapping) else getattr(study, "WALL_TEMPERATURE_MODEL", None)
        if wtm is not None:
            norm_req["wall_temperature_model"] = wtm
    settings = _load_study_defaults(project.root, namespace, norm_req)

    session_id = "S" + uuid.uuid4().hex[:10]
    root = Path(session_dir).resolve() if session_dir is not None else default_session_dir(project.root, session_id).resolve()
    no_links(root)
    if root.is_relative_to(project.root) or project.root.is_relative_to(root):
        raise ValueError("Design session archive must stay outside the authored project directory.")
    if root.exists() and any(root.iterdir()):
        raise FileExistsError(f"Design session directory already exists and is not empty: {root}")

    root.mkdir(parents=True, exist_ok=True)
    archive = ArtifactStore(root)
    atomic_json(root / "requirements.json", norm_req)

    # Capture project starter files (model.py + study.py if present + local dependencies).
    starter_files = [project.model_path]
    if project.study_path.is_file():
        starter_files.append(project.study_path)
    for dep in namespace.get("__tuba_project_dependencies__", ()):
        dep_path = Path(dep).resolve()
        if dep_path.is_relative_to(project.root):
            starter_files.append(dep_path)
    source_ref = archive.capture_files(project.root, starter_files)

    manifest = {
        "schema": SCHEMA,
        "run_id": session_id,
        "mode": SESSION_MODE,
        "title": title or f"{project.name} design session",
        "project_root": str(project.root),
        "project_name": project.name,
        "source_manifest_ref": source_ref,
        "requirements": norm_req,
        "requirements_digest": digest(norm_req),
        "max_solver_calls": max_solver_calls,
        "settings": {
            "operations": list(settings.operations),
            "solver_options": json_copy(settings.solver_options),
            "volume_export": settings.volume_export,
        },
        "scope": (
            "Agentic design session: feasibility is scoped strictly to declared frozen checks, "
            "operations, and verified solver evidence; not an implicit ASME/EN piping-code qualification."
        ),
    }
    with History.create(root / "history.sqlite3", manifest):
        pass

    pointer_path = None
    if set_active_pointer:
        try:
            pointer_path = str(write_active_session_pointer(project.root, root, session_id))
        except OSError:
            pointer_path = None

    return json_copy(
        {
            "status": "initialized",
            "session_id": session_id,
            "session_dir": str(root),
            "project_root": str(project.root),
            "pointer_path": pointer_path,
            "requirements": norm_req,
            "max_solver_calls": max_solver_calls,
            "operations": list(settings.operations),
        }
    )


def _open_session(session_dir: str | Path) -> tuple[ArtifactStore, Path]:
    root = Path(session_dir).resolve()
    no_links(root)
    if not (root / "history.sqlite3").is_file():
        raise FileNotFoundError(f"Design session does not exist: {root}")
    return ArtifactStore(root), root


def _validate_session_manifest(archive: ArtifactStore, history: History) -> dict[str, Any]:
    manifest = history.manifest()
    if manifest.get("mode") != SESSION_MODE:
        raise ValueError(f"Expected {SESSION_MODE!r} session, got {manifest.get('mode')!r}")
    req_path = archive.path("requirements.json")
    if not req_path.is_file():
        raise ValueError("Frozen requirements.json is missing from the design session.")
    req = json.loads(req_path.read_text(encoding="utf-8"))
    if digest(req) != manifest.get("requirements_digest"):
        raise ValueError("Session frozen requirements.json digest mismatch.")
    return manifest


def _node_xyz(node: Any) -> tuple[float, float, float]:
    coords = node.coords
    return (float(coords[0]), float(coords[1]), float(coords[2]))


def _design_requirement_checks(model: TubaModel, requirements: Mapping[str, Any]) -> tuple[CheckResult, ...]:
    checks: list[CheckResult] = []

    bounds = requirements.get("centerline_bounds_m")
    if bounds is not None:
        bmin, bmax = bounds
        outside = []
        for elem in model.elements:
            if elem.type not in {"pipe_straight", "pipe_bend"}:
                continue
            for nid in (elem.n1, elem.n2):
                node = model.nodes.get(nid)
                if node is None:
                    continue
                if any(c < lo - 1e-6 or c > hi + 1e-6 for c, lo, hi in zip(_node_xyz(node), bmin, bmax)):
                    outside.append(f"node:{nid}")
        outside = list(dict.fromkeys(outside))
        checks.append(
            CheckResult(
                "design.centerline_bounds",
                "fail" if outside else "pass",
                True,
                "model",
                "out_of_bounds" if outside else "within_bounds",
                f"Pipe nodes outside declared bounds: {', '.join(outside)}" if outside else "All pipe nodes stay within declared bounds.",
                entity_refs=tuple(outside),
                details={"bounds_m": bounds},
            )
        )

    fixed_endpoints = requirements.get("fixed_endpoints") or {}
    if fixed_endpoints:
        tol = float(requirements.get("endpoint_tolerance_m", 1e-4))
        bad: list[str] = []
        for nid, target_xyz in fixed_endpoints.items():
            node = model.nodes.get(nid)
            if node is None:
                bad.append(f"node:{nid}")
                continue
            dist = math.sqrt(sum((c - t) ** 2 for c, t in zip(_node_xyz(node), target_xyz)))
            if dist > tol:
                bad.append(f"node:{nid}")
        checks.append(
            CheckResult(
                "design.fixed_endpoints",
                "fail" if bad else "pass",
                True,
                "model",
                "endpoints_moved" if bad else "endpoints_preserved",
                f"Fixed endpoints missing or moved beyond {tol} m: {', '.join(bad)}" if bad else "All fixed endpoints preserved.",
                entity_refs=tuple(bad),
            )
        )

    max_el = requirements.get("max_elements")
    if max_el is not None:
        count = len(model.elements)
        checks.append(
            CheckResult(
                "design.max_elements",
                "pass" if count <= max_el else "fail",
                True,
                "model",
                "within_limit" if count <= max_el else "limit_exceeded",
                f"Element count {count} vs max {max_el}",
                measured_value=float(count),
                limit=float(max_el),
                unit="1",
                comparator="max",
            )
        )

    max_len = requirements.get("max_pipe_length_m")
    if max_len is not None:
        total_len = sum(element_length(model, e) for e in model.elements if e.type in {"pipe_straight", "pipe_bend"})
        checks.append(
            CheckResult(
                "design.max_pipe_length",
                "pass" if total_len <= max_len else "fail",
                True,
                "model",
                "within_limit" if total_len <= max_len else "limit_exceeded",
                f"Pipe length {total_len:.3f} m vs max {max_len:.3f} m",
                measured_value=float(total_len),
                limit=float(max_len),
                unit="m",
                comparator="max",
            )
        )

    return tuple(checks)


def _supported_nodes(model: TubaModel) -> list[str]:
    return sorted({s.node for s in model.supports if s.node in model.nodes})


def _build_check_specs_and_evaluator(model: TubaModel, requirements: Mapping[str, Any], pre_checks: Sequence[CheckResult]):
    ops = tuple(requirements["operations"])
    specs: list[CheckSpec] = [
        CheckSpec("cold.model", "cold_model", True, (), (), None, None, {}),
        *(CheckSpec(f"evidence.{op}", "evidence_verified", True, (op,), (), None, None, {}) for op in ops),
        *(CheckSpec(c.constraint_id, "design_requirement", True, (), (), None, None, {}) for c in pre_checks),
    ]
    cold_clear = float(requirements.get("cold_clearance_m", 0.0))
    if cold_clear > 0.0 or model.obstacles:
        specs.append(CheckSpec("cold.clearance", "cold_clearance", True, (), (), None, None, {"clearance_m": cold_clear}))

    op_clear = requirements.get("operating_clearance_m")
    if op_clear is not None:
        specs.append(
            CheckSpec(
                "operating.clearance",
                "operating_clearance",
                True,
                ops,
                (),
                None,
                None,
                {"clearance_m": float(op_clear), "envelope_type": requirements.get("operating_envelope", "bare")},
            )
        )

    # Reaction force limits
    reac_force_map: dict[str, float] = dict(requirements.get("reaction_force_limits_n") or {})
    expanded_force: dict[str, float] = {}
    if "*" in reac_force_map:
        for nid in _supported_nodes(model):
            expanded_force[nid] = float(reac_force_map["*"])
    for nid, lim in reac_force_map.items():
        if nid != "*":
            expanded_force[nid] = float(lim)
    for nid, lim in sorted(expanded_force.items()):
        specs.append(CheckSpec(f"reaction.force.{safe_id(nid)}", "reaction_force", True, ops, (f"node:{nid}",), lim, "N", {}))

    # Displacement limits (explicit per-node or global max)
    disp_map: dict[str, float] = dict(requirements.get("max_displacement_m") or {})
    global_disp_limit = disp_map.get("*")
    for nid, lim in sorted(disp_map.items()):
        if nid != "*":
            specs.append(CheckSpec(f"displacement.{safe_id(nid)}", "displacement", True, ops, (f"node:{nid}",), float(lim), "m", {}))
    if global_disp_limit is not None:
        specs.append(CheckSpec("displacement.max", "user_evaluator", True, ops, (), float(global_disp_limit), "m", {}))

    # Reaction moment limits
    moment_map: dict[str, float] = dict(requirements.get("reaction_moment_limits_nm") or {})
    expanded_moment: dict[str, float] = {}
    if "*" in moment_map:
        for nid in _supported_nodes(model):
            expanded_moment[nid] = float(moment_map["*"])
    for nid, lim in moment_map.items():
        if nid != "*":
            expanded_moment[nid] = float(lim)
    for nid, lim in sorted(expanded_moment.items()):
        specs.append(CheckSpec(f"reaction.moment.{safe_id(nid)}", "user_evaluator", True, ops, (f"node:{nid}",), lim, "N m", {}))

    # Max FE Von Mises stress limit
    max_vmis = requirements.get("max_von_mises_pa")
    if max_vmis is not None:
        specs.append(CheckSpec("stress.max_von_mises", "user_evaluator", True, ops, (), float(max_vmis), "Pa", {}))

    # User-supplied allowable-stress reference screening ratio (ADR 0007: not a standards compliance certification)
    max_stress_ratio = requirements.get("max_user_stress_ratio")
    if max_stress_ratio is not None:
        specs.append(
            CheckSpec(
                "stress.user_allowable_ratio",
                "user_evaluator",
                True,
                ops,
                (),
                float(max_stress_ratio),
                "1",
                {"screening_notice": "User-supplied reference stress ratio; not a piping-code compliance certification."},
            )
        )

    # Optional user-owned study.py CHECK_SPECS / CHECK_EVALUATOR hooks
    study_extra_specs = tuple(requirements.get("_study_check_specs") or ())
    study_extra_evaluator = requirements.get("_study_check_evaluator")
    for extra in study_extra_specs:
        if isinstance(extra, CheckSpec):
            specs.append(extra)

    def user_evaluator(context) -> tuple[CheckResult, ...]:
        results: list[CheckResult] = []
        for op in ops:
            run = context.runs.get(op)
            if run is None:
                continue
            states = run.result_states or (run.result_state,)
            for state in states:
                reac_ev = (str(Path(run.study.work_dir) / "study_reac.csv"),)
                depl_ev = (str(Path(run.study.work_dir) / "study_depl.csv"),)
                # Moment checks
                for nid, lim in sorted(expanded_moment.items()):
                    vec = (state.node_reactions or {}).get(nid)
                    avail = vec is not None and len(vec) >= 6 and all(type(v) in (int, float) and math.isfinite(v) for v in vec[3:6])
                    val = math.hypot(*vec[3:6]) if avail else None
                    chk = compare_scalar(
                        constraint_id=f"reaction.moment.{safe_id(nid)}",
                        value=val,
                        limit=lim,
                        unit="N m",
                        comparator="max",
                        required=True,
                        basis="code_aster",
                        operation=op,
                        result_state_id=state.id,
                        entity_refs=(f"node:{nid}",),
                        evidence_refs=reac_ev,
                    )
                    results.append(chk)

                # Global max displacement check
                if global_disp_limit is not None:
                    best_val = None
                    best_node = None
                    for nid, vec in (state.node_displacements or {}).items():
                        if vec is not None and len(vec) >= 3 and all(type(v) in (int, float) and math.isfinite(v) for v in vec[:3]):
                            mag = math.hypot(*vec[:3])
                            if best_val is None or mag > best_val:
                                best_val, best_node = mag, nid
                    results.append(
                        compare_scalar(
                            constraint_id="displacement.max",
                            value=best_val,
                            limit=float(global_disp_limit),
                            unit="m",
                            comparator="max",
                            required=True,
                            basis="code_aster",
                            operation=op,
                            result_state_id=state.id,
                            entity_refs=(f"node:{best_node}",) if best_node else (),
                            evidence_refs=depl_ev,
                        )
                    )

                # Max FE Von Mises stress check
                if max_vmis is not None:
                    best_vmis = None
                    best_elem = None
                    for eid, payload in (state.element_results or {}).items():
                        val = payload.get("max_von_mises") if isinstance(payload, Mapping) else None
                        if type(val) in (int, float) and math.isfinite(val):
                            if best_vmis is None or float(val) > best_vmis:
                                best_vmis, best_elem = float(val), eid
                    # Choose an existing attested evidence file in the work dir.
                    attest_files = (state.metadata.get("solve_attestation") or {}).get("artifacts") or {}
                    ev_file = next(
                        (
                            str(Path(run.study.work_dir) / name)
                            for name in ("study_vmis.csv", "study_sieq.csv", "study_sief.csv", "study_efge.csv", "study_execution.json")
                            if name in attest_files or (Path(run.study.work_dir) / name).is_file()
                        ),
                        str(Path(run.study.work_dir) / "study_execution.json"),
                    )
                    results.append(
                        compare_scalar(
                            constraint_id="stress.max_von_mises",
                            value=best_vmis,
                            limit=float(max_vmis),
                            unit="Pa",
                            comparator="max",
                            required=True,
                            basis="code_aster",
                            operation=op,
                            result_state_id=state.id,
                            entity_refs=(f"element:{best_elem}",) if best_elem else (),
                            evidence_refs=(ev_file,),
                        )
                    )

                # User-supplied allowable stress screening ratio (never extrapolates outside schedule)
                if max_stress_ratio is not None:
                    elements_by_id = {e.id: e for e in model.elements}
                    attest_files = (state.metadata.get("solve_attestation") or {}).get("artifacts") or {}
                    ev_file = next(
                        (
                            str(Path(run.study.work_dir) / name)
                            for name in ("study_vmis.csv", "study_sieq.csv", "study_sief.csv", "study_efge.csv", "study_execution.json")
                            if name in attest_files or (Path(run.study.work_dir) / name).is_file()
                        ),
                        str(Path(run.study.work_dir) / "study_execution.json"),
                    )
                    best_ratio = None
                    best_ratio_elem = None
                    missing_reason = None
                    for eid, payload in (state.element_results or {}).items():
                        val = payload.get("max_von_mises") if isinstance(payload, Mapping) else None
                        elem = elements_by_id.get(eid)
                        if elem is None or not (type(val) in (int, float) and math.isfinite(val)):
                            continue
                        op_temp = _element_temperature_c(model, op, elem)
                        if op_temp is None:
                            missing_reason = f"Operation {op!r} has no finite metal temperature for allowable lookup."
                            continue
                        allowable = interpolate_allowable_stress(model, elem.material, op_temp)
                        if allowable is None or allowable <= 0:
                            missing_reason = allowable_unavailable_reason(model, elem.material, op_temp)
                            continue
                        ratio = float(val) / allowable
                        if best_ratio is None or ratio > best_ratio:
                            best_ratio, best_ratio_elem = ratio, eid
                    if best_ratio is None:
                        results.append(
                            CheckResult(
                                "stress.user_allowable_ratio",
                                "unknown",
                                True,
                                "code_aster",
                                "allowable_or_stress_unavailable",
                                missing_reason or "FE Von Mises stress or user allowable stress schedule unavailable.",
                                operation=op,
                                result_state_id=state.id,
                                evidence_refs=(ev_file,),
                                limit=float(max_stress_ratio),
                                unit="1",
                                comparator="max",
                                details={
                                    "screening_notice": "User-supplied reference stress ratio; not a piping-code compliance certification."
                                },
                            )
                        )
                    else:
                        chk = compare_scalar(
                            constraint_id="stress.user_allowable_ratio",
                            value=best_ratio,
                            limit=float(max_stress_ratio),
                            unit="1",
                            comparator="max",
                            required=True,
                            basis="code_aster",
                            operation=op,
                            result_state_id=state.id,
                            entity_refs=(f"element:{best_ratio_elem}",) if best_ratio_elem else (),
                            evidence_refs=(ev_file,),
                        )
                        results.append(
                            CheckResult(
                                chk.constraint_id,
                                chk.verdict,
                                chk.required,
                                chk.basis,
                                chk.reason_code,
                                f"{chk.message} (user-supplied reference screening ratio, not code certification)",
                                operation=chk.operation,
                                result_state_id=chk.result_state_id,
                                entity_refs=chk.entity_refs,
                                evidence_refs=chk.evidence_refs,
                                details={
                                    **dict(chk.details),
                                    "screening_notice": "User-supplied reference stress ratio; not a piping-code compliance certification.",
                                },
                                measured_value=chk.measured_value,
                                limit=chk.limit,
                                unit=chk.unit,
                                comparator=chk.comparator,
                            )
                        )
        if callable(study_extra_evaluator):
            extra_results = study_extra_evaluator(context)
            if extra_results:
                results.extend(extra_results)
        return tuple(results)

    has_user = bool(
        expanded_moment
        or global_disp_limit is not None
        or max_vmis is not None
        or max_stress_ratio is not None
        or callable(study_extra_evaluator)
    )
    return tuple(specs), (user_evaluator if has_user else None)


def _model_pipe_mass_kg(model: TubaModel) -> float:
    total = 0.0
    for elem in model.elements:
        if elem.type in {"pipe_straight", "pipe_bend"}:
            try:
                props = physical_properties_for_element(model, elem)
                total += float(props.mass_kg_per_m) * float(element_length(model, elem))
            except Exception:
                continue
    return round(total, 3)


def _capture_candidate_source(
    archive: ArtifactStore,
    project_root: Path,
    model_code: str | None,
    dependencies: Sequence[str],
) -> str:
    """Capture candidate model.py (from text or project folder) + declared local units."""
    for dep in dependencies:
        dep_path = Path(dep)
        if dep_path.is_absolute() or ".." in dep_path.parts or dep_path.suffix != ".py":
            raise ValueError(f"Invalid dependency path: {dep!r}")
        if dep_path.name in {"study.py", "search.py"}:
            raise ValueError("Candidates may not override frozen study.py or search.py.")

    if model_code is None:
        files = ["model.py", *dependencies]
        # Auto-include units/*.py if present in project_root.
        units_dir = project_root / "units"
        if units_dir.is_dir():
            for unit_file in sorted(units_dir.glob("*.py")):
                rel = unit_file.relative_to(project_root).as_posix()
                if rel not in files:
                    files.append(rel)
        return archive.capture_files(project_root, files)

    # Stage inline model_code + project helper units in a temporary directory, then capture into ArtifactStore.
    with tempfile.TemporaryDirectory(prefix="tuba-cand-src-") as tmp:
        stage = Path(tmp)
        (stage / "model.py").write_text(model_code.replace("\r\n", "\n"), encoding="utf-8")
        copied = ["model.py"]
        units_dir = project_root / "units"
        if units_dir.is_dir():
            for unit_file in sorted(units_dir.glob("*.py")):
                rel = unit_file.relative_to(project_root)
                target = stage / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(unit_file, target)
                copied.append(rel.as_posix())
        for dep in dependencies:
            src = project_root / dep
            if not src.is_file():
                raise FileNotFoundError(f"Declared dependency not found: {dep}")
            target = stage / dep
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, target)
            if dep not in copied:
                copied.append(dep)
        return archive.capture_files(stage, copied)


def _source_text_for_candidate(archive: ArtifactStore, candidate: Candidate) -> str:
    ref = candidate.parameters.get("source_manifest_ref")
    if not ref:
        return ""
    inv = archive.verify_inventory(ref)
    entry = next((f for f in inv["files"] if f.get("logical_name") == "model.py"), None)
    if entry is None:
        return ""
    return archive.path(entry["path"]).read_text(encoding="utf-8-sig")


def _write_candidate_bundle(session_dir: Path, archive: ArtifactStore, candidate_id: str, model: TubaModel | None) -> str | None:
    """Emit a self-contained web scene bundle for Studio rendering at reviews/<candidate_id>/."""
    review_dir = archive.path(f"reviews/{safe_id(candidate_id)}")
    if review_dir.exists():
        shutil.rmtree(review_dir)
    try:
        write_candidate_review(session_dir, candidate_id, review_dir, include_decisions=True)
        return f"reviews/{safe_id(candidate_id)}"
    except Exception:
        if model is None:
            return None
        try:
            scene = build_visualization_scene(
                SceneRequest(
                    model,
                    options=SceneBuildOptions(include_physical_envelopes=True),
                    scene_id=f"scene:design:{candidate_id}",
                )
            )
            scene.extra["search"] = {
                "candidate_id": candidate_id,
                "result_status": "unsolved_preview",
                "scope": "Candidate reference geometry; no verified solver results available",
            }
            write_scene_bundle(scene, review_dir)
            return f"reviews/{safe_id(candidate_id)}"
        except Exception:
            return None


def _active_steering_notes(events: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "sequence": e["sequence"],
            "timestamp": e["timestamp"],
            **e["payload"],
        }
        for e in events
        if e["kind"] == "human.steering"
    ]


def evaluate_design_candidate(
    session_dir: str | Path,
    *,
    candidate_id: str,
    intent: str,
    model_code: str | None = None,
    parent_id: str | None = None,
    dependencies: Sequence[str] = (),
    solver: Any = None,
    process_backend: Any = None,
    write_review: bool = True,
) -> dict[str, Any]:
    """Register, build, verify, solve (Code_Aster + optional pandapipes), and diagnose one candidate."""
    archive, root = _open_session(session_dir)
    safe_id(candidate_id)
    parents = (safe_id(parent_id),) if parent_id else ()

    with coordinator(archive), History.open(archive.path("history.sqlite3")) as history:
        manifest = _validate_session_manifest(archive, history)
        existing = {c.id: c for c in history.candidates()}
        if candidate_id in existing:
            raise ValueError(f"Candidate {candidate_id!r} already exists; use a new candidate_id for revisions.")
        if parent_id and parent_id not in existing:
            raise ValueError(f"Unknown parent_id: {parent_id!r}")

        project_root = Path(manifest["project_root"])
        source_ref = _capture_candidate_source(archive, project_root, model_code, dependencies)
        candidate = Candidate(candidate_id, parents, {"source_manifest_ref": source_ref}, intent)
        history.record_candidate(candidate)

        new_source = _source_text_for_candidate(archive, candidate)
        diff_text = ""
        if parent_id:
            old_source = _source_text_for_candidate(archive, existing[parent_id])
            diff_text = "".join(
                difflib.unified_diff(
                    old_source.splitlines(True),
                    new_source.splitlines(True),
                    fromfile=f"{parent_id}/model.py",
                    tofile=f"{candidate_id}/model.py",
                )
            )
            history.append("candidate.source_diff", {"parent_id": parent_id, "files": {"model.py": diff_text}}, candidate_id)

        inv = archive.verify_inventory(source_ref)
        source_path = archive.path(next(f["path"] for f in inv["files"] if f["logical_name"] == "model.py"))
        atomic_json(archive.path(f"candidates/{candidate_id}/parameters.json"), candidate.parameters)

        requirements = manifest["requirements"]
        settings = StudySettings(
            tuple(manifest["settings"]["operations"]),
            dict(manifest["settings"].get("solver_options") or {}),
            manifest["settings"].get("volume_export"),
        )

        # Build candidate TubaModel in isolated namespace.
        model: TubaModel | None = None
        bound_process = None
        try:
            with project_namespace(source_path) as ns:
                exec(compile(source_path.read_text(encoding="utf-8-sig"), str(source_path), "exec", dont_inherit=True), ns)
                model = ns.get("model")
                if not isinstance(model, TubaModel):
                    raise ValueError("model.py must bind a TubaModel named 'model'.")
                if ns.get("process") is not None:
                    from tuba.process.network import BoundProcessNetwork

                    cand_bound = ns.get("process")
                    if not isinstance(cand_bound, BoundProcessNetwork):
                        raise ValueError("model.py process must be a BoundProcessNetwork.")
                    cand_bound.verify_for(model)
                    bound_process = cand_bound
        except (OSError, sqlite3.Error):
            raise
        except Exception as exc:
            decision = Decision(
                candidate_id,
                "build-" + uuid.uuid4().hex,
                "evaluation_failed",
                ("candidate_build_failed",),
                details={"type": type(exc).__name__, "message": str(exc)},
            )
            history.append("candidate.decision", decision.to_dict(), candidate_id)
            return json_copy(
                {
                    "candidate_id": candidate_id,
                    "parent_id": parent_id,
                    "outcome": decision.outcome,
                    "reason_codes": list(decision.reason_codes),
                    "build_error": {"type": type(exc).__name__, "message": str(exc)},
                    "checks": [],
                    "diagnosis": {
                        "schema": "tuba.search.diagnosis.v1",
                        "status": "build_failed",
                        "hypotheses_to_test": [f"Fix {type(exc).__name__} in model.py: {exc}"],
                    },
                    "steering_notes": _active_steering_notes(history.events()),
                    "remaining_solver_budget": max(
                        0,
                        manifest["max_solver_calls"] - sum(e["kind"] == "solver.invoked" for e in history.events()),
                    ),
                }
            )

        eval_reqs = dict(requirements)
        study_ns = load_project(project_root).load_study()
        if study_ns is not None:
            extra_specs = study_ns.get("CHECK_SPECS") if isinstance(study_ns, Mapping) else getattr(study_ns, "CHECK_SPECS", None)
            extra_eval = study_ns.get("CHECK_EVALUATOR") if isinstance(study_ns, Mapping) else getattr(study_ns, "CHECK_EVALUATOR", None)
            if extra_specs:
                eval_reqs["_study_check_specs"] = tuple(extra_specs)
            if callable(extra_eval):
                eval_reqs["_study_check_evaluator"] = extra_eval
        pre_checks = _design_requirement_checks(model, requirements)
        specs, user_evaluator = _build_check_specs_and_evaluator(model, eval_reqs, pre_checks)
        objectives = objective_values(model, ("pipe_length_m", "bend_count", "support_count"))
        objectives["pipe_mass_kg"] = _model_pipe_mass_kg(model)
        design_digest = digest(model.to_dict())

        # Solver evidence cache (reuses exact-identity Code_Aster attempts across candidates).
        cache = EvidenceCache(archive, history)
        cache.collect(archive, history)
        solver_port = SearchSolverPort(
            archive,
            history,
            candidate_id,
            cache,
            solver,
            settings,
            manifest["max_solver_calls"],
        )

        # Coupled pandapipes + Code_Aster path when model binds a process network and single op.
        used_process_path = (
            bound_process is not None
            and len(settings.operations) == 1
            and requirements.get("wall_temperature_model") is not None
        )
        if used_process_path:
            if process_backend is None:
                from tuba.process.pandapipes import PandapipesBackend

                process_backend = PandapipesBackend()
            evaluation, decision = evaluate_process_candidate(
                candidate,
                model,
                bound_process,
                backend=process_backend,
                archive=archive,
                history=history,
                settings=settings,
                structural_checks=specs,
                wall_temperature_model=requirements["wall_temperature_model"],
                user_evaluator=user_evaluator,
                solver=solver_port,
                pre_checks=pre_checks,
            )
        else:
            model_ref = archive.save_model(candidate_id, model)
            valid_pre = all(c.verdict == "pass" for c in pre_checks)
            identities = {}
            if valid_pre:
                for op in settings.operations:
                    try:
                        identities[op] = expected_identity(
                            model,
                            op,
                            solver_options=settings.solver_options,
                            volume_export=settings.volume_export,
                        ).to_dict()
                    except Exception:
                        identities = {}
                        break
            history.append(
                "candidate.built",
                {
                    "model_ref": model_ref,
                    "design_digest": design_digest,
                    "source_manifest_ref": source_ref,
                    "solver_identities": identities,
                    "objectives": objectives,
                    "check_specs": [s.to_dict() for s in specs],
                },
                candidate_id,
            )
            context = EvaluationContext(
                {"__search_model_script__": new_source},
                settings,
                specs,
                user_evaluator,
            )
            evaluation = evaluate_candidate(
                candidate,
                model,
                context,
                archive=archive,
                history=history,
                solver=solver_port,
                pre_checks=pre_checks,
            )
            decision = decide(evaluation, specs, settings.operations)
            history.append("candidate.decision", decision.to_dict(), candidate_id)

        # Compute physics diagnosis from verified artifacts.
        diagnosis = diagnose_recorded_candidate(root, candidate_id, evaluation_id=evaluation.id)
        history.append(
            "candidate.diagnosis",
            {
                "evaluation_id": evaluation.id,
                "attempt_id": evaluation.attempt_id,
                "diagnosis": diagnosis,
            },
            candidate_id,
        )

        review_rel = _write_candidate_bundle(root, archive, candidate_id, model) if write_review else None
        if review_rel:
            history.append(
                "candidate.review_written",
                {"evaluation_id": evaluation.id, "bundle": review_rel},
                candidate_id,
            )

        events_now = history.events()
        solver_calls_used = sum(e["kind"] == "solver.invoked" for e in events_now)

    return json_copy(
        {
            "candidate_id": candidate_id,
            "parent_id": parent_id,
            "evaluation_id": evaluation.id,
            "attempt_id": evaluation.attempt_id,
            "outcome": decision.outcome,
            "reason_codes": list(decision.reason_codes),
            "primary_constraint_id": decision.primary_constraint_id,
            "objectives": objectives,
            "checks": [c.to_dict() for c in evaluation.checks],
            "diagnosis": diagnosis,
            "source_diff": diff_text,
            "review_bundle": review_rel,
            "steering_notes": _active_steering_notes(events_now),
            "solver_calls_used": solver_calls_used,
            "remaining_solver_budget": max(0, manifest["max_solver_calls"] - solver_calls_used),
        }
    )


def add_steering_note(
    session_dir: str | Path,
    *,
    message: str,
    author: str = "engineer",
    entity_ref: str | None = None,
    constraint_id: str | None = None,
    candidate_id: str | None = None,
) -> dict[str, Any]:
    """Append an immutable human-in-the-loop steering note visible to MCP agents and Studio."""
    if not isinstance(message, str) or not message.strip():
        raise ValueError("Steering note message must be nonempty.")
    archive, _ = _open_session(session_dir)
    with coordinator(archive), History.open(archive.path("history.sqlite3")) as history:
        _validate_session_manifest(archive, history)
        payload = {
            "author": str(author or "engineer").strip(),
            "message": message.strip(),
            "entity_ref": entity_ref.strip() if isinstance(entity_ref, str) and entity_ref.strip() else None,
            "constraint_id": constraint_id.strip() if isinstance(constraint_id, str) and constraint_id.strip() else None,
            "target_candidate_id": candidate_id.strip() if isinstance(candidate_id, str) and candidate_id.strip() else None,
        }
        seq = history.append("human.steering", payload, candidate_id if candidate_id and any(c.id == candidate_id for c in history.candidates()) else None)
        return json_copy({"status": "recorded", "sequence": seq, **payload})


def promote_design_candidate(
    session_dir: str | Path,
    candidate_id: str,
    *,
    target_model_path: str | Path | None = None,
    force: bool = False,
) -> dict[str, Any]:
    """Promote an archived candidate's model.py into the workspace project folder."""
    archive, root = _open_session(session_dir)
    with coordinator(archive), History.open(archive.path("history.sqlite3")) as history:
        manifest = _validate_session_manifest(archive, history)
        snapshot = inspect_history(root, candidate_id=candidate_id)
        if not snapshot["candidates"]:
            raise ValueError(f"Unknown candidate: {candidate_id}")
        row = snapshot["candidates"][0]
        outcome = row.get("outcome")
        if not force and outcome not in {"feasible_retained", "selected", "feasible_not_selected"}:
            raise ValueError(
                f"Refusing to promote candidate {candidate_id!r} with outcome {outcome!r}; "
                "only feasible candidates can be promoted unless force=True."
            )
        candidate = next(c for c in history.candidates() if c.id == candidate_id)
        code = _source_text_for_candidate(archive, candidate)
        if not code:
            raise ValueError(f"Archived model.py unavailable for candidate {candidate_id!r}.")

        dest = Path(target_model_path).resolve() if target_model_path else (Path(manifest["project_root"]) / "model.py").resolve()
        current_rev = source_revision(dest) if dest.exists() else None
        new_rev = save_source(dest, code, current_rev)
        seq = history.append(
            "candidate.promoted",
            {
                "candidate_id": candidate_id,
                "outcome": outcome,
                "target_path": str(dest),
                "source_revision": new_rev,
                "forced": bool(force),
            },
            candidate_id,
        )
        return json_copy(
            {
                "status": "promoted",
                "sequence": seq,
                "candidate_id": candidate_id,
                "outcome": outcome,
                "target_path": str(dest),
                "source_revision": new_rev,
            }
        )


def _extract_peak_metrics(checks: Sequence[Mapping[str, Any]], diagnosis: Mapping[str, Any] | None) -> dict[str, float | None]:
    max_reac_f: float | None = None
    max_reac_m: float | None = None
    max_disp: float | None = None
    max_vmis: float | None = None

    for c in checks:
        val = c.get("measured_value")
        if not (isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(float(val))):
            continue
        fval = float(val)
        cid = str(c.get("constraint_id", ""))
        unit = c.get("unit")
        if unit == "N" and "force" in cid:
            max_reac_f = fval if max_reac_f is None else max(max_reac_f, fval)
        elif unit == "N m" and "moment" in cid:
            max_reac_m = fval if max_reac_m is None else max(max_reac_m, fval)
        elif unit == "m" and "displacement" in cid:
            max_disp = fval if max_disp is None else max(max_disp, fval)
        elif unit == "Pa" and "stress" in cid:
            max_vmis = fval if max_vmis is None else max(max_vmis, fval)

    if diagnosis:
        for r in diagnosis.get("reaction_attribution") or ():
            f = r.get("force_magnitude_n")
            if isinstance(f, (int, float)) and math.isfinite(f):
                max_reac_f = float(f) if max_reac_f is None else max(max_reac_f, float(f))
            m = r.get("moment_magnitude_nm")
            if isinstance(m, (int, float)) and math.isfinite(m):
                max_reac_m = float(m) if max_reac_m is None else max(max_reac_m, float(m))
        sf = diagnosis.get("stress_and_flexibility") or {}
        pd = sf.get("peak_displacement") or {}
        if isinstance(pd.get("magnitude_m"), (int, float)):
            max_disp = float(pd["magnitude_m"]) if max_disp is None else max(max_disp, float(pd["magnitude_m"]))
        for el in sf.get("top_stressed_elements") or ():
            vm = el.get("max_von_mises_pa")
            if isinstance(vm, (int, float)):
                max_vmis = float(vm) if max_vmis is None else max(max_vmis, float(vm))

    return {
        "max_reaction_force_n": round(max_reac_f, 3) if max_reac_f is not None else None,
        "max_reaction_moment_nm": round(max_reac_m, 3) if max_reac_m is not None else None,
        "max_displacement_m": round(max_disp, 6) if max_disp is not None else None,
        "max_von_mises_pa": round(max_vmis, 2) if max_vmis is not None else None,
    }


def candidate_centerline_geometry(session_dir: str | Path, candidate_id: str) -> dict[str, Any] | None:
    """Extract compact cold + deformed pipe segments for 3D A/B ghost overlay in Studio."""
    archive, root = _open_session(session_dir)
    snapshot = inspect_history(root, candidate_id=candidate_id)
    if not snapshot["candidates"]:
        return None
    row = snapshot["candidates"][0]
    build = row.get("build")
    if not build or not build.get("model_ref"):
        return None
    model = TubaModel.from_dict(json.loads(archive.path(build["model_ref"]).read_text(encoding="utf-8")))

    # Try to read nodal displacements from the latest completed operation.
    displacements: dict[str, tuple[float, float, float]] = {}
    evaluations = row.get("evaluations") or []
    if evaluations:
        attempt_id = evaluations[-1]["attempt_id"]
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
                run = import_code_aster_artifacts(
                    model=model,
                    work_dir=archive.path(art_dir),
                    expected_identity=SolverInputIdentity.from_dict(raw_id),
                )
                for nid, vec in (run.result_state.node_displacements or {}).items():
                    if vec and len(vec) >= 3 and all(isinstance(v, (int, float)) and math.isfinite(v) for v in vec[:3]):
                        displacements[nid] = (float(vec[0]), float(vec[1]), float(vec[2]))
                break
            except Exception:
                continue

    segments = []
    all_pts: list[tuple[float, float, float]] = []
    for elem in model.elements:
        if elem.type not in {"pipe_straight", "pipe_bend"}:
            continue
        n1 = model.nodes.get(elem.n1)
        n2 = model.nodes.get(elem.n2)
        if n1 is None or n2 is None:
            continue
        sec = model.sections.get(elem.section)
        radius = float(getattr(sec, "OD", 0.1)) * 0.5 if sec is not None else 0.05
        p1 = list(_node_xyz(n1))
        p2 = list(_node_xyz(n2))
        all_pts.extend([(p1[0], p1[1], p1[2]), (p2[0], p2[1], p2[2])])
        d1 = displacements.get(elem.n1)
        d2 = displacements.get(elem.n2)
        deformed_disp = [list(d1), list(d2)] if (d1 is not None and d2 is not None) else None
        segments.append(
            {
                "element_id": elem.id,
                "type": elem.type,
                "radius_m": round(radius, 5),
                "cold_points": [p1, p2],
                "displacements": deformed_disp,
            }
        )

    supports = []
    for sup in model.supports:
        node = model.nodes.get(sup.node)
        if node is None:
            continue
        supports.append(
            {
                "id": sup.id,
                "node": sup.node,
                "type": sup.type,
                "point": list(_node_xyz(node)),
            }
        )

    bounds = None
    if all_pts:
        bounds = [
            min(p[0] for p in all_pts),
            min(p[1] for p in all_pts),
            min(p[2] for p in all_pts),
            max(p[0] for p in all_pts),
            max(p[1] for p in all_pts),
            max(p[2] for p in all_pts),
        ]

    return json_copy(
        {
            "candidate_id": candidate_id,
            "segments": segments,
            "supports": supports,
            "bounds": bounds,
            "has_displacements": bool(displacements),
        }
    )


def inspect_design_session(session_dir: str | Path) -> dict[str, Any]:
    """Return the complete Live Candidate Matrix payload for MCP agents and Studio UI."""
    archive, root = _open_session(session_dir)
    snapshot = inspect_history(root)
    manifest = snapshot["run"]
    events = snapshot["events"]

    diag_by_cand: dict[str, dict[str, Any]] = {}
    review_by_cand: dict[str, str] = {}
    promoted_cand: str | None = None
    for event in events:
        if event["kind"] == "candidate.diagnosis" and event.get("candidate_id"):
            diag_by_cand[event["candidate_id"]] = event["payload"].get("diagnosis") or {}
        elif event["kind"] == "candidate.review_written" and event.get("candidate_id"):
            review_by_cand[event["candidate_id"]] = event["payload"].get("bundle")
        elif event["kind"] == "candidate.promoted":
            promoted_cand = event["payload"].get("candidate_id")

    rows = []
    for row in snapshot["candidates"]:
        cid = row["id"]
        evals = row.get("evaluations") or []
        latest_eval = evals[-1] if evals else None
        checks = latest_eval.get("checks", []) if latest_eval else []
        diagnosis = diag_by_cand.get(cid)
        metrics = _extract_peak_metrics(checks, diagnosis)
        bundle_rel = review_by_cand.get(cid)
        if bundle_rel and not (archive.path(bundle_rel) / "scene.json").is_file():
            bundle_rel = None
        rows.append(
            {
                "id": cid,
                "parent_ids": row.get("parent_ids", []),
                "intent": row.get("intent", ""),
                "outcome": row.get("outcome"),
                "reason_codes": row.get("reason_codes", []),
                "promoted": cid == promoted_cand,
                "objectives": (row.get("build") or {}).get("objectives") or {},
                "metrics": metrics,
                "checks": [
                    {
                        "constraint_id": c["constraint_id"],
                        "verdict": c["verdict"],
                        "required": c["required"],
                        "operation": c.get("operation"),
                        "entity_refs": c.get("entity_refs", []),
                        "measured_value": c.get("measured_value"),
                        "limit": c.get("limit"),
                        "unit": c.get("unit"),
                        "comparator": c.get("comparator"),
                        "reason_code": c.get("reason_code"),
                    }
                    for c in checks
                ],
                "pass_count": sum(1 for c in checks if c["verdict"] == "pass"),
                "fail_count": sum(1 for c in checks if c["verdict"] == "fail"),
                "unknown_count": sum(1 for c in checks if c["verdict"] == "unknown"),
                "diagnosis": diagnosis,
                "review_bundle": bundle_rel,
            }
        )

    solver_calls_used = sum(e["kind"] == "solver.invoked" for e in events)
    return json_copy(
        {
            "available": True,
            "session_id": manifest["run_id"],
            "session_dir": str(root),
            "title": manifest.get("title"),
            "project_root": manifest.get("project_root"),
            "project_name": manifest.get("project_name"),
            "requirements": manifest.get("requirements", {}),
            "operations": (manifest.get("settings") or {}).get("operations", []),
            "max_solver_calls": manifest.get("max_solver_calls", 0),
            "solver_calls_used": solver_calls_used,
            "remaining_solver_budget": max(0, int(manifest.get("max_solver_calls", 0)) - solver_calls_used),
            "promoted_candidate_id": promoted_cand,
            "candidates": rows,
            "feasible_candidate_ids": [r["id"] for r in rows if r["outcome"] in {"feasible_retained", "selected", "feasible_not_selected"}],
            "steering_notes": _active_steering_notes(events),
            "event_count": len(events),
            "history_digest": digest_file(archive.path("history.sqlite3")),
        }
    )


def compare_design_candidates(
    session_dir: str | Path,
    candidate_a: str,
    candidate_b: str,
    *,
    include_geometry: bool = True,
) -> dict[str, Any]:
    """Compare two recorded candidates across checks, objectives, peak solver metrics, and model.py diff."""
    archive, root = _open_session(session_dir)
    session = inspect_design_session(root)
    by_id = {c["id"]: c for c in session["candidates"]}
    if candidate_a not in by_id:
        raise ValueError(f"Unknown candidate_a: {candidate_a!r}")
    if candidate_b not in by_id:
        raise ValueError(f"Unknown candidate_b: {candidate_b!r}")
    row_a, row_b = by_id[candidate_a], by_id[candidate_b]

    def _delta_row(va: float | None, vb: float | None) -> dict[str, float | None]:
        delta = (vb - va) if (va is not None and vb is not None) else None
        pct = (delta / abs(va) * 100.0) if (delta is not None and abs(va) > 1e-12) else None
        return {
            "a": va,
            "b": vb,
            "delta": round(delta, 6) if delta is not None else None,
            "delta_pct": round(pct, 2) if pct is not None else None,
        }

    obj_keys = sorted(set(row_a["objectives"]) | set(row_b["objectives"]))
    objective_deltas = {
        k: _delta_row(row_a["objectives"].get(k), row_b["objectives"].get(k))
        for k in obj_keys
    }
    metric_keys = sorted(set(row_a["metrics"]) | set(row_b["metrics"]))
    metric_deltas = {
        k: _delta_row(row_a["metrics"].get(k), row_b["metrics"].get(k))
        for k in metric_keys
    }

    counts_a: dict[tuple[str, str], int] = {}
    for c in row_a["checks"]:
        k2 = (str(c["constraint_id"]), str(c.get("operation") or ""))
        counts_a[k2] = counts_a.get(k2, 0) + 1
    counts_b: dict[tuple[str, str], int] = {}
    for c in row_b["checks"]:
        k2 = (str(c["constraint_id"]), str(c.get("operation") or ""))
        counts_b[k2] = counts_b.get(k2, 0) + 1

    def _ckey(c: Mapping[str, Any]) -> tuple[str, str, tuple[str, ...]]:
        k2 = (str(c["constraint_id"]), str(c.get("operation") or ""))
        if counts_a.get(k2, 0) <= 1 and counts_b.get(k2, 0) <= 1:
            return (k2[0], k2[1], ())
        return (k2[0], k2[1], tuple(c.get("entity_refs") or ()))

    checks_a = {_ckey(c): c for c in row_a["checks"]}
    checks_b = {_ckey(c): c for c in row_b["checks"]}
    transitions = []
    for key in sorted(set(checks_a) | set(checks_b)):
        ca, cb = checks_a.get(key), checks_b.get(key)
        va = ca["verdict"] if ca else "absent"
        vb = cb["verdict"] if cb else "absent"
        if va == "fail" and vb == "pass":
            status = "fixed"
        elif va == "pass" and vb == "fail":
            status = "regressed"
        elif va == vb == "fail":
            status = "still_failing"
        elif va == vb == "pass":
            status = "still_passing"
        else:
            status = "changed"
        ma = ca.get("measured_value") if ca else None
        mb = cb.get("measured_value") if cb else None
        refs_union = list(dict.fromkeys(list(key[2]) + list((ca or {}).get("entity_refs") or ()) + list((cb or {}).get("entity_refs") or ())))
        transitions.append(
            {
                "constraint_id": key[0],
                "operation": key[1] or None,
                "entity_refs": refs_union,
                "verdict_a": va,
                "verdict_b": vb,
                "transition": status,
                "measured": _delta_row(ma, mb),
                "limit": (cb or ca or {}).get("limit"),
                "unit": (cb or ca or {}).get("unit"),
            }
        )

    with History.open(archive.path("history.sqlite3"), readonly=True) as history:
        cands = {c.id: c for c in history.candidates()}
        src_a = _source_text_for_candidate(archive, cands[candidate_a])
        src_b = _source_text_for_candidate(archive, cands[candidate_b])

    diff_lines = list(
        difflib.unified_diff(
            src_a.splitlines(True),
            src_b.splitlines(True),
            fromfile=f"{candidate_a}/model.py",
            tofile=f"{candidate_b}/model.py",
        )
    )
    changed_count = sum(1 for ln in diff_lines if (ln.startswith("+") or ln.startswith("-")) and not ln.startswith(("+++", "---")))

    payload: dict[str, Any] = {
        "candidate_a": {
            "id": row_a["id"],
            "outcome": row_a["outcome"],
            "intent": row_a["intent"],
            "review_bundle": row_a["review_bundle"],
        },
        "candidate_b": {
            "id": row_b["id"],
            "outcome": row_b["outcome"],
            "intent": row_b["intent"],
            "review_bundle": row_b["review_bundle"],
        },
        "objective_deltas": objective_deltas,
        "metric_deltas": metric_deltas,
        "check_transitions": transitions,
        "fixed_count": sum(1 for t in transitions if t["transition"] == "fixed"),
        "regressed_count": sum(1 for t in transitions if t["transition"] == "regressed"),
        "source_diff": "".join(diff_lines),
        "changed_line_count": changed_count,
    }
    if include_geometry:
        payload["geometry_a"] = candidate_centerline_geometry(root, candidate_a)
    return json_copy(payload)
