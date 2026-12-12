"""Native operation evaluation into permanent, never-promoted attempts."""

from __future__ import annotations

import sqlite3
import uuid
from dataclasses import replace
from pathlib import Path
from time import monotonic

from tuba.project.evidence import evidence_verdict
from tuba.project.freshness import export_study

from .artifacts import digest_file
from .checks import evaluate_checks, verification_checks
from .contracts import (
    Candidate,
    CheckResult,
    Evaluation,
    EvaluationContext,
    LoadedSearch,
)


def unknown_checks(specs, checks, reason):
    completed = {(c.constraint_id, c.operation) for c in checks}
    return tuple(CheckResult(spec.id, "unknown", spec.required, "unavailable", reason,
                             "Required check has not been evaluated", operation=operation,
                             unit=spec.unit, limit=spec.limit)
                 for spec in specs for operation in (spec.operations or (None,))
                 if (spec.id, operation) not in completed)


def evaluate_candidate(candidate: Candidate, model, loaded: LoadedSearch | EvaluationContext, *, archive, history,
                       solver=None, pre_checks=(), prepare_attempt=None) -> Evaluation:
    """Evaluate one candidate; optional preparation owns files inside this attempt.

    ``prepare_attempt(attempt_id)`` may evaluate upstream physics, apply verified
    operating loads and return CheckResults. Its files are sealed together with
    Code_Aster evidence. Failure or a required unknown/fail prevents the solve.
    """
    attempt_id = archive.begin_attempt(candidate.id)
    evaluation_id = "E" + uuid.uuid4().hex
    operations = loaded.settings.operations
    runs, checks = {}, list(pre_checks)
    history.append("evaluation.started", {"evaluation_id": evaluation_id, "attempt_id": attempt_id,
                                         "operations": operations}, candidate.id)
    status, error_kind, diagnostic = "complete", None, None
    cancelled = False
    try:
        if prepare_attempt is not None:
            try:
                prepared = tuple(prepare_attempt(attempt_id))
                if any(not isinstance(check, CheckResult) for check in prepared):
                    raise TypeError("Attempt preparation must return CheckResult records")
                checks.extend(prepared)
            except (OSError, sqlite3.Error, KeyboardInterrupt):
                raise
            except Exception as exc:
                status, error_kind = "failed", f"preparation:{type(exc).__name__}"
                diagnostic = {"exception_class": type(exc).__name__, "message": str(exc)[:4000]}
        checks.extend(unknown_checks(tuple(s for s in loaded.check_specs if s.kind == 'design_requirement'),
                                     checks, 'design_requirement_unchecked'))
        clearance = max((float(s.options.get("clearance_m", 0.0)) for s in loaded.check_specs
                         if s.kind == "cold_clearance"), default=0.0)
        report = None
        try:
            report = model.verify(clearance_m=clearance, script=loaded.namespace.get("__search_model_script__"))
        except (OSError, sqlite3.Error):
            raise
        except Exception as exc:
            status, error_kind = "failed", f"verification:{type(exc).__name__}"
            diagnostic = {"exception_class": type(exc).__name__, "message": str(exc)[:4000]}
        if report is not None:
            checks.extend(verification_checks(report, loaded.check_specs, model=model))
            history.append("candidate.verified", {"attempt_id": attempt_id, "report": report.to_dict()}, candidate.id)
        required_ids = {spec.id for spec in loaded.check_specs if spec.required}
        cold_failed = bool(error_kind) or report is None or not report.passed or any(
            (c.required or c.constraint_id in required_ids) and c.verdict in {"fail", "unknown"} for c in checks)
        if cold_failed:
            status = "failed" if error_kind else "not_started"
        else:
            for operation in operations:
                folder = archive.operation_dir(attempt_id, operation)
                exporter = loaded.settings.solver(folder)
                start = monotonic()
                history.append("operation.started", {"attempt_id": attempt_id, "operation": operation}, candidate.id)
                # Recorder calls stay outside the execution exception handler.
                try:
                    study = export_study(exporter, model, operation, folder, loaded.settings.volume_export)
                    port = solver if solver is not None else exporter
                    run = port.solve_exported_study(model, study)
                except KeyboardInterrupt:
                    cancelled, status = True, "interrupted"
                    break
                except (OSError, sqlite3.Error):
                    raise
                except Exception as exc:
                    status, error_kind = "failed", f"solver:{type(exc).__name__}"
                    diagnostic = {"exception_class": type(exc).__name__, "message": str(exc)[:4000]}
                    if isinstance(exc, RuntimeError) and any(word in str(exc).lower() for word in
                            ("runtime", "no code_aster", "not available", "no executable")):
                        error_kind = "runtime"
                    history.append("operation.failed", {"attempt_id": attempt_id, "operation": operation,
                                   "elapsed_s": monotonic() - start, **diagnostic}, candidate.id)
                    break
                try:
                    run.validate_for_publication(model)
                    if not evidence_verdict(run.study.work_dir, run.study.solver_input_identity).reusable:
                        raise ValueError("Native evidence verdict is not reusable")
                except ValueError as exc:
                    status = "blocked"
                    diagnostic = {"exception_class": type(exc).__name__, "message": str(exc)[:4000]}
                    history.append("operation.untrusted", {"attempt_id": attempt_id, "operation": operation,
                                   "elapsed_s": monotonic() - start, **diagnostic}, candidate.id)
                    break
                runs[operation] = run
                history.append("operation.completed", {"attempt_id": attempt_id, "operation": operation,
                    "elapsed_s": monotonic() - start,
                    "result_state_ids": [state.id for state in (run.result_states or (run.result_state,))],
                    "artifact_dir": Path(run.study.work_dir).relative_to(archive.root).as_posix()}, candidate.id)
        # Seal execution before acceptance code can fail or reject the design.
        evidence_links = []
        for run in runs.values():
            folder = Path(run.study.work_dir)
            if folder.parent.name != attempt_id:
                link = (folder.parent / "inventory.json" if folder.parent.parent.name == "attempts"
                        else folder / "inventory.json")
                evidence_links.append(link.relative_to(archive.root).as_posix())
        inventory_ref = archive.seal_attempt(attempt_id, status, evidence_links=tuple(dict.fromkeys(evidence_links)))
        if not cold_failed and status == "complete":
            try:
                checks.extend(evaluate_checks(model, runs, loaded.check_specs,
                              user_evaluator=loaded.user_evaluator, candidate_id=candidate.id))
            except (OSError, sqlite3.Error):
                raise
            except Exception as exc:
                status, error_kind = "failed", f"checker:{type(exc).__name__}"
                diagnostic = {"exception_class": type(exc).__name__, "message": str(exc)[:4000]}
    except KeyboardInterrupt:
        cancelled, status = True, "interrupted"
        inventory_ref = archive.seal_attempt(attempt_id, status)
    except (OSError, sqlite3.Error):
        # Preserve every available byte and stop scheduling. Recovery owns missing events.
        archive.seal_attempt(attempt_id, "interrupted")
        raise
    checks.extend(unknown_checks(loaded.check_specs, checks, "evaluation_interrupted" if cancelled else "check_unavailable"))
    checks = [replace(check, evidence_refs=tuple(Path(ref).relative_to(archive.root).as_posix()
              if Path(ref).is_absolute() else ref for ref in check.evidence_refs)) for check in checks]
    evaluation = Evaluation(evaluation_id, candidate.id, attempt_id, status, operations, tuple(runs), tuple(checks), inventory_ref, error_kind,
                            digest_file(archive.path(inventory_ref)))
    if diagnostic:
        history.append("evaluation.diagnostic", {"attempt_id": attempt_id, **diagnostic,
                       "evidence_manifest_ref": inventory_ref}, candidate.id)
    for check in checks:
        history.append("constraint.checked", {"evaluation_id": evaluation_id, "attempt_id": attempt_id,
                       **check.to_dict()}, candidate.id)
    kind = "evaluation.interrupted" if cancelled else "evaluation.failed" if status == "failed" else "evaluation.completed"
    history.append(kind, evaluation.to_dict(), candidate.id)
    if cancelled:
        raise KeyboardInterrupt
    return evaluation
