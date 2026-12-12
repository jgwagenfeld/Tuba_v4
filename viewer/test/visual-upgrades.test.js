import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { highlightComm, highlightPython } from "../src/codeHighlight.js";
import {
  bendParamsLiteral,
  scriptParamEditors,
  supportFrictionLiteral,
  withBendParam,
  withSupportFriction
} from "../src/codeLink.js";
import { createThreeSceneGraph } from "../src/renderer.js";
import {
  createEngineeringCamera,
  createPerspectiveEngineeringCamera,
  syncCameraProjection
} from "../src/renderer/camera.js";
import { canLive3DMorph } from "../src/renderer/deformationMorph.js";
import { resolveViewportBackdrop, VIEWPORT_BACKDROPS } from "../src/renderer/materialsShaders.js";
import { declutterValueLabels } from "../src/renderer/valueLabels.js";
import {
  buildHoverProbe,
  computeMaxMinCallouts,
  formatMeasurementSummary,
  updateMeasurementSceneGroup,
  updateStationMarkerGroup
} from "../src/renderer/viewportOverlays.js";
import { updateCandidateGhostGroup } from "../src/renderer/candidateDiffOverlay.js";
import { createCandidateDecisionController } from "../src/app/candidateDecisionController.js";
import { createViewerState } from "../src/sceneLoader.js";
import { buildDiagram, diagramSvg, findRuns, sampleDiagramAtStation } from "../src/stationDiagram.js";

test("syncCameraProjection preserves visible half-height across Ortho <-> Perspective switches", () => {
  const target = new THREE.Vector3(2, 1, 0);
  const ortho = createEngineeringCamera(1.6, 5);
  ortho.position.set(12, 11, 10);
  ortho.zoom = 1.4;
  ortho.lookAt(target);
  ortho.updateProjectionMatrix();
  ortho.updateMatrixWorld();

  const persp = createPerspectiveEngineeringCamera(1.6);
  syncCameraProjection(ortho, persp, target);

  const expectedHalfH = (ortho.top - ortho.bottom) / (2 * ortho.zoom);
  const distPersp = persp.position.distanceTo(target);
  const actualHalfH = distPersp * Math.tan(THREE.MathUtils.degToRad(persp.fov) / 2);
  assert.ok(Math.abs(actualHalfH - expectedHalfH) < 1e-4, `expected ${expectedHalfH}, got ${actualHalfH}`);

  // Round-trip back to orthographic.
  const ortho2 = createEngineeringCamera(1.6, 5);
  syncCameraProjection(persp, ortho2, target);
  const roundTripHalfH = (ortho2.top - ortho2.bottom) / (2 * ortho2.zoom);
  assert.ok(Math.abs(roundTripHalfH - expectedHalfH) < 1e-4, `expected ${expectedHalfH}, got ${roundTripHalfH}`);
});

test("resolveViewportBackdrop exposes light, slate, and dark themes with safe fallback", () => {
  assert.equal(resolveViewportBackdrop("light").background, VIEWPORT_BACKDROPS.light.background);
  assert.equal(resolveViewportBackdrop("slate").background, VIEWPORT_BACKDROPS.slate.background);
  assert.equal(resolveViewportBackdrop("dark").background, VIEWPORT_BACKDROPS.dark.background);
  assert.equal(resolveViewportBackdrop("unknown").id, "light");
});

test("declutterValueLabels separates overlapping 3D sprites and emits leader lines", () => {
  const scene = new THREE.Scene();
  const camera = createEngineeringCamera(1.5, 5);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  const makeSprite = (priority) => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial());
    sprite.position.set(0, 0, 0);
    sprite.scale.set(1.2, 0.35, 1);
    sprite.userData.labelSprite = true;
    sprite.userData.anchorPosition = new THREE.Vector3(0, 0, 0);
    sprite.userData.labelPriority = priority;
    sprite.userData.pixelHeight = 20;
    sprite.userData.aspect = 3.5;
    scene.add(sprite);
    return sprite;
  };
  const s1 = makeSprite(3);
  const s2 = makeSprite(1);
  scene.updateMatrixWorld(true);

  const graph = { root: scene, scene, camera, allSprites: [s1, s2], renderableObjects: [] };
  const leaders = declutterValueLabels(graph, camera, { width: 900, height: 600 });

  assert.ok(s1.position.distanceTo(s2.position) > 0.05, "overlapping labels must separate in world space");
  assert.ok(leaders.length >= 1, "shifted labels must emit leader line connectors");
});

