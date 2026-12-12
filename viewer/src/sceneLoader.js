import { loadOptionalReview } from "./reviewLoader.js";
import { colorChannelOf, sceneStage, visibilityPresetForStage } from "./workflowState.js";
import { createColoringState, getActiveField } from "./coloring.js";
import { contactColoringActive } from "./resultReview.js";
import { selectedInterfaceMappingIds } from "./interfaceMappings.js";
import { SCENE_LIMITS, SceneBudgetError, readBoundedBytes, readBoundedJson, validateJsonBudget, validateSceneBudget } from "./sceneBudget.js";
import { unpackGeometryArrays } from "./geometryTransfer.js";
import { hydrateAssetsAndPayloads, loadBinaryBufferViews } from "./binaryBuffers.js";

let parser;
let nextId = 0;
const pending = new Map();
function parseJson(bytes, remaining) {
  if (typeof Worker === "undefined") {
    const budget = { values: SCENE_LIMITS.values - remaining };
    const value = validateJsonBudget(JSON.parse(new TextDecoder().decode(bytes)), budget);
    return { value, values: budget.values - (SCENE_LIMITS.values - remaining) };
  }
  parser ??= new Worker(new URL("./sceneBudgetWorker.js", import.meta.url), { type: "module" });
  parser.onmessage = ({ data }) => {
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    if (data.error) entry.reject(new SceneBudgetError(data.error));
    else {
      try { entry.resolve({ value: unpackGeometryArrays(data), values: data.values }); }
      catch (error) { entry.reject(error); }
    }
  };
  parser.onerror = () => {
    for (const entry of pending.values()) entry.reject(new SceneBudgetError("JSON worker failed."));
    pending.clear(); parser.terminate(); parser = null;
  };
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    parser.postMessage({ id, bytes, remaining }, [bytes.buffer]);
  });
}

// Only reached now when a review was asked for, when a folder holds a single
// bundle, or when the viewer is embedded: a multi-bundle landing page shows the
// gallery instead of guessing which review the reader wanted.
export function resolveBundleId(requestedBundle, availableBundles = []) {
  return requestedBundle || availableBundles[0] || ".";
}

// A malformed findings block costs the reader the story, not the scene. The
// per-shoe stage and result-state records are what the contact panel and the
// stage navigator are built from, so anything without them is dropped rather
// than rendered as a half-truth.
function normalizeContactFindings(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.runs)) {
    return null;
  }
  const runs = raw.runs
    .filter((run) => run && typeof run === "object" && Array.isArray(run.stages) && Array.isArray(run.shoes))
    .map((run) => ({
      ...run,
      stages: run.stages.filter((stage) => stage && typeof stage.result_state_id === "string"),
      shoes: run.shoes.filter((shoe) => shoe && typeof shoe.support_id === "string"),
      findings: Array.isArray(run.findings) ? run.findings : []
    }))
    .filter((run) => run.stages.length > 0);
  if (runs.length === 0) {
    return null;
  }
  const primary =
    runs.find((run) => run.run_id === raw.primary_run_id) ??
    runs.reduce((best, run) => (run.stages.length > best.stages.length ? run : best), runs[0]);
  return { ...raw, runs, primary };
}

