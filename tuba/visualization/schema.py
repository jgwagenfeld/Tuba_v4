"""Draft 2020-12 JSON Schema contract and validation for semantic visualization scenes."""

from __future__ import annotations

from typing import Any

from jsonschema import Draft202012Validator
from jsonschema.exceptions import ValidationError


SCENE_SCHEMA_VERSION = "visualization.scene.v1"

LAYER_CATEGORIES = ("design", "analysis_mesh", "results", "annotations")

SUPPORTED_GEOMETRY_FORMATS = (
    "aabb",
    "cuboid",
    "cylinder",
    "label",
    "line",
    "line_load_comb",
    "marker",
    "mesh",
    "point",
    "polyline",
    "tube",
    "tube_envelope",
    "tuyau_subpoint_glyphs",
    "vector",
)


class SceneValidationError(ValueError):
    """Raised when a visualization scene payload is schema-invalid or internally inconsistent."""


SCENE_SCHEMA_V1: dict[str, Any] = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "TubaVisualizationSceneV1",
    "type": "object",
    "required": [
        "schema_version",
        "scene_id",
        "model_id",
        "objects",
        "geometry_assets",
        "overlays",
    ],
    "properties": {
        "schema_version": {"const": SCENE_SCHEMA_VERSION},
        "scene_id": {"type": "string", "minLength": 1},
        "model_id": {"type": "string"},
        "created_at": {"type": ["string", "null"]},
        "source_uri": {"type": ["string", "null"]},
        "units": {"type": "object"},
        "coordinate_system": {"type": "object"},
        "bounds": {"$ref": "#/$defs/bounds6"},
        "objects": {
            "type": "array",
            "items": {"$ref": "#/$defs/sceneObject"},
        },
        "geometry_assets": {
            "type": "array",
            "items": {"$ref": "#/$defs/geometryAsset"},
        },
        "overlays": {
            "type": "array",
            "items": {"$ref": "#/$defs/overlay"},
        },
        "layers": {
            "type": "array",
            "items": {"$ref": "#/$defs/sceneLayer"},
        },
        "result_fields": {
            "type": "array",
            "items": {"$ref": "#/$defs/resultField"},
        },
        "issues": {
            "type": "array",
            "items": {"$ref": "#/$defs/issue"},
        },
        "route_reviews": {
            "type": "array",
            "items": {"$ref": "#/$defs/routeReview"},
        },
        "views": {
            "type": "array",
            "items": {"$ref": "#/$defs/viewState"},
        },
        "diagnostics": {
            "type": "array",
            "items": {"$ref": "#/$defs/sceneDiagnostic"},
        },
        "buffers": {
            "type": "array",
            "items": {"$ref": "#/$defs/binaryBuffer"},
        },
        "buffer_views": {
            "type": "array",
            "items": {"$ref": "#/$defs/binaryBufferView"},
        },
    },
    "additionalProperties": True,
    "$defs": {
        "bounds6": {
            "type": "array",
            "minItems": 6,
            "maxItems": 6,
            "items": {"type": "number"},
        },
        "assetBounds": {
            "oneOf": [
                {"type": "array", "maxItems": 0},
                {"$ref": "#/$defs/bounds6"},
            ]
        },
        "entityRef": {
            "oneOf": [
                {"type": "string", "minLength": 1},
                {
                    "type": "object",
                    "required": ["kind", "id"],
                    "properties": {
                        "kind": {"type": "string", "minLength": 1},
                        "id": {"type": "string", "minLength": 1},
                    },
                    "additionalProperties": True,
                },
            ]
        },
        "sceneDiagnostic": {
            "type": "object",
            "required": ["severity", "message"],
            "properties": {
                "severity": {"type": "string", "minLength": 1},
                "message": {"type": "string"},
                "code": {"type": ["string", "null"]},
                "target": {"type": ["string", "null"]},
                "source": {"type": ["string", "null"]},
            },
            "additionalProperties": True,
        },
        "geometryAsset": {
            "type": "object",
            "required": ["id", "format"],
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "format": {"type": "string", "minLength": 1},
                "uri": {"type": "string"},
                "bounds": {"$ref": "#/$defs/assetBounds"},
                "lod": {"type": ["string", "null"]},
                "object_ids": {"type": "array", "items": {"type": "string"}},
                "hash": {"type": "string"},
                "generation_config": {"type": "object"},
            },
            "additionalProperties": True,
        },
        "sceneObject": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "kind": {"type": "string"},
                "name": {"type": "string"},
                "entity_ref": {
                    "oneOf": [
                        {"type": "null"},
                        {"$ref": "#/$defs/entityRef"},
                    ]
                },
                "geometry_asset_id": {"type": ["string", "null"]},
                "parent_id": {"type": ["string", "null"]},
                "group_ids": {"type": "array", "items": {"type": "string"}},
                "layer_ids": {"type": "array", "items": {"type": "string"}},
                "metadata": {"type": "object"},
                "quantities": {"type": "object"},
                "physical": {"type": "object"},
                "source": {"type": "object"},
                "diagnostics": {
                    "type": "array",
                    "items": {"$ref": "#/$defs/sceneDiagnostic"},
                },
            },
            "additionalProperties": True,
        },
        "overlay": {
            "type": "object",
            "required": ["id", "kind"],
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "kind": {"type": "string", "minLength": 1},
                "visible": {"type": "boolean"},
                "name": {"type": "string"},
                "object_ids": {"type": "array", "items": {"type": "string"}},
                "entity_refs": {
                    "type": "array",
                    "items": {"$ref": "#/$defs/entityRef"},
                },
                "data": {"type": "object"},
            },
            "additionalProperties": True,
        },
        "sceneLayer": {
            "type": "object",
            "required": ["id", "category", "label"],
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "category": {"enum": list(LAYER_CATEGORIES)},
                "label": {"type": "string"},
                "parent_id": {"type": ["string", "null"]},
                "default_visible": {"type": "boolean"},
            },
            "additionalProperties": True,
        },
        "resultField": {
            "type": "object",
            "required": ["id", "label", "load_case", "result_state_id", "overlay_id", "support", "components"],
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "label": {"type": "string"},
                "load_case": {"type": "string"},
                "result_state_id": {"type": "string"},
                "overlay_id": {"type": "string", "minLength": 1},
                "support": {"type": "string", "minLength": 1},
                "components": {
                    "type": "array",
                    "minItems": 1,
                    "items": {"type": "string", "minLength": 1},
                },
                "unit": {"type": "string"},
                "range": {
                    "oneOf": [
                        {"type": "null"},
                        {
                            "type": "array",
                            "minItems": 2,
                            "maxItems": 2,
                            "items": {"type": "number"},
                        },
                    ]
                },
                "compliance_role": {"type": ["string", "null"]},
            },
            "additionalProperties": True,
        },
        "issue": {
            "type": "object",
            "required": ["id", "title", "severity"],
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "type": {"type": "string", "minLength": 1},
                "kind": {"type": "string", "minLength": 1},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "severity": {"type": "string", "minLength": 1},
                "status": {"type": "string", "minLength": 1},
                "object_ids": {"type": "array", "items": {"type": "string"}},
                "entity_refs": {
                    "type": "array",
                    "items": {"$ref": "#/$defs/entityRef"},
                },
                "view_id": {"type": ["string", "null"]},
                "source_report_id": {"type": ["string", "null"]},
                "created_by": {"type": ["string", "null"]},
                "created_at": {"type": ["string", "null"]},
                "comments": {"type": "array", "items": {"type": "object"}},
                "external_refs": {"type": "object"},
            },
            "additionalProperties": True,
        },
        "routeReview": {
            "type": "object",
            "required": ["request_id"],
            "properties": {
                "request_id": {"type": "string", "minLength": 1},
                "selected_candidate_id": {"type": ["string", "null"]},
                "candidates": {"type": "array", "items": {"type": "object"}},
                "cost_terms": {"type": "array", "items": {"type": "object"}},
                "diagnostics": {
                    "type": "array",
                    "items": {"$ref": "#/$defs/sceneDiagnostic"},
                },
            },
            "additionalProperties": True,
        },
        "viewState": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "name": {"type": "string"},
                "camera": {"type": "object"},
                "section_box": {"type": "object"},
                "visible_layers": {"type": "array", "items": {"type": "string"}},
                "hidden_object_ids": {"type": "array", "items": {"type": "string"}},
                "selected_object_ids": {"type": "array", "items": {"type": "string"}},
                "active_overlay_ids": {"type": "array", "items": {"type": "string"}},
                "issue_id": {"type": ["string", "null"]},
                "snapshot_uri": {"type": ["string", "null"]},
            },
            "additionalProperties": True,
        },
        "binaryBuffer": {
            "type": "object",
            "required": ["id", "uri", "byte_length", "sha256"],
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "uri": {"type": "string", "minLength": 1},
                "byte_length": {"type": "integer", "minimum": 0},
                "sha256": {"type": "string", "pattern": "^sha256:[0-9a-f]{64}$"},
            },
            "additionalProperties": True,
        },
        "binaryBufferView": {
            "type": "object",
            "required": ["id", "buffer", "byte_offset", "byte_length", "dtype", "count", "components"],
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "buffer": {"type": "string", "minLength": 1},
                "byte_offset": {"type": "integer", "minimum": 0},
                "byte_length": {"type": "integer", "minimum": 0},
                "dtype": {"enum": ["float32", "float64", "uint32"]},
                "count": {"type": "integer", "minimum": 0},
                "components": {"type": "integer", "minimum": 1, "maximum": 4},
                "sha256": {"type": "string", "pattern": "^sha256:[0-9a-f]{64}$"},
            },
            "additionalProperties": True,
        },
    },
}

