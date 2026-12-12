"""Tests for the Draft 2020-12 visualization.scene.v1 JSON Schema contract."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from tests.reporting_fixtures import build_review_model
from tuba.visualization import (
    SCENE_SCHEMA_V1,
    SceneRequest,
    SceneValidationError,
    build_visualization_scene,
    validate_scene_document,
    write_scene_bundle,
)
from tuba.visualization.schema import SUPPORTED_GEOMETRY_FORMATS

REPO_ROOT = Path(__file__).resolve().parent.parent


def _sample_scene():
    return build_visualization_scene(SceneRequest(build_review_model()))


def test_scene_schema_is_valid_draft_2020_12() -> None:
    Draft202012Validator.check_schema(SCENE_SCHEMA_V1)


def test_built_and_exported_scene_matches_schema(tmp_path: Path) -> None:
    scene = _sample_scene()
    validate_scene_document(scene.to_dict())

    bundle = write_scene_bundle(scene, tmp_path / "bundle")
    exported = json.loads(bundle.scene_path.read_text(encoding="utf-8"))
    validate_scene_document(exported)


def test_committed_viewer_fixture_scenes_match_schema() -> None:
    fixture_scenes = sorted((REPO_ROOT / "viewer" / "test" / "fixtures").rglob("scene.json"))
    assert fixture_scenes, "Expected at least one viewer fixture scene.json"
    for scene_path in fixture_scenes:
        payload = json.loads(scene_path.read_text(encoding="utf-8"))
        validate_scene_document(payload)


def test_schema_rejects_invalid_scene_documents() -> None:
    base = _sample_scene().to_dict()

    bad_version = {**base, "schema_version": "visualization.scene.v99"}
    with pytest.raises(SceneValidationError, match="schema_version"):
        validate_scene_document(bad_version)

    missing_scene_id = {k: v for k, v in base.items() if k != "scene_id"}
    with pytest.raises(SceneValidationError, match="scene_id"):
        validate_scene_document(missing_scene_id)

    bad_layer = {
        **base,
        "layers": [{"id": "bad:layer", "category": "unknown_category", "label": "Bad"}],
    }
    with pytest.raises(SceneValidationError, match="layers"):
        validate_scene_document(bad_layer)

    bad_field = {
        **base,
        "result_fields": [
            {
                "id": "field:bad",
                "label": "Stress",
                "load_case": "LC1",
                "result_state_id": "rs1",
                "overlay_id": "ov1",
                "support": "node",
                "components": [],
            }
        ],
    }
    with pytest.raises(SceneValidationError, match="components"):
        validate_scene_document(bad_field)

    bad_bounds = {**base, "bounds": [0.0, 0.0, 0.0, 1.0, 1.0]}
    with pytest.raises(SceneValidationError, match="bounds"):
        validate_scene_document(bad_bounds)


def test_supported_geometry_formats_match_viewer_renderer() -> None:
    bounds_js = (REPO_ROOT / "viewer" / "src" / "renderer" / "bounds.js").read_text(encoding="utf-8")
    match = re.search(r"export const SUPPORTED_RENDER_FORMATS = new Set\(\[([^\]]+)\]\);", bounds_js)
    assert match is not None
    viewer_formats = tuple(re.findall(r'"([^"]+)"', match.group(1)))
    assert SUPPORTED_GEOMETRY_FORMATS == viewer_formats
