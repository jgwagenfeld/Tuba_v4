import * as THREE from "three";
import { textTextureSize } from "../sceneBudget.js";
import { invalidAsset, positiveNumber, readPoint, worldUnitsPerPixel } from "./bounds.js";

// Value labels are the F = / q = / μ = / Δ badges the load and support glyphs carry
// as child sprites. They are hidden in place, so turning them off costs no
// rebuild; the list is gathered once per graph.
export function applyValueLabelVisibility(graph, visible) {
  graph.valueLabels ??= collectValueLabels(graph.root);
  for (const sprite of graph.valueLabels) {
    // The contact-state icon is the badge's stand-in: shown exactly when the
    // values are hidden.
    sprite.visible = sprite.userData.supportPart === "friction-state" ? !visible : visible;
  }
}

// Value labels keep one on-screen height at any zoom. At a fixed world size they
// grew with every zoom step until they covered the detail being zoomed into.
// sizeAttenuation cannot do this: it only acts under a perspective camera.
const VALUE_LABEL_HEIGHT_PX = 20;

export function scaleValueLabels(graph, viewport) {
  graph.valueLabels ??= collectValueLabels(graph.root);
  const height = VALUE_LABEL_HEIGHT_PX * worldUnitsPerPixel(graph, viewport);
  for (const sprite of graph.valueLabels) sprite.scale.set(height * sprite.userData.aspect, height, 1);
}

// Value labels are screen-sized (scaleValueLabels), so their world size is the
// current zoom's - or a sprite's default 1 m before the first draw. Anything that
// measures a body in world units (a fit, a selection outline, a glyph's ground
// plate) counts a label by its anchor alone.
export function measuredWithoutLabels(objects, measure) {
  const labels = objects.flatMap((object) => collectValueLabels(object));
  const scales = labels.map((label) => label.scale.clone());
  for (const label of labels) label.scale.setScalar(0);
  try {
    return measure();
  } finally {
    labels.forEach((label, index) => label.scale.copy(scales[index]));
  }
}

export function collectValueLabels(root) {
  const labels = [];
  root?.traverse((object) => {
    const part = object.userData?.supportPart;
    if (object.userData?.loadPart === "load-badge" || part === "friction-badge" || part === "friction-state") labels.push(object);
  });
  return labels;
}

export function createLabel(asset, config, format, state) {
  const text = typeof config.text === "string" ? config.text : "";
  const point = readPoint(config.position);
  const height = positiveNumber(config.height);
  if (!text || !point || !height) return invalidAsset(asset, "Label assets require text, position, and a positive height.");
  const canvas = state.canvasFactory?.();
  const context = canvas?.getContext?.("2d");
  if (!context) return invalidAsset(asset, "Label rendering requires a 2D canvas context.");
  const fontSize = 64;
  const padding = 18;
  context.font = `600 ${fontSize}px sans-serif`;
  const dimensions = textTextureSize(text, context.measureText(text).width + padding * 2,
    fontSize + padding * 2, state.textureBudget);
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  context.font = `600 ${fontSize}px sans-serif`;
  context.fillStyle = "rgba(15, 23, 42, 0.86)";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#ffffff";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, canvas.width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.position.copy(point);
  sprite.scale.set(height * canvas.width / canvas.height, height, 1);
  sprite.renderOrder = 1100;
  sprite.name = asset.id;
  sprite.userData.pickable = false;
  return { format, object: sprite };
}

export function createFrictionBadgeSprite(text, position, state, status = null, overLimit = false) {
  const canvasFactory = state?.canvasFactory ?? (() => globalThis.document?.createElement?.("canvas"));
  const canvas = canvasFactory();
  if (!canvas) return null;
  const context = canvas.getContext?.("2d");
  if (!context) return null;

  const fontSize = 44;
  const padX = 22;
  const padY = 12;
  context.font = `600 ${fontSize}px "IBM Plex Mono", monospace, sans-serif`;
  const textWidth = context.measureText ? context.measureText(text).width : 110;
  const dimensions = textTextureSize(text, textWidth + padX * 2, fontSize + padY * 2, state.textureBudget);
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;

  context.font = `600 ${fontSize}px "IBM Plex Mono", monospace, sans-serif`;

  let borderColor = "rgba(245, 158, 11, 0.8)";
  let textColor = "#fef3c7";
  let bgColor = "rgba(15, 23, 42, 0.88)";

  if (overLimit) {
    borderColor = "rgba(220, 38, 38, 0.9)";
    textColor = "#fecaca";
  } else if (status === "sticking") {
    borderColor = "rgba(59, 130, 246, 0.85)";
    textColor = "#dbeafe";
  } else if (status === "sliding") {
    borderColor = "rgba(20, 184, 166, 0.85)";
    textColor = "#ccfbf1";
  } else if (status === "open") {
    borderColor = "rgba(148, 163, 184, 0.7)";
    textColor = "#cbd5e1";
  }

  context.fillStyle = bgColor;
  const radius = 10;
  if (typeof context.roundRect === "function") {
    context.beginPath();
    context.roundRect(0, 0, canvas.width, canvas.height, radius);
    context.fill();
    context.strokeStyle = borderColor;
    context.lineWidth = 3;
    context.stroke();
  } else {
    context.fillRect(0, 0, canvas.width, canvas.height);
  }

  context.fillStyle = textColor;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, canvas.width / 2, canvas.height / 2 + 1);

  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.SpriteMaterial({
    map: texture,
    depthTest: false,
    depthWrite: false,
    transparent: true
  });
  const sprite = new THREE.Sprite(material);
  sprite.position.copy(position);
  // Sized on screen at draw time (scaleValueLabels).
  sprite.userData.aspect = canvas.width / canvas.height;
  sprite.renderOrder = 1100;
  sprite.userData.supportPart = "friction-badge";
  return sprite;
}

