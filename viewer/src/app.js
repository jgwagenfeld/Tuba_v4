import "./styles/app-shell.css";
import "./styles/review-rail.css";
import "./styles/studio-code.css";
import "./styles/dialogs.css";
import "./styles/process-search.css";
import {
  humanizeError,
  showIdentity,
  sourceIdentity
} from "./app/uiPrimitives.js";
import { createSearchReplayController } from "./app/searchReplayController.js";
import { createCandidateDecisionController } from "./app/candidateDecisionController.js";
import { createProcessController } from "./app/processController.js";
import { createInspectorPanel } from "./app/inspectorPanel.js";
import { createObjectsAndIssuesController } from "./app/objectsAndIssues.js";
import { createResultsPanelController } from "./app/resultsPanelController.js";
import { createDisplayPaletteController } from "./app/displayPaletteController.js";
import { createStatusAndHeaderController } from "./app/statusAndHeader.js";
import { createStudioCodeController } from "./app/studioCodeController.js";
export { humanizeError };
import { selectionRepresentative } from "./reviewSelection.js";
import { sectionBoxAroundSelection } from "./controls.js";
import { bundleIdsOf, bundleKey, normalizeCatalog } from "./gallery.js";
import {
  WEBGL2_UNAVAILABLE,
  applySelectionHighlight,
  applyHoverHighlight,
  buildHoverProbe,
  computeMaxMinCallouts,
  createThreeCanvasRenderer,
  formatMeasurementSummary,
  getViewportInsets,
  pickRenderedObject,
  pickRenderedPoint,
  pickRenderedPoints
} from "./renderer.js";
import { getUnitSystem } from "./units.js";
import { withDefaultBodyOpacity } from "./bodies.js";
import {
  getFindings,
  getHotspots,
  getScalarLegend
} from "./resultReview.js";
import { createViewerState, loadSceneBundleFromUrl, resolveBundleId } from "./sceneLoader.js";
import { getGeometryRelations } from "./selection.js";
import { initExchange, renderPublishedDownloads } from "./exchange.js";
import { initGeometryImport } from "./geometryImport.js";
import { initPaneResizing } from "./paneResize.js";
import { preserveViewerStateForReload, reduceViewerState } from "./viewerState.js";
import {
  createWorkflowState,
  isBuildHydraulicField,
  workspaceView
} from "./workflowState.js";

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
  railNav: document.querySelector("[data-rail-nav]"),
  resultsSection: document.querySelector("[data-results-section]"),
  reviewInputsSection: document.querySelector("[data-review-inputs]"),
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
  inspectorHead: document.querySelector("[data-inspector-head]"),
  reviewDrawer: document.querySelector("[data-review-drawer]"),
  drawerTabs: document.querySelector("[data-drawer-tabs]"),
  drawerFindings: document.querySelector("[data-drawer-findings]"),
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
  displayLabel: document.querySelector("[data-display-label]"),
  displayBadge: document.querySelector("[data-display-badge]"),
  displayResetBar: document.querySelector("[data-display-reset-bar]"),
  displayState: document.querySelector("[data-display-state]"),
  displayReset: document.querySelector("[data-display-reset]"),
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
  resultCase: document.querySelector("[data-result-case]"),
  resultControls: document.querySelector("[data-result-controls]"),
  railHotspots: document.querySelector("[data-rail-hotspots]"),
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
  viewportProbe: document.querySelector("[data-viewport-probe]"),
  viewportCallouts: document.querySelector("[data-viewport-callouts]"),
  measureBanner: document.querySelector("[data-measure-banner]"),
  candidatesSection: document.querySelector("[data-candidates-section]"),
  candidatesPanel: document.querySelector("[data-candidates-panel]"),
  candidateCompareStrip: document.querySelector("[data-candidate-compare-strip]"),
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
  codeHighlight: document.querySelector("[data-code-highlight]"),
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

function dispatch(action) {
  searchReplayController.recordLegendOverride(action, currentState);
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
    viewportRenderer?.setMeasurementPoints?.([]);
  }
  currentState = reduceViewerState(currentState, action);
  if (action.type === "setActiveLoadCase" && studio.codeTab !== null) {
    studio.codeTab = studioCodeController.codePaneCases().includes(action.loadCase) ? action.loadCase : null;
    if (studio.codeTab !== null) void studioCodeController.loadComm();
  }
  if (action.type === "selectObject") selectedObjectId = selectionRepresentative(currentState, action.objectId);
  if (action.type === "selectObjects") selectedObjectId = currentState.selectedObjectIds[0] ?? null;
  return currentState;
}

