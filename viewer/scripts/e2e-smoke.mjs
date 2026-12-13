import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createServer, preview } from "vite";
import { formatPropertyValue } from "../src/units.js";

const viewerRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scenario = process.argv[2] ?? "smoke";

// A clash marker is gated twice - by its own object layer and by the overlay
// layer that owns markers of its kind - so both leaves have to move together.
// Each click re-renders the tree, so the locator is re-resolved every time.
async function setLayerLeaves(page, label, visible) {
  const leaves = page.getByLabel(label);
  const count = await leaves.count();
  assert.ok(count > 0, `expected at least one layer leaf matching ${label}`);
  for (let index = 0; index < count; index += 1) {
    await (visible ? leaves.nth(index).check() : leaves.nth(index).uncheck());
  }
}

// The rail is one column now: issues are always present, so "open the issues
// task" is just "open the rail". Kept as a named helper so the scenarios read
// the same as they did when Issues was a destination.
async function openIssuesTask(page) {
  await openReviewControls(page);
}

// Likewise for results: the result refinements are always in the column.
// Settle a frame after opening, because a layer change reaches the framebuffer a
// frame later and a baseline snapshot must not race it.
async function openResultsTask(page) {
  await openReviewControls(page);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
}

// review.json is probed, not required: a model-review or legacy scene-only
// bundle has none, and its absence is how loadReview decides the bundle is
// review-less. The browser logs that 404 whatever the loader does with it, so
// it is expected traffic rather than an unexpected event. Matched by URL, so
// every other 404 still fails the scenario.
const EXPECTED_MISSING_RESOURCE = /\/review\.json$/;

function captureUnexpectedBrowserEvents(page) {
  page.__tubaUnexpectedBrowserEvents = [];
  page.on("pageerror", (error) => page.__tubaUnexpectedBrowserEvents.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") {
      return;
    }
    if (EXPECTED_MISSING_RESOURCE.test(message.location()?.url ?? "")) {
      return;
    }
    page.__tubaUnexpectedBrowserEvents.push(`console: ${message.text()}`);
  });
  page.on("requestfailed", (request) => {
    if (EXPECTED_MISSING_RESOURCE.test(request.url())) {
      return;
    }
    page.__tubaUnexpectedBrowserEvents.push(
      `requestfailed: ${request.url()} ${request.failure()?.errorText ?? "unknown"}`
    );
  });
}

async function rememberCanvas(page) {
  await page.locator("[data-canvas]").evaluate((canvas) => {
    window.__tubaE2eCanvas = canvas;
    canvas.dataset.e2ePersistent = "true";
  });
}

async function assertSameCanvas(page) {
  assert.equal(
    await page.evaluate(() => document.querySelector('[data-canvas][data-e2e-persistent="true"]') === window.__tubaE2eCanvas),
    true
  );
  assert.equal(await page.locator('[data-canvas][data-e2e-persistent="true"]').isVisible(), true);
}

async function openReviewControls(page) {
  const toggle = page.locator("[data-rail-toggle]");
  await toggle.waitFor();
  if (await toggle.getAttribute("aria-expanded") !== "true") {
    await toggle.focus();
    await page.keyboard.press("Enter");
  }
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.equal(await page.locator("[data-task-rail]").isVisible(), true);
}

async function framebufferFingerprint(canvas) {
  return canvas.evaluate((target) => {
    const gl = target.getContext("webgl2") || target.getContext("webgl");
    const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let hash = 2166136261;
    const step = Math.max(4, Math.floor(pixels.length / 4096 / 4) * 4);
    for (let index = 0; index < pixels.length; index += step) hash = Math.imul(hash ^ pixels[index], 16777619);
    return hash >>> 0;
  });
}

async function framebufferSnapshot(canvas) {
  return canvas.evaluate((target) => {
    const gl = target.getContext("webgl2") || target.getContext("webgl");
    const pixels = gl
      ? new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4)
      : target.getContext("2d").getImageData(0, 0, target.width, target.height).data;
    if (gl) gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let hash = 2166136261;
    const samples = [];
    const step = Math.max(4, Math.floor(pixels.length / 4096 / 4) * 4);
    for (let index = 0; index < pixels.length; index += step) {
      hash = Math.imul(hash ^ pixels[index], 16777619);
      samples.push(pixels[index], pixels[index + 1], pixels[index + 2], pixels[index + 3]);
    }
    return { hash: hash >>> 0, samples };
  });
}

