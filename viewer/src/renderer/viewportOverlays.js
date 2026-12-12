import * as THREE from "three";
import { getActiveField, getColoringValues, scalarFor } from "../coloring.js";
import { contactRecords } from "../contactReview.js";
import { getHotspots, getScalarLegend } from "../resultReview.js";
import { selectionRepresentative } from "../reviewSelection.js";
import { distance } from "../selection.js";
import { formatQuantity, formatUtilization, getUnitSystem } from "../units.js";
import { colorChannelOf, sceneStage } from "../workflowState.js";
import { centerOfBounds, worldUnitsPerPixel } from "./bounds.js";

// Live hover probe summary for any 3D raycast hit in Build or Review mode.
export function buildHoverProbe(state, hit) {
  if (!state || !hit?.objectId) return null;
  const repId = selectionRepresentative(state, hit.objectId);
  const object = (state.objects ?? []).find((o) => o.id === repId)
    ?? (state.objects ?? []).find((o) => o.id === hit.objectId);
  if (!object) return null;

  const system = getUnitSystem(state);
  const meta = object.metadata ?? {};
  const title = object.name || object.entity_ref || object.id;
  const stage = sceneStage(state);
  const details = [];
  let metric = null;
  let badge = null;

  if (meta.section) details.push(String(meta.section));
  if (meta.material) details.push(String(meta.material));
  if (stage === "build" && Number.isInteger(Number(meta.source_line))) {
    details.push(`model.py:${meta.source_line}`);
  } else if (details.length === 0 && object.kind) {
    details.push(String(object.kind).replaceAll("_", " "));
  }

  // In Review mode, surface the live solver value directly under the cursor.
  if (stage !== "build") {
    const contactId = meta.support_id ?? object.entity_ref?.replace(/^support:/, "");
    const contact = contactId ? contactRecords(state)?.[contactId] : null;
    if (contact) {
      badge = contact.utilization > 1.001 ? "over limit" : contact.status;
      metric = `N = ${formatQuantity(contact.normal_force, "N", system)}`
        + (Number.isFinite(contact.utilization) ? ` · u = ${formatUtilization(contact.utilization)}` : "");
    } else if (object.kind === "reaction_vector" && Number.isFinite(Number(meta.magnitude))) {
      const unit = meta.result_type === "reaction_moment" ? "N*m" : "N";
      metric = `${meta.result_type === "reaction_moment" ? "|M|" : "|F|"} = ${formatQuantity(meta.magnitude, unit, system)}`;
    } else if (colorChannelOf(state) === "results") {
      const legend = getScalarLegend(state);
      const values = getColoringValues(state);
      const candidates = [
        repId,
        hit.objectId,
        meta.node,
        ...(Array.isArray(meta.nodes) ? meta.nodes : []),
        meta.element_id && `object:element:${meta.element_id}`
      ].filter(Boolean);
      let resolved = null;
      for (const key of candidates) {
        if (Object.hasOwn(values, key) && Number.isFinite(Number(values[key]))) {
          resolved = Number(values[key]);
          break;
        }
      }
      if (resolved === null && Array.isArray(meta.nodes)) {
        const nodeVals = meta.nodes.map((nid) => Number(values[nid])).filter(Number.isFinite);
        if (nodeVals.length) resolved = Math.max(...nodeVals.map(Math.abs)) === Math.max(...nodeVals)
          ? Math.max(...nodeVals) : nodeVals.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
      }
      if (resolved !== null && legend) {
        const field = getActiveField(state);
        const label = legend.component && legend.component !== "magnitude"
          ? `${legend.field} (${legend.component})`
          : (legend.field || field?.label || "Value");
        metric = `${label}: ${formatQuantity(resolved, legend.unit ?? "", system)}`;
      }
    }
  }

  let coords = null;
  if (Array.isArray(hit.point) && hit.point.length === 3 && hit.point.every(Number.isFinite)) {
    coords = hit.point.map((v) => formatQuantity(v, "m", system)).join(", ");
  }

  return {
    objectId: repId,
    title,
    subtitle: details.join(" · "),
    metric,
    badge,
    coords
  };
}

