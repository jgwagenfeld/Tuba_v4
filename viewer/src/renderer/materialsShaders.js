import * as THREE from "three";
import { sceneStage } from "../workflowState.js";
import {
  colorForScalarValue,
  fieldBodyState,
  getObjectScalarColor,
  getResultVectorScale,
  getScalarLegend
} from "../resultReview.js";
import {
  bodyOpacityForObjectIds,
  hasSubpointValue,
  subpointModeSpec,
  subpointThreshold,
  subpointThresholdValue
} from "../bodies.js";
import { getModelObjectColor } from "../modelColoring.js";
import {
  REFERENCE_GEOMETRY_COLOR,
  REFERENCE_GEOMETRY_OPACITY,
  isInspectionDiagnosticSource,
  isNumericView,
  numericPoint,
  opacityForConfig,
  parseColor
} from "./bounds.js";
import { isUndeformedReferenceConfig, scaleVisualDeformationConfig } from "./deformationMorph.js";

// A point sprite drawn as a lit ball: square sprites read as noise in a dense cloud.
export const SIZING_SAMPLE_PX = 9;
export const FE_NODE_PX = 4;

// Gmsh's Mesh.ColorCarousel=1: every geometric entity (here a member or a
// model node) gets one of Mesh.Color.Zero..Nineteen, its elements and nodes alike.
const GMSH_CAROUSEL = [0xff7800, 0x00ff84, 0xffa000, 0x00ffc0, 0xffc800, 0x00d8ff, 0xfff000, 0x00b0ff, 0xe4ff00, 0x0074ff,
  0xbcff00, 0x004cff, 0x94ff00, 0x1800ff, 0x6cff00, 0x5400ff, 0x44ff00, 0x6800ff, 0x00ff34, 0xb800ff];

export const GMSH_COLORED_SOURCES = new Set(["tuba.analysis_mesh.node", "tuba.analysis_mesh.element"]);

// Subtle architectural diagonal hatch in screen space over a body the active
// field has no value for. Kept light and widely spaced so structural frames
// recede behind stressed pipes instead of competing with moiré.
const NO_RESULT_HATCH = Object.freeze({ period: 14, width: 1.5, color: [0.56, 0.63, 0.72], alpha: 0.28 });

// Curated engineering viewport backdrops. "light" is the print-ready default;
// "slate" gives high contrast to BOTH ends of cividis (dark navy and bright
// yellow); "dark" matches the graphite shell for prolonged CAD review.
export const VIEWPORT_BACKDROPS = Object.freeze({
  light: Object.freeze({
    id: "light",
    label: "Light",
    background: 0xf8fafc,
    gridCenter: 0xb8c2d0,
    gridMinor: 0xe1e7ef,
    outlineStrength: 2
  }),
  slate: Object.freeze({
    id: "slate",
    label: "Slate",
    background: 0xdce3ec,
    gridCenter: 0x9aa8ba,
    gridMinor: 0xc5d0de,
    outlineStrength: 2.2
  }),
  dark: Object.freeze({
    id: "dark",
    label: "Dark",
    background: 0x131a21,
    gridCenter: 0x324252,
    gridMinor: 0x202b36,
    outlineStrength: 2.6
  })
});

export function resolveViewportBackdrop(backdropId) {
  return VIEWPORT_BACKDROPS[backdropId] ?? VIEWPORT_BACKDROPS.light;
}

