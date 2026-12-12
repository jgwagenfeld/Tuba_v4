import "./styles/app-shell.css";
import "./styles/review-rail.css";
import "./styles/studio-code.css";
import "./styles/dialogs.css";
import "./styles/process-search.css";
import { filmPresentation, conciseFilmCaption } from './searchFilmPresentation.js';
import { previewProtocols } from "./localAuth.js";
import { loadSearchReplay } from "./searchReplay.js";
import { hydraulicSolverLabel, safeReplayUrl } from './searchReplay.js';
import { planSearchFilm } from './searchFilm.js';
import { readBoundedJson } from './sceneBudget.js';
import { initSearchReplay } from "./searchReplayPanel.js";
import { processSchematicModel, processSchematicSvg, processComponentDetails, processFailureReason } from './processSchematic.js';
import { openReport } from "./reportView.js";
import {
  lineAtOffset,
  lineCount,
  lineStartOffset,
  replaceScriptLine,
  runLengthLiteral,
  scriptLine,
  withRunLength
} from "./codeLink.js";
import { relatedSelectionIds, selectionRepresentative, resolveEntityObjectId } from "./reviewSelection.js";
import { meshToggleViewModel, renderMeshReview } from "./meshReview.js";
import { createStudioMeshClient } from "./studioMesh.js";
import { createStudioBundleCache } from "./studioBundleCache.js";
import { deriveBundleSource } from "./bundleSource.js";
import { elementInputSection, loadCaseDefinitions, renderLoadCaseInputs } from "./loadCaseInputs.js";
import { contactObjectId, contactStageNav, renderContactReview } from "./contactReview.js";
import { SUPPORT_PART_LABELS, supportPartColors, visibleSupportParts } from "./supportGlyphs.js";
import {
  buildObjectTree,
  getIssueSummary,
  groupIssues,
  issueParticipants,
  issueSeverityMetres,
  triageIssues,
  saveViewState,
  cutViewMode,
  sectionBoxAroundSelection,
  sectionBoxDefaults,
  rankObjectMatches
} from "./controls.js";
import { bundleIdsOf, bundleKey, normalizeCatalog } from "./gallery.js";
import {
  WEBGL2_UNAVAILABLE,
  applySelectionHighlight,
  applyHoverHighlight,
  createThreeCanvasRenderer,
  getViewportInsets,
  pickRenderedObject,
  pickRenderedPoint,
  pickRenderedPoints
} from "./renderer.js";
import {
  OPACITY_STEPS,
  bodyLegendText,
  SUBPOINT_MODES,
  SUBPOINT_NODE_ANY,
  SUBPOINT_THRESHOLD_STEPS,
  VECTOR_SCALE_STEPS,
  cycleVectorScale,
  ambiguousSubpointNodeKeys,
  getBodies,
  getDiscretisationCheck,
  getOverlays,
  getSectionProfile,
  getSelectableSubpointNodes,
  getSubpointLegend,
  getSubpointPeak,
  getSubpointSelectionPeak,
  getSubpointStationsForSelection,
  subpointModeSpec,
  subpointNodeBase,
  subpointNodeId,
  subpointNodeLabel,
  subpointThreshold,
  subpointThresholdLabel,
  withDefaultBodyOpacity
} from "./bodies.js";

// One reducer action per vector family already exists; the chip picks the one
// its row belongs to rather than adding a fourth.
const VECTOR_SCALE_ACTIONS = Object.freeze({
  displacement: "setDisplacementVectorScale",
  moment: "setMomentVectorScale",
  reaction: "setReactionVectorScale"
});
import {
  componentIsSelectable,
  getActiveComponent,
  getActiveField,
  getComplianceNotice,
  getEnvelopeWinners,
  getFieldOptions
} from "./coloring.js";
import { MODEL_COLOR_MODES, getModelColoring, isModelColorable } from "./modelColoring.js";
import {
  colorForScalarValue,
  getActiveLoadCase,
  getActiveLoadCaseDefinition,
  getFindingIndex,
  getFindings,
  getGeometryStateOptions,
  getHotspots,
  getLoadCaseOptions,
  getResultStateOptions,
  getReferenceStress,
  getScalarLegend,
  getStageGroups,
  isContactReview,
  stepFinding,
  getVisualDeformationDisplayScale
} from "./resultReview.js";
import {
  REVIEW_STATUSES,
  dispositionFor,
  dispositionRefusal,
  dispositionTally,
  findingAddress,
  findingSubjectId,
  reviewRecordCsv,
  reviewStatus,
  toReviewRecord
} from "./reviewRecord.js";
import { BAND_COUNT_CHOICES, bandEdges, isRangeOverridden, niceBounds } from "./legendScale.js";
import {
  buildDiagram,
  diagramComponentsFor,
  diagramSvg,
  findRuns,
  runForElement
} from "./stationDiagram.js";
import { getAveragingBasis, getReactionConsistency, isBalanced } from "./trustFacts.js";
import {
  UNIT_SYSTEMS,
  displayUnit,
  formatElapsed,
  formatNumber,
  formatNumberSeries,
  formatPropertyValue,
  formatQuantity,
  formatUtilization,
  formatScaleSeries,
  getUnitSystem,
  isConvertible,
  nextUnitSystem,
  toDisplay,
  toStored
} from "./units.js";
import { cockpitStatusViewModel, solverProvenanceLabel } from "./reviewTables.js";
import { categorizeLayers, createViewerState, loadSceneBundleFromUrl, resolveBundleId } from "./sceneLoader.js";
import { cutViewRanges } from "./cutView.js";
import { distance, getPropertySections, getGeometryRelations } from "./selection.js";
import { formatProfileQuantity, profileDiagram, profilePropertyRows } from "./profileDiagram.js";
import { initProfileLibrary, loadProfileCatalog, profileInsertion } from "./profileLibrary.js";
import { browserSceneBundle, runBrowserModel } from "./browserPreview.js";
import { getSelectionSummary } from "./selectionSummary.js";
import { download, initExchange, renderPublishedDownloads } from "./exchange.js";
import { initGeometryImport, pythonLiteral } from "./geometryImport.js";
import { editorSource, saveStudioSource } from "./studioSource.js";
import { initPaneResizing } from "./paneResize.js";
import { preserveViewerStateForReload, reduceViewerState } from "./viewerState.js";
import {
  colorChannelOf,
  createWorkflowState,
  isBuildHydraulicField,
  openingStage,
  sceneStage,
  workspaceView
} from "./workflowState.js";
import { studioSolveGuidance } from "./solveGuidance.js";

const dom = {
  appShell: document.querySelector("[data-embed]"),
  appHeader: document.querySelector("[data-app-header]"),
  status: document.querySelector("[data-runtime-status]"),
  sceneTitle: document.querySelector("[data-scene-title]"),
  sceneMeta: document.querySelector("[data-scene-meta]"),
  buildIdentity: document.querySelector("[data-build-identity]"),
  viewerIdentity: document.querySelector("[data-viewer-identity]"),
  exchangeOpen: document.querySelector("[data-exchange-open]"),
  exchangeDialog: document.querySelector("[data-exchange-dialog]"),
  geometryOpen: document.querySelector("[data-geometry-open]"),
  geometryDialog: document.querySelector("[data-geometry-dialog]"),
  projectsLink: document.querySelector("[data-projects-link]"),
  reportLink: document.querySelector("[data-report-link]"),
  statusChip: document.querySelector("[data-status-chip]"),
  statusStrip: document.querySelector("[data-status-strip]"),
  solverFact: document.querySelector("[data-solver-fact]"),
  applicabilityFact: document.querySelector("[data-applicability-fact]"),
  selectionFact: document.querySelector("[data-selection-fact]"),
  stripUnits: document.querySelector("[data-strip-units]"),
  taskRail: document.querySelector("[data-task-rail]"),
  processSection: document.querySelector('[data-process-section]'),
  processSchematic: document.querySelector('[data-process-schematic]'),
  processDialog: document.querySelector('[data-process-dialog]'),
  processTitle: document.querySelector('#process-pid-title'),
  processClose: document.querySelector('[data-process-dialog] button[type="submit"]'),
  processDrawing: document.querySelector('[data-process-drawing]'),
  processActions: document.querySelector('[data-studio-process-actions]'),
  processOpen: document.querySelector('[data-studio-pid-open]'),
  processRun: document.querySelector('[data-process-run]'),
  processStatus: document.querySelector('[data-process-status]'),
  inspector: document.querySelector("[data-inspector]"),
  reviewDrawer: document.querySelector("[data-review-drawer]"),
  reviewTally: document.querySelector("[data-review-tally]"),
  contactTable: document.querySelector("[data-contact-table]"),
  contactDisplay: document.querySelector("[data-contact-display]"),
  reactionTable: document.querySelector("[data-reaction-table]"),
  runDiagram: document.querySelector("[data-run-diagram]"),
  runDiagramSummary: document.querySelector("[data-run-diagram-summary]"),
  runDiagramBody: document.querySelector("[data-run-diagram-body]"),
  objectsSection: document.querySelector("[data-objects-section]"),
  findTally: document.querySelector("[data-find-tally]"),
  findScope: document.querySelector("[data-find-scope]"),
  findDismiss: document.querySelector("[data-find-dismiss]"),
  railUtility: document.querySelector("[data-rail-utility]"),
  railPopover: document.querySelector("[data-rail-popover]"),
  displayStrip: document.querySelector("[data-display-strip]"),
  displayPalette: document.querySelector("[data-display-palette]"),
  buildDisplay: document.querySelector("[data-build-display]"),
  selectionTools: document.querySelector("[data-selection-tools]"),
  selectOther: document.querySelector("[data-select-other]"),
  pickOpen: document.querySelector("[data-pick-open]"),
  pickList: document.querySelector("[data-pick-list]"),
  cutViewControls: document.querySelector("[data-cut-view]"),
  valueLabelsToggle: document.querySelector("[data-value-labels]"),
  bodyList: document.querySelector("[data-body-list]"),
  projectionNote: document.querySelector("[data-projection-note]"),
  sectionProfile: document.querySelector("[data-section-profile]"),
  discretisationCheck: document.querySelector("[data-discretisation-check]"),
  balanceCheck: document.querySelector("[data-balance-check]"),
  viewportLegend: document.querySelector("[data-viewport-legend]"),
  bodyLegend: document.querySelector("[data-body-legend]"),
  bodyLegendToggle: document.querySelector("[data-body-legend-toggle]"),
  layerList: document.querySelector("[data-layer-list]"),
  layerTally: document.querySelector("[data-layer-tally]"),
  colorBy: document.querySelector("[data-color-by]"),
  colorLegend: document.querySelector("[data-color-legend]"),
  resultControls: document.querySelector("[data-result-controls]"),
  fieldDetails: document.querySelector("[data-field-details]"),
  fieldDescription: document.querySelector("[data-field-description]"),
  averagingNote: document.querySelector("[data-averaging-note]"),
  referenceNote: document.querySelector("[data-reference-note]"),
  envelopeNote: document.querySelector("[data-envelope-note]"),
  analysisDetails: document.querySelector("[data-analysis-details]"),
  meshReview: document.querySelector("[data-mesh-review]"),
  analysisSummary: document.querySelector("[data-analysis-summary]"),
  analysisClose: document.querySelector("[data-analysis-close]"),
  resultShape: document.querySelector("[data-result-shape]"),
  overlaysBlock: document.querySelector("[data-overlays-block]"),
  overlayList: document.querySelector("[data-overlay-list]"),
  hotspotList: document.querySelector("[data-hotspot-list]"),
  diagnosticList: document.querySelector("[data-diagnostic-list]"),
  searchInput: document.querySelector("[data-search]"),

  issueList: document.querySelector("[data-issue-list]"),
  buildIssues: document.querySelector("[data-build-issues]"),
  objectList: document.querySelector("[data-object-list]"),
  savedViews: document.querySelector("[data-saved-views]"),
  properties: document.querySelector("[data-properties]"),
  propertyActions: document.querySelector("[data-property-actions]"),
  railToggle: document.querySelector("[data-rail-toggle]"),
  resetView: document.querySelector("[data-reset-view]"),
  cameraControls: document.querySelector("[data-camera-controls]"),
  canvas: document.querySelector("[data-canvas]"),
  workspace: document.querySelector("[data-viewer-workspace]"),
  viewport: document.querySelector(".viewport"),
  gallery: document.querySelector("[data-gallery]"),
  galleryLink: document.querySelector("[data-gallery-link]"),
  bundlePicker: document.querySelector("[data-bundle-picker]"),
  modeSwitch: document.querySelector("[data-mode-switch]"),
  codePane: document.querySelector("[data-code-pane]"),
  codeTabs: document.querySelector("[data-code-tabs]"),
  profilesOpen: document.querySelector("[data-profiles-open]"),
  profileLibrary: document.querySelector("[data-profile-library]"),
  codeCase: document.querySelector("[data-code-case]"),
  codeCaseStatus: document.querySelector("[data-code-case-status]"),
  codeInputs: document.querySelector("[data-code-inputs]"),
  inputCount: document.querySelector("[data-input-count]"),
  compareCases: document.querySelector("[data-compare-cases]"),
  buildInputs: document.querySelector('[data-case-inputs="build"]'),
  reviewInputs: document.querySelector('[data-case-inputs="review"]'),
  commText: document.querySelector("[data-comm-text]"),
  codeState: document.querySelector("[data-code-state]"),
  codeMeshToggle: document.querySelector("[data-code-mesh-toggle]"),
  codeMeshLabel: document.querySelector("[data-code-mesh-label]"),
  codeRun: document.querySelector("[data-code-run]"),
  codeDownload: document.querySelector("[data-code-download]"),
  codeReset: document.querySelector("[data-code-reset]"),
  codeGutter: document.querySelector("[data-code-gutter]"),
  codeText: document.querySelector("[data-code-text]"),
  codeSelectionMark: document.querySelector('[data-code-mark="selection"]'),
  codeErrorMark: document.querySelector('[data-code-mark="error"]'),
  codeProblem: document.querySelector("[data-code-problem]"),
  codeFoot: document.querySelector("[data-code-foot]"),
  codeCallMark: document.querySelector('[data-code-mark="call"]'),
  codeRevealMark: document.querySelector('[data-code-mark="reveal"]'),
  solveButton: document.querySelector("[data-solve]"),
  solveGuidance: document.querySelector("[data-solve-guidance]"),
  errorDetail: document.querySelector("[data-error-detail]"),
  errorOutput: document.querySelector("[data-error-output]"),
  reviewEmpty: document.querySelector("[data-review-empty]"),
  reviewEmptyText: document.querySelector("[data-review-empty-text]"),
  reviewEmptySolve: document.querySelector("[data-review-empty-solve]")
};

const startupParams = new URLSearchParams(window.location.search);
const startupConfig = Object.freeze({
  requestedBundle: startupParams.get("bundle"),
  embed: startupParams.get("embed") === "1",
  previewWebSocketUrl: startupParams.get("preview_ws"),
  search: startupParams.get("search"),
  film: startupParams.get('film') === '1'
});

let currentBundle = null;
let currentBundleUrl = ".";
let bundleTitles = new Map();
let currentState = null;
let userChoseColor = false;
let reviewOpened = false;
let refreshExchange = null;
let searchManifest = null;
let searchHasView = false;
const searchPinnedRanges = new Set();
const searchRangeOverrides = new Map();

function dispatch(action) {
  if (searchManifest && ["setLegendRange", "resetLegendScale"].includes(action.type)) {
    const field = getActiveField(currentState);
    const key = field && `${field.id}|${field.unit}`;
    if (key && searchManifest.comparison_ranges?.[key]) {
      if (action.type === "resetLegendScale") searchRangeOverrides.delete(key);
      else if (Number.isFinite(Number(action.range?.min)) && Number(action.range?.max) > Number(action.range?.min)) {
        searchRangeOverrides.set(key, [Number(action.range.min), Number(action.range.max)]);
      }
    }
  }
  closeSelectOther();
  if (["setModelColorBy", "setColorChannel", "setColoringField", "setColoringComponent",
    "setActiveLoadCase", "setActiveResultState", "setActiveGeometryState"].includes(action.type)) {
    userChoseColor = true;
  }
  if (["setActiveGeometryState", "setActiveResultState", "setActiveLoadCase", "setVisualDeformationScale", "setLayerVisibility",
    "setBodyVisibility", "toggleFeMesh", "setOverlayVisibility", "applySectionBox", "restoreVisibility",
    "hideSelected", "isolateSelection", "resetLayerVisibility", "restoreViewState"].includes(action.type)) {
    measurementPoints = [];
    measuring = false;
  }
  currentState = reduceViewerState(currentState, action);
  if (action.type === "setActiveLoadCase" && studio.codeTab !== null) {
    studio.codeTab = codePaneCases().includes(action.loadCase) ? action.loadCase : null;
    if (studio.codeTab !== null) void loadComm();
  }
  if (action.type === "selectObject") selectedObjectId = selectionRepresentative(currentState, action.objectId);
  if (action.type === "selectObjects") selectedObjectId = currentState.selectedObjectIds[0] ?? null;
  return currentState;
}

let selectedObjectId = null;
let processScene = null;
let processDialogOpener = null;
let selectedProcessComponent = null;
let connectionHighlightObjectId = null;
// The finding whose disposition the inspector is showing, set from the hotspot
// list. Module state rather than viewer state because it is a viewer's cursor
// into the record, not part of the review: it is not saved, not exported and not
// restored with a saved view.
let selectedFindingSubject = null;
let currentSearch = "";
let lastPickPosition = null;
const objectsHome = dom.objectsSection.parentElement;
const colorBlock = dom.colorBy.closest("[data-color-block]");
const colorHome = colorBlock.parentElement;
const colorNext = colorBlock.nextSibling;
let issueFilters = { operatingOnly: false };
let railExpanded = true;
const savedViews = [];
// ponytail: linear ray picking at most 30 times/s; add a BVH if profiling warrants it.
let lastHoverPickTime = 0;
const ORBIT_CLICK_DRAG_THRESHOLD_PX = 4;
let viewportRenderer = null;
let viewportUnavailable = false;
let lastRenderGraph = null;
let hoveredObjectId = null;
let hoverFrameId = null;
let pendingHoverPoint = null;
let orbiting = false;
let pointerDownPoint = null;
let suppressNextCanvasClick = false;
let measuring = false;
let measurementPoints = [];
const bootId = globalThis.__tubaViewerBootId ?? `boot:${Date.now()}:${Math.random().toString(16).slice(2)}`;
globalThis.__tubaViewerBootId = bootId;

// Studio executes model.py natively; published bundles can preview it in a worker.
const studio = {
  available: false,
  connected: false,
  // The script as last run. Line numbers in scene metadata refer to this text.
  ranCode: "",
  diskCode: "",
  sourceRevision: null,
  saveConflict: false,
  running: false,
  error: null,
  selectionLine: null,
  callLine: null,
  revealedObjectId: null,
  // The line a script link last revealed, marked until the selection or model.py changes.
  revealLine: null,
  // Whether the inspector was last drawn with the script's lines moved since the run.
  linesMoved: false,
  tabLeavesEditor: false,
  // The project studio (model.py + study.py) serves a review bundle beside the
  // live model, and can solve. Its /api/project answer; null outside a studio.
  project: null,
  hasReview: false,
  reviewStale: false,
  solving: false,
  processRunning: false,
  // When the current solve or review import began, for the elapsed clock.
  solveStartedAt: null,
  // The studio is importing attested evidence at startup: a review is on its way.
  preparing: false,
  // Build's open file: null is model.py, otherwise the load case whose .comm is shown.
  codeTab: null,
  commRequest: 0
};
const studioBundles = createStudioBundleCache();

// Set when the Mesh button starts a job: the mesh it asked for is shown as
// soon as the rebuilt Build scene carries it.
let showMeshWhenReady = false;
const meshClient = createStudioMeshClient({ onChange: ({ job }) => {
  if (["failed", "cancelled"].includes(job?.state)) showMeshWhenReady = false;
  if (currentState) { showGeneratedMesh(); render(); }
} });
function meshNative() {
  return { ...meshClient.snapshot(), available: studio.available,
    sourceCurrent: dom.codeText.value === studio.ranCode && !studio.error, solving: studio.solving || studio.preparing };
}
function showGeneratedMesh() {
  if (!showMeshWhenReady || !isBuildMode() || !meshClient.snapshot().job?.mesh_current) return;
  if (!getBodies(currentState).some((body) => body.id === "analysis_mesh")) return;
  showMeshWhenReady = false;
  dispatch({ type: "showAnalysisMesh" });
}
function renderMeshPanel() {
  if (!currentState || currentState.embed) return;
  renderMeshReview(dom.meshReview, currentState, meshNative(), {
    generate: force => void meshClient.generate(force),
    converge: () => void meshClient.converge(),
    cancel: id => void meshClient.cancel(id),
    toggleLayer: (layerId, visible) => { dispatch({ type: "setLayerVisibility", layerId, visible }); render(); },
    selectTarget: rule => {
      const sources = (rule.source_refs ?? []).map(ref => resolveEntityObjectId(currentState, ref)).filter(Boolean);
      const ids = rule.objectIds.length ? rule.objectIds : sources;
      dispatch({ type: "setLayerVisibility", layerId: "analysis_mesh:review:targets", visible: true });
      dispatch({ type: "selectObjects", objectIds: ids });
      selectedObjectId = ids[0] ?? null;
      render();
    },
    focusProblem: objectId => {
      dispatch({ type: "setLayerVisibility", layerId: "analysis_mesh:review:problems", visible: true });
      dispatch({ type: "focusFinding", objectId });
      selectedObjectId = objectId;
      render();
    }
  });
}

// A published bundle ships the model script that built it and the .comm each
// load case produced. The viewer shows them in the same Build workspace a
// studio edits. Browser previews build separate, unsolved geometry; the published
// scene and its Code_Aster results remain intact for Review.
const sourceView = {
  available: false,
  baseUrl: ".",
  scriptUri: null,
  // [{ name: load case, uri: comm path }], in the study's order.
  loadCases: [],
  // Fetched files, keyed by bundle-relative URI, so switching tabs is free.
  text: new Map()
};
const bundleDrafts = new Map();
let browserJob = null;
let browserProgress = "";
let profileSourceCode = null;
let profileSourceGeneration = 0;

function bundleSourceEdited() {
  return !studio.available && sourceView.available && dom.codeText.value !== studio.ranCode;
}

async function main() {
  const { catalog, error: catalogError } = await loadBundleCatalog();
  bundleTitles = new Map(normalizeCatalog(catalog).map(entry => [bundleKey(entry.id), entry.title]));
  // main.js has already decided this is a review: it read the catalog to find
  // out. It is read again here for the bundle switcher and the exchange dialog,
  // which is one small JSON file rather than a Three.js context.
  document.body.dataset.embed = String(startupConfig.embed);
  dom.appShell.dataset.embed = String(startupConfig.embed);
  showIdentity(dom.viewerIdentity, "Viewer", __TUBA_VIEWER_BUILD__);

  if (startupConfig.search) {
    await startSearchReplay();
    return;
  }

  // The gallery is not handled here any more. main.js reads the catalog, draws
  // the gallery when that is the right landing page, and only then imports this
  // module - so the Three.js viewport is never constructed on the landing path,
  // and its 2 MB of core never reaches a page that draws thirteen photographs.
  // Reaching main() at all means a review was asked for.
  if (catalogError && !startupConfig.requestedBundle) {
    // Only reachable if this module is loaded directly, which nothing does. Kept
    // as a guard so the shell never presents an empty state as a working one.
    setErrorStatus({ message: catalogError }, "The gallery could not be listed.");
    return;
  }

  const bundleIds = bundleIdsOf(catalog);
  currentBundleUrl = resolveBundleId(startupConfig.requestedBundle, bundleIds);
  // A project studio opened without ?bundle= starts on its live model.
  if ((await loadStudioProject(catalog)) && !startupConfig.requestedBundle) {
    currentBundleUrl = "build";
  }
  document.body.dataset.view = "review";
  if (dom.galleryLink) {
    dom.galleryLink.hidden = bundleIds.length <= 1 || startupConfig.embed;
  }
  try {
    setStatus(`Loading ${currentBundleUrl}`);
    await loadBundle(currentBundleUrl, { preserve: false });
    setStatus("Ready");
    render();
    initBundlePicker(catalog);
    await initStudio(catalog);
    refreshExchange = initExchange(dom.exchangeDialog, {
      project: studio.project,
      trigger: dom.exchangeOpen,
      hasUnsavedChanges: () => studio.available && dom.codeText.value !== studio.diskCode,
      catalogEntry: normalizeCatalog(catalog).find(entry => bundleKey(entry.id) === bundleKey(currentBundleUrl)),
      reload: async () => { await loadBundle(currentBundleUrl, { preserve: true }); render(); }
    });
    dom.exchangeOpen.addEventListener("click", () => {
      dom.exchangeDialog.showModal();
      void refreshExchange?.();
    });
    if (studio.available && studio.project && !startupConfig.embed) {
      let geometryRenderer = null;
      const refreshGeometry = initGeometryImport(dom.geometryDialog, {
        project: studio.project,
        previewSurface: (state, canvas) => {
          geometryRenderer ??= createThreeCanvasRenderer(canvas);
          geometryRenderer.render(state);
          geometryRenderer.resetView();
        },
        openEditor: async () => {
          await setMode("build");
          showCodeTab(null);
          dom.codeText.focus();
        }
      });
      dom.geometryOpen.hidden = false;
      dom.geometryOpen.addEventListener("click", () => {
        dom.geometryDialog.showModal();
        void refreshGeometry();
      });
    }
    const identity = studio.available
      ? await sourceIdentity(studio.ranCode)
      : (normalizeCatalog(catalog).find(entry => bundleKey(entry.id) === bundleKey(currentBundleUrl))?.build_identity
        ?? (sourceView.available ? await sourceIdentity(sourceView.text.get(sourceView.scriptUri) ?? "") : ""));
    showIdentity(dom.buildIdentity, "Source", identity);
    showIdentity(dom.viewerIdentity, "Viewer", __TUBA_VIEWER_BUILD__);
    const previewSocketUrl = startupConfig.previewWebSocketUrl ?? (studio.available ? sameHostPreviewSocketUrl() : null);
    if (previewSocketUrl) {
      connectLivePreview(previewSocketUrl);
    }
  } catch (error) {
    setErrorStatus(error, "This review could not be opened.");
  }
}

async function startSearchReplay() {
  document.body.dataset.view = "review";
  dom.galleryLink.hidden = true;
  dom.bundlePicker.hidden = true;
  dom.buildIdentity.hidden = true;
  const section = document.querySelector("[data-search-section]");
  const panel = document.querySelector("[data-search-replay]");
  section.hidden = false;
  try {
    const baseUrl = new URL(startupConfig.search, window.location.href).href;
    searchManifest = await loadSearchReplay(baseUrl);
    const replay = initSearchReplay(panel, { manifest: searchManifest, baseUrl, showView: showSearchView, highlight: highlightSearchCheck });
    if (startupConfig.film) initSearchFilm(replay, baseUrl);
  } catch (error) {
    panel.textContent = `Search replay unavailable: ${error.message}`;
    await showSearchView(null, { current: () => true });
    setStatus("Search replay unavailable", true);
  }
}

function initSearchFilm(replay, baseUrl) {
  document.body.dataset.searchFilm = 'true';
  const caption = document.createElement('pre'); caption.dataset.filmCaption = ''; caption.className = 'film-caption';
  const scale = document.createElement('p'); scale.className = 'film-scale';
  scale.textContent = 'Blue arrows: support force (N) · Orange curved arrows: support moment (N m) · Separate display scales · Physical deformation ×1';
  document.body.append(caption, scale);
  let plan, envelope;
  window.tubaSearchFilm = {
    async plan(options) {
      plan = planSearchFilm(searchManifest, options);
      envelope = null;
      for (const bundle of new Set(plan.keyframes.filter(f => f.view.availability === 'available').map(f => f.view.bundle))) {
        try {
          const response = await fetch(safeReplayUrl(baseUrl, `${bundle}/scene.json`));
          if (!response.ok) continue;
          const scene = await readBoundedJson(response);
          for (const asset of scene.geometry_assets ?? []) {
            const b = asset.bounds;
            if (!Array.isArray(b) || b.length !== 6 || !b.every(Number.isFinite)) continue;
            envelope = envelope ? [...envelope.slice(0, 3).map((v, i) => Math.min(v, b[i])), ...envelope.slice(3).map((v, i) => Math.max(v, b[i + 3]))] : [...b];
          }
        } catch { /* Availability is recorded by show(), with a cleared viewport. */ }
      }
      return plan;
    },
    async show(requested) {
      const frame = plan?.keyframes.find(f => f.frame_id === requested.frame_id);
      if (!frame) throw new Error('Unknown planned film frame');
      const iteration = frame.result_view === 'iteration';
      scale.textContent = frame.fluid_results
        ? `Pipe: ${hydraulicSolverLabel(frame.hydraulic_basis ?? frame.check?.basis ?? frame.checks?.find(c => hydraulicSolverLabel(c.basis))?.basis) ?? 'Hydraulic'} fluid result · Red rings: failed check locations · Structural results not evaluated`
        : iteration
        ? 'Pipe: reference layout + FE stress · Blue: support force (N) · Orange: support moment (N m) · Red rings: failed check locations · Arrow display scales differ'
        : 'Blue arrows: support force (N) · Orange curved arrows: support moment (N m) · Separate display scales · Physical deformation ×1';
      const view = await replay.seek(frame.event_sequence, frame.candidate_id, frame.evaluation_id, frame.check_index, iteration && !frame.native_results && !frame.fluid_results);
      currentState = { ...currentState, searchIterationPresentation: iteration };
      dispatch({ type: 'setUnitSystem', unitSystem: 'si' });
      dispatch({ type: 'setVisualDeformationScale', scale: 1 });
      if (iteration) {
        dispatch({ type: 'setActiveLoadCase', loadCase: frame.native_results || frame.fluid_results ? frame.operation : null });
        if (frame.result_state_id || !frame.native_results) dispatch({ type: 'setActiveResultState', resultStateId: frame.native_results ? frame.result_state_id : null });
        dispatch({ type: 'selectObjects', objectIds: [] });
      } else if (!frame.check) {
        dispatch({ type: 'setActiveLoadCase', loadCase: frame.operation ?? currentBundle?.scene?.search?.solved_operations?.[0] ?? null });
        dispatch({ type: 'selectObjects', objectIds: [] });
      }
      const presentation = filmPresentation(frame, currentBundle?.scene, currentState.activeLoadCase, currentState.activeResultStateId);
      if (presentation.fieldId) {
        dispatch({ type: 'setUnitSystem', unitSystem: presentation.unitSystem });
        dispatch({ type: 'setColorChannel', colorChannel: 'results' });
        dispatch({ type: 'setColoringField', fieldId: presentation.fieldId });
        dispatch({ type: 'setColoringComponent', component: presentation.component });
      }
      if (frame.result_view) for (const layer of Object.values(currentState.layers ?? {})) {
        if (layer.id?.startsWith('physical_envelope:')) dispatch({ type: 'setLayerVisibility', layerId: layer.id, visible: false });
      }
      render();
      if (currentState.objects.length && dom.canvas.dataset.renderer !== 'three') throw new Error('Film geometry requires a working WebGL2 renderer');
      // Fit the same envelope, at the same viewport size, on every frame. This
      // also survives empty/unavailable scenes and renderer initialization.
      viewportRenderer?.fitRecordedEnvelope(envelope ?? [-1, -1, -1, 1, 1, 1]);
      drawSearchAnnotations(presentation.annotations);
      caption.textContent = conciseFilmCaption(frame, presentation, currentState.activeLoadCase, currentState.activeResultStateId, view.error);
      caption.style.fontSize = '22px';
      while (caption.scrollHeight > caption.clientHeight && parseInt(caption.style.fontSize) > 18) caption.style.fontSize = `${parseInt(caption.style.fontSize) - 1}px`;
      if (caption.scrollHeight > caption.clientHeight) throw new Error('Film caption does not fit; use a taller viewport');
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const pipeLegend = getScalarLegend(currentState);
      return { availability: view.availability, error: view.error ?? null, bundle: view.url,
        candidate_id: dom.canvas.dataset.searchCandidate, attempt_id: dom.canvas.dataset.searchAttempt,
        operation: frame.check && !iteration ? dom.canvas.dataset.searchOperation : currentState.activeLoadCase ?? 'cold',
        result_state: frame.check && !iteration ? dom.canvas.dataset.searchResultState : currentState.activeResultStateId ?? '',
        rendered_objects: Number(dom.canvas.dataset.renderedObjects ?? 0), units: currentState.unitSystem,
        visual_deformation_scale: currentState.visualDeformationScale, camera: viewportRenderer?.cameraSnapshot() ?? null,
        viewer_identity: __TUBA_VIEWER_BUILD__, caption: caption.textContent, annotations: presentation.annotations, result_view: presentation.mode, field_id: presentation.fieldId,
        component: presentation.component, pipe_colours: viewportRenderer?.resultBodyColours() ?? [],
        pipe_legend: pipeLegend ? { field: pipeLegend.field, component: pipeLegend.component, unit: pipeLegend.unit,
          range: pipeLegend.range, rangeOverride: pipeLegend.rangeOverride, bands: pipeLegend.bands, colorMap: pipeLegend.colorMap } : null,
        support_glyphs: viewportRenderer?.supportReactionGlyphs() ?? [] };
    }
  };
}

async function showSearchView(bundleUrl, request) {
  if (!request.current()) return;
  const previous = currentState;
  const empty = createViewerState({ scene: { scene_id: "scene:search:unavailable", objects: [], geometry_assets: [], overlays: [] } });
  currentState = { ...empty, stage: "review", camera: previous?.camera ?? empty.camera,
    unitSystem: previous?.unitSystem ?? empty.unitSystem, coloring: previous?.coloring,
    colorChannel: previous?.colorChannel ?? "results", activeLoadCase: previous?.activeLoadCase,
    activeResultStateId: previous?.activeResultStateId, visualDeformationScale: previous?.visualDeformationScale ?? 1 };
  currentBundle = null;
  drawSearchAnnotations([]);
  selectedObjectId = null;
  for (const key of ["searchCandidate", "searchAttempt", "searchOperation", "searchResultState"]) dom.canvas.dataset[key] = "";
  clearBundleSource();
  setStatus(bundleUrl ? "Loading recorded search view" : "No geometry or verified results at this event");
  render();
  if (!bundleUrl) return;
  const accepted = await loadBundle(bundleUrl, { preserve: true, skipSource: true, accept: request.current });
  if (!accepted || !request.current()) return;
  currentBundleUrl = bundleUrl;
  currentState = { ...currentState, selectedObjectIds: [], hiddenObjectIds: [], isolatedObjectIds: [], stage: "review",
    supportReactionPresentation: Boolean(currentBundle.scene.search?.solved_operations?.length) };
  if (currentState.supportReactionPresentation) {
    dispatch({ type: 'setColorChannel', colorChannel: 'results' });
    for (const layer of Object.values(currentState.layers ?? {})) if (layer.id?.startsWith('physical_envelope:')) {
      dispatch({ type: 'setLayerVisibility', layerId: layer.id, visible: false });
    }
  }
  dom.canvas.dataset.searchCandidate = currentBundle.scene.search?.candidate_id ?? "";
  dom.canvas.dataset.searchAttempt = currentBundle.scene.search?.attempt_id ?? "";
  setStatus(currentBundle.scene.process
    ? currentBundle.scene.search?.solved_operations?.length
      ? `Recorded ${hydraulicSolverLabel(currentBundle.scene.process.basis) ?? 'hydraulic'} and Code_Aster review`
      : `Recorded ${hydraulicSolverLabel(currentBundle.scene.process.basis) ?? 'hydraulic'} fluid results · structure not evaluated`
    : currentBundle.scene.search?.result_status === "unsolved_preview" ? "Reference geometry · no solver results" : "Recorded native Code_Aster review");
  render();
  if (!searchHasView && currentState.objects.length) { viewportRenderer?.resetView(); searchHasView = true; }
}