// 3D measurement ruler drawn cleanly inside the scene (endpoint markers, direct
// segment, and dashed orthogonal dX/dY/dZ legs so clearances are immediately visible).
export function updateMeasurementSceneGroup(graph, points = []) {
  if (!graph?.scene) return null;
  if (graph.measurementGroup) {
    disposeGroup(graph.measurementGroup);
    graph.scene.remove(graph.measurementGroup);
    graph.measurementGroup = null;
  }
  const valid = (points ?? []).filter((entry) => Array.isArray(entry?.point) && entry.point.length === 3 && entry.point.every(Number.isFinite));
  if (valid.length === 0) return null;

  const group = new THREE.Group();
  group.name = "TubaMeasurementRuler";
  group.renderOrder = 950;
  const span = graph.bounds
    ? Math.max(graph.bounds[3] - graph.bounds[0], graph.bounds[4] - graph.bounds[1], graph.bounds[5] - graph.bounds[2], 1)
    : 5;
  const markerRadius = THREE.MathUtils.clamp(span * 0.0085, 0.015, 0.08);
  const sphereMat = new THREE.MeshBasicMaterial({ color: 0x06b6d4, depthTest: false, depthWrite: false });
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x0f172a, depthTest: false, depthWrite: false, wireframe: true });

  for (const entry of valid) {
    const pos = new THREE.Vector3(...entry.point);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(markerRadius, 14, 10), sphereMat);
    dot.position.copy(pos);
    dot.renderOrder = 955;
    dot.raycast = () => {};
    const halo = new THREE.Mesh(new THREE.SphereGeometry(markerRadius * 1.45, 10, 8), ringMat);
    halo.position.copy(pos);
    halo.renderOrder = 954;
    halo.raycast = () => {};
    group.add(dot, halo);
  }

  if (valid.length >= 2) {
    const a = new THREE.Vector3(...valid[0].point);
    const b = new THREE.Vector3(...valid[1].point);
    const mainLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([a, b]),
      new THREE.LineBasicMaterial({ color: 0x06b6d4, depthTest: false, depthWrite: false })
    );
    mainLine.renderOrder = 952;
    mainLine.raycast = () => {};
    group.add(mainLine);

    // Subtle orthogonal ΔX / ΔY / ΔZ projection legs when the segment isn't purely axis-aligned.
    const c1 = new THREE.Vector3(b.x, a.y, a.z);
    const c2 = new THREE.Vector3(b.x, b.y, a.z);
    const legPoints = [a, c1, c2, b];
    const dist = a.distanceTo(b);
    const axesMoved = [Math.abs(b.x - a.x), Math.abs(b.y - a.y), Math.abs(b.z - a.z)].filter((d) => d > dist * 0.02).length;
    if (axesMoved >= 2) {
      const legGeom = new THREE.BufferGeometry().setFromPoints(legPoints);
      const legMat = new THREE.LineDashedMaterial({
        color: 0x64748b,
        dashSize: Math.max(dist * 0.03, 0.02),
        gapSize: Math.max(dist * 0.02, 0.015),
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.78
      });
      const legs = new THREE.Line(legGeom, legMat);
      legs.computeLineDistances();
      legs.renderOrder = 951;
      legs.raycast = () => {};
      group.add(legs);
    }
  }

  graph.scene.add(group);
  graph.measurementGroup = group;
  return group;
}

