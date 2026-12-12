"""One explicit native worker slot; only verified, fresh mesh diagnostics publish.

All lifecycle operations acquire the host's script lock before its solve lock.
The monitor never calls scene publication while holding the solve lock.
"""
from __future__ import annotations

import hashlib
import json
import threading
import time
from copy import deepcopy
from pathlib import Path
from uuid import uuid4

from tuba.analysis.mesh import read_native_line_mail
from tuba.project.mesh_artifacts import (
    atomic_json,
    digest,
    launch_mesh_worker,
    mesh_inputs,
    validate_artifact,
)

__all__ = ["MeshJobManager", "read_native_line_mail"]

class MeshJobManager:
    def __init__(self, studio):
        self.studio = studio
        self.root = studio.out_dir / ".mesh-jobs"
        self._job = None
        self._process = None
        self._artifact = None
        self._restored = False
        self._claim = None
        self._claim_token = None
        self._cleanup_obligation = None
        self._comparison_cache = None
        self._mesh_cache = {}
        self._artifacts = {}
        self._history_restored = set()
        self._scene_retirement_pending = False
        self._restore_cleanup_obligation()

    def _restore_cleanup_obligation(self):
        from tuba.project.claim import cleanup_claim
        if not hasattr(self.studio, "project"):
            return  # analysis-only cache readers have no project execution slot
        claim = cleanup_claim(self.studio.project.root)
        if not claim:
            return
        obligation = claim["cleanup_obligation"]
        job_id = obligation.get("job_id")
        directory = Path(obligation.get("directory", "")).resolve()
        if not isinstance(job_id, str) or len(job_id) != 32 or any(c not in "0123456789abcdef" for c in job_id):
            return  # claim still excludes work; an invalid identity must never be signalled
        if directory.name != job_id:
            return
        self._claim_token, self._cleanup_obligation = claim["token"], obligation
        try:
            job = json.loads((directory / "job.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            job = {"id": job_id, "mode": "convergence", "directory": str(directory), "identity": "",
                   "source_revision": self.studio.revision, "elapsed_seconds": 0.0}
        self._job = {**job, "id": job_id, "directory": str(directory), "state": "cancelled", "stage": "cleanup_pending",
                     "cleanup_pending": True, "error": "Owned Code_Aster cleanup must be verified; retry cleanup for this job."}
        self._restored = True

    @property
    def busy(self):
        # Host calls this under _solve_lock. Cancellation retains the slot until exit.
        return self._process is not None or self._cleanup_obligation is not None

    def _identity(self):
        host = self.studio
        if host._source_error or host.model is None or host.namespace is None:
            raise ValueError("model.py must run successfully before mesh generation.")
        sources = getattr(host, "_mesh_source_fingerprints", ())
        if not sources or host._dependency_fingerprints([Path(path) for path, _ in sources]) != sources:
            raise ValueError("Python or CAD source changed; run the current source before generating.")
        settings = host._study_settings() if host.study is not None else None
        volume = settings.volume_export if settings else None
        inputs = mesh_inputs(self._studio_mesh_model(), volume)
        records = [[path, value.hex() if value is not None else None] for path, value in sources]
        identity = hashlib.sha256(json.dumps([inputs, records], sort_keys=True).encode()).hexdigest()
        return identity, inputs, records

    def _clear_current(self, *, record_io_error=False):
        self._artifact = None
        mode = (self._job or {}).get("mode", "mesh")
        self._artifacts.pop(mode, None)
        if mode == "convergence":
            self._comparison_cache = None
        else:
            self._mesh_cache.clear()
        try:
            atomic_json(self.root / f"current-{mode}.json", {"job_id": None})
            atomic_json(self.root / "current.json", {"job_id": None})
        except OSError as exc:
            if not record_io_error:
                raise
            message = f"Current mesh pointer could not be cleared: {exc}"
            self._job["pointer_error"] = message
            existing = self._job.get("error", "")
            if message not in existing:
                self._job["error"] = f"{existing}; {message}" if existing else message

    def _refresh(self):
        try:
            identity, _, _ = self._identity()
        except (OSError, ValueError, TypeError) as exc:
            if self._job and self._job["state"] == "succeeded":
                self._job.update(state="stale", stage="stale", error=str(exc))
                self._retain_report()
            self._scene_retirement_pending |= self._artifact is not None
            self._artifact = None
            self._mesh_cache.clear()
            return
        if not self._restored:
            self._restored = True
            try:
                job_id = json.loads((self.root / "current.json").read_text(encoding="utf-8"))["job_id"]
                if isinstance(job_id, str) and len(job_id) == 32 and all(c in "0123456789abcdef" for c in job_id):
                    saved = json.loads((self.root / job_id / "request.json").read_text(encoding="utf-8"))
                    self._job = {"id": job_id, "mode": saved.get("mode", "mesh"), "state": "succeeded", "stage": "complete",
                                 "directory": str(self.root / job_id), "identity": saved["identity"],
                                 "source_revision": self.studio.revision, "elapsed_seconds": 0.0}
                    self._artifact = self._job
                    self._artifacts[self._job["mode"]] = self._job
            except (OSError, ValueError, KeyError, TypeError):
                pass
        if self._job and self._job["state"] == "succeeded":
            if self._job["identity"] != identity:
                self._job.update(state="stale", stage="stale", error="Mesh settings, Python or CAD identity changed; regenerate.")
                self._scene_retirement_pending |= self._artifact is not None
                self._clear_current()
                self._retain_report()
        if self._artifact:
            try:
                # Reverify bytes even in the same host: files may have changed externally.
                return self._validate_current(self._artifact, identity)
            except Exception as exc:
                self._job.update(state="failed", stage="failed", error=f"Mesh cache validation failed: {exc}")
                self._scene_retirement_pending = True
                self._clear_current()
                self._retain_report()

    def current_meshes(self):
        with self.studio._script_lock:
            self._refresh()
            mesh = self._artifact_for_mode("mesh")
            return (mesh,) if mesh is not None and not isinstance(mesh, dict) else ()

    def _artifact_for_mode(self, mode):
        """Independent current receipts share a process slot, not artifact lifetime."""
        try:
            identity, _, _ = self._identity()
        except (OSError, ValueError, TypeError):
            return None
        # A cancelled/failed replacement cannot restore its mode's retired receipt.
        if self._job and self._job.get("mode") == mode and self._job["state"] != "succeeded":
            return None
        if mode not in self._history_restored:
            self._history_restored.add(mode)
            if mode not in self._artifacts:
                try:
                    job_id = json.loads((self.root / f"current-{mode}.json").read_text(encoding="utf-8"))["job_id"]
                    if isinstance(job_id, str) and len(job_id) == 32 and all(c in "0123456789abcdef" for c in job_id):
                        job = json.loads((self.root / job_id / "job.json").read_text(encoding="utf-8"))
                        if job.get("mode") == mode and job.get("state") == "succeeded":
                            job["directory"] = str(self.root / job_id)
                            self._artifacts[mode] = job
                except (OSError, ValueError, KeyError, TypeError):
                    pass
        artifact = self._artifacts.get(mode)
        if artifact is None:
            return None
        try:
            if artifact["identity"] != identity:
                raise ValueError("Source or mesh policy changed; rerun this mesh operation.")
            return self._validate_current(artifact, identity)
        except Exception as exc:
            artifact.update(state="failed", stage="failed", error=str(exc))
            self._artifacts.pop(mode, None)
            if mode == "convergence":
                self._comparison_cache = None
            else:
                self._mesh_cache.clear()
            self._scene_retirement_pending = True
            atomic_json(self.root / f"current-{mode}.json", {"job_id": None})
            atomic_json(Path(artifact["directory"]) / "job.json", artifact)
            return None

    def _validate_current(self, job, identity):
        if job.get("mode") != "convergence":
            return validate_artifact(job["directory"], identity, cache=self._mesh_cache)
        from tuba.analysis.mesh_convergence import reopen_mesh_convergence
        cache = self._comparison_cache
        if cache and cache["identity"] == identity and cache["directory"] == job["directory"]:
            if all(digest(path) == expected for path,expected in cache["files"].items()):
                return deepcopy(cache["report"])
        root = Path(job["directory"])
        saved = json.loads((root / "comparison.json").read_text(encoding="utf-8"))
        files = [root / "comparison.json", root / "source_model.json"]
        for index,level in enumerate(saved["levels"]):
            names = ("model.json", "study_execution.json", *level["attestation"]["artifacts"])
            if any(Path(name).name != name for name in names):
                raise ValueError("Convergence artifact names must be local filenames.")
            files.extend(root / f"level-{index:02d}" / name for name in names)
        before = {str(path):digest(path) for path in files}
        report = reopen_mesh_convergence(self._studio_mesh_model(), job["directory"])
        verified_files = {root / "comparison.json", root / "source_model.json"}
        for index,level in enumerate(report["levels"]):
            verified_files.update(root / f"level-{index:02d}" / name for name in
                ("model.json", "study_execution.json", *level["attestation"]["artifacts"]))
        if verified_files != set(files):
            raise ValueError("Comparison cache inventory does not match independently verified solve artifacts.")
        if any(digest(path) != expected for path,expected in before.items()):
            raise ValueError("Convergence artifact bytes changed during verified import; rerun or reopen after the writer finishes.")
        self._comparison_cache = {"identity": identity, "directory": job["directory"], "report": deepcopy(report),
                                  "files": before}
        return report

    def _studio_mesh_model(self):
        return self.studio._mesh_model() if hasattr(self.studio, "_mesh_model") else self.studio.model

    def current_comparison(self):
        with self.studio._script_lock:
            self._refresh()
            value = self._artifact_for_mode("convergence")
            return value if isinstance(value, dict) else None

    def status(self):
        with self.studio._script_lock:
            current = self._refresh()
            job = dict(self._job or {"id": None, "mode": "mesh", "state": "idle", "stage": "idle"})
            if job["state"] == "running":
                job["elapsed_seconds"] = time.monotonic() - job["started_at"]
                try:
                    progress = json.loads((Path(job["directory"]) / "status.json").read_text(encoding="utf-8"))
                    if progress.get("stage") in {"preparing", "generating", "validating", "solving", "comparing"}:
                        job["stage"] = progress["stage"]
                    if job.get("mode") == "convergence":
                        job["levels"] = progress.get("levels", [])
                except (OSError, ValueError):
                    pass
            job.pop("started_at", None)
            settings = self.studio._study_settings_or_none()
            comparison = current if job.get("mode") == "convergence" and self._artifact else self._artifact_for_mode("convergence")
            job["comparison"] = comparison
            job["comparison_current"] = comparison is not None
            job["mesh_current"] = self._artifact_for_mode("mesh") is not None
            job.update(ok=True, current=self._artifact is not None, busy=self.busy, unsolved=job.get("mode") != "convergence" or not self._artifact,
                       cleanup_pending=bool(self._cleanup_obligation and job.get("state") != "running"),
                       convergence_config=settings.mesh_convergence if settings else None,
                       loaded_source_revision=self.studio.revision, source_error=self.studio._source_error,
                       source_revision=self.studio.revision if job["id"] is None else job["source_revision"])
            from tuba.solver.code_aster_process import convergence_capability
            job["convergence_capability"] = convergence_capability()
            if self._scene_retirement_pending and not self.studio._source_error:
                # Validate both retained modes before withdrawing served metadata.
                # Clear first: publication itself reads the already retired receipts.
                self._scene_retirement_pending = False
                try:
                    self.studio._publish_scene(advance_revision=False)
                except BaseException:
                    self._scene_retirement_pending = True
                    raise
            return job

    def start(self, *, force=False, expected_source_revision=None, mode="mesh"):
        from tuba.project.claim import SolveBusy, claim_solve, solve_claimed
        host = self.studio
        with host._script_lock:
            with host._solve_lock:
                if self.busy or host._solving or solve_claimed(host.project.root):
                    return 409, {"ok": False, "error": "A mesh worker, solve or review import already owns this project."}
                if expected_source_revision is not None and expected_source_revision != host.revision:
                    return 409, {"ok": False, "error": "Source revision changed; refresh before generating."}
                try:
                    identity, inputs, sources = self._identity()
                    process_model = None
                    if host.process_info()["status"] == "passed" and not host.process_info()["error"]:
                        process_model = host._analysis_namespace()["model"].to_dict()
                    if mode not in {"mesh", "convergence"}:
                        raise ValueError("Unsupported mesh job mode.")
                    settings = host._study_settings_or_none()
                    if mode == "convergence" and (settings is None or settings.mesh_convergence is None):
                        raise ValueError("Define MESH_CONVERGENCE and exactly one LOAD_CASES operation in study.py before running convergence.")
                    if mode == "convergence":
                        host._analysis_namespace()  # process projects require current passing hydraulics
                        from tuba.solver.code_aster_process import (
                            convergence_capability,
                        )
                        capability = convergence_capability()
                        if not capability["supported"]:
                            raise ValueError(capability["reason"])
                except (ValueError, OSError, TypeError) as exc:
                    return 422, {"ok": False, "error": str(exc)}
                if not force and self._refresh() is not None and self._job.get("mode") == mode:
                    return 200, self.status()
                job_id = uuid4().hex
                directory = self.root / job_id
                obligation = {"job_id": job_id, "directory": str(directory.resolve())} if mode == "convergence" else None
                claim = claim_solve(host.project.root, cleanup_obligation=obligation)
                try:
                    self._claim_token = claim.__enter__()
                except SolveBusy as exc:
                    return 409, {"ok": False, "error": str(exc)}
                self._claim = claim
                self._cleanup_obligation = obligation
                request = {"identity": identity, "inputs": inputs, "source_fingerprints": sources, "mode": mode}
                if process_model is not None:
                    request["process_model"] = process_model
                self._artifact = None
                self._job = {"id": job_id, "mode": mode, "state": "running", "stage": "preparing",
                             "identity": identity, "directory": str(directory), "source_revision": host.revision,
                             "started_at": time.monotonic(), "elapsed_seconds": 0.0}
                try:
                    atomic_json(directory / "request.json", request)
                    self._clear_current()
                    self._restored = True
                    self._process = self._launch(directory)
                except Exception as exc:
                    self._job.update(state="failed", stage="failed", error=f"Mesh worker could not start: {exc}")
                    self._process = None
                    self._job["worker_exited"] = True  # Popen did not return a worker handle
                    if mode == "convergence":
                        self._cleanup_runtime(self._job, cancel=True)
                    self._release_claim()
                    self._retain_report()
                    return 500, self.status()
                threading.Thread(target=self._monitor, args=(job_id, self._process), daemon=True,
                                 name="tuba-studio-mesh").start()
            # Remove an old mesh skin immediately, even if remeshing later fails.
            host._publish_scene(advance_revision=False)
            self._notify()
            return 202, self.status()

    def _launch(self, directory):
        # The worker re-runs model.py and must rebuild the host's model, so it
        # runs in the host's cwd: the project folder broke cwd-relative CAD paths
        # the host had resolved. Use the running checkout rather than
        # accidentally importing a different installed Tuba version.
        return launch_mesh_worker(self.studio.project.root, directory)

    def _monitor(self, job_id, process):
        process.wait()
        self._complete(job_id, process)

    def _complete(self, job_id, process):
        host = self.studio
        with host._script_lock:
            with host._solve_lock:
                if not self._job or self._job["id"] != job_id or self._process is not process:
                    return
                self._process = None
                job = self._job
                job["worker_exited"] = True
                job["elapsed_seconds"] = time.monotonic() - job["started_at"]
                if job.get("mode") == "convergence" and job["state"] == "cancelled":
                    self._cleanup_runtime(job, cancel=True)
                if job["state"] != "cancelled":
                    try:
                        if job.get("mode") == "convergence":
                            self._cleanup_runtime(job, cancel=process.returncode != 0)
                        try:
                            identity, _, _ = self._identity()
                        except (ValueError, OSError, TypeError):
                            identity = None
                        if identity != job["identity"] or host.revision != job["source_revision"]:
                            job.update(state="stale", error="Source or mesh policy changed while generating; regenerate.")
                        elif process.returncode != 0:
                            status = json.loads((Path(job["directory"]) / "status.json").read_text(encoding="utf-8"))
                            raise ValueError(status.get("error", f"Mesh worker exited {process.returncode}; inspect worker.log."))
                        else:
                            self._validate_current(job, identity)
                            job.update(state="succeeded", stage="complete")
                            self._artifact = job
                            self._artifacts[job["mode"]] = job
                            atomic_json(self.root / f"current-{job['mode']}.json", {"job_id": job_id})
                            atomic_json(self.root / "current.json", {"job_id": job_id})
                    except Exception as exc:
                        job.update(state="failed", error=str(exc))
                try:
                    if job["state"] != "succeeded":
                        self._clear_current(record_io_error=True)
                        job["stage"] = "cleanup_pending" if job.get("cleanup_pending") else job["state"]
                finally:
                    try:
                        self._retain_report()
                    finally:
                        self._release_claim()
            try:
                if not host._source_error:
                    host._publish_scene(advance_revision=False)
            except Exception as exc:
                job["publication_error"] = str(exc)
                if job["state"] == "succeeded":
                    job.update(state="failed", stage="failed", error=f"Mesh scene publication failed: {exc}")
                    self._clear_current(record_io_error=True)
            finally:
                job["elapsed_seconds"] = time.monotonic() - job["started_at"]
                self._retain_report()
                self._notify()

    def _cancel_process(self, process, job):
        """Extension seam: additional modes must clean up owned children before termination."""
        try:
            if job.get("mode") == "convergence":
                self._cleanup_runtime(job, cancel=True)
        finally:
            if process.poll() is None:
                process.terminate()

    def _cleanup_runtime(self, job, *, cancel):
        from tuba.solver.code_aster_process import ExecutionController
        try:
            controller = ExecutionController(job["directory"], cleanup_only=True)
            if cancel:
                controller.cancel()
            else:
                controller.cleanup()
            job.pop("cleanup_error", None)
            job["cleanup_pending"] = False
        except Exception as exc:
            message = f"Owned Code_Aster cleanup failed: {exc}"
            job.update(cleanup_error=message, error=message, cleanup_pending=True, stage="cleanup_pending")
            if not cancel:
                raise

    def _release_claim(self):
        if self._cleanup_obligation is not None and not self._job.get("cleanup_pending", False):
            from tuba.project.claim import release_cleanup_claim
            release_cleanup_claim(self.studio.project.root, token=self._claim_token, obligation=self._cleanup_obligation)
            self._cleanup_obligation = None
        if self._claim is not None:
            self._claim.__exit__(None, None, None)
            self._claim = None

    def _worker_exited(self):
        if self._process is not None:
            return self._process.poll() is not None
        if self._job.get("worker_exited"):
            return True
        from tuba.solver.code_aster_process import worker_process_identity
        directory = Path(self._job["directory"])
        receipt = json.loads((directory / "worker.json").read_text(encoding="utf-8"))
        if (receipt.get("schema") != "tuba.mesh-worker.v1" or receipt.get("job_id") != self._job["id"]
                or receipt.get("project_root") != str(self.studio.project.root.resolve())
                or not isinstance(receipt.get("pid"), int) or receipt["pid"] <= 1 or not receipt.get("starttime")):
            raise ValueError("Worker ownership identity is invalid; cleanup claim release refused.")
        observed = worker_process_identity(receipt["pid"])
        return observed is None or observed != {key: receipt[key] for key in ("pid", "starttime")}

    def _retain_report(self):
        """Host-owned outcome survives cancellation even if the child writes later."""
        if not self._job:
            return
        record = {key: value for key, value in self._job.items() if key != "started_at"}
        if "started_at" in self._job and not self._job.get("worker_exited"):
            record["elapsed_seconds"] = time.monotonic() - self._job["started_at"]
        record.update(schema="tuba.mesh-job-status.v1", unsolved=record.get("mode") != "convergence" or record.get("state") != "succeeded")
        try:
            atomic_json(Path(record["directory"]) / "job.json", record)
        except OSError as exc:
            # Preserve the truthful in-memory outcome if the output drive failed.
            self._job["report_error"] = f"Mesh job report could not be retained: {exc}"

    def cancel(self, job_id):
        host = self.studio
        with host._script_lock:
            with host._solve_lock:
                if not self._job or self._job["id"] != job_id:
                    return 404, {"ok": False, "error": "No such mesh job."}
                if self._job["state"] != "running":
                    if self._cleanup_obligation is not None:
                        self._cleanup_runtime(self._job, cancel=True)
                        if self._process is None and not self._job.get("cleanup_pending"):
                            try:
                                if not self._worker_exited():
                                    raise RuntimeError("Owned mesh worker still runs; retry cleanup after it exits.")
                                self._release_claim()
                                self._job.update(stage="cancelled", error="Job cancelled; owned runtime cleanup verified.")
                            except Exception as exc:
                                self._job.update(cleanup_pending=True, stage="cleanup_pending", cleanup_error=str(exc), error=str(exc))
                        self._retain_report()
                        return 200, self.status()
                    if self._job["state"] == "cancelled":
                        return 200, self.status()
                    return 409, {"ok": False, "error": "This mesh job is no longer running."}
                self._job.update(state="cancelled", stage="cancelled")
                try:
                    self._clear_current(record_io_error=True)
                finally:
                    try:
                        if self._process:
                            self._cancel_process(self._process, self._job)
                    finally:
                        self._retain_report()
            self._notify()
            return 200, self.status()

    def close(self):
        if self._job and self.busy:
            self.cancel(self._job["id"])

    def _notify(self):
        self.studio.broker.broadcast({"type": "mesh_status", **self.status()})
