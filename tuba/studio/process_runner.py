"""Hydraulic process execution and namespace mapping lifecycle for ProjectStudioServer."""

from __future__ import annotations

import hashlib
import json
import threading
from pathlib import Path
from typing import Any
from uuid import uuid4


def process_inputs(host: Any):
    from tuba.studio.process import process_bound

    bound = process_bound(host.namespace or {})
    if bound is None:
        return None
    sources = getattr(host, "_mesh_source_fingerprints", ())
    if host._source_error or host._dependency_fingerprints([Path(path) for path, _ in sources]) != sources:
        raise ValueError("Project source changed; run the current source and rerun hydraulics.")
    return hashlib.sha256(
        json.dumps(
            [
                bound.fingerprint,
                host.model.to_dict(),
                [(path, value.hex() if value is not None else None) for path, value in sources],
            ],
            sort_keys=True,
            allow_nan=False,
        ).encode()
    ).hexdigest()


def process_info(host: Any) -> dict[str, Any]:
    from tuba.project.claim import solve_claimed
    from tuba.studio.process import process_bound

    bound = (host.namespace or {}).get("process")
    info = {
        "available": bound is not None,
        "status": "not_evaluated",
        "can_run": False,
        "error": None,
        "bound_fingerprint": None,
    }
    if bound is None:
        return info
    try:
        bound = process_bound(host.namespace)
        info["bound_fingerprint"] = bound.fingerprint
        inputs = host._process_inputs()
    except (TypeError, ValueError) as exc:
        return info | {"status": "stale", "error": getattr(host, "_process_source_error", None) or str(exc)}
    attempt = host._process_attempt
    if attempt:
        if attempt["inputs"] != inputs:
            info.update(status="stale", error="Process inputs changed; rerun hydraulics.")
        else:
            info.update(status=attempt["status"], error=attempt.get("error"))
    if info["status"] == "passed":
        from tuba.studio.process import validate_process_study

        try:
            validate_process_study(bound, host.study)
        except (TypeError, ValueError) as exc:
            info["error"] = str(exc)
    info["can_run"] = not (host._solving or host.mesh_jobs.busy or solve_claimed(host.project.root))
    return info


def analysis_namespace_locked(host: Any, *, verify: bool = True):
    from tuba.studio.process import mapped_namespace, process_bound

    bound = process_bound(host.namespace or {})
    if bound is None:
        return host.namespace
    if host.process_info()["status"] != "passed":
        raise ValueError("Run hydraulics with current passing verified evidence before structural Solve.")
    attempt = host._process_attempt
    if verify:
        try:
            attempt["hydraulic"].verify_for(bound)
        except Exception as exc:
            attempt.update(status="failed", error=f"Hydraulic evidence verification failed: {exc}")
            raise
    if attempt.get("namespace") is None:
        attempt["namespace"] = mapped_namespace(host.namespace, bound, attempt["hydraulic"], host.study)
    return attempt["namespace"]


def mesh_model(host: Any):
    process = host.process_info()
    if process["status"] == "passed" and not process["error"]:
        return host._analysis_namespace(verify=False)["model"]
    return host.model


def _strict_atomic_json(path: Path, value: dict[str, Any]) -> None:
    from tuba._io import atomic_json

    atomic_json(
        path,
        value,
        replace=False,
        check_links=True,
        fsync=True,
        compact=True,
        sort_keys=True,
        allow_nan=False,
        trailing_newline=True,
    )


