# Troubleshooting

Start every diagnosis in this order:

1. **Confirm the solver runtime** (`python -m tuba.solver.code_aster_doctor --check`) — a broken runtime and a broken model can look identical from the outside.
2. **Run cold verification** (`model.verify()`) — separates schema, structural, clash, and rule errors before Code_Aster starts.
3. **Read `study.mess` and runner logs** (`stdout.*.log`, `stderr.*.log`) rather than stopping at a one-line summary.

!!! warning "Never bypass a failed or blocked solve"
    Exported `.comm`, `.mail`, and `.export` files are inputs only. Missing or empty result CSV/RMED artifacts mean the analysis did not complete; never substitute zeros or placeholder values.

## Code_Aster runtime and setup

| Symptom / message | Likely cause | Fix |
| --- | --- | --- |
| `code_aster_doctor --check` reports `blocked` | Selected runtime (`python_bridge`, `wsl`, or `command`) is missing or misconfigured | Verify `conda activate tuba` on Linux/WSL, or check `TUBA_CODE_ASTER_EXEC_METHOD` and `TUBA_CODE_ASTER_WSL_DISTRO` on Windows ([Setup](setup.md#select-and-check-the-runtime)) |
| `run_aster` not found in WSL | Wrapper missing or `~/.profile` does not add `$HOME/bin` to `PATH` | Test `wsl -d Ubuntu -- bash -lc "command -v run_aster"` and recreate `$HOME/bin/run_aster` ([Setup](setup.md#windows-install-code_aster-in-wsl2-ubuntu)) |
| Bridge fails immediately on Windows | `TUBA_CODE_ASTER_PYTHON` points at a Linux binary path from Windows | Unset `TUBA_CODE_ASTER_PYTHON` on Windows and use `TUBA_CODE_ASTER_EXEC_METHOD=wsl` instead |
| Results refused as `unverified` | Run executed via Docker fallback (`TUBA_CODE_ASTER_DOCKER_IMAGE`) or incomplete attestation | Switch to the supported Linux/WSL conda `python_bridge` or `wsl` runtime; Docker runs are always unverified |
| `.comm`/`.mail`/`.export` exist, but CSV/RMED tables are missing | Solver crashed or never ran | Inspect `study.mess`, `stdout.*.log`, and `stderr.*.log`; fix the root cause and re-run |
| Integration test skips | Opt-in variable unset | Set `TUBA_RUN_CODE_ASTER_INTEGRATION=1` before running `tests.test_code_aster_real_smoke` |

## Modeling, validation, and clashes

| Symptom / message | Likely cause | Fix |
| --- | --- | --- |
| `Pipe section ... WT is too large for OD` | Wall thickness `WT >= OD / 2` or unit mismatch (mm entered as m) | Enter `OD` and `WT` in **metres** (`OD=0.1143`, `WT=0.00602`) ([Tutorial units](tutorial.md#units)) |
| Expansion loop or riser folds back on itself | `bend(..., plane="XZ")` computes its rotation axis from the *current* heading | Use explicit `bend_by_orientation(radius, angle, axis=[...])` for risers and loops ([Modeling](modeling.md#pipe-builder-orientation)) |
| Duplicate node / disconnected frame clashes | Using the fluent `PipingBuilder` (`run()`/`beam()`) for multi-member frame joints | Resolve frame joints with `model.get_or_create_node(point, tolerance=1e-9)` ([Structural frames](structural-frames.md#authoring-frames-on-resolved-nodes)) |
| `votre chargement contient plus d'une charge repartie` | Combining `gravity=True` with a `line_load` field on a beam model | Split self-weight and distributed line load into separate operations ([Structural frames](structural-frames.md#loads)) |
| `fluid_density is unsupported in ...` | Using `fluid_density` in contact/load-path, solid-volume tee (`VOLUME_EXPORT`), or legacy `mixed_study` studies | Use `TUYAU_3M` / `POU_D_T` 1D linear studies or native STEP/shell straight-pipe mixed studies ([Modeling](modeling.md#fluid-contents-by-operation)) |
| `positive density` error on insulation | Assigned insulation has `thickness_m > 0` with `density_kg_m3 == 0` under gravity | Pass a finite positive `density_kg_m3` to `add_insulation_spec(...)` ([Modeling](modeling.md#pipe-insulation)) |
| `field_from_cloud` refuses with nearest distances | Cloud points lie outside `capture_radius` or use different units/frame | Check metre coordinates and frame alignment, or pass an explicit `capture_radius=` ([Modeling](modeling.md#operation-temperatures-and-sampled-fields)) |

## Structural frames and buckling

| Symptom / message | Likely cause | Fix |
| --- | --- | --- |
| Singular matrix (`matrice singuliere`) on a truss with `bar` web and `beam` chords | `BARRE` carries no rotational stiffness, creating a genuine rank-deficient null space | Model the truss web with `beam` elements instead of `bar` ([Structural frames](structural-frames.md#element-semantics)) |
| `Mauvaise definition de ('R', 'EP')` | A *solid* `BarSection` assigned to a `beam` element emits `EP = 0` | Use a hollow `BarSection` (CHS) or a `RectangularSection` / `IBeamSection` on `beam` elements |
| `le noeud ... est bloqué plusieurs fois` | Two anchored nodes joined directly or overlapping restraints on one DOF | Anchor each support on its own node and connect them through the structure |
| `max_von_mises` is `None` / unavailable | Pipe-free structural model (`POU_D_T` has no Code_Aster `SIEQ` stress tensor) | Inspect **Beam normal stress** (`max_normal_stress`), displacements, reactions, and section forces (`N, Vy, Vz, Mt, My, Mz`) |
| Frame deflects ~10× more than expected | Rolled I-section left at `twist_angle=0` bends about weak axis `IY` | Set `twist_angle=90.0` (strong axis `IZ`) where appropriate and verify against a single-span beam check ([Structural frames](structural-frames.md#cross-section-orientation)) |
| `ALGELINE5_15` during buckling solve | Strict Code_Aster default a-posteriori tolerance (`1e-6`) tripped after factors converged | Keep `BucklingOptions(stop_on_error=False)` (default) and inspect `study_buckling.json` a-posteriori errors ([Structural frames](structural-frames.md#buckling)) |

## Friction, contact, and load paths

| Symptom / message | Likely cause | Fix |
| --- | --- | --- |
| `mu = 0` shoe shows status `indeterminate` | Zero friction has no Coulomb cone to classify stick vs. slide | Expected physics, not a solver error; inspect normal contact/lift-off gap and verify zero tangential force ([Native friction](examples/native-friction.md)) |
| `load_path` rejected by `study_settings` or solver | Multi-stage contact histories require `pipe_modelization="POU_D_T"` and cannot combine with `VOLUME_EXPORT` or `fluid_density` | Set `SOLVER_OPTIONS = {"pipe_modelization": "POU_D_T", "load_path": [...]}` and remove `VOLUME_EXPORT` / fluid fields ([Study reference](reference/study.md)) |
| Attached support moment differs from expectation | `attachment_mode` defaults to `"rigid_offset"` (includes rotation lever arm `θ × r`) | Confirm whether the offset lever arm is intended, or pass `attachment_mode="dof_equality"` on bilateral supports ([Modeling](modeling.md#supports)) |

## STEP CAD, Gmsh meshing, and convergence

| Symptom / message | Likely cause | Fix |
| --- | --- | --- |
| STEP `interfaces` selector fails or matches wrong face | Selectors passed in metres instead of Gmsh's normalized **millimetres** | Express `interfaces` positions and radii in source-local millimetres; keep `unit_scale_to_m=0.001` for ordinary mm CAD ([STEP and meshing](step-meshing.md#author-the-solid-and-continuation)) |
| `connect_pipe_to_port` refuses auto-detected port | Auto-detected circular faces remain unconfirmed candidates | Re-author `model.import_step(..., interfaces={...})` with explicit named selectors |
| `meshio` missing when running `tuba.project.mesh` | Optional `mixed` extra not installed in a separate source environment | Run `python -m pip install '.[mixed]'` or `uv sync --extra mixed --locked` |
| `MESH_CONVERGENCE` refused | More than one operation in `LOAD_CASES`, or explicit `line_segments` combined with convergence scaling | Keep exactly one operation in `LOAD_CASES` and omit explicit `line_segments` ([STEP and meshing](step-meshing.md#run-code_aster-convergence)) |

## Studio, MCP, packages, and browser preview

| Symptom / message | Likely cause | Fix |
| --- | --- | --- |
| **Review** shows results as stale / outdated | `model.py`, `study.py`, CAD, or solver options changed after the last solve | Save edits with **Update geometry**, then run **Solve** (or `python -m tuba.project`) to refresh attested evidence |
| `SolveBusy` / project execution claim held | Another Studio, CLI, or MCP job is active, or an interrupted process left an uncleaned claim | Wait for the active job to finish, or retry cleanup through Studio ([STEP and meshing](step-meshing.md#run-code_aster-convergence)) |
| MCP mutation refused after editing `model.py` on disk | `inspect_model` refreshes read state but does not authorize rewriting externally modified source | Re-bind explicitly with `init_session(file_path=..., load_existing=True)` or edit `model.py` directly ([CLI & MCP reference](reference/cli-mcp.md#authoring-rules-for-mcp-sessions)) |
| `export_project` / `tuba.project.package` refuses `--include-results` | Missing, stale, damaged, or unverified `evidence/<operation>/` for at least one study operation | Solve all study operations first, or export source-only without `--include-results` ([Share a project](project-sharing.md#export-a-project)) |
| Package export refuses paths or imports | Literal absolute paths (`Path("/...")`), symlinks, or imports outside the project folder | Resolve local CAD/data via `Path(__file__).resolve().parent` and copy project helpers into the folder |
| Browser **Build** preview fails on STEP or IFC | Pyodide runs pure Python in the browser without native Gmsh or `ifcopenshell` | Download `model.py` and run local Studio / CLI in the installed Tuba environment ([Setup](setup.md#try-a-model-in-the-browser)) |

## Process networks and retained search

| Symptom / message | Likely cause | Fix |
| --- | --- | --- |
| Structural **Solve** disabled in Studio process project | Hydraulic run has not passed or inputs changed since **Run hydraulics** | Click **Update geometry**, pass **Run hydraulics**, then run **Solve** ([Process networks](process-networks.md#open-the-authored-project-in-studio)) |
| Pandapipes fails on low flow (`Re < 4000`) | Steady adapter requires turbulent pipe flow (`Re >= 4,000`) and liquid water `273.15–353.15 K` | Verify scenario mass flow, bore, and temperature within the qualified scope ([Process networks](process-networks.md#current-scope-and-next-work)) |
| `python -m tuba.search` exits `2`, `3`, or `4` | `2` = invalid config/input; `3` = completed with no feasible layout; `4` = runtime/storage/history blocker | Run `python -m tuba.search inspect --run-dir <dir>` to read recorded causes; after fixing a runtime blocker (`4`), resume with `--resume` ([Retained piping search](piping-search.md#run-inspect-and-review)) |
| `tuba-viewer` refuses a replay package on a source checkout | Packaged viewer assets predate M2 search replay | Build the current viewer (`npm --prefix viewer run build`) and set `TUBA_VIEWER_ASSETS` to `viewer/dist` |
