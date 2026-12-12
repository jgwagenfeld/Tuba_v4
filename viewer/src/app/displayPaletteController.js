import {
  OPACITY_STEPS,
  SUBPOINT_MODES,
  SUBPOINT_NODE_ANY,
  SUBPOINT_THRESHOLD_STEPS,
  VECTOR_SCALE_STEPS,
  ambiguousSubpointNodeKeys,
  bodyLegendText,
  cycleVectorScale,
  getBodies,
  getOverlays,
  getSectionProfile,
  getSelectableSubpointNodes,
  getSubpointLegend,
  getSubpointPeak,
  getSubpointSelectionPeak,
  subpointModeSpec,
  subpointNodeBase,
  subpointNodeId,
  subpointNodeLabel,
  subpointThreshold,
  subpointThresholdLabel
} from "../bodies.js";
import { getActiveField, getFieldOptions } from "../coloring.js";
import { cutViewRanges } from "../cutView.js";
import { MODEL_COLOR_MODES, getModelColoring } from "../modelColoring.js";
import {
  getActiveLoadCaseDefinition,
  getGeometryStateOptions,
  getScalarLegend,
  getVisualDeformationDisplayScale
} from "../resultReview.js";
import { categorizeLayers } from "../sceneLoader.js";
import { distance } from "../selection.js";
import { SUPPORT_PART_LABELS, supportPartColors, visibleSupportParts } from "../supportGlyphs.js";
import { displayUnit, formatQuantity, getUnitSystem, isConvertible, toDisplay, toStored } from "../units.js";
import { isRangeOverridden, niceBounds } from "../legendScale.js";
import { cutViewMode, sectionBoxAroundSelection, sectionBoxDefaults } from "../controls.js";
import { colorChannelOf, isBuildHydraulicField, sceneStage } from "../workflowState.js";
import {
  appendViewportKeyRow,
  focusKeyFor,
  formatScale,
  glyphIcon,
  isFullArchiveDisplayRange,
  legendTicks,
  metaLine,
  renderComplianceNotice,
  scalarRampGradient,
  scaleReadout,
  sectionRosette,
  unstressedNote
} from "./uiPrimitives.js";

// One reducer action per vector family already exists; the chip picks the one
// its row belongs to rather than adding a fourth.
const VECTOR_SCALE_ACTIONS = Object.freeze({
  displacement: "setDisplacementVectorScale",
  moment: "setMomentVectorScale",
  reaction: "setReactionVectorScale"
});

// The colouring selector encodes the two channels as option values: a model
// mode carries MODEL_OPTION_PREFIX, a solver field is the field id verbatim
// (which already names its own namespace), and a legacy scene's results - a
// solver overlay with no catalogue entry to name - get the one stand-in value.
const MODEL_OPTION_PREFIX = "model:";
const LEGACY_RESULTS_OPTION = "results:legacy";

// Cut view: Off, a box around the selection, or a custom box. A box only - the
// parts outside it are hidden, the parts crossing it are clipped. Off is the
// reset, so there is no separate tick or reset button.
const CUT_VIEW_MODES = [
  { id: "off", label: "Off" },
  { id: "selection", label: "Around selection" },
  { id: "custom", label: "Custom" }
];

const DEFORMATION_RADIANS_PER_MS = 0.003;

// The row's description, for assistive tech: a title is only a hover tooltip,
// and a screen reader does not reliably announce it.
export function rowDescription(id, text, doc = globalThis.document) {
  const description = doc.createElement("span");
  description.className = "visually-hidden";
  description.id = id;
  description.textContent = text;
  return description;
}

export function bodyStatusLine(text, doc = globalThis.document) {
  const line = doc.createElement("p");
  line.className = "body-status";
  line.textContent = text;
  // One line at the panel's width; the whole reason is still a hover away.
  line.title = text;
  return line;
}

// A cycle chip names its control and shows its value: "Opacity 60%" rather than
// a bare "60%" that read as a reading, not as something to press.
export function chipLabel(button, key, value, doc = globalThis.document) {
  const keySpan = doc.createElement("span");
  keySpan.className = "body-chip-key";
  keySpan.textContent = key;
  button.replaceChildren(keySpan, ` ${value}`);
}

