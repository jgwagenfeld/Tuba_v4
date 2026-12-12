import {
  SUBPOINT_NODE_ANY,
  ambiguousSubpointNodeKeys,
  getSubpointLegend,
  getSubpointStationsForSelection,
  subpointNodeBase,
  subpointNodeId,
  subpointNodeLabel
} from "../bodies.js";
import { download } from "../exchange.js";
import { bandEdges, isRangeOverridden } from "../legendScale.js";
import { isModelColorable } from "../modelColoring.js";
import { getActiveField, getComplianceNotice } from "../coloring.js";
import { colorForScalarValue } from "../resultReview.js";
import { REVIEW_STATUSES, dispositionTally, reviewRecordCsv, toReviewRecord } from "../reviewRecord.js";
import { displayUnit, formatScaleSeries, getUnitSystem, toDisplay } from "../units.js";

// The one gate every failure message passes through.
//
// `setStatus(error.message, true)` appeared at six call sites and put whatever
// the rejection carried into the status strip - which is the product's trust
// surface, the one line that answers "is what I am looking at current, and from
// what". A bundle fetch failure rendered "Failed to load /foo/scene.json: 404
// Not Found"; a solve failure rendered the first line of a Python traceback. In
// a tool whose contract is that no number appears without a Code_Aster run
// behind it, an unparsed traceback in the trust surface is a contract failure,
// not a cosmetic one.
//
// So: known failures get a sentence naming the problem and the next step, the
// raw text is kept and offered under Technical details, and anything genuinely
// unrecognised is reported as unrecognised rather than as a stack frame. A
// traceback is never silently discarded - it is where the bug is.
const ERROR_HINTS = [
  [/failed to load .*?(scene\.json|review\.json|metadata)/i, "A review file is missing from this bundle."],
  [/\b(404|not found)\b/i, "That file is not in this bundle. It may be an incomplete export."],
  [/\b(401|403|forbidden|unauthorized)\b/i, "The studio refused this request. Reload the page and sign in again if prompted."],
  [/\b(5\d\d)\b/, "The studio server failed while handling the request. Try again; if it persists the server log has the detail."],
  [/\b(abort|timeout|timed out|networkerror|failed to fetch|load failed)\b/i, "The studio could not be reached. Check that it is still running, then retry."],
  [/websocket|live preview.*(closed|disconnect|invalid)/i, "The live connection to the studio dropped. Reload to reconnect."],
  [/webgl2?/i, "This browser could not start WebGL2. The review report carries the processed result tables."]
];

export function humanizeError(error, context = "") {
  const raw = String(error?.message ?? error ?? "").trim();
  const lead = raw.split("\n").find((line) => line.trim()) ?? "";
  // A traceback's first line is usually the exception type and message; the
  // frames below it are the bug, not the news.
  const looksLikeTraceback = /\n\s+File "|Traceback \(most recent call last\)/.test(raw);
  const oneLine = looksLikeTraceback ? lead : raw;
  for (const [pattern, sentence] of ERROR_HINTS) {
    if (pattern.test(oneLine)) {
      return { message: context ? `${context} ${sentence}` : sentence, detail: raw || null };
    }
  }
  if (!raw) {
    return { message: context ? `${context} The reason was not reported.` : "Something failed, and the reason was not reported.", detail: null };
  }
  return {
    message: context ? `${context} ${oneLine}` : oneLine,
    detail: looksLikeTraceback ? raw : null
  };
}

