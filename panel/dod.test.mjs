// node --test: a ticket's Definition of Done, from fake Jira and GitHub data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dodCheck } from "./dod.mjs";

const doc = (...t) => ({ type: "doc", content: t.map((x) => ({ type: "paragraph", content: [{ type: "text", text: x }] })) });
const issue = (extra = {}) => ({ key: "CBNVX-7", fields: { description: doc("Upload photos."), comment: { comments: [] }, issuelinks: [], ...extra } });
const PR = { repo: "acme/web", number: 3, url: "https://github.com/acme/web/pull/3", state: "MERGED", approvals: ["luis"], title: "CBNVX-7: upload" };

test("everything there: nothing missing, design always for a person", () => {
  const r = dodCheck({
    issue: issue({ description: doc("Behind the media-upload feature flag."), comment: { comments: [{ author: { displayName: "Ana" }, created: "2026-12-16T10:00:00Z", body: doc("Verified in PRE, works ✅") }] } }),
    prs: [PR], details: { [PR.url]: { body: "", files: ["src/upload.ts", "src/upload.test.ts"] } },
  });
  assert.deepEqual(r.items, { pr_merged: "pass", reviewed: "pass", feature_flag: "pass", qa_pre: "pass", tests: "pass", design: "check", no_defect: "pass", follow_ups: "pass" });
  assert.equal(r.done, true);
  assert.equal(r.preComment.author, "Ana");
});

test("what is missing: open PR without approval, no PRE comment, an open bug, a gap without follow-up", () => {
  const r = dodCheck({
    issue: issue({ description: doc("Known gap: no retries yet."), issuelinks: [{ type: { inward: "relates to" }, outwardIssue: { key: "CBNVX-9", fields: { summary: "Crash", status: { name: "Open", statusCategory: { key: "new" } }, issuetype: { name: "Bug" } } } }] }),
    prs: [{ ...PR, state: "OPEN", approvals: [] }], details: { [PR.url]: { body: "", files: ["src/upload.ts"] } },
  });
  assert.deepEqual(r.missing, ["pr_merged", "reviewed", "qa_pre", "no_defect"], "the 'relates' link counts as the follow-up");
  assert.equal(r.items.tests, "check");
  assert.deepEqual(r.defects.map((d) => d.key), ["CBNVX-9"]);
  const gap = dodCheck({ issue: issue({ description: doc("Follow-up: retries.") }), prs: [PR], details: { [PR.url]: { files: [] } } });
  assert.equal(gap.items.follow_ups, "fail");
  assert.equal(dodCheck({ issue: issue({ description: doc("Follow-up: retries in CBNVX-12.") }), prs: [PR], details: {} }).items.follow_ups, "pass");
});

test("no PR, or GitHub didn't answer", () => {
  const none = dodCheck({ issue: issue(), prs: [] });
  assert.equal(none.items.pr_merged, "fail"); assert.equal(none.items.tests, "fail");
  assert.equal(dodCheck({ issue: issue(), prs: [PR], details: { [PR.url]: null } }).items.tests, "unknown");
  assert.equal(dodCheck({ issue: issue({ comment: { comments: [{ body: doc("Tested in prod") }] } }), prs: [PR] }).items.qa_pre, "fail", "prod is not PRE");
});

test("changeRecord: fills what the ticket and its PRs say, leaves the rest (the rollback plan always) for a person", async () => {
  const { changeRecord } = await import("./dod.mjs");
  const dod = dodCheck({
    issue: issue({ description: doc("Known gap: no retries, follow-up CBNVX-12."), comment: { comments: [{ author: { displayName: "Ana" }, created: "2026-12-16T10:00:00Z", body: doc("Verified in PRE with vendor 123, works") }] } }),
    prs: [PR], details: {},
  });
  const r = changeRecord({ dod, summary: "Upload photos", url: "https://acme.atlassian.net/browse/CBNVX-7" });
  assert.match(r.markdown, /^### Change Quality Record — CBNVX-7/);
  assert.match(r.markdown, /Upload photos \(Ticket: https:\/\/acme\.atlassian\.net\/browse\/CBNVX-7\)/);
  assert.match(r.markdown, /https:\/\/github\.com\/acme\/web\/pull\/3 \(merged; approved by luis\)/);
  assert.match(r.markdown, /Verified in PRE by Ana on 2026-12-16: “Verified in PRE with vendor 123, works”/);
  assert.match(r.markdown, /\*\*Rollback plan\*\*\n\n_TO FILL IN_/);
  assert.match(r.markdown, /- Known gap: no retries, follow-up CBNVX-12\./);
  assert.deepEqual(r.todo, ["risk", "env", "rollback"]);
  const empty = changeRecord({ dod: dodCheck({ issue: issue(), prs: [] }), lang: "es" });
  assert.deepEqual(empty.todo, ["summary", "risk", "env", "validation", "rollback"]);
  assert.match(empty.markdown, /Plan de vuelta atrás\*\*\n\n_POR RELLENAR_/);
  assert.match(empty.markdown, /El ticket no menciona ninguno\./);
});