export function createDisplayPaletteController(ctx) {
  const { dom } = ctx;
  let openPopoverId = null;
  const expandedBodies = new Set();
  let wallSectionOpen = false;
  let bodyLegendOpen = false;
  let deformationAnimation = null;

  // One control for what colours the scene, and the legend for whichever channel
  // owns it. The selector is pinned to the display strip rather than living in a
  // task panel, so the channel is chosen independently of the lens you are in -
  // the point of separating colouring from layer visibility.
  function renderColorBy() {
    const currentState = ctx.getState();
    if (!dom.colorBy || !dom.colorLegend) return;
    dom.colorBy.replaceChildren();
    dom.colorLegend.replaceChildren();
    const channel = colorChannelOf(currentState);

    const modelOptions = MODEL_COLOR_MODES.map((mode) => ({
      id: `${MODEL_OPTION_PREFIX}${mode.id}`,
      label: mode.label,
      group: "Model"
    }));
    const fieldOptions = getFieldOptions(currentState)
      .filter((field) => !ctx.isBuildMode() || isBuildHydraulicField(currentState, field.field))
      .map((field) => ({
        id: field.id,
        label: field.label,
        group: "Results"
      }));
    // A legacy scene colours by a solver overlay with no field catalogue to name,
    // so the Results group would otherwise be empty while the channel is results.
    // One option stands in for it, labelled by the field actually tinting.
    if (fieldOptions.length === 0 && channel === "results") {
      fieldOptions.push({
        id: LEGACY_RESULTS_OPTION,
        label: getScalarLegend(currentState)?.field ?? "Results",
        group: "Results"
      });
    }
    const activeFieldId = getActiveField(currentState)?.id;
    const selected = channel === "results"
      ? (fieldOptions.some((option) => option.id === activeFieldId) ? activeFieldId : fieldOptions[0]?.id)
      : `model:${currentState.modelColorBy ?? "default"}`;
    dom.colorBy.append(colorBySelect([...modelOptions, ...fieldOptions], selected));

    if (channel === "results") {
      const legend = getScalarLegend(currentState);
      const field = getActiveField(currentState);
      dom.fieldDetails.hidden = !field && !legend;
      dom.fieldDescription.textContent = field
        ? `${legend?.envelope ? "Derived" : "Solver"} field: ${field.label || field.id}. Support: ${field.support || "unspecified"}.`
        : (legend?.field ?? "");
      ctx.renderAveragingNote(legend);
      ctx.renderReferenceNote();
      ctx.renderEnvelopeNote(legend);
      if (!legend) dom.colorLegend.append(metaLine("No result field to colour by."));
      return;
    }
    dom.fieldDetails.hidden = true;
    const mode = currentState.modelColorBy ?? "default";
    if (mode !== "default") {
      dom.colorLegend.append(modelLegendChips(mode));
    }
  }

  // A grouped selector: the two channels are optgroups, so a model property and a
  // solver field sit in one list with one current value.
  function colorBySelect(options, selected) {
    const wrapper = document.createElement("div");
    wrapper.className = "field-select";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Colour the scene by");
    focusKeyFor(select, "Colour by");
    for (const group of ["Model", "Results"]) {
      const members = options.filter((option) => option.group === group);
      if (members.length === 0) continue;
      const optgroup = document.createElement("optgroup");
      optgroup.label = group;
      for (const option of members) {
        const element = document.createElement("option");
        element.value = option.id;
        element.textContent = option.label;
        element.selected = option.id === selected;
        optgroup.append(element);
      }
      select.append(optgroup);
    }
    select.addEventListener("change", () => {
      const value = select.value;
      if (value.startsWith(MODEL_OPTION_PREFIX)) {
        ctx.dispatch({ type: "setModelColorBy", colorBy: value.slice(MODEL_OPTION_PREFIX.length) });
      } else if (value === LEGACY_RESULTS_OPTION) {
        // The legacy Results stand-in: no field to choose, just the channel.
        ctx.dispatch({ type: "setColorChannel", colorChannel: "results" });
      } else {
        ctx.dispatch({ type: "setColoringField", fieldId: value });
      }
      ctx.render();
    });
    wrapper.append(select);
    return wrapper;
  }

  // What the model colours mean, and a way to select every element carrying one.
  function modelLegendChips(mode) {
    const currentState = ctx.getState();
    const coloring = getModelColoring(currentState, mode);
    if (coloring.items.length === 0) {
      return metaLine("No model elements found.");
    }
    const container = document.createElement("div");
    container.className = "model-legend-list";
    container.setAttribute("role", "list");
    container.setAttribute("aria-label", `Colouring legend by ${mode}`);

    for (const item of coloring.items) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "model-legend-chip";
      chip.dataset.focusKey = `legend:${item.label}`;
      chip.setAttribute("role", "listitem");
      chip.title = `Click to select ${item.count} elements with ${mode} "${item.label}"`;

      const swatch = document.createElement("span");
      swatch.className = "model-legend-swatch";
      swatch.style.backgroundColor = item.color;

      const label = document.createElement("span");
      label.className = "model-legend-label";
      label.textContent = item.label;

      const tally = document.createElement("span");
      tally.className = "model-legend-tally";
      tally.textContent = String(item.count);

      chip.append(swatch, label, tally);
      chip.addEventListener("click", () => {
        ctx.dispatch({ type: "selectObjects", objectIds: item.objectIds });
        ctx.setSelectedObjectId(ctx.getState().selectedObjectIds[0] ?? null);
        ctx.render();
      });
      container.append(chip);
    }
    return container;
  }

  function renderDisplayStrip() {
    const currentState = ctx.getState();
    dom.displayStrip.hidden = currentState.embed;
    // The floating palette reuses the same visibility controls and live scene.
    renderColorBy();
    renderBodyList();
    renderOverlayList();
    renderProjectionNote();
    renderSectionProfile();
    ctx.renderFindPane();
    renderLayerTree(categorizeLayers(currentState.layers));
    renderCutViewControls();
    ctx.renderSavedViews();
    renderRailPopover();
  }

  function renderBodyList() {
    const currentState = ctx.getState();
    dom.bodyList.replaceChildren();
    const bodies = getBodies(currentState);
    if (bodies.length === 0) {
      dom.bodyList.append(metaLine("This scene draws no result bodies."));
      return;
    }
    for (const body of bodies) {
      dom.bodyList.append(bodyRow(body));
    }
    if (!ctx.isBuildMode() && colorChannelOf(currentState) === "results" && getScalarLegend(currentState)) {
      const contourRow = document.createElement("label");
      contourRow.className = "contour-mode-toggle";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = currentState.continuousPipeContours !== false;
      cb.dataset.focusKey = "display:continuous-contours";
      cb.addEventListener("change", () => {
        ctx.dispatch({ type: "setContinuousPipeContours", enabled: cb.checked });
        ctx.render();
      });
      contourRow.append(cb, " Smooth pipe contours");
      contourRow.title = "Interpolate nodal displacements, section end forces, and TUYAU axial stations smoothly along pipes instead of flat element maxima";
      dom.bodyList.append(contourRow);
    }
  }

  function bodyRow(body) {
    const doc = ctx.document ?? globalThis.document;
    const row = doc.createElement("div");
    row.className = "body-row";
    row.dataset.body = body.id;
    row.dataset.bodyVisible = String(body.visible);

    const head = doc.createElement("div");
    head.className = "body-head";

    const toggle = doc.createElement("label");
    toggle.className = "body-toggle";
    const input = doc.createElement("input");
    input.type = "checkbox";
    input.checked = body.visible;
    input.indeterminate = body.partiallyVisible;
    input.setAttribute("aria-label", body.label);
    input.dataset.focusKey = `body:${body.id}`;
    input.addEventListener("change", () => {
      ctx.dispatch({
        type: "setBodyVisibility",
        bodyId: body.id,
        visible: input.checked
      });
      ctx.render();
    });
    const name = doc.createElement("span");
    name.className = "body-name";
    name.textContent = body.label;
    toggle.title = body.description;
    const description = rowDescription(`body-description-${body.id}`, body.description, doc);
    toggle.append(input, name, description);

    head.append(toggle);
    if (body.supportsOpacity) {
      const chip = opacityChip(body);
      if (chip) head.append(chip);
    }
    // What the row cannot say with a checkbox: which part of a half-ticked body
    // is hidden, and which state and scale the deformed shape is drawn at.
    const status = body.status ? bodyStatusLine(body.status, doc) : null;
    if (status) status.id = `body-status-${body.id}`;
    input.setAttribute("aria-describedby", [description.id, status?.id].filter(Boolean).join(" "));
    // The sub-point draw controls get a line of their own under the name. Beside
    // it they pushed the caret onto a second line at the panel's width.
    let controls = null;
    if (body.id === "subpoints") {
      controls = doc.createElement("div");
      controls.className = "body-controls";
      for (const chip of [subpointModeChip(), subpointThresholdChip()]) {
        if (chip) controls.append(chip);
      }
    }
    const lines = [status, controls].filter(Boolean);

    // The sublines are what a layer is made of - element counts, wall thickness,
    // sub-point grids. Useful when you ask, noise when you do not: four layers
    // put eight lines of mono under four checkboxes, and nothing outranked
    // anything. The row says what it is; the caret says what it is made of.
    if (body.metrics.length > 0) {
      const metrics = doc.createElement("div");
      metrics.className = "body-metrics";
      metrics.id = `body-metrics-${body.id}`;
      metrics.hidden = !expandedBodies.has(body.id);
      for (const metric of body.metrics) {
        const line = doc.createElement("p");
        line.className = "body-metric";
        line.textContent = metric;
        metrics.append(line);
      }

      const caret = doc.createElement("button");
      caret.type = "button";
      caret.className = "body-caret";
      caret.dataset.focusKey = `metrics:${body.id}`;
      caret.setAttribute("aria-expanded", String(!metrics.hidden));
      caret.setAttribute("aria-controls", metrics.id);
      caret.setAttribute("aria-label", `${body.label} details`);
      // A drawn chevron, not a 9.6px "▸": CSS turns it down when expanded.
      caret.innerHTML = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      caret.addEventListener("click", () => {
        if (expandedBodies.has(body.id)) expandedBodies.delete(body.id);
        else expandedBodies.add(body.id);
        ctx.render();
      });
      head.append(caret);
      row.append(head, ...lines, metrics);
      return row;
    }

    row.append(head, ...lines);
    return row;
  }

  // Overlays share the body-row grammar - same checkbox, same badge slot, same
  // chip position - because they answer the same question. What differs is the
  // chip: a mark on the model has a scale, not an opacity.
  function renderOverlayList() {
    const currentState = ctx.getState();
    const overlays = getOverlays(currentState);
    dom.overlaysBlock.hidden = overlays.length === 0;
    dom.valueLabelsToggle.checked = currentState.valueLabelsVisible !== false;
    dom.overlayList.replaceChildren();
    for (const overlay of overlays) {
      dom.overlayList.append(overlayRow(overlay));
    }
  }

  function overlayRow(overlay) {
    const doc = ctx.document ?? globalThis.document;
    const row = doc.createElement("div");
    row.className = "body-row";
    row.dataset.overlay = overlay.id;
    row.dataset.bodyVisible = String(overlay.visible);

    const head = doc.createElement("div");
    head.className = "body-head";

    const toggle = doc.createElement("label");
    toggle.className = "body-toggle";
    const input = doc.createElement("input");
    input.type = "checkbox";
    input.checked = overlay.visible;
    input.indeterminate = overlay.partiallyVisible;
    input.setAttribute("aria-label", overlay.label);
    input.dataset.focusKey = `overlay:${overlay.id}`;
    input.addEventListener("change", () => {
      ctx.dispatch({
        type: "setOverlayVisibility",
        overlayId: overlay.id,
        visible: input.checked
      });
      ctx.render();
    });
    const name = doc.createElement("span");
    name.className = "body-name";
    name.textContent = overlay.label;
    name.title = overlay.description;
    const description = rowDescription(`overlay-description-${overlay.id}`, overlay.description, doc);
    input.setAttribute("aria-describedby", description.id);
    toggle.append(input, name, description);

    head.append(toggle);
    // Chrome rows (the grid) gate no layer, so there is no count to state and an
    // empty badge would read as zero.
    if (overlay.count !== null) {
      const badge = doc.createElement("span");
      badge.className = "body-badge body-badge-neutral";
      badge.textContent = String(overlay.count);
      badge.title = `${overlay.count} in the scene`;
      head.append(badge);
    }
    if (overlay.vectorType) {
      const chip = scaleChip(overlay);
      if (chip) head.append(chip);
    }
    row.append(head);
    return row;
  }

  // The scale a vector family is drawn at belongs on the row that draws it. It
  // used to be a slider in the result controls, one band away from the checkbox
  // that decided whether the vectors were on the screen at all.
  function scaleChip(overlay) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "body-scale";
    button.dataset.overlayScale = overlay.id;
    button.dataset.focusKey = `scale:${overlay.id}`;
    chipLabel(button, "Scale", `${formatScale(overlay.scale)}×`);
    button.setAttribute(
      "aria-label",
      `${overlay.label} scale ${formatScale(overlay.scale)}x, cycles through ${VECTOR_SCALE_STEPS.map((step) => `${formatScale(step)}x`).join(", ")}`
    );
    button.addEventListener("click", () => {
      ctx.dispatch({
        type: VECTOR_SCALE_ACTIONS[overlay.vectorType],
        scale: cycleVectorScale(overlay.scale)
      });
      ctx.render();
    });
    return button;
  }

  function opacityChip(body) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "body-opacity";
    button.dataset.bodyOpacity = body.id;
    button.dataset.focusKey = `opacity:${body.id}`;
    const percent = Math.round(body.opacity * 100);
    chipLabel(button, "Opacity", `${percent}%`);
    button.setAttribute(
      "aria-label",
      `${body.label} opacity ${percent}%, cycles through ${OPACITY_STEPS.map((step) => `${Math.round(step * 100)}%`).join(", ")}`
    );
    button.addEventListener("click", () => {
      ctx.dispatch({ type: "cycleBodyOpacity", bodyId: body.id });
      ctx.render();
    });
    return button;
  }

  // Which of the two ways the sub-point field is drawn belongs on the row that
  // draws it, next to the checkbox that turns it on. Hot spots thins the field to
  // the points at or above the cut and looks through the pipe; All points is
  // every sub-point at the wall, complete and partly hidden.
  function subpointModeChip() {
    const currentState = ctx.getState();
    const spec = subpointModeSpec(currentState);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "body-scale";
    button.dataset.subpointMode = spec.id;
    button.dataset.focusKey = `subpoint-mode:${spec.id}`;
    button.textContent = spec.label;
    button.title = spec.description;
    button.setAttribute(
      "aria-label",
      `Sub-point field ${spec.label}. ${spec.description}. Switches to ${SUBPOINT_MODES
        .filter((mode) => mode.id !== spec.id)
        .map((mode) => mode.label)
        .join(", ")}.`
    );
    button.addEventListener("click", () => {
      ctx.dispatch({ type: "cycleSubpointMode" });
      ctx.render();
    });
    return button;
  }

  // The cut a hot-spot mark has to clear. Absent in All points mode, where
  // nothing is thinned and a threshold would describe nothing on screen.
  function subpointThresholdChip() {
    const currentState = ctx.getState();
    if (!subpointModeSpec(currentState).xray) {
      return null;
    }
    const percent = Math.round(subpointThreshold(currentState) * 100);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "body-scale";
    button.dataset.subpointThreshold = String(percent);
    button.dataset.focusKey = `subpoint-threshold:${percent}`;
    button.textContent = subpointThresholdLabel(currentState);
    button.title = `Draws points at or above ${percent}% of the colour range maximum`;
    button.setAttribute(
      "aria-label",
      `Sub-point cut: points at or above ${percent}% of the range maximum, cycles through ${SUBPOINT_THRESHOLD_STEPS.map((step) => `${Math.round(step * 100)}%`).join(", ")}`
    );
    button.addEventListener("click", () => {
      ctx.dispatch({ type: "cycleSubpointThreshold" });
      ctx.render();
    });
    return button;
  }

  // Why the sub-points land where they do. Shown only when the scene actually
  // carries projected sub-points, because otherwise it explains nothing on screen.
  function renderProjectionNote() {
    const currentState = ctx.getState();
    const overlay = getActiveField(currentState)?.support === "subpoint" && getSectionProfile(currentState);
    dom.projectionNote.hidden = !overlay;
    if (!overlay) {
      dom.projectionNote.textContent = "";
      return;
    }
    dom.projectionNote.textContent =
      "Sub-points are measured; the surface between them is interpolated.";
  }

  // The sub-point grid on one element node, drawn to scale from NSEC/NCOU rather
  // than sketched. Sectors run from the display generatrice; layers run from the
  // bore outward.
  function renderSectionProfile() {
    const currentState = ctx.getState();
    dom.sectionProfile.replaceChildren();
    const profile = getSectionProfile(currentState);
    dom.sectionProfile.hidden = !profile;
    if (!profile) return;

    // Named with its own field: the rosette explains the sub-point grid whatever
    // is tinting the scene, so it must not read as the active legend.
    // "Wall section", not "Section": the palette has a Cut view, and that
    // one clips the scene rather than describing the pipe wall.
    // A 104px rosette plus four fact lines, permanently open, for a question
    // asked once per session: what the sub-point grid looks like.
    const heading = document.createElement("button");
    heading.type = "button";
    heading.className = "strip-heading strip-toggle";
    heading.dataset.focusKey = "section:wall";
    heading.setAttribute("aria-expanded", String(wallSectionOpen));
    heading.textContent = `${wallSectionOpen ? "▾" : "▸"} Wall section`;
    heading.addEventListener("click", () => {
      wallSectionOpen = !wallSectionOpen;
      ctx.render();
    });
    dom.sectionProfile.append(heading);
    if (!wallSectionOpen) return;
    const body = document.createElement("div");
    body.className = "section-profile-body";
    body.append(sectionRosette(profile, currentState));

    const facts = document.createElement("div");
    facts.className = "section-facts";
    const nodes = getSelectableSubpointNodes(currentState);
    // One option per named node the study solved at, worst first, so the reader
    // can see where the wall is hot before choosing to look at it. 105 entries on
    // a real run, which is why this is a list and not a cycling chip. A bundle
    // whose rows carry no node has nothing to choose between and gets no list.
    if (nodes.length > 0) {
      facts.append(subpointNodeSelect(nodes));
    }
    facts.append(
      metaLine(`NSEC ${profile.nsec} × NCOU ${profile.ncou}`),
      metaLine(`${profile.sectors} sectors × ${profile.layers} layers = ${profile.subpoints_per_node} per node`)
    );
    // The headline follows the selection. A "peak" beside a section drawn from a
    // different node is worse than no number at all, so when the panel is pinned
    // this is that node's peak and says so.
    const pinned = subpointNodeId(currentState) !== SUBPOINT_NODE_ANY;
    const peak = pinned ? getSubpointSelectionPeak(currentState) : getSubpointPeak(currentState);
    if (peak) {
      const unit = getSubpointLegend(currentState)?.unit ?? peak.unit ?? "";
      const magnitude = formatQuantity(peak.value, unit, getUnitSystem(currentState));
      const where = peak.location
        ? ` · ${peak.location}`
        : pinned && peak.sectorIndex !== undefined
          ? ` · sector ${peak.sectorIndex}, ${peak.layerIndex === 0 ? "bore" : `layer ${peak.layerIndex}`}`
          : "";
      const line = metaLine(`${pinned ? "node peak" : "peak"} ${magnitude}${where}`.trim());
      line.classList.add("section-peak");
      facts.append(line);
    }
    // Sector 0 is only meaningful once you know what it is measured from. A
    // solved generatrice is the direction Code_Aster was given; a fallback is
    // Tuba's own display convention, and the angles on this panel are then
    // rotated by an unknown amount relative to the solver's. Saying so is the
    // difference between a sector number and a claim.
    const generatrice = profile.generatrice;
    if (generatrice && Array.isArray(generatrice.vector)) {
      const solved = generatrice.solved === true;
      const line = metaLine(
        `sector 0 on (${generatrice.vector.map((value) => Number(value).toFixed(2)).join(", ")}) · ${
          solved ? "solved GENE_TUYAU" : "display convention"
        }`
      );
      if (!solved) {
        line.classList.add("section-facts-caution");
        line.title =
          "The study's .comm carried no GENE_TUYAU, so these angles are drawn from Tuba's " +
          "fallback direction. They are not the angles Code_Aster numbered from.";
      }
      facts.append(line);
    }
    body.append(facts);
    dom.sectionProfile.append(body);
  }

  // Which node's section the rosette is showing. Default is the envelope - the
  // worst station anywhere in the run - because that is the safer read and it is
  // what the panel showed before the choice existed; a reader who needs the
  // section itself pins a node here.
  function subpointNodeSelect(nodes) {
    const currentState = ctx.getState();
    const select = document.createElement("select");
    select.className = "section-node-select";
    select.dataset.subpointNode = "true";
    select.dataset.focusKey = "subpoint-node:select";
    select.setAttribute("aria-label", "Element node whose sub-point section is shown");

    const any = document.createElement("option");
    any.value = SUBPOINT_NODE_ANY;
    any.textContent = "Worst anywhere in the run";
    select.append(any);

    const legend = getSubpointLegend(currentState);
    const system = getUnitSystem(currentState);
    const bases = subpointNodeBase(currentState);
    const ambiguous = ambiguousSubpointNodeKeys(currentState);
    for (const node of nodes) {
      const option = document.createElement("option");
      option.value = node.key;
      option.textContent = `${subpointNodeLabel(node.key, { bases, ambiguous })} · ${formatQuantity(node.max, legend?.unit ?? "Pa", system)}`;
      select.append(option);
    }
    select.value = subpointNodeId(currentState);
    select.addEventListener("change", () => {
      ctx.dispatch({ type: "setSubpointNodeId", nodeId: select.value });
      ctx.render();
    });
    return select;
  }

  function deformationControl() {
    const doc = ctx.document ?? globalThis.document;
    const getScale = ctx.getVisualDeformationDisplayScale ?? getVisualDeformationDisplayScale;
    const group = doc.createElement("div");
    group.className = "deform-control";
    const scale = getScale(ctx.getState());
    const input = doc.createElement("input");
    input.type = "range";
    input.min = "1";
    input.max = "100";
    input.step = "1";
    input.value = String(scale);
    input.setAttribute("aria-label", "Visual deformation scale (display only)");
    input.dataset.focusKey = "deform-scale";
    input.addEventListener("input", () => {
      stopDeformationAnimation();
      ctx.dispatch({ type: "setVisualDeformationScale", scale: input.value });
      readout.textContent = `×${formatScale(getScale(ctx.getState()))}`;
      if (!ctx.getViewportRenderer()?.renderDeformation(ctx.getState())) ctx.renderCanvas();
    });
    input.addEventListener("pointerdown", () => ctx.getViewportRenderer()?.setDeformationInteraction(true));
    input.addEventListener("change", () => {
      ctx.getViewportRenderer()?.setDeformationInteraction(false);
      ctx.render();
    });
    for (const eventName of ["pointerup", "pointercancel"]) {
      input.addEventListener(eventName, () => {
        if (ctx.getViewportRenderer()?.setDeformationInteraction(false)) ctx.render();
      });
    }
    const readout = doc.createElement("span");
    readout.className = "bar-readout";
    readout.dataset.deformScale = "";
    readout.textContent = `×${formatScale(scale)}`;
    group.append(input, readout, (ctx.animateButton ?? animateButton)());
    return group;
  }

  function animateButton() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bar-button";
    button.dataset.animateDeformation = "";
    button.dataset.focusKey = "deform-animate";
    const animating = deformationAnimation !== null;
    // Icon only: the word cost 60px of a 172px row and the slider needs it.
    button.replaceChildren(animating ? glyphIcon("pause") : glyphIcon("play"));
    button.setAttribute("aria-label", animating ? "Pause deformation animation" : "Animate deformation");
    button.setAttribute("aria-pressed", String(animating));
    // Nothing to animate when the scene carries no exaggerated shape: sweeping a
    // ×1 scale would just redraw the same picture at full cost.
    button.disabled = !animating && !hasExaggeratedDeformedState();
    button.addEventListener("click", toggleDeformationAnimation);
    return button;
  }

  function hasExaggeratedDeformedState() {
    return getGeometryStateOptions(ctx.getState()).some((option) => Number(option.visualScale) > 1);
  }

  function toggleDeformationAnimation() {
    if (deformationAnimation) {
      stopDeformationAnimation();
      ctx.render();
      return;
    }
    const base = getVisualDeformationDisplayScale(ctx.getState());
    if (!(base > 1)) return;
    deformationAnimation = { base, frameId: null, startedAt: null };
    ctx.getViewportRenderer()?.setDeformationInteraction(true);
    deformationAnimation.frameId = requestAnimationFrame(stepDeformationAnimation);
    ctx.render();
  }

  function stopDeformationAnimation() {
    if (!deformationAnimation) return;
    const { base, frameId } = deformationAnimation;
    if (frameId !== null) cancelAnimationFrame(frameId);
    deformationAnimation = null;
    ctx.getViewportRenderer()?.setDeformationInteraction(false);
    // Put the scale back where the reviewer left it, so pausing never silently
    // changes the exaggeration a screenshot was taken at.
    ctx.dispatch({ type: "setVisualDeformationScale", scale: base });
  }

  function stepDeformationAnimation(timestamp = 0) {
    if (!deformationAnimation) return;
    deformationAnimation.frameId = requestAnimationFrame(stepDeformationAnimation);
    deformationAnimation.startedAt ??= timestamp;
    const phase = (timestamp - deformationAnimation.startedAt) * DEFORMATION_RADIANS_PER_MS;
    // Swings between the true displacement and the chosen exaggeration rather
    // than through zero: x1 is the honest shape, and that is the useful anchor.
    const sweep = (1 - Math.cos(phase)) / 2;
    ctx.dispatch({ type: "setVisualDeformationScale", scale: 1 + (deformationAnimation.base - 1) * sweep });
    if (!ctx.getViewportRenderer()?.renderDeformation(ctx.getState())) ctx.renderCanvas();
  }

  // Legend and body key, pinned in the viewport rather than the results panel:
  // the panel detaches under the Review/Model/Issues tasks while the scene stays
  // colour-mapped, and a colour-mapped FE stress view whose "not code stress"
  // caveat has scrolled away is the exact screenshot this prevents.
  function renderViewportLegend() {
    const currentState = ctx.getState();
    dom.viewportLegend.replaceChildren();
    dom.bodyLegend.replaceChildren();
    const legend = getScalarLegend(currentState);
    dom.viewportLegend.hidden = !legend;
    if (legend) {
      const heading = document.createElement("div");
      heading.className = "legend-heading";
      const field = document.createElement("span");
      const component = legend.component && legend.component !== "magnitude" ? ` ${legend.component}` : "";
      field.textContent = `${legend.field}${component}`;
      const context = document.createElement("span");
      context.className = "legend-context";
      const system = getUnitSystem(currentState);
      context.textContent = [displayUnit(legend.unit, system), legend.loadCase].filter(Boolean).join(" · ");
      heading.append(field, context);

      const ramp = document.createElement("div");
      ramp.className = "legend-ramp";
      ramp.dataset.legendRamp = "";
      ramp.dataset.legendBands = String(legend.bands ?? 0);
      ramp.style.background = scalarRampGradient(legend);

      const fullArchiveRange = isFullArchiveDisplayRange(
        ctx.getSearchManifest(),
        ctx.getSearchPinnedRanges(),
        currentState
      );
      dom.viewportLegend.append(
        heading,
        ramp,
        ...legendTicks(legend, currentState),
        ...scaleReadout(legend, currentState, fullArchiveRange),
        ...unstressedNote(legend, currentState)
      );
      if (!currentState.embed) {
        const legendBar = document.createElement("div");
        legendBar.className = "legend-quick-actions";
        const system = getUnitSystem(currentState);
        const unit = legend.unit ?? "";
        const minDisp = toDisplay(legend.range?.min ?? 0, unit, system);
        const maxDisp = toDisplay(legend.range?.max ?? 0, unit, system);
        const roundBtn = document.createElement("button");
        roundBtn.type = "button";
        roundBtn.className = "legend-action-chip";
        roundBtn.dataset.focusKey = "viewport-legend:round";
        roundBtn.textContent = "Round";
        roundBtn.title = "Snap legend bounds to round numbers";
        roundBtn.addEventListener("click", () => {
          const snapped = niceBounds(minDisp, maxDisp, Number(currentState.legendBands ?? 0));
          ctx.dispatch({
            type: "setLegendRange",
            range: {
              min: isConvertible(unit) ? toStored(snapped.min, unit, system) : snapped.min,
              max: isConvertible(unit) ? toStored(snapped.max, unit, system) : snapped.max
            }
          });
          ctx.render();
        });
        legendBar.append(roundBtn);
        if (isRangeOverridden(legend) || Number(currentState.legendBands ?? 0) > 0) {
          const resetBtn = document.createElement("button");
          resetBtn.type = "button";
          resetBtn.className = "legend-action-chip";
          resetBtn.dataset.focusKey = "viewport-legend:reset";
          resetBtn.textContent = "Auto";
          resetBtn.title = "Restore automatic continuous range";
          resetBtn.addEventListener("click", () => {
            ctx.dispatch({ type: "resetLegendScale" });
            ctx.render();
          });
          legendBar.append(resetBtn);
        }
        dom.viewportLegend.append(legendBar);
      }
      renderComplianceNotice(dom.viewportLegend, currentState);
    }

    const bodies = getBodies(currentState).filter((body) => body.visible);
    const loadCase = getActiveLoadCaseDefinition(currentState);
    const visibleIds = new Set(currentState.visibleObjectIds ?? []);
    const visibleVectors = (currentState.objects ?? []).filter(
      (object) => visibleIds.has(object.id) && ["applied_load", "reaction_vector"].includes(object.kind)
    );
    const hasKey = bodies.length > 0 || Boolean(loadCase) || visibleVectors.length > 0
      || visibleSupportParts(currentState, visibleIds).length > 0;
    // Always-on, this key floated a seven-row panel over the scene and grew up
    // into the camera controls. It answers "what is that mark" once, so it is
    // asked for: the toggle stays, the panel opens on request.
    dom.bodyLegendToggle.hidden = currentState.embed || !hasKey;
    dom.bodyLegendToggle.setAttribute("aria-expanded", String(bodyLegendOpen));
    dom.bodyLegendToggle.title = bodyLegendOpen ? "Hide the viewport key" : "What the marks mean";
    dom.bodyLegendToggle.setAttribute("aria-label", dom.bodyLegendToggle.title);
    dom.bodyLegend.hidden = !hasKey || !bodyLegendOpen || currentState.embed;
    if (dom.bodyLegend.hidden) return;
    if (loadCase) {
      const system = getUnitSystem(currentState);
      const nodalCount = Number(loadCase.nodal_force_count ?? 0);
      appendViewportKeyRow(
        dom.bodyLegend,
        `${loadCase.load_case} inputs — ${loadCase.gravity ? "gravity on" : "gravity off"} · ` +
        `pressure ${formatQuantity(loadCase.internal_pressure_pa, "Pa", system)} · ` +
        `${formatQuantity(loadCase.temperature_c, "°C", system)} from ${formatQuantity(loadCase.ref_temperature_c, "°C", system)} · ` +
        `${nodalCount ? `${nodalCount} imposed nodal force${nodalCount === 1 ? "" : "s"}` : "no imposed nodal forces"}`
      );
    }
    const vectorKeys = new Map();
    for (const object of visibleVectors) {
      const resultType = object.metadata?.result_type;
      const vectorKind = object.metadata?.vector_kind;
      const key = object.kind === "applied_load" ? `applied_${vectorKind}` : resultType;
      const label = {
        applied_force: "Applied force — authored input",
        applied_moment: "Applied moment — authored input, right-hand rule",
        applied_line_load: "Applied line load — authored input",
        reaction_force: "Reaction force — Code_Aster result",
        reaction_moment: "Reaction moment — Code_Aster result, right-hand rule"
      }[key];
      if (!label || vectorKeys.has(key)) continue;
      const asset = currentState.geometryAssets.find((candidate) => candidate.id === object.geometry_asset_id);
      vectorKeys.set(key, { label, color: asset?.generation_config?.color });
    }
    for (const { label, color } of vectorKeys.values()) appendViewportKeyRow(dom.bodyLegend, label, color);
    // Support glyphs are a second vocabulary - restraint, spring, prescribed
    // movement - and the key said nothing about any of them, so a gold cone and an
    // orange movement cone were marks with no name. Listed only when a support
    // carrying that part is visible, so the key never advertises a colour that is
    // not on screen.
    const supportColors = supportPartColors(sceneStage(currentState));
    for (const part of visibleSupportParts(currentState, visibleIds)) {
      appendViewportKeyRow(dom.bodyLegend, SUPPORT_PART_LABELS[part], supportColors[part]);
    }
    for (const body of bodies) {
      appendViewportKeyRow(
        dom.bodyLegend,
        bodyLegendText(body),
        null,
        `body-legend-${body.id}`
      );
    }
  }

  function renderCutViewControls() {
    const currentState = ctx.getState();
    dom.cutViewControls.replaceChildren();
    const mode = cutViewMode(currentState);
    const hasSelection = (currentState.selectedObjectIds?.length ?? 0) > 0;
    const section = document.createElement("section");
    section.className = "cut-view";
    section.setAttribute("aria-labelledby", "cut-view-heading");
    const heading = document.createElement("h2");
    heading.id = "cut-view-heading";
    heading.textContent = "Cut view";

    const hint = document.createElement("p");
    hint.className = "cut-view-hint";
    hint.id = "cut-view-hint";
    hint.textContent = "Around selection: select something first";

    const modes = document.createElement("div");
    modes.className = "cut-view-modes";
    modes.setAttribute("role", "radiogroup");
    modes.setAttribute("aria-labelledby", heading.id);
    for (const spec of CUT_VIEW_MODES) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "cut-view-mode";
      input.value = spec.id;
      input.checked = spec.id === mode;
      input.dataset.focusKey = `cut-view:${spec.id}`;
      if (spec.id === "selection" && !hasSelection && mode !== "selection") {
        input.disabled = true;
        input.setAttribute("aria-describedby", hint.id);
        label.title = "Select something first";
      }
      input.addEventListener("change", () => {
        if (input.checked) setCutViewMode(spec.id);
      });
      label.append(input, spec.label);
      modes.append(label);
    }
    // Right under the segments, whatever the mode: the hint answers the disabled
    // "Around selection" (or the disabled Refit), and in Custom it used to be
    // hidden while the segment it explains stayed disabled.
    hint.hidden = hasSelection;
    section.append(heading, modes, hint);

    if (mode === "selection") {
      const row = document.createElement("div");
      row.className = "cut-view-selection";
      const note = document.createElement("span");
      note.textContent = "Box = selection + 10 %";
      const refit = document.createElement("button");
      refit.type = "button";
      refit.textContent = "Refit";
      refit.dataset.focusKey = "cut-view:refit";
      refit.disabled = !hasSelection;
      if (!hasSelection) refit.setAttribute("aria-describedby", hint.id);
      refit.title = "Fit the box to the current selection again";
      refit.addEventListener("click", () => setCutViewMode("selection"));
      row.append(note, refit);
      section.append(row);
    } else if (mode === "custom") {
      section.append(cutViewRanges(currentState, {
        onPreview: (box) => ctx.getViewportRenderer()?.previewSectionBox(box),
        onCommit: (sectionBox) => {
          ctx.dispatch({ type: "applySectionBox", sectionBox });
          ctx.render();
        }
      }));
    }
    dom.cutViewControls.append(section);
  }

  function setCutViewMode(mode) {
    const currentState = ctx.getState();
    let sectionBox;
    if (mode === "selection") {
      sectionBox = sectionBoxAroundSelection(currentState);
      // A selection with no bounds to fit: put the radios back as they were.
      if (!sectionBox) return void ctx.render();
    } else if (mode === "custom") {
      // From Off the box starts at the whole model; from Around selection it
      // keeps the box you were already looking at.
      const start = currentState.sectionBox ?? sectionBoxDefaults(currentState.bounds);
      sectionBox = { mode: "custom", min: [...start.min], max: [...start.max] };
    }
    ctx.dispatch({ type: "applySectionBox", sectionBox });
    ctx.render();
  }

  function renderLayerTree(categories) {
    const currentState = ctx.getState();
    dom.layerList.replaceChildren();
    // Both numbers on the closed row: how many layers there are, and how many are
    // drawn. The second is the one that answers "why can I not see it".
    const layerIds = categories.flatMap((category) => category.layerIds);
    const shown = layerIds.filter((layerId) => currentState.layers[layerId]?.visible !== false).length;
    dom.layerTally.textContent = layerIds.length > 0 ? `${shown} of ${layerIds.length}` : "";
    for (const category of categories) {
      const group = document.createElement("section");
      const heading = document.createElement("h3");
      heading.textContent = category.label;
      group.append(heading);
      for (const leaf of category.leaves) {
        group.append(layerToggle(leaf));
      }
      for (const sub of category.groups) {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = `${sub.label} (${sub.leaves.length})`;
        details.append(summary);
        for (const leaf of sub.leaves) {
          details.append(layerToggle(leaf));
        }
        group.append(details);
      }
      dom.layerList.append(group);
    }
  }

  function layerToggle(leaf) {
    const currentState = ctx.getState();
    const layer = currentState.layers[leaf.layerId];
    const label = document.createElement("label");
    // Classed so the row can carry a pointer-target floor: the checkbox itself is
    // 13px, and the label is what a click actually lands on.
    label.className = "layer-toggle";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = layer?.visible !== false;
    input.dataset.focusKey = `layer:${leaf.layerId}`;
    input.addEventListener("change", () => {
      ctx.dispatch({ type: "setLayerVisibility", layerId: leaf.layerId, visible: input.checked });
      ctx.render();
    });
    label.append(input, ` ${leaf.label} (${leaf.count})`);
    return label;
  }

  // View utilities stay available while searching for objects.
  function renderRailUtility(shown = 0, hidden = 0) {
    const currentState = ctx.getState();
    const measuring = ctx.getMeasuring();
    const measurementPoints = ctx.getMeasurementPoints();
    dom.railUtility.replaceChildren();
    // Selection actions belong to the selected object's inspector. Repeating
    // them here added three disabled buttons before anything was selected.
    const measure = document.createElement("button");
    measure.type = "button";
    measure.className = "utility-button";
    measure.dataset.measure = "";
    measure.textContent = measuring ? "Cancel measure" : "Measure two points";
    measure.setAttribute("aria-pressed", String(measuring));
    measure.addEventListener("click", () => {
      ctx.setMeasuring(!measuring);
      ctx.clearMeasurementPoints();
      ctx.render();
    });
    dom.railUtility.append(measure);
    const readout = document.createElement("div");
    readout.className = "measurement-readout";
    readout.setAttribute("role", "status");
    const system = getUnitSystem(currentState);
    const coordinates = measurementPoints.map(({ point }, index) =>
      `P${index + 1} (${point.map((value) => formatQuantity(value, "m", system)).join(", ")})`);
    readout.textContent = measurementPoints.length === 2
      ? `${coordinates.join(" · ")} · Distance ${formatQuantity(distance(measurementPoints[0].point, measurementPoints[1].point), "m", system)}`
      : measuring ? `${coordinates.join(" · ")}${coordinates.length ? " · " : ""}Click ${coordinates.length ? "second" : "first"} point on visible geometry.` : "";
    dom.railUtility.append(readout);
    {
      // "All layers" is not here any more - the tree moved into the Display
      // strip, as the last row of the list whose curated rows it backs up.
      // Cut view lives in the Display palette; this row keeps the saved views.
      for (const [id, label] of [["views", "Saved views"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "utility-button";
        button.dataset.railTool = id;
        button.dataset.focusKey = `tool:${id}`;
        button.setAttribute("aria-expanded", String(openPopoverId === id));
        button.textContent = label;
        button.addEventListener("click", () => {
          openPopoverId = openPopoverId === id ? null : id;
          ctx.render();
        });
        dom.railUtility.append(button);
      }
    }
    dom.findTally.textContent = hidden > 0 ? `${shown} drawn / ${hidden} hidden` : `${shown} objects`;
    // The unit chip used to end this row. It governs every quantity on screen,
    // including the inspector's in Build mode where this rail does not exist, so
    // it belongs to the session line at the bottom rather than to the rail.
  }

  function renderRailPopover() {
    dom.railPopover.hidden = openPopoverId === null;
    if (dom.railPopover.hidden) return;
    dom.savedViews.hidden = openPopoverId !== "views";
  }

  function bindEvents() {
    globalThis.addEventListener("beforeunload", stopDeformationAnimation);
    dom.bodyLegendToggle.addEventListener("click", () => {
      bodyLegendOpen = !bodyLegendOpen;
      ctx.render();
    });
  }

  return {
    bindEvents,
    bodyRow,
    overlayRow,
    deformationControl,
    stopDeformationAnimation,
    renderDisplayStrip,
    renderViewportLegend,
    renderRailUtility,
    renderRailPopover
  };
}
