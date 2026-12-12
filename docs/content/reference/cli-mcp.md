# CLI and MCP reference

Studio, the CLI modules, and the local MCP server all operate on the same
authored project folder (`model.py`, `study.py`, optional `units/`, `geometry/`,
and `evidence/`). All solving paths share the same cold-model verification gate
and require a configured Code_Aster runtime for new results.

## Command-line tools

| Command | Console alias | Purpose |
| --- | --- | --- |
| `python -m tuba.project <project> --output DIR` | — | Solve missing/stale study operations with Code_Aster (or import `--artifact-dir`) and write a review bundle |
| `python -m tuba.cli_studio [project]` | `python -m tuba.studio [project]` | Launch the local Studio chooser or open a project folder / `.tubaproject` / `.tgz` package |
| `python -m tuba.visualization.viewer <bundle>` | `tuba-viewer <bundle>` | Validate and serve a `scene.json` review bundle or search replay package locally |
| `python -m tuba.project.package <cmd>` | — | `export`, `inspect`, or `unpack` portable `.tubaproject` (ZIP) and `.tgz` project packages |
| `python -m tuba.project.mesh <mode> <project>` | — | Run headless diagnostic `mesh` generation or verified Code_Aster `convergence` comparisons |
| `python -m tuba.reporting.isometry <project>` | — | Export unsolved A3 SVG/HTML review isometry sheets and CSV/JSON schedules |
| `python -m tuba.search <cmd>` | — | `run`, `inspect`, `review`, `export`, `replay`, or `film` retained piping search campaigns |
| `python -m tuba.skills` | `tuba-skill` | List or install Tuba's shipped coding-agent skills (`tuba-modeling`, `tuba-structural-frames`) |
| `python -m tuba.solver.code_aster_doctor` | — | Discover and probe configured Code_Aster runtimes (`--check`, `--json`) |
| `python -m tuba.mcp.server` | — | Start the local stdio MCP server for coding agents |

### Project build (`tuba.project`)

```bash
python -m tuba.project <project-folder> --output <dir> [--study study.py] [--artifact-dir <dir>] [--force]
```

| Flag | Purpose |
| --- | --- |
| `--output DIR` | *(required)* Target directory for the built review bundle |
| `--artifact-dir DIR` | Import complete attested evidence instead of solving (single operation folder or parent of all operations) |
| `--force` | Re-solve operations even when matching attested evidence exists (never bypasses blocking verification) |
| `--study FILE` | Alternate study filename inside the project folder (default `study.py`) |

### Local Studio (`tuba.cli_studio` / `tuba.studio`)

```bash
python -m tuba.cli_studio [project-or-package] \
  [--out DIR] [--host 127.0.0.1] [--port 8765] [--no-open] [--extract-to DIR]
```

| Flag | Default | Purpose |
| --- | --- | --- |
| `project` | *(optional)* | Project folder or `.tubaproject`/`.zip`/`.tgz`/`.tar.gz` package; omit for the project chooser |
| `--out DIR` | `.build/studio/<id>` | Directory for Studio's generated scene bundle |
| `--host` | `127.0.0.1` | Loopback host address for the HTTP/WebSocket server |
| `--port` | `8765` | Port number (`0` picks a free port) |
| `--no-open` | `false` | Do not automatically launch the default browser |
| `--state-dir DIR` | `.tuba` | Directory for local Studio discovery pointer and recent-project metadata |
| `--extract-to DIR` | beside package | New working directory when opening a `.tubaproject`/`.tgz` package |
| `--dev-origin URL` | — | Explicit exact loopback HTTP origin permitted during frontend dev-server sessions |

### Viewer (`tuba-viewer` / `tuba.visualization.viewer`)

```bash
tuba-viewer <bundle-or-replay-dir> [--host 127.0.0.1] [--port 0] [--open]
```

Validates `scene.json` (or `search_replay.json`), serves only the packaged viewer
assets and selected bundle, and prints the local URL. Set `TUBA_VIEWER_ASSETS`
in a source checkout to serve a locally built `viewer/dist` directory.

### Project packaging (`tuba.project.package`)

```bash
python -m tuba.project.package export <project> --output <file.tubaproject|file.tgz> [--include-results]
python -m tuba.project.package inspect <package>
python -m tuba.project.package unpack <package> --output <new-folder>
```

See [Share and open a project](../project-sharing.md) for manifest validation,
exclusions, and size limits.

### Diagnostic mesh & convergence (`tuba.project.mesh`)

```bash
python -m tuba.project.mesh mesh <project> --output <new-dir>
python -m tuba.project.mesh convergence <project> --output <new-dir>
```

See [STEP and meshing](../step-meshing.md) for sizing rules and `MESH_CONVERGENCE`.

