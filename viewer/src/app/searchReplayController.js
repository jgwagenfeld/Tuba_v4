import { filmPresentation, conciseFilmCaption } from "../searchFilmPresentation.js";
import { loadSearchReplay, hydraulicSolverLabel, safeReplayUrl } from "../searchReplay.js";
import { planSearchFilm } from "../searchFilm.js";
import { readBoundedJson } from "../sceneBudget.js";
import { initSearchReplay } from "../searchReplayPanel.js";
import { resolveEntityObjectId } from "../reviewSelection.js";
import { getActiveComponent, getActiveField } from "../coloring.js";
import { getScalarLegend } from "../resultReview.js";
import { createViewerState } from "../sceneLoader.js";

export function createSearchReplayController(ctx) {
  let searchManifest = null;
  let searchHasView = false;
  let searchAnnotations = [];
  const searchPinnedRanges = new Set();
  const searchRangeOverrides = new Map();

  function drawSearchAnnotations(annotations) {
    searchAnnotations = annotations;
    let overlay = document.querySelector("[data-search-annotations]");
    if (!overlay) {
      overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      overlay.dataset.searchAnnotations = "";
      overlay.classList.add("search-annotations");
      document.body.append(overlay);
    }
    overlay.replaceChildren();
    const rect = ctx.dom.canvas.getBoundingClientRect();
    overlay.setAttribute("viewBox", `0 0 ${window.innerWidth} ${window.innerHeight}`);
    let index = 0;
    const viewportRenderer = ctx.getViewportRenderer();
    for (const annotation of annotations) {
      const p = viewportRenderer?.projectPoint(annotation.point);
      if (!p?.visible) continue;
      const labelX = rect.left + 24;
      const labelY = rect.top + 85 + index++ * 42;
      const color = annotation.severity === "fail" ? "#b91c1c" : "#075985";
      const create = (name, attrs) => {
        const node = document.createElementNS(overlay.namespaceURI, name);
        for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
        overlay.append(node);
        return node;
      };
      create("line", { x1: labelX + 300, y1: labelY - 7, x2: p.x, y2: p.y, stroke: color, "stroke-width": 2 });
      create("circle", { cx: p.x, cy: p.y, r: 11, fill: "none", stroke: color, "stroke-width": 4 });
      create("text", {
        x: labelX, y: labelY, fill: color, "font-size": 18, "font-weight": 700,
        stroke: "#fff", "stroke-width": 5, "paint-order": "stroke"
      }).textContent = annotation.label;
    }
  }

  async function showSearchView(bundleUrl, request) {
    if (!request.current()) return;
    const previous = ctx.getState();
    const empty = createViewerState({ scene: { scene_id: "scene:search:unavailable", objects: [], geometry_assets: [], overlays: [] } });
    ctx.setState({
      ...empty,
      stage: "review",
      camera: previous?.camera ?? empty.camera,
      unitSystem: previous?.unitSystem ?? empty.unitSystem,
      coloring: previous?.coloring,
      colorChannel: previous?.colorChannel ?? "results",
      activeLoadCase: previous?.activeLoadCase,
      activeResultStateId: previous?.activeResultStateId,
      visualDeformationScale: previous?.visualDeformationScale ?? 1
    });
    ctx.setBundle(null);
    drawSearchAnnotations([]);
    ctx.setSelectedObjectId(null);
    for (const key of ["searchCandidate", "searchAttempt", "searchOperation", "searchResultState"]) {
      ctx.dom.canvas.dataset[key] = "";
    }
    ctx.clearBundleSource();
    ctx.setStatus(bundleUrl ? "Loading recorded search view" : "No geometry or verified results at this event");
    ctx.render();
    if (!bundleUrl) return;
    const accepted = await ctx.loadBundle(bundleUrl, { preserve: true, skipSource: true, accept: request.current });
    if (!accepted || !request.current()) return;
    ctx.setBundleUrl(bundleUrl);
    const currentBundle = ctx.getBundle();
    const state = ctx.getState();
    ctx.setState({
      ...state,
      selectedObjectIds: [],
      hiddenObjectIds: [],
      isolatedObjectIds: [],
      stage: "review",
      supportReactionPresentation: Boolean(currentBundle.scene.search?.solved_operations?.length)
    });
    if (ctx.getState().supportReactionPresentation) {
      ctx.dispatch({ type: "setColorChannel", colorChannel: "results" });
      for (const layer of Object.values(ctx.getState().layers ?? {})) {
        if (layer.id?.startsWith("physical_envelope:")) {
          ctx.dispatch({ type: "setLayerVisibility", layerId: layer.id, visible: false });
        }
      }
    }
    ctx.dom.canvas.dataset.searchCandidate = currentBundle.scene.search?.candidate_id ?? "";
    ctx.dom.canvas.dataset.searchAttempt = currentBundle.scene.search?.attempt_id ?? "";
    ctx.setStatus(currentBundle.scene.process
      ? currentBundle.scene.search?.solved_operations?.length
        ? `Recorded ${hydraulicSolverLabel(currentBundle.scene.process.basis) ?? "hydraulic"} and Code_Aster review`
        : `Recorded ${hydraulicSolverLabel(currentBundle.scene.process.basis) ?? "hydraulic"} fluid results · structure not evaluated`
      : currentBundle.scene.search?.result_status === "unsolved_preview"
        ? "Reference geometry · no solver results"
        : "Recorded native Code_Aster review");
    ctx.render();
    if (!searchHasView && ctx.getState().objects.length) {
      ctx.getViewportRenderer()?.resetView();
      searchHasView = true;
    }
  }

  function highlightSearchCheck(check) {
    const fluid = Boolean(hydraulicSolverLabel(check.basis));
    const currentBundle = ctx.getBundle();
    ctx.dispatch({ type: "setActiveLoadCase", loadCase: check.operation ?? (fluid ? currentBundle?.scene?.process?.operation : null) ?? null });
    ctx.dispatch({ type: "setActiveResultState", resultStateId: check.result_state_id ?? null });
    const ids = (check.entity_refs ?? []).map((ref) => resolveEntityObjectId(ctx.getState(), ref)).filter(Boolean);
    ctx.dispatch({ type: "selectObjects", objectIds: ids });
    const state = ctx.getState();
    ctx.dom.canvas.dataset.searchOperation = state.activeLoadCase ?? "cold";
    ctx.dom.canvas.dataset.searchResultState = state.activeResultStateId ?? "";
    const presentation = filmPresentation({ check, fluid_results: fluid }, currentBundle?.scene, state.activeLoadCase, state.activeResultStateId);
    if (fluid && presentation.fieldId) {
      ctx.dispatch({ type: "setColorChannel", colorChannel: "results" });
      ctx.dispatch({ type: "setColoringField", fieldId: presentation.fieldId });
      ctx.dispatch({ type: "setColoringComponent", component: presentation.component });
    }
    ctx.render();
    drawSearchAnnotations(presentation.annotations);
  }

  function initSearchFilm(replay, baseUrl) {
    document.body.dataset.searchFilm = "true";
    const caption = document.createElement("pre");
    caption.dataset.filmCaption = "";
    caption.className = "film-caption";
    const scale = document.createElement("p");
    scale.className = "film-scale";
    scale.textContent = "Blue arrows: support force (N) · Orange curved arrows: support moment (N m) · Separate display scales · Physical deformation ×1";
    document.body.append(caption, scale);
    let plan;
    let envelope;
    window.tubaSearchFilm = {
      async plan(options) {
        plan = planSearchFilm(searchManifest, options);
        envelope = null;
        for (const bundle of new Set(plan.keyframes.filter((f) => f.view.availability === "available").map((f) => f.view.bundle))) {
          try {
            const response = await fetch(safeReplayUrl(baseUrl, `${bundle}/scene.json`));
            if (!response.ok) continue;
            const scene = await readBoundedJson(response);
            for (const asset of scene.geometry_assets ?? []) {
              const b = asset.bounds;
              if (!Array.isArray(b) || b.length !== 6 || !b.every(Number.isFinite)) continue;
              envelope = envelope
                ? [...envelope.slice(0, 3).map((v, i) => Math.min(v, b[i])), ...envelope.slice(3).map((v, i) => Math.max(v, b[i + 3]))]
                : [...b];
            }
          } catch { /* Availability is recorded by show(), with a cleared viewport. */ }
        }
        return plan;
      },
      async show(requested) {
        const frame = plan?.keyframes.find((f) => f.frame_id === requested.frame_id);
        if (!frame) throw new Error("Unknown planned film frame");
        const iteration = frame.result_view === "iteration";
        scale.textContent = frame.fluid_results
          ? `Pipe: ${hydraulicSolverLabel(frame.hydraulic_basis ?? frame.check?.basis ?? frame.checks?.find((c) => hydraulicSolverLabel(c.basis))?.basis) ?? "Hydraulic"} fluid result · Red rings: failed check locations · Structural results not evaluated`
          : iteration
            ? "Pipe: reference layout + FE stress · Blue: support force (N) · Orange: support moment (N m) · Red rings: failed check locations · Arrow display scales differ"
            : "Blue arrows: support force (N) · Orange curved arrows: support moment (N m) · Separate display scales · Physical deformation ×1";
        const view = await replay.seek(frame.event_sequence, frame.candidate_id, frame.evaluation_id, frame.check_index, iteration && !frame.native_results && !frame.fluid_results);
        ctx.setState({ ...ctx.getState(), searchIterationPresentation: iteration });
        ctx.dispatch({ type: "setUnitSystem", unitSystem: "si" });
        ctx.dispatch({ type: "setVisualDeformationScale", scale: 1 });
        if (iteration) {
          ctx.dispatch({ type: "setActiveLoadCase", loadCase: frame.native_results || frame.fluid_results ? frame.operation : null });
          if (frame.result_state_id || !frame.native_results) {
            ctx.dispatch({ type: "setActiveResultState", resultStateId: frame.native_results ? frame.result_state_id : null });
          }
          ctx.dispatch({ type: "selectObjects", objectIds: [] });
        } else if (!frame.check) {
          ctx.dispatch({ type: "setActiveLoadCase", loadCase: frame.operation ?? ctx.getBundle()?.scene?.search?.solved_operations?.[0] ?? null });
          ctx.dispatch({ type: "selectObjects", objectIds: [] });
        }
        const stateBefore = ctx.getState();
        const presentation = filmPresentation(frame, ctx.getBundle()?.scene, stateBefore.activeLoadCase, stateBefore.activeResultStateId);
        if (presentation.fieldId) {
          ctx.dispatch({ type: "setUnitSystem", unitSystem: presentation.unitSystem });
          ctx.dispatch({ type: "setColorChannel", colorChannel: "results" });
          ctx.dispatch({ type: "setColoringField", fieldId: presentation.fieldId });
          ctx.dispatch({ type: "setColoringComponent", component: presentation.component });
        }
        if (frame.result_view) {
          for (const layer of Object.values(ctx.getState().layers ?? {})) {
            if (layer.id?.startsWith("physical_envelope:")) {
              ctx.dispatch({ type: "setLayerVisibility", layerId: layer.id, visible: false });
            }
          }
        }
        ctx.render();
        const state = ctx.getState();
        if (state.objects.length && ctx.dom.canvas.dataset.renderer !== "three") {
          throw new Error("Film geometry requires a working WebGL2 renderer");
        }
        const viewportRenderer = ctx.getViewportRenderer();
        // Fit the same envelope, at the same viewport size, on every frame. This
        // also survives empty/unavailable scenes and renderer initialization.
        viewportRenderer?.fitRecordedEnvelope(envelope ?? [-1, -1, -1, 1, 1, 1]);
        drawSearchAnnotations(presentation.annotations);
        caption.textContent = conciseFilmCaption(frame, presentation, state.activeLoadCase, state.activeResultStateId, view.error);
        caption.style.fontSize = "22px";
        while (caption.scrollHeight > caption.clientHeight && parseInt(caption.style.fontSize) > 18) {
          caption.style.fontSize = `${parseInt(caption.style.fontSize) - 1}px`;
        }
        if (caption.scrollHeight > caption.clientHeight) {
          throw new Error("Film caption does not fit; use a taller viewport");
        }
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const pipeLegend = getScalarLegend(state);
        return {
          availability: view.availability,
          error: view.error ?? null,
          bundle: view.url,
          candidate_id: ctx.dom.canvas.dataset.searchCandidate,
          attempt_id: ctx.dom.canvas.dataset.searchAttempt,
          operation: frame.check && !iteration ? ctx.dom.canvas.dataset.searchOperation : state.activeLoadCase ?? "cold",
          result_state: frame.check && !iteration ? ctx.dom.canvas.dataset.searchResultState : state.activeResultStateId ?? "",
          rendered_objects: Number(ctx.dom.canvas.dataset.renderedObjects ?? 0),
          units: state.unitSystem,
          visual_deformation_scale: state.visualDeformationScale,
          camera: viewportRenderer?.cameraSnapshot() ?? null,
          viewer_identity: __TUBA_VIEWER_BUILD__,
          caption: caption.textContent,
          annotations: presentation.annotations,
          result_view: presentation.mode,
          field_id: presentation.fieldId,
          component: presentation.component,
          pipe_colours: viewportRenderer?.resultBodyColours() ?? [],
          pipe_legend: pipeLegend ? {
            field: pipeLegend.field,
            component: pipeLegend.component,
            unit: pipeLegend.unit,
            range: pipeLegend.range,
            rangeOverride: pipeLegend.rangeOverride,
            bands: pipeLegend.bands,
            colorMap: pipeLegend.colorMap
          } : null,
          support_glyphs: viewportRenderer?.supportReactionGlyphs() ?? []
        };
      }
    };
  }

  async function startSearchReplay() {
    document.body.dataset.view = "review";
    ctx.dom.galleryLink.hidden = true;
    ctx.dom.bundlePicker.hidden = true;
    ctx.dom.buildIdentity.hidden = true;
    const section = document.querySelector("[data-search-section]");
    const panel = document.querySelector("[data-search-replay]");
    section.hidden = false;
    try {
      const baseUrl = new URL(ctx.startupConfig.search, window.location.href).href;
      searchManifest = await loadSearchReplay(baseUrl);
      const replay = initSearchReplay(panel, {
        manifest: searchManifest,
        baseUrl,
        showView: showSearchView,
        highlight: highlightSearchCheck
      });
      if (ctx.startupConfig.film) initSearchFilm(replay, baseUrl);
    } catch (error) {
      panel.textContent = `Search replay unavailable: ${error.message}`;
      await showSearchView(null, { current: () => true });
      ctx.setStatus("Search replay unavailable", true);
    }
  }

  function recordLegendOverride(action, currentState) {
    if (!searchManifest || !["setLegendRange", "resetLegendScale"].includes(action.type)) return;
    const field = getActiveField(currentState);
    const key = field && `${field.id}|${field.unit}`;
    if (key && searchManifest.comparison_ranges?.[key]) {
      if (action.type === "resetLegendScale") searchRangeOverrides.delete(key);
      else if (Number.isFinite(Number(action.range?.min)) && Number(action.range?.max) > Number(action.range?.min)) {
        searchRangeOverrides.set(key, [Number(action.range.min), Number(action.range.max)]);
      }
    }
  }

  function applyComparisonRanges(state) {
    if (!searchManifest) return state;
    const field = getActiveField(state);
    const key = field && `${field.id}|${field.unit}`;
    const range = searchRangeOverrides.get(key) ?? searchManifest.comparison_ranges?.[key];
    const ranges = { ...state.legendRanges };
    if (range && getActiveComponent(state) === "magnitude" && range[1] > range[0]) {
      ranges[field.id] = { min: range[0], max: range[1] };
      searchPinnedRanges.add(field.id);
    } else if (field && searchPinnedRanges.has(field.id)) {
      delete ranges[field.id];
    }
    return { ...state, legendRanges: ranges };
  }

  return {
    startSearchReplay,
    drawSearchAnnotations,
    redrawSearchAnnotations: () => { if (searchAnnotations.length) drawSearchAnnotations(searchAnnotations); },
    recordLegendOverride,
    applyComparisonRanges,
    getManifest: () => searchManifest,
    getPinnedRanges: () => searchPinnedRanges
  };
}
