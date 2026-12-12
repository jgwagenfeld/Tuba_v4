"""Compatibility re-export; process-global Gmsh ownership lives in :mod:`tuba._gmsh`."""

from tuba._gmsh import gmsh_model

__all__ = ["gmsh_model"]