// Glowing 3D station indicator driven by hovering the 2D Run diagram SVG.
export function updateStationMarkerGroup(graph, point3d) {
  if (!graph?.scene) return null;
  if (graph.stationMarkerGroup) {
    disposeGroup(graph.stationMarkerGroup);
    graph.scene.remove(graph.stationMarkerGroup);
    graph.stationMarkerGroup = null;
  }
  if (!Array.isArray(point3d) || point3d.length !== 3 || !point3d.every(Number.isFinite)) return null;

  const span = graph.bounds
    ? Math.max(graph.bounds[3] - graph.bounds[0], graph.bounds[4] - graph.bounds[1], graph.bounds[5] - graph.bounds[2], 1)
    : 5;
  const r = THREE.MathUtils.clamp(span * 0.014, 0.03, 0.14);
  const group = new THREE.Group();
  group.name = "TubaStationMarker";
  group.position.set(point3d[0], point3d[1], point3d[2]);
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(r, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0x5ed8e5, depthTest: false, depthWrite: false })
  );
  core.renderOrder = 960;
  core.raycast = () => {};
  const outer = new THREE.Mesh(
    new THREE.SphereGeometry(r * 1.6, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0x06b6d4, transparent: true, opacity: 0.32, depthTest: false, depthWrite: false })
  );
  outer.renderOrder = 959;
  outer.raycast = () => {};
  group.add(outer, core);
  graph.scene.add(group);
  graph.stationMarkerGroup = group;
  return group;
}

export function formatMeasurementSummary(points, unitSystem) {
  if (!Array.isArray(points) || points.length === 0) return null;
  if (points.length === 1) {
    const p = points[0].point;
    return {
      anchor: p,
      primary: "Pick second point",
      detail: `P1 (${p.map((v) => formatQuantity(v, "m", unitSystem)).join(", ")})`
    };
  }
  const a = points[0].point;
  const b = points[1].point;
  const total = distance(a, b);
  const dx = Math.abs(b[0] - a[0]);
  const dy = Math.abs(b[1] - a[1]);
  const dz = Math.abs(b[2] - a[2]);
  return {
    anchor: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    primary: `L = ${formatQuantity(total, "m", unitSystem)}`,
    detail: `ΔX ${formatQuantity(dx, "m", unitSystem)} · ΔY ${formatQuantity(dy, "m", unitSystem)} · ΔZ ${formatQuantity(dz, "m", unitSystem)}`
  };
}

// Compute automatic Max / Min result callouts for the active scalar field.
export function computeMaxMinCallouts(state, graph) {
  if (!state?.maxMinCalloutsVisible || sceneStage(state) === "build" || colorChannelOf(state) !== "results") return [];
  const legend = getScalarLegend(state);
  const hotspots = getHotspots(state);
  if (!legend || hotspots.length === 0) return [];
  const system = getUnitSystem(state);

  const anchorForObject = (objectId) => {
    const obj3d = graph?.objectsByObjectId?.get(objectId);
    if (obj3d && obj3d.visible !== false) {
      const box = new THREE.Box3().setFromObject(obj3d);
      if (!box.isEmpty()) return box.getCenter(new THREE.Vector3()).toArray();
    }
    const sceneObj = (state.objects ?? []).find((o) => o.id === objectId);
    const asset = (state.geometryAssets ?? []).find((a) => a.id === sceneObj?.geometry_asset_id);
    const center = centerOfBounds(asset?.bounds);
    return center ? center.toArray() : null;
  };

  const results = [];
  const maxEntry = hotspots[0];
  const maxAnchor = anchorForObject(maxEntry.objectId);
  if (maxAnchor) {
    results.push({
      id: "auto:max",
      kind: "max",
      tag: "MAX",
      title: maxEntry.objectName,
      value: formatQuantity(maxEntry.value, maxEntry.unit || legend.unit || "", system),
      anchor: maxAnchor,
      objectId: maxEntry.objectId
    });
  }
  if (hotspots.length > 1) {
    const minEntry = hotspots[hotspots.length - 1];
    if (minEntry.objectId !== maxEntry.objectId) {
      const minAnchor = anchorForObject(minEntry.objectId);
      if (minAnchor) {
        results.push({
          id: "auto:min",
          kind: "min",
          tag: "MIN",
          title: minEntry.objectName,
          value: formatQuantity(minEntry.value, minEntry.unit || legend.unit || "", system),
          anchor: minAnchor,
          objectId: minEntry.objectId
        });
      }
    }
  }
  return results;
}

function disposeGroup(group) {
  group.traverse((child) => {
    child.geometry?.dispose?.();
    if (Array.isArray(child.material)) child.material.forEach((m) => m?.dispose?.());
    else child.material?.dispose?.();
  });
}

// Kept as a named export for consistency with bounds helpers.
export { worldUnitsPerPixel };
