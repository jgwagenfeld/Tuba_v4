import { visibleDeformedReference } from "./deformationMorph.js";

const SCENE_GRAPH_STATE_KEYS = [
  "bounds",
  "geometryAssets",
  "geometryPayloads",
  "overlays",
  "objects",
  "resultFields",
  "resultStates",
  "activeLoadCase",
  "activeResultStateId",
  "activeGeometryStateId",
  "coloring",
  "legendRanges",
  "legendBands",
  "modelColorBy",
  "colorChannel",
  "resultVectorScales",
  "supportReactionPresentation",
  "searchIterationPresentation",
  "bodyOpacity",
  "sourceMeshObjectIds",
  "subpointMode",
  "subpointThreshold",
  "contactArrows",
  "contactNeutral",
  "continuousPipeContours"
  // Not referenceGridVisible: the grid is always built and the visibility pass
  // shows or hides it, so the toggle never rebuilds a large skin. Not
  // unitSystem either: only a prescribed-displacement badge is drawn in display
  // units, so only a scene that has one rebuilds for it (see below).
];

// The one thing in the graph drawn in display units: the "ΔZ = 80 mm" badge on a
// prescribed support. Checked only when the unit system actually changed.
function hasPrescribedBadges(state) {
  return (state?.geometryAssets ?? []).some((asset) =>
    asset.generation_config?.source === "tuba.support" &&
    (asset.generation_config.imposed_displacement ?? []).some((value) => Number(value) !== 0 && Number.isFinite(Number(value))));
}

// Reload preservation recreates small display settings and overlay wrappers.
// Compare those by value, while large geometry and result data retain their
// identity: a new solver payload must always build a new graph.
function sameGraphRecord(a, b, depth = 0) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) &&
    (a[key] === b[key] || depth > 0 && sameGraphRecord(a[key], b[key], depth - 1)));
}

const GRAPH_DISPLAY_RECORDS = new Set([
  "coloring", "legendRanges", "resultVectorScales", "bodyOpacity", "bounds", "sourceMeshObjectIds"
]);

function sameGraphInput(key, a, b) {
  if (a === b) return true;
  if (GRAPH_DISPLAY_RECORDS.has(key)) return sameGraphRecord(a, b, 1);
  return key === "overlays" && Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
    a.every((overlay, index) => sameGraphRecord(overlay, b[index]));
}

export function createSceneGraphCache(buildGraph, disposeGraph = () => {}, capacity = 1) {
  const entries = [];
  return {
    get(state, canReuse = () => true) {
      const index = entries.findIndex(({ state: previous, graph }) =>
        SCENE_GRAPH_STATE_KEYS.every(key => sameGraphInput(key, previous?.[key], state?.[key])) &&
        (previous?.unitSystem === state?.unitSystem || !hasPrescribedBadges(state)) &&
        (previous?.visibleObjectIds === state?.visibleObjectIds ||
          deformedReferenceSignature(previous) === deformedReferenceSignature(state)) && canReuse(graph));
      if (index >= 0) {
        const [entry] = entries.splice(index, 1);
        entry.state = state;
        entries.push(entry);
        return entry.graph;
      }
      const graph = buildGraph(state);
      entries.push({ state, graph });
      while (entries.length > Math.max(1, capacity)) disposeGraph(entries.shift().graph);
      return graph;
    },
    clear() {
      for (const { graph } of entries) disposeGraph(graph);
      entries.length = 0;
    }
  };
}

function deformedReferenceSignature(state) {
  if (!state) {
    return "";
  }
  const payloadsByAssetId = new Map(
    (state.geometryPayloads ?? []).map((payload) => [payload.asset_id, payload])
  );
  const { visual, bodyKeys } = visibleDeformedReference(state, payloadsByAssetId, new Set(state.visibleObjectIds ?? []));
  return `${visual}|${[...bodyKeys].sort().join(",")}`;
}

export function disposeThreeObject(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root?.traverse?.((object) => {
    if (object.geometry) {
      geometries.add(object.geometry);
    }
    for (const material of Array.isArray(object.material) ? object.material : object.material ? [object.material] : []) {
      materials.add(material);
      if (material.map) textures.add(material.map);
    }
  });
  for (const geometry of geometries) {
    geometry.dispose();
  }
  for (const material of materials) {
    material.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
  }
}

export function disposeThreeSceneGraph(graph) {
  disposeThreeObject(graph?.scene);
}