let searchAnnotations = [];
function drawSearchAnnotations(annotations) {
  searchAnnotations = annotations;
  let overlay = document.querySelector('[data-search-annotations]');
  if (!overlay) {
    overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    overlay.dataset.searchAnnotations = ''; overlay.classList.add('search-annotations');
    document.body.append(overlay);
  }
  overlay.replaceChildren();
  const rect = dom.canvas.getBoundingClientRect();
  overlay.setAttribute('viewBox', `0 0 ${window.innerWidth} ${window.innerHeight}`);
  let index = 0;
  for (const annotation of annotations) {
    const p = viewportRenderer?.projectPoint(annotation.point);
    if (!p?.visible) continue;
    const labelX = rect.left + 24;
    const labelY = rect.top + 85 + index++ * 42;
    const color = annotation.severity === 'fail' ? '#b91c1c' : '#075985';
    const create = (name, attrs) => {
      const node = document.createElementNS(overlay.namespaceURI, name);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      overlay.append(node); return node;
    };
    create('line', { x1: labelX + 300, y1: labelY - 7, x2: p.x, y2: p.y, stroke: color, 'stroke-width': 2 });
    create('circle', { cx: p.x, cy: p.y, r: 11, fill: 'none', stroke: color, 'stroke-width': 4 });
    create('text', { x: labelX, y: labelY, fill: color, 'font-size': 18, 'font-weight': 700,
      stroke: '#fff', 'stroke-width': 5, 'paint-order': 'stroke' }).textContent = annotation.label;
  }
}

function highlightSearchCheck(check) {
  const fluid = Boolean(hydraulicSolverLabel(check.basis));
  dispatch({ type: "setActiveLoadCase", loadCase: check.operation ?? (fluid ? currentBundle?.scene?.process?.operation : null) ?? null });
  dispatch({ type: "setActiveResultState", resultStateId: check.result_state_id ?? null });
  const ids = (check.entity_refs ?? []).map(ref => resolveEntityObjectId(currentState, ref)).filter(Boolean);
  dispatch({ type: "selectObjects", objectIds: ids });
  dom.canvas.dataset.searchOperation = currentState.activeLoadCase ?? "cold";
  dom.canvas.dataset.searchResultState = currentState.activeResultStateId ?? "";
  const presentation = filmPresentation({ check, fluid_results: fluid }, currentBundle?.scene, currentState.activeLoadCase, currentState.activeResultStateId);
  if (fluid && presentation.fieldId) {
    dispatch({ type: 'setColorChannel', colorChannel: 'results' });
    dispatch({ type: 'setColoringField', fieldId: presentation.fieldId });
    dispatch({ type: 'setColoringComponent', component: presentation.component });
  }
  render();
  drawSearchAnnotations(presentation.annotations);
}

async function sourceIdentity(source) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return `sha256:${[...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("")}`;
}

// The one gate every failure message passes through.
//
// `setStatus(error.message, true)` appeared at six call sites and put whatever
// the rejection carried into the status strip - which is the product's trust
// surface, the one line that answers "is what I am looking at current, and from
// what". A bundle fetch failure rendered "Failed to load /foo/scene.json: 404
// Not Found"; a solve failure rendered the first line of a Python traceback. In
// a tool whose contract is that no number appears without a Code_Aster run
// behind it, an unparsed traceback in the trust surface is a contract failure,
// not a cosmetic one.
//
// So: known failures get a sentence naming the problem and the next step, the
// raw text is kept and offered under Technical details, and anything genuinely
// unrecognised is reported as unrecognised rather than as a stack frame. A
// traceback is never silently discarded - it is where the bug is.
const ERROR_HINTS = [
  [/failed to load .*?(scene\.json|review\.json|metadata)/i, "A review file is missing from this bundle."],
  [/\b(404|not found)\b/i, "That file is not in this bundle. It may be an incomplete export."],
  [/\b(401|403|forbidden|unauthorized)\b/i, "The studio refused this request. Reload the page and sign in again if prompted."],
  [/\b(5\d\d)\b/, "The studio server failed while handling the request. Try again; if it persists the server log has the detail."],
  [/\b(abort|timeout|timed out|networkerror|failed to fetch|load failed)\b/i, "The studio could not be reached. Check that it is still running, then retry."],
  [/websocket|live preview.*(closed|disconnect|invalid)/i, "The live connection to the studio dropped. Reload to reconnect."],
  [/webgl2?/i, "This browser could not start WebGL2. The review report carries the processed result tables."]
];

export function humanizeError(error, context = "") {
  const raw = String(error?.message ?? error ?? "").trim();
  const lead = raw.split("\n").find((line) => line.trim()) ?? "";
  // A traceback's first line is usually the exception type and message; the
  // frames below it are the bug, not the news.
  const looksLikeTraceback = /\n\s+File "|Traceback \(most recent call last\)/.test(raw);
  const oneLine = looksLikeTraceback ? lead : raw;
  for (const [pattern, sentence] of ERROR_HINTS) {
    if (pattern.test(oneLine)) {
      return { message: context ? `${context} ${sentence}` : sentence, detail: raw || null };
    }
  }
  if (!raw) {
    return { message: context ? `${context} The reason was not reported.` : "Something failed, and the reason was not reported.", detail: null };
  }
  return {
    message: context ? `${context} ${oneLine}` : oneLine,
    detail: looksLikeTraceback ? raw : null
  };
}

function showIdentity(element, label, full) {
  element.textContent = full ? `${label} ${full.replace(/^sha256:/, "").slice(0, 12)}` : "";
  element.title = full ? `${label} ${full}` : "";
  if (full) element.setAttribute("aria-label", `${label} ${full}`);
  else element.removeAttribute("aria-label");
}

// The catalog owns gallery navigation. A standalone bundle does not need one.
// The fetch is allowed to fail loudly enough to be reported: this used to return
// [] on any error, and shouldShowGallery then said "no gallery" - so an empty or
// unreachable catalog dropped a visitor into an empty studio shell with the
// title "Scene" and no indication that the front door had failed to load. A
// missing catalog is now a stated reason, not an absence.
async function loadBundleCatalog() {
  let response;
  try {
    response = await fetch("./bundles.json");
  } catch (error) {
    return { catalog: [], error: `The gallery catalog could not be loaded (${error.message})` };
  }
  if (!response.ok) {
    return { catalog: [], error: `The gallery catalog is unavailable (HTTP ${response.status}).` };
  }
  try {
    const bundles = await response.json();
    if (!Array.isArray(bundles)) {
      return { catalog: [], error: "The gallery catalog is not a list of reviews." };
    }
    return { catalog: bundles, error: null };
  } catch (error) {
    return { catalog: [], error: `The gallery catalog is not readable JSON (${error.message}).` };
  }
}

// Moving between reviews is one control. The gallery introduces the set and is
// the right landing page; once inside, a round trip through it to compare two
// models is friction, so the header keeps a direct switch.
function initBundlePicker(catalog) {
  if (startupConfig.embed || studio.project || !dom.bundlePicker) {
    return;
  }
  const entries = normalizeCatalog(catalog);
  if (entries.length <= 1) {
    dom.bundlePicker.hidden = true;
    return;
  }
  const activeKey = bundleKey(currentBundleUrl);
  const options = entries.map((entry) => {
    const option = document.createElement("option");
    option.value = entry.id;
    option.textContent = entry.title;
    option.selected = bundleKey(entry.id) === activeKey;
    return option;
  });
  // A scene the catalog does not list - a fixture, a preview - still has to be
  // the one the control names, or the switcher reports the wrong model.
  if (activeKey && !options.some((option) => option.selected)) {
    const active = document.createElement("option");
    active.value = currentBundleUrl;
    active.textContent = activeKey;
    active.selected = true;
    options.unshift(active);
  }
  dom.bundlePicker.replaceChildren(...options);
  dom.bundlePicker.hidden = false;
  renderHeader();
  dom.bundlePicker.addEventListener("change", () => switchBundle(dom.bundlePicker.value, catalog));
}

async function switchBundle(bundleId, catalog) {
  currentBundleUrl = bundleId;
  const url = new URL(window.location.href);
  url.searchParams.set("bundle", bundleId);
  window.history.replaceState({}, "", url);
  setStatus(`Loading ${bundleId}`);
  try {
    await loadBundle(bundleId, { preserve: false });
    const entry = normalizeCatalog(catalog).find(item => bundleKey(item.id) === bundleKey(bundleId));
    renderPublishedDownloads(dom.exchangeDialog, entry);
    const identity = entry?.build_identity ?? (sourceView.available
      ? await sourceIdentity(sourceView.text.get(sourceView.scriptUri) ?? "") : "");
    showIdentity(dom.buildIdentity, "Source", identity);
    setStatus("Ready");
    render();
  } catch (error) {
    setErrorStatus(error, "That review could not be opened.");
  }
}


async function loadBundle(bundleUrl, options = {}) {
  stopBrowserPreview();
  const previousProcess = currentState?.process;
  studioBundles.remember(bundleKey(currentBundleUrl), currentBundle, currentState);
  const load = async () => {
    const bundle = await loadSceneBundleFromUrl(bundleUrl);
    const viewerState = withDefaultBodyOpacity(createViewerState(bundle));
    return { bundle, state: { ...viewerState, ...createWorkflowState({
      review: viewerState.review, embed: startupConfig.embed
    }) } };
  };
  const next = studio.project
    ? await studioBundles.load(bundleKey(bundleUrl), load, { reuse: options.reuse && studio.connected })
    : await load();
  if (options.accept && !options.accept()) return false;
  currentBundle = next.bundle;
  // A static bundle can show its origin script; a studio owns the live one, so
  // it must not be overwritten by whatever the bundle happens to carry.
  if (studio.project || options.skipSource) {
    clearBundleSource();
  } else {
    await loadBundleSource(bundleUrl);
  }
  const nextState = { ...next.state };
  nextState.studioProcessCurrent = Boolean(studio.project && bundleKey(bundleUrl) === 'build' &&
    ['passed', 'rejected'].includes(studio.project.process?.status) &&
    studio.project.process.bound_fingerprint === nextState.process?.bound_fingerprint);
  const loadedState = options.preserve && currentState
    ? preserveViewerStateForReload(currentState, nextState, { reviewDefaultColor: options.reviewDefaultColor })
    : nextState;
  currentState = startupConfig.embed
    ? { ...loadedState, embed: true, stage: "embed" }
    : loadedState;
  if (currentState.studioProcessCurrent && previousProcess?.schema !== 'tuba.process.review.v1') {
    const field = currentState.resultFields.find(item => isBuildHydraulicField(currentState, item));
    if (field) currentState = reduceViewerState(currentState, { type: 'setColoringField', fieldId: field.id });
  }
  measurementPoints = [];
  measuring = false;
  // Load takes the scene as the bundle declared it. Arrival used to have to
  // resist a task preset deliberately; there is no task any more, so this is the
  // rule everywhere: changing stage or section changes the lens, never the
  // layers. The hazard is why - a review-less bundle used to land on a tab whose
  // preset hid analysis_mesh and results, so a composited
  // geometry/mesh/sub-point/deformed view opened with three of its four bodies
  // switched off.
  return true;
}

function render() {
  // Almost every panel is rebuilt with replaceChildren(), which destroys the
  // focused element. Without this, keyboard-toggling a body checkbox or a scope
  // chip dropped focus to <body> and the next Tab restarted from the top of the
  // document.
  const focus = captureFocus();
  if (searchManifest) {
    const field = getActiveField(currentState);
    const key = field && `${field.id}|${field.unit}`;
    const range = searchRangeOverrides.get(key) ?? searchManifest.comparison_ranges?.[key];
    const ranges = { ...currentState.legendRanges };
    if (range && getActiveComponent(currentState) === "magnitude" && range[1] > range[0]) {
      ranges[field.id] = { min: range[0], max: range[1] }; searchPinnedRanges.add(field.id);
    } else if (field && searchPinnedRanges.has(field.id)) delete ranges[field.id];
    currentState = { ...currentState, legendRanges: ranges };
  }
  renderMode();
  renderHeader();
  renderStatusStrip();
  renderRailChrome();
  renderProcessSchematic();
  renderSelectionTools();
  renderDisplayStrip();
  renderViewportLegend();
  renderResultControls();
  renderDiagnostics();
  renderIssues();
  renderBuildIssues();
  renderProperties();
  renderScriptSelection();
  renderCaseInputs();
  renderCanvas();
  paneResizing.sync();
  restoreFocus(focus);
}

// Controls rebuilt on every render carry a stable data-focus-key so the element
// that replaces them can be found again.
function captureFocus() {
  const active = document.activeElement;
  const key = active?.dataset?.focusKey;
  if (!key) {
    return null;
  }
  return {
    key,
    start: typeof active.selectionStart === "number" ? active.selectionStart : null,
    end: typeof active.selectionEnd === "number" ? active.selectionEnd : null
  };
}

function restoreFocus(focus) {
  if (!focus) {
    return;
  }
  // Something else claimed focus during the render - leave it alone.
  if (document.activeElement && document.activeElement !== document.body) {
    return;
  }
  // Focus keys are plain ASCII, so the fallback needs no escaping of its own.
  const escape = globalThis.CSS?.escape ?? ((value) => value);
  const next = document.querySelector(`[data-focus-key="${escape(focus.key)}"]`);
  if (!next) {
    return;
  }
  next.focus({ preventScroll: true });
  if (focus.start !== null && typeof next.setSelectionRange === "function") {
    try {
      next.setSelectionRange(focus.start, focus.end);
    } catch {
      // Some input types reject selection ranges; focus alone is the point.
    }
  }
}

// The rail's own chrome: whether it and its toggle are shown, and the header
// with them. There is no tab strip any more - the rail is one scrollable column
// whose sections do not swap, so nothing here claims a "current" lens.
function renderRailChrome() {
  const view = currentWorkspace();
  dom.taskRail.hidden = !view.railVisible;
  dom.displayPalette.hidden = currentState.embed;
  if (dom.displayPalette.hidden) dom.displayPalette.open = false;
  dom.reviewDrawer.hidden = isBuildMode() || currentState.embed;
  dom.railToggle.hidden = !view.railToggleVisible;
  dom.railToggle.setAttribute("aria-expanded", String(railExpanded));
  dom.railToggle.textContent = railExpanded ? "\u2039" : "\u203a";
  dom.railToggle.title = railExpanded ? "Hide controls" : "Show controls";
  dom.railToggle.setAttribute("aria-label", dom.railToggle.title);
  document.body.dataset.railOpen = String(railExpanded);
  dom.appHeader.hidden = !view.headerVisible;
  dom.buildDisplay.hidden = !isBuildMode();
  if (isBuildMode()) {
    if (colorBlock.parentElement !== dom.buildDisplay) dom.buildDisplay.append(colorBlock, dom.objectsSection);
  } else {
    if (colorBlock.parentElement !== colorHome) colorHome.insertBefore(colorBlock, colorNext);
    if (dom.objectsSection.parentElement !== objectsHome) objectsHome.append(dom.objectsSection);
  }
}

function openProcessDialog(opener) {
  processDialogOpener = opener;
  dom.processDialog.showModal();
  render();
}

dom.processOpen.addEventListener('click', () => openProcessDialog(dom.processOpen));
dom.processRun.addEventListener('click', () => void runHydraulics());
dom.processDialog.addEventListener('close', () => {
  const opener = processDialogOpener === dom.processOpen ? dom.processOpen : dom.processSchematic.querySelector('[data-process-open]');
  if (opener && !opener.closest('[hidden]')) opener.focus({ preventScroll: true });
});
dom.processDialog.addEventListener('click', event => {
  if (event.target !== dom.processDialog) return;
  const bounds = dom.processDialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dom.processDialog.close();
});

function renderProcessSchematic() {
  const scene = currentBundle?.scene;
  const identity = scene?.process?.schematic ? `${scene.search?.candidate_id ?? ''}|${scene.process.bound_fingerprint}|${scene.process.operation}` : null;
  if (processScene !== identity) {
    processScene = identity;
    selectedProcessComponent = null;
    dom.processDialog.close();
  }
  const dialogFocus = dom.processDialog.contains(document.activeElement) ? document.activeElement.dataset.focusKey : null;
  dom.processSchematic.replaceChildren();
  dom.processDrawing.replaceChildren();
  dom.processSection.hidden = !scene?.process?.schematic;
  if (dom.processSection.hidden) return;
  try {
    const model = processSchematicModel(scene), pid = Boolean(model.graph.pid);
    if (dom.processTitle) dom.processTitle.textContent = pid ? 'P&ID' : 'Process schematic';
    if (dom.processClose) dom.processClose.setAttribute('aria-label', pid ? 'Close P and ID' : 'Close process schematic');
    const selectedIds = new Set(currentState.selectedObjectIds);
    const linked = node => node.element_ids.some(id => selectedIds.has(resolveEntityObjectId(currentState, `element:${id}`)));
    const selectedPipe = model.nodes.find(linked), chosen = model.items.find(node => node.id === selectedProcessComponent);
    if (selectedPipe && !chosen?.element_ids.some(id => selectedPipe.element_ids.includes(id))) selectedProcessComponent = selectedPipe.id;
    else if (!selectedPipe && chosen?.element_ids.length) selectedProcessComponent = null;
    const note = document.createElement('p');
    note.className = 'search-note';
    note.textContent = `${model.graph.network_id} | ${model.solver ?? 'Not evaluated'}. ${studio.available && dom.codeText.value !== studio.diskCode ? 'Pending edits: drawing shows the last executed model.py. ' : ''}${pid
      ? 'Open the P&ID to inspect equipment, port values and declared control signals. Selecting a pipe or its transmitter links to the 3D route.'
      : 'Select a pipe tag to highlight its route and fluid results. This schematic has no instruments or control signals.'}`;
    if (!model.evaluated && scene.process.evaluation_status) note.textContent += ` Hydraulics: ${scene.process.evaluation_status.replaceAll('_', ' ')}.`;
    if (scene.process.error) note.textContent += ` ${scene.process.error}`;
    dom.processSchematic.append(note);
    {
      const open = document.createElement('button');
      open.type = 'button'; open.textContent = pid ? 'Open P&ID' : 'Open schematic'; open.dataset.processOpen = '';
      open.dataset.focusKey = 'process:open'; open.setAttribute('aria-haspopup', 'dialog');
      open.addEventListener('click', () => openProcessDialog(open));
      dom.processSchematic.append(open);
    }
    for (const [host, scope] of [[dom.processSchematic, 'rail'], ...(dom.processDialog.open ? [[dom.processDrawing, 'dialog']] : [])]) {
      if (scope === 'dialog') {
        const status = document.createElement('p'); status.className = 'search-note'; status.textContent = note.textContent;
        host.append(status);
      }
      const downloadButton = document.createElement('button');
      downloadButton.type = 'button'; downloadButton.textContent = 'Download SVG';
      downloadButton.dataset.processDownload = ''; downloadButton.dataset.focusKey = `process:${scope}:download`;
      downloadButton.addEventListener('click', () => download(new Blob([processSchematicSvg(model, selectedProcessComponent)], { type: 'image/svg+xml' }), pid ? 'process-pid.svg' : 'process-schematic.svg'));
      const diagram = new DOMParser().parseFromString(processSchematicSvg(model, selectedProcessComponent), 'image/svg+xml');
      if (diagram.querySelector('parsererror')) throw new Error('Process schematic contains invalid drawing text.');
      const svg = document.importNode(diagram.documentElement, true);
      svg.classList.add('process-schematic-svg');
      for (const button of svg.querySelectorAll('[data-process-component]')) {
        const node = model.items[Number(button.dataset.processComponent)];
        button.dataset.focusKey = `process:${scope}:component:${button.dataset.processComponent}`;
        const select = () => {
          selectedProcessComponent = node.id;
          dispatch({ type: 'selectObjects', objectIds: node.element_ids.map(id => resolveEntityObjectId(currentState, `element:${id}`)).filter(Boolean) });
          const controller = ['PIC', 'FIC'].includes(node.instrumentKind);
          const type = controller ? null : node.kind === 'pipe' || node.instrumentKind === 'FT' ? 'fluid_velocity' : 'fluid_pressure';
          const overlay = (scene.overlays ?? []).find(item => type && item.data?.result_type === type && item.data?.basis === scene.process.basis);
          const field = (scene.result_fields ?? []).find(item => overlay && item.overlay_id === overlay.id);
          if (field) {
            dispatch({ type: 'setActiveLoadCase', loadCase: model.operation });
            dispatch({ type: 'setActiveResultState', resultStateId: null });
            dispatch({ type: 'setColorChannel', colorChannel: 'results' });
            dispatch({ type: 'setColoringField', fieldId: field.id });
            dispatch({ type: 'setColoringComponent', component: 'magnitude' });
          } else {
            dispatch({ type: 'setColorChannel', colorChannel: 'model' });
            dispatch({ type: 'setActiveResultState', resultStateId: null });
            dispatch({ type: 'setActiveGeometryState', geometryStateId: null });
            for (const layer of Object.values(currentState.layers ?? {})) if (layer.category === 'results') {
              dispatch({ type: 'setLayerVisibility', layerId: layer.id, visible: false });
            }
          }
          drawSearchAnnotations([]);
          render();
        };
        button.addEventListener('click', select);
        button.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(); }
        });
      }
      const scroll = document.createElement('div');
      scroll.className = 'process-drawing-scroll'; scroll.append(svg);
      host.append(downloadButton, scroll);
      const node = model.items.find(item => item.id === selectedProcessComponent);
      if (node) {
        const detail = document.createElement('div');
        detail.className = 'process-component-detail'; detail.dataset.processDetail = '';
        detail.setAttribute('aria-live', 'polite');
        const heading = document.createElement('h3'); heading.textContent = node.displayTag ?? node.id;
        detail.append(heading);
        for (const value of processComponentDetails(model, node)) {
          const line = document.createElement('p'); line.textContent = value; detail.append(line);
        }
        host.append(detail);
      }
      for (const check of model.failures.filter(check => !model.nodes.some(node => node.failures.includes(check)))) {
        const failure = document.createElement('p'); failure.className = 'search-check search-fail';
        failure.textContent = processFailureReason(check); host.append(failure);
      }
    }
    if (dialogFocus) dom.processDrawing.querySelector(`[data-focus-key="${CSS.escape(dialogFocus)}"]`)?.focus({ preventScroll: true });
  } catch (error) {
    selectedProcessComponent = null;
    const message = document.createElement('p'); message.setAttribute('role', 'alert'); message.textContent = error.message;
    dom.processSchematic.replaceChildren(message);
    dom.processDialog.close();
  }
}

function renderSelectionTools() {
  dom.selectionTools.hidden = currentState.embed;
  const selected = currentState.selectedObjectIds?.length > 0;
  for (const button of dom.selectionTools.querySelectorAll("[data-selection-action]")) {
    const action = button.dataset.selectionAction;
    button.disabled = !selected && !["find", "restoreVisibility"].includes(action);
    if (action === "focus") button.setAttribute("aria-checked", String(Boolean(currentState.focusSelection && selected)));
  }
  dom.canvas.dataset.focusSelection = String(Boolean(currentState.focusSelection && selected));
}

dom.selectionTools.addEventListener("click", event => {
  const action = event.target.closest("[data-selection-action]")?.dataset.selectionAction;
  if (!action) return;
  if (action === "find") {
    closeSelectOther();
    openFind();
    dom.searchInput.focus();
    return;
  }
  if (action === "focus") dispatch({ type: "setFocusSelection", enabled: !currentState.focusSelection });
  else if (action === "cut") {
    const box = sectionBoxAroundSelection(currentState);
    if (!box) return;
    dispatch({ type: "applySectionBox", sectionBox: box });
  } else dispatch({ type: action });
  render();
  dom.canvas.focus({ preventScroll: true });
});
dom.selectionTools.addEventListener("pointerover", closePickList);
dom.selectionTools.addEventListener("focusin", closePickList);

function renderSavedViews() {
  dom.savedViews.replaceChildren();
  const saveButton = document.createElement("button");
  saveButton.type = "button";
  saveButton.textContent = "Save Current View";
  saveButton.dataset.focusKey = "saved-view:save";
  saveButton.addEventListener("click", () => {
    const name = `View ${savedViews.length + 1}`;
    savedViews.push(saveViewState(currentState, name));
    render();
  });
  dom.savedViews.append(saveButton);
  for (const [index, view] of savedViews.entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = view.name;
    button.dataset.focusKey = `saved-view:${index}`;
    button.addEventListener("click", () => {
      dispatch({ type: "restoreViewState", view });
      selectedObjectId = currentState.selectedObjectIds[0] ?? null;
      render();
    });
    dom.savedViews.append(button);
  }
}


// The one permanent line. Everything on it describes the session rather than a
// panel, which is why none of it belongs to the rail: the rail is hidden in
// Build mode and gone entirely in a narrow window, and the unit chip governing
// every readout on screen went with it.
function renderStatusStrip() {
  dom.statusStrip.hidden = currentState.embed;
  renderStatusChip();
  renderSolverFact();
  renderApplicabilityFact();
  renderDiscretisationCheck();
  renderBalanceCheck();
  renderMeshPanel();
  // The disclosure is worth opening for the mesh check, the balance or the mesh
  // diagnostics, and for nothing else. All describe how the numbers on screen
  // were produced; none is a verdict, so none joins the permanent line, which
  // is kept for facts about the session rather than diagnostics about the solve.
  dom.analysisSummary.hidden = currentState.embed || (dom.discretisationCheck.hidden && dom.balanceCheck.hidden && dom.meshReview.hidden);
  syncAnalysisDock();
  renderSelectionFact();
  dom.stripUnits.replaceChildren(...(currentState.embed ? [] : [unitSystemChip()]));
}

function renderSolverFact() {
  const label = solverProvenanceLabel(currentState.review);
  dom.solverFact.hidden = !label;
  dom.solverFact.textContent = label;
  dom.solverFact.title = label ? "Solver, runtime version and load cases behind this review" : "";
}

// Whether the stress currently colouring the scene is code stress is the one
// fact that decides if a number on screen may be used for a pipe. It was
// rendered only into the viewport legend - 0.72rem, bottom-left, inside a
// 15rem slab - which made the most consequential sentence in the product the
// quietest thing on screen, while a folder path in the header rendered at
// 0.83rem as its peer. It now sits in the status strip beside the verdict, at
// strip weight, and never inside a disclosure. Deliberately not gated on the
// Results layer being visible: the caveat is about the number, not the pixels,
// and hiding it because someone toggled a display body is how a compliance
// notice becomes a compliance failure.
function renderApplicabilityFact() {
  const notice = getComplianceNotice(currentState);
  dom.applicabilityFact.hidden = !notice;
  if (!notice) return;
  dom.applicabilityFact.textContent = notice;
  dom.applicabilityFact.title =
    /^(OpenModelica|pandapipes)\b/.test(notice)
      ? "Pressure and velocity come from the retained steady fluid evaluation. Structural fields come from Code_Aster."
      : "The selected result has the applicability stated here; a displayed field alone does not establish code compliance.";
  dom.applicabilityFact.setAttribute("role", "note");
}

// What is selected, said once for the whole selection. The inspector describes
// the primary object only, and says nothing at all about the other five when a
// legend chip or a group header selects a set - so a multi-select was invisible
// outside the 3D view that drew it.
function renderSelectionFact() {
  const ids = currentState.selectedObjectIds ?? [];
  dom.selectionFact.hidden = ids.length < 2;
  if (ids.length < 2) return;
  const primaryId = selectedObjectId ?? ids[0];
  const primary = currentState.objects.find((obj) => obj.id === primaryId);
  const name = primary?.name || primaryId;
  dom.selectionFact.textContent = ids.length > 1 ? `${name} · ${ids.length} selected` : name;
  dom.selectionFact.title = `${ids.length} object${ids.length === 1 ? "" : "s"} selected`;
}

// One status chip, drawn from one view model. The studio and the published
// review used to build this DOM in two separate functions with two vocabularies
// and a copy-pasted badge/alert/clock recipe, so the chip could be styled by one
// path and not the other. The vocabularies stay different on purpose - a solve
// lifecycle is not an analysis status - but they are data now, and there is one
// place that turns them into a chip.
function renderStatusChip() {
  dom.statusChip.replaceChildren();
  const isProject = studio.project && !currentState.embed;
  trackSolveClock(Boolean(isProject && (studio.solving || studio.preparing)));
  const model = isProject ? projectStatusChipModel() : reviewStatusChipModel();
  if (!model) {
    dom.statusChip.hidden = true;
    return;
  }
  drawStatusChip(model);
}

// A published review: what the solver made of the model, and only its
// exceptions. A clean review is not news; a warning is.
function reviewStatusChipModel() {
  if (!studio.available && sourceView.preview && isBuildMode()) {
    return { status: "not_solved", alerts: ["Browser geometry preview"],
      ariaLabel: "Geometry preview, not evaluated by Code_Aster", onClick: () => void setMode("review") };
  }
  if (currentState.embed || !currentState.review) return null;
  const status = cockpitStatusViewModel(currentState.review);
  const edited = bundleSourceEdited();
  const analysisStatus = edited ? "stale" : String(status.analysisStatus);
  const alerts = [
    edited ? "Edited model · Code_Aster required" : null,
    status.warningCount > 0
      ? `${status.warningCount} warning${status.warningCount === 1 ? "" : "s"}`
      : null
  ].filter(Boolean);
  return {
    status: analysisStatus,
    alerts,
    clock: null,
    statusTarget: alerts.length > 0 ? "issues" : "colour",
    ariaLabel: `Analysis ${analysisStatus}${alerts.length > 0 ? `, ${alerts.join(", ")}` : ""} - show the review rail`,
    onClick: () => {
      railExpanded = true;
      // setMode owns the stage move. This used to assign the studio's own mode
      // field directly, which for a published bundle sitting in Build set the
      // wrong driver and did nothing at all, while the project chip had always
      // gone through setMode.
      void setMode("review").then(() => {
        render();
        // The rail is one column now: bring the section the chip is talking about
        // into view rather than claiming a lens.
        const section = alerts.length > 0 ? dom.issueList : dom.colorBy;
        if (alerts.length > 0) dom.reviewDrawer.open = true;
        else dom.colorBy.closest("details").open = true;
        section?.scrollIntoView?.({ block: "start" });
      });
    }
  };
}

// A studio project: where it is in the solve lifecycle. Never shown for a
// project that cannot solve and is not stale - there is no news in that.
function projectStatusChipModel() {
  if (!studio.project.solves && !studio.reviewStale) return null;
  const [status, alert] = studio.preparing
    ? ["preparing", "Importing the review"]
    : studio.solving
    ? ["solving", "Code_Aster is running"]
    : !studio.hasReview
      ? ["not_solved", null]
      : studio.reviewStale
        ? ["stale", "Model changed since the last solve"]
        : ["solved", null];
  const busy = studio.solving || studio.preparing;
  return {
    status,
    alerts: alert ? [alert] : [],
    clock: busy ? solveElapsedLabel() : null,
    statusTarget: null,
    // The clock is deliberately left out of the label: the chip is a button, not
    // a live region, but rebuilding it every second would still leave a screen
    // reader reading a running count if it ever became one.
    ariaLabel: `Review ${status.replaceAll("_", " ")}${alert ? `, ${alert}` : ""} - show the review`,
    onClick: () => void setMode("review")
  };
}

function drawStatusChip(model) {
  dom.statusChip.hidden = false;
  const verdict = document.createElement("span");
  verdict.className = "status-badge";
  verdict.dataset.status = model.status;
  verdict.textContent = model.status.replaceAll("_", " ");
  dom.statusChip.append(verdict);
  for (const label of model.alerts) {
    const alert = document.createElement("span");
    alert.className = "status-chip-alert";
    alert.textContent = label;
    dom.statusChip.append(alert);
  }
  if (model.clock) {
    const clock = document.createElement("span");
    clock.className = "status-chip-clock";
    clock.textContent = model.clock;
    dom.statusChip.append(clock);
  }
  if (model.statusTarget) dom.statusChip.dataset.statusTarget = model.statusTarget;
  else delete dom.statusChip.dataset.statusTarget;
  dom.statusChip.setAttribute("aria-label", model.ariaLabel);
  dom.statusChip.onclick = model.onClick;
}







// The colouring selector encodes the two channels as option values: a model
// mode carries MODEL_OPTION_PREFIX, a solver field is the field id verbatim
// (which already names its own namespace), and a legacy scene's results - a
// solver overlay with no catalogue entry to name - get the one stand-in value.
const MODEL_OPTION_PREFIX = "model:";
const LEGACY_RESULTS_OPTION = "results:legacy";

// One control for what colours the scene, and the legend for whichever channel
// owns it. The selector is pinned to the display strip rather than living in a
// task panel, so the channel is chosen independently of the lens you are in -
// the point of separating colouring from layer visibility.
function renderColorBy() {
  if (!dom.colorBy || !dom.colorLegend) return;
  dom.colorBy.replaceChildren();
  dom.colorLegend.replaceChildren();
  const channel = colorChannelOf(currentState);

  const modelOptions = MODEL_COLOR_MODES.map((mode) => ({
    id: `${MODEL_OPTION_PREFIX}${mode.id}`,
    label: mode.label,
    group: "Model"
  }));
  const fieldOptions = getFieldOptions(currentState).filter(field => !isBuildMode() || isBuildHydraulicField(currentState, field.field)).map((field) => ({
    id: field.id,
    label: field.label,
    group: "Results"
  }));
  // A legacy scene colours by a solver overlay with no field catalogue to name,
  // so the Results group would otherwise be empty while the channel is results.
  // One option stands in for it, labelled by the field actually tinting.
  if (fieldOptions.length === 0 && channel === "results") {
    fieldOptions.push({
      id: LEGACY_RESULTS_OPTION,
      label: getScalarLegend(currentState)?.field ?? "Results",
      group: "Results"
    });
  }
  const activeFieldId = getActiveField(currentState)?.id;
  const selected = channel === "results"
    ? (fieldOptions.some((option) => option.id === activeFieldId) ? activeFieldId : fieldOptions[0]?.id)
    : `model:${currentState.modelColorBy ?? "default"}`;
  dom.colorBy.append(colorBySelect([...modelOptions, ...fieldOptions], selected));

  if (channel === "results") {
    const legend = getScalarLegend(currentState);
    const field = getActiveField(currentState);
    dom.fieldDetails.hidden = !field && !legend;
    dom.fieldDescription.textContent = field
      ? `${legend?.envelope ? "Derived" : "Solver"} field: ${field.label || field.id}. Support: ${field.support || "unspecified"}.`
      : (legend?.field ?? "");
    renderAveragingNote(legend);
    renderReferenceNote();
    renderEnvelopeNote(legend);
    if (!legend) dom.colorLegend.append(metaLine("No result field to colour by."));
    return;
  }
  dom.fieldDetails.hidden = true;
  const mode = currentState.modelColorBy ?? "default";
  if (mode !== "default") {
    dom.colorLegend.append(modelLegendChips(mode));
  }
}

