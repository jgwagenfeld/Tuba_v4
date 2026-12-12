import * as THREE from "three";
import { getVisualDeformationDisplayScale } from "../resultReview.js";
import { clampBoundsToSpan } from "../selection.js";
import {
  STANDARD_VIEW_DIRECTIONS,
  centerOfBounds,
  normalizeBounds,
  positiveNumber,
  sizeOfBounds
} from "./bounds.js";
import { measuredWithoutLabels } from "./valueLabels.js";

// Breathing room around the fitted extents, so the outermost surface is not
// flush against the frame edge.
const FIT_MARGIN = 1.1;

export function renderedSceneBounds(root, preview = null) {
  const structural = new THREE.Box3();
  const all = new THREE.Box3();
  const part = new THREE.Box3();
  measuredWithoutLabels(root.children, () => {
    for (const object of root.children) {
      if (object.visible === false && object !== preview) continue;
      part.makeEmpty().expandByObject(object, true);
      all.union(part);
      if (object.userData?.format !== "vector") structural.union(part);
    }
  });
  const toBounds = (box) => {
    const values = [...box.min.toArray(), ...box.max.toArray()];
    return !box.isEmpty() && values.every(Number.isFinite) ? values : null;
  };
  const depthBounds = toBounds(all);
  return { bounds: toBounds(structural) ?? depthBounds, depthBounds };
}

export function updateSceneGraphBounds(graph, state) {
  const displayScale = getVisualDeformationDisplayScale(state);
  // The fast preview is painted into a 2D overlay, so its Three.js object stays
  // hidden. Its displayed coordinates still belong in framing and depth bounds.
  const preview = Boolean(graph.deformationPreviewActive);
  const previous = graph.boundsState;
  if (previous?.visibleObjectIds === state.visibleObjectIds && previous.displayScale === displayScale && previous.preview === preview) return;
  const measured = renderedSceneBounds(graph.root, preview ? graph.deformationPreview : null);
  graph.bounds = measured.bounds ?? graph.bounds;
  graph.depthBounds = measured.depthBounds ?? graph.bounds;
  graph.boundsState = { visibleObjectIds: state.visibleObjectIds, displayScale, preview };
}

export function getViewportInsets(canvas, panels = {}) {
  const viewport = canvas.getBoundingClientRect();
  if (!(viewport.width > 0 && viewport.height > 0)) return {};
  const scaleX = canvas.clientWidth / viewport.width;
  const scaleY = canvas.clientHeight / viewport.height;
  const insets = {};
  for (const side of ["left", "right", "top", "bottom"]) {
    const panel = panels[side];
    if (!panel || panel.hidden) continue;
    const rect = panel.getBoundingClientRect();
    if (Math.min(rect.right, viewport.right) <= Math.max(rect.left, viewport.left)
      || Math.min(rect.bottom, viewport.bottom) <= Math.max(rect.top, viewport.top)) continue;
    const overlap = {
      left: rect.right - viewport.left, right: viewport.right - rect.left,
      top: rect.bottom - viewport.top, bottom: viewport.bottom - rect.top
    }[side];
    const horizontal = side === "left" || side === "right";
    insets[side] = Math.min(horizontal ? viewport.width : viewport.height, overlap) * (horizontal ? scaleX : scaleY);
  }
  return insets;
}

export function createEngineeringCamera(aspect) {
  const safeAspect = positiveNumber(aspect) ?? 1;
  const camera = new THREE.OrthographicCamera(-safeAspect, safeAspect, 1, -1, 0.01, 10000);
  camera.up.set(0, 0, 1);
  camera.userData.viewportAspect = safeAspect;
  return camera;
}

export function createPerspectiveEngineeringCamera(aspect) {
  const safeAspect = positiveNumber(aspect) ?? 1;
  const camera = new THREE.PerspectiveCamera(38, safeAspect, 0.01, 10000);
  camera.up.set(0, 0, 1);
  camera.userData.viewportAspect = safeAspect;
  return camera;
}