export async function loadSceneBundleFromUrl(baseUrl = ".", fetcher = globalThis.fetch) {
  const normalized = String(baseUrl).replace(/\/+$/, "");
  const budget = { bytes: 0 };
  let parsing = Promise.resolve();
  const parseDocument = (bytes) => {
    parsing = parsing.then(() => parseJson(bytes, SCENE_LIMITS.values - (budget.values ?? 0))).then(({ value, values }) => {
      budget.values = (budget.values ?? 0) + values;
      return value;
    });
    return parsing;
  };
  const readJson = async (relativePath) => {
    const url = `${normalized}/${relativePath}`;
    const response = await fetcher(url);
    if (!response.ok) {
      throw new Error(`Failed to load ${relativePath}: ${response.status} ${response.statusText}`);
    }
    const contentType = response.headers?.get?.("content-type") ?? "";
    if (contentType.toLowerCase().includes("text/html")) {
      throw new Error(
        `Expected JSON from ${url}, but received ${contentType.split(";")[0]}. ` +
          "The bundle URL points to a different application or server."
      );
    }
    return readBoundedJson(response, budget, parseDocument);
  };
  const readBytes = async (relativePath) => {
    const url = `${normalized}/${relativePath}`;
    const response = await fetcher(url);
    if (!response.ok) {
      throw new Error(`Failed to load ${relativePath}: ${response.status} ${response.statusText}`);
    }
    return readBoundedBytes(response, budget);
  };
  const scene = await readJson("scene.json");
  const objects = Array.isArray(scene.objects) ? scene.objects : await readJson("metadata/objects.json");
  const objectMap = await readJson("metadata/object_map.json");
  const overlays = Array.isArray(scene.overlays) ? scene.overlays : await readJson("metadata/overlays.json");
  const geometryAssets = Array.isArray(scene.geometry_assets)
    ? scene.geometry_assets
    : await readJson("geometry/geometry_assets.json");
  const bufferViews = await loadBinaryBufferViews(scene, readBytes, budget);
  if (bufferViews.size > 0) {
    hydrateAssetsAndPayloads(scene.geometry_assets ?? geometryAssets, [], bufferViews);
    if (geometryAssets !== scene.geometry_assets) {
      hydrateAssetsAndPayloads(geometryAssets, [], bufferViews);
    }
  }
  validateSceneBudget({ scene, objects, geometryAssets }, []);
  const { payloads: geometryPayloads, fetchedExternal } = await readGeometryPayloads(scene.geometry_assets ?? geometryAssets, readJson);
  if (fetchedExternal && bufferViews.size > 0) {
    hydrateAssetsAndPayloads([], geometryPayloads, bufferViews);
  }
  if (fetchedExternal) {
    validateSceneBudget({ scene, objects, geometryAssets, geometryPayloads }, []);
  }

  const reviewResult = await loadOptionalReview(normalized, async (url) => {
    const response = await fetcher(url);
    if (!response.ok) return response;
    const value = await readBoundedJson(response, budget, parseDocument);
    return { ok: true, status: response.status, json: async () => value };
  });

  return {
    scene,
    objects,
    objectMap,
    overlays,
    geometryAssets,
    geometryPayloads,
    review: reviewResult.review,
    reviewDiagnostics: reviewResult.diagnostics,
    legacyReview: reviewResult.legacy
  };
}

async function readGeometryPayloads(assets, readJson) {
  const payloads = assets.map(manifestGeometryPayload);
  const requested = assets.map((asset, index) => ({ asset, index })).filter(({ asset }, index) => !payloads[index] && asset.uri);
  // Browser request queues are finite; complete each batch before scheduling another.
  for (let offset = 0; offset < requested.length; offset += 16) {
    const batch = requested.slice(offset, offset + 16);
    const loaded = await Promise.all(batch.map(({ asset }) => readJson(asset.uri)));
    batch.forEach(({ index }, batchIndex) => { payloads[index] = loaded[batchIndex]; });
  }
  return { payloads: payloads.filter(Boolean), fetchedExternal: requested.length > 0 };
}

function manifestGeometryPayload(asset) {
  if (!asset.format || !asset.generation_config || asset.format === "tuyau_subpoint_glyphs") return null;
  return {
    asset_id: asset.id,
    format: asset.format,
    bounds: asset.bounds,
    object_ids: asset.object_ids,
    generation_config: asset.generation_config,
    ...(asset.hash ? { hash: asset.hash } : {})
  };
}