let selectedObjectId = null;
let connectionHighlightObjectId = null;
// The finding whose disposition the inspector is showing, set from the hotspot
// list. Module state rather than viewer state because it is a viewer's cursor
// into the record, not part of the review: it is not saved, not exported and not
// restored with a saved view.
let selectedFindingSubject = null;
let currentSearch = "";
let lastPickPosition = null;
let activeDrawerTab = "all";
const objectsHome = dom.objectsSection.parentElement;
const colorBlock = dom.colorBy.closest("[data-color-block]");
const colorHome = colorBlock.parentElement;
const colorNext = colorBlock.nextSibling;
let railExpanded = true;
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
let pinnedCallouts = [];
let lastHoverHit = null;
const BACKDROP_ORDER = ["light", "slate", "dark"];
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
  hasCandidates: false,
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
    await searchReplayController.startSearchReplay();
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
  if ((await studioCodeController.loadStudioProject(catalog)) && !startupConfig.requestedBundle) {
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
    await studioCodeController.initStudio(catalog);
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
          await studioCodeController.setMode("build");
          studioCodeController.showCodeTab(null);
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
    const previewSocketUrl = startupConfig.previewWebSocketUrl
      ?? (studio.available ? studioCodeController.sameHostPreviewSocketUrl() : null);
    if (previewSocketUrl) {
      studioCodeController.connectLivePreview(previewSocketUrl);
    }
  } catch (error) {
    setErrorStatus(error, "This review could not be opened.");
  }
}

const searchReplayController = createSearchReplayController({
  dom,
  startupConfig,
  getState: () => currentState,
  setState: (next) => { currentState = next; },
  getBundle: () => currentBundle,
  setBundle: (next) => { currentBundle = next; },
  setBundleUrl: (url) => { currentBundleUrl = url; },
  setSelectedObjectId: (id) => { selectedObjectId = id; },
  getViewportRenderer: () => viewportRenderer,
  clearBundleSource: () => studioCodeController.clearBundleSource(),
  loadBundle: (url, options) => loadBundle(url, options),
  dispatch: (action) => dispatch(action),
  render: () => render(),
  setStatus: (message, severity) => setStatus(message, severity)
});

const processController = createProcessController({
  dom,
  studio,
  getState: () => currentState,
  getBundle: () => currentBundle,
  dispatch: (action) => dispatch(action),
  render: () => render(),
  refreshStudioProject: () => studioCodeController.refreshStudioProject(),
  setErrorStatus: (error, context) => setErrorStatus(error, context),
  clearSearchAnnotations: () => searchReplayController.drawSearchAnnotations([])
});
processController.bindEvents();

const resultsPanelController = createResultsPanelController({
  dom,
  getState: () => currentState,
  setSelectedObjectId: (id) => { selectedObjectId = id; },
  setSelectedFindingSubject: (subject) => { selectedFindingSubject = subject; },
  dispatch: (action) => dispatch(action),
  render: () => render(),
  reviewTallyLabel: () => objectsAndIssuesController.reviewTallyLabel(),
  stopDeformationAnimation: () => displayPaletteController.stopDeformationAnimation(),
  deformationControl: () => displayPaletteController.deformationControl(),
  setStationMarker: (point) => viewportRenderer?.setStationMarker?.(point),
  openHotspotsDrawer: () => openReviewDrawerTab("hotspots")
});

const objectsAndIssuesController = createObjectsAndIssuesController({
  dom,
  getState: () => currentState,
  getSearch: () => currentSearch,
  getSelectedObjectId: () => selectedObjectId,
  setSelectedObjectId: (id) => { selectedObjectId = id; },
  setRailExpanded: (expanded) => { railExpanded = expanded; },
  isBuildMode: () => isBuildMode(),
  dispatch: (action) => dispatch(action),
  render: () => render(),
  renderRailUtility: (shown, hidden) => displayPaletteController.renderRailUtility(shown, hidden)
});
objectsAndIssuesController.bindEvents();

const displayPaletteController = createDisplayPaletteController({
  dom,
  getState: () => currentState,
  isBuildMode: () => isBuildMode(),
  dispatch: (action) => dispatch(action),
  render: () => render(),
  renderCanvas: () => renderCanvas(),
  setSelectedObjectId: (id) => { selectedObjectId = id; },
  getViewportRenderer: () => viewportRenderer,
  getSearchManifest: () => searchReplayController.getManifest(),
  getSearchPinnedRanges: () => searchReplayController.getPinnedRanges(),
  getMeasuring: () => measuring,
  setMeasuring: (value) => { measuring = value; },
  getMeasurementPoints: () => measurementPoints,
  clearMeasurementPoints: () => { measurementPoints = []; viewportRenderer?.setMeasurementPoints?.([]); },
  renderAveragingNote: (legend) => resultsPanelController.renderAveragingNote(legend),
  renderReferenceNote: () => resultsPanelController.renderReferenceNote(),
  renderEnvelopeNote: (legend) => resultsPanelController.renderEnvelopeNote(legend),
  renderFindPane: () => objectsAndIssuesController.renderFindPane(),
  renderSavedViews: () => statusAndHeaderController.renderSavedViews()
});
displayPaletteController.bindEvents();

