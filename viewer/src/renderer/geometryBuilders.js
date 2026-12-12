import * as THREE from "three";
import { tubeTessellation } from "../sceneBudget.js";
import { subpointPassesThreshold } from "../bodies.js";
import { getActiveComponent, getColoringField, scalarFor } from "../coloring.js";
import { colorForScalarValue, getScalarLegend } from "../resultReview.js";
import { isSupportConfig } from "../supports.js";
import { memberCornerEdges, splitSurfaceCreases } from "../surfaceGeometry.js";
import { colorChannelOf } from "../workflowState.js";
import {
  MEMBER_SURFACE_SOURCES,
  PICK_PRIORITY_ANNOTATION,
  SUBPOINT_XRAY_RENDER_ORDER,
  SUPPORTED_RENDER_FORMATS,
  centerOfBounds,
  darkenColor,
  invalidAsset,
  isNumericView,
  normalizeBounds,
  opacityForConfig,
  positiveNumber,
  radiusFromBounds,
  readPoint,
  readPoints,
  sizeOfBounds,
  toFlatEdgeIndices,
  toFlatFloat32Positions,
  toFlatTriangleIndices
} from "./bounds.js";
import { createLabel, createLoadBadgeSprite, formatLoadBadgeText } from "./valueLabels.js";
import {
  FE_NODE_PX,
  SIZING_SAMPLE_PX,
  colorForAsset,
  colorForSubpointValue,
  materialForAsset,
  memberCornerEdgeMaterial,
  meshEdgeMaterial,
  prepareAssetRenderConfig,
  resolveViewportBackdrop,
  shadeAsBall,
  subpointLegend
} from "./materialsShaders.js";
import { createSupportGlyph, rotationArc } from "./supportGlyphBuilder.js";
import {
  applyVisualDeformationScale,
  attachVisualDeformationMorph,
  isSolvedShapeSurface,
  isUndeformedReferenceConfig,
  isVisualDeformedConfig,
  visualDeformationMorphConfigs
} from "./deformationMorph.js";
import { disposeThreeObject } from "./sceneGraphCache.js";

export function createRenderableForAsset(asset, payload, state) {
  const format = String(asset.format ?? "").toLowerCase();
  if (!SUPPORTED_RENDER_FORMATS.has(format)) {
    return invalidAsset(asset, `Unsupported geometry format '${asset.format}'.`);
  }

  const preparedConfig = prepareAssetRenderConfig(asset, payload, state);
  const morph = preparedConfig.section_deformations ? null : visualDeformationMorphConfigs(asset, payload, preparedConfig);
  const config = morph?.sourceConfig ?? preparedConfig;
  try {
    const result = createPreparedRenderable(asset, payload, state, format, config);
    if (result.object) result.object.userData.undeformedReference = isUndeformedReferenceConfig(asset, preparedConfig, state);
    if (result.object && preparedConfig.section_deformations && isVisualDeformedConfig(asset, preparedConfig)) {
      result.object.userData.sectionDeformation = preparedConfig;
      applyVisualDeformationScale(result.object, state);
    } else if (result.object && morph) {
      const base = createPreparedRenderable(asset, payload, state, format, morph.baseConfig);
      try {
        if (base.object && attachVisualDeformationMorph(result.object, base.object, morph.sourceScale)) {
          if (isSolvedShapeSurface(format, preparedConfig)) result.object.traverse((child) => { child.userData.followsActiveShape = true; });
          applyVisualDeformationScale(result.object, state);
        }
      } finally {
        disposeThreeObject(base.object);
      }
    }
    return result;
  } catch (error) {
    return invalidAsset(asset, error.message);
  }
}

function createPreparedRenderable(asset, payload, state, format, config) {
  if (format === "tube" || format === "tube_envelope") {
    return createTube(asset, config, format, state);
  }
  if (format === "polyline" || format === "line") {
    return createPolyline(asset, config, format);
  }
  if (format === "label") {
    return createLabel(asset, config, format, state);
  }
  if (format === "point" || format === "marker") {
    return createPoint(asset, config, format, state);
  }
  if (format === "tuyau_subpoint_glyphs") {
    return createTuyauSubpointGlyphs(asset, config, format, state);
  }
  if (format === "vector") {
    return createVector(asset, config, format, state);
  }
  if (format === "line_load_comb") {
    return createLineLoadComb(asset, config, format, state);
  }
  if (format === "cuboid" || format === "aabb") {
    return createBox(asset, config, format);
  }
  if (format === "cylinder") {
    return createCylinder(asset, config, format);
  }
  if (format === "mesh") {
    return createMesh(asset, config, payload, format, state);
  }
  return invalidAsset(asset, `No renderer for geometry format '${asset.format}'.`);
}