// A grouped selector: the two channels are optgroups, so a model property and a
// solver field sit in one list with one current value.
function colorBySelect(options, selected) {
  const wrapper = document.createElement("div");
  wrapper.className = "field-select";
  const select = document.createElement("select");
  select.setAttribute("aria-label", "Colour the scene by");
  focusKeyFor(select, "Colour by");
  for (const group of ["Model", "Results"]) {
    const members = options.filter((option) => option.group === group);
    if (members.length === 0) continue;
    const optgroup = document.createElement("optgroup");
    optgroup.label = group;
    for (const option of members) {
      const element = document.createElement("option");
      element.value = option.id;
      element.textContent = option.label;
      element.selected = option.id === selected;
      optgroup.append(element);
    }
    select.append(optgroup);
  }
  select.addEventListener("change", () => {
    const value = select.value;
    if (value.startsWith(MODEL_OPTION_PREFIX)) {
      dispatch({ type: "setModelColorBy", colorBy: value.slice(MODEL_OPTION_PREFIX.length) });
    } else if (value === LEGACY_RESULTS_OPTION) {
      // The legacy Results stand-in: no field to choose, just the channel.
      dispatch({ type: "setColorChannel", colorChannel: "results" });
    } else {
      dispatch({ type: "setColoringField", fieldId: value });
    }
    render();
  });
  wrapper.append(select);
  return wrapper;
}

// What the model colours mean, and a way to select every element carrying one.
function modelLegendChips(mode) {
  const coloring = getModelColoring(currentState, mode);
  if (coloring.items.length === 0) {
    return metaLine("No model elements found.");
  }
  const container = document.createElement("div");
  container.className = "model-legend-list";
  container.setAttribute("role", "list");
  container.setAttribute("aria-label", `Colouring legend by ${mode}`);

  for (const item of coloring.items) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "model-legend-chip";
    chip.dataset.focusKey = `legend:${item.label}`;
    chip.setAttribute("role", "listitem");
    chip.title = `Click to select ${item.count} elements with ${mode} "${item.label}"`;

    const swatch = document.createElement("span");
    swatch.className = "model-legend-swatch";
    swatch.style.backgroundColor = item.color;

    const label = document.createElement("span");
    label.className = "model-legend-label";
    label.textContent = item.label;

    const tally = document.createElement("span");
    tally.className = "model-legend-tally";
    tally.textContent = String(item.count);

    chip.append(swatch, label, tally);
    chip.addEventListener("click", () => {
      dispatch({ type: "selectObjects", objectIds: item.objectIds });
      selectedObjectId = currentState.selectedObjectIds[0] ?? null;
      render();
    });
    container.append(chip);
  }
  return container;
}

function renderReactionTable() {
  dom.reactionTable.replaceChildren();
  const stateId = currentState.activeResultStateId;
  const rows = (currentState.review?.tables?.reactions?.rows ?? []).filter(row =>
    row.result_state_id === stateId && (!currentState.activeLoadCase || row.load_case === currentState.activeLoadCase));
  dom.reactionTable.parentElement.hidden = rows.length === 0;
  if (!rows.length) return;
  const table = document.createElement("table");
  const header = table.createTHead().insertRow();
  const columns = [["node_id", "Node"], ["support_ids", "Supports"],
    ["fx", "Fx", "N"], ["fy", "Fy", "N"], ["fz", "Fz", "N"],
    ["mx", "Mx", "N*m"], ["my", "My", "N*m"], ["mz", "Mz", "N*m"]];
  for (const [, label] of columns) {
    const cell = document.createElement("th"); cell.scope = "col"; cell.textContent = label; header.append(cell);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const [key, , unit] of columns) {
      const cell = tr.insertCell();
      if (key === "support_ids") {
        for (const id of row.support_ids ?? []) {
          const button = document.createElement("button");
          button.type = "button"; button.textContent = id;
          const objectId = contactObjectId(currentState, id);
          button.disabled = !objectId;
          button.dataset.focusKey = `reaction:${row.node_id}:${id}`;
          button.setAttribute("aria-pressed", String(currentState.selectedObjectIds.includes(objectId)));
          button.addEventListener("click", event => {
            dispatch({ type: "selectObject", objectId, additive: event.shiftKey }); render();
          });
          cell.append(button);
        }
      } else cell.textContent = unit ? formatQuantity(row[key], unit, getUnitSystem(currentState)) || "unavailable" : formatPropertyValue(row[key], key);
    }
  }
  dom.reactionTable.append(table);
}

function renderResultControls() {
  dom.resultControls.replaceChildren();
  dom.resultShape.replaceChildren();
  dom.hotspotList.replaceChildren();

  for (const [part, host] of [["table", dom.contactTable], ["display", dom.contactDisplay]]) {
    host.replaceChildren();
    const panel = renderContactReview(currentState, dispatch, render, part);
    host.hidden = !panel;
    if (panel) host.append(panel);
  }
  renderReactionTable();
  renderRunDiagram();
  dom.reviewTally.textContent = reviewTallyLabel();
  const loadCases = getLoadCaseOptions(currentState);
  const resultStates = getResultStateOptions(currentState);
  // Case already navigates between solves. Step is only useful when that case
  // has several increments (or the states have no case attribution).
  const caseResultStates = resultStates.filter((entry) =>
    !currentState.activeLoadCase || !entry.loadCase || entry.loadCase === currentState.activeLoadCase);
  const geometryStates = getGeometryStateOptions(currentState);
  const fieldOptions = getFieldOptions(currentState);
  if (
    loadCases.length === 0 &&
    resultStates.length === 0 &&
    geometryStates.length === 0 &&
    fieldOptions.length === 0
  ) {
    dom.resultControls.append(metaLine("No Code_Aster result overlays."));
    return;
  }

  // The field itself is chosen in the pinned "Colour by" control; what is left
  // here are the refinements that hang off it - the case and the component.
  const showComponent = colorChannelOf(currentState) === "results" && fieldOptions.length > 0 && componentIsSelectable(currentState);
  if (loadCases.length > 0) {
    dom.resultControls.append(
      propertyRow(
        "Case",
        plainSelect(currentState.activeLoadCase ?? loadCases[0].id, loadCases, (value) => {
          dispatch({ type: "setActiveLoadCase", loadCase: value });
          render();
        })
      )
    );
  }
  if (showComponent) {
    const componentLabels = {
      magnitude: "Magnitude",
      N: "N (Axial Force)",
      VY: "VY (Shear Force Y)",
      VZ: "VZ (Shear Force Z)",
      MT: "MT (Torsion)",
      MFY: "MFY (Bending Moment Y)",
      MFZ: "MFZ (Bending Moment Z)"
    };
    const components = (getActiveField(currentState)?.components ?? ["magnitude"]).map((id) => ({
      id,
      label: componentLabels[id] ?? id
    }));
    dom.resultControls.append(
      propertyRow(
        "Component",
        plainSelect(getActiveComponent(currentState), components, (value) => {
          dispatch({ type: "setColoringComponent", component: value });
          render();
        })
      )
    );
  }
  // A staged contact review navigates by load-path stage instead. The flat
  // dropdown lists every converged increment, so a five-stage cycle arrived as
  // fifty-one near-identical rows in a menu and the stage a reviewer was
  // actually asking about was nowhere in it.
  const stagedContactReview = isContactReview(currentState) && getStageGroups(currentState).length > 1;
  if (stagedContactReview) {
    const nav = contactStageNav(currentState, dispatch, render);
    if (nav) {
      dom.resultControls.append(railGroup("Load path", `${getStageGroups(currentState).length} stages`));
      dom.resultControls.append(nav.nav);
      dom.resultControls.append(nav.steps);
    }
  } else if (caseResultStates.length > 1) {
    dom.resultControls.append(
      propertyRow(
        "Step",
        plainSelect(currentState.activeResultStateId ?? caseResultStates[0].id, caseResultStates, (value) => {
          dispatch({ type: "setActiveResultState", resultStateId: value });
          render();
        })
      )
    );
  }

  const hasDeformation = geometryStates.length > 0 || isContactReview(currentState);
  if (hasDeformation) dom.resultShape.append(railGroup("Deformation"));
  // A contact review draws its own shape and offers no deformed state. A review
  // that merely lists its shoes keeps the control: the table is not the subject.
  if (!isContactReview(currentState) && geometryStates.length > 1) {
    dom.resultShape.append(
      propertyRow(
        "Deformed state",
        plainSelect(currentState.activeGeometryStateId ?? geometryStates[0].id, geometryStates, (value) => {
          stopDeformationAnimation();
          dispatch({ type: "setActiveGeometryState", geometryStateId: value });
          render();
        })
      )
    );
  }
  if (hasDeformation) {
    const deformation = deformationControl();
    deformation.title = geometryStates.find((entry) => entry.id === currentState.activeGeometryStateId)?.label
      ?? geometryStates[0]?.label ?? "Visual deformation scale (display only)";
    dom.resultShape.append(propertyRow("Scale", deformation));
  }
  dom.resultShape.append(filtersDrawer());

  const hotspots = getHotspots(currentState);
  dom.hotspotList.append(railGroup("Hotspots", hotspotTally(hotspots)));
  if (hotspots.length === 0) {
    const empty = document.createElement("div");
    empty.className = "meta";
    empty.textContent = "No hotspots above threshold.";
    dom.hotspotList.append(empty);
    return;
  }
  const legend = getScalarLegend(currentState);
  const activeIndex = getFindingIndex(currentState);
  // Which result step governed each element, when an envelope is colouring the
  // scene. Without it the list says what the worst value was and not which load
  // step produced it, which sends the reviewer back to the dropdown to find out.
  const winners = getEnvelopeWinners(currentState);
  for (const [position, hotspot] of hotspots.entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hotspot-row";
    // The walk reports where it is. A worst-first list of forty without a
    // position is a list; with "7 of 40" it is a review, because the reviewer
    // can tell whether they are nearly done.
    if (hotspot.objectId === currentState.activeFindingObjectId) {
      button.classList.add("hotspot-active");
      button.setAttribute("aria-current", "true");
    }
    button.dataset.hotspotIndex = String(position);
    button.dataset.focusKey = `hotspot:${hotspot.objectId ?? ""}:${hotspot.elementId ?? ""}:${hotspot.rowIndex ?? ""}:${hotspot.subpointIndex ?? ""}`;
    const identity = hotspot.elementId
      ? ` ${hotspot.elementId} row ${hotspot.rowIndex ?? "?"} subpoint ${hotspot.subpointIndex ?? "?"}`
      : "";
    const magnitude = formatQuantity(hotspot.value, hotspot.unit, getUnitSystem(currentState));
    // The dot is the colour the scene painted this value, off the same ramp, so
    // a row in the list and a spot on the model are recognisably the same thing.
    const dot = document.createElement("span");
    dot.className = "hotspot-dot";
    const color = colorForScalarValue(hotspot.value, legend);
    if (color !== null) dot.style.background = hexColor(color);
    const name = document.createElement("span");
    name.className = "hotspot-name";
    name.textContent = `${hotspot.objectName}${identity} `;
    const value = document.createElement("span");
    value.className = "hotspot-value";
    value.textContent = hotspot.utilization !== null ? `${magnitude} ` : magnitude;
    button.append(dot, name, value);
    if (hotspot.utilization !== null) {
      const utilization = document.createElement("span");
      utilization.className = "hotspot-util";
      utilization.textContent = `u=${formatUtilization(hotspot.utilization)}`;
      button.append(utilization);
    }
    if (winners?.winners?.[hotspot.objectId]) {
      const step = winners.resultStates.find((candidate) => candidate.id === winners.winners[hotspot.objectId]);
      const governing = document.createElement("span");
      governing.className = "hotspot-step";
      governing.textContent = step?.label ?? winners.winners[hotspot.objectId];
      governing.title = "The result step that produced this element's envelope value";
      button.append(governing);
    }
    if (hotspot.objectId === currentState.activeFindingObjectId && activeIndex >= 0) {
      const position_ = document.createElement("span");
      position_.className = "hotspot-position";
      position_.textContent = `${activeIndex + 1}/${hotspots.length}`;
      button.append(position_);
    }
    // A disposition can hang off a finding, not only off a generated clash. That
    // is the join the whole piping category is missing: nothing can say "this
    // element, this component, this result step, was examined and waived".
    const subject = activeFindingSubject(hotspot);
    const disposition = subject ? dispositionFor(currentState, subject.subjectId) : null;
    if (subject) {
      const record = document.createElement("span");
      record.className = `hotspot-disposition disposition-${disposition?.status ?? "none"}`;
      record.textContent = disposition
        ? reviewStatus(disposition.status)?.label ?? disposition.status
        : "unreviewed";
      button.append(record);
    }
    button.addEventListener("click", () => {
      selectedObjectId = hotspot.objectId;
      dispatch({ type: "focusFinding", objectId: hotspot.objectId });
      render();
    });
    dom.hotspotList.append(button);
  }
}

// The cut-off is stated on the heading as well as on the control, so folding the
// filters away never hides what the list is filtered by.
function hotspotTally(hotspots) {
  const stored = currentState.resultThreshold;
  if (!(Number(stored) > 0)) {
    return `${hotspots.length}`;
  }
  const unit = getScalarLegend(currentState)?.unit ?? "";
  return `${hotspots.length} above ${formatQuantity(stored, unit, getUnitSystem(currentState))}`;
}

// Thresholds and vector scales are set once and then in the way. Folded by
// default: the cut-off is restated in the summary and in the Hotspots heading,
// so nothing about what is being filtered depends on opening this.
let resultFiltersOpen = false;

function filtersDrawer() {
  const drawer = document.createElement("details");
  drawer.className = "strip-drawer";
  drawer.dataset.resultFilters = "";
  drawer.open = resultFiltersOpen;
  drawer.addEventListener("toggle", () => {
    resultFiltersOpen = drawer.open;
  });

  const summary = document.createElement("summary");
  summary.append("Filters & vectors");
  const state = document.createElement("span");
  state.className = "drawer-state";
  state.textContent = vectorScaleSummary();
  if (state.textContent) summary.append(state);
  const hasUtilization = Number(currentState.utilizationThreshold) > 0
    || getHotspots(currentState).some((finding) => finding.utilization !== null);

  // append() stringifies a null child into a literal "null" text node, and both
  // of these controls are absent whenever there is no scalar legend to scale or
  // nothing left above the threshold.
  drawer.append(
    ...[
      summary,
      scaleControls(),
      thresholdControl(),
      hasUtilization ? numericControl("Utilization threshold", currentState.utilizationThreshold ?? "", "0.05", (value) => {
        dispatch({ type: "setUtilizationThreshold", threshold: value });
        render();
      }) : null,
      selectFindingsControl(),
      rangeControl(
      `Displacement vector scale ${formatScale(currentState.resultVectorScales?.displacement ?? 1)}x`,
      currentState.resultVectorScales?.displacement ?? 1,
      0,
      20,
      0.5,
      (value) => {
        dispatch({ type: "setDisplacementVectorScale", scale: value });
        render();
      },
      "Displacement vector scale"
    ),
    rangeControl(
      // Its own control on purpose: a moment is not a force, and one shared
      // scale let whichever family had the larger numbers hide the other.
      `Moment vector scale ${formatScale(currentState.resultVectorScales?.moment ?? 1)}x`,
      currentState.resultVectorScales?.moment ?? 1,
      0,
      5,
      0.25,
      (value) => {
        dispatch({ type: "setMomentVectorScale", scale: value });
        render();
      },
      "Moment vector scale"
    ),
    rangeControl(
      `Reaction vector scale ${formatScale(currentState.resultVectorScales?.reaction ?? 1)}x`,
      currentState.resultVectorScales?.reaction ?? 1,
      0,
      5,
      0.25,
      (value) => {
        dispatch({ type: "setReactionVectorScale", scale: value });
        render();
      },
      "Reaction vector scale"
    )
    ].filter(Boolean)
  );
  return drawer;
}

function vectorScaleSummary() {
  const scales = [
    ["Displacement", currentState.resultVectorScales?.displacement ?? 1],
    ["Moment", currentState.resultVectorScales?.moment ?? 1],
    ["Reaction", currentState.resultVectorScales?.reaction ?? 1]
  ];
  return scales.filter(([, scale]) => scale !== 1)
    .map(([label, scale]) => `${label} \u00d7${formatScale(scale)}`).join(" \u00b7 ");
}

// The threshold filters the field that is currently colouring the scene, so it
// is denominated in that field's unit - and typed in whatever the unit chip is
// showing. The value reaching state is always the stored one: a threshold read
// in MPa but compared against pascals would silently filter out everything.
function thresholdControl() {
  const legend = getScalarLegend(currentState);
  if (!legend && !(Number(currentState.resultThreshold) > 0)) return null;
  const unit = legend?.unit ?? "";
  const system = getUnitSystem(currentState);
  const suffix = isConvertible(unit) ? ` (${displayUnit(unit, system)})` : unit ? ` (${unit})` : "";
  const stored = currentState.resultThreshold;
  const shown = Number.isFinite(Number(stored)) && stored !== null ? toDisplay(stored, unit, system) : "";
  const step = toDisplay(STORED_THRESHOLD_STEP_PA, unit === "Pa" ? unit : "", system) || 1;
  return numericControl(
    `Stress threshold${suffix}`,
    shown,
    String(step),
    (value) => {
      const typed = String(value).trim();
      dispatch({ type: "setResultThreshold", threshold: typed === "" ? 0 : toStored(typed, unit, system) });
      render();
    },
    "Stress threshold"
  );
}

// One megapascal, the granularity an engineer nudges a stress cut-off by.
const STORED_THRESHOLD_STEP_PA = 1e6;

// Band count and typed bounds. AutoPIPE's six hard-coded bands are the
// most-cited complaint in this category, and the reason is not that six is the
// wrong number: it is that 0.15 and 0.25 got different colours while 0.85 and
// 0.95 got the same one - resolution spent where nothing happens and taken away
// from where acceptance limits live. So the count is a control, and the default
// stays continuous so nobody's existing reading of a bundle changes under them.
function scaleControls() {
  const legend = getScalarLegend(currentState);
  if (!legend) {
    return null;
  }
  const group = document.createElement("div");
  group.className = "scale-controls";

  const bands = document.createElement("label");
  bands.className = "scale-band-label";
  bands.textContent = "Bands";
  const select = document.createElement("select");
  select.dataset.focusKey = "legend-bands";
  select.setAttribute("aria-label", "Colour band count");
  for (const count of BAND_COUNT_CHOICES) {
    const option = document.createElement("option");
    option.value = String(count);
    option.textContent = count === 0 ? "continuous" : String(count);
    option.selected = Number(currentState.legendBands ?? 0) === count;
    select.append(option);
  }
  select.addEventListener("change", () => {
    dispatch({ type: "setLegendBands", bands: Number(select.value) });
    render();
  });
  bands.append(select);
  group.append(bands);

  const system = getUnitSystem(currentState);
  const unit = legend.unit ?? "";
  const overridden = isRangeOverridden(legend);
  const min = toDisplay(legend.range?.min ?? 0, unit, system);
  const max = toDisplay(legend.range?.max ?? 0, unit, system);

  // Bounds are typed in display units and stored in the field's own, exactly
  // as the threshold is: a max read in MPa and compared against pascals would
  // silently clip the whole field.
  const labels = formatNumberSeries([min, max]);
  for (const [bound, value] of [["min", min], ["max", max]]) {
    const field = document.createElement("label");
    field.className = "scale-bound-label";
    field.textContent = bound === "min" ? "From" : "To";
    const input = document.createElement("input");
    input.type = "number";
    input.step = "any";
    input.value = labels[bound === "min" ? 0 : 1];
    input.title = String(value);
    input.dataset.focusKey = `legend-range-${bound}`;
    input.setAttribute("aria-label", `Legend ${bound}`);
    input.addEventListener("change", () => {
      const next = { min, max, [bound]: Number(input.value) };
      dispatch({
        type: "setLegendRange",
        range: {
          min: isConvertible(unit) ? toStored(next.min, unit, system) : next.min,
          max: isConvertible(unit) ? toStored(next.max, unit, system) : next.max
        }
      });
      render();
    });
    field.append(input);
    group.append(field);
  }

  const actions = document.createElement("div");
  actions.className = "scale-actions";
  // "Nice" rounds both ends so the band increments are round too, which is the
  // difference between a legend reading 0/50/100/150 and one reading 0/6.7/13.3.
  const nice = document.createElement("button");
  nice.type = "button";
  nice.className = "bar-button";
  nice.dataset.focusKey = "legend-nice";
  nice.textContent = "Round bounds";
  nice.title = "Snap both ends to round numbers so the band increments are round";
  nice.addEventListener("click", () => {
    const snapped = niceBounds(min, max, Number(currentState.legendBands ?? 0));
    dispatch({
      type: "setLegendRange",
      range: {
        min: isConvertible(unit) ? toStored(snapped.min, unit, system) : snapped.min,
        max: isConvertible(unit) ? toStored(snapped.max, unit, system) : snapped.max
      }
    });
    render();
  });
  actions.append(nice);
  if (overridden || Number(currentState.legendBands ?? 0) > 0) {
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "bar-button";
    reset.dataset.focusKey = "legend-reset";
    reset.textContent = "Reset";
    reset.title = "Return the ramp to the field's own range, continuously scaled";
    reset.addEventListener("click", () => {
      dispatch({ type: "resetLegendScale" });
      render();
    });
    actions.append(reset);
  }
  group.append(actions);
  return group;
}

// AutoPIPE turns a result filter into a selection, so the filtered set can then
// scope a report as well as a list. Without that the threshold and the report
// are two independent decisions about the same question.
function selectFindingsControl() {
  const findings = getFindings(currentState);
  if (findings.length === 0) {
    return null;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "bar-button select-findings";
  button.dataset.focusKey = "select-findings";
  button.textContent = `Select ${findings.length} finding${findings.length === 1 ? "" : "s"}`;
  button.title = "Select every finding the current thresholds leave, so the review tables can be scoped to them";
  button.addEventListener("click", () => {
    selectedObjectId = findings[0].objectId;
    dispatch({ type: "selectObjects", objectIds: findings.map((finding) => finding.objectId) });
    dispatch({ type: "setActiveFinding", objectId: findings[0].objectId });
    render();
  });
  return button;
}

function renderHeader() {
  // A studio's live build bundle has no review to name it: show the model, not the scene id.
  dom.sceneTitle.textContent = searchManifest
    ? `${currentBundle?.scene.search?.candidate_id ?? "Search history"} · ${currentState.review?.project_name ?? "Reference geometry"}`
    : (!studio.project && bundleTitles.get(bundleKey(currentBundleUrl)))
    || (currentState.review?.project_name
      ?? String(currentState.sceneId ?? "").replace(/^scene:/, ""));
  // The picker is the visible title when multiple published examples are available.
  dom.sceneTitle.classList.toggle("visually-hidden", !dom.bundlePicker.hidden);
  // Deliberately no units here. This printed the bundle's storage units
  // (m / N / Pa) while every readout on screen follows the unit chip, which
  // defaults to mm / MPa - so the header asserted Pa in the same eyeful as the
  // legend's MPa. The chip is the one place display units are stated.
  // A review without a design standard is the normal case now that code checks
  // are gone; printing the separator regardless left a dangling "· Revision 0".
  dom.sceneMeta.textContent = currentState.review
    ? [currentState.review.model_standard, `Revision ${currentState.review.model_revision}`]
        .filter(Boolean)
        .join(" · ")
    : `${currentState.objects.length} objects | ${currentState.issues.length} issues`;
  dom.reportLink.hidden = !currentState.review;
  if (currentState.review) {
    dom.reportLink.href = `${currentBundleUrl}/index.html`;
    dom.reportLink.onclick = event => {
      event.preventDefault();
      void openReport(dom.reportLink.href).catch(error => setStatus(error.message, true));
    };
    // The report prints stored SI so it stays byte-comparable with the CSVs and
    // review.json beside it; this viewer converts for display. Said on the way
    // out as well as on arrival, because a reader who has already crossed has
    // no reason to re-read the paragraph that explains the difference.
    dom.reportLink.title =
      "Engineering review tables. Printed in stored SI units (m, Pa, N), not the display units used here.";
    dom.reportLink.setAttribute(
      "aria-label",
      "Report - engineering review tables, printed in stored SI units rather than the display units used here"
    );
  } else {
    dom.reportLink.removeAttribute("href");
    dom.reportLink.onclick = null;
  }
}

function renderDisplayStrip() {
  dom.displayStrip.hidden = currentState.embed;
  // The floating palette reuses the same visibility controls and live scene.
  renderColorBy();
  renderBodyList();
  renderOverlayList();
  renderProjectionNote();
  renderSectionProfile();
  renderFindPane();
  renderLayerTree(categorizeLayers(currentState.layers));
  renderCutViewControls();
  renderSavedViews();
  renderRailPopover();
}

// The bodies panel answers "what is drawn"; the coloring bar above the viewport
// answers "what does it mean". Keeping them apart is the ParaView split the
// layer-structure design record adopted, and it is why nothing here selects a
// field and nothing up there toggles a body.
// What population the number is a maximum over, in the same panel as what the
// field is. Averaging is the display setting that changes the answer - Nastran's
// own documentation notes Simcenter and Femap compute a "nodal average" in
// different orders, so the same model gives different numbers - and neither of
// those tools puts it in front of the reader.
function renderAveragingNote(legend) {
  const basis = getAveragingBasis(currentState, legend);
  dom.averagingNote.hidden = !basis;
  dom.averagingNote.textContent = basis ? `Value basis: ${basis}.` : "";
}

// The reference stress, stated beside the maximum it moderates. The maximum is
// a measured point and on its own is not a number anyone can act on, because a
// linear analysis grows a singularity with every refinement. The percentile is
// the same population asked a question that survives the mesh.
function renderReferenceNote() {
  dom.referenceNote.replaceChildren();
  const reference = getReferenceStress(currentState);
  dom.referenceNote.hidden = !reference;
  if (!reference) return;
  const system = getUnitSystem(currentState);

  const lead = document.createElement("span");
  lead.className = "reference-lead";
  lead.textContent = "Reference stress:";
  const parts = reference.percentiles.map((entry) =>
    `${formatQuantity(entry.value, reference.unit, system)} exceeded in ${formatPercent(entry.fraction)} of wall points`
  );
  const list = document.createElement("span");
  list.className = "reference-values";
  list.textContent = `${parts.join(" · ")}. Peak ${formatQuantity(reference.max, reference.unit, system)} at a single point.`;
  const basis = document.createElement("span");
  basis.className = "reference-basis";
  basis.textContent = reference.truncated
    ? `Based on ${reference.count} of ${reference.declaredCount} sub-points Code_Aster wrote, so the population is incomplete.`
    : "Unlike the peak, this is insensitive to mesh density and notch radius, so it can be compared across runs.";
  dom.referenceNote.append(lead, list, basis);
}

// What the envelope is a maximum of, and where its values came from. Derived
// arithmetic over solved results, so it says so - and it names the steps, which
// is the difference between a maximum and an answer a reviewer can act on.
function renderEnvelopeNote(legend) {
  dom.envelopeNote.replaceChildren();
  const envelope = legend?.envelope;
  dom.envelopeNote.hidden = !envelope;
  if (!envelope) return;
  const parts = [];
  if (envelope.sources?.length) {
    parts.push(`Maximum over the result steps of ${envelope.sources.map((source) => source.label).join(", ")}`);
  }
  const text = document.createElement("span");
  if (!envelope.enveloped) {
    // The load case published several steps but only one carried this quantity,
    // so nothing was actually maximised. Saying "envelope" anyway would be a
    // claim the number does not support.
    text.textContent = "Only one result step carried this quantity, so no maximum was taken across steps.";
    dom.envelopeNote.append(text);
    return;
  }
  if (envelope.resultStateIds?.length) {
    parts.push(`${envelope.resultStateIds.length} result step${envelope.resultStateIds.length === 1 ? "" : "s"} combined`);
  }
  text.textContent = `${parts.join(" · ")}. Derived from the solved results, not a separate solve; the hotspot list names the step that governs each element.`;
  dom.envelopeNote.append(text);
}

// The station diagram: one component, one run, against distance along it.
//
// The plot the piping category does not have. Every tool in the benchmark
// reviews in 3D and in tables, while ANSYS, Abaqus, COMSOL, SALOME and
// Code_Aster's own POST_RELEVE_T all treat the X-Y diagram as primary. What it
// answers that a contour cannot: a contour says an element is hot, and an
// element can be a metre of straight pipe.
//
// Opened from the inspector, so the run is whatever the reviewer just clicked
// and there is no run picker to learn. The component is offered only where both
// ends of every member carry it, and the value axis always spans zero, because
// every one of these six components is signed and a diagram without a zero line
// cannot tell a reversal from a rise.
function renderRunDiagram() {
  const disclosure = dom.runDiagram;
  if (!disclosure) return;
  const run = runDiagramRun();
  const components = run ? diagramComponentsFor(currentState, run) : [];
  // With no run selected, or a bundle that publishes no end forces, the panel
  // disappears rather than sitting there empty.
  disclosure.hidden = !run || components.length === 0;
  if (disclosure.hidden) return;

  const active = currentState.runDiagramComponent;
  const component = components.find((candidate) => candidate.id === active) ?? components[0];
  const diagram = buildDiagram(currentState, run, component.id);
  dom.runDiagramSummary.textContent = diagram
    ? `${component.id} along ${run.label}`
    : "Run diagram";

  const body = dom.runDiagramBody;
  body.replaceChildren();
  if (!diagram) {
    body.append(metaLine("This run publishes no end forces for the selected component."));
    return;
  }

  if (components.length > 1) {
    const picker = document.createElement("div");
    picker.className = "diagram-components";
    picker.setAttribute("role", "group");
    picker.setAttribute("aria-label", "Diagram component");
    for (const candidate of components) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `bar-button${candidate.id === component.id ? " diagram-component-active" : ""}`;
      button.dataset.focusKey = `diagram:${candidate.id}`;
      button.textContent = candidate.id;
      button.title = `${candidate.label} — ${candidate.unit}`;
      button.setAttribute("aria-pressed", String(candidate.id === component.id));
      button.addEventListener("click", () => {
        dispatch({ type: "setRunDiagramComponent", component: candidate.id });
        render();
      });
      picker.append(button);
    }
    body.append(picker);
  }

  const chart = document.createElement("div");
  chart.className = "diagram-chart";
  // The SVG is emitted as a string from pure data, so the shape of the diagram
  // is testable without a canvas and the report layer can reuse it.
  chart.innerHTML = diagramSvg(diagram, { width: 720, height: 220 });
  body.append(chart);

  const facts = document.createElement("p");
  facts.className = "diagram-facts";
  const system = getUnitSystem(currentState);
  const peak = diagram.points.reduce((worst, point) => (Math.abs(point.value) > Math.abs(worst.value) ? point : worst));
  facts.textContent =
    `${diagram.points.length} ordinates over ${formatQuantity(diagram.extent.station.max, "m", system)} of run. `
    + `Peak ${formatQuantity(Math.abs(peak.value), diagram.unit, system)} at ${formatQuantity(peak.station, "m", system)}, `
    + `${peak.elementId} ${peak.end}.`;
  // A member with no end forces is a hole in the diagram, and interpolating
  // across it would draw a load path the solve never reported.
  if (diagram.missing > 0) {
    const gap = document.createElement("span");
    gap.className = "diagram-gap";
    gap.textContent = ` ${diagram.missing} member${diagram.missing === 1 ? "" : "s"} carried no end forces and ${diagram.missing === 1 ? "is" : "are"} left as a gap.`;
    facts.append(gap);
  }
  body.append(facts);
}

function runDiagramRun() {
  const wanted = currentState.runDiagramRunId;
  if (wanted) {
    const found = findRuns(currentState).find((run) => run.id === wanted);
    if (found) return found;
  }
  // Falls back to the run under the current selection, so clicking a member and
  // pressing the shortcut does the obvious thing without a picker.
  const selected = currentState.selectedObjectIds ?? [];
  for (const objectId of selected) {
    const run = runForElement(currentState, objectId);
    if (run) return run;
  }
  return null;
}

