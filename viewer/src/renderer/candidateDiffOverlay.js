import * as THREE from "three";

// Translucent amber ghost overlay showing Candidate A's route & supports directly
// behind Candidate B's live 3D scene for visual A/B design comparison.
export function updateCandidateGhostGroup(graph, geometryA, deformScale = 0) {
  if (!graph?.scene) return null;
  if (graph.candidateGhostGroup) {
    disposeGhostGroup(graph.candidateGhostGroup);
    graph.scene.remove(graph.candidateGhostGroup);
    graph.candidateGhostGroup = null;
  }
  const segments = geometryA?.segments;
  if (!Array.isArray(segments) || segments.length === 0) return null;

  const group = new THREE.Group();
  group.name = "TubaCandidateGhostOverlay";
  group.renderOrder = 320;

  const scale = Number.isFinite(Number(deformScale)) && Number(deformScale) > 0 && geometryA.has_displacements
    ? Number(deformScale)
    : 0;

  const tubeMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0x78350f,
    emissiveIntensity: 0.22,
    roughness: 0.55,
    metalness: 0.08,
    transparent: true,
    opacity: 0.28,
    depthWrite: false
  });
  const lineMat = new THREE.LineDashedMaterial({
    color: 0xfbbf24,
    dashSize: 0.16,
    gapSize: 0.09,
    transparent: true,
    opacity: 0.88,
    depthWrite: false
  });
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.72,
    wireframe: true,
    depthWrite: false
  });

  const yAxis = new THREE.Vector3(0, 1, 0);
  const start = new THREE.Vector3();
  const end = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();

  for (const seg of segments) {
    const pts = seg?.cold_points;
    if (!Array.isArray(pts) || pts.length < 2) continue;
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    if (!Array.isArray(p0) || !Array.isArray(p1) || p0.length < 3 || p1.length < 3) continue;

    const disp = scale > 0 && Array.isArray(seg.displacements) && seg.displacements.length >= 2
      ? seg.displacements
      : null;
    start.set(
      Number(p0[0]) + (disp ? Number(disp[0][0]) * scale : 0),
      Number(p0[1]) + (disp ? Number(disp[0][1]) * scale : 0),
      Number(p0[2]) + (disp ? Number(disp[0][2]) * scale : 0)
    );
    end.set(
      Number(p1[0]) + (disp ? Number(disp[1][0]) * scale : 0),
      Number(p1[1]) + (disp ? Number(disp[1][1]) * scale : 0),
      Number(p1[2]) + (disp ? Number(disp[1][2]) * scale : 0)
    );

    dir.subVectors(end, start);
    const len = dir.length();
    if (!(len > 1e-5)) continue;

    const radius = Math.max(0.015, Number(seg.radius_m) || 0.05);
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 12, 1, false), tubeMat);
    mid.addVectors(start, end).multiplyScalar(0.5);
    cyl.position.copy(mid);
    cyl.quaternion.setFromUnitVectors(yAxis, dir.clone().divideScalar(len));
    cyl.renderOrder = 321;
    cyl.raycast = () => {};
    group.add(cyl);

    const lineGeom = new THREE.BufferGeometry().setFromPoints([start.clone(), end.clone()]);
    const line = new THREE.Line(lineGeom, lineMat);
    line.computeLineDistances();
    line.renderOrder = 322;
    line.raycast = () => {};
    group.add(line);
  }

  for (const sup of geometryA.supports ?? []) {
    const pt = sup?.point;
    if (!Array.isArray(pt) || pt.length < 3) continue;
    const marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), ringMat);
    marker.position.set(Number(pt[0]), Number(pt[1]), Number(pt[2]));
    marker.renderOrder = 323;
    marker.raycast = () => {};
    group.add(marker);
  }

  graph.scene.add(group);
  graph.candidateGhostGroup = group;
  return group;
}

function disposeGhostGroup(group) {
  const mats = new Set();
  group.traverse((child) => {
    child.geometry?.dispose?.();
    if (Array.isArray(child.material)) child.material.forEach((m) => m && mats.add(m));
    else if (child.material) mats.add(child.material);
  });
  for (const mat of mats) mat.dispose?.();
}