function createTube(asset, config, format, state = {}) {
  const tess = tubeTessellation(config);
  const points = readPoints(config.points);
  if (points.length < 2) {
    return invalidAsset(asset, "Tube assets require at least two points.");
  }
  const radius = positiveNumber(config.radius_m) ?? radiusFromBounds(asset.bounds, 0.035);
  const curve = new THREE.CatmullRomCurve3(points);
  // A solved tube is morphed against its undeformed one vertex for vertex, so
  // both are built on the undeformed path's frames and their rings only move
  // with the centreline. On frames of its own, a bent solved path turns its
  // rings away from the straight base's, and scaling the deformation up scaled
  // that turn too: an 80 mm pipe swelled to a tube metres across at x10.
  const basePoints = readPoints(config.base_points);
  const frameCurve = basePoints.length === points.length ? new THREE.CatmullRomCurve3(basePoints) : curve;
  if (frameCurve !== curve) curve.computeFrenetFrames = (segments, closed) => frameCurve.computeFrenetFrames(segments, closed);

  // Continuous axial scalar contour along pipes when real Code_Aster multi-station
  // values exist (nodal displacements, EFGE_ELNO end forces, or TUYAU axial wall stations).
  const axialContour = format === "tube" ? resolveTubeAxialContour(asset, config, state, frameCurve) : null;
  const tubularSegments = axialContour ? Math.max(tess.tubularSegments, 16) : tess.tubularSegments;
  const radialSegments = tess.radialSegments;

  const outerGeometry = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
  const outerMaterial = materialForAsset(asset, config, {
    transparent: format === "tube_envelope" && config.envelope_type !== "insulation"
  });
  if (axialContour) {
    paintTubeVertexColors(outerGeometry, tubularSegments, radialSegments, axialContour.samples, axialContour.legend);
    outerMaterial.vertexColors = true;
    outerMaterial.color.set(0xffffff);
  }
  const outer = new THREE.Mesh(outerGeometry, outerMaterial);
  const innerRadius = positiveNumber(config.inner_radius_m);
  if (!innerRadius || innerRadius >= radius) {
    outer.name = asset.id;
    return { format, object: outer };
  }

  const pipe = new THREE.Group();
  const innerGeometry = new THREE.TubeGeometry(curve, tubularSegments, innerRadius, radialSegments, false);
  const innerMaterial = materialForAsset(asset, config);
  innerMaterial.side = THREE.BackSide;
  if (axialContour) {
    paintTubeVertexColors(innerGeometry, tubularSegments, radialSegments, axialContour.samples, axialContour.legend);
    innerMaterial.vertexColors = true;
    innerMaterial.color.set(0xffffff);
  }
  pipe.add(outer, new THREE.Mesh(innerGeometry, innerMaterial));

  const normal = new THREE.Vector3(0, 0, 1);
  for (const position of [0, 1]) {
    // Morph targets interpolate vertices, so caps must share the tube's coordinates.
    const capMaterial = materialForAsset(asset, config);
    capMaterial.side = THREE.DoubleSide;
    if (axialContour) {
      const capColor = colorForScalarValue(sampleAxialValue(axialContour.samples, position), axialContour.legend);
      if (capColor !== null) capMaterial.color.set(capColor);
    }
    const capGeometry = new THREE.RingGeometry(innerRadius, radius, radialSegments * 2);
    capGeometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(normal, frameCurve.getTangent(position).normalize()));
    capGeometry.translate(...curve.getPoint(position).toArray());
    pipe.add(new THREE.Mesh(capGeometry, capMaterial));
  }
  pipe.name = asset.id;
  return { format, object: pipe };
}

function getTuyauSubpointIndex(state) {
  if (!state) return null;
  if (Object.hasOwn(state, "_tuyauAxialIndex")) return state._tuyauAxialIndex;
  const activeResultStateId = state.activeResultStateId ?? null;
  const activeLoadCase = state.activeLoadCase ?? null;
  const payloadsByAssetId = new Map((state.geometryPayloads ?? []).map((p) => [p.asset_id, p]));
  const byElement = new Map();
  for (const asset of state.geometryAssets ?? []) {
    if (String(asset.format ?? "").toLowerCase() !== "tuyau_subpoint_glyphs") continue;
    const payload = payloadsByAssetId.get(asset.id) ?? {};
    const cfg = { ...(payload.generation_config ?? {}), ...(asset.generation_config ?? {}) };
    if (activeResultStateId && cfg.result_state_id && cfg.result_state_id !== activeResultStateId) continue;
    if (activeLoadCase && cfg.load_case && cfg.load_case !== activeLoadCase) continue;
    const elementIds = cfg.element_ids;
    const values = cfg.values;
    const positions = cfg.display_positions ?? cfg.starts;
    if (!Array.isArray(elementIds) || !values || !positions) continue;
    const flatPos = isNumericView(positions);
    const count = Math.min(elementIds.length, values.length, flatPos ? Math.floor(positions.length / 3) : positions.length);
    for (let i = 0; i < count; i += 1) {
      const val = Number(values[i]);
      const eid = elementIds[i];
      if (!eid || !Number.isFinite(val)) continue;
      const pt = flatPos
        ? [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
        : positions[i];
      if (!Array.isArray(pt) || pt.length < 3 || !Number.isFinite(pt[0])) continue;
      let list = byElement.get(eid);
      if (!list) {
        list = [];
        byElement.set(eid, list);
      }
      list.push({ point: pt, value: val });
    }
  }
  state._tuyauAxialIndex = byElement.size > 0 ? byElement : null;
  return state._tuyauAxialIndex;
}

function resolveTubeAxialContour(asset, config, state, frameCurve) {
  if (state?.continuousPipeContours !== true || config.reference_geometry || config.no_result) return null;
  if (colorChannelOf(state) !== "results") return null;
  const legend = getScalarLegend(state);
  const field = getColoringField(state);
  if (!legend || !field) return null;

  const objectId = asset.object_ids?.[0] ?? null;
  const sceneObject = objectId ? (state.objects ?? []).find((obj) => obj.id === objectId) : null;
  const elementId = config.element_id
    ?? (String(sceneObject?.entity_ref ?? "").startsWith("element:") ? sceneObject.entity_ref.slice(8) : null)
    ?? (String(objectId ?? "").startsWith("object:element:") ? objectId.slice(15) : null);
  const resultType = field.resultType ?? field.overlay?.data?.result_type ?? null;
  let samples = null;

  if (resultType === "displacement") {
    const nodeIds = (Array.isArray(config.source_mesh_nodes) && config.source_mesh_nodes.length >= 2 ? config.source_mesh_nodes : null)
      ?? (Array.isArray(config.node_ids) && config.node_ids.length >= 2 ? config.node_ids : null)
      ?? (Array.isArray(sceneObject?.metadata?.nodes) && sceneObject.metadata.nodes.length >= 2 ? sceneObject.metadata.nodes : null);
    if (nodeIds) {
      const raw = nodeIds.map((nid, idx) => ({
        u: nodeIds.length > 1 ? idx / (nodeIds.length - 1) : 0,
        value: Number(field.values?.[nid])
      })).filter((entry) => Number.isFinite(entry.value));
      if (raw.length >= 2) samples = raw;
    }
  } else if (resultType === "internal_forces") {
    const component = getActiveComponent(state);
    const key = objectId && field.overlay?.data?.element_results?.[objectId]
      ? objectId
      : (elementId ? `object:element:${elementId}` : null);
    const entry = key ? field.overlay?.data?.element_results?.[key] : null;
    if (entry && Array.isArray(entry.forces_n1) && Array.isArray(entry.forces_n2)) {
      const v1 = scalarFor(entry.forces_n1, component);
      const v2 = scalarFor(entry.forces_n2, component);
      if (Number.isFinite(v1) && Number.isFinite(v2)) {
        samples = [{ u: 0, value: v1 }, { u: 1, value: v2 }];
      }
    }
  } else if (resultType === "tuyau_subpoints" || resultType === "stress") {
    const index = elementId ? getTuyauSubpointIndex(state) : null;
    const rows = index?.get(elementId);
    if (rows && rows.length >= 2) {
      // Sample the undeformed curve into 24 stations and project each real
      // Code_Aster TUYAU sub-point onto its closest axial station.
      const curvePts = frameCurve.getPoints(24);
      const buckets = new Map();
      const scratch = new THREE.Vector3();
      for (const row of rows) {
        scratch.set(row.point[0], row.point[1], row.point[2]);
        let bestIdx = 0;
        let bestD2 = Infinity;
        for (let k = 0; k < curvePts.length; k += 1) {
          const d2 = scratch.distanceToSquared(curvePts[k]);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = k;
          }
        }
        const prev = buckets.get(bestIdx);
        if (prev === undefined || row.value > prev) buckets.set(bestIdx, row.value);
      }
      const ordered = [...buckets.entries()]
        .sort(([a], [b]) => a - b)
        .map(([idx, value]) => ({ u: idx / (curvePts.length - 1), value }));
      if (ordered.length >= 2) samples = ordered;
    }
  }

  if (!samples || samples.length < 2) return null;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const s of samples) {
    minV = Math.min(minV, s.value);
    maxV = Math.max(maxV, s.value);
  }
  // Only switch to vertex colours when there is an actual gradient along the pipe.
  if (!(maxV - minV > 1e-12 * Math.max(1, Math.abs(maxV)))) return null;
  return { samples, legend };
}