export function createLoadBadgeSprite(text, position, state, kind = "force") {
  const canvasFactory = state?.canvasFactory ?? (() => globalThis.document?.createElement?.("canvas"));
  const canvas = canvasFactory();
  if (!canvas) return null;
  const context = canvas.getContext?.("2d");
  if (!context) return null;

  const fontSize = 44;
  const padX = 22;
  const padY = 12;
  context.font = `600 ${fontSize}px "IBM Plex Mono", monospace, sans-serif`;
  const textWidth = context.measureText ? context.measureText(text).width : 110;
  const dimensions = textTextureSize(text, textWidth + padX * 2, fontSize + padY * 2, state.textureBudget);
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;

  context.font = `600 ${fontSize}px "IBM Plex Mono", monospace, sans-serif`;

  let borderColor = "rgba(59, 130, 246, 0.85)";
  let textColor = "#dbeafe";
  const bgColor = "rgba(15, 23, 42, 0.90)";

  if (kind === "moment") {
    borderColor = "rgba(20, 184, 166, 0.85)";
    textColor = "#ccfbf1";
  } else if (kind === "line_load") {
    borderColor = "rgba(2, 132, 199, 0.85)";
    textColor = "#e0f2fe";
  } else if (kind === "prescribed") {
    // Achromatic: the badge reads the same in Build and Review, where hue is
    // spent on input vs result and a support speaks in shape.
    borderColor = "rgba(212, 212, 212, 0.85)";
    textColor = "#f5f5f5";
  }

  context.fillStyle = bgColor;
  const radius = 10;
  if (typeof context.roundRect === "function") {
    context.beginPath();
    context.roundRect(0, 0, canvas.width, canvas.height, radius);
    context.fill();
    context.strokeStyle = borderColor;
    context.lineWidth = 3;
    context.stroke();
  } else {
    context.fillRect(0, 0, canvas.width, canvas.height);
  }

  context.fillStyle = textColor;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, canvas.width / 2, canvas.height / 2 + 1);

  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.SpriteMaterial({
    map: texture,
    depthTest: false,
    depthWrite: false,
    transparent: true
  });
  const sprite = new THREE.Sprite(material);
  sprite.position.copy(position);
  // Sized on screen at draw time (scaleValueLabels).
  sprite.userData.aspect = canvas.width / canvas.height;
  sprite.renderOrder = 1100;
  sprite.name = `${kind}-badge`;
  sprite.userData.loadPart = "load-badge";
  sprite.userData.pickable = false;
  return sprite;
}

export function formatMagnitudeWithPrefix(prefix, val, baseUnit) {
  let displayVal = val;
  let unit = baseUnit;
  if (val >= 1000) {
    displayVal = val / 1000;
    unit = baseUnit === "N" ? "kN" : baseUnit === "N·m" ? "kN·m" : "kN/m";
  }
  let str;
  if (Math.abs(displayVal - Math.round(displayVal)) < 1e-4) {
    str = String(Math.round(displayVal));
  } else {
    str = displayVal.toFixed(displayVal < 10 ? 1 : 1);
    if (str.endsWith(".0")) str = str.slice(0, -2);
  }
  return `${prefix} = ${str} ${unit}`;
}

export function formatLoadBadgeText(kind, config) {
  if (config.badge_text) return String(config.badge_text);
  if (kind === "force") {
    if (config.vector_kind !== "force" && config.quantity !== "force" && !config.source?.includes("applied_loads")) {
      return null;
    }
    const components = Array.isArray(config.components) ? config.components.map(Number) : null;
    let mag = Number(config.magnitude);
    if (!Number.isFinite(mag) && components) {
      mag = Math.hypot(...components);
    }
    if (!Number.isFinite(mag) || mag <= 0) return null;
    return formatMagnitudeWithPrefix("F", mag, "N");
  }
  if (kind === "moment") {
    if (config.vector_kind !== "moment" && config.quantity !== "moment" && !String(config.result_type ?? "").endsWith("_moment")) {
      return null;
    }
    const components = Array.isArray(config.components) ? config.components.map(Number) : null;
    let mag = Number(config.magnitude);
    if (!Number.isFinite(mag) && components) {
      mag = Math.hypot(...components);
    }
    if (!Number.isFinite(mag) || mag <= 0) return null;
    return formatMagnitudeWithPrefix("M", mag, "N·m");
  }
  if (kind === "line_load") {
    const val = Number(config.value_npm ?? config.value);
    if (!Number.isFinite(val) || Math.abs(val) <= 0) return null;
    return formatMagnitudeWithPrefix("q", Math.abs(val), "N/m");
  }
  return null;
}
