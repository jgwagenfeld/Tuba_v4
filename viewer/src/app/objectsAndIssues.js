import {
  buildObjectTree,
  issueParticipants,
  issueSeverityMetres,
  rankObjectMatches,
  triageIssues
} from "../controls.js";
import { dispositionFor, reviewStatus } from "../reviewRecord.js";
import { relatedSelectionIds } from "../reviewSelection.js";
import { cockpitStatusViewModel } from "../reviewTables.js";
import { formatQuantity, getUnitSystem } from "../units.js";
import {
  appendHighlighted,
  metaLine,
  plainSelect,
  propertyRow,
  refLabel,
  renderReviewRecordExport
} from "./uiPrimitives.js";

// Object navigation remains beside the result and display controls.
const FIND_SCOPES = [
  { id: "engineering", label: "Engineering" },
  { id: "body", label: "Body" },
  { id: "kind", label: "Kind" },
  { id: "material", label: "Material" },
  { id: "route", label: "Route" },
  { id: "group", label: "Group" },
  { id: "source", label: "Source" }
];

const BODY_GROUP_LABELS = {
  geometry: "Geometry",
  analysis_mesh: "FE mesh",
  subpoints: "Sub-points",
  deformed: "Deformed mesh",
  other: "Other (not a body)"
};

// A 34-isometric model has 300+ objects, and as a flat run of buttons the list
// was 300+ tab stops - so reaching a pipe by keyboard cost more than reaching it
// with the mouse, which is exactly backwards. Roving tabindex makes the list one
// stop with arrow-key movement inside it, which is what a listbox does. The
// list carries no role of its own because the rows are real buttons carrying
// aria-pressed: a listbox would replace those with options and cost the press
// semantics, so the arrow handling is the affordance and the buttons stay
// buttons.
// The rows the object list navigates: authored objects and the group headers
// that select them. Declared before the roving-tabindex pass that uses it.
const LIST_ROWS = "button[data-object-id], .group-header";

// One group of issues: a header that says how many and what the worst overlap
// is, the rows for the worst of them, and a disclosure holding the rest. The
// count is in the summary because the count is the finding - "197 clashes across
// 34 isometries" is the answer, and the 197 rows were never going to be read.
const ISSUE_ROW_LIMIT = 25;

