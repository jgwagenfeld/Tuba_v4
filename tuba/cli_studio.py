"""CLI entrypoint shim preserving ``python -m tuba.cli_studio``."""

from __future__ import annotations

from tuba.studio.cli import main

__all__ = ["main"]

if __name__ == "__main__":
    raise SystemExit(main())
