import { getUnitSystem, formatQuantity } from "../units.js";
import { resolveEntityObjectId } from "../reviewSelection.js";

function outcomeTag(outcome, promoted) {
  if (promoted) return { text: "PROMOTED", cls: "cand-badge-promoted" };
  if (outcome === "feasible_retained" || outcome === "selected" || outcome === "feasible_not_selected") {
    return { text: "PASS", cls: "cand-badge-pass" };
  }
  if (outcome === "rejected_constraint") return { text: "FAIL", cls: "cand-badge-fail" };
  if (outcome === "evaluation_failed") return { text: "ERR", cls: "cand-badge-err" };
  return { text: String(outcome ?? "pending").replaceAll("_", " ").toUpperCase(), cls: "cand-badge-muted" };
}

function isFeasibleOutcome(outcome) {
  return outcome === "feasible_retained" || outcome === "selected" || outcome === "feasible_not_selected";
}

function formatDeltaPct(pct) {
  if (!Number.isFinite(pct)) return "";
  const sign = pct > 0 ? "+" : "";
  return ` (${sign}${pct.toFixed(1)}%)`;
}

export function createCandidateDecisionController(ctx) {
  const { dom } = ctx;
  const fetcher = (...args) => (ctx.fetch ?? globalThis.fetch)(...args);
  let sessionData = null;
  let activeCandidateId = null;
  let loadedCandidateId = null;
  let refCandidateId = null;
  let compareData = null;
  let diffDrawerOpen = false;
  let busy = false;
  let steeringEntityRef = null;
  let statusNote = "";

  async function refresh({ preserveSelection = true } = {}) {
    if (!ctx.studio?.available || ctx.getState?.()?.embed) {
      hideAll();
      return null;
    }
    try {
      const res = await fetcher("/api/candidates", { cache: "no-store" });
      if (!res.ok) {
        hideAll();
        return null;
      }
      const data = await res.json();
      if (!data?.available) {
        sessionData = null;
        hideAll();
        return null;
      }
      sessionData = data;
      const ids = new Set((data.candidates ?? []).map((c) => c.id));
      if (!preserveSelection || !ids.has(activeCandidateId)) {
        activeCandidateId = data.promoted_candidate_id
          ?? data.feasible_candidate_ids?.at(-1)
          ?? data.candidates?.at(-1)?.id
          ?? null;
      }
      if (refCandidateId && (!ids.has(refCandidateId) || refCandidateId === activeCandidateId)) {
        refCandidateId = null;
        compareData = null;
        ctx.setCandidateGhost?.(null);
      }
      renderPanel();
      if (ctx.shouldAutoLoadCandidate?.() && activeCandidateId && loadedCandidateId !== activeCandidateId) {
        const activeRow = (data.candidates ?? []).find((c) => c.id === activeCandidateId);
        if (activeRow?.review_bundle) {
          loadedCandidateId = activeCandidateId;
          await inspectCandidate(activeCandidateId);
          return data;
        }
      }
      if (refCandidateId && activeCandidateId) {
        void loadComparison(refCandidateId, activeCandidateId);
      } else {
        renderCompareStrip();
      }
      return data;
    } catch {
      return null;
    }
  }

  function hideAll() {
    if (dom.candidatesSection) dom.candidatesSection.hidden = true;
    if (dom.candidateCompareStrip) dom.candidateCompareStrip.hidden = true;
    ctx.setCandidateGhost?.(null);
  }

  async function inspectCandidate(candidateId) {
    if (!sessionData) return;
    const row = (sessionData.candidates ?? []).find((c) => c.id === candidateId);
    if (!row) return;
    activeCandidateId = candidateId;
    loadedCandidateId = candidateId;
    if (refCandidateId === candidateId) {
      refCandidateId = null;
      compareData = null;
      ctx.setCandidateGhost?.(null);
    }
    renderPanel();
    if (row.review_bundle) {
      const bundleUrl = `/api/candidates/bundle/${encodeURIComponent(candidateId)}`;
      ctx.setStatus?.(`Loading candidate ${candidateId}…`);
      try {
        await ctx.loadBundle(bundleUrl, { preserve: false, skipSource: true });
        ctx.dispatch?.({ type: "setStage", stage: "review" });
        ctx.render();
        ctx.setStatus?.(`Candidate ${candidateId} · ${row.outcome}`);
      } catch (err) {
        ctx.setErrorStatus?.(err, `Could not load candidate ${candidateId} 3D review.`);
      }
    }
    if (refCandidateId && refCandidateId !== candidateId) {
      await loadComparison(refCandidateId, candidateId);
    } else {
      renderCompareStrip();
    }
  }

  async function toggleReference(candidateId) {
    if (refCandidateId === candidateId) {
      refCandidateId = null;
      compareData = null;
      diffDrawerOpen = false;
      ctx.setCandidateGhost?.(null);
      renderPanel();
      renderCompareStrip();
      return;
    }
    refCandidateId = candidateId;
    if (!activeCandidateId || activeCandidateId === candidateId) {
      const other = (sessionData?.candidates ?? []).find((c) => c.id !== candidateId);
      if (other) activeCandidateId = other.id;
    }
    renderPanel();
    if (refCandidateId && activeCandidateId && refCandidateId !== activeCandidateId) {
      await loadComparison(refCandidateId, activeCandidateId);
    }
  }

  async function loadComparison(candA, candB) {
    try {
      const url = `/api/candidates/compare?a=${encodeURIComponent(candA)}&b=${encodeURIComponent(candB)}`;
      const res = await fetcher(url, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.ok) return;
      compareData = data;
      ctx.setCandidateGhost?.(data.geometry_a ?? null);
      renderCompareStrip();
    } catch {
      // Non-fatal UI comparison error
    }
  }

  async function exportDecisionFilm() {
    ctx.setStatus?.("Building offline Decision Film report…");
    try {
      const response = await fetcher("/api/candidates/report", { cache: "no-store" });
      if (!response.ok) throw new Error(`Export failed (${response.status})`);
      const htmlText = await response.text();
      const doc = ctx.document ?? globalThis.document;
      const urlCtor = globalThis.URL;
      if (urlCtor?.createObjectURL && doc?.createElement) {
        const blob = new Blob([htmlText], { type: "text/html;charset=utf-8" });
        const href = urlCtor.createObjectURL(blob);
        const link = doc.createElement("a");
        link.href = href;
        link.download = `${sessionData?.session_id || "tuba"}-decision-film.html`;
        doc.body?.append?.(link);
        link.click?.();
        link.remove?.();
        setTimeout(() => urlCtor.revokeObjectURL?.(href), 1500);
      }
      ctx.setStatus?.("Exported self-contained Decision Film HTML");
    } catch (err) {
      ctx.setErrorStatus?.(err, "Could not export Decision Film report.");
    }
  }

  async function submitSteeringNote(message, targetEntity) {
    if (busy || !message.trim()) return;
    busy = true;
    statusNote = "Saving steering note…";
    renderPanel();
    try {
      const res = await fetcher("/api/candidates/note", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: message.trim(),
          entity_ref: targetEntity || null,
          candidate_id: activeCandidateId || null
        })
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        statusNote = data?.error || "Could not record note.";
      } else {
        steeringEntityRef = null;
        statusNote = "Steering note recorded for next agent iteration.";
        await refresh();
      }
    } catch (err) {
      statusNote = err.message || "Could not record note.";
    } finally {
      busy = false;
      renderPanel();
    }
  }

  async function promoteActiveCandidate(candidateId) {
    if (busy || !candidateId) return;
    busy = true;
    statusNote = `Promoting ${candidateId} to model.py…`;
    renderPanel();
    try {
      const res = await fetcher("/api/candidates/promote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidate_id: candidateId })
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        statusNote = data?.error || "Promotion refused.";
      } else {
        statusNote = `Promoted ${candidateId} into model.py.`;
        await refresh();
      }
    } catch (err) {
      statusNote = err.message || "Promotion failed.";
    } finally {
      busy = false;
      renderPanel();
    }
  }

  function focusEntityRef(ref) {
    const state = ctx.getState?.();
    if (!state || !ref) return;
    const objId = resolveEntityObjectId(state, ref);
    if (!objId) return;
    ctx.setSelectedObjectId?.(objId);
    ctx.dispatch({ type: "focusFinding", objectId: objId });
    ctx.render();
  }

  function currentSelectedEntityRef() {
    const state = ctx.getState?.();
    const selId = ctx.getSelectedObjectId?.();
    if (!state || !selId) return null;
    const obj = (state.objects ?? []).find((o) => o.id === selId);
    return obj?.entity_ref ?? null;
  }

  function renderCompareStrip() {
    const strip = dom.candidateCompareStrip;
    if (!strip) return;
    if (!compareData || !refCandidateId || !activeCandidateId || ctx.getState?.()?.embed) {
      strip.hidden = true;
      strip.replaceChildren();
      return;
    }
    const doc = ctx.document ?? globalThis.document;
    const system = getUnitSystem(ctx.getState?.());
    strip.hidden = false;
    strip.replaceChildren();

    const bar = doc.createElement("div");
    bar.className = "compare-strip-row";

    const title = doc.createElement("div");
    title.className = "compare-strip-title";
    const ghostDot = doc.createElement("span");
    ghostDot.className = "compare-ghost-dot";
    title.append(ghostDot, `${refCandidateId} (ghost) → ${activeCandidateId}`);
    bar.append(title);

    const pills = doc.createElement("div");
    pills.className = "compare-strip-pills";
    if (compareData.fixed_count > 0) {
      const p = doc.createElement("span");
      p.className = "compare-pill compare-pill-good";
      p.textContent = `${compareData.fixed_count} fixed`;
      pills.append(p);
    }
    if (compareData.regressed_count > 0) {
      const p = doc.createElement("span");
      p.className = "compare-pill compare-pill-bad";
      p.textContent = `${compareData.regressed_count} regressed`;
      pills.append(p);
    }
    const fDelta = compareData.metric_deltas?.max_reaction_force_n;
    if (fDelta && Number.isFinite(fDelta.a) && Number.isFinite(fDelta.b)) {
      const p = doc.createElement("span");
      p.className = `compare-pill ${fDelta.delta <= 0 ? "compare-pill-good" : "compare-pill-warn"}`;
      p.textContent = `|F|max ${formatQuantity(fDelta.a, "N", system)} → ${formatQuantity(fDelta.b, "N", system)}${formatDeltaPct(fDelta.delta_pct)}`;
      pills.append(p);
    }
    const lDelta = compareData.objective_deltas?.pipe_length_m;
    if (lDelta && Number.isFinite(lDelta.a) && Number.isFinite(lDelta.b)) {
      const p = doc.createElement("span");
      p.className = "compare-pill";
      p.textContent = `L ${formatQuantity(lDelta.a, "m", system)} → ${formatQuantity(lDelta.b, "m", system)}`;
      pills.append(p);
    }
    bar.append(pills);

    const actions = doc.createElement("div");
    actions.className = "compare-strip-actions";
    const diffBtn = doc.createElement("button");
    diffBtn.type = "button";
    diffBtn.className = "compare-strip-btn";
    diffBtn.textContent = diffDrawerOpen ? "Hide diff" : `Diff (${compareData.changed_line_count ?? 0})`;
    diffBtn.addEventListener("click", () => {
      diffDrawerOpen = !diffDrawerOpen;
      renderCompareStrip();
    });
    const clearBtn = doc.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "compare-strip-btn";
    clearBtn.textContent = "Clear A/B";
    clearBtn.addEventListener("click", () => {
      refCandidateId = null;
      compareData = null;
      diffDrawerOpen = false;
      ctx.setCandidateGhost?.(null);
      renderPanel();
      renderCompareStrip();
    });
    actions.append(diffBtn, clearBtn);
    bar.append(actions);
    strip.append(bar);

    if (diffDrawerOpen) {
      const diffBox = doc.createElement("pre");
      diffBox.className = "compare-diff-pre";
      const diffText = compareData.source_diff || "(No model.py differences)";
      for (const line of diffText.split("\n")) {
        const span = doc.createElement("span");
        let cls = "compare-diff-line";
        if (line.startsWith("+") && !line.startsWith("+++")) cls += " is-add";
        else if (line.startsWith("-") && !line.startsWith("---")) cls += " is-del";
        else if (line.startsWith("@@")) cls += " is-hunk";
        span.className = cls;
        span.textContent = `${line}\n`;
        diffBox.append(span);
      }
      strip.append(diffBox);
    }
  }

  function renderPanel() {
    if (!dom.candidatesSection || !dom.candidatesPanel) return;
    if (!sessionData?.available) {
      dom.candidatesSection.hidden = true;
      dom.candidatesPanel.replaceChildren();
      return;
    }
    const doc = ctx.document ?? globalThis.document;
    const system = getUnitSystem(ctx.getState?.());
    dom.candidatesSection.hidden = false;
    const root = doc.createElement("div");
    root.className = "candidates-room";

    // Header summary: budget + feasible tally.
    const meta = doc.createElement("div");
    meta.className = "cand-meta-bar";
    const tally = doc.createElement("span");
    const total = sessionData.candidates?.length ?? 0;
    const feasible = sessionData.feasible_candidate_ids?.length ?? 0;
    tally.textContent = `${total} candidate${total === 1 ? "" : "s"} · ${feasible} feasible`;
    const budget = doc.createElement("span");
    budget.className = "cand-budget";
    budget.textContent = `${sessionData.solver_calls_used}/${sessionData.max_solver_calls} solves`;
    const filmBtn = doc.createElement("button");
    filmBtn.type = "button";
    filmBtn.className = "cand-film-btn";
    filmBtn.textContent = "Export film";
    filmBtn.title = "Download a self-contained offline Decision Film HTML report";
    filmBtn.addEventListener("click", () => void exportDecisionFilm());
    meta.append(tally, budget, filmBtn);
    root.append(meta);

    // Candidate × Check Matrix.
    const list = doc.createElement("div");
    list.className = "cand-matrix";
    for (const row of sessionData.candidates ?? []) {
      const item = doc.createElement("div");
      item.className = `cand-row${row.id === activeCandidateId ? " is-active" : ""}${row.id === refCandidateId ? " is-ref" : ""}`;

      const selectBtn = doc.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "cand-select-btn";
      selectBtn.title = row.intent || row.id;
      selectBtn.setAttribute("aria-pressed", String(row.id === activeCandidateId));
      selectBtn.addEventListener("click", () => void inspectCandidate(row.id));

      const top = doc.createElement("span");
      top.className = "cand-row-top";
      const idEl = doc.createElement("strong");
      idEl.textContent = row.id;
      const badgeSpec = outcomeTag(row.outcome, row.promoted);
      const badge = doc.createElement("span");
      badge.className = `cand-badge ${badgeSpec.cls}`;
      badge.textContent = badgeSpec.text;
      top.append(idEl, badge);

      const sub = doc.createElement("span");
      sub.className = "cand-row-sub";
      const parts = [`${row.pass_count}✓`];
      if (row.fail_count) parts.push(`${row.fail_count}✗`);
      if (Number.isFinite(row.metrics?.max_reaction_force_n)) {
        parts.push(`|F| ${formatQuantity(row.metrics.max_reaction_force_n, "N", system)}`);
      }
      if (Number.isFinite(row.objectives?.pipe_length_m)) {
        parts.push(`L ${formatQuantity(row.objectives.pipe_length_m, "m", system)}`);
      }
      sub.textContent = parts.join(" · ");
      selectBtn.append(top, sub);

      const refBtn = doc.createElement("button");
      refBtn.type = "button";
      refBtn.className = "cand-ref-btn";
      refBtn.textContent = row.id === refCandidateId ? "Ref A ✓" : "Ref A";
      refBtn.title = `Overlay ${row.id} as translucent amber ghost in 3D for A/B comparison`;
      refBtn.setAttribute("aria-pressed", String(row.id === refCandidateId));
      refBtn.disabled = row.id === activeCandidateId && row.id !== refCandidateId;
      refBtn.addEventListener("click", () => void toggleReference(row.id));

      item.append(selectBtn, refBtn);
      list.append(item);
    }
    root.append(list);

    // Selected candidate diagnosis & Promote button.
    const active = (sessionData.candidates ?? []).find((c) => c.id === activeCandidateId);
    if (active) {
      const diagBox = doc.createElement("div");
      diagBox.className = "cand-detail";
      if (active.intent) {
        const intent = doc.createElement("p");
        intent.className = "cand-intent";
        intent.textContent = active.intent;
        diagBox.append(intent);
      }

      const diag = active.diagnosis;
      if (diag?.governing_failures?.length) {
        const failHead = doc.createElement("div");
        failHead.className = "cand-subhead";
        failHead.textContent = "Governing failures";
        diagBox.append(failHead);
        for (const f of diag.governing_failures.slice(0, 4)) {
          const line = doc.createElement("div");
          line.className = "cand-failure-row";
          const ratio = Number.isFinite(f.exceedance_ratio) ? ` (${f.exceedance_ratio.toFixed(2)}×)` : "";
          const label = doc.createElement("span");
          label.textContent = `${f.constraint_id}${ratio}`;
          line.append(label);
          for (const ref of (f.entity_refs ?? []).slice(0, 2)) {
            const chip = doc.createElement("button");
            chip.type = "button";
            chip.className = "cand-entity-chip";
            chip.textContent = ref;
            chip.addEventListener("click", () => focusEntityRef(ref));
            line.append(chip);
          }
          diagBox.append(line);
        }
      }

      if (diag?.hypotheses_to_test?.length) {
        const hypHead = doc.createElement("div");
        hypHead.className = "cand-subhead";
        hypHead.textContent = "Physics diagnosis";
        diagBox.append(hypHead);
        const ul = doc.createElement("ul");
        ul.className = "cand-hypotheses";
        for (const h of diag.hypotheses_to_test.slice(0, 3)) {
          const li = doc.createElement("li");
          li.textContent = h;
          ul.append(li);
        }
        diagBox.append(ul);
      }

      const promoBtn = doc.createElement("button");
      promoBtn.type = "button";
      promoBtn.className = "cand-promote-btn";
      const feasible = isFeasibleOutcome(active.outcome);
      promoBtn.disabled = busy || !feasible || active.promoted;
      promoBtn.textContent = active.promoted ? `Promoted (${active.id})` : `Promote ${active.id} to model.py`;
      promoBtn.title = feasible
        ? "Write this verified candidate's model.py into the project folder"
        : "Only feasible candidates can be promoted";
      promoBtn.addEventListener("click", () => void promoteActiveCandidate(active.id));
      diagBox.append(promoBtn);
      root.append(diagBox);
    }

    // Human-in-the-loop Steering Form.
    const steer = doc.createElement("div");
    steer.className = "cand-steering";
    const steerHead = doc.createElement("div");
    steerHead.className = "cand-subhead";
    steerHead.textContent = "Engineer steering notes (read by MCP)";
    steer.append(steerHead);

    const selectedRef = steeringEntityRef ?? currentSelectedEntityRef();
    if (selectedRef) {
      const tag = doc.createElement("div");
      tag.className = "cand-steer-tag";
      tag.textContent = `Target: ${selectedRef}`;
      steer.append(tag);
    }

    const form = doc.createElement("form");
    form.className = "cand-steer-form";
    const input = doc.createElement("input");
    input.type = "text";
    input.placeholder = "Add constraint or guidance for agent…";
    input.setAttribute("aria-label", "Engineer steering note for agent");
    const send = doc.createElement("button");
    send.type = "submit";
    send.textContent = "Note";
    send.disabled = busy;
    form.append(input, send);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void submitSteeringNote(input.value, selectedRef);
      input.value = "";
    });
    steer.append(form);

    if (statusNote) {
      const msg = doc.createElement("p");
      msg.className = "cand-status-note";
      msg.textContent = statusNote;
      steer.append(msg);
    }

    const notes = sessionData.steering_notes ?? [];
    if (notes.length) {
      const listEl = doc.createElement("ul");
      listEl.className = "cand-notes-list";
      for (const note of notes.slice(-5).reverse()) {
        const li = doc.createElement("li");
        const prefix = note.entity_ref ? `[${note.entity_ref}] ` : "";
        li.textContent = `${prefix}${note.message}`;
        listEl.append(li);
      }
      steer.append(listEl);
    }
    root.append(steer);

    dom.candidatesPanel.replaceChildren(root);
  }

  return {
    refresh,
    renderPanel,
    renderCompareStrip,
    inspectCandidate,
    toggleReference
  };
}
