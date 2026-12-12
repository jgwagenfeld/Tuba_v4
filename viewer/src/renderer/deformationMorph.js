import * as THREE from "three";
import { getActiveShapeScale, getVisualDeformationDisplayScale } from "../resultReview.js";
import { selectionKey } from "../reviewSelection.js";
import {
  assetMatchesActiveGeometryState,
  isAssetVisible,
  isNumericView,
  numericPoints,
  positiveNumber
} from "./bounds.js";

export function isVisualDeformedConfig(asset, config) {
  const layerIds = asset.layer_ids ?? config.layer_ids ?? [];
  const source = `${asset.id ?? ""} ${config.source ?? ""} ${config.purpose ?? ""} ${config.geometry_state_id ?? ""}`.toLowerCase();
  return (
    layerIds.some((layerId) => String(layerId).includes("deformed:visual")) ||
    source.includes("visual") ||
    (source.includes("deformed") && positiveNumber(config.visual_scale ?? config.deformation_scale ?? config.displacement_scale) > 1)
  );
}

export function isPhysicalDeformedBodyConfig(asset, config) {
  const format = String(asset.format ?? "").toLowerCase();
  return String(config.source ?? "").toLowerCase().includes("deformed") && format !== "polyline";
}

// Which design solids are drawn as reference geometry. An exaggerated shape
// moves away from every member, so it turns all of them into reference. A warped
// solid at the solved scale sits on top of the one design solid it came from -
// both opaque, both coloured, fighting for the same pixels in stripes - so it
// turns that one into reference and no other: a header whose only warped solid
// is its tee must not grey out every pipe and frame member around it. A deformed
// centreline turns nothing into reference: it is a line inside the pipe, and
// ghosting the pipe for it would leave nothing coloured to read.
export function visibleDeformedReference(state, payloadsByAssetId = new Map(), visibleIds = new Set(state.visibleObjectIds ?? [])) {
  const objectsById = new Map((state.objects ?? []).map((object) => [object.id, object]));
  let visual = false;
  const bodyKeys = new Set();
  for (const asset of state.geometryAssets ?? []) {
    if (!isAssetVisible(asset, visibleIds)) continue;
    const payload = payloadsByAssetId.get(asset.id) ?? {};
    if (!assetMatchesActiveGeometryState(asset, payload, state.activeGeometryStateId)) continue;
    const config = { ...(payload.generation_config ?? {}), ...(asset.generation_config ?? {}) };
    if (isVisualDeformedConfig(asset, config)) {
      visual = true;
    } else if (isPhysicalDeformedBodyConfig(asset, config)) {
      for (const id of asset.object_ids ?? []) bodyKeys.add(selectionKey(objectsById.get(id) ?? { id }));
    }
  }
  return { visual, bodyKeys, objectsById };
}

export function isUndeformedReferenceConfig(asset, config, state) {
  if (String(config.source ?? "").toLowerCase() !== "tuba.element") return false;
  const { visual, bodyKeys, objectsById } = state.deformedReference ?? visibleDeformedReference(state);
  if (visual) return true;
  return (asset.object_ids ?? []).some((id) => bodyKeys.has(selectionKey(objectsById.get(id) ?? { id })));
}

// A result surface with per-vertex values drawn on the solved shape, with the
// undeformed shape beside it: a solid's stress or displacement skin, a shell's.
export function isSolvedShapeSurface(format, config) {
  return format === "mesh"
    && (Array.isArray(config.vertex_values) || isNumericView(config.vertex_values))
    && (Array.isArray(config.base_vertices) || isNumericView(config.base_vertices));
}

