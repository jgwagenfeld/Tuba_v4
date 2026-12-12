import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { ViewHelper } from "three/examples/jsm/helpers/ViewHelper.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { OutlinePass } from "three/examples/jsm/postprocessing/OutlinePass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { sceneStage } from "./workflowState.js";
import { validateSceneBudget, validateSceneCounts } from "./sceneBudget.js";
import { relatedSelectionIds, selectionKey } from "./reviewSelection.js";
import { getVisualDeformationDisplayScale } from "./resultReview.js";
import { TransparencyRenderer } from "./transparencyRenderer.js";
import { updateCandidateGhostGroup } from "./renderer/candidateDiffOverlay.js";

import {
  HOVER_HIGHLIGHT,
  LINE_MARK_FORMATS,
  SELECT_HIGHLIGHT,
  STANDARD_VIEW_DIRECTIONS,
  SUPPORTED_RENDER_FORMATS,
  WEBGL2_UNAVAILABLE,
  assetMatchesActiveGeometryState,
  isAssetVisible,
  isInspectionDiagnosticSource,
  mergeAssetBounds,
  normalizeBounds
} from "./renderer/bounds.js";
import {
  createCameraFitController,
  createEngineeringCamera,
  createPerspectiveEngineeringCamera,
  fitCameraToBounds,
  getViewportInsets,
  orbitCameraBy,
  renderedSceneBounds,
  resizeCameraViewport,
  setCameraToStandardView,
  syncCameraProjection,
  upVectorForView,
  updateCameraDepthRange,
  updateSceneGraphBounds,
  zoomCameraBy
} from "./renderer/camera.js";
import {
  applyVisualDeformationScale,
  canLive3DMorph,
  canSetDeformationPreview,
  createDeformationOverlay,
  createVisualDeformationPreview,
  drawDeformationOverlay,
  scaledSectionPoints,
  setDeformationPreviewMode,
  visibleDeformedReference
} from "./renderer/deformationMorph.js";
import {
  createSceneGraphCache,
  disposeThreeObject,
  disposeThreeSceneGraph
} from "./renderer/sceneGraphCache.js";
import {
  applySectionBoxClipping,
  hasAllVisibleAssets,
  previewSectionBoxVisibility,
  sectionBoxClippingPlanes,
  uncutVisibleObjectIds,
  updateSceneGraphVisibility
} from "./renderer/visibilityClipping.js";
import {
  applyFocusSelection,
  applyHoverHighlight,
  applySelectionHighlight,
  pickRenderedObject,
  pickRenderedPoint,
  pickRenderedPoints
} from "./renderer/pickingHighlight.js";
import {
  applyValueLabelVisibility,
  createHudOverlay,
  declutterValueLabels,
  drawHudLeaderLines,
  scaleValueLabels
} from "./renderer/valueLabels.js";
import {
  VIEWPORT_BACKDROPS,
  prepareAssetRenderConfig,
  resolveViewportBackdrop
} from "./renderer/materialsShaders.js";
import { addContactMarkers, applySupportStage } from "./renderer/supportGlyphBuilder.js";
import {
  addReferenceHelpers,
  applyReferenceGridBackdrop,
  createRenderableForAsset,
  setRenderMetadata
} from "./renderer/geometryBuilders.js";
import {
  buildHoverProbe,
  computeMaxMinCallouts,
  formatMeasurementSummary,
  updateMeasurementSceneGroup,
  updateStationMarkerGroup
} from "./renderer/viewportOverlays.js";

export {
  STANDARD_VIEW_DIRECTIONS,
  SUPPORTED_RENDER_FORMATS,
  VIEWPORT_BACKDROPS,
  WEBGL2_UNAVAILABLE,
  applyFocusSelection,
  applyHoverHighlight,
  applySectionBoxClipping,
  applySelectionHighlight,
  applySupportStage,
  applyValueLabelVisibility,
  applyVisualDeformationScale,
  buildHoverProbe,
  canLive3DMorph,
  canSetDeformationPreview,
  computeMaxMinCallouts,
  createCameraFitController,
  createSceneGraphCache,
  declutterValueLabels,
  disposeThreeObject,
  disposeThreeSceneGraph,
  fitCameraToBounds,
  formatMeasurementSummary,
  getViewportInsets,
  orbitCameraBy,
  pickRenderedObject,
  pickRenderedPoint,
  pickRenderedPoints,
  prepareAssetRenderConfig,
  previewSectionBoxVisibility,
  resizeCameraViewport,
  scaleValueLabels,
  scaledSectionPoints,
  sectionBoxClippingPlanes,
  setCameraToStandardView,
  setDeformationPreviewMode,
  upVectorForView,
  updateCameraDepthRange,
  updateSceneGraphBounds,
  updateSceneGraphVisibility,
  zoomCameraBy
};