test("continuous pipe contours paint axial vertex colors when nodal displacements vary", () => {
  const bundle = {
    scene: {
      schema_version: "1.0.0",
      metadata: { title: "Axial contour test" },
      layers: [{ id: "geometry:pipes", label: "Pipes", category: "geometry", visible: true }],
      objects: [{
        id: "object:element:pipe_0",
        name: "pipe_0",
        kind: "pipe",
        entity_ref: "element:pipe_0",
        layer_id: "geometry:pipes",
        geometry_asset_id: "asset:pipe_0",
        metadata: { nodes: ["N1", "N2"] }
      }],
      geometry_assets: [{
        id: "asset:pipe_0",
        format: "tube",
        bounds: [0, -0.1, -0.1, 4, 0.1, 0.1],
        layer_ids: ["geometry:pipes"],
        object_ids: ["object:element:pipe_0"],
        generation_config: {
          points: [[0, 0, 0], [4, 0, 0]],
          radius_m: 0.1,
          color: "#2a7b88"
        }
      }],
      result_states: [{ id: "state:hot", label: "Hot", load_case: "Hot" }],
      result_fields: [{
        id: "field:disp:hot",
        label: "displacement_magnitude",
        unit: "m",
        load_case: "Hot",
        result_state_id: "state:hot",
        overlay_id: "overlay:disp:hot",
        support: "node",
        components: ["magnitude"],
        range: [0, 0.04]
      }],
      overlays: [{
        id: "overlay:disp:hot",
        kind: "solver_result",
        data: {
          result_type: "displacement",
          result_state_id: "state:hot",
          load_case: "Hot",
          values: { N1: 0.0, N2: 0.04 },
          vectors: [
            { node_id: "N1", object_ids: ["object:element:pipe_0"] },
            { node_id: "N2", object_ids: ["object:element:pipe_0"] }
          ]
        }
      }]
    },
    review: null
  };

  const smoothState = createViewerState(bundle);
  smoothState.stage = "review";
  smoothState.colorChannel = "results";
  smoothState.continuousPipeContours = true;

  const smoothGraph = createThreeSceneGraph(smoothState);
  const smoothMesh = smoothGraph.objectsByObjectId.get("object:element:pipe_0");
  assert.ok(smoothMesh?.geometry?.getAttribute("color"), "continuous contour tube must carry vertex colors");
  assert.equal(smoothMesh.material.vertexColors, true);
  // First ring vs last ring should carry distinct RGB colors along the gradient.
  const colAttr = smoothMesh.geometry.getAttribute("color");
  const startR = colAttr.getX(0);
  const endR = colAttr.getX(colAttr.count - 1);
  assert.ok(Math.abs(startR - endR) > 0.05, "axial vertex colors should vary from N1 to N2");

  // Disabling continuousPipeContours reverts to flat element color.
  const flatState = { ...smoothState, continuousPipeContours: false };
  const flatGraph = createThreeSceneGraph(flatState);
  const flatMesh = flatGraph.objectsByObjectId.get("object:element:pipe_0");
  assert.equal(flatMesh.material.vertexColors, false);
});

test("canLive3DMorph enables GPU morphing within triangle budget and falls back above budget", () => {
  const smallRoot = new THREE.Group();
  const smallMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  smallMesh.userData.visualDeformationSourceScale = 10;
  smallRoot.add(smallMesh);
  assert.equal(canLive3DMorph({ root: smallRoot }), true);

  const hugeGeom = new THREE.BufferGeometry();
  hugeGeom.setAttribute("position", new THREE.BufferAttribute(new Float32Array(900_000 * 3), 3));
  const hugeRoot = new THREE.Group();
  const hugeMesh = new THREE.Mesh(hugeGeom);
  hugeMesh.userData.visualDeformationSourceScale = 10;
  hugeRoot.add(hugeMesh);
  assert.equal(canLive3DMorph({ root: hugeRoot }), false);
});

