import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import {
  applyVisualDeformationScale,
  createThreeSceneGraph,
  disposeThreeSceneGraph
} from "../src/renderer.js";
import { SCENE_LIMITS, validateSceneBudget } from "../src/sceneBudget.js";

test("flat typed-array meshes match nested array meshes across creases, colors and deformation", () => {
  const nestedBase = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
    [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]
  ];
  const nestedDef = nestedBase.map(([x, y, z]) => [x, y, z + 0.5]);
  const nestedFaces = [
    [0, 1, 2], [0, 2, 3], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
    [0, 3, 7], [0, 7, 4], [1, 2, 6], [1, 6, 5]
  ];
  const nestedValues = [10, 20, 30, 40, 50, 60, 70, 80];
  const nestedEdges = [[0, 1], [1, 2], [2, 3], [3, 0]];

  const nestedAsset = {
    id: "mesh:nested",
    format: "mesh",
    object_ids: ["mesh:1"],
    generation_config: {
      source: "tuba.deformed_analysis_mesh.solid",
      visual_scale: 4,
      show_edges: true,
      vertices: nestedDef,
      base_vertices: nestedBase,
      faces: nestedFaces,
      vertex_values: nestedValues,
      surface_edge_indices: nestedEdges
    }
  };
  const typedAsset = {
    id: "mesh:typed",
    format: "mesh",
    object_ids: ["mesh:1"],
    generation_config: {
      source: "tuba.deformed_analysis_mesh.solid",
      visual_scale: 4,
      show_edges: true,
      vertices: new Float32Array(nestedDef.flat()),
      base_vertices: new Float32Array(nestedBase.flat()),
      faces: new Uint32Array(nestedFaces.flat()),
      vertex_values: new Float64Array(nestedValues),
      surface_edge_indices: new Uint32Array(nestedEdges.flat())
    }
  };

  const makeState = (asset) => ({
    geometryAssets: [asset],
    visibleObjectIds: ["mesh:1"],
    visualDeformationScale: 4
  });

  const graphNested = createThreeSceneGraph(makeState(nestedAsset));
  const graphTyped = createThreeSceneGraph(makeState(typedAsset));
  try {
    const meshNested = graphNested.objectsByObjectId.get("mesh:1");
    const meshTyped = graphTyped.objectsByObjectId.get("mesh:1");
    assert.ok(meshNested && meshTyped);

    const posNested = meshNested.geometry.getAttribute("position");
    const posTyped = meshTyped.geometry.getAttribute("position");
    assert.equal(posTyped.count, posNested.count, "crease-split vertex count matches");
    assert.deepEqual([...posTyped.array], [...posNested.array]);

    const colorNested = meshNested.geometry.getAttribute("color");
    const colorTyped = meshTyped.geometry.getAttribute("color");
    assert.ok(colorNested && colorTyped);
    assert.deepEqual([...colorTyped.array], [...colorNested.array]);

    applyVisualDeformationScale(graphNested.root, { ...makeState(nestedAsset), visualDeformationScale: 2 });
    applyVisualDeformationScale(graphTyped.root, { ...makeState(typedAsset), visualDeformationScale: 2 });
    const vN = new Vector3();
    const vT = new Vector3();
    for (let i = 0; i < posNested.count; i += 1) {
      meshNested.getVertexPosition(i, vN);
      meshTyped.getVertexPosition(i, vT);
      assert.ok(vN.distanceTo(vT) < 1e-6, `vertex ${i} matches after visual scale change`);
    }
  } finally {
    disposeThreeSceneGraph(graphNested);
    disposeThreeSceneGraph(graphTyped);
  }
});

test("flat typed-array TUYAU subpoint glyphs match nested point arrays", () => {
  const starts = [[0, 0, 0], [1, 0, 0], [2, 0, 0]];
  const ends = [[0, 0, 0.2], [1, 0, 0.2], [2, 0, 0.2]];
  const values = [1e6, 2e6, 3e6];
  const makeAsset = (id, s, e, v) => ({
    id,
    format: "tuyau_subpoint_glyphs",
    object_ids: ["subpoints:1"],
    generation_config: { starts: s, ends: e, values: v, radius_m: 0.01 }
  });
  const graphNested = createThreeSceneGraph({
    geometryAssets: [makeAsset("sp:nested", starts, ends, values)],
    visibleObjectIds: ["subpoints:1"]
  });
  const graphTyped = createThreeSceneGraph({
    geometryAssets: [makeAsset("sp:typed", new Float32Array(starts.flat()), new Float32Array(ends.flat()), new Float32Array(values))],
    visibleObjectIds: ["subpoints:1"]
  });
  try {
    const a = graphNested.objectsByObjectId.get("subpoints:1");
    const b = graphTyped.objectsByObjectId.get("subpoints:1");
    assert.equal(b.count, a.count);
    assert.deepEqual([...b.instanceMatrix.array], [...a.instanceMatrix.array]);
    assert.deepEqual([...b.instanceColor.array], [...a.instanceColor.array]);
  } finally {
    disposeThreeSceneGraph(graphNested);
    disposeThreeSceneGraph(graphTyped);
  }
});

test("flat typed arrays still enforce scene point, face and instance budgets", () => {
  assert.throws(
    () => validateSceneBudget({
      geometryAssets: [{
        id: "huge-points",
        format: "mesh",
        generation_config: { vertices: new Float32Array((SCENE_LIMITS.points + 1) * 3) }
      }]
    }),
    /points/
  );
  assert.throws(
    () => validateSceneBudget({
      geometryAssets: [{
        id: "huge-instances",
        format: "tuyau_subpoint_glyphs",
        generation_config: { starts: new Float32Array((SCENE_LIMITS.instances + 1) * 3) }
      }]
    }),
    /instances/
  );
});
