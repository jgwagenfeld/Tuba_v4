"""Tests for binary scene buffers (geometry/buffers.bin + buffer_views) in scene bundles."""

from __future__ import annotations

import json
import struct
from pathlib import Path

import pytest

from scripts.build_pages import _validate_geometry
from tuba.visualization import (
    GeometryAsset,
    SceneObject,
    SceneValidationError,
    VisualizationScene,
    validate_scene_document,
    write_scene_bundle,
)


def _mesh_scene(*, duplicate_surface: bool = False) -> VisualizationScene:
    base_vertices = [
        [0.0, 0.0, 0.0],
        [1.0, 0.0, 0.0],
        [1.0, 1.0, 0.0],
        [0.0, 1.0, 0.0],
        [0.0, 0.0, 1.0],
        [1.0, 0.0, 1.0],
        [1.0, 1.0, 1.0],
        [0.0, 1.0, 1.0],
    ]
    deformed_vertices = [[x, y, z + 0.25] for x, y, z in base_vertices]
    faces = [
        [0, 1, 2], [0, 2, 3], [4, 5, 6], [4, 6, 7],
        [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
        [0, 3, 7], [0, 7, 4], [1, 2, 6], [1, 6, 5],
    ]
    edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4]]
    vertex_values = [10.0, 20.0, 30.0, 40.0, 50.0, 60.0, 70.0, 80.0]

    objects = [
        SceneObject(id="object:solid:1", kind="analysis_mesh", geometry_asset_id="geometry:solid:1"),
        SceneObject(id="object:tuyau:1", kind="tuyau_subpoint_field", geometry_asset_id="geometry:tuyau:1"),
    ]
    assets = [
        GeometryAsset(
            id="geometry:solid:1",
            format="mesh",
            bounds=[0.0, 0.0, 0.0, 1.0, 1.0, 1.25],
            object_ids=["object:solid:1"],
            generation_config={
                "source": "tuba.deformed_analysis_mesh.solid",
                "visual_scale": 4.0,
                "show_edges": True,
                "vertices": deformed_vertices,
                "base_vertices": base_vertices,
                "faces": faces,
                "surface_edge_indices": edges,
                "vertex_values": vertex_values,
            },
        ),
        GeometryAsset(
            id="geometry:tuyau:1",
            format="tuyau_subpoint_glyphs",
            bounds=[0.0, 0.0, 0.0, 2.0, 0.0, 0.2],
            object_ids=["object:tuyau:1"],
            generation_config={
                "source": "tuba.tuyau_subpoint_field",
                "starts": [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [2.0, 0.0, 0.0]],
                "ends": [[0.0, 0.0, 0.2], [1.0, 0.0, 0.2], [2.0, 0.0, 0.2]],
                "values": [1.0e6, 2.0e6, 3.0e6],
                "radius_m": 0.01,
                "range": {"min": 1.0e6, "max": 3.0e6},
                "position_source": "code_aster_tuyau_subpoint_formula",
            },
        ),
    ]
    if duplicate_surface:
        objects.append(
            SceneObject(id="object:solid:2", kind="analysis_mesh", geometry_asset_id="geometry:solid:2")
        )
        assets.append(
            GeometryAsset(
                id="geometry:solid:2",
                format="mesh",
                bounds=[0.0, 0.0, 0.0, 1.0, 1.0, 1.25],
                object_ids=["object:solid:2"],
                generation_config={
                    "source": "tuba.deformed_analysis_mesh.solid",
                    "visual_scale": 4.0,
                    "vertices": deformed_vertices,
                    "base_vertices": base_vertices,
                    "faces": faces,
                    "vertex_values": [80.0, 70.0, 60.0, 50.0, 40.0, 30.0, 20.0, 10.0],
                },
            )
        )
    return VisualizationScene(
        scene_id="binary_buffer_test",
        model_id="model:binary_buffer_test",
        objects=objects,
        geometry_assets=assets,
    )


def test_binary_buffer_export_packs_deduplicates_and_validates(tmp_path: Path):
    scene = _mesh_scene(duplicate_surface=True)
    bundle = write_scene_bundle(
        scene,
        tmp_path / "binary_bundle",
        binary_buffers=True,
        binary_buffer_threshold=0,
    )

    bin_path = bundle.root / "geometry" / "buffers.bin"
    assert bin_path.is_file()
    raw = bin_path.read_bytes()

    payload = json.loads(bundle.scene_path.read_text(encoding="utf-8"))
    validate_scene_document(payload)
    _validate_geometry(bundle.root, payload)

    assert len(payload["buffers"]) == 1
    assert payload["buffers"][0]["uri"] == "geometry/buffers.bin"
    assert payload["buffers"][0]["byte_length"] == len(raw)

    # Identical arrays shared across solid:1 and solid:2 must point to the exact same buffer_view.
    assets_by_id = {asset["id"]: asset for asset in payload["geometry_assets"]}
    cfg1 = assets_by_id["geometry:solid:1"]["generation_config"]
    cfg2 = assets_by_id["geometry:solid:2"]["generation_config"]
    assert cfg1["vertices"] == cfg2["vertices"]
    assert cfg1["base_vertices"] == cfg2["base_vertices"]
    assert cfg1["faces"] == cfg2["faces"]
    assert cfg1["vertex_values"] != cfg2["vertex_values"]

    # Every buffer_view is 8-byte aligned and unpacks to exact original values.
    views_by_id = {view["id"]: view for view in payload["buffer_views"]}
    for view in views_by_id.values():
        assert view["byte_offset"] % 8 == 0
        assert view["byte_offset"] + view["byte_length"] <= len(raw)

    v_view = views_by_id[cfg1["vertices"]["$buffer_view"]]
    assert v_view["dtype"] == "float64"
    assert v_view["components"] == 3
    assert v_view["count"] == 8
    unpacked_verts = struct.unpack_from(f"<{v_view['count'] * 3}d", raw, v_view["byte_offset"])
    assert unpacked_verts[:6] == (0.0, 0.0, 0.25, 1.0, 0.0, 0.25)

    # External tuyau payload also references binary views while keeping manifest count intact.
    tuyau_manifest = assets_by_id["geometry:tuyau:1"]
    assert tuyau_manifest["generation_config"]["count"] == 3
    tuyau_external = json.loads((bundle.root / tuyau_manifest["uri"]).read_text(encoding="utf-8"))
    assert "$buffer_view" in tuyau_external["generation_config"]["starts"]
    assert "$buffer_view" in tuyau_external["generation_config"]["values"]


