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

<div class="grid cards" markdown>

-   **[Public API](public-api.md)**

    ---

    Live `mkdocstrings` signatures for `TubaModel`, `PipingBuilder`, `Operation`, assemblies, meshing, reporting, visualization, process networks, and search.

-   **[Study configuration (`study.py`)](study.md)**

    ---

    `LOAD_CASES`, `SOLVER_OPTIONS`, `VOLUME_EXPORT`, `MESH_CONVERGENCE`, `build_review`, `check`, and managed vs. user-owned studies.

-   **[CLI and MCP reference](cli-mcp.md)**

    ---

    All CLI entry points and flags, MCP client configuration JSON, and the complete 22-tool MCP catalog.

</div>

## Workflow guides

<div class="grid cards" markdown>

-   **[Autorouting](../autorouting.md)**

    ---

    Geometric route requests, obstacle clearance, U-loop candidates, and solver-loop review.

-   **[Retained piping search](../piping-search.md)**

    ---

    Bounded solver-backed evaluations, decisions, interactive replay, and recorded search films.

-   **[Process networks & P&ID](../process-networks.md)**

    ---

    Typed hydraulic graphs, pandapipes evidence, linked P&IDs, DEXPI import, and Code_Aster load mapping.

-   **[Isometry export](../isometry.md)**

    ---

    Dimensioned A3 SVG/HTML review drawings and segment/support schedules.

</div>