function sampleAxialValue(samples, u) {
  if (u <= samples[0].u) return samples[0].value;
  const last = samples[samples.length - 1];
  if (u >= last.u) return last.value;
  for (let i = 0; i < samples.length - 1; i += 1) {
    const a = samples[i];
    const b = samples[i + 1];
    if (u >= a.u && u <= b.u) {
      const span = b.u - a.u;
      const t = span > 1e-9 ? (u - a.u) / span : 0;
      return a.value + (b.value - a.value) * t;
    }
  }
  return last.value;
}

function paintTubeVertexColors(geometry, tubularSegments, radialSegments, samples, legend) {
  const pos = geometry.getAttribute("position");
  if (!pos) return;
  const ringStride = radialSegments + 1;
  const colors = new Float32Array(pos.count * 3);
  const scratch = new THREE.Color();
  for (let i = 0; i <= tubularSegments; i += 1) {
    const u = tubularSegments > 0 ? i / tubularSegments : 0;
    const scalar = sampleAxialValue(samples, u);
    const hex = colorForScalarValue(scalar, legend);
    scratch.set(hex ?? 0x9ca3af);
    for (let j = 0; j < ringStride; j += 1) {
      const idx = i * ringStride + j;
      if (idx >= pos.count) break;
      colors[idx * 3] = scratch.r;
      colors[idx * 3 + 1] = scratch.g;
      colors[idx * 3 + 2] = scratch.b;
    }
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
}

function createPolyline(asset, config, format) {
  const points = readPoints(config.points);
  if (points.length < 2) {
    return invalidAsset(asset, "Polyline assets require at least two points.");
  }
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const opacity = opacityForConfig(config, 1);
  const isSupportLink = String(config.source ?? "").toLowerCase() === "tuba.support_link";
  if (isSupportLink) {
    // P->A attachment link: dashed so it never reads as structure, even
    // though it spans the same space. Dash in world units, scaled to the
    // link itself so a 0.25 m shoe link and a 4 m hanger link dash alike.
    const length = points[0].distanceTo(points[1]);
    const material = new THREE.LineDashedMaterial({
      color: colorForAsset(asset, config),
      dashSize: Math.max(length * 0.08, 1e-3),
      gapSize: Math.max(length * 0.05, 1e-3),
      depthWrite: false,
      opacity,
      transparent: true
    });
    const line = new THREE.Line(geometry, material);
    line.computeLineDistances();
    line.name = asset.id;
    line.userData.supportLink = "attachment";
    return { format, object: line };
  }
  const isAnalysisMesh = String(config.source ?? "").includes("analysis_mesh") || String(asset.id ?? "").includes("analysis_mesh");
  const line = new THREE.Line(
    geometry,
    new THREE.LineBasicMaterial({
      color: colorForAsset(asset, config),
      depthTest: !isAnalysisMesh,
      depthWrite: !isAnalysisMesh && opacity >= 1 && !config.transparent,
      linewidth: isAnalysisMesh ? 3 : 2,
      opacity,
      transparent: Boolean(config.transparent || opacity < 1 || isAnalysisMesh)
    })
  );
  if (isAnalysisMesh) {
    line.renderOrder = 500;
  }
  line.name = asset.id;
  return { format, object: line };
}

function createPoint(asset, config, format, state) {
  const point = readPoint(config.point ?? config.location ?? config.clash?.location) ?? centerOfBounds(asset.bounds);
  if (!point) {
    return invalidAsset(asset, "Point assets require a point or valid bounds.");
  }
  const isSupport = isSupportConfig(config);
  if (isSupport) {
    return createSupportGlyph(asset, config, format, point, state);
  }
  // FE nodes and requested-size samples are drawn at a fixed pixel size, as Gmsh
  // draws mesh nodes (Mesh.NodeSize 4 px, NodeType 0: solid colour dots, on top
  // of the lines). A node sized in metres vanished on a tower and the 1D
  // elements merged into plain lines. Refinement targets keep their extents.
  const isSizingSample = config.source === "tuba.analysis_mesh.review" && asset.id.startsWith("geometry:mesh_size:");
  if (isSizingSample || config.source === "tuba.analysis_mesh.node") {
    const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]);
    const material = new THREE.PointsMaterial({
      color: colorForAsset(asset, config), size: isSizingSample ? SIZING_SAMPLE_PX : FE_NODE_PX,
      sizeAttenuation: false, depthTest: isSizingSample
    });
    shadeAsBall(material, isSizingSample);
    const marker = new THREE.Points(geometry, material);
    marker.position.copy(point);
    marker.name = asset.id;
    if (!isSizingSample) marker.renderOrder = 501;
    return { format, object: marker };
  }
  const isAnalysisMesh = String(config.source ?? "").includes("analysis_mesh") || String(asset.id ?? "").includes("analysis_mesh");
  const radius = positiveNumber(config.radius_m) ?? radiusFromBounds(asset.bounds, format === "marker" ? 0.06 : isAnalysisMesh ? 0.025 : 0.035);
  const geometry = new THREE.SphereGeometry(radius, 16, 12);
  geometry.computeBoundingSphere();
  const material = materialForAsset(asset, config);
  if (isAnalysisMesh) {
    material.depthTest = false;
  }
  const mesh = new THREE.Mesh(geometry, material);
  if (isAnalysisMesh) {
    mesh.renderOrder = 501;
  }
  mesh.position.copy(point);
  mesh.name = asset.id;
  return { format, object: mesh };
}

