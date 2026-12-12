"""Project-studio host: a project folder's Build and Review bundles over the preview transport."""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import tempfile
import threading
import time
import traceback
from contextlib import contextmanager
from pathlib import Path
from typing import TYPE_CHECKING, Any

import tuba.studio.candidates as studio_candidates
import tuba.studio.ifc_exchange as ifc_exchange
import tuba.studio.process_runner as process_runner
import tuba.studio.review_pipeline as review_pipeline
from tuba.model import TubaModel
from tuba.studio.transport import PreviewServer, file_fingerprint
from tuba.visualization.viewer import MAX_SCENE_BYTES
from tuba.visualization.web_export import write_scene_bundle

if TYPE_CHECKING:
    from tuba.project.study import StudySettings

MAX_REFERENCE_SCENE_BYTES = MAX_SCENE_BYTES


class ProjectStudioServer(PreviewServer):
    """The studio for a project folder: ``model.py`` drives Build, ``study.py`` drives Review.

    The live model scene is the ``build/`` bundle and the solved or imported review is
    ``review/``. A Run never overwrites a review, and Review never shows results for a
    model that has changed since without saying so (``review_stale``): a review is stale
    when an operation it was solved for would now attest a different identity.
    """

    def __init__(
        self,
        project: str | Path,
        out_dir: str | Path,
        *,
        host: str = "127.0.0.1",
        port: int = 8765,
        poll_interval_s: float = 0.25,
        debounce_s: float = 0.2,
        solver: Any = None,
        allowed_dev_origin: str | None = None,
    ) -> None:
        from tuba.project import load_project
        from tuba.project.freshness import attested_identities

        self.project = load_project(project)
        super().__init__(
            self.project.model_path,
            out_dir,
            host=host,
            port=port,
            poll_interval_s=poll_interval_s,
            debounce_s=debounce_s,
            allowed_dev_origin=allowed_dev_origin,
        )
        self.model: TubaModel | None = None
        self.namespace: dict[str, Any] | None = None
        self._source_error = False
        self._script_lock = threading.RLock()
        self.study = self.project.load_study()
        self._watched_paths = {self.script_path, self.project.study_path}
        self._study_paths = set(getattr(self.study, "__tuba_project_dependencies__", ())) | {self.project.study_path}
        self._watched_paths.update(self._study_paths)
        self._study_fingerprints = self._execution_fingerprints(self._study_paths, self.study)
        self._geometry_lock = threading.Lock()
        # Keep one successful preview, so Store/Attach don't repeat native parsing.
        self._geometry_preview = None
        self._ifc_preview = None
        self.review_error: str | None = None
        # review_stale runs on every save, and a review scene can be tens of MB: read its identities
        # once per bundle, here for a bundle left on disk and in _produce_review for each new one.
        self._review_identities = attested_identities(self.out_dir / "review")
        self._review_mapping_meshes = None
        self._review_mapping_mesh_error = None
        self._build_analysis_meshes = ()
        self._build_mesh_error = None
        self._solve_lock = threading.Lock()
        self._ifc_lock = threading.RLock()
        # Busy with a review (the startup import or a Solve); _preparing marks the import.
        self._solving = False
        self._solve_claim_token: str | None = None
        self._preparing = False
        self._process_running = False
        self._process_attempt = None
        self._review_process_inputs = None
        review_path = self.out_dir / "review" / "scene.json"
        try:
            self._review_had_process = bool(json.loads(review_path.read_text(encoding="utf-8")).get("process"))
        except (OSError, ValueError):
            self._review_had_process = False
        # The solver port a Solve hands to the project solve: Code_Aster when None, a replay in tests.
        self.solver = solver
        #: The operations the last Solve left unverified (spec decision 18).
        self.unverified: tuple[str, ...] = ()
        self._studio_session: dict[str, Any] | None = None
        self._evidence_signature = self._external_evidence_signature()
        self._candidates_signature = studio_candidates.session_signature(self)
        self._executed_fingerprint = None
        from tuba.studio.mesh_jobs import MeshJobManager

        self.mesh_jobs = MeshJobManager(self)

    def _process_inputs(self):
        return process_runner.process_inputs(self)

    def process_info(self):
        return process_runner.process_info(self)

    def _analysis_namespace(self, *, verify=True):
        """The same copied operating model powers commands, solve and review freshness."""
        with self._script_lock:
            return self._analysis_namespace_locked(verify=verify)

    def _analysis_namespace_locked(self, *, verify=True):
        return process_runner.analysis_namespace_locked(self, verify=verify)

    def _mesh_model(self):
        return process_runner.mesh_model(self)

    def start_process(self):
        """Use the existing project job slot and retain each real hydraulic attempt."""
        return process_runner.start_process(self)

    def _run_process(self, attempt, claim):
        return process_runner.run_process(self, attempt, claim)

    def _study_settings(self) -> StudySettings:
        """The study's validated settings; raises when there is no study or they are invalid."""
        from tuba.project.study import study_settings

        if self.study is None:
            raise ValueError(f"{self.project.name} has no study.py to solve.")
        return study_settings(self.study)

    def _study_settings_or_none(self) -> StudySettings | None:
        """Validated settings for display and staleness; None when there is no study or it is invalid."""
        if self.study is None:
            return None
        try:
            return self._study_settings()
        except ValueError:
            return None

    def _declared_operations(self) -> tuple[str, ...]:
        """The operations study.py declares: what it would solve, even when its options are invalid."""
        settings = self._study_settings_or_none()
        if settings is not None:
            return settings.operations
        return tuple(getattr(self.study, "LOAD_CASES", ()) or ())

    def _declared_artifact_dir(self) -> Path | None:
        """study.py's declared ARTIFACT_DIR; evidence still requires current compiler settings."""
        settings = self._study_settings_or_none()
        if settings is not None:
            return settings.artifact_dir
        declared = getattr(self.study, "ARTIFACT_DIR", None)
        return Path(declared) if declared is not None else None

    def _review_builder(self):
        """The study's review builder; imported results must first match current study settings."""
        settings = self._study_settings_or_none()
        builder = settings.build_review if settings is not None else getattr(self.study, "build_review", None)
        if not callable(builder):
            raise ValueError(f"{self.project.name}'s study.py defines no build_review(namespace, output, ...).")
        return builder

    def start(self) -> ProjectStudioServer:
        super().start()
        from tuba.studio.session import register_studio

        try:
            self._studio_session = register_studio(self.project.root, self.base_url, self.access_token)
        except BaseException:
            super().stop()
            raise
        result, event = self._run_script()
        if not result["ok"]:
            self.broker.broadcast(event)
            return self
        if self.process_info()["available"]:
            return self  # restart requires a fresh native hydraulic run before structural import
        artifact_dir = self._declared_artifact_dir()
        operations = self._declared_operations()
        if artifact_dir is None and self._evidence_signature and all(digest is not None for _, digest in self._evidence_signature):
            from tuba.project.evidence import study_artifact_dir

            artifact_dir = study_artifact_dir(self.project.root, operations)
        if self.study is not None and (artifact_dir is not None or not operations):
            if artifact_dir is not None and operations and not artifact_dir.exists():
                # Portable project ZIPs omit evidence; Solve remains available.
                return self
            # Attested evidence imports without a solver, and a study with no solver
            # has nothing to wait for; a study that must solve waits for Solve. It runs
            # in the background: the viewer is already up and hears review_ready.
            with self._solve_lock:
                self._solving = self._preparing = True
            threading.Thread(
                target=self._prepare_review,
                args=(self.namespace, artifact_dir),
                name="tuba-studio-review",
                daemon=True,
            ).start()
        return self

    def stop(self) -> None:
        from tuba.studio.session import unregister_studio

        try:
            self.mesh_jobs.close()
            super().stop()
        finally:
            if self._studio_session is not None:
                unregister_studio(self.project.root, self._studio_session["session_id"])
                self._studio_session = None

    def run_once(self) -> None:
        # model.py is the source of truth: a save from any editor reruns it.
        result, event = self._run_script()
        if not result["ok"]:
            # The last good scene stays; tell viewers why it did not change.
            self.broker.broadcast(event)

    def _external_evidence_signature(self):
        return review_pipeline.external_evidence_signature(self)

    def poll_review(self) -> None:
        """Import completed CLI/MCP evidence; receipts are promoted last under the solve claim."""
        studio_candidates.poll_candidates(self)
        if not self._script_lock.acquire(blocking=False):
            return
        try:
            self._poll_review_locked()
        finally:
            self._script_lock.release()

    def candidates_get(self, subpath: str, query: dict[str, list[str]]) -> tuple[int, Any]:
        return studio_candidates.handle_candidates_get(self, subpath, query)

    def candidates_post(self, subpath: str, payload: Any) -> tuple[int, dict[str, Any]]:
        return studio_candidates.handle_candidates_post(self, subpath, payload)

    def _poll_review_locked(self) -> None:
        return review_pipeline.poll_review_locked(self)

    def get_python_script(self) -> dict[str, str]:
        from tuba.project.source import read_source

        return read_source(self.script_path)

    def execute_python_code(self, code: str, *, expected_revision: str | None = None) -> dict[str, Any]:
        """Save *code* as model.py, run it, and broadcast the live scene."""
        with self._script_lock:
            from tuba.project.source import SourceConflict

            try:
                revision = self.mark_saved(code, expected_revision)
            except SourceConflict as exc:
                return {"ok": False, "conflict": True, "error": str(exc), "source_revision": exc.source_revision}
            return {**self._run_script()[0], "source_revision": revision}

    @staticmethod
    def _dependency_fingerprints(paths):
        return tuple((str(path), file_fingerprint(path)) for path in sorted(paths))

    @staticmethod
    def _execution_fingerprints(paths, namespace):
        captured = dict((namespace or {}).get("__tuba_project_fingerprints__", ())) if isinstance(namespace, dict) else dict(getattr(namespace, "__tuba_project_fingerprints__", ()))
        return tuple((str(path), captured[path] if path in captured else file_fingerprint(path)) for path in sorted(paths))

    def watch_fingerprint(self) -> bytes | None:
        paths = getattr(self, "_watched_paths", {self.script_path})
        values = self._dependency_fingerprints(paths)
        if any(value is None and Path(path).exists() for path, value in values):
            return None  # an editor holds a file mid-save: retry the next poll
        return hashlib.sha256(repr(values).encode()).digest()

    def _run_script(self) -> tuple[dict[str, Any], dict[str, Any]]:
        """Serialize a complete run and publication against editor and watcher runs."""
        with self._script_lock:
            return self._run_script_locked()

    def _run_script_locked(self) -> tuple[dict[str, Any], dict[str, Any]]:
        """Run model.py; on success validate it and publish its scene.

        Returns the /api/script response and the viewer event: ``scene_reloaded``, or
        ``script_error`` when the script fails (the previous scene is left as it was).
        """
        from tuba.project import run_model_script
        from tuba.validation import validate_model

        # ponytail: scripts run in-process, so an infinite loop still hangs the server;
        # upgrade path is a subprocess with a timeout.
        previous_model, previous_namespace = self.model, self.namespace
        had_source_error = self._source_error
        namespace = None
        try:
            if self._dependency_fingerprints(self._study_paths) != self._study_fingerprints:
                study = self.project.load_study()
                self.study = study
                self._study_paths = set(getattr(study, "__tuba_project_dependencies__", ())) | {self.project.study_path}
                self._study_fingerprints = self._execution_fingerprints(self._study_paths, study)
            namespace = run_model_script(self.script_path)
            new_model = namespace["model"]
            self._watched_paths.update(namespace.get("__tuba_project_dependencies__", ()))
            for asset in new_model.cad_assets.values():
                source = Path(asset.source_path)
                self._watched_paths.add(source.resolve() if source.is_absolute() else (self.project.root / source).resolve())
            validate_model(new_model)
            from tuba.studio.process import process_bound
            process_bound(namespace)
            self.model = new_model
            # Kept for Solve: a study reviews the script's globals, not just the model.
            self.namespace = namespace
            self._source_error = False
            self._process_source_error = None
            watched = {self.script_path, self.project.study_path, *self._study_paths}
            watched.update(namespace.get("__tuba_project_dependencies__", ()))
            captured = {Path(path): value for path, value in self._study_fingerprints}
            captured.update(namespace.get("__tuba_project_fingerprints__", ()))
            for asset in new_model.cad_assets.values():
                source = Path(asset.source_path)
                source = source.resolve() if source.is_absolute() else (self.project.root / source).resolve()
                watched.add(source)
                digest = str(asset.content_digest or "").removeprefix("sha256:")
                if re.fullmatch("[0-9a-fA-F]{64}", digest):
                    captured[source] = bytes.fromhex(digest)
            observed = tuple((str(path), captured[path] if path in captured else file_fingerprint(path)) for path in sorted(watched))
            self._watched_paths = watched
            self._mesh_source_fingerprints = observed
            event = self._publish_scene()
            # A corrected/reverted source may match existing evidence without new receipts.
            fingerprint = hashlib.sha256(repr(observed).encode()).digest()
            if had_source_error or (self._executed_fingerprint is not None and self._executed_fingerprint != fingerprint):
                self._evidence_signature = None
            self._executed_fingerprint = fingerprint
            with self._fingerprint_lock:
                # A dependency edited during scene publication must trigger a
                # further run; acknowledge only the bytes this run consumed.
                self._last_fingerprint = fingerprint
        except KeyboardInterrupt:
            raise
        except BaseException as exc:  # sys.exit() in a script fails the run, not the request
            self.model, self.namespace = previous_model, previous_namespace
            self._source_error = True
            self._watched_paths.update(getattr(exc, "__tuba_project_dependencies__", ()))
            error = f"{type(exc).__name__}: {exc}"
            line = _script_error_line(exc, self.script_path)
            if previous_model is not None and (previous_namespace or {}).get("process") is not None:
                self._process_source_error = f"Previous valid model; current source failed: {error}"
                try:
                    self._publish_scene(advance_revision=False)
                except Exception as retirement_error:
                    error += f"; process scene retirement failed: {retirement_error}"
            return (
                {"ok": False, "error": error, "line": line, "traceback": traceback.format_exc(), "review_stale": self.review_stale},
                {"type": "script_error", "error": error, "line": line, "review_stale": self.review_stale},
            )
        return (
            {
                "ok": True,
                "revision": self.revision,
                "results_stale": event["results_stale"],
                "review_stale": event["review_stale"],
                "nodes": len(self.model.nodes),
                "elements": len(self.model.elements),
            },
            event,
        )

    def _prepare_review(self, namespace: dict[str, Any], artifact_dir: Path | None) -> None:
        return review_pipeline.prepare_review(self, namespace, artifact_dir)

    @property
    def review_stale(self) -> bool:
        """Spec decision 15 and ADR-0005: the review is stale when its evidence is no longer reusable."""
        return review_pipeline.review_stale(self)

    def _publish_scene(self, *, advance_revision=True) -> dict[str, Any]:
        with self._script_lock, self._ifc_lock:
            return self._publish_scene_locked(advance_revision=advance_revision)

    def _publish_scene_locked(self, *, advance_revision=True) -> dict[str, Any]:
        from tuba.visualization.builders import SceneRequest, build_visualization_scene

        if advance_revision:
            self.revision += 1
        model = self.model
        settings = self._study_settings_or_none()
        scene = build_visualization_scene(SceneRequest(model, include_analysis_mesh=False,
            analysis_meshes=self._current_build_meshes(model),
            volume_export=settings.volume_export if settings else None, clash_results=self._model_clashes(model)))
        from tuba.process.review import (
            attach_process_declaration,
            attach_process_review,
        )
        from tuba.studio.process import process_bound
        bound = process_bound(self.namespace or {})
        if bound is not None:
            process = self.process_info()
            if process["status"] in {"passed", "rejected"}:
                try:
                    self._process_attempt["hydraulic"].verify_for(bound)
                except Exception as exc:
                    self._process_attempt.update(status="failed", error=f"Hydraulic evidence verification failed: {exc}")
                    process = self.process_info()
                else:
                    attach_process_review(scene, self._process_attempt["projection"], bound=bound)
            if process["status"] not in {"passed", "rejected"}:
                attach_process_declaration(scene, bound, error=process["error"])
                scene.extra["process"]["evaluation_status"] = process["status"]
        comparison = self.mesh_jobs.current_comparison()
        if comparison is not None:
            from tuba.geometry.volume import build_volume_geometry
            from tuba.meshing.policy import resolve_mesh_policy
            from tuba.visualization.scene import SceneLayer
            volume = settings.volume_export if settings else None
            policy = resolve_mesh_policy(model, max_element_size=(volume or {}).get("max_element_size"),
                volume_geometry=build_volume_geometry(model, volume["element_ids"]) if volume else None)
            scene.layers.insert(0, SceneLayer(id="analysis_mesh:identity:convergence", category="analysis_mesh",
                label="Verified Code_Aster mesh comparison", default_visible=False,
                extra={"mesh_identity": {"mesh_review": {"schema": "tuba.mesh-review.v1",
                    "policy": policy.to_dict(), "size_preview": policy.preview(), "comparison": comparison}}}))
        # Build retains the CAD surface; its diagnostic FE skin appears on Mesh.
        for layer in scene.layers:
            if layer.category == "analysis_mesh":
                layer.default_visible = False
        if self._build_mesh_error:
            from tuba.visualization.scene import SceneDiagnostic

            scene.diagnostics.append(SceneDiagnostic(code="analysis_mesh.native_unavailable", severity="error",
                message=f"Solid/shell analysis mesh unavailable: {self._build_mesh_error}"))
        meshes = self._current_mapping_meshes()
        if meshes:
            from tuba.visualization.builders._mappings import (
                build_interface_mapping_scene,
            )

            mappings = build_interface_mapping_scene(self.model, analysis_meshes=meshes,
                volume_export=settings.volume_export if settings else None)
            scene.objects = [obj for obj in scene.objects if obj.kind != "interface_mapping"] + list(mappings.objects)
            scene.geometry_assets = [asset for asset in scene.geometry_assets
                if asset.generation_config.get("source") != "tuba.interface_mapping"] + list(mappings.assets)
            scene.diagnostics = [diagnostic for diagnostic in scene.diagnostics
                if not diagnostic.code.startswith("interface_mapping.")] + list(mappings.diagnostics)
        elif self._review_mapping_mesh_error and not self.review_stale:
            from tuba.visualization.scene import SceneDiagnostic

            scene.diagnostics.append(SceneDiagnostic(code="interface_mapping.unavailable_mesh", severity="warning",
                message=f"Build retains authored interface footprints; the verified mesh could not be reused: {self._review_mapping_mesh_error}"))
        self._merge_ifc_references(scene)
        staging = self.out_dir / ".build-staging"
        shutil.rmtree(staging, ignore_errors=True)
        write_scene_bundle(scene, staging, binary_buffers=True)
        self._swap_bundle("build", staging)
        stale = self.review_stale
        event = {
            "type": "scene_reloaded",
            "revision": self.revision,
            "bundle_revision": self.revision,
            "scene_id": scene.scene_id,
            "scene_uri": "scene.json",
            "bundle": "build",
            "bundle_url": f"{self.base_url}build/",
            "review_stale": stale,
            "results_stale": stale,
            "objects": len(scene.objects),
            "issues": len(scene.issues),
        }
        self.broker.broadcast(event)
        return event

    def _current_build_meshes(self, model):
        """Reuse a verified current diagnostic; never invoke native meshing on save."""
        self._build_analysis_meshes = self.mesh_jobs.current_meshes()
        self._build_mesh_error = (self.mesh_jobs._job or {}).get("error")
        return self._build_analysis_meshes

    def _current_mapping_meshes(self):
        """Reuse verified Review mesh records only while model, study and evidence remain current."""
        return review_pipeline.current_mapping_meshes(self)

    def _model_clashes(self, model=None) -> list[Any]:
        """Cold-model clashes for the live Build scene: obstacles, self, duplicates."""
        from tuba.clash import ClashEngine

        return ClashEngine().check_all(self.model if model is None else model)

    def _swap_bundle(self, name: str, source: Path) -> None:
        """Move a finished bundle into place, so a half-written one is never served."""
        target = self.out_dir / name
        retired = self.out_dir / f".{name}-retired"
        shutil.rmtree(retired, ignore_errors=True)
        for attempt in range(5):
            try:
                if target.exists():
                    target.rename(retired)
                Path(source).rename(target)
                shutil.rmtree(retired, ignore_errors=True)
                break
            except OSError:
                if attempt == 4:
                    if target.exists():
                        expected = {
                            rel.relative_to(source)
                            for rel in Path(source).rglob("*")
                        }
                        for existing in sorted(target.rglob("*"), reverse=True):
                            rel = existing.relative_to(target)
                            if rel not in expected:
                                try:
                                    if existing.is_dir():
                                        existing.rmdir()
                                    else:
                                        existing.unlink()
                                except OSError:
                                    pass
                    shutil.copytree(source, target, dirs_exist_ok=True)
                    shutil.rmtree(source, ignore_errors=True)
                    shutil.rmtree(retired, ignore_errors=True)
                else:
                    time.sleep(0.1)

    def _produce_review(self, namespace: dict[str, Any], *, artifact_dir: Path | None) -> None:
        self._produce_review_locked(namespace, artifact_dir=artifact_dir)
        # Build outside source locks; promote under the normal script -> IFC order.
        if self.model is not None and not self._source_error:
            self._publish_scene()

    def _produce_review_locked(self, namespace: dict[str, Any], *, artifact_dir: Path | None) -> None:
        return review_pipeline.produce_review_locked(self, namespace, artifact_dir=artifact_dir)

    def project_info(self) -> dict[str, Any]:
        from tuba.project.claim import solve_claimed
        from tuba.studio.session import project_id

        operations = self._declared_operations()
        return {
            "ok": True,
            "name": self.project.name,
            "project_root": str(self.project.root.resolve()),
            "project_id": project_id(self.project.root),
            "session_id": (self._studio_session or {}).get("session_id"),
            "base_url": self.base_url,
            "viewer_url": f"{self.base_url}?bundle=build&preview_ws={self.ws_url}",
            "launcher_url": getattr(self, "launcher_url", None),
            "has_study": self.study is not None,
            "can_solve": self.study is not None and self.namespace is not None and not self._source_error
                and (not self.process_info()["available"] or (self.process_info()["status"] == "passed" and not self.process_info()["error"])),
            "process": self.process_info(),
            "solves": bool(operations),
            "load_cases": list(operations),
            "has_review": (self.out_dir / "review" / "scene.json").is_file(),
            "review_stale": self.review_stale,
            "review_error": self.review_error,
            "solving": (self._solving and not self._preparing and not self._process_running)
                or (solve_claimed(self.project.root) and not self.mesh_jobs.busy and not self._process_running),
            "preparing_review": self._preparing,
            "mesh": self.mesh_jobs.status(),
            "can_mesh": self.namespace is not None and not self._source_error,
            "source_revision": self.revision,
            "unverified": list(self.unverified),
            "ifc": self.ifc_capability(),
            "geometry": {"available": True, "formats": ["STL", "STEP", "STP"],
                         "max_upload_bytes": 16 * 1024 * 1024, "scale_required": True},
            "package": {"available": True},
            "has_candidates": studio_candidates.active_session_dir(self) is not None,
        }

    def package_preview(self, include_results=False):
        from tuba.project.package import plan_project_package
        with self._script_lock:
            manifest = plan_project_package(self.project.root, include_results=include_results)
        return {"ok": True, "file_count": len(manifest["files"]),
                "size_bytes": manifest["size_bytes"], "include_results": include_results}

    @contextmanager
    def package_export(self, include_results=False, archive_format="zip"):
        from tuba.project.package import export_project_package
        with tempfile.TemporaryDirectory(prefix="package-", dir=self.out_dir) as temporary:
            path = Path(temporary) / ("project.tgz" if archive_format == "tgz" else "project.tubaproject")
            with self._script_lock:
                export_project_package(self.project.root, path, include_results=include_results)
            yield path

    def geometry_request(self, route, body, name, options):
        """Inspect/store bytes and return explicit Python; authored source is unchanged."""
        from tuba.geometry.step_analysis_importer import StepImportError
        from tuba.studio.geometry import geometry_upload, upload_options

        try:
            validated = upload_options(name, options)
        except (ValueError, TypeError, UnicodeError) as exc:
            return 400, {"ok": False, "error": str(exc)}
        try:
            with self._geometry_lock:
                key = (hashlib.sha256(body).hexdigest(), json.dumps(validated, sort_keys=True))
                cached = self._geometry_preview[1] if self._geometry_preview and self._geometry_preview[0] == key else None
                result = geometry_upload(self.project.root, self.out_dir, route, body, validated, cached=cached)
                self._geometry_preview = key, {key: value for key, value in result.items() if key not in {"path", "python"}}
                return 200, result
        except ImportError as exc:
            return 503, {"ok": False, "error": str(exc)}
        except StepImportError as exc:
            return (503 if "gmsh is required" in str(exc) else 422), {"ok": False, "error": str(exc)}
        except ValueError as exc:
            return 422, {"ok": False, "error": str(exc)}
        except OSError as exc:
            return 500, {"ok": False, "error": str(exc)}
        except Exception as exc:
            return 500, {"ok": False, "error": f"Geometry inspection failed: {exc}"}

    def profile_library(self) -> dict[str, Any]:
        from tuba.visualization.profile_catalog import model_sections, profile_catalog

        return {**profile_catalog(), "used": model_sections(self.model)}

    @property
    def _ifc_root(self) -> Path:
        return ifc_exchange.ifc_root(self)

    def _ifc_manifests(self):
        return ifc_exchange.iter_ifc_manifests(self)

    def ifc_capability(self) -> dict[str, Any]:
        return ifc_exchange.ifc_capability(self)

    def _ifc_export_issue(self) -> str | None:
        return ifc_exchange.ifc_export_issue(self)

    @staticmethod
    def _ifc_summary(identity: str, manifest: dict) -> dict[str, Any]:
        return ifc_exchange.ifc_summary(identity, manifest)

    def _merge_ifc_references(self, scene):
        return ifc_exchange.merge_ifc_references(self, scene, max_scene_bytes=MAX_REFERENCE_SCENE_BYTES)

    def _rewrite_review_references(self, root: Path, *, process_payload=None, bound=None) -> None:
        return ifc_exchange.rewrite_review_references(self, root, process_payload=process_payload, bound=bound)

    def _republish_ifc(self) -> tuple[str, str]:
        return ifc_exchange.republish_ifc(self)

    def ifc_request(self, route: str, body: bytes | None = None, name: str = "reference.ifc"):
        with self._script_lock, self._ifc_lock:
            return self._ifc_request_locked(route, body, name)

    def _ifc_request_locked(self, route: str, body: bytes | None, name: str):
        return ifc_exchange.handle_ifc_request_locked(self, route, body, name)

    def code_aster_commands(self, case: str) -> tuple[int, dict[str, Any]]:
        """The ``study.comm`` a Solve of *case* would compile now from model.py and study.py."""
        return review_pipeline.code_aster_commands(self, case)

    def start_solve(self, force: bool = False) -> tuple[int, dict[str, Any]]:
        with self._script_lock:
            return self._start_solve_locked(force)

    def _start_solve_locked(self, force: bool) -> tuple[int, dict[str, Any]]:
        return review_pipeline.start_solve_locked(self, force)

    def _run_solve_thread(self, namespace: dict[str, Any], force: bool, claim: Any) -> None:
        try:
            self._solve(namespace, force)
        finally:
            if claim is not None:
                claim.__exit__(None, None, None)
            with self._solve_lock:
                self._solve_claim_token = None
                self._solving = False

    def _solve(self, namespace: dict[str, Any], force: bool = False) -> None:
        return review_pipeline.run_solve(self, namespace, force)


def _script_error_line(exc: BaseException, script_path: Path) -> int | None:
    """The model.py line to blame for *exc*: a syntax error's own line, else the
    innermost traceback frame in the script; None when the script is not on the stack."""
    script = script_path.resolve()
    if isinstance(exc, SyntaxError) and exc.filename and Path(exc.filename).resolve() == script:
        return exc.lineno
    lines = [
        lineno
        for frame, lineno in traceback.walk_tb(exc.__traceback__)
        if Path(frame.f_code.co_filename).resolve() == script
    ]
    return lines[-1] if lines else None


