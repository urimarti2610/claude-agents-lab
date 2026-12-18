// node --test: a ticket's Definition of Done, from fake Jira and GitHub data, checked against the team's own list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { changeRecord, dodCheck } from "./dod.mjs";
import { parseRules } from "./rules.mjs";

const doc = (...t) => ({ type: "doc", content: t.map((x) => ({ type: "paragraph", content: [{ type: "text", text: x }] })) });
const issue = (extra = {}) => ({ key: "ABC-7", fields: { description: doc("Upload photos."), comment: { comments: [] }, issuelinks: [], ...extra } });
const PR = { repo: "acme/web", number: 3, url: "https://github.com/acme/web/pull/3", state: "MERGED", approvals: ["luis"], title: "ABC-7: upload" };
// A team's document, its own words.
const { dod, record } = parseRules([{ title: "Team", markdown: `# Team

## Definition of Done
- PR merged
- Code reviewed and approved by someone else
- Behind a feature flag if users see it
- Verified in PRE (a comment on the ticket)
- Tests where there is logic
- Matches the design if it is UI
- No open bugs or blockers
- Known gaps have a follow-up ticket

## Change Quality Record
For changes that break a critical journey.
- Change summary
- Why it is high risk
- Environment and test data
- Validation performed
- Rollback plan
- Known gaps and follow-ups
` }]);
const state = (r) => Object.fromEntries(r.items.map((x) => [x.check || x.text, x.state]));

test("everything there: nothing missing, what the panel can't tell is for a person", () => {
  const r = dodCheck({
    issue: issue({ description: doc("Behind the media-upload feature flag."), comment: { comments: [{ author: { displayName: "Ana" }, created: "2026-12-16T10:00:00Z", body: doc("Verified in PRE, works ✅") }] } }),
    prs: [PR], details: { [PR.url]: { body: "", files: ["src/upload.ts", "src/upload.test.ts"] } }, dod,
  });
  assert.deepEqual(state(r), { pr_merged: "pass", reviewed: "pass", feature_flag: "pass", verified_env: "pass", tests: "pass", "Matches the design if it is UI": "check", no_defect: "pass", follow_ups: "pass" });
  assert.equal(r.items[0].text, "PR merged", "the items keep the document's words and order");
  assert.equal(r.done, true);
  assert.deepEqual([r.verified.env, r.verified.author], ["pre", "Ana"]);
});

test("what is missing: open PR without approval, no PRE comment, an open bug, a gap without follow-up", () => {
  const r = dodCheck({
    issue: issue({ description: doc("Known gap: no retries yet."), issuelinks: [{ type: { inward: "relates to" }, outwardIssue: { key: "ABC-9", fields: { summary: "Crash", status: { name: "Open", statusCategory: { key: "new" } }, issuetype: { name: "Bug" } } } }] }),
    prs: [{ ...PR, state: "OPEN", approvals: [] }], details: { [PR.url]: { body: "", files: ["src/upload.ts"] } }, dod,
  });
  assert.deepEqual(r.missing, ["PR merged", "Code reviewed and approved by someone else", "Verified in PRE (a comment on the ticket)", "No open bugs or blockers"], "the 'relates' link counts as the follow-up");
  assert.equal(state(r).tests, "check");
  assert.deepEqual(r.defects.map((d) => d.key), ["ABC-9"]);
  const gap = dodCheck({ issue: issue({ description: doc("Follow-up: retries.") }), prs: [PR], details: { [PR.url]: { files: [] } }, dod });
  assert.equal(state(gap).follow_ups, "fail");
  assert.equal(state(dodCheck({ issue: issue({ description: doc("Follow-up: retries in ABC-12.") }), prs: [PR], details: {}, dod })).follow_ups, "pass");
});

test("no PR, or GitHub didn't answer", () => {
  const none = dodCheck({ issue: issue(), prs: [], dod });
  assert.equal(state(none).pr_merged, "fail"); assert.equal(state(none).tests, "fail");
  assert.equal(state(dodCheck({ issue: issue(), prs: [PR], details: { [PR.url]: null }, dod })).tests, "unknown");
  assert.equal(state(dodCheck({ issue: issue({ comment: { comments: [{ body: doc("Tested in prod") }] } }), prs: [PR], dod })).verified_env, "fail", "prod is not PRE");
});

test("without a Definition of Done in the team's document, nothing is checked", () => {
  const r = dodCheck({ issue: issue(), prs: [PR], dod: null });
  assert.equal(r.defined, false);
  assert.deepEqual([r.items, r.missing, r.done], [[], [], null]);
  // The environment is the one the team names: "staging" here.
  const own = parseRules([{ title: "DoD", markdown: "- Probado en staging por QA\n- Lo revisa producto" }]).dod;
  const s = dodCheck({ issue: issue({ comment: { comments: [{ body: doc("Probado en STAGING, funciona") }] } }), prs: [PR], dod: own });
  assert.deepEqual(s.items.map((x) => x.state), ["pass", "check"]);
});

test("changeRecord: the team's fields, filled with what the ticket and its PRs say; the rest (the rollback plan always) for a person", () => {
  const d = dodCheck({
    issue: issue({ description: doc("Known gap: no retries, follow-up ABC-12."), comment: { comments: [{ author: { displayName: "Ana" }, created: "2026-12-16T10:00:00Z", body: doc("Verified in PRE with vendor 123, works") }] } }),
    prs: [PR], details: {}, dod,
  });
  const r = changeRecord({ dod: d, record, summary: "Upload photos", url: "https://acme.atlassian.net/browse/ABC-7" });
  assert.equal(r.when, "For changes that break a critical journey.");
  assert.match(r.markdown, /^### Change Quality Record — ABC-7/);
  assert.match(r.markdown, /Upload photos \(Ticket: https:\/\/acme\.atlassian\.net\/browse\/ABC-7\)/);
  assert.match(r.markdown, /https:\/\/github\.com\/acme\/web\/pull\/3 \(merged; approved by luis\)/);
  assert.match(r.markdown, /Verified in PRE by Ana on 2026-12-16: “Verified in PRE with vendor 123, works”/);
  assert.match(r.markdown, /\*\*Rollback plan\*\*\n\n_TO FILL IN_/);
  assert.match(r.markdown, /- Known gap: no retries, follow-up ABC-12\./);
  assert.deepEqual(r.todo, ["Why it is high risk", "Environment and test data", "Rollback plan"]);
  const empty = changeRecord({ dod: dodCheck({ issue: issue(), prs: [], dod }), record, lang: "es" });
  assert.deepEqual(empty.todo, ["Change summary", "Why it is high risk", "Environment and test data", "Validation performed", "Rollback plan"]);
  assert.match(empty.markdown, /Rollback plan\*\*\n\n_POR RELLENAR_/);
  assert.match(empty.markdown, /El ticket no menciona ninguno\./);
  assert.equal(changeRecord({ dod: d, record: null }), null, "no record without the team's");
});
