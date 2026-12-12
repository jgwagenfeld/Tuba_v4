# Reference

The reference separates generated Python signatures from maintained workflow,
study, CLI and MCP contracts.

## Generated public API

[Public API](public-api.md) renders signatures and docstrings from the installed
Tuba source with mkdocstrings. It does not copy Python signatures into Markdown.

The package-level `tuba.Model` name is the public alias for `TubaModel`. The
generated class reference therefore uses the defining symbol,
`tuba.model.TubaModel`, while normal user code can continue to import `Model`
from `tuba`.

For the order in which these APIs are used, see the [workflow](../workflow.md).
Exported study files are not a completed engineering evaluation until Code_Aster
has run and Tuba has imported the result artifacts.

## Project, CLI and MCP contracts

- **[Study configuration (`study.py`)](study.md)** — `LOAD_CASES`, `SOLVER_OPTIONS`, `VOLUME_EXPORT`, `MESH_CONVERGENCE`, `build_review`, `check`, and managed vs. user-owned studies.
- **[CLI and MCP reference](cli-mcp.md)** — all CLI entry points and flags, MCP client configuration JSON, and the complete 22-tool MCP catalog.

## Workflow guides

- [Autorouting](../autorouting.md) — geometric route requests and candidate review.
- [Retained piping search](../piping-search.md) — bounded solver-backed evaluations, decisions, replay and film.
- [Process networks](../process-networks.md) — typed graphs, hydraulic evidence, P&ID and Code_Aster load mapping.
- [Isometry export](../isometry.md) — dimensioned A3 SVG/HTML review drawings and schedules.