function createTuyauSubpointGlyphs(asset, config, format, state) {
  const rawStarts = config.starts ?? config.start_points;
  const rawEnds = config.ends ?? config.end_points;
  const flatStarts = isNumericView(rawStarts) ? rawStarts : null;
  const flatEnds = isNumericView(rawEnds) ? rawEnds : null;
  const starts = flatStarts ? null : readPoints(rawStarts);
  const ends = flatEnds ? null : readPoints(rawEnds);
  const startCount = flatStarts ? Math.floor(flatStarts.length / 3) : starts.length;
  const endCount = flatEnds ? Math.floor(flatEnds.length / 3) : ends.length;
  const count = Math.min(startCount, endCount);
  if (count < 1) {
    return invalidAsset(asset, "TUYAU sub-point glyph assets require start and end point arrays.");
  }
  const xray = config.xray === true;
  const threshold = config.value_threshold ?? null;
  const radius = positiveNumber(config.radius_m) ?? 0.006;
  // Thinned marks read at a glance and have nothing behind them to be confused
  // with, so the mode that surfaces the worst stations draws them a little
  // heavier than a full field has to.
  const markRadius = radius * (xray ? 1.6 : 1);
  const radialSegments = Math.max(4, Math.min(16, Math.floor(Number(config.radial_segments) || 8)));
  const geometry = new THREE.CylinderGeometry(markRadius, markRadius, 1, radialSegments, 1, false);
  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    opacity: opacityForConfig(config, 0.94),
    transparent: true,
    // An x-ray batch ignores depth on purpose: the pipe in front of a bore or
    // mid-wall station is exactly what would otherwise hide it. It is the one
    // thing drawn over the analysis mesh and under the load preview.
    depthTest: !xray,
    depthWrite: !xray
  });
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const matrix = new THREE.Matrix4();
  const midpoint = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 1, 1);
  const quaternion = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const scratchColor = new THREE.Color();
  const startPoint = new THREE.Vector3();
  const endPoint = new THREE.Vector3();
  // Kept raw: an absent value has to stay absent all the way to the pass test and
  // the colour lookup, or `Number(null)` quietly reports it as zero stress.
  const values = Array.isArray(config.values) || isNumericView(config.values) ? config.values : [];
  const legendValues = isNumericView(values) ? values : values.map(Number);
  const legend = subpointLegend(config, legendValues, state);
  let written = 0;

  for (let index = 0; index < count; index += 1) {
    if (!subpointPassesThreshold(values[index], threshold)) {
      continue;
    }
    const startVec = flatStarts
      ? startPoint.set(flatStarts[index * 3], flatStarts[index * 3 + 1], flatStarts[index * 3 + 2])
      : starts[index];
    const endVec = flatEnds
      ? endPoint.set(flatEnds[index * 3], flatEnds[index * 3 + 1], flatEnds[index * 3 + 2])
      : ends[index];
    direction.copy(endVec).sub(startVec);
    const length = direction.length();
    if (length <= 1e-12) {
      continue;
    }
    midpoint.copy(startVec).add(endVec).multiplyScalar(0.5);
    quaternion.setFromUnitVectors(yAxis, direction.normalize());
    scale.set(1, length, 1);
    matrix.compose(midpoint, quaternion, scale);
    mesh.setMatrixAt(written, matrix);
    scratchColor.set(colorForSubpointValue(values[index], legend, asset, config));
    mesh.setColorAt(written, scratchColor);
    written += 1;
  }

  mesh.count = written;
  mesh.renderOrder = xray ? SUBPOINT_XRAY_RENDER_ORDER : 0;
  // The count the body metrics quote is read back off the built mesh, so a
  // thinned field can never claim more points than it drew.
  mesh.userData.subpointDrawnCount = written;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) {
    mesh.instanceColor.needsUpdate = true;
  }
  mesh.name = asset.id;
  return { format, object: mesh };
}

