"""Deterministic binary buffer packing for dense visualization scene geometry.

Packs dense numeric arrays from ``geometry_assets[*].generation_config`` into a
single 8-byte-aligned little-endian binary slab (``geometry/buffers.bin``) with
content-addressed SHA-256 deduplication and ``buffer_views`` descriptors.

The JSON scene manifest stays ``visualization.scene.v1`` compatible: ``buffers``
and ``buffer_views`` are optional top-level metadata, and packed numeric fields
are replaced with ``{"$buffer_view": "<view_id>"}`` references that the viewer
hydrates directly into zero-copy TypedArray views.
"""

from __future__ import annotations

import hashlib
import math
from array import array
from dataclasses import dataclass
from numbers import Integral, Real
from typing import Any

# Numeric fields eligible for binary packing, mapped to (kind, components):
#   kind == "coord" -> floating point coordinates (Nx3 or flat 3*N)
#   kind == "scalar" -> 1-D floating point scalar array (N)
#   kind == "tri_index" -> triangle/quad face indices -> flat uint32 triangles (3*T)
#   kind == "edge_index" -> edge index pairs -> flat uint32 pairs (2*E)
PACKABLE_FIELDS: dict[str, tuple[str, int]] = {
    "vertices": ("coord", 3),
    "base_vertices": ("coord", 3),
    "volume_vertices": ("coord", 3),
    "starts": ("coord", 3),
    "ends": ("coord", 3),
    "start_points": ("coord", 3),
    "end_points": ("coord", 3),
    "points": ("coord", 3),
    "base_points": ("coord", 3),
    "cold_points": ("coord", 3),
    "vertex_values": ("scalar", 1),
    "values": ("scalar", 1),
    "faces": ("tri_index", 3),
    "triangles": ("tri_index", 3),
    "indices": ("tri_index", 3),
    "surface_edge_indices": ("edge_index", 2),
    "volume_edge_indices": ("edge_index", 2),
}

DTYPE_ITEMSIZE: dict[str, int] = {
    "float32": 4,
    "float64": 8,
    "uint32": 4,
}

_ARRAY_TYPECODES: dict[str, str] = {
    "float32": "f",
    "float64": "d",
    "uint32": "I",
}

_ALIGNMENT_BYTES = 8
_MAX_UINT32 = 0xFFFFFFFF


@dataclass(frozen=True)
class PackedBufferBundle:
    """Result of packing one scene's dense numeric arrays into binary slabs."""

    buffers: list[dict[str, Any]]
    buffer_views: list[dict[str, Any]]
    blobs: dict[str, bytes]


class BinaryBufferPacker:
    """Pack and deduplicate dense numeric arrays into an 8-byte-aligned binary slab."""

    def __init__(
        self,
        *,
        buffer_id: str = "geometry",
        uri: str = "geometry/buffers.bin",
        min_scalars: int = 32,
        coord_dtype: str = "float64",
        scalar_dtype: str = "float64",
    ) -> None:
        if coord_dtype not in ("float32", "float64"):
            raise ValueError(f"Unsupported coord_dtype {coord_dtype!r}; expected 'float32' or 'float64'.")
        if scalar_dtype not in ("float32", "float64"):
            raise ValueError(f"Unsupported scalar_dtype {scalar_dtype!r}; expected 'float32' or 'float64'.")
        if min_scalars < 0:
            raise ValueError("min_scalars must be non-negative.")
        self.buffer_id = buffer_id
        self.uri = uri
        self.min_scalars = int(min_scalars)
        self.coord_dtype = coord_dtype
        self.scalar_dtype = scalar_dtype
        self._chunks: list[bytes] = []
        self._byte_length = 0
        self._views: list[dict[str, Any]] = []
        self._dedup: dict[tuple[str, int, str], str] = {}

    def pack_config(self, config: dict[str, Any]) -> dict[str, Any]:
        """Return a shallow copy of *config* with qualifying numeric arrays replaced by view refs."""
        packed = dict(config)
        # Keep fields intact when section_deformations uses nested per-station point lists
        # or non-packable layouts; pack everything else that passes strict numeric checks.
        for key, (kind, components) in PACKABLE_FIELDS.items():
            if key not in packed:
                continue
            raw = packed[key]
            encoded = self._encode_field(raw, kind, components)
            if encoded is None:
                continue
            dtype, count, raw_bytes = encoded
            view_id = self._intern_view(dtype=dtype, components=components, count=count, raw_bytes=raw_bytes)
            packed[key] = {"$buffer_view": view_id}
        return packed

    def finalize(self) -> PackedBufferBundle:
        """Assemble the final ``buffers``, ``buffer_views``, and raw bytes map."""
        if not self._views:
            return PackedBufferBundle(buffers=[], buffer_views=[], blobs={})
        blob = b"".join(self._chunks)
        digest = f"sha256:{hashlib.sha256(blob).hexdigest()}"
        buffer_entry = {
            "id": self.buffer_id,
            "uri": self.uri,
            "byte_length": len(blob),
            "sha256": digest,
        }
        return PackedBufferBundle(
            buffers=[buffer_entry],
            buffer_views=list(self._views),
            blobs={self.uri: blob},
        )

    def _intern_view(self, *, dtype: str, components: int, count: int, raw_bytes: bytes) -> str:
        digest = f"sha256:{hashlib.sha256(raw_bytes).hexdigest()}"
        dedup_key = (dtype, components, digest)
        existing = self._dedup.get(dedup_key)
        if existing is not None:
            return existing

        pad = (-self._byte_length) % _ALIGNMENT_BYTES
        if pad:
            self._chunks.append(b"\x00" * pad)
            self._byte_length += pad

        byte_offset = self._byte_length
        byte_length = len(raw_bytes)
        self._chunks.append(raw_bytes)
        self._byte_length += byte_length

        view_id = f"bv_{len(self._views)}"
        self._views.append(
            {
                "id": view_id,
                "buffer": self.buffer_id,
                "byte_offset": byte_offset,
                "byte_length": byte_length,
                "dtype": dtype,
                "count": count,
                "components": components,
                "sha256": digest,
            }
        )
        self._dedup[dedup_key] = view_id
        return view_id

    def _encode_field(self, value: Any, kind: str, components: int) -> tuple[str, int, bytes] | None:
        if not isinstance(value, (list, tuple)) or len(value) == 0:
            return None
        if kind == "coord":
            flat = _flatten_points(value)
            if flat is None or len(flat) < self.min_scalars:
                return None
            return self.coord_dtype, len(flat) // 3, _pack_numeric(flat, self.coord_dtype)
        if kind == "scalar":
            flat = _flatten_scalars(value)
            if flat is None or len(flat) < self.min_scalars:
                return None
            return self.scalar_dtype, len(flat), _pack_numeric(flat, self.scalar_dtype)
        if kind == "tri_index":
            flat = _flatten_triangles(value)
            if flat is None or len(flat) < self.min_scalars:
                return None
            return "uint32", len(flat) // 3, _pack_numeric(flat, "uint32")
        if kind == "edge_index":
            flat = _flatten_edges(value)
            if flat is None or len(flat) < self.min_scalars:
                return None
            return "uint32", len(flat) // 2, _pack_numeric(flat, "uint32")
        return None