def start_process(host: Any):
    """Use the existing project job slot and retain each real hydraulic attempt."""
    from tuba.project.claim import SolveBusy, claim_solve, solve_claimed
    from tuba.studio.process import process_bound

    with host._script_lock:
        if host.watch_fingerprint() != host._last_fingerprint:
            host.run_once()
        if host.namespace is None or host._source_error:
            return 422, {"ok": False, "error": "model.py must run successfully before hydraulics."}
        try:
            bound = process_bound(host.namespace)
            if bound is None:
                raise ValueError("model.py declares no process network.")
            inputs = host._process_inputs()
        except (TypeError, ValueError) as exc:
            return 422, {"ok": False, "error": str(exc)}
        with host._solve_lock:
            if host._solving or host.mesh_jobs.busy or solve_claimed(host.project.root):
                return 409, {"ok": False, "error": "A hydraulic, mesh, solve or review job already owns this project."}
            claim = claim_solve(host.project.root)
            try:
                claim.__enter__()
            except SolveBusy as exc:
                return 409, {"ok": False, "error": str(exc)}
            directory = host.out_dir / "process-attempts" / uuid4().hex
            attempt = {"inputs": inputs, "status": "running", "directory": directory, "bound": bound}
            try:
                _strict_atomic_json(directory / "model.json", host.model.to_dict())
                for filename, fingerprint in host._mesh_source_fingerprints:
                    source = Path(filename)
                    if source.suffix == ".py" and source.is_file() and source.is_relative_to(host.project.root):
                        data = source.read_bytes()
                        if hashlib.sha256(data).digest() != fingerprint:
                            raise ValueError("Project source changed while retaining hydraulic inputs; retry.")
                        target = directory / "sources" / source.relative_to(host.project.root)
                        target.parent.mkdir(parents=True, exist_ok=True)
                        target.write_bytes(data)
                _strict_atomic_json(
                    directory / "request.json",
                    {
                        "inputs": inputs,
                        "bound": bound.to_dict(),
                        "source_fingerprints": [
                            (path, value.hex() if value is not None else None)
                            for path, value in host._mesh_source_fingerprints
                        ],
                    },
                )
            except Exception:
                claim.__exit__(None, None, None)
                raise
            host._process_attempt = attempt
            host._solving = host._process_running = True
        try:
            host.broker.broadcast({"type": "process_started", "status": "running"})
            host._publish_scene(advance_revision=False)
            threading.Thread(
                target=host._run_process,
                args=(attempt, claim),
                daemon=True,
                name="tuba-studio-hydraulics",
            ).start()
        except Exception as exc:
            claim.__exit__(None, None, None)
            with host._solve_lock:
                host._solving = host._process_running = False
            attempt.update(status="failed", error=f"Hydraulic job could not start: {exc}")
            _strict_atomic_json(directory / "status.json", {"status": "failed", "error": attempt["error"]})
            host.broker.broadcast({"type": "process_failed", **host.process_info()})
            return 500, {"ok": False, "error": attempt["error"]}
        return 202, {"ok": True, "status": "running"}


def run_process(host: Any, attempt: dict[str, Any], claim: Any) -> None:
    from tuba.process.pandapipes import PandapipesBackend
    from tuba.studio.process import process_projection

    event_type = "process_finished"
    try:
        hydraulic = PandapipesBackend().solve(attempt["bound"], attempt["directory"] / "hydraulics")
        projection = process_projection(attempt["bound"], hydraulic)
        _strict_atomic_json(attempt["directory"] / "process_review.json", projection)
        with host._script_lock:
            attempt.update(hydraulic=hydraulic, projection=projection, status=projection["status"])
            if host.process_info()["status"] == "stale":
                attempt.update(status="stale", error="Process inputs changed during hydraulics; rerun.")
    except BaseException as exc:
        event_type = "process_failed"
        with host._script_lock:
            attempt.update(status="failed", error=f"{type(exc).__name__}: {exc}")
    finally:
        claim.__exit__(None, None, None)
        with host._script_lock:
            try:
                _strict_atomic_json(
                    attempt["directory"] / "status.json",
                    {"status": attempt["status"], "error": attempt.get("error"), "inputs": attempt["inputs"]},
                )
                if host.model is not None and not host._source_error:
                    host._publish_scene(advance_revision=False)
            except Exception as exc:
                event_type = "process_failed"
                attempt.update(status="failed", error=f"Hydraulic publication failed: {exc}")
            finally:
                with host._solve_lock:
                    host._solving = host._process_running = False
            host.broker.broadcast({"type": event_type, **host.process_info()})
