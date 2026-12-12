"""Shared atomic filesystem I/O primitives with zero internal Tuba dependencies."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any
from uuid import uuid4


def no_links(path: Path) -> None:
    """Reject symlinks and Windows reparse points/junctions along *path* and its ancestors."""
    path = Path(path)
    for item in reversed((path, *path.parents)):
        if item.exists() or item.is_symlink():
            info = item.lstat()
            if item.is_symlink() or getattr(info, "st_file_attributes", 0) & 0x400:
                raise ValueError(f"Archive refuses link/reparse point: {item}")


def atomic_write_bytes(
    path: str | Path,
    payload: bytes,
    *,
    replace: bool = True,
    check_links: bool = False,
    fsync: bool = False,
    skip_if_unchanged: bool = False,
) -> None:
    """Atomically write *payload* bytes to *path* using a sibling temporary file."""
    target = Path(path)
    if check_links:
        no_links(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        if not replace:
            raise FileExistsError(target)
        if skip_if_unchanged and target.read_bytes() == payload:
            return
    temporary = target.with_name(f".{target.name}.{uuid4().hex}.tmp")
    try:
        with temporary.open("xb") as stream:
            stream.write(payload)
            if fsync:
                stream.flush()
                os.fsync(stream.fileno())
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


def atomic_write_text(
    path: str | Path,
    text: str,
    *,
    replace: bool = True,
    check_links: bool = False,
    fsync: bool = False,
    skip_if_unchanged: bool = False,
) -> None:
    """Atomically write UTF-8 *text* to *path* using LF line endings as provided."""
    atomic_write_bytes(
        path,
        text.encode("utf-8"),
        replace=replace,
        check_links=check_links,
        fsync=fsync,
        skip_if_unchanged=skip_if_unchanged,
    )


def write_artifact_text(path: str | Path, text: str) -> None:
    """Write a solver or mesh artifact with exact LF line endings across platforms."""
    Path(path).write_text(text, encoding="utf-8", newline="")


def atomic_json(
    path: str | Path,
    value: Any,
    *,
    replace: bool = True,
    check_links: bool = False,
    fsync: bool = False,
    compact: bool = False,
    indent: int | None = None,
    sort_keys: bool = False,
    allow_nan: bool = False,
    ensure_ascii: bool = True,
    trailing_newline: bool = False,
    skip_if_unchanged: bool = False,
) -> None:
    """Atomically serialize *value* as JSON and write it to *path*."""
    separators = (",", ":") if compact else None
    text = json.dumps(
        value,
        indent=None if compact else indent,
        separators=separators,
        sort_keys=sort_keys,
        allow_nan=allow_nan,
        ensure_ascii=ensure_ascii,
    )
    if trailing_newline:
        text += "\n"
    atomic_write_text(
        path,
        text,
        replace=replace,
        check_links=check_links,
        fsync=fsync,
        skip_if_unchanged=skip_if_unchanged,
    )
