import {
  componentIsSelectable,
  getActiveComponent,
  getActiveField,
  getEnvelopeWinners,
  getFieldOptions
} from "../coloring.js";
import { contactObjectId, contactStageNav, renderContactReview } from "../contactReview.js";
import { BAND_COUNT_CHOICES, isRangeOverridden, niceBounds } from "../legendScale.js";
import {
  colorForScalarValue,
  getFindingIndex,
  getFindings,
  getGeometryStateOptions,
  getHotspots,
  getLoadCaseOptions,
  getReferenceStress,
  getResultStateOptions,
  getScalarLegend,
  getStageGroups,
  isContactReview,
  stepFinding
} from "../resultReview.js";
import { dispositionFor, findingAddress, findingSubjectId, reviewStatus } from "../reviewRecord.js";
import { buildDiagram, diagramComponentsFor, diagramSvg, findRuns, runForElement, sampleDiagramAtStation } from "../stationDiagram.js";
import { getAveragingBasis } from "../trustFacts.js";
import {
  displayUnit,
  formatNumberSeries,
  formatPropertyValue,
  formatQuantity,
  formatUtilization,
  getUnitSystem,
  isConvertible,
  toDisplay,
  toStored
} from "../units.js";
import { colorChannelOf } from "../workflowState.js";
import {
  formatPercent,
  formatScale,
  hexColor,
  metaLine,
  numericControl,
  plainSelect,
  propertyRow,
  railGroup,
  rangeControl
} from "./uiPrimitives.js";

// One megapascal, the granularity an engineer nudges a stress cut-off by.
const STORED_THRESHOLD_STEP_PA = 1e6;

export function openRunDiagram(dom) {
  if (!dom.runDiagram || dom.runDiagram.hidden) return;
  dom.reviewDrawer.open = true;
  dom.runDiagram.open = true;
  dom.runDiagram.scrollIntoView({ block: "nearest" });
}

