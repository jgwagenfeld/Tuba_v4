import { getComplianceNotice } from "../coloring.js";
import { getDiscretisationCheck } from "../bodies.js";
import { bundleKey } from "../gallery.js";
import { openReport } from "../reportView.js";
import { getActiveLoadCase, getActiveLoadCaseDefinition } from "../resultReview.js";
import { cockpitStatusViewModel, solverProvenanceLabel } from "../reviewTables.js";
import { saveViewState } from "../controls.js";
import { getReactionConsistency, isBalanced } from "../trustFacts.js";
import { UNIT_SYSTEMS, formatQuantity, getUnitSystem, nextUnitSystem } from "../units.js";
import { formatPercent } from "./uiPrimitives.js";

export function createStatusAndHeaderController(ctx) {
  const { dom } = ctx;
  const savedViews = [];
  // The dock stays put across renders and stage moves; only its toggle, Close and
  // Escape open or shut it, and it shuts itself when nothing is left to show.
  let analysisDockOpen = false;

  function renderHeader() {
    const currentState = ctx.getState();
    const currentBundle = ctx.getBundle();
    const currentBundleUrl = ctx.getBundleUrl();
    // A studio's live build bundle has no review to name it: show the model, not the scene id.
    dom.sceneTitle.textContent = ctx.getSearchManifest()
      ? `${currentBundle?.scene.search?.candidate_id ?? "Search history"} · ${currentState.review?.project_name ?? "Reference geometry"}`
      : (!ctx.studio.project && ctx.getBundleTitles().get(bundleKey(currentBundleUrl)))
      || (currentState.review?.project_name
        ?? String(currentState.sceneId ?? "").replace(/^scene:/, ""));
    // The picker is the visible title when multiple published examples are available.
    dom.sceneTitle.classList.toggle("visually-hidden", !dom.bundlePicker.hidden);
    // Deliberately no units here. This printed the bundle's storage units
    // (m / N / Pa) while every readout on screen follows the unit chip, which
    // defaults to mm / MPa - so the header asserted Pa in the same eyeful as the
    // legend's MPa. The chip is the one place display units are stated.
    // A review without a design standard is the normal case now that code checks
    // are gone; printing the separator regardless left a dangling "· Revision 0".
    dom.sceneMeta.textContent = currentState.review
      ? [currentState.review.model_standard, `Revision ${currentState.review.model_revision}`]
          .filter(Boolean)
          .join(" · ")
      : `${currentState.objects.length} objects | ${currentState.issues.length} issues`;
    dom.reportLink.hidden = !currentState.review;
    if (currentState.review) {
      dom.reportLink.href = `${currentBundleUrl}/index.html`;
      dom.reportLink.onclick = (event) => {
        event.preventDefault();
        void openReport(dom.reportLink.href).catch((error) => ctx.setStatus(error.message, true));
      };
      // The report prints stored SI so it stays byte-comparable with the CSVs and
      // review.json beside it; this viewer converts for display. Said on the way
      // out as well as on arrival, because a reader who has already crossed has
      // no reason to re-read the paragraph that explains the difference.
      dom.reportLink.title =
        "Engineering review tables. Printed in stored SI units (m, Pa, N), not the display units used here.";
      dom.reportLink.setAttribute(
        "aria-label",
        "Report - engineering review tables, printed in stored SI units rather than the display units used here"
      );
    } else {
      dom.reportLink.removeAttribute("href");
      dom.reportLink.onclick = null;
    }
  }

  function renderSavedViews() {
    const currentState = ctx.getState();
    dom.savedViews.replaceChildren();
    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.textContent = "Save Current View";
    saveButton.dataset.focusKey = "saved-view:save";
    saveButton.addEventListener("click", () => {
      const name = `View ${savedViews.length + 1}`;
      savedViews.push(saveViewState(currentState, name));
      ctx.render();
    });
    dom.savedViews.append(saveButton);
    for (const [index, view] of savedViews.entries()) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = view.name;
      button.dataset.focusKey = `saved-view:${index}`;
      button.addEventListener("click", () => {
        ctx.dispatch({ type: "restoreViewState", view });
        ctx.setSelectedObjectId(ctx.getState().selectedObjectIds[0] ?? null);
        ctx.render();
      });
      dom.savedViews.append(button);
    }
  }

  // The one permanent line. Everything on it describes the session rather than a
  // panel, which is why none of it belongs to the rail: the rail is hidden in
  // Build mode and gone entirely in a narrow window, and the unit chip governing
  // every readout on screen went with it.
  function renderStatusStrip() {
    const currentState = ctx.getState();
    dom.statusStrip.hidden = currentState.embed;
    renderStatusChip();
    renderSolverFact();
    renderApplicabilityFact();
    renderDiscretisationCheck();
    renderBalanceCheck();
    ctx.renderMeshPanel();
    // The disclosure is worth opening for the mesh check, the balance or the mesh
    // diagnostics, and for nothing else. All describe how the numbers on screen
    // were produced; none is a verdict, so none joins the permanent line, which
    // is kept for facts about the session rather than diagnostics about the solve.
    dom.analysisSummary.hidden = currentState.embed || (dom.discretisationCheck.hidden && dom.balanceCheck.hidden && dom.meshReview.hidden);
    syncAnalysisDock();
    renderSelectionFact();
    dom.stripUnits.replaceChildren(...(currentState.embed ? [] : [unitSystemChip()]));
  }

  function renderSolverFact() {
    const currentState = ctx.getState();
    const label = solverProvenanceLabel(currentState.review);
    dom.solverFact.hidden = !label;
    dom.solverFact.textContent = label;
    dom.solverFact.title = label ? "Solver, runtime version and load cases behind this review" : "";
  }

  // Whether the stress currently colouring the scene is code stress is the one
  // fact that decides if a number on screen may be used for a pipe. It was
  // rendered only into the viewport legend - 0.72rem, bottom-left, inside a
  // 15rem slab - which made the most consequential sentence in the product the
  // quietest thing on screen, while a folder path in the header rendered at
  // 0.83rem as its peer. It now sits in the status strip beside the verdict, at
  // strip weight, and never inside a disclosure. Deliberately not gated on the
  // Results layer being visible: the caveat is about the number, not the pixels,
  // and hiding it because someone toggled a display body is how a compliance
  // notice becomes a compliance failure.
  function renderApplicabilityFact() {
    const currentState = ctx.getState();
    const notice = getComplianceNotice(currentState);
    dom.applicabilityFact.hidden = !notice;
    if (!notice) return;
    dom.applicabilityFact.textContent = notice;
    dom.applicabilityFact.title =
      /^(OpenModelica|pandapipes)\b/.test(notice)
        ? "Pressure and velocity come from the retained steady fluid evaluation. Structural fields come from Code_Aster."
        : "The selected result has the applicability stated here; a displayed field alone does not establish code compliance.";
    dom.applicabilityFact.setAttribute("role", "note");
  }

  // What is selected, said once for the whole selection. The inspector describes
  // the primary object only, and says nothing at all about the other five when a
  // legend chip or a group header selects a set - so a multi-select was invisible
  // outside the 3D view that drew it.
  function renderSelectionFact() {
    const currentState = ctx.getState();
    const ids = currentState.selectedObjectIds ?? [];
    dom.selectionFact.hidden = ids.length < 2;
    if (ids.length < 2) return;
    const primaryId = ctx.getSelectedObjectId() ?? ids[0];
    const primary = currentState.objects.find((obj) => obj.id === primaryId);
    const name = primary?.name || primaryId;
    dom.selectionFact.textContent = ids.length > 1 ? `${name} · ${ids.length} selected` : name;
    dom.selectionFact.title = `${ids.length} object${ids.length === 1 ? "" : "s"} selected`;
  }

  // One status chip, drawn from one view model. The studio and the published
  // review used to build this DOM in two separate functions with two vocabularies
  // and a copy-pasted badge/alert/clock recipe, so the chip could be styled by one
  // path and not the other. The vocabularies stay different on purpose - a solve
  // lifecycle is not an analysis status - but they are data now, and there is one
  // place that turns them into a chip.
  function renderStatusChip() {
    const currentState = ctx.getState();
    dom.statusChip.replaceChildren();
    const isProject = ctx.studio.project && !currentState.embed;
    ctx.trackSolveClock(Boolean(isProject && (ctx.studio.solving || ctx.studio.preparing)));
    const model = isProject ? projectStatusChipModel() : reviewStatusChipModel();
    if (!model) {
      dom.statusChip.hidden = true;
      return;
    }
    drawStatusChip(model);
  }

  // A published review: what the solver made of the model, and only its
  // exceptions. A clean review is not news; a warning is.
  function reviewStatusChipModel() {
    const currentState = ctx.getState();
    if (!ctx.studio.available && ctx.sourceView.preview && ctx.isBuildMode()) {
      return {
        status: "not_solved",
        alerts: ["Browser geometry preview"],
        ariaLabel: "Geometry preview, not evaluated by Code_Aster",
        onClick: () => void ctx.setMode("review")
      };
    }
    if (currentState.embed || !currentState.review) return null;
    const status = cockpitStatusViewModel(currentState.review);
    const edited = ctx.bundleSourceEdited();
    const analysisStatus = edited ? "stale" : String(status.analysisStatus);
    const alerts = [
      edited ? "Edited model · Code_Aster required" : null,
      status.warningCount > 0
        ? `${status.warningCount} warning${status.warningCount === 1 ? "" : "s"}`
        : null
    ].filter(Boolean);
    return {
      status: analysisStatus,
      alerts,
      clock: null,
      statusTarget: alerts.length > 0 ? "issues" : "colour",
      ariaLabel: `Analysis ${analysisStatus}${alerts.length > 0 ? `, ${alerts.join(", ")}` : ""} - show the review rail`,
      onClick: () => {
        ctx.setRailExpanded(true);
        // setMode owns the stage move. This used to assign the studio's own mode
        // field directly, which for a published bundle sitting in Build set the
        // wrong driver and did nothing at all, while the project chip had always
        // gone through setMode.
        void ctx.setMode("review").then(() => {
          ctx.render();
          // The rail is one column now: bring the section the chip is talking about
          // into view rather than claiming a lens.
          const section = alerts.length > 0 ? dom.issueList : dom.colorBy;
          if (alerts.length > 0) dom.reviewDrawer.open = true;
          else dom.colorBy.closest("details").open = true;
          section?.scrollIntoView?.({ block: "start" });
        });
      }
    };
  }

  // A studio project: where it is in the solve lifecycle. Never shown for a
  // project that cannot solve and is not stale - there is no news in that.
  function projectStatusChipModel() {
    const { studio } = ctx;
    if (!studio.project.solves && !studio.reviewStale) return null;
    const [status, alert] = studio.preparing
      ? ["preparing", "Importing the review"]
      : studio.solving
      ? ["solving", "Code_Aster is running"]
      : !studio.hasReview
        ? ["not_solved", null]
        : studio.reviewStale
          ? ["stale", "Model changed since the last solve"]
          : ["solved", null];
    const busy = studio.solving || studio.preparing;
    return {
      status,
      alerts: alert ? [alert] : [],
      clock: busy ? ctx.solveElapsedLabel() : null,
      statusTarget: null,
      // The clock is deliberately left out of the label: the chip is a button, not
      // a live region, but rebuilding it every second would still leave a screen
      // reader reading a running count if it ever became one.
      ariaLabel: `Review ${status.replaceAll("_", " ")}${alert ? `, ${alert}` : ""} - show the review`,
      onClick: () => void ctx.setMode("review")
    };
  }

  function drawStatusChip(model) {
    dom.statusChip.hidden = false;
    const verdict = document.createElement("span");
    verdict.className = "status-badge";
    verdict.dataset.status = model.status;
    verdict.textContent = model.status.replaceAll("_", " ");
    dom.statusChip.append(verdict);
    for (const label of model.alerts) {
      const alert = document.createElement("span");
      alert.className = "status-chip-alert";
      alert.textContent = label;
      dom.statusChip.append(alert);
    }
    if (model.clock) {
      const clock = document.createElement("span");
      clock.className = "status-chip-clock";
      clock.textContent = model.clock;
      dom.statusChip.append(clock);
    }
    if (model.statusTarget) dom.statusChip.dataset.statusTarget = model.statusTarget;
    else delete dom.statusChip.dataset.statusTarget;
    dom.statusChip.setAttribute("aria-label", model.ariaLabel);
    dom.statusChip.onclick = model.onClick;
  }

  // A geometric fidelity check on the mesh, not a code check: how far the straight
  // chord falls inside the true bend arc, against a stated fraction of the radius.
  //
  // Measurements live in Analysis details; a coarse mesh stays visible in its summary.
  function renderDiscretisationCheck() {
    const currentState = ctx.getState();
    dom.discretisationCheck.replaceChildren();
    const check = getDiscretisationCheck(currentState);
    dom.discretisationCheck.hidden = !check;
    if (!check) return;

    const label = document.createElement("span");
    label.className = "check-label";
    label.textContent = "Mesh";
    const value = document.createElement("span");
    value.className = "check-value";
    // The scene states the check in metres (check.unit); the chip decides how it
    // reads, and the tolerance is a ratio, so it never converts.
    value.textContent = `${check.min_elements_per_bend}/bend · chord ${formatQuantity(check.max_chord_deviation, check.unit, getUnitSystem(currentState))}`;
    const badge = document.createElement("span");
    badge.className = `check-badge ${check.within_tolerance ? "check-ok" : "check-warn"}`;
    // The criterion travels with the verdict: a bare "OK" invites the reader to
    // assume a code check happened.
    badge.textContent = `${check.within_tolerance ? "OK" : "COARSE"} ≤ ${formatPercent(check.tolerance_ratio)} R`;
    dom.discretisationCheck.append(label, value, badge);

    const worst = check.worst_bend;
    if (worst && check.bend_count > 1) {
      const note = document.createElement("span");
      note.className = "check-worst";
      note.textContent = `worst of ${check.bend_count}: ${worst.source_element_id}`;
      dom.discretisationCheck.append(note);
    }
  }

  // Do the reactions balance the loads? Nothing in the piping category can answer
  // this - Femap needs a free-body tool, PrePoMax needs a nodal history request
  // with `Totals = Only` - and the complaint it answers is the one on Eng-Tips:
  // "I can take just about any piping system and code it so that it passes or
  // fails." This is evidence, not a verdict, and it says which terms it summed.
  //
  // The omitted terms are printed, not buried in a tooltip. A small residual
  // explained by "self-weight excluded" is a number an engineer can reason about;
  // the same residual with no explanation is the silent-omission failure this
  // whole review is about.
  function renderBalanceCheck() {
    const currentState = ctx.getState();
    dom.balanceCheck.replaceChildren();
    const balance = currentBalance();
    dom.balanceCheck.hidden = !balance;
    renderAnalysisSummary();
    if (!balance) return;
    const system = getUnitSystem(currentState);

    const label = document.createElement("span");
    label.className = "check-label";
    label.textContent = "Balance";

    const forceBalanced = isBalanced(balance.forceResidualRatio, balance.tolerance);
    const momentBalanced = isBalanced(balance.momentResidualRatio, balance.tolerance);
    const balanced = balance.complete && forceBalanced && momentBalanced;
    const value = document.createElement("span");
    value.className = "check-value";
    value.textContent = [
      `Σ reaction ${formatQuantity(balance.reactionForce[2], "N", system)} Z`,
      `residual ${formatQuantity(balance.forceResidual, "N", system)}`
    ].join(" · ");

    const badge = document.createElement("span");
    badge.className = `check-badge ${balance.complete ? (balanced ? "check-ok" : "check-warn") : ""}`;
    // The verdict states what was compared, because a number that reads "balanced"
    // against three of the five load terms is not a balance.
    badge.textContent = !balance.complete
      ? "partial sums"
      : balanced
      ? "closes over the terms present"
      : `residual ${formatPercent(Math.max(balance.forceResidualRatio ?? 0, balance.momentResidualRatio ?? 0))} of summed terms`;

    const terms = document.createElement("span");
    terms.className = "check-worst";
    terms.textContent = balance.complete
      ? `summed: ${balance.included.join(", ")}`
      : `summed: ${balance.included.join(", ")} · not summed: ${balance.omitted.join(", ")}`;

    dom.balanceCheck.append(label, value, badge, terms);
    dom.balanceCheck.title =
      "Global equilibrium over the load terms this bundle carries. Code_Aster assembles "
      + "self-weight, pressure and line loads internally, so those are named as excluded "
      + "rather than silently dropped. This is a consistency check on the solve, not a code check.";
  }

  function currentBalance() {
    return getReactionConsistency(ctx.getState(), activeReactionOverlays());
  }

  function activeReactionOverlays() {
    const currentState = ctx.getState();
    const activeResultStateId = currentState.activeResultStateId ?? null;
    const loadCase = getActiveLoadCase(currentState);
    const pick = (resultType) =>
      (currentState.overlays ?? []).find((overlay) => {
        const data = overlay.data ?? {};
        if (data.result_type !== resultType) return false;
        if (activeResultStateId && data.result_state_id && data.result_state_id !== activeResultStateId) return false;
        if (loadCase && data.load_case && data.load_case !== loadCase) return false;
        return true;
      })?.data ?? null;
    return {
      reactionForce: pick("reaction_force")?.values ?? null,
      reactionMoment: pick("reaction_moment")?.values ?? null,
      loadCase,
      loadCaseDefinition: getActiveLoadCaseDefinition(currentState)
    };
  }

  function syncAnalysisDock() {
    dom.analysisDetails.hidden = !analysisDockOpen || dom.analysisSummary.hidden;
    dom.analysisSummary.setAttribute("aria-expanded", String(!dom.analysisDetails.hidden));
  }

  function setAnalysisDock(open) {
    const hadFocus = dom.analysisDetails.contains(document.activeElement);
    analysisDockOpen = open;
    if (open && dom.reviewDrawer?.open) {
      dom.reviewDrawer.open = false;
    }
    syncAnalysisDock();
    if (hadFocus) dom.analysisSummary.focus();
  }

  // The disclosure summary names whichever diagnostic the reviewer most needs to
  // open. Out of tolerance wins over the mesh check because a balance that does
  // not close is a question about the solve, whereas mesh detail is a question
  // about the answer.
  function renderAnalysisSummary() {
    const currentState = ctx.getState();
    const check = getDiscretisationCheck(currentState);
    const balance = currentBalance();
    const forceBalanced = isBalanced(balance?.forceResidualRatio, balance?.tolerance ?? 0);
    const momentBalanced = isBalanced(balance?.momentResidualRatio, balance?.tolerance ?? 0);
    if (balance?.complete && !(forceBalanced && momentBalanced)) {
      dom.analysisSummary.textContent = "Mesh & balance · warning";
      dom.analysisSummary.classList.add("mesh-warning");
      return;
    }
    dom.analysisSummary.textContent = check && !check.within_tolerance ? "Mesh detail · warning"
      : balance && !balance.complete ? "Mesh & balance · partial" : "Mesh detail";
    dom.analysisSummary.classList.toggle("mesh-warning", Boolean(check && !check.within_tolerance));
  }

  // One chip for the whole readout. Stored values never move; this only changes
  // how they are stated, and every quantity on screen follows it together so the
  // legend, the hotspots and the threshold can never disagree.
  function unitSystemChip() {
    const currentState = ctx.getState();
    const active = UNIT_SYSTEMS.find((system) => system.id === getUnitSystem(currentState));
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bar-button bar-units strip-units";
    button.dataset.unitSystem = active.id;
    button.dataset.focusKey = "unit-system";
    button.textContent = active.label;
    button.title = `${active.title} — click to switch`;
    button.setAttribute("aria-label", `Display units: ${active.title}`);
    button.addEventListener("click", () => {
      ctx.dispatch({
        type: "setUnitSystem",
        unitSystem: nextUnitSystem(currentState)
      });
      ctx.render();
    });
    return button;
  }

  function bindEvents() {
    dom.analysisSummary.addEventListener("click", () => setAnalysisDock(!analysisDockOpen));
    dom.analysisClose.addEventListener("click", () => setAnalysisDock(false));
    dom.reviewDrawer?.addEventListener("toggle", () => {
      if (dom.reviewDrawer.open && analysisDockOpen) setAnalysisDock(false);
    });
    for (const element of [dom.analysisDetails, dom.analysisSummary]) {
      element.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !analysisDockOpen) return;
        event.stopPropagation();
        setAnalysisDock(false);
      });
    }
  }

  return {
    bindEvents,
    renderHeader,
    renderSavedViews,
    renderStatusStrip,
    renderStatusChip,
    closeAnalysisDockIfOpen: () => { if (analysisDockOpen) setAnalysisDock(false); }
  };
}
