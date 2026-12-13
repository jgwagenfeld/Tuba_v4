import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { reduceViewerState } from "../src/viewerState.js";

const viewerRoot = new URL("..", import.meta.url);

async function readViewerFile(...parts) {
  return readFile(new URL(path.posix.join(...parts), viewerRoot), "utf8");
}

test("clearing selection via selectObjects([]) also clears activeIssueId, activeFindingObjectId, and focusSelection", () => {
  const state = {
    objects: [{ id: "object:element:p1", name: "p1", kind: "pipe" }],
    layers: {},
    selectedObjectIds: ["object:element:p1"],
    activeIssueId: "issue:clash:1",
    activeFindingObjectId: "object:element:p1",
    focusSelection: true
  };
  const cleared = reduceViewerState(state, { type: "selectObjects", objectIds: [] });
  assert.deepEqual(cleared.selectedObjectIds, []);
  assert.equal(cleared.activeIssueId, undefined);
  assert.equal(cleared.activeFindingObjectId, undefined);
  assert.equal(cleared.focusSelection, false);
});

test("Results section follows logical Case -> Colour by -> Component order and surfaces Peak Hotspots", async () => {
  const html = await readViewerFile("index.html");
  const casePos = html.indexOf("data-result-case");
  const colorPos = html.indexOf("data-color-block");
  const controlsPos = html.indexOf("data-result-controls");
  const hotspotsPos = html.indexOf("data-rail-hotspots");
  assert.ok(casePos > 0 && colorPos > casePos && controlsPos > colorPos && hotspotsPos > controlsPos,
    "Case must precede Colour by, which must precede Component/Step controls and Peak Hotspots");

  const resultsCtrl = await readViewerFile("src/app/resultsPanelController.js");
  assert.match(resultsCtrl, /const caseHost = ctx\.dom\.resultCase \?\? ctx\.dom\.resultControls/);
  assert.match(resultsCtrl, /row\.classList\.add\("prow-stacked"\)/);
  assert.match(resultsCtrl, /function renderRailHotspotsSummary\(/);
  assert.match(resultsCtrl, /hotspots\.slice\(0, 5\)/);
});

test("right Inspector pins header and actions at the top and bridges Review to model.py", async () => {
  const html = await readViewerFile("index.html");
  const stickyPos = html.indexOf("data-inspector-sticky");
  const headPos = html.indexOf("data-inspector-head");
  const actionsPos = html.indexOf("data-property-actions");
  const propsPos = html.indexOf("data-properties");
  assert.ok(stickyPos > 0 && headPos > stickyPos && actionsPos > headPos && propsPos > actionsPos,
    "Inspector head and quick actions must sit above scrolling property sections");

  const inspector = await readViewerFile("src/app/inspectorPanel.js");
  assert.match(inspector, /className = "inspector-close"/);
  assert.match(inspector, /data-focusKey|dataset\.focusKey = "action:cut"/);
  assert.match(inspector, /dataset\.focusKey = "action:pin"/);
  assert.match(inspector, /Show in model\.py · Ln \$\{sourceLine\}/);
});

test("canvas empty-click and Escape support standard 3D CAD deselect and measure cancel", async () => {
  const app = await readViewerFile("src/app.js");
  assert.match(app, /else if \(!event\.shiftKey && \(\(currentState\.selectedObjectIds\?\.length \?\? 0\) > 0 \|\| currentState\.activeIssueId\)\)/);
  assert.match(app, /if \(measuring\) \{[\s\S]*?measuring = false;/);
  assert.match(app, /function renderMeasureBanner\(\)/);
  assert.match(app, /glyph: "\+Y"/);
  assert.match(app, /backdrop-swatch-/);
});

test("bottom drawers stay mutually exclusive and Tables & issues provides section tabs", async () => {
  const html = await readViewerFile("index.html");
  const statusCtrl = await readViewerFile("src/app/statusAndHeader.js");
  const app = await readViewerFile("src/app.js");

  assert.match(html, /data-drawer-tabs/);
  assert.match(html, /data-rail-nav/);
  assert.match(statusCtrl, /if \(open && dom\.reviewDrawer\?\.open\) \{\s*dom\.reviewDrawer\.open = false;/);
  assert.match(statusCtrl, /dom\.reviewDrawer\?\.addEventListener\("toggle"/);
  assert.match(app, /function renderDrawerTabs\(\)/);
  assert.match(app, /function renderRailNav\(\)/);
});

test("rail-toggle centers its chevron, uses border-left: 0 when open, and header stays anchored", async () => {
  const railCss = await readViewerFile("src/styles/review-rail.css");
  const studioCss = await readViewerFile("src/styles/studio-code.css");

  assert.match(railCss, /\.rail-toggle\s*\{[^}]*display:\s*grid[^}]*place-items:\s*center/s);
  assert.match(railCss, /\.rail-toggle\[hidden\]\s*\{[^}]*display:\s*none/s);
  assert.match(railCss, /body\[data-rail-open="true"\] \.rail-toggle\s*\{[^}]*border-left:\s*0/s);
  assert.doesNotMatch(railCss, /body\[data-rail-open="true"\] \.rail-toggle\s*\{[^}]*border-right:\s*0/s);
  assert.match(railCss, /\.cockpit-rail \.wall-section-toggle\s*\{[^}]*justify-content:\s*flex-start/s);
  assert.match(studioCss, /\.code-pane \.code-run\[data-primary="false"\]/);
  assert.match(studioCss, /\.header-leading\s*\{[^}]*display:\s*flex/s);
});