export async function sourceIdentity(source) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return `sha256:${[...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function showIdentity(element, label, full) {
  element.textContent = full ? `${label} ${full.replace(/^sha256:/, "").slice(0, 12)}` : "";
  element.title = full ? `${label} ${full}` : "";
  if (full) element.setAttribute("aria-label", `${label} ${full}`);
  else element.removeAttribute("aria-label");
}

export function metaLine(text) {
  const line = document.createElement("div");
  line.className = "meta";
  line.textContent = text;
  return line;
}

// A band heading that carries the state it is set to. Uppercase name, mono
// value: the name says which control group this is, the value says what it is
// doing to the scene when the group itself has scrolled out of the pane.
export function railGroup(labelText, stateText = "") {
  const band = document.createElement("div");
  band.className = "rail-group";
  const heading = document.createElement("h2");
  heading.textContent = labelText;
  band.append(heading);
  if (stateText) {
    const state = document.createElement("span");
    state.className = "rail-group-state";
    state.textContent = stateText;
    band.append(state);
  }
  return band;
}

// One label, one control, on one line. The label-above-control stack this
// replaces cost 56px for the same pair, which is what filled the rail. A single
// form control is wrapped so the row label names it; a cluster of controls
// (slider plus button, a row of chips) is not, because a label may only name one
// thing - those carry their own aria-label.
export function propertyRow(labelText, control) {
  const isControl = control.tagName === "SELECT" || control.tagName === "INPUT";
  const row = document.createElement(isControl ? "label" : "div");
  row.className = "prow";
  const name = document.createElement("span");
  name.className = "pname";
  name.textContent = labelText;
  if (isControl) focusKeyFor(control, labelText);
  row.append(name, control);
  return row;
}

// Every panel is replaceChildren()d on render, which destroys whatever the
// reviewer was inside. This is how restoreFocus puts them back.
export function focusKeyFor(control, name) {
  control.dataset.focusKey = `bar:${name}`;
}

export function plainSelect(value, options, onChange) {
  const select = document.createElement("select");
  for (const option of options) {
    const normalized = typeof option === "string" ? { id: option, label: option } : option;
    const element = document.createElement("option");
    element.value = normalized.id;
    element.textContent = normalized.label;
    element.selected = normalized.id === value;
    select.append(element);
  }
  select.title = select.options[select.selectedIndex]?.textContent ?? "";
  select.addEventListener("change", () => onChange(select.value));
  return select;
}

export function glyphIcon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "8");
  svg.setAttribute("height", "9");
  svg.setAttribute("viewBox", "0 0 8 9");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const attributes of name === "pause"
    ? [{ x: "0", width: "3" }, { x: "5", width: "3" }]
    : []) {
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", attributes.x);
    rect.setAttribute("y", "0");
    rect.setAttribute("width", attributes.width);
    rect.setAttribute("height", "9");
    rect.setAttribute("fill", "currentColor");
    svg.append(rect);
  }
  if (name === "play") {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M0 0l8 4.5L0 9z");
    path.setAttribute("fill", "currentColor");
    svg.append(path);
  }
  return svg;
}

export function hexColor(value) {
  return `#${Number(value).toString(16).padStart(6, "0")}`;
}

export function formatPercent(ratio) {
  const value = Number(ratio) * 100;
  if (!Number.isFinite(value)) return "";
  return `${value >= 1 ? value.toFixed(0) : value.toFixed(2)}%`;
}

// The focus key is passed rather than taken from the label, because these labels
// carry their own value ("Displacement vector scale 1.5x") and the unit they are
// denominated in. A key derived from that text changes on the very edit whose
// render it has to survive, so restoreFocus could never find the control again.
export function numericControl(labelText, value, step, onChange, key = labelText) {
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "number";
  input.min = "0";
  input.step = step;
  input.value = String(value);
  focusKeyFor(input, key);
  input.addEventListener("change", () => onChange(input.value));
  label.append(labelText, input);
  return label;
}

// On change, not input. onChange re-renders, and a render replaceChildren()s the
// pane this lives in - so firing per input event destroyed the element under the
// pointer at the drag's first step, and dropped keyboard focus to <body> after
// one arrow press, because these were the only rebuilt controls without a focus
// key. The thumb still tracks the pointer during the drag; the scene catches up
// on release, and the focus key puts the caret back after the render.
export function rangeControl(labelText, value, min, max, step, onChange, key = labelText) {
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  focusKeyFor(input, key);
  input.addEventListener("change", () => onChange(input.value));
  label.append(labelText, input);
  return label;
}

export function formatScale(value) {
  const number = Number(value);
  return Number.isFinite(number) ? String(Math.round(number * 1000) / 1000) : "1";
}

export function appendHighlighted(element, text, match) {
  const usable = match?.field === "name" && match.start >= 0 && match.end <= text.length;
  if (!usable) {
    element.textContent = text;
    return;
  }
  element.append(
    document.createTextNode(text.slice(0, match.start)),
    Object.assign(document.createElement("mark"), { textContent: text.slice(match.start, match.end) }),
    document.createTextNode(text.slice(match.end))
  );
}

export function refLabel(ref) {
  if (typeof ref === "string") return ref;
  return ref?.kind && ref?.id ? `${ref.kind}:${ref.id}` : "";
}

