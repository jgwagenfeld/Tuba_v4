# Architecture Refactoring Roadmap

**Date:** 2026-12-12  
**Baseline:** `87ac2a3` (`main`)  
**Status:** Phases 1–5 implemented and verified locally on `main` (see Completed Outcomes below). Subpackage cycles reduced from **26 -> 11** (8 of the remaining 11 are intentional thin `TubaModel` facade delegators); frontend monoliths decomposed (`renderer.js` 3,381 -> 450 LOC across 10 acyclic modules, `styles.css` 5,558 -> 612 LOC across 6 surface stylesheets, `app.js` 6,965 -> 1,486 LOC across 9 controllers); flat typed-array rendering fast paths and `SCENE_SCHEMA_V1` Draft 2020-12 contract landed; CI `quality-gates` job added.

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
- **Subpackage cycles in `tuba/`:** **26 -> 11** (ratcheted in `tests/test_architecture_boundaries.py`).
- **Frontend monoliths:**
  - `viewer/src/renderer.js`: **3,381 -> 450 LOC** (+ 10 acyclic submodules under `viewer/src/renderer/`).
  - `viewer/src/styles.css`: **5,558 -> 612 LOC** (+ 5 surface stylesheets under `viewer/src/styles/`; landing CSS chunk **8.57 kB / 2.24 kB gzip**; `three` isolated into a dedicated vendor chunk).
  - `viewer/src/app.js`: **6,965 -> 1,486 LOC** (+ 9 feature controllers under `viewer/src/app/`; brittle `node:vm`/`new Function` tests migrated to direct ES module imports).
- **Wire / schema & CI enforcement:** Flat typed-array mesh/subpoint rendering paths, deduplicated `validateSceneBudget` walks, Draft 2020-12 `SCENE_SCHEMA_V1` contract in `tuba/visualization/schema.py`, and dedicated CI `quality-gates` job.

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
- **5A (Typed-array rendering & budget dedup):** Eliminated `.flat()` / `.flatMap()` / per-vertex `THREE.Color` & `THREE.Vector3` allocations in `createMesh`, `createTuyauSubpointGlyphs`, and `splitSurfaceCreases`; added native `Float32Array`/`Float64Array`/`Uint32Array` fast paths across `bounds.js`, `surfaceGeometry.js`, `materialsShaders.js`, `deformationMorph.js`, `geometryBuilders.js`, and `sceneBudget.js`; deduplicated redundant full `validateSceneBudget` walks in `createThreeSceneGraph` (via O(1) `validateSceneCounts`) and `loadSceneBundleFromUrl`; verified by `viewer/test/typed-array-rendering.test.js`.
- **5B (`visualization.scene.v1` JSON Schema):** Replaced the stub in `tuba/visualization/schema.py` with a complete Draft 2020-12 `SCENE_SCHEMA_V1` and `validate_scene_document()`, wired into `write_scene_bundle()`, and verified against emitted scenes, committed viewer fixtures, and the viewer's `SUPPORTED_RENDER_FORMATS` contract in `tests/test_visualization_scene_schema.py`.
- **5C (CI quality gates):** Extended `tests/test_architecture_boundaries.py` with acyclic/layered JS import checks for `viewer/src/renderer/` & `viewer/src/app/` plus a landing-CSS line ratchet, resolved all `F821`/`F811` lint issues across `tuba/` and unused imports in refactored modules, and added a fast `quality-gates` job to `.github/workflows/ci.yml`.

---

## Optional Future Follow-Ups (Deferred by Design)

The following larger, lower-urgency cleanups remain intentionally deferred so they can be scheduled alongside feature work rather than churning stable interfaces unnecessarily:

1. **Binary wire format `visualization.scene.v2` (`geometry/buffers.bin`):** Deduplicate multi-state mesh/field buffers into binary `.bin` slabs with lazy per-field fetching while maintaining full read compatibility with `visualization.scene.v1`.
2. **Backend large-file splits:** Decompose `tuba/studio/server.py` (1,204 LOC) into route/source/job/exchange collaborators and trim `tuba/model.py` (2,135 LOC) by extracting `tuba/model_io.py` JSON codecs.
3. **Packaged `_viewer/` policy:** Decide whether to keep compiled assets tracked in `tuba/visualization/_viewer/` with a strict CI freshness check or build exclusively during release/Pages hooks.
4. **Routing legacy retirement:** Fold `tuba/routing/visualization.py` and `tuba/routing/solver_loop.py` into `tuba/plotting/` and `tuba/search/` once downstream scripts have migrated.