export function visualDeformationMorphConfigs(asset, payload, preparedConfig) {
  const format = String(asset.format ?? "").toLowerCase();
  if (format !== "polyline" && format !== "line" && format !== "tube" && format !== "tube_envelope" && format !== "mesh") {
    return null;
  }
  const source = {
    ...(payload.generation_config ?? {}),
    ...(asset.generation_config ?? {})
  };
  const solvedSurface = isSolvedShapeSurface(format, source);
  if (!isVisualDeformedConfig(asset, source) && !solvedSurface) {
    return null;
  }
  const sourceScale = positiveNumber(source.visual_scale ?? source.deformation_scale ?? source.displacement_scale) ?? (solvedSurface ? 1 : null);
  const sourceKey = format === "mesh" ? "vertices" : "points";
  const baseKey = format === "mesh" ? "base_vertices" : "base_points";
  const sourcePoints = numericPoints(source[sourceKey]);
  const basePoints = numericPoints(source[baseKey] ?? (format === "mesh" ? undefined : source.cold_points));
  if (!sourceScale || sourcePoints.length < 2 || basePoints.length !== sourcePoints.length) {
    return null;
  }
  return {
    sourceScale,
    sourceConfig: { ...preparedConfig, [sourceKey]: sourcePoints, visual_scale_display_only: sourceScale },
    baseConfig: { ...preparedConfig, [sourceKey]: basePoints, visual_scale_display_only: 0 }
  };
}

export function scaledSectionPoints(config, scale) {
  const base = config.base_vertices ?? config.base_points;
  const flat = isNumericView(base) || (Array.isArray(base) && typeof base[0] === "number");
  const totalPoints = flat ? Math.floor(base.length / 3) : base.length;
  const count = totalPoints / config.section_origins.length;
  const result = new Array(totalPoints);
  const origin = new THREE.Vector3();
  const rotation = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const translation = new THREE.Vector3();
  for (let index = 0; index < totalPoints; index += 1) {
    const station = Math.floor(index / count);
    const originCoords = config.section_origins[station];
    origin.set(originCoords[0], originCoords[1], originCoords[2]);
    const dof = config.section_deformations[station];
    rotation.set(dof[3], dof[4], dof[5]).multiplyScalar(scale);
    const angle = rotation.length();
    if (flat) {
      const i3 = index * 3;
      offset.set(base[i3], base[i3 + 1], base[i3 + 2]).sub(origin);
    } else {
      const point = base[index];
      offset.set(point[0], point[1], point[2]).sub(origin);
    }
    if (angle > 1e-15) offset.applyAxisAngle(rotation.divideScalar(angle), angle);
    translation.set(dof[0], dof[1], dof[2]).multiplyScalar(scale);
    offset.add(origin).add(translation);
    result[index] = [offset.x, offset.y, offset.z];
  }
  return result;
}

export function scaleVisualDeformationConfig(asset, config, state) {
  if (!isVisualDeformedConfig(asset, config)) {
    return config;
  }
  const points = numericPoints(config.points);
  if (points.length < 2) {
    return config;
  }
  const sourceScale = positiveNumber(config.visual_scale ?? config.deformation_scale ?? config.displacement_scale);
  const displayScale = getVisualDeformationDisplayScale(state);
  if (!sourceScale || Math.abs(displayScale - sourceScale) <= 1e-12) {
    return { ...config, visual_scale_display_only: displayScale };
  }
  const basePoints = numericPoints(config.base_points ?? config.cold_points);
  if (basePoints.length !== points.length) {
    return { ...config, visual_scale_display_only: sourceScale };
  }
  const scaled = points.map((point, index) => {
    const base = basePoints[index];
    return point.map((value, axis) => base[axis] + (value - base[axis]) * (displayScale / sourceScale));
  });
  return {
    ...config,
    points: scaled,
    visual_scale_display_only: displayScale
  };
}

export function attachVisualDeformationMorph(sourceRoot, baseRoot, sourceScale) {
  const sourceObjects = [];
  const baseObjects = [];
  sourceRoot.traverse((object) => {
    if (object.geometry?.getAttribute("position")) sourceObjects.push(object);
  });
  baseRoot.traverse((object) => {
    if (object.geometry?.getAttribute("position")) baseObjects.push(object);
  });
  let attached = false;
  for (let index = 0; index < Math.min(sourceObjects.length, baseObjects.length); index += 1) {
    const object = sourceObjects[index];
    const base = baseObjects[index];
    const position = object.geometry.getAttribute("position");
    const basePosition = base.geometry.getAttribute("position");
    if (position.count !== basePosition.count) continue;
    object.userData.visualDeformationSourceScale = sourceScale;
    if (object.isLine) {
      object.userData.visualDeformationPositions = {
        base: basePosition.array.slice(),
        source: position.array.slice()
      };
      attached = true;
      continue;
    }
    object.geometry.morphAttributes.position = [basePosition];
    base.geometry.deleteAttribute("position");
    const normal = object.geometry.getAttribute("normal");
    const baseNormal = base.geometry.getAttribute("normal");
    if (normal && baseNormal?.count === normal.count) {
      object.geometry.morphAttributes.normal = [baseNormal];
      base.geometry.deleteAttribute("normal");
    }
    object.updateMorphTargets?.();
    attached = true;
  }
  return attached;
}