export function isTypingTarget(target) {
  return target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

// where the labels would collide and the edges stop being separable by eye.
export function legendTicks(legend, currentState) {
  const system = getUnitSystem(currentState);
  const edges = bandEdges(legend);
  const values = edges.length <= 9
    ? edges
    : [edges[0], ...edges.filter((_edge, index) => index > 0 && index < edges.length - 1 && index % 2 === 0), edges[edges.length - 1]];
  const ticks = document.createElement("div");
  ticks.className = "legend-ticks";
  ticks.dataset.legendTicks = "";
  const labels = formatScaleSeries(values, legend.unit, system);
  for (const [index, value] of values.entries()) {
    const tick = document.createElement("span");
    tick.textContent = labels[index];
    tick.title = `${toDisplay(value, legend.unit, system)} ${displayUnit(legend.unit, system)}`.trim();
    ticks.append(tick);
  }
  return [ticks];
}

// A member the stress field has no value for is drawn grey - a beam, whose
// Code_Aster stress is not imported - and a grey frame with no word on it read
// as a colouring that had failed.
export function unstressedNote(legend, currentState) {
  const values = legend.overlay?.data?.values;
  if (legend.overlay?.data?.result_type !== "stress" || !values) return [];
  const visible = new Set(currentState.visibleObjectIds ?? []);
  const count = (currentState.objects ?? []).filter((object) =>
    visible.has(object.id) && isModelColorable(object) && !(object.id in values)
  ).length;
  if (count === 0) return [];
  // A frame member's stress is its own field: von Mises does not exist for it.
  const has = (type) => (currentState.resultFields ?? []).some((field) => String(field.overlay_id).includes(`:${type}:`));
  const pointer = has("beam_normal_stress") ? " — see Beam normal stress" : has("internal_forces") ? " — see Section forces" : "";
  const note = document.createElement("div");
  note.className = "legend-scale legend-no-result";
  note.dataset.legendUnstressed = "";
  // The same stripes the scene draws on these members (hatchNoResult): "grey"
  // named a colour the scale itself passes through at mid-range.
  const swatch = document.createElement("span");
  swatch.className = "legend-no-result-swatch";
  swatch.setAttribute("aria-hidden", "true");
  note.append(swatch, `${count} member${count === 1 ? "" : "s"} without a von Mises result${pointer}`);
  return [note];
}

// The scale the ramp is actually reading, stated even when it is the field's own
// range. Simcenter makes the reader choose `Specified` over `Auto` for exactly
// this reason, and the CATI advice is to type round bounds so the band
// increments come out round rather than at 6.7. Once a reviewer has set a
// scale, "which numbers am I looking at" has to be answerable from the legend
// itself - the alternative is a screenshot that does not say.
export function scaleReadout(legend, currentState, isFullArchiveRange = false) {
  const system = getUnitSystem(currentState);
  const overridden = isRangeOverridden(legend);
  const banded = Number(legend.bands) > 0;
  if (!overridden && !banded) {
    return [];
  }
  const row = document.createElement("div");
  row.className = "legend-scale";
  row.dataset.legendScale = "";
  const min = Number(legend.range?.min ?? 0);
  const max = Number(legend.range?.max ?? 0);
  const [low, high] = formatScaleSeries([min, max], legend.unit, system);
  const parts = [`${low} – ${high}`];
  if (banded) {
    parts.push(`${legend.bands} bands`);
  }
  row.textContent = parts.join(" · ");
  if (overridden) {
    row.append(isFullArchiveRange ? " (full archive display range)" : " (set by you)");
  }
  return [row];
}

export function appendViewportKeyRow(bodyLegend, label, color = null, swatchClass = "") {
  const row = document.createElement("div");
  row.className = "body-legend-row";
  if (color || swatchClass) {
    const swatch = document.createElement("span");
    swatch.className = `body-legend-swatch ${swatchClass}`.trim();
    if (color) swatch.style.background = color;
    row.append(swatch);
  }
  const text = document.createElement("span");
  text.textContent = label;
  row.append(text);
  bodyLegend.append(row);
}

// Sampled from the function that actually tints the scene, so the bar cannot
// drift from the colours on screen.
//
// Banded, the stops are doubled at each edge: a linear gradient between two
// colours is smooth across the stop, so a single stop per band renders a
// gradient and the boundaries disappear - which is the entire reason to ask for
// bands. Repeating the stop makes the transition instantaneous, so what the
// viewer sees is the same set of flat regions the model is painted with.
export function scalarRampGradient(legend) {
  const bands = Number(legend?.bands ?? 0);
  if (bands > 0) {
    return bandedRampGradient(legend);
  }
  const min = Number(legend.range?.min ?? 0);
  const max = Number(legend.range?.max ?? 1);
  const stops = [];
  const steps = 12;
  for (let index = 0; index <= steps; index += 1) {
    const ratio = index / steps;
    const colour = colorForScalarValue(min + (max - min) * ratio, legend);
    if (colour === null) continue;
    stops.push(`${hexColor(colour)} ${(ratio * 100).toFixed(0)}%`);
  }
  return stops.length > 1 ? `linear-gradient(90deg, ${stops.join(", ")})` : "none";
}

export function bandedRampGradient(legend) {
  const bandCount = Number(legend.bands);
  const stops = [];
  for (let index = 0; index < bandCount; index += 1) {
    // The colour a band is painted with, straight from the tint function, at
    // that band's own rank. Sampling the band centre instead would put every
    // band inside the middle of the cividis ramp and four bands would come out
    // near-identical.
    const colour = colorForScalarValue(bandColorValue(legend, index), legend);
    if (colour === null) continue;
    const from = ((index / bandCount) * 100).toFixed(2);
    const to = (((index + 1) / bandCount) * 100).toFixed(2);
    stops.push(`${hexColor(colour)} ${from}%`, `${hexColor(colour)} ${to}%`);
  }
  return stops.length > 1 ? `linear-gradient(90deg, ${stops.join(", ")})` : "none";
}

// A value guaranteed to land inside band `index`, whatever the band edges are.
export function bandColorValue(legend, index) {
  const edges = bandEdges(legend);
  const low = edges[Math.min(index, edges.length - 2)] ?? 0;
  const high = edges[Math.min(index + 1, edges.length - 1)] ?? low + 1;
  return (low + high) / 2;
}

// The full Studio owns this notice in its persistent status strip. An embed
// has no status strip, so its legend must carry the same qualification.
export function renderComplianceNotice(viewportLegend, currentState) {
  if (!currentState.embed) return;
  const notice = getComplianceNotice(currentState);
  if (!notice) {
    return;
  }
  const badge = document.createElement("div");
  badge.className = "compliance-notice";
  badge.dataset.complianceNotice = "";
  badge.textContent = `⚠ ${notice}`;
  viewportLegend.append(badge);
}

const ROSETTE_SIZE = 118;
const ROSETTE_STATION_RADIUS = 1.1;
const ROSETTE_MEASURED_RADIUS = 2.4;

export function sectionRosette(profile, currentState) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const pinned = subpointNodeId(currentState) !== SUBPOINT_NODE_ANY;
  const scope = pinned ? ` at ${subpointNodeLabel(subpointNodeId(currentState), { bases: subpointNodeBase(currentState), ambiguous: ambiguousSubpointNodeKeys(currentState) })}` : " across the run";
  svg.setAttribute("viewBox", `0 0 ${ROSETTE_SIZE} ${ROSETTE_SIZE}`);
  svg.setAttribute("width", String(ROSETTE_SIZE));
  svg.setAttribute("height", String(ROSETTE_SIZE));
  svg.setAttribute("class", "section-rosette");
  svg.setAttribute("role", "img");
  svg.setAttribute(
    "aria-label",
    `Pipe section: ${profile.sectors} circumferential sub-point stations across ${profile.layers} wall layers${scope}`
  );

  const centre = ROSETTE_SIZE / 2;
  const outer = centre - 6;
  const inner = outer * 0.62;
  for (const radius of [inner, outer]) {
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", String(centre));
    circle.setAttribute("cy", String(centre));
    circle.setAttribute("r", String(radius));
    circle.setAttribute("class", "rosette-wall");
    svg.append(circle);
  }

  const legend = getSubpointLegend(currentState);
  const byStation = new Map();
  for (const station of getSubpointStationsForSelection(currentState)) {
    const key = `${station.sectorIndex}:${station.layerIndex}`;
    const previous = byStation.get(key);
    if (!previous || station.value > previous.value) byStation.set(key, station);
  }

  const lastSector = Math.max(profile.sectors - 1, 1);
  const lastLayer = Math.max(profile.layers - 1, 1);
  for (let layer = 0; layer < profile.layers; layer += 1) {
    const radius = inner + ((outer - inner) * layer) / lastLayer;
    for (let sector = 0; sector < profile.sectors; sector += 1) {
      // The last sector repeats the first (the grid closes on itself), so it is
      // not drawn twice.
      if (sector === profile.sectors - 1) continue;
      const angle = (2 * Math.PI * sector) / lastSector;
      const measured = byStation.get(`${sector}:${layer}`);
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("cx", (centre + radius * Math.sin(angle)).toFixed(2));
      dot.setAttribute("cy", (centre - radius * Math.cos(angle)).toFixed(2));
      // A reported station has to be findable among the couple of hundred empty
      // ones, so it is drawn larger as well as coloured.
      dot.setAttribute("r", String(measured ? ROSETTE_MEASURED_RADIUS : ROSETTE_STATION_RADIUS));
      dot.setAttribute("class", measured ? "rosette-point" : "rosette-station");
      const colour = measured ? colorForScalarValue(measured.value, legend) : null;
      if (colour !== null) {
        dot.setAttribute("fill", hexColor(colour));
      }
      svg.append(dot);
    }
  }
  return svg;
}

