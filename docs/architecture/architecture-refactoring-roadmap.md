# Architecture Refactoring Roadmap

**Date:** 2026-12-12  
**Baseline:** `87ac2a3` (`main`)  
**Status:** Phases 1–5 + Follow-Up Tracks 1–3 implemented and verified locally on `main` (see Completed Outcomes below). Subpackage cycles reduced from **26 -> 9** (8 of the remaining 9 are intentional thin `TubaModel` facade delegators; the single remaining non-`TubaModel` pair `analysis <-> solver` is strictly constrained to the 3 public notebook/example Code_Aster orchestrator entry points); backend monoliths decomposed (`studio/server.py` 1,262 -> 681 LOC, `model.py` JSON codecs extracted to downward-only `tuba/model_io.py`); frontend monoliths decomposed (`renderer.js` 3,381 -> 450 LOC across 10 acyclic modules, `styles.css` 5,558 -> 612 LOC across 6 surface stylesheets, `app.js` 6,965 -> 1,486 LOC across 9 controllers); binary scene buffers (`geometry/buffers.bin` + `buffer_views`), flat typed-array rendering fast paths, `SCENE_SCHEMA_V1` Draft 2020-12 contract, and CI `quality-gates` landed.

## Purpose & Constraints

This roadmap turns the cross-stack architecture review of Tuba v4 into staged, independently verifiable refactoring phases. Every phase preserves Tuba's core contracts:

- **Core workflow (`AGENTS.md`, ADR 0001–0002):** Authored Python `model.py` -> verified Code_Aster evaluation -> provenance-attested result review. Never weaken attestation, trust labels, or the Code_Aster boundary.
- **Project-folder collaboration (ADR 0003):** Studio and MCP continue to interoperate through the project folder on disk; authored scripts are never rewritten.
- **Closed vocabulary & single gate (ADR 0004–0005):** `verify_model` and `evidence_verdict` remain the authoritative verification and freshness gates, with no hidden bypasses.
- **Two visualization surfaces (`AGENTS.md`, ADR 0002, ADR 0006):** `tuba/plotting/` (PyVista quick-look/export) and `tuba/visualization/` + `viewer/` (shareable review scene) remain the only two visualization paths.
- **Incremental, local verification:** Each phase lands as small, tested local commits with explicit verification gates and zero remote pushes unless requested.

## Target Layered Architecture

```mermaid
flowchart TD
    Core["Model & Geometry Core<br/>tuba.model, tuba.geometry, tuba.sections, tuba.refs"]
    Analysis["Analysis Domain & Derived Findings<br/>tuba.analysis (pure records, provenance, attestation, findings)"]
    Meshing["Meshing & External CAD<br/>tuba.meshing, tuba.external, tuba._worker"]
    Solver["Code_Aster Compiler, Runner & Importer<br/>tuba.solver"]
    Project["Project Lifecycle & Gates<br/>tuba.project (session, source, claim, evidence, study, solve, mesh)"]
    Outputs["Review Outputs & Extensions<br/>tuba.reporting | tuba.visualization | tuba.plotting | tuba.process | tuba.search | tuba.routing"]
    Surfaces["Application Surfaces<br/>tuba.studio | tuba.mcp | viewer/"]

    Surfaces --> Outputs
    Surfaces --> Project
    Outputs --> Project
    Outputs --> Analysis
    Project --> Solver
    Project --> Analysis
    Solver --> Meshing
    Solver --> Analysis
    Meshing --> Core
    Analysis --> Core
```

Baseline telemetry (`87ac2a3`) -> Post-refactoring state:
- **Subpackage cycles in `tuba/`:** **26 -> 9** (ratcheted in `tests/test_architecture_boundaries.py`).
- **Backend monoliths:**
  - `tuba/studio/server.py`: **1,262 -> 681 LOC** (+ cohesive `ifc_exchange.py`, `process_runner.py`, and `review_pipeline.py` collaborators under `tuba/studio/`).
  - `tuba/model.py`: **2,135 -> 1,861 LOC** (JSON codecs extracted to strictly downward-only `tuba/model_io.py`).
- **Frontend monoliths:**
  - `viewer/src/renderer.js`: **3,381 -> 450 LOC** (+ 10 acyclic submodules under `viewer/src/renderer/`).
  - `viewer/src/styles.css`: **5,558 -> 612 LOC** (+ 5 surface stylesheets under `viewer/src/styles/`; landing CSS chunk **8.57 kB / 2.24 kB gzip**; `three` isolated into a dedicated vendor chunk).
  - `viewer/src/app.js`: **6,965 -> 1,486 LOC** (+ 9 feature controllers under `viewer/src/app/`; brittle `node:vm`/`new Function` tests migrated to direct ES module imports).
