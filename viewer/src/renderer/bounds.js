import * as THREE from "three";

export const SUPPORTED_RENDER_FORMATS = new Set([
  "aabb",
  "cuboid",
  "cylinder",
  "label",
  "line",
  "line_load_comb",
  "marker",
  "mesh",
  "point",
  "polyline",
  "tube",
  "tube_envelope",
  "tuyau_subpoint_glyphs",
  "vector"
]);

export const REFERENCE_GEOMETRY_COLOR = 0x9ca3af;
export const REFERENCE_GEOMETRY_OPACITY = 0.32;

// Draw order for the x-ray sub-point batch. Above the analysis mesh (500) and
// the result annotations below it, and well under the load preview (1000) and
// the labels (1100) so the field never sits on top of something the reviewer
// is reading.
export const SUBPOINT_XRAY_RENDER_ORDER = 520;

export const STANDARD_VIEW_DIRECTIONS = {
  iso: [1, -1, 0.65],
  positiveX: [1, 0, 0],
  negativeX: [-1, 0, 0],
  positiveY: [0, 1, 0],
  negativeY: [0, -1, 0],
  positiveZ: [0, 0, 1],
  negativeZ: [0, 0, -1]
};

export const WEBGL2_UNAVAILABLE = "viewer.webgl2_unavailable";

// How far from a line, in screen pixels, a click still lands on it.
export const PICK_LINE_TOLERANCE_PX = 6;

// Support glyphs and load arrows are small annotations that sit on or inside the
// structure they mark, so a pipe or beam surface is nearer the camera and raycast
// reports it first - clicking a support selected the pipe under it, and a click
// that was meant to move the selection looked like it did nothing. A glyph that
// the ray touches therefore wins over the structural geometry behind it.
export const PICK_PRIORITY_ANNOTATION = 1;

// The colours of the hover and selection outline or box. Nothing is painted in
// them: colour carries the results, input vs result and the support roles.
// Cyan, the selection-blue family CAD users expect, but lighter and greener than
// the member blue, and clear of the gold, orange and green supports and the
// cividis ramp. The old amber sat beside the gold restraint it outlined. Hover
// is the lighter tint: a preview, where selection is the strong line.
export const HOVER_HIGHLIGHT = 0x67e8f9;
export const SELECT_HIGHLIGHT = 0x06b6d4;
// Drawn as lines, so the outline pass, which traces meshes only, has nothing to
// trace: these get a box when selected.
export const LINE_MARK_FORMATS = new Set(["vector", "line_load_comb", "polyline", "line"]);
// Profiled members drawn as extruded section meshes, as designed and as solved.
export const MEMBER_SURFACE_SOURCES = new Set(["tuba.element", "tuba.deformed_analysis_mesh.profile"]);

export const isInspectionDiagnosticSource = (source) =>
  ["tuba.interface_mapping", "tuba.analysis_mesh.review"].includes(source);

export function isAssetVisible(asset, visibleIds) {
  const ids = asset.object_ids ?? [];
  return ids.length === 0 || ids.some((id) => visibleIds.has(id));
}

export function assetMatchesActiveGeometryState(asset, payload, activeGeometryStateId) {
  const geometryStateId = {
    ...(payload?.generation_config ?? {}),
    ...(asset?.generation_config ?? {})
  }.geometry_state_id ?? null;
  return geometryStateId === null || geometryStateId === activeGeometryStateId;
}

