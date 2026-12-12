# Architecture Refactoring Roadmap

**Date:** 2026-12-12  
**Baseline:** `87ac2a3` (`main`)  
**Status:** Phase 1 (1A–1C), Phase 2 package extraction (`tuba/studio/` + `tuba/project/mesh_artifacts.py`), and Phase 3 core DAG decoupling & shared evaluators implemented and verified locally; subpackage cycles reduced from **26 -> 11** (8 of the remaining 11 are intentional thin `TubaModel` facade delegators). Phase 4 (frontend monolith decomposition) and Phase 5 (scene wire format v2 + CI quality gates) remain next.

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

Baseline telemetry (`87ac2a3`):
- **26** bidirectional subpackage cycles in `tuba/` (many papered over with deferred imports; `tuba/visualization/preview/server.py` alone has 63 deferred imports across 32 modules).
- **Monolithic hubs:** `viewer/src/app.js` (6,961 LOC), `viewer/src/styles.css` (5,559 LOC), `viewer/src/renderer.js` (3,339 LOC), `tuba/model.py` (2,135 LOC), `tuba/visualization/builders/_results.py` (1,725 LOC), `tuba/mcp/server.py` (1,346 LOC), `tuba/visualization/preview/server.py` (1,204 LOC).
- **Engineering & gate drift** across Studio, MCP, Visualization, and Reporting (3D volume reactions, stress/internal-force tables, process-network gating, mixed/STEP port tolerances).

---

## Phase 1 — Immediate Safety, Correctness, Performance & Guardrails

**Goal:** Eliminate verified bugs, concurrency/transport hazards, packaging traps, and lock in automated boundary guardrails before structural moves begin.

### 1A. Packaging, Schema, Hygiene & Boundary Guardrails
- Replace the fragile HTML-comment smoke check (`"Tuba Viewer"`) in `scripts/verify_release_wheel.py:166` with a real structural HTML contract check (`data-app-header` and `<title>Tuba`).
- Add missing `"operation"` to `PATCH_SCHEMA_V1.$defs.entityRef.properties.kind.enum` in `tuba/schema.py`.
- Strip UTF-8 BOMs from `tuba/process/__init__.py` and `tuba/process/structural.py`; remove untracked empty directories `tuba/compliance/` and `tuba/optimization/`.
- Introduce shared `tuba/_io.py` (`atomic_write_text`, `atomic_json`) replacing duplicated atomic writers in `tuba/search/artifacts.py`, `tuba/visualization/preview/mesh.py`, `tuba/visualization/web_export.py`, and `tuba/reporting/export.py` (immediately breaking the `visualization <-> search` cycle).
- Add `tests/test_architecture_boundaries.py`: ratcheted subpackage cycle check, zero-BOM check, and forbidden upward-import assertions.

### 1B. Runtime Concurrency, Transport & MCP Hardening
- **Evidence cache thread safety:** Guard `_ATTESTATION_CACHE` in `tuba/project/evidence.py` with a `threading.Lock`.
- **WebSocket & HTTP transport safety:** Cap client WebSocket frame size in `tuba/visualization/preview/transport.py:_handle_websocket` (reject oversized frames cleanly); add optional gzip compression (`Accept-Encoding: gzip`) for JSON/JS/CSS/SVG responses in `transport.py` and `tuba/visualization/viewer.py`.
- **Studio bundle swap & solve claim TOCTOU:** Fix `_swap_bundle` fallback in `tuba/visualization/preview/server.py` so failed renames never merge stale files into `target`; close the `start_solve` TOCTOU window by holding/passing the project solve claim synchronously before returning `202`.
- **MCP concurrency & gate parity (`tuba/mcp/server.py`):** Protect session globals with an `RLock`, offload synchronous tools via `asyncio.to_thread` so long solves/meshes do not stall MCP pings/cancellation, align `verify_model` script-style reporting with `verify_project`, and respect process-coupled namespaces in `solve_model`/`generate_mesh`/`run_mesh_convergence`.

