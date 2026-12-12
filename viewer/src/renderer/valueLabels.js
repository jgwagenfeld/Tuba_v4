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
  const labels = objects.flatMap((object) => collectAllSprites(object));
  const scales = labels.map((label) => label.scale.clone());
  const positions = labels.map((label) => label.position.clone());
  for (const label of labels) {
    if (label.userData?.anchorPosition) label.position.copy(label.userData.anchorPosition);
    label.scale.setScalar(0);
  }
  try {
    return measure();
  } finally {
    labels.forEach((label, index) => {
      label.scale.copy(scales[index]);
      label.position.copy(positions[index]);
    });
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

function collectAllSprites(root) {
  const sprites = [];
  root?.traverse((object) => {
    if (object.isSprite) sprites.push(object);
  });
  return sprites;
}

function isSpriteDrawn(sprite) {
  if (!sprite?.isSprite || !sprite.visible || sprite.material?.visible === false) return false;
  for (let node = sprite.parent; node; node = node.parent) {
    if (node.visible === false) return false;
  }
  return true;
}

function labelPriority(sprite) {
  let score = 0;
  for (let node = sprite; node; node = node.parent) {
    if (node.userData?.hovered) score = Math.max(score, 4);
    else if (node.userData?.selected) score = Math.max(score, 3);
  }
  if (score > 0) return score;
  if (sprite.userData?.supportPart === "friction-badge" || sprite.userData?.supportPart === "friction-state") return 2;
  if (sprite.userData?.loadPart === "load-badge") return 1;
  return 0;
}

// Screen-space collision avoidance for 3D badges and scene labels. Keeps every
// sprite at its true 3D anchor when clear, and nudges overlapping boxes apart
// cleanly in screen space while returning leader-line anchors for displaced labels.
export function declutterValueLabels(graph, camera, viewport) {
  if (!graph?.root || !camera || !viewport?.width || !viewport?.height) return [];
  graph.allSprites ??= collectAllSprites(graph.root);
  if (graph.allSprites.length === 0) return [];

  camera.updateMatrixWorld(true);
  graph.root.updateMatrixWorld(true);

  const w = viewport.width;
  const h = viewport.height;
  const baseWpp = worldUnitsPerPixel(graph, viewport);
  const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
  const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion).normalize();
  const camDir = camera.getWorldDirection(new THREE.Vector3());
  const fovTan = camera.isPerspectiveCamera ? Math.tan(THREE.MathUtils.degToRad((camera.fov || 38) / 2)) : 0;

  const entries = [];
  for (const sprite of graph.allSprites) {
    if (!sprite.userData.anchorPosition) {
      sprite.userData.anchorPosition = sprite.position.clone();
    } else {
      sprite.position.copy(sprite.userData.anchorPosition);
    }
    if (!isSpriteDrawn(sprite)) continue;
    sprite.updateMatrixWorld();
    const anchorWorld = new THREE.Vector3();
    sprite.getWorldPosition(anchorWorld);
    const projected = anchorWorld.clone().project(camera);
    if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y) || projected.z < -1 || projected.z > 1) continue;
    const ax = (projected.x + 1) * w * 0.5;
    const ay = (1 - projected.y) * h * 0.5;
    let pixelScale = baseWpp;
    if (camera.isPerspectiveCamera) {
      const depth = Math.max(anchorWorld.clone().sub(camera.position).dot(camDir), 0.05);
      pixelScale = (2 * depth * fovTan) / h;
    }
    const isValueBadge = Boolean(
      sprite.userData?.loadPart === "load-badge" ||
      sprite.userData?.supportPart === "friction-badge" ||
      sprite.userData?.supportPart === "friction-state"
    );
    const boxH = isValueBadge
      ? VALUE_LABEL_HEIGHT_PX
      : Math.max(14, Math.min(48, sprite.scale.y / Math.max(pixelScale, 1e-6)));
    const aspect = sprite.userData.aspect || (sprite.scale.y > 0 ? sprite.scale.x / sprite.scale.y : 3);
    const boxW = Math.max(18, boxH * aspect);
    if (ax + boxW * 0.5 < -20 || ax - boxW * 0.5 > w + 20 || ay + boxH * 0.5 < -20 || ay - boxH * 0.5 > h + 20) {
      continue;
    }
    entries.push({
      sprite,
      anchorWorld,
      ax,
      ay,
      x: ax,
      y: ay,
      halfW: boxW * 0.5 + 3,
      halfH: boxH * 0.5 + 3,
      pixelScale,
      priority: labelPriority(sprite)
    });
  }

  if (entries.length < 2) return [];

  // Higher priority and upper labels hold position better; lower ones yield downward/outward.
  entries.sort((a, b) => (b.priority - a.priority) || (a.ay - b.ay) || (a.ax - b.ax));

  const MAX_SHIFT = 128;
  const PAD_X = 12;
  const PAD_Y = 12;
  const ITERATIONS = 14;
  for (let iter = 0; iter < ITERATIONS; iter += 1) {
    let anyOverlap = false;
    for (let i = 0; i < entries.length; i += 1) {
      const a = entries[i];
      for (let j = i + 1; j < entries.length; j += 1) {
        const b = entries[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = (a.halfW + b.halfW) - Math.abs(dx);
        const overlapY = (a.halfH + b.halfH) - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;
        anyOverlap = true;
        // Prefer vertical separation for wide text pills unless horizontal is much smaller.
        const weightA = a.priority > b.priority ? 0.18 : 0.45;
        const weightB = 1 - weightA;
        if (overlapY <= overlapX * 1.35) {
          const dir = dy === 0 ? ((i + j) % 2 === 0 ? 1 : -1) : Math.sign(dy);
          const push = overlapY + 1;
          a.y -= dir * push * weightA;
          b.y += dir * push * weightB;
        } else {
          const dir = dx === 0 ? ((i + j) % 2 === 0 ? 1 : -1) : Math.sign(dx);
          const push = overlapX + 1;
          a.x -= dir * push * weightA;
          b.x += dir * push * weightB;
        }
      }
    }
    for (const entry of entries) {
      const sdx = entry.x - entry.ax;
      const sdy = entry.y - entry.ay;
      const dist = Math.hypot(sdx, sdy);
      if (dist > MAX_SHIFT) {
        entry.x = entry.ax + (sdx / dist) * MAX_SHIFT;
        entry.y = entry.ay + (sdy / dist) * MAX_SHIFT;
      }
      entry.x = THREE.MathUtils.clamp(entry.x, PAD_X + entry.halfW, Math.max(PAD_X + entry.halfW, w - PAD_X - entry.halfW));
      entry.y = THREE.MathUtils.clamp(entry.y, PAD_Y + entry.halfH, Math.max(PAD_Y + entry.halfH, h - PAD_Y - entry.halfH));
    }
    if (!anyOverlap) break;
  }

  const leaders = [];
  const invParent = new THREE.Matrix4();
  const nextWorld = new THREE.Vector3();
  for (const entry of entries) {
    const dxPx = entry.x - entry.ax;
    const dyPx = entry.y - entry.ay;
    const shiftPx = Math.hypot(dxPx, dyPx);
    if (shiftPx < 1) continue;
    nextWorld
      .copy(entry.anchorWorld)
      .addScaledVector(camRight, dxPx * entry.pixelScale)
      .addScaledVector(camUp, -dyPx * entry.pixelScale);
    if (entry.sprite.parent) {
      invParent.copy(entry.sprite.parent.matrixWorld).invert();
      entry.sprite.position.copy(nextWorld.applyMatrix4(invParent));
    } else {
      entry.sprite.position.copy(nextWorld);
    }
    entry.sprite.updateMatrixWorld();
    if (shiftPx >= 7) {
      leaders.push({
        anchorX: entry.ax,
        anchorY: entry.ay,
        labelX: entry.x,
        labelY: entry.y,
        halfW: entry.halfW - 3,
        halfH: entry.halfH - 3
      });
    }
  }
  return leaders;
}