export function createViewerState(bundle) {
  validateSceneBudget(bundle, []);
  const scene = bundle.scene;
  const sourceObjects = scene.objects?.length ? scene.objects : bundle.objects ?? [];
  const insulatedRefs = new Set(sourceObjects
    .filter((obj) => Number(obj.physical?.insulation_thickness_m) > 0)
    .map((obj) => obj.entity_ref));
  // Older bundles contain coincident bare/wind skins and clearance shells.
  // Only assigned physical insulation is a display surface.
  const objects = sourceObjects.filter((obj) => {
    if (obj.kind === "physical_envelope") return obj.metadata?.envelope_type === "insulation";
    if (obj.kind !== "deformed_envelope") return true;
    return insulatedRefs.has(obj.metadata?.entity_ref);
  });
  const geometryAssets = scene.geometry_assets?.length ? scene.geometry_assets : bundle.geometryAssets ?? [];
  const geometryAssetByObjectId = {};
  for (const asset of geometryAssets) {
    for (const objectId of asset.object_ids ?? []) {
      if (!(objectId in geometryAssetByObjectId)) {
        geometryAssetByObjectId[objectId] = asset;
      }
    }
  }
  const overlays = (scene.overlays?.length ? scene.overlays : bundle.overlays ?? [])
    .filter((overlay) => overlay.kind !== "physical_envelope" ||
      overlay.object_ids?.some((id) => objects.some((obj) => obj.id === id)));
  const objectLayerIds = Object.fromEntries(objects.map((obj) => [obj.id, layerIdsForObject(obj)]));
  const sceneLayers = (Array.isArray(scene.layers) ? scene.layers : []).filter((layer) =>
    !["physical_envelope:bare_pipe", "physical_envelope:wind", "physical_envelope:clearance", "overlay:physical_envelope"].includes(layer.id));
  const layers = buildLayerRegistry(objects, overlays, objectLayerIds, sceneLayers);
  const resultStates = overlays.filter((overlay) => overlay.kind === "result_state");
  const geometryStates = overlays.filter((overlay) => overlay.kind === "geometry_state");
  const activeResultState = resultStates[0] ?? null;
  const initialLoadCase = activeResultState?.data?.load_case ?? geometryStates[0]?.data?.load_case ?? overlays.find((overlay) => overlay.kind === "load_case")?.data?.load_case ?? null;
  const activeGeometryState =
    geometryStates.find(
      (overlay) =>
        overlay.data?.purpose === "engineering" &&
        (!initialLoadCase || overlay.data?.load_case === initialLoadCase)
    ) ??
    geometryStates.find((overlay) => !initialLoadCase || overlay.data?.load_case === initialLoadCase) ??
    geometryStates[0] ??
    null;

  const state = {
    sceneId: scene.scene_id,
    process: scene.process ?? null,
    // The study says what its review is for; the viewer no longer infers it.
    reviewFocus: scene.review_focus ?? null,
    // What the contact run did, derived in Python. Null for a scene with no
    // contact history, so a review of a model that merely rests on a shoe is
    // not handed an empty story.
    contactFindings: normalizeContactFindings(scene.contact_findings),
    objects,
    objectMap: bundle.objectMap ?? {},
    geometryAssets,
    geometryAssetByObjectId,
    geometryPayloads: bundle.geometryPayloads ?? [],
    overlays,
    issues: scene.issues ?? [],
    review: bundle.review ?? null,
    reviewDiagnostics: bundle.reviewDiagnostics ?? [],
    legacyReview: bundle.legacyReview ?? false,
    views: scene.views ?? [],
    diagnostics: [...(scene.diagnostics ?? []), ...validateScene(objects, geometryAssets, overlays)],
    layers,
    objectLayerIds,
    bounds: mergeBounds(geometryAssets.map((asset) => asset.bounds)),
    camera: { mode: "orbit", target: [0, 0, 0], distance: 1 },
    selectedObjectIds: [],
    hiddenObjectIds: [],
    isolatedObjectIds: [],
    activeIssueId: null,
    activeOverlayIds: [],
    // Which stage the scene is being read in. A bundle opens as a review; the
    // studio and the source-view pane move it, and the embedded canvas is set
    // from the query string at load.
    stage: "review",
    resultStates,
    geometryStates,
    resultFields: Array.isArray(scene.result_fields) ? scene.result_fields : [],
    activeLoadCase: initialLoadCase,
    activeResultStateId: activeResultState?.data?.id ?? activeResultState?.id ?? null,
    activeGeometryStateId: activeGeometryState?.data?.id ?? activeGeometryState?.id ?? null,
    resultThreshold: null,
    resultVectorScales: { displacement: 1, reaction: 1, moment: 1 },
    utilizationThreshold: null,
    visualDeformationScale: Number(activeGeometryState?.data?.visual_scale ?? activeGeometryState?.data?.displacement_scale ?? 1),
    modelColorBy: "default",
    viewportBackdrop: "light",
    cameraProjection: "ortho",
    continuousPipeContours: true,
    maxMinCalloutsVisible: false,
    visibleOverlayIds: overlays.filter((overlay) => overlay.visible !== false).map((overlay) => overlay.id),
    visibleObjectIds: []
  };
  // The colouring channel is explicit state: a solved scene opens on its
  // results, a model with none on its own properties.
  const withChannel = { ...state, colorChannel: colorChannelOf(state) };
  return applyResultFieldPreset({
    ...withChannel,
    coloring: createColoringState(withChannel),
    visibleObjectIds: getVisibleObjectIds(withChannel)
  });
}