const statusAndHeaderController = createStatusAndHeaderController({
  dom,
  studio,
  sourceView,
  getState: () => currentState,
  getBundle: () => currentBundle,
  getBundleUrl: () => currentBundleUrl,
  getBundleTitles: () => bundleTitles,
  getSearchManifest: () => searchReplayController.getManifest(),
  getSelectedObjectId: () => selectedObjectId,
  setSelectedObjectId: (id) => { selectedObjectId = id; },
  setRailExpanded: (expanded) => { railExpanded = expanded; },
  isBuildMode: () => isBuildMode(),
  bundleSourceEdited: () => studioCodeController.bundleSourceEdited(),
  setMode: (stage) => studioCodeController.setMode(stage),
  trackSolveClock: (active) => studioCodeController.trackSolveClock(active),
  solveElapsedLabel: () => studioCodeController.solveElapsedLabel(),
  renderMeshPanel: () => studioCodeController.renderMeshPanel(),
  dispatch: (action) => dispatch(action),
  render: () => render(),
  setStatus: (message, severity) => setStatus(message, severity)
});
statusAndHeaderController.bindEvents();

const studioCodeController = createStudioCodeController({
  dom,
  studio,
  sourceView,
  startupConfig,
  getState: () => currentState,
  setState: (next) => { currentState = next; },
  getBundle: () => currentBundle,
  getBundleUrl: () => currentBundleUrl,
  setBundleUrl: (url) => { currentBundleUrl = url; },
  getSelectedObjectId: () => selectedObjectId,
  setSelectedObjectId: (id) => { selectedObjectId = id; },
  clearMeasurement: () => { measurementPoints = []; measuring = false; },
  getViewportRenderer: () => viewportRenderer,
  getRefreshExchange: () => refreshExchange,
  getReviewOpened: () => reviewOpened,
  setReviewOpened: (value) => { reviewOpened = value; },
  getUserChoseColor: () => userChoseColor,
  currentWorkspace: () => currentWorkspace(),
  currentStage: () => currentStage(),
  isBuildMode: () => isBuildMode(),
  loadBundle: (url, options) => loadBundle(url, options),
  dispatch: (action) => dispatch(action),
  render: () => render(),
  renderStatusChip: () => statusAndHeaderController.renderStatusChip(),
  highlightCursorObject: (objectId) => previewPick(objectId),
  onCandidatesUpdated: () => void candidateDecisionController.refresh(),
  setStatus: (message, severity) => setStatus(message, severity),
  setErrorStatus: (error, context) => setErrorStatus(error, context)
});
studioCodeController.bindEvents();

const candidateDecisionController = createCandidateDecisionController({
  dom,
  studio,
  getState: () => currentState,
  getSelectedObjectId: () => selectedObjectId,
  setSelectedObjectId: (id) => { selectedObjectId = id; },
  loadBundle: (url, options) => loadBundle(url, options),
  dispatch: (action) => dispatch(action),
  render: () => render(),
  setStatus: (message, severity) => setStatus(message, severity),
  setErrorStatus: (error, context) => setErrorStatus(error, context),
  setCandidateGhost: (geometryA) => viewportRenderer?.setCandidateGhost?.(geometryA),
  shouldAutoLoadCandidate: () => studio.available && !studio.hasReview && currentStage() === "review"
});