export function prepareAssetRenderConfig(asset, payload = {}, state = {}) {
  const config = {
    ...(payload.generation_config ?? {}),
    ...(asset.generation_config ?? {})
  };
  if (isInspectionDiagnosticSource(config.source)) return config;
  if (String(asset.format ?? "").toLowerCase() !== "tuyau_subpoint_glyphs") {
    const scalarValueIds = [config.node_id, ...(config.node_ids ?? []), config.element_id && `object:element:${config.element_id}`].filter(Boolean).map(String);
    const scalarColor = getObjectScalarColor(state, asset.object_ids ?? [], scalarValueIds);
    const bodyState = scalarColor === null ? fieldBodyState(state, asset.object_ids ?? [], scalarValueIds) : null;
    if (scalarColor !== null) {
      config.color = scalarColor;
    } else if (bodyState) {
      config.color = REFERENCE_GEOMETRY_COLOR;
      config.opacity = REFERENCE_GEOMETRY_OPACITY;
      config.transparent = true;
      config.reference_geometry = true;
      config.no_result = bodyState === "no_result";
    } else if (!(GMSH_COLORED_SOURCES.has(config.source) && (state.modelColorBy ?? "default") === "default")) {
      // The default member tint (grey beams, route-coloured pipes) would paint
      // over the mesh's own per-entity colours; a chosen colour-by still applies.
      const modelColor = getModelObjectColor(state, asset.object_ids ?? []);
      if (modelColor !== null) {
        config.color = parseColor(modelColor) ?? modelColor;
      }
    }
  }
  if (isUndeformedReferenceConfig(asset, config, state)) {
    config.color = REFERENCE_GEOMETRY_COLOR;
    config.opacity = REFERENCE_GEOMETRY_OPACITY;
    config.transparent = true;
    config.reference_geometry = true;
    // The undeformed shape of a body whose solved shape is drawn: a reference,
    // not a member missing its result.
    config.no_result = false;
  }
  // Per-body opacity is a ceiling, not a multiplier: dimming Geometry must not
  // compound with the ghosting an undeformed reference already carries and
  // drive it to invisible.
  const bodyLimit = bodyOpacityForObjectIds(state, asset.object_ids ?? []);
  if (bodyLimit !== null && bodyLimit < 1) {
    const declared = Number(config.opacity);
    config.opacity = Number.isFinite(declared) ? Math.min(declared, bodyLimit) : bodyLimit;
    config.transparent = true;
  }
  if ((state.supportReactionPresentation || state.searchIterationPresentation) && sceneStage(state) !== 'build' && String(config.source).includes('obstacle')) {
    config.opacity = 0.12; config.transparent = true;
  }
  if (String(asset.format ?? "").toLowerCase() === "vector") {
    return scaleVectorConfig(asset, readableReactionConfig(config, state), state);
  }
  if (String(asset.format ?? "").toLowerCase() === "tuyau_subpoint_glyphs") {
    return subpointDisplayConfig(asset, config, state);
  }
  return scaleVisualDeformationConfig(asset, config, state);
}

function readableReactionConfig(config, state) {
  const kind = config.result_type;
  if (!state.supportReactionPresentation || sceneStage(state) === 'build' || !['reaction_force', 'reaction_moment'].includes(kind) ||
      config.load_case !== state.activeLoadCase || config.result_state_id !== state.activeResultStateId) return config;
  const vector = kind === 'reaction_force' ? config.reaction_force_n : config.reaction_moment_nm;
  if (!Array.isArray(vector) || vector.length !== 3 || !vector.every(Number.isFinite) || !numericPoint(config.start)) return config;
  const values = (state.overlays ?? []).find(o => o.data?.result_type === kind && o.data.load_case === state.activeLoadCase &&
    o.data.result_state_id === state.activeResultStateId)?.data.values ?? {};
  const magnitudes = Object.values(values).filter(v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)).map(v => Math.hypot(...v));
  const magnitude = Math.hypot(...vector), maximum = Math.max(magnitude, ...magnitudes);
  const b = state.bounds;
  const span = Array.isArray(b) && b.length === 6 ? Math.max(1, ...[0, 1, 2].map(i => b[i + 3] - b[i])) : 8;
  // Independent display scales for forces and moments. Minimum visible size
  // is a presentation aid; all labels continue to report the native values.
  const length = span * Math.max(0.08, maximum > 0 ? 0.16 * magnitude / maximum : 0);
  return { ...config, reaction_display: true, display_zero: magnitude < 0.005,
    reference_geometry: false, no_result: false, opacity: 1, transparent: false,
    color: kind === 'reaction_force' ? '#2563eb' : '#f97316',
    end: config.start.map((value, i) => value + (magnitude > 0 ? vector[i] / magnitude * length : 0)) };
}