export function createResultsPanelController(ctx) {
  // Thresholds and vector scales are set once and then in the way. Folded by
  // default: the cut-off is restated in the summary and in the Hotspots heading,
  // so nothing about what is being filtered depends on opening this.
  let resultFiltersOpen = false;

  function renderReactionTable() {
    const currentState = ctx.getState();
    ctx.dom.reactionTable.replaceChildren();
    const stateId = currentState.activeResultStateId;
    const rows = (currentState.review?.tables?.reactions?.rows ?? []).filter((row) =>
      row.result_state_id === stateId && (!currentState.activeLoadCase || row.load_case === currentState.activeLoadCase));
    ctx.dom.reactionTable.parentElement.hidden = rows.length === 0;
    if (!rows.length) return;
    const table = document.createElement("table");
    const header = table.createTHead().insertRow();
    const columns = [["node_id", "Node"], ["support_ids", "Supports"],
      ["fx", "Fx", "N"], ["fy", "Fy", "N"], ["fz", "Fz", "N"],
      ["mx", "Mx", "N*m"], ["my", "My", "N*m"], ["mz", "Mz", "N*m"]];
    for (const [, label] of columns) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = label;
      header.append(cell);
    }
    const body = table.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      for (const [key, , unit] of columns) {
        const cell = tr.insertCell();
        if (key === "support_ids") {
          for (const id of row.support_ids ?? []) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = id;
            const objectId = contactObjectId(currentState, id);
            button.disabled = !objectId;
            button.dataset.focusKey = `reaction:${row.node_id}:${id}`;
            button.setAttribute("aria-pressed", String(currentState.selectedObjectIds.includes(objectId)));
            button.addEventListener("click", (event) => {
              ctx.dispatch({ type: "selectObject", objectId, additive: event.shiftKey });
              ctx.render();
            });
            cell.append(button);
          }
        } else {
          cell.textContent = unit
            ? formatQuantity(row[key], unit, getUnitSystem(currentState)) || "unavailable"
            : formatPropertyValue(row[key], key);
        }
      }
    }
    ctx.dom.reactionTable.append(table);
  }

  function renderResultControls() {
    const currentState = ctx.getState();
    ctx.dom.resultCase?.replaceChildren();
    ctx.dom.resultControls.replaceChildren();
    ctx.dom.resultShape.replaceChildren();
    ctx.dom.hotspotList.replaceChildren();
    if (ctx.dom.railHotspots) {
      ctx.dom.railHotspots.replaceChildren();
      ctx.dom.railHotspots.hidden = true;
    }

    for (const [part, host] of [["table", ctx.dom.contactTable], ["display", ctx.dom.contactDisplay]]) {
      host.replaceChildren();
      const panel = renderContactReview(currentState, ctx.dispatch, ctx.render, part);
      host.hidden = !panel;
      if (panel) host.append(panel);
    }
    renderReactionTable();
    renderRunDiagram();
    ctx.dom.reviewTally.textContent = ctx.reviewTallyLabel();
    const loadCases = getLoadCaseOptions(currentState);
    const resultStates = getResultStateOptions(currentState);
    // Case already navigates between solves. Step is only useful when that case
    // has several increments (or the states have no case attribution).
    const caseResultStates = resultStates.filter((entry) =>
      !currentState.activeLoadCase || !entry.loadCase || entry.loadCase === currentState.activeLoadCase);
    const geometryStates = getGeometryStateOptions(currentState);
    const fieldOptions = getFieldOptions(currentState);
    if (
      loadCases.length === 0 &&
      resultStates.length === 0 &&
      geometryStates.length === 0 &&
      fieldOptions.length === 0
    ) {
      ctx.dom.resultControls.append(metaLine("No Code_Aster result overlays."));
      return;
    }

    // Logical flow: Case (above Colour by) -> Colour by (Field) -> Component -> Step/Load path.
    const caseHost = ctx.dom.resultCase ?? ctx.dom.resultControls;
    const showComponent = colorChannelOf(currentState) === "results" && fieldOptions.length > 0 && componentIsSelectable(currentState);
    if (loadCases.length > 0) {
      caseHost.append(
        propertyRow(
          "Case",
          plainSelect(currentState.activeLoadCase ?? loadCases[0].id, loadCases, (value) => {
            ctx.dispatch({ type: "setActiveLoadCase", loadCase: value });
            ctx.render();
          })
        )
      );
    }
    if (showComponent) {
      const componentLabels = {
        magnitude: "Magnitude",
        N: "N (Axial Force)",
        VY: "VY (Shear Force Y)",
        VZ: "VZ (Shear Force Z)",
        MT: "MT (Torsion)",
        MFY: "MFY (Bending Moment Y)",
        MFZ: "MFZ (Bending Moment Z)"
      };
      const components = (getActiveField(currentState)?.components ?? ["magnitude"]).map((id) => ({
        id,
        label: componentLabels[id] ?? id
      }));
      ctx.dom.resultControls.append(
        propertyRow(
          "Component",
          plainSelect(getActiveComponent(currentState), components, (value) => {
            ctx.dispatch({ type: "setColoringComponent", component: value });
            ctx.render();
          })
        )
      );
    }
    // A staged contact review navigates by load-path stage instead. The flat
    // dropdown lists every converged increment, so a five-stage cycle arrived as
    // fifty-one near-identical rows in a menu and the stage a reviewer was
    // actually asking about was nowhere in it.
    const stagedContactReview = isContactReview(currentState) && getStageGroups(currentState).length > 1;
    if (stagedContactReview) {
      const nav = contactStageNav(currentState, ctx.dispatch, ctx.render);
      if (nav) {
        ctx.dom.resultControls.append(railGroup("Load path", `${getStageGroups(currentState).length} stages`));
        ctx.dom.resultControls.append(nav.nav);
        ctx.dom.resultControls.append(nav.steps);
      }
    } else if (caseResultStates.length > 1) {
      ctx.dom.resultControls.append(
        propertyRow(
          "Step",
          plainSelect(currentState.activeResultStateId ?? caseResultStates[0].id, caseResultStates, (value) => {
            ctx.dispatch({ type: "setActiveResultState", resultStateId: value });
            ctx.render();
          })
        )
      );
    }

    const hasDeformation = geometryStates.length > 0 || isContactReview(currentState);
    if (hasDeformation) ctx.dom.resultShape.append(railGroup("Deformation"));
    // A contact review draws its own shape and offers no deformed state. A review
    // that merely lists its shoes keeps the control: the table is not the subject.
    if (!isContactReview(currentState) && geometryStates.length > 1) {
      const row = propertyRow(
        "Deformed state",
        plainSelect(currentState.activeGeometryStateId ?? geometryStates[0].id, geometryStates, (value) => {
          ctx.stopDeformationAnimation();
          ctx.dispatch({ type: "setActiveGeometryState", geometryStateId: value });
          ctx.render();
        })
      );
      row.classList.add("prow-stacked");
      ctx.dom.resultShape.append(row);
    }
    if (hasDeformation) {
      const deformation = ctx.deformationControl();
      deformation.title = geometryStates.find((entry) => entry.id === currentState.activeGeometryStateId)?.label
        ?? geometryStates[0]?.label ?? "Visual deformation scale (display only)";
      ctx.dom.resultShape.append(propertyRow("Scale", deformation));
    }
    ctx.dom.resultShape.append(filtersDrawer(currentState));

    const hotspots = getHotspots(currentState);
    ctx.dom.hotspotList.append(railGroup("Hotspots", hotspotTally(currentState, hotspots)));
    if (hotspots.length === 0) {
      const empty = document.createElement("div");
      empty.className = "meta";
      empty.textContent = "No hotspots above threshold.";
      ctx.dom.hotspotList.append(empty);
      return;
    }
    const legend = getScalarLegend(currentState);
    const activeIndex = getFindingIndex(currentState);
    // Which result step governed each element, when an envelope is colouring the
    // scene. Without it the list says what the worst value was and not which load
    // step produced it, which sends the reviewer back to the dropdown to find out.
    const winners = getEnvelopeWinners(currentState);
    for (const [position, hotspot] of hotspots.entries()) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "hotspot-row";
      // The walk reports where it is. A worst-first list of forty without a
      // position is a list; with "7 of 40" it is a review, because the reviewer
      // can tell whether they are nearly done.
      if (hotspot.objectId === currentState.activeFindingObjectId) {
        button.classList.add("hotspot-active");
        button.setAttribute("aria-current", "true");
      }
      button.dataset.hotspotIndex = String(position);
      button.dataset.focusKey = `hotspot:${hotspot.objectId ?? ""}:${hotspot.elementId ?? ""}:${hotspot.rowIndex ?? ""}:${hotspot.subpointIndex ?? ""}`;
      const identity = hotspot.elementId
        ? ` ${hotspot.elementId} row ${hotspot.rowIndex ?? "?"} subpoint ${hotspot.subpointIndex ?? "?"}`
        : "";
      const magnitude = formatQuantity(hotspot.value, hotspot.unit, getUnitSystem(currentState));
      // The dot is the colour the scene painted this value, off the same ramp, so
      // a row in the list and a spot on the model are recognisably the same thing.
      const dot = document.createElement("span");
      dot.className = "hotspot-dot";
      const color = colorForScalarValue(hotspot.value, legend);
      if (color !== null) dot.style.background = hexColor(color);
      const name = document.createElement("span");
      name.className = "hotspot-name";
      name.textContent = `${hotspot.objectName}${identity} `;
      const value = document.createElement("span");
      value.className = "hotspot-value";
      value.textContent = hotspot.utilization !== null ? `${magnitude} ` : magnitude;
      button.append(dot, name, value);
      if (hotspot.utilization !== null) {
        const utilization = document.createElement("span");
        utilization.className = "hotspot-util";
        utilization.textContent = `u=${formatUtilization(hotspot.utilization)}`;
        button.append(utilization);
      }
      if (winners?.winners?.[hotspot.objectId]) {
        const step = winners.resultStates.find((candidate) => candidate.id === winners.winners[hotspot.objectId]);
        const governing = document.createElement("span");
        governing.className = "hotspot-step";
        governing.textContent = step?.label ?? winners.winners[hotspot.objectId];
        governing.title = "The result step that produced this element's envelope value";
        button.append(governing);
      }
      if (hotspot.objectId === currentState.activeFindingObjectId && activeIndex >= 0) {
        const position_ = document.createElement("span");
        position_.className = "hotspot-position";
        position_.textContent = `${activeIndex + 1}/${hotspots.length}`;
        button.append(position_);
      }
      // A disposition can hang off a finding, not only off a generated clash. That
      // is the join the whole piping category is missing: nothing can say "this
      // element, this component, this result step, was examined and waived".
      const subject = activeFindingSubject(hotspot);
      const disposition = subject ? dispositionFor(currentState, subject.subjectId) : null;
      if (subject) {
        const record = document.createElement("span");
        record.className = `hotspot-disposition disposition-${disposition?.status ?? "none"}`;
        record.textContent = disposition
          ? reviewStatus(disposition.status)?.label ?? disposition.status
          : "unreviewed";
        button.append(record);
      }
      button.addEventListener("click", () => {
        ctx.setSelectedObjectId(hotspot.objectId);
        ctx.dispatch({ type: "focusFinding", objectId: hotspot.objectId });
        ctx.render();
      });
      ctx.dom.hotspotList.append(button);
    }
    renderRailHotspotsSummary(currentState, hotspots, legend);
  }

  function renderRailHotspotsSummary(currentState, hotspots, legend) {
    const host = ctx.dom.railHotspots;
    if (!host) return;
    host.replaceChildren();
    if (colorChannelOf(currentState) !== "results" || hotspots.length === 0) {
      host.hidden = true;
      return;
    }
    host.hidden = false;
    const head = railGroup("Peak hotspots", hotspotTally(currentState, hotspots));
    if (hotspots.length > 5) {
      const allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.className = "rail-hotspots-all";
      allBtn.textContent = "All →";
      allBtn.title = `Open all ${hotspots.length} hotspots in Tables & issues`;
      allBtn.dataset.focusKey = "rail-hotspots:all";
      allBtn.addEventListener("click", () => ctx.openHotspotsDrawer?.());
      head.append(allBtn);
    }
    host.append(head);
    const list = document.createElement("div");
    list.className = "rail-hotspots-list";
    const system = getUnitSystem(currentState);
    for (const hotspot of hotspots.slice(0, 5)) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "hotspot-row";
      if (hotspot.objectId === currentState.activeFindingObjectId) {
        row.classList.add("hotspot-active");
        row.setAttribute("aria-current", "true");
      }
      row.dataset.focusKey = `rail-hotspot:${hotspot.objectId ?? ""}:${hotspot.elementId ?? ""}`;
      const dot = document.createElement("span");
      dot.className = "hotspot-dot";
      const color = colorForScalarValue(hotspot.value, legend);
      if (color !== null) dot.style.background = hexColor(color);
      const name = document.createElement("span");
      name.className = "hotspot-name";
      name.textContent = hotspot.objectName;
      const value = document.createElement("span");
      value.className = "hotspot-value";
      value.textContent = formatQuantity(hotspot.value, hotspot.unit, system);
      row.append(dot, name, value);
      if (hotspot.utilization !== null) {
        const util = document.createElement("span");
        util.className = "hotspot-util";
        util.textContent = `u=${formatUtilization(hotspot.utilization)}`;
        row.append(util);
      }
      row.addEventListener("click", () => {
        ctx.setSelectedObjectId(hotspot.objectId);
        ctx.dispatch({ type: "focusFinding", objectId: hotspot.objectId });
        ctx.render();
      });
      list.append(row);
    }
    host.append(list);
  }

  // The cut-off is stated on the heading as well as on the control, so folding the
  // filters away never hides what the list is filtered by.
  function hotspotTally(currentState, hotspots) {
    const stored = currentState.resultThreshold;
    if (!(Number(stored) > 0)) {
      return `${hotspots.length}`;
    }
    const unit = getScalarLegend(currentState)?.unit ?? "";
    return `${hotspots.length} above ${formatQuantity(stored, unit, getUnitSystem(currentState))}`;
  }

  function filtersDrawer(currentState) {
    const drawer = document.createElement("details");
    drawer.className = "strip-drawer";
    drawer.dataset.resultFilters = "";
    drawer.open = resultFiltersOpen;
    drawer.addEventListener("toggle", () => {
      resultFiltersOpen = drawer.open;
    });

    const summary = document.createElement("summary");
    summary.append("Filters & vectors");
    const state = document.createElement("span");
    state.className = "drawer-state";
    state.textContent = vectorScaleSummary(currentState);
    if (state.textContent) summary.append(state);
    const hasUtilization = Number(currentState.utilizationThreshold) > 0
      || getHotspots(currentState).some((finding) => finding.utilization !== null);

    // append() stringifies a null child into a literal "null" text node, and both
    // of these controls are absent whenever there is no scalar legend to scale or
    // nothing left above the threshold.
    drawer.append(
      ...[
        summary,
        scaleControls(currentState),
        thresholdControl(),
        hasUtilization ? numericControl("Utilization threshold", currentState.utilizationThreshold ?? "", "0.05", (value) => {
          ctx.dispatch({ type: "setUtilizationThreshold", threshold: value });
          ctx.render();
        }) : null,
        selectFindingsControl(currentState),
        rangeControl(
          `Displacement vector scale ${formatScale(currentState.resultVectorScales?.displacement ?? 1)}x`,
          currentState.resultVectorScales?.displacement ?? 1,
          0,
          20,
          0.5,
          (value) => {
            ctx.dispatch({ type: "setDisplacementVectorScale", scale: value });
            ctx.render();
          },
          "Displacement vector scale"
        ),
        rangeControl(
          // Its own control on purpose: a moment is not a force, and one shared
          // scale let whichever family had the larger numbers hide the other.
          `Moment vector scale ${formatScale(currentState.resultVectorScales?.moment ?? 1)}x`,
          currentState.resultVectorScales?.moment ?? 1,
          0,
          5,
          0.25,
          (value) => {
            ctx.dispatch({ type: "setMomentVectorScale", scale: value });
            ctx.render();
          },
          "Moment vector scale"
        ),
        rangeControl(
          `Reaction vector scale ${formatScale(currentState.resultVectorScales?.reaction ?? 1)}x`,
          currentState.resultVectorScales?.reaction ?? 1,
          0,
          5,
          0.25,
          (value) => {
            ctx.dispatch({ type: "setReactionVectorScale", scale: value });
            ctx.render();
          },
          "Reaction vector scale"
        )
      ].filter(Boolean)
    );
    return drawer;
  }

  function vectorScaleSummary(currentState) {
    const scales = [
      ["Displacement", currentState.resultVectorScales?.displacement ?? 1],
      ["Moment", currentState.resultVectorScales?.moment ?? 1],
      ["Reaction", currentState.resultVectorScales?.reaction ?? 1]
    ];
    return scales.filter(([, scale]) => scale !== 1)
      .map(([label, scale]) => `${label} \u00d7${formatScale(scale)}`).join(" \u00b7 ");
  }

  // The threshold filters the field that is currently colouring the scene, so it
  // is denominated in that field's unit - and typed in whatever the unit chip is
  // showing. The value reaching state is always the stored one: a threshold read
  // in MPa but compared against pascals would silently filter out everything.
  function thresholdControl() {
    const currentState = ctx.getState();
    const legend = getScalarLegend(currentState);
    if (!legend && !(Number(currentState.resultThreshold) > 0)) return null;
    const unit = legend?.unit ?? "";
    const system = getUnitSystem(currentState);
    const suffix = isConvertible(unit) ? ` (${displayUnit(unit, system)})` : unit ? ` (${unit})` : "";
    const stored = currentState.resultThreshold;
    const shown = Number.isFinite(Number(stored)) && stored !== null ? toDisplay(stored, unit, system) : "";
    const step = toDisplay(STORED_THRESHOLD_STEP_PA, unit === "Pa" ? unit : "", system) || 1;
    return numericControl(
      `Stress threshold${suffix}`,
      shown,
      String(step),
      (value) => {
        const typed = String(value).trim();
        ctx.dispatch({ type: "setResultThreshold", threshold: typed === "" ? 0 : toStored(typed, unit, system) });
        ctx.render();
      },
      "Stress threshold"
    );
  }

  // Band count and typed bounds. AutoPIPE's six hard-coded bands are the
  // most-cited complaint in this category, and the reason is not that six is the
  // wrong number: it is that 0.15 and 0.25 got different colours while 0.85 and
  // 0.95 got the same one - resolution spent where nothing happens and taken away
  // from where acceptance limits live. So the count is a control, and the default
  // stays continuous so nobody's existing reading of a bundle changes under them.
  function scaleControls(currentState) {
    const legend = getScalarLegend(currentState);
    if (!legend) {
      return null;
    }
    const group = document.createElement("div");
    group.className = "scale-controls";

    const bands = document.createElement("label");
    bands.className = "scale-band-label";
    bands.textContent = "Bands";
    const select = document.createElement("select");
    select.dataset.focusKey = "legend-bands";
    select.setAttribute("aria-label", "Colour band count");
    for (const count of BAND_COUNT_CHOICES) {
      const option = document.createElement("option");
      option.value = String(count);
      option.textContent = count === 0 ? "continuous" : String(count);
      option.selected = Number(currentState.legendBands ?? 0) === count;
      select.append(option);
    }
    select.addEventListener("change", () => {
      ctx.dispatch({ type: "setLegendBands", bands: Number(select.value) });
      ctx.render();
    });
    bands.append(select);
    group.append(bands);

    const system = getUnitSystem(currentState);
    const unit = legend.unit ?? "";
    const overridden = isRangeOverridden(legend);
    const min = toDisplay(legend.range?.min ?? 0, unit, system);
    const max = toDisplay(legend.range?.max ?? 0, unit, system);

    // Bounds are typed in display units and stored in the field's own, exactly
    // as the threshold is: a max read in MPa and compared against pascals would
    // silently clip the whole field.
    const labels = formatNumberSeries([min, max]);
    for (const [bound, value] of [["min", min], ["max", max]]) {
      const field = document.createElement("label");
      field.className = "scale-bound-label";
      field.textContent = bound === "min" ? "From" : "To";
      const input = document.createElement("input");
      input.type = "number";
      input.step = "any";
      input.value = labels[bound === "min" ? 0 : 1];
      input.title = String(value);
      input.dataset.focusKey = `legend-range-${bound}`;
      input.setAttribute("aria-label", `Legend ${bound}`);
      input.addEventListener("change", () => {
        const next = { min, max, [bound]: Number(input.value) };
        ctx.dispatch({
          type: "setLegendRange",
          range: {
            min: isConvertible(unit) ? toStored(next.min, unit, system) : next.min,
            max: isConvertible(unit) ? toStored(next.max, unit, system) : next.max
          }
        });
        ctx.render();
      });
      field.append(input);
      group.append(field);
    }

    const actions = document.createElement("div");
    actions.className = "scale-actions";
    // "Nice" rounds both ends so the band increments are round too, which is the
    // difference between a legend reading 0/50/100/150 and one reading 0/6.7/13.3.
    const nice = document.createElement("button");
    nice.type = "button";
    nice.className = "bar-button";
    nice.dataset.focusKey = "legend-nice";
    nice.textContent = "Round bounds";
    nice.title = "Snap both ends to round numbers so the band increments are round";
    nice.addEventListener("click", () => {
      const snapped = niceBounds(min, max, Number(currentState.legendBands ?? 0));
      ctx.dispatch({
        type: "setLegendRange",
        range: {
          min: isConvertible(unit) ? toStored(snapped.min, unit, system) : snapped.min,
          max: isConvertible(unit) ? toStored(snapped.max, unit, system) : snapped.max
        }
      });
      ctx.render();
    });
    actions.append(nice);
    if (overridden || Number(currentState.legendBands ?? 0) > 0) {
      const reset = document.createElement("button");
      reset.type = "button";
      reset.className = "bar-button";
      reset.dataset.focusKey = "legend-reset";
      reset.textContent = "Reset";
      reset.title = "Return the ramp to the field's own range, continuously scaled";
      reset.addEventListener("click", () => {
        ctx.dispatch({ type: "resetLegendScale" });
        ctx.render();
      });
      actions.append(reset);
    }
    group.append(actions);
    return group;
  }

  // AutoPIPE turns a result filter into a selection, so the filtered set can then
  // scope a report as well as a list. Without that the threshold and the report
  // are two independent decisions about the same question.
  function selectFindingsControl(currentState) {
    const findings = getFindings(currentState);
    if (findings.length === 0) {
      return null;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bar-button select-findings";
    button.dataset.focusKey = "select-findings";
    button.textContent = `Select ${findings.length} finding${findings.length === 1 ? "" : "s"}`;
    button.title = "Select every finding the current thresholds leave, so the review tables can be scoped to them";
    button.addEventListener("click", () => {
      ctx.setSelectedObjectId(findings[0].objectId);
      ctx.dispatch({ type: "selectObjects", objectIds: findings.map((finding) => finding.objectId) });
      ctx.dispatch({ type: "setActiveFinding", objectId: findings[0].objectId });
      ctx.render();
    });
    return button;
  }

  // What population the number is a maximum over, in the same panel as what the
  // field is. Averaging is the display setting that changes the answer - Nastran's
  // own documentation notes Simcenter and Femap compute a "nodal average" in
  // different orders, so the same model gives different numbers - and neither of
  // those tools puts it in front of the reader.
  function renderAveragingNote(legend) {
    const basis = getAveragingBasis(ctx.getState(), legend);
    ctx.dom.averagingNote.hidden = !basis;
    ctx.dom.averagingNote.textContent = basis ? `Value basis: ${basis}.` : "";
  }

  // The reference stress, stated beside the maximum it moderates. The maximum is
  // a measured point and on its own is not a number anyone can act on, because a
  // linear analysis grows a singularity with every refinement. The percentile is
  // the same population asked a question that survives the mesh.
  function renderReferenceNote() {
    const currentState = ctx.getState();
    ctx.dom.referenceNote.replaceChildren();
    const reference = getReferenceStress(currentState);
    ctx.dom.referenceNote.hidden = !reference;
    if (!reference) return;
    const system = getUnitSystem(currentState);

    const lead = document.createElement("span");
    lead.className = "reference-lead";
    lead.textContent = "Reference stress:";
    const parts = reference.percentiles.map((entry) =>
      `${formatQuantity(entry.value, reference.unit, system)} exceeded in ${formatPercent(entry.fraction)} of wall points`
    );
    const list = document.createElement("span");
    list.className = "reference-values";
    list.textContent = `${parts.join(" · ")}. Peak ${formatQuantity(reference.max, reference.unit, system)} at a single point.`;
    const basis = document.createElement("span");
    basis.className = "reference-basis";
    basis.textContent = reference.truncated
      ? `Based on ${reference.count} of ${reference.declaredCount} sub-points Code_Aster wrote, so the population is incomplete.`
      : "Unlike the peak, this is insensitive to mesh density and notch radius, so it can be compared across runs.";
    ctx.dom.referenceNote.append(lead, list, basis);
  }

  // What the envelope is a maximum of, and where its values came from. Derived
  // arithmetic over solved results, so it says so - and it names the steps, which
  // is the difference between a maximum and an answer a reviewer can act on.
  function renderEnvelopeNote(legend) {
    ctx.dom.envelopeNote.replaceChildren();
    const envelope = legend?.envelope;
    ctx.dom.envelopeNote.hidden = !envelope;
    if (!envelope) return;
    const parts = [];
    if (envelope.sources?.length) {
      parts.push(`Maximum over the result steps of ${envelope.sources.map((source) => source.label).join(", ")}`);
    }
    const text = document.createElement("span");
    if (!envelope.enveloped) {
      // The load case published several steps but only one carried this quantity,
      // so nothing was actually maximised. Saying "envelope" anyway would be a
      // claim the number does not support.
      text.textContent = "Only one result step carried this quantity, so no maximum was taken across steps.";
      ctx.dom.envelopeNote.append(text);
      return;
    }
    if (envelope.resultStateIds?.length) {
      parts.push(`${envelope.resultStateIds.length} result step${envelope.resultStateIds.length === 1 ? "" : "s"} combined`);
    }
    text.textContent = `${parts.join(" · ")}. Derived from the solved results, not a separate solve; the hotspot list names the step that governs each element.`;
    ctx.dom.envelopeNote.append(text);
  }

  // The station diagram: one component, one run, against distance along it.
  //
  // The plot the piping category does not have. Every tool in the benchmark
  // reviews in 3D and in tables, while ANSYS, Abaqus, COMSOL, SALOME and
  // Code_Aster's own POST_RELEVE_T all treat the X-Y diagram as primary. What it
  // answers that a contour cannot: a contour says an element is hot, and an
  // element can be a metre of straight pipe.
  //
  // Opened from the inspector, so the run is whatever the reviewer just clicked
  // and there is no run picker to learn. The component is offered only where both
  // ends of every member carry it, and the value axis always spans zero, because
  // every one of these six components is signed and a diagram without a zero line
  // cannot tell a reversal from a rise.
  function renderRunDiagram() {
    const currentState = ctx.getState();
    const disclosure = ctx.dom.runDiagram;
    if (!disclosure) return;
    const run = runDiagramRun();
    const components = run ? diagramComponentsFor(currentState, run) : [];
    // With no run selected, or a bundle that publishes no end forces, the panel
    // disappears rather than sitting there empty.
    disclosure.hidden = !run || components.length === 0;
    if (disclosure.hidden) return;

    const active = currentState.runDiagramComponent;
    const component = components.find((candidate) => candidate.id === active) ?? components[0];
    const diagram = buildDiagram(currentState, run, component.id);
    ctx.dom.runDiagramSummary.textContent = diagram
      ? `${component.id} along ${run.label}`
      : "Run diagram";

    const body = ctx.dom.runDiagramBody;
    body.replaceChildren();
    if (!diagram) {
      body.append(metaLine("This run publishes no end forces for the selected component."));
      return;
    }

    if (components.length > 1) {
      const picker = document.createElement("div");
      picker.className = "diagram-components";
      picker.setAttribute("role", "group");
      picker.setAttribute("aria-label", "Diagram component");
      for (const candidate of components) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `bar-button${candidate.id === component.id ? " diagram-component-active" : ""}`;
        button.dataset.focusKey = `diagram:${candidate.id}`;
        button.textContent = candidate.id;
        button.title = `${candidate.label} — ${candidate.unit}`;
        button.setAttribute("aria-pressed", String(candidate.id === component.id));
        button.addEventListener("click", () => {
          ctx.dispatch({ type: "setRunDiagramComponent", component: candidate.id });
          ctx.render();
        });
        picker.append(button);
      }
      body.append(picker);
    }

    const chart = document.createElement("div");
    chart.className = "diagram-chart";
    // The SVG is emitted as a string from pure data, so the shape of the diagram
    // is testable without a canvas and the report layer can reuse it.
    chart.innerHTML = diagramSvg(diagram, { width: 720, height: 220 });
    body.append(chart);

    const liveReadout = document.createElement("p");
    liveReadout.className = "diagram-hover-readout";
    liveReadout.textContent = "Hover plot to trace station in 3D · click ordinate to select member";
    body.append(liveReadout);

    const svg = chart.querySelector("svg.station-diagram");
    const cursorLine = svg?.querySelector(".diagram-cursor");
    const system = getUnitSystem(currentState);
    if (svg) {
      const plotLeft = Number(svg.dataset.plotLeft) || 62;
      const plotWidth = Number(svg.dataset.plotWidth) || 646;
      const sMin = Number(svg.dataset.stationMin) || 0;
      const sMax = Number(svg.dataset.stationMax) || 1;
      svg.addEventListener("pointermove", (event) => {
        const rect = svg.getBoundingClientRect();
        if (!(rect.width > 0)) return;
        const svgX = ((event.clientX - rect.left) / rect.width) * 720;
        const frac = Math.max(0, Math.min(1, (svgX - plotLeft) / Math.max(plotWidth, 1)));
        const station = sMin + frac * (sMax - sMin);
        const sample = sampleDiagramAtStation(diagram, station);
        if (!sample) return;
        if (cursorLine) {
          const cx = (plotLeft + frac * plotWidth).toFixed(2);
          cursorLine.setAttribute("x1", cx);
          cursorLine.setAttribute("x2", cx);
          cursorLine.removeAttribute("hidden");
        }
        ctx.setStationMarker?.(sample.point);
        liveReadout.textContent = `s = ${formatQuantity(sample.station, "m", system)} · `
          + `${diagram.component.id} = ${formatQuantity(sample.value, diagram.unit, system)}`
          + (sample.elementId ? ` · ${sample.elementId}` : "");
      });
      svg.addEventListener("pointerleave", () => {
        cursorLine?.setAttribute("hidden", "");
        ctx.setStationMarker?.(null);
        liveReadout.textContent = "Hover plot to trace station in 3D · click ordinate to select member";
      });
      svg.addEventListener("click", (event) => {
        const circle = event.target?.closest?.(".diagram-ordinate");
        const elementId = circle?.dataset?.elementId;
        if (!elementId) return;
        ctx.setSelectedObjectId(elementId);
        ctx.dispatch({ type: "selectObject", objectId: elementId });
        ctx.render();
      });
    }

    const facts = document.createElement("p");
    facts.className = "diagram-facts";
    const peak = diagram.points.reduce((worst, point) => (Math.abs(point.value) > Math.abs(worst.value) ? point : worst));
    facts.textContent =
      `${diagram.points.length} ordinates over ${formatQuantity(diagram.extent.station.max, "m", system)} of run. `
      + `Peak ${formatQuantity(Math.abs(peak.value), diagram.unit, system)} at ${formatQuantity(peak.station, "m", system)}, `
      + `${peak.elementId} ${peak.end}.`;
    // A member with no end forces is a hole in the diagram, and interpolating
    // across it would draw a load path the solve never reported.
    if (diagram.missing > 0) {
      const gap = document.createElement("span");
      gap.className = "diagram-gap";
      gap.textContent = ` ${diagram.missing} member${diagram.missing === 1 ? "" : "s"} carried no end forces and ${diagram.missing === 1 ? "is" : "are"} left as a gap.`;
      facts.append(gap);
    }
    body.append(facts);
  }

  function runDiagramRun() {
    const currentState = ctx.getState();
    const wanted = currentState.runDiagramRunId;
    if (wanted) {
      const found = findRuns(currentState).find((run) => run.id === wanted);
      if (found) return found;
    }
    // Falls back to the run under the current selection, so clicking a member and
    // pressing the shortcut does the obvious thing without a picker.
    const selected = currentState.selectedObjectIds ?? [];
    for (const objectId of selected) {
      const run = runForElement(currentState, objectId);
      if (run) return run;
    }
    return null;
  }

  // Offered only when the selected member belongs to a run, so the action is not
  // on an inspector that cannot answer it.
  function runDiagramAction() {
    const run = selectedRunDiagramRun();
    if (!run) {
      return null;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bar-button";
    button.dataset.focusKey = "run-diagram";
    button.dataset.runDiagramRun = run.id;
    button.textContent = "Plot this run";
    button.title = `Station diagram along ${run.label}`;
    button.addEventListener("click", () => {
      ctx.dispatch({ type: "setRunDiagramRun", runId: run.id });
      openRunDiagram(ctx.dom);
    });
    return button;
  }

  function selectedRunDiagramRun() {
    const currentState = ctx.getState();
    for (const objectId of currentState.selectedObjectIds ?? []) {
      const run = runForElement(currentState, objectId);
      if (run) return run;
    }
    return null;
  }

  // The keyboard route to the same place as the inspector's button: select a
  // member, press d. Re-derives the run from the selection rather than trusting a
  // remembered id, so a shortcut pressed after the selection moved plots the run
  // the reviewer is actually looking at.
  function openSelectedRunDiagram() {
    const run = selectedRunDiagramRun();
    if (!run) return;
    if (ctx.getState().runDiagramRunId !== run.id) {
      ctx.dispatch({ type: "setRunDiagramRun", runId: run.id });
    }
    ctx.render();
    openRunDiagram(ctx.dom);
  }

  // The finding's subject id and address, or null when there is no scalar field to
  // address it against. Both name the result step, the field and the component, so
  // a disposition recorded today still means the same thing after the hotspot list
  // re-sorts or the reviewer switches to the envelope.
  function activeFindingSubject(finding) {
    const currentState = ctx.getState();
    const legend = getScalarLegend(currentState);
    if (!finding || !legend) {
      return null;
    }
    const context = {
      fieldId: legend.fieldId ?? null,
      component: legend.component ?? null,
      resultStateId: currentState.activeResultStateId ?? null,
      loadCase: currentState.activeLoadCase ?? null,
      unit: legend.unit ?? null
    };
    const subjectId = findingSubjectId(finding, context);
    if (!subjectId) {
      return null;
    }
    return { subjectId, address: findingAddress(finding, context) };
  }

  function activeSubjectFinding() {
    const currentState = ctx.getState();
    return getFindings(currentState).find((finding) => finding.objectId === currentState.activeFindingObjectId) ?? null;
  }

  // The inspector gets the disposition controls for a finding exactly as it does for
  // an issue, so a reviewer reaches it from where they already are: the object they
  // just walked to with `n`.
  function appendFindingDispositionAction() {
    const subject = activeFindingSubject(activeSubjectFinding());
    if (!subject) {
      return null;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bar-button";
    button.dataset.focusKey = "finding-disposition";
    button.textContent = "Record a disposition";
    button.title = "Record what you decided about this finding against the element, field and result step";
    button.addEventListener("click", () => {
      ctx.setSelectedFindingSubject(subject);
      ctx.render();
    });
    return button;
  }

  // n and N walk the findings the scalar field is colouring the scene, worst
  // first: select, frame the spot, and fill the inspector. This is the review loop
  // the incumbents have and this viewer did not - AutoPIPE puts the crosshairs on
  // the maximum and steps to the next stressed point with the cursor keys, and
  // CAEPIPE cycles result items on Tab. n rather than Tab, because Tab is focus
  // traversal and a review shortcut in its way costs more than it saves. The
  // position in the walk is reported on the active row, so "7 of 40" tells the
  // reviewer whether they are nearly done.
  function stepFindingBy(direction) {
    const finding = stepFinding(ctx.getState(), direction);
    if (!finding) return;
    ctx.setSelectedObjectId(finding.objectId);
    ctx.dispatch({ type: "focusFinding", objectId: finding.objectId });
    ctx.render();
  }

  return {
    renderResultControls,
    renderReactionTable,
    renderAveragingNote,
    renderReferenceNote,
    renderEnvelopeNote,
    renderRunDiagram,
    runDiagramAction,
    selectedRunDiagramRun,
    openRunDiagram: () => openRunDiagram(ctx.dom),
    openSelectedRunDiagram,
    activeFindingSubject,
    activeSubjectFinding,
    appendFindingDispositionAction,
    stepFindingBy
  };
}