function createVector(asset, config, format, state) {
  // Below the displayed 0.01 SI-unit precision, keep the recorded number in
  // the labels/table and avoid an artificial finite-length zero-result arrow.
  if (config.reaction_display && config.display_zero) return { format, object: null };
  const start = readPoint(config.start);
  const end = readPoint(config.end);
  if (!start || !end) {
    return invalidAsset(asset, "Vector assets require start and end points.");
  }
  const direction = end.clone().sub(start);
  const length = direction.length();
  if (length <= 1e-12) {
    return invalidAsset(asset, "Vector assets require non-zero length.");
  }
  const unitDirection = direction.normalize();
  const color = colorForAsset(asset, config);
  const headLength = Math.min(length * 0.25, 0.18);
  const headWidth = Math.min(length * 0.12, 0.08);
  if (config.vector_kind === "moment" || String(config.result_type ?? "").endsWith("_moment")) {
    const localAxis = new THREE.Vector3(0, 1, 0);
    const moment = new THREE.Group();
    moment.position.copy(start);
    moment.quaternion.setFromUnitVectors(localAxis, unitDirection);
    moment.userData.pickPriority = PICK_PRIORITY_ANNOTATION;

    const axis = new THREE.ArrowHelper(localAxis, new THREE.Vector3(), length, color, headLength, headWidth);
    axis.name = "moment-axis";
    const axisShaftLen = Math.max(length - headLength, 1e-4);
    const axisShaftRadius = THREE.MathUtils.clamp(headWidth * 0.16, 0.003, 0.016);
    const axisShaft = new THREE.Mesh(
      new THREE.CylinderGeometry(axisShaftRadius, axisShaftRadius, axisShaftLen, 10),
      new THREE.MeshStandardMaterial({ color, roughness: 0.36, metalness: 0.14, envMapIntensity: 0.5 })
    );
    axisShaft.name = "moment-axis-shaft";
    axisShaft.position.y = axisShaftLen / 2;
    axis.add(axisShaft);

    const arcRadius = length * (config.reaction_display ? 0.38 : 0.22);
    const [arc, arcHead] = rotationArc(
      arcRadius,
      Math.max(length * 0.014, 0.0035),
      Math.max(length * 0.048, 0.012),
      Math.max(length * 0.125, 0.03),
      new THREE.MeshStandardMaterial({ color, roughness: 0.36, metalness: 0.14, envMapIntensity: 0.5 })
    );
    arc.name = "moment-rotation-arc";
    arcHead.name = "moment-rotation-head";

    moment.add(axis, arc, arcHead);

    const badgeText = formatLoadBadgeText("moment", config);
    if (badgeText && !config.reaction_display) {
      const badgeLocalPos = new THREE.Vector3(arcRadius + 0.08, length * 0.5, 0);
      const badgeSprite = createLoadBadgeSprite(badgeText, badgeLocalPos, state, "moment");
      if (badgeSprite) {
        moment.add(badgeSprite);
      }
    }

    moment.name = asset.id;
    if (config.reaction_display) makeReadableReaction(moment, config, 'moment');
    return { format, object: moment };
  }
  if (config.reaction_display) {
    const group = new THREE.Group(); group.position.copy(start);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), unitDirection);
    const tipLength = length * 0.25;
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.34, metalness: 0.14, envMapIntensity: 0.5 });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(length * 0.018, length * 0.018,
      length - tipLength, 12), mat);
    shaft.name = 'reaction-force-shaft'; shaft.position.y = (length - tipLength) / 2;
    const head = new THREE.Mesh(new THREE.ConeGeometry(length * 0.09, tipLength, 16), mat);
    head.name = 'reaction-force-head'; head.position.y = length - tipLength / 2;
    group.add(shaft, head); group.name = asset.id;
    group.line = shaft; group.cone = head;
    makeReadableReaction(group, config, 'force');
    return { format, object: group };
  }
  const arrow = createShadedArrow(
    unitDirection,
    start,
    length,
    color,
    headLength,
    headWidth
  );
  arrow.userData.pickPriority = PICK_PRIORITY_ANNOTATION;

  const badgeText = formatLoadBadgeText("force", config);
  if (badgeText) {
    const up = Math.abs(unitDirection.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    const side = new THREE.Vector3().crossVectors(unitDirection, up).normalize();
    const offsetDist = Math.max(headWidth * 1.6, 0.08);
    const badgeWorldPos = start.clone()
      .addScaledVector(unitDirection, length * 0.5)
      .addScaledVector(side, offsetDist);
    const badgeLocalPos = badgeWorldPos.clone().sub(start);
    const badgeSprite = createLoadBadgeSprite(badgeText, badgeLocalPos, state, "force");
    if (badgeSprite) {
      arrow.add(badgeSprite);
    }
  }

  arrow.name = asset.id;
  return { format, object: arrow };
}

function makeReadableReaction(group, config, kind) {
  group.userData.supportReaction = { kind, node_id: config.node_id,
    components: [...(kind === 'force' ? config.reaction_force_n : config.reaction_moment_nm)],
    unit: kind === 'force' ? 'N' : 'N m' };
  group.traverse(part => {
    part.renderOrder = 800;
    for (const material of Array.isArray(part.material) ? part.material : part.material ? [part.material] : []) {
      material.depthTest = false; material.depthWrite = false;
    }
  });
}