test("hover probe, 3D measurement ruler, station marker, and max/min callouts report real scene data", () => {
  const state = createViewerState({
    scene: {
      schema_version: "1.0.0",
      layers: [{ id: "geometry:pipes", label: "Pipes", category: "geometry", visible: true }],
      objects: [
        {
          id: "object:element:p1",
          name: "Pipe 1",
          kind: "pipe",
          entity_ref: "element:p1",
          layer_id: "geometry:pipes",
          geometry_asset_id: "asset:p1",
          metadata: { section: "DN100", material: "P235GH", source_line: 14 }
        },
        {
          id: "object:element:p2",
          name: "Pipe 2",
          kind: "pipe",
          entity_ref: "element:p2",
          layer_id: "geometry:pipes",
          geometry_asset_id: "asset:p2",
          metadata: { section: "DN100", material: "P235GH", source_line: 15 }
        }
      ],
      geometry_assets: [
        { id: "asset:p1", format: "tube", bounds: [0, -0.1, -0.1, 2, 0.1, 0.1], layer_ids: ["geometry:pipes"], object_ids: ["object:element:p1"], generation_config: { points: [[0, 0, 0], [2, 0, 0]], radius_m: 0.1 } },
        { id: "asset:p2", format: "tube", bounds: [2, -0.1, -0.1, 4, 0.1, 0.1], layer_ids: ["geometry:pipes"], object_ids: ["object:element:p2"], generation_config: { points: [[2, 0, 0], [4, 0, 0]], radius_m: 0.1 } }
      ],
      result_states: [{ id: "state:hot", label: "Hot", load_case: "Hot" }],
      result_fields: [{
        id: "field:vmis:hot",
        label: "Von Mises",
        unit: "Pa",
        load_case: "Hot",
        result_state_id: "state:hot",
        overlay_id: "overlay:vmis:hot",
        support: "cell",
        components: ["magnitude"],
        range: [35e6, 120e6]
      }],
      overlays: [{
        id: "overlay:vmis:hot",
        kind: "solver_result",
        data: {
          result_type: "stress",
          result_state_id: "state:hot",
          load_case: "Hot",
          values: { "object:element:p1": 120e6, "object:element:p2": 35e6 }
        }
      }]
    },
    review: null
  });

  // Build probe surfaces model.py line and section/material.
  state.stage = "build";
  const buildProbe = buildHoverProbe(state, { objectId: "object:element:p1", point: [1, 0, 0] });
  assert.equal(buildProbe.title, "Pipe 1");
  assert.match(buildProbe.subtitle, /DN100.*P235GH.*model\.py:14/);

  // Review probe surfaces live Code_Aster scalar value.
  state.stage = "review";
  state.colorChannel = "results";
  state.maxMinCalloutsVisible = true;
  const reviewProbe = buildHoverProbe(state, { objectId: "object:element:p1", point: [1, 0, 0] });
  assert.match(reviewProbe.metric, /120/);

  // Max/Min callouts report both extremes when visible.
  const graph = createThreeSceneGraph(state);
  const callouts = computeMaxMinCallouts(state, graph);
  assert.equal(callouts.length, 2);
  assert.equal(callouts[0].kind, "max");
  assert.equal(callouts[0].objectId, "object:element:p1");
  assert.equal(callouts[1].kind, "min");
  assert.equal(callouts[1].objectId, "object:element:p2");

  // 3D measurement ruler & summary + station marker attach and clear cleanly.
  const pts = [{ point: [0, 0, 0] }, { point: [3, 4, 0] }];
  const summary = formatMeasurementSummary(pts, "si_engineering");
  assert.match(summary.primary, /L = 5(?:\.0+)? m/);
  assert.match(summary.detail, /ΔX 3(?:\.0+)? m.*ΔY 4(?:\.0+)? m/);
  const ruler = updateMeasurementSceneGroup(graph, pts);
  assert.ok(ruler && graph.measurementGroup === ruler);
  assert.ok(ruler.children.length >= 5, "ruler should contain endpoint markers, main line, and orthogonal legs");
  updateMeasurementSceneGroup(graph, []);
  assert.equal(graph.measurementGroup, null);

  const marker = updateStationMarkerGroup(graph, [1.5, 0, 0]);
  assert.ok(marker && graph.stationMarkerGroup === marker);
  updateStationMarkerGroup(graph, null);
  assert.equal(graph.stationMarkerGroup, null);
});

