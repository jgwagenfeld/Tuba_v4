import * as THREE from "three";
import {
  HOVER_HIGHLIGHT,
  PICK_LINE_TOLERANCE_PX,
  PICK_PRIORITY_ANNOTATION,
  SELECT_HIGHLIGHT,
  worldUnitsPerPixel
} from "./bounds.js";
import { measuredWithoutLabels } from "./valueLabels.js";

export function pickRenderedObject(graph, point, viewport) {
  return pickRenderedPoint(graph, point, viewport)?.objectId ?? null;
}

export function pickRenderedPoint(graph, point, viewport) {
  const hits = pickRenderedPoints(graph, point, viewport);
  return hits.find(hit => hit.priority === PICK_PRIORITY_ANNOTATION && !hit.volumeHit)
    ?? hits.find(hit => hit.volumeHit) ?? hits[0] ?? null;
}

// Keep the full depth stack for Select Other; ordinary picking retains glyph priority.
export function pickRenderedPoints(graph, point, viewport) {
  if (!graph?.camera || !graph.renderableObjects?.length) {
    return [];
  }
  const raycaster = new THREE.Raycaster();
  const normalized = new THREE.Vector2((point.x / viewport.width) * 2 - 1, -(point.y / viewport.height) * 2 + 1);
  graph.camera.updateProjectionMatrix();
  graph.camera.updateMatrixWorld();
  graph.scene?.updateMatrixWorld(true);
  raycaster.setFromCamera(normalized, graph.camera);
  // Three.js hits a line anywhere within 1 world unit of the ray. On a metre-
  // scale model that is dozens of pixels, and hits are ordered by depth, so any
  // element line or mesh edge nearer the camera took the click from the support
  // or pipe actually under the cursor.
  raycaster.params.Line.threshold = PICK_LINE_TOLERANCE_PX * worldUnitsPerPixel(graph, viewport);
  raycaster.params.Points.threshold = 4 * worldUnitsPerPixel(graph, viewport);
  const raycastTargets = graph.renderableObjects.filter(
    (object) => object.visible !== false && object.userData?.pickable !== false && object.userData?.format !== "tuyau_subpoint_glyphs"
  );
  const intersections = raycaster.intersectObjects(raycastTargets, true);
  const hits = new Map();
  for (const intersection of intersections) {
    // Raycasting ignores clipping planes: without this a click picked geometry
    // the section box had already cut away.
    const clippingPlanes = (Array.isArray(intersection.object.material)
      ? intersection.object.material[intersection.face?.materialIndex ?? 0] : intersection.object.material)?.clippingPlanes ?? [];
    if (clippingPlanes.some((plane) => plane.distanceToPoint(intersection.point) < 0)) {
      continue;
    }
    const objectId = intersection.object.userData?.primaryObjectId || intersection.object.userData?.objectId;
    if (!objectId) {
      continue;
    }
    let visible = true;
    for (let part = intersection.object; part; part = part.parent) {
      if (part.visible === false || part.userData?.pickable === false) visible = false;
    }
    const key = graph.keysById?.get(objectId) ?? objectId;
    if (!visible) continue;
    const hit = { objectId, point: intersection.point.toArray(), distance: intersection.distance,
      priority: intersection.object.userData.pickPriority ?? 0, volumeHit: Boolean(intersection.object.userData.pickVolumeHit) };
    const previous = hits.get(key);
    if (!previous) hits.set(key, hit);
    else if (previous.volumeHit && !hit.volumeHit) hits.set(key, hit);
  }
  // A miss selects nothing. It used to fall back to the object whose bounds
  // centre projected nearest the click, which for a long pipe run is nowhere
  // near where it is drawn - a near-miss selected something across the model.
  return [...hits.values()].sort((a, b) => a.distance - b.distance);
}

export function applyHoverHighlight(graph, objectId) {
  if (graph.highlightedObjectId === (objectId ?? null)) {
    return graph;
  }
  for (const object of highlightObjects(graph, graph.highlightedObjectId)) setObjectHover(object, false);
  graph.highlightedObjectId = objectId ?? null;
  for (const object of highlightObjects(graph, objectId)) setObjectHover(object, true);
  return graph;
}

function highlightObjects(graph, id) {
  return graph.objectsBySelectionKey?.get(graph.keysById?.get(id) ?? id) ??
    [graph.objectsByObjectId?.get(id)].filter(Boolean);
}

function setObjectHover(object, hovered) {
  if (!object) return;
  object.traverse((child) => {
    setChildHighlight(child, hovered, child.userData.selected === true);
  });
  updateHighlightOutline(object);
}

function updateHighlightOutline(object) {
  const outline = object.userData.highlightOutline;
  if (!outline) return;
  outline.visible = object.visible && (object.userData.hovered || object.userData.selected);
  if (outline.visible) measuredWithoutLabels([object], () => outline.update());
  outline.material.color.setHex(object.userData.hovered ? HOVER_HIGHLIGHT : SELECT_HIGHLIGHT);
}

export function applySelectionHighlight(graph, objectIds = []) {
  const selectedIds = new Set(objectIds);
  graph.selectedObjectIds = [...selectedIds];
  const selectedObjects = new Set([...selectedIds].flatMap(id => [...highlightObjects(graph, id)]));
  for (const object of graph.renderableObjects ?? []) {
    const selected = selectedObjects.has(object) || (object.userData.objectIds ?? []).some(id => selectedIds.has(id));
    object.userData.selected = selected;
    object.traverse((child) => {
      setChildHighlight(child, child.userData.hovered === true, selected);
    });
    updateHighlightOutline(object);
  }
  return graph;
}

export function applyFocusSelection(graph, objectIds = []) {
  const focused = new Set(objectIds.flatMap(id => [...highlightObjects(graph, id)]).filter(object => object.visible !== false));
  for (const object of graph.renderableObjects ?? []) {
    const subject = focused.has(object);
    object.traverse(part => {
      for (const material of Array.isArray(part.material) ? part.material : part.material ? [part.material] : []) {
        const base = material.userData.focusBase ??= {
          opacity: material.opacity, transparent: material.transparent, depthWrite: material.depthWrite
        };
        const active = focused.size > 0;
        const opacity = active ? subject ? 1 : Math.min(base.opacity, 0.14) : base.opacity;
        const transparent = active && subject ? false : base.transparent || opacity < 1;
        if (material.transparent !== transparent) material.needsUpdate = true;
        material.opacity = opacity;
        material.transparent = transparent;
        material.depthWrite = active ? subject && material.depthTest : base.depthWrite;
      }
    });
  }
  return graph;
}

function setChildHighlight(child, hovered, selected) {
  child.userData.hovered = hovered;
  child.userData.selected = selected;
}
