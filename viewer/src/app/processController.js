import { download } from "../exchange.js";
import {
  processComponentDetails,
  processFailureReason,
  processSchematicModel,
  processSchematicSvg
} from "../processSchematic.js";
import { resolveEntityObjectId } from "../reviewSelection.js";

export function createProcessController(ctx) {
  let processScene = null;
  let processDialogOpener = null;
  let selectedProcessComponent = null;

  function openProcessDialog(opener) {
    processDialogOpener = opener;
    ctx.dom.processDialog.showModal();
    ctx.render();
  }

  async function runHydraulics() {
    if (ctx.dom.processRun.disabled || !ctx.studio.project?.process?.can_run) return;
    ctx.studio.processRunning = true;
    ctx.render();
    const fetcher = ctx.fetch ?? fetch;
    const response = await fetcher("/api/process/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    }).catch((error) => ({ ok: false, status: 0, json: async () => ({ error: error.message }) }));
    if (response.ok) return;
    const result = await response.json().catch(() => ({}));
    ctx.studio.processRunning = false;
    await ctx.refreshStudioProject();
    ctx.setErrorStatus({ message: result.error ?? `The studio refused to start hydraulics (HTTP ${response.status}).` });
    ctx.render();
  }

  function renderProcessSchematic() {
    const scene = ctx.getBundle()?.scene;
    const currentState = ctx.getState();
    const identity = scene?.process?.schematic ? `${scene.search?.candidate_id ?? ""}|${scene.process.bound_fingerprint}|${scene.process.operation}` : null;
    if (processScene !== identity) {
      processScene = identity;
      selectedProcessComponent = null;
      ctx.dom.processDialog.close();
    }
    const dialogFocus = ctx.dom.processDialog.contains(document.activeElement) ? document.activeElement.dataset.focusKey : null;
    ctx.dom.processSchematic.replaceChildren();
    ctx.dom.processDrawing.replaceChildren();
    ctx.dom.processSection.hidden = !scene?.process?.schematic;
    if (ctx.dom.processSection.hidden) return;
    try {
      const model = processSchematicModel(scene);
      const pid = Boolean(model.graph.pid);
      if (ctx.dom.processTitle) ctx.dom.processTitle.textContent = pid ? "P&ID" : "Process schematic";
      if (ctx.dom.processClose) ctx.dom.processClose.setAttribute("aria-label", pid ? "Close P and ID" : "Close process schematic");
      const selectedIds = new Set(currentState.selectedObjectIds);
      const linked = (node) => node.element_ids.some((id) => selectedIds.has(resolveEntityObjectId(currentState, `element:${id}`)));
      const selectedPipe = model.nodes.find(linked);
      const chosen = model.items.find((node) => node.id === selectedProcessComponent);
      if (selectedPipe && !chosen?.element_ids.some((id) => selectedPipe.element_ids.includes(id))) selectedProcessComponent = selectedPipe.id;
      else if (!selectedPipe && chosen?.element_ids.length) selectedProcessComponent = null;
      const note = document.createElement("p");
      note.className = "search-note";
      note.textContent = `${model.graph.network_id} | ${model.solver ?? "Not evaluated"}. ${ctx.studio.available && ctx.dom.codeText.value !== ctx.studio.diskCode ? "Pending edits: drawing shows the last executed model.py. " : ""}${pid
        ? "Open the P&ID to inspect equipment, port values and declared control signals. Selecting a pipe or its transmitter links to the 3D route."
        : "Select a pipe tag to highlight its route and fluid results. This schematic has no instruments or control signals."}`;
      if (!model.evaluated && scene.process.evaluation_status) note.textContent += ` Hydraulics: ${scene.process.evaluation_status.replaceAll("_", " ")}.`;
      if (scene.process.error) note.textContent += ` ${scene.process.error}`;
      ctx.dom.processSchematic.append(note);
      {
        const open = document.createElement("button");
        open.type = "button";
        open.textContent = pid ? "Open P&ID" : "Open schematic";
        open.dataset.processOpen = "";
        open.dataset.focusKey = "process:open";
        open.setAttribute("aria-haspopup", "dialog");
        open.addEventListener("click", () => openProcessDialog(open));
        ctx.dom.processSchematic.append(open);
      }
      for (const [host, scope] of [[ctx.dom.processSchematic, "rail"], ...(ctx.dom.processDialog.open ? [[ctx.dom.processDrawing, "dialog"]] : [])]) {
        if (scope === "dialog") {
          const status = document.createElement("p");
          status.className = "search-note";
          status.textContent = note.textContent;
          host.append(status);
        }
        const downloadButton = document.createElement("button");
        downloadButton.type = "button";
        downloadButton.textContent = "Download SVG";
        downloadButton.dataset.processDownload = "";
        downloadButton.dataset.focusKey = `process:${scope}:download`;
        downloadButton.addEventListener("click", () => download(new Blob([processSchematicSvg(model, selectedProcessComponent)], { type: "image/svg+xml" }), pid ? "process-pid.svg" : "process-schematic.svg"));
        const diagram = new DOMParser().parseFromString(processSchematicSvg(model, selectedProcessComponent), "image/svg+xml");
        if (diagram.querySelector("parsererror")) throw new Error("Process schematic contains invalid drawing text.");
        const svg = document.importNode(diagram.documentElement, true);
        svg.classList.add("process-schematic-svg");
        for (const button of svg.querySelectorAll("[data-process-component]")) {
          const node = model.items[Number(button.dataset.processComponent)];
          button.dataset.focusKey = `process:${scope}:component:${button.dataset.processComponent}`;
          const select = () => {
            selectedProcessComponent = node.id;
            const liveState = ctx.getState();
            ctx.dispatch({ type: "selectObjects", objectIds: node.element_ids.map((id) => resolveEntityObjectId(liveState, `element:${id}`)).filter(Boolean) });
            const controller = ["PIC", "FIC"].includes(node.instrumentKind);
            const type = controller ? null : node.kind === "pipe" || node.instrumentKind === "FT" ? "fluid_velocity" : "fluid_pressure";
            const overlay = (scene.overlays ?? []).find((item) => type && item.data?.result_type === type && item.data?.basis === scene.process.basis);
            const field = (scene.result_fields ?? []).find((item) => overlay && item.overlay_id === overlay.id);
            if (field) {
              ctx.dispatch({ type: "setActiveLoadCase", loadCase: model.operation });
              ctx.dispatch({ type: "setActiveResultState", resultStateId: null });
              ctx.dispatch({ type: "setColorChannel", colorChannel: "results" });
              ctx.dispatch({ type: "setColoringField", fieldId: field.id });
              ctx.dispatch({ type: "setColoringComponent", component: "magnitude" });
            } else {
              ctx.dispatch({ type: "setColorChannel", colorChannel: "model" });
              ctx.dispatch({ type: "setActiveResultState", resultStateId: null });
              ctx.dispatch({ type: "setActiveGeometryState", geometryStateId: null });
              for (const layer of Object.values(ctx.getState().layers ?? {})) {
                if (layer.category === "results") {
                  ctx.dispatch({ type: "setLayerVisibility", layerId: layer.id, visible: false });
                }
              }
            }
            ctx.clearSearchAnnotations();
            ctx.render();
          };
          button.addEventListener("click", select);
          button.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              select();
            }
          });
        }
        const scroll = document.createElement("div");
        scroll.className = "process-drawing-scroll";
        scroll.append(svg);
        host.append(downloadButton, scroll);
        const node = model.items.find((item) => item.id === selectedProcessComponent);
        if (node) {
          const detail = document.createElement("div");
          detail.className = "process-component-detail";
          detail.dataset.processDetail = "";
          detail.setAttribute("aria-live", "polite");
          const heading = document.createElement("h3");
          heading.textContent = node.displayTag ?? node.id;
          detail.append(heading);
          for (const value of processComponentDetails(model, node)) {
            const line = document.createElement("p");
            line.textContent = value;
            detail.append(line);
          }
          host.append(detail);
        }
        for (const check of model.failures.filter((check) => !model.nodes.some((node) => node.failures.includes(check)))) {
          const failure = document.createElement("p");
          failure.className = "search-check search-fail";
          failure.textContent = processFailureReason(check);
          host.append(failure);
        }
      }
      if (dialogFocus) {
        ctx.dom.processDrawing.querySelector(`[data-focus-key="${CSS.escape(dialogFocus)}"]`)?.focus({ preventScroll: true });
      }
    } catch (error) {
      selectedProcessComponent = null;
      const message = document.createElement("p");
      message.setAttribute("role", "alert");
      message.textContent = error.message;
      ctx.dom.processSchematic.replaceChildren(message);
      ctx.dom.processDialog.close();
    }
  }

  function bindEvents() {
    ctx.dom.processOpen.addEventListener("click", () => openProcessDialog(ctx.dom.processOpen));
    ctx.dom.processRun.addEventListener("click", () => void runHydraulics());
    ctx.dom.processDialog.addEventListener("close", () => {
      const opener = processDialogOpener === ctx.dom.processOpen
        ? ctx.dom.processOpen
        : ctx.dom.processSchematic.querySelector("[data-process-open]");
      if (opener && !opener.closest("[hidden]")) opener.focus({ preventScroll: true });
    });
    ctx.dom.processDialog.addEventListener("click", (event) => {
      if (event.target !== ctx.dom.processDialog) return;
      const bounds = ctx.dom.processDialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
        ctx.dom.processDialog.close();
      }
    });
  }

  return {
    bindEvents,
    openProcessDialog,
    renderProcessSchematic,
    runHydraulics
  };
}