// Preserve framing and orientation seamlessly when toggling Ortho <-> Perspective.
export function syncCameraProjection(fromCamera, toCamera, target) {
  const focus = target ? target.clone() : new THREE.Vector3();
  const offset = fromCamera.position.clone().sub(focus);
  const currentDist = Math.max(offset.length(), 1e-4);
  const direction = offset.lengthSq() > 1e-12 ? offset.normalize() : new THREE.Vector3(1, -1, 0.65).normalize();

  toCamera.userData.viewportSize = fromCamera.userData.viewportSize ? { ...fromCamera.userData.viewportSize } : undefined;
  toCamera.userData.viewportInsets = fromCamera.userData.viewportInsets ? { ...fromCamera.userData.viewportInsets } : {};
  toCamera.userData.viewportAspect = fromCamera.userData.viewportAspect;
  toCamera.userData.fitExtents = fromCamera.userData.fitExtents ? { ...fromCamera.userData.fitExtents } : undefined;
  toCamera.userData.fitHalfHeight = fromCamera.userData.fitHalfHeight;
  toCamera.userData.fitBounds = fromCamera.userData.fitBounds ? [...fromCamera.userData.fitBounds] : undefined;

  if (toCamera.userData.viewportSize) {
    resizeCameraViewport(toCamera, toCamera.userData.viewportSize.width, toCamera.userData.viewportSize.height, toCamera.userData.viewportInsets);
  }
  toCamera.up.copy(fromCamera.up);

  if (fromCamera.isOrthographicCamera && toCamera.isPerspectiveCamera) {
    const visibleHalfHeight = Math.max((fromCamera.top - fromCamera.bottom) / (2 * Math.max(fromCamera.zoom, 1e-4)), 1e-4);
    const fovRad = THREE.MathUtils.degToRad(toCamera.fov || 38);
    const matchedDist = Math.max(visibleHalfHeight / Math.tan(fovRad / 2), 1e-3);
    toCamera.position.copy(focus).addScaledVector(direction, matchedDist);
  } else if (fromCamera.isPerspectiveCamera && toCamera.isOrthographicCamera) {
    const fovRad = THREE.MathUtils.degToRad(fromCamera.fov || 38);
    const visibleHalfHeight = Math.max(currentDist * Math.tan(fovRad / 2), 1e-4);
    const orthoBaseHalfHeight = Math.max((toCamera.top - toCamera.bottom) / 2, 1e-4);
    toCamera.zoom = THREE.MathUtils.clamp(orthoBaseHalfHeight / visibleHalfHeight, 0.05, 20);
    toCamera.position.copy(focus).addScaledVector(direction, Math.max(currentDist, 1));
  } else {
    toCamera.position.copy(fromCamera.position);
  }
  toCamera.lookAt(focus);
  toCamera.updateProjectionMatrix();
  toCamera.updateMatrixWorld(true);
  return toCamera;
}

function renderedFitBounds(request, graph) {
  if (!request?.objectIds?.length || !graph) return request?.bounds;
  const selected = new Set(request.objectIds);
  const children = graph.renderableObjects.filter(object => object.visible !== false
    && object.userData.objectIds?.some(id => selected.has(id)));
  const bounds = renderedSceneBounds({ children }).depthBounds;
  // Point/support assets can declare zero-size bounds; deformed assets can
  // declare a different display scale. Frame the visible representation.
  if (!bounds) return request.bounds;
  return clampBoundsToSpan(bounds, request.maxSpan) ?? bounds;
}

export function createCameraFitController(cameraOrGetter, controls = null) {
  let initialized = false;
  let appliedRequestId = null;
  const getCamera = typeof cameraOrGetter === "function" ? cameraOrGetter : () => cameraOrGetter;

  return {
    apply(state, sceneBounds, depthBounds = sceneBounds, graph = null) {
      const camera = getCamera();
      const request = state?.camera?.fitRequest;
      let fit = null;
      if (!initialized) {
        initialized = true;
        appliedRequestId = request?.id ?? null;
        fit = fitCameraToBounds(camera, renderedFitBounds(request, graph) ?? sceneBounds, controls);
      } else if (request && request.id !== appliedRequestId) {
        appliedRequestId = request.id;
        fit = fitCameraToBounds(camera, renderedFitBounds(request, graph), controls);
      }
      updateCameraDepthRange(camera, depthBounds);
      return fit;
    }
  };
}