// Offered only when the selected member belongs to a run, so the action is not
// on an inspector that cannot answer it.
function runDiagramAction() {
  const run = selectedRunDiagramRun();
  if (!run) {
    return null;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "bar-button";
  button.dataset.focusKey = "run-diagram";
  button.dataset.runDiagramRun = run.id;
  button.textContent = "Plot this run";
  button.title = `Station diagram along ${run.label}`;
  button.addEventListener("click", () => {
    dispatch({ type: "setRunDiagramRun", runId: run.id });
    openRunDiagram();
  });
  return button;
}

function selectedRunDiagramRun() {
  for (const objectId of currentState.selectedObjectIds ?? []) {
    const run = runForElement(currentState, objectId);
    if (run) return run;
  }
  return null;
}

function openRunDiagram() {
  if (!dom.runDiagram || dom.runDiagram.hidden) return;
  dom.reviewDrawer.open = true;
  dom.runDiagram.open = true;
  dom.runDiagram.scrollIntoView({ block: "nearest" });
}

// The keyboard route to the same place as the inspector's button: select a
// member, press d. Re-derives the run from the selection rather than trusting a
// remembered id, so a shortcut pressed after the selection moved plots the run
// the reviewer is actually looking at.
function openSelectedRunDiagram() {
  const run = selectedRunDiagramRun();
  if (!run) return;
  if (currentState.runDiagramRunId !== run.id) {
    dispatch({ type: "setRunDiagramRun", runId: run.id });
  }
  render();
  openRunDiagram();
}

// The finding's subject id and address, or null when there is no scalar field to
// address it against. Both name the result step, the field and the component, so
// a disposition recorded today still means the same thing after the hotspot list
// re-sorts or the reviewer switches to the envelope.
function activeFindingSubject(finding) {
  const legend = getScalarLegend(currentState);
  if (!finding || !legend) {
    return null;
  }
  const context = {
    fieldId: legend.fieldId ?? null,
    component: legend.component ?? null,
    resultStateId: currentState.activeResultStateId ?? null,
    loadCase: currentState.activeLoadCase ?? null,
    unit: legend.unit ?? null
  };
  const subjectId = findingSubjectId(finding, context);
  if (!subjectId) {
    return null;
  }
  return { subjectId, address: findingAddress(finding, context) };
}

function activeSubjectFinding() {
  return getFindings(currentState).find((finding) => finding.objectId === currentState.activeFindingObjectId) ?? null;
}

// The inspector gets the disposition controls for a finding exactly as it does for
// an issue, so a reviewer reaches it from where they already are: the object they
// just walked to with `n`.
function appendFindingDispositionAction() {
  const subject = activeFindingSubject(activeSubjectFinding());
  if (!subject) {
    return null;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "bar-button";
  button.dataset.focusKey = "finding-disposition";
  button.textContent = "Record a disposition";
  button.title = "Record what you decided about this finding against the element, field and result step";
  button.addEventListener("click", () => {
    selectedFindingSubject = subject;
    render();
  });
  return button;
}

function renderBodyList() {
  dom.bodyList.replaceChildren();
  const bodies = getBodies(currentState);
  if (bodies.length === 0) {
    dom.bodyList.append(metaLine("This scene draws no result bodies."));
    return;
  }
  for (const body of bodies) {
    dom.bodyList.append(bodyRow(body));
  }
}

function bodyRow(body) {
  const row = document.createElement("div");
  row.className = "body-row";
  row.dataset.body = body.id;
  row.dataset.bodyVisible = String(body.visible);

  const head = document.createElement("div");
  head.className = "body-head";

  const toggle = document.createElement("label");
  toggle.className = "body-toggle";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = body.visible;
  input.indeterminate = body.partiallyVisible;
  input.setAttribute("aria-label", body.label);
  input.dataset.focusKey = `body:${body.id}`;
  input.addEventListener("change", () => {
    dispatch({
      type: "setBodyVisibility",
      bodyId: body.id,
      visible: input.checked
    });
    render();
  });
  const name = document.createElement("span");
  name.className = "body-name";
  name.textContent = body.label;
  toggle.title = body.description;
  const description = rowDescription(`body-description-${body.id}`, body.description);
  toggle.append(input, name, description);

  head.append(toggle);
  if (body.supportsOpacity) {
    head.append(opacityChip(body));
  }
  // What the row cannot say with a checkbox: which part of a half-ticked body
  // is hidden, and which state and scale the deformed shape is drawn at.
  const status = body.status ? bodyStatusLine(body.status) : null;
  if (status) status.id = `body-status-${body.id}`;
  input.setAttribute("aria-describedby", [description.id, status?.id].filter(Boolean).join(" "));
  // The sub-point draw controls get a line of their own under the name. Beside
  // it they pushed the caret onto a second line at the panel's width.
  let controls = null;
  if (body.id === "subpoints") {
    controls = document.createElement("div");
    controls.className = "body-controls";
    for (const chip of [subpointModeChip(), subpointThresholdChip()]) {
      if (chip) controls.append(chip);
    }
  }
  const lines = [status, controls].filter(Boolean);

  // The sublines are what a layer is made of - element counts, wall thickness,
  // sub-point grids. Useful when you ask, noise when you do not: four layers
  // put eight lines of mono under four checkboxes, and nothing outranked
  // anything. The row says what it is; the caret says what it is made of.
  if (body.metrics.length > 0) {
    const metrics = document.createElement("div");
    metrics.className = "body-metrics";
    metrics.id = `body-metrics-${body.id}`;
    metrics.hidden = !expandedBodies.has(body.id);
    for (const metric of body.metrics) {
      const line = document.createElement("p");
      line.className = "body-metric";
      line.textContent = metric;
      metrics.append(line);
    }

    const caret = document.createElement("button");
    caret.type = "button";
    caret.className = "body-caret";
    caret.dataset.focusKey = `metrics:${body.id}`;
    caret.setAttribute("aria-expanded", String(!metrics.hidden));
    caret.setAttribute("aria-controls", metrics.id);
    caret.setAttribute("aria-label", `${body.label} details`);
    // A drawn chevron, not a 9.6px "▸": CSS turns it down when expanded.
    caret.innerHTML = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    caret.addEventListener("click", () => {
      if (expandedBodies.has(body.id)) expandedBodies.delete(body.id);
      else expandedBodies.add(body.id);
      render();
    });
    head.append(caret);
    row.append(head, ...lines, metrics);
    return row;
  }

  row.append(head, ...lines);
  return row;
}

// The row's description, for assistive tech: a title is only a hover tooltip,
// and a screen reader does not reliably announce it.
function rowDescription(id, text) {
  const description = document.createElement("span");
  description.className = "visually-hidden";
  description.id = id;
  description.textContent = text;
  return description;
}

function bodyStatusLine(text) {
  const line = document.createElement("p");
  line.className = "body-status";
  line.textContent = text;
  // One line at the panel's width; the whole reason is still a hover away.
  line.title = text;
  return line;
}

// A cycle chip names its control and shows its value: "Opacity 60%" rather than
// a bare "60%" that read as a reading, not as something to press.
function chipLabel(button, key, value) {
  const keySpan = document.createElement("span");
  keySpan.className = "body-chip-key";
  keySpan.textContent = key;
  button.replaceChildren(keySpan, ` ${value}`);
}

// Overlays share the body-row grammar - same checkbox, same badge slot, same
// chip position - because they answer the same question. What differs is the
// chip: a mark on the model has a scale, not an opacity.
function renderOverlayList() {
  const overlays = getOverlays(currentState);
  dom.overlaysBlock.hidden = overlays.length === 0;
  dom.valueLabelsToggle.checked = currentState.valueLabelsVisible !== false;
  dom.overlayList.replaceChildren();
  for (const overlay of overlays) {
    dom.overlayList.append(overlayRow(overlay));
  }
}

function overlayRow(overlay) {
  const row = document.createElement("div");
  row.className = "body-row";
  row.dataset.overlay = overlay.id;
  row.dataset.bodyVisible = String(overlay.visible);

  const head = document.createElement("div");
  head.className = "body-head";

  const toggle = document.createElement("label");
  toggle.className = "body-toggle";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = overlay.visible;
  input.indeterminate = overlay.partiallyVisible;
  input.setAttribute("aria-label", overlay.label);
  input.dataset.focusKey = `overlay:${overlay.id}`;
  input.addEventListener("change", () => {
    dispatch({
      type: "setOverlayVisibility",
      overlayId: overlay.id,
      visible: input.checked
    });
    render();
  });
  const name = document.createElement("span");
  name.className = "body-name";
  name.textContent = overlay.label;
  name.title = overlay.description;
  const description = rowDescription(`overlay-description-${overlay.id}`, overlay.description);
  input.setAttribute("aria-describedby", description.id);
  toggle.append(input, name, description);

  head.append(toggle);
  // Chrome rows (the grid) gate no layer, so there is no count to state and an
  // empty badge would read as zero.
  if (overlay.count !== null) {
    const badge = document.createElement("span");
    badge.className = "body-badge body-badge-neutral";
    badge.textContent = String(overlay.count);
    badge.title = `${overlay.count} in the scene`;
    head.append(badge);
  }
  if (overlay.vectorType) {
    head.append(scaleChip(overlay));
  }
  row.append(head);
  return row;
}

// The scale a vector family is drawn at belongs on the row that draws it. It
// used to be a slider in the result controls, one band away from the checkbox
// that decided whether the vectors were on the screen at all.
function scaleChip(overlay) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "body-scale";
  button.dataset.overlayScale = overlay.id;
  button.dataset.focusKey = `scale:${overlay.id}`;
  chipLabel(button, "Scale", `${formatScale(overlay.scale)}×`);
  button.setAttribute(
    "aria-label",
    `${overlay.label} scale ${formatScale(overlay.scale)}x, cycles through ${VECTOR_SCALE_STEPS.map((step) => `${formatScale(step)}x`).join(", ")}`
  );
  button.addEventListener("click", () => {
    dispatch({
      type: VECTOR_SCALE_ACTIONS[overlay.vectorType],
      scale: cycleVectorScale(overlay.scale)
    });
    render();
  });
  return button;
}

function opacityChip(body) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "body-opacity";
  button.dataset.bodyOpacity = body.id;
  button.dataset.focusKey = `opacity:${body.id}`;
  const percent = Math.round(body.opacity * 100);
  chipLabel(button, "Opacity", `${percent}%`);
  button.setAttribute(
    "aria-label",
    `${body.label} opacity ${percent}%, cycles through ${OPACITY_STEPS.map((step) => `${Math.round(step * 100)}%`).join(", ")}`
  );
  button.addEventListener("click", () => {
    dispatch({ type: "cycleBodyOpacity", bodyId: body.id });
    render();
  });
  return button;
}

// Which of the two ways the sub-point field is drawn belongs on the row that
// draws it, next to the checkbox that turns it on. Hot spots thins the field to
// the points at or above the cut and looks through the pipe; All points is
// every sub-point at the wall, complete and partly hidden.
function subpointModeChip() {
  const spec = subpointModeSpec(currentState);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "body-scale";
  button.dataset.subpointMode = spec.id;
  button.dataset.focusKey = `subpoint-mode:${spec.id}`;
  button.textContent = spec.label;
  button.title = spec.description;
  button.setAttribute(
    "aria-label",
    `Sub-point field ${spec.label}. ${spec.description}. Switches to ${SUBPOINT_MODES
      .filter((mode) => mode.id !== spec.id)
      .map((mode) => mode.label)
      .join(", ")}.`
  );
  button.addEventListener("click", () => {
    dispatch({ type: "cycleSubpointMode" });
    render();
  });
  return button;
}

// The cut a hot-spot mark has to clear. Absent in All points mode, where
// nothing is thinned and a threshold would describe nothing on screen.
function subpointThresholdChip() {
  if (!subpointModeSpec(currentState).xray) {
    return null;
  }
  const percent = Math.round(subpointThreshold(currentState) * 100);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "body-scale";
  button.dataset.subpointThreshold = String(percent);
  button.dataset.focusKey = `subpoint-threshold:${percent}`;
  button.textContent = subpointThresholdLabel(currentState);
  button.title = `Draws points at or above ${percent}% of the colour range maximum`;
  button.setAttribute(
    "aria-label",
    `Sub-point cut: points at or above ${percent}% of the range maximum, cycles through ${SUBPOINT_THRESHOLD_STEPS.map((step) => `${Math.round(step * 100)}%`).join(", ")}`
  );
  button.addEventListener("click", () => {
    dispatch({ type: "cycleSubpointThreshold" });
    render();
  });
  return button;
}

// Why the sub-points land where they do. Shown only when the scene actually
// carries projected sub-points, because otherwise it explains nothing on screen.
function renderProjectionNote() {
  const overlay = getActiveField(currentState)?.support === "subpoint" && getSectionProfile(currentState);
  dom.projectionNote.hidden = !overlay;
  if (!overlay) {
    dom.projectionNote.textContent = "";
    return;
  }
  dom.projectionNote.textContent =
    "Sub-points are measured; the surface between them is interpolated.";
}

// The sub-point grid on one element node, drawn to scale from NSEC/NCOU rather
// than sketched. Sectors run from the display generatrice; layers run from the
// bore outward.
function renderSectionProfile() {
  dom.sectionProfile.replaceChildren();
  const profile = getSectionProfile(currentState);
  dom.sectionProfile.hidden = !profile;
  if (!profile) return;

  // Named with its own field: the rosette explains the sub-point grid whatever
  // is tinting the scene, so it must not read as the active legend.
  // "Wall section", not "Section": the palette has a Cut view, and that
  // one clips the scene rather than describing the pipe wall.
  // A 104px rosette plus four fact lines, permanently open, for a question
  // asked once per session: what the sub-point grid looks like.
  const heading = document.createElement("button");
  heading.type = "button";
  heading.className = "strip-heading strip-toggle";
  heading.dataset.focusKey = "section:wall";
  heading.setAttribute("aria-expanded", String(wallSectionOpen));
  heading.textContent = `${wallSectionOpen ? "▾" : "▸"} Wall section`;
  heading.addEventListener("click", () => {
    wallSectionOpen = !wallSectionOpen;
    render();
  });
  dom.sectionProfile.append(heading);
  if (!wallSectionOpen) return;
  const body = document.createElement("div");
  body.className = "section-profile-body";
  body.append(sectionRosette(profile));

  const facts = document.createElement("div");
  facts.className = "section-facts";
  const nodes = getSelectableSubpointNodes(currentState);
  // One option per named node the study solved at, worst first, so the reader
  // can see where the wall is hot before choosing to look at it. 105 entries on
  // a real run, which is why this is a list and not a cycling chip. A bundle
  // whose rows carry no node has nothing to choose between and gets no list.
  if (nodes.length > 0) {
    facts.append(subpointNodeSelect(nodes));
  }
  facts.append(
    metaLine(`NSEC ${profile.nsec} × NCOU ${profile.ncou}`),
    metaLine(`${profile.sectors} sectors × ${profile.layers} layers = ${profile.subpoints_per_node} per node`)
  );
  // The headline follows the selection. A "peak" beside a section drawn from a
  // different node is worse than no number at all, so when the panel is pinned
  // this is that node's peak and says so.
  const pinned = subpointNodeId(currentState) !== SUBPOINT_NODE_ANY;
  const peak = pinned ? getSubpointSelectionPeak(currentState) : getSubpointPeak(currentState);
  if (peak) {
    const unit = getSubpointLegend(currentState)?.unit ?? peak.unit ?? "";
    const magnitude = formatQuantity(peak.value, unit, getUnitSystem(currentState));
    const where = peak.location
      ? ` · ${peak.location}`
      : pinned && peak.sectorIndex !== undefined
        ? ` · sector ${peak.sectorIndex}, ${peak.layerIndex === 0 ? "bore" : `layer ${peak.layerIndex}`}`
        : "";
    const line = metaLine(`${pinned ? "node peak" : "peak"} ${magnitude}${where}`.trim());
    line.classList.add("section-peak");
    facts.append(line);
  }
  // Sector 0 is only meaningful once you know what it is measured from. A
  // solved generatrice is the direction Code_Aster was given; a fallback is
  // Tuba's own display convention, and the angles on this panel are then
  // rotated by an unknown amount relative to the solver's. Saying so is the
  // difference between a sector number and a claim.
  const generatrice = profile.generatrice;
  if (generatrice && Array.isArray(generatrice.vector)) {
    const solved = generatrice.solved === true;
    const line = metaLine(
      `sector 0 on (${generatrice.vector.map((value) => Number(value).toFixed(2)).join(", ")}) · ${
        solved ? "solved GENE_TUYAU" : "display convention"
      }`
    );
    if (!solved) {
      line.classList.add("section-facts-caution");
      line.title =
        "The study's .comm carried no GENE_TUYAU, so these angles are drawn from Tuba's " +
        "fallback direction. They are not the angles Code_Aster numbered from.";
    }
    facts.append(line);
  }
  body.append(facts);
  dom.sectionProfile.append(body);
}

// Which node's section the rosette is showing. Default is the envelope - the
// worst station anywhere in the run - because that is the safer read and it is
// what the panel showed before the choice existed; a reader who needs the
// section itself pins a node here.
function subpointNodeSelect(nodes) {
  const select = document.createElement("select");
  select.className = "section-node-select";
  select.dataset.subpointNode = "true";
  select.dataset.focusKey = "subpoint-node:select";
  select.setAttribute("aria-label", "Element node whose sub-point section is shown");

  const any = document.createElement("option");
  any.value = SUBPOINT_NODE_ANY;
  any.textContent = "Worst anywhere in the run";
  select.append(any);

  const legend = getSubpointLegend(currentState);
  const system = getUnitSystem(currentState);
  const bases = subpointNodeBase(currentState);
  const ambiguous = ambiguousSubpointNodeKeys(currentState);
  for (const node of nodes) {
    const option = document.createElement("option");
    option.value = node.key;
    option.textContent = `${subpointNodeLabel(node.key, { bases, ambiguous })} · ${formatQuantity(node.max, legend?.unit ?? "Pa", system)}`;
    select.append(option);
  }
  select.value = subpointNodeId(currentState);
  select.addEventListener("change", () => {
    dispatch({ type: "setSubpointNodeId", nodeId: select.value });
    render();
  });
  return select;
}

// Large enough that all 2·NSEC circumferential stations across 2·NCOU+1 wall
// layers stay individually visible rather than smearing into a ring.
const ROSETTE_SIZE = 118;
const ROSETTE_STATION_RADIUS = 1.1;
const ROSETTE_MEASURED_RADIUS = 2.4;

function sectionRosette(profile) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const pinned = subpointNodeId(currentState) !== SUBPOINT_NODE_ANY;
  const scope = pinned ? ` at ${subpointNodeLabel(subpointNodeId(currentState), { bases: subpointNodeBase(currentState), ambiguous: ambiguousSubpointNodeKeys(currentState) })}` : " across the run";
  svg.setAttribute("viewBox", `0 0 ${ROSETTE_SIZE} ${ROSETTE_SIZE}`);
  svg.setAttribute("width", String(ROSETTE_SIZE));
  svg.setAttribute("height", String(ROSETTE_SIZE));
  svg.setAttribute("class", "section-rosette");
  svg.setAttribute("role", "img");
  svg.setAttribute(
    "aria-label",
    `Pipe section: ${profile.sectors} circumferential sub-point stations across ${profile.layers} wall layers${scope}`
  );

  const centre = ROSETTE_SIZE / 2;
  const outer = centre - 6;
  const inner = outer * 0.62;
  for (const radius of [inner, outer]) {
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", String(centre));
    circle.setAttribute("cy", String(centre));
    circle.setAttribute("r", String(radius));
    circle.setAttribute("class", "rosette-wall");
    svg.append(circle);
  }

  const legend = getSubpointLegend(currentState);
  const byStation = new Map();
  for (const station of getSubpointStationsForSelection(currentState)) {
    const key = `${station.sectorIndex}:${station.layerIndex}`;
    const previous = byStation.get(key);
    if (!previous || station.value > previous.value) byStation.set(key, station);
  }

  const lastSector = Math.max(profile.sectors - 1, 1);
  const lastLayer = Math.max(profile.layers - 1, 1);
  for (let layer = 0; layer < profile.layers; layer += 1) {
    const radius = inner + ((outer - inner) * layer) / lastLayer;
    for (let sector = 0; sector < profile.sectors; sector += 1) {
      // The last sector repeats the first (the grid closes on itself), so it is
      // not drawn twice.
      if (sector === profile.sectors - 1) continue;
      const angle = (2 * Math.PI * sector) / lastSector;
      const measured = byStation.get(`${sector}:${layer}`);
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("cx", (centre + radius * Math.sin(angle)).toFixed(2));
      dot.setAttribute("cy", (centre - radius * Math.cos(angle)).toFixed(2));
      // A reported station has to be findable among the couple of hundred empty
      // ones, so it is drawn larger as well as coloured.
      dot.setAttribute("r", String(measured ? ROSETTE_MEASURED_RADIUS : ROSETTE_STATION_RADIUS));
      dot.setAttribute("class", measured ? "rosette-point" : "rosette-station");
      const colour = measured ? colorForScalarValue(measured.value, legend) : null;
      if (colour !== null) {
        dot.setAttribute("fill", hexColor(colour));
      }
      svg.append(dot);
    }
  }
  return svg;
}

// A geometric fidelity check on the mesh, not a code check: how far the straight
// chord falls inside the true bend arc, against a stated fraction of the radius.
//
// Measurements live in Analysis details; a coarse mesh stays visible in its summary.
function renderDiscretisationCheck() {
  dom.discretisationCheck.replaceChildren();
  const check = getDiscretisationCheck(currentState);
  dom.discretisationCheck.hidden = !check;
  if (!check) return;

  const label = document.createElement("span");
  label.className = "check-label";
  label.textContent = "Mesh";
  const value = document.createElement("span");
  value.className = "check-value";
  // The scene states the check in metres (check.unit); the chip decides how it
  // reads, and the tolerance is a ratio, so it never converts.
  value.textContent = `${check.min_elements_per_bend}/bend · chord ${formatQuantity(check.max_chord_deviation, check.unit, getUnitSystem(currentState))}`;
  const badge = document.createElement("span");
  badge.className = `check-badge ${check.within_tolerance ? "check-ok" : "check-warn"}`;
  // The criterion travels with the verdict: a bare "OK" invites the reader to
  // assume a code check happened.
  badge.textContent = `${check.within_tolerance ? "OK" : "COARSE"} ≤ ${formatPercent(check.tolerance_ratio)} R`;
  dom.discretisationCheck.append(label, value, badge);

  const worst = check.worst_bend;
  if (worst && check.bend_count > 1) {
    const note = document.createElement("span");
    note.className = "check-worst";
    note.textContent = `worst of ${check.bend_count}: ${worst.source_element_id}`;
    dom.discretisationCheck.append(note);
  }
}

// Do the reactions balance the loads? Nothing in the piping category can answer
// this - Femap needs a free-body tool, PrePoMax needs a nodal history request
// with `Totals = Only` - and the complaint it answers is the one on Eng-Tips:
// "I can take just about any piping system and code it so that it passes or
// fails." This is evidence, not a verdict, and it says which terms it summed.
//
// The omitted terms are printed, not buried in a tooltip. A small residual
// explained by "self-weight excluded" is a number an engineer can reason about;
// the same residual with no explanation is the silent-omission failure this
// whole review is about.
function renderBalanceCheck() {
  dom.balanceCheck.replaceChildren();
  const balance = currentBalance();
  dom.balanceCheck.hidden = !balance;
  renderAnalysisSummary();
  if (!balance) return;
  const system = getUnitSystem(currentState);

  const label = document.createElement("span");
  label.className = "check-label";
  label.textContent = "Balance";

  const forceBalanced = isBalanced(balance.forceResidualRatio, balance.tolerance);
  const momentBalanced = isBalanced(balance.momentResidualRatio, balance.tolerance);
  const balanced = balance.complete && forceBalanced && momentBalanced;
  const value = document.createElement("span");
  value.className = "check-value";
  value.textContent = [
    `Σ reaction ${formatQuantity(balance.reactionForce[2], "N", system)} Z`,
    `residual ${formatQuantity(balance.forceResidual, "N", system)}`
  ].join(" · ");

  const badge = document.createElement("span");
  badge.className = `check-badge ${balance.complete ? (balanced ? "check-ok" : "check-warn") : ""}`;
  // The verdict states what was compared, because a number that reads "balanced"
  // against three of the five load terms is not a balance.
  badge.textContent = !balance.complete
    ? "partial sums"
    : balanced
    ? "closes over the terms present"
    : `residual ${formatPercent(Math.max(balance.forceResidualRatio ?? 0, balance.momentResidualRatio ?? 0))} of summed terms`;

  const terms = document.createElement("span");
  terms.className = "check-worst";
  terms.textContent = balance.complete
    ? `summed: ${balance.included.join(", ")}`
    : `summed: ${balance.included.join(", ")} · not summed: ${balance.omitted.join(", ")}`;

  dom.balanceCheck.append(label, value, badge, terms);
  dom.balanceCheck.title =
    "Global equilibrium over the load terms this bundle carries. Code_Aster assembles "
    + "self-weight, pressure and line loads internally, so those are named as excluded "
    + "rather than silently dropped. This is a consistency check on the solve, not a code check.";
}

function currentBalance() {
  return getReactionConsistency(currentState, activeReactionOverlays());
}

function activeReactionOverlays() {
  const activeResultStateId = currentState.activeResultStateId ?? null;
  const loadCase = getActiveLoadCase(currentState);
  const pick = (resultType) =>
    (currentState.overlays ?? []).find((overlay) => {
      const data = overlay.data ?? {};
      if (data.result_type !== resultType) return false;
      if (activeResultStateId && data.result_state_id && data.result_state_id !== activeResultStateId) return false;
      if (loadCase && data.load_case && data.load_case !== loadCase) return false;
      return true;
    })?.data ?? null;
  return {
    reactionForce: pick("reaction_force")?.values ?? null,
    reactionMoment: pick("reaction_moment")?.values ?? null,
    loadCase,
    loadCaseDefinition: getActiveLoadCaseDefinition(currentState)
  };
}

// The dock stays put across renders and stage moves; only its toggle, Close and
// Escape open or shut it, and it shuts itself when nothing is left to show.
let analysisDockOpen = false;
function syncAnalysisDock() {
  dom.analysisDetails.hidden = !analysisDockOpen || dom.analysisSummary.hidden;
  dom.analysisSummary.setAttribute("aria-expanded", String(!dom.analysisDetails.hidden));
}
function setAnalysisDock(open) {
  const hadFocus = dom.analysisDetails.contains(document.activeElement);
  analysisDockOpen = open;
  syncAnalysisDock();
  if (hadFocus) dom.analysisSummary.focus();
}
dom.analysisSummary.addEventListener("click", () => setAnalysisDock(!analysisDockOpen));
dom.analysisClose.addEventListener("click", () => setAnalysisDock(false));
for (const element of [dom.analysisDetails, dom.analysisSummary]) {
  element.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !analysisDockOpen) return;
    event.stopPropagation();
    setAnalysisDock(false);
  });
}

// The disclosure summary names whichever diagnostic the reviewer most needs to
// open. Out of tolerance wins over the mesh check because a balance that does
// not close is a question about the solve, whereas mesh detail is a question
// about the answer.
function renderAnalysisSummary() {
  const check = getDiscretisationCheck(currentState);
  const balance = currentBalance();
  const forceBalanced = isBalanced(balance?.forceResidualRatio, balance?.tolerance ?? 0);
  const momentBalanced = isBalanced(balance?.momentResidualRatio, balance?.tolerance ?? 0);
  if (balance?.complete && !(forceBalanced && momentBalanced)) {
    dom.analysisSummary.textContent = "Mesh & balance · warning";
    dom.analysisSummary.classList.add("mesh-warning");
    return;
  }
  dom.analysisSummary.textContent = check && !check.within_tolerance ? "Mesh detail · warning"
    : balance && !balance.complete ? "Mesh & balance · partial" : "Mesh detail";
  dom.analysisSummary.classList.toggle("mesh-warning", Boolean(check && !check.within_tolerance));
}

// The coloring channel: one field, one component, one scale, plus the display
// deformation the deformed body is drawn at.
// One chip for the whole readout. Stored values never move; this only changes
// how they are stated, and every quantity on screen follows it together so the
// legend, the hotspots and the threshold can never disagree.
function unitSystemChip() {
  const active = UNIT_SYSTEMS.find((system) => system.id === getUnitSystem(currentState));
  const button = document.createElement("button");
  button.type = "button";
  button.className = "bar-button bar-units strip-units";
  button.dataset.unitSystem = active.id;
  button.dataset.focusKey = "unit-system";
  button.textContent = active.label;
  button.title = `${active.title} — click to switch`;
  button.setAttribute("aria-label", `Display units: ${active.title}`);
  button.addEventListener("click", () => {
    dispatch({
      type: "setUnitSystem",
      unitSystem: nextUnitSystem(currentState)
    });
    render();
  });
  return button;
}

function deformationControl() {
  const group = document.createElement("div");
  group.className = "deform-control";
  const scale = getVisualDeformationDisplayScale(currentState);
  const input = document.createElement("input");
  input.type = "range";
  input.min = "1";
  input.max = "100";
  input.step = "1";
  input.value = String(scale);
  input.setAttribute("aria-label", "Visual deformation scale (display only)");
  input.dataset.focusKey = "deform-scale";
  input.addEventListener("input", () => {
    stopDeformationAnimation();
    dispatch({ type: "setVisualDeformationScale", scale: input.value });
    readout.textContent = `×${formatScale(getVisualDeformationDisplayScale(currentState))}`;
    if (!viewportRenderer?.renderDeformation(currentState)) renderCanvas();
  });
  input.addEventListener("pointerdown", () => viewportRenderer?.setDeformationInteraction(true));
  input.addEventListener("change", () => {
    viewportRenderer?.setDeformationInteraction(false);
    render();
  });
  for (const eventName of ["pointerup", "pointercancel"]) {
    input.addEventListener(eventName, () => {
      if (viewportRenderer?.setDeformationInteraction(false)) render();
    });
  }
  const readout = document.createElement("span");
  readout.className = "bar-readout";
  readout.dataset.deformScale = "";
  readout.textContent = `×${formatScale(scale)}`;
  group.append(input, readout, animateButton());
  return group;
}

function animateButton() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "bar-button";
  button.dataset.animateDeformation = "";
  button.dataset.focusKey = "deform-animate";
  const animating = deformationAnimation !== null;
  // Icon only: the word cost 60px of a 172px row and the slider needs it.
  button.replaceChildren(animating ? glyphIcon("pause") : glyphIcon("play"));
  button.setAttribute("aria-label", animating ? "Pause deformation animation" : "Animate deformation");
  button.setAttribute("aria-pressed", String(animating));
  // Nothing to animate when the scene carries no exaggerated shape: sweeping a
  // ×1 scale would just redraw the same picture at full cost.
  button.disabled = !animating && !hasExaggeratedDeformedState();
  button.addEventListener("click", toggleDeformationAnimation);
  return button;
}

function hasExaggeratedDeformedState() {
  return getGeometryStateOptions(currentState).some((option) => Number(option.visualScale) > 1);
}

// Legend and body key, pinned in the viewport rather than the results panel:
// the panel detaches under the Review/Model/Issues tasks while the scene stays
// colour-mapped, and a colour-mapped FE stress view whose "not code stress"
// caveat has scrolled away is the exact screenshot this prevents.
function renderViewportLegend() {
  dom.viewportLegend.replaceChildren();
  dom.bodyLegend.replaceChildren();
  const legend = getScalarLegend(currentState);
  dom.viewportLegend.hidden = !legend;
  if (legend) {
    const heading = document.createElement("div");
    heading.className = "legend-heading";
    const field = document.createElement("span");
    const component = legend.component && legend.component !== "magnitude" ? ` ${legend.component}` : "";
    field.textContent = `${legend.field}${component}`;
    const context = document.createElement("span");
    context.className = "legend-context";
    const system = getUnitSystem(currentState);
    context.textContent = [displayUnit(legend.unit, system), legend.loadCase].filter(Boolean).join(" · ");
    heading.append(field, context);

    const ramp = document.createElement("div");
    ramp.className = "legend-ramp";
    ramp.dataset.legendRamp = "";
    ramp.dataset.legendBands = String(legend.bands ?? 0);
    ramp.style.background = scalarRampGradient(legend);

    dom.viewportLegend.append(heading, ramp, ...legendTicks(legend), ...scaleReadout(legend), ...unstressedNote(legend));
    renderComplianceNotice();
  }

  const bodies = getBodies(currentState).filter((body) => body.visible);
  const loadCase = getActiveLoadCaseDefinition(currentState);
  const visibleIds = new Set(currentState.visibleObjectIds ?? []);
  const visibleVectors = (currentState.objects ?? []).filter(
    (object) => visibleIds.has(object.id) && ["applied_load", "reaction_vector"].includes(object.kind)
  );
  const hasKey = bodies.length > 0 || Boolean(loadCase) || visibleVectors.length > 0
    || visibleSupportParts(currentState, visibleIds).length > 0;
  // Always-on, this key floated a seven-row panel over the scene and grew up
  // into the camera controls. It answers "what is that mark" once, so it is
  // asked for: the toggle stays, the panel opens on request.
  dom.bodyLegendToggle.hidden = currentState.embed || !hasKey;
  dom.bodyLegendToggle.setAttribute("aria-expanded", String(bodyLegendOpen));
  dom.bodyLegendToggle.title = bodyLegendOpen ? "Hide the viewport key" : "What the marks mean";
  dom.bodyLegendToggle.setAttribute("aria-label", dom.bodyLegendToggle.title);
  dom.bodyLegend.hidden = !hasKey || !bodyLegendOpen || currentState.embed;
  if (dom.bodyLegend.hidden) return;
  if (loadCase) {
    const system = getUnitSystem(currentState);
    const nodalCount = Number(loadCase.nodal_force_count ?? 0);
    appendViewportKeyRow(
      `${loadCase.load_case} inputs — ${loadCase.gravity ? "gravity on" : "gravity off"} · ` +
      `pressure ${formatQuantity(loadCase.internal_pressure_pa, "Pa", system)} · ` +
      `${formatQuantity(loadCase.temperature_c, "°C", system)} from ${formatQuantity(loadCase.ref_temperature_c, "°C", system)} · ` +
      `${nodalCount ? `${nodalCount} imposed nodal force${nodalCount === 1 ? "" : "s"}` : "no imposed nodal forces"}`
    );
  }
  const vectorKeys = new Map();
  for (const object of visibleVectors) {
    const resultType = object.metadata?.result_type;
    const vectorKind = object.metadata?.vector_kind;
    const key = object.kind === "applied_load" ? `applied_${vectorKind}` : resultType;
    const label = {
      applied_force: "Applied force — authored input",
      applied_moment: "Applied moment — authored input, right-hand rule",
      applied_line_load: "Applied line load — authored input",
      reaction_force: "Reaction force — Code_Aster result",
      reaction_moment: "Reaction moment — Code_Aster result, right-hand rule"
    }[key];
    if (!label || vectorKeys.has(key)) continue;
    const asset = currentState.geometryAssets.find((candidate) => candidate.id === object.geometry_asset_id);
    vectorKeys.set(key, { label, color: asset?.generation_config?.color });
  }
  for (const { label, color } of vectorKeys.values()) appendViewportKeyRow(label, color);
  // Support glyphs are a second vocabulary - restraint, spring, prescribed
  // movement - and the key said nothing about any of them, so a gold cone and an
  // orange movement cone were marks with no name. Listed only when a support
  // carrying that part is visible, so the key never advertises a colour that is
  // not on screen.
  const supportColors = supportPartColors(sceneStage(currentState));
  for (const part of visibleSupportParts(currentState, visibleIds)) {
    appendViewportKeyRow(SUPPORT_PART_LABELS[part], supportColors[part]);
  }
  for (const body of bodies) {
    appendViewportKeyRow(
      bodyLegendText(body),
      null,
      `body-legend-${body.id}`
    );
  }
}

// Ticks carry the number only; the heading states the unit once. Banded, every
// edge is labelled - the boundary is the thing a reviewer is reading, and an
// unlabelled edge is a boundary they have to interpolate - while a continuous
// ramp keeps the three it always had. The middle is dropped past eight bands,
// where the labels would collide and the edges stop being separable by eye.
function legendTicks(legend) {
  const system = getUnitSystem(currentState);
  const edges = bandEdges(legend);
  const values = edges.length <= 9
    ? edges
    : [edges[0], ...edges.filter((_edge, index) => index > 0 && index < edges.length - 1 && index % 2 === 0), edges[edges.length - 1]];
  const ticks = document.createElement("div");
  ticks.className = "legend-ticks";
  ticks.dataset.legendTicks = "";
  const labels = formatScaleSeries(values, legend.unit, system);
  for (const [index, value] of values.entries()) {
    const tick = document.createElement("span");
    tick.textContent = labels[index];
    tick.title = `${toDisplay(value, legend.unit, system)} ${displayUnit(legend.unit, system)}`.trim();
    ticks.append(tick);
  }
  return [ticks];
}

// A member the stress field has no value for is drawn grey - a beam, whose
// Code_Aster stress is not imported - and a grey frame with no word on it read
// as a colouring that had failed.
function unstressedNote(legend) {
  const values = legend.overlay?.data?.values;
  if (legend.overlay?.data?.result_type !== "stress" || !values) return [];
  const visible = new Set(currentState.visibleObjectIds ?? []);
  const count = (currentState.objects ?? []).filter((object) =>
    visible.has(object.id) && isModelColorable(object) && !(object.id in values)
  ).length;
  if (count === 0) return [];
  // A frame member's stress is its own field: von Mises does not exist for it.
  const has = (type) => (currentState.resultFields ?? []).some((field) => String(field.overlay_id).includes(`:${type}:`));
  const pointer = has("beam_normal_stress") ? " — see Beam normal stress" : has("internal_forces") ? " — see Section forces" : "";
  const note = document.createElement("div");
  note.className = "legend-scale legend-no-result";
  note.dataset.legendUnstressed = "";
  // The same stripes the scene draws on these members (hatchNoResult): "grey"
  // named a colour the scale itself passes through at mid-range.
  const swatch = document.createElement("span");
  swatch.className = "legend-no-result-swatch";
  swatch.setAttribute("aria-hidden", "true");
  note.append(swatch, `${count} member${count === 1 ? "" : "s"} without a von Mises result${pointer}`);
  return [note];
}

// The scale the ramp is actually reading, stated even when it is the field's own
// range. Simcenter makes the reader choose `Specified` over `Auto` for exactly
// this reason, and the CATI advice is to type round bounds so the band
// increments come out round rather than at 6.7. Once a reviewer has set a
// scale, "which numbers am I looking at" has to be answerable from the legend
// itself - the alternative is a screenshot that does not say.
function scaleReadout(legend) {
  const system = getUnitSystem(currentState);
  const overridden = isRangeOverridden(legend);
  const banded = Number(legend.bands) > 0;
  if (!overridden && !banded) {
    return [];
  }
  const row = document.createElement("div");
  row.className = "legend-scale";
  row.dataset.legendScale = "";
  const min = Number(legend.range?.min ?? 0);
  const max = Number(legend.range?.max ?? 0);
  const [low, high] = formatScaleSeries([min, max], legend.unit, system);
  const parts = [`${low} – ${high}`];
  if (banded) {
    parts.push(`${legend.bands} bands`);
  }
  row.textContent = parts.join(" · ");
  if (overridden) {
    row.append(searchManifest && searchPinnedRanges.has(getActiveField(currentState)?.id)
      ? " (full archive display range)" : " (set by you)");
  }
  return [row];
}