// How much of the sub-point field reaches the screen, decided from the viewer's
// display mode rather than baked into the bundle: the scene carries every
// measured point, and which of them is a drawing choice. `xray` matters because
// the pipe the points sit in is opaque and hides every wall layer but the outer
// one - so in the mode meant to surface the worst stations, depth testing is
// what would throw them away.
function subpointDisplayConfig(asset, config, state) {
  const xray = subpointModeSpec(state).xray;
  const legendValues = isNumericView(config.values)
    ? config.values
    : Array.isArray(config.values)
      ? config.values.map(Number)
      : [];
  const legend = subpointLegend(config, legendValues, state);
  return {
    ...config,
    xray,
    value_threshold: xray ? subpointThresholdValue(subpointThreshold(state), legend?.range?.max) : null
  };
}

export function materialForAsset(asset, config, options = {}) {
  const opacity = opacityForConfig(config, options.transparent ? 0.48 : 1);
  const transparent = opacity < 1;
  const isReference = Boolean(config.reference_geometry);
  const material = new THREE.MeshStandardMaterial({
    color: colorForAsset(asset, config),
    depthWrite: !transparent,
    envMapIntensity: isReference ? 0.28 : 0.62,
    metalness: isReference ? 0.04 : 0.14,
    opacity,
    roughness: isReference ? 0.72 : 0.46,
    transparent,
    // Reference geometry yields the depth test to anything coincident with it,
    // so where the deformed body has barely moved the coloured surface wins
    // cleanly and the grey shows only where the shape has moved away.
    ...(isReference ? { polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 } : {})
  });
  if (config.no_result) hatchNoResult(material);
  return material;
}

export function meshEdgeMaterial(asset, config, opacity = opacityForConfig(config, 1)) {
  return new THREE.LineBasicMaterial({
    color: 0x1f2937,
    depthWrite: false,
    opacity,
    transparent: opacity < 1
  });
}

// Softer crease lines for ghosted / non-result structural profiles so frame
// members stay legible without forming a dark wireframe cage over stressed runs.
export function memberCornerEdgeMaterial(asset, config, opacity = opacityForConfig(config, 1)) {
  const quiet = Boolean(config.reference_geometry || config.no_result);
  const effectiveOpacity = quiet ? Math.min(0.45, opacity * 0.75) : opacity;
  return new THREE.LineBasicMaterial({
    color: quiet ? 0x64748b : 0x1f2937,
    depthWrite: false,
    opacity: effectiveOpacity,
    transparent: effectiveOpacity < 1
  });
}

function hatchNoResult(material) {
  const { period, width, color, alpha } = NO_RESULT_HATCH;
  material.userData.noResultHatch = true;
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <dithering_fragment>",
      `#include <dithering_fragment>
      float tubaHatch = step(mod(gl_FragCoord.x - gl_FragCoord.y, ${period.toFixed(1)}), ${width.toFixed(1)});
      gl_FragColor = mix(gl_FragColor, vec4(${color.map((c) => c.toFixed(2)).join(", ")}, ${alpha.toFixed(2)}), tubaHatch);`
    );
  };
  material.customProgramCacheKey = () => "tuba-no-result-hatch";
}

// Round point sprites; lit ones read as balls, unlit ones are Gmsh's flat dots.
export function shadeAsBall(material, lit = true) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "outgoingLight = diffuseColor.rgb;",
      `vec2 tubaBall = gl_PointCoord * 2.0 - 1.0;
      float tubaR2 = dot(tubaBall, tubaBall);
      if (tubaR2 > 1.0) discard;
      outgoingLight = diffuseColor.rgb;` + (lit ? `
      vec3 tubaNormal = vec3(tubaBall.x, -tubaBall.y, sqrt(1.0 - tubaR2));
      float tubaLight = 0.5 + 0.5 * max(dot(tubaNormal, normalize(vec3(-0.4, 0.5, 0.8))), 0.0);
      outgoingLight *= tubaLight * mix(1.0, 0.7, smoothstep(0.75, 1.0, tubaR2));` : "")
    );
  };
  material.customProgramCacheKey = () => lit ? "tuba-point-ball" : "tuba-point-dot";
}