export function createHudOverlay(canvas) {
  const overlay = canvas.ownerDocument?.createElement?.("canvas");
  const context = overlay?.getContext?.("2d");
  if (!overlay || !context || !canvas.parentElement) return { canvas: null, context: null, sourceCanvas: null };
  overlay.dataset.hudOverlay = "";
  canvas.insertAdjacentElement("afterend", overlay);
  return { canvas: overlay, context, sourceCanvas: canvas };
}

export function drawHudLeaderLines(overlay, leaders = [], backdropId = "light") {
  if (!overlay?.canvas || !overlay.context) return;
  const sourceCanvas = overlay.sourceCanvas ?? overlay.canvas.previousElementSibling;
  if (!sourceCanvas) return;
  const dpr = Math.min(globalThis.devicePixelRatio ?? 1, 2);
  const cssW = Math.max(1, Math.floor(sourceCanvas.clientWidth || sourceCanvas.width || 1));
  const cssH = Math.max(1, Math.floor(sourceCanvas.clientHeight || sourceCanvas.height || 1));
  const targetW = Math.max(1, Math.floor(cssW * dpr));
  const targetH = Math.max(1, Math.floor(cssH * dpr));
  if (overlay.canvas.width !== targetW || overlay.canvas.height !== targetH) {
    overlay.canvas.width = targetW;
    overlay.canvas.height = targetH;
  }
  const { context } = overlay;
  context.save();
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, cssW, cssH);
  if (!leaders.length) {
    context.restore();
    return;
  }
  const isDark = backdropId === "dark";
  context.strokeStyle = isDark ? "rgba(148, 163, 184, 0.72)" : "rgba(51, 65, 85, 0.58)";
  context.fillStyle = isDark ? "#5ed8e5" : "#0f172a";
  context.lineWidth = 1.25;
  for (const leader of leaders) {
    // Clip line end to the label box boundary so it connects cleanly to the pill edge.
    const dx = leader.anchorX - leader.labelX;
    const dy = leader.anchorY - leader.labelY;
    const scaleX = Math.abs(dx) > 1e-3 ? leader.halfW / Math.abs(dx) : Infinity;
    const scaleY = Math.abs(dy) > 1e-3 ? leader.halfH / Math.abs(dy) : Infinity;
    const t = Math.min(1, Math.min(scaleX, scaleY));
    const edgeX = leader.labelX + dx * t;
    const edgeY = leader.labelY + dy * t;
    context.beginPath();
    context.moveTo(leader.anchorX, leader.anchorY);
    context.lineTo(edgeX, edgeY);
    context.stroke();
    context.beginPath();
    context.arc(leader.anchorX, leader.anchorY, 2.4, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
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
  sprite.userData.anchorPosition = point.clone();
  sprite.userData.aspect = canvas.width / canvas.height;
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
  sprite.userData.anchorPosition = position.clone();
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
  sprite.userData.anchorPosition = position.clone();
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