function appendViewportKeyRow(label, color = null, swatchClass = "") {
  const row = document.createElement("div");
  row.className = "body-legend-row";
  if (color || swatchClass) {
    const swatch = document.createElement("span");
    swatch.className = `body-legend-swatch ${swatchClass}`.trim();
    if (color) swatch.style.background = color;
    row.append(swatch);
  }
  const text = document.createElement("span");
  text.textContent = label;
  row.append(text);
  dom.bodyLegend.append(row);
}

// Sampled from the function that actually tints the scene, so the bar cannot
// drift from the colours on screen.
//
// Banded, the stops are doubled at each edge: a linear gradient between two
// colours is smooth across the stop, so a single stop per band renders a
// gradient and the boundaries disappear - which is the entire reason to ask for
// bands. Repeating the stop makes the transition instantaneous, so what the
// viewer sees is the same set of flat regions the model is painted with.
function scalarRampGradient(legend) {
  const bands = Number(legend?.bands ?? 0);
  if (bands > 0) {
    return bandedRampGradient(legend);
  }
  const min = Number(legend.range?.min ?? 0);
  const max = Number(legend.range?.max ?? 1);
  const stops = [];
  const steps = 12;
  for (let index = 0; index <= steps; index += 1) {
    const ratio = index / steps;
    const colour = colorForScalarValue(min + (max - min) * ratio, legend);
    if (colour === null) continue;
    stops.push(`${hexColor(colour)} ${(ratio * 100).toFixed(0)}%`);
  }
  return stops.length > 1 ? `linear-gradient(90deg, ${stops.join(", ")})` : "none";
}

function bandedRampGradient(legend) {
  const bandCount = Number(legend.bands);
  const stops = [];
  for (let index = 0; index < bandCount; index += 1) {
    // The colour a band is painted with, straight from the tint function, at
    // that band's own rank. Sampling the band centre instead would put every
    // band inside the middle of the cividis ramp and four bands would come out
    // near-identical.
    const colour = colorForScalarValue(bandColorValue(legend, index), legend);
    if (colour === null) continue;
    const from = ((index / bandCount) * 100).toFixed(2);
    const to = (((index + 1) / bandCount) * 100).toFixed(2);
    stops.push(`${hexColor(colour)} ${from}%`, `${hexColor(colour)} ${to}%`);
  }
  return stops.length > 1 ? `linear-gradient(90deg, ${stops.join(", ")})` : "none";
}

// A value guaranteed to land inside band `index`, whatever the band edges are.
function bandColorValue(legend, index) {
  const edges = bandEdges(legend);
  const low = edges[Math.min(index, edges.length - 2)] ?? 0;
  const high = edges[Math.min(index + 1, edges.length - 1)] ?? low + 1;
  return (low + high) / 2;
}

// The full Studio owns this notice in its persistent status strip. An embed
// has no status strip, so its legend must carry the same qualification.
function renderComplianceNotice() {
  if (!currentState.embed) return;
  const notice = getComplianceNotice(currentState);
  if (!notice) {
    return;
  }
  const badge = document.createElement("div");
  badge.className = "compliance-notice";
  badge.dataset.complianceNotice = "";
  badge.textContent = `⚠ ${notice}`;
  dom.viewportLegend.append(badge);
}

// Cut view: Off, a box around the selection, or a custom box. A box only - the
// parts outside it are hidden, the parts crossing it are clipped. Off is the
// reset, so there is no separate tick or reset button.
const CUT_VIEW_MODES = [
  { id: "off", label: "Off" },
  { id: "selection", label: "Around selection" },
  { id: "custom", label: "Custom" }
];

function renderCutViewControls() {
  dom.cutViewControls.replaceChildren();
  const mode = cutViewMode(currentState);
  const hasSelection = (currentState.selectedObjectIds?.length ?? 0) > 0;
  const section = document.createElement("section");
  section.className = "cut-view";
  section.setAttribute("aria-labelledby", "cut-view-heading");
  const heading = document.createElement("h2");
  heading.id = "cut-view-heading";
  heading.textContent = "Cut view";

  const hint = document.createElement("p");
  hint.className = "cut-view-hint";
  hint.id = "cut-view-hint";
  hint.textContent = "Around selection: select something first";

  const modes = document.createElement("div");
  modes.className = "cut-view-modes";
  modes.setAttribute("role", "radiogroup");
  modes.setAttribute("aria-labelledby", heading.id);
  for (const spec of CUT_VIEW_MODES) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "cut-view-mode";
    input.value = spec.id;
    input.checked = spec.id === mode;
    input.dataset.focusKey = `cut-view:${spec.id}`;
    if (spec.id === "selection" && !hasSelection && mode !== "selection") {
      input.disabled = true;
      input.setAttribute("aria-describedby", hint.id);
      label.title = "Select something first";
    }
    input.addEventListener("change", () => {
      if (input.checked) setCutViewMode(spec.id);
    });
    label.append(input, spec.label);
    modes.append(label);
  }
  // Right under the segments, whatever the mode: the hint answers the disabled
  // "Around selection" (or the disabled Refit), and in Custom it used to be
  // hidden while the segment it explains stayed disabled.
  hint.hidden = hasSelection;
  section.append(heading, modes, hint);

  if (mode === "selection") {
    const row = document.createElement("div");
    row.className = "cut-view-selection";
    const note = document.createElement("span");
    note.textContent = "Box = selection + 10 %";
    const refit = document.createElement("button");
    refit.type = "button";
    refit.textContent = "Refit";
    refit.dataset.focusKey = "cut-view:refit";
    refit.disabled = !hasSelection;
    if (!hasSelection) refit.setAttribute("aria-describedby", hint.id);
    refit.title = "Fit the box to the current selection again";
    refit.addEventListener("click", () => setCutViewMode("selection"));
    row.append(note, refit);
    section.append(row);
  } else if (mode === "custom") {
    section.append(cutViewRanges(currentState, {
      onPreview: (box) => viewportRenderer?.previewSectionBox(box),
      onCommit: (sectionBox) => {
        dispatch({ type: "applySectionBox", sectionBox });
        render();
      }
    }));
  }
  dom.cutViewControls.append(section);
}

function setCutViewMode(mode) {
  let sectionBox;
  if (mode === "selection") {
    sectionBox = sectionBoxAroundSelection(currentState);
    // A selection with no bounds to fit: put the radios back as they were.
    if (!sectionBox) return void render();
  } else if (mode === "custom") {
    // From Off the box starts at the whole model; from Around selection it
    // keeps the box you were already looking at.
    const start = currentState.sectionBox ?? sectionBoxDefaults(currentState.bounds);
    sectionBox = { mode: "custom", min: [...start.min], max: [...start.max] };
  }
  dispatch({ type: "applySectionBox", sectionBox });
  render();
}

// A short column, not a row of nine. The view gizmo in the corner already
// orbits to any axis - including the four this omits - so spelling every one
// out as a button spent the top of the viewport on a duplicate control.
// Two groups, not five neighbours. `+X` and `+Z` set the camera to look down an
// axis; `+` and `−` zoom. They were one row of five same-sized buttons two
// characters apart, so "which + am I pressing" was a real question, and the only
// answer was a tooltip. The axis views are named, the zoom pair is a labelled
// pair, and a rule separates them.
const CAMERA_VIEWS = [
  { glyph: "ISO", label: "Isometric", view: "iso" },
  { glyph: "+X", label: "Look down +X", view: "positiveX" },
  { glyph: "+Z", label: "Look down +Z", view: "positiveZ" }
];

const CAMERA_ZOOMS = [
  { glyph: "+", label: "Zoom in", zoom: 1.25 },
  { glyph: "−", label: "Zoom out", zoom: 0.8 }
];

function renderCameraControls() {
  dom.cameraControls.replaceChildren();
  const group = (label) => {
    const wrapper = document.createElement("div");
    wrapper.className = "camera-group";
    wrapper.setAttribute("role", "group");
    wrapper.setAttribute("aria-label", label);
    return wrapper;
  };
  const button = (spec) => {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = spec.glyph;
    // The glyph is short enough to be ambiguous, so the accessible name spells
    // the action out rather than reading as "plus".
    element.setAttribute("aria-label", spec.label);
    element.dataset.focusKey = `camera:${spec.view ?? spec.label}`;
    element.title = spec.label;
    element.addEventListener("click", () =>
      spec.view ? viewportRenderer?.setStandardView(spec.view) : viewportRenderer?.zoomBy(spec.zoom)
    );
    return element;
  };

  const views = group("Standard views");
  for (const spec of CAMERA_VIEWS) views.append(button(spec));
  const zooms = group("Zoom");
  for (const spec of CAMERA_ZOOMS) zooms.append(button(spec));
  dom.cameraControls.append(views, zooms);

  // Moved in beside them: one column of view controls reads as one control,
  // where a separate floating button read as a second, unrelated one. The
  // accessible name stays "Reset 3D view" - only the visible label shortens.
  dom.resetView.textContent = "⤢";
  dom.resetView.title = "Reset view — fit the full scene";
  dom.resetView.setAttribute("aria-label", "Reset 3D view — fit the full scene");
  dom.cameraControls.append(dom.resetView);
}


function renderLayerTree(categories) {
  dom.layerList.replaceChildren();
  // Both numbers on the closed row: how many layers there are, and how many are
  // drawn. The second is the one that answers "why can I not see it".
  const layerIds = categories.flatMap((category) => category.layerIds);
  const shown = layerIds.filter((layerId) => currentState.layers[layerId]?.visible !== false).length;
  dom.layerTally.textContent = layerIds.length > 0 ? `${shown} of ${layerIds.length}` : "";
  for (const category of categories) {
    const group = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = category.label;
    group.append(heading);
    for (const leaf of category.leaves) {
      group.append(layerToggle(leaf));
    }
    for (const sub of category.groups) {
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = `${sub.label} (${sub.leaves.length})`;
      details.append(summary);
      for (const leaf of sub.leaves) {
        details.append(layerToggle(leaf));
      }
      group.append(details);
    }
    dom.layerList.append(group);
  }
}

function layerToggle(leaf) {
  const layer = currentState.layers[leaf.layerId];
  const label = document.createElement("label");
  // Classed so the row can carry a pointer-target floor: the checkbox itself is
  // 13px, and the label is what a click actually lands on.
  label.className = "layer-toggle";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = layer?.visible !== false;
  input.dataset.focusKey = `layer:${leaf.layerId}`;
  input.addEventListener("change", () => {
    dispatch({ type: "setLayerVisibility", layerId: leaf.layerId, visible: input.checked });
    render();
  });
  label.append(input, ` ${leaf.label} (${leaf.count})`);
  return label;
}

// The drawer's summary names both counters this surface carries, because they
// count different things and either one alone read as a contradiction. The
// status chip in the same window counts review diagnostics ("2 warnings");
// the scene brings its own issues ("3 clashes"). Showing only the latter made
// a warning-free review of a clashing model announce "0 issues" next to a chip
// that said otherwise. Both are named; whichever is empty stays out of the way.
function reviewTallyLabel() {
  const warnings = currentState.review
    ? cockpitStatusViewModel(currentState.review).warningCount
    : 0;
  const issues = (currentState.issues ?? []).length;
  const parts = [
    warnings > 0 ? `${warnings} warning${warnings === 1 ? "" : "s"}` : null,
    issues > 0 ? `${issues} issue${issues === 1 ? "" : "s"}` : null
  ].filter(Boolean);
  return parts.join("  ·  ");
}

function renderDiagnostics() {
  dom.diagnosticList.replaceChildren();
  dom.diagnosticList.className = "diagnostics-workflow";
  const reviewDiagnostics = currentState.review?.tables?.diagnostics?.rows ?? currentState.review?.diagnostics ?? [];
  const allSceneDiagnostics = currentState.diagnostics ?? [];
  const previewDiagnostics = allSceneDiagnostics.filter(isLoadOrPreviewDiagnostic);
  const sceneDiagnostics = allSceneDiagnostics.filter((diagnostic) => !isLoadOrPreviewDiagnostic(diagnostic));
  const loadDiagnostics = [...(currentState.reviewDiagnostics ?? []), ...previewDiagnostics];
  const provenance = (currentState.review?.provenance ?? []).map((record) => ({
    severity: "info",
    code: `PROVENANCE_${String(record.kind ?? "record").toUpperCase()}`,
    source: record.solver_name ?? record.kind ?? "review package",
    target: record.id ?? record.load_case ?? "review",
    message: `${record.load_case ? `Load case ${record.load_case}; ` : ""}${Object.keys(record.files ?? {}).length} linked artifact(s).`
  }));
  const issues = (currentState.issues ?? []).map((issue) => ({
    severity: issue.severity ?? "warning",
    code: issue.id ?? "SCENE_ISSUE",
    source: "scene issue",
    target: (issue.entity_ref ?? issue.load_case ?? (issue.object_ids ?? []).join(", ")) || "scene",
    message: issue.title ?? issue.message ?? "Scene issue without detail."
  }));

  renderDiagnosticGroup("Review diagnostics", reviewDiagnostics);
  renderDiagnosticGroup("Review provenance", provenance);
  renderDiagnosticGroup("Scene diagnostics", sceneDiagnostics);
  renderDiagnosticGroup("Scene issues", issues);
  renderDiagnosticGroup("Load and preview diagnostics", loadDiagnostics);
  // The evidence dock used to decide this; the list now lives in the Issues
  // task and shows itself whenever it has something to say.
  const nothingToShow = dom.diagnosticList.childElementCount === 0;
  dom.diagnosticList.hidden = nothingToShow;
  // And the disclosure around it. An empty <details> is not a quiet absence -
  // it is an invitation to click and find nothing there.
  const disclosure = dom.diagnosticList.closest("details");
  if (disclosure) disclosure.hidden = nothingToShow;
}

function isLoadOrPreviewDiagnostic(diagnostic) {
  const code = String(diagnostic?.code ?? "").toLowerCase();
  return code.startsWith("viewer.review.") || code.includes("preview");
}

function renderDiagnosticGroup(title, diagnostics) {
  // Empty groups are not drawn at all. They used to render a heading and a
  // "None reported." line, and because a <section> was appended even when the
  // group was empty the auto-hide in renderDiagnostics could never fire - so
  // the disclosure always opened on five headings and five "None reported."
  // lines, which reads as five problems rather than as none.
  if (diagnostics.length === 0) return;

  const section = document.createElement("section");
  section.className = "diagnostic-group";
  const heading = document.createElement("h2");
  heading.textContent = `${title} (${diagnostics.length})`;
  section.append(heading);

  for (const diagnostic of diagnostics) {
    const item = document.createElement("article");
    item.className = "diagnostic-item";
    const badge = document.createElement("span");
    badge.className = "severity-badge";
    badge.dataset.severity = String(diagnostic.severity ?? "info").toLowerCase();
    badge.textContent = String(diagnostic.severity ?? "info").toUpperCase();
    const message = document.createElement("p");
    message.textContent = diagnostic.message ?? "No detail supplied.";
    const trace = document.createElement("dl");
    appendTraceField(trace, "Source", diagnostic.source ?? "Not supplied");
    appendTraceField(trace, "Code", diagnostic.code ?? "diagnostic");
    appendTraceField(trace, "Target", diagnostic.target ?? "Not supplied");
    item.append(badge, message, trace);
    section.append(item);
  }
  dom.diagnosticList.append(section);
}

function appendTraceField(parent, labelText, valueText) {
  const term = document.createElement("dt");
  term.textContent = labelText;
  const value = document.createElement("dd");
  value.textContent = String(valueText);
  parent.append(term, value);
}

// Object navigation remains beside the result and display controls.
const FIND_SCOPES = [
  { id: "engineering", label: "Engineering" },
  { id: "body", label: "Body" },
  { id: "kind", label: "Kind" },
  { id: "material", label: "Material" },
  { id: "route", label: "Route" },
  { id: "group", label: "Group" },
  { id: "source", label: "Source" }
];

const BODY_GROUP_LABELS = {
  geometry: "Geometry",
  analysis_mesh: "FE mesh",
  subpoints: "Sub-points",
  deformed: "Deformed mesh",
  other: "Other (not a body)"
};

let findGroupBy = "engineering";

function openFind() {
  if (isBuildMode()) dom.displayPalette.open = true;
  else railExpanded = true;
  dom.objectsSection.open = true;
  render();
}

function closeFind() {
  dom.searchInput.blur();
}

dom.objectList.addEventListener("keydown", onObjectListKeydown);

function renderFindPane() {
  dom.findDismiss.hidden = currentSearch.trim() === "";

  const grouping = plainSelect(findGroupBy, FIND_SCOPES, (value) => {
    findGroupBy = value;
    render();
  });
  grouping.dataset.focusKey = "scope:grouping";
  dom.findScope.replaceChildren(propertyRow("Group by", grouping));
  renderObjects();
}

function renderObjects() {
  dom.objectList.replaceChildren();
  const matches = rankObjectMatches(currentState, currentSearch);
  const byId = new Map(matches.map((match) => [match.object.id, match]));
  const visible = new Set(currentState.visibleObjectIds ?? []);
  const selectedIds = new Set(relatedSelectionIds(currentState, currentState.selectedObjectIds ?? []));
  const tree = buildObjectTree(currentState, { groupBy: findGroupBy });

  let shown = 0;
  let hidden = 0;
  for (const group of tree.children) {
    const members = group.objectIds.filter((id) => byId.has(id));
    if (members.length === 0) continue;
    const drawn = members.filter((id) => visible.has(id));
    const notDrawn = members.filter((id) => !visible.has(id));
    shown += drawn.length;
    hidden += notDrawn.length;

    if (findGroupBy === "engineering") {
      if (group.id === "engineering:analysis") {
        // Solver-generated objects that map to no authored element. They were
        // listed as a flat run of peer rows with their authored siblings, which
        // meant a 34-isometric model opened on 300+ rows of generated ids and the
        // engineering objects came last - the screen-reader order was the inverse
        // of the task order. They are still reachable, and still searchable; they
        // are simply not peers of things an engineer drew.
        dom.objectList.append(groupHeader({ ...group, objectIds: members }, members.length, selectedIds));
        const details = document.createElement("details");
        details.className = "representation-list generated-list";
        details.open = Boolean(currentSearch.trim());
        const summary = document.createElement("summary");
        summary.textContent = `${members.length} solver-generated object${members.length === 1 ? "" : "s"}`;
        details.append(summary);
        for (const id of members) details.append(objectRow(byId.get(id), visible.has(id), selectedIds));
        dom.objectList.append(details);
      } else {
        const parent = members.find((id) => group.id === `engineering:${id}`);
        const primary = parent ?? drawn[0] ?? members[0];
        dom.objectList.append(objectRow(byId.get(primary), visible.has(primary), selectedIds));
        const derived = members.filter((id) => id !== primary);
        if (derived.length) {
          const details = document.createElement("details");
          details.className = "representation-list";
          // A matching authored pipe is already the answer. Expand its solver
          // representations only when the query specifically found those.
          details.open = Boolean(currentSearch.trim()) && !parent;
          const summary = document.createElement("summary");
          summary.textContent = `${derived.length} representation${derived.length === 1 ? "" : "s"}`;
          details.append(summary);
          for (const id of derived) details.append(objectRow(byId.get(id), visible.has(id), selectedIds));
          dom.objectList.append(details);
        }
      }
    } else {
      dom.objectList.append(groupHeader({ ...group, objectIds: members }, members.length, selectedIds));
      for (const id of drawn) dom.objectList.append(objectRow(byId.get(id), true, selectedIds));
    }
    // Never silently dropped. The old list skipped anything not currently drawn,
    // so searching for something in a body you had switched off returned an
    // empty pane with no explanation.
    if (findGroupBy !== "engineering" && notDrawn.length > 0) {
      dom.objectList.append(hiddenReveal(notDrawn, byId));
    }
  }

  if (shown === 0 && hidden === 0) {
    dom.objectList.append(metaLine(currentSearch.trim() ? "No object matches that." : "This scene has no objects."));
  }
  applyRovingTabindex();
  renderRailUtility(shown, hidden);
}

// A 34-isometric model has 300+ objects, and as a flat run of buttons the list
// was 300+ tab stops - so reaching a pipe by keyboard cost more than reaching it
// with the mouse, which is exactly backwards. Roving tabindex makes the list one
// stop with arrow-key movement inside it, which is what a listbox does. The
// list carries no role of its own because the rows are real buttons carrying
// aria-pressed: a listbox would replace those with options and cost the press
// semantics, so the arrow handling is the affordance and the buttons stay
// buttons.
// The rows the object list navigates: authored objects and the group headers
// that select them. Declared before the roving-tabindex pass that uses it.
const LIST_ROWS = "button[data-object-id], .group-header";

// Is this row something a reader can actually reach?
//
// Not `offsetParent` or `getClientRects()`. A button inside a collapsed
// <details> - which is where every solver-generated object now lives - still
// reports an offsetParent and a client rect in Chromium, so the obvious
// visibility test passes 201 unfocusable rows. Arrow keys then step onto one,
// `focus()` does nothing without throwing, and the list looks like it is
// swallowing every key. A row is reachable when every <details> above it is
// open; that is the whole test.
function rowIsReachable(row) {
  for (let node = row; node && node !== dom.objectList; node = node.parentElement) {
    if (node.tagName === "DETAILS" && !node.open) return false;
  }
  return true;
}

function navigableRows() {
  return [...dom.objectList.querySelectorAll(LIST_ROWS)].filter(rowIsReachable);
}

function applyRovingTabindex() {
  // Every row, not `button[tabindex]`. Nothing set that attribute, so the
  // previous selector matched zero elements and this was a no-op on every
  // render: 0 of 211 rows, and 0 of 2149 on the hydrogen plant, carried a
  // tabindex, so the list was as many tab stops as it has rows.
  //
  // Only reachable rows are roved. The single tab stop has to be a row a reader
  // can land on; if the first row in the DOM is inside a collapsed disclosure,
  // tabbing into the list would arrive somewhere that cannot be shown.
  const rows = navigableRows();
  const current = document.activeElement;
  const inList = current instanceof HTMLElement && dom.objectList.contains(current);
  const first = rows[0] ?? null;
  for (const row of rows) row.tabIndex = -1;
  if (first) first.tabIndex = 0;
  if (!inList) return;
  // Coming back from elsewhere keeps the last row the reader was on, rather than
  // throwing them to the top of a 300-row list.
  const remembered = dom.objectList.querySelector(`[data-object-id="${CSS.escape(current?.dataset?.objectId ?? "")}"]`);
  if (remembered instanceof HTMLElement && rowIsReachable(remembered)) {
    first.tabIndex = -1;
    remembered.tabIndex = 0;
  }
}

// Arrow keys move within the list; Home and End go to its ends. Anything else
// falls through, so typing in the search box above and Tab out of the list both
// behave as they always did.
function onObjectListKeydown(event) {
  if (event.defaultPrevented) return;
  // A keydown from a row bubbles with target = the row and currentTarget = the
  // list, so a guard demanding the two be identical can never be satisfied. Any
  // key pressed anywhere inside the list is the list's to answer; the key test
  // below is what decides whether we act.
  if (!(event.target instanceof HTMLElement)) return;
  if (!event.target.closest(LIST_ROWS)) return;
  const rows = navigableRows();
  if (rows.length === 0) return;
  const index = rows.indexOf(event.target.closest(LIST_ROWS));
  const forward = event.key === "ArrowDown";
  const backward = event.key === "ArrowUp";
  const jump = {
    Home: 0,
    End: rows.length - 1
  }[event.key];
  if (!forward && !backward && jump === undefined) return;
  event.preventDefault();
  const next = jump !== undefined
    ? jump
    : index < 0
      ? 0
      : Math.min(rows.length - 1, Math.max(0, index + (forward ? 1 : -1)));
  for (const row of rows) row.tabIndex = -1;
  rows[next].tabIndex = 0;
  rows[next].focus();
}

function groupHeader(group, count, selected) {
  const header = document.createElement("button");
  header.type = "button";
  header.className = "group-header";
  header.dataset.groupId = group.id;
  header.dataset.focusKey = `group:${group.id}`;
  const label = document.createElement("span");
  label.textContent = findGroupBy === "body" ? BODY_GROUP_LABELS[group.label] ?? group.label : group.label;
  const tally = document.createElement("span");
  tally.className = "group-count";
  tally.textContent = String(count);
  header.append(label, tally);
  header.title = "Select every matching object in this group";
  header.setAttribute("aria-pressed", String(group.objectIds.every(id => selected.has(id))));
  header.addEventListener("click", () => {
    dispatch({ type: "selectObjects", objectIds: group.objectIds });
    selectedObjectId = currentState.selectedObjectIds[0] ?? selectedObjectId;
    render();
  });
  return header;
}

function objectRow(match, drawn, selectedIds) {
  const object = match.object;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "object-row";
  button.dataset.objectId = object.id;
  button.title = object.id;
  button.dataset.focusKey = `object:${object.id}`;
  // Two spans concatenate into "Smoke pipepipe - element:..." with no separator
  // in the accessible name, so state it explicitly.
  button.setAttribute("aria-label", `${object.name || object.id} - ${object.kind}`);
  const selected = selectedIds.has(object.id);
  button.classList.toggle("selected", selected);
  button.setAttribute("aria-pressed", String(selected));
  if (!drawn) button.classList.add("not-drawn");

  // Which pipe is this - the whole job of this panel - is the entity ref, and it
  // used to be the tail of the second line, ellipsised away first. The ref now
  // leads its own line and the kind trails it, because `element:pipe_str_28` is
  // what goes in a bug report and `deformed_centerline` is only a label.
  const ref = refLabel(object.entity_ref);
  const name = document.createElement("span");
  name.className = "object-name";
  appendHighlighted(name, object.name || object.id, match);
  const meta = document.createElement("span");
  meta.className = "object-meta";
  if (ref) {
    const refSpan = document.createElement("span");
    refSpan.className = "object-ref";
    refSpan.textContent = ref;
    meta.append(refSpan);
  }
  if (object.kind) {
    const kind = document.createElement("span");
    kind.className = "object-kind";
    kind.textContent = object.kind;
    meta.append(kind);
  }
  button.append(name, meta);

  // Say which field the hit landed in whenever it was not one the row shows,
  // so a result never looks arbitrary.
  if (match.field && !["name", "id"].includes(match.field)) {
    const chip = document.createElement("span");
    chip.className = "match-chip";
    chip.textContent = `matched ${match.field}`;
    button.append(chip);
  }
  button.addEventListener("click", (event) => {
    selectedObjectId = object.id;
    dispatch({ type: "selectObject", objectId: object.id, additive: event.shiftKey });
    render();
  });
  return button;
}

function hiddenReveal(objectIds, byId) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "hidden-reveal";
  row.dataset.hiddenReveal = String(objectIds.length);
  row.textContent = `${objectIds.length} more hidden — show`;
  row.title = "These match but belong to a body that is switched off";
  row.addEventListener("click", () => {
    const layerIds = new Set();
    for (const id of objectIds) {
      for (const layerId of currentState.objectLayerIds?.[id] ?? []) layerIds.add(layerId);
    }
    for (const layerId of layerIds) dispatch({ type: "setLayerVisibility", layerId, visible: true });
    render();
  });
  return row;
}

function appendHighlighted(element, text, match) {
  const usable = match?.field === "name" && match.start >= 0 && match.end <= text.length;
  if (!usable) {
    element.textContent = text;
    return;
  }
  element.append(
    document.createTextNode(text.slice(0, match.start)),
    Object.assign(document.createElement("mark"), { textContent: text.slice(match.start, match.end) }),
    document.createTextNode(text.slice(match.end))
  );
}

function refLabel(ref) {
  if (typeof ref === "string") return ref;
  return ref?.kind && ref?.id ? `${ref.kind}:${ref.id}` : "";
}