function createLineLoadComb(asset, config, format, state) {
  const starts = readPoints(config.arrow_starts);
  const ends = readPoints(config.arrow_ends);
  if (!starts.length || starts.length !== ends.length) {
    return invalidAsset(asset, "Line load comb assets require matching arrow_starts and arrow_ends points.");
  }
  const color = colorForAsset(asset, config);
  const combGroup = new THREE.Group();
  combGroup.userData.pickPriority = PICK_PRIORITY_ANNOTATION;

  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index];
    const end = ends[index];
    const direction = end.clone().sub(start);
    const length = direction.length();
    if (length <= 1e-12) continue;

    const unitDirection = direction.normalize();
    const headLength = Math.min(length * 0.28, 0.18);
    const headWidth = Math.min(length * 0.14, 0.09);
    const arrow = createShadedArrow(
      unitDirection,
      start,
      length,
      color,
      headLength,
      headWidth,
      { shaftScale: 0.16 }
    );
    arrow.name = "line-load-arrow";
    combGroup.add(arrow);
  }

  const crestPoints = readPoints(config.crest_points ?? config.arrow_starts);
  if (crestPoints.length >= 2) {
    const crestGeometry = new THREE.BufferGeometry().setFromPoints(crestPoints);
    const crestMaterial = new THREE.LineBasicMaterial({ color });
    const crestLine = new THREE.Line(crestGeometry, crestMaterial);
    crestLine.name = "line-load-crest";
    combGroup.add(crestLine);
  }

  // Give the planar comb a real pick volume. Its depth follows the glyph size,
  // so the same target works for small pipework and large racks.
  const pickBounds = new THREE.Box3().setFromObject(combGroup);
  if (!pickBounds.isEmpty()) {
    const depth = starts.reduce((maximum, start, i) => Math.max(maximum, start.distanceTo(ends[i])), 0) * 0.25;
    const size = pickBounds.getSize(new THREE.Vector3()).max(new THREE.Vector3(depth, depth, depth));
    const volume = new THREE.Mesh(
      new THREE.BoxGeometry(size.x, size.y, size.z),
      new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide })
    );
    volume.name = "line-load-pick-volume";
    volume.position.copy(pickBounds.getCenter(new THREE.Vector3()));
    volume.userData.pickVolumeHit = true;
    combGroup.add(volume);
    combGroup.userData.pickVolume = volume;
  }

  const showBadge = config.show_badge !== false;
  const badgeText = formatLoadBadgeText("line_load", config);
  if (showBadge && badgeText && crestPoints.length >= 1 && starts.length >= 1) {
    const midIdx = Math.floor(crestPoints.length / 2);
    const crestMid = crestPoints[midIdx].clone();
    const arrowDiff = ends[0].clone().sub(starts[0]);
    const arrowLen = arrowDiff.length();
    const arrowDir = arrowLen > 1e-6 ? arrowDiff.normalize() : new THREE.Vector3(0, 0, -1);
    const badgePos = crestMid.addScaledVector(arrowDir, -Math.max(arrowLen * 0.3, 0.09));
    const badgeSprite = createLoadBadgeSprite(badgeText, badgePos, state, "line_load");
    if (badgeSprite) {
      combGroup.add(badgeSprite);
    }
  }

  combGroup.name = asset.id;
  return { format, object: combGroup };
}

function createBox(asset, config, format) {
  const bounds = normalizeBounds(config.bounds ?? config.obstacle?.bounds ?? asset.bounds);
  if (!bounds) {
    return invalidAsset(asset, "Box assets require valid bounds.");
  }
  const size = sizeOfBounds(bounds);
  const geometry = new THREE.BoxGeometry(Math.max(size.x, 1e-6), Math.max(size.y, 1e-6), Math.max(size.z, 1e-6));
  const mesh = new THREE.Mesh(geometry, materialForAsset(asset, config));
  mesh.position.copy(centerOfBounds(bounds));
  mesh.name = asset.id;

  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geometry),
    new THREE.LineBasicMaterial({ color: darkenColor(colorForAsset(asset, config)) })
  );
  mesh.add(edges);
  return { format, object: mesh };
}

function createCylinder(asset, config, format) {
  const bounds = normalizeBounds(config.bounds ?? config.obstacle?.bounds ?? asset.bounds);
  if (!bounds) {
    return invalidAsset(asset, "Cylinder assets require valid bounds.");
  }
  const size = sizeOfBounds(bounds);
  const extents = [size.x, size.y, size.z];
  const axis = extents.indexOf(Math.max(...extents));
  const radius = Math.min(...extents.filter((_, index) => index !== axis)) / 2;
  if (!(radius > 1e-6)) {
    return invalidAsset(asset, "Cylinder assets require a positive radius.");
  }
  const geometry = new THREE.CylinderGeometry(radius, radius, Math.max(extents[axis], 1e-6), 32, 1, false);
  const mesh = new THREE.Mesh(geometry, materialForAsset(asset, config));
  mesh.position.copy(centerOfBounds(bounds));
  if (axis === 0) {
    mesh.rotation.z = Math.PI / 2;
  } else if (axis === 2) {
    mesh.rotation.x = Math.PI / 2;
  }
  mesh.name = asset.id;

  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geometry, 30),
    new THREE.LineBasicMaterial({ color: darkenColor(colorForAsset(asset, config)) })
  );
  mesh.add(edges);
  return { format, object: mesh };
}

