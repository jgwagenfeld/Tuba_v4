"""IFC reference exchange, budget verification, and scene merging for ProjectStudioServer."""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import tempfile
from pathlib import Path
from typing import Any

from tuba.visualization.web_export import write_scene_bundle


def ifc_root(host: Any) -> Path:
    return host.project.root / "references" / "ifc"


def iter_ifc_manifests(host: Any):
    from tuba._worker import MAX_OUTPUT_BYTES

    retained = 0
    vertices = faces = products = 0
    for path in sorted(ifc_root(host).glob("*/manifest.json")):
        if path.is_symlink() or path.parent.is_symlink():
            raise ValueError("IFC references must not contain links.")
        retained += 1
        if retained > 8 or path.stat().st_size > MAX_OUTPUT_BYTES:
            raise ValueError("IFC retained references exceed 8 manifests or 64 MiB per manifest.")
        if re.fullmatch(r"[0-9a-f]{64}", path.parent.name) and (path.parent / "source.ifc").is_file():
            try:
                manifest = json.loads(path.read_text(encoding="utf-8"))
                if manifest["preview"]["sha256"] == path.parent.name:
                    products += len(manifest["preview"]["products"])
                    vertices += sum(len(mesh["vertices"]) for mesh in manifest["meshes"].values())
                    faces += sum(len(mesh["faces"]) for mesh in manifest["meshes"].values())
                    if products > 10000 or vertices > 500000 or faces > 500000:
                        raise RuntimeError("IFC retained product/vertex/face budget exceeded.")
                    yield path.parent.name, manifest
            except (OSError, ValueError, KeyError):
                continue


def ifc_summary(identity: str, manifest: dict[str, Any]) -> dict[str, Any]:
    preview = manifest["preview"]
    return {
        "id": identity,
        "name": preview["name"],
        "product_count": len(preview["products"]),
        "warning_count": len(preview["warnings"]),
    }


def ifc_export_issue(host: Any) -> str | None:
    model = host.model
    if model is None:
        return "model.py has not run successfully yet"
    if model.imported_components or model.cad_assets or model.mesh_groups:
        return "Imported components, CAD assets, or mesh groups cannot be included in IFC export"
    if model.tees:
        return "Tee records cannot be included in IFC export"
    if any(element.type not in {"pipe_straight", "pipe_bend", "beam", "bar", "cable"} for element in model.elements):
        return "An element type cannot be included in IFC export"
    if any(obstacle.get("type") != "cuboid" for obstacle in model.obstacles):
        return "Only cuboid obstacles can be included in IFC export"
    return None


def ifc_capability(host: Any) -> dict[str, Any]:
    from tuba.external.ifc_reference import require_ifc

    try:
        require_ifc()
        available, reason = True, None
    except ImportError as exc:
        available, reason = False, str(exc)
    export_issue = host._ifc_export_issue()
    return {
        "available": available,
        "reason": reason,
        "max_upload_bytes": 16777216,
        "export": "geometry-only",
        "references": [host._ifc_summary(identity, manifest) for identity, manifest in host._ifc_manifests()],
        "export_scope": "Native Tuba model geometry only; IFC references are excluded",
        "export_available": available and export_issue is None,
        "export_reason": export_issue,
    }


def merge_ifc_references(host: Any, scene: Any, *, max_scene_bytes: int) -> None:
    from tuba.external.ifc_reference import merge_reference

    merged = False
    for identity, manifest in host._ifc_manifests():
        merge_reference(scene, identity, manifest)
        merged = True
    if merged:
        from tuba.visualization.web_export import (
            _manifest_generation_config,
            _relative_geometry_uri,
        )

        if len(scene.objects) > 10000 or len(scene.geometry_assets) > 10000:
            raise ValueError("IFC merged scene object/asset budget exceeds 10000.")
        payload = scene.to_dict()
        for asset in payload["geometry_assets"]:
            asset["uri"] = _relative_geometry_uri(asset["id"]) if asset["format"] == "tuyau_subpoint_glyphs" else ""
            asset["generation_config"] = _manifest_generation_config(asset)
            asset["hash"] = "sha256:" + "0" * 64
        size = 0
        for chunk in json.JSONEncoder(separators=(",", ":"), sort_keys=True, allow_nan=False).iterencode(payload):
            # Match the compact manifest emitted by write_scene_bundle.
            size += len(chunk.encode("utf-8"))
            if size > max_scene_bytes:
                raise ValueError("IFC merged scene JSON exceeds the 64 MiB receiving limit before publication.")


def rewrite_review_references(host: Any, root: Path, *, process_payload=None, bound=None) -> None:
    from tuba.visualization.buffers import (
        hydrate_config_buffers,
        hydrate_scene_buffers,
        load_buffer_views,
    )
    from tuba.visualization.scene import VisualizationScene

    path = root / "scene.json"
    if not path.is_file():
        return
    raw_scene = json.loads(path.read_text(encoding="utf-8"))
    had_binary = bool(raw_scene.get("buffers"))
    views = load_buffer_views(root, raw_scene) if had_binary else {}
    hydrated_scene = hydrate_scene_buffers(root, raw_scene) if had_binary else raw_scene
    scene = VisualizationScene.from_dict(hydrated_scene)
    scene.objects = [obj for obj in scene.objects if not obj.id.startswith("ifc:")]
    scene.geometry_assets = [asset for asset in scene.geometry_assets if not asset.id.startswith("ifc:")]
    scene.layers = [layer for layer in scene.layers if not layer.id.startswith("ifc:")]
    for asset in scene.geometry_assets:
        if asset.uri:
            payload = json.loads((root / asset.uri).read_text(encoding="utf-8"))
            asset.generation_config = hydrate_config_buffers(payload["generation_config"], views)
    if process_payload is not None:
        from tuba.process.review import attach_process_review

        attach_process_review(scene, process_payload, bound=bound)
    host._merge_ifc_references(scene)
    source = root / "source.py"
    source_bytes = source.read_bytes() if source.is_file() else None
    write_scene_bundle(scene, root, binary_buffers=had_binary)
    if source_bytes is not None:
        source.write_bytes(source_bytes)