const inspectorPanel = createInspectorPanel({
  dom,
  studio,
  sourceView,
  getState: () => currentState,
  getSelectedObjectId: () => selectedObjectId,
  getBundleUrl: () => currentBundleUrl,
  getSelectedFindingSubject: () => selectedFindingSubject,
  getConnectionHighlightObjectId: () => connectionHighlightObjectId,
  setConnectionHighlightObjectId: (id) => { connectionHighlightObjectId = id; },
  scriptLinesMoved: () => studioCodeController.scriptLinesMoved(),
  scriptLineChip: (line) => studioCodeController.scriptLineChip(line),
  renderScriptLink: (obj) => studioCodeController.renderScriptLink(obj),
  revealObjectInCode: async (line) => {
    await studioCodeController.setMode("build");
    studioCodeController.showCodeTab(null);
    studioCodeController.revealLineInScript(line);
  },
  cutAroundSelection: () => {
    const box = sectionBoxAroundSelection(currentState);
    if (!box) return;
    dispatch({ type: "applySectionBox", sectionBox: box });
    render();
  },
  pinSelectionCallout: () => {
    pinCurrentSelectionCallout();
    renderViewportCallouts();
  },
  isBuildMode: () => isBuildMode(),
  setMode: (stage) => studioCodeController.setMode(stage),
  openProfileLibrary: (section) => studioCodeController.openProfileLibrary(section),
  runDiagramAction: () => resultsPanelController.runDiagramAction(),
  activeSubjectFinding: () => resultsPanelController.activeSubjectFinding(),
  activeFindingSubject: (finding) => resultsPanelController.activeFindingSubject(finding),
  dispatch: (action) => dispatch(action),
  render: () => render(),
  setStatus: (message, severity) => setStatus(message, severity)
});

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
  statusAndHeaderController.renderHeader();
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
  studioCodeController.stopBrowserPreview();
  const previousProcess = currentState?.process;
  studioCodeController.studioBundles.remember(bundleKey(currentBundleUrl), currentBundle, currentState);
  const load = async () => {
    const bundle = await loadSceneBundleFromUrl(bundleUrl);
    const viewerState = withDefaultBodyOpacity(createViewerState(bundle));
    return { bundle, state: { ...viewerState, ...createWorkflowState({
      review: viewerState.review, embed: startupConfig.embed
    }) } };
  };
  const next = studio.project
    ? await studioCodeController.studioBundles.load(bundleKey(bundleUrl), load, { reuse: options.reuse && studio.connected })
    : await load();
  if (options.accept && !options.accept()) return false;
  currentBundle = next.bundle;
  // A static bundle can show its origin script; a studio owns the live one, so
  // it must not be overwritten by whatever the bundle happens to carry.
  if (studio.project || options.skipSource) {
    studioCodeController.clearBundleSource();
  } else {
    await studioCodeController.loadBundleSource(bundleUrl);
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
  pinnedCallouts = [];
  viewportRenderer?.setMeasurementPoints?.([]);
  viewportRenderer?.setStationMarker?.(null);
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
  currentState = searchReplayController.applyComparisonRanges(currentState);
  studioCodeController.renderMode();
  statusAndHeaderController.renderHeader();
  statusAndHeaderController.renderStatusStrip();
  renderRailChrome();
  processController.renderProcessSchematic();
  renderSelectionTools();
  displayPaletteController.renderDisplayStrip();
  displayPaletteController.renderViewportLegend();
  resultsPanelController.renderResultControls();
  objectsAndIssuesController.renderDiagnostics();
  objectsAndIssuesController.renderIssues();
  objectsAndIssuesController.renderBuildIssues();
  inspectorPanel.renderProperties();
  studioCodeController.renderScriptSelection();
  studioCodeController.renderCaseInputs();
  renderRailNav();
  renderDrawerTabs();
  renderMeasureBanner();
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

function renderRailNav() {
  if (!dom.railNav) return;
  if (isBuildMode() || currentState?.embed) {
    dom.railNav.hidden = true;
    dom.railNav.replaceChildren();
    return;
  }
  const entries = [
    { id: "candidates", label: "Candidates", el: dom.candidatesSection },
    { id: "search", label: "Search", el: document.querySelector("[data-search-section]") },
    { id: "process", label: "P&ID", el: dom.processSection },
    { id: "results", label: "Results", el: dom.resultsSection },
    { id: "inputs", label: "Inputs", el: dom.reviewInputsSection },
    { id: "objects", label: "Objects", el: dom.objectsSection }
  ].filter((entry) => entry.el && !entry.el.hidden);
  dom.railNav.hidden = entries.length < 2;
  dom.railNav.replaceChildren();
  for (const entry of entries) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "rail-nav-pill";
    button.dataset.railJump = entry.id;
    button.dataset.focusKey = `rail-nav:${entry.id}`;
    button.textContent = entry.label;
    button.setAttribute("aria-pressed", String(Boolean(entry.el.open)));
    button.addEventListener("click", () => {
      entry.el.open = true;
      entry.el.scrollIntoView?.({ block: "start", behavior: "smooth" });
      renderRailNav();
    });
    dom.railNav.append(button);
  }
}

function openReviewDrawerTab(tabId) {
  if (!dom.reviewDrawer || dom.reviewDrawer.hidden) return;
  statusAndHeaderController.closeAnalysisDockIfOpen();
  activeDrawerTab = tabId;
  dom.reviewDrawer.open = true;
  renderDrawerTabs();
  const target = dom.reviewDrawer.querySelector(`[data-drawer-panel="${tabId}"]`);
  if (target?.tagName === "DETAILS") target.open = true;
  target?.scrollIntoView?.({ block: "nearest" });
}