### Isometry export (`tuba.reporting.isometry`)

```bash
python -m tuba.reporting.isometry <project> --output <new-dir> \
  [--units mm|m|in] [--precision 1] [--elements-per-sheet 8] \
  [--orientation 0] [--route NAME] [--revision TEXT]
```

See [Isometry export](../isometry.md) for output layout and limitations.

### Retained search (`tuba.search`)

```bash
python -m tuba.search run <project> --run-dir <dir> [--resume] [--parent-run <old-dir>]
python -m tuba.search inspect --run-dir <dir> [--candidate ID] [--json]
python -m tuba.search review --run-dir <dir> --candidate ID [--attempt ID] --output <new-dir>
python -m tuba.search export --run-dir <dir> --output <new-dir>
python -m tuba.search replay --run-dir <dir> --output <new-dir>
python -m tuba.search film --replay-dir <dir> --output <new-dir> \
  [--events iterations|milestones|all|review] [--start N] [--end N] \
  [--hold-seconds 8] [--fps 25] [--width 1600] [--height 900] \
  [--ffmpeg PATH] [--node PATH]
```

Exit codes: `0` success/selected, `2` invalid input/configuration, `3` completed
run with no feasible layout, `4` runtime/storage/history blocker. See
[Retained piping search](../piping-search.md).

### Agent skills (`tuba-skill` / `tuba.skills`)

```bash
tuba-skill --list
tuba-skill [--name tuba-modeling|tuba-structural-frames] [--target <skills-dir>]
```

Copies the selected skill folder into `--target` (or the first existing agent
harness folder among `~/.config/opencode/skills`, `~/.claude/skills`,
`~/.codex/skills`, `~/.agents/skills`).

### Runtime doctor (`tuba.solver.code_aster_doctor`)

```bash
python -m tuba.solver.code_aster_doctor \
  [--exec-method auto|python_bridge|wsl|command|docker] \
  [--wsl-distro Ubuntu] [--check] [--json]
```