export function createVisualDeformationPreview(root) {
  const vertices = [];
  for (const object of root.children) {
    const positions = object.userData?.visualDeformationPositions;
    if (!positions) continue;
    for (let point = 0; point < positions.base.length / 3 - 1; point += 1) {
      for (const index of [point, point + 1]) {
        vertices.push({
          base: positions.base.slice(index * 3, index * 3 + 3),
          source: positions.source.slice(index * 3, index * 3 + 3),
          sourceScale: object.userData.visualDeformationSourceScale
        });
      }
    }
  }
  if (vertices.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices.flatMap(({ source }) => [...source]), 3));
  const preview = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({ color: 0x7c3aed, depthTest: false, transparent: true })
  );
  preview.name = "VisualDeformationPreview";
  preview.renderOrder = 1000;
  preview.visible = false;
  preview.userData.visualDeformationPreview = vertices;
  return preview;
}

export function applyVisualDeformationScale(root, state, options = {}) {
  const sliderScale = getVisualDeformationDisplayScale(state);
  const shapeScale = getActiveShapeScale(state);
  root?.traverse((object) => {
    const displayScale = object.userData?.followsActiveShape ? shapeScale : sliderScale;
    const preview = object.userData?.visualDeformationPreview;
    if (preview) {
      const attribute = object.geometry.getAttribute("position");
      for (let index = 0; index < preview.length; index += 1) {
        const { base, source, sourceScale } = preview[index];
        const factor = displayScale / sourceScale;
        attribute.setXYZ(
          index,
          base[0] + (source[0] - base[0]) * factor,
          base[1] + (source[1] - base[1]) * factor,
          base[2] + (source[2] - base[2]) * factor
        );
      }
      attribute.needsUpdate = true;
      return;
    }
    const section = object.userData?.sectionDeformation;
    if (section) {
      const points = scaledSectionPoints(section, displayScale);
      const attribute = object.geometry.getAttribute("position");
      const sourceIndices = object.geometry.userData.sourceVertexIndices;
      for (let index = 0; index < attribute.count; index++) {
        attribute.setXYZ(index, ...points[sourceIndices?.[index] ?? index]);
      }
      attribute.needsUpdate = true;
      if (object.isMesh) object.geometry.computeVertexNormals();
      object.geometry.computeBoundingBox();
      object.geometry.computeBoundingSphere();
      return;
    }
    if (options.previewOnly) return;
    const sourceScale = positiveNumber(object.userData?.visualDeformationSourceScale);
    if (!sourceScale) return;
    const positions = object.userData.visualDeformationPositions;
    if (positions) {
      const attribute = object.geometry.getAttribute("position");
      const factor = displayScale / sourceScale;
      for (let index = 0; index < attribute.array.length; index += 1) {
        attribute.array[index] = positions.base[index] + (positions.source[index] - positions.base[index]) * factor;
      }
      attribute.needsUpdate = true;
      object.geometry.computeBoundingBox();
      object.geometry.computeBoundingSphere();
    } else if (object.morphTargetInfluences) {
      object.morphTargetInfluences[0] = 1 - displayScale / sourceScale;
    }
  });
}