// View utilities stay available while searching for objects.
function renderRailUtility(shown = 0, hidden = 0) {
  dom.railUtility.replaceChildren();
  // Selection actions belong to the selected object's inspector. Repeating
  // them here added three disabled buttons before anything was selected.
  const measure = document.createElement("button");
  measure.type = "button";
  measure.className = "utility-button";
  measure.dataset.measure = "";
  measure.textContent = measuring ? "Cancel measure" : "Measure two points";
  measure.setAttribute("aria-pressed", String(measuring));
  measure.addEventListener("click", () => {
    measuring = !measuring;
    measurementPoints = [];
    render();
  });
  dom.railUtility.append(measure);
  const readout = document.createElement("div");
  readout.className = "measurement-readout";
  readout.setAttribute("role", "status");
  const system = getUnitSystem(currentState);
  const coordinates = measurementPoints.map(({ point }, index) =>
    `P${index + 1} (${point.map((value) => formatQuantity(value, "m", system)).join(", ")})`);
  readout.textContent = measurementPoints.length === 2
    ? `${coordinates.join(" · ")} · Distance ${formatQuantity(distance(measurementPoints[0].point, measurementPoints[1].point), "m", system)}`
    : measuring ? `${coordinates.join(" · ")}${coordinates.length ? " · " : ""}Click ${coordinates.length ? "second" : "first"} point on visible geometry.` : "";
  dom.railUtility.append(readout);
  {
    // "All layers" is not here any more - the tree moved into the Display
    // strip, as the last row of the list whose curated rows it backs up.
    // Cut view lives in the Display palette; this row keeps the saved views.
    for (const [id, label] of [["views", "Saved views"]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "utility-button";
      button.dataset.railTool = id;
      button.dataset.focusKey = `tool:${id}`;
      button.setAttribute("aria-expanded", String(openPopoverId === id));
      button.textContent = label;
      button.addEventListener("click", () => {
        openPopoverId = openPopoverId === id ? null : id;
        render();
      });
      dom.railUtility.append(button);
    }
  }
  dom.findTally.textContent = hidden > 0 ? `${shown} drawn / ${hidden} hidden` : `${shown} objects`;
  // The unit chip used to end this row. It governs every quantity on screen,
  // including the inspector's in Build mode where this rail does not exist, so
  // it belongs to the session line at the bottom rather than to the rail.
}

let openPopoverId = null;
const expandedBodies = new Set();
let wallSectionOpen = false;
let bodyLegendOpen = false;

function renderRailPopover() {
  dom.railPopover.hidden = openPopoverId === null;
  if (dom.railPopover.hidden) return;
  dom.savedViews.hidden = openPopoverId !== "views";
}

// One issue row with one focus behaviour. The review rail and the build pane
// each used to build their own button and had both copy-pasted the click
// handler, so anything about "what selecting an issue does" had to be changed
// twice and drifted. Severity wording and the title fallback live here too,
// which is why the two lists can no longer spell them differently.
function issueRow(issue, { focusKey = null } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = issue.id === currentState.activeIssueId ? "selected" : "";
  if (focusKey) button.dataset.focusKey = focusKey;
  // Severity, then how bad, then what. The old row was "ERROR - element:X clashes
  // with element:Y" at 0.72rem, so 197 clashes were 197 identical lines with the
  // one number the solver had computed - the overlap - nowhere in them.
  const severity = document.createElement("span");
  severity.className = `issue-severity issue-severity-${issue.severity ?? "warning"}`;
  severity.textContent = String(issue.severity ?? "warning").toUpperCase();
  const title = document.createElement("span");
  title.className = "issue-title";
  title.textContent = issue.title ?? issue.id;
  button.append(severity, title);
  const metres = issueSeverityMetres(currentState, issue);
  if (metres > 0) {
    const magnitude = document.createElement("span");
    magnitude.className = "issue-magnitude";
    magnitude.textContent = `${formatQuantity(metres, "m", getUnitSystem(currentState))} overlap`;
    magnitude.title = "Overlap depth - the list is ordered worst first";
    button.append(magnitude);
  }
  // The disposition rides on the row, so a reviewer can see what has already been
  // decided without clicking into each issue. An untriaged issue and one someone
  // waived look the same in a list of forty, and that is the whole failure this
  // closes.
  const disposition = dispositionFor(currentState, issue.id);
  if (disposition) {
    const chip = document.createElement("span");
    chip.className = `issue-disposition-chip disposition-${disposition.status}`;
    chip.textContent = reviewStatus(disposition.status)?.label ?? disposition.status;
    chip.title = disposition.author
      ? `${disposition.status} by ${disposition.author}${disposition.at ? ` on ${disposition.at.slice(0, 10)}` : ""}`
      : disposition.status;
    button.append(chip);
  }
  button.addEventListener("click", () => {
    dispatch({ type: "focusIssue", issueId: issue.id });
    const marker = currentState.selectedObjectIds
      .map((objectId) => currentState.objects.find((obj) => obj.id === objectId))
      .find((obj) => obj?.kind === "clash_marker");
    selectedObjectId = marker?.id ?? currentState.selectedObjectIds[0] ?? null;
    render();
  });
  return button;
}


// One group of issues: a header that says how many and what the worst overlap
// is, the rows for the worst of them, and a disclosure holding the rest. The
// count is in the summary because the count is the finding - "197 clashes across
// 34 isometries" is the answer, and the 197 rows were never going to be read.
const ISSUE_ROW_LIMIT = 25;

// `row` builds one row, so each list keeps its own focus-key namespace: the
// review rail's rows and Build's rows are separate panels and both can be live.
// `target` is the list being filled - the two differ, and Build's list lives in
// the code pane.
function appendIssueGroup(group, row, target = dom.issueList) {
  const header = document.createElement("div");
  header.className = "issue-group-head";
  const label = document.createElement("span");
  label.className = `issue-severity issue-severity-${group.severity}`;
  label.textContent = group.severity.toUpperCase();
  const caseText = document.createElement("span");
  caseText.className = "issue-group-case";
  caseText.textContent = group.loadCase === "no_load_case" ? "no load case" : `case ${group.loadCase}`;
  const tally = document.createElement("span");
  tally.className = "issue-group-count";
  const worst = group.issues[0] ? issueSeverityMetres(currentState, group.issues[0]) : 0;
  tally.textContent = worst > 0
    ? `${group.total} · worst ${formatQuantity(worst, "m", getUnitSystem(currentState))}`
    : `${group.total}`;
  tally.title = "Issues in this group, and the deepest overlap among them";
  header.append(label, caseText, tally);

  // The participant that repeats across the group is the one fact that turns 197
  // rows into a finding: one cable tray, one clearance envelope, one support.
  const repeat = mostRepeatedParticipant(group.issues);
  if (repeat) {
    const culprit = document.createElement("p");
    culprit.className = "issue-group-culprit";
    culprit.textContent = `${group.total} involving ${repeat}`;
    header.append(culprit);
  }
  target.append(header);

  const shown = group.issues.slice(0, ISSUE_ROW_LIMIT);
  for (const issue of shown) {
    target.append(row(issue));
  }
  if (group.issues.length > shown.length) {
    const rest = document.createElement("details");
    rest.className = "issue-overflow";
    const summary = document.createElement("summary");
    summary.textContent = `${group.issues.length - shown.length} more, less severe`;
    rest.append(summary);
    for (const issue of group.issues.slice(ISSUE_ROW_LIMIT)) {
      rest.append(row(issue));
    }
    target.append(rest);
  }
}

function mostRepeatedParticipant(issues) {
  const counts = new Map();
  for (const issue of issues) {
    for (const participant of issueParticipants(currentState, issue)) {
      counts.set(participant, (counts.get(participant) ?? 0) + 1);
    }
  }
  let best = null;
  let bestCount = 0;
  for (const [participant, count] of counts) {
    if (count > bestCount) {
      best = participant;
      bestCount = count;
    }
  }
  // Only worth saying when it is actually most of the group, or every group of
  // two would claim its single participant as the culprit.
  return bestCount >= 3 && bestCount >= issues.length * 0.5 ? best : null;
}

function renderIssues() {
  dom.issueList.replaceChildren();
  const filterLabel = document.createElement("label");
  const filterInput = document.createElement("input");
  filterInput.type = "checkbox";
  filterInput.checked = issueFilters.operatingOnly;
  filterInput.dataset.focusKey = "issue-filter";
  filterInput.addEventListener("change", () => {
    issueFilters = { ...issueFilters, operatingOnly: filterInput.checked };
    renderIssues();
  });
  filterLabel.append(filterInput, " Operating-only");
  dom.issueList.append(filterLabel);

  const groups = triageIssues(currentState, issueFilters);
  if (groups.length === 0) {
    const empty = document.createElement("div");
    empty.className = "meta";
    empty.textContent = "No issues.";
    dom.issueList.append(empty);
    // The record's doorway is this panel, so it has to appear even when the
    // review has no generated issues at all - which is exactly the case for a
    // review whose only findings are results someone disposed of.
    dom.issueList.append(renderReviewRecordExport());
    return;
  }
  // The focus key is what puts the keyboard back where it was after the
  // re-render this list triggers on every click, so it is set where the row is
  // built rather than passed around as a prefix.
  for (const group of groups) {
    appendIssueGroup(group, (issue) => issueRow(issue, { focusKey: `issue:${issue.id}` }));
  }
  dom.issueList.append(renderReviewRecordExport());
}

// The record has to be able to leave. Dispositions that die with the tab answer
// no one's question, and a review meeting wants a spreadsheet rather than a
// screenshot - so the export is CSV, and the JSON beside it carries the
// transition history the spreadsheet cannot hold.
function renderReviewRecordExport() {
  const wrapper = document.createElement("div");
  wrapper.className = "review-record-export";
  const tally = dispositionTally(currentState);
  const summary = document.createElement("p");
  summary.className = "review-record-summary";
  if (tally.touched === 0) {
    summary.textContent = "No dispositions recorded. Select an issue or result finding to record a decision.";
    wrapper.append(summary);
    return wrapper;
  }
  const parts = REVIEW_STATUSES
    .filter((status) => tally[status.id] > 0)
    .map((status) => `${tally[status.id]} ${status.label.toLowerCase()}`);
  const findings = Object.entries(currentState.reviewDispositions ?? {}).filter(([id, record]) =>
    id.startsWith("finding:") && REVIEW_STATUSES.some((status) => status.id === record?.status)).length;
  const issues = tally.touched - findings;
  const subjects = [
    issues > 0 ? `${issues} issue${issues === 1 ? "" : "s"}` : null,
    findings > 0 ? `${findings} result finding${findings === 1 ? "" : "s"}` : null
  ].filter(Boolean);
  summary.textContent = `${parts.join(" · ")} across ${subjects.join(" and ")}.`;
  wrapper.append(summary);

  if (!currentState.reviewerName) {
    const prompt = document.createElement("p");
    prompt.className = "review-record-author";
    // Said plainly rather than implied: there is no authentication here, so the
    // name in the record is a claim by the person typing it.
    prompt.textContent = "No reviewer name set, so the exported record is unattributed.";
    wrapper.append(prompt);
  }

  const csv = document.createElement("button");
  csv.type = "button";
  csv.className = "bar-button";
  csv.dataset.focusKey = "review-record-csv";
  csv.textContent = "Export record (CSV)";
  csv.title = "One row per disposition, with the reviewer, the timestamp and the reason";
  csv.addEventListener("click", () => {
    const record = toReviewRecord(currentState, { at: new Date().toISOString() });
    download(new Blob([reviewRecordCsv(record)], { type: "text/csv;charset=utf-8" }), "review-dispositions.csv");
  });

  const json = document.createElement("button");
  json.type = "button";
  json.className = "bar-button";
  json.dataset.focusKey = "review-record-json";
  json.textContent = "Export record (JSON)";
  json.title = "The same record with the full transition history";
  json.addEventListener("click", () => {
    const record = toReviewRecord(currentState, { at: new Date().toISOString() });
    download(new Blob([JSON.stringify(record, null, 2)], { type: "application/json;charset=utf-8" }), "review-record.json");
  });

  wrapper.append(csv, json);
  return wrapper;
}


function renderBuildIssues() {
  // Build mode hides the rail, so the live model's own issues would have no
  // list UI at all. They surface here, in the code pane: one row per issue,
  // each focusing the 3D camera exactly like its review-rail twin. Review
  // bundles keep their rail list; each mode shows its own bundle's issues.
  dom.buildIssues.replaceChildren();
  const issues = isBuildMode() ? (currentState.issues ?? []) : [];
  dom.buildIssues.hidden = issues.length === 0;
  if (issues.length === 0) return;
  // Worst first, rolled up per load case, with the count kept in the summary.
  // This list used to be 197 identical rows in a 516px column, which is the
  // moment in the product where the reader most needs to be told where to look.
  const groups = triageIssues(currentState, {});
  const total = issues.length;
  const heading = document.createElement("h2");
  const worst = issues.reduce(
    (deepest, issue) => Math.max(deepest, issueSeverityMetres(currentState, issue)),
    0
  );
  heading.textContent = worst > 0
    ? `Model issues (${total} · deepest ${formatQuantity(worst, "m", getUnitSystem(currentState))})`
    : `Model issues (${total})`;
  dom.buildIssues.append(heading);
  for (const group of groups) {
    appendIssueGroup(
      group,
      (issue) => issueRow(issue, { focusKey: `build-issue:${issue.id}` }),
      dom.buildIssues
    );
  }
}


function renderProperties() {
  const detailsOpen = dom.properties.querySelector("[data-selection-details]")?.open ?? false;
  const mappingDetailsOpen = new Set([...dom.properties.querySelectorAll("[data-mapping-details][open]")]
    .map(details => details.dataset.mappingDetails));
  // The script links below are drawn against this; model.py's input listener redraws when it flips.
  studio.linesMoved = scriptLinesMoved();
  const summary = getSelectionSummary(currentState, selectedObjectId);
  dom.propertyActions.replaceChildren();
  dom.properties.replaceChildren();
  const issueSummary = currentState.activeIssueId ? getIssueSummary(currentState, currentState.activeIssueId) : null;
  dom.inspector.hidden = !summary && !issueSummary;
  if (!summary) {
    if (issueSummary) {
      dom.properties.append(renderEvidenceHead({ title: "Issue" }));
      dom.properties.append(renderPropertySection({ title: "Details", rows: issueSummary }));
    } else {
      const empty = document.createElement("div");
      empty.className = "meta";
      empty.textContent = "Select an object.";
      dom.properties.append(empty);
    }
    return;
  }
  const sections = summary.sections;
  const selectedObject = currentState.objects.find((obj) => obj.id === selectedObjectId);
  if (selectedObject?.entity_ref && currentState.selectedObjectIds.length === 1) {
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.textContent = "Copy Entity Ref";
    copyButton.dataset.focusKey = "action:copy";
    copyButton.addEventListener("click", () => {
      // Announced only once the write resolved. This used to swallow the
      // rejection and report "Copied" regardless, so on a non-secure origin the
      // reviewer was told the ref was on the clipboard when it was not.
      const write = navigator.clipboard?.writeText(selectedObject.entity_ref);
      if (!write) {
        setStatus("Clipboard unavailable in this browser - select the value to copy it", true);
        return;
      }
      void write.then(
        () => setStatus(`Copied ${selectedObject.entity_ref}`),
        () => setStatus("Could not copy - select the value to copy it", true)
      );
    });
    dom.propertyActions.append(copyButton);
  }
  const fitButton = document.createElement("button");
  fitButton.type = "button";
  fitButton.textContent = "Fit selected";
  fitButton.dataset.focusKey = "action:fit";
  fitButton.addEventListener("click", () => {
    dispatch({ type: "fitSelection" });
    render();
  });
  const hideButton = document.createElement("button");
  hideButton.type = "button";
  hideButton.textContent = "Hide selected";
  hideButton.dataset.focusKey = "action:hide";
  hideButton.addEventListener("click", () => {
    dispatch({ type: "hideSelected" });
    render();
  });
  const isolateButton = document.createElement("button");
  isolateButton.type = "button";
  isolateButton.textContent = "Isolate selected";
  isolateButton.dataset.focusKey = "action:isolate";
  isolateButton.addEventListener("click", () => {
    dispatch({ type: "isolateSelection" });
    render();
  });
  dom.propertyActions.append(fitButton, hideButton, isolateButton, appendRestoreViewAction());
  // Only on a member that belongs to a run of two or more, so the action is not
  // sitting on an inspector that cannot answer it.
  const diagramAction = runDiagramAction();
  if (diagramAction) {
    dom.propertyActions.append(diagramAction);
  }
  const clearButton = document.createElement("button");
  clearButton.type = "button";
  clearButton.textContent = "Clear selection";
  clearButton.dataset.focusKey = "action:clear";
  clearButton.addEventListener("click", () => { dispatch({ type: "selectObjects", objectIds: [] }); render(); });
  dom.propertyActions.append(clearButton);
  if ((currentState.selectedObjectIds ?? []).length > 1) {
    const objects = currentState.selectedObjectIds.map(id => currentState.objects.find(o => o.id === id)).filter(Boolean);
    const groups = [...new Set(objects.flatMap(o => o.group_ids ?? o.metadata?.groups ?? []))];
    dom.properties.append(renderEvidenceHead({
      title: `${objects.length} objects selected`,
      lede: groups.length ? `Groups: ${groups.join(", ")}` : "Multiple objects",
      meta: "Fit, hide and isolate apply to the whole selection."
    }));
    for (const object of objects) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = object.name || object.id;
      button.addEventListener("click", () => { dispatch({ type: "selectObject", objectId: object.id }); render(); });
      dom.properties.append(button);
    }
    return;
  }
  dom.properties.append(renderEvidenceHead(summary));
  // A load arrow's entity ref names its node, so it is recognised by kind.
  if (isBuildMode() && (/^(element|support|component|port|coupling):/.test(selectedObject?.entity_ref ?? "") || selectedObject?.kind === "applied_load")) {
    dom.properties.append(renderScriptLink(selectedObject));
  }
  if (summary.dofs) {
    dom.properties.append(renderRestraintStrip(summary.dofs, summary.restraintLine));
  }
  if (isBuildMode() && sections.some(section => section.id?.startsWith("interface_mapping:"))) {
    const section = document.createElement("section");
    section.className = "property-section";
    const label = document.createElement("label");
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = currentState.interfaceMappingsVisible !== false;
    toggle.dataset.focusKey = "interface-mapping-visibility";
    toggle.addEventListener("change", () => {
      dispatch({ type: "setInterfaceMappingsVisible", visible: toggle.checked });
      render();
    });
    label.append(toggle, " Show interface mapping");
    const legend = document.createElement("p");
    legend.className = "evidence-note";
    legend.textContent = "Amber: source point. Cyan: selected boundary. Spokes show membership, not individual constraint equations.";
    section.append(label, legend);
    dom.properties.append(section);
  }
  const details = document.createElement("details");
  details.className = "evidence-reference";
  details.dataset.selectionDetails = "";
  details.open = detailsOpen;
  const detailsTitle = document.createElement("summary");
  detailsTitle.textContent = "Detailed properties";
  detailsTitle.dataset.focusKey = "selection:details";
  details.append(detailsTitle);
  for (const section of sections) {
    const rendered = renderEvidenceSection(section, mappingDetailsOpen.has(section.id));
    if (section.id === "meshing" && selectedObject?.kind === "imported_component" &&
        selectedObject.metadata?.geometry_representation !== "bounds_envelope" &&
        currentState.geometryAssets.some(asset => asset.id === selectedObject.geometry_asset_id && asset.format === "mesh")) {
      const label = document.createElement("label");
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.checked = currentState.sourceMeshObjectIds?.includes(selectedObject.id) ?? false;
      toggle.dataset.focusKey = `source-mesh:${selectedObject.id}`;
      toggle.addEventListener("change", () => {
        dispatch({ type: "setSourceMeshVisible", objectId: selectedObject.id, visible: toggle.checked });
        render();
      });
      label.append(toggle, " Show surface triangles");
      rendered.append(label);
      if (isBuildMode() && selectedObject.metadata?.analysis_regions?.length && studio.hasReview && !studio.reviewStale) {
        const solvedMesh = document.createElement("button");
        solvedMesh.type = "button";
        solvedMesh.textContent = "View solved FE mesh in Review";
        solvedMesh.dataset.focusKey = `solver-mesh:${selectedObject.id}`;
        solvedMesh.addEventListener("click", async () => {
          await setMode("review");
          if (bundleKey(currentBundleUrl) !== "review") return;
          if (!currentState.geometryAssets.some(asset => asset.generation_config?.source === "tuba.analysis_mesh.volume_skin")) {
            setStatus("No solved solid FE mesh is available in this review.", true);
            return;
          }
          dispatch({ type: "showAnalysisMesh" });
          render();
        });
        rendered.append(solvedMesh);
      }
    }
    const host = ["physical", "quantities", "result_values"].includes(section.id) ? details : dom.properties;
    host.append(rendered);
  }
  const relations = importedRelationButtons(selectedObject);
  if (relations) dom.properties.append(relations);
  const inputs = currentState.selectedObjectIds.length === 1 ? elementInputSection(currentState, selectedObject) : null;
  if (inputs) dom.properties.append(renderEvidenceSection(inputs));
  if (details.children.length > 1) dom.properties.append(details);
  if (issueSummary) {
    dom.properties.append(renderPropertySection({ title: "Issue", rows: issueSummary }));
    dom.properties.append(renderDispositionSection({ kind: "issue", subjectId: issueSummary.id }));
  } else if (selectedFindingSubject) {
    // A finding's disposition, reached from the object the reviewer just walked
    // to. Same controls, same refusal, same export - only the address differs.
    const finding = activeSubjectFinding();
    const addressed = finding ? activeFindingSubject(finding) : null;
    if (addressed) {
      dom.properties.append(renderPropertySection({
        title: "Finding",
        rows: {
          element: addressed.address.element_id ?? addressed.address.object_id ?? "unknown",
          quantity: [addressed.address.field, addressed.address.component].filter(Boolean).join(" / ") || "unspecified",
          load_case: addressed.address.load_case ?? "unspecified",
          result_state: addressed.address.result_state_id ?? "unspecified"
        }
      }));
      dom.properties.append(renderDispositionSection({ kind: "finding", ...addressed }));
    }
  }
  const contact = renderContactReview(currentState, dispatch, render, "selection", selectedObjectId);
  if (contact) dom.properties.append(contact);
  if (Object.keys(summary.reference).length > 0) {
    dom.properties.append(renderReference(summary.reference));
  }
}

// What was selected, in words, before any number. The lede is the panel's one
// sentence of prose; the meta line carries the name, node and position that
// used to arrive as four separate id rows.
function renderEvidenceHead(summary) {
  const head = document.createElement("div");
  head.className = "evidence-head";
  const titleRow = document.createElement("div");
  titleRow.className = "evidence-title-row";
  const title = document.createElement("h2");
  title.className = "evidence-title";
  title.textContent = summary.title;
  titleRow.append(title);
  if (summary.badge) {
    const badge = document.createElement("span");
    badge.className = "evidence-badge";
    badge.textContent = summary.badge;
    titleRow.append(badge);
  }
  head.append(titleRow);
  if (summary.lede) {
    const lede = document.createElement("p");
    lede.className = "evidence-lede";
    lede.textContent = summary.lede;
    head.append(lede);
  }
  if (summary.meta) {
    const meta = document.createElement("div");
    meta.className = "evidence-meta";
    meta.textContent = summary.meta;
    head.append(meta);
  }
  return head;
}

// Option A from the design canvas: one cell per degree of freedom, so the
// filled cells make a shape you can compare across supports without reading.
// A cell is too narrow for a word longer than "one-way", so spring and one-way
// carry a glyph as well - and the state word underneath is the glyph's key.
const DOF_GLYPHS = Object.freeze({
  spring: "M1 5h1.6l1.6-3.4 2.4 6.8 2.4-6.8L10.6 5H13",
  "one-way": "M6 1.5l4 6H2z M0.5 9.5h11"
});

function renderRestraintStrip(dofs, sourceLine) {
  const section = document.createElement("section");
  section.className = "property-section";
  const heading = document.createElement("h3");
  heading.textContent = "Restraint";
  const chip = scriptLineChip(sourceLine);
  if (chip) heading.append(chip);
  const strip = document.createElement("div");
  strip.className = "restraint-strip";
  for (const dof of dofs) {
    const column = document.createElement("div");
    column.className = "restraint-dof";
    const cell = document.createElement("div");
    cell.className = `restraint-cell is-${dof.state.replace(/\s+/g, "-")}`;
    const axis = document.createElement("span");
    axis.textContent = dof.axis;
    cell.append(axis);
    const path = DOF_GLYPHS[dof.state];
    if (path) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 14 11");
      svg.setAttribute("width", "14");
      svg.setAttribute("height", "11");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "1.3");
      svg.setAttribute("stroke-linejoin", "round");
      svg.setAttribute("aria-hidden", "true");
      const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
      shape.setAttribute("d", path);
      svg.append(shape);
      cell.append(svg);
    }
    const word = document.createElement("div");
    word.className = `restraint-word is-${dof.state.replace(/\s+/g, "-")}`;
    word.textContent = dof.state;
    // The cell is decorative once the word is read out with it, so the pair
    // announces as one thing rather than as "X" then "one-way".
    column.setAttribute("role", "group");
    column.setAttribute("aria-label", `${dof.axis} ${dof.state}`);
    column.append(cell, word);
    strip.append(column);
  }
  section.append(heading, strip);
  return section;
}

function importedRelationButtons(object) {
  const data = object?.metadata ?? {};
  const links = getGeometryRelations(currentState, object?.id);
  const selector = object?.kind === "imported_port" ? data.metadata?.face_selector : null;
  if (!links.length && !selector) return null;
  const section = document.createElement("section");
  section.className = "property-section";
  const heading = document.createElement("h3");
  heading.textContent = links.length ? "Inspect connections" : "Geometric selector";
  const buttons = document.createElement("div");
  buttons.className = "geometry-relations";
  if (links.length) {
    const highlight = document.createElement("button");
    highlight.type = "button";
    highlight.textContent = "Highlight connections";
    highlight.dataset.focusKey = `connections:${object.id}`;
    highlight.setAttribute("aria-pressed", String(connectionHighlightObjectId === object.id));
    highlight.addEventListener("click", () => {
      connectionHighlightObjectId = connectionHighlightObjectId === object.id ? null : object.id;
      render();
    });
    buttons.append(highlight);
  }
  for (const link of links) {
    const button = document.createElement("button");
    button.type = "button"; button.textContent = link.label;
    button.dataset.focusKey = `geometry-relation:${link.id}`;
    button.addEventListener("click", () => { dispatch({ type: "selectObject", objectId: link.id }); render(); });
    buttons.append(button);
  }
  if (selector) {
    const button = document.createElement("button");
    button.type = "button"; button.textContent = "Copy selector for Python";
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(pythonLiteral(selector));
        button.textContent = "Selector copied";
      } catch { button.textContent = "Copy the source_local_selector row"; }
    });
    buttons.append(button);
  }
  section.append(heading, buttons);
  return section;
}

function renderEvidenceSection(section, detailsOpen = false) {
  const wrapper = document.createElement("section");
  wrapper.className = "property-section";
  const heading = document.createElement("h3");
  heading.textContent = section.title;
  if (section.id === "profile" && section.profile) {
    const browse = document.createElement("button");
    browse.type = "button";
    browse.className = "script-line-chip";
    browse.textContent = "Browse profiles";
    browse.addEventListener("click", () => void openProfileLibrary(section.profile.section));
    heading.append(browse);
  }
  const headingChip = scriptLineChip(section.sourceLine);
  if (headingChip) heading.append(headingChip);
  wrapper.append(heading);
  // A section you can see is a section you can check against the table under it.
  // The drawing is derived from the same profile record the rows come from, so
  // the two cannot disagree about what this member is.
  if (section.profile) {
    const diagram = profileDiagram(section.profile);
    if (diagram) {
      const figure = document.createElement("figure");
      figure.className = "profile-figure";
      figure.append(diagram);
      const caption = document.createElement("figcaption");
      caption.textContent = "Section A–A · from dimensions";
      figure.append(caption);
      wrapper.append(figure);
    }
    const derived = profilePropertyRows(section.profile, formatProfileQuantity);
    if (derived.length) {
      const derivedTable = document.createElement("table");
      derivedTable.className = "property-table profile-properties";
      const derivedBody = document.createElement("tbody");
      for (const row of derived) {
        const tr = document.createElement("tr");
        const th = document.createElement("th");
        th.scope = "row";
        th.textContent = row.label;
        const td = document.createElement("td");
        td.textContent = row.value;
        tr.append(th, td);
        derivedBody.append(tr);
      }
      derivedTable.append(derivedBody);
      wrapper.append(derivedTable);
    }
  }
  const table = document.createElement("table");
  table.className = "property-table";
  const body = document.createElement("tbody");
  // The drawing and derived table already carry the profile. Repeating its
  // nested properties JSON and collision radius adds implementation data.
  const mappingDetails = section.id?.startsWith("interface_mapping:")
    ? section.lines.filter(line => ["Interface", "Method", "Face group", "Node group", "Mapped cells", "Mapped nodes"].includes(line.label))
    : [];
  const lines = section.id === "profile" && section.profile
    ? section.lines.filter((line) => line.label.endsWith("_m") && line.label !== "collision_radius_m")
      .map((line) => ({ ...line, label: line.label.replace(/_m$/, "").replaceAll("_", " "),
        value: formatQuantity(line.value, "m", getUnitSystem(currentState)) }))
    : section.lines.filter(line => !mappingDetails.includes(line));
  for (const line of lines) {
    if (line.kind === "note") {
      continue;
    }
    const row = document.createElement("tr");
    const label = document.createElement("th");
    label.scope = "row";
    label.textContent = line.label;
    const cell = document.createElement("td");
    cell.textContent = formatPropertyValue(line.value, line.label);
    cell.title = typeof line.value === "object" ? JSON.stringify(line.value) : String(line.value);
    const chip = scriptLineChip(line.sourceLine);
    if (chip) cell.append(chip);
    row.append(label, cell);
    body.append(row);
  }
  table.append(body);
  if (body.children.length) wrapper.append(table);
  for (const line of lines.filter((entry) => entry.kind === "note")) {
    const note = document.createElement("p");
    note.className = "evidence-note";
    note.textContent = line.label;
    wrapper.append(note);
  }
  if (mappingDetails.length) {
    const details = document.createElement("details");
    details.className = "evidence-reference";
    details.dataset.mappingDetails = section.id;
    details.open = detailsOpen;
    const summary = document.createElement("summary");
    summary.textContent = "Technical details";
    summary.dataset.focusKey = `mapping-details:${section.id}`;
    details.append(summary, renderPropertySection({ title: "", rows: Object.fromEntries(mappingDetails.map(line => [line.label, line.value])) }));
    wrapper.append(details);
  }
  return wrapper;
}

// The ids, folded away, and only the ones nothing else derives.
function renderReference(reference) {
  const details = document.createElement("details");
  details.className = "evidence-reference";
  const summary = document.createElement("summary");
  summary.textContent = "Reference";
  details.append(summary);
  details.append(renderPropertySection({ title: "", rows: reference }));
  return details;
}

function renderPropertySection(section) {
  const wrapper = document.createElement("section");
  wrapper.className = "property-section";
  const heading = document.createElement("h3");
  heading.textContent = section.title;
  // A titleless section is the Reference well: its <summary> is the heading.
  heading.hidden = !section.title;
  const table = document.createElement("table");
  table.className = "property-table";
  const body = document.createElement("tbody");
  for (const [key, value] of Object.entries(section.rows ?? {})) {
    const row = document.createElement("tr");
    const label = document.createElement("th");
    label.scope = "row";
    label.textContent = key;
    const cell = document.createElement("td");
    cell.textContent = formatPropertyValue(value, key);
    cell.title = typeof value === "object" ? JSON.stringify(value) : String(value);
    row.append(label, cell);
    body.append(row);
  }
  table.append(body);
  wrapper.append(heading, table);
  return wrapper;
}

// The disposition controls, as a titled section so it reads as a decision rather
// than as another field of the issue. The same controls serve a finding and an
// issue, because the decision is the same decision - and only the address differs.
//
// `waived` is refused without a reason, and the refusal is stated before the
// reviewer loses what they typed rather than as a validator that appears after
// they hit save.
function renderDispositionSection(subject) {
  const section = document.createElement("section");
  section.className = "issue-disposition";
  const heading = document.createElement("h3");
  heading.textContent = subject.kind === "finding" ? "Disposition — finding" : "Disposition";
  section.append(heading);
  if (subject.address) {
    section.append(metaLine(describeAddress(subject.address)));
  }
  section.append(...appendIssueReviewActions(subject));
  return section;
}

// The address, said in words. This is the sentence that makes a finding
// disposition mean something three months later: which element, which quantity,
// which result step.
function describeAddress(address) {
  const parts = [];
  parts.push(address.element_id ?? address.object_id ?? "unknown element");
  const quantity = [address.field, address.component].filter(Boolean).join(" / ");
  if (quantity) {
    parts.push(quantity);
  }
  parts.push(address.load_case ?? address.result_state_id ?? "unknown case");
  const line = parts.join(" — ");
  if (!Number.isFinite(Number(address.value))) {
    return line;
  }
  const system = getUnitSystem(currentState);
  const magnitude = formatQuantity(address.value, address.unit ?? "", system);
  const utilization = Number.isFinite(Number(address.utilization))
    ? ` · u=${formatUtilization(address.utilization)}`
    : "";
  return `${line}: ${magnitude}${utilization}`;
}

function appendIssueReviewActions(subject) {
  const record = dispositionFor(currentState, subject.subjectId);
  const currentStatus = record?.status ?? "open";

  const reviewer = document.createElement("input");
  reviewer.type = "text";
  reviewer.className = "issue-reviewer";
  reviewer.placeholder = "Reviewer name";
  reviewer.value = currentState.reviewerName ?? "";
  reviewer.setAttribute("aria-label", "Reviewer name (self-declared)");
  reviewer.dataset.focusKey = "issue-reviewer";
  reviewer.addEventListener("change", () => {
    dispatch({ type: "setReviewerName", name: reviewer.value });
    render();
  });

  const status = document.createElement("select");
  status.setAttribute("aria-label", "Issue Status");
  status.dataset.focusKey = "issue-status";
  for (const declaration of REVIEW_STATUSES) {
    const element = document.createElement("option");
    element.value = declaration.id;
    element.textContent = declaration.label;
    element.title = declaration.description;
    element.selected = declaration.id === currentStatus;
    status.append(element);
  }

  const comment = document.createElement("textarea");
  comment.setAttribute("aria-label", "Issue Comment");
  comment.dataset.focusKey = "issue-comment";
  comment.placeholder = record?.status === "waived" || currentStatus === "waived"
    ? "What is being waived, and why"
    : "Note (optional)";
  comment.value = record?.comment ?? "";

  const refusal = document.createElement("p");
  refusal.className = "issue-refusal";
  refusal.setAttribute("role", "status");
  refusal.hidden = true;

  const commit = () => {
    const reason = dispositionRefusal({ status: status.value, comment: comment.value });
    refusal.hidden = !reason;
    refusal.textContent = reason ?? "";
    if (reason) {
      return;
    }
    dispatch({
      type: "recordDisposition",
      subjectId: subject.subjectId,
      address: subject.address,
      status: status.value,
      comment: comment.value,
      at: new Date().toISOString()
    });
    render();
  };
  status.addEventListener("change", commit);
  comment.addEventListener("change", commit);

  const actions = [reviewer, status, comment, refusal];
  if (record && record.transitions.length > 0) {
    const history = document.createElement("p");
    history.className = "issue-history";
    // The history is the point of keeping transitions rather than overwriting.
    // "Examined, then re-opened" is the finding; the current status is not.
    history.textContent = `${record.transitions.length} recorded change${record.transitions.length === 1 ? "" : "s"}`
      + `, last by ${record.author ?? "an unnamed reviewer"}`;
    if (record.at) {
      history.textContent += ` on ${record.at.slice(0, 10)}`;
    }
    history.title = record.transitions
      .map((transition) => `${transition.at ?? "?"} ${transition.status}${transition.comment ? ` — ${transition.comment}` : ""}`)
      .join("\n");
    actions.push(history);
  }
  return actions;
}

// Restoring the view is a lens action, not a decision about an issue, so it sits
// with the other view actions rather than inside the disposition section.
function appendRestoreViewAction() {
  const restoreButton = document.createElement("button");
  restoreButton.type = "button";
  restoreButton.textContent = "Restore view";
  restoreButton.dataset.focusKey = "issue-restore";
  restoreButton.hidden = !(currentState.hiddenObjectIds?.length || currentState.isolatedObjectIds?.length
    || currentState.sectionBox || currentState.focusSelection);
  restoreButton.addEventListener("click", () => {
    dispatch({ type: "restoreVisibility" });
    render();
  });
  return restoreButton;
}

function renderCanvas() {
  if (viewportUnavailable) {
    setStatus("Results ready · 3D unavailable", true);
    return;
  }
  try {
    viewportRenderer ??= createThreeCanvasRenderer(dom.canvas, {
      onViewChange: () => { if (searchAnnotations.length) drawSearchAnnotations(searchAnnotations); },
      viewportInsets: () => getViewportInsets(dom.canvas, { right: dom.inspector }),
      resizeTargets: [dom.inspector]
    });
  } catch (error) {
    if (error?.code !== WEBGL2_UNAVAILABLE) throw error;
    viewportUnavailable = true;
    renderViewportUnavailable();
    setStatus("Results ready · 3D unavailable", true);
    return;
  }
  renderCameraControls();
  const graph = viewportRenderer.render(currentState);
  const result = graph;
  if (connectionHighlightObjectId !== null && connectionHighlightObjectId === selectedObjectId) {
    applySelectionHighlight(graph, [...currentState.selectedObjectIds,
      ...getGeometryRelations(currentState, selectedObjectId).map(link => link.id)]);
    viewportRenderer.redraw();
  }
  applyHoverHighlight(graph, hoveredObjectId);
  if (hoveredObjectId) viewportRenderer.redraw();
  lastRenderGraph = result;
  // What is actually drawn, not what the graph could draw. The scene-graph
  // cache stopped rebuilding when only visibility changes, so a hidden object
  // stays in renderableObjects with visible=false - and this diagnostic is read
  // as "what is on screen" by the layer-state and profile checks, which is the
  // question it has to answer.
  const objectIds = [...new Set(result.renderableObjects
    .filter((object) => object.visible !== false)
    .flatMap((object) => object.userData.objectIds ?? []))];
  globalThis.__tubaViewer = {
    bootId,
    state: currentState,
    lastRender: {
      diagnostics: result.diagnostics,
      objectIds,
      renderableCount: result.renderableObjects.length
    },
    resultReview: {
      hotspots: getHotspots(currentState),
      legend: getScalarLegend(currentState)
    }
  };
  if (result.diagnostics.length > 0) {
    setStatus(`Ready with ${result.diagnostics.length} render warning(s)`, "warn");
  } else {
    setStatus("Ready");
  }
}

function renderViewportUnavailable() {
  dom.viewport.dataset.renderer = "unavailable";
  const panel = document.createElement("section");
  panel.className = "viewport-unavailable";
  panel.dataset.viewportUnavailable = "";
  panel.setAttribute("aria-label", "3D view unavailable");

  const heading = document.createElement("h2");
  heading.textContent = "3D view unavailable";
  const explanation = document.createElement("p");
  explanation.textContent = "This browser could not start WebGL2. The review report carries the processed result tables.";
  const action = document.createElement("p");
  action.textContent = "Try a current browser with graphics acceleration enabled, then reload this review.";
  panel.append(heading, explanation, action);
  dom.viewport.append(panel);
}

// The canvas carries tabindex="0" and an aria-label announcing an "Interactive
// 3D engineering review viewport", but had no keyboard path to the camera at
// all: OrbitControls.listenToKeyEvents was never called and nothing bound a
// keydown. Focusing it and pressing a key did nothing.
const ORBIT_KEY_STEP_RAD = Math.PI / 24;
const CANVAS_KEY_ACTIONS = {
  ArrowLeft: () => viewportRenderer?.orbitBy(-ORBIT_KEY_STEP_RAD, 0),
  ArrowRight: () => viewportRenderer?.orbitBy(ORBIT_KEY_STEP_RAD, 0),
  ArrowUp: () => viewportRenderer?.orbitBy(0, -ORBIT_KEY_STEP_RAD),
  ArrowDown: () => viewportRenderer?.orbitBy(0, ORBIT_KEY_STEP_RAD),
  "+": () => viewportRenderer?.zoomBy(1.25),
  "=": () => viewportRenderer?.zoomBy(1.25),
  "-": () => viewportRenderer?.zoomBy(0.8),
  _: () => viewportRenderer?.zoomBy(0.8),
  Home: () => viewportRenderer?.resetView(),
  "0": () => viewportRenderer?.resetView(),
  x: () => viewportRenderer?.setStandardView("positiveX"),
  X: () => viewportRenderer?.setStandardView("negativeX"),
  y: () => viewportRenderer?.setStandardView("positiveY"),
  Y: () => viewportRenderer?.setStandardView("negativeY"),
  z: () => viewportRenderer?.setStandardView("positiveZ"),
  Z: () => viewportRenderer?.setStandardView("negativeZ"),
  i: () => viewportRenderer?.setStandardView("iso"),
  I: () => viewportRenderer?.setStandardView("iso")
};

dom.canvas.addEventListener("keydown", (event) => {
  if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
    event.preventDefault();
    const rect = dom.canvas.getBoundingClientRect();
    openSelectOther(lastPickPosition ?? { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 });
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const action = CANVAS_KEY_ACTIONS[event.key];
  if (!action) return;
  // Arrow keys would otherwise scroll the workspace out from under the canvas.
  event.preventDefault();
  action();
});

dom.canvas.addEventListener("click", (event) => {
  if (suppressNextCanvasClick) {
    suppressNextCanvasClick = false;
    return;
  }
  if (!currentState) {
    return;
  }
  lastPickPosition = { clientX: event.clientX, clientY: event.clientY };
  if (event.altKey) {
    openSelectOther(event);
    return;
  }
  if (viewportRenderer?.handleGizmoClick(event)) {
    return;
  }
  const rect = dom.canvas.getBoundingClientRect();
  const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  if (measuring) {
    const hit = pickRenderedPoint(lastRenderGraph, point, { width: rect.width, height: rect.height });
    if (hit) {
      measurementPoints.push(hit);
      if (measurementPoints.length === 2) measuring = false;
      render();
    }
    return;
  }
  const objectId = pickRenderedObject(lastRenderGraph, point, { width: rect.width, height: rect.height });
  if (objectId) {
    selectedObjectId = objectId;
    dispatch({ type: "selectObject", objectId, additive: event.shiftKey });
    render();
  }
});

function previewPick(objectId) {
  hoveredObjectId = objectId;
  dom.canvas.dataset.hoverObjectId = objectId ?? "";
  if (lastRenderGraph) applyHoverHighlight(lastRenderGraph, objectId);
  viewportRenderer?.redraw();
}

function closeSelectOther() {
  closePickList();
  if (dom.selectOther.matches(":popover-open")) {
    dom.selectOther.hidePopover();
    previewPick(null);
  }
}

