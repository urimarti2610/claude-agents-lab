// What an open ticket offers first (web/js/ticket-acts.js): one thing, the most pressing.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (f) => fs.readFileSync(new URL("../../web/js/" + f, import.meta.url), "utf8");
const fn = (file, name) => { const src = read(file), i = src.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return src.slice(i, src.indexOf("\n}", i) + 2); };
const { tkNext, whyNot } = new Function("L", "MERGEABLE", `${fn("gh-pr.js", "ghPrVerdict")}\n${fn("ticket-acts.js", "ghMergeWhyNot")}\n${fn("ticket-acts.js", "tkNext")}\nreturn { tkNext, whyNot: ghMergeWhyNot };`)((k) => k, new Set(["CLEAN"]));
const pr = (over = {}) => ({ state: "OPEN", number: 1, gh: { methods: ["squash"] }, mergeState: "CLEAN", ci: { state: "success" }, approvals: ["Ana"], ...over });
const does = (o) => tkNext({ kind: "progress", prs: [], next: "Done", ...o }).do;

test("a ticket nobody started goes to Claude", () => {
  assert.equal(does({ kind: "todo" }), "give");
  assert.equal(does({ kind: "todo", pm: true }), "");
});
test("Claude waiting comes before anything else; working, there is nothing to press", () => {
  assert.equal(does({ task: "waiting", prs: [pr({ conflicts: true })] }), "task");
  assert.equal(does({ task: "working", prs: [pr()] }), "");
});
test("a PR that something stops is fixed, and one that is ready is merged", () => {
  for (const bad of [{ conflicts: true }, { ci: { state: "failure" } }, { changesBy: ["Leo"] }]) assert.equal(does({ prs: [pr(), pr({ number: 2, ...bad })] }), "fix");
  assert.equal(does({ prs: [pr()] }), "merge");
  assert.equal(does({ prs: [pr({ approvals: [], review: "REVIEW_REQUIRED" })] }), "");
  assert.equal(does({ prs: [pr({ draft: true, conflicts: true })] }), "");
  assert.equal(does({ prs: [pr()], pm: true, mine: false }), "", "product sees nothing of GitHub");
});
test("with everything merged it moves on, but only in your part of the path", () => {
  const prs = [pr({ state: "MERGED" })];
  assert.equal(does({ prs }), "move");
  assert.notEqual(does({ prs, task: "idle", mine: false }), "move");
  assert.equal(does({ prs, kind: "ready" }), "test");
  assert.equal(does({ prs, kind: "qa", qa: true, task: "idle" }), "move");
});
test("while GitHub answers, a PR that Jira knows of is not taken for none", () => {
  assert.equal(does({ prs: null, hasPr: true }), "");
  assert.equal(does({ prs: null }), "give");
});
test("a PR that can't be merged says why", () => {
  assert.equal(whyNot(pr()), "");
  assert.equal(whyNot(pr({ draft: true })), "ticket.why_draft");
  assert.equal(whyNot(pr({ mergeState: "BLOCKED" })), "ticket.why_blocked");
  assert.equal(whyNot(pr({ gh: { methods: [] } })), "ticket.why_not_allowed");
});