// Interface markers - a CAD part's ports, its local axes, the coupling lines to
// its pipes - say how a model is wired. In a result view they are coloured
// dots and arrows on the very part being read, in hues the legend does not hold.
const INTERFACE_MARKER_LAYERS = Object.freeze(["mixed_ports", "mixed_couplings", "local_coordinate_axes"]);

// While a result field colours the scene, only that field's own result objects
// are drawn - its arrows and its field bodies - and interface markers step back.
// Reaction arrows in a stress view, or a volume run's displacement solid stacked
// on its stress solid, are a second quantity on screen in colours the legend
// does not explain. A preset, not a rule - applied when the field is chosen, so
// the layer toggles still bring any of them back. Back on the model channel they
// return to what the bundle declared. Build has its own preset; a legacy scene
// with no field catalogue and a derived envelope, which no overlay owns, are
// left alone.
export function applyResultFieldPreset(state) {
  if (sceneStage(state) === "build" || (state.resultFields ?? []).length === 0) return state;
  const results = colorChannelOf(state) === "results";
  const activeOverlayId = results ? getActiveField(state)?.overlay_id : null;
  if (results && !activeOverlayId) return state;
  const objectsById = new Map((state.objects ?? []).map((object) => [object.id, object]));
  const own = new Set();
  const others = new Set();
  for (const overlay of state.overlays ?? []) {
    if (overlay.kind !== "solver_result") continue;
    for (const objectId of overlay.object_ids ?? []) {
      const object = objectsById.get(objectId);
      if (!/_(vector|field)$/.test(String(object?.kind ?? ""))) continue;
      for (const layerId of state.objectLayerIds?.[objectId] ?? object.layer_ids ?? []) {
        (overlay.id === activeOverlayId ? own : others).add(layerId);
      }
    }
  }
  for (const layerId of INTERFACE_MARKER_LAYERS) others.add(layerId);
  const visibility = Object.create(null);
  for (const layerId of new Set([...own, ...others])) {
    const layer = state.layers?.[layerId];
    if (!layer) continue;
    const supportReaction = state.supportReactionPresentation &&
      ['result:reaction_force', 'result:reaction_moment'].includes(layerId);
    const visible = supportReaction || (layer.defaultVisible !== false && (!results || own.has(layerId)));
    if (layer.visible !== visible) visibility[layerId] = visible;
  }
  return Object.keys(visibility).length ? setLayerVisibilities(state, visibility) : state;
}

export function setLayerVisibility(state, layerId, visible) {
  return setLayerVisibilities(state, { [layerId]: visible });
}

// Stage presets and resets change many layers together. Resolve overlay ownership
// and object visibility only after the final layer flags have been applied.
export function setLayerVisibilities(state, visibility) {
  const layers = { ...state.layers, ...Object.fromEntries(Object.entries(visibility).map(([layerId, visible]) =>
    [layerId, { ...state.layers[layerId], visible }])) };
  const overlayVisibility = new Map();
  for (const [layerId, visible] of Object.entries(visibility)) {
    const layer = state.layers[layerId];
    if (layer?.source === "overlay") overlayVisibility.set(layer.overlayKind, visible);
  }
  let overlays = state.overlays;
  if (overlayVisibility.size) {
    overlays = state.overlays.map((overlay) =>
      overlayVisibility.has(overlay.kind) ? { ...overlay, visible: overlayVisibility.get(overlay.kind) } : overlay
    );
  }
  const next = {
    ...state,
    layers,
    overlays,
    visibleOverlayIds: overlays.filter((overlay) => overlay.visible !== false).map((overlay) => overlay.id)
  };
  return { ...next, visibleObjectIds: getVisibleObjectIds(next) };
}