const scenarios = {
  "compact-connections": {
    bundle: "/test/fixtures/smoke_scene",
    minimumObjects: 1,
    async beforeNavigate(page) {
      await page.route("**/smoke_scene/scene.json", async route => {
        const response = await route.fetch();
        const scene = await response.json();
        for (const [id, status] of [["resolved", "meshed"], ["unresolved", "authored"]]) {
          scene.objects.push({
            id, name: id, kind: "interface_mapping", entity_ref: `coupling:${id}`,
            metadata: {
              owner_refs: ["element:pipe_smoke"], source_ref: "element:pipe_smoke", target_ref: `port:${id}`,
              model_mapping: "1D pipe ↔ 3D solid", interface_mapping: "0D endpoint ↔ 2D cut face",
              method: "LIAISON_ELEM / 3D_TUYAU", status, target_geometry_available: status === "meshed",
              face_group: "G_END_N2", node_group: "G_NODE_N2", element_ids: ["VS1"], node_ids: ["VN1", "VN2", "VN3"]
            }
          });
        }
        await route.fulfill({ response, json: scene });
      });
    },
    async run(page) {
      await page.setViewportSize({ width: 1024, height: 768 });
      await openReviewControls(page);
      await page.locator("[data-objects-section]").evaluate(details => { details.open = true; });
      await page.locator('button[data-object-id="object:element:pipe_smoke"]').click();
      const details = page.locator('[data-mapping-details="interface_mapping:resolved"]');
      const section = details.locator("..");
      assert.deepEqual(await section.locator(":scope > table th").allTextContents(), ["Model coupling", "Source", "Target", "Status"]);
      assert.equal(await details.evaluate(element => element.open), false);
      assert.equal(await details.getByText("G_END_N2", { exact: true }).isVisible(), false);
      const collapsedHeight = (await section.boundingBox()).height;
      await details.locator("summary").focus();
      await page.keyboard.press("Enter");
      assert.equal(await details.getByText("G_END_N2", { exact: true }).isVisible(), true);
      assert.match(await details.textContent(), /3D_TUYAU/);
      assert.match(await details.textContent(), /Mapped cells1Mapped nodes3/);
      assert.ok((await section.boundingBox()).height > collapsedHeight + 100);
      await page.locator("[data-unit-system]").click();
      assert.equal(await details.evaluate(element => element.open), true, "panel refresh preserves expanded mapping details");
      await details.locator("summary").click();
      assert.equal(await details.getByText("G_END_N2", { exact: true }).isVisible(), false);
      const unresolved = page.locator('[data-mapping-details="interface_mapping:unresolved"]').locator("..");
      assert.equal(await unresolved.getByText("Authored footprint; mesh membership unresolved", { exact: true }).isVisible(), true);
      assert.equal(await unresolved.getByText("Unavailable; selected surface cannot be highlighted", { exact: true }).isVisible(), true);
      assert.equal(await unresolved.getByText("Mapped nodes", { exact: true }).count(), 0);
    }
  },
  "number-display": {
    bundle: "/code-aster-review",
    minimumObjects: 1,
    beforeNavigate(page) {
      captureUnexpectedBrowserEvents(page);
      page.setDefaultNavigationTimeout(60_000);
    },
    async run(page) {
      await openReviewControls(page);
      const reading = await page.evaluate(() => {
        const state = window.__tubaViewer.state;
        const stress = state.overlays.find((overlay) => overlay.data?.result_type === "stress");
        const [objectId, value] = Object.entries(stress.data.values).find(([_id, value]) => String(value).length > 10);
        const forces = state.overlays.find((overlay) => overlay.data?.result_type === "internal_forces").data.values[objectId];
        return { objectId, value, forces, source: state.resultStates[0].data.solver_name };
      });
      assert.match(reading.source, /code_aster/i);
      await page.locator("[data-objects-section] > summary").click();
      await page.getByRole("searchbox", { name: "Search objects" }).fill(reading.objectId);
      await page.locator(`[data-object-id="${reading.objectId}"]`).click();
      const properties = page.locator("[data-properties]");
      const scalar = properties.getByTitle(String(reading.value), { exact: true }).first();
      assert.equal(await scalar.textContent(), formatPropertyValue(reading.value));
      assert.notEqual(await scalar.textContent(), String(reading.value));
      const vector = properties.getByTitle(JSON.stringify(reading.forces), { exact: true }).first();
      assert.equal(await vector.textContent(), formatPropertyValue(reading.forces));

      const colour = page.getByRole("combobox", { name: "Colour the scene by" });
      const field = await colour.locator('optgroup[label="Results"] option').first().getAttribute("value");
      await colour.selectOption(field);
      await page.locator("[data-result-filters] > summary").click();
      await page.getByLabel("Legend min", { exact: true }).fill("100");
      await page.getByLabel("Legend min", { exact: true }).dispatchEvent("change");
      await page.getByLabel("Legend max", { exact: true }).fill("100.002");
      await page.getByLabel("Legend max", { exact: true }).dispatchEvent("change");
      assert.deepEqual(await page.locator("[data-legend-ticks] span").allTextContents(), ["100", "100.002"]);
      assert.match(await page.locator("[data-legend-scale]").textContent(), /100 – 100\.002/);
      await page.getByLabel("Legend min", { exact: true }).fill("100.0001");
      await page.getByLabel("Legend min", { exact: true }).dispatchEvent("change");
      await page.getByLabel("Legend max", { exact: true }).fill("100.0002");
      await page.getByLabel("Legend max", { exact: true }).dispatchEvent("change");
      assert.equal(await page.getByLabel("Legend min", { exact: true }).inputValue(), "100.0001");
      assert.equal(await page.getByLabel("Legend max", { exact: true }).inputValue(), "100.0002");
      assert.deepEqual(await page.locator("[data-legend-ticks] span").allTextContents(), ["100.0001", "100.0002"]);
      await page.locator("[data-unit-system]").click();
      assert.deepEqual(await page.locator("[data-legend-ticks] span").allTextContents(), ["1.000001e+8", "1.000002e+8"]);
      await page.locator("[data-unit-system]").click();
      await page.getByRole("button", { name: "Round bounds", exact: true }).click();
      assert.deepEqual(await page.locator("[data-legend-ticks] span").allTextContents(), ["100.0001", "100.0002"]);
      assert.equal(await page.evaluate(({ objectId }) => window.__tubaViewer.state.overlays.find((overlay) => overlay.data?.result_type === "stress").data.values[objectId], reading), reading.value);
      assert.deepEqual(page.__tubaUnexpectedBrowserEvents, []);
    }
  },
  "display-palette": {
    bundle: "code-aster-review",
    minimumObjects: 1,
    beforeNavigate(page) {
      captureUnexpectedBrowserEvents(page);
      page.setDefaultNavigationTimeout(60_000);
    },
    async run(page) {
      const review = page.locator('button[data-mode="review"]');
      if (await review.isVisible()) await review.click();
      const palette = page.locator("[data-display-palette]");
      const trigger = palette.locator(":scope > summary");
      const canvas = page.locator("[data-canvas]");
      assert.equal(await page.locator("[data-objects-section]").evaluate(el => el.open), false);
      assert.equal(await palette.evaluate(el => el.open), false);
      await trigger.click();
      const geometry = palette.getByRole("checkbox", { name: "Geometry", exact: true });
      await geometry.check();
      const before = await framebufferFingerprint(canvas);
      await geometry.focus();
      await geometry.press("Space");
      await page.waitForFunction(() => document.querySelector('[data-body="geometry"]').dataset.bodyVisible === "false");
      assert.equal(await geometry.isChecked(), false);
      assert.equal(await geometry.evaluate(el => el === document.activeElement), true);
      assert.notEqual(await framebufferFingerprint(canvas), before, "visibility must update the actual canvas");
      await geometry.press("Space");
      assert.equal(await geometry.isChecked(), true);
      const opacity = palette.locator('[data-body-opacity="geometry"]');
      const priorOpacity = await opacity.textContent();
      const opaqueFrame = await framebufferFingerprint(canvas);
      await opacity.click();
      assert.notEqual(await opacity.textContent(), priorOpacity);
      assert.notEqual(await framebufferFingerprint(canvas), opaqueFrame, "opacity must update the actual canvas");
      assert.equal(await palette.evaluate(el => el.open), true, "toggling keeps the palette open");
      await opacity.press("Escape");
      assert.equal(await palette.evaluate(el => el.open), false);
      assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
      await page.locator("[data-rail-toggle]").click();
      assert.equal(await page.locator("[data-task-rail]").isVisible(), false);
      for (const width of [1280, 800, 390]) {
        await page.setViewportSize({ width, height: 800 });
        if (!(await palette.evaluate(el => el.open))) await trigger.click();
        const box = await palette.boundingBox();
        const view = await canvas.boundingBox();
        assert.ok(box.x >= view.x && box.x + box.width <= view.x + view.width + 1);
        assert.ok(box.y >= view.y && box.y + box.height <= view.y + view.height + 1);
        assert.equal(await palette.evaluate(el => el.scrollWidth <= el.clientWidth), true);
      }
      await page.setViewportSize({ width: 1280, height: 800 });
      const { default: AxeBuilder } = await import("@axe-core/playwright");
      const accessibility = await new AxeBuilder({ page }).include("[data-display-palette]").analyze();
      assert.deepEqual(accessibility.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })), []);
      await page.screenshot({ path: "../.build/display-palette.png" });
      await page.getByRole("button", { name: /^Reset 3D view\b/ }).click();
      assert.equal(await palette.evaluate(el => el.open), false, "outside click dismisses the palette");
      assert.deepEqual(page.__tubaUnexpectedBrowserEvents, []);
    }
  },
  "context-menu": {
    bundle: "code-aster-review",
    minimumObjects: 1,
    beforeNavigate: captureUnexpectedBrowserEvents,
    async run(page) {
      const canvas = page.locator("[data-canvas]");
      const actions = page.locator("[data-selection-tools]");
      const menu = page.getByRole("menu", { name: "Component actions", exact: true });
      assert.equal(await actions.isVisible(), false, "selection actions must not cover the viewport");
      await canvas.click({ button: "right" });
      assert.equal(await menu.isVisible(), true);
      assert.equal(await actions.locator("button").count(), 7);
      const picker = page.locator("[data-pick-open]");
      if (await picker.isEnabled()) {
        await picker.press("ArrowRight");
        const stack = page.getByRole("menu", { name: "Select Other", exact: true });
        assert.equal(await stack.isVisible(), true);
        await stack.press("Escape");
        assert.equal(await stack.isVisible(), false);
        assert.equal(await menu.isVisible(), true);
      }
      await menu.press("Escape");
      assert.equal(await actions.isVisible(), false);
      await canvas.press("Shift+F10");
      assert.equal(await menu.isVisible(), true);
      await menu.press("End");
      await page.locator('[data-selection-action="find"]').press("Enter");
      assert.equal(await menu.isVisible(), false);
      assert.equal(await page.locator("[data-search]").evaluate(el => el === document.activeElement), true);
      assert.deepEqual(page.__tubaUnexpectedBrowserEvents, []);
    }
  },
  "colour-context": {
    bundle: "profile-orientation-review",
    minimumObjects: 30,
    beforeNavigate: captureUnexpectedBrowserEvents,
    async run(page) {
      await openResultsTask(page);
      const canvas = page.locator("[data-canvas]");
      const field = page.getByRole("combobox", { name: "Colour the scene by" });
      const before = await framebufferFingerprint(canvas);
      await field.selectOption("model:material");
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.notEqual(await framebufferFingerprint(canvas), before, "choosing material must repaint the canvas");
      const bluePixels = () => canvas.evaluate(target => {
        const gl = target.getContext("webgl2");
        const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
        gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let blue = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 2] > 80 && pixels[i + 2] > pixels[i] * 1.4 && pixels[i + 2] > pixels[i + 1] * 1.15) blue++;
        }
        return blue;
      });
      const unselectedBlue = await bluePixels();
      assert.ok(unselectedBlue > 100, "deformed steel surfaces must be blue");
      await page.getByRole("listitem").filter({ hasText: "steel" }).click();
      await page.waitForFunction(() => window.__tubaViewer.state.selectedObjectIds.length === 36);
      await page.mouse.move(0, 0);
      await page.screenshot({ path: "../.build/colour-context-selected.png" });
      const selectedBlue = await bluePixels();
      // Selection opens the inspector and narrows the canvas; raw pixel counts
      // are not comparable across that resize. Material equality is unit-tested.
      assert.ok(selectedBlue > 100, `selected surfaces must remain blue, got ${selectedBlue} pixels`);
      await page.getByRole("button", { name: "Clear selection", exact: true }).click();
      const geometry = page.getByRole("combobox", { name: "Deformed state", exact: true });
      await geometry.selectOption({ index: 0 });
      assert.equal(await field.inputValue(), "model:material", "shape selection must preserve colour choice");
      const displacement = await field.locator("option").evaluateAll(options => options.find(o => /Displacement/.test(o.textContent))?.value);
      await field.selectOption(displacement);
      for (const component of ["DX", "DY", "DZ", "magnitude"]) {
        const control = page.getByRole("combobox", { name: "Component", exact: true });
        if (!await control.locator(`option[value="${component}"]`).count()) continue;
        await control.selectOption(component);
        assert.equal(await page.evaluate(() => window.__tubaViewer.resultReview.legend.component), component);
      }
      await page.goto(new URL("?bundle=native-friction-review", page.url()).toString());
      await page.waitForFunction(() => document.querySelector("[data-canvas]")?.dataset.renderer === "three");
      // A staged contact review navigates by load-path stage, so the increments
      // are reached through the stage chips and the scrubber rather than a menu.
      // Each pair is a stage and a position inside it, so the run is sampled at
      // genuinely different points. The Reference stage is excluded: it holds a
      // single increment, so its scrubber is correctly disabled.
      for (const [stageIndex, position] of [[2, 0], [5, 9], [1, 4]]) {
        const chip = page.locator(".contact-step-nav button").nth(stageIndex);
        await chip.click();
        const scrubber = page.getByRole("slider", { name: /Converged increment within/ });
        assert.equal(await scrubber.isDisabled(), false, `stage ${stageIndex} scrubber must be steppable`);
        await scrubber.fill(String(position));
        await scrubber.dispatchEvent("input");
        const context = await page.evaluate(() => {
          const state = window.__tubaViewer.state;
          const active = state.resultFields.find(f => f.id === state.coloring.fieldId);
          const owner = state.overlays.find(o => o.id === active?.overlay_id)?.data?.result_state_id;
          return { step: state.activeResultStateId, owner, loadCase: state.activeLoadCase, fieldCase: active?.load_case };
        });
        assert.equal(context.owner, context.step);
        assert.equal(context.fieldCase, context.loadCase);
      }
      assert.deepEqual(page.__tubaUnexpectedBrowserEvents, []);
    }
  },
  smoke: {
    bundle: "/test/fixtures/smoke_scene",
    minimumObjects: 3
  },
  "section-camera": {
    bundle: "/test/fixtures/smoke_scene",
    minimumObjects: 3,
    async run(page) {
      await openReviewControls(page);
      const canvas = page.locator("[data-canvas]");
      // Cut view lives in the Display palette, which floats over the canvas,
      // so opening it later changes no framebuffer sample below.
      const baseline = await framebufferFingerprint(canvas);
      const baselineSnapshot = await framebufferSnapshot(canvas);
      // The camera controls show a glyph and name the view they set, so the
      // accessible name is "Look down +Z" rather than the glyph on its own.
      const positiveZ = page.getByRole("button", { name: "Look down +Z", exact: true });
      await positiveZ.focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => {
        const [x, y, z] = (document.querySelector("[data-canvas]")?.dataset.cameraDirection ?? "").split(",").map(Number);
        return Math.abs(x) < 0.01 && Math.abs(y) < 0.01 && z < -0.99;
      });
      await page.getByRole("button", { name: /^Reset 3D view\b/ }).click();
      await page.waitForFunction(() => {
        const [x, y, z] = (document.querySelector("[data-canvas]")?.dataset.cameraDirection ?? "").split(",").map(Number);
        return x < -0.6 && y > 0.6 && z < -0.4 && z > -0.5;
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const resetViewSnapshot = await framebufferSnapshot(canvas);
      const resetViewMaxDifference = Math.max(
        ...resetViewSnapshot.samples.map((value, index) => Math.abs(value - baselineSnapshot.samples[index]))
      );
      assert.ok(
        resetViewMaxDifference <= 1,
        `reset view after +Z should restore the canonical rendered orientation (max channel difference ${resetViewMaxDifference})`
      );

      await positiveZ.click();
      await page.waitForFunction(() => {
        const [x, y, z] = (document.querySelector("[data-canvas]")?.dataset.cameraDirection ?? "").split(",").map(Number);
        return Math.abs(x) < 0.01 && Math.abs(y) < 0.01 && z < -0.99;
      });
      const viewFingerprint = await framebufferFingerprint(canvas);
      await page.getByRole("button", { name: "Zoom in", exact: true }).click();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const zoomSnapshot = await framebufferSnapshot(canvas);
      assert.notEqual(zoomSnapshot.hash, viewFingerprint, "zoom must redraw the framebuffer");

      const palette = page.locator("[data-display-palette]");
      if (!(await palette.evaluate((el) => el.open))) await palette.locator(":scope > summary").click();
      const custom = palette.getByRole("radio", { name: "Custom", exact: true });
      await custom.focus();
      await page.keyboard.press("Space");
      await page.waitForFunction(() => window.__tubaViewer?.state?.sectionBox?.mode === "custom");
      assert.equal(await custom.evaluate((node) => document.activeElement === node), true, "the cut mode must retain focus");
      const fullBox = await page.evaluate(() => window.__tubaViewer.state.sectionBox);
      const sectionMin = palette.getByRole("slider", { name: "X min", exact: true });
      await sectionMin.focus();
      for (let press = 0; press < 10; press += 1) await page.keyboard.press("ArrowRight");
      await page.waitForFunction((start) => window.__tubaViewer?.state?.sectionBox?.min?.[0] > start, fullBox.min[0]);
      assert.equal(await sectionMin.evaluate((node) => document.activeElement === node), true, "a handle must keep focus across renders");
      const sectionMax = palette.getByRole("slider", { name: "X max", exact: true });
      await sectionMax.focus();
      for (let press = 0; press < 10; press += 1) await page.keyboard.press("ArrowLeft");
      await page.waitForFunction((start) => window.__tubaViewer?.state?.sectionBox?.max?.[0] < start, fullBox.max[0]);
      assert.ok(
        (await page.evaluate(() => window.__tubaViewer?.lastRender?.objectIds ?? [])).includes("object:element:pipe_smoke"),
        "a pipe crossing the section box remains renderable for fragment clipping"
      );
      const sectionSnapshot = await framebufferSnapshot(canvas);
      assert.notEqual(sectionSnapshot.hash, zoomSnapshot.hash, "sectioning must change the framebuffer");

      // Off is the reset.
      await palette.getByRole("radio", { name: "Off", exact: true }).check();
      await page.waitForFunction(() => !window.__tubaViewer?.state?.sectionBox);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const resetSnapshot = await framebufferSnapshot(canvas);
      const maxChannelDifference = Math.max(...resetSnapshot.samples.map((value, index) => Math.abs(value - zoomSnapshot.samples[index])));
      assert.ok(maxChannelDifference <= 1, `section reset framebuffer drifted by ${maxChannelDifference} channel value(s)`);
      console.log(`section-camera fingerprints: reset-view-drift=${resetViewMaxDifference} zoom=${zoomSnapshot.hash} section=${sectionSnapshot.hash} reset=${resetSnapshot.hash}; max channel drift=${maxChannelDifference}`);
      assert.notEqual(baseline, 0);
    }
  },
  "view-gizmo": {
    bundle: "/test/fixtures/smoke_scene",
    minimumObjects: 3,
    async run(page) {
      const canvas = page.locator("[data-canvas]");
      const before = await canvas.evaluate((node) => node.dataset.cameraDirection);
      assert.ok(before, "renderer must publish the camera direction");

      // The gizmo occupies a 128px box in the bottom-right corner spanning [-2, 2] world
      // units, so its axis balls sit 32px from the box centre. After the initial fit the
      // camera looks from (1, -1, 0.65), which puts world +Z at 0.909 screen-up.
      const box = await canvas.boundingBox();
      await page.mouse.click(box.x + box.width - 64, box.y + box.height - 64 - 29);

      await page.waitForFunction(
        (previous) => document.querySelector("[data-canvas]")?.dataset.cameraDirection !== previous,
        before
      );
      await page.waitForFunction(() => {
        const [x, y, z] = (document.querySelector("[data-canvas]")?.dataset.cameraDirection ?? "").split(",").map(Number);
        return Math.abs(x) < 0.01 && Math.abs(y) < 0.01 && z < -0.99;
      });

      // Hitting the gizmo must not double as a pick in the scene behind it.
      assert.deepEqual(await page.evaluate(() => window.__tubaViewer?.state?.selectedObjectIds ?? []), []);
    }
  },
  "bundle-picker": {
    bundle: "code-aster-review",
    // A review draws only what its visibility preset allows, which is fewer
    // objects than the all-kinds fixture this scenario used to open.
    minimumObjects: 1,
    async run(page) {
      const picker = page.locator("[data-bundle-picker]");
      await picker.waitFor({ state: "visible" });

      // The dropdown lists every public/ example the vite plugin discovered.
      const options = await picker.locator("option").evaluateAll((nodes) => nodes.map((node) => node.value));
      assert.ok(options.includes("code-aster-review"), `picker must list code-aster-review: ${options}`);
      assert.ok(options.includes("gmsh-tee-mesh-review"), `picker must list gmsh-tee-mesh-review: ${options}`);
      assert.ok(options.length >= 3, `picker must list every example: ${options}`);
      assert.equal(await picker.inputValue(), "code-aster-review");

      const sceneBefore = await page.evaluate(() => window.__tubaViewer?.state?.sceneId);

      // Selecting another example loads it and rewrites the ?bundle= query.
      await picker.selectOption("gmsh-tee-mesh-review");
      await page.waitForFunction(
        (previous) => window.__tubaViewer?.state?.sceneId && window.__tubaViewer.state.sceneId !== previous,
        sceneBefore
      );
      assert.match(new URL(page.url()).searchParams.get("bundle") ?? "", /gmsh-tee-mesh-review/);
      assert.equal(await picker.inputValue(), "gmsh-tee-mesh-review");
    }
  },
  units: {
    bundle: "/test/fixtures/geometry_mesh_deformed",
    minimumObjects: 3,
    async run(page) {
      await openResultsTask(page);
      const field = page.getByRole("combobox", { name: "Colour the scene by" });
      const subpoint = (await field.evaluate((select) => [...select.options].map((option) => option.value))).find(
        (value) => value.includes("tuyau")
      );
      await field.selectOption(subpoint);

      const chip = page.locator("[data-unit-system]");
      const legend = page.locator("[data-viewport-legend]");
      const section = page.locator("[data-section-profile]");
      // The wall-section rosette and its facts fold away by default; this
      // scenario reads the peak out of them, so open it once - the state
      // survives the re-renders the unit switches below cause.
      await section.locator(".strip-toggle").click();

      // Engineering by default: stored pascals read as MPa, stored metres as mm.
      assert.equal(await chip.getAttribute("data-unit-system"), "engineering");
      assert.match(await legend.textContent(), /MPa/);
      assert.match(await section.textContent(), /peak 160\.8 MPa/);
      // Folded away, not removed: the sublines stay in the row's text.
      assert.match(
        await page.locator('.body-row[data-body="geometry"]').textContent(),
        /OD 114\.3 · WT 6\.02 · R 342\.9 mm/
      );
      assert.match(await page.locator("[data-discretisation-check]").textContent(), /0\.413 mm/);

      // Switching systems restates the same stored numbers; it never moves them.
      await chip.click();
      assert.equal(await chip.getAttribute("data-unit-system"), "si");
      assert.match(await legend.textContent(), /Pa/);
      assert.doesNotMatch(await legend.textContent(), /MPa/);
      assert.match(await section.textContent(), /peak 1\.61e\+8 Pa/);
      assert.match(
        await page.locator('.body-row[data-body="geometry"]').textContent(),
        /OD 0\.1143 · WT 0\.00602 · R 0\.3429 m/
      );
      assert.match(await page.locator("[data-discretisation-check]").textContent(), /0\.000413 m/);

      await chip.click();
      assert.equal(await chip.getAttribute("data-unit-system"), "engineering");
    }
  },
  "deformation-slider": {
    bundle: "/code-aster-review",
    minimumObjects: 1,
    async run(page) {
      await openResultsTask(page);
      const slider = page.getByRole("slider", { name: "Visual deformation scale (display only)" });
      const stayedConnected = await slider.evaluate((input) => {
        input.value = "25";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        return input.isConnected;
      });

      assert.equal(stayedConnected, true, "dragging must not replace the active slider element");
      assert.equal(await page.evaluate(() => window.__tubaViewer?.state?.visualDeformationScale), 25);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const deformed = await framebufferFingerprint(page.locator("[data-canvas]"));
      await slider.evaluate((input) => {
        input.value = "1";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.notEqual(await framebufferFingerprint(page.locator("[data-canvas]")), deformed);

      const variedSamples = ({ samples }) => {
        const background = samples.slice(0, 3);
        let varied = 0;
        for (let index = 0; index < samples.length; index += 4) {
          const delta = background.reduce((sum, value, channel) => sum + Math.abs(samples[index + channel] - value), 0);
          if (delta > 8) varied += 1;
        }
        return varied;
      };
      const fullScene = await framebufferSnapshot(page.locator("[data-canvas]"));
      // The control lives in the scrolling rail now, not a fixed bar.
      await slider.scrollIntoViewIfNeeded();
      const box = await slider.boundingBox();
      assert.ok(box, "deformation slider must have a draggable box");
      // Half a thumb in from the left edge, so the held scale is the minimum
      // whatever the track is wide - a fraction of the box maps to a different
      // value in a 6rem bar than in the rail, and this check is about the
      // preview keeping the scene visible, not about a particular scale.
      await page.mouse.move(box.x + 8, box.y + box.height / 2);
      await page.mouse.down();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      const heldLow = await framebufferSnapshot(page.locator("[data-canvas]"));
      // The guard is "the drag preview must not blank the viewport", and a
      // blanked viewport scores near zero. 0.75 was a knife-edge: the same
      // steps measured 134/178 (75.3%) before the deformation control moved
      // into the rail and 143/192 (74.5%) after - the scene is plainly there
      // in both. 0.6 states the intent without failing on a rounding of it.
      assert.ok(
        variedSamples(heldLow) >= variedSamples(fullScene) * 0.6,
        `drag preview hid the scene (${variedSamples(heldLow)}/${variedSamples(fullScene)} varied samples remained)`
      );
      const preview = page.locator("[data-deformation-preview]");
      const previewLow = await framebufferSnapshot(preview);
      await page.mouse.move(box.x + box.width * 0.9, box.y + box.height / 2, { steps: 8 });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      const draggedValue = Number(await slider.inputValue());
      assert.ok(draggedValue >= 80, "holding and dragging must move the native range thumb");
      assert.equal(await page.locator("[data-deform-scale]").textContent(), `×${draggedValue}`);
      const previewHigh = await framebufferSnapshot(preview);
      const changedChannels = previewHigh.samples.filter((value, index) => value !== previewLow.samples[index]).length;
      assert.ok(changedChannels >= 20, "holding and dragging must visibly move the deformed preview");
      await page.mouse.up();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      assert.equal(await page.evaluate(() => window.__tubaViewer?.state?.visualDeformationScale), draggedValue);

      // Committing the scale rebuilds the whole rail with replaceChildren(). The
      // browser's scroll anchoring used to re-anchor ~810px further down the
      // column and dump the reader on the issues list. Centre the slider (the
      // position that used to jump), then confirm the rebuild leaves the rail
      // where it was instead of jumping a whole section.
      await page.evaluate(() => {
        const strip = document.querySelector("[data-display-strip]");
        const input = strip.querySelector('[data-focus-key="deform-scale"]');
        const offset = input.getBoundingClientRect().top - strip.getBoundingClientRect().top + strip.scrollTop;
        strip.scrollTop = Math.max(0, offset - strip.clientHeight / 2);
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      await slider.focus();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      const rail = page.locator("[data-display-strip]");
      const railScrollTop = await rail.evaluate((element) => element.scrollTop);
      await slider.evaluate((input) => {
        input.value = input.value === "45" ? "46" : "45";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      const railDrift = Math.abs((await rail.evaluate((element) => element.scrollTop)) - railScrollTop);
      assert.ok(
        railDrift < 120,
        `committing the deform scale jumped the rail ${railDrift}px (it must not move the reader off the control)`
      );

      const settled = await framebufferSnapshot(page.locator("[data-canvas]"));
      await page.getByRole("button", { name: /Animate/ }).click();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const animating = await framebufferSnapshot(page.locator("[data-canvas]"));
      const animationChangedChannels = animating.samples.filter((value, index) => value !== settled.samples[index]).length;
      assert.ok(animationChangedChannels >= 20, "animation must not repaint the stale deformed surface");
      await page.getByRole("button", { name: /Pause/ }).click();

      const frameTimes = await slider.evaluate((input) => new Promise((resolve) => {
        const samples = [];
        let previousFrame = performance.now();
        input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        const step = (timestamp) => {
          const started = performance.now();
          input.value = String(1 + samples.length % 100);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          samples.push({ frame: timestamp - previousFrame, handler: performance.now() - started });
          previousFrame = timestamp;
          if (samples.length < 30) requestAnimationFrame(step);
          else {
            input.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
            resolve(samples);
          }
        };
        requestAnimationFrame(step);
      }));
      const p95 = (values) => [...values].sort((left, right) => left - right)[Math.floor(values.length * 0.95)];
      const frameP95 = p95(frameTimes.map(({ frame }) => frame));
      const handlerP95 = p95(frameTimes.map(({ handler }) => handler));
      assert.ok(
        frameP95 <= 34 && handlerP95 <= 8,
        `deformation p95 frame/handler time was ${frameP95.toFixed(1)}/${handlerP95.toFixed(1)} ms`
      );
    }
  },
  "units-threshold": {
    // A review-backed bundle, because the threshold lives in the Results task.
    bundle: "/test/fixtures/code_aster_results",
    minimumObjects: 3,
    async run(page) {
      await openResultsTask(page);
      const threshold = page.getByLabel(/Stress threshold/i);
      const storedThreshold = () => page.evaluate(() => window.__tubaViewer?.state?.resultThreshold);

      // The field is stress in pascals, so the control is denominated in MPa.
      // The cut-off lives in the folded Filters band now; its unit still follows
      // the chip, and the Hotspots heading restates it while the band is shut.
      assert.match(await page.locator("[data-result-shape]").textContent(), /Stress threshold \(MPa\)/);
      assert.match(await page.locator("[data-hotspot-list]").textContent(), /Hotspots/);
      assert.match(await page.locator("[data-hotspot-list]").textContent(), /Hot pipe 57 MPa/);

      // Typed in the displayed unit, stored in pascals. Getting this wrong
      // filters against the wrong magnitude and silently empties the list.
      await threshold.evaluate((input) => {
        input.value = "50";
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      assert.equal(await storedThreshold(), 50000000);
      const filtered = await page.locator("[data-hotspot-list]").textContent();
      assert.match(filtered, /Hot pipe/);
      assert.doesNotMatch(filtered, /Warm pipe/);

      // Switching systems restates the cut-off without moving it.
      await page.locator("[data-unit-system]").click();
      assert.equal(await storedThreshold(), 50000000);
      assert.equal(await threshold.inputValue(), "50000000");
      assert.match(await page.locator("[data-result-shape]").textContent(), /Stress threshold \(Pa\)/);
      assert.match(await page.locator("[data-hotspot-list]").textContent(), /Hot pipe 5\.70e\+7 Pa/);

      // A value typed in SI base is stored as typed - 1 MPa admits both pipes,
      // where the same digits read as MPa would have excluded everything.
      await threshold.evaluate((input) => {
        input.value = "1000000";
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      assert.equal(await storedThreshold(), 1000000);
      const bothPipes = await page.locator("[data-hotspot-list]").textContent();
      assert.match(bothPipes, /Hot pipe/);
      assert.match(bothPipes, /Warm pipe 6\.00e\+6 Pa/);
    }
  },
  "layer-state": {
    bundle: "/test/fixtures/layer_state_scene",
    // The default "model" task preset hides the results + overlays categories, so only
    // object:cold renders on load; the scenario turns them on before exercising toggles.
    minimumObjects: 1,
    async run(page) {
      await openReviewControls(page);
      // The tree is the last row of the Display strip now, not a popover tool,
      // so there is nothing to open before expanding it.
      const layers = page.locator(".layer-tree");
      await layers.evaluate((details) => {
        details.open = true;
      });
      assert.equal(await layers.evaluate((details) => details.open), true);
      // Reveal what the "model" task preset hid. object:deformed is one of the
      // four composited bodies so it has a row in the bodies panel; object:clash
      // is an annotation, which no body claims, so it is reached through the
      // full layer tree. (This fixture carries no scene.layers, so it also
      // exercises the legacy category fallback.)
      await page.getByLabel(/^\s*Deformed mesh\s*$/).check();
      await setLayerLeaves(page, /Clash \(\d+\)/, true);
      await page.waitForFunction(() => {
        const ids = window.__tubaViewer?.lastRender?.objectIds ?? [];
        return ids.length === 3 && ids.includes("object:cold") && ids.includes("object:deformed") && ids.includes("object:clash");
      });

      await page.locator("[data-layer-list]").getByLabel(/Visual Centerline/i).uncheck();
      await page.waitForFunction(() => {
        const ids = window.__tubaViewer?.lastRender?.objectIds ?? [];
        return ids.length === 2 && ids.includes("object:cold") && ids.includes("object:clash") && !ids.includes("object:deformed");
      });

      await setLayerLeaves(page, /Clash \(\d+\)/, false); // layer-tree leaves hide the clash marker
      await page.waitForFunction(() => {
        const ids = window.__tubaViewer?.lastRender?.objectIds ?? [];
        return ids.length === 1 && ids[0] === "object:cold";
      });
    }
  },
  "scene-inspection": {
    bundle: "/test/fixtures/inspection_scene",
    minimumObjects: 1,
    async run(page) {
      await openReviewControls(page);
      // The FE mesh is a body; the clash marker is an annotation and lives in
      // the layer tree.
      await page.locator(".layer-tree").evaluate((details) => {
        details.open = true;
      });
      await setLayerLeaves(page, /Clash \(\d+\)/, true);
      await page.getByLabel(/^\s*FE mesh\s*$/).check();
      await page.waitForFunction(() => (window.__tubaViewer?.lastRender?.objectIds ?? []).length === 3);
      // The object list is no longer a collapsed disclosure. Clicking the always
      // visible search field opens the finder that owns it.
      await page.locator("[data-search]").click();

      await page.getByRole("button", { name: /Insulated pipe/ }).click();
      let properties = await page.locator("[data-properties]").textContent();
      assert.match(properties, /mineral_wool/);
      assert.match(properties, /effective_radius_m/);
      assert.match(properties, /57000000/);

      await page.getByRole("button", { name: /Copy Entity Ref/ }).click();
      await page.waitForFunction(() => /Copied element:pipe_insulated/.test(document.querySelector("[data-runtime-status]")?.textContent ?? ""));

      await page.getByRole("button", { name: /Clash marker/ }).click();
      properties = await page.locator("[data-properties]").textContent();
      assert.match(properties, /element:pipe_insulated/);
      assert.match(properties, /distance_m/);
      assert.match(properties, /0\.04/);

      await page.getByRole("button", { name: /Analysis mesh element/ }).click();
      properties = await page.locator("[data-properties]").textContent();
      assert.match(properties, /source_ref/);
      assert.match(properties, /native_element/);
    }
  },
  "review-workflow": {
    bundle: "/test/fixtures/code_aster_results",
    // Six, not seven: the fixture declares two deformed geometry states and
    // assetMatchesActiveGeometryState draws only the active one, so
    // object:deformed_visual is correctly filtered while the physical one
    // renders. The gate had been asserting a count this bundle cannot reach.
    minimumObjects: 6,
    async run(page) {
      await openReviewControls(page);
      // No tab strip: the pinned "Colour by" control is the rail's first section,
      // and it is where the channel is chosen whatever the reader is doing.
      const colorBy = page.getByRole("combobox", { name: "Colour the scene by" });
      await colorBy.waitFor();
      assert.equal(await page.locator("[data-workflow-tabs]").count(), 0);
      assert.equal(await page.locator("[data-viewer-workspace]").isVisible(), true);
      assert.equal(await page.locator("[data-status-chip]").isVisible(), true);
      assert.equal(await page.locator("[data-inspector]").isHidden(), true);
      // No evidence dock: the review's tables live in the generated report the
      // header links to, and the shell keeps only what acts on the scene.
      assert.equal(await page.locator("[data-evidence-dock]").count(), 0);
      assert.equal(await page.locator("[data-report-link]").isVisible(), true);
      const headerLayout = await page.locator("[data-app-header]").evaluate((header) => ({
        display: getComputedStyle(header).display,
        // Rendered children only: the Build/Review switch is in the header but
        // hidden outside a studio, and a display:none box has no centre to align.
        centers: [...header.children].filter((child) => child.getClientRects().length > 0).map((child) => {
          const rect = child.getBoundingClientRect();
          return rect.top + rect.height / 2;
        })
      }));
      assert.equal(headerLayout.display, "flex");
      assert.ok(
        headerLayout.centers.every((center) => Math.abs(center - headerLayout.centers[0]) <= 1),
        JSON.stringify(headerLayout)
      );

      assert.match(await page.locator("[data-report-link]").getAttribute("href"), /code_aster_results\/index\.html$/);
      await rememberCanvas(page);

      await openReviewControls(page);
      await assertSameCanvas(page);

      // The coloring channel lives in the pinned "Colour by" control; the result
      // refinements (case, component, deformation, hotspots) hang off it.
      assert.equal(await page.getByRole("combobox", { name: /^Case/ }).inputValue(), "Hot");
      // A single result for this case adds no Step choice; Case identifies it.
      assert.equal(await page.getByRole("combobox", { name: "Step", exact: true }).count(), 0);
      // Stored pascals, read as MPa: 6.00e+6 / 5.70e+7 Pa show as 6 / 57 MPa.
      assert.match(await page.locator("[data-result-legend]").textContent(), /max_von_mises: 6 - 57 MPa/);
      assert.match(await page.locator("[data-hotspot-list]").textContent(), /Hot pipe 57 MPa/);
      // Typed in the displayed unit; the state still holds pascals.
      await page.getByLabel(/Stress threshold/i).evaluate((input) => {
        input.value = "50";
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      assert.equal(await page.evaluate(() => window.__tubaViewer?.state?.resultThreshold), 50000000);
      const thresholdHotspots = await page.locator("[data-hotspot-list]").textContent();
      assert.match(thresholdHotspots, /Hot pipe/);
      assert.doesNotMatch(thresholdHotspots, /Warm pipe/);
      // change, not input: the vector sliders commit on change now. Firing per
      // input event re-rendered the pane mid-drag, which destroyed the element
      // under the pointer at the drag's first step.
      await page.getByLabel(/Displacement vector scale/i).evaluate((input) => {
        input.value = "10";
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.waitForFunction(() => window.__tubaViewer?.state?.resultVectorScales?.displacement === 10);
      // The tree is the last row of the Display strip, so the summary is the
      // only thing to open.
      await page.locator("details.layer-tree summary").click();
      const layerTree = page.locator("[data-layer-list]");
      const visualCenterline = layerTree.getByLabel(/Visual Centerline/i);
      const physicalCenterline = layerTree.getByLabel(/Physical Centerline/i);
      // Only one geometry state is drawn at a time - assetMatchesActiveGeometryState
      // filters every asset that names a different one - so the physical and the
      // x50 visual deformed shapes can never be on screen together. A solved
      // scene opens on the *physical* state: the visual one is a display
      // exaggeration, and the shape a review opens on must be the real one.
      await page.waitForFunction(() => {
        const ids = window.__tubaViewer?.lastRender?.objectIds ?? [];
        return ids.includes("object:deformed_physical") && !ids.includes("object:deformed_visual");
      });
      assert.equal(await physicalCenterline.isChecked(), true);

      const deformedState = page.getByRole("combobox", { name: /^Deformed state/ });
      const stateValues = await deformedState.evaluate((select) => [...select.options].map((option) => option.value));
      const physicalValue = stateValues.find((value) => /physical/i.test(value));
      const visualValue = stateValues.find((value) => /visual/i.test(value));
      assert.ok(physicalValue, "the bundle must offer a physical deformed state");
      assert.ok(visualValue, "the bundle must offer a visual deformed state");
      // Choosing the exaggerated shape is an explicit act, not the default.
      await deformedState.selectOption(visualValue);
      await page.waitForFunction(() => {
        const ids = window.__tubaViewer?.lastRender?.objectIds ?? [];
        return ids.includes("object:deformed_visual") && !ids.includes("object:deformed_physical");
      });
      assert.equal(await visualCenterline.isChecked(), true);

      await page.getByRole("slider", { name: "Visual deformation scale (display only)" }).evaluate((input) => {
        input.value = "25";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.waitForFunction((expected) => {
        const viewer = window.__tubaViewer;
        const ids = viewer?.lastRender?.objectIds ?? [];
        return viewer?.state?.activeGeometryStateId === expected &&
          viewer.state.visualDeformationScale === 25 &&
          ids.includes("object:deformed_visual") &&
          !ids.includes("object:deformed_physical");
      }, visualValue);

      await visualCenterline.uncheck();
      await page.waitForFunction(
        () => !(window.__tubaViewer?.lastRender?.objectIds ?? []).includes("object:deformed_visual")
      );
      await visualCenterline.check();
      await page.waitForFunction(() =>
        (window.__tubaViewer?.lastRender?.objectIds ?? []).includes("object:deformed_visual")
      );
      assert.equal(await visualCenterline.isChecked(), true);
      await page.setViewportSize({ width: 800, height: 900 });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const compactLayout = await page.evaluate(() => {
        const workspace = document.querySelector("[data-viewer-workspace]").getBoundingClientRect();
        const launcher = document.querySelector("[data-task-rail]");
        const rail = launcher.getBoundingClientRect();
        const canvas = document.querySelector("[data-canvas]").getBoundingClientRect();
        const style = getComputedStyle(launcher);
        return {
          workspace: { left: workspace.left, right: workspace.right },
          rail: { left: rail.left, right: rail.right, top: rail.top, bottom: rail.bottom },
          canvas: { left: canvas.left, right: canvas.right, top: canvas.top, width: canvas.width, height: canvas.height },
          display: style.display,
          overflowX: style.overflowX,
          overflowY: style.overflowY
        };
      });
      assert.equal(compactLayout.display, "flex");
      assert.equal(compactLayout.overflowX, "hidden");
      assert.equal(compactLayout.overflowY, "hidden");
      // The rail reserves its width rather than overlaying the scene, so the
      // canvas begins where the panel ends and nothing is drawn underneath it.
      // ("Attach controls toggle to left panel and reserve panel space".)
      assert.ok(Math.abs(compactLayout.rail.left - compactLayout.workspace.left) <= 1, JSON.stringify(compactLayout));
      assert.ok(Math.abs(compactLayout.canvas.left - compactLayout.rail.right) <= 1, JSON.stringify(compactLayout));
      assert.ok(Math.abs(compactLayout.rail.top - compactLayout.canvas.top) <= 1, JSON.stringify(compactLayout));
      assert.ok(Math.abs(compactLayout.canvas.right - compactLayout.workspace.right) <= 1, JSON.stringify(compactLayout));
      assert.ok(compactLayout.canvas.width >= 480, `compact canvas width is too small: ${JSON.stringify(compactLayout)}`);
      assert.ok(compactLayout.canvas.height >= 240, `compact canvas height is too small: ${JSON.stringify(compactLayout)}`);
      const compactStatus = await page.locator("[data-status-chip]").textContent();
      assert.match(compactStatus, /solved/i);
      // The chip states exceptions, never placeholders for facts it lacks.
      assert.doesNotMatch(compactStatus, /Not available/i);
      await openIssuesTask(page);
      await assertSameCanvas(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.evaluate(() => window.innerWidth), 1440);
      await assertSameCanvas(page);
      await page.setViewportSize({ width: 1024, height: 768 });
      // One column, so the only layout rule left is that the pinned control
      // stays inside the rail's width.
      const railLayout = await page.locator("[data-color-by]").evaluate((control) => {
        const rect = control.getBoundingClientRect();
        const rail = control.closest(".cockpit-rail").getBoundingClientRect();
        return { controlRight: rect.right, railRight: rail.right };
      });
      assert.ok(railLayout.controlRight <= railLayout.railRight + 1, JSON.stringify(railLayout));
      // The evidence dock's geometry, its row-level "Show in 3D" actions and
      // the canvas-vs-overlay checks around it all went with the dock. The
      // inspector drawer keeps its own overlay assertions below.
      await page.setViewportSize({ width: 1440, height: 900 });
      await openReviewControls(page);

      await page.getByLabel(/Stress threshold/i).evaluate((input) => {
        input.value = "0";
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const hotspotList = page.locator("[data-hotspot-list]");
      await hotspotList.getByRole("button", { name: /Warm pipe/ }).click();
      await page.waitForFunction(() => window.__tubaViewer?.state?.selectedObjectIds?.[0] === "object:pipe:warm");
      await hotspotList.getByRole("button", { name: /Hot pipe/ }).click();
      await page.waitForFunction(() => {
        const selected = window.__tubaViewer?.state?.selectedObjectIds ?? [];
        return selected.length === 1 && selected[0] === "object:pipe:hot";
      });
      assert.equal(await page.locator("[data-inspector]").isVisible(), true);
      const hotspotProperties = await page.locator("[data-properties]").textContent();
      assert.match(hotspotProperties, /element:pipe_hot/);
      assert.match(hotspotProperties, /Result Values/);
      assert.match(hotspotProperties, /57000000/);
      assert.match(hotspotProperties, /Pa/);

      const reviewContext = await page.evaluate(() => ({
        colorChannel: window.__tubaViewer?.state?.colorChannel,
        activeLoadCase: window.__tubaViewer?.state?.activeLoadCase,
        activeResultStateId: window.__tubaViewer?.state?.activeResultStateId,
        selectedObjectIds: window.__tubaViewer?.state?.selectedObjectIds
      }));
      assert.deepEqual(reviewContext, {
        colorChannel: "results",
        activeLoadCase: "Hot",
        activeResultStateId: "result_state:Hot",
        selectedObjectIds: ["object:pipe:hot"]
      });
    }
  },
  "pages-gallery": {
    path: "/viewer/",
    canvasFree: true,
    beforeNavigate: captureUnexpectedBrowserEvents,
    async run(page) {
      const cards = page.locator("[data-gallery-card]");
      await cards.first().waitFor({ state: "visible" });
      // Derived, not a literal: which galleries are published is a registry
      // decision (gmsh-tee-mesh-review is dev-only), and a hardcoded count here
      // drifts silently the moment that set changes.
      const published = await page.evaluate(async () => {
        const response = await fetch("./bundles.json");
        return response.ok ? await response.json() : [];
      });
      assert.ok(published.length > 0, "the published catalog must not be empty");
      assert.equal(published.find(entry => entry.id === "support-rack-review")?.downloads?.ifc,
        "downloads/support-rack-review.ifc", "Pages must install IFC support and publish the rack IFC");
      assert.equal(published.find(entry => entry.id === "multipipe-rack")?.downloads?.ifc,
        "downloads/multipipe-rack.ifc", "Pages must also publish the multipipe rack IFC");
      for (const entry of published) {
        assert.equal(entry.downloads?.project, `downloads/${entry.id}.zip`);
        for (const [kind, uri] of Object.entries(entry.downloads)) {
          const response = await page.request.get(new URL(uri, page.url()).href);
          assert.ok(response.ok(), `missing ${entry.id} ${kind} download`);
          const bytes = await response.body();
          assert.ok(bytes.length > 0);
          assert.equal(bytes.subarray(0, kind === "ifc" ? 13 : 2).toString(),
            kind === "ifc" ? "ISO-10303-21;" : "PK");
        }
      }
      assert.equal(
        await cards.count(),
        published.length,
        "the landing gallery must offer every published review"
      );

      assert.equal(await page.locator("[data-gallery-group]").first()
        .getAttribute("data-gallery-group"), "featured");
      assert.deepEqual(await page.locator('[data-gallery-group="featured"] [data-gallery-card]')
        .evaluateAll((nodes) => nodes.map((node) => node.dataset.galleryCard)), [
        "code-aster-review",
        "load-case-preparation",
        "support-rack-review",
        "autorouted-expansion-loop",
        "native-friction-review",
        "multipipe-rack",
        "profile-orientation-review",
        "pipe-tee-volume-review"
      ]);
      for (const entry of published.filter((entry) => entry.solved === true)) {
        assert.ok(await page.locator(`[data-gallery-card="${entry.id}"]`).isVisible(),
          `solved review ${entry.id} must be visible without opening a group`);
      }
      assert.equal(await page.locator('[data-gallery-group]:not([data-gallery-group="geometry"]) details')
        .count(), 0, "solved groups must not have a disclosure");
      assert.equal(await page.locator('[data-gallery-group="geometry"] details').count(), 1);

      // Every card leads with its question and declares its solve facts.
      const rendered = await cards.evaluateAll((nodes) =>
        nodes.map((node) => ({
          bundle: node.dataset.galleryCard,
          question: node.querySelector(".gallery-card-question")?.textContent ?? "",
          facts: node.querySelector("[data-gallery-facts]")?.textContent ?? "",
          image: node.querySelector(".gallery-card-image")?.getAttribute("src") ?? ""
        }))
      );
      for (const card of rendered) {
        assert.ok(card.question.endsWith("?"), `card ${card.bundle} must ask a question: ${card.question}`);
        assert.ok(card.facts.length > 0, `card ${card.bundle} must state its solve facts`);
        assert.equal(/Model only.*not solved/i.test(card.facts),
          published.find(entry => entry.id === card.bundle)?.solved === false,
          `card ${card.bundle} must declare whether it was solved`);
        assert.equal(card.image, `gallery/${card.bundle}.png`);
      }
      assert.ok(
        rendered.some((card) => /not solved/i.test(card.facts)),
        "an unsolved review must say so on its card"
      );

      // Choosing a card is an ordinary navigation into the existing review path.
      await page.locator('[data-gallery-card="support-rack-review"]').click();
      await page.waitForFunction(
        () => window.__tubaViewer?.state?.sceneId === "scene:support_rack_review"
      );
      assert.equal(new URL(page.url()).searchParams.get("bundle"), "support-rack-review");
      await page.locator("[data-gallery-link]").click();
      await page.locator("[data-gallery-card]").first().waitFor({ state: "visible" });
    }
  },
  "pages-catalog": {
    path: "/viewer/",
    bundle: "code-aster-review",
    minimumObjects: 1,
    beforeNavigate: captureUnexpectedBrowserEvents,
    async run(page) {
      // The landing gallery must stay out of the way on a review page. An
      // author `display` rule once beat the UA [hidden] rule and left an empty
      // full-viewport panel covering the viewer.
      assert.equal(await page.locator("[data-gallery]").isVisible(), false);
      assert.ok(
        await page.locator("[data-canvas]").isVisible(),
        "the review canvas must be visible on a review page"
      );
      assert.equal(await page.evaluate(() => window.__tubaViewer?.state?.sceneId), "scene:code_aster_artifact_review");

      // The gallery introduces the set; the header switcher moves within it, so
      // comparing two reviews is one control rather than a round trip.
      const picker = page.locator("[data-bundle-picker]");
      await picker.waitFor({ state: "visible" });
      const published = await page.evaluate(async () => {
        const response = await fetch("./bundles.json");
        return response.ok ? await response.json() : [];
      });
      assert.equal(await picker.locator("option").count(), published.length);
      assert.equal(await picker.inputValue(), "code-aster-review");
      await picker.selectOption("support-rack-review");
      await page.waitForFunction(
        () => window.__tubaViewer?.state?.sceneId === "scene:support_rack_review"
      );
      assert.equal(new URL(page.url()).searchParams.get("bundle"), "support-rack-review");
      await picker.selectOption("code-aster-review");
      await page.waitForFunction(
        () => window.__tubaViewer?.state?.sceneId === "scene:code_aster_artifact_review"
      );

      await page.locator("[data-gallery-link]").click();
      const cards = page.locator("[data-gallery-card]");
      await cards.first().waitFor({ state: "visible" });
      // The registry owns membership; its learning path leads the subject groups.
      assert.deepEqual(
        await cards.evaluateAll((nodes) => nodes.map((node) => node.dataset.galleryCard).sort()),
        [
            "autorouted-expansion-loop",
            "braced-rack-thermal-split",
            "code-aster-review",
            "congested-thermal-corridor",
            "guyed-mast-review",
            "hydrogen-plant-layout",
            "imported_component_mixed_demo",
            "load-case-preparation",
            "multipipe-rack",
            "native-friction-review",
            "pipe-tee-volume-review",
            "profile-orientation-review",
            "steel-portal-frame-review",
            "support-rack-review"
          ]
      );

      // The card says which elements the review solved. Without this the chips
      // can silently stop rendering and every card still looks complete.
      assert.deepEqual(
        await page
          .locator('[data-gallery-card="support-rack-review"] [data-gallery-elements] li')
          .allTextContents(),
        ["TUYAU_3M", "POU_D_T", "DIS_T"]
      );

      const importedCard = page.locator('[data-gallery-card="imported_component_mixed_demo"]');
      await page.locator(".gallery-group-details").filter({ has: importedCard })
        .locator(":scope > summary").click();
      await importedCard.click();
      await page.waitForFunction(
        () => window.__tubaViewer?.state?.sceneId === "scene:imported_component_mixed_system"
      );
      assert.equal(new URL(page.url()).pathname, "/viewer/");
      assert.equal(new URL(page.url()).searchParams.get("bundle"), "imported_component_mixed_demo");
      // Diagnostics live in the rail's Issues task.
      await openIssuesTask(page);
      assert.match(await page.locator("[data-diagnostic-list]").textContent(), /publication\.model_review\.no_solver_results/);
      assert.match(await page.locator("[data-diagnostic-list]").textContent(), /Code_Aster has not been run/);

      for (const [bundle, sceneId] of [
        ["code-aster-review", "scene:code_aster_artifact_review"],
        ["autorouted-expansion-loop", "scene:autorouted_expansion_loop"],
        ["support-rack-review", "scene:support_rack_review"],
        ["multipipe-rack", "scene:multipipe_rack"],
        ["code-aster-review", "scene:code_aster_artifact_review"]
      ]) {
        await page.locator("[data-gallery-link]").click();
        await page.locator(`[data-gallery-card="${bundle}"]`).click();
        await page.waitForFunction(
          (expected) => window.__tubaViewer?.state?.sceneId === expected,
          sceneId
        );
        assert.equal(new URL(page.url()).searchParams.get("bundle"), bundle);
      }

      await openReviewControls(page);
      // The rail is one column: the composited bodies answer "what is drawn",
      // and the pinned colour control sits above them.
      assert.deepEqual(
        await page.locator("[data-body-list] input").evaluateAll((inputs) =>
          inputs.map((input) => input.getAttribute("aria-label"))
        ),
        ["Geometry", "FE mesh", "Sub-points", "Deformed mesh"]
      );
      // The categories survive intact, one level down in the All layers row at
      // the foot of the same list. The tree is rendered whether or not the row
      // is open, so there is nothing to click to read it.
      assert.deepEqual(
        await page.locator("[data-layer-list] h3").evaluateAll((headings) =>
          headings.map((heading) => heading.textContent)
        ),
        ["Design", "FE mesh", "Results", "Annotations"]
      );

      const field = page.getByRole("combobox", { name: "Colour the scene by" });
      const fieldOptions = await field.locator("option").evaluateAll((options) =>
        options.map((option) => ({ label: option.textContent, value: option.value }))
      );
      const internalForceValue = "field:solver_result:internal_forces:result_state:Operating";
      const internalForceOptions = fieldOptions.filter(option => option.value === internalForceValue);
      // Section forces are optional; validate their label when the scene publishes them.
      assert.ok(internalForceOptions.length <= 1);
      if (internalForceOptions.length) {
        assert.deepEqual(internalForceOptions, [
          { label: "Section forces (elements)", value: internalForceValue }
        ]);
      }
      assert.deepEqual(
        fieldOptions.filter(option => option.value !== internalForceValue),
        [
          { label: "Role", value: "model:default" },
          { label: "Section", value: "model:section" },
          { label: "Material", value: "model:material" },
          { label: "Group", value: "model:group" },
          { label: "Pipe run", value: "model:route" },
          { label: "Insulation", value: "model:insulation" },
          { label: "Von Mises stress (elements)", value: "field:solver_result:stress:result_state:Operating" },
          { label: "User reference ratio (not a code check) (elements)", value: "field:solver_result:user_reference_ratio:result_state:Operating" },
          { label: "Displacement", value: "field:solver_result:displacement:result_state:Operating" },
          { label: "Reaction force", value: "field:solver_result:reaction_force:result_state:Operating" },
          { label: "Reaction moment", value: "field:solver_result:reaction_moment:result_state:Operating" },
          { label: "Von Mises stress (wall points)", value: "field:solver_result:tuyau_subpoints:result_state:Operating" }
        ]
      );

      const canvas = page.locator("[data-canvas]");
      await field.selectOption("field:solver_result:displacement:result_state:Operating");
      await page.waitForFunction(() => {
        const viewer = window.__tubaViewer;
        return (
          viewer?.state?.coloring?.fieldId === "field:solver_result:displacement:result_state:Operating" &&
          viewer.state.coloring.component === "magnitude" &&
          viewer.resultReview?.legend?.field === "Displacement" &&
          viewer.resultReview.legend.component === "magnitude"
        );
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const displacementMagnitudeFingerprint = await framebufferFingerprint(canvas);

      await page.getByRole("combobox", { name: "Component", exact: true }).selectOption("DZ");
      await page.waitForFunction(() => {
        const viewer = window.__tubaViewer;
        return (
          viewer?.state?.coloring?.fieldId === "field:solver_result:displacement:result_state:Operating" &&
          viewer.state.coloring.component === "DZ" &&
          viewer.resultReview?.legend?.field === "Displacement" &&
          viewer.resultReview.legend.component === "DZ"
        );
      });
      assert.match(await page.locator("[data-viewport-legend]").textContent(), /Displacement DZ.*m/);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.notEqual(
        await framebufferFingerprint(canvas),
        displacementMagnitudeFingerprint,
        "DZ coloring must render differently from displacement magnitude"
      );

      const deformedState = page.getByRole("combobox", { name: "Deformed state", exact: true });
      await deformedState.selectOption("geometry_state:Operating:physical");
      await page.waitForFunction(() => window.__tubaViewer?.state?.activeGeometryStateId === "geometry_state:Operating:physical");
      let objectIds = await page.evaluate(() => window.__tubaViewer?.lastRender?.objectIds ?? []);
      assert.ok(objectIds.includes("object:deformed_centerline:geometry_state:Operating:physical:pipe_str_0"));
      assert.ok(!objectIds.includes("object:deformed_centerline:geometry_state:Operating:visual_x40:pipe_str_0"));
      assert.ok(objectIds.includes("object:element:pipe_str_0"), "undeformed reference must remain visible");

      await deformedState.selectOption("geometry_state:Operating:visual_x40");
      await page.waitForFunction(() => window.__tubaViewer?.state?.activeGeometryStateId === "geometry_state:Operating:visual_x40");
      objectIds = await page.evaluate(() => window.__tubaViewer?.lastRender?.objectIds ?? []);
      assert.ok(objectIds.includes("object:deformed_centerline:geometry_state:Operating:visual_x40:pipe_str_0"));
      assert.ok(!objectIds.includes("object:deformed_centerline:geometry_state:Operating:physical:pipe_str_0"));
      assert.ok(objectIds.includes("object:element:pipe_str_0"), "undeformed reference must remain visible");

      await openIssuesTask(page);
      const diagnostics = await page.locator("[data-diagnostic-list]").textContent();
      assert.match(diagnostics, /PROVENANCE_RESULT_STATE/);
      assert.doesNotMatch(diagnostics, /rmed_read_failed|Unable to synchronously open object/);

      const positiveZ = page.getByRole("button", { name: "Look down +Z", exact: true });
      await positiveZ.focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => {
        const [x, y, z] = (document.querySelector("[data-canvas]")?.dataset.cameraDirection ?? "").split(",").map(Number);
        return Math.abs(x) < 0.01 && Math.abs(y) < 0.01 && z < -0.99;
      });
      // Cut view lives in the Display palette.
      const palette = page.locator("[data-display-palette]");
      if (!(await palette.evaluate((el) => el.open))) await palette.locator(":scope > summary").click();
      await palette.getByRole("radio", { name: "Custom", exact: true }).check();
      await page.waitForFunction(() => window.__tubaViewer?.state?.sectionBox?.mode === "custom");
      const fullMin = await page.evaluate(() => window.__tubaViewer.state.sectionBox.min[0]);
      const sectionMin = palette.getByRole("slider", { name: "X min", exact: true });
      await sectionMin.focus();
      await page.keyboard.press("ArrowRight");
      await page.waitForFunction((start) => window.__tubaViewer?.state?.sectionBox?.min?.[0] > start, fullMin);
      assert.equal(await sectionMin.evaluate((input) => document.activeElement === input), true);

      assert.equal(await page.locator("[data-canvas]").getAttribute("data-render-diagnostics"), "0");
      assert.deepEqual(await page.evaluate(() => window.__tubaViewer?.lastRender?.diagnostics ?? []), []);
      assert.deepEqual(page.__tubaUnexpectedBrowserEvents, []);
    }
  },
  "public-code-aster-review": {
    bundle: "/code-aster-review",
    minimumObjects: 1,
    beforeNavigate: captureUnexpectedBrowserEvents,
    async run(page) {
      await page.waitForFunction(
        () => window.__tubaViewer?.state?.review?.schema_version === "engineering_review.v1"
      );
      await openReviewControls(page);
      await page.getByRole("combobox", { name: "Colour the scene by" }).waitFor();
      assert.equal(await page.locator("[data-viewer-workspace]").isVisible(), true);
      assert.equal(await page.locator("[data-status-chip]").isVisible(), true);
      assert.equal(await page.locator("[data-inspector]").isHidden(), true);
      await rememberCanvas(page);

      const loaded = await page.evaluate(() => {
        const viewer = window.__tubaViewer;
        const state = viewer.state;
        const reviewDiagnostics = state.review?.tables?.diagnostics?.rows ?? [];
        return {
          objects: state.objects.length,
          geometryPayloads: state.geometryPayloads.length,
          overlays: state.overlays.length,
          layers: Object.keys(state.layers).length,
          resultFields: state.resultFields.length,
          hasParserDiagnostics: state.overlays.some((overlay) => overlay.data?.result_type === "parser_diagnostics"),
          hasFieldContext: state.overlays.some((overlay) => overlay.kind === "field_context"),
          reviewLoadDiagnostics: state.reviewDiagnostics,
          missingNodeGeometry: state.diagnostics.filter(
            (diagnostic) => diagnostic.code === "result_state.missing_node_geometry"
          ),
          solverParserDiagnostics: reviewDiagnostics.filter(
            (diagnostic) => diagnostic.code === "SOLVER_PARSER_DIAGNOSTIC"
          ),
          parserDiagnosticOverlays: state.overlays.filter(
            (overlay) => overlay.data?.result_type === "parser_diagnostics"
          ),
          renderDiagnostics: viewer.lastRender.diagnostics
        };
      });
      // Pinned to the published fixture, including its independent profile layers.
      assert.equal(loaded.objects, 211);
      assert.equal(loaded.geometryPayloads, 208);
      assert.equal(loaded.overlays, 11);
      assert.equal(loaded.layers, 49);
      assert.equal(loaded.resultFields, 5);
      assert.equal(loaded.hasParserDiagnostics, true);
      assert.equal(loaded.hasFieldContext, true);
      assert.deepEqual(loaded.reviewLoadDiagnostics, []);
      assert.deepEqual(loaded.missingNodeGeometry, []);
      assert.deepEqual(loaded.solverParserDiagnostics, []);
      assert.equal(loaded.parserDiagnosticOverlays.length, 1);
      assert.equal(loaded.parserDiagnosticOverlays[0].data.result_state_id, "result_state:Operating");
      assert.deepEqual(loaded.renderDiagnostics, []);

      // Exercise hover coalescing with the analysis mesh visible.
      await page.locator("summary").filter({ hasText: /^Display$/ }).click();
      await page.getByLabel("FE mesh", { exact: true }).check();
      await page.waitForFunction(() => (window.__tubaViewer?.lastRender?.renderableCount ?? 0) > 50);

      const hoverBurst = await page.locator("[data-canvas]").evaluate((canvas) => {
        const rect = canvas.getBoundingClientRect();
        const nativeRequestAnimationFrame = window.requestAnimationFrame;
        let scheduledAnimationFrames = 0;
        window.requestAnimationFrame = (...args) => {
          scheduledAnimationFrames += 1;
          return nativeRequestAnimationFrame.apply(window, args);
        };
        const started = performance.now();
        try {
          for (let index = 0; index < 30; index += 1) {
            canvas.dispatchEvent(new MouseEvent("mousemove", {
              bubbles: true,
              clientX: rect.left + 10 + ((rect.width - 20) * index) / 29,
              clientY: rect.top + rect.height / 2
            }));
          }
          return { elapsedMs: performance.now() - started, scheduledAnimationFrames };
        } finally {
          window.requestAnimationFrame = nativeRequestAnimationFrame;
        }
      });
      assert.ok(hoverBurst.elapsedMs < 50, `dense-scene hover dispatch took ${hoverBurst.elapsedMs.toFixed(1)}ms`);
      assert.ok(hoverBurst.scheduledAnimationFrames <= 1, "a hover burst must schedule at most one picking frame");

      const canvas = page.locator("[data-canvas]");
      const fingerprint = () => framebufferFingerprint(canvas);
      await canvas.evaluate((target) => {
        window.__tubaBlockCanvasApp = (event) => event.stopImmediatePropagation();
        target.addEventListener("mousemove", window.__tubaBlockCanvasApp, true);
        target.addEventListener("click", window.__tubaBlockCanvasApp, true);
      });
      const beforeOrbit = await fingerprint();
      const canvasBox = await canvas.boundingBox();
      // Count painted frames, which is what "coalesced" actually means. Wall
      // clock over a 12-step drag is dominated by CDP round trips: the same
      // gesture on a five-object scene costs ~1.35s on a loaded machine while
      // painting the same ~14 frames, so timing it conflates a busy runner with
      // a rendering regression.
      await page.evaluate(() => {
        window.__tubaOrbitFrames = 0;
        const raf = window.requestAnimationFrame.bind(window);
        window.__tubaRafOriginal = raf;
        window.requestAnimationFrame = (callback) =>
          raf((timestamp) => {
            window.__tubaOrbitFrames += 1;
            return callback(timestamp);
          });
      });
      const orbitStarted = Date.now();
      await page.mouse.move(canvasBox.x + canvasBox.width * 0.5, canvasBox.y + canvasBox.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(canvasBox.x + canvasBox.width * 0.75, canvasBox.y + canvasBox.height * 0.65, { steps: 12 });
      await page.mouse.up();
      const orbitElapsedMs = Date.now() - orbitStarted;
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const orbitFrames = await page.evaluate(() => {
        const frames = window.__tubaOrbitFrames;
        window.requestAnimationFrame = window.__tubaRafOriginal;
        delete window.__tubaRafOriginal;
        delete window.__tubaOrbitFrames;
        return frames;
      });
      const afterOrbit = await fingerprint();
      await canvas.evaluate((target) => {
        target.removeEventListener("mousemove", window.__tubaBlockCanvasApp, true);
        target.removeEventListener("click", window.__tubaBlockCanvasApp, true);
        delete window.__tubaBlockCanvasApp;
      });
      assert.notEqual(afterOrbit, beforeOrbit, "OrbitControls must redraw without the hover handler");
      // 12 drag steps: one frame each plus the two settling frames is coalesced.
      // Un-coalesced redraws scale with mousemove events, not with frames.
      assert.ok(
        orbitFrames <= 30,
        `OrbitControls redraws must be frame-coalesced, painted ${orbitFrames} frames for 12 drag steps`
      );
      // A loose ceiling that still catches a catastrophic per-frame regression.
      assert.ok(orbitElapsedMs < 8000, `orbit drag took ${orbitElapsedMs}ms`);

      const selectionBeforeRealOrbit = await page.evaluate(() => window.__tubaViewer?.state?.selectedObjectIds ?? []);
      const realOrbitStarted = Date.now();
      await page.mouse.move(canvasBox.x + canvasBox.width * 0.5, canvasBox.y + canvasBox.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(canvasBox.x + canvasBox.width * 0.75, canvasBox.y + canvasBox.height * 0.65, { steps: 12 });
      await page.mouse.up();
      const realOrbitElapsedMs = Date.now() - realOrbitStarted;
      const selectionAfterRealOrbit = await page.evaluate(() => window.__tubaViewer?.state?.selectedObjectIds ?? []);
      // The assertion below is the real check. This one is a loose ceiling only:
      // a 12-step drag costs ~1.35s in CDP round trips on a loaded machine even
      // with five objects on screen, so a tight bound here measures the runner
      // rather than whether picking ran.
      assert.ok(realOrbitElapsedMs < 8000, `a real orbit gesture took ${realOrbitElapsedMs}ms`);
      assert.deepEqual(selectionAfterRealOrbit, selectionBeforeRealOrbit, "an orbit gesture must not change selection");

      await openReviewControls(page);
      await assertSameCanvas(page);
      // The coloring channel lives in the pinned "Colour by" control; its result
      // refinements start with the case selector.
      assert.equal(await page.getByRole("combobox", { name: /^Case/ }).inputValue(), "Operating");
      assert.equal(
        await page.getByRole("combobox", { name: "Colour the scene by" }).inputValue(),
        "field:solver_result:stress:result_state:Operating"
      );
      assert.equal(await page.getByRole("combobox", { name: /^Result state/ }).count(), 0);
      // Scalar fields have no component decision; the control appears only
      // when the selected vector field actually offers one.
      const scalarComponent = page.getByRole("combobox", { name: "Component", exact: true });
      assert.equal(await scalarComponent.count(), 0);

      await page.getByRole("combobox", { name: "Colour the scene by" }).selectOption(
        "field:solver_result:displacement:result_state:Operating"
      );
      await page.getByRole("combobox", { name: "Component", exact: true }).selectOption("DZ");
      await page.waitForFunction(() => {
        const review = window.__tubaViewer?.resultReview;
        return review?.legend?.component === "DZ" && review.legend?.field === "Displacement";
      });
      assert.match(await page.locator("[data-viewport-legend]").textContent(), /Displacement DZ/);

      await page.getByRole("combobox", { name: "Colour the scene by" }).selectOption(
        "field:solver_result:tuyau_subpoints:result_state:Operating"
      );
      await page.waitForFunction(() => window.__tubaViewer?.resultReview?.legend?.field === "Von Mises stress (wall points)");
      assert.match(await page.locator("[data-applicability-fact]").textContent(), /FE stress - not ASME code stress/);

      const deformedState = page.getByRole("combobox", { name: "Deformed state", exact: true });
      await deformedState.selectOption("geometry_state:Operating:physical");
      await page.waitForFunction(() => window.__tubaViewer?.state?.activeGeometryStateId === "geometry_state:Operating:physical");
      const physicalObjectIds = await page.evaluate(() => window.__tubaViewer?.lastRender?.objectIds ?? []);
      assert.ok(physicalObjectIds.includes("object:deformed_centerline:geometry_state:Operating:physical:pipe_str_0"));
      assert.ok(!physicalObjectIds.includes("object:deformed_centerline:geometry_state:Operating:visual_x40:pipe_str_0"));

      await deformedState.selectOption("geometry_state:Operating:visual_x40");
      await page.waitForFunction(() => window.__tubaViewer?.state?.activeGeometryStateId === "geometry_state:Operating:visual_x40");
      const visualObjectIds = await page.evaluate(() => window.__tubaViewer?.lastRender?.objectIds ?? []);
      assert.ok(visualObjectIds.includes("object:deformed_centerline:geometry_state:Operating:visual_x40:pipe_str_0"));
      assert.ok(!visualObjectIds.includes("object:deformed_centerline:geometry_state:Operating:physical:pipe_str_0"));
      assert.ok(visualObjectIds.includes("object:element:pipe_str_0"));

      // Selecting from a review table and mirroring the selection back into it
      // were the evidence dock's; the rail's finder and the inspector carry
      // object selection now.
      assert.deepEqual(page.__tubaUnexpectedBrowserEvents, []);
    }
  },
  // Arriving without ?bundle= no longer guesses a review: it offers the set.
  // pages-gallery covers the published catalog, which needs a built site; this
  // covers the same default against the examples the dev server discovers, so
  // the landing behaviour is gated without a Pages build.
  "default-landing-gallery": {
    bundle: null,
    canvasFree: true,
    async run(page) {
      const cards = page.locator("[data-gallery-card]");
      await cards.first().waitFor({ state: "visible" });
      assert.ok(await cards.count() >= 2, "the landing gallery must offer a choice");
      // The canvas element is in the shell markup; what must not happen is a
      // Three viewport being built for a page that shows no scene.
      assert.equal(await page.locator("[data-canvas]").isVisible(), false);
      assert.equal(
        await page.locator("[data-canvas]").getAttribute("data-renderer"),
        null,
        "the gallery must not construct a renderer"
      );

      // A card is a link into the ordinary review path.
      const first = await cards.first().getAttribute("data-gallery-card");
      await cards.first().click();
      await page.waitForFunction(() => Boolean(window.__tubaViewer?.state?.sceneId));
      assert.equal(new URL(page.url()).searchParams.get("bundle"), first);
      assert.equal(await page.locator("[data-gallery]").isVisible(), false);
    }
  },
  "legacy-workflow": {
    bundle: "/test/fixtures/smoke_scene",
    minimumObjects: 3,
    async beforeNavigate(page) {
      await page.route("**/smoke_scene/review.json", (route) =>
        route.fulfill({ status: 404, contentType: "application/json", body: "" })
      );
    },
    async run(page) {
      await openReviewControls(page);
      // No tab strip: the rail is one column, and its pinned colour control is
      // present whether or not the scene carries results.
      assert.equal(await page.locator("[data-workflow-tabs]").count(), 0);
      assert.equal(await page.getByRole("combobox", { name: "Colour the scene by" }).count(), 1);
      assert.equal(await page.getByRole("button", { name: "Review", exact: true }).count(), 0);
      assert.equal(await page.getByRole("button", { name: "Display", exact: true }).count(), 0);
      // There is no evidence dock any more: warnings live in the issue list
      // and the review's tables live in the generated report.
      assert.equal(await page.locator("[data-evidence-dock]").count(), 0);
      assert.equal(await page.getByRole("tab", { name: "Warnings", exact: true }).count(), 0);
      assert.equal(await page.locator("[data-report-link]").isVisible(), false);
      assert.equal(await page.locator("[data-viewer-workspace]").isVisible(), true);
      assert.equal(await page.locator("[data-canvas]").isVisible(), true);
      assert.equal(await page.locator("[data-inspector]").isHidden(), true);
      assert.equal(await page.locator("[data-runtime-status]").getAttribute("data-error"), "false");
      const legacyState = await page.evaluate(() => ({
        legacyReview: window.__tubaViewer?.state?.legacyReview,
        review: window.__tubaViewer?.state?.review,
        reviewDiagnostics: window.__tubaViewer?.state?.reviewDiagnostics
      }));
      assert.deepEqual(legacyState, {
        legacyReview: true,
        review: null,
        reviewDiagnostics: []
      });
    }
  },
  "embedded-review": {
    bundle: "/test/fixtures/code_aster_results",
    minimumObjects: 6,
    query() {
      return { embed: "1" };
    },
    async run(page) {
      await page.waitForFunction(() => window.__tubaViewer?.state?.stage === "embed");
      assert.equal(await page.getByRole("banner").isVisible(), false);
      assert.equal(await page.locator("[data-task-rail]").isVisible(), false);
      assert.equal(await page.locator("[data-status-chip]").isVisible(), false);
      assert.equal(await page.locator("[data-evidence-dock]").isVisible(), false);
      assert.equal(await page.locator("[data-inspector]").isVisible(), false);
      assert.equal(await page.getByLabel("Interactive 3D engineering review viewport").isVisible(), true);
      assert.equal(await page.evaluate(() => window.__tubaViewer?.state?.embed), true);
    }
  },
  "clash-review": {
    bundle: "/test/fixtures/code_aster_results",
    minimumObjects: 6,
    async run(page) {
      await openReviewControls(page);
      await page.getByLabel(/Operating-only/).check();
      await page.waitForFunction(() => /ERROR - Hot - open/.test(document.querySelector("[data-issue-list]")?.textContent ?? ""));
      await page.getByRole("button", { name: /^ERROR - Operating pipe\/rack clash$/ }).click();

      let properties = await page.locator("[data-properties]").textContent();
      assert.match(properties, /cold_distance_m/);
      assert.match(properties, /operating_distance_m/);
      assert.match(properties, /penetration_m/);
      assert.match(properties, /envelope_type/);
      assert.match(properties, /load_case/);
      assert.match(properties, /0\.04/);

      await page.getByLabel(/Issue Status/).selectOption("resolved");
      await page.getByLabel(/Issue Comment/).fill("Reviewed in browser");
      await page.getByLabel(/Issue Comment/).dispatchEvent("change");

      await page.getByRole("button", { name: /Isolate selected/ }).click();
      await page.waitForFunction(() => {
        const ids = window.__tubaViewer?.lastRender?.objectIds ?? [];
        return ids.includes("object:pipe:hot") && ids.includes("object:clash") && !ids.includes("object:reaction_vector");
      });

      await page.getByRole("button", { name: /Restore view/ }).click();
      // Restore returns the scene to what the bundle declared. It no longer
      // implies the reaction vectors stay hidden - no task preset drops them
      // now that the rail is one column.
      await page.waitForFunction(() => {
        const ids = window.__tubaViewer?.lastRender?.objectIds ?? [];
        return ids.includes("object:pipe:hot") && ids.includes("object:clash");
      });

      const state = await page.evaluate(() => window.__tubaViewer?.state);
      assert.equal(state.activeIssueId, "issue:operating_clash");
      assert.equal(state.issueReviewState["issue:operating_clash"].status, "resolved");
      assert.equal(state.issueReviewState["issue:operating_clash"].comment, "Reviewed in browser");
    }
  }
};
scenarios["pages-number-display"] = { ...scenarios["number-display"], path: "/viewer/", bundle: "code-aster-review" };
scenarios["pages-compact-connections"] = { ...scenarios["compact-connections"], path: "/viewer/", bundle: "../smoke_scene" };
const selected = scenarios[scenario];

if (!selected) {
  throw new Error(`Unknown e2e scenario '${scenario}'. Expected one of: ${Object.keys(scenarios).join(", ")}`);
}

// Both pages-* scenarios exercise the published tree, so both need its root.
const staticSiteRoot = scenario.startsWith("pages-")
  ? parseSiteRoot(scenario, process.argv.slice(3))
  : null;

let browser;
let server;
let page;

try {
  server = staticSiteRoot ? await preview({
    root: staticSiteRoot,
    configFile: false,
    build: { outDir: "." },
    logLevel: "error",
    preview: { host: "127.0.0.1", port: 15974, strictPort: false }
  }) : await createServer({
    root: viewerRoot,
    logLevel: "error",
    server: {
      host: "127.0.0.1",
      port: 15974,
      strictPort: false
    }
  });
  if (!staticSiteRoot) await server.listen();
  const baseUrl = server.resolvedUrls.local[0];

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { height: 800, width: 1280 } });
  page = await context.newPage();
  // "Copy Entity Ref" now waits for the clipboard write to resolve before it
  // reports success, so the scenario needs the permission the browser would
  // otherwise refuse. Without it the button correctly reports a failure, which
  // is the point - it used to announce "Copied" whether or not anything was.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  page.setDefaultTimeout(15_000);
  await selected.beforeNavigate?.(page);

  const url = new URL(selected.path ?? "/", baseUrl);
  if (selected.bundle) {
    url.searchParams.set("bundle", selected.bundle);
  }
  for (const [name, value] of Object.entries(selected.query?.() ?? {})) {
    url.searchParams.set(name, value);
  }
  await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
  if (selected.canvasFree) {
    // The gallery is a navigation surface: it never builds a viewport, so the
    // canvas and WebGL gates below have nothing to wait for.
    await selected.run?.(page);
    console.log(`${scenario} ok: canvas-free scenario`);
    await shutdown();
    process.exit(0);
  }
  await page.waitForFunction(() => /Ready/.test(document.querySelector("[data-runtime-status]")?.textContent ?? ""));
  await page.waitForFunction(() => document.querySelector("[data-canvas]")?.dataset.renderer === "three");
  await page.waitForFunction(
    (minimumObjects) => Number(document.querySelector("[data-canvas]")?.dataset.renderedObjects ?? 0) >= minimumObjects,
    selected.minimumObjects
  );
  await page.waitForFunction(() => {
    const canvas = document.querySelector("[data-canvas]");
    const gl = canvas?.getContext("webgl2") || canvas?.getContext("webgl");
    return Boolean(gl && gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0);
  });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  const canvasStats = await page.locator("[data-canvas]").evaluate((canvas) => {
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!gl) {
      return { hasContext: false };
    }

    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

    const baseline = [pixels[0], pixels[1], pixels[2]];
    let sampled = 0;
    let varied = 0;
    const stepX = Math.max(1, Math.floor(width / 48));
    const stepY = Math.max(1, Math.floor(height / 48));
    for (let y = 0; y < height; y += stepY) {
      for (let x = 0; x < width; x += stepX) {
        const index = (y * width + x) * 4;
        sampled += 1;
        const delta =
          Math.abs(pixels[index] - baseline[0]) +
          Math.abs(pixels[index + 1] - baseline[1]) +
          Math.abs(pixels[index + 2] - baseline[2]);
        if (delta > 8) {
          varied += 1;
        }
      }
    }

    return {
      hasContext: true,
      renderedObjects: Number(canvas.dataset.renderedObjects ?? 0),
      sampled,
      varied
    };
  });

  assert.equal(canvasStats.hasContext, true);
  assert.ok(canvasStats.renderedObjects >= selected.minimumObjects, `expected rendered objects, got ${canvasStats.renderedObjects}`);
  assert.ok(canvasStats.varied > 0, `expected nonblank canvas samples, got ${JSON.stringify(canvasStats)}`);

  await selected.run?.(page);
  console.log(`${scenario} ok: ${canvasStats.renderedObjects} objects, ${canvasStats.varied}/${canvasStats.sampled} varied samples`);
  await shutdown();
  process.exit(0);
} catch (error) {
  console.error(error);
  console.error(page?.__tubaUnexpectedBrowserEvents ?? []);
  console.error(await page?.locator("[data-runtime-status]").textContent({ timeout: 1000 }).catch(() => "No runtime status"));
  await shutdown();
  process.exit(1);
}

async function shutdown() {
  browser?.process?.()?.kill();
  await boundedClose("browser", () => browser?.close());
  await boundedClose("vite server", () => staticSiteRoot && server
    ? new Promise(resolve => server.httpServer.close(resolve))
    : server?.close());
}

async function boundedClose(label, close) {
  try {
    await Promise.race([
      close(),
      new Promise((resolve) => {
        setTimeout(resolve, 3000);
      })
    ]);
  } catch (error) {
    console.warn(`Failed to close ${label}: ${error.message}`);
  }
}

function parseSiteRoot(scenario, args) {
  const flagIndex = args.indexOf("--site-root");
  const value = flagIndex >= 0 ? args[flagIndex + 1] : null;
  if (!value || value.startsWith("--")) {
    throw new Error(`${scenario} requires --site-root PATH`);
  }
  const siteRoot = resolve(process.cwd(), value);
  if (!existsSync(resolve(siteRoot, "viewer", "index.html"))) {
    throw new Error(`Pages site root lacks viewer/index.html: ${siteRoot}`);
  }
  return siteRoot;
}
