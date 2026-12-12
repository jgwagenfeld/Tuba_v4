"""Review preparation, staleness, external evidence polling, and solve orchestration."""

from __future__ import annotations

import shutil
import tempfile
import threading
from pathlib import Path
from typing import Any

from tuba.studio.transport import file_fingerprint


def external_evidence_signature(host: Any):
    from tuba.project.evidence import ATTESTATION, evidence_dir

    try:
        return tuple(
            (str(path), file_fingerprint(path))
            for operation in host._declared_operations()
            for path in (evidence_dir(host.project.root, operation) / ATTESTATION,)
        )
    except ValueError:
        return ()  # invalid study options remain inspectable and fail at the solve entry point


def poll_review_locked(host: Any) -> None:
    from tuba.project.claim import solve_claimed
    from tuba.project.evidence import study_artifact_dir

    if host.namespace is None or host._source_error or host.study is None:
        return
    if host.watch_fingerprint() != host._last_fingerprint:
        return  # run pending source edits first, so the importer sees the current model
    process = host.process_info()
    if process["available"] and (process["status"] != "passed" or process["error"]):
        return
    with host._solve_lock:
        if host._solving or host.mesh_jobs.busy or solve_claimed(host.project.root):
            return
        signature = host._external_evidence_signature()
        if not signature or signature == host._evidence_signature or any(digest is None for _, digest in signature):
            return
        try:
            namespace = host._analysis_namespace()
        except Exception as exc:
            host.review_error = f"{type(exc).__name__}: {exc}"
        else:
            host._solving = host._preparing = True
            artifact_dir = study_artifact_dir(host.project.root, host._declared_operations())
            threading.Thread(
                target=host._prepare_review,
                args=(namespace, artifact_dir),
                name="tuba-studio-external-review",
                daemon=True,
            ).start()
            return
    host._publish_scene(advance_revision=False)
    host.broker.broadcast({"type": "review_failed", "error": host.review_error})


def prepare_review(host: Any, namespace: dict[str, Any], artifact_dir: Path | None) -> None:
    try:
        host._produce_review(namespace, artifact_dir=artifact_dir)
    except Exception as exc:
        host.review_error = f"{type(exc).__name__}: {exc}"
        host.broker.broadcast({"type": "review_failed", "error": host.review_error})
    else:
        host.broker.broadcast(
            {
                "type": "review_ready",
                "bundle": "review",
                "bundle_url": f"{host.base_url}review/",
                "review_stale": host.review_stale,
            }
        )
    finally:
        with host._solve_lock:
            host._solving = host._preparing = False


def review_stale(host: Any) -> bool:
    """Spec decision 15 and ADR-0005: the review is stale when its evidence is no longer reusable."""
    from tuba.project.freshness import stale_operations

    if host._source_error:
        return bool(host._review_identities or (host.out_dir / "review" / "scene.json").is_file())
    if host.model is None or host.study is None:
        return False
    settings = host._study_settings_or_none()
    if settings is None:
        # study.py's solver options are invalid: nothing it would solve can match the review, and a Solve reports why.
        return True
    if host.process_info()["available"]:
        try:
            if host.process_info()["status"] != "passed" or host._review_process_inputs != host._process_inputs():
                return (host.out_dir / "review" / "scene.json").is_file()
            model = host._analysis_namespace(verify=False)["model"]
        except (TypeError, ValueError):
            return True
    else:
        if host._review_had_process:
            return True
        model = host.model
    attested = host._review_identities
    if not attested:
        return False
    try:
        stale = stale_operations(
            model,
            attested,
            project_root=host.project.root,
            solver_options=settings.solver_options,
            volume_export=settings.volume_export,
        )
    except (TypeError, ValueError):
        return True
    return bool(stale)


def current_mapping_meshes(host: Any):
    """Reuse verified Review mesh records only while model, study and evidence remain current."""
    if (
        host.model is None
        or host._source_error
        or host._study_settings_or_none() is None
        or not host._review_identities
        or host.review_stale
    ):
        return ()
    if host._review_mapping_meshes is None:
        from tuba.analysis.staged_run import ARTIFACTS, operation_folder_name
        from tuba.solver.aster_sidecar import load_and_attest_artifact_chain
        from tuba.solver.code_aster_runtime import execution_trust

        meshes = []
        host._review_mapping_mesh_error = None
        try:
            for identity in host._review_identities:
                root = host.out_dir / "review" / ARTIFACTS / operation_folder_name(identity.load_case)
                study, mesh, _, attestation = load_and_attest_artifact_chain(host._mesh_model(), root)
                if execution_trust(attestation) != "verified":
                    raise ValueError(f"Operation {identity.load_case!r} has no verified mesh attestation.")
                if mesh is not None:
                    if study.solver_input_identity != identity or mesh.solver_input_identity != identity:
                        raise ValueError(f"Operation {identity.load_case!r} mesh does not belong to this Review.")
                    meshes.append(mesh)
        except (OSError, ValueError) as exc:
            host._review_mapping_mesh_error = str(exc)
            meshes = []
        host._review_mapping_meshes = tuple(meshes)
    return host._review_mapping_meshes


