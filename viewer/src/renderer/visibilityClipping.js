import * as THREE from "three";
import { getVisibleObjectIds } from "../sceneLoader.js";
import { assetMatchesActiveGeometryState, isAssetVisible } from "./bounds.js";

// --muted from styles.css: a neutral that reads on the light canvas and does
// not compete with the selection amber or the result colours.
const CUT_OUTLINE_COLOR = 0x4c5b63;

export function uncutVisibleObjectIds(state) {
  return getVisibleObjectIds({ ...state, sectionBox: null });
}

export function hasAllVisibleAssets(graph, state) {
  const cachedAssetIds = new Set((graph.renderableObjects ?? []).map((object) => object.userData?.assetId));
  const visibleIds = new Set(state.visibleObjectIds ?? []);
  const payloadsByAssetId = new Map((state.geometryPayloads ?? []).map((payload) => [payload.asset_id, payload]));
  return (state.geometryAssets ?? [])
    .filter((asset) => isAssetVisible(asset, visibleIds))
    .filter((asset) => assetMatchesActiveGeometryState(asset, payloadsByAssetId.get(asset.id) ?? {}, state.activeGeometryStateId))
    .every((asset) => cachedAssetIds.has(asset.id));
}

export function updateSceneGraphVisibility(graph, state) {
  if (graph.referenceGrid) graph.referenceGrid.visible = state.referenceGridVisible !== false;
  const visibleIds = new Set(state.visibleObjectIds ?? []);
  let renderedObjectCount = 0;
  for (const object of graph.renderableObjects ?? []) {
    const objectIds = object.userData?.objectIds ?? [];
    object.visible = objectIds.length === 0 || objectIds.some((objectId) => visibleIds.has(objectId));
    if (object.visible) {
      renderedObjectCount += 1;
    }
  }
  graph.renderedObjectCount = renderedObjectCount;
  return graph;
}

// The drag preview's half of Cut view culling: what the state would show with
// no box, narrowed to what the preview box reaches - the same asset-bounds test
// the committed box applies (sceneLoader objectIntersectsSectionBox). Objects
// the committed box culled are in the graph (it is built uncut), so widening
// the box brings them back without a rebuild. The uncut set is computed once
// per rendered state, not per pointer move.
export function previewSectionBoxVisibility(graph, state, sectionBox) {
  if (graph.previewBase?.state !== state) {
    graph.previewBase = { state, ids: new Set(Array.isArray(state.objects) ? uncutVisibleObjectIds(state) : state.visibleObjectIds ?? []) };
  }
  const ids = graph.previewBase.ids;
  for (const object of graph.renderableObjects ?? []) {
    const objectIds = object.userData?.objectIds ?? [];
    const shown = objectIds.length === 0 || objectIds.some((objectId) => ids.has(objectId));
    object.visible = shown && boundsReachBox(object.userData?.bounds, sectionBox);
  }
}

function boundsReachBox(bounds, sectionBox) {
  if (!sectionBox || !Array.isArray(bounds) || bounds.length !== 6) return true;
  const { min, max } = sectionBox;
  return bounds[3] >= min[0] && bounds[0] <= max[0] &&
    bounds[4] >= min[1] && bounds[1] <= max[1] &&
    bounds[5] >= min[2] && bounds[2] <= max[2];
}

export function sectionBoxClippingPlanes(sectionBox) {
  if (!sectionBox) {
    return [];
  }
  const { min, max } = sectionBox;
  return [
    new THREE.Plane(new THREE.Vector3(-1, 0, 0), max[0]),
    new THREE.Plane(new THREE.Vector3(1, 0, 0), -min[0]),
    new THREE.Plane(new THREE.Vector3(0, -1, 0), max[1]),
    new THREE.Plane(new THREE.Vector3(0, 1, 0), -min[1]),
    new THREE.Plane(new THREE.Vector3(0, 0, -1), max[2]),
    new THREE.Plane(new THREE.Vector3(0, 0, 1), -min[2])
  ];
}

export function applySectionBoxClipping(graph, sectionBox) {
  const clippingKey = sectionBox
    ? `${sectionBox.min.join(",")}|${sectionBox.max.join(",")}`
    : null;
  if (graph && graph._lastSectionBoxKey === clippingKey) {
    return;
  }
  if (graph) {
    graph._lastSectionBoxKey = clippingKey;
  }
  const clippingPlanes = sectionBox ? sectionBoxClippingPlanes(sectionBox) : null;
  updateCutOutline(graph, sectionBox);
  const anchor = new THREE.Vector3();
  const cutBox = sectionBox ? new THREE.Box3(new THREE.Vector3(...sectionBox.min), new THREE.Vector3(...sectionBox.max)) : null;
  graph.root?.traverse((object) => {
    // Labels and value badges are sprites: a plane slices one mid-word ("Tee
    // (HEXA"). They are never clipped; a label whose anchor is outside the box
    // goes as a whole instead. Material visibility, not object.visible, so it
    // composes with the layer and Show values toggles that own object.visible,
    // and so the live drag preview can bring a label back without a rebuild.
    if (object.isSprite) {
      object.material.clippingPlanes = null;
      object.material.visible = !cutBox || cutBox.containsPoint(object.getWorldPosition(anchor));
      return;
    }
    // Intentional, and only for a cut: a volume mesh draws its outer skin, and
    // the interior element edges stay hidden because through an intact skin they
    // are noise. Once the box cuts the skin open they are the mesh you are
    // looking into, so they show exactly while a cut is on.
    if (object.userData?.volumeMeshEdges) object.visible = Boolean(sectionBox);
    const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
    const nextCount = clippingPlanes?.length ?? 0;
    for (const material of materials) {
      const prevCount = material.clippingPlanes?.length ?? 0;
      material.clippingPlanes = clippingPlanes;
      if (prevCount !== nextCount) {
        material.needsUpdate = true;
      }
    }
  });
}

// A thin box where the cut is, drawn over the model so it reads from any
// angle. It lives in the scene, not under root, so it is never clipped, picked,
// counted in the bounds or exported with the model.
function updateCutOutline(graph, sectionBox) {
  if (!sectionBox && !graph.cutOutline) return;
  if (!graph.cutOutline && graph.scene) {
    const outline = new THREE.Box3Helper(new THREE.Box3(), CUT_OUTLINE_COLOR);
    outline.name = "cut-view-outline";
    outline.material.depthTest = false;
    outline.material.transparent = true;
    outline.material.opacity = 0.8;
    outline.renderOrder = 1050;
    outline.raycast = () => {};
    graph.scene.add(outline);
    graph.cutOutline = outline;
  }
  if (!graph.cutOutline) return;
  graph.cutOutline.visible = Boolean(sectionBox);
  if (sectionBox) graph.cutOutline.box.set(new THREE.Vector3(...sectionBox.min), new THREE.Vector3(...sectionBox.max));
}