function openSelectOther(event) {
  if (!lastRenderGraph || !currentState) return;
  lastPickPosition = { clientX: event.clientX, clientY: event.clientY };
  pendingHoverPoint = null;
  closeSelectOther();
  const rect = dom.canvas.getBoundingClientRect();
  const hits = pickRenderedPoints(lastRenderGraph,
    { x: event.clientX - rect.left, y: event.clientY - rect.top },
    { width: rect.width, height: rect.height });
  if (hits.length && !hits.some(hit => currentState.selectedObjectIds.includes(selectionRepresentative(currentState, hit.objectId)))) {
    dispatch({ type: "selectObject", objectId: selectionRepresentative(currentState, hits[0].objectId) });
    render();
  }
  dom.pickList.replaceChildren();
  for (const hit of hits) {
    const objectId = selectionRepresentative(currentState, hit.objectId);
    const object = currentState.objects.find(candidate => candidate.id === objectId);
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.pickObjectId = objectId;
    button.setAttribute("role", "menuitemcheckbox");
    button.setAttribute("aria-checked", String(currentState.selectedObjectIds.includes(objectId)));
    const name = document.createElement("strong");
    name.textContent = object?.name || object?.entity_ref || objectId;
    const detail = document.createElement("span");
    detail.textContent = object?.kind?.replaceAll("_", " ") ?? "";
    button.title = [name.textContent, object?.metadata?.section, object?.entity_ref].filter(Boolean).join(" · ");
    button.append(name, detail);
    button.addEventListener("pointerenter", () => previewPick(objectId));
    button.addEventListener("focus", () => previewPick(objectId));
    button.addEventListener("click", click => {
      dispatch({ type: "selectObject", objectId, additive: click.shiftKey });
      render();
      dom.canvas.focus({ preventScroll: true });
    });
    dom.pickList.append(button);
  }
  dom.pickOpen.disabled = !hits.length;
  dom.pickOpen.textContent = `Select Other (${hits.length})`;
  dom.selectOther.showPopover();
  const popup = dom.selectOther.getBoundingClientRect();
  dom.selectOther.style.left = `${Math.max(8, Math.min(event.clientX + 8, innerWidth - popup.width - 8))}px`;
  dom.selectOther.style.top = `${Math.max(8, Math.min(event.clientY + 8, innerHeight - popup.height - 8))}px`;
  const firstItem = !dom.pickOpen.disabled ? dom.pickOpen
    : dom.selectionTools.hidden ? dom.selectOther : dom.selectionTools.querySelector("button:not(:disabled)") ?? dom.selectOther;
  firstItem.focus({ preventScroll: true });
}

function closePickList() {
  if (dom.pickList.matches(":popover-open")) dom.pickList.hidePopover();
}

function openPickList(focus = false) {
  if (dom.pickOpen.disabled) return;
  dom.pickList.showPopover();
  const anchor = dom.pickOpen.getBoundingClientRect();
  const menu = dom.selectOther.getBoundingClientRect();
  const popup = dom.pickList.getBoundingClientRect();
  const left = menu.right + popup.width + 4 <= innerWidth - 8 ? menu.right + 4 : menu.left - popup.width - 4;
  dom.pickList.style.left = `${Math.max(8, Math.min(left, innerWidth - popup.width - 8))}px`;
  dom.pickList.style.top = `${Math.max(8, Math.min(anchor.top, innerHeight - popup.height - 8))}px`;
  if (focus) dom.pickList.querySelector("button")?.focus({ preventScroll: true });
}

dom.pickOpen.addEventListener("pointerenter", () => openPickList());
dom.pickOpen.addEventListener("click", () => openPickList(true));
dom.pickList.addEventListener("toggle", event => {
  dom.pickOpen.setAttribute("aria-expanded", String(event.newState === "open"));
  if (event.newState === "closed") previewPick(null);
});

dom.canvas.addEventListener("contextmenu", event => {
  event.preventDefault();
  if (!suppressNextCanvasClick) openSelectOther(event);
});
dom.selectOther.addEventListener("toggle", event => {
  if (event.newState === "closed") previewPick(null);
});
dom.selectOther.addEventListener("keydown", event => {
  const inPickList = dom.pickList.contains(event.target);
  if (event.key === "ArrowRight" && event.target === dom.pickOpen) {
    event.preventDefault();
    openPickList(true);
    return;
  }
  if (inPickList && ["Escape", "ArrowLeft"].includes(event.key)) {
    event.preventDefault();
    closePickList();
    dom.pickOpen.focus({ preventScroll: true });
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    closeSelectOther();
    dom.canvas.focus({ preventScroll: true });
    return;
  }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const rows = (inPickList ? [...dom.pickList.querySelectorAll("button")]
    : [dom.pickOpen, ...dom.selectionTools.querySelectorAll("button")]).filter(button => !button.disabled && !button.closest("[hidden]"));
  if (!rows.length) return;
  event.preventDefault();
  const index = rows.indexOf(document.activeElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1
    : (index + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
  rows[next].focus({ preventScroll: true });
  rows[next].scrollIntoView({ block: "nearest" });
});

dom.resetView.addEventListener("click", () => viewportRenderer?.resetView());
dom.valueLabelsToggle.addEventListener("change", () => {
  dispatch({ type: "setValueLabelsVisible", visible: dom.valueLabelsToggle.checked });
  render();
});
dom.bodyLegendToggle.addEventListener("click", () => {
  bodyLegendOpen = !bodyLegendOpen;
  render();
});

// The open Display palette ends above the result legend instead of covering
// it. The legend's height follows its field, bands and notices, so it is
// measured; styles.css spends the clearance on the palette's max-height.
if (typeof ResizeObserver === "function") {
  new ResizeObserver(() => {
    const legend = dom.viewportLegend;
    const clearance = legend.offsetHeight ? dom.viewport.clientHeight - legend.offsetTop : 0;
    dom.viewport.style.setProperty("--legend-clearance", `${clearance}px`);
  }).observe(dom.viewportLegend);
}

dom.displayPalette.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !dom.displayPalette.open) return;
  event.preventDefault();
  dom.displayPalette.open = false;
  dom.displayPalette.querySelector("summary").focus();
});
// The canvas does not dismiss the palette: orbiting to judge a cut or an
// opacity while the controls stay open is the point of a floating palette.
// Escape (here or on the canvas) and the Display toggle still close it.
document.addEventListener("pointerdown", (event) => {
  if (event.target === dom.canvas) return;
  if (!dom.displayPalette.contains(event.target)) dom.displayPalette.open = false;
});

dom.canvas.addEventListener("pointerdown", (event) => {
  closeSelectOther();
  orbiting = true;
  pointerDownPoint = { x: event.clientX, y: event.clientY };
  suppressNextCanvasClick = false;
  pendingHoverPoint = null;
});

dom.canvas.addEventListener("pointermove", (event) => {
  if (!pointerDownPoint) return;
  const deltaX = event.clientX - pointerDownPoint.x;
  const deltaY = event.clientY - pointerDownPoint.y;
  if (deltaX * deltaX + deltaY * deltaY > ORBIT_CLICK_DRAG_THRESHOLD_PX ** 2) {
    suppressNextCanvasClick = true;
  }
});

globalThis.addEventListener("pointerup", () => {
  orbiting = false;
  pointerDownPoint = null;
});

globalThis.addEventListener("pointercancel", () => {
  orbiting = false;
  pointerDownPoint = null;
  suppressNextCanvasClick = false;
});

dom.canvas.addEventListener("mousemove", (event) => {
  lastPickPosition = { clientX: event.clientX, clientY: event.clientY };
  if (
    orbiting ||
    dom.selectOther.matches(":popover-open") ||
    !currentState ||
    !lastRenderGraph
  ) return;
  pendingHoverPoint = { x: event.clientX, y: event.clientY };
  if (hoverFrameId !== null) return;
  hoverFrameId = requestAnimationFrame(function pickHover() {
    hoverFrameId = null;
    if (orbiting || !pendingHoverPoint || !lastRenderGraph) return;
    if (performance.now() - lastHoverPickTime < 32) {
      hoverFrameId = requestAnimationFrame(pickHover);
      return;
    }
    lastHoverPickTime = performance.now();
    const rect = dom.canvas.getBoundingClientRect();
    const objectId = pickRenderedObject(
      lastRenderGraph,
      { x: pendingHoverPoint.x - rect.left, y: pendingHoverPoint.y - rect.top },
      { width: rect.width, height: rect.height }
    );
    pendingHoverPoint = null;
    if (objectId === hoveredObjectId) return;
    hoveredObjectId = objectId;
    dom.canvas.dataset.hoverObjectId = objectId ?? "";
    applyHoverHighlight(lastRenderGraph, objectId);
    viewportRenderer.redraw();
  });
});

// Without this a highlight outlives the pointer. A stale hover used to be wiped
// by the next render; now that hover outranks selection - so a render while the
// cursor rests on an object cannot drop it - the leave has to clear it itself,
// or the last object hovered stayed tinted after the cursor left the canvas.
dom.canvas.addEventListener("mouseleave", () => {
  pendingHoverPoint = null;
  if (hoveredObjectId === null) return;
  hoveredObjectId = null;
  dom.canvas.dataset.hoverObjectId = "";
  if (lastRenderGraph) applyHoverHighlight(lastRenderGraph, null);
  viewportRenderer?.redraw();
});

// Severity is three-valued, not two. It was a boolean, so a render warning had
// to pass `true` and came out in the error treatment: a red-bordered chip that
// was the loudest thing in the header, for diagnostics that do not stop
// anything. And because the auto-hide keys on the literal text "Ready", a
// message like "Ready with 2 render warning(s)" never hid either, so the
// loudest element on screen was also permanent.
//
// `true` still means error, so the fifteen call sites that pass it keep working.
function setStatus(message, severity = false) {
  const level = severity === true ? "error" : severity || "ok";
  // [data-runtime-status] is role="status" aria-live="polite": rewriting announces.
  // renderCanvas ends with setStatus("Ready") on every render, so without this
  // guard a screen reader said "Ready" after every checkbox, tab, slider nudge
  // and opacity click.
  if (dom.status.textContent === message && dom.status.dataset.level === level) {
    return;
  }
  dom.status.textContent = message;
  dom.status.dataset.level = level;
  dom.status.dataset.error = String(level === "error");
  dom.status.dataset.ready = String(level === "ok" && ["Ready", "Live preview connected"].includes(message));
}

// Every failure goes through here, so there is exactly one place where a raw
// backend string can reach the status strip and it is never the whole message.
// The detail is kept and parked under the header's Technical details
// disclosure, because a traceback is where the bug lives - it just is not what a
// reviewer needs read at them.
function setErrorStatus(error, context = "") {
  const { message, detail } = humanizeError(error, context);
  if (dom.errorOutput) {
    dom.errorOutput.textContent = detail || message;
    dom.errorDetail.hidden = false;
  } else if (detail) {
    const meta = dom.sceneMeta ?? dom.appShell.querySelector("[data-scene-meta]");
    if (meta) {
      const block = document.createElement("pre");
      block.className = "status-detail";
      block.textContent = detail;
      meta.append(block);
    }
  }
  setStatus(message, true);
}

function connectLivePreview(wsUrl) {
  const socket = new WebSocket(wsUrl, previewProtocols(wsUrl));
  socket.addEventListener("open", () => {
    // Startup loads precede this subscription; changes in that interval had no
    // listener and must not turn those snapshots into reusable stages.
    studioBundles.clear();
    studio.connected = true;
    setStatus("Live preview connected");
  });
  socket.addEventListener("message", (event) => {
    void handleLivePreviewEvent(event.data);
  });
  socket.addEventListener("error", () => {
    studio.connected = false;
    studioBundles.clear();
    setStatus("Live preview connection failed · reload to reconnect", true);
  });
  socket.addEventListener("close", () => {
    studio.connected = false;
    studioBundles.clear();
    if (currentState) {
      setStatus("Live preview disconnected · reload to reconnect", true);
    }
  });
}

async function handleLivePreviewEvent(raw) {
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    setStatus("Live preview sent invalid JSON", true);
    return;
  }
  if (["script_error", "scene_reloaded", "process_finished", "process_failed",
    "solve_finished", "review_ready", "review_failed"].includes(message.type)) studioBundles.clear();
  // model.py was saved from another editor and failed to run.
  if (message.type === "script_error" || message.type === "scene_reloaded") {
    profileSourceGeneration++;
    profileSourceCode = null;
    dom.profileLibrary.close();
  }
  if (message.type === "script_error") {
    void meshClient.refresh();
    if (studio.available) {
      await refreshStudioProject();
      dispatch({ type: "setBodyVisibility", bodyId: "analysis_mesh", visible: false });
      dispatch({ type: "setBodyVisibility", bodyId: "geometry", visible: true });
      studio.reviewStale = Boolean(message.review_stale);
      showScriptError(message);
      render();
    }
    return;
  }
  if (message.type === "mesh_status") {
    await meshClient.refresh();
    if (studio.available) await refreshStudioProject();
    if (currentState) renderSolveControls();
    return;
  }
  if (["process_started", "process_finished", "process_failed"].includes(message.type)) {
    studio.processRunning = message.type === 'process_started';
    await refreshStudioProject();
    if (message.type === 'process_failed') setErrorStatus({ message: message.error ?? studio.project?.process?.error }, 'Hydraulics did not finish.');
    render();
    return;
  }
  if (["solve_started", "solve_failed", "solve_finished", "review_ready", "review_failed"].includes(message.type)) {
    await handleSolveEvent(message);
    return;
  }
  if (message.type === "scene_reloaded") {
    if (studio.available) await refreshStudioProject();
    if (studio.available) void meshClient.refresh();
    if (message.bundle) {
      // A project studio rebuilt one of its two bundles; the one not on screen
      // only moves the status.
      studio.reviewStale = Boolean(message.review_stale);
      // A Run here or a save elsewhere: the open .comm follows the model that just ran.
      if (message.bundle === "build") void loadComm();
      if (bundleKey(currentBundleUrl) !== message.bundle) {
        await refreshScriptFromDisk();
        render();
        return;
      }
    }
    const bundleUrl = message.bundle ?? message.bundle_url ?? currentBundleUrl;
    currentBundleUrl = bundleUrl;
    try {
      await loadBundle(bundleUrl, { preserve: true });
      await refreshScriptFromDisk();
      showGeneratedMesh();
      render();
      // In the studio the script pane already says what ran; a revision number
      // parked in the header only reads as jargon.
      setStatus(studio.available ? "Ready" : "Preview reloaded");
    } catch (error) {
      setErrorStatus(error, "The rebuilt model could not be reloaded.");
    }
    return;
  }
}

function metaLine(text) {
  const line = document.createElement("div");
  line.className = "meta";
  line.textContent = text;
  return line;
}

// A band heading that carries the state it is set to. Uppercase name, mono
// value: the name says which control group this is, the value says what it is
// doing to the scene when the group itself has scrolled out of the pane.
function railGroup(labelText, stateText = "") {
  const band = document.createElement("div");
  band.className = "rail-group";
  const heading = document.createElement("h2");
  heading.textContent = labelText;
  band.append(heading);
  if (stateText) {
    const state = document.createElement("span");
    state.className = "rail-group-state";
    state.textContent = stateText;
    band.append(state);
  }
  return band;
}

// One label, one control, on one line. The label-above-control stack this
// replaces cost 56px for the same pair, which is what filled the rail. A single
// form control is wrapped so the row label names it; a cluster of controls
// (slider plus button, a row of chips) is not, because a label may only name one
// thing - those carry their own aria-label.
function propertyRow(labelText, control) {
  const isControl = control.tagName === "SELECT" || control.tagName === "INPUT";
  const row = document.createElement(isControl ? "label" : "div");
  row.className = "prow";
  const name = document.createElement("span");
  name.className = "pname";
  name.textContent = labelText;
  if (isControl) focusKeyFor(control, labelText);
  row.append(name, control);
  return row;
}

// Every panel is replaceChildren()d on render, which destroys whatever the
// reviewer was inside. This is how restoreFocus puts them back.
function focusKeyFor(control, name) {
  control.dataset.focusKey = `bar:${name}`;
}

function plainSelect(value, options, onChange) {
  const select = document.createElement("select");
  for (const option of options) {
    const normalized = typeof option === "string" ? { id: option, label: option } : option;
    const element = document.createElement("option");
    element.value = normalized.id;
    element.textContent = normalized.label;
    element.selected = normalized.id === value;
    select.append(element);
  }
  select.title = select.options[select.selectedIndex]?.textContent ?? "";
  select.addEventListener("change", () => onChange(select.value));
  return select;
}

function glyphIcon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "8");
  svg.setAttribute("height", "9");
  svg.setAttribute("viewBox", "0 0 8 9");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const attributes of name === "pause"
    ? [{ x: "0", width: "3" }, { x: "5", width: "3" }]
    : []) {
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", attributes.x);
    rect.setAttribute("y", "0");
    rect.setAttribute("width", attributes.width);
    rect.setAttribute("height", "9");
    rect.setAttribute("fill", "currentColor");
    svg.append(rect);
  }
  if (name === "play") {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M0 0l8 4.5L0 9z");
    path.setAttribute("fill", "currentColor");
    svg.append(path);
  }
  return svg;
}

function hexColor(value) {
  return `#${Number(value).toString(16).padStart(6, "0")}`;
}


function formatPercent(ratio) {
  const value = Number(ratio) * 100;
  if (!Number.isFinite(value)) return "";
  return `${value >= 1 ? value.toFixed(0) : value.toFixed(2)}%`;
}

const DEFORMATION_RADIANS_PER_MS = 0.003;
let deformationAnimation = null;

function toggleDeformationAnimation() {
  if (deformationAnimation) {
    stopDeformationAnimation();
    render();
    return;
  }
  const base = getVisualDeformationDisplayScale(currentState);
  if (!(base > 1)) return;
  deformationAnimation = { base, frameId: null, startedAt: null };
  viewportRenderer?.setDeformationInteraction(true);
  deformationAnimation.frameId = requestAnimationFrame(stepDeformationAnimation);
  render();
}

function stopDeformationAnimation() {
  if (!deformationAnimation) return;
  const { base, frameId } = deformationAnimation;
  if (frameId !== null) cancelAnimationFrame(frameId);
  deformationAnimation = null;
  viewportRenderer?.setDeformationInteraction(false);
  // Put the scale back where the reviewer left it, so pausing never silently
  // changes the exaggeration a screenshot was taken at.
  dispatch({ type: "setVisualDeformationScale", scale: base });
}

function stepDeformationAnimation(timestamp = 0) {
  if (!deformationAnimation) return;
  deformationAnimation.frameId = requestAnimationFrame(stepDeformationAnimation);
  deformationAnimation.startedAt ??= timestamp;
  const phase = (timestamp - deformationAnimation.startedAt) * DEFORMATION_RADIANS_PER_MS;
  // Swings between the true displacement and the chosen exaggeration rather
  // than through zero: x1 is the honest shape, and that is the useful anchor.
  const sweep = (1 - Math.cos(phase)) / 2;
  dispatch({ type: "setVisualDeformationScale", scale: 1 + (deformationAnimation.base - 1) * sweep });
  if (!viewportRenderer?.renderDeformation(currentState)) renderCanvas();
}

globalThis.addEventListener("beforeunload", stopDeformationAnimation);

// The focus key is passed rather than taken from the label, because these labels
// carry their own value ("Displacement vector scale 1.5x") and the unit they are
// denominated in. A key derived from that text changes on the very edit whose
// render it has to survive, so restoreFocus could never find the control again.
function numericControl(labelText, value, step, onChange, key = labelText) {
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "number";
  input.min = "0";
  input.step = step;
  input.value = String(value);
  focusKeyFor(input, key);
  input.addEventListener("change", () => onChange(input.value));
  label.append(labelText, input);
  return label;
}

// On change, not input. onChange re-renders, and a render replaceChildren()s the
// pane this lives in - so firing per input event destroyed the element under the
// pointer at the drag's first step, and dropped keyboard focus to <body> after
// one arrow press, because these were the only rebuilt controls without a focus
// key. The thumb still tracks the pointer during the drag; the scene catches up
// on release, and the focus key puts the caret back after the render.
function rangeControl(labelText, value, min, max, step, onChange, key = labelText) {
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  focusKeyFor(input, key);
  input.addEventListener("change", () => onChange(input.value));
  label.append(labelText, input);
  return label;
}


function formatScale(value) {
  const number = Number(value);
  return Number.isFinite(number) ? String(Math.round(number * 1000) / 1000) : "1";
}

// Typing opens the finder. The field used to filter a list inside a collapsed
// disclosure, so typing in it changed nothing you could see.
dom.searchInput.addEventListener("input", () => {
  currentSearch = dom.searchInput.value;
  openFind();
});

dom.searchInput.addEventListener("focus", openFind);

dom.findDismiss.addEventListener("click", () => {
  currentSearch = "";
  dom.searchInput.value = "";
  closeFind();
  render();
});

dom.searchInput.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  // First Escape clears a query, second leaves the finder - so a mistyped
  // query never costs you the pane.
  if (currentSearch.trim()) {
    currentSearch = "";
    dom.searchInput.value = "";
    render();
    return;
  }
  closeFind();
});

dom.railToggle.addEventListener("click", () => {
  railExpanded = !railExpanded;
  renderRailChrome();
});

// -- Build mode: model.py beside the scene ----------------------------------

// The studio CLI opens the viewer with ?preview_ws=; a loopback page with no
// gallery catalog is the same server opened by hand. Anything else is a static
// bundle, where probing would only log a 404.
function mayBeStudio(catalog) {
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);
  return !startupConfig.embed && Boolean(startupConfig.previewWebSocketUrl || (loopback && catalog.length === 0));
}