- **Wire / schema & CI enforcement:** Binary scene buffers (`geometry/buffers.bin` + `buffer_views` with SHA-256 deduplication and zero-copy viewer TypedArray hydration), flat typed-array mesh/subpoint rendering paths, deduplicated `validateSceneBudget` walks, Draft 2020-12 `SCENE_SCHEMA_V1` contract in `tuba/visualization/schema.py`, and dedicated CI `quality-gates` job.

---

## Completed Phases

### Phase 1 — Immediate Safety, Correctness, Performance & Guardrails (Done)
- **1A (`2c45cbe`):** Introduced `tuba/_io.py` (`atomic_write_text`, `atomic_json`), fixed `PATCH_SCHEMA_V1` `"operation"` enum, stripped UTF-8 BOMs, replaced fragile wheel smoke check, added ratcheted `tests/test_architecture_boundaries.py`.
- **1B (`365a213`):** Closed Studio solve-claim TOCTOU via `claim_held_by`, guarded `_ATTESTATION_CACHE` with a lock, fixed Windows bundle swap fallback, capped Studio WebSocket frame sizes (64 KiB) + gzip HTTP compression, added MCP session `RLock` + `asyncio.to_thread` offloading + `tests/test_runtime_hardening.py`.
- **1C (`11311d6`):** Cached clipping-plane shader updates in `applySectionBoxClipping`, added `disposeThreeObject` + `dispose()` lifecycle on `createThreeCanvasRenderer`, added O(1) `geometryAssetByObjectId` index in `sceneLoader.js`.

### Phase 2 — Extract `tuba/studio/` & Invert Mesh Worker Ownership (Done)
- **`731df47`:** Extracted `tuba/studio/` package (`cli.py`, `launcher.py`, `auth.py`, `session.py`, `server.py`, `transport.py`, `geometry.py`, `mesh_jobs.py`), moved mesh artifact & worker primitives into `tuba/project/mesh_artifacts.py` and `tuba/analysis/mesh.py`, collapsing upward imports from `project/` and `analysis/` into `visualization/` (cycles **26 -> 21**).

### Phase 3 — Backend Core DAG & Unified Engineering Evaluators (Done)
- **3A (`36c6cf7`, `9a4db63`, `9a4826e`):** Extracted zero-dependency leaf utilities (`tuba/_gmsh.py`, `tuba/_worker.py`, `tuba/script_lint.py`, `tuba/canonical.py`), shared 3D bend kinematics (`tuba/geometry/bends.py`), domain records (`tuba/analysis/fea_results.py`, `tuba/analysis/attestation.py`, `tuba/analysis/provenance.py`), `tuba/search/process.py`, `tuba/studio/process.py`, and `tuba/study_review.py` (cycles **21 -> 11**).
- **3B (`6c93843`, `c2df156`):** Consolidated shared derived engineering evaluators in `tuba/analysis/derived.py` (unified anchored-terminal 3D volume reactions and allowable-stress/reference ratios across visualization and reporting + `tests/test_derived_evaluators.py`), unified study dispatch (`resolve_study_kind`, `MIXED_STUDY_ROLES`, `has_mixed_regions`), STEP asset verification (`verify_step_asset_source`), and `SceneContribution` annotations.

### Phase 4 — Frontend Modularization (Done)
- **4A (`1f5da59`):** Fixed recursive `viewerIdentity()` hashing in `viewer/vite.config.js` and decomposed `viewer/src/renderer.js` (3,381 -> 450 LOC public facade) into 10 acyclic submodules under `viewer/src/renderer/`.
- **4B (`f44dba8`):** Split `viewer/src/styles.css` (5,558 -> 612 LOC landing/tokens entry + 5 cascade-preserving surface stylesheets under `viewer/src/styles/`) and isolated `three` into its own Vite vendor chunk (`manualChunks`).
- **4C (`fe10afa`):** Decomposed `viewer/src/app.js` (6,965 -> 1,486 LOC shell) into 9 feature controllers under `viewer/src/app/` (`uiPrimitives`, `searchReplayController`, `processController`, `inspectorPanel`, `objectsAndIssues`, `resultsPanelController`, `displayPaletteController`, `statusAndHeader`, `studioCodeController`) and migrated raw-text `node:vm`/`new Function` tests to direct ES module imports.

