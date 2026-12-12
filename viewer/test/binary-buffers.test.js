import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import {
  applyVisualDeformationScale,
  createThreeSceneGraph,
  disposeThreeSceneGraph
} from "../src/renderer.js";
import { createViewerState, loadSceneBundleFromUrl } from "../src/sceneLoader.js";
import { SCENE_LIMITS, SceneBudgetError } from "../src/sceneBudget.js";

function makeStreamResponse(bytes, contentType = "application/octet-stream") {
  const payload = bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(bytes);
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: new Headers({ "content-type": contentType, "content-length": String(payload.byteLength) }),
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(payload);
        controller.close();
      }
    })
  };
}

function makeBinaryFixture() {
  const baseVertices = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
    [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]
  ];
  const deformedVertices = baseVertices.map(([x, y, z]) => [x, y, z + 0.5]);
  const faces = [
    [0, 1, 2], [0, 2, 3], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
    [0, 3, 7], [0, 7, 4], [1, 2, 6], [1, 6, 5]
  ];
  const vertexValues = [10, 20, 30, 40, 50, 60, 70, 80];
  const edges = [[0, 1], [1, 2], [2, 3], [3, 0]];
  const spStarts = [[0, 0, 0], [1, 0, 0], [2, 0, 0]];
  const spEnds = [[0, 0, 0.2], [1, 0, 0.2], [2, 0, 0.2]];
  const spValues = [1e6, 2e6, 3e6];

  const chunks = [];
  const views = [];
  let offset = 0;
  function append(id, typedArray, dtype, components) {
    const pad = (8 - (offset % 8)) % 8;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      offset += pad;
    }
    const raw = new Uint8Array(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    chunks.push(raw);
    views.push({
      id,
      buffer: "geometry",
      byte_offset: offset,
      byte_length: raw.byteLength,
      dtype,
      count: typedArray.length / components,
      components
    });
    offset += raw.byteLength;
  }

  append("v_def", new Float64Array(deformedVertices.flat()), "float64", 3);
  append("v_base", new Float64Array(baseVertices.flat()), "float64", 3);
  append("f_tri", new Uint32Array(faces.flat()), "uint32", 3);
  append("val_v", new Float64Array(vertexValues), "float64", 1);
  append("e_surf", new Uint32Array(edges.flat()), "uint32", 2);
  append("sp_s", new Float32Array(spStarts.flat()), "float32", 3);
  append("sp_e", new Float32Array(spEnds.flat()), "float32", 3);
  append("sp_v", new Float32Array(spValues), "float32", 1);

  const blob = new Uint8Array(offset);
  let cursor = 0;
  for (const chunk of chunks) {
    blob.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  const objects = [
    { id: "mesh:1", kind: "analysis_mesh", name: "Solid", geometry_asset_id: "asset:mesh" },
    { id: "sp:1", kind: "tuyau_subpoint_field", name: "Subpoints", geometry_asset_id: "asset:sp" }
  ];
  const objectMap = {
    "mesh:1": { entity_ref: "component:solid", kind: "analysis_mesh", geometry_asset_id: "asset:mesh" },
    "sp:1": { entity_ref: "element:p1", kind: "tuyau_subpoint_field", geometry_asset_id: "asset:sp" }
  };

  const jsonScene = {
    schema_version: "visualization.scene.v1",
    scene_id: "compare_json",
    model_id: "model:compare",
    objects,
    overlays: [],
    geometry_assets: [
      {
        id: "asset:mesh",
        format: "mesh",
        uri: "",
        bounds: [0, 0, 0, 1, 1, 1.5],
        object_ids: ["mesh:1"],
        generation_config: {
          source: "tuba.deformed_analysis_mesh.solid",
          visual_scale: 4,
          show_edges: true,
          vertices: deformedVertices,
          base_vertices: baseVertices,
          faces,
          vertex_values: vertexValues,
          surface_edge_indices: edges
        }
      },
      {
        id: "asset:sp",
        format: "tuyau_subpoint_glyphs",
        uri: "geometry/asset_sp.json",
        bounds: [0, 0, 0, 2, 0, 0.2],
        object_ids: ["sp:1"],
        generation_config: { count: 3, payload_uri: "geometry/asset_sp.json" }
      }
    ]
  };

  const binaryScene = {
    ...jsonScene,
    scene_id: "compare_bin",
    buffers: [{ id: "geometry", uri: "geometry/buffers.bin", byte_length: blob.byteLength, sha256: "sha256:" + "0".repeat(64) }],
    buffer_views: views,
    geometry_assets: [
      {
        ...jsonScene.geometry_assets[0],
        generation_config: {
          source: "tuba.deformed_analysis_mesh.solid",
          visual_scale: 4,
          show_edges: true,
          vertices: { $buffer_view: "v_def" },
          base_vertices: { $buffer_view: "v_base" },
          faces: { $buffer_view: "f_tri" },
          vertex_values: { $buffer_view: "val_v" },
          surface_edge_indices: { $buffer_view: "e_surf" }
        }
      },
      jsonScene.geometry_assets[1]
    ]
  };

  const jsonExternal = {
    asset_id: "asset:sp",
    format: "tuyau_subpoint_glyphs",
    bounds: [0, 0, 0, 2, 0, 0.2],
    object_ids: ["sp:1"],
    generation_config: { starts: spStarts, ends: spEnds, values: spValues, radius_m: 0.01 }
  };
  const binExternal = {
    ...jsonExternal,
    generation_config: {
      starts: { $buffer_view: "sp_s" },
      ends: { $buffer_view: "sp_e" },
      values: { $buffer_view: "sp_v" },
      radius_m: 0.01
    }
  };

  const makeFetcher = (files) => async (url) => {
    const key = url.replace(/^\.?\//, "");
    if (!(key in files)) {
      return { ok: false, status: 404, statusText: "Not Found" };
    }
    const value = files[key];
    return value instanceof Uint8Array
      ? makeStreamResponse(value, "application/octet-stream")
      : makeStreamResponse(JSON.stringify(value), "application/json");
  };

  return {
    jsonFetcher: makeFetcher({
      "scene.json": jsonScene,
      "metadata/object_map.json": objectMap,
      "geometry/asset_sp.json": jsonExternal
    }),
    binFetcher: makeFetcher({
      "scene.json": binaryScene,
      "metadata/object_map.json": objectMap,
      "geometry/asset_sp.json": binExternal,
      "geometry/buffers.bin": blob
    }),
    binaryScene,
    objectMap,
    blob
  };
}

test("binary scene bundle renders identically to JSON bundle via zero-copy TypedArray views", async () => {
  const { jsonFetcher, binFetcher } = makeBinaryFixture();
  const jsonBundle = await loadSceneBundleFromUrl(".", jsonFetcher);
  const binBundle = await loadSceneBundleFromUrl(".", binFetcher);

  // Confirm binary bundle hydrated directly into zero-copy TypedArray views.
  const binMeshCfg = binBundle.geometryAssets[0].generation_config;
  assert.ok(binMeshCfg.vertices instanceof Float64Array);
  assert.ok(binMeshCfg.faces instanceof Uint32Array);
  assert.ok(binMeshCfg.vertex_values instanceof Float64Array);
  const binSpCfg = binBundle.geometryPayloads.find((p) => p.asset_id === "asset:sp").generation_config;
  assert.ok(binSpCfg.starts instanceof Float32Array);
  assert.ok(binSpCfg.values instanceof Float32Array);

  const jsonState = createViewerState(jsonBundle);
  const binState = createViewerState(binBundle);
  const jsonGraph = createThreeSceneGraph(jsonState);
  const binGraph = createThreeSceneGraph(binState);

  try {
    const meshA = jsonGraph.objectsByObjectId.get("mesh:1");
    const meshB = binGraph.objectsByObjectId.get("mesh:1");
    assert.ok(meshA && meshB);
    assert.deepEqual([...meshB.geometry.getAttribute("position").array], [...meshA.geometry.getAttribute("position").array]);
    assert.deepEqual([...meshB.geometry.getAttribute("color").array], [...meshA.geometry.getAttribute("color").array]);

    applyVisualDeformationScale(jsonGraph.root, { ...jsonState, visualDeformationScale: 2 });
    applyVisualDeformationScale(binGraph.root, { ...binState, visualDeformationScale: 2 });
    const pA = new Vector3();
    const pB = new Vector3();
    const count = meshA.geometry.getAttribute("position").count;
    for (let i = 0; i < count; i += 1) {
      meshA.getVertexPosition(i, pA);
      meshB.getVertexPosition(i, pB);
      assert.ok(pA.distanceTo(pB) < 1e-6, `morphed vertex ${i} matches`);
    }

    const spA = jsonGraph.objectsByObjectId.get("sp:1");
    const spB = binGraph.objectsByObjectId.get("sp:1");
    assert.ok(spA && spB);
    assert.equal(spB.count, spA.count);
    assert.deepEqual([...spB.instanceMatrix.array], [...spA.instanceMatrix.array]);
    assert.deepEqual([...spB.instanceColor.array], [...spA.instanceColor.array]);
  } finally {
    disposeThreeSceneGraph(jsonGraph);
    disposeThreeSceneGraph(binGraph);
  }
});

test("binary buffer loader rejects byte-length mismatch, misaligned offset, and budget overflow", async () => {
  const { binaryScene, objectMap, blob } = makeBinaryFixture();

  const makeFetcher = (sceneOverride, blobOverride = blob) => async (url) => {
    const key = url.replace(/^\.?\//, "");
    if (key === "scene.json") return makeStreamResponse(JSON.stringify(sceneOverride), "application/json");
    if (key === "metadata/object_map.json") return makeStreamResponse(JSON.stringify(objectMap), "application/json");
    if (key === "geometry/buffers.bin") return makeStreamResponse(blobOverride, "application/octet-stream");
    return { ok: false, status: 404, statusText: "Not Found" };
  };

  // Truncated binary file rejected.
  await assert.rejects(
    loadSceneBundleFromUrl(".", makeFetcher(binaryScene, blob.subarray(0, 16))),
    /byte length mismatch/
  );

  // Misaligned view offset rejected.
  const misaligned = structuredClone(binaryScene);
  misaligned.buffer_views[0].byte_offset = 1;
  await assert.rejects(
    loadSceneBundleFromUrl(".", makeFetcher(misaligned)),
    /aligned/
  );

  // Oversized view count triggers SceneBudgetError.
  const oversized = {
    schema_version: "visualization.scene.v1",
    scene_id: "huge_bin",
    model_id: "model:huge",
    objects: [{ id: "m:1", kind: "analysis_mesh", geometry_asset_id: "a:1" }],
    overlays: [],
    buffers: [{ id: "g", uri: "geometry/buffers.bin", byte_length: (SCENE_LIMITS.points + 1) * 12, sha256: "sha256:" + "0".repeat(64) }],
    buffer_views: [{ id: "v", buffer: "g", byte_offset: 0, byte_length: (SCENE_LIMITS.points + 1) * 12, dtype: "float32", count: SCENE_LIMITS.points + 1, components: 3 }],
    geometry_assets: [{ id: "a:1", format: "mesh", uri: "", object_ids: ["m:1"], generation_config: { vertices: { $buffer_view: "v" } } }]
  };
  await assert.rejects(
    loadSceneBundleFromUrl(".", makeFetcher(oversized, new Uint8Array((SCENE_LIMITS.points + 1) * 12))),
    (err) => err instanceof SceneBudgetError && /points/.test(err.message)
  );
});