def republish_ifc(host: Any) -> tuple[str, str]:
    if host.model is not None:
        host._publish_scene()
    review = host.out_dir / "review"
    if (review / "scene.json").is_file():
        staging = host.out_dir / ".ifc-review-staging"
        shutil.rmtree(staging, ignore_errors=True)
        shutil.copytree(review, staging)
        host._rewrite_review_references(staging)
        host._swap_bundle("review", staging)
    return f"{host.base_url}build/", f"{host.base_url}review/"


def handle_ifc_request_locked(host: Any, route: str, body: bytes | None, name: str):
    from tuba.external.ifc_reference import (
        conversion_zip,
        extract,
        require_ifc,
        validate_assignment,
    )

    try:
        require_ifc()
        if route == "preview":
            preview, meshes = extract(body or b"", name)
            host._ifc_preview = preview["sha256"], preview, meshes
            return 200, {"ok": True, "preview": preview}
        if route == "attach":
            from tuba._worker import check_source, write_bounded_json

            check_source(body or b"")
            identity = hashlib.sha256(body).hexdigest()
            root = host._ifc_root
            target = root / identity
            manifests = list(host._ifc_manifests())
            if target.is_symlink():
                raise ValueError("IFC references must not contain links.")
            if target.is_dir():
                return 200, {
                    "ok": True,
                    "reference": host._ifc_summary(identity, json.loads((target / "manifest.json").read_text(encoding="utf-8"))),
                    "build_url": f"{host.base_url}build/",
                    "review_url": f"{host.base_url}review/",
                }
            if len(manifests) >= 8:
                raise ValueError("IFC retained reference budget exceeds 8 references.")
            if host._ifc_preview and host._ifc_preview[0] == identity:
                _, preview, meshes = host._ifc_preview
            else:
                preview, meshes = extract(body or b"", name)
            all_manifests = [manifest for _, manifest in manifests] + [{"preview": preview, "meshes": meshes}]
            if (
                len(all_manifests) > 8
                or sum(len(manifest["preview"]["products"]) for manifest in all_manifests) > 10000
                or sum(len(mesh["vertices"]) for manifest in all_manifests for mesh in manifest["meshes"].values()) > 500000
                or sum(len(mesh["faces"]) for manifest in all_manifests for mesh in manifest["meshes"].values()) > 500000
            ):
                raise ValueError("IFC retained reference/product/vertex/face budget exceeded.")
            root.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=root) as temp:
                folder = Path(temp)
                (folder / "source.ifc").write_bytes(body)
                manifest = {"preview": preview, "meshes": meshes}
                write_bounded_json(folder / "manifest.json", manifest)
                retained = sum(path.stat().st_size for path in root.glob("*/*") if path.is_file())
                if retained > 512 * 1024 * 1024:
                    raise ValueError("IFC project reference storage exceeds 512 MiB.")
                folder.rename(target)
            try:
                build_url, review_url = host._republish_ifc()
            except Exception:
                shutil.rmtree(target)
                host._republish_ifc()
                raise
            return 201, {
                "ok": True,
                "reference": host._ifc_summary(identity, manifest),
                "build_url": build_url,
                "review_url": review_url,
            }
        if route == "export":
            issue = host._ifc_export_issue()
            if issue:
                return 409, {"ok": False, "error": issue}
            from tuba.external.ifc import IfcExporter

            with tempfile.TemporaryDirectory() as temp:
                path = Path(temp) / "export.ifc"
                IfcExporter().export_model(host.model, path)
                return 200, path.read_bytes()
        try:
            payload = json.loads((body or b"").decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return 400, {"ok": False, "error": "Invalid JSON body"}
        if not isinstance(payload, dict):
            return 400, {"ok": False, "error": "Expected JSON object"}
        identity = payload.get("id" if route == "remove" else "reference_id")
        if not isinstance(identity, str) or re.fullmatch(r"[0-9a-f]{64}", identity) is None:
            return 400, {"ok": False, "error": "Invalid reference ID"}
        target = host._ifc_root / identity
        if not (target / "source.ifc").is_file():
            return 404, {"ok": False, "error": "Unknown IFC reference"}
        if route == "remove":
            if set(payload) != {"id"}:
                return 400, {"ok": False, "error": "Expected only reference ID"}
            retired = host._ifc_root / f".{identity}-removing"
            target.rename(retired)
            try:
                build_url, review_url = host._republish_ifc()
            except Exception:
                retired.rename(target)
                host._republish_ifc()
                raise
            shutil.rmtree(retired)
            return 200, {"ok": True, "id": identity, "build_url": build_url, "review_url": review_url}
        if route == "convert":
            guids, material, section = validate_assignment(payload)
            return 200, conversion_zip((target / "source.ifc").read_bytes(), guids, material, section)
        return 404, {"ok": False, "error": "Unknown IFC route"}
    except ImportError as exc:
        return 503, {"ok": False, "error": str(exc)}
    except KeyError as exc:
        return 404, {"ok": False, "error": str(exc)}
    except ValueError as exc:
        return 422, {"ok": False, "error": str(exc)}
    except (OSError, RuntimeError) as exc:
        return 500, {"ok": False, "error": f"IFC operation failed: {exc}"}