export function getVisibleObjectIds(state) {
  const hidden = new Set(state.hiddenObjectIds ?? []);
  const isolated = new Set(state.isolatedObjectIds ?? []);
  const mappingIds = sceneStage(state) === "build" && state.interfaceMappingsVisible !== false
    ? selectedInterfaceMappingIds(state) : new Set();
  const hiddenOverlayObjectIds = overlayHiddenObjectIds(state);
  // Same question the colouring asks: is a review governing the scene? Build
  // inspects the built model, so its authored vectors stay drawn.
  const contactReview = sceneStage(state) !== "build" && contactColoringActive(state);
  return state.objects
    .filter((obj) => obj.kind !== "interface_mapping" || mappingIds.has(obj.id))
    .filter((obj) => !state.activeLoadCase || !obj.metadata?.load_case || obj.metadata.load_case === state.activeLoadCase)
    .filter((obj) => !state.activeResultStateId || !obj.metadata?.result_state_id || obj.metadata.result_state_id === state.activeResultStateId)
    .filter((obj) => !state.activeGeometryStateId || !obj.metadata?.geometry_state_id || obj.metadata.geometry_state_id === state.activeGeometryStateId)
    .filter((obj) => !contactReview || !["applied_load", "displacement_vector", "reaction_vector"].includes(obj.kind))
    .filter((obj) => objectLayersVisible(state, obj))
    .filter((obj) => !hidden.has(obj.id))
    .filter((obj) => !hiddenOverlayObjectIds.has(obj.id))
    .filter((obj) => isolated.size === 0 || isolated.has(obj.id))
    .filter((obj) => objectIntersectsSectionBox(state, obj.id))
    .map((obj) => obj.id);
}

export function mergeBounds(boundsList) {
  const valid = boundsList.filter((bounds) => Array.isArray(bounds) && bounds.length === 6);
  if (valid.length === 0) {
    return [0, 0, 0, 0, 0, 0];
  }
  const mins = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const maxs = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const bounds of valid) {
    for (let i = 0; i < 3; i += 1) {
      mins[i] = Math.min(mins[i], bounds[i]);
      maxs[i] = Math.max(maxs[i], bounds[i + 3]);
    }
  }
  return [...mins, ...maxs];
}

function overlayHiddenObjectIds(state) {
  const ids = new Set();
  const objectsById = new Map();
  for (const object of state.objects) {
    if (!objectsById.has(object.id)) objectsById.set(object.id, object);
  }
  const overlayOwnedKinds = new Set([
    "physical_envelope",
    "clash_marker",
    "rule_marker",
    "route_candidate",
    "displacement_vector",
    "reaction_vector"
  ]);
  for (const overlay of state.overlays ?? []) {
    if (overlay.visible !== false) {
      continue;
    }
    for (const objectId of overlay.object_ids ?? []) {
      const obj = objectsById.get(objectId);
      if (obj && overlayOwnedKinds.has(obj.kind)) {
        ids.add(objectId);
      }
    }
  }
  return ids;
}

function buildLayerRegistry(objects, overlays, objectLayerIds, sceneLayers = []) {
  const declared = new Map(sceneLayers.map((layer) => [layer.id, layer]));
  const layers = {};
  const decorate = (id) => {
    const spec = declared.get(id);
    return spec ? { category: spec.category, label: spec.label || labelForLayer(id), meshIdentity: spec.mesh_identity } : {};
  };
  // The scene says what it wants shown on arrival. This used to be read only for
  // layers that draw nothing, so every layer that actually draws something came
  // up visible whatever the bundle declared.
  const declaredVisible = (id) => declared.get(id)?.default_visible !== false;

  for (const obj of objects) {
    for (const id of objectLayerIds[obj.id] ?? [obj.kind || "object"]) {
      layers[id] ??= {
        id,
        label: labelForLayer(id),
        defaultVisible: declaredVisible(id),
        visible: declaredVisible(id),
        count: 0,
        source: "object",
        objectIds: [],
        ...decorate(id)
      };
      layers[id].count += 1;
      layers[id].objectIds.push(obj.id);
    }
  }
  for (const overlay of overlays) {
    const id = `overlay:${overlay.kind || "overlay"}`;
    layers[id] ??= {
      id,
      label: labelForLayer(id),
      defaultVisible: overlay.visible !== false && declaredVisible(id),
      visible: overlay.visible !== false && declaredVisible(id),
      count: 0,
      source: "overlay",
      overlayKind: overlay.kind || "overlay",
      overlayIds: [],
      ...decorate(id)
    };
    layers[id].count += 1;
    layers[id].overlayIds.push(overlay.id);
    if (overlay.visible === false) {
      layers[id].visible = false;
    }
  }
  // Layers the scene declares but no object or overlay populates - the mesh
  // identity badge is one, since it describes the mesh rather than drawing it.
  for (const spec of sceneLayers) {
    layers[spec.id] ??= {
      id: spec.id,
      label: spec.label || labelForLayer(spec.id),
      defaultVisible: spec.default_visible !== false,
      visible: spec.default_visible !== false,
      count: 0,
      source: "scene",
      category: spec.category,
      meshIdentity: spec.mesh_identity
    };
  }
  return layers;
}