export function createThreeSceneGraph(sceneState, options = {}) {
  validateSceneCounts(sceneState);
  // Built for the uncut model. Cut view culls whole objects through state, and
  // a graph built without them could not show them again while a handle is
  // dragged outward; updateSceneGraphVisibility hides them instead, and the
  // live preview flips them back (previewSectionBoxVisibility).
  const state = sceneState.sectionBox && Array.isArray(sceneState.objects)
    ? { ...sceneState, visibleObjectIds: uncutVisibleObjectIds(sceneState) }
    : sceneState;
  const payloadsByAssetId = new Map((state.geometryPayloads ?? []).map((payload) => [payload.asset_id, payload]));
  const visibleIds = new Set(state.visibleObjectIds ?? []);
  const renderAssets = (state.geometryAssets ?? []).filter((asset) =>
    isAssetVisible(asset, visibleIds) &&
    assetMatchesActiveGeometryState(asset, payloadsByAssetId.get(asset.id) ?? {}, state.activeGeometryStateId));
  validateSceneBudget(state, renderAssets);
  const theme = resolveViewportBackdrop(state.viewportBackdrop ?? options.viewportBackdrop);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(options.backgroundColor ?? theme.background);

  const root = new THREE.Group();
  root.name = "TubaSceneRoot";
  scene.add(root);

  const declaredBounds = normalizeBounds(state.bounds) ?? mergeAssetBounds(state.geometryAssets ?? []);

  const renderState = {
    ...state,
    textureBudget: { pixels: 0 },
    canvasFactory: options.canvasFactory ?? (() => globalThis.document?.createElement("canvas")),
    deformedReference: visibleDeformedReference(state, payloadsByAssetId, visibleIds)
  };
  const objectsByObjectId = new Map();
  const diagnostics = [];
  let renderedObjectCount = 0;

  for (const asset of renderAssets) {
    const payload = payloadsByAssetId.get(asset.id) ?? {};
    const result = createRenderableForAsset(asset, payload, renderState);
    if (result.diagnostic) {
      diagnostics.push(result.diagnostic);
    }
    if (!result.object) {
      continue;
    }
    setRenderMetadata(result.object, asset, result.format);
    if (isInspectionDiagnosticSource(asset.generation_config?.source)) {
      result.object.traverse(part => {
        part.renderOrder = 700;
        for (const material of Array.isArray(part.material) ? part.material : part.material ? [part.material] : []) {
          material.depthTest = false;
          material.depthWrite = false;
          material.transparent = true;
        }
      });
    }
    root.add(result.object);
    renderedObjectCount += 1;
    for (const objectId of asset.object_ids ?? []) {
      objectsByObjectId.set(objectId, result.object);
    }
  }

  addContactMarkers(root, state);
  const keysById = new Map((state.objects ?? []).map(o => [o.id, selectionKey(o)]));
  const structuralIds = new Set((state.objects ?? []).filter(o => String(selectionKey(o)).startsWith("element:")).map(o => o.id));
  const meshIds = new Set((state.objects ?? []).filter(o => String(o.kind).includes("analysis_mesh")).map(o => o.id));
  const surfaceKeys = new Set((state.objects ?? []).filter(o => structuralIds.has(o.id) &&
    !meshIds.has(o.id) && objectsByObjectId.has(o.id)).map(selectionKey));
  const objectsBySelectionKey = new Map();
  const lineMarks = [];
  for (const object of root.children) {
    for (const id of object.userData.objectIds ?? []) {
      const key = keysById.get(id) ?? id;
      if (!objectsBySelectionKey.has(key)) objectsBySelectionKey.set(key, new Set());
      objectsBySelectionKey.get(key).add(object);
    }
    const isStructure = (object.userData.objectIds ?? []).some(id => structuralIds.has(id));
    // One surface outline, not a cage around every underlying FE segment.
    const outlineStructure = isStructure && (object.userData.objectIds ?? []).some(id =>
      !meshIds.has(id) || !surfaceKeys.has(keysById.get(id)));
    // Selection never repaints: colour carries the results, input vs result and
    // the support roles, so the highlight is drawn around an object instead. A
    // surface gets the silhouette outline. A mark made only of lines - an arrow,
    // a load comb, a polyline - gets a box, because the outline pass traces
    // meshes only.
    const lineMark = LINE_MARK_FORMATS.has(object.userData.format);
    object.userData.outlineSurface = isStructure ? outlineStructure : !lineMark;
    if (lineMark && !isStructure) lineMarks.push(object);
  }
  // Unless the mark shares its selection with an outlined surface - a contact
  // marker with its support, a component's axis arrows with the component -
  // whose outline already shows it: boxes there would cage the surface's parts.
  for (const object of lineMarks) {
    const covered = (object.userData.objectIds ?? []).some(id =>
      [...(objectsBySelectionKey.get(keysById.get(id) ?? id) ?? [])].some(other => other.userData.outlineSurface));
    if (covered) continue;
    const outline = new THREE.BoxHelper(object.userData.pickVolume ?? object, SELECT_HIGHLIGHT);
    outline.material.depthTest = false;
    outline.renderOrder = 40;
    outline.visible = false;
    outline.raycast = () => {};
    object.userData.highlightOutline = outline;
    scene.add(outline);
  }

  // Fit to what was actually drawn, not to what the assets declare. Deformed
  // geometry is baked at its authored visual scale (x50) and rescaled here at
  // draw time, so the declared bounds describe an envelope fifty times larger
  // than the shape on screen - and the camera framed that envelope instead.
  const measuredBounds = renderedSceneBounds(root);
  const bounds = measuredBounds.bounds ?? declaredBounds;
  const renderableObjects = [...root.children];
  const deformationPreview = createVisualDeformationPreview(root);
  if (deformationPreview) root.add(deformationPreview);
  const referenceGrid = addReferenceHelpers(scene, bounds, state.referenceGridVisible !== false, theme.id);

  return {
    bounds,
    referenceGrid,
    depthBounds: measuredBounds.depthBounds ?? bounds,
    boundsState: { visibleObjectIds: state.visibleObjectIds, displayScale: getVisualDeformationDisplayScale(state), preview: false },
    deformationPreview,
    diagnostics,
    objectsByObjectId,
    keysById,
    objectsBySelectionKey,
    renderableObjects,
    renderedObjectCount,
    root,
    scene,
    supportStage: sceneStage(state)
  };
}