test("station diagram sampling maps 2D plot stations back to 3D pipe coordinates", () => {
  const state = {
    unitSystem: "si_engineering",
    activeResultStateId: "s1",
    activeLoadCase: "Hot",
    objects: [
      { id: "e1", kind: "pipe", name: "Pipe 1", geometry_asset_id: "a1", metadata: { element_type: "pipe_str", section: "s1", material: "m1", nodes: ["N1", "N2"] } },
      { id: "e2", kind: "pipe", name: "Pipe 2", geometry_asset_id: "a2", metadata: { element_type: "pipe_str", section: "s1", material: "m1", nodes: ["N2", "N3"] } }
    ],
    geometryAssets: [
      { id: "a1", format: "tube", bounds: [0, 0, 0, 2, 0, 0], object_ids: ["e1"], generation_config: { source: "tuba.element", points: [[0, 0, 0], [2, 0, 0]], radius_m: 0.05 } },
      { id: "a2", format: "tube", bounds: [2, 0, 0, 4, 0, 0], object_ids: ["e2"], generation_config: { source: "tuba.element", points: [[2, 0, 0], [4, 0, 0]], radius_m: 0.05 } }
    ],
    overlays: [{
      id: "ov:efge",
      kind: "solver_result",
      data: {
        result_type: "internal_forces",
        result_state_id: "s1",
        load_case: "Hot",
        element_results: {
          e1: { forces_n1: [0, 0, 0, 0, 1000, 0], forces_n2: [0, 0, 0, 0, 3000, 0] },
          e2: { forces_n1: [0, 0, 0, 0, 3000, 0], forces_n2: [0, 0, 0, 0, 5000, 0] }
        }
      }
    }]
  };
  const runs = findRuns(state);
  assert.equal(runs.length, 1);
  const diagram = buildDiagram(state, runs[0], "MFY");
  assert.ok(diagram);
  const mid = sampleDiagramAtStation(diagram, 1.0);
  assert.ok(mid);
  assert.ok(Math.abs(mid.value - 2000) < 1e-6);
  assert.deepEqual(mid.point, [1, 0, 0]);

  const svg = diagramSvg(diagram);
  assert.match(svg, /data-plot-left="/);
  assert.match(svg, /class="diagram-cursor"/);
  assert.match(svg, /data-element-id="e1"/);
});

test("codeHighlight escapes HTML safely and tokenizes Python and Code_Aster .comm", () => {
  const py = 'with model.pipe(section="DN100") as b:\n    b.run(4.0)  # <script>alert(1)</script>\n';
  const pyHtml = highlightPython(py);
  assert.doesNotMatch(pyHtml, /<script>/);
  assert.match(pyHtml, /&lt;script&gt;/);
  assert.match(pyHtml, /<span class="tok-kw">with<\/span>/);
  assert.match(pyHtml, /<span class="tok-fn">pipe<\/span>/);
  assert.match(pyHtml, /<span class="tok-str">&quot;DN100&quot;<\/span>/);
  assert.match(pyHtml, /<span class="tok-num">4\.0<\/span>/);
  assert.match(pyHtml, /<span class="tok-com"># &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/span>/);
  // Verbatim text content check (stripping HTML tags + decoding entities).
  const stripped = pyHtml
    .replace(/\u200b$/, "")
    .replace(/<[^>]+>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
  assert.equal(stripped, py);

  const comm = "DEBUT()\nRESU = MECA_STATIQUE(MODELE=MOD, CHAM_MATER=MAT)\nFIN()";
  const commHtml = highlightComm(comm);
  assert.match(commHtml, /<span class="tok-op">DEBUT<\/span>/);
  assert.match(commHtml, /<span class="tok-op">MECA_STATIQUE<\/span>/);
  assert.match(commHtml, /<span class="tok-arg">MODELE<\/span>/);
});

test("codeLink parses and rewrites bend radius/angle and support friction literals", () => {
  const bendLine = '    b.bend(radius=0.3, angle=90.0, plane="XY")  # elbow';
  assert.deepEqual(bendParamsLiteral(bendLine), { radius: 0.3, angle: 90 });
  assert.equal(withBendParam(bendLine, "radius", 0.45), '    b.bend(radius=0.45, angle=90.0, plane="XY")  # elbow');
  assert.equal(withBendParam(bendLine, "angle", 45), '    b.bend(radius=0.3, angle=45.0, plane="XY")  # elbow');
  assert.equal(bendParamsLiteral("    b.bend(radius=R, angle=A)"), null);

  const suppLine = 'model.add_support("N2", kind="sliding", friction_coefficient=0.3)  # PTFE';
  assert.deepEqual(supportFrictionLiteral(suppLine), { key: "friction_coefficient", value: 0.3 });
  assert.equal(
    withSupportFriction(suppLine, 0.15),
    'model.add_support("N2", kind="sliding", friction_coefficient=0.15)  # PTFE'
  );

  const editors = scriptParamEditors(bendLine);
  assert.deepEqual(editors.map((e) => e.id), ["radius", "angle"]);
  assert.equal(editors[0].apply(0.5), '    b.bend(radius=0.5, angle=90.0, plane="XY")  # elbow');
});

test("updateCandidateGhostGroup draws translucent amber A/B ghost routes and shifts with deformation scale", () => {
  const scene = new THREE.Scene();
  const graph = { scene };
  const geomA = {
    candidate_id: "c1",
    has_displacements: true,
    segments: [{
      element_id: "pipe_0",
      type: "pipe_straight",
      radius_m: 0.05,
      cold_points: [[0, 0, 0], [4, 0, 0]],
      displacements: [[0, 0, 0], [0, 0.1, 0]]
    }],
    supports: [{ id: "S0", node: "N0", type: "anchor", point: [0, 0, 0] }]
  };

  const coldGroup = updateCandidateGhostGroup(graph, geomA, 0);
  assert.ok(coldGroup && graph.candidateGhostGroup === coldGroup);
  assert.equal(coldGroup.children.length, 3, "ghost overlay should contain tube, dashed centerline, and support ring");
  const coldY = coldGroup.children[0].position.y;

  const defGroup = updateCandidateGhostGroup(graph, geomA, 10);
  assert.ok(defGroup.children[0].position.y > coldY + 0.4, "ghost tube midpoint should shift with deformation scale");

  updateCandidateGhostGroup(graph, null);
  assert.equal(graph.candidateGhostGroup, null);
});

test("createCandidateDecisionController fetches candidate matrix and wires A/B comparison ghost", async () => {
  const ghosts = [];
  const makeNode = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      className: "",
      textContent: "",
      hidden: false,
      disabled: false,
      value: "",
      children: [],
      attrs: {},
      listeners: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = [...nodes]; },
      addEventListener(type, fn) { this.listeners[type] = fn; }
    };
    return el;
  };
  const dom = {
    candidatesSection: makeNode("details"),
    candidatesPanel: makeNode("div"),
    candidateCompareStrip: makeNode("div")
  };
  const controller = createCandidateDecisionController({
    dom,
    studio: { available: true },
    document: { createElement: makeNode },
    getState: () => ({ embed: false, unitSystem: "si_engineering", objects: [] }),
    setCandidateGhost: (g) => ghosts.push(g),
    fetch: async (url) => {
      if (url === "/api/candidates") {
        return {
          ok: true,
          json: async () => ({
            available: true,
            session_id: "S1",
            solver_calls_used: 2,
            max_solver_calls: 10,
            feasible_candidate_ids: ["c2"],
            promoted_candidate_id: null,
            steering_notes: [{ message: "Keep +Y clear", entity_ref: "node:N0" }],
            candidates: [
              { id: "c1", intent: "Baseline", outcome: "rejected_constraint", pass_count: 1, fail_count: 1, objectives: { pipe_length_m: 10 }, metrics: { max_reaction_force_n: 14000 } },
              { id: "c2", intent: "Loop", outcome: "feasible_retained", pass_count: 2, fail_count: 0, objectives: { pipe_length_m: 14 }, metrics: { max_reaction_force_n: 4200 } }
            ]
          })
        };
      }
      if (url.startsWith("/api/candidates/compare")) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            fixed_count: 1,
            regressed_count: 0,
            changed_line_count: 4,
            source_diff: "--- c1/model.py\n+++ c2/model.py\n+pipe.bend(...)",
            metric_deltas: { max_reaction_force_n: { a: 14000, b: 4200, delta: -9800, delta_pct: -70 } },
            objective_deltas: { pipe_length_m: { a: 10, b: 14, delta: 4, delta_pct: 40 } },
            geometry_a: { candidate_id: "c1", segments: [] }
          })
        };
      }
      return { ok: false, json: async () => ({}) };
    }
  });

  const data = await controller.refresh();
  assert.equal(data.candidates.length, 2);
  assert.equal(dom.candidatesSection.hidden, false);

  await controller.toggleReference("c1");
  assert.equal(dom.candidateCompareStrip.hidden, false);
  assert.equal(ghosts.at(-1)?.candidate_id, "c1");
});
