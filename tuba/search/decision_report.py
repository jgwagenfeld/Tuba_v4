"""Self-contained interactive Decision Film & HTML report for agentic design sessions.

Generates a single offline HTML artifact (zero external network/CDN dependencies)
that plays back every evaluated candidate chronologically with:
- Interactive 3D drag-orbit pipe + support + obstacle viewport (with translucent
  amber Reference-A ghost overlay and thermal deformation exaggeration)
- Play / Pause / Prev / Next decision-film scrubber
- Candidate x Check matrix, governing failures, and physics/hydraulic diagnosis
- Side-by-side A/B metric deltas and syntax-colored unified ``model.py`` diffs
- Recorded engineer steering notes and SHA-256 history provenance
"""

from __future__ import annotations

import html
import json
from pathlib import Path
from typing import Any

from .artifacts import ArtifactStore, no_links
from .contracts import json_copy
from .history import History
from .session import (
    _open_session,
    _source_text_for_candidate,
    candidate_centerline_geometry,
    compare_design_candidates,
    inspect_design_session,
)


def _candidate_obstacles(archive: ArtifactStore, snapshot_row: dict[str, Any]) -> list[dict[str, Any]]:
    build = snapshot_row.get("build") or {}
    model_ref = build.get("model_ref")
    if not model_ref:
        return []
    path = archive.path(model_ref)
    if not path.is_file():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    out: list[dict[str, Any]] = []
    for obs in raw.get("obstacles") or ():
        if not isinstance(obs, dict):
            continue
        if obs.get("min_point") and obs.get("max_point"):
            out.append(
                {
                    "id": str(obs.get("id", "obstacle")),
                    "type": str(obs.get("type", "cuboid")),
                    "min_point": [float(v) for v in obs["min_point"][:3]],
                    "max_point": [float(v) for v in obs["max_point"][:3]],
                }
            )
    return out


def build_decision_film_payload(session_dir: str | Path) -> dict[str, Any]:
    """Assemble the complete JSON data model embedded in the Decision Film HTML."""
    archive, root = _open_session(session_dir)
    matrix = inspect_design_session(root)

    with History.open(archive.path("history.sqlite3"), readonly=True) as history:
        cand_map = {c.id: c for c in history.candidates()}

    from .export import inspect_history

    raw_snap = inspect_history(root)
    raw_by_id = {c["id"]: c for c in raw_snap["candidates"]}

    geometries: dict[str, Any] = {}
    sources: dict[str, str] = {}
    obstacles: dict[str, list[dict[str, Any]]] = {}
    comparisons: dict[str, Any] = {}

    cand_ids = [c["id"] for c in matrix["candidates"]]
    for cid in cand_ids:
        geometries[cid] = candidate_centerline_geometry(root, cid)
        sources[cid] = _source_text_for_candidate(archive, cand_map[cid]) if cid in cand_map else ""
        obstacles[cid] = _candidate_obstacles(archive, raw_by_id.get(cid, {}))

    # Precompute baseline->each and parent->child comparisons for instant offline switching.
    pairs: set[tuple[str, str]] = set()
    if cand_ids:
        first_id = cand_ids[0]
        for row in matrix["candidates"]:
            cid = row["id"]
            if cid != first_id:
                pairs.add((first_id, cid))
            for pid in row.get("parent_ids") or ():
                if pid in geometries and pid != cid:
                    pairs.add((pid, cid))
        # For small sessions (<= 10 candidates), precompute all ordered pairs.
        if len(cand_ids) <= 10:
            for a in cand_ids:
                for b in cand_ids:
                    if a != b:
                        pairs.add((a, b))

    for a, b in sorted(pairs):
        try:
            comp = compare_design_candidates(root, a, b, include_geometry=False)
            comparisons[f"{a}->{b}"] = comp
        except ValueError:
            continue

    return json_copy(
        {
            "schema": "tuba.search.decision_film.v1",
            "session": matrix,
            "geometries": geometries,
            "obstacles": obstacles,
            "sources": sources,
            "comparisons": comparisons,
        }
    )


