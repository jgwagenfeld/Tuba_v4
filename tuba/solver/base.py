"""Compatibility re-export; FEA result containers live in :mod:`tuba.analysis.fea_results`."""

from tuba.analysis.fea_results import (
    ContactResult,
    ElementResult,
    FEAResults,
    NodeResult,
)

__all__ = ["ContactResult", "ElementResult", "FEAResults", "NodeResult"]
