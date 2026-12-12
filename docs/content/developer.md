# Developer guide

Tuba is split by ownership: model authoring, Code_Aster export/execution/import, solver evidence, reporting, and the two result-display paths. Put changes at the lowest shared boundary that owns the behavior.

Viewer and Pages development uses Node 24 LTS. Install dependencies with
`npm ci` in `viewer/` when they are absent or its lockfile changes; reuse a
compatible installation for worktree checks. CI uses the same Node version.
The self-hosted Code_Aster runner must use Actions Runner
[2.327.1 or later](https://github.com/actions/checkout#checkout-v5) for the
actions' Node 24 runtime.

## Module map

<figure markdown>
  ![Layered Tuba v4 architecture showing downward dependencies from Viewer, Studio, and MCP/CLI through visualization, reporting, process, search, project lifecycle, Code_Aster solver, and core model/analysis layers.](assets/figures/architecture_layers.svg)
  <figcaption>Post-refactoring layered architecture (Phases 1–5): dependencies flow downward, guarded by <code>tests/test_architecture_boundaries.py</code> and <code>SCENE_SCHEMA_V1</code>.</figcaption>
</figure>

| Module | Owns |
| --- | --- |
| `tuba.model`, `tuba.model_io` | Materials, sections, nodes, elements, supports, loads, operations, and downward-only JSON codecs |
| `tuba.builder` | Cursor-based pipe authoring through `model.pipe(...)` |
| `tuba.assemblies` | Reusable construction assemblies (`RackRow`, `RackCorner`, `RackBay`, `assemble`) and unit linting |
| `tuba.sections` | Rolled I-beam catalog (`SectionCatalog`) and geometric section properties (`properties_for_section`) |
| `tuba.sampling` | Operation fields sampled from CFD point clouds, Python functions and route tables |
| `tuba.validation`, `tuba.verify`, `tuba.script_lint` | Pre-export model invariants, combined cold-model verification gate, and authored script lint |
| `tuba.schema` | Model and patch JSON schemas (`MODEL_SCHEMA_V4`, `PATCH_SCHEMA_V1`) |
| `tuba.meshing` | Native pipe-volume meshing, STEP component Gmsh meshing, sizing policy, and mesh quality |
| `tuba.routing` | Requests, grid search, expansion candidates, solver-loop review, reports |
| `tuba.search` | Retained proposals, bounded campaigns, native solver evaluations, decisions, replay and film |
| `tuba.process` | Typed process graphs, route binding, pandapipes/OpenModelica adapters, verified load mapping and P&ID |
| `tuba.project`, `tuba.study_review`, `tuba.studio`, `tuba.mcp` | Shared authored project loading, verification, evidence, Studio server (`server.py`, `ifc_exchange.py`, `process_runner.py`, `review_pipeline.py`), and MCP adapter |
| `tuba.skills` | Packaged coding-agent skills (`tuba-modeling`, `tuba-structural-frames`) and `tuba-skill` installer |
| `tuba.solver.aster` | Code_Aster study export, external execution, and result parsing |
| `tuba.solver.aster_mesh` | `study.mail` mesh generation and mesh provenance |
| `tuba.solver.aster_comm` | `study.comm` command generation |
| `tuba.analysis` | Studies, analysis meshes, result states, attestation, derived evaluators (`derived.py`), RMED and artifact import |
| `tuba.reporting` | Renderer-independent engineering review records, tables, study cards, and isometry SVG/HTML export |
| `tuba.plotting` | PyVista quick-look, route previews (`routes.py`), and PLY/glTF/Blender export |
| `tuba.visualization` | Draft 2020-12 scene JSON Schema (`schema.py`), binary buffer packer (`buffers.py` -> `geometry/buffers.bin`), scene contract builders, bundle writer, and packaged viewer launcher |
| `viewer/` | Modular Three.js review renderer (`src/renderer/`), UI controllers (`src/app/`), zero-copy binary buffer hydrator (`src/binaryBuffers.js`), surface CSS (`src/styles/`), and browser Python preview |
| `tuba.clash`, `tuba.rules` | Geometric clash and rule checks |
| `tuba.quantities`, `tuba.load_path` | Quantity takeoff and load-path analysis |
| `tuba.external` | IFC4 export/import and BOM boundaries |

The dependency direction is:

```text
tuba.builder -> tuba.model -> tuba.solver.aster -> tuba.analysis
     routing -> adapter ----^                         |-> tuba.plotting
                                                       -> tuba.reporting
                                                       -> tuba.visualization -> viewer/
```

Routing proposes geometry; `tuba.routing.adapter` owns explicit model mutation. Solver output enters review only through artifact parsing and `ResultState` creation.

## Viewer module layout

The browser application under `viewer/src/` is split into acyclic layers
enforced by `tests/test_architecture_boundaries.py`:

- **`viewer/src/renderer.js` + `viewer/src/renderer/`** (10 acyclic submodules): bounds, camera, deformation morphing, geometry builders, materials/shaders, picking/highlight, scene graph cache, support glyphs, value labels, and clipping/visibility. Mesh and TUYAU sub-point builders use flat `Float32Array` / `Uint32Array` typed-array fast paths.
- **`viewer/src/app.js` + `viewer/src/app/`** (9 feature controllers): `uiPrimitives`, `statusAndHeader`, `displayPaletteController`, `resultsPanelController`, `inspectorPanel`, `objectsAndIssues`, `studioCodeController`, `processController`, and `searchReplayController`.
- **`viewer/src/styles.css` + `viewer/src/styles/`** (6 surface stylesheets): landing/tokens entry plus `app-shell.css`, `review-rail.css`, `studio-code.css`, `dialogs.css`, and `process-search.css`. Vite isolates `three` into its own vendor chunk.
- **Scene wire contract & binary buffers:** `write_scene_bundle()` validates emitted scenes against Draft 2020-12 `SCENE_SCHEMA_V1` in `tuba/visualization/schema.py`, checked against viewer render formats by `tests/test_visualization_scene_schema.py`. With `binary_buffers=True`, `tuba/visualization/buffers.py` packs dense numeric arrays into an 8-byte-aligned little-endian `geometry/buffers.bin` slab with SHA-256 deduplication and `buffer_views` descriptors; `viewer/src/binaryBuffers.js` hydrates `{"$buffer_view": "..."}` references directly into zero-copy TypedArray views under `SCENE_LIMITS` (tested by `tests/test_visualization_binary_buffers.py` and `viewer/test/binary-buffers.test.js`).

## Browser geometry preview

`viewer/src/browserPreview.js` reuses its Pyodide worker after successful runs.
Stopping a run or a worker failure terminates it; the next update creates one.
`browserPython.worker.js` executes the authored `model.py` through the real Tuba
Python APIs and returns a geometry-only scene to the existing renderer.
Each run reloads Tuba/project modules and uses a temporary working directory,
while retaining the interpreter and downloaded packages.
`scripts/build_browser_runtime.py` packages the Python sources as
`tuba-browser.zip`; the Vite build emits it alongside the viewer. Rebuild the
viewer after changing Python code used by the browser.

The worker cannot run Code_Aster or native Gmsh/IFC tools. Published results stay
with their original model; they must never be attached to an edited preview.
See [Setup](setup.md#try-a-model-in-the-browser) for user-facing behavior.

## Change ownership

| Stage | Owns |
| --- | --- |
| Authoring | Builder methods, route requests, operations, validation |
| Evidence | Solver runtime, raw artifacts, parsers, identity, hashes, provenance |
| Review | Reporting, plotting, web scenes, viewer metadata |

Do not let a review component infer evidence that the solver/artifact boundary did not supply.

## Core records and invariants

| Record | Important contract |
| --- | --- |
| `Material` | Elastic, density, thermal-expansion, and optional allowable-stress data |
| `PipeSection` | `OD > 0`, `WT > 0`, and `2 * WT < OD` |
| `Node` | Finite global 3-vector; nearby points can be deduplicated |
| `Element` | Existing node, section, and material references; non-zero length |
| `BendGeometry` | True arc metadata retained separately from the FE chord |
| `Operation` / `LoadCase` | Operation compiles to the case consumed by the writer |
| `AnalysisRun` / `ResultState` / `FEAResults` | One provenance-bearing run; persistent authority in result state and transient numerical access in FEA results |

Model JSON must round-trip through `model.to_dict()` / `Model.from_dict(...)` and `MODEL_SCHEMA_V4`. Incremental edits use `ModelPatch` and `ModelTransaction` so reviewed changes can be applied atomically.

## Solver file map

| File | Meaning | Completed result? |
| --- | --- | --- |
| `study.mail` | Code_Aster mesh input | No |
| `study.comm` | Code_Aster model, load, solve, and table commands | No |
| `study.export` | Runner handoff | No |
| `study_manifest.json` | Study metadata and generated-file inventory | No |
| `study_tuba_fem.json` | Solver-label and mesh-reference mapping | No |
| `study_depl.csv` | Solver displacement table | Yes, when produced by Code_Aster |
| `study_effo.csv` | Solver internal-force table | Yes, when produced by Code_Aster |
| `study_reac.csv` | Solver reaction table | Yes, when produced by Code_Aster |
| `study_sieq.csv` | Solver equivalent-stress table | Yes, when produced by Code_Aster |
| `study.rmed` | MED result artifact | Yes, when produced by Code_Aster |
| `study_execution.json` | Attested solver identity, solve timestamp, and exact artifact hashes | Evidence record, not a result table |

Export-only files are useful development and diagnostic surfaces. They are not a completed engineering evaluation.

## Extension seams

| Change | Start here | Required sibling work |
| --- | --- | --- |
| Builder command | `tuba.builder.PipingBuilder` | Create model records through public methods and preserve route/station metadata |
| Section type | `tuba.model` | Geometry profile, schema/round-trip, Code_Aster mapping, validation, and `scripts/docs/generate_section_drawings.py` |
| Solver execution behavior | `tuba.solver.aster`, `tuba.solver.code_aster_runtime` | Keep external Code_Aster execution and common artifact parsing |
| Result quantity | Artifact parser / `ResultState` | Reporting tables, scene fields, validation, and both consumers where applicable |
| Scene feature | `tuba.visualization` | Preserve the versioned JSON contract and viewer compatibility |

Do not introduce a third visualization stack. `tuba.plotting` remains the PyVista quick-look/export path; `tuba.visualization` plus `viewer/` remains the reviewable web-scene path.

## How to extend autorouting

Keep search, scoring, review, and model mutation separate.

| Change | Owner | Verification |
| --- | --- | --- |
| Request field | `tuba.routing.types` | Serialization and type tests |
| Obstacle behavior | `tuba.routing.grid` | Occupancy and route tests |
| Cost term | `tuba.routing.cost_model` | Term calculation and selected-candidate ordering |
| Loop family | `tuba.routing.expansion`, `tuba.routing.hybrid` | Geometry and envelope tests |
| Solver acceptance gate | `tuba.routing.solver_loop` | Deterministic unit fixture plus real Code_Aster integration when solver evidence is required |
| Review output | `tuba.routing.report`, `tuba.visualization` | Markdown/JSON and scene-contract tests |

## Test commands

Run the smallest focused test first, then the affected suite:

```bash
uv run python -m pytest tests/test_tuba_core.py -q
uv run python -m pytest tests/test_architecture_boundaries.py tests/test_visualization_scene_schema.py tests/test_visualization_binary_buffers.py -q
uv run python -m pytest tests/test_code_aster_docs.py tests/test_static_site_docs.py tests/test_current_api_docs.py -q
uv run --group docs zensical build --clean --strict
```

CI enforces the architecture boundary ratchets (backend subpackage cycles
ratcheted `26 -> 9`, acyclic viewer renderer/app imports, landing-CSS size
budget), scene schema and binary buffer compliance, and lint checks in its
`quality-gates` job.

Re-run `tests/test_current_api_docs.py` after the build to check the generated
API signatures. Docs-only changes need the strict documentation build and
affected documentation checks; they do not require a gallery rebuild or fresh
solver evidence. The site is generated from `docs/content/`, with navigation
in `zensical.toml`; keep its introduction and featured examples aligned with
the README. Keep build output under the ignored `.build/` directory.

Viewer changes require the viewer suite and browser-visible checks:

```bash
npm --prefix viewer test
npm --prefix viewer run build
```

Opt in to a real solver run when the change depends on Code_Aster execution:

```powershell
$env:TUBA_RUN_CODE_ASTER_INTEGRATION = "1"
uv run python -m unittest tests.test_code_aster_real_smoke -v
```

The self-hosted `code-aster-integration` jobs run on trusted pushes to `main`
and beta release dispatches, never on pull requests. They run the real solver
smoke and reference cases, refresh every gallery in
`scripts/official_gallery.py` that declares a refresh producer
through `scripts/refresh_code_aster_gallery.py --all`, then pass the fresh
artifacts through the strict Pages assembler. A failed solve, attestation,
bundle profile, or Pages build blocks the gate and beta release.

Unit fixtures may remain portable. Integration claims require the real backend.

## Documentation figures

Figure generators use live Tuba objects but do not run the solver. `generate_figures.py` writes each figure as a scene bundle and photographs it in the viewer with the gallery's headless browser, so it needs Node, the viewer's npm dependencies and the Playwright browser. Name figures to shoot only those:

```bash
uv run python scripts/docs/generate_figures.py [figure ...]
uv run python scripts/docs/generate_section_drawings.py
uv run python scripts/docs/generate_diagrams.py
```

Gallery thumbnails are regenerated by each Pages build from committed Code_Aster artifacts. The README and home page use a separately captured `code_aster_review.png`: refresh it from the current viewer's Pipe bends review when the interface changes. The manual's geometry figures, section plates, native isometry/P&ID SVGs, and architecture diagrams are generated by the commands above; no figure synthesizes solver results.

## Contributing

Read [CONTRIBUTING.md](https://github.com/jgwagenfeld/Tuba_v4/blob/main/CONTRIBUTING.md) before changing public behavior. It defines what counts as Code_Aster-backed evidence, how export-only examples are labelled, and which visualization paths are supported.

Changes that display stress, displacement, reaction, compliance, or operating-state output must use real Code_Aster-backed artifacts or stop with a clear runtime requirement.