function createMesh(asset, config, payload, format, state) {
  const vertices = config.vertices ?? payload.vertices ?? config.mesh?.vertices;
  const faces = config.triangles ?? config.faces ?? config.indices ?? payload.faces ?? payload.indices ?? config.mesh?.faces;
  if (!Array.isArray(vertices) && !isNumericView(vertices)) {
    return invalidAsset(asset, "Mesh assets require vertices.");
  }
  const flatVertices = toFlatFloat32Positions(vertices);
  if (!flatVertices) {
    const rawCount = isNumericView(vertices)
      ? Math.floor(vertices.length / 3)
      : (typeof vertices[0] === "number" ? Math.floor(vertices.length / 3) : vertices.length);
    return invalidAsset(asset, rawCount < 3 ? "Mesh assets require vertices." : "Mesh vertices must be finite numbers.");
  }
  const vertexCount = flatVertices.length / 3;
  if (vertexCount < 3) {
    return invalidAsset(asset, "Mesh assets require vertices.");
  }
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(flatVertices, 3));
  const flatIndices = toFlatTriangleIndices(faces);
  if (flatIndices && flatIndices.length > 0) {
    geometry.setIndex(new THREE.BufferAttribute(flatIndices, 1));
  }
  const memberPoints = MEMBER_SURFACE_SOURCES.has(config.source) ? readPoints(config.points) : [];
  const cornerEdges = memberPoints.length >= 2
    ? memberCornerEdges(geometry, memberPoints.at(-1).clone().sub(memberPoints[0]))
    : [];
  geometry = splitSurfaceCreases(geometry, config.base_vertices);
  const meshConfig = { opacity: 1, ...config };
  const material = materialForAsset(asset, meshConfig);
  material.side = THREE.DoubleSide;
  const rawVertexValues = config.vertex_values;
  let vertexValues = null;
  if (isNumericView(rawVertexValues) && rawVertexValues.length === vertexCount) {
    let allFinite = true;
    for (let i = 0; i < rawVertexValues.length; i += 1) {
      if (!Number.isFinite(rawVertexValues[i])) { allFinite = false; break; }
    }
    if (allFinite) vertexValues = rawVertexValues;
  } else if (Array.isArray(rawVertexValues) && rawVertexValues.length === vertexCount) {
    const numeric = new Float64Array(vertexCount);
    let allFinite = true;
    for (let i = 0; i < vertexCount; i += 1) {
      const value = Number(rawVertexValues[i]);
      if (!Number.isFinite(value)) { allFinite = false; break; }
      numeric[i] = value;
    }
    if (allFinite) vertexValues = numeric;
  }
  if (vertexValues) {
    const legend = subpointLegend(config, vertexValues, state, asset);
    const sourceIndices = geometry.userData.sourceVertexIndices;
    const outputCount = sourceIndices ? sourceIndices.length : vertexCount;
    const colors = new Float32Array(outputCount * 3);
    const scratchColor = new THREE.Color();
    for (let i = 0; i < outputCount; i += 1) {
      const srcIndex = sourceIndices ? sourceIndices[i] : i;
      scratchColor.set(colorForSubpointValue(vertexValues[srcIndex], legend, asset, config));
      const base = i * 3;
      colors[base] = scratchColor.r;
      colors[base + 1] = scratchColor.g;
      colors[base + 2] = scratchColor.b;
    }
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    material.vertexColors = true;
    // Three multiplies vertex colours by the material colour. Left at the
    // field's peak tint (yellow), it erased blue and drew every low-stress node
    // of a solid near-black; reference grey and opacity still apply.
    if (!config.reference_geometry) material.color.set(0xffffff);
  }
  const mesh = new THREE.Mesh(geometry, material);
  if (config.show_edges || (asset.object_ids ?? []).some(id => state.sourceMeshObjectIds?.includes(id))) {
    material.polygonOffset = true;
    material.polygonOffsetFactor = Math.max(material.polygonOffsetFactor, 1);
    material.polygonOffsetUnits = Math.max(material.polygonOffsetUnits, 1);
    const opacity = opacityForConfig(meshConfig, 1);
    const flatSurfaceEdges = toFlatEdgeIndices(config.surface_edge_indices);
    let edgeGeometry;
    if (flatSurfaceEdges && flatSurfaceEdges.length > 0) {
      edgeGeometry = new THREE.BufferGeometry();
      edgeGeometry.setAttribute("position", geometry.getAttribute("position"));
      edgeGeometry.setIndex(new THREE.BufferAttribute(flatSurfaceEdges, 1));
    } else {
      edgeGeometry = new THREE.WireframeGeometry(geometry);
    }
    const edges = new THREE.LineSegments(edgeGeometry, meshEdgeMaterial(asset, meshConfig, opacity));
    // Shares the mesh's positions, which deformation rewrites; its own bounding
    // sphere stays where it was first drawn and would cull the lines.
    if (edgeGeometry.getAttribute("position") === geometry.getAttribute("position")) edges.frustumCulled = false;
    mesh.add(edges);
  }
  if (cornerEdges.length > 0) {
    material.polygonOffset = true;
    material.polygonOffsetFactor = Math.max(material.polygonOffsetFactor, 1);
    material.polygonOffsetUnits = Math.max(material.polygonOffsetUnits, 1);
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute("position", geometry.getAttribute("position"));
    edgeGeometry.setIndex(cornerEdges);
    // Twice the member's opacity on active bodies; softened on ghosted/no-result
    // structural frames so non-participating steel recedes cleanly behind results.
    const corners = new THREE.LineSegments(edgeGeometry, memberCornerEdgeMaterial(asset, meshConfig, Math.min(1, material.opacity * 2)));
    corners.userData.memberCorners = true;
    // Shares the mesh's positions, which deformation rewrites; its own bounding
    // sphere stays where it was first drawn and would cull the lines.
    corners.frustumCulled = false;
    mesh.add(corners);
  }
  const flatVolumeVertices = toFlatFloat32Positions(config.volume_vertices);
  const flatVolumeEdgeIndices = toFlatEdgeIndices(config.volume_edge_indices);
  if (flatVolumeVertices && flatVolumeVertices.length > 0 && flatVolumeEdgeIndices && flatVolumeEdgeIndices.length > 0) {
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute("position", new THREE.Float32BufferAttribute(flatVolumeVertices, 3));
    edgeGeometry.setIndex(new THREE.BufferAttribute(flatVolumeEdgeIndices, 1));
    const volumeEdges = new THREE.LineSegments(edgeGeometry, meshEdgeMaterial(asset, meshConfig));
    volumeEdges.userData.volumeMeshEdges = true;
    volumeEdges.visible = false;
    mesh.add(volumeEdges);
  }
  mesh.name = asset.id;
  return { format, object: mesh };
}