// Orthographic framing is independent of camera distance. Keep every scene
// corner in front of the camera without changing its orientation, screen-space
// pan, zoom or orbit target. Tight planes also retain depth-buffer precision;
// making far arbitrarily huge cannot repair geometry behind the camera.
export function updateCameraDepthRange(camera, bounds) {
  const normalized = normalizeBounds(bounds);
  if (!normalized || (!camera.isOrthographicCamera && !camera.isPerspectiveCamera)) return;
  const direction = camera.getWorldDirection(new THREE.Vector3());
  const corner = new THREE.Vector3();
  let closest = Infinity;
  let furthest = -Infinity;
  for (let index = 0; index < 8; index++) {
    corner.set(
      normalized[index & 1 ? 3 : 0],
      normalized[index & 2 ? 4 : 1],
      normalized[index & 4 ? 5 : 2]
    );
    const depth = corner.sub(camera.position).dot(direction);
    closest = Math.min(closest, depth);
    furthest = Math.max(furthest, depth);
  }
  const padding = Math.max((furthest - closest) * 0.05, 1e-4);
  if (camera.isOrthographicCamera) {
    if (closest < padding) {
      const shift = padding - closest;
      camera.position.addScaledVector(direction, -shift);
      closest += shift;
      furthest += shift;
      camera.updateMatrixWorld(true);
    }
    const near = Math.max(0, closest - padding);
    const far = Math.max(near + padding, furthest + padding);
    if (camera.near !== near || camera.far !== far) {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    return;
  }
  const span = Math.max(furthest - closest, 1);
  const near = Math.max(span * 0.001, closest - padding, 0.01);
  const far = Math.max(near + span * 2, furthest + padding * 4);
  if (Math.abs(camera.near - near) > 1e-5 || Math.abs(camera.far - far) > 1e-3) {
    camera.near = near;
    camera.far = far;
    camera.updateProjectionMatrix();
  }
}

// Half-extents of the bounds as they actually project onto the screen for one
// view direction, plus the depth along it.
//
// The fit used to size the frustum from half the AABB diagonal - the bounding
// sphere. For an elongated pipe run that diagonal is far longer than anything
// visible from any single angle, so the model sat at a fraction of the frame
// with the rest of the viewport empty.
function projectedHalfExtents(bounds, direction, up) {
  const center = centerOfBounds(bounds);
  const forward = direction.clone().normalize();
  let screenUp = up.clone().normalize();
  if (Math.abs(forward.dot(screenUp)) > 0.999) {
    screenUp = new THREE.Vector3(0, 1, 0);
  }
  const right = new THREE.Vector3().crossVectors(screenUp, forward).normalize();
  screenUp = new THREE.Vector3().crossVectors(forward, right).normalize();

  const corner = new THREE.Vector3();
  let halfWidth = 0;
  let halfHeight = 0;
  let halfDepth = 0;
  for (let index = 0; index < 8; index += 1) {
    corner
      .set(
        index & 1 ? bounds[3] : bounds[0],
        index & 2 ? bounds[4] : bounds[1],
        index & 4 ? bounds[5] : bounds[2]
      )
      .sub(center);
    halfWidth = Math.max(halfWidth, Math.abs(corner.dot(right)));
    halfHeight = Math.max(halfHeight, Math.abs(corner.dot(screenUp)));
    halfDepth = Math.max(halfDepth, Math.abs(corner.dot(forward)));
  }
  return { halfWidth, halfHeight, halfDepth };
}

export function upVectorForView(viewId = "iso") {
  // Looking straight down or up the Z axis, world Z cannot also be screen up.
  return Math.abs(STANDARD_VIEW_DIRECTIONS[viewId]?.[2] ?? 0) === 1
    ? new THREE.Vector3(0, 1, 0)
    : new THREE.Vector3(0, 0, 1);
}

export function resizeCameraViewport(camera, width, height, insets = {}) {
  camera.userData.viewportSize = { width, height };
  camera.userData.viewportInsets = insets;
  camera.userData.viewportAspect = width / height;
  if (camera.isOrthographicCamera) {
    const inset = (side) => Math.max(0, Number(insets[side]) || 0);
    let halfHeight = camera.userData.fitHalfHeight ?? 1;
    const extents = camera.userData.fitExtents;
    if (extents) {
      const availableWidth = Math.max(1, width - inset("left") - inset("right"));
      const availableHeight = Math.max(1, height - inset("top") - inset("bottom"));
      halfHeight = Math.max(extents.halfHeight, extents.halfWidth * availableHeight / availableWidth) * FIT_MARGIN;
      halfHeight = Math.max(halfHeight, 1e-4) * height / availableHeight;
      camera.userData.fitHalfHeight = halfHeight;
    }
    camera.left = -halfHeight * width / height;
    camera.right = halfHeight * width / height;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    // Native view offsets remain fixed in screen pixels when zoom changes.
    camera.setViewOffset(width, height, (inset("right") - inset("left")) / 2,
      (inset("bottom") - inset("top")) / 2, width, height);
  } else {
    const inset = (side) => Math.max(0, Number(insets[side]) || 0);
    camera.aspect = width / height;
    camera.setViewOffset(width, height, (inset("right") - inset("left")) / 2,
      (inset("bottom") - inset("top")) / 2, width, height);
    camera.updateProjectionMatrix();
  }
}

export function fitCameraToBounds(camera, bounds, controls = null, viewId = "iso") {
  const normalized = normalizeBounds(bounds) ?? [-1, -1, -1, 1, 1, 1];
  const center = centerOfBounds(normalized);
  const size = sizeOfBounds(normalized);
  const radius = Math.max(size.length() * 0.5, 0.5);
  // Fitted per view: setCameraToStandardView reuses this frustum when it swings
  // the camera to an axis, so sizing it for the isometric view alone would clip
  // the others.
  const direction = new THREE.Vector3(
    ...(STANDARD_VIEW_DIRECTIONS[viewId] ?? STANDARD_VIEW_DIRECTIONS.iso)
  ).normalize();
  const up = upVectorForView(viewId);
  const extents = projectedHalfExtents(normalized, direction, up);
  let distance;

  if (camera.isOrthographicCamera) {
    const aspect = positiveNumber(camera.userData.viewportAspect) ?? 1;
    const viewport = camera.userData.viewportSize;
    const insets = camera.userData.viewportInsets ?? {};
    // Retain the fitted silhouette so a narrower canvas (an open inspector or
    // script pane) can change the binding axis without resetting user zoom/pan.
    camera.userData.fitExtents = extents;
    camera.zoom = 1;
    if (viewport) {
      resizeCameraViewport(camera, viewport.width, viewport.height, insets);
    } else {
      const halfHeight = Math.max(Math.max(extents.halfHeight, extents.halfWidth / aspect) * FIT_MARGIN, 1e-4);
      camera.userData.fitHalfHeight = halfHeight;
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
    }
    // Orthographic projection does not change with distance, so this only has to
    // clear the geometry and leave near/far room around it.
    distance = Math.max(extents.halfDepth * 2 + radius, 1);
  } else {
    const fov = THREE.MathUtils.degToRad(camera.fov || 45);
    const aspect = positiveNumber(camera.aspect) ?? 1;
    const forHeight = (extents.halfHeight * FIT_MARGIN) / Math.tan(fov / 2);
    const forWidth = (extents.halfWidth * FIT_MARGIN) / (Math.tan(fov / 2) * aspect);
    distance = Math.max(forHeight, forWidth) + extents.halfDepth;
    distance = Math.max(distance, 1e-3);
  }

  camera.near = Math.max(distance / 1000, 0.001);
  camera.far = distance * 1000;
  camera.up.copy(up);
  camera.position.copy(center).addScaledVector(direction, distance);
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  camera.userData.fitBounds = normalized;

  if (controls) {
    controls.target.copy(center);
    controls.update();
  }

  return {
    distance,
    radius,
    target: center.toArray()
  };
}

export function setCameraToStandardView(camera, bounds, controls = null, viewId = "iso") {
  // Fit for the view being switched to, not for the isometric one: each axis
  // sees a different silhouette, and reusing one frustum for all of them either
  // clips the widest or wastes the frame on the narrowest.
  const fit = fitCameraToBounds(camera, bounds, controls, viewId);
  const target = new THREE.Vector3(...fit.target);
  const direction = new THREE.Vector3(...(STANDARD_VIEW_DIRECTIONS[viewId] ?? STANDARD_VIEW_DIRECTIONS.iso)).normalize();
  camera.up.copy(upVectorForView(viewId));
  camera.position.copy(target).addScaledVector(direction, fit.distance);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  if (controls) {
    controls.target.copy(target);
    controls.update();
  }
}

/**
 * Swing the camera around its target by two angles, in radians.
 *
 * Written against spherical coordinates rather than OrbitControls internals so
 * the keyboard path and the mouse path cannot drift apart. The polar angle is
 * clamped short of the poles: at exactly 0 or PI the up vector and the view
 * direction are parallel and the view flips.
 */
export function orbitCameraBy(camera, target, deltaAzimuth, deltaPolar) {
  if (!Number.isFinite(deltaAzimuth) || !Number.isFinite(deltaPolar)) return false;
  const offset = camera.position.clone().sub(target);
  const spherical = new THREE.Spherical().setFromVector3(
    new THREE.Vector3(offset.x, offset.z, -offset.y)
  );
  spherical.theta += deltaAzimuth;
  spherical.phi = THREE.MathUtils.clamp(spherical.phi + deltaPolar, 0.02, Math.PI - 0.02);
  const rotated = new THREE.Vector3().setFromSpherical(spherical);
  camera.position.copy(target).add(new THREE.Vector3(rotated.x, -rotated.z, rotated.y));
  camera.up.set(0, 0, 1);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  return true;
}

export function zoomCameraBy(camera, factor, target = null) {
  if (!Number.isFinite(factor) || factor <= 0) return false;
  if (camera.isOrthographicCamera) {
    camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor, 0.05, 20);
    camera.updateProjectionMatrix();
    return true;
  }
  if (camera.isPerspectiveCamera) {
    const focus = target ?? new THREE.Vector3();
    const offset = camera.position.clone().sub(focus);
    const current = offset.length();
    if (!(current > 1e-6)) return false;
    const nextDist = THREE.MathUtils.clamp(current / factor, 0.05, 5000);
    camera.position.copy(focus).add(offset.normalize().multiplyScalar(nextDist));
    camera.lookAt(focus);
    camera.updateMatrixWorld(true);
    return true;
  }
  return false;
}
