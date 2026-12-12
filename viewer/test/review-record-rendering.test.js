import assert from "node:assert/strict";
import test from "node:test";
import { renderReviewRecordExport } from "../src/app/uiPrimitives.js";

const doc = { createElement: () => ({
  children: [], dataset: {}, append(...nodes) { this.children.push(...nodes); }, addEventListener() {}
}) };

function summary(reviewDispositions = {}, issues = []) {
  const rendered = renderReviewRecordExport({ reviewDispositions, issues }, doc);
  return rendered.children[0].textContent;
}

test("the empty record explains how to record both issues and result findings", () => {
  assert.equal(summary(), "No dispositions recorded. Select an issue or result finding to record a decision.");
});

test("a reviewed result is counted as a finding even when the model has no issues", () => {
  assert.equal(summary({ "finding:Hot:e1": { status: "reviewing" } }), "1 reviewing across 1 result finding.");
});

test("mixed decisions count their actual subjects rather than dividing by current issues", () => {
  assert.equal(summary({
    "issue:removed": { status: "resolved" },
    "finding:Hot:e1": { status: "accepted" },
    "finding:Hot:e2": { status: "accepted" }
  }), "1 resolved · 2 accepted across 1 issue and 2 result findings.");
});

test("invalid legacy statuses do not inflate the recorded subject counts", () => {
  assert.equal(summary({
    "issue:1": { status: "reviewing" },
    "finding:Hot:e1": { status: "unknown" }
  }), "1 reviewing across 1 issue.");
});
