import { getBodies, withDefaultBodyOpacity } from "../bodies.js";
import { browserSceneBundle, runBrowserModel } from "../browserPreview.js";
import { deriveBundleSource } from "../bundleSource.js";
import { highlightComm, highlightPython } from "../codeHighlight.js";
import {
  lineAtOffset,
  lineCount,
  lineStartOffset,
  replaceScriptLine,
  scriptLine,
  scriptParamEditors
} from "../codeLink.js";
import { download } from "../exchange.js";
import { bundleKey } from "../gallery.js";
import { loadCaseDefinitions, renderLoadCaseInputs } from "../loadCaseInputs.js";
import { previewProtocols } from "../localAuth.js";
import { meshToggleViewModel, renderMeshReview } from "../meshReview.js";
import { initProfileLibrary, loadProfileCatalog, profileInsertion } from "../profileLibrary.js";
import { getLoadCaseOptions, getResultStateOptions } from "../resultReview.js";
import { resolveEntityObjectId } from "../reviewSelection.js";
import { createViewerState } from "../sceneLoader.js";
import { studioSolveGuidance } from "../solveGuidance.js";
import { createStudioBundleCache } from "../studioBundleCache.js";
import { createStudioMeshClient } from "../studioMesh.js";
import { editorSource, saveStudioSource as defaultSaveStudioSource } from "../studioSource.js";
import { formatElapsed } from "../units.js";
import { createWorkflowState, openingStage } from "../workflowState.js";
import { humanizeError, metaLine, showIdentity, sourceIdentity } from "./uiPrimitives.js";

