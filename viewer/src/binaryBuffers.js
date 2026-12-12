import { SCENE_LIMITS, SceneBudgetError } from "./sceneBudget.js";

const DTYPE_CONSTRUCTORS = Object.freeze({
  float32: Float32Array,
  float64: Float64Array,
  uint32: Uint32Array
});

function isSafeRelativeBufferUri(uri) {
  if (typeof uri !== "string" || !uri.length) return false;
  if (uri.startsWith("/") || uri.includes("\\") || uri.includes("://")) return false;
  const parts = uri.split("/");
  return parts.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

function isBufferViewRef(value) {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    typeof value.$buffer_view === "string"
  );
}

/**
 * Fetch and validate all declared binary scene buffers and construct zero-copy
 * TypedArray views for each declared buffer_view.
 */
export async function loadBinaryBufferViews(scene, readBytes, budget = {}) {
  const buffers = Array.isArray(scene?.buffers) ? scene.buffers : [];
  const bufferViews = Array.isArray(scene?.buffer_views) ? scene.buffer_views : [];
  if (buffers.length === 0 && bufferViews.length === 0) {
    return new Map();
  }

  const bufferById = new Map();
  for (const descriptor of buffers) {
    if (!descriptor || typeof descriptor !== "object" || typeof descriptor.id !== "string" || !descriptor.id) {
      throw new Error("Binary buffer descriptor requires a non-empty string id.");
    }
    if (bufferById.has(descriptor.id)) {
      throw new Error(`Duplicate binary buffer id '${descriptor.id}'.`);
    }
    if (!isSafeRelativeBufferUri(descriptor.uri)) {
      throw new Error(`Unsafe binary buffer URI '${descriptor.uri}'.`);
    }
    if (!Number.isInteger(descriptor.byte_length) || descriptor.byte_length < 0) {
      throw new Error(`Binary buffer '${descriptor.id}' requires a non-negative integer byte_length.`);
    }
    const rawBytes = await readBytes(descriptor.uri);
    if (rawBytes.byteLength !== descriptor.byte_length) {
      throw new Error(
        `Binary buffer '${descriptor.id}' byte length mismatch: expected ${descriptor.byte_length}, got ${rawBytes.byteLength}.`
      );
    }
    bufferById.set(descriptor.id, rawBytes);
  }

  const viewMap = new Map();
  budget.values ??= 0;
  for (const view of bufferViews) {
    if (!view || typeof view !== "object" || typeof view.id !== "string" || !view.id) {
      throw new Error("Binary buffer_view requires a non-empty string id.");
    }
    if (viewMap.has(view.id)) {
      throw new Error(`Duplicate binary buffer_view id '${view.id}'.`);
    }
    const rawBytes = bufferById.get(view.buffer);
    if (!rawBytes) {
      throw new Error(`Binary buffer_view '${view.id}' references unknown buffer '${view.buffer}'.`);
    }
    const TypedArrayCtor = DTYPE_CONSTRUCTORS[view.dtype];
    if (!TypedArrayCtor) {
      throw new Error(`Binary buffer_view '${view.id}' has unsupported dtype '${view.dtype}'.`);
    }
    const elemBytes = TypedArrayCtor.BYTES_PER_ELEMENT;
    const byteOffset = view.byte_offset;
    const byteLength = view.byte_length;
    const count = view.count;
    const components = view.components;
    if (
      !Number.isInteger(byteOffset) || byteOffset < 0 ||
      !Number.isInteger(byteLength) || byteLength < 0 ||
      !Number.isInteger(count) || count < 0 ||
      !Number.isInteger(components) || components < 1 || components > 4
    ) {
      throw new Error(`Binary buffer_view '${view.id}' has invalid offset, length, count, or components.`);
    }
    const totalScalars = count * components;
    if (byteLength !== totalScalars * elemBytes) {
      throw new Error(`Binary buffer_view '${view.id}' byte_length does not match count * components * itemsize.`);
    }
    if ((rawBytes.byteOffset + byteOffset) % elemBytes !== 0) {
      throw new Error(`Binary buffer_view '${view.id}' byte_offset ${byteOffset} is not aligned to ${elemBytes} bytes.`);
    }
    if (byteOffset + byteLength > rawBytes.byteLength) {
      throw new Error(`Binary buffer_view '${view.id}' exceeds buffer '${view.buffer}' bounds.`);
    }
    budget.values += totalScalars;
    if (!Number.isFinite(budget.values) || budget.values > SCENE_LIMITS.values) {
      throw new SceneBudgetError(`values exceeds ${SCENE_LIMITS.values}.`);
    }
    viewMap.set(view.id, new TypedArrayCtor(rawBytes.buffer, rawBytes.byteOffset + byteOffset, totalScalars));
  }

  return viewMap;
}

/**
 * Replace ``{"$buffer_view": id}`` references in an asset or payload's
 * generation_config with their zero-copy TypedArray views.
 */
export function hydrateConfigBufferViews(config, viewMap) {
  if (!config || typeof config !== "object" || Array.isArray(config)) return config;
  for (const [key, value] of Object.entries(config)) {
    if (isBufferViewRef(value)) {
      const view = viewMap.get(value.$buffer_view);
      if (!view) {
        throw new Error(`Unknown binary buffer_view '${value.$buffer_view}' referenced by '${key}'.`);
      }
      config[key] = view;
    }
  }
  return config;
}

export function hydrateAssetsAndPayloads(assets, payloads, viewMap) {
  if (!viewMap || viewMap.size === 0) return;
  for (const asset of assets ?? []) {
    if (asset?.generation_config) hydrateConfigBufferViews(asset.generation_config, viewMap);
  }
  for (const payload of payloads ?? []) {
    if (payload?.generation_config) hydrateConfigBufferViews(payload.generation_config, viewMap);
  }
}