### 1C. Renderer & SceneLoader Performance/Resource Fixes
- Guard `applySectionBoxClipping` in `viewer/src/renderer.js` so `material.needsUpdate = true` only triggers when clipping planes actually change.
- Dispose temporary base renderables after harvesting morph targets in `createRenderableForAsset` (`viewer/src/renderer.js`).
- Add a clean `dispose()` lifecycle method on `createThreeCanvasRenderer` (disposing WebGLRenderer, OrbitControls, ResizeObserver, EffectComposer/OutlinePasses, TransparencyRenderer targets, and deformation overlay).
- Index geometry assets by `object_id` in `viewer/src/sceneLoader.js` so `objectIntersectsSectionBox` runs in `O(1)` per object rather than `O(O × A)`.

**Phase 1 Exit Criteria:** All Python unit tests for modified subsystems pass, `tests/test_architecture_boundaries.py` passes, and all `viewer` Node tests pass (`npm test`).

---

## Phase 2 — Extract `tuba/studio/` & Invert Mesh Worker Ownership

**Goal:** Align code structure with `docs/content/architecture/index.md`, collapse 5 inter-package cycles (`visualization <-> project/process/search/external/analysis`), and unify Studio vs. headless mesh execution.

- Create `tuba/studio/` package consolidating:
  - `tuba/cli_studio.py` -> `tuba/studio/cli.py`
  - `tuba/studio_launcher.py` -> `tuba/studio/launcher.py`
  - `tuba/local_auth.py` -> `tuba/studio/auth.py`
  - `tuba/project/session.py` -> `tuba/studio/session.py`
  - `tuba/visualization/preview/{server,transport,geometry}.py` -> `tuba/studio/{server,transport,geometry}.py`
  - Keep thin compatibility shims on old module paths for one transition window if external scripts/tests import them, then migrate callers and retire shims.
- Move worker & artifact verification primitives (`launch_mesh_worker`, `validate_artifact`, `read_native_line_mail`, `mesh_inputs`, `mesh_worker.py`) into `tuba/project/mesh_worker.py` + `tuba/project/mesh.py`, unifying `MeshJobManager` and `run_project_mesh` and removing upward imports from `project/` and `analysis/` into `visualization/`.
- Break `ProjectStudioServer` (1,204 LOC) into cohesive collaborators: `StudioSourceController`, `StudioJobCoordinator`, `StudioExchangeController`, and explicit route registration in `transport.py`.
- Ratchet `tests/test_architecture_boundaries.py` to forbid any `visualization -> project/process/search/external` or `project/analysis -> visualization` imports.

---

## Phase 3 — Backend Core DAG, Model Split & Unified Engineering Evaluators

**Goal:** Eliminate the remaining backend cycles (`analysis <-> solver`, `solver <-> project`, `meshing/geometry <-> solver`, `process <-> search`) and guarantee identical engineering numbers across Visualization and Reporting.

### 3A. Break `analysis <-> solver` & `meshing/geometry <-> solver`
- Move `NodeResult`, `ElementResult`, `ContactResult`, `FEAResults` from `tuba/solver/base.py` into `tuba/analysis/` (leaving plotting hooks decoupled from solver internals and breaking `plotting <-> solver`).
- Move pure attestation/trust validation (`execution_trust`, `validate_code_aster_execution_attestation_payload`, `load_code_aster_execution_attestation`) and `compiler_id_for` into `tuba/analysis/attestation.py`.
- Move `tuba/analysis/code_aster_artifacts.py` and `code_aster_notebook.py` into `tuba/solver/` (or a thin import facade), leaving `tuba/analysis/` with zero `tuba.solver` imports.
- Move `exported_study_matches` alongside attestation validation and align its trust check with ADR 0005 (`evidence_verdict`), breaking `solver <-> project`.
- Extract shared 3D bend kinematics to `tuba/geometry/bends.py` (removing `meshing/policy.py -> solver/aster_mesh.py` and `external/ifc_pipes.py -> solver/aster.py`).
- Move `tuba/geometry/_native_worker.py` to a neutral registry-based sandbox runner `tuba/_worker.py`.
- Move `tuba/process/workflow.py` into `tuba/search/process.py` (breaking `process <-> search`) and promote `build_result_fields` / process scene attachment into `tuba/visualization/builders/_process.py` (breaking `process <-> visualization`).