// World size of one screen pixel. Exact for the app's orthographic camera; a
// perspective camera is measured at the depth of the scene centre.
export function worldUnitsPerPixel(graph, viewport) {
  const camera = graph.camera;
  if (camera.isOrthographicCamera) {
    return (camera.top - camera.bottom) / camera.zoom / viewport.height;
  }
  const depth = camera.position.distanceTo(centerOfBounds(graph.bounds) ?? new THREE.Vector3());
  return (2 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / viewport.height;
}

export function isNumericView(value) {
  return ArrayBuffer.isView(value) && !(value instanceof DataView);
}

// Convert either a flat typed/JS coordinate array or nested [[x, y, z], ...]
// tuples directly into a pre-allocated Float32Array without intermediate .flat()
// arrays. Returns null if empty, misaligned, or containing non-finite numbers.
export function toFlatFloat32Positions(vertices) {
  if (isNumericView(vertices)) {
    if (vertices.length === 0 || vertices.length % 3 !== 0) return null;
    const out = new Float32Array(vertices.length);
    for (let i = 0; i < vertices.length; i += 1) {
      const value = Number(vertices[i]);
      if (!Number.isFinite(value)) return null;
      out[i] = value;
    }
    return out;
  }
  if (!Array.isArray(vertices) || vertices.length === 0) return null;
  if (typeof vertices[0] === "number") {
    if (vertices.length % 3 !== 0) return null;
    const out = new Float32Array(vertices.length);
    for (let i = 0; i < vertices.length; i += 1) {
      const value = vertices[i];
      if (typeof value !== "number" || !Number.isFinite(value)) return null;
      out[i] = value;
    }
    return out;
  }
  const out = new Float32Array(vertices.length * 3);
  for (let i = 0; i < vertices.length; i += 1) {
    const point = vertices[i];
    if (!Array.isArray(point) || point.length < 3) return null;
    const x = Number(point[0]);
    const y = Number(point[1]);
    const z = Number(point[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    const base = i * 3;
    out[base] = x;
    out[base + 1] = y;
    out[base + 2] = z;
  }
  return out;
}

// Convert triangle/quad face arrays or flat typed index buffers into a single
// flat Uint32Array without intermediate .flatMap() tuple allocations.
export function toFlatTriangleIndices(faces) {
  if (isNumericView(faces)) {
    if (faces.length === 0) return null;
    return faces instanceof Uint32Array || faces instanceof Uint16Array ? faces : new Uint32Array(faces);
  }
  if (!Array.isArray(faces) || faces.length === 0) return null;
  if (typeof faces[0] === "number") {
    const out = new Uint32Array(faces.length);
    for (let i = 0; i < faces.length; i += 1) out[i] = faces[i];
    return out;
  }
  let total = 0;
  for (let i = 0; i < faces.length; i += 1) {
    const face = faces[i];
    if (Array.isArray(face)) total += face.length === 4 ? 6 : face.length;
    else total += 1;
  }
  const out = new Uint32Array(total);
  let cursor = 0;
  for (let i = 0; i < faces.length; i += 1) {
    const face = faces[i];
    if (Array.isArray(face)) {
      if (face.length === 4) {
        out[cursor++] = face[0];
        out[cursor++] = face[1];
        out[cursor++] = face[2];
        out[cursor++] = face[0];
        out[cursor++] = face[2];
        out[cursor++] = face[3];
      } else {
        for (let j = 0; j < face.length; j += 1) out[cursor++] = face[j];
      }
    } else {
      out[cursor++] = face;
    }
  }
  return out;
}

export function toFlatEdgeIndices(edges) {
  if (isNumericView(edges)) {
    if (edges.length === 0) return null;
    return edges instanceof Uint32Array || edges instanceof Uint16Array ? edges : new Uint32Array(edges);
  }
  if (!Array.isArray(edges) || edges.length === 0) return null;
  if (typeof edges[0] === "number") {
    const out = new Uint32Array(edges.length);
    for (let i = 0; i < edges.length; i += 1) out[i] = edges[i];
    return out;
  }
  let total = 0;
  for (let i = 0; i < edges.length; i += 1) total += Array.isArray(edges[i]) ? edges[i].length : 1;
  const out = new Uint32Array(total);
  let cursor = 0;
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    if (Array.isArray(edge)) {
      for (let j = 0; j < edge.length; j += 1) out[cursor++] = edge[j];
    } else {
      out[cursor++] = edge;
    }
  }
  return out;
}

export function numericPoints(points) {
  if (isNumericView(points)) {
    if (points.length < 3 || points.length % 3 !== 0) return [];
    const result = [];
    for (let i = 0; i < points.length; i += 3) {
      const x = Number(points[i]);
      const y = Number(points[i + 1]);
      const z = Number(points[i + 2]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) result.push([x, y, z]);
    }
    return result;
  }
  return Array.isArray(points) ? points.map(numericPoint).filter(Boolean) : [];
}

export function numericPoint(point) {
  if (!Array.isArray(point) || point.length < 3) {
    return null;
  }
  const values = point.slice(0, 3).map(Number);
  return values.every(Number.isFinite) ? values : null;
}

export function opacityForConfig(config, fallback) {
  const value = Number(config.opacity);
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

export function parseColor(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(normalized)) {
    return null;
  }
  return Number.parseInt(normalized, 16);
}

export function darkenColor(color) {
  const value = new THREE.Color(color);
  value.multiplyScalar(0.65);
  return value;
}

export function readPoints(points) {
  if (isNumericView(points)) {
    if (points.length < 3 || points.length % 3 !== 0) return [];
    const result = [];
    for (let i = 0; i < points.length; i += 3) {
      const x = Number(points[i]);
      const y = Number(points[i + 1]);
      const z = Number(points[i + 2]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        result.push(new THREE.Vector3(x, y, z));
      }
    }
    return result;
  }
  if (!Array.isArray(points)) {
    return [];
  }
  return points.map(readPoint).filter(Boolean);
}

export function readPoint(point) {
  if (!Array.isArray(point) || point.length < 3) {
    return null;
  }
  const values = point.slice(0, 3).map(Number);
  if (!values.every(Number.isFinite)) {
    return null;
  }
  return new THREE.Vector3(values[0], values[1], values[2]);
}

export function normalizeBounds(bounds) {
  if (!Array.isArray(bounds) || bounds.length !== 6) {
    return null;
  }
  const values = bounds.map(Number);
  if (!values.every(Number.isFinite)) {
    return null;
  }
  return [
    Math.min(values[0], values[3]),
    Math.min(values[1], values[4]),
    Math.min(values[2], values[5]),
    Math.max(values[0], values[3]),
    Math.max(values[1], values[4]),
    Math.max(values[2], values[5])
  ];
}

export function mergeAssetBounds(assets) {
  const bounds = assets.map((asset) => normalizeBounds(asset.bounds)).filter(Boolean);
  if (bounds.length === 0) {
    return [-1, -1, -1, 1, 1, 1];
  }
  return bounds.reduce(
    (merged, current) => [
      Math.min(merged[0], current[0]),
      Math.min(merged[1], current[1]),
      Math.min(merged[2], current[2]),
      Math.max(merged[3], current[3]),
      Math.max(merged[4], current[4]),
      Math.max(merged[5], current[5])
    ],
    bounds[0]
  );
}

export function centerOfBounds(bounds) {
  const normalized = normalizeBounds(bounds);
  if (!normalized) {
    return null;
  }
  return new THREE.Vector3(
    (normalized[0] + normalized[3]) / 2,
    (normalized[1] + normalized[4]) / 2,
    (normalized[2] + normalized[5]) / 2
  );
}

export function sizeOfBounds(bounds) {
  const normalized = normalizeBounds(bounds) ?? [-1, -1, -1, 1, 1, 1];
  return new THREE.Vector3(
    Math.max(normalized[3] - normalized[0], 1e-6),
    Math.max(normalized[4] - normalized[1], 1e-6),
    Math.max(normalized[5] - normalized[2], 1e-6)
  );
}

export function radiusFromBounds(bounds, fallback) {
  const size = sizeOfBounds(bounds);
  const radius = Math.min(size.x, size.y, size.z) / 2;
  return radius > 1e-6 ? radius : fallback;
}

export function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function invalidAsset(asset, message) {
  return {
    diagnostic: {
      assetId: asset.id,
      code: "renderer.invalid_asset",
      message,
      severity: "error"
    },
    format: asset.format,
    object: null
  };
}