def _is_finite_real(value: Any) -> bool:
    return isinstance(value, Real) and not isinstance(value, bool) and math.isfinite(float(value))


def _is_uint32(value: Any) -> bool:
    return isinstance(value, Integral) and not isinstance(value, bool) and 0 <= int(value) <= _MAX_UINT32


def _flatten_points(value: list[Any] | tuple[Any, ...]) -> list[float] | None:
    first = value[0]
    if _is_finite_real(first):
        if len(value) % 3 != 0:
            return None
        out: list[float] = []
        for item in value:
            if not _is_finite_real(item):
                return None
            out.append(float(item))
        return out
    out = []
    for row in value:
        if not isinstance(row, (list, tuple)) or len(row) != 3:
            return None
        a, b, c = row
        if not (_is_finite_real(a) and _is_finite_real(b) and _is_finite_real(c)):
            return None
        out.extend((float(a), float(b), float(c)))
    return out


def _flatten_scalars(value: list[Any] | tuple[Any, ...]) -> list[float] | None:
    out: list[float] = []
    for item in value:
        if not _is_finite_real(item):
            return None
        out.append(float(item))
    return out


def _flatten_triangles(value: list[Any] | tuple[Any, ...]) -> list[int] | None:
    first = value[0]
    if _is_uint32(first):
        if len(value) % 3 != 0:
            return None
        out: list[int] = []
        for item in value:
            if not _is_uint32(item):
                return None
            out.append(int(item))
        return out
    out = []
    for face in value:
        if not isinstance(face, (list, tuple)):
            return None
        if len(face) == 3:
            a, b, c = face
            if not (_is_uint32(a) and _is_uint32(b) and _is_uint32(c)):
                return None
            out.extend((int(a), int(b), int(c)))
        elif len(face) == 4:
            a, b, c, d = face
            if not (_is_uint32(a) and _is_uint32(b) and _is_uint32(c) and _is_uint32(d)):
                return None
            out.extend((int(a), int(b), int(c), int(a), int(c), int(d)))
        else:
            return None
    return out


def _flatten_edges(value: list[Any] | tuple[Any, ...]) -> list[int] | None:
    first = value[0]
    if _is_uint32(first):
        if len(value) % 2 != 0:
            return None
        out: list[int] = []
        for item in value:
            if not _is_uint32(item):
                return None
            out.append(int(item))
        return out
    out = []
    for edge in value:
        if not isinstance(edge, (list, tuple)) or len(edge) != 2:
            return None
        a, b = edge
        if not (_is_uint32(a) and _is_uint32(b)):
            return None
        out.extend((int(a), int(b)))
    return out


def _pack_numeric(values: list[Any], dtype: str) -> bytes:
    buf = array(_ARRAY_TYPECODES[dtype], values)
    # Standardize on little-endian wire layout for browser TypedArray views.
    if array("H", [1]).tobytes() != b"\x01\x00":  # pragma: no cover - big-endian host only
        buf.byteswap()
    return buf.tobytes()


def iter_buffer_view_refs(value: Any) -> list[str]:
    """Collect all ``{"$buffer_view": "<id>"}`` references in a JSON-like structure."""
    refs: list[str] = []
    if isinstance(value, dict):
        if set(value.keys()) == {"$buffer_view"}:
            ref = value["$buffer_view"]
            if isinstance(ref, str):
                refs.append(ref)
            return refs
        for child in value.values():
            refs.extend(iter_buffer_view_refs(child))
    elif isinstance(value, list):
        for child in value:
            refs.extend(iter_buffer_view_refs(child))
    return refs