def test_reexport_without_binary_buffers_removes_stale_buffers_bin(tmp_path: Path):
    scene = _mesh_scene()
    target = tmp_path / "bundle"
    write_scene_bundle(scene, target, binary_buffers=True, binary_buffer_threshold=0)
    assert (target / "geometry" / "buffers.bin").is_file()

    write_scene_bundle(scene, target, binary_buffers=False)
    assert not (target / "geometry" / "buffers.bin").exists()
    payload = json.loads((target / "scene.json").read_text(encoding="utf-8"))
    assert "buffers" not in payload
    assert "buffer_views" not in payload


def test_binary_buffer_corruption_and_schema_rejections(tmp_path: Path):
    scene = _mesh_scene()
    bundle = write_scene_bundle(scene, tmp_path / "corrupt", binary_buffers=True, binary_buffer_threshold=0)
    payload = json.loads(bundle.scene_path.read_text(encoding="utf-8"))

    # Corrupted bytes fail _validate_geometry SHA-256 verification.
    bin_path = bundle.root / "geometry" / "buffers.bin"
    original = bytearray(bin_path.read_bytes())
    original[0] ^= 0xFF
    bin_path.write_bytes(bytes(original))
    with pytest.raises(ValueError, match="hash does not match"):
        _validate_geometry(bundle.root, payload)

    # Misaligned buffer_view offset fails schema validation.
    bad_offset = json.loads(json.dumps(payload))
    bad_offset["buffer_views"][0]["byte_offset"] = 1
    with pytest.raises(SceneValidationError, match="aligned"):
        validate_scene_document(bad_offset)

    # Out-of-bounds buffer_view fails schema validation.
    bad_bounds = json.loads(json.dumps(payload))
    bad_bounds["buffers"][0]["byte_length"] = 8
    with pytest.raises(SceneValidationError, match="exceeds buffer"):
        validate_scene_document(bad_bounds)

    # Unknown $buffer_view ref fails schema validation.
    bad_ref = json.loads(json.dumps(payload))
    bad_ref["geometry_assets"][0]["generation_config"]["vertices"] = {"$buffer_view": "missing_view"}
    with pytest.raises(SceneValidationError, match="unknown binary buffer_view"):
        validate_scene_document(bad_ref)

    # Unsafe URI traversal fails schema validation.
    bad_uri = json.loads(json.dumps(payload))
    bad_uri["buffers"][0]["uri"] = "../secret.bin"
    with pytest.raises(SceneValidationError, match="Unsafe binary buffer URI"):
        validate_scene_document(bad_uri)


def test_python_hydration_round_trips_inline_and_external_binary_buffers(tmp_path: Path):
    from tuba.visualization.buffers import hydrate_config_buffers, hydrate_scene_buffers, load_buffer_views

    scene = _mesh_scene(duplicate_surface=True)
    bundle = write_scene_bundle(
        scene,
        tmp_path / "hydrate_bundle",
        binary_buffers=True,
        binary_buffer_threshold=0,
    )
    raw = json.loads(bundle.scene_path.read_text(encoding="utf-8"))
    views = load_buffer_views(bundle.root, raw)
    hydrated = hydrate_scene_buffers(bundle.root, raw)

    assert "buffers" not in hydrated
    assert "buffer_views" not in hydrated
    by_id = {asset["id"]: asset for asset in hydrated["geometry_assets"]}
    solid1_orig = next(asset for asset in scene.geometry_assets if asset.id == "geometry:solid:1")
    assert by_id["geometry:solid:1"]["generation_config"]["vertices"] == solid1_orig.generation_config["vertices"]
    assert by_id["geometry:solid:1"]["generation_config"]["faces"] == solid1_orig.generation_config["faces"]
    assert by_id["geometry:solid:1"]["generation_config"]["vertex_values"] == solid1_orig.generation_config["vertex_values"]

    tuyau_orig = next(asset for asset in scene.geometry_assets if asset.id == "geometry:tuyau:1")
    tuyau_ext = json.loads((bundle.root / by_id["geometry:tuyau:1"]["uri"]).read_text(encoding="utf-8"))
    tuyau_cfg = hydrate_config_buffers(tuyau_ext["generation_config"], views)
    assert tuyau_cfg["starts"] == tuyau_orig.generation_config["starts"]
    assert tuyau_cfg["values"] == tuyau_orig.generation_config["values"]

    # Mutating buffer bytes causes load_buffer_views to fail loudly on hash mismatch.
    bin_path = bundle.root / "geometry" / "buffers.bin"
    tampered = bytearray(bin_path.read_bytes())
    tampered[0] ^= 0x01
    bin_path.write_bytes(bytes(tampered))
    with pytest.raises(ValueError, match="hash does not match"):
        hydrate_scene_buffers(bundle.root, raw)