See [Setup](../setup.md#environment-variable-reference) for environment variables.

---

## MCP server (`tuba.mcp.server`)

The local MCP server speaks stdio using the official Python MCP SDK (`mcp`
extra, pre-installed in `environment.yml`). It inspects, verifies, packages, and
solves the same authored `model.py` and `study.py` files used by Studio and the
CLI.

### Client configuration

Point your MCP client at the Python executable of your Tuba environment:

=== "Linux / WSL shared conda env"

    ```json
    {
      "mcpServers": {
        "tuba": {
          "command": "/home/<user>/miniforge3/envs/tuba/bin/python",
          "args": ["-m", "tuba.mcp.server"]
        }
      }
    }
    ```

=== "Windows `.venv` developer env"

    ```json
    {
      "mcpServers": {
        "tuba": {
          "command": "D:\\Gitprojects\\Tuba_v4\\.venv\\Scripts\\python.exe",
          "args": ["-m", "tuba.mcp.server"],
          "env": {
            "TUBA_CODE_ASTER_EXEC_METHOD": "wsl",
            "TUBA_CODE_ASTER_WSL_DISTRO": "Ubuntu"
          }
        }
      }
    }
    ```

### Authoring rules for MCP sessions

- Bind explicitly with `init_session(file_path="/path/to/project/model.py", load_existing=True)` before inspecting or solving.
- For complex models, author clean procedural Python directly in `model.py` (or `units/*.py`) and use MCP for `inspect_model`, `verify_model`, `check_clashes`, `save_unit`, `apply_unit`, `generate_mesh`, `solve_model`, and the candidate design loop (`start_design_task`, `evaluate_candidate`, `diagnose_candidate`, `compare_candidates`, `promote_candidate`) rather than unrolling geometry through low-level RPC calls.
- Authored scripts (without the generated MCP header) are executed as-is and never overwritten by generated-script tools.
- Inspection reloads externally modified source/CAD, but mutating after an external edit requires rebinding first.

### Registered MCP tools (30)

#### Session and project packages

| Tool | Signature | Purpose |
| --- | --- | --- |
| `init_session` | `(project_name='Generative Piping', standard='ASME B31.3', file_path='model.py', load_existing=True)` | Bind or initialize a project session on `model.py`; creates a managed `study.py` if absent |
| `inspect_project_package` | `(file_path)` | Validate a `.tubaproject`/`.tgz` manifest and SHA-256 checksums without extracting, executing Python, or binding a session |
| `open_project_package` | `(file_path, destination)` | Validate, extract a trusted package into a new folder, and bind its `model.py` |
| `export_project` | `(output_path, include_results=False)` | Package the bound project's saved source (and optionally current verified Code_Aster evidence) to ZIP or TGZ |
| `export_python_script` | `(output_path='generated_pipeline.py')` | Write a reproducing Python script and Code_Aster handoff files |

#### Inspection, verification, meshing and solving

| Tool | Signature | Purpose |
| --- | --- | --- |
| `inspect_model` | `()` | Return authored routes, groups, `assembly_calls`, CAD assets, ports, analysis regions, couplings, `mesh_settings`, `mesh_refinements`, and source links |
| `verify_model` | `(clearance_m=0.0)` | Run the shared cold-model verification gate (structural validation, join-aware clashes, rules) |
| `check_clashes` | `(clearance_m=0.0, include_self=True, include_duplicate_nodes=True)` | Run join-aware obstacle, self, and duplicate-node clash checks |
| `generate_mesh` | `(output_dir)` | Generate and validate unsolved native diagnostic cells in a new output directory |
| `run_mesh_convergence` | `(output_dir)` | Run verified Code_Aster solves across `study.py`'s `MESH_CONVERGENCE` scales into a new output directory |
| `solve_model` | `(load_case=None, force=False)` | Verify and evaluate the bound study's operations with real Code_Aster, reusing matching verified evidence unless `force=True` |

#### Construction units and model authoring

| Tool | Signature | Purpose |
| --- | --- | --- |
| `save_unit` | `(name, code, func='build', where='units', params=None)` | Validate and save a reusable `(model, **params)` construction unit into `units/<name>.py` or the leading run of `model.py` |
| `apply_unit` | `(ref, params=None)` | Apply a saved construction unit transactionally and record its invocation |
| `run_model_code` | `(code)` | Execute Python against the session model (keeps script provenance) |
| `apply_model_patch` | `(operations, provenance=None)` | Apply a validated `ModelPatch` atomically through `ModelTransaction` |
| `add_material` | `(name, E, nu, rho=7850.0, alpha=1.2e-5, allowable_stress=None)` | Add a material specification to the session model |
| `add_pipe_section` | `(name, OD, WT, corrosion_allowance=0.0)` | Add a pipe section |
| `add_ibeam_section` | `(name, profile_name)` | Add a rolled I-beam section from `SectionCatalog` |
| `build_rack` | `(material, section, name_prefix='rack', origin=None, direction='X', bays=1, ...)` | Build a `RackRow` with optional centred shoe hangers and foot anchors |
| `build_rack_corner` | `(material, section, name_prefix='rack_B', first_origin=None, ..., turn='left', bays=1, ...)` | Continue an existing rack row around an L-corner without overlaps |
| `build_pipe_run` | `(section, material, steps, route_id=None)` | Build a continuous pipe run from cursor steps |
| `configure_load_case` | `(name, internal_pressure_mpa, temperature_celsius, gravity=True, ref_temperature_celsius=20.0, nodal_forces=None)` | Define or update an operational load case (pressure in MPa) |

#### Agentic candidate design sessions

| Tool | Signature | Purpose |
| --- | --- | --- |
| `start_design_task` | `(requirements=None, session_dir=None, max_solver_calls=20, title=None, evaluate_baseline=False)` | Freeze engineering requirements in an isolated append-only session archive and write `.tuba/active_design_session.json` for live Studio streaming |
| `evaluate_candidate` | `(candidate_id, intent, model_code=None, parent_id=None, dependencies=None, session_dir=None, write_review=True)` | Evaluate a candidate `model.py` in isolation with cold checks, optional `pandapipes` hydraulics, and real Code_Aster solving (with exact-identity evidence reuse), returning physics diagnosis and steering notes |
| `diagnose_candidate` | `(candidate_id=None, evaluation_id=None, session_dir=None)` | Compute a deterministic physics diagnosis packet (`tuba.search.diagnosis.v1`) attributing failing reactions, thermal growth alignment, stress peaks, hydraulic bottlenecks, and 6-direction corridor headroom |
| `compare_candidates` | `(candidate_a, candidate_b, session_dir=None)` | Compare two candidates across check transitions, objective/metric deltas, and unified `model.py` diff |
| `list_candidates` | `(session_dir=None)` | Inspect the session candidate matrix, remaining Code_Aster budget, promoted candidate, and active engineer steering notes |
| `add_steering_note` | `(message, author='engineer', entity_ref=None, constraint_id=None, candidate_id=None, session_dir=None)` | Record a persistent human-in-the-loop steering note visible to both MCP agents and Studio |
| `promote_candidate` | `(candidate_id, force=False, session_dir=None)` | Promote a feasible candidate's archived `model.py` into the active project folder and reload the MCP session |
| `export_decision_report` | `(output_path=None, session_dir=None)` | Export a self-contained offline Decision Film HTML report with 3D orbit, amber ghost A/B overlay, diagnosis, and unified `model.py` diffs |