function createShadedArrow(unitDirection, origin, length, color, headLength, headWidth, options = {}) {
  const group = new THREE.Group();
  group.position.copy(origin);
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), unitDirection);
  const shaftRadius = THREE.MathUtils.clamp(
    Math.min(headWidth * (options.shaftScale ?? 0.22), length * 0.015),
    0.004,
    0.024
  );
  const shaftLength = Math.max(length - headLength, 1e-4);
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.36,
    metalness: 0.14,
    envMapIntensity: 0.5
  });
  const shaftGeom = new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftLength, 10)
    .translate(0, shaftLength / 2, 0)
    .applyQuaternion(quat);
  const shaft = new THREE.Mesh(shaftGeom, material);
  shaft.name = "arrow-shaft";
  const headGeom = new THREE.ConeGeometry(Math.max(headWidth * 0.5, shaftRadius * 2.1), headLength, 14)
    .translate(0, shaftLength + headLength / 2, 0)
    .applyQuaternion(quat);
  const head = new THREE.Mesh(headGeom, material);
  head.name = "arrow-head";
  // Invisible centreline keeps the arrow effortless to pick within the 6 px
  // line tolerance even when zoomed far out on a large rack.
  const pickLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), unitDirection.clone().multiplyScalar(length)]),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false })
  );
  pickLine.name = "arrow-pick-axis";
  group.add(shaft, head, pickLine);
  group.line = shaft;
  group.cone = head;
  return group;
}

export function addReferenceHelpers(scene, bounds, gridVisible = true, backdropId = "light") {
  const size = sizeOfBounds(bounds);
  const span = Math.max(size.x, size.y, size.z, 1);
  const center = centerOfBounds(bounds);
  const theme = resolveViewportBackdrop(backdropId);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8b94a3, 2.0));
  const directional = new THREE.DirectionalLight(0xffffff, 2.3);
  directional.position.set(center.x + span, center.y - span, center.z + span);
  scene.add(directional);

  // Sized to the model, not half again as large. At 1.5x the grid filled the
  // frame that the camera had fitted to the geometry, so the subject read as
  // small even when it was framed correctly.
  // Toggled from the Ground grid row in the Overlays band. The lights above
  // are not optional - they are how anything is visible at all - so only the
  // grid answers to it. Always built; updateSceneGraphVisibility flips it.
  const grid = new THREE.GridHelper(span * 1.05, 10, theme.gridCenter, theme.gridMinor);
  grid.name = "reference-grid";
  grid.rotation.x = Math.PI / 2;
  grid.position.set(center.x, center.y, bounds[2] - span * 0.03);
  grid.visible = gridVisible;
  grid.userData.gridSpan = span * 1.05;
  grid.userData.gridDivisions = 10;
  grid.userData.backdropId = theme.id;
  scene.add(grid);

  // No axes helper. It drew a second orientation indicator floating at the
  // centre of the bounds - in mid-air, since the bounds centre is rarely on the
  // geometry - and the interactive view gizmo in the corner already says which
  // way X, Y and Z point.
  return grid;
}

export function applyReferenceGridBackdrop(grid, backdropId = "light") {
  if (!grid?.geometry?.getAttribute) return;
  const theme = resolveViewportBackdrop(backdropId);
  if (grid.userData.backdropId === theme.id) return;
  grid.userData.backdropId = theme.id;
  const colorAttr = grid.geometry.getAttribute("color");
  if (!colorAttr) return;
  const divisions = grid.userData.gridDivisions ?? 10;
  const centerIndex = divisions / 2;
  const cCenter = new THREE.Color(theme.gridCenter);
  const cMinor = new THREE.Color(theme.gridMinor);
  let cursor = 0;
  for (let i = 0; i <= divisions; i += 1) {
    const col = i === centerIndex ? cCenter : cMinor;
    // GridHelper emits two perpendicular lines (4 vertices) per division step.
    for (let v = 0; v < 4 && cursor < colorAttr.count; v += 1, cursor += 1) {
      colorAttr.setXYZ(cursor, col.r, col.g, col.b);
    }
  }
  colorAttr.needsUpdate = true;
}

export function setRenderMetadata(object, asset, format) {
  const metadata = {
    assetId: asset.id,
    bounds: asset.bounds ?? null,
    format,
    // Every level carries the glyph's pick priority, not just its root: the ray
    // hits the cone or arrow child, never the group.
    pickPriority: object.userData?.pickPriority ?? 0,
    objectId: asset.object_ids?.[0] ?? null,
    objectIds: [...(asset.object_ids ?? [])],
    primaryObjectId: asset.object_ids?.[0] ?? null
  };
  // Every level, not just direct children: a moment glyph's axis line sits two
  // levels down (Group > ArrowHelper > Line) and was unpickable.
  object.traverse((part) => {
    part.userData = { ...part.userData, ...metadata };
  });
}
