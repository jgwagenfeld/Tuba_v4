# Study configuration (`study.py`)

A Tuba project folder holds `model.py` (structure, materials, sections, supports
and operations) and an optional `study.py` declaring **what** Code_Aster solves,
with **which solver choices**, what checks must pass, and how the review bundle
is built. Studio, `python -m tuba.project`, `python -m tuba.project.mesh`,
`python -m tuba.search`, and MCP all read `study.py` through
`tuba.project.study.study_settings`.

## Minimal `study.py`

```python
from tuba.study_review import build_study_review

LOAD_CASES = ("Operating",)
SOLVER_OPTIONS = {"pipe_modelization": "TUYAU_3M"}
VOLUME_EXPORT = None


def build_review(namespace, output, *, artifact_dir=None, force=False):
    """Solve study operations with Code_Aster and write the review bundle."""
    return build_study_review(
        namespace,
        output,
        artifact_dir=artifact_dir,
        force=force,
        scene_id="scene:my-line",
        title="My line review",
    )
```

## Module attributes

| Name | Type / default | Purpose and validation rules |
| --- | --- | --- |
| `LOAD_CASES` | `tuple[str, ...]` (default `()`) | Operation names from `model.py` to solve. Names must be valid evidence folder names and unique case-insensitively. |
| `SOLVER_OPTIONS` | `dict[str, Any]` (default `{}`) | Solver choices passed to `CodeAsterSolver` and hashed into the model fingerprint (see below). Runtime options are forbidden. |
| `VOLUME_EXPORT` | `dict[str, Any] \| None` (default `None`) | Promotes selected pipe elements to a 3D solid volume mesh. Requires `"element_ids"`; optional `"max_element_size"` and `"element_order"`. Incompatible with `load_path`. |
| `ARTIFACT_DIR` | `str \| Path \| None` (default `None`) | Optional path to attested evidence to import instead of solving. |
| `MESH_CONVERGENCE` | `dict[str, Any] \| None` (default `None`) | Settings for `python -m tuba.project.mesh convergence` and MCP `run_mesh_convergence` (e.g. `{"scales": [1.0, 0.75], "relative_tolerance": 0.03}`). Requires exactly one operation in `LOAD_CASES`. |
| `build_review` | `Callable` (optional) | Signature `(namespace, output, *, artifact_dir=None, force=False) -> Path`. Usually delegates to `tuba.study_review.build_study_review(...)`. |
| `check` | `Callable` (optional) | Study-level post-solve hook `check(context)` receiving `SimpleNamespace(model=..., namespace=..., runs=...)`; raises on failed study checks. |
| `SEARCH_CHECKS` | `tuple[CheckSpec, ...]` (optional) | Used by `tuba.search` projects to declare required/advisory engineering checks. See [Retained piping search](../piping-search.md). |
| `evaluate_search` | `Callable` (optional) | Project-owned `evaluate_search(context) -> tuple[CheckResult, ...]` for `user_evaluator` specs in `tuba.search`. |
| `WALL_TEMPERATURE_MODEL` | `str` (optional) | Explicit thermal transfer assumption for bound process-network studies (e.g. `"bulk-fluid-equals-wall-steady"`). See [Process networks](../process-networks.md). |

## Allowed `SOLVER_OPTIONS` vs. runtime settings

`SOLVER_OPTIONS` declares **physics and discretization choices** only; these
become part of the model fingerprint used for evidence freshness checks:

| Option | Default | Meaning |
| --- | --- | --- |
| `pipe_modelization` | `"TUYAU_3M"` | Pipe element family: `"TUYAU_3M"` (curved/straight pipe-wall) or `"POU_D_T"` (beam pipe, required for `load_path` histories) |
| `line_segments` | `8` | Positive integer solver subdivisions per straight beam, beam-modelled pipe, or cable |
| `load_path` | `None` | Sequence of existing operation names for nonlinear friction/contact histories (e.g. `["Cold", "Hot", "Cold", "Lift", "Reseat"]`); requires `"POU_D_T"` and cannot be combined with `VOLUME_EXPORT` |
| `load_step` | `0.1` | Pseudo-time increment in `(0, 1]` for nonlinear / load-path solves |
| `timeout_seconds` | `7200` | Per-solve execution timeout in seconds |

**Forbidden runtime keys:** `study_settings` refuses `work_dir`, `exec_method`,
`docker_image`, `wsl_distro`, `runner_command`, `bridge_python`, and
`execution_controller` (`CodeAsterSolver.RUNTIME_OPTIONS`). How Code_Aster runs
is configured on the host machine via environment variables ([Setup](../setup.md#environment-variable-reference)),
never hardcoded inside a portable `study.py`.

## Managed vs. user-owned `study.py`

When MCP's `init_session` opens a folder without `study.py`, it scaffolds one
containing the marker `TUBA_MCP_MANAGED_STUDY` in its docstring:

- While the marker is present, MCP keeps only the `LOAD_CASES = (...)` line synced with `model.py` and preserves edits to `build_review`.
- Delete the marker line to take full ownership; Tuba tools then read the file as-is and never rewrite it.
- Studio's **Open Folder** never creates or rewrites `study.py`.

## Multiple studies and companion scripts

- **Alternate study files:** pass `--study mesh_study.py` to `python -m tuba.project` to evaluate a second study file beside `model.py` (for example `examples/pipe-tee-volume-review/mesh_study.py`).
- **Reference figures (`reference_series.py`):** place `reference_series.py` beside `model.py` exposing `reference_figures(project_root, evidence_folder)` to generate deterministic analytical-vs-FE comparison SVGs via `scripts/build_study_cards.py`. See [Study cards and reference figures](../examples.md#study-cards-and-reference-figures).