function renderDrawerTabs() {
  if (!dom.drawerTabs || !dom.reviewDrawer) return;
  const currentHotspots = currentState ? getHotspots(currentState).length : 0;
  const currentIssues = (currentState?.issues ?? []).length;
  const diagDisclosure = dom.diagnosticList?.closest("details");
  const reactionDisclosure = dom.reactionTable?.parentElement;
  const panels = [
    { id: "hotspots", label: "Hotspots", count: currentHotspots, el: dom.hotspotList, available: currentHotspots > 0 },
    { id: "issues", label: "Issues", count: currentIssues, el: dom.issueList?.parentElement, available: currentIssues > 0 },
    { id: "reactions", label: "Reactions", el: reactionDisclosure, available: Boolean(reactionDisclosure && !reactionDisclosure.hidden) },
    { id: "contact", label: "Contact", el: dom.contactTable, available: Boolean(dom.contactTable && !dom.contactTable.hidden) },
    { id: "diagram", label: "Run diagram", el: dom.runDiagram, available: Boolean(dom.runDiagram && !dom.runDiagram.hidden) },
    { id: "diagnostics", label: "Diagnostics", el: diagDisclosure, available: Boolean(diagDisclosure && !diagDisclosure.hidden) }
  ];
  const visiblePanels = panels.filter((panel) => panel.available);
  if (activeDrawerTab !== "all" && !visiblePanels.some((panel) => panel.id === activeDrawerTab)) {
    activeDrawerTab = "all";
  }
  dom.drawerTabs.hidden = visiblePanels.length < 2;
  dom.drawerTabs.replaceChildren();
  const tabs = [{ id: "all", label: "All" }, ...visiblePanels];
  for (const tab of tabs) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.role = "tab";
    btn.className = "drawer-tab";
    btn.dataset.drawerTab = tab.id;
    btn.dataset.focusKey = `drawer-tab:${tab.id}`;
    btn.setAttribute("aria-selected", String(activeDrawerTab === tab.id));
    btn.textContent = Number.isInteger(tab.count) ? `${tab.label} (${tab.count})` : tab.label;
    btn.addEventListener("click", () => {
      activeDrawerTab = tab.id;
      if (tab.el?.tagName === "DETAILS") tab.el.open = true;
      renderDrawerTabs();
    });
    dom.drawerTabs.append(btn);
  }
  for (const panel of panels) {
    if (!panel.el) continue;
    const filteredOut = activeDrawerTab !== "all" && activeDrawerTab !== panel.id;
    panel.el.dataset.drawerHidden = filteredOut ? "true" : "false";
  }
  if (dom.drawerFindings) {
    const hideFindings = activeDrawerTab !== "all" && activeDrawerTab !== "hotspots" && activeDrawerTab !== "issues";
    dom.drawerFindings.dataset.drawerHidden = hideFindings ? "true" : "false";
    dom.drawerFindings.dataset.drawerSingle = (activeDrawerTab === "hotspots" || activeDrawerTab === "issues") ? "true" : "false";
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
    objectsAndIssuesController.openFind();
    dom.searchInput.focus();
    return;
  }
  if (action === "focus") dispatch({ type: "setFocusSelection", enabled: !currentState.focusSelection });
  else if (action === "pinCallout") {
    pinCurrentSelectionCallout();
    closeSelectOther();
    renderViewportCallouts();
    return;
  } else if (action === "cut") {
    const box = sectionBoxAroundSelection(currentState);
    if (!box) return;
    dispatch({ type: "applySectionBox", sectionBox: box });
  } else dispatch({ type: action });
  render();
  dom.canvas.focus({ preventScroll: true });
});
dom.selectionTools.addEventListener("pointerover", closePickList);
dom.selectionTools.addEventListener("focusin", closePickList);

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
  { glyph: "+Y", label: "Look down +Y", view: "positiveY" },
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

  if (!currentState?.embed) {
    const tools = group("Viewport tools");
    const isPersp = currentState?.cameraProjection === "perspective";
    const projBtn = document.createElement("button");
    projBtn.type = "button";
    projBtn.className = "camera-tool-wide";
    projBtn.textContent = isPersp ? "Persp" : "Ortho";
    projBtn.title = "Toggle Orthographic / Perspective camera (P)";
    projBtn.setAttribute("aria-label", isPersp ? "Perspective camera — switch to orthographic" : "Orthographic camera — switch to perspective");
    projBtn.setAttribute("aria-pressed", String(isPersp));
    projBtn.dataset.focusKey = "camera:projection";
    projBtn.addEventListener("click", toggleCameraProjection);
    tools.append(projBtn);

    const backdrop = currentState?.viewportBackdrop ?? "light";
    const backdropLabels = { light: "Light", slate: "Slate", dark: "Dark" };
    const themeBtn = document.createElement("button");
    themeBtn.type = "button";
    themeBtn.className = "camera-tool-wide camera-backdrop-btn";
    const swatch = document.createElement("span");
    swatch.className = `backdrop-swatch backdrop-swatch-${backdrop}`;
    swatch.setAttribute("aria-hidden", "true");
    themeBtn.append(swatch, backdropLabels[backdrop] ?? "Light");
    themeBtn.title = `Canvas background: ${backdropLabels[backdrop] ?? "Light"} — click to switch (Light / Slate / Dark)`;
    themeBtn.setAttribute("aria-label", `Canvas background ${backdropLabels[backdrop] ?? "Light"}, click to cycle`);
    themeBtn.dataset.focusKey = "camera:backdrop";
    themeBtn.addEventListener("click", cycleViewportBackdrop);
    tools.append(themeBtn);

    const measureBtn = document.createElement("button");
    measureBtn.type = "button";
    measureBtn.className = "camera-tool-wide";
    measureBtn.textContent = measuring ? "Measuring…" : "Measure";
    measureBtn.title = measuring ? "Click two points on 3D geometry (Esc or M to cancel)" : "Measure 3D distance and ΔX/ΔY/ΔZ clearances (M)";
    measureBtn.setAttribute("aria-label", measuring ? "Cancel 3D distance measurement" : "Measure 3D distance between two points");
    measureBtn.setAttribute("aria-pressed", String(measuring));
    measureBtn.dataset.focusKey = "camera:measure";
    measureBtn.addEventListener("click", toggleMeasurementMode);
    tools.append(measureBtn);

    if (!isBuildMode() && getScalarLegend(currentState)) {
      const peaksOn = Boolean(currentState?.maxMinCalloutsVisible);
      const peaksBtn = document.createElement("button");
      peaksBtn.type = "button";
      peaksBtn.className = "camera-tool-wide";
      peaksBtn.textContent = "Peaks";
      peaksBtn.title = "Show or hide 3D Max / Min value flags on the model";
      peaksBtn.setAttribute("aria-label", peaksOn ? "Hide 3D Max and Min flags" : "Show 3D Max and Min flags");
      peaksBtn.setAttribute("aria-pressed", String(peaksOn));
      peaksBtn.dataset.focusKey = "camera:peaks";
      peaksBtn.addEventListener("click", () => {
        dispatch({ type: "setMaxMinCalloutsVisible", visible: !peaksOn });
        render();
      });
      tools.append(peaksBtn);
    }
    dom.cameraControls.append(tools);
  }
  if (dom.canvas) dom.canvas.dataset.measuring = String(measuring);

  // Moved in beside them: one column of view controls reads as one control,
  // where a separate floating button read as a second, unrelated one. The
  // accessible name stays "Reset 3D view" - only the visible label shortens.
  dom.resetView.textContent = "⤢";
  dom.resetView.title = "Reset view — fit the full scene";
  dom.resetView.setAttribute("aria-label", "Reset 3D view — fit the full scene");
  dom.cameraControls.append(dom.resetView);
}