function layerIdsForObject(obj) {
  return Array.isArray(obj.layer_ids) && obj.layer_ids.length > 0 ? [...obj.layer_ids] : [obj.kind || "object"];
}

function objectLayersVisible(state, obj) {
  const layerIds = state.objectLayerIds?.[obj.id] ?? layerIdsForObject(obj);
  return layerIds.every((layerId) => state.layers?.[layerId]?.visible !== false);
}

function objectIntersectsSectionBox(state, objectId) {
  if (!state.sectionBox) {
    return true;
  }
  const asset =
    state.geometryAssetByObjectId?.[objectId] ??
    state.geometryAssets.find((candidate) => (candidate.object_ids ?? []).includes(objectId));
  if (!asset?.bounds || asset.bounds.length !== 6) {
    return true;
  }
  const bounds = asset.bounds;
  const min = state.sectionBox.min;
  const max = state.sectionBox.max;
  return (
    bounds[3] >= min[0] &&
    bounds[0] <= max[0] &&
    bounds[4] >= min[1] &&
    bounds[1] <= max[1] &&
    bounds[5] >= min[2] &&
    bounds[2] <= max[2]
  );
}

function validateScene(objects, geometryAssets, overlays) {
  const diagnostics = [];
  const assetIds = new Set(geometryAssets.map((asset) => asset.id));
  const objectIds = new Set(objects.map((obj) => obj.id));
  for (const obj of objects) {
    if (obj.geometry_asset_id && !assetIds.has(obj.geometry_asset_id)) {
      diagnostics.push({
        code: "viewer.missing_geometry_asset",
        severity: "warning",
        message: `Object ${obj.id} references missing geometry asset ${obj.geometry_asset_id}.`,
        object_id: obj.id,
        asset_id: obj.geometry_asset_id
      });
    }
  }
  for (const overlay of overlays) {
    for (const objectId of overlay.object_ids ?? []) {
      if (!objectIds.has(objectId)) {
        diagnostics.push({
          code: "viewer.overlay_missing_object",
          severity: "warning",
          message: `Overlay ${overlay.id} references missing object ${objectId}.`,
          overlay_id: overlay.id,
          object_id: objectId
        });
      }
    }
  }
  return diagnostics;
}

