import * as THREE from "three";
import { toFlatFloat32Positions } from "./renderer/bounds.js";

// Duplicate lighting vertices only where faces form a hard edge. Unlike
// welding by rounded world coordinates, this preserves even very thin walls
// and keeps coincident, independently authored surfaces separate.
export function splitSurfaceCreases(geometry, baseVertices, creaseAngle = Math.PI / 4) {
  if (!geometry.index) {
    geometry.computeVertexNormals();
    return geometry;
  }
  const positions = geometry.getAttribute("position");
  const flatBase = baseVertices ? toFlatFloat32Positions(baseVertices) : null;
  const reference = flatBase && flatBase.length === positions.count * 3
    ? new THREE.Float32BufferAttribute(flatBase, 3) : positions;
  const srcIndexArray = geometry.index.array;
  const indexCount = srcIndexArray.length;
  const indices = new Uint32Array(srcIndexArray);
  const adjacent = Array.from({ length: positions.count }, () => []);
  const faceCount = Math.floor(indexCount / 3);
  const faceNormals = new Float32Array(faceCount * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < indexCount; i += 3) {
    a.fromBufferAttribute(reference, indices[i]);
    b.fromBufferAttribute(reference, indices[i + 1]);
    c.fromBufferAttribute(reference, indices[i + 2]);
    b.sub(a).cross(c.sub(a)).normalize();
    faceNormals[i] = b.x;
    faceNormals[i + 1] = b.y;
    faceNormals[i + 2] = b.z;
    adjacent[indices[i]].push(i);
    adjacent[indices[i + 1]].push(i + 1);
    adjacent[indices[i + 2]].push(i + 2);
  }
  const sourceIndices = Array.from({ length: positions.count }, (_, i) => i);
  const cutoff = Math.cos(creaseAngle);
  for (let sourceIndex = 0; sourceIndex < adjacent.length; sourceIndex += 1) {
    const corners = adjacent[sourceIndex];
    const groups = [];
    for (let cIdx = 0; cIdx < corners.length; cIdx += 1) {
      const corner = corners[cIdx];
      const nOff = Math.floor(corner / 3) * 3;
      const nx = faceNormals[nOff];
      const ny = faceNormals[nOff + 1];
      const nz = faceNormals[nOff + 2];
      let matchedIndex = -1;
      for (let g = 0; g < groups.length; g += 1) {
        const group = groups[g];
        if (group.nx * nx + group.ny * ny + group.nz * nz >= cutoff) {
          matchedIndex = group.index;
          break;
        }
      }
      if (matchedIndex < 0) {
        matchedIndex = groups.length ? sourceIndices.push(sourceIndex) - 1 : sourceIndex;
        groups.push({ nx, ny, nz, index: matchedIndex });
      }
      indices[corner] = matchedIndex;
    }
  }
  // Preserve the original vertex prefix: scene surface_edge_indices still
  // address it. The map also carries scalar colors and section deformation to
  // each new lighting vertex without modifying any engineering topology.
  const outPositions = new Float32Array(sourceIndices.length * 3);
  const posArray = positions.array;
  for (let i = 0; i < sourceIndices.length; i += 1) {
    const srcOff = sourceIndices[i] * 3;
    const dstOff = i * 3;
    outPositions[dstOff] = posArray[srcOff];
    outPositions[dstOff + 1] = posArray[srcOff + 1];
    outPositions[dstOff + 2] = posArray[srcOff + 2];
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute("position", new THREE.Float32BufferAttribute(outPositions, 3));
  const finalIndices = sourceIndices.length <= 65535 ? new Uint16Array(indices) : indices;
  result.setIndex(new THREE.BufferAttribute(finalIndices, 1));
  result.userData.sourceVertexIndices = sourceIndices;
  result.computeVertexNormals();
  geometry.dispose();
  return result;
}

// The corner lines of a profiled member: edges where two faces meet at a crease
// and that run along the member. A square tube needs them to read as square -
// shaded or greyed, its flat faces alone look like a round pipe. Only edges
// along the axis: cap edges would draw a ring at every segment a deformed member
// is split into. The indices address the original vertices, which
// splitSurfaceCreases keeps as its prefix, so the lines can share the mesh's
// position attribute and follow its deformation.
export function memberCornerEdges(geometry, axis, creaseAngle = Math.PI / 4) {
  if (!geometry.index) return [];
  const positions = geometry.getAttribute("position");
  const indices = geometry.index.array;
  const normalsByEdge = new Map();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < indices.length; i += 3) {
    a.fromBufferAttribute(positions, indices[i]);
    b.fromBufferAttribute(positions, indices[i + 1]);
    c.fromBufferAttribute(positions, indices[i + 2]);
    const normal = b.sub(a).cross(c.sub(a)).normalize().clone();
    for (const [p, q] of [[indices[i], indices[i + 1]], [indices[i + 1], indices[i + 2]], [indices[i + 2], indices[i]]]) {
      const key = p < q ? `${p},${q}` : `${q},${p}`;
      if (!normalsByEdge.has(key)) normalsByEdge.set(key, []);
      normalsByEdge.get(key).push(normal);
    }
  }
  const cutoff = Math.cos(creaseAngle);
  const along = axis.clone().normalize();
  const edges = [];
  for (const [key, normals] of normalsByEdge) {
    if (normals.length !== 2 || normals[0].dot(normals[1]) >= cutoff) continue;
    const [p, q] = key.split(",").map(Number);
    a.fromBufferAttribute(positions, p);
    b.fromBufferAttribute(positions, q);
    if (Math.abs(b.sub(a).normalize().dot(along)) < 0.9) continue;
    edges.push(p, q);
  }
  return edges;
}