// Null for anything that is not a studio's JSON: a static host 404s, and the dev
// server answers unknown paths with its index page.
async function fetchStudioJson(path) {
  try {
    const response = await fetch(path, { cache: "no-store" });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function loadStudioProject(catalog) {
  if (!mayBeStudio(catalog)) return false;
  const info = await fetchStudioJson("/api/project");
  if (!info?.ok) return false;
  studio.project = info;
  if (dom.projectsLink && info.launcher_url) {
    const url = new URL(info.launcher_url, window.location.href);
    if (["127.0.0.1", "localhost"].includes(url.hostname) && url.protocol === "http:") {
      dom.projectsLink.href = url.href;
      dom.projectsLink.hidden = false;
    }
  }
  studio.hasReview = Boolean(info.has_review);
  studio.reviewStale = Boolean(info.review_stale);
  studio.solving = Boolean(info.solving);
  studio.preparing = Boolean(info.preparing_review);
  return true;
}

async function refreshStudioProject() {
  const info = await fetchStudioJson('/api/project');
  if (!info?.ok) return;
  studio.project = info;
  studio.hasReview = Boolean(info.has_review);
  studio.reviewStale = Boolean(info.review_stale);
  studio.processRunning = info.process?.status === 'running';
  if (currentState) currentState.studioProcessCurrent = Boolean(bundleKey(currentBundleUrl) === 'build' &&
    ['passed', 'rejected'].includes(info.process?.status) && info.process.bound_fingerprint === currentState.process?.bound_fingerprint);
}

async function initStudio(catalog) {
  if (!mayBeStudio(catalog)) return;
  const result = await fetchStudioJson("/api/script");
  if (typeof result?.code !== "string") return;
  studio.available = true;
  await meshClient.refresh();
  // loadStudioProject settled hasReview/reviewStale a few lines earlier, so the
  // rule itself lives in workflowState with the rest of the stage tree and is
  // tested there rather than through a browser.
  const stage = openingStage(studio);
  setScriptText(result.code);
  studio.diskCode = editorSource(result.code);
  studio.sourceRevision = result.source_revision;
  await showStudioBundle(stage);
  dispatch({ type: "setStage", stage });
  // The rail opens on workflowState's default tab - Results for a solved review,
  // Issues otherwise - so nothing here claims a task. This decides which stage
  // opens, not what the rail opens on.
  render();
}

function sameHostPreviewSocketUrl() {
  return `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/preview/ws`;
}

// What is on screen, derived in one place from the session's facts. Every
// render site below asks this rather than recombining the mode globals, the
// rail flag and the embed flag for itself - which is how the opening stage
// came to be hardcoded in initStudio where nothing could test it.
function currentWorkspace() {
  return workspaceView(currentState ?? {}, { railExpanded });
}

// The stage lives in the scene state, so moving stages is a dispatch. studio
// and sourceView keep only what is theirs - whether they are available, what
// they can solve - and no longer carry a second copy of which stage we are in.
function currentStage() {
  return currentWorkspace().stage;
}

function isBuildMode() {
  return currentWorkspace().stage === "build";
}

// -- A published bundle's editable model.py and original solver .comm --------

async function loadBundleSource(baseUrl) {
  clearBundleSource();
  const derived = deriveBundleSource(currentBundle?.scene, currentBundle?.review);
  if (!derived) return;
  const root = String(baseUrl).replace(/\/+$/, "");
  let script;
  try {
    script = await fetchBundleText(root, derived.scriptUri);
  } catch {
    // A bundle that names a script it does not ship has nothing to show; the
    // review stands on its own.
    return;
  }
  sourceView.available = true;
  sourceView.baseUrl = root;
  sourceView.scriptUri = derived.scriptUri;
  sourceView.loadCases = derived.loadCases;
  sourceView.text.set(derived.scriptUri, script);
  setScriptText(script);
  const draft = bundleDrafts.get(root);
  if (draft) {
    dom.codeText.value = draft.code;
    renderGutter();
  }
  renderCodeFoot();
}

function clearBundleSource() {
  sourceView.preview = null;
  if (!studio.available) { studio.error = null; dom.codeProblem.hidden = true; }
  sourceView.available = false;
  sourceView.baseUrl = ".";
  sourceView.scriptUri = null;
  sourceView.loadCases = [];
  sourceView.text.clear();
  if (!studio.available) studio.codeTab = null;
}

async function fetchBundleText(baseUrl, uri) {
  const response = await fetch(`${baseUrl}/${uri}`, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Failed to load ${uri}: ${response.status} ${response.statusText}`);
  }
  const contentType = response.headers?.get?.("content-type") ?? "";
  if (contentType.toLowerCase().includes("text/html")) {
    throw new Error(`Expected text from ${uri}, but received HTML.`);
  }
  return response.text();
}

function renderMode() {
  const view = currentWorkspace();
  document.body.dataset.studio = String(studio.available);
  document.body.dataset.mode = view.stage === "build" ? "build" : "review";
  dom.modeSwitch.hidden = !(studio.available || sourceView.available) || currentState.embed;
  for (const button of dom.modeSwitch.querySelectorAll("[data-mode]")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === document.body.dataset.mode));
  }
  dom.codePane.hidden = !view.scriptVisible;
  dom.codeText.readOnly = !(studio.available || sourceView.available);
  dom.profilesOpen.hidden = currentState.embed;
  renderCodeTabs();
  renderCodeMeshToggle();
  renderSolveControls();
  renderCodeFoot();
}

function renderCodeMeshToggle() {
  if (!dom.codeMeshToggle) return;
  const meshBody = getBodies(currentState).find((candidate) => candidate.id === "analysis_mesh");
  const vm = meshToggleViewModel(meshBody, meshNative());
  dom.codeMeshToggle.hidden = Boolean(vm.hidden);
  if (vm.hidden) return;
  dom.codeMeshToggle.dataset.action = vm.action;
  dom.codeMeshToggle.disabled = Boolean(vm.disabled);
  dom.codeMeshToggle.setAttribute("aria-pressed", String(Boolean(vm.pressed)));
  dom.codeMeshToggle.setAttribute("aria-busy", String(Boolean(vm.busy)));
  dom.codeMeshToggle.title = vm.title;
  dom.codeMeshLabel.textContent = vm.label;
}

// -- Build mode's file tabs: model.py is the source, every .comm is generated --

// A studio owns the load cases in its study.py; a published bundle carries them
// in its scene and review. Both feed the same tab strip.
function codePaneCases() {
  return studio.available ? (studio.project?.load_cases ?? []) : sourceView.loadCases.map((entry) => entry.name);
}

function renderCodeTabs() {
  const cases = codePaneCases();
  const selected = currentState.activeLoadCase ?? cases[0] ?? null;
  const previousTab = studio.codeTab;
  // The generated file belongs to the selected case; model.py stays open when
  // it was selected. loadComm's request counter rejects late case responses.
  if (studio.codeTab !== null) studio.codeTab = cases.includes(selected) ? selected : null;
  const { codeTab } = studio;
  const names = [...new Set([...getLoadCaseOptions(currentState).map((entry) => entry.id), ...cases])];
  const key = JSON.stringify([studio.available, names, selected]);
  if (dom.codeTabs.dataset.cases !== key || !dom.codeTabs.children.length) {
    dom.codeTabs.dataset.cases = key;
    const source = codeTabButton(null, "model.py", "Edit the model and its inputs");
    dom.codeTabs.replaceChildren(source);
    if (selected && cases.includes(selected)) {
      dom.codeTabs.append(codeTabButton(selected, "Solver .comm",
        `${selected}.comm — read-only Code_Aster input for the selected case`));
    }
    dom.codeCase.replaceChildren(...names.map((name) => new Option(name, name)));
  }
  dom.codeCase.value = selected ?? "";
  dom.codeCase.parentElement.parentElement.hidden = names.length === 0;
  for (const button of dom.codeTabs.children) {
    button.setAttribute("aria-pressed", String((button.dataset.codeTab || null) === codeTab));
  }
  dom.codeGutter.hidden = codeTab !== null;
  dom.codeText.parentElement.hidden = codeTab !== null;
  dom.commText.hidden = codeTab === null;
  dom.codeRun.hidden = !(studio.available || sourceView.available) || codeTab !== null;
  const runLabel = dom.codeRun.querySelector?.("[data-code-run-label]") ?? dom.codeRun;
  runLabel.textContent = studio.available ? (studio.running ? "Updating geometry…" : "Update geometry")
    : browserJob ? "Stop" : "Update geometry";
  dom.codeRun.title = studio.available ? "Save model.py and update geometry (Ctrl+Enter)"
    : browserJob ? "Stop the browser preview" : "Run Python in your browser (Ctrl+Enter)";
  dom.codeReset.hidden = studio.available || !sourceView.available;
  dom.codeDownload.hidden = studio.available || !sourceView.available;
  if (codeTab !== null) dom.codeState.textContent = "Read-only";
  else if (!studio.available) dom.codeState.textContent = browserJob ? browserProgress
    : sourceView.preview ? (dom.codeText.value === sourceView.preview.code ? "Geometry preview" : "Edited · run to update")
    : bundleSourceEdited() ? "Edited draft" : "";
  else if (dom.codeState.textContent === "Read-only") dom.codeState.textContent = "";
  if (codeTab !== null && codeTab !== previousTab) {
    dom.commText.textContent = studio.available ? "Generating…" : "Loading…";
    void loadComm();
  }
}

function renderCaseInputs() {
  const definitions = loadCaseDefinitions(currentState);
  const active = definitions.find((entry) => entry.load_case === currentState.activeLoadCase);
  dom.codeInputs.hidden = !active;
  dom.reviewInputs.parentElement.hidden = !active;
  dom.inputCount.textContent = active ? `(${active.fields?.length ?? active.field_count ?? 0} local)` : "";
  const result = getResultStateOptions(currentState).some((entry) => entry.loadCase === currentState.activeLoadCase);
  dom.codeCaseStatus.textContent = studio.reviewStale || bundleSourceEdited() ? "Review outdated" : result ? "Solved result" : "";
  if (!studio.available && sourceView.preview && isBuildMode()) {
    dom.codeCaseStatus.textContent = "Geometry only · not solved";
  }
  for (const [host, compare] of [[dom.buildInputs, dom.compareCases.checked], [dom.reviewInputs, false]]) {
    renderLoadCaseInputs(host, currentState, {
      compare,
      select: (objectIds) => { dispatch({ type: "selectObjects", objectIds }); render(); },
      sourceLink: scriptLineChip
    });
  }
}

dom.codeCase.addEventListener("change", () => {
  dispatch({ type: "setActiveLoadCase", loadCase: dom.codeCase.value });
  render();
});
dom.compareCases.addEventListener("change", renderCaseInputs);

function codeTabButton(tab, file, title) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "code-file";
  button.dataset.codeTab = tab ?? "";
  button.title = title;
  button.textContent = file;
  button.addEventListener("click", () => showCodeTab(tab));
  return button;
}

function showCodeTab(tab) {
  if (studio.codeTab === tab) return;
  if (tab !== null && currentState.activeLoadCase !== tab) dispatch({ type: "setActiveLoadCase", loadCase: tab });
  studio.codeTab = tab;
  renderCodeTabs();
  renderCodeFoot();
  if (tab === null) {
    renderCodeMarks();
  } else {
    dom.commText.textContent = studio.available ? "Generating…" : "Loading…";
    void loadComm();
  }
}

async function loadComm() {
  const tab = studio.codeTab;
  if (tab === null) return;
  const request = ++studio.commRequest;
  let result;
  if (studio.available) {
    try {
      const response = await fetch(`/api/comm?case=${encodeURIComponent(tab)}`, { cache: "no-store" });
      result = await response.json().catch(() => ({ error: `Studio answered ${response.status}` }));
    } catch (error) {
      result = { error: error.message };
    }
  } else {
    const entry = sourceView.loadCases.find((candidate) => candidate.name === tab);
    try {
      if (!entry) throw new Error("This review ships no .comm for that load case.");
      const cached = sourceView.text.get(entry.uri);
      const code = cached ?? (await fetchBundleText(sourceView.baseUrl, entry.uri));
      if (!cached) sourceView.text.set(entry.uri, code);
      result = { ok: true, code };
    } catch (error) {
      result = { error: error.message };
    }
  }
  // A later request, or another tab, owns the pane now.
  if (request !== studio.commRequest || tab !== studio.codeTab) return;
  const { scrollTop } = dom.commText;
  dom.commText.dataset.state = result.ok ? "ready" : "error";
  dom.commText.textContent = result.ok
    ? result.code
    : studio.available
      ? `${tab}.comm could not be generated.\n\n${result.error ?? ""}`
      : `${tab}.comm is not part of this review.\n\n${result.error ?? ""}`;
  dom.commText.scrollTop = scrollTop;
}

function renderSolveControls() {
  const project = studio.project;
  const canSolve = Boolean(project?.can_solve) && !currentState.embed;
  const process = project?.process;
  const pendingEdits = studio.available && dom.codeText.value !== studio.diskCode;
  const busy = studio.running || studio.solving || studio.preparing || studio.processRunning || Boolean(meshClient.snapshot().job?.busy);
  const reason = pendingEdits ? 'Update geometry to apply model.py edits' : process?.available && !project?.can_solve
    ? process.error || 'Run hydraulics and pass its checks before Code_Aster Solve' : '';
  const guidance = studioSolveGuidance({ project, embed: currentState.embed, pendingEdits,
    running: studio.running, solving: studio.solving, preparing: studio.preparing,
    processRunning: studio.processRunning, meshBusy: Boolean(meshClient.snapshot().job?.busy),
    sourceError: Boolean(studio.error) });
  if (dom.solveGuidance) {
    const message = guidance?.message ?? '';
    if (dom.solveGuidance.textContent !== message) dom.solveGuidance.textContent = message;
    dom.solveGuidance.hidden = !message;
    dom.solveGuidance.dataset.state = guidance?.state ?? 'ready';
  }
  dom.processActions.hidden = !(studio.available && process?.available) || currentState.embed;
  dom.processOpen.disabled = !currentBundle?.scene?.process?.schematic;
  dom.processOpen.title = pendingEdits ? 'Pending edits: P&ID shows the last executed model.py' : 'Open the process drawing for this model';
  dom.processRun.disabled = !process?.can_run || busy || pendingEdits;
  dom.processRun.textContent = studio.processRunning ? 'Running hydraulics…' : 'Run hydraulics';
  dom.processRun.title = pendingEdits ? reason : process?.error || (busy ? 'Another model job is running' : 'Evaluate the current process network with pandapipes');
  const status = pendingEdits ? 'Pending edits · Update geometry to apply edits' : ({
    not_evaluated: 'Not evaluated', running: 'Running', passed: 'Passed', rejected: 'Rejected', failed: 'Failed', stale: 'Stale'
  })[process?.status] ?? 'Not evaluated';
  dom.processStatus.textContent = `Hydraulics: ${status}${process?.error && !pendingEdits ? ` · ${process.error}` : ''}`;
  dom.processStatus.dataset.status = process?.status ?? 'not_evaluated';
  const label = studio.solving ? "Solving…" : project?.solves ? (codePaneCases().length > 1 ? "Solve all" : "Solve") : "Build review";
  for (const button of [dom.solveButton, dom.reviewEmptySolve]) {
    button.hidden = !(canSolve || (process?.available && project?.solves && !currentState.embed));
    button.disabled = !canSolve || busy || pendingEdits;
    button.title = reason || (busy ? 'A model job is running' : 'Run Code_Aster on the current model');
    button.textContent = label;
    if (dom.solveGuidance && guidance) button.setAttribute('aria-describedby', 'solve-guidance');
    else button.removeAttribute('aria-describedby');
  }
  dom.reviewEmpty.hidden = !(project && currentStage() === "review" && !studio.hasReview);
  dom.reviewEmptyText.textContent = studio.preparing
    ? "Importing the review…"
    : studio.solving
      ? "Solving model.py. The review opens here when Code_Aster finishes."
      : project?.solves
        ? reason || "Not solved yet. Solve runs Code_Aster on model.py."
        : "No review yet.";
}

// A Code_Aster solve runs for minutes and the server emits solve_started and
// solve_finished with nothing in between, so the header said the same three
// words for the whole run: a solve in progress and a hung solve were the same
// picture. Wall-clock elapsed is the one honest signal available without a
// protocol change - it cannot say how far along a run is, but it does say the
// run is still a run.
// ponytail: wall clock only. A real fraction needs the runtime to broadcast
// per-operation progress, and a Cancel needs solve_project to hold the
// subprocess handle so it can be killed without orphaning the solve claim.
let solveClockTimer = null;

function solveElapsedLabel() {
  if (!studio.solveStartedAt) return null;
  return formatElapsed(Date.now() - studio.solveStartedAt);
}

function trackSolveClock(busy) {
  if (busy && !studio.solveStartedAt) studio.solveStartedAt = Date.now();
  if (!busy) studio.solveStartedAt = null;
  if (busy && !solveClockTimer) {
    // Redraws the chip alone; the full render is far too expensive to tick.
    solveClockTimer = setInterval(renderStatusChip, 1000);
  } else if (!busy && solveClockTimer) {
    clearInterval(solveClockTimer);
    solveClockTimer = null;
  }
}

async function solveProject() {
  if (dom.solveButton.disabled || studio.solving || !studio.project?.can_solve) return;
  studio.solving = true;
  render();
  const response = await fetch("/api/solve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}"
  }).catch((error) => ({ ok: false, status: 0, json: async () => ({ error: error.message }) }));
  if (response.ok) return; // solve_started / solve_finished arrive over the live connection
  const result = await response.json().catch(() => ({}));
  // 409: someone else's solve is running, so the button stays busy.
  studio.solving = response.status === 409;
  if (response.status === 409) {
    // A real, actionable state rather than a failure: a solve is already running.
    setStatus("A solve is already running for this model.");
  } else {
    // The status code was the whole message before, which told a reviewer
    // nothing. The server's own text, if it sent one, is still kept as detail.
    setErrorStatus(
      { message: result.error ?? `The studio refused to start a solve (HTTP ${response.status}).` },
      ""
    );
  }
  render();
}

async function handleSolveEvent(message) {
  studio.solving = message.type === "solve_started";
  studio.preparing = false;
  await refreshStudioProject();
  if (message.type === "solve_failed" || message.type === "review_failed") {
    // This is the single most consequential error in the product: it is the one
    // place where a number the reviewer was about to trust failed to be
    // produced. It used to render the first line of whatever the backend sent,
    // which for a Python failure is the exception line of a traceback. The
    // traceback is kept - it is where the bug is - but it goes under Technical
    // details and the strip says what happened and what to do.
    const what = message.type === "solve_failed"
      ? "Code_Aster did not finish. No results were produced."
      : "The review could not be imported after the solve.";
    setErrorStatus({ message: message.error }, `${what} Open Technical details for the solver output.`);
  }
  if (message.type === "solve_finished" || message.type === "review_ready") {
    studio.hasReview = true;
    studio.reviewStale = Boolean(message.review_stale);
    if (currentStage() === "review") {
      if (bundleKey(currentBundleUrl) === "review") {
        // A re-solve replaced the review on screen: reload it in place.
        try {
          await loadBundle("review", { preserve: true });
        } catch (error) {
          setErrorStatus(error, "The finished review could not be loaded.");
        }
      } else {
        await showStudioBundle("review");
      }
    }
  }
  render();
}

async function runHydraulics() {
  if (dom.processRun.disabled || !studio.project?.process?.can_run) return;
  studio.processRunning = true;
  render();
  const response = await fetch('/api/process/run', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
  }).catch(error => ({ ok: false, status: 0, json: async () => ({ error: error.message }) }));
  if (response.ok) return;
  const result = await response.json().catch(() => ({}));
  studio.processRunning = false;
  await refreshStudioProject();
  setErrorStatus({ message: result.error ?? `The studio refused to start hydraulics (HTTP ${response.status}).` });
  render();
}

// One stage transition, whether a studio runs model.py or a published bundle
// edits a draft in the same pane. The two used to be separate branches holding
// separate copies of which stage we were in, and they had drifted: the studio
// forced a workflow tab while the published path dispatched enterBuild, so the
// same move took two actions and only one was tested.
async function setMode(stage) {
  if (!studio.available && !sourceView.available) return;
  if (currentStage() === stage || dom.modeSwitch.getAttribute("aria-busy") === "true") return;
  const buttons = [...dom.modeSwitch.querySelectorAll("button[data-mode]")];
  const disabled = buttons.map(button => button.disabled);
  dom.modeSwitch.setAttribute("aria-busy", "true");
  for (const button of buttons) button.disabled = true;
  try {
    setStatus(stage === "build" ? "Opening Build…" : "Opening Review…");
    // Build can use a fresh geometry preview. Review always uses its solved bundle.
    if (studio.available) {
      if (!(await showStudioBundle(stage))) return;
    } else {
      if (stage === "build") studio.codeTab = null;
      if (sourceView.preview) showBrowserBundle(stage);
    }
    dispatch({ type: "setStage", stage });
    if (stage !== "build" && !studio.available) {
      // The review opens on what the bundle declared; leaving Build restores it
      // so the authored solid and its mesh are not both drawing at once.
      dispatch({ type: "resetLayerVisibility" });
    }
    render();
  } catch (error) {
    setErrorStatus(error, `${stage === "build" ? "Build" : "Review"} could not be opened. Try again.`);
  } finally {
    dom.modeSwitch.setAttribute("aria-busy", "false");
    buttons.forEach((button, index) => { button.disabled = disabled[index]; });
  }
}

// Build shows the live model; Review shows the review bundle once there is one.
// Object ids match between the two, so the selection and camera carry over.
async function showStudioBundle(mode) {
  if (!studio.project) return true;
  const bundle = mode === "review" && studio.hasReview ? "review" : "build";
  if (bundleKey(currentBundleUrl) === bundle) return true;
  try {
    await loadBundle(bundle, { preserve: true, reuse: true,
      reviewDefaultColor: bundle === "review" && !reviewOpened && !userChoseColor });
    currentBundleUrl = bundle;
    const url = new URL(window.location.href);
    url.searchParams.set("bundle", bundle);
    window.history.replaceState({}, "", url);
    if (bundle === "review") reviewOpened = true;
    return true;
  } catch (error) {
    setErrorStatus(error, `The ${bundle === "review" ? "review" : "model"} could not be loaded.`);
    return false;
  }
}

function setScriptText(code) {
  dom.codeText.value = code;
  // Textareas normalize Windows newlines; compare edits against that same text.
  studio.ranCode = dom.codeText.value;
  studio.revealLine = null;
  renderGutter();
  renderCodeFoot();
}

function scriptLinesMoved() {
  // Links and inspector edits belong to the exact source that built the scene.
  // Even a same-length edit or reorder can change which statement owns a part.
  const linkedCode = !studio.available && isBuildMode() && sourceView.preview ? sourceView.preview.code : studio.ranCode;
  return editorSource(dom.codeText.value) !== editorSource(linkedCode);
}

function stopBrowserPreview() {
  browserJob?.cancel();
  browserJob = null;
  browserProgress = "";
}

function showBrowserBundle(stage) {
  const bundle = stage === "build" && sourceView.preview ? sourceView.preview.bundle : currentBundle;
  currentState = { ...withDefaultBodyOpacity(createViewerState(bundle)),
    ...createWorkflowState({ review: bundle.review, embed: false }), stage };
  selectedObjectId = null;
  measurementPoints = [];
  measuring = false;
}

async function runBrowserScript() {
  if (browserJob) { stopBrowserPreview(); render(); return; }
  const code = dom.codeText.value;
  browserProgress = "Starting…";
  studio.error = null;
  dom.codeProblem.hidden = true;
  const job = runBrowserModel(code, status => {
    if (browserJob !== job) return;
    browserProgress = status;
    renderCodeTabs();
  });
  browserJob = job;
  renderCodeTabs();
  try {
    const scene = await job.promise;
    if (browserJob !== job) return;
    sourceView.preview = { code, bundle: browserSceneBundle(scene) };
    if (isBuildMode()) showBrowserBundle("build");
  } catch (error) {
    if (browserJob === job && error.name !== "AbortError") showScriptError({ error: error.message, line: error.line });
  } finally {
    if (browserJob === job) {
      browserJob = null;
      browserProgress = "";
      render();
      if (!studio.error && isBuildMode()) viewportRenderer?.resetView();
    }
  }
}

async function runScript() {
  if (!studio.available && sourceView.available) return runBrowserScript();
  if (studio.running || !studio.available) return;
  studio.running = true;
  dom.codeRun.disabled = true;
  renderCodeTabs();
  renderSolveControls();
  dom.codeState.textContent = "Running…";
  const code = dom.codeText.value;
  try {
    const result = await saveStudioSource(studio, code);
    if (!result.ok) {
      if (typeof result.review_stale === "boolean") studio.reviewStale = result.review_stale;
      showScriptError(result);
      if (studio.saveConflict) showSourceConflict();
      render();
      return;
    }
    studio.ranCode = code;
    studio.error = null;
    studio.reviewStale = Boolean(result.review_stale);
    dom.codeProblem.hidden = true;
    await refreshStudioProject();
    await loadBundle(currentBundleUrl, { preserve: true });
    showIdentity(dom.buildIdentity, "Source", await sourceIdentity(studio.ranCode));
    await refreshExchange?.();
    render();
    const elements = Number(result.elements);
    dom.codeState.textContent = Number.isFinite(elements) ? `Ran · ${elements} element${elements === 1 ? "" : "s"}` : "Ran";
    setStatus("Ready");
  } catch (error) {
    showScriptError({ error: error.message });
  } finally {
    studio.running = false;
    dom.codeRun.disabled = false;
    renderCodeTabs();
    renderCodeFoot();
    renderSolveControls();
  }
}

function showSourceConflict() {
  dom.codeState.textContent = "Source conflict · your edits are kept";
  const download = document.createElement("button");
  download.type = "button";
  download.textContent = "Download your edits";
  download.addEventListener("click", downloadScript);
  const reload = document.createElement("button");
  reload.type = "button";
  reload.textContent = "Reload disk source (discard edits)";
  reload.addEventListener("click", async () => {
    const draft = dom.codeText.value;
    const result = await fetchStudioJson("/api/script");
    if (typeof result?.code !== "string" || dom.codeText.value !== draft) return;
    studio.sourceRevision = result.source_revision;
    studio.diskCode = editorSource(result.code);
    studio.saveConflict = false;
    studio.error = null;
    setScriptText(result.code);
    dom.codeProblem.hidden = true;
    dom.codeState.textContent = "Loaded disk source";
    render();
  });
  dom.codeProblem.append(download, reload);
}

function showScriptError({ error, line } = {}) {
  // A Python exception message is this product's own language and belongs in the
  // pane beside the script - a traceback's frames are not. The frames are kept in
  // a disclosure under the message rather than dropped, because they are where
  // the bug is, and "what failed" is what the reader needs.
  const raw = String(error ?? "model.py failed");
  const { message, detail } = humanizeError(raw, "model.py did not run.");
  studio.error = { message, line: Number.isInteger(line) && line > 0 ? line : null, detail };
  dom.codeProblem.hidden = false;
  dom.codeProblem.replaceChildren();
  const summary = document.createElement("span");
  summary.className = "code-problem-summary";
  summary.textContent = studio.error.line ? `Line ${studio.error.line}: ${message}` : message;
  dom.codeProblem.append(summary);
  if (detail) {
    const trace = document.createElement("details");
    trace.className = "code-problem-trace";
    const traceSummary = document.createElement("summary");
    traceSummary.textContent = "Full output";
    const traceBody = document.createElement("pre");
    traceBody.textContent = detail;
    trace.append(traceSummary, traceBody);
    dom.codeProblem.append(trace);
  }
  dom.codeState.textContent = "Failed · 3D shows the last good run";
  // The problem bar is where the error is read; the header status stays free
  // for the viewer's own trouble.
  if (studio.error.line) revealScriptLine(studio.error.line);
  renderCodeMarks();
}

// A save from another editor reruns the script on the server; the textarea
// follows unless it holds edits of its own.
async function refreshScriptFromDisk() {
  if (!studio.available || studio.running || dom.codeText.value !== studio.ranCode) return;
  try {
    const response = await fetch("/api/script", { cache: "no-store" });
    const result = response.ok ? await response.json() : null;
    if (typeof result?.code !== "string" || studio.running || dom.codeText.value !== studio.ranCode) return;
    studio.sourceRevision = result.source_revision;
    studio.diskCode = editorSource(result.code);
    if (studio.diskCode === studio.ranCode) return;
    const { scrollTop } = dom.codeText;
    setScriptText(result.code);
    showIdentity(dom.buildIdentity, "Source", await sourceIdentity(studio.ranCode));
    await refreshExchange?.();
    dom.codeText.scrollTop = scrollTop;
    studio.error = null;
    dom.codeProblem.hidden = true;
  } catch {
    // The scene already reloaded; an editor one save behind is the lesser problem.
  }
}

function renderGutter() {
  const count = lineCount(dom.codeText.value);
  if (dom.codeGutter.dataset.lines === String(count)) return;
  dom.codeGutter.dataset.lines = String(count);
  dom.codeGutter.textContent = Array.from({ length: count }, (_, index) => index + 1).join("\n");
}

function renderCodeFoot() {
  if (!studio.available) {
    const note = document.createElement("span");
    note.textContent = studio.codeTab === null
      ? "Browser preview · edits require a new Code_Aster solve"
      : "Published input · draft edits are excluded";
    note.title = studio.codeTab === null
      ? "Update geometry runs Python in your browser. Review uses published Code_Aster results. Save edits with Tools & files → Files & export → Download model.py."
      : "This published .comm is not regenerated from your draft model.py.";
    dom.codeFoot.replaceChildren(note);
    return;
  }
  if (studio.codeTab !== null) {
    const note = document.createElement("span");
    note.textContent = "Generated input · model.py + study.py";
    dom.codeFoot.replaceChildren(note);
    return;
  }
  const text = dom.codeText;
  const saved = document.createElement("span");
  const savedOnDisk = editorSource(text.value) === editorSource(studio.diskCode);
  saved.textContent = savedOnDisk
    ? scriptLinesMoved() ? "Saved · 3D shows the last good run" : "Saved to model.py"
    : "Unsaved · Ctrl+Enter saves and updates";
  saved.title = savedOnDisk
    ? "The editor text is saved to model.py. Geometry updates after Python executes successfully."
    : "Update geometry saves model.py and executes your Python script.";
  const position = document.createElement("span");
  position.textContent = `Ln ${lineAtOffset(text.value, text.selectionStart ?? 0)}`;
  const foot = [saved, position];
  if (studio.available && (studio.project?.load_cases ?? []).length === 0) {
    // Model-only project: a single model.py tab with no .comm beside it. Say why,
    // instead of leaving the missing tabs unexplained.
    const hint = document.createElement("span");
    hint.dataset.noStudyHint = "";
    hint.textContent = "Add LOAD_CASES in study.py to enable Solver .comm and Solve";
    foot.push(hint);
  }
  dom.codeFoot.replaceChildren(...foot);
}

function renderScriptSelection() {
  if (!isBuildMode()) return;
  const object = currentState.objects.find((candidate) => candidate.id === selectedObjectId);
  const line = Number(object?.metadata?.source_line);
  studio.selectionLine = Number.isInteger(line) && line > 0 && !scriptLinesMoved() ? line : null;
  const callLine = Number(object?.metadata?.source_call_line);
  studio.callLine = studio.selectionLine && Number.isInteger(callLine) && callLine > 0 ? callLine : null;
  // A revealed line belongs to the selection its link was clicked from.
  if (studio.revealedObjectId !== (object?.id ?? null)) studio.revealLine = null;
  if (studio.selectionLine && studio.revealedObjectId !== object.id) {
    revealScriptLine(studio.selectionLine);
  }
  studio.revealedObjectId = object?.id ?? null;
  renderCodeMarks();
}

function renderCodeMarks() {
  placeCodeMark(dom.codeCallMark, studio.callLine);
  placeCodeMark(dom.codeRevealMark, studio.revealLine);
  placeCodeMark(dom.codeSelectionMark, studio.selectionLine);
  placeCodeMark(dom.codeErrorMark, studio.error?.line ?? null);
}

function placeCodeMark(mark, line) {
  mark.hidden = !line;
  if (!line) return;
  const style = getComputedStyle(dom.codeText);
  const top = parseFloat(style.paddingTop) + (line - 1) * parseFloat(style.lineHeight) - dom.codeText.scrollTop;
  mark.style.transform = `translateY(${top}px)`;
}

function revealScriptLine(line, { focus = false } = {}) {
  const text = dom.codeText;
  const lineHeight = parseFloat(getComputedStyle(text).lineHeight);
  const top = (line - 1) * lineHeight;
  if (top < text.scrollTop || top > text.scrollTop + text.clientHeight - 2 * lineHeight) {
    text.scrollTop = Math.max(0, top - text.clientHeight / 3);
  }
  dom.codeGutter.scrollTop = text.scrollTop;
  if (focus) {
    const offset = lineStartOffset(text.value, line) + /^\s*/.exec(scriptLine(text.value, line))[0].length;
    text.focus({ preventScroll: true });
    text.setSelectionRange(offset, offset);
    renderCodeFoot();
  }
  renderCodeMarks();
}

// The inspector's half of the link: the line that built the selection and, for
// a literal run length, the one number worth changing without hunting for it.
function renderScriptLink(object) {
  const section = document.createElement("section");
  section.className = "property-section script-link";
  const heading = document.createElement("h3");
  heading.textContent = "Defined by";
  section.append(heading);
  const line = Number(object.metadata?.source_line);
  if (!Number.isInteger(line) || line < 1) {
    section.append(metaLine(studio.available
      ? "Update geometry to link this to the line that builds it."
      : "This review records no source line for the selection."));
    return section;
  }
  if (scriptLinesMoved()) {
    section.append(metaLine(`model.py:${line} when last run. Source changed since; update geometry to relink.`));
    return section;
  }
  const source = scriptLine(dom.codeText.value, line);
  section.append(scriptLineButton(line, `model.py:${line}`));
  // A helper called more than once - one call per pipe copy - tells the copies apart by the call.
  const callLine = Number(object.metadata?.source_call_line);
  if (Number.isInteger(callLine) && callLine > 0) {
    section.append(scriptLineButton(callLine, `called from model.py:${callLine}`));
  }

  if (!studio.available && !sourceView.available) return section;

  const length = runLengthLiteral(source);
  if (length === null) return section;
  const row = document.createElement("label");
  row.className = "script-link-param";
  const name = document.createElement("span");
  name.textContent = "Length";
  const input = document.createElement("input");
  input.type = "number";
  input.step = "any";
  input.value = String(length);
  input.dataset.focusKey = "script-link-length";
  const unit = document.createElement("span");
  unit.className = "script-link-unit";
  unit.textContent = "m";
  input.addEventListener("change", () => {
    const next = Number(input.value);
    if (input.value === "" || !Number.isFinite(next) || next === length) {
      input.value = String(length);
      return;
    }
    // The inspector was drawn against these line numbers; typing in the
    // editor since may have moved them.
    if (scriptLinesMoved() || scriptLine(dom.codeText.value, line) !== source) {
      render();
      return;
    }
    dom.codeText.value = replaceScriptLine(dom.codeText.value, line, withRunLength(source, next));
    dom.codeText.dispatchEvent(new Event("input", { bubbles: true }));
    void runScript();
  });
  row.append(name, input, unit);
  const note = document.createElement("p");
  note.className = "script-link-note";
  note.textContent = studio.available
    ? "Changing it rewrites this line and runs model.py."
    : "Changing it runs a geometry preview in your browser. Engineering results require a new Code_Aster solve.";
  section.append(row, note);
  return section;
}

function scriptLineButton(line, label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "script-link-reveal";
  button.dataset.focusKey = `script-link:${line}`;
  button.title = "Show this line in model.py";
  const where = document.createElement("span");
  where.className = "script-link-where";
  where.textContent = label;
  const code = document.createElement("code");
  code.textContent = scriptLine(dom.codeText.value, line).trim();
  button.append(where, code);
  button.addEventListener("click", () => revealLineInScript(line));
  return button;
}

function revealLineInScript(line) {
  // The link was drawn against the run's line numbers; typing since may have moved them.
  if (scriptLinesMoved()) {
    render();
    return;
  }
  studio.revealLine = line;
  showCodeTab(null); // a hidden textarea has no height to scroll to the line
  revealScriptLine(line, { focus: true });
}

// A property's half of the link: the model.py line that defines it, as a quiet
// number beside the value it explains. Build mode only, and only while the
// script's lines still match the run that recorded them; otherwise null.
function scriptLineChip(line) {
  if (!isBuildMode() || !Number.isInteger(line) || line < 1 || scriptLinesMoved()) return null;
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "script-line-chip";
  chip.dataset.focusKey = `script-line-chip:${line}`;
  chip.textContent = `:${line}`;
  chip.title = `model.py:${line}  ${scriptLine(dom.codeText.value, line).trim()}`;
  chip.setAttribute("aria-label", `Show model.py line ${line}`);
  chip.addEventListener("click", () => revealLineInScript(line));
  return chip;
}

const openProfileLibrary = initProfileLibrary(dom.profileLibrary, {
  load: async () => {
    const preview = !studio.available && isBuildMode() ? sourceView.preview : null;
    const scene = preview?.bundle.scene ?? currentBundle?.scene;
    let code = preview?.code ?? studio.ranCode;
    const generation = profileSourceGeneration;
    profileSourceCode = null;
    const catalog = await loadProfileCatalog();
    // The displayed scene owns its sections, including unassigned definitions.
    // A solved review must not borrow sections or source lines from a newer draft.
    const used = studio.available && isBuildMode()
      ? (await fetchStudioJson("/api/profiles"))?.used : scene?.sections;
    if (studio.available && isBuildMode() && !Array.isArray(used)) throw new Error("The model's section definitions are unavailable.");
    if (studio.available && !isBuildMode()) {
      const source = !studio.reviewStale && deriveBundleSource(scene, currentBundle?.review);
      code = source ? await fetchBundleText(currentBundleUrl, source.scriptUri).catch(() => null) : null;
    }
    if (generation === profileSourceGeneration) profileSourceCode = typeof code === "string" ? code.replace(/\r\n?/g, "\n") : null;
    return { ...catalog, used };
  },
  canInsert: () => isBuildMode() && (studio.available || sourceView.available) && !dom.codeText.readOnly,
  sourceCurrent: profileSourceCurrent,
  reveal: async (line) => {
    if (!profileSourceCurrent()) return;
    if (!isBuildMode()) await setMode("build");
    showCodeTab(null);
    render();
    revealLineInScript(line);
  },
  insert: (definition) => {
    showCodeTab(null);
    const text = dom.codeText;
    const insertion = profileInsertion(text.value, text.selectionStart, definition);
    text.focus({ preventScroll: true });
    text.setSelectionRange(insertion.offset, insertion.offset);
    if (!document.execCommand("insertText", false, insertion.text)) {
      text.setRangeText(insertion.text, insertion.offset, insertion.offset, "end");
      text.dispatchEvent(new Event("input", { bubbles: true }));
    }
    renderGutter();
    renderCodeFoot();
  }
});
dom.profilesOpen.addEventListener("click", () => void openProfileLibrary());

function profileSourceCurrent() {
  return (studio.available || sourceView.available) && typeof profileSourceCode === "string"
    && dom.codeText.value === profileSourceCode && !studio.error;
}

for (const button of dom.modeSwitch.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => void setMode(button.dataset.mode));
}

for (const button of [dom.solveButton, dom.reviewEmptySolve]) {
  button.addEventListener("click", () => void solveProject());
}

dom.codeMeshToggle?.addEventListener("click", () => {
  if (!currentState) return;
  if (dom.codeMeshToggle.dataset.action === "generate") {
    showMeshWhenReady = true;
    void meshClient.generate(false);
    return;
  }
  dispatch({ type: "toggleFeMesh" });
  render();
});

dom.codeRun.addEventListener("click", () => void runScript());
dom.codeDownload.addEventListener("click", downloadScript);
dom.codeReset.addEventListener("click", () => {
  dom.exchangeDialog.close();
  stopBrowserPreview();
  bundleDrafts.delete(sourceView.baseUrl);
  sourceView.preview = null;
  studio.error = null;
  dom.codeProblem.hidden = true;
  setScriptText(sourceView.text.get(sourceView.scriptUri));
  showBrowserBundle("build");
  render();
});

function downloadScript() {
  download(new Blob([dom.codeText.value], { type: "text/x-python;charset=utf-8" }), "model.py");
  const draft = bundleDrafts.get(sourceView.baseUrl);
  if (draft) draft.downloaded = draft.code;
}

window.addEventListener("beforeunload", (event) => {
  if (!(studio.available && dom.codeText.value !== studio.diskCode)
      && ![...bundleDrafts.values()].some(draft => draft.code !== draft.downloaded)) return;
  event.preventDefault();
  event.returnValue = "";
});

const paneResizing = initPaneResizing(dom);

dom.codeText.addEventListener("input", () => {
  studio.revealLine = null;
  if (!studio.available && sourceView.available) {
    const key = sourceView.baseUrl;
    if (bundleSourceEdited()) {
      bundleDrafts.set(key, { code: dom.codeText.value, downloaded: bundleDrafts.get(key)?.downloaded });
    } else {
      bundleDrafts.delete(key);
    }
    renderCodeTabs();
    renderStatusChip();
    renderCaseInputs();
  }
  renderGutter();
  renderCodeFoot();
  renderSolveControls();
  // Redraw the inspector when its script links stop (or start again) matching the lines.
  if (scriptLinesMoved() !== studio.linesMoved) render();
  renderScriptSelection();
});

dom.codeText.addEventListener("scroll", () => {
  dom.codeGutter.scrollTop = dom.codeText.scrollTop;
  renderCodeMarks();
});

for (const type of ["click", "keyup"]) {
  dom.codeText.addEventListener(type, renderCodeFoot);
}

dom.codeText.addEventListener("focus", () => {
  studio.tabLeavesEditor = false;
});

dom.codeText.addEventListener("keydown", (event) => {
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && (event.key === "Enter" || event.key.toLowerCase() === "s")) {
    event.preventDefault();
    if (studio.available || event.key === "Enter") void runScript();
    else if (sourceView.available) downloadScript();
    return;
  }
  // Tab indents, so Escape is the way out: Escape, then Tab, leaves the editor.
  if (event.key === "Escape") {
    studio.tabLeavesEditor = true;
    return;
  }
  if (event.altKey && event.key.toLowerCase() === "m") {
    event.preventDefault();
    dom.codeMeshToggle?.click();
    return;
  }
  if (event.key !== "Tab" || event.shiftKey || modifier || event.altKey || studio.tabLeavesEditor) return;
  event.preventDefault();
  // insertText keeps the browser's undo history; setRangeText is the fallback.
  if (!document.execCommand("insertText", false, "    ")) {
    dom.codeText.setRangeText("    ", dom.codeText.selectionStart, dom.codeText.selectionEnd, "end");
    dom.codeText.dispatchEvent(new Event("input", { bubbles: true }));
  }
});

// Global shortcuts. There was exactly one (Alt+M, Build only), so switching
// stage - the largest move in the product - cost a click on a 73x30 target, and
// finding the object you were told about in a bug report cost 20+ tab stops.
// Every one of these is also reachable by mouse and named in the `?` overlay.
const SHORTCUTS = [
  ["B", "Build stage", () => void setMode("build"), () => Boolean(dom.modeSwitch) && !dom.modeSwitch.hidden],
  ["R", "Review stage", () => void setMode("review"), () => Boolean(dom.modeSwitch) && !dom.modeSwitch.hidden],
  ["/", "Find an object", () => { dom.searchInput.focus(); dom.searchInput.select(); }, () => !dom.searchInput.hidden],
  ["[", "Previous issue", () => stepIssue(-1), () => !dom.issueList.hidden],
  ["]", "Next issue", () => stepIssue(1), () => !dom.issueList.hidden],
  ["N", "Previous finding", () => stepFindingBy(-1), () => getFindings(currentState).length > 0],
  ["n", "Next finding", () => stepFindingBy(1), () => getFindings(currentState).length > 0],
  ["d", "Plot the selected run", () => openSelectedRunDiagram(), () => Boolean(selectedRunDiagramRun())],
  ["F", "Fit the whole scene", () => dom.resetView.click(), () => !dom.resetView.hidden],
  // Through the checkbox, so it, the saved view and the badges stay in step.
  ["v", "Show or hide values", () => dom.valueLabelsToggle.click(), () => !dom.overlaysBlock.hidden],
  ["?", "Show this list", () => toggleShortcutOverlay(true), () => true]
];

function isTypingTarget(target) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

window.addEventListener("keydown", (event) => {
  if (document.querySelector("dialog[open]")) return;
  if (event.altKey && event.key.toLowerCase() === "m" && isBuildMode()) {
    event.preventDefault();
    dom.codeMeshToggle?.click();
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return;
  if (event.key === "Escape" && shortcutOverlay?.contains(document.activeElement)) {
    toggleShortcutOverlay(false);
    return;
  }
  if (event.key === "Escape") {
    if (analysisDockOpen) setAnalysisDock(false);
    if (event.target === dom.canvas) dom.displayPalette.open = false;
    toggleShortcutOverlay(false);
    return;
  }
  for (const [key, , run, available] of SHORTCUTS) {
    if (event.key !== key) continue;
    if (!available()) return;
    event.preventDefault();
    run();
    return;
  }
});

// [ and ] walk the issue list without a pointer, which is the only way to reach
// the warning a 1-warning review is reporting from the keyboard.
function stepIssue(direction) {
  const rows = [...dom.issueList.querySelectorAll("button")];
  if (rows.length === 0) return;
  const index = rows.findIndex((row) => row === document.activeElement);
  rows[(index + direction + rows.length) % rows.length].click();
}

// n and N walk the findings the scalar field is colouring the scene, worst
// first: select, frame the spot, and fill the inspector. This is the review loop
// the incumbents have and this viewer did not - AutoPIPE puts the crosshairs on
// the maximum and steps to the next stressed point with the cursor keys, and
// CAEPIPE cycles result items on Tab. n rather than Tab, because Tab is focus
// traversal and a review shortcut in its way costs more than it saves. The
// position in the walk is reported on the active row, so "7 of 40" tells the
// reviewer whether they are nearly done.
function stepFindingBy(direction) {
  const finding = stepFinding(currentState, direction);
  if (!finding) return;
  selectedObjectId = finding.objectId;
  dispatch({ type: "focusFinding", objectId: finding.objectId });
  render();
}

let shortcutOverlay = null;

document.querySelector("[data-shortcuts-open]").addEventListener("click", () => toggleShortcutOverlay(true));

const headerTools = document.querySelector("[data-header-tools]");
headerTools.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !headerTools.open) return;
  event.preventDefault();
  event.stopPropagation();
  headerTools.open = false;
  headerTools.querySelector("summary").focus();
});
document.addEventListener("pointerdown", (event) => {
  if (!headerTools.open || headerTools.contains(event.target) || document.querySelector("dialog[open]")) return;
  headerTools.open = false;
});

function toggleShortcutOverlay(show) {
  if (!show && !shortcutOverlay) return;
  if (show) {
    if (!shortcutOverlay) {
      shortcutOverlay = buildShortcutOverlay();
      document.body.append(shortcutOverlay);
    }
    if (!shortcutOverlay.open) shortcutOverlay.showModal();
    return;
  }
  shortcutOverlay.close();
}

function buildShortcutOverlay() {
  const overlay = document.createElement("dialog");
  overlay.id = "workspace-help";
  overlay.className = "shortcut-overlay";
  overlay.setAttribute("aria-labelledby", "workspace-help-title");
  overlay.dataset.shortcutOverlay = "";

  const panel = document.createElement("div");
  panel.className = "shortcut-panel";
  const heading = document.createElement("h2");
  heading.id = "workspace-help-title";
  heading.textContent = "Using Tuba";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "shortcut-close";
  close.setAttribute("aria-label", "Close help");
  close.textContent = "Close";
  close.addEventListener("click", () => toggleShortcutOverlay(false));
  const head = document.createElement("div");
  head.className = "shortcut-head";
  head.append(heading, close);

  const workflow = document.createElement("ol");
  workflow.className = "help-workflow";
  for (const [stage, description] of [
    ["Build", "Edit model.py, then Update geometry. In local Studio this saves the file; in the browser it creates a geometry preview."],
    ["Solve", "Run hydraulics first when the project requires it, then Solve with Code_Aster. Geometry previews and exported inputs are not solved results."],
    ["Review", "Inspect result fields, open Tables & issues, and select a component for its details. Report opens the result tables."]
  ]) {
    const item = document.createElement("li");
    const label = document.createElement("strong");
    label.textContent = stage;
    item.append(label, ` — ${description}`);
    workflow.append(item);
  }
  const study = document.createElement("p");
  study.className = "help-note";
  study.textContent = "Model-only project? Add LOAD_CASES in study.py beside model.py to set up analysis. Code_Aster is required for structural results.";
  const keyboardHeading = document.createElement("h3");
  keyboardHeading.textContent = "Keyboard shortcuts";
  const list = document.createElement("dl");
  list.className = "shortcut-list";
  for (const [key, label] of [...SHORTCUTS, ["Ctrl+Enter", "Update geometry (Build)"], ["Ctrl+S", studio.available ? "Save and update geometry (Build)" : "Download model.py (Build)"], ["Alt+M", "Toggle the FE mesh (Build)"]]) {
    const term = document.createElement("dt");
    const kbd = document.createElement("kbd");
    kbd.textContent = key;
    term.append(kbd);
    const description = document.createElement("dd");
    description.textContent = label;
    list.append(term, description);
  }

  panel.append(head, workflow, study, keyboardHeading, list);
  overlay.append(panel);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) toggleShortcutOverlay(false);
  });
  return overlay;
}

main();