def render_decision_film_html(payload: dict[str, Any]) -> str:
    """Render a standalone, offline interactive Decision Film HTML document."""
    session = payload.get("session") or {}
    title = str(session.get("title") or session.get("project_name") or "Tuba Agentic Design Decision Film")
    safe_title = html.escape(title)
    # Escape closing script sequences cleanly for inline JSON embedding.
    embedded_json = json.dumps(payload, allow_nan=False).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{safe_title} — Tuba Decision Film</title>
<style>
:root {{
  --bg: #0f1419;
  --surface: #171e25;
  --surface-2: #1f2933;
  --line: #2d3a46;
  --text: #eef3f7;
  --muted: #9aa9b8;
  --accent: #38bdf8;
  --pass: #2ed3a3;
  --fail: #f45b69;
  --warn: #f0b429;
  --mono: ui-monospace, "IBM Plex Mono", Consolas, monospace;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}}
* {{ box-sizing: border-box; }}
html, body {{ margin: 0; height: 100%; background: var(--bg); color: var(--text); font-family: var(--sans); font-size: 13px; }}
.shell {{ display: grid; grid-template-rows: auto 1fr auto; height: 100vh; overflow: hidden; }}
header {{
  display: flex; align-items: center; justify-content: space-between; gap: 1rem;
  padding: 0.6rem 1rem; border-bottom: 1px solid var(--line); background: var(--surface);
}}
header h1 {{ margin: 0; font-size: 0.95rem; font-weight: 650; letter-spacing: 0.02em; }}
.header-meta {{ display: flex; gap: 0.7rem; align-items: center; font-family: var(--mono); font-size: 0.72rem; color: var(--muted); }}
.pill {{
  display: inline-flex; align-items: center; gap: 0.25rem; padding: 0.14rem 0.45rem;
  border-radius: 999px; border: 1px solid var(--line); font-family: var(--mono); font-size: 0.68rem; font-weight: 600;
}}
.pill.pass {{ border-color: rgba(46,211,163,0.45); color: var(--pass); background: rgba(46,211,163,0.1); }}
.pill.fail {{ border-color: rgba(244,91,105,0.45); color: var(--fail); background: rgba(244,91,105,0.1); }}
.pill.warn {{ border-color: rgba(240,180,41,0.45); color: var(--warn); background: rgba(240,180,41,0.12); }}
.pill.accent {{ border-color: rgba(56,189,248,0.45); color: var(--accent); background: rgba(56,189,248,0.12); }}
main {{ display: grid; grid-template-columns: 310px minmax(0, 1fr) 390px; min-height: 0; overflow: hidden; }}
aside, .inspector {{ overflow-y: auto; padding: 0.75rem; background: var(--surface); display: flex; flex-direction: column; gap: 0.75rem; }}
aside {{ border-right: 1px solid var(--line); }}
.inspector {{ border-left: 1px solid var(--line); }}
.stage {{ position: relative; display: flex; flex-direction: column; min-width: 0; background: radial-gradient(circle at 50% 35%, #19232d 0%, #0e1318 100%); }}
canvas {{ width: 100%; height: 100%; display: block; cursor: grab; }}
canvas:active {{ cursor: grabbing; }}
.section-title {{
  font-size: 0.66rem; font-weight: 700; letter-spacing: 0.09em; text-transform: uppercase;
  color: var(--muted); margin: 0 0 0.35rem 0;
}}
.cand-list {{ display: grid; gap: 0.35rem; }}
.cand-card {{
  display: grid; grid-template-columns: 1fr auto; gap: 0.3rem; padding: 0.45rem 0.55rem;
  border: 1px solid var(--line); border-radius: 6px; background: var(--surface-2); cursor: pointer;
}}
.cand-card.active {{ border-color: var(--accent); background: #16303d; }}
.cand-card.ref {{ box-shadow: inset 3px 0 0 var(--warn); }}
.cand-card strong {{ font-family: var(--mono); font-size: 0.78rem; }}
.cand-sub {{ font-family: var(--mono); font-size: 0.67rem; color: var(--muted); margin-top: 0.15rem; }}
button {{
  background: var(--surface-2); color: var(--text); border: 1px solid var(--line); border-radius: 5px;
  padding: 0.25rem 0.5rem; font-family: var(--mono); font-size: 0.68rem; cursor: pointer;
}}
button:hover {{ border-color: var(--accent); color: var(--accent); }}
button.active {{ border-color: var(--warn); color: var(--warn); background: rgba(240,180,41,0.14); }}
.viewport-hud {{
  position: absolute; top: 0.75rem; left: 0.75rem; right: 0.75rem;
  display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; justify-content: space-between; pointer-events: none;
}}
.hud-box {{
  pointer-events: auto; display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center;
  padding: 0.35rem 0.6rem; border-radius: 7px; background: rgba(15,20,25,0.88);
  border: 1px solid rgba(255,255,255,0.12); backdrop-filter: blur(8px);
}}
.playback-bar {{
  display: flex; align-items: center; gap: 0.6rem; padding: 0.5rem 1rem;
  border-top: 1px solid var(--line); background: var(--surface); font-family: var(--mono); font-size: 0.72rem;
}}
.playback-bar input[type="range"] {{ flex: 1; accent-color: var(--accent); }}
.hypo-list, .note-list {{ margin: 0; padding-left: 1.05rem; display: grid; gap: 0.3rem; font-size: 0.74rem; line-height: 1.42; }}
.check-table {{ width: 100%; border-collapse: collapse; font-family: var(--mono); font-size: 0.67rem; }}
.check-table th, .check-table td {{ padding: 0.24rem 0.3rem; border-bottom: 1px solid var(--line); text-align: left; }}
.check-table th {{ color: var(--muted); font-weight: 600; }}
.v-pass {{ color: var(--pass); }}
.v-fail {{ color: var(--fail); font-weight: 700; }}
.v-unknown {{ color: var(--warn); }}
pre.diff {{
  margin: 0; padding: 0.5rem; max-height: 240px; overflow: auto; border-radius: 6px;
  border: 1px solid var(--line); background: #0c1116; font-family: var(--mono); font-size: 0.67rem; line-height: 1.4;
}}
.diff-line {{ display: block; }}
.diff-add {{ color: #7ee2b8; background: rgba(46,211,163,0.11); }}
.diff-del {{ color: #ff9c9c; background: rgba(244,91,105,0.13); }}
.diff-hunk {{ color: var(--accent); }}
.disclaimer {{ font-size: 0.67rem; color: var(--muted); line-height: 1.38; border-top: 1px solid var(--line); padding-top: 0.5rem; }}
@media (max-width: 1120px) {{ main {{ grid-template-columns: 260px 1fr; }} .inspector {{ display: none; }} }}
</style>
</head>
<body>
<div class="shell">
  <header>
    <div>
      <h1 id="title">{safe_title}</h1>
    </div>
    <div class="header-meta" id="header-meta"></div>
  </header>
  <main>
    <aside>
      <div>
        <h2 class="section-title">Candidate Timeline</h2>
        <div class="cand-list" id="cand-list"></div>
      </div>
      <div>
        <h2 class="section-title">Engineer Steering Notes</h2>
        <ul class="note-list" id="note-list"></ul>
      </div>
      <div class="disclaimer">
        Verified solver outputs are imported from sealed session archives. Passing declared checks or user-supplied reference stress ratios does not constitute piping-code compliance certification.
      </div>
    </aside>
    <section class="stage">
      <canvas id="canvas"></canvas>
      <div class="viewport-hud">
        <div class="hud-box" id="compare-hud"></div>
        <div class="hud-box">
          <button type="button" id="btn-deform">Deformed: 10x</button>
          <button type="button" id="btn-reset-cam">Reset View</button>
        </div>
      </div>
    </section>
    <section class="inspector">
      <div>
        <h2 class="section-title">Candidate Intent &amp; Physics Diagnosis</h2>
        <p id="cand-intent" style="margin:0 0 0.45rem 0; color:var(--text); line-height:1.4;"></p>
        <ul class="hypo-list" id="hypo-list"></ul>
      </div>
      <div>
        <h2 class="section-title">Unified model.py Diff (Ref A → Active)</h2>
        <pre class="diff" id="diff-box"></pre>
      </div>
      <div>
        <h2 class="section-title">Evaluated Checks</h2>
        <table class="check-table">
          <thead><tr><th>Check</th><th>Measured</th><th>Limit</th><th>Status</th></tr></thead>
          <tbody id="check-body"></tbody>
        </table>
      </div>
    </section>
  </main>
  <div class="playback-bar">
    <button type="button" id="btn-play">▶ Play Film</button>
    <button type="button" id="btn-prev">◀ Prev</button>
    <button type="button" id="btn-next">Next ▶</button>
    <input type="range" id="scrubber" min="0" max="0" value="0" />
    <span id="frame-label">Frame 0 / 0</span>
  </div>
</div>
<script id="decision-data" type="application/json">{embedded_json}</script>
<script>
(() => {{
  const DATA = JSON.parse(document.getElementById("decision-data").textContent);
  const session = DATA.session || {{}};
  const candidates = session.candidates || [];
  let activeIdx = Math.max(0, candidates.findIndex(c => c.promoted));
  if (activeIdx < 0) activeIdx = Math.max(0, candidates.length - 1);
  let refId = candidates.length > 1 ? candidates[0].id : null;
  if (candidates[activeIdx] && refId === candidates[activeIdx].id) refId = null;

  const DEFORM_STEPS = [0, 5, 10, 25];
  let deformIdx = 2;
  let playing = false;
  let playTimer = null;

  // Orbit camera state
  let yaw = 0.72, pitch = 0.52, zoom = 1.0, dragging = false, lastX = 0, lastY = 0;

  const canvas = document.getElementById("canvas");
  const ctx = canvas.getContext("2d");

  function fmtVal(v, unit) {{
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    if (unit === "N" && Math.abs(v) >= 1000) return (v / 1000).toFixed(2) + " kN";
    if (unit === "N m" && Math.abs(v) >= 1000) return (v / 1000).toFixed(2) + " kN·m";
    if (unit === "Pa" && Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1) + " MPa";
    if (unit === "Pa" && Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + " kPa";
    if (unit === "m" && Math.abs(v) < 0.5) return (v * 1000).toFixed(1) + " mm";
    return Number(v).toPrecision(4) + (unit ? " " + unit : "");
  }}

  function outcomeClass(outcome) {{
    if (outcome === "feasible_retained" || outcome === "selected" || outcome === "feasible_not_selected") return "pass";
    if (outcome === "rejected_constraint") return "fail";
    return "warn";
  }}

  function getComp(a, b) {{
    if (!a || !b || a === b) return null;
    return (DATA.comparisons || {{}})[`${{a}}->${{b}}`] || null;
  }}

  function renderHeader() {{
    const meta = document.getElementById("header-meta");
    const feas = (session.feasible_candidate_ids || []).length;
    meta.innerHTML = "";
    const items = [
      `${{candidates.length}} candidates · ${{feas}} feasible`,
      `${{session.solver_calls_used ?? 0}}/${{session.max_solver_calls ?? 0}} Code_Aster solves`,
      `history:${{(session.history_digest || "").slice(0, 10)}}`
    ];
    for (const txt of items) {{
      const s = document.createElement("span");
      s.className = "pill";
      s.textContent = txt;
      meta.append(s);
    }}
  }}

  function renderNotes() {{
    const list = document.getElementById("note-list");
    list.innerHTML = "";
    const notes = session.steering_notes || [];
    if (!notes.length) {{
      const li = document.createElement("li");
      li.style.color = "var(--muted)";
      li.textContent = "No steering notes recorded in this session.";
      list.append(li);
      return;
    }}
    for (const n of notes) {{
      const li = document.createElement("li");
      const tag = n.entity_ref ? `[${{n.entity_ref}}] ` : "";
      li.textContent = `${{tag}}${{n.message}}`;
      list.append(li);
    }}
  }}

  function renderList() {{
    const list = document.getElementById("cand-list");
    list.innerHTML = "";
    candidates.forEach((c, idx) => {{
      const card = document.createElement("div");
      card.className = "cand-card" + (idx === activeIdx ? " active" : "") + (c.id === refId ? " ref" : "");
      card.onclick = () => {{
        activeIdx = idx;
        if (refId === c.id) refId = idx > 0 ? candidates[0].id : null;
        renderAll();
      }};
      const left = document.createElement("div");
      const titleRow = document.createElement("div");
      titleRow.style.display = "flex";
      titleRow.style.gap = "0.4rem";
      titleRow.style.alignItems = "center";
      const strong = document.createElement("strong");
      strong.textContent = c.id;
      const badge = document.createElement("span");
      badge.className = "pill " + (c.promoted ? "accent" : outcomeClass(c.outcome));
      badge.textContent = c.promoted ? "PROMOTED" : (c.outcome === "feasible_retained" ? "PASS" : c.outcome === "rejected_constraint" ? "FAIL" : c.outcome);
      titleRow.append(strong, badge);

      const sub = document.createElement("div");
      sub.className = "cand-sub";
      const parts = [`${{c.pass_count}}✓`];
      if (c.fail_count) parts.push(`${{c.fail_count}}✗`);
      if (c.metrics?.max_reaction_force_n != null) parts.push(`|F| ${{fmtVal(c.metrics.max_reaction_force_n, "N")}}`);
      if (c.objectives?.pipe_length_m != null) parts.push(`L ${{c.objectives.pipe_length_m.toFixed(1)}} m`);
      sub.textContent = parts.join(" · ");
      left.append(titleRow, sub);

      const refBtn = document.createElement("button");
      refBtn.type = "button";
      refBtn.className = c.id === refId ? "active" : "";
      refBtn.textContent = c.id === refId ? "Ref A ✓" : "Ref A";
      refBtn.disabled = idx === activeIdx && c.id !== refId;
      refBtn.onclick = (e) => {{
        e.stopPropagation();
        refId = (refId === c.id) ? null : c.id;
        renderAll();
      }};
      card.append(left, refBtn);
      list.append(card);
    }});
  }}

  function renderInspector() {{
    const c = candidates[activeIdx];
    const intentEl = document.getElementById("cand-intent");
    const hypoEl = document.getElementById("hypo-list");
    const checkBody = document.getElementById("check-body");
    const diffBox = document.getElementById("diff-box");
    const hud = document.getElementById("compare-hud");

    hypoEl.innerHTML = "";
    checkBody.innerHTML = "";
    diffBox.innerHTML = "";
    hud.innerHTML = "";
    if (!c) return;

    intentEl.textContent = c.intent || "(No intent text)";
    const hypos = c.diagnosis?.hypotheses_to_test || [];
    for (const h of hypos) {{
      const li = document.createElement("li");
      li.textContent = h;
      hypoEl.append(li);
    }}

    for (const chk of c.checks || []) {{
      const tr = document.createElement("tr");
      const td1 = document.createElement("td"); td1.textContent = chk.constraint_id;
      const td2 = document.createElement("td"); td2.textContent = fmtVal(chk.measured_value, chk.unit);
      const td3 = document.createElement("td"); td3.textContent = fmtVal(chk.limit, chk.unit);
      const td4 = document.createElement("td"); td4.className = "v-" + chk.verdict; td4.textContent = chk.verdict.toUpperCase();
      tr.append(td1, td2, td3, td4);
      checkBody.append(tr);
    }}

    const comp = getComp(refId, c.id);
    if (comp) {{
      const head = document.createElement("span");
      head.style.fontFamily = "var(--mono)";
      head.style.fontSize = "0.72rem";
      head.innerHTML = `<span style="color:var(--warn)">●</span> ${{refId}} (ghost) → <strong>${{c.id}}</strong>`;
      hud.append(head);
      if (comp.fixed_count > 0) {{
        const p = document.createElement("span");
        p.className = "pill pass";
        p.textContent = `${{comp.fixed_count}} fixed`;
        hud.append(p);
      }}
      if (comp.regressed_count > 0) {{
        const p = document.createElement("span");
        p.className = "pill fail";
        p.textContent = `${{comp.regressed_count}} regressed`;
        hud.append(p);
      }}
      const fD = comp.metric_deltas?.max_reaction_force_n;
      if (fD && fD.a != null && fD.b != null) {{
        const p = document.createElement("span");
        p.className = "pill " + (fD.delta <= 0 ? "pass" : "warn");
        const pct = fD.delta_pct != null ? ` (${{fD.delta_pct > 0 ? "+" : ""}}${{fD.delta_pct.toFixed(1)}}%)` : "";
        p.textContent = `|F| ${{fmtVal(fD.a, "N")}} → ${{fmtVal(fD.b, "N")}}${{pct}}`;
        hud.append(p);
      }}
      const lines = (comp.source_diff || "(No model.py diff)").split("\\n");
      for (const ln of lines) {{
        const sp = document.createElement("span");
        sp.className = "diff-line" + (ln.startsWith("+") && !ln.startsWith("+++") ? " diff-add" : ln.startsWith("-") && !ln.startsWith("---") ? " diff-del" : ln.startsWith("@@") ? " diff-hunk" : "");
        sp.textContent = ln;
        diffBox.append(sp);
      }}
    }} else {{
      const head = document.createElement("span");
      head.style.fontFamily = "var(--mono)";
      head.style.fontSize = "0.72rem";
      head.textContent = `Viewing ${{c.id}} · Select another candidate's Ref A to overlay 3D ghost diff`;
      hud.append(head);
      diffBox.textContent = (DATA.sources || {{}})[c.id] || "(Source unavailable)";
    }}
  }}

  function renderPlayback() {{
    const scrubber = document.getElementById("scrubber");
    scrubber.max = String(Math.max(0, candidates.length - 1));
    scrubber.value = String(activeIdx);
    const cur = candidates[activeIdx];
    document.getElementById("frame-label").textContent = `Frame ${{activeIdx + 1}} / ${{candidates.length}} · ${{cur ? cur.id : ""}}`;
    document.getElementById("btn-play").textContent = playing ? "⏸ Pause" : "▶ Play Film";
    document.getElementById("btn-deform").textContent = `Deformed: ${{DEFORM_STEPS[deformIdx]}}x`;
  }}

  // Lightweight 3D projection + drag-orbit renderer
  function project(pt, center, scale, w, h) {{
    const x = pt[0] - center[0], y = pt[1] - center[1], z = pt[2] - center[2];
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const rx = x * cy - y * sy;
    const ry = x * sy + y * cy;
    const rz = z;
    const py = ry * sp + rz * cp;
    return [w * 0.5 + rx * scale, h * 0.52 - py * scale, ry * cp - rz * sp];
  }}

  function drawScene() {{
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {{
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }}
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = rect.width, h = rect.height;
    ctx.clearRect(0, 0, w, h);

    const active = candidates[activeIdx];
    if (!active) return;
    const geomB = (DATA.geometries || {{}})[active.id];
    const geomA = refId ? (DATA.geometries || {{}})[refId] : null;
    const obsList = (DATA.obstacles || {{}})[active.id] || [];

    const allPts = [];
    for (const g of [geomA, geomB]) {{
      if (!g) continue;
      for (const s of g.segments || []) {{
        allPts.push(...(s.cold_points || []));
      }}
    }}
    for (const o of obsList) {{
      allPts.push(o.min_point, o.max_point);
    }}
    if (!allPts.length) return;

    const minP = [0, 1, 2].map(i => Math.min(...allPts.map(p => p[i])));
    const maxP = [0, 1, 2].map(i => Math.max(...allPts.map(p => p[i])));
    const center = [0, 1, 2].map(i => 0.5 * (minP[i] + maxP[i]));
    const span = Math.max(1.0, Math.hypot(maxP[0] - minP[0], maxP[1] - minP[1], maxP[2] - minP[2]));
    const scale = (Math.min(w, h) * 0.62 / span) * zoom;

    // Ground grid
    ctx.strokeStyle = "rgba(154,169,184,0.1)";
    ctx.lineWidth = 1;
    const gZ = minP[2];
    const step = Math.max(1, Math.round(span / 8));
    for (let x = Math.floor(minP[0] - step); x <= Math.ceil(maxP[0] + step); x += step) {{
      const p1 = project([x, minP[1] - step, gZ], center, scale, w, h);
      const p2 = project([x, maxP[1] + step, gZ], center, scale, w, h);
      ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
    }}
    for (let y = Math.floor(minP[1] - step); y <= Math.ceil(maxP[1] + step); y += step) {{
      const p1 = project([minP[0] - step, y, gZ], center, scale, w, h);
      const p2 = project([maxP[0] + step, y, gZ], center, scale, w, h);
      ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
    }}

    // Obstacles (wireframe + translucent fill)
    const edges = [[0,1],[1,3],[3,2],[2,0],[4,5],[5,7],[7,6],[6,4],[0,4],[1,5],[2,6],[3,7]];
    for (const o of obsList) {{
      const [x0,y0,z0] = o.min_point, [x1,y1,z1] = o.max_point;
      const verts = [[x0,y0,z0],[x1,y0,z0],[x0,y1,z0],[x1,y1,z0],[x0,y0,z1],[x1,y0,z1],[x0,y1,z1],[x1,y1,z1]];
      const proj = verts.map(v => project(v, center, scale, w, h));
      ctx.strokeStyle = "rgba(148,163,184,0.45)";
      ctx.lineWidth = 1.2;
      for (const [i, j] of edges) {{
        ctx.beginPath(); ctx.moveTo(proj[i][0], proj[i][1]); ctx.lineTo(proj[j][0], proj[j][1]); ctx.stroke();
      }}
      const lbl = project([(x0+x1)/2, (y0+y1)/2, z1 + 0.15], center, scale, w, h);
      ctx.fillStyle = "rgba(180,196,212,0.75)";
      ctx.font = "11px ui-monospace, monospace";
      ctx.fillText(o.id, lbl[0] - 24, lbl[1]);
    }}

    const dScale = DEFORM_STEPS[deformIdx];
    function drawPipe(geom, color, dashed, widthFactor) {{
      if (!geom) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineCap = "round";
      if (dashed) ctx.setLineDash([7, 5]);
      for (const seg of geom.segments || []) {{
        const pts = seg.cold_points || [];
        if (pts.length < 2) continue;
        const disp = seg.displacements;
        const p1 = disp ? pts[0].map((v, i) => v + disp[0][i] * dScale) : pts[0];
        const p2 = disp ? pts[1].map((v, i) => v + disp[1][i] * dScale) : pts[1];
        const a = project(p1, center, scale, w, h);
        const b = project(p2, center, scale, w, h);
        ctx.lineWidth = Math.max(3, (seg.radius_m || 0.05) * 2 * scale * widthFactor);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }}
      ctx.setLineDash([]);
      for (const sup of geom.supports || []) {{
        const sp = project(sup.point, center, scale, w, h);
        ctx.fillStyle = dashed ? "rgba(240,180,41,0.55)" : (sup.type === "anchor" ? "#f45b69" : "#2ed3a3");
        ctx.beginPath(); ctx.arc(sp[0], sp[1], dashed ? 4 : 5.5, 0, Math.PI * 2); ctx.fill();
      }}
      ctx.restore();
    }}

    if (geomA) drawPipe(geomA, "rgba(240,180,41,0.45)", true, 1.0);
    if (dScale > 0 && geomB?.has_displacements) {{
      // Faint undeformed shadow
      const prev = deformIdx; deformIdx = 0;
      drawPipe(geomB, "rgba(56,189,248,0.22)", true, 0.7);
      deformIdx = prev;
    }}
    const activeColor = outcomeClass(active.outcome) === "pass" ? "#38bdf8" : "#f45b69";
    drawPipe(geomB, activeColor, false, 1.15);
  }}

  function renderAll() {{
    renderHeader();
    renderNotes();
    renderList();
    renderInspector();
    renderPlayback();
    drawScene();
  }}

  function togglePlay() {{
    playing = !playing;
    if (playTimer) {{ clearInterval(playTimer); playTimer = null; }}
    if (playing && candidates.length > 1) {{
      playTimer = setInterval(() => {{
        activeIdx = (activeIdx + 1) % candidates.length;
        if (refId === candidates[activeIdx].id) refId = activeIdx > 0 ? candidates[0].id : null;
        renderAll();
      }}, 2600);
    }}
    renderPlayback();
  }}

  document.getElementById("btn-play").onclick = togglePlay;
  document.getElementById("btn-prev").onclick = () => {{ activeIdx = (activeIdx - 1 + candidates.length) % Math.max(1, candidates.length); renderAll(); }};
  document.getElementById("btn-next").onclick = () => {{ activeIdx = (activeIdx + 1) % Math.max(1, candidates.length); renderAll(); }};
  document.getElementById("scrubber").oninput = (e) => {{ activeIdx = Number(e.target.value); renderAll(); }};
  document.getElementById("btn-deform").onclick = () => {{ deformIdx = (deformIdx + 1) % DEFORM_STEPS.length; renderPlayback(); drawScene(); }};
  document.getElementById("btn-reset-cam").onclick = () => {{ yaw = 0.72; pitch = 0.52; zoom = 1.0; drawScene(); }};

  canvas.addEventListener("pointerdown", (e) => {{ dragging = true; lastX = e.clientX; lastY = e.clientY; canvas.setPointerCapture(e.pointerId); }});
  canvas.addEventListener("pointermove", (e) => {{
    if (!dragging) return;
    yaw += (e.clientX - lastX) * 0.01;
    pitch = Math.max(-1.45, Math.min(1.45, pitch + (e.clientY - lastY) * 0.01));
    lastX = e.clientX; lastY = e.clientY;
    drawScene();
  }});
  canvas.addEventListener("pointerup", () => {{ dragging = false; }});
  canvas.addEventListener("wheel", (e) => {{
    e.preventDefault();
    zoom = Math.max(0.35, Math.min(4.0, zoom * (e.deltaY > 0 ? 0.9 : 1.12)));
    drawScene();
  }}, {{ passive: false }});
  window.addEventListener("resize", drawScene);
  window.addEventListener("keydown", (e) => {{
    if (e.key === "ArrowRight") {{ activeIdx = (activeIdx + 1) % Math.max(1, candidates.length); renderAll(); }}
    else if (e.key === "ArrowLeft") {{ activeIdx = (activeIdx - 1 + candidates.length) % Math.max(1, candidates.length); renderAll(); }}
    else if (e.key === " ") {{ e.preventDefault(); togglePlay(); }}
  }});

  renderAll();
}})();
</script>
</body>
</html>
"""


def export_decision_report(
    session_dir: str | Path,
    output_path: str | Path | None = None,
) -> dict[str, Any]:
    """Write a self-contained Decision Film HTML report for *session_dir*."""
    archive, root = _open_session(session_dir)
    dest = Path(output_path).resolve() if output_path is not None else (root / "decision_report.html").resolve()
    no_links(dest.parent)
    payload = build_decision_film_payload(root)
    html_text = render_decision_film_html(payload)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(html_text, encoding="utf-8")
    return json_copy(
        {
            "status": "exported",
            "path": str(dest),
            "size_bytes": dest.stat().st_size,
            "candidate_count": len((payload.get("session") or {}).get("candidates") or ()),
            "session_id": (payload.get("session") or {}).get("session_id"),
        }
    )