_SCENE_VALIDATOR = Draft202012Validator(SCENE_SCHEMA_V1)


def validate_scene_document(data: dict[str, Any]) -> None:
    """Validate a serialized ``visualization.scene.v1`` document against ``SCENE_SCHEMA_V1``."""
    errors = sorted(_SCENE_VALIDATOR.iter_errors(data), key=lambda error: str(list(error.path)))
    if errors:
        message = "\n".join(_format_error(error) for error in errors)
        raise SceneValidationError(message)
    _validate_binary_buffers(data)


def _validate_binary_buffers(data: dict[str, Any]) -> None:
    from tuba.visualization.buffers import DTYPE_ITEMSIZE, iter_buffer_view_refs

    buffers = data.get("buffers") or []
    buffer_views = data.get("buffer_views") or []

    buffer_lengths: dict[str, int] = {}
    for entry in buffers:
        buf_id = entry["id"]
        if buf_id in buffer_lengths:
            raise SceneValidationError(f"Duplicate binary buffer id {buf_id!r}.")
        uri = entry["uri"]
        parts = uri.split("/")
        if uri.startswith("/") or "\\" in uri or "://" in uri or any(p in ("", ".", "..") for p in parts):
            raise SceneValidationError(f"Unsafe binary buffer URI {uri!r}.")
        buffer_lengths[buf_id] = int(entry["byte_length"])

    view_ids: set[str] = set()
    for view in buffer_views:
        view_id = view["id"]
        if view_id in view_ids:
            raise SceneValidationError(f"Duplicate binary buffer_view id {view_id!r}.")
        buf_id = view["buffer"]
        if buf_id not in buffer_lengths:
            raise SceneValidationError(f"Binary buffer_view {view_id!r} references unknown buffer {buf_id!r}.")
        itemsize = DTYPE_ITEMSIZE[view["dtype"]]
        byte_offset = int(view["byte_offset"])
        byte_length = int(view["byte_length"])
        expected_length = int(view["count"]) * int(view["components"]) * itemsize
        if byte_offset % itemsize != 0:
            raise SceneValidationError(
                f"Binary buffer_view {view_id!r} byte_offset {byte_offset} is not aligned to {itemsize} bytes."
            )
        if byte_length != expected_length:
            raise SceneValidationError(
                f"Binary buffer_view {view_id!r} byte_length {byte_length} != expected {expected_length}."
            )
        if byte_offset + byte_length > buffer_lengths[buf_id]:
            raise SceneValidationError(
                f"Binary buffer_view {view_id!r} exceeds buffer {buf_id!r} byte_length {buffer_lengths[buf_id]}."
            )
        view_ids.add(view_id)

    for asset in data.get("geometry_assets") or []:
        for ref in iter_buffer_view_refs(asset.get("generation_config")):
            if ref not in view_ids:
                raise SceneValidationError(
                    f"Geometry asset {asset.get('id')!r} references unknown binary buffer_view {ref!r}."
                )


def _format_error(error: ValidationError) -> str:
    path = ".".join(str(item) for item in error.path)
    if not path:
        path = "<root>"
    return f"{path}: {error.message}"


__all__ = [
    "LAYER_CATEGORIES",
    "SCENE_SCHEMA_V1",
    "SCENE_SCHEMA_VERSION",
    "SUPPORTED_GEOMETRY_FORMATS",
    "SceneValidationError",
    "validate_scene_document",
]