### Phase 5 — Flat Typed-Array Fast Path, Scene Schema & CI Quality Gates (Done)
- **5A (`2368e0a`):** Eliminated `.flat()` / `.flatMap()` / per-vertex `THREE.Color` & `THREE.Vector3` allocations in `createMesh`, `createTuyauSubpointGlyphs`, and `splitSurfaceCreases`; added native `Float32Array`/`Float64Array`/`Uint32Array` fast paths across `bounds.js`, `surfaceGeometry.js`, `materialsShaders.js`, `deformationMorph.js`, `geometryBuilders.js`, and `sceneBudget.js`; deduplicated redundant full `validateSceneBudget` walks in `createThreeSceneGraph` (via O(1) `validateSceneCounts`) and `loadSceneBundleFromUrl`; verified by `viewer/test/typed-array-rendering.test.js`.
- **5B (`2368e0a`):** Replaced the stub in `tuba/visualization/schema.py` with a complete Draft 2020-12 `SCENE_SCHEMA_V1` and `validate_scene_document()`, wired into `write_scene_bundle()`, and verified against emitted scenes, committed viewer fixtures, and the viewer's `SUPPORTED_RENDER_FORMATS` contract in `tests/test_visualization_scene_schema.py`.
- **5C (`2368e0a`, `00ac4f0`):** Extended `tests/test_architecture_boundaries.py` with acyclic/layered JS import checks for `viewer/src/renderer/` & `viewer/src/app/` plus a landing-CSS line ratchet, resolved all `F821`/`F811` lint issues across `tuba/`, added a fast `quality-gates` job to `.github/workflows/ci.yml`, and rebuilt/verified `tuba/visualization/_viewer/` + Playwright E2E + wheel/package-release checks.

### Follow-Up Tracks — Suite Stabilization, Binary Scene Buffers & Backend Splits (Done)
- **Track 1 (`8ebc546`):** Resolved all 7 pre-existing Python test failures (`tuba/studio/mesh_jobs.py` fallback, `examples/imported-geometry-studio` study cards, hardened Studio verification assertions in `tests/test_studio_project.py`, zero-rehydration STEP payload handoff in `tuba/studio/mesh_worker.py`, post-unit element mutation + interleaved list replay in `tuba/assemblies.py` & `tuba/project/script.py`, and conditional Gmsh `HighOrder` repair for inverted quadratic solids in `tuba/meshing/step_component.py`).
- **Track 2 (`67118cd`):** Added binary scene buffers (`tuba/visualization/buffers.py`, `geometry/buffers.bin` + `buffers`/`buffer_views` in `SCENE_SCHEMA_V1` and `write_scene_bundle(..., binary_buffers=True)`, SHA-256 buffer verification in `scripts/build_pages.py`, and zero-copy TypedArray hydration with full `SCENE_LIMITS` enforcement in `viewer/src/binaryBuffers.js` + `viewer/src/sceneLoader.js`), verified by `tests/test_visualization_binary_buffers.py` and `viewer/test/binary-buffers.test.js`.
- **Track 3 (`0a3092e` + cycle ratchet):** Decomposed `tuba/studio/server.py` (1,262 -> 681 LOC) into `ifc_exchange.py`, `process_runner.py`, and `review_pipeline.py`; extracted JSON codecs from `tuba/model.py` into strictly downward-only `tuba/model_io.py`; exposed PyVista route preview under `tuba/plotting/routes.py`; eliminated `geometry <-> tuba.mixed` and `geometry <-> tuba.physical` bidirectional cycles (ratcheting `KNOWN_BIDIRECTIONAL_CYCLES` from **11 -> 9**).

---

## Remaining Intentional Trade-Offs

1. **Packaged `_viewer/` policy:** Compiled assets remain tracked in `tuba/visualization/_viewer/` with strict freshness and clean-git-index verification in `tests/test_package_release.py`.
2. **Backwards-compatible public entry points:** `tuba/routing/visualization.py` (re-exported via `tuba/plotting/routes.py`), `tuba/routing/solver_loop.py`, and the 3 public `tuba/analysis/` Code_Aster orchestrators (`code_aster_artifacts.py`, `code_aster_notebook.py`, `mesh_convergence.py`) retain their import paths so existing notebooks, examples, and docs remain unbroken while architectural boundary tests prevent any new upward imports.