// screenshot - so the export is CSV, and the JSON beside it carries the
// transition history the spreadsheet cannot hold.
export function renderReviewRecordExport(currentState, doc = globalThis.document) {
  const wrapper = doc.createElement("div");
  wrapper.className = "review-record-export";
  const tally = dispositionTally(currentState);
  const summary = doc.createElement("p");
  summary.className = "review-record-summary";
  if (tally.touched === 0) {
    summary.textContent = "No dispositions recorded. Select an issue or result finding to record a decision.";
    wrapper.append(summary);
    return wrapper;
  }
  const parts = REVIEW_STATUSES
    .filter((status) => tally[status.id] > 0)
    .map((status) => `${tally[status.id]} ${status.label.toLowerCase()}`);
  const findings = Object.entries(currentState.reviewDispositions ?? {}).filter(([id, record]) =>
    id.startsWith("finding:") && REVIEW_STATUSES.some((status) => status.id === record?.status)).length;
  const issues = tally.touched - findings;
  const subjects = [
    issues > 0 ? `${issues} issue${issues === 1 ? "" : "s"}` : null,
    findings > 0 ? `${findings} result finding${findings === 1 ? "" : "s"}` : null
  ].filter(Boolean);
  summary.textContent = `${parts.join(" · ")} across ${subjects.join(" and ")}.`;
  wrapper.append(summary);

  if (!currentState.reviewerName) {
    const prompt = doc.createElement("p");
    prompt.className = "review-record-author";
    // Said plainly rather than implied: there is no authentication here, so the
    // name in the record is a claim by the person typing it.
    prompt.textContent = "No reviewer name set, so the exported record is unattributed.";
    wrapper.append(prompt);
  }

  const csv = doc.createElement("button");
  csv.type = "button";
  csv.className = "bar-button";
  csv.dataset.focusKey = "review-record-csv";
  csv.textContent = "Export record (CSV)";
  csv.title = "One row per disposition, with the reviewer, the timestamp and the reason";
  csv.addEventListener("click", () => {
    const record = toReviewRecord(currentState, { at: new Date().toISOString() });
    download(new Blob([reviewRecordCsv(record)], { type: "text/csv;charset=utf-8" }), "review-dispositions.csv");
  });

  const json = doc.createElement("button");
  json.type = "button";
  json.className = "bar-button";
  json.dataset.focusKey = "review-record-json";
  json.textContent = "Export record (JSON)";
  json.title = "The same record with the full transition history";
  json.addEventListener("click", () => {
    const record = toReviewRecord(currentState, { at: new Date().toISOString() });
    download(new Blob([JSON.stringify(record, null, 2)], { type: "application/json;charset=utf-8" }), "review-record.json");
  });

  wrapper.append(csv, json);
  return wrapper;
}

export function isFullArchiveDisplayRange(searchManifest, searchPinnedRanges, currentState) {
  return Boolean(searchManifest && searchPinnedRanges.has(getActiveField(currentState)?.id));
}