export function createStudioCodeController(ctx) {
  const { dom, studio, sourceView, dispatch, render } = ctx;
  const studioBundles = ctx.studioBundles ?? createStudioBundleCache();
  const fetcher = (...args) => (ctx.fetch ?? globalThis.fetch)(...args);
  const getWindow = () => ctx.window ?? globalThis.window;
  const getDocument = () => ctx.document ?? globalThis.document;
  const getWebSocket = () => ctx.WebSocket ?? globalThis.WebSocket;
  const getOptionCtor = () => ctx.Option ?? globalThis.Option;
  const saveSource = ctx.saveStudioSource ?? defaultSaveStudioSource;
  const loadCaseOptionsFor = ctx.getLoadCaseOptions ?? getLoadCaseOptions;

  // Set when the Mesh button starts a job: the mesh it asked for is shown as
  // soon as the rebuilt Build scene carries it.
  let showMeshWhenReady = false;
  const meshClient = ctx.meshClient ?? createStudioMeshClient({
    onChange: ({ job }) => {
      if (["failed", "cancelled"].includes(job?.state)) showMeshWhenReady = false;
      if (ctx.getState()) {
        showGeneratedMesh();
        render();
      }
    }
  });

  const bundleDrafts = new Map();
  let browserJob = null;
  let browserProgress = "";
  let profileSourceCode = null;
  let profileSourceGeneration = 0;
  let softWrap = false;
  let cursorHighlightObjectId = null;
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

  function currentBrowserJob() {
    return ctx.getBrowserJob ? ctx.getBrowserJob() : browserJob;
  }

  function currentBrowserProgress() {
    return ctx.getBrowserProgress ? ctx.getBrowserProgress() : browserProgress;
  }

  function meshNative() {
    return {
      ...meshClient.snapshot(),
      available: studio.available,
      sourceCurrent: dom.codeText.value === studio.ranCode && !studio.error,
      solving: studio.solving || studio.preparing
    };
  }

  function showGeneratedMesh() {
    const currentState = ctx.getState();
    if (!showMeshWhenReady || !ctx.isBuildMode() || !meshClient.snapshot().job?.mesh_current) return;
    if (!getBodies(currentState).some((body) => body.id === "analysis_mesh")) return;
    showMeshWhenReady = false;
    dispatch({ type: "showAnalysisMesh" });
  }

  function renderMeshPanel() {
    const currentState = ctx.getState();
    if (!currentState || currentState.embed) return;
    renderMeshReview(dom.meshReview, currentState, meshNative(), {
      generate: (force) => void meshClient.generate(force),
      converge: () => void meshClient.converge(),
      cancel: (id) => void meshClient.cancel(id),
      toggleLayer: (layerId, visible) => {
        dispatch({ type: "setLayerVisibility", layerId, visible });
        render();
      },
      selectTarget: (rule) => {
        const sources = (rule.source_refs ?? []).map((ref) => resolveEntityObjectId(currentState, ref)).filter(Boolean);
        const ids = rule.objectIds.length ? rule.objectIds : sources;
        dispatch({ type: "setLayerVisibility", layerId: "analysis_mesh:review:targets", visible: true });
        dispatch({ type: "selectObjects", objectIds: ids });
        ctx.setSelectedObjectId(ids[0] ?? null);
        render();
      },
      focusProblem: (objectId) => {
        dispatch({ type: "setLayerVisibility", layerId: "analysis_mesh:review:problems", visible: true });
        dispatch({ type: "focusFinding", objectId });
        ctx.setSelectedObjectId(objectId);
        render();
      }
    });
  }

  function bundleSourceEdited() {
    return !studio.available && sourceView.available && dom.codeText.value !== studio.ranCode;
  }

  function connectLivePreview(wsUrl) {
    const WebSocketCtor = getWebSocket();
    const socket = new WebSocketCtor(wsUrl, previewProtocols(wsUrl));
    socket.addEventListener("open", () => {
      // Startup loads precede this subscription; changes in that interval had no
      // listener and must not turn those snapshots into reusable stages.
      studioBundles.clear();
      studio.connected = true;
      ctx.setStatus("Live preview connected");
    });
    socket.addEventListener("message", (event) => {
      void handleLivePreviewEvent(event.data);
    });
    socket.addEventListener("error", () => {
      studio.connected = false;
      studioBundles.clear();
      ctx.setStatus("Live preview connection failed · reload to reconnect", true);
    });
    socket.addEventListener("close", () => {
      studio.connected = false;
      studioBundles.clear();
      if (ctx.getState()) {
        ctx.setStatus("Live preview disconnected · reload to reconnect", true);
      }
    });
  }

  async function handleLivePreviewEvent(raw) {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      ctx.setStatus("Live preview sent invalid JSON", true);
      return;
    }
    if ([
      "script_error", "scene_reloaded", "process_finished", "process_failed",
      "solve_finished", "review_ready", "review_failed"
    ].includes(message.type)) studioBundles.clear();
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
    if (message.type === "candidates_updated") {
      ctx.onCandidatesUpdated?.();
      return;
    }
    if (message.type === "mesh_status") {
      await meshClient.refresh();
      if (studio.available) await refreshStudioProject();
      if (ctx.getState()) renderSolveControls();
      return;
    }
    if (["process_started", "process_finished", "process_failed"].includes(message.type)) {
      studio.processRunning = message.type === "process_started";
      await refreshStudioProject();
      if (message.type === "process_failed") {
        ctx.setErrorStatus({ message: message.error ?? studio.project?.process?.error }, "Hydraulics did not finish.");
      }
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
        if (bundleKey(ctx.getBundleUrl()) !== message.bundle) {
          await refreshScriptFromDisk();
          render();
          return;
        }
      }
      const bundleUrl = message.bundle ?? message.bundle_url ?? ctx.getBundleUrl();
      ctx.setBundleUrl(bundleUrl);
      try {
        await ctx.loadBundle(bundleUrl, { preserve: true });
        await refreshScriptFromDisk();
        showGeneratedMesh();
        render();
        // In the studio the script pane already says what ran; a revision number
        // parked in the header only reads as jargon.
        ctx.setStatus(studio.available ? "Ready" : "Preview reloaded");
      } catch (error) {
        ctx.setErrorStatus(error, "The rebuilt model could not be reloaded.");
      }
      return;
    }
  }

  // -- Build mode: model.py beside the scene ----------------------------------

  // The studio CLI opens the viewer with ?preview_ws=; a loopback page with no
  // gallery catalog is the same server opened by hand. Anything else is a static
  // bundle, where probing would only log a 404.
  function mayBeStudio(catalog) {
    const win = getWindow();
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(win.location.hostname);
    return !ctx.startupConfig.embed && Boolean(ctx.startupConfig.previewWebSocketUrl || (loopback && catalog.length === 0));
  }

  // Null for anything that is not a studio's JSON: a static host 404s, and the dev
  // server answers unknown paths with its index page.
  async function fetchStudioJson(path) {
    try {
      const response = await fetcher(path, { cache: "no-store" });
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
      const url = new URL(info.launcher_url, getWindow().location.href);
      if (["127.0.0.1", "localhost"].includes(url.hostname) && url.protocol === "http:") {
        dom.projectsLink.href = url.href;
        dom.projectsLink.hidden = false;
      }
    }
    studio.hasReview = Boolean(info.has_review);
    studio.hasCandidates = Boolean(info.has_candidates);
    studio.reviewStale = Boolean(info.review_stale);
    studio.solving = Boolean(info.solving);
    studio.preparing = Boolean(info.preparing_review);
    return true;
  }

  async function refreshStudioProject() {
    const info = await fetchStudioJson("/api/project");
    if (!info?.ok) return;
    studio.project = info;
    studio.hasReview = Boolean(info.has_review);
    studio.hasCandidates = Boolean(info.has_candidates);
    studio.reviewStale = Boolean(info.review_stale);
    studio.processRunning = info.process?.status === "running";
    const currentState = ctx.getState();
    if (currentState) {
      currentState.studioProcessCurrent = Boolean(
        bundleKey(ctx.getBundleUrl()) === "build" &&
        ["passed", "rejected"].includes(info.process?.status) &&
        info.process.bound_fingerprint === currentState.process?.bound_fingerprint
      );
    }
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
    ctx.onCandidatesUpdated?.();
  }

  function sameHostPreviewSocketUrl() {
    const win = getWindow();
    return `${win.location.protocol === "https:" ? "wss:" : "ws:"}//${win.location.host}/preview/ws`;
  }

  // -- A published bundle's editable model.py and original solver .comm --------

  async function loadBundleSource(baseUrl) {
    clearBundleSource();
    const currentBundle = ctx.getBundle();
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
      renderCodeHighlight();
    }
    renderCodeFoot();
  }

  function clearBundleSource() {
    sourceView.preview = null;
    if (!studio.available) {
      studio.error = null;
      dom.codeProblem.hidden = true;
    }
    sourceView.available = false;
    sourceView.baseUrl = ".";
    sourceView.scriptUri = null;
    sourceView.loadCases = [];
    sourceView.text.clear();
    if (!studio.available) studio.codeTab = null;
  }

  async function fetchBundleText(baseUrl, uri) {
    const response = await fetcher(`${baseUrl}/${uri}`, { cache: "no-store" });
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
    const doc = getDocument();
    const currentState = ctx.getState();
    const view = ctx.currentWorkspace();
    doc.body.dataset.studio = String(studio.available);
    doc.body.dataset.mode = view.stage === "build" ? "build" : "review";
    dom.modeSwitch.hidden = !(studio.available || sourceView.available) || currentState.embed;
    for (const button of dom.modeSwitch.querySelectorAll("[data-mode]")) {
      button.setAttribute("aria-pressed", String(button.dataset.mode === doc.body.dataset.mode));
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
    const meshBody = getBodies(ctx.getState()).find((candidate) => candidate.id === "analysis_mesh");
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
    if (ctx.codePaneCases) return ctx.codePaneCases();
    return studio.available ? (studio.project?.load_cases ?? []) : sourceView.loadCases.map((entry) => entry.name);
  }

  function renderCodeTabs() {
    if (ctx.onRenderCodeTabs) return ctx.onRenderCodeTabs();
    const currentState = ctx.getState();
    const cases = codePaneCases();
    const selected = currentState.activeLoadCase ?? cases[0] ?? null;
    const previousTab = studio.codeTab;
    // The generated file belongs to the selected case; model.py stays open when
    // it was selected. loadComm's request counter rejects late case responses.
    if (studio.codeTab !== null) studio.codeTab = cases.includes(selected) ? selected : null;
    const { codeTab } = studio;
    const names = [...new Set([...loadCaseOptionsFor(currentState).map((entry) => entry.id), ...cases])];
    const key = JSON.stringify([studio.available, names, selected]);
    const makeTabButton = ctx.codeTabButton ?? codeTabButton;
    const OptionCtor = getOptionCtor();
    if (dom.codeTabs.dataset.cases !== key || !dom.codeTabs.children.length) {
      dom.codeTabs.dataset.cases = key;
      const source = makeTabButton(null, "model.py", "Edit the model and its inputs");
      dom.codeTabs.replaceChildren(source);
      if (selected && cases.includes(selected)) {
        dom.codeTabs.append(makeTabButton(
          selected,
          "Solver .comm",
          `${selected}.comm — read-only Code_Aster input for the selected case`
        ));
      }
      dom.codeCase.replaceChildren(...names.map((name) => new OptionCtor(name, name)));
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
    const activeJob = currentBrowserJob();
    runLabel.textContent = studio.available ? (studio.running ? "Updating geometry…" : "Update geometry")
      : activeJob ? "Stop" : "Update geometry";
    dom.codeRun.title = studio.available ? "Save model.py and update geometry (Ctrl+Enter)"
      : activeJob ? "Stop the browser preview" : "Run Python in your browser (Ctrl+Enter)";
    dom.codeReset.hidden = studio.available || !sourceView.available;
    dom.codeDownload.hidden = studio.available || !sourceView.available;
    if (codeTab !== null) dom.codeState.textContent = "Read-only";
    else if (!studio.available) dom.codeState.textContent = activeJob ? currentBrowserProgress()
      : sourceView.preview ? (dom.codeText.value === sourceView.preview.code ? "Geometry preview" : "Edited · run to update")
      : bundleSourceEdited() ? "Edited draft" : "";
    else if (dom.codeState.textContent === "Read-only") dom.codeState.textContent = "";
    if (codeTab !== null && codeTab !== previousTab) {
      dom.commText.textContent = studio.available ? "Generating…" : "Loading…";
      void loadComm();
    }
  }

  function renderCaseInputs() {
    const currentState = ctx.getState();
    const definitions = loadCaseDefinitions(currentState);
    const active = definitions.find((entry) => entry.load_case === currentState.activeLoadCase);
    dom.codeInputs.hidden = !active;
    dom.reviewInputs.parentElement.hidden = !active;
    dom.inputCount.textContent = active ? `(${active.fields?.length ?? active.field_count ?? 0} local)` : "";
    const result = getResultStateOptions(currentState).some((entry) => entry.loadCase === currentState.activeLoadCase);
    dom.codeCaseStatus.textContent = studio.reviewStale || bundleSourceEdited() ? "Review outdated" : result ? "Solved result" : "";
    if (!studio.available && sourceView.preview && ctx.isBuildMode()) {
      dom.codeCaseStatus.textContent = "Geometry only · not solved";
    }
    for (const [host, compare] of [[dom.buildInputs, dom.compareCases.checked], [dom.reviewInputs, false]]) {
      renderLoadCaseInputs(host, currentState, {
        compare,
        select: (objectIds) => {
          dispatch({ type: "selectObjects", objectIds });
          render();
        },
        sourceLink: scriptLineChip
      });
    }
  }

  function codeTabButton(tab, file, title) {
    const doc = getDocument();
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "code-file";
    button.dataset.codeTab = tab ?? "";
    button.title = title;
    button.textContent = file;
    button.addEventListener("click", () => showCodeTab(tab));
    return button;
  }

  function showCodeTab(tab) {
    const currentState = ctx.getState();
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
        const response = await fetcher(`/api/comm?case=${encodeURIComponent(tab)}`, { cache: "no-store" });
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
    if (result.ok) {
      if ("innerHTML" in dom.commText) {
        dom.commText.innerHTML = highlightComm(result.code);
      } else {
        dom.commText.textContent = result.code;
      }
    } else {
      dom.commText.textContent = studio.available
        ? `${tab}.comm could not be generated.\n\n${result.error ?? ""}`
        : `${tab}.comm is not part of this review.\n\n${result.error ?? ""}`;
    }
    dom.commText.scrollTop = scrollTop;
  }

  function renderSolveControls() {
    if (ctx.onRenderSolveControls) return ctx.onRenderSolveControls();
    const currentState = ctx.getState();
    const currentBundle = ctx.getBundle();
    const project = studio.project;
    const canSolve = Boolean(project?.can_solve) && !currentState.embed;
    const process = project?.process;
    const pendingEdits = studio.available && dom.codeText.value !== studio.diskCode;
    const busy = studio.running || studio.solving || studio.preparing || studio.processRunning || Boolean(meshClient.snapshot().job?.busy);
    const reason = pendingEdits ? "Update geometry to apply model.py edits" : process?.available && !project?.can_solve
      ? process.error || "Run hydraulics and pass its checks before Code_Aster Solve" : "";
    const guidance = studioSolveGuidance({
      project,
      embed: currentState.embed,
      pendingEdits,
      running: studio.running,
      solving: studio.solving,
      preparing: studio.preparing,
      processRunning: studio.processRunning,
      meshBusy: Boolean(meshClient.snapshot().job?.busy),
      sourceError: Boolean(studio.error)
    });
    if (dom.solveGuidance) {
      const message = guidance?.message ?? "";
      if (dom.solveGuidance.textContent !== message) dom.solveGuidance.textContent = message;
      dom.solveGuidance.hidden = !message;
      dom.solveGuidance.dataset.state = guidance?.state ?? "ready";
    }
    dom.processActions.hidden = !(studio.available && process?.available) || currentState.embed;
    dom.processOpen.disabled = !currentBundle?.scene?.process?.schematic;
    dom.processOpen.title = pendingEdits ? "Pending edits: P&ID shows the last executed model.py" : "Open the process drawing for this model";
    dom.processRun.disabled = !process?.can_run || busy || pendingEdits;
    dom.processRun.textContent = studio.processRunning ? "Running hydraulics…" : "Run hydraulics";
    dom.processRun.title = pendingEdits ? reason : process?.error || (busy ? "Another model job is running" : "Evaluate the current process network with pandapipes");
    const status = pendingEdits ? "Pending edits · Update geometry to apply edits" : ({
      not_evaluated: "Not evaluated",
      running: "Running",
      passed: "Passed",
      rejected: "Rejected",
      failed: "Failed",
      stale: "Stale"
    })[process?.status] ?? "Not evaluated";
    dom.processStatus.textContent = `Hydraulics: ${status}${process?.error && !pendingEdits ? ` · ${process.error}` : ""}`;
    dom.processStatus.dataset.status = process?.status ?? "not_evaluated";
    if (dom.codeRun) {
      const updateIsNextStep = !studio.available || pendingEdits || !canSolve || Boolean(studio.error);
      dom.codeRun.dataset.primary = String(updateIsNextStep);
    }
    const label = studio.solving ? "Solving…" : project?.solves ? (codePaneCases().length > 1 ? "Solve all" : "Solve") : "Build review";
    for (const button of [dom.solveButton, dom.reviewEmptySolve]) {
      button.hidden = !(canSolve || (process?.available && project?.solves && !currentState.embed));
      button.disabled = !canSolve || busy || pendingEdits;
      button.title = reason || (busy ? "A model job is running" : "Run Code_Aster on the current model");
      button.textContent = label;
      if (dom.solveGuidance && guidance) button.setAttribute("aria-describedby", "solve-guidance");
      else button.removeAttribute("aria-describedby");
    }
    dom.reviewEmpty.hidden = !(project && ctx.currentStage() === "review" && !studio.hasReview && !studio.hasCandidates);
    dom.reviewEmptyText.textContent = studio.preparing
      ? "Importing the review…"
      : studio.solving
        ? "Solving model.py. The review opens here when Code_Aster finishes."
        : project?.solves
          ? reason || "Not solved yet. Solve runs Code_Aster on model.py."
          : "No review yet.";
  }

  function solveElapsedLabel() {
    if (!studio.solveStartedAt) return null;
    return formatElapsed(Date.now() - studio.solveStartedAt);
  }

  function trackSolveClock(busy) {
    if (busy && !studio.solveStartedAt) studio.solveStartedAt = Date.now();
    if (!busy) studio.solveStartedAt = null;
    if (busy && !solveClockTimer) {
      // Redraws the chip alone; the full render is far too expensive to tick.
      solveClockTimer = setInterval(() => ctx.renderStatusChip(), 1000);
    } else if (!busy && solveClockTimer) {
      clearInterval(solveClockTimer);
      solveClockTimer = null;
    }
  }

  async function solveProject() {
    if (dom.solveButton.disabled || studio.solving || !studio.project?.can_solve) return;
    studio.solving = true;
    render();
    const response = await fetcher("/api/solve", {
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
      ctx.setStatus("A solve is already running for this model.");
    } else {
      // The status code was the whole message before, which told a reviewer
      // nothing. The server's own text, if it sent one, is still kept as detail.
      ctx.setErrorStatus(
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
      ctx.setErrorStatus({ message: message.error }, `${what} Open Technical details for the solver output.`);
    }
    if (message.type === "solve_finished" || message.type === "review_ready") {
      studio.hasReview = true;
      studio.reviewStale = Boolean(message.review_stale);
      if (ctx.currentStage() === "review") {
        if (bundleKey(ctx.getBundleUrl()) === "review") {
          // A re-solve replaced the review on screen: reload it in place.
          try {
            await ctx.loadBundle("review", { preserve: true });
          } catch (error) {
            ctx.setErrorStatus(error, "The finished review could not be loaded.");
          }
        } else {
          await showStudioBundle("review");
        }
      }
    }
    render();
  }

  // One stage transition, whether a studio runs model.py or a published bundle
  // edits a draft in the same pane. The two used to be separate branches holding
  // separate copies of which stage we were in, and they had drifted: the studio
  // forced a workflow tab while the published path dispatched enterBuild, so the
  // same move took two actions and only one was tested.
  async function setMode(stage) {
    if (!studio.available && !sourceView.available) return;
    if (ctx.currentStage() === stage || dom.modeSwitch.getAttribute("aria-busy") === "true") return;
    const buttons = [...dom.modeSwitch.querySelectorAll("button[data-mode]")];
    const disabled = buttons.map((button) => button.disabled);
    dom.modeSwitch.setAttribute("aria-busy", "true");
    for (const button of buttons) button.disabled = true;
    try {
      ctx.setStatus(stage === "build" ? "Opening Build…" : "Opening Review…");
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
      ctx.setErrorStatus(error, `${stage === "build" ? "Build" : "Review"} could not be opened. Try again.`);
    } finally {
      dom.modeSwitch.setAttribute("aria-busy", "false");
      buttons.forEach((button, index) => {
        button.disabled = disabled[index];
      });
    }
  }

  // Build shows the live model; Review shows the review bundle once there is one.
  // Object ids match between the two, so the selection and camera carry over.
  async function showStudioBundle(mode) {
    if (!studio.project) return true;
    const bundle = mode === "review" && studio.hasReview ? "review" : "build";
    if (bundleKey(ctx.getBundleUrl()) === bundle) return true;
    try {
      await ctx.loadBundle(bundle, {
        preserve: true,
        reuse: true,
        reviewDefaultColor: bundle === "review" && !ctx.getReviewOpened() && !ctx.getUserChoseColor()
      });
      ctx.setBundleUrl(bundle);
      const win = getWindow();
      const url = new URL(win.location.href);
      url.searchParams.set("bundle", bundle);
      win.history.replaceState({}, "", url);
      if (bundle === "review") ctx.setReviewOpened(true);
      return true;
    } catch (error) {
      ctx.setErrorStatus(error, `The ${bundle === "review" ? "review" : "model"} could not be loaded.`);
      return false;
    }
  }

  function setScriptText(code) {
    dom.codeText.value = code;
    // Textareas normalize Windows newlines; compare edits against that same text.
    studio.ranCode = dom.codeText.value;
    studio.revealLine = null;
    renderGutter();
    renderCodeHighlight();
    renderCodeFoot();
  }

  function scriptLinesMoved() {
    // Links and inspector edits belong to the exact source that built the scene.
    // Even a same-length edit or reorder can change which statement owns a part.
    const linkedCode = !studio.available && ctx.isBuildMode() && sourceView.preview ? sourceView.preview.code : studio.ranCode;
    return editorSource(dom.codeText.value) !== editorSource(linkedCode);
  }

  function stopBrowserPreview() {
    browserJob?.cancel();
    browserJob = null;
    browserProgress = "";
  }

  function showBrowserBundle(stage) {
    const bundle = stage === "build" && sourceView.preview ? sourceView.preview.bundle : ctx.getBundle();
    ctx.setState({
      ...withDefaultBodyOpacity(createViewerState(bundle)),
      ...createWorkflowState({ review: bundle.review, embed: false }),
      stage
    });
    ctx.setSelectedObjectId(null);
    ctx.clearMeasurement();
  }

  async function runBrowserScript() {
    if (browserJob) {
      stopBrowserPreview();
      render();
      return;
    }
    const code = dom.codeText.value;
    browserProgress = "Starting…";
    studio.error = null;
    dom.codeProblem.hidden = true;
    const job = runBrowserModel(code, (status) => {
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
      if (ctx.isBuildMode()) showBrowserBundle("build");
    } catch (error) {
      if (browserJob === job && error.name !== "AbortError") showScriptError({ error: error.message, line: error.line });
    } finally {
      if (browserJob === job) {
        browserJob = null;
        browserProgress = "";
        render();
        if (!studio.error && ctx.isBuildMode()) ctx.getViewportRenderer()?.resetView();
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
      const result = await saveSource(studio, code);
      if (!result.ok) {
        if (typeof result.review_stale === "boolean") studio.reviewStale = result.review_stale;
        (ctx.showScriptError ?? showScriptError)(result);
        if (studio.saveConflict) (ctx.showSourceConflict ?? showSourceConflict)();
        render();
        return;
      }
      studio.ranCode = code;
      studio.error = null;
      studio.reviewStale = Boolean(result.review_stale);
      dom.codeProblem.hidden = true;
      await (ctx.refreshStudioProject ?? refreshStudioProject)();
      await ctx.loadBundle(ctx.getBundleUrl(), { preserve: true });
      const identityFn = ctx.sourceIdentity ?? sourceIdentity;
      const showIdentityFn = ctx.showIdentity ?? showIdentity;
      showIdentityFn(dom.buildIdentity, "Source", await identityFn(studio.ranCode));
      await ctx.getRefreshExchange?.()?.();
      render();
      const elements = Number(result.elements);
      dom.codeState.textContent = Number.isFinite(elements) ? `Ran · ${elements} element${elements === 1 ? "" : "s"}` : "Ran";
      ctx.setStatus("Ready");
    } catch (error) {
      (ctx.showScriptError ?? showScriptError)({ error: error.message });
    } finally {
      studio.running = false;
      dom.codeRun.disabled = false;
      renderCodeTabs();
      (ctx.onRenderCodeFoot ?? renderCodeFoot)();
      renderSolveControls();
    }
  }

  function showSourceConflict() {
    const doc = getDocument();
    dom.codeState.textContent = "Source conflict · your edits are kept";
    const downloadButton = doc.createElement("button");
    downloadButton.type = "button";
    downloadButton.textContent = "Download your edits";
    downloadButton.addEventListener("click", downloadScript);
    const reload = doc.createElement("button");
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
    dom.codeProblem.append(downloadButton, reload);
  }

  function showScriptError({ error, line } = {}) {
    const doc = getDocument();
    // A Python exception message is this product's own language and belongs in the
    // pane beside the script - a traceback's frames are not. The frames are kept in
    // a disclosure under the message rather than dropped, because they are where
    // the bug is, and "what failed" is what the reader needs.
    const raw = String(error ?? "model.py failed");
    const { message, detail } = humanizeError(raw, "model.py did not run.");
    studio.error = { message, line: Number.isInteger(line) && line > 0 ? line : null, detail };
    dom.codeProblem.hidden = false;
    dom.codeProblem.replaceChildren();
    const summary = doc.createElement("span");
    summary.className = "code-problem-summary";
    summary.textContent = studio.error.line ? `Line ${studio.error.line}: ${message}` : message;
    dom.codeProblem.append(summary);
    if (detail) {
      const trace = doc.createElement("details");
      trace.className = "code-problem-trace";
      const traceSummary = doc.createElement("summary");
      traceSummary.textContent = "Full output";
      const traceBody = doc.createElement("pre");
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
      const response = await fetcher("/api/script", { cache: "no-store" });
      const result = response.ok ? await response.json() : null;
      if (typeof result?.code !== "string" || studio.running || dom.codeText.value !== studio.ranCode) return;
      studio.sourceRevision = result.source_revision;
      studio.diskCode = editorSource(result.code);
      if (studio.diskCode === studio.ranCode) return;
      const { scrollTop } = dom.codeText;
      setScriptText(result.code);
      showIdentity(dom.buildIdentity, "Source", await sourceIdentity(studio.ranCode));
      await ctx.getRefreshExchange?.()?.();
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

  function renderCodeHighlight() {
    if (!dom.codeHighlight || !dom.codeText) return;
    dom.codeHighlight.innerHTML = highlightPython(dom.codeText.value);
    dom.codeHighlight.scrollTop = dom.codeText.scrollTop;
    dom.codeHighlight.scrollLeft = dom.codeText.scrollLeft;
    dom.codeText.parentElement?.classList?.add("has-highlight");
  }

  function applySoftWrap() {
    if (!dom.codeText) return;
    dom.codeText.wrap = softWrap ? "soft" : "off";
    const editor = dom.codeText.parentElement?.parentElement;
    if (editor?.dataset) editor.dataset.wrap = String(softWrap);
    renderCodeHighlight();
    renderCodeMarks();
  }

  function objectAtScriptLine(line) {
    if (!ctx.isBuildMode?.() || studio.codeTab !== null || scriptLinesMoved()) return null;
    const objects = ctx.getState?.()?.objects;
    if (!Array.isArray(objects)) return null;
    return objects.find((candidate) => Number(candidate?.metadata?.source_line) === line)
      ?? objects.find((candidate) => Number(candidate?.metadata?.source_call_line) === line)
      ?? null;
  }

  function syncCursorHighlight() {
    if (!dom.codeText || !ctx.highlightCursorObject) return;
    const line = lineAtOffset(dom.codeText.value, dom.codeText.selectionStart ?? 0);
    const linked = objectAtScriptLine(line);
    const nextId = linked?.id ?? null;
    if (nextId !== cursorHighlightObjectId) {
      cursorHighlightObjectId = nextId;
      ctx.highlightCursorObject(nextId);
    }
  }

  function makeWrapButton(doc) {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "code-wrap-toggle";
    button.textContent = "Wrap";
    button.title = softWrap ? "Disable soft line wrap (restores line numbers)" : "Wrap long lines inside the editor";
    button.setAttribute("aria-pressed", String(softWrap));
    button.addEventListener("click", () => {
      softWrap = !softWrap;
      applySoftWrap();
      renderCodeFoot();
    });
    return button;
  }

  function renderCodeFoot() {
    const doc = getDocument();
    const text = dom.codeText;
    const currentLine = lineAtOffset(text.value, text.selectionStart ?? 0);
    const linkedObj = dom.codeHighlight ? objectAtScriptLine(currentLine) : null;
    const posLabel = linkedObj
      ? `Ln ${currentLine} · ${linkedObj.name || linkedObj.entity_ref || linkedObj.id}`
      : `Ln ${currentLine}`;

    if (!studio.available) {
      const note = doc.createElement("span");
      note.textContent = studio.codeTab === null
        ? "Browser preview · edits require a new Code_Aster solve"
        : "Published input · draft edits are excluded";
      note.title = studio.codeTab === null
        ? "Update geometry runs Python in your browser. Review uses published Code_Aster results. Save edits with Tools & files → Files & export → Download model.py."
        : "This published .comm is not regenerated from your draft model.py.";
      if (studio.codeTab === null && dom.codeHighlight) {
        const right = doc.createElement("span");
        right.className = "code-foot-right";
        const pos = doc.createElement("span");
        pos.className = linkedObj ? "code-foot-link" : "";
        pos.textContent = posLabel;
        right.append(pos, makeWrapButton(doc));
        dom.codeFoot.replaceChildren(note, right);
      } else {
        dom.codeFoot.replaceChildren(note);
      }
      return;
    }
    if (studio.codeTab !== null) {
      const note = doc.createElement("span");
      note.textContent = "Generated input · model.py + study.py";
      dom.codeFoot.replaceChildren(note);
      return;
    }
    const saved = doc.createElement("span");
    const savedOnDisk = editorSource(text.value) === editorSource(studio.diskCode);
    saved.textContent = savedOnDisk
      ? scriptLinesMoved() ? "Saved · 3D shows the last good run" : "Saved to model.py"
      : "Unsaved · Ctrl+Enter saves and updates";
    saved.title = savedOnDisk
      ? "The editor text is saved to model.py. Geometry updates after Python executes successfully."
      : "Update geometry saves model.py and executes your Python script.";
    const position = doc.createElement("span");
    position.textContent = posLabel;
    if (linkedObj) position.className = "code-foot-link";
    const foot = [saved];
    if (dom.codeHighlight) {
      const right = doc.createElement("span");
      right.className = "code-foot-right";
      right.append(position, makeWrapButton(doc));
      foot.push(right);
    } else {
      foot.push(position);
    }
    if (studio.available && (studio.project?.load_cases ?? []).length === 0) {
      // Model-only project: a single model.py tab with no .comm beside it. Say why,
      // instead of leaving the missing tabs unexplained.
      const hint = doc.createElement("span");
      hint.dataset.noStudyHint = "";
      hint.textContent = "Add LOAD_CASES in study.py to enable Solver .comm and Solve";
      foot.push(hint);
    }
    dom.codeFoot.replaceChildren(...foot);
  }

  function renderScriptSelection() {
    if (!ctx.isBuildMode()) return;
    const currentState = ctx.getState();
    const selectedObjectId = ctx.getSelectedObjectId();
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
    mark.hidden = !line || softWrap;
    if (!line || softWrap) return;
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
    if (dom.codeHighlight) {
      dom.codeHighlight.scrollTop = text.scrollTop;
      dom.codeHighlight.scrollLeft = text.scrollLeft;
    }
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
    const doc = getDocument();
    const section = doc.createElement("section");
    section.className = "property-section script-link";
    const heading = doc.createElement("h3");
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

    const editors = scriptParamEditors(source);
    if (editors.length === 0) return section;
    for (const editor of editors) {
      const row = doc.createElement("label");
      row.className = "script-link-param";
      const name = doc.createElement("span");
      name.textContent = editor.label;
      const input = doc.createElement("input");
      input.type = "number";
      input.step = "any";
      input.value = String(editor.value);
      input.dataset.focusKey = editor.focusKey;
      const unit = doc.createElement("span");
      unit.className = "script-link-unit";
      unit.textContent = editor.unit;
      input.addEventListener("change", () => {
        const next = Number(input.value);
        if (input.value === "" || !Number.isFinite(next) || next === editor.value) {
          input.value = String(editor.value);
          return;
        }
        // The inspector was drawn against these line numbers; typing in the
        // editor since may have moved them.
        if (scriptLinesMoved() || scriptLine(dom.codeText.value, line) !== source) {
          render();
          return;
        }
        dom.codeText.value = replaceScriptLine(dom.codeText.value, line, editor.apply(next));
        dom.codeText.dispatchEvent(new Event("input", { bubbles: true }));
        void runScript();
      });
      row.append(name, input, unit);
      section.append(row);
    }
    const note = doc.createElement("p");
    note.className = "script-link-note";
    note.textContent = studio.available
      ? "Changing it rewrites this line and runs model.py."
      : "Changing it runs a geometry preview in your browser. Engineering results require a new Code_Aster solve.";
    section.append(note);
    return section;
  }

  function scriptLineButton(line, label) {
    const doc = getDocument();
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "script-link-reveal";
    button.dataset.focusKey = `script-link:${line}`;
    button.title = "Show this line in model.py";
    const where = doc.createElement("span");
    where.className = "script-link-where";
    where.textContent = label;
    const code = doc.createElement("code");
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
    const doc = getDocument();
    if (!ctx.isBuildMode() || !Number.isInteger(line) || line < 1 || scriptLinesMoved()) return null;
    const chip = doc.createElement("button");
    chip.type = "button";
    chip.className = "script-line-chip";
    chip.dataset.focusKey = `script-line-chip:${line}`;
    chip.textContent = `:${line}`;
    chip.title = `model.py:${line}  ${scriptLine(dom.codeText.value, line).trim()}`;
    chip.setAttribute("aria-label", `Show model.py line ${line}`);
    chip.addEventListener("click", () => revealLineInScript(line));
    return chip;
  }

  function profileSourceCurrent() {
    return (studio.available || sourceView.available) && typeof profileSourceCode === "string"
      && dom.codeText.value === profileSourceCode && !studio.error;
  }

  function downloadScript() {
    download(new Blob([dom.codeText.value], { type: "text/x-python;charset=utf-8" }), "model.py");
    const draft = bundleDrafts.get(sourceView.baseUrl);
    if (draft) draft.downloaded = draft.code;
  }

  let openProfileLibrary = () => {};

  function bindEvents() {
    const doc = getDocument();
    const win = getWindow();
    dom.codeCase.addEventListener("change", () => {
      dispatch({ type: "setActiveLoadCase", loadCase: dom.codeCase.value });
      render();
    });
    dom.compareCases.addEventListener("change", renderCaseInputs);

    openProfileLibrary = initProfileLibrary(dom.profileLibrary, {
      load: async () => {
        const preview = !studio.available && ctx.isBuildMode() ? sourceView.preview : null;
        const currentBundle = ctx.getBundle();
        const scene = preview?.bundle.scene ?? currentBundle?.scene;
        let code = preview?.code ?? studio.ranCode;
        const generation = profileSourceGeneration;
        profileSourceCode = null;
        const catalog = await loadProfileCatalog();
        // The displayed scene owns its sections, including unassigned definitions.
        // A solved review must not borrow sections or source lines from a newer draft.
        const used = studio.available && ctx.isBuildMode()
          ? (await fetchStudioJson("/api/profiles"))?.used : scene?.sections;
        if (studio.available && ctx.isBuildMode() && !Array.isArray(used)) {
          throw new Error("The model's section definitions are unavailable.");
        }
        if (studio.available && !ctx.isBuildMode()) {
          const source = !studio.reviewStale && deriveBundleSource(scene, currentBundle?.review);
          code = source ? await fetchBundleText(ctx.getBundleUrl(), source.scriptUri).catch(() => null) : null;
        }
        if (generation === profileSourceGeneration) {
          profileSourceCode = typeof code === "string" ? code.replace(/\r\n?/g, "\n") : null;
        }
        return { ...catalog, used };
      },
      canInsert: () => ctx.isBuildMode() && (studio.available || sourceView.available) && !dom.codeText.readOnly,
      sourceCurrent: profileSourceCurrent,
      reveal: async (line) => {
        if (!profileSourceCurrent()) return;
        if (!ctx.isBuildMode()) await setMode("build");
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
        if (!doc.execCommand("insertText", false, insertion.text)) {
          text.setRangeText(insertion.text, insertion.offset, insertion.offset, "end");
          text.dispatchEvent(new Event("input", { bubbles: true }));
        }
        renderGutter();
        renderCodeHighlight();
        renderCodeFoot();
      }
    });
    dom.profilesOpen.addEventListener("click", () => void openProfileLibrary());

    for (const button of dom.modeSwitch.querySelectorAll("[data-mode]")) {
      button.addEventListener("click", () => void setMode(button.dataset.mode));
    }

    for (const button of [dom.solveButton, dom.reviewEmptySolve]) {
      button.addEventListener("click", () => void solveProject());
    }

    dom.codeMeshToggle?.addEventListener("click", () => {
      if (!ctx.getState()) return;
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

    win.addEventListener("beforeunload", (event) => {
      if (!(studio.available && dom.codeText.value !== studio.diskCode)
          && ![...bundleDrafts.values()].some((draft) => draft.code !== draft.downloaded)) return;
      event.preventDefault();
      event.returnValue = "";
    });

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
        ctx.renderStatusChip();
        renderCaseInputs();
      }
      renderGutter();
      renderCodeHighlight();
      renderCodeFoot();
      renderSolveControls();
      // Redraw the inspector when its script links stop (or start again) matching the lines.
      if (scriptLinesMoved() !== studio.linesMoved) render();
      renderScriptSelection();
      syncCursorHighlight();
    });

    dom.codeText.addEventListener("scroll", () => {
      dom.codeGutter.scrollTop = dom.codeText.scrollTop;
      if (dom.codeHighlight) {
        dom.codeHighlight.scrollTop = dom.codeText.scrollTop;
        dom.codeHighlight.scrollLeft = dom.codeText.scrollLeft;
      }
      renderCodeMarks();
    });

    for (const type of ["click", "keyup"]) {
      dom.codeText.addEventListener(type, () => {
        renderCodeFoot();
        syncCursorHighlight();
      });
    }

    dom.codeText.addEventListener("focus", () => {
      studio.tabLeavesEditor = false;
      syncCursorHighlight();
    });

    dom.codeText.addEventListener("blur", () => {
      if (cursorHighlightObjectId !== null) {
        cursorHighlightObjectId = null;
        ctx.highlightCursorObject?.(null);
      }
    });

    function replaceEditorSpan(replacement, start, end, selectionMode = "end") {
      dom.codeText.setSelectionRange(start, end);
      if (selectionMode === "end" && doc.execCommand?.("insertText", false, replacement)) return;
      dom.codeText.setRangeText(replacement, start, end, selectionMode);
      dom.codeText.dispatchEvent(new Event("input", { bubbles: true }));
    }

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
      if (dom.codeText.readOnly) return;
      if (event.key === "Enter" && !modifier && !event.altKey && !event.shiftKey) {
        const start = dom.codeText.selectionStart ?? 0;
        const end = dom.codeText.selectionEnd ?? start;
        const val = dom.codeText.value;
        const lineStart = val.lastIndexOf("\n", start - 1) + 1;
        const beforeCursor = val.slice(lineStart, start);
        const indent = /^[ \t]*/.exec(beforeCursor)?.[0] ?? "";
        const codePart = beforeCursor.replace(/#.*$/, "").trimEnd();
        const extra = codePart.endsWith(":") ? "    " : "";
        event.preventDefault();
        replaceEditorSpan(`\n${indent}${extra}`, start, end);
        return;
      }
      if (event.key === "Tab" && event.shiftKey && !modifier && !event.altKey && !studio.tabLeavesEditor) {
        event.preventDefault();
        const val = dom.codeText.value;
        const start = dom.codeText.selectionStart ?? 0;
        const end = dom.codeText.selectionEnd ?? start;
        const blockStart = val.lastIndexOf("\n", start - 1) + 1;
        const lineEndIdx = val.indexOf("\n", end);
        const blockEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
        const block = val.slice(blockStart, blockEnd);
        const lines = block.split("\n");
        let firstRemoved = 0;
        let totalRemoved = 0;
        const nextLines = lines.map((ln, idx) => {
          const m = /^(?: {1,4}|\t)/.exec(ln);
          const removed = m ? m[0].length : 0;
          if (idx === 0) firstRemoved = removed;
          totalRemoved += removed;
          return ln.slice(removed);
        });
        if (totalRemoved === 0) return;
        replaceEditorSpan(nextLines.join("\n"), blockStart, blockEnd, "preserve");
        dom.codeText.setSelectionRange(Math.max(blockStart, start - firstRemoved), Math.max(blockStart, end - totalRemoved));
        return;
      }
      if (event.key !== "Tab" || event.shiftKey || modifier || event.altKey || studio.tabLeavesEditor) return;
      event.preventDefault();
      // insertText keeps the browser's undo history; setRangeText is the fallback.
      replaceEditorSpan("    ", dom.codeText.selectionStart, dom.codeText.selectionEnd);
    });
  }

  return {
    bindEvents,
    studioBundles,
    renderMeshPanel,
    bundleSourceEdited,
    connectLivePreview,
    loadStudioProject,
    refreshStudioProject,
    initStudio,
    sameHostPreviewSocketUrl,
    loadBundleSource,
    clearBundleSource,
    renderMode,
    codePaneCases,
    renderCodeTabs,
    renderCaseInputs,
    showCodeTab,
    loadComm,
    renderSolveControls,
    solveElapsedLabel,
    trackSolveClock,
    setMode,
    showStudioBundle,
    scriptLinesMoved,
    stopBrowserPreview,
    runScript,
    renderCodeFoot,
    renderScriptSelection,
    renderScriptLink,
    revealLineInScript,
    scriptLineChip,
    openProfileLibrary: (section) => openProfileLibrary(section)
  };
}