function renderCanvas() {
  if (viewportUnavailable) {
    setStatus("Results ready · 3D unavailable", true);
    return;
  }
  try {
    viewportRenderer ??= createThreeCanvasRenderer(dom.canvas, {
      onViewChange: () => {
        searchReplayController.redrawSearchAnnotations();
        renderViewportCallouts();
      },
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
      viewportRenderer?.setMeasurementPoints?.(measurementPoints);
      render();
    }
    return;
  }
  const objectId = pickRenderedObject(lastRenderGraph, point, { width: rect.width, height: rect.height });
  if (objectId) {
    selectedObjectId = objectId;
    dispatch({ type: "selectObject", objectId, additive: event.shiftKey });
    render();
  } else if (!event.shiftKey && ((currentState.selectedObjectIds?.length ?? 0) > 0 || currentState.activeIssueId)) {
    selectedObjectId = null;
    selectedFindingSubject = null;
    dispatch({ type: "selectObjects", objectIds: [] });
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
  hideHoverProbe();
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
    const hit = pickRenderedPoint(
      lastRenderGraph,
      { x: pendingHoverPoint.x - rect.left, y: pendingHoverPoint.y - rect.top },
      { width: rect.width, height: rect.height }
    );
    const objectId = hit?.objectId ?? null;
    const pointer = pendingHoverPoint;
    pendingHoverPoint = null;
    lastHoverHit = hit;
    renderHoverProbe(hit, pointer, rect);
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
  lastHoverHit = null;
  hideHoverProbe();
  if (hoveredObjectId === null) return;
  hoveredObjectId = null;
  dom.canvas.dataset.hoverObjectId = "";
  if (lastRenderGraph) applyHoverHighlight(lastRenderGraph, null);
  viewportRenderer?.redraw();
});

function hideHoverProbe() {
  if (dom.viewportProbe) dom.viewportProbe.hidden = true;
}

function renderHoverProbe(hit, pointer, canvasRect) {
  if (!dom.viewportProbe) return;
  if (!hit || !currentState || currentState.embed) {
    dom.viewportProbe.hidden = true;
    return;
  }
  const probe = buildHoverProbe(currentState, hit);
  if (!probe) {
    dom.viewportProbe.hidden = true;
    return;
  }
  dom.viewportProbe.replaceChildren();
  const head = document.createElement("div");
  head.className = "probe-head";
  const title = document.createElement("strong");
  title.className = "probe-title";
  title.textContent = probe.title;
  head.append(title);
  if (probe.badge) {
    const badge = document.createElement("span");
    badge.className = "probe-badge";
    badge.textContent = probe.badge;
    head.append(badge);
  }
  dom.viewportProbe.append(head);
  if (probe.subtitle) {
    const sub = document.createElement("div");
    sub.className = "probe-sub";
    sub.textContent = probe.subtitle;
    dom.viewportProbe.append(sub);
  }
  if (probe.metric) {
    const metric = document.createElement("div");
    metric.className = "probe-metric";
    metric.textContent = probe.metric;
    dom.viewportProbe.append(metric);
  }
  if (probe.coords) {
    const coords = document.createElement("div");
    coords.className = "probe-coords";
    coords.textContent = `(${probe.coords})`;
    dom.viewportProbe.append(coords);
  }
  dom.viewportProbe.hidden = false;
  const vpRect = dom.viewport.getBoundingClientRect();
  const probeW = dom.viewportProbe.offsetWidth || 200;
  const probeH = dom.viewportProbe.offsetHeight || 54;
  let x = (pointer.x - vpRect.left) + 14;
  let y = (pointer.y - vpRect.top) + 14;
  if (x + probeW > vpRect.width - 10) x = Math.max(10, (pointer.x - vpRect.left) - probeW - 14);
  if (y + probeH > vpRect.height - 10) y = Math.max(10, (pointer.y - vpRect.top) - probeH - 14);
  dom.viewportProbe.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
}

function pinCurrentSelectionCallout() {
  if (!currentState) return;
  const objectId = selectedObjectId ?? lastHoverHit?.objectId;
  if (!objectId) return;
  const hitPoint = lastHoverHit?.objectId === objectId ? lastHoverHit.point : null;
  let anchor = hitPoint;
  if (!anchor && lastRenderGraph) {
    const obj3d = lastRenderGraph.objectsByObjectId?.get(objectId);
    if (obj3d) {
      const bounds = obj3d.userData?.bounds;
      if (Array.isArray(bounds) && bounds.length === 6) {
        anchor = [(bounds[0] + bounds[3]) / 2, (bounds[1] + bounds[4]) / 2, (bounds[2] + bounds[5]) / 2];
      }
    }
  }
  if (!anchor) {
    const sceneObj = currentState.objects?.find((o) => o.id === objectId);
    const asset = currentState.geometryAssets?.find((a) => a.id === sceneObj?.geometry_asset_id);
    if (Array.isArray(asset?.bounds) && asset.bounds.length === 6) {
      anchor = [(asset.bounds[0] + asset.bounds[3]) / 2, (asset.bounds[1] + asset.bounds[4]) / 2, (asset.bounds[2] + asset.bounds[5]) / 2];
    }
  }
  if (!anchor) return;
  const id = `pin:${objectId}:${pinnedCallouts.length + 1}`;
  if (!pinnedCallouts.some((c) => c.objectId === objectId)) {
    pinnedCallouts.push({ id, objectId, anchor });
  }
}

function renderViewportCallouts() {
  if (!dom.viewportCallouts || !viewportRenderer || !currentState || !lastRenderGraph) return;
  dom.viewportCallouts.replaceChildren();
  if (currentState.embed) return;
  const vpRect = dom.viewport.getBoundingClientRect();
  const items = [];
  const measureSummary = formatMeasurementSummary(measurementPoints, getUnitSystem(currentState));
  if (measureSummary) {
    items.push({
      id: "measure:active",
      kind: "measure",
      tag: "DIST",
      title: measureSummary.primary,
      value: measureSummary.detail,
      anchor: measureSummary.anchor,
      dismissible: true,
      onDismiss: () => {
        measurementPoints = [];
        measuring = false;
        viewportRenderer?.setMeasurementPoints?.([]);
        render();
      }
    });
  }
  for (const auto of computeMaxMinCallouts(currentState, lastRenderGraph)) {
    items.push(auto);
  }
  for (const pin of pinnedCallouts) {
    const probe = buildHoverProbe(currentState, { objectId: pin.objectId, point: pin.anchor });
    if (!probe) continue;
    items.push({
      id: pin.id,
      kind: "pin",
      tag: "PIN",
      title: probe.title,
      value: probe.metric || probe.subtitle || probe.coords || "",
      anchor: pin.anchor,
      objectId: pin.objectId,
      dismissible: true,
      onDismiss: () => {
        pinnedCallouts = pinnedCallouts.filter((entry) => entry.id !== pin.id);
        renderViewportCallouts();
      }
    });
  }
  for (const item of items) {
    const projected = viewportRenderer.projectPoint(item.anchor);
    if (!projected || !projected.visible) continue;
    const x = projected.x - vpRect.left;
    const y = projected.y - vpRect.top;
    const card = document.createElement("div");
    card.className = `viewport-callout viewport-callout-${item.kind}`;
    card.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    const tag = document.createElement("span");
    tag.className = "callout-tag";
    tag.textContent = item.tag;
    const body = document.createElement("span");
    body.className = "callout-body";
    const strong = document.createElement("strong");
    strong.textContent = item.title;
    body.append(strong);
    if (item.value) {
      const val = document.createElement("span");
      val.className = "callout-value";
      val.textContent = item.value;
      body.append(val);
    }
    card.append(tag, body);
    if (item.dismissible && item.onDismiss) {
      const close = document.createElement("button");
      close.type = "button";
      close.className = "callout-dismiss";
      close.textContent = "×";
      close.setAttribute("aria-label", `Remove ${item.title} callout`);
      close.addEventListener("click", (e) => {
        e.stopPropagation();
        item.onDismiss();
      });
      card.append(close);
    }
    dom.viewportCallouts.append(card);
  }
}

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

// Typing opens the finder. The field used to filter a list inside a collapsed
// disclosure, so typing in it changed nothing you could see.
dom.searchInput.addEventListener("input", () => {
  currentSearch = dom.searchInput.value;
  objectsAndIssuesController.openFind();
});

dom.searchInput.addEventListener("focus", () => objectsAndIssuesController.openFind());

dom.findDismiss.addEventListener("click", () => {
  currentSearch = "";
  dom.searchInput.value = "";
  objectsAndIssuesController.closeFind();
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
  objectsAndIssuesController.closeFind();
});

dom.railToggle.addEventListener("click", () => {
  railExpanded = !railExpanded;
  renderRailChrome();
});

dom.displayStrip?.addEventListener("toggle", () => {
  renderRailNav();
}, true);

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

const paneResizing = initPaneResizing(dom);

// Global shortcuts. There was exactly one (Alt+M, Build only), so switching
// stage - the largest move in the product - cost a click on a 73x30 target, and
// finding the object you were told about in a bug report cost 20+ tab stops.
// Every one of these is also reachable by mouse and named in the `?` overlay.
const SHORTCUTS = [
  ["B", "Build stage", () => void studioCodeController.setMode("build"), () => Boolean(dom.modeSwitch) && !dom.modeSwitch.hidden],
  ["R", "Review stage", () => void studioCodeController.setMode("review"), () => Boolean(dom.modeSwitch) && !dom.modeSwitch.hidden],
  ["/", "Find an object", () => { dom.searchInput.focus(); dom.searchInput.select(); }, () => !dom.searchInput.hidden],
  ["[", "Previous issue", () => objectsAndIssuesController.stepIssue(-1), () => !dom.issueList.hidden],
  ["]", "Next issue", () => objectsAndIssuesController.stepIssue(1), () => !dom.issueList.hidden],
  ["N", "Previous finding", () => resultsPanelController.stepFindingBy(-1), () => getFindings(currentState).length > 0],
  ["n", "Next finding", () => resultsPanelController.stepFindingBy(1), () => getFindings(currentState).length > 0],
  ["d", "Plot the selected run", () => resultsPanelController.openSelectedRunDiagram(), () => Boolean(resultsPanelController.selectedRunDiagramRun())],
  ["F", "Fit the whole scene", () => dom.resetView.click(), () => !dom.resetView.hidden],
  ["M", "Measure two points", () => toggleMeasurementMode(), () => Boolean(currentState && !currentState.embed)],
  ["P", "Toggle Ortho / Perspective projection", () => toggleCameraProjection(), () => Boolean(currentState && !currentState.embed)],
  // Through the checkbox, so it, the saved view and the badges stay in step.
  ["v", "Show or hide values", () => dom.valueLabelsToggle.click(), () => !dom.overlaysBlock.hidden],
  ["?", "Show this list", () => toggleShortcutOverlay(true), () => true]
];

function toggleMeasurementMode() {
  measuring = !measuring;
  measurementPoints = [];
  viewportRenderer?.setMeasurementPoints?.([]);
  render();
}

function renderMeasureBanner() {
  if (!dom.measureBanner) return;
  if (!measuring || !currentState || currentState.embed) {
    dom.measureBanner.hidden = true;
    dom.measureBanner.replaceChildren();
    return;
  }
  dom.measureBanner.hidden = false;
  const label = document.createElement("span");
  label.className = "measure-banner-text";
  label.textContent = measurementPoints.length === 1
    ? "Measure · Click second point on geometry"
    : "Measure · Click first point on geometry";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "measure-banner-cancel";
  cancel.textContent = "Cancel";
  cancel.title = "Cancel measurement (Esc)";
  cancel.addEventListener("click", () => {
    measuring = false;
    measurementPoints = [];
    viewportRenderer?.setMeasurementPoints?.([]);
    render();
  });
  dom.measureBanner.replaceChildren(label, cancel);
}

function toggleCameraProjection() {
  const next = currentState?.cameraProjection === "perspective" ? "ortho" : "perspective";
  dispatch({ type: "setCameraProjection", projection: next });
  render();
}

function cycleViewportBackdrop() {
  const current = currentState?.viewportBackdrop ?? "light";
  const next = BACKDROP_ORDER[(BACKDROP_ORDER.indexOf(current) + 1) % BACKDROP_ORDER.length];
  dispatch({ type: "setViewportBackdrop", backdrop: next });
  render();
}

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
    if (measuring) {
      measuring = false;
      measurementPoints = [];
      viewportRenderer?.setMeasurementPoints?.([]);
      render();
      return;
    }
    if (shortcutOverlay?.open) {
      toggleShortcutOverlay(false);
      return;
    }
    if (dom.displayPalette?.open) {
      dom.displayPalette.open = false;
      return;
    }
    if (!dom.analysisDetails?.hidden) {
      statusAndHeaderController.closeAnalysisDockIfOpen();
      return;
    }
    if ((currentState?.selectedObjectIds?.length ?? 0) > 0 || currentState?.activeIssueId) {
      selectedObjectId = null;
      selectedFindingSubject = null;
      dispatch({ type: "selectObjects", objectIds: [] });
      render();
      return;
    }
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
