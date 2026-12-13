import { contactObjectId, renderContactReview } from "../contactReview.js";
import { getIssueSummary } from "../controls.js";
import { bundleKey } from "../gallery.js";
import { pythonLiteral } from "../geometryImport.js";
import { elementInputSection } from "../loadCaseInputs.js";
import { formatProfileQuantity, profileDiagram, profilePropertyRows } from "../profileDiagram.js";
import { REVIEW_STATUSES, dispositionFor, dispositionRefusal } from "../reviewRecord.js";
import { getGeometryRelations } from "../selection.js";
import { getSelectionSummary } from "../selectionSummary.js";
import { formatPropertyValue, formatQuantity, formatUtilization, getUnitSystem } from "../units.js";
import { metaLine } from "./uiPrimitives.js";

// Option A from the design canvas: one cell per degree of freedom, so the
// filled cells make a shape you can compare across supports without reading.
// A cell is too narrow for a word longer than "one-way", so spring and one-way
// carry a glyph as well - and the state word underneath is the glyph's key.
const DOF_GLYPHS = Object.freeze({
  spring: "M1 5h1.6l1.6-3.4 2.4 6.8 2.4-6.8L10.6 5H13",
  "one-way": "M6 1.5l4 6H2z M0.5 9.5h11"
});

export function createInspectorPanel(ctx) {
  function renderProperties() {
    const currentState = ctx.getState();
    const selectedObjectId = ctx.getSelectedObjectId();
    const detailsOpen = ctx.dom.properties.querySelector("[data-selection-details]")?.open ?? false;
    const mappingDetailsOpen = new Set([...ctx.dom.properties.querySelectorAll("[data-mapping-details][open]")]
      .map((details) => details.dataset.mappingDetails));
    // The script links below are drawn against this; model.py's input listener redraws when it flips.
    ctx.studio.linesMoved = ctx.scriptLinesMoved();
    const summary = getSelectionSummary(currentState, selectedObjectId);
    const headHost = ctx.dom.inspectorHead ?? ctx.dom.properties;
    ctx.dom.inspectorHead?.replaceChildren();
    ctx.dom.propertyActions.replaceChildren();
    ctx.dom.properties.replaceChildren();
    const issueSummary = currentState.activeIssueId ? getIssueSummary(currentState, currentState.activeIssueId) : null;
    ctx.dom.inspector.hidden = !summary && !issueSummary;
    if (!summary) {
      if (issueSummary) {
        headHost.append(renderEvidenceHead({ title: "Issue" }, { closable: true }));
        ctx.dom.properties.append(renderPropertySection({ title: "Details", rows: issueSummary }));
      } else {
        const empty = document.createElement("div");
        empty.className = "meta";
        empty.textContent = "Select an object.";
        ctx.dom.properties.append(empty);
      }
      return;
    }
    const sections = summary.sections;
    const selectedObject = currentState.objects.find((obj) => obj.id === selectedObjectId);
    const fitButton = document.createElement("button");
    fitButton.type = "button";
    fitButton.textContent = "Fit";
    fitButton.setAttribute("aria-label", "Fit selected");
    fitButton.title = "Zoom camera to selected object";
    fitButton.dataset.focusKey = "action:fit";
    fitButton.addEventListener("click", () => {
      ctx.dispatch({ type: "fitSelection" });
      ctx.render();
    });
    const isolateButton = document.createElement("button");
    isolateButton.type = "button";
    isolateButton.textContent = "Isolate";
    isolateButton.setAttribute("aria-label", "Isolate selected");
    isolateButton.title = "Hide everything except selection";
    isolateButton.dataset.focusKey = "action:isolate";
    isolateButton.addEventListener("click", () => {
      ctx.dispatch({ type: "isolateSelection" });
      ctx.render();
    });
    const hideButton = document.createElement("button");
    hideButton.type = "button";
    hideButton.textContent = "Hide";
    hideButton.setAttribute("aria-label", "Hide selected");
    hideButton.title = "Hide selected objects";
    hideButton.dataset.focusKey = "action:hide";
    hideButton.addEventListener("click", () => {
      ctx.dispatch({ type: "hideSelected" });
      ctx.render();
    });
    const cutButton = document.createElement("button");
    cutButton.type = "button";
    cutButton.textContent = "Cut";
    cutButton.setAttribute("aria-label", "Cut view around selection");
    cutButton.title = "Clip 3D view tightly around selection";
    cutButton.dataset.focusKey = "action:cut";
    cutButton.addEventListener("click", () => ctx.cutAroundSelection?.());
    const pinButton = document.createElement("button");
    pinButton.type = "button";
    pinButton.textContent = "Pin";
    pinButton.setAttribute("aria-label", "Pin 3D callout");
    pinButton.title = "Pin a 3D value callout on the canvas";
    pinButton.dataset.focusKey = "action:pin";
    pinButton.addEventListener("click", () => ctx.pinSelectionCallout?.());
    ctx.dom.propertyActions.append(fitButton, isolateButton, hideButton, cutButton, pinButton, appendRestoreViewAction(currentState));
    if (selectedObject?.entity_ref && currentState.selectedObjectIds.length === 1) {
      const copyButton = document.createElement("button");
      copyButton.type = "button";
      copyButton.textContent = "Copy ref";
      copyButton.setAttribute("aria-label", "Copy Entity Ref");
      copyButton.title = `Copy ${selectedObject.entity_ref}`;
      copyButton.dataset.focusKey = "action:copy";
      copyButton.addEventListener("click", () => {
        // Announced only once the write resolved. This used to swallow the
        // rejection and report "Copied" regardless, so on a non-secure origin the
        // reviewer was told the ref was on the clipboard when it was not.
        const write = navigator.clipboard?.writeText(selectedObject.entity_ref);
        if (!write) {
          ctx.setStatus("Clipboard unavailable in this browser - select the value to copy it", true);
          return;
        }
        void write.then(
          () => ctx.setStatus(`Copied ${selectedObject.entity_ref}`),
          () => ctx.setStatus("Could not copy - select the value to copy it", true)
        );
      });
      ctx.dom.propertyActions.append(copyButton);
    }
    // Only on a member that belongs to a run of two or more, so the action is not
    // sitting on an inspector that cannot answer it.
    const diagramAction = ctx.runDiagramAction();
    if (diagramAction) {
      ctx.dom.propertyActions.append(diagramAction);
    }
    const clearButton = document.createElement("button");
    clearButton.type = "button";
    clearButton.textContent = "Clear";
    clearButton.setAttribute("aria-label", "Clear selection");
    clearButton.title = "Clear selection (Esc)";
    clearButton.dataset.focusKey = "action:clear";
    clearButton.addEventListener("click", () => {
      ctx.dispatch({ type: "selectObjects", objectIds: [] });
      ctx.render();
    });
    ctx.dom.propertyActions.append(clearButton);
    if ((currentState.selectedObjectIds ?? []).length > 1) {
      const objects = currentState.selectedObjectIds.map((id) => currentState.objects.find((o) => o.id === id)).filter(Boolean);
      const groups = [...new Set(objects.flatMap((o) => o.group_ids ?? o.metadata?.groups ?? []))];
      headHost.append(renderEvidenceHead({
        title: `${objects.length} objects selected`,
        lede: groups.length ? `Groups: ${groups.join(", ")}` : "Multiple objects",
        meta: "Fit, hide and isolate apply to the whole selection."
      }, { closable: true }));
      for (const object of objects) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = object.name || object.id;
        button.addEventListener("click", () => { ctx.dispatch({ type: "selectObject", objectId: object.id }); ctx.render(); });
        ctx.dom.properties.append(button);
      }
      return;
    }
    headHost.append(renderEvidenceHead(summary, { closable: true }));
    // A load arrow's entity ref names its node, so it is recognised by kind.
    const hasScriptTarget = /^(element|support|component|port|coupling):/.test(selectedObject?.entity_ref ?? "")
      || selectedObject?.kind === "applied_load";
    if (ctx.isBuildMode() && hasScriptTarget) {
      ctx.dom.properties.append(ctx.renderScriptLink(selectedObject));
    } else if (!ctx.isBuildMode() && hasScriptTarget && (ctx.studio?.available || ctx.sourceView?.available)) {
      const sourceLine = Number(selectedObject?.metadata?.source_line);
      if (Number.isInteger(sourceLine) && sourceLine >= 1) {
        const jumpSection = document.createElement("section");
        jumpSection.className = "property-section";
        const jumpButton = document.createElement("button");
        jumpButton.type = "button";
        jumpButton.className = "script-jump-review";
        jumpButton.dataset.focusKey = `review-code-jump:${sourceLine}`;
        jumpButton.textContent = `Show in model.py · Ln ${sourceLine}`;
        jumpButton.title = `Switch to Build and highlight line ${sourceLine} in model.py`;
        jumpButton.addEventListener("click", () => void ctx.revealObjectInCode?.(sourceLine));
        jumpSection.append(jumpButton);
        ctx.dom.properties.append(jumpSection);
      }
    }
    if (summary.dofs) {
      ctx.dom.properties.append(renderRestraintStrip(summary.dofs, summary.restraintLine));
    }
    if (ctx.isBuildMode() && sections.some((section) => section.id?.startsWith("interface_mapping:"))) {
      const section = document.createElement("section");
      section.className = "property-section";
      const label = document.createElement("label");
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.checked = currentState.interfaceMappingsVisible !== false;
      toggle.dataset.focusKey = "interface-mapping-visibility";
      toggle.addEventListener("change", () => {
        ctx.dispatch({ type: "setInterfaceMappingsVisible", visible: toggle.checked });
        ctx.render();
      });
      label.append(toggle, " Show interface mapping");
      const legend = document.createElement("p");
      legend.className = "evidence-note";
      legend.textContent = "Amber: source point. Cyan: selected boundary. Spokes show membership, not individual constraint equations.";
      section.append(label, legend);
      ctx.dom.properties.append(section);
    }
    const details = document.createElement("details");
    details.className = "evidence-reference";
    details.dataset.selectionDetails = "";
    details.open = detailsOpen;
    const detailsTitle = document.createElement("summary");
    detailsTitle.textContent = "Detailed properties";
    detailsTitle.dataset.focusKey = "selection:details";
    details.append(detailsTitle);
    for (const section of sections) {
      const rendered = renderEvidenceSection(currentState, section, mappingDetailsOpen.has(section.id));
      if (section.id === "meshing" && selectedObject?.kind === "imported_component" &&
          selectedObject.metadata?.geometry_representation !== "bounds_envelope" &&
          currentState.geometryAssets.some((asset) => asset.id === selectedObject.geometry_asset_id && asset.format === "mesh")) {
        const label = document.createElement("label");
        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.checked = currentState.sourceMeshObjectIds?.includes(selectedObject.id) ?? false;
        toggle.dataset.focusKey = `source-mesh:${selectedObject.id}`;
        toggle.addEventListener("change", () => {
          ctx.dispatch({ type: "setSourceMeshVisible", objectId: selectedObject.id, visible: toggle.checked });
          ctx.render();
        });
        label.append(toggle, " Show surface triangles");
        rendered.append(label);
        if (ctx.isBuildMode() && selectedObject.metadata?.analysis_regions?.length && ctx.studio.hasReview && !ctx.studio.reviewStale) {
          const solvedMesh = document.createElement("button");
          solvedMesh.type = "button";
          solvedMesh.textContent = "View solved FE mesh in Review";
          solvedMesh.dataset.focusKey = `solver-mesh:${selectedObject.id}`;
          solvedMesh.addEventListener("click", async () => {
            await ctx.setMode("review");
            if (bundleKey(ctx.getBundleUrl()) !== "review") return;
            if (!ctx.getState().geometryAssets.some((asset) => asset.generation_config?.source === "tuba.analysis_mesh.volume_skin")) {
              ctx.setStatus("No solved solid FE mesh is available in this review.", true);
              return;
            }
            ctx.dispatch({ type: "showAnalysisMesh" });
            ctx.render();
          });
          rendered.append(solvedMesh);
        }
      }
      const host = ["physical", "quantities", "result_values"].includes(section.id) ? details : ctx.dom.properties;
      host.append(rendered);
    }
    const relations = importedRelationButtons(currentState, selectedObject);
    if (relations) ctx.dom.properties.append(relations);
    const inputs = currentState.selectedObjectIds.length === 1 ? elementInputSection(currentState, selectedObject) : null;
    if (inputs) ctx.dom.properties.append(renderEvidenceSection(currentState, inputs));
    if (details.children.length > 1) ctx.dom.properties.append(details);
    if (issueSummary) {
      ctx.dom.properties.append(renderPropertySection({ title: "Issue", rows: issueSummary }));
      ctx.dom.properties.append(renderDispositionSection(currentState, { kind: "issue", subjectId: issueSummary.id }));
    } else if (ctx.getSelectedFindingSubject()) {
      // A finding's disposition, reached from the object the reviewer just walked
      // to. Same controls, same refusal, same export - only the address differs.
      const finding = ctx.activeSubjectFinding();
      const addressed = finding ? ctx.activeFindingSubject(finding) : null;
      if (addressed) {
        ctx.dom.properties.append(renderPropertySection({
          title: "Finding",
          rows: {
            element: addressed.address.element_id ?? addressed.address.object_id ?? "unknown",
            quantity: [addressed.address.field, addressed.address.component].filter(Boolean).join(" / ") || "unspecified",
            load_case: addressed.address.load_case ?? "unspecified",
            result_state: addressed.address.result_state_id ?? "unspecified"
          }
        }));
        ctx.dom.properties.append(renderDispositionSection(currentState, { kind: "finding", ...addressed }));
      }
    }
    const contact = renderContactReview(currentState, ctx.dispatch, ctx.render, "selection", selectedObjectId);
    if (contact) ctx.dom.properties.append(contact);
    if (Object.keys(summary.reference).length > 0) {
      ctx.dom.properties.append(renderReference(summary.reference));
    }
  }

  // What was selected, in words, before any number. The lede is the panel's one
  // sentence of prose; the meta line carries the name, node and position that
  // used to arrive as four separate id rows.
  function renderEvidenceHead(summary, { closable = false } = {}) {
    const head = document.createElement("div");
    head.className = "evidence-head";
    const titleRow = document.createElement("div");
    titleRow.className = "evidence-title-row";
    const title = document.createElement("h2");
    title.className = "evidence-title";
    title.textContent = summary.title;
    titleRow.append(title);
    if (summary.badge) {
      const badge = document.createElement("span");
      badge.className = "evidence-badge";
      badge.textContent = summary.badge;
      titleRow.append(badge);
    }
    if (closable) {
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "inspector-close";
      closeBtn.textContent = "×";
      closeBtn.setAttribute("aria-label", "Close selection details");
      closeBtn.title = "Close (Esc)";
      closeBtn.addEventListener("click", () => {
        ctx.dispatch({ type: "selectObjects", objectIds: [] });
        ctx.render();
      });
      titleRow.append(closeBtn);
    }
    head.append(titleRow);
    if (summary.lede) {
      const lede = document.createElement("p");
      lede.className = "evidence-lede";
      lede.textContent = summary.lede;
      head.append(lede);
    }
    if (summary.meta) {
      const meta = document.createElement("div");
      meta.className = "evidence-meta";
      meta.textContent = summary.meta;
      head.append(meta);
    }
    return head;
  }

  function renderRestraintStrip(dofs, sourceLine) {
    const section = document.createElement("section");
    section.className = "property-section";
    const heading = document.createElement("h3");
    heading.textContent = "Restraint";
    const chip = ctx.scriptLineChip(sourceLine);
    if (chip) heading.append(chip);
    const strip = document.createElement("div");
    strip.className = "restraint-strip";
    for (const dof of dofs) {
      const column = document.createElement("div");
      column.className = "restraint-dof";
      const cell = document.createElement("div");
      cell.className = `restraint-cell is-${dof.state.replace(/\s+/g, "-")}`;
      const axis = document.createElement("span");
      axis.textContent = dof.axis;
      cell.append(axis);
      const path = DOF_GLYPHS[dof.state];
      if (path) {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 14 11");
        svg.setAttribute("width", "14");
        svg.setAttribute("height", "11");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "1.3");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");
        const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
        shape.setAttribute("d", path);
        svg.append(shape);
        cell.append(svg);
      }
      const word = document.createElement("div");
      word.className = `restraint-word is-${dof.state.replace(/\s+/g, "-")}`;
      word.textContent = dof.state;
      // The cell is decorative once the word is read out with it, so the pair
      // announces as one thing rather than as "X" then "one-way".
      column.setAttribute("role", "group");
      column.setAttribute("aria-label", `${dof.axis} ${dof.state}`);
      column.append(cell, word);
      strip.append(column);
    }
    section.append(heading, strip);
    return section;
  }

  function importedRelationButtons(currentState, object) {
    const data = object?.metadata ?? {};
    const links = getGeometryRelations(currentState, object?.id);
    const selector = object?.kind === "imported_port" ? data.metadata?.face_selector : null;
    if (!links.length && !selector) return null;
    const section = document.createElement("section");
    section.className = "property-section";
    const heading = document.createElement("h3");
    heading.textContent = links.length ? "Inspect connections" : "Geometric selector";
    const buttons = document.createElement("div");
    buttons.className = "geometry-relations";
    if (links.length) {
      const highlight = document.createElement("button");
      highlight.type = "button";
      highlight.textContent = "Highlight connections";
      highlight.dataset.focusKey = `connections:${object.id}`;
      highlight.setAttribute("aria-pressed", String(ctx.getConnectionHighlightObjectId() === object.id));
      highlight.addEventListener("click", () => {
        ctx.setConnectionHighlightObjectId(ctx.getConnectionHighlightObjectId() === object.id ? null : object.id);
        ctx.render();
      });
      buttons.append(highlight);
    }
    for (const link of links) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = link.label;
      button.dataset.focusKey = `geometry-relation:${link.id}`;
      button.addEventListener("click", () => { ctx.dispatch({ type: "selectObject", objectId: link.id }); ctx.render(); });
      buttons.append(button);
    }
    if (selector) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Copy selector for Python";
      button.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(pythonLiteral(selector));
          button.textContent = "Selector copied";
        } catch { button.textContent = "Copy the source_local_selector row"; }
      });
      buttons.append(button);
    }
    section.append(heading, buttons);
    return section;
  }

  function renderEvidenceSection(currentState, section, detailsOpen = false) {
    const wrapper = document.createElement("section");
    wrapper.className = "property-section";
    const heading = document.createElement("h3");
    heading.textContent = section.title;
    if (section.id === "profile" && section.profile) {
      const browse = document.createElement("button");
      browse.type = "button";
      browse.className = "script-line-chip";
      browse.textContent = "Browse profiles";
      browse.addEventListener("click", () => void ctx.openProfileLibrary(section.profile.section));
      heading.append(browse);
    }
    const headingChip = ctx.scriptLineChip(section.sourceLine);
    if (headingChip) heading.append(headingChip);
    wrapper.append(heading);
    // A section you can see is a section you can check against the table under it.
    // The drawing is derived from the same profile record the rows come from, so
    // the two cannot disagree about what this member is.
    if (section.profile) {
      const diagram = profileDiagram(section.profile);
      if (diagram) {
        const figure = document.createElement("figure");
        figure.className = "profile-figure";
        figure.append(diagram);
        const caption = document.createElement("figcaption");
        caption.textContent = "Section A–A · from dimensions";
        figure.append(caption);
        wrapper.append(figure);
      }
      const derived = profilePropertyRows(section.profile, formatProfileQuantity);
      if (derived.length) {
        const derivedTable = document.createElement("table");
        derivedTable.className = "property-table profile-properties";
        const derivedBody = document.createElement("tbody");
        for (const row of derived) {
          const tr = document.createElement("tr");
          const th = document.createElement("th");
          th.scope = "row";
          th.textContent = row.label;
          const td = document.createElement("td");
          td.textContent = row.value;
          tr.append(th, td);
          derivedBody.append(tr);
        }
        derivedTable.append(derivedBody);
        wrapper.append(derivedTable);
      }
    }
    const table = document.createElement("table");
    table.className = "property-table";
    const body = document.createElement("tbody");
    // The drawing and derived table already carry the profile. Repeating its
    // nested properties JSON and collision radius adds implementation data.
    const mappingDetails = section.id?.startsWith("interface_mapping:")
      ? section.lines.filter((line) => ["Interface", "Method", "Face group", "Node group", "Mapped cells", "Mapped nodes"].includes(line.label))
      : [];
    const lines = section.id === "profile" && section.profile
      ? section.lines.filter((line) => line.label.endsWith("_m") && line.label !== "collision_radius_m")
        .map((line) => ({
          ...line,
          label: line.label.replace(/_m$/, "").replaceAll("_", " "),
          value: formatQuantity(line.value, "m", getUnitSystem(currentState))
        }))
      : section.lines.filter((line) => !mappingDetails.includes(line));
    for (const line of lines) {
      if (line.kind === "note") {
        continue;
      }
      const row = document.createElement("tr");
      const label = document.createElement("th");
      label.scope = "row";
      label.textContent = line.label;
      const cell = document.createElement("td");
      cell.textContent = formatPropertyValue(line.value, line.label);
      cell.title = typeof line.value === "object" ? JSON.stringify(line.value) : String(line.value);
      const chip = ctx.scriptLineChip(line.sourceLine);
      if (chip) cell.append(chip);
      row.append(label, cell);
      body.append(row);
    }
    table.append(body);
    if (body.children.length) wrapper.append(table);
    for (const line of lines.filter((entry) => entry.kind === "note")) {
      const note = document.createElement("p");
      note.className = "evidence-note";
      note.textContent = line.label;
      wrapper.append(note);
    }
    if (mappingDetails.length) {
      const details = document.createElement("details");
      details.className = "evidence-reference";
      details.dataset.mappingDetails = section.id;
      details.open = detailsOpen;
      const summary = document.createElement("summary");
      summary.textContent = "Technical details";
      summary.dataset.focusKey = `mapping-details:${section.id}`;
      details.append(summary, renderPropertySection({ title: "", rows: Object.fromEntries(mappingDetails.map((line) => [line.label, line.value])) }));
      wrapper.append(details);
    }
    return wrapper;
  }

  // The ids, folded away, and only the ones nothing else derives.
  function renderReference(reference) {
    const details = document.createElement("details");
    details.className = "evidence-reference";
    const summary = document.createElement("summary");
    summary.textContent = "Reference";
    details.append(summary);
    details.append(renderPropertySection({ title: "", rows: reference }));
    return details;
  }

  function renderPropertySection(section) {
    const wrapper = document.createElement("section");
    wrapper.className = "property-section";
    const heading = document.createElement("h3");
    heading.textContent = section.title;
    // A titleless section is the Reference well: its <summary> is the heading.
    heading.hidden = !section.title;
    const table = document.createElement("table");
    table.className = "property-table";
    const body = document.createElement("tbody");
    for (const [key, value] of Object.entries(section.rows ?? {})) {
      const row = document.createElement("tr");
      const label = document.createElement("th");
      label.scope = "row";
      label.textContent = key;
      const cell = document.createElement("td");
      cell.textContent = formatPropertyValue(value, key);
      cell.title = typeof value === "object" ? JSON.stringify(value) : String(value);
      row.append(label, cell);
      body.append(row);
    }
    table.append(body);
    wrapper.append(heading, table);
    return wrapper;
  }

  // The disposition controls, as a titled section so it reads as a decision rather
  // than as another field of the issue. The same controls serve a finding and an
  // issue, because the decision is the same decision - and only the address differs.
  //
  // `waived` is refused without a reason, and the refusal is stated before the
  // reviewer loses what they typed rather than as a validator that appears after
  // they hit save.
  function renderDispositionSection(currentState, subject) {
    const section = document.createElement("section");
    section.className = "issue-disposition";
    const heading = document.createElement("h3");
    heading.textContent = subject.kind === "finding" ? "Disposition — finding" : "Disposition";
    section.append(heading);
    if (subject.address) {
      section.append(metaLine(describeAddress(currentState, subject.address)));
    }
    section.append(...appendIssueReviewActions(currentState, subject));
    return section;
  }

  // The address, said in words. This is the sentence that makes a finding
  // disposition mean something three months later: which element, which quantity,
  // which result step.
  function describeAddress(currentState, address) {
    const parts = [];
    parts.push(address.element_id ?? address.object_id ?? "unknown element");
    const quantity = [address.field, address.component].filter(Boolean).join(" / ");
    if (quantity) {
      parts.push(quantity);
    }
    parts.push(address.load_case ?? address.result_state_id ?? "unknown case");
    const line = parts.join(" — ");
    if (!Number.isFinite(Number(address.value))) {
      return line;
    }
    const system = getUnitSystem(currentState);
    const magnitude = formatQuantity(address.value, address.unit ?? "", system);
    const utilization = Number.isFinite(Number(address.utilization))
      ? ` · u=${formatUtilization(address.utilization)}`
      : "";
    return `${line}: ${magnitude}${utilization}`;
  }

  function appendIssueReviewActions(currentState, subject) {
    const record = dispositionFor(currentState, subject.subjectId);
    const currentStatus = record?.status ?? "open";

    const reviewer = document.createElement("input");
    reviewer.type = "text";
    reviewer.className = "issue-reviewer";
    reviewer.placeholder = "Reviewer name";
    reviewer.value = currentState.reviewerName ?? "";
    reviewer.setAttribute("aria-label", "Reviewer name (self-declared)");
    reviewer.dataset.focusKey = "issue-reviewer";
    reviewer.addEventListener("change", () => {
      ctx.dispatch({ type: "setReviewerName", name: reviewer.value });
      ctx.render();
    });

    const status = document.createElement("select");
    status.setAttribute("aria-label", "Issue Status");
    status.dataset.focusKey = "issue-status";
    for (const declaration of REVIEW_STATUSES) {
      const element = document.createElement("option");
      element.value = declaration.id;
      element.textContent = declaration.label;
      element.title = declaration.description;
      element.selected = declaration.id === currentStatus;
      status.append(element);
    }

    const comment = document.createElement("textarea");
    comment.setAttribute("aria-label", "Issue Comment");
    comment.dataset.focusKey = "issue-comment";
    comment.placeholder = record?.status === "waived" || currentStatus === "waived"
      ? "What is being waived, and why"
      : "Note (optional)";
    comment.value = record?.comment ?? "";

    const refusal = document.createElement("p");
    refusal.className = "issue-refusal";
    refusal.setAttribute("role", "status");
    refusal.hidden = true;

    const commit = () => {
      const reason = dispositionRefusal({ status: status.value, comment: comment.value });
      refusal.hidden = !reason;
      refusal.textContent = reason ?? "";
      if (reason) {
        return;
      }
      ctx.dispatch({
        type: "recordDisposition",
        subjectId: subject.subjectId,
        address: subject.address,
        status: status.value,
        comment: comment.value,
        at: new Date().toISOString()
      });
      ctx.render();
    };
    status.addEventListener("change", commit);
    comment.addEventListener("change", commit);

    const actions = [reviewer, status, comment, refusal];
    if (record && record.transitions.length > 0) {
      const history = document.createElement("p");
      history.className = "issue-history";
      // The history is the point of keeping transitions rather than overwriting.
      // "Examined, then re-opened" is the finding; the current status is not.
      history.textContent = `${record.transitions.length} recorded change${record.transitions.length === 1 ? "" : "s"}`
        + `, last by ${record.author ?? "an unnamed reviewer"}`;
      if (record.at) {
        history.textContent += ` on ${record.at.slice(0, 10)}`;
      }
      history.title = record.transitions
        .map((transition) => `${transition.at ?? "?"} ${transition.status}${transition.comment ? ` — ${transition.comment}` : ""}`)
        .join("\n");
      actions.push(history);
    }
    return actions;
  }

  // Restoring the view is a lens action, not a decision about an issue, so it sits
  // with the other view actions rather than inside the disposition section.
  function appendRestoreViewAction(currentState) {
    const restoreButton = document.createElement("button");
    restoreButton.type = "button";
    restoreButton.textContent = "Restore view";
    restoreButton.dataset.focusKey = "issue-restore";
    restoreButton.hidden = !(currentState.hiddenObjectIds?.length || currentState.isolatedObjectIds?.length
      || currentState.sectionBox || currentState.focusSelection);
    restoreButton.addEventListener("click", () => {
      ctx.dispatch({ type: "restoreVisibility" });
      ctx.render();
    });
    return restoreButton;
  }

  return {
    renderProperties
  };
}