export function createObjectsAndIssuesController(ctx) {
  let findGroupBy = "engineering";
  let issueFilters = { operatingOnly: false };

  // The drawer's summary names both counters this surface carries, because they
  // count different things and either one alone read as a contradiction. The
  // status chip in the same window counts review diagnostics ("2 warnings");
  // the scene brings its own issues ("3 clashes"). Showing only the latter made
  // a warning-free review of a clashing model announce "0 issues" next to a chip
  // that said otherwise. Both are named; whichever is empty stays out of the way.
  function reviewTallyLabel() {
    const currentState = ctx.getState();
    const warnings = currentState.review
      ? cockpitStatusViewModel(currentState.review).warningCount
      : 0;
    const issues = (currentState.issues ?? []).length;
    const parts = [
      warnings > 0 ? `${warnings} warning${warnings === 1 ? "" : "s"}` : null,
      issues > 0 ? `${issues} issue${issues === 1 ? "" : "s"}` : null
    ].filter(Boolean);
    return parts.join("  ·  ");
  }

  function renderDiagnostics() {
    const currentState = ctx.getState();
    ctx.dom.diagnosticList.replaceChildren();
    ctx.dom.diagnosticList.className = "diagnostics-workflow";
    const reviewDiagnostics = currentState.review?.tables?.diagnostics?.rows ?? currentState.review?.diagnostics ?? [];
    const allSceneDiagnostics = currentState.diagnostics ?? [];
    const previewDiagnostics = allSceneDiagnostics.filter(isLoadOrPreviewDiagnostic);
    const sceneDiagnostics = allSceneDiagnostics.filter((diagnostic) => !isLoadOrPreviewDiagnostic(diagnostic));
    const loadDiagnostics = [...(currentState.reviewDiagnostics ?? []), ...previewDiagnostics];
    const provenance = (currentState.review?.provenance ?? []).map((record) => ({
      severity: "info",
      code: `PROVENANCE_${String(record.kind ?? "record").toUpperCase()}`,
      source: record.solver_name ?? record.kind ?? "review package",
      target: record.id ?? record.load_case ?? "review",
      message: `${record.load_case ? `Load case ${record.load_case}; ` : ""}${Object.keys(record.files ?? {}).length} linked artifact(s).`
    }));
    const issues = (currentState.issues ?? []).map((issue) => ({
      severity: issue.severity ?? "warning",
      code: issue.id ?? "SCENE_ISSUE",
      source: "scene issue",
      target: (issue.entity_ref ?? issue.load_case ?? (issue.object_ids ?? []).join(", ")) || "scene",
      message: issue.title ?? issue.message ?? "Scene issue without detail."
    }));

    renderDiagnosticGroup("Review diagnostics", reviewDiagnostics);
    renderDiagnosticGroup("Review provenance", provenance);
    renderDiagnosticGroup("Scene diagnostics", sceneDiagnostics);
    renderDiagnosticGroup("Scene issues", issues);
    renderDiagnosticGroup("Load and preview diagnostics", loadDiagnostics);
    // The evidence dock used to decide this; the list now lives in the Issues
    // task and shows itself whenever it has something to say.
    const nothingToShow = ctx.dom.diagnosticList.childElementCount === 0;
    ctx.dom.diagnosticList.hidden = nothingToShow;
    // And the disclosure around it. An empty <details> is not a quiet absence -
    // it is an invitation to click and find nothing there.
    const disclosure = ctx.dom.diagnosticList.closest("details");
    if (disclosure) disclosure.hidden = nothingToShow;
  }

  function isLoadOrPreviewDiagnostic(diagnostic) {
    const code = String(diagnostic?.code ?? "").toLowerCase();
    return code.startsWith("viewer.review.") || code.includes("preview");
  }

  function renderDiagnosticGroup(title, diagnostics) {
    // Empty groups are not drawn at all. They used to render a heading and a
    // "None reported." line, and because a <section> was appended even when the
    // group was empty the auto-hide in renderDiagnostics could never fire - so
    // the disclosure always opened on five headings and five "None reported."
    // lines, which reads as five problems rather than as none.
    if (diagnostics.length === 0) return;

    const section = document.createElement("section");
    section.className = "diagnostic-group";
    const heading = document.createElement("h2");
    heading.textContent = `${title} (${diagnostics.length})`;
    section.append(heading);

    for (const diagnostic of diagnostics) {
      const item = document.createElement("article");
      item.className = "diagnostic-item";
      const badge = document.createElement("span");
      badge.className = "severity-badge";
      badge.dataset.severity = String(diagnostic.severity ?? "info").toLowerCase();
      badge.textContent = String(diagnostic.severity ?? "info").toUpperCase();
      const message = document.createElement("p");
      message.textContent = diagnostic.message ?? "No detail supplied.";
      const trace = document.createElement("dl");
      appendTraceField(trace, "Source", diagnostic.source ?? "Not supplied");
      appendTraceField(trace, "Code", diagnostic.code ?? "diagnostic");
      appendTraceField(trace, "Target", diagnostic.target ?? "Not supplied");
      item.append(badge, message, trace);
      section.append(item);
    }
    ctx.dom.diagnosticList.append(section);
  }

  function appendTraceField(parent, labelText, valueText) {
    const term = document.createElement("dt");
    term.textContent = labelText;
    const value = document.createElement("dd");
    value.textContent = String(valueText);
    parent.append(term, value);
  }

  function openFind() {
    if (ctx.isBuildMode()) ctx.dom.displayPalette.open = true;
    else ctx.setRailExpanded(true);
    ctx.dom.objectsSection.open = true;
    ctx.render();
  }

  function closeFind() {
    ctx.dom.searchInput.blur();
  }

  function renderFindPane() {
    ctx.dom.findDismiss.hidden = ctx.getSearch().trim() === "";

    const grouping = plainSelect(findGroupBy, FIND_SCOPES, (value) => {
      findGroupBy = value;
      ctx.render();
    });
    grouping.dataset.focusKey = "scope:grouping";
    ctx.dom.findScope.replaceChildren(propertyRow("Group by", grouping));
    renderObjects();
  }

  function renderObjects() {
    const currentState = ctx.getState();
    const currentSearch = ctx.getSearch();
    ctx.dom.objectList.replaceChildren();
    const matches = rankObjectMatches(currentState, currentSearch);
    const byId = new Map(matches.map((match) => [match.object.id, match]));
    const visible = new Set(currentState.visibleObjectIds ?? []);
    const selectedIds = new Set(relatedSelectionIds(currentState, currentState.selectedObjectIds ?? []));
    const tree = buildObjectTree(currentState, { groupBy: findGroupBy });

    let shown = 0;
    let hidden = 0;
    for (const group of tree.children) {
      const members = group.objectIds.filter((id) => byId.has(id));
      if (members.length === 0) continue;
      const drawn = members.filter((id) => visible.has(id));
      const notDrawn = members.filter((id) => !visible.has(id));
      shown += drawn.length;
      hidden += notDrawn.length;

      if (findGroupBy === "engineering") {
        if (group.id === "engineering:analysis") {
          // Solver-generated objects that map to no authored element. They were
          // listed as a flat run of peer rows with their authored siblings, which
          // meant a 34-isometric model opened on 300+ rows of generated ids and the
          // engineering objects came last - the screen-reader order was the inverse
          // of the task order. They are still reachable, and still searchable; they
          // are simply not peers of things an engineer drew.
          ctx.dom.objectList.append(groupHeader({ ...group, objectIds: members }, members.length, selectedIds));
          const details = document.createElement("details");
          details.className = "representation-list generated-list";
          details.open = Boolean(currentSearch.trim());
          const summary = document.createElement("summary");
          summary.textContent = `${members.length} solver-generated object${members.length === 1 ? "" : "s"}`;
          details.append(summary);
          for (const id of members) details.append(objectRow(byId.get(id), visible.has(id), selectedIds));
          ctx.dom.objectList.append(details);
        } else {
          const parent = members.find((id) => group.id === `engineering:${id}`);
          const primary = parent ?? drawn[0] ?? members[0];
          ctx.dom.objectList.append(objectRow(byId.get(primary), visible.has(primary), selectedIds));
          const derived = members.filter((id) => id !== primary);
          if (derived.length) {
            const details = document.createElement("details");
            details.className = "representation-list";
            // A matching authored pipe is already the answer. Expand its solver
            // representations only when the query specifically found those.
            details.open = Boolean(currentSearch.trim()) && !parent;
            const summary = document.createElement("summary");
            summary.textContent = `${derived.length} representation${derived.length === 1 ? "" : "s"}`;
            details.append(summary);
            for (const id of derived) details.append(objectRow(byId.get(id), visible.has(id), selectedIds));
            ctx.dom.objectList.append(details);
          }
        }
      } else {
        ctx.dom.objectList.append(groupHeader({ ...group, objectIds: members }, members.length, selectedIds));
        for (const id of drawn) ctx.dom.objectList.append(objectRow(byId.get(id), true, selectedIds));
      }
      // Never silently dropped. The old list skipped anything not currently drawn,
      // so searching for something in a body you had switched off returned an
      // empty pane with no explanation.
      if (findGroupBy !== "engineering" && notDrawn.length > 0) {
        ctx.dom.objectList.append(hiddenReveal(notDrawn, byId));
      }
    }

    if (shown === 0 && hidden === 0) {
      ctx.dom.objectList.append(metaLine(currentSearch.trim() ? "No object matches that." : "This scene has no objects."));
    }
    applyRovingTabindex();
    ctx.renderRailUtility(shown, hidden);
  }

  // Is this row something a reader can actually reach?
  //
  // Not `offsetParent` or `getClientRects()`. A button inside a collapsed
  // <details> - which is where every solver-generated object now lives - still
  // reports an offsetParent and a client rect in Chromium, so the obvious
  // visibility test passes 201 unfocusable rows. Arrow keys then step onto one,
  // `focus()` does nothing without throwing, and the list looks like it is
  // swallowing every key. A row is reachable when every <details> above it is
  // open; that is the whole test.
  function rowIsReachable(row) {
    for (let node = row; node && node !== ctx.dom.objectList; node = node.parentElement) {
      if (node.tagName === "DETAILS" && !node.open) return false;
    }
    return true;
  }

  function navigableRows() {
    return [...ctx.dom.objectList.querySelectorAll(LIST_ROWS)].filter(rowIsReachable);
  }

  function applyRovingTabindex() {
    // Every row, not `button[tabindex]`. Nothing set that attribute, so the
    // previous selector matched zero elements and this was a no-op on every
    // render: 0 of 211 rows, and 0 of 2149 on the hydrogen plant, carried a
    // tabindex, so the list was as many tab stops as it has rows.
    //
    // Only reachable rows are roved. The single tab stop has to be a row a reader
    // can land on; if the first row in the DOM is inside a collapsed disclosure,
    // tabbing into the list would arrive somewhere that cannot be shown.
    const rows = navigableRows();
    const current = document.activeElement;
    const inList = current instanceof HTMLElement && ctx.dom.objectList.contains(current);
    const first = rows[0] ?? null;
    for (const row of rows) row.tabIndex = -1;
    if (first) first.tabIndex = 0;
    if (!inList) return;
    // Coming back from elsewhere keeps the last row the reader was on, rather than
    // throwing them to the top of a 300-row list.
    const remembered = ctx.dom.objectList.querySelector(`[data-object-id="${CSS.escape(current?.dataset?.objectId ?? "")}"]`);
    if (remembered instanceof HTMLElement && rowIsReachable(remembered)) {
      first.tabIndex = -1;
      remembered.tabIndex = 0;
    }
  }

  // Arrow keys move within the list; Home and End go to its ends. Anything else
  // falls through, so typing in the search box above and Tab out of the list both
  // behave as they always did.
  function onObjectListKeydown(event) {
    if (event.defaultPrevented) return;
    // A keydown from a row bubbles with target = the row and currentTarget = the
    // list, so a guard demanding the two be identical can never be satisfied. Any
    // key pressed anywhere inside the list is the list's to answer; the key test
    // below is what decides whether we act.
    if (!(event.target instanceof HTMLElement)) return;
    if (!event.target.closest(LIST_ROWS)) return;
    const rows = navigableRows();
    if (rows.length === 0) return;
    const index = rows.indexOf(event.target.closest(LIST_ROWS));
    const forward = event.key === "ArrowDown";
    const backward = event.key === "ArrowUp";
    const jump = {
      Home: 0,
      End: rows.length - 1
    }[event.key];
    if (!forward && !backward && jump === undefined) return;
    event.preventDefault();
    const next = jump !== undefined
      ? jump
      : index < 0
        ? 0
        : Math.min(rows.length - 1, Math.max(0, index + (forward ? 1 : -1)));
    for (const row of rows) row.tabIndex = -1;
    rows[next].tabIndex = 0;
    rows[next].focus();
  }

  function groupHeader(group, count, selected) {
    const header = document.createElement("button");
    header.type = "button";
    header.className = "group-header";
    header.dataset.groupId = group.id;
    header.dataset.focusKey = `group:${group.id}`;
    const label = document.createElement("span");
    label.textContent = findGroupBy === "body" ? BODY_GROUP_LABELS[group.label] ?? group.label : group.label;
    const tally = document.createElement("span");
    tally.className = "group-count";
    tally.textContent = String(count);
    header.append(label, tally);
    header.title = "Select every matching object in this group";
    header.setAttribute("aria-pressed", String(group.objectIds.every((id) => selected.has(id))));
    header.addEventListener("click", () => {
      ctx.dispatch({ type: "selectObjects", objectIds: group.objectIds });
      ctx.setSelectedObjectId(ctx.getState().selectedObjectIds[0] ?? ctx.getSelectedObjectId());
      ctx.render();
    });
    return header;
  }

  function objectRow(match, drawn, selectedIds) {
    const object = match.object;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "object-row";
    button.dataset.objectId = object.id;
    button.title = object.id;
    button.dataset.focusKey = `object:${object.id}`;
    // Two spans concatenate into "Smoke pipepipe - element:..." with no separator
    // in the accessible name, so state it explicitly.
    button.setAttribute("aria-label", `${object.name || object.id} - ${object.kind}`);
    const selected = selectedIds.has(object.id);
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
    if (!drawn) button.classList.add("not-drawn");

    // Which pipe is this - the whole job of this panel - is the entity ref, and it
    // used to be the tail of the second line, ellipsised away first. The ref now
    // leads its own line and the kind trails it, because `element:pipe_str_28` is
    // what goes in a bug report and `deformed_centerline` is only a label.
    const ref = refLabel(object.entity_ref);
    const name = document.createElement("span");
    name.className = "object-name";
    appendHighlighted(name, object.name || object.id, match);
    const meta = document.createElement("span");
    meta.className = "object-meta";
    if (ref) {
      const refSpan = document.createElement("span");
      refSpan.className = "object-ref";
      refSpan.textContent = ref;
      meta.append(refSpan);
    }
    if (object.kind) {
      const kind = document.createElement("span");
      kind.className = "object-kind";
      kind.textContent = object.kind;
      meta.append(kind);
    }
    button.append(name, meta);

    // Say which field the hit landed in whenever it was not one the row shows,
    // so a result never looks arbitrary.
    if (match.field && !["name", "id"].includes(match.field)) {
      const chip = document.createElement("span");
      chip.className = "match-chip";
      chip.textContent = `matched ${match.field}`;
      button.append(chip);
    }
    button.addEventListener("click", (event) => {
      ctx.setSelectedObjectId(object.id);
      ctx.dispatch({ type: "selectObject", objectId: object.id, additive: event.shiftKey });
      ctx.render();
    });
    return button;
  }

  function hiddenReveal(objectIds, _byId) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "hidden-reveal";
    row.dataset.hiddenReveal = String(objectIds.length);
    row.textContent = `${objectIds.length} more hidden — show`;
    row.title = "These match but belong to a body that is switched off";
    row.addEventListener("click", () => {
      const currentState = ctx.getState();
      const layerIds = new Set();
      for (const id of objectIds) {
        for (const layerId of currentState.objectLayerIds?.[id] ?? []) layerIds.add(layerId);
      }
      for (const layerId of layerIds) ctx.dispatch({ type: "setLayerVisibility", layerId, visible: true });
      ctx.render();
    });
    return row;
  }

  // One issue row with one focus behaviour. The review rail and the build pane
  // each used to build their own button and had both copy-pasted the click
  // handler, so anything about "what selecting an issue does" had to be changed
  // twice and drifted. Severity wording and the title fallback live here too,
  // which is why the two lists can no longer spell them differently.
  function issueRow(issue, { focusKey = null } = {}) {
    const currentState = ctx.getState();
    const button = document.createElement("button");
    button.type = "button";
    button.className = issue.id === currentState.activeIssueId ? "selected" : "";
    if (focusKey) button.dataset.focusKey = focusKey;
    // Severity, then how bad, then what. The old row was "ERROR - element:X clashes
    // with element:Y" at 0.72rem, so 197 clashes were 197 identical lines with the
    // one number the solver had computed - the overlap - nowhere in them.
    const severity = document.createElement("span");
    severity.className = `issue-severity issue-severity-${issue.severity ?? "warning"}`;
    severity.textContent = String(issue.severity ?? "warning").toUpperCase();
    const title = document.createElement("span");
    title.className = "issue-title";
    title.textContent = issue.title ?? issue.id;
    button.append(severity, title);
    const metres = issueSeverityMetres(currentState, issue);
    if (metres > 0) {
      const magnitude = document.createElement("span");
      magnitude.className = "issue-magnitude";
      magnitude.textContent = `${formatQuantity(metres, "m", getUnitSystem(currentState))} overlap`;
      magnitude.title = "Overlap depth - the list is ordered worst first";
      button.append(magnitude);
    }
    // The disposition rides on the row, so a reviewer can see what has already been
    // decided without clicking into each issue. An untriaged issue and one someone
    // waived look the same in a list of forty, and that is the whole failure this
    // closes.
    const disposition = dispositionFor(currentState, issue.id);
    if (disposition) {
      const chip = document.createElement("span");
      chip.className = `issue-disposition-chip disposition-${disposition.status}`;
      chip.textContent = reviewStatus(disposition.status)?.label ?? disposition.status;
      chip.title = disposition.author
        ? `${disposition.status} by ${disposition.author}${disposition.at ? ` on ${disposition.at.slice(0, 10)}` : ""}`
        : disposition.status;
      button.append(chip);
    }
    button.addEventListener("click", () => {
      ctx.dispatch({ type: "focusIssue", issueId: issue.id });
      const nextState = ctx.getState();
      const marker = nextState.selectedObjectIds
        .map((objectId) => nextState.objects.find((obj) => obj.id === objectId))
        .find((obj) => obj?.kind === "clash_marker");
      ctx.setSelectedObjectId(marker?.id ?? nextState.selectedObjectIds[0] ?? null);
      ctx.render();
    });
    return button;
  }

  // `row` builds one row, so each list keeps its own focus-key namespace: the
  // review rail's rows and Build's rows are separate panels and both can be live.
  // `target` is the list being filled - the two differ, and Build's list lives in
  // the code pane.
  function appendIssueGroup(group, row, target = ctx.dom.issueList) {
    const currentState = ctx.getState();
    const header = document.createElement("div");
    header.className = "issue-group-head";
    const label = document.createElement("span");
    label.className = `issue-severity issue-severity-${group.severity}`;
    label.textContent = group.severity.toUpperCase();
    const caseText = document.createElement("span");
    caseText.className = "issue-group-case";
    caseText.textContent = group.loadCase === "no_load_case" ? "no load case" : `case ${group.loadCase}`;
    const tally = document.createElement("span");
    tally.className = "issue-group-count";
    const worst = group.issues[0] ? issueSeverityMetres(currentState, group.issues[0]) : 0;
    tally.textContent = worst > 0
      ? `${group.total} · worst ${formatQuantity(worst, "m", getUnitSystem(currentState))}`
      : `${group.total}`;
    tally.title = "Issues in this group, and the deepest overlap among them";
    header.append(label, caseText, tally);

    // The participant that repeats across the group is the one fact that turns 197
    // rows into a finding: one cable tray, one clearance envelope, one support.
    const repeat = mostRepeatedParticipant(group.issues);
    if (repeat) {
      const culprit = document.createElement("p");
      culprit.className = "issue-group-culprit";
      culprit.textContent = `${group.total} involving ${repeat}`;
      header.append(culprit);
    }
    target.append(header);

    const shown = group.issues.slice(0, ISSUE_ROW_LIMIT);
    for (const issue of shown) {
      target.append(row(issue));
    }
    if (group.issues.length > shown.length) {
      const rest = document.createElement("details");
      rest.className = "issue-overflow";
      const summary = document.createElement("summary");
      summary.textContent = `${group.issues.length - shown.length} more, less severe`;
      rest.append(summary);
      for (const issue of group.issues.slice(ISSUE_ROW_LIMIT)) {
        rest.append(row(issue));
      }
      target.append(rest);
    }
  }

  function mostRepeatedParticipant(issues) {
    const currentState = ctx.getState();
    const counts = new Map();
    for (const issue of issues) {
      for (const participant of issueParticipants(currentState, issue)) {
        counts.set(participant, (counts.get(participant) ?? 0) + 1);
      }
    }
    let best = null;
    let bestCount = 0;
    for (const [participant, count] of counts) {
      if (count > bestCount) {
        best = participant;
        bestCount = count;
      }
    }
    // Only worth saying when it is actually most of the group, or every group of
    // two would claim its single participant as the culprit.
    return bestCount >= 3 && bestCount >= issues.length * 0.5 ? best : null;
  }

  function renderIssues() {
    const currentState = ctx.getState();
    ctx.dom.issueList.replaceChildren();
    const filterLabel = document.createElement("label");
    const filterInput = document.createElement("input");
    filterInput.type = "checkbox";
    filterInput.checked = issueFilters.operatingOnly;
    filterInput.dataset.focusKey = "issue-filter";
    filterInput.addEventListener("change", () => {
      issueFilters = { ...issueFilters, operatingOnly: filterInput.checked };
      renderIssues();
    });
    filterLabel.append(filterInput, " Operating-only");
    ctx.dom.issueList.append(filterLabel);

    const groups = triageIssues(currentState, issueFilters);
    if (groups.length === 0) {
      const empty = document.createElement("div");
      empty.className = "meta";
      empty.textContent = "No issues.";
      ctx.dom.issueList.append(empty);
      // The record's doorway is this panel, so it has to appear even when the
      // review has no generated issues at all - which is exactly the case for a
      // review whose only findings are results someone disposed of.
      ctx.dom.issueList.append(renderReviewRecordExport(currentState));
      return;
    }
    // The focus key is what puts the keyboard back where it was after the
    // re-render this list triggers on every click, so it is set where the row is
    // built rather than passed around as a prefix.
    for (const group of groups) {
      appendIssueGroup(group, (issue) => issueRow(issue, { focusKey: `issue:${issue.id}` }));
    }
    ctx.dom.issueList.append(renderReviewRecordExport(currentState));
  }

  function renderBuildIssues() {
    // Build mode hides the rail, so the live model's own issues would have no
    // list UI at all. They surface here, in the code pane: one row per issue,
    // each focusing the 3D camera exactly like its review-rail twin. Review
    // bundles keep their rail list; each mode shows its own bundle's issues.
    const currentState = ctx.getState();
    ctx.dom.buildIssues.replaceChildren();
    const issues = ctx.isBuildMode() ? (currentState.issues ?? []) : [];
    ctx.dom.buildIssues.hidden = issues.length === 0;
    if (issues.length === 0) return;
    // Worst first, rolled up per load case, with the count kept in the summary.
    // This list used to be 197 identical rows in a 516px column, which is the
    // moment in the product where the reader most needs to be told where to look.
    const groups = triageIssues(currentState, {});
    const total = issues.length;
    const heading = document.createElement("h2");
    const worst = issues.reduce(
      (deepest, issue) => Math.max(deepest, issueSeverityMetres(currentState, issue)),
      0
    );
    heading.textContent = worst > 0
      ? `Model issues (${total} · deepest ${formatQuantity(worst, "m", getUnitSystem(currentState))})`
      : `Model issues (${total})`;
    ctx.dom.buildIssues.append(heading);
    for (const group of groups) {
      appendIssueGroup(
        group,
        (issue) => issueRow(issue, { focusKey: `build-issue:${issue.id}` }),
        ctx.dom.buildIssues
      );
    }
  }

  // [ and ] walk the issue list without a pointer, which is the only way to reach
  // the warning a 1-warning review is reporting from the keyboard.
  function stepIssue(direction) {
    const rows = [...ctx.dom.issueList.querySelectorAll("button")];
    if (rows.length === 0) return;
    const index = rows.findIndex((row) => row === document.activeElement);
    rows[(index + direction + rows.length) % rows.length].click();
  }

  function bindEvents() {
    ctx.dom.objectList.addEventListener("keydown", onObjectListKeydown);
  }

  return {
    bindEvents,
    openFind,
    closeFind,
    renderFindPane,
    renderObjects,
    renderIssues,
    renderBuildIssues,
    renderDiagnostics,
    reviewTallyLabel,
    stepIssue
  };
}