function labelForLayer(key) {
  return key
    .replace(/^overlay:/, "overlay:")
    .split(/[:_-]+/)
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

// Four categories, each a rule rather than a bucket: what was authored, what
// was solved, what came back, what comments on it. The scene states these
// directly (SceneLayer.category); the prefix rules below are only a fallback
// for bundles written before the contract carried them.
const CATEGORY_ORDER = [
  { id: "design", label: "Design" },
  { id: "analysis_mesh", label: "FE mesh" },
  { id: "results", label: "Results" },
  { id: "annotations", label: "Annotations" }
];

const LEGACY_CATEGORY_REMAP = {
  geometry: "design",
  envelopes: "design",
  analysis_mesh: "analysis_mesh",
  results: "results",
  overlays: "annotations",
  other: "annotations"
};

export function legacyCategoryForLayerId(layerId) {
  const id = String(layerId);
  if (id === "overlay:physical_envelope") return "envelopes";
  if (id === "overlay:solver_result") return "results";
  if (id.startsWith("overlay:")) return "overlays";
  if (id.startsWith("analysis_mesh:")) return "analysis_mesh";
  if (id.startsWith("result:") || id.startsWith("solver_result:") || id.startsWith("deformed:")) return "results";
  if (id.startsWith("physical_envelope:")) return "envelopes";
  if (!id.includes(":")) return "geometry";
  return "other";
}

export function categoryForLayerId(layerId, declaredCategory = null) {
  if (declaredCategory && CATEGORY_ORDER.some((category) => category.id === declaredCategory)) {
    return declaredCategory;
  }
  return LEGACY_CATEGORY_REMAP[legacyCategoryForLayerId(layerId)] ?? "annotations";
}

export function categorizeLayers(layers) {
  const byCategory = new Map(CATEGORY_ORDER.map((category) => [category.id, []]));
  for (const layer of Object.values(layers ?? {})) {
    byCategory.get(categoryForLayerId(layer.id, layer.category)).push(layer);
  }
  const result = [];
  for (const category of CATEGORY_ORDER) {
    const members = byCategory.get(category.id);
    if (members.length === 0) continue;
    // Metadata-only layers describe content rather than gating it (the mesh
    // identity badge is one). They must stay out of the tree and out of the
    // master toggle, or they show up as a phantom leaf that toggles nothing.
    const gates = members.filter((layer) => !isMetadataLayer(layer));
    const metadata = members.filter(isMetadataLayer);
    if (gates.length === 0 && metadata.length === 0) continue;
    const leaves = [];
    const groupLeaves = [];
    for (const layer of gates) {
      const entry = { layerId: layer.id, label: layer.label || leafLabel(layer.id), count: layer.count };
      if (/:group:[^:]+$/.test(layer.id)) {
        groupLeaves.push(entry);
      } else {
        leaves.push(entry);
      }
    }
    result.push({
      id: category.id,
      label: category.label,
      layerIds: gates.map((layer) => layer.id),
      leaves,
      groups: groupLeaves.length > 0 ? [{ label: "Groups", leaves: groupLeaves }] : [],
      meshIdentity: metadata.map((layer) => layer.meshIdentity).find(Boolean) ?? null
    });
  }
  return result;
}

function isMetadataLayer(layer) {
  return layer.source === "scene" && !layer.count;
}

export function applyStageVisibilityPreset(state, stageId) {
  const preset = visibilityPresetForStage(stageId);
  if (!preset) return state;
  const visibility = Object.create(null);
  for (const category of categorizeLayers(state.layers)) {
    if (!(category.id in preset)) continue;
    const visible = preset[category.id];
    for (const layerId of category.layerIds) {
      visibility[layerId] = visible && state.layers[layerId]?.defaultVisible !== false;
    }
  }
  return setLayerVisibilities(state, visibility);
}

// Code_Aster names its mesh groups by kind: SEC_ a section, MAT_ a material,
// G_ an element group, GN_ a node group. Spelling the prefix out is most of
// what turns one of these ids into a name.
const GROUP_KIND_LABELS = Object.freeze({
  G: "Elements",
  GN: "Nodes",
  MAT: "Material",
  SEC: "Section"
});

// Layer ids arrive as solver identifiers - "AllSupports", "SEC_IBeamSec",
// "GN_N0" - and used to reach the tree as "Allsupports", "Sec ibeamsec" and
// "Gn n0": an id with its capitals filed off rather than a label. Split on the
// separators the solver actually uses, camel-case boundaries included.
//
// tuba/visualization/builders/_layers.py::_label_for applies the same rule when
// it writes SceneLayer.label. The two have to agree: bundles built before that
// fix still carry the old labels, and this is what the reviewer reads.
function leafLabel(layerId) {
  if (layerId === "support") return "Supports / constraints";
  const words = identifierWords(String(layerId).split(":").at(-1));
  if (words.length === 0) return layerId;
  const kind = GROUP_KIND_LABELS[words[0]];
  // A bare prefix names nothing, so only expand it when a remainder is left to
  // name.
  if (kind && words.length > 1) {
    const rest = words.slice(1);
    // "SEC_IBeamSec" is "Section: I beam", not "Section: I beam sec".
    if (rest.at(-1).toLowerCase() === words[0].toLowerCase()) rest.pop();
    return `${kind}: ${sentenceCase(rest)}`;
  }
  return sentenceCase(words);
}

function identifierWords(tail) {
  return tail
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter(Boolean);
}

// Sentence case, not title case: "Pipe orientation nodes" reads as a name,
// "Pipe Orientation Nodes" reads as a heading. A word carrying a digit is a
// solver tag ("N0", "bar_0") and keeps the case it was written in.
function sentenceCase(words) {
  const spelled = words.map((word) => (/\d/.test(word) ? word : word.toLowerCase()));
  const [first, ...rest] = spelled;
  if (!first) return "";
  return [`${first.slice(0, 1).toUpperCase()}${first.slice(1)}`, ...rest].join(" ");
}