export function createThreeCanvasRenderer(canvas, options = {}) {
  const context = canvas.getContext?.("webgl2", {
    antialias: true,
    preserveDrawingBuffer: true
  });
  if (!context) {
    const error = new Error("This browser could not start WebGL2.");
    error.code = WEBGL2_UNAVAILABLE;
    throw error;
  }
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    canvas,
    context,
    preserveDrawingBuffer: true
  });
  const initialTheme = resolveViewportBackdrop(options.viewportBackdrop);
  renderer.setClearColor(options.backgroundColor ?? initialTheme.background, 1);
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio ?? 1, 2));
  renderer.localClippingEnabled = true;
  // Subtle procedural studio IBL gives pipes, bends, and support hardware crisp
  // metallic specular form without adding scene lights or external HDR assets.
  let studioEnvironmentTarget = null;
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    studioEnvironmentTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    pmrem.dispose();
  } catch {
    studioEnvironmentTarget = null;
  }
  const transparencyRenderer = new TransparencyRenderer(renderer);
  const deformationOverlay = createDeformationOverlay(canvas);
  const hudOverlay = createHudOverlay(canvas);

  const orthoCamera = createEngineeringCamera(1);
  const perspCamera = createPerspectiveEngineeringCamera(1);
  let camera = orthoCamera;
  let currentProjection = "ortho";
  let currentBackdropId = initialTheme.id;

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false;

  // Orientation gizmo. ViewHelper draws itself into a corner viewport on top of the
  // scene, so the main pass must not auto-clear underneath it.
  renderer.autoClear = false;
  let viewHelper = new ViewHelper(camera, canvas);
  viewHelper.setLabels("X", "Y", "Z");

  let currentGraph = null;
  let currentState = null;
  let currentMeasurementPoints = [];
  let currentStationPoint = null;
  let currentCandidateGhost = null;
  let highlightComposer = null;
  let highlightRenderPass = null;
  const outlinePasses = [];
  let deformationInteractionActive = false;
  let deformationLive3DActive = false;
  let redrawFrameId = null;
  const cameraDirection = new THREE.Vector3();
  // Rendering is on-demand, so nothing re-reads the canvas box between state
  // renders. Without this the drawing buffer keeps its old size after a window
  // or panel resize and the frame is stretched into the new box - geometry
  // reads as squashed and cut off.
  const syncCanvasSize = () => {
    const width = Math.max(1, Math.floor(canvas.clientWidth || canvas.width || 1));
    const height = Math.max(1, Math.floor(canvas.clientHeight || canvas.height || 1));
    const insets = options.viewportInsets?.() ?? {};
    const previousSize = camera.userData.viewportSize;
    const previousInsets = camera.userData.viewportInsets ?? {};
    const viewportChanged = previousSize?.width !== width || previousSize?.height !== height
      || ["left", "right", "top", "bottom"].some(side => (previousInsets[side] ?? 0) !== (insets[side] ?? 0));
    resizeCameraViewport(camera, width, height, insets);
    const size = renderer.getSize(new THREE.Vector2());
    if (size.x === width && size.y === height) {
      return viewportChanged;
    }
    renderer.setSize(width, height, false);
    highlightComposer?.setSize(width, height);
    return true;
  };
  const applyBackdropToGraph = (graph, backdropId) => {
    const theme = resolveViewportBackdrop(backdropId);
    currentBackdropId = theme.id;
    const bgHex = options.backgroundColor ?? theme.background;
    renderer.setClearColor(bgHex, 1);
    if (graph?.scene) {
      if (!graph.scene.background) graph.scene.background = new THREE.Color(bgHex);
      else graph.scene.background.setHex(bgHex);
      if (studioEnvironmentTarget?.texture) graph.scene.environment = studioEnvironmentTarget.texture;
      applyReferenceGridBackdrop(graph.referenceGrid, theme.id);
    }
    outlinePasses.forEach((pass) => {
      pass.edgeStrength = theme.outlineStrength;
    });
  };

  const applyProjectionMode = (mode) => {
    const targetMode = mode === "perspective" ? "perspective" : "ortho";
    if (targetMode === currentProjection) return false;
    const nextCamera = targetMode === "perspective" ? perspCamera : orthoCamera;
    syncCameraProjection(camera, nextCamera, controls.target);
    camera = nextCamera;
    currentProjection = targetMode;
    controls.object = camera;
    controls.update();
    viewHelper.dispose?.();
    viewHelper = new ViewHelper(camera, canvas);
    viewHelper.setLabels("X", "Y", "Z");
    if (highlightRenderPass) highlightRenderPass.camera = camera;
    outlinePasses.forEach((pass) => {
      pass.renderCamera = camera;
    });
    if (currentGraph) currentGraph.camera = camera;
    return true;
  };

  const drawFrame = (graph) => {
    // Camera updates can queue a redraw during a synchronous state render.
    // This frame already includes that update; do not draw it again next tick.
    if (redrawFrameId !== null) {
      cancelAnimationFrame(redrawFrameId);
      redrawFrameId = null;
    }
    if (studioEnvironmentTarget?.texture && graph.scene && !graph.scene.environment) {
      graph.scene.environment = studioEnvironmentTarget.texture;
    }
    // This is shared by mouse/keyboard orbit, the gizmo, resize and state draws.
    // A fit may frame a tiny selection, but depth must still include the scene.
    updateCameraDepthRange(camera, graph.depthBounds ?? graph.bounds);
    // Every zoom, fit, view change and resize redraws through here.
    scaleValueLabels(graph, camera.userData.viewportSize);
    const leaders = declutterValueLabels(graph, camera, camera.userData.viewportSize);
    renderer.clear();
    const surfaces = graph.renderableObjects.filter(object => object.visible && object.userData.outlineSurface);
    const selected = surfaces.filter(object => object.userData.selected && !object.userData.hovered);
    const hovered = surfaces.filter(object => object.userData.hovered);
    if (selected.length || hovered.length) {
      if (!highlightComposer) {
        highlightComposer = new EffectComposer(renderer);
        highlightRenderPass = new RenderPass(graph.scene, camera);
        highlightRenderPass.render = (_renderer, _writeBuffer, readBuffer) => {
          transparencyRenderer.render(highlightRenderPass.scene, camera, readBuffer);
        };
        highlightComposer.addPass(highlightRenderPass);
        const outlineStrength = resolveViewportBackdrop(currentBackdropId).outlineStrength;
        for (const color of [SELECT_HIGHLIGHT, HOVER_HIGHLIGHT]) {
          const pass = new OutlinePass(renderer.getSize(new THREE.Vector2()), graph.scene, camera);
          pass.visibleEdgeColor.setHex(color);
          pass.hiddenEdgeColor.setHex(color);
          // Additive edges disappear against the viewer's light background.
          pass.overlayMaterial.blending = THREE.NormalBlending;
          pass.overlayMaterial.premultipliedAlpha = true;
          // The outline is the whole selection cue now that nothing is
          // repainted; at strength 1 it was a pale glow beside a support.
          pass.edgeStrength = outlineStrength;
          outlinePasses.push(pass);
          highlightComposer.addPass(pass);
        }
        highlightComposer.addPass(new OutputPass());
      }
      highlightRenderPass.scene = graph.scene;
      highlightRenderPass.camera = camera;
      outlinePasses.forEach((pass, index) => {
        pass.renderScene = graph.scene;
        pass.renderCamera = camera;
        pass.selectedObjects = index === 0 ? selected : hovered;
        pass.enabled = pass.selectedObjects.length > 0;
      });
      highlightComposer.render();
    } else {
      transparencyRenderer.render(graph.scene, camera);
    }
    viewHelper.render(renderer);
    drawHudLeaderLines(hudOverlay, leaders, currentBackdropId);
    options.onViewChange?.();
    if (deformationInteractionActive && !deformationLive3DActive) drawDeformationOverlay(deformationOverlay, graph.deformationPreview, camera);
    canvas.dataset.cameraDirection = camera
      .getWorldDirection(cameraDirection)
      .toArray()
      .map((value) => value.toFixed(3))
      .join(",");
    canvas.dataset.cameraProjection = currentProjection;
    canvas.dataset.viewportBackdrop = currentBackdropId;
  };
  const redrawScene = () => {
    if (redrawFrameId !== null) return;
    redrawFrameId = requestAnimationFrame(() => {
      redrawFrameId = null;
      if (currentGraph) drawFrame(currentGraph);
    });
  };
  // ponytail: fixed 1/60s step instead of a real clock — the gizmo turn is a short
  // constant-rate slerp, so drift is invisible. Swap in THREE.Clock if it ever matters.
  const animateGizmo = () => {
    viewHelper.update(1 / 60);
    controls.update();
    if (currentGraph) drawFrame(currentGraph);
    if (viewHelper.animating) requestAnimationFrame(animateGizmo);
  };
  // Nothing is dropped while the camera moves. A detail LOD used to hide the
  // line/point formats here, which took supports, coupling lines and the whole
  // analysis mesh off screen on every drag - a beam model is those lines, so
  // orbiting emptied the viewport. Measured before removing it: the heaviest
  // bundle is 2224 draw calls / 139k triangles and the LOD spared 154 of them,
  // while the one scene it did thin (1.62M triangles) is a single InstancedMesh
  // costing one draw call. If orbit ever does judder, measure first and thin
  // the thing that is actually slow.
  //
  // That measurement now exists: `npm run perf -- <bundle>` drives this exact
  // loader and graph in a real browser and reports draw calls, draw calls per
  // object, triangles and frame and orbit times, per sub-point display mode.
  // Re-run it before touching anything here, and record the rate, not the total
  // - draw calls per object is what a larger model keeps paying, and it is the
  // number that says whether merging the pipe shells would be worth breaking
  // per-element picking and the deformation morph path to save them.
  controls.addEventListener("change", redrawScene);
  // Guarded: the node test environment has no ResizeObserver.
  const resizeObserver =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          if (!syncCanvasSize()) return;
          // setSize clears the drawing buffer. redrawScene defers to the next
          // animation frame, so the paint in between shows the cleared buffer -
          // a black flash on every step of a panel-edge drag. Draw in the same
          // callback, before that paint.
          if (currentGraph) drawFrame(currentGraph);
        });
  resizeObserver?.observe(canvas);
  for (const target of options.resizeTargets ?? []) resizeObserver?.observe(target);
  const graphCache = createSceneGraphCache(
    (state) => createThreeSceneGraph(state, options),
    disposeThreeSceneGraph,
    2
  );
  const cameraFitController = createCameraFitController(() => camera, controls);

  return {
    render(state) {
      if (state.cameraProjection && state.cameraProjection !== currentProjection) {
        applyProjectionMode(state.cameraProjection);
      }
      syncCanvasSize();

      const graph = graphCache.get(state, candidate => hasAllVisibleAssets(candidate, state));
      applyBackdropToGraph(graph, state.viewportBackdrop ?? currentBackdropId);
      applySupportStage(graph, sceneStage(state));
      applyVisualDeformationScale(graph.root, state, { previewOnly: deformationInteractionActive && !deformationLive3DActive });
      updateSceneGraphVisibility(graph, state);
      if (deformationInteractionActive && !deformationLive3DActive) setDeformationPreviewMode(graph, true);
      updateSceneGraphBounds(graph, state);
      applySectionBoxClipping(graph, state.sectionBox);
      applyValueLabelVisibility(graph, state.valueLabelsVisible !== false);
      applyFocusSelection(graph, state.focusSelection ? relatedSelectionIds(state, state.selectedObjectIds ?? []) : []);
      cameraFitController.apply(state, graph.bounds, graph.depthBounds, graph);
      controls.update();
      graph.camera = camera;
      applySelectionHighlight(graph, state.selectedObjectIds ?? []);
      updateMeasurementSceneGroup(graph, currentMeasurementPoints);
      updateStationMarkerGroup(graph, currentStationPoint);
      updateCandidateGhostGroup(graph, currentCandidateGhost, getVisualDeformationDisplayScale(state));
      drawFrame(graph);
      currentGraph = graph;
      currentState = state;

      canvas.dataset.renderer = "three";
      canvas.dataset.renderedObjects = String(graph.renderedObjectCount);
      canvas.dataset.renderDiagnostics = String(graph.diagnostics.length);
      return graph;
    },
    redraw() {
      redrawScene();
    },
    // Cut view while a handle is dragged: clipping, outline and whole-object
    // culling by visibility flags alone. The commit on release recomputes the
    // culling through state.
    previewSectionBox(sectionBox) {
      if (!currentGraph) return;
      if (currentState) previewSectionBoxVisibility(currentGraph, currentState, sectionBox);
      applySectionBoxClipping(currentGraph, sectionBox);
      redrawScene();
    },
    setDeformationInteraction(active) {
      if (deformationInteractionActive === active) return false;
      if (active) {
        if (canLive3DMorph(currentGraph)) {
          deformationInteractionActive = true;
          deformationLive3DActive = true;
          return true;
        }
        if (!canSetDeformationPreview(currentGraph, true)) return false;
        deformationInteractionActive = true;
        deformationLive3DActive = false;
        if (currentGraph) setDeformationPreviewMode(currentGraph, true);
        if (deformationOverlay.canvas) deformationOverlay.canvas.hidden = false;
        drawFrame(currentGraph);
        return true;
      }
      const wasLive3D = deformationLive3DActive;
      deformationInteractionActive = false;
      deformationLive3DActive = false;
      if (!wasLive3D) {
        if (currentGraph) setDeformationPreviewMode(currentGraph, false);
        if (deformationOverlay.canvas) deformationOverlay.canvas.hidden = true;
        deformationOverlay.context?.clearRect(0, 0, deformationOverlay.canvas.width, deformationOverlay.canvas.height);
      }
      return true;
    },
    renderDeformation(state) {
      if (!deformationInteractionActive || !currentGraph) return false;
      if (deformationLive3DActive) {
        applyVisualDeformationScale(currentGraph.root, state);
        if (currentCandidateGhost) {
          updateCandidateGhostGroup(currentGraph, currentCandidateGhost, getVisualDeformationDisplayScale(state));
        }
        updateSceneGraphBounds(currentGraph, state);
        updateCameraDepthRange(camera, currentGraph.depthBounds);
        drawFrame(currentGraph);
        return true;
      }
      if (!currentGraph.deformationPreview) return false;
      applyVisualDeformationScale(currentGraph.root, state, { previewOnly: true });
      updateSceneGraphBounds(currentGraph, state);
      updateCameraDepthRange(camera, currentGraph.depthBounds);
      drawDeformationOverlay(deformationOverlay, currentGraph.deformationPreview, camera);
      return true;
    },
    handleGizmoClick(event) {
      viewHelper.center.copy(controls.target);
      if (!viewHelper.handleClick(event)) return false;
      requestAnimationFrame(animateGizmo);
      return true;
    },
    resetView() {
      if (!currentGraph) return;
      syncCanvasSize();
      fitCameraToBounds(camera, currentGraph.bounds, controls);
      drawFrame(currentGraph);
    },
    fitRecordedEnvelope(bounds) {
      syncCanvasSize();
      fitCameraToBounds(camera, bounds, controls);
      if (currentGraph) drawFrame(currentGraph);
    },
    projectPoint(point) {
      if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)) return null;
      const p = new THREE.Vector3(...point).project(camera);
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2, visible: Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && Math.abs(p.z) <= 1 };
    },
    cameraSnapshot() {
      return { position: camera.position.toArray(), target: controls.target.toArray(), up: camera.up.toArray(),
        zoom: camera.zoom, left: camera.left, right: camera.right, top: camera.top, bottom: camera.bottom };
    },
    supportReactionGlyphs() {
      return (currentGraph?.root.children ?? []).filter(o => o.visible && o.userData.supportReaction)
        .map(object => {
          const record = { ...object.userData.supportReaction, meshes: [] };
          object.traverse(part => { if (part.isMesh && part.visible) record.meshes.push(part.name); });
          return record;
        });
    },
    resultBodyColours() {
      return (currentGraph?.root.children ?? []).filter(o => o.visible && o.userData.assetId?.startsWith('geometry:element:'))
        .map(object => {
          const materials = [];
          object.traverse(part => {
            if (!part.isMesh || !part.visible) return;
            for (const material of Array.isArray(part.material) ? part.material : [part.material]) {
              if (material?.color) materials.push({ color: `#${material.color.getHexString()}`, opacity: material.opacity });
            }
          });
          return { object_ids: object.userData.objectIds, materials };
        });
    },
    setProjection(mode) {
      if (!applyProjectionMode(mode)) return;
      syncCanvasSize();
      if (currentGraph) drawFrame(currentGraph);
    },
    setBackdrop(backdropId) {
      if (currentGraph) {
        applyBackdropToGraph(currentGraph, backdropId);
        drawFrame(currentGraph);
      } else {
        applyBackdropToGraph(null, backdropId);
      }
    },
    setMeasurementPoints(points = []) {
      currentMeasurementPoints = Array.isArray(points) ? points : [];
      if (currentGraph) {
        updateMeasurementSceneGroup(currentGraph, currentMeasurementPoints);
        drawFrame(currentGraph);
      }
    },
    setStationMarker(point3d = null) {
      currentStationPoint = point3d;
      if (currentGraph) {
        updateStationMarkerGroup(currentGraph, currentStationPoint);
        drawFrame(currentGraph);
      }
    },
    setCandidateGhost(geometryA = null) {
      currentCandidateGhost = geometryA;
      if (currentGraph) {
        const scale = currentState ? getVisualDeformationDisplayScale(currentState) : 0;
        updateCandidateGhostGroup(currentGraph, currentCandidateGhost, scale);
        drawFrame(currentGraph);
      }
    },
    setStandardView(viewId) {
      if (!currentGraph) return;
      syncCanvasSize();
      setCameraToStandardView(camera, currentGraph.bounds, controls, viewId);
      drawFrame(currentGraph);
    },
    zoomBy(factor) {
      if (!zoomCameraBy(camera, factor, controls.target)) return;
      controls.update();
      if (currentGraph) drawFrame(currentGraph);
    },
    orbitBy(deltaAzimuth, deltaPolar) {
      if (!orbitCameraBy(camera, controls.target, deltaAzimuth, deltaPolar)) return;
      controls.update();
      if (currentGraph) drawFrame(currentGraph);
    },
    dispose() {
      if (redrawFrameId !== null) {
        cancelAnimationFrame(redrawFrameId);
        redrawFrameId = null;
      }
      resizeObserver?.disconnect();
      graphCache.clear();
      currentGraph = null;
      currentState = null;
      controls.dispose();
      viewHelper.dispose?.();
      for (const pass of outlinePasses) pass.dispose?.();
      outlinePasses.length = 0;
      highlightComposer?.dispose?.();
      highlightComposer = null;
      highlightRenderPass = null;
      transparencyRenderer.dispose?.();
      studioEnvironmentTarget?.dispose?.();
      studioEnvironmentTarget = null;
      deformationOverlay.canvas?.remove?.();
      hudOverlay.canvas?.remove?.();
      renderer.dispose();
    }
  };
}