### 3B. Unify Derived Engineering Quantities & Mixed/STEP Validation
- Consolidate shared derived evaluators in `tuba/analysis/` (mirroring `contact_findings.py`):
  - 3D volume terminal reaction integration (`FORC_NODA` -> per-anchor resultant `(F, M)`) shared by `visualization/builders/_results.py` and `reporting/tables.py`.
  - Allowable-stress interpolation & user-reference-ratio evaluation shared by visualization and reporting.
  - Unified FE stress summaries (pipe, beam `SIPO_ELNO`, shell, volume) and consistent `EFGE_ELNO` naming/aggregation.
  - Single lineage/trust validator and metadata compactor shared by `visualization/builders/_core.py` and `reporting/builder.py`.
- Unify the 4-way duplicated mixed/STEP port validation (with one explicit tolerance contract) into `tuba/validation.py` / `tuba/verify.py`, centralize 3-way study dispatch (`resolve_study_kind`), and split shared MED/3D `.comm` emission out of `aster_volume.py` / `mixed_study.py`.
- Retire or fold `tuba/routing/visualization.py` (3rd PyVista renderer) and `tuba/routing/solver_loop.py` (unverified solver bypass) into `tuba/plotting/` and `tuba/search/`.
- Trim `tuba/model.py` (2,135 LOC): move JSON `to_dict`/`from_dict` into `tuba/model_io.py` with polymorphic section codecs, consolidate `load_cases` into `operations` per ADR 0001, and split `tuba/project/study.py`.

---

## Phase 4 — Frontend Modularization (`renderer.js`, `app.js`, `styles.css`)

**Goal:** Eliminate the 3 frontend monoliths without introducing TypeScript or heavy framework dependencies, keeping `viewer/` fast, testable, and zero-bloat.

- **Decompose `viewer/src/renderer.js` (3,339 LOC)** into 7 cohesive modules under `viewer/src/renderer/`:
  `camera.js`, `sceneGraphCache.js`, `visibilityClipping.js`, `pickingHighlight.js`, `materialsShaders.js`, `deformationMorph.js`, `valueLabels.js`, and `geometryBuilders/`.
- **Decompose `viewer/src/app.js` (6,961 LOC):**
  - Introduce explicit `createViewerApp(root, config)` bootstrap (no import-time DOM side effects) and a unified reactive store wrapping `viewerState` + `uiSessionState` with slice subscriptions so state updates only re-render affected panels.
  - Extract feature controllers: `studioSession.js`, `codePaneController.js`, `processController.js`, `searchReplayController.js`, `reviewPanelsController.js`, `inspectorController.js`, `viewportController.js`.
  - Migrate the 14 raw-text regex / `node:vm` tests in `viewer/test/` to direct behavioral imports of those controllers.
- **Split CSS & Vite chunks:**
  - Split `viewer/src/styles.css` (5,559 LOC) into `tokens.css` + `gallery.css` (loaded by `main.js`) and `shell.css` / `code-pane.css` / `review-panels.css` / `dialogs.css` / `search-film.css` (loaded with `app.js`).
  - Configure Vite manual chunks (`three` vendor chunk + dynamic imports for P&ID, Search Replay/Film, Exchange, and Geometry Import dialogs) to bring the main entry chunk well below 500 KB.

---

## Phase 5 — Scene Wire Format v2, Packaging & CI Quality Gates

**Goal:** Cut cold scene load time and memory footprint dramatically, formalize the Python↔JS schema boundary, and prevent future drift in CI.

- **Flat typed-array consumption in `viewer/`:** Teach `renderer.js` to accept flat `Float32Array`/`Uint32Array` directly from `geometryTransfer.js` without re-inflating millions of nested JS `[x, y, z]` arrays on the main thread; deduplicate `validateSceneBudget` walks (5 -> 1–2 per load).
- **Scene Contract v2 (`visualization.scene.v2`):**
  - Publish a real Draft 2020-12 JSON Schema in `tuba/visualization/schema.py` validated in Python and tested against JS fixtures.
  - Deduplicate shared mesh/topology/field arrays in Python builders into a binary buffer (`geometry/buffers.bin` + bufferViews) with lazy per-state/per-field payload fetching while preserving read compatibility for `visualization.scene.v1` bundles.
- **Packaging & CI discipline:**
  - Resolve `tuba/visualization/_viewer/` staleness policy (either remove compiled artifacts from Git and build in dev/release/Pages hooks, or enforce an exact source-hash freshness gate in `.github/workflows/ci.yml`).
  - Add `ruff check` (Python), `oxlint` / `eslint` (JS), and `tests/test_architecture_boundaries.py` to `.github/workflows/ci.yml`.