// Whether the deformation preview may flip to `active`. Entering needs a preview
// to draw, and is refused while a section rotation is on screen - that one needs
// its surface and local frames throughout the drag. Leaving is unconditional: a
// graph rebuilt between pointerdown and pointerup carries no preview, and making
// the exit depend on one stranded the flag set, so every later render re-hid the
// undeformed reference geometry for good.
// Live GPU morphing keeps the full 3D pipes, contours, and ghosted undeformed
// reference visible during deformation scrubbing and animation for interactive
// scenes (<= 250k triangles), falling back to the 2D polyline preview only for
// massive meshes.
const LIVE_3D_MORPH_TRIANGLE_BUDGET = 250_000;

export function canLive3DMorph(graph) {
  if (!graph?.root) return false;
  let hasMorphable = false;
  let triangles = 0;
  graph.root.traverse((object) => {
    if (!object.visible) return;
    if (object.userData?.visualDeformationSourceScale || object.userData?.sectionDeformation) {
      hasMorphable = true;
    }
    if (object.isMesh && object.geometry) {
      const idx = object.geometry.index;
      const pos = object.geometry.getAttribute("position");
      const count = idx ? idx.count / 3 : (pos ? pos.count / 3 : 0);
      triangles += object.isInstancedMesh ? count * (object.count ?? 1) : count;
    }
  });
  return hasMorphable && triangles <= LIVE_3D_MORPH_TRIANGLE_BUDGET;
}

export function canSetDeformationPreview(graph, active) {
  if (!active) return true;
  return (
    Boolean(graph?.deformationPreview) &&
    !(graph.renderableObjects ?? []).some((object) => object.userData?.sectionDeformation)
  );
}

export function setDeformationPreviewMode(graph, active) {
  graph.deformationPreviewActive = active;
  for (const object of graph.renderableObjects ?? []) {
    if (!object.userData?.undeformedReference && !objectHasVisualDeformation(object)) continue;
    if (active) {
      if (!Object.hasOwn(object.userData, "visibleBeforeDeformationPreview")) {
        object.userData.visibleBeforeDeformationPreview = object.visible;
      }
      object.visible = false;
    } else if (Object.hasOwn(object.userData, "visibleBeforeDeformationPreview")) {
      object.visible = object.userData.visibleBeforeDeformationPreview;
      delete object.userData.visibleBeforeDeformationPreview;
    }
  }
  return graph;
}

function objectHasVisualDeformation(object) {
  let found = false;
  object.traverse((part) => { found ||= Boolean(part.userData?.visualDeformationSourceScale); });
  return found;
}

export function createDeformationOverlay(canvas) {
  const overlay = canvas.ownerDocument?.createElement?.("canvas");
  const context = overlay?.getContext?.("2d");
  if (!overlay || !context || !canvas.parentElement) return { canvas: null, context: null, sourceCanvas: null };
  overlay.dataset.deformationPreview = "";
  overlay.hidden = true;
  canvas.insertAdjacentElement("afterend", overlay);
  return { canvas: overlay, context, sourceCanvas: canvas };
}

export function drawDeformationOverlay(overlay, preview, camera) {
  if (!overlay?.canvas || !overlay.context || overlay.canvas.hidden || !preview) return;
  const sourceCanvas = overlay.sourceCanvas ?? overlay.canvas.previousElementSibling;
  if (!sourceCanvas) return;
  if (overlay.canvas.width !== sourceCanvas.width || overlay.canvas.height !== sourceCanvas.height) {
    overlay.canvas.width = sourceCanvas.width;
    overlay.canvas.height = sourceCanvas.height;
  }
  const { canvas, context } = overlay;
  const positions = preview.geometry.getAttribute("position");
  const point = new THREE.Vector3();
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.beginPath();
  for (let index = 0; index + 1 < positions.count; index += 2) {
    point.fromBufferAttribute(positions, index).applyMatrix4(preview.matrixWorld).project(camera);
    context.moveTo((point.x + 1) * canvas.width / 2, (1 - point.y) * canvas.height / 2);
    point.fromBufferAttribute(positions, index + 1).applyMatrix4(preview.matrixWorld).project(camera);
    context.lineTo((point.x + 1) * canvas.width / 2, (1 - point.y) * canvas.height / 2);
  }
  context.strokeStyle = "#7c3aed";
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = Math.max(6, 6 * (globalThis.devicePixelRatio ?? 1));
  context.stroke();
}