function carouselColor(sourceRef) {
  let hash = 0;
  for (const char of sourceRef) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return GMSH_CAROUSEL[hash % GMSH_CAROUSEL.length];
}

export function colorForAsset(asset, config) {
  const explicitColor = parseColor(config.color);
  if (explicitColor !== null) {
    return explicitColor;
  }
  const markerish = config.issue_id || config.clash || asset.id?.includes(":clash:");
  if (markerish) {
    return 0xdc2626;
  }
  const source = String(config.source ?? "");
  if (source === "tuba.support") {
    return 0xf59e0b;
  }
  if (asset.format === "vector") {
    // Off the cividis ramp on purpose. An arrow is not a value: amber sat in
    // the ramp's warm end, so a glyph read as "high", and it collided with both
    // the support colour and the selection highlight.
    return 0xc026d3;
  }
  if (GMSH_COLORED_SOURCES.has(source) && config.source_ref) {
    return carouselColor(String(config.source_ref));
  }
  if (source.includes("analysis_mesh")) {
    return 0x059669;
  }
  if (source.includes("deformed")) {
    return 0x7c3aed;
  }
  if (source.includes("obstacle") || asset.id?.includes(":obstacle:")) {
    return 0x64748b;
  }
  if (asset.format === "aabb" || asset.format === "cuboid") {
    return 0x94a3b8;
  }
  if (asset.format === "line_load_comb") {
    return 0x0284c7;
  }
  return 0x2563eb;
}

export function subpointLegend(config, values, state, asset = null) {
  const stateLegend = getScalarLegend(state);
  const fallbackRange = config.range ?? config.legend?.range ?? rangeForValues(values);
  // The field colouring the scene owns this surface: read it on that field's
  // legend - the one on screen, with any range the reviewer typed - not on the
  // surface's private copy, or a solid and the pipes beside it sit on two scales.
  const owned = (asset?.object_ids ?? []).some((id) => stateLegend?.overlay?.object_ids?.includes(id));
  if (stateLegend?.overlay?.data?.result_type === "tuyau_subpoints" || owned) {
    return stateLegend;
  }
  return {
    field: config.legend?.field ?? "VMIS",
    unit: config.legend?.unit ?? "Pa",
    range: fallbackRange,
    colorMap: config.legend?.color_map ?? "cividis",
    thresholds: config.legend?.thresholds ?? {}
  };
}

export function colorForSubpointValue(value, legend, asset, config) {
  // A station the solver returned no value for is not a cold one. It falls back
  // to the asset's own colour instead of the bottom of the ramp, so an
  // unconverged run reads as "no number here" rather than as zero stress.
  if (!hasSubpointValue(value)) {
    return colorForAsset(asset, config);
  }
  const scalarColor = colorForScalarValue(Number(value), legend);
  return scalarColor ?? colorForAsset(asset, config);
}

function rangeForValues(values) {
  let min = Infinity, max = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return min === Infinity ? { min: 0, max: 1 } : { min, max };
}

function scaleVectorConfig(asset, config, state) {
  const start = numericPoint(config.start);
  const end = numericPoint(config.end);
  if (!start || !end) {
    return config;
  }
  const vectorType = vectorTypeForConfig(asset, config);
  const scale = getResultVectorScale(state, vectorType);
  if (scale === 1) {
    return config;
  }
  return {
    ...config,
    end: start.map((value, index) => value + (end[index] - value) * scale)
  };
}

function vectorTypeForConfig(asset, config) {
  const source = `${asset.id ?? ""} ${config.source ?? ""} ${config.result_type ?? ""} ${config.resultType ?? ""}`.toLowerCase();
  // Moments scale against other moments, never against forces: they are a
  // different physical quantity, and sharing one slider meant a model whose
  // moments are numerically large drew arcs that swallowed the geometry.
  if (config.vector_kind === "moment" || source.includes("moment")) {
    return "moment";
  }
  if (source.includes("reaction") || source.includes("forc_noda")) {
    return "reaction";
  }
  if (source.includes("displacement") || source.includes("depl")) {
    return "displacement";
  }
  return "vector";
}