def produce_review_locked(host: Any, namespace: dict[str, Any], *, artifact_dir: Path | None) -> None:
    from tuba.project.freshness import attested_identities

    # Capture what this import starts with. Evidence that changes during it remains pending.
    host._evidence_signature = host._external_evidence_signature()

    work = host.out_dir / ".review-work"
    shutil.rmtree(work, ignore_errors=True)
    settings = host._study_settings()
    if artifact_dir is not None and settings.operations:
        from tuba.project.study import import_study_evidence

        import_study_evidence(namespace, settings, artifact_dir)
    root = host._review_builder()(namespace, work, artifact_dir=artifact_dir)
    with host._script_lock, host._ifc_lock:
        if namespace.get("process") is not None:
            if namespace is not host._analysis_namespace() or host.watch_fingerprint() != host._last_fingerprint:
                raise ValueError("Process or study inputs changed during structural evaluation; Review was not published.")
        host._rewrite_review_references(
            Path(root),
            process_payload=host._process_attempt["projection"] if namespace.get("process") is not None else None,
            bound=namespace.get("process"),
        )
        identities = attested_identities(Path(root))
        host._swap_bundle("review", Path(root))
        host._review_process_inputs = host._process_inputs()
        host._review_had_process = namespace.get("process") is not None
        host._review_identities = identities
        host._review_mapping_meshes = None
        host._review_mapping_mesh_error = None
        host.review_error = None
    shutil.rmtree(work, ignore_errors=True)


def code_aster_commands(host: Any, case: str) -> tuple[int, dict[str, Any]]:
    """Compile the ``study.comm`` a Solve of *case* would run now from model.py and study.py."""
    with host._script_lock:
        if host.watch_fingerprint() != host._last_fingerprint:
            host.run_once()
        if host._source_error:
            return 422, {"ok": False, "error": "Project source has errors; reload it successfully before compiling a study."}
        if host.study is None:
            return 404, {"ok": False, "error": f"study.py solves no load case {case!r}."}
        try:
            settings = host._study_settings()
        except ValueError as exc:  # invalid solver options are the answer, not a stale file
            return 422, {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
        if case not in settings.operations:
            return 404, {"ok": False, "error": f"study.py solves no load case {case!r}."}
        try:
            model = host._analysis_namespace()["model"] if host.namespace is not None else None
        except (TypeError, ValueError) as exc:
            return 422, {"ok": False, "error": str(exc)}
        if model is None:
            return 400, {"ok": False, "error": "model.py has not run successfully yet."}
    from tuba.project.freshness import export_study

    # ignore_cleanup_errors: on Windows a mesher can still hold a file in the folder for a moment.
    with tempfile.TemporaryDirectory(prefix="tuba-comm-", ignore_cleanup_errors=True) as work:
        try:
            study = export_study(settings.solver(work), model, case, work, settings.volume_export)
            code = Path(study.input_files["comm"]).read_text(encoding="utf-8")
        except Exception as exc:  # a case the model can no longer compile
            return 422, {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
    return 200, {"ok": True, "case": case, "code": code}


def start_solve_locked(host: Any, force: bool) -> tuple[int, dict[str, Any]]:
    from tuba.project.claim import SolveBusy, claim_solve, solve_claimed

    if host.watch_fingerprint() != host._last_fingerprint:
        host.run_once()
    if host._source_error:
        return 400, {"ok": False, "error": "Project source has errors; reload it successfully before solving."}
    if host.study is None:
        return 400, {"ok": False, "error": f"{host.project.name} has no study.py to solve."}
    if host.namespace is None:
        return 400, {"ok": False, "error": "model.py has not run successfully yet."}
    try:
        namespace = host._analysis_namespace()
    except (TypeError, ValueError) as exc:
        return 422, {"ok": False, "error": str(exc)}

    with host._solve_lock:
        if host.mesh_jobs.busy:
            return 409, {"ok": False, "error": "A mesh job is running; wait or cancel it before solving."}
        if host._solving:
            busy = "The review is still being imported." if host._preparing else "A solve is already running."
            return 409, {"ok": False, "error": busy}
        if solve_claimed(host.project.root):
            return 409, {"ok": False, "error": "Another process is solving this project."}
        claim = claim_solve(host.project.root)
        try:
            claim_token = claim.__enter__()
        except SolveBusy:
            return 409, {"ok": False, "error": "Another process is solving this project."}
        host._solving = True
        host._solve_claim_token = claim_token
    try:
        threading.Thread(
            target=host._run_solve_thread,
            args=(namespace, force, claim),
            name="tuba-studio-solve",
            daemon=True,
        ).start()
    except Exception:
        claim.__exit__(None, None, None)
        with host._solve_lock:
            host._solve_claim_token = None
            host._solving = False
        raise
    return 202, {"ok": True}


def run_solve(host: Any, namespace: dict[str, Any], force: bool = False) -> None:
    from tuba.project.evidence import study_artifact_dir
    from tuba.project.solve import solve_project

    host.broker.broadcast({"type": "solve_started"})
    try:
        operations = host._study_settings().operations
        artifact_dir = None
        if operations:
            # Spec decisions 11 and 13: bring the project's evidence up to date, then review it.
            host.unverified = solve_project(
                host.project,
                namespace,
                force=force,
                solver=host.solver,
                claim_token=host._solve_claim_token,
            ).unverified
            artifact_dir = study_artifact_dir(host.project.root, operations)
        host._produce_review(namespace, artifact_dir=artifact_dir)
    except KeyboardInterrupt:
        raise
    except BaseException as exc:  # a study calling sys.exit() fails the solve, not the server
        host.review_error = f"{type(exc).__name__}: {exc}"
        host.broker.broadcast({"type": "solve_failed", "error": host.review_error})
    else:
        host.broker.broadcast(
            {
                "type": "solve_finished",
                "bundle": "review",
                "bundle_url": f"{host.base_url}review/",
                "review_stale": host.review_stale,
            }
        )
    finally:
        with host._solve_lock:
            host._solving = False
