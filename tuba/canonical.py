"""Canonical JSON digests shared by provenance fingerprints.

Floats are hashed at 9 significant digits, not by their exact repr. The same
model built by the same code can differ in the last bit between Windows and
Linux - the guyed mast's anchors come from math.cos and math.sin, and one of
them lands one ULP apart - and an exact hash made that a fingerprint mismatch:
the mast solved on Windows was refused by the Linux Pages build. 9 digits is
still far finer than any real edit to a model input, and a float that already
fits keeps its exact repr.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterable
from typing import Any

MAX_ASTER_NAME_LEN = 24


class SolverNameMap:
    def __init__(self, mapping: dict[str, str] | None = None):
        self.mapping = dict(mapping or {})

    def __call__(self, name: str) -> str:
        return self.mapping.get(name, name)


def _hashed_solver_name(name: str, *, max_length: int, used: set[str]) -> str:
    if max_length < 2:
        raise ValueError("max_length must allow at least a prefix and one digest character.")
    prefix = "G_" if max_length >= 10 else "G"
    digest_chars = max_length - len(prefix)
    attempt = 0
    while True:
        seed = name if attempt == 0 else f"{name}:{attempt}"
        digest = hashlib.sha1(seed.encode("utf-8")).hexdigest().upper()
        mapped = f"{prefix}{digest[:digest_chars]}"
        if mapped not in used:
            return mapped
        attempt += 1


def build_solver_name_map(names: Iterable[str], *, max_length: int = MAX_ASTER_NAME_LEN) -> dict[str, str]:
    mapping: dict[str, str] = {}
    used: set[str] = set()
    for name in names:
        if len(name) <= max_length and name not in used:
            mapped = name
        else:
            mapped = _hashed_solver_name(name, max_length=max_length, used=used)
        mapping[name] = mapped
        used.add(mapped)
    return mapping


def platform_stable(value: Any) -> Any:
    """Round floats to 9 significant digits, recursively, for cross-platform hashing."""
    if isinstance(value, float):
        return float(f"{value:.9g}")
    if isinstance(value, dict):
        return {key: platform_stable(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [platform_stable(item) for item in value]
    return value


def canonical_digest(payload: Any) -> str:
    """SHA-256 of the canonical JSON encoding of *payload*."""
    canonical = json.dumps(
        platform_stable(payload),
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()
