// node --test: the team's Targets table, sprint health rebuilt from the changelog, velocity and the ready check, with fake data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTargets, targetValue, memberAt, categoryAt, sprintHealth, velocityOf, readyCheck, nextSprint, createHealth } from "./health.mjs";
import { parseRules } from "./rules.mjs";

const TEAM = `# VX Carbon — Team settings

## Settings
- Language: English

## Targets

| Key | Value | Source |
| --- | --- | --- |
| delivered_vs_committed_min | 80% | Ways of Working |
| carry_over_max | 20% of commitment | Ways of Working |
| added_mid_sprint_max | 10% of commitment | Ways of Working |
| tech_debt_share | 15% of sprint | Ways of Working, rule 5 |
| velocity_window | last 3 sprints, adjusted to working days | Ways of Working, rule 3 |
| ready_buffer | 1–1.5 sprints of estimated work | Ways of Working |
| max_estimate_before_split | 8 points | Definition of Ready |
| first_reply_urgent / other | 1 h / 2 h | Ways of Working › Communication |

## Jira workflow
| Status | Meaning |
| --- | --- |
| To Do | pending |
`;

test("parseTargets: the table under Targets, keys in snake_case, numbers, ranges and shares; nothing outside it", () => {
  const t = parseTargets(TEAM);
  assert.deepEqual(Object.keys(t), ["delivered_vs_committed_min", "carry_over_max", "added_mid_sprint_max", "tech_debt_share", "velocity_window", "ready_buffer", "max_estimate_before_split", "first_reply_urgent_other"]);
  assert.deepEqual(t.delivered_vs_committed_min, { raw: "80%", num: 80, max: null, pct: true, source: "Ways of Working" });
  assert.equal(t.ready_buffer.num, 1); assert.equal(t.ready_buffer.max, 1.5);
  assert.equal(t.velocity_window.num, 3);
  assert.equal(t.max_estimate_before_split.num, 8);
  assert.equal(t.first_reply_urgent_other.raw, "1 h / 2 h");
  assert.deepEqual(parseTargets("# Team\n\n## Rules\n| a | 1 |"), {}, "no Targets heading, no targets");
  // "key: value" lines and a Spanish heading work too; a heading inside a code block doesn't open the section.
  assert.equal(parseTargets("## Objetivos\n- carry_over_max: 25 %\n").carry_over_max.num, 25);
  assert.deepEqual(parseTargets("```\n## Targets\n| a | 1 |\n```\n"), {});
  assert.equal(targetValue("5% (28 days)").num, 5);
  assert.equal(targetValue("5% (28 days)").max, null);
});

const at = (d) => Date.parse(d);
const SPRINT = { id: 42, name: "Sprint 7", state: "closed", startDate: "2026-12-01T09:00:00Z", activatedDate: "2026-12-01T09:30:00Z", endDate: "2026-12-14T17:00:00Z", completeDate: "2026-12-14T17:10:00Z" };
const issue = (key, cat, points, histories = [], extra = {}) => ({
  key, fields: { summary: `Ticket ${key}`, status: { id: cat === "done" ? "3" : cat === "indeterminate" ? "2" : "1", name: cat, statusCategory: { key: cat } },
    issuetype: { name: "Story", hierarchyLevel: 0 }, created: "2026-11-20T10:00:00Z", labels: [], customfield_10016: points, ...extra },
  changelog: { histories },
});
const CATS = { 1: "new", 2: "indeterminate", 3: "done" };
const moved = (when, from, to) => ({ created: when, items: [{ field: "Sprint", from, to }] });
const status = (when, from, to) => ({ created: when, items: [{ field: "status", from, to, fromString: CATS[from] }] });

test("memberAt and categoryAt: the state at a moment comes from the first change after it", () => {
  const i = issue("A-1", "done", 3, [moved("2026-12-05T10:00:00Z", "41", "41, 42"), status("2026-12-20T10:00:00Z", "2", "3")]);
  assert.equal(memberAt(i, 42, at("2026-12-02T00:00:00Z")), false);
  assert.equal(memberAt(i, 42, at("2026-12-06T00:00:00Z")), true);
  assert.equal(categoryAt(i, at("2026-12-14T17:10:00Z"), CATS), "indeterminate", "done after the close: not done at the end");
  assert.equal(categoryAt(i, at("2026-12-21T00:00:00Z"), CATS), "done");
  assert.equal(memberAt(issue("A-2", "new", 1, [], { created: "2026-12-10T00:00:00Z" }), 42, at("2026-12-02T00:00:00Z")), false, "not created yet");
});

test("sprintHealth: committed, delivered, carry-over and added as % of the commitment, with verdicts against the targets", () => {
  const targets = parseTargets(TEAM);
  const issues = [
    issue("A-1", "done", 5), // committed, done
    issue("A-2", "done", 3, [status("2026-12-10T10:00:00Z", "2", "3")]), // committed, done in the sprint
    issue("A-3", "done", 2, [status("2026-12-16T10:00:00Z", "2", "3"), moved("2026-12-14T17:10:05Z", "42", "42, 43")]), // done after the close: carried over
    issue("A-4", "indeterminate", 3, [moved("2026-12-05T10:00:00Z", "", "42")]), // added, not done
    issue("A-5", "done", 2, [], { created: "2026-12-08T10:00:00Z" }), // created in the sprint, done
    { key: "A-9", fields: { summary: "Epic", status: { statusCategory: { key: "new" } }, issuetype: { name: "Epic", hierarchyLevel: 1 } } },
  ];
  const h = sprintHealth({ sprint: SPRINT, issues, categories: CATS, spFields: ["customfield_10016"], targets, site: "acme.atlassian.net" });
  const m = Object.fromEntries(h.metrics.map((x) => [x.key, x]));
  assert.equal(h.unit, "points");
  assert.equal(m.committed.value, 10);
  assert.deepEqual(m.delivered.tickets.map((x) => x.key), ["A-1", "A-2"]);
  assert.equal(m.delivered.pct, 80); assert.equal(m.delivered.verdict, "ok");
  assert.deepEqual(m.carry_over.tickets.map((x) => x.key), ["A-3", "A-4"]);
  assert.equal(m.carry_over.pct, 50); assert.equal(m.carry_over.verdict, "drifting");
  assert.deepEqual(m.added.tickets.map((x) => x.key), ["A-4", "A-5"]);
  assert.equal(m.added.pct, 50); assert.equal(m.added.verdict, "drifting");
  assert.equal(h.deliveredAll, 10);
  assert.equal(m.delivered.tickets[0].url, "https://acme.atlassian.net/browse/A-1");
  assert.equal(h.techDebt.unavailable, true, "without tech_debt_label, unavailable, not zero");
  assert.equal(h.techDebt.target.num, 15);
});

test("sprintHealth: tech debt by label, by tickets without points, no verdicts without targets or while running", () => {
  const running = { ...SPRINT, state: "active", completeDate: undefined };
  const issues = [issue("B-1", "done", null, [], { labels: ["Tech-Debt"] }), issue("B-2", "new", null), issue("B-3", "indeterminate", null, [], { created: "2026-12-09T00:00:00Z" })];
  const h = sprintHealth({ sprint: running, issues, categories: CATS, targets: { ...parseTargets(TEAM), tech_debt_label: { raw: "tech-debt" } }, now: at("2026-12-10T00:00:00Z") });
  const m = Object.fromEntries(h.metrics.map((x) => [x.key, x]));
  assert.equal(h.unit, "issues");
  assert.equal(m.committed.value, 2);
  assert.equal(m.delivered.verdict, null, "running: decided at the close");
  assert.equal(m.added.verdict, "drifting");
  assert.equal(h.techDebt.value, 1); assert.equal(h.techDebt.pct, 33.3);
  const bare = sprintHealth({ sprint: SPRINT, issues, categories: CATS });
  assert.ok(bare.metrics.every((x) => x.verdict === null && x.target === null));
});

test("velocityOf: the average delivered, only in one unit", () => {
  assert.equal(velocityOf([]), null);
  assert.deepEqual(velocityOf([{ id: 1, name: "S1", unit: "points", deliveredAll: 20 }, { id: 2, name: "S2", unit: "points", deliveredAll: 25 }]).value, 22.5);
  assert.equal(velocityOf([{ unit: "points", deliveredAll: 20 }, { unit: "issues", deliveredAll: 5 }]).value, null);
});

const adf = (...blocks) => ({ type: "doc", content: blocks });
const p = (text) => ({ type: "paragraph", content: [{ type: "text", text }] });
const h3 = (text) => ({ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text }] });
test("readyCheck: each Definition of Ready item per ticket, and how many sprints Ready holds", () => {
  const targets = parseTargets(TEAM);
  const good = { key: "R-1", fields: { summary: "Good", status: { name: "To Do", statusCategory: { key: "new" } }, issuetype: { name: "Story" }, assignee: { displayName: "Ana" }, customfield_10016: 5,
    description: adf(h3("Context"), p("Vendors upload photos."), h3("Acceptance criteria"), p("Given a vendor, when…, then…"), p("https://www.figma.com/file/x")),
    issuelinks: [{ type: { inward: "is blocked by" }, inwardIssue: { key: "X-1", fields: { status: { statusCategory: { key: "indeterminate" } } } } }] } };
  const bad = { key: "R-2", fields: { summary: "Bad", status: { name: "To Do", statusCategory: { key: "new" } }, issuetype: { name: "Story" }, customfield_10016: 8, description: adf(p("Do it")),
    issuelinks: [{ type: { inward: "is blocked by" }, inwardIssue: { key: "X-2", fields: { status: { statusCategory: { key: "new" } } } } }] } };
  const none = { key: "R-3", fields: { summary: "No estimate", status: { name: "To Do", statusCategory: { key: "new" } }, issuetype: { name: "Story" }, description: adf({ type: "panel", content: [p("Why")] }) } };
  // The team's Definition of Ready, its own words.
  const { dor } = parseRules([{ title: "Team", markdown: "## Definition of Ready\n- Context explained\n- Acceptance criteria written\n- Criteria reviewed by QA\n- Design linked if it is UI\n- Estimated, under the split size\n- Dependencies have an owner\n- Talked about in refinement" }]);
  const r = readyCheck({ issues: [good, bad, none], spFields: ["customfield_10016"], owners: { "X-1": "Luis", "X-2": "" }, targets, velocity: { unit: "points", value: 10 }, site: "acme.atlassian.net", dor });
  const [a, b, c] = r.tickets, st = (t) => t.items.map((x) => x.state);
  assert.deepEqual(a.items.map((x) => x.check), ["context", "criteria", "qa_reviewed", "design", "estimate", "dependencies", ""]);
  assert.equal(a.items[0].text, "Context explained");
  assert.deepEqual(st(a), ["pass", "pass", "unknown", "pass", "pass", "pass", "check"]);
  assert.equal(a.ready, true);
  assert.deepEqual(st(b), ["fail", "fail", "unknown", "check", "fail", "fail", "check"], "8 points is not under 8; X-2 has no owner");
  assert.equal(c.items[0].state, "pass", "an info panel counts as context");
  assert.equal(c.items[4].state, "fail");
  assert.equal(r.ready, 1);
  assert.equal(r.defined, true);
  // Without the team's list: no items, no verdict.
  const free = readyCheck({ issues: [good, bad], targets });
  assert.deepEqual([free.defined, free.ready, free.tickets.map((t) => [t.items.length, t.ready])], [false, 0, [[0, null], [0, null]]]);
  assert.deepEqual(r.buffer, { total: 13, unit: "points", velocity: 10, sprints: 1.3, target: { raw: "1–1.5 sprints of estimated work", num: 1, max: 1.5 }, verdict: "ok" });
  assert.equal(readyCheck({ issues: [none], targets, velocity: { unit: "points", value: 10 } }).buffer.verdict, "low");
  assert.equal(readyCheck({ issues: [good] }).buffer.verdict, null, "no velocity, no target: no verdict");
});

test("createHealth: picks the running sprint, lists the last closed, and finds the team's Ready sprint by its name", async () => {
  const calls = [];
  const sprints = { active: [{ id: 50, name: "Sprint 8", state: "active", startDate: "2026-12-15T09:00:00Z" }], closed: [{ id: 42, ...SPRINT }], future: [{ id: 60, name: "Tech Refinement – Not ready", state: "future" }, { id: 61, name: "Planning – Ready for a Sprint", state: "future" }] };
  const jira = { cached: async (cfg, p, ttl, body) => {
    calls.push(body?.jql || p);
    if (p.startsWith("/rest/agile/1.0/board/7/sprint")) return { values: sprints[p.match(/state=(\w+)/)[1]], isLast: true };
    if (p === "/rest/api/3/status") return [{ id: "3", name: "Done", statusCategory: { key: "done" } }];
    if (p === "/rest/api/3/field") return [];
    if (body?.jql) return { issues: [], isLast: true };
    throw new Error("unexpected " + p);
  } };
  const status = { fields: async () => ({ sp: ["customfield_10016"], ac: [], names: {} }) };
  const api = createHealth({ jira, status, L: (k) => k, now: () => at("2026-12-17T00:00:00Z") });
  const h = await api.health({ site: "acme.atlassian.net" }, { key: "CBNVX", board: "7" });
  assert.equal(h.sprint.id, 50);
  assert.deepEqual(h.sprints.map((s) => s.id), [50, 42]);
  assert.ok(calls.includes("sprint = 42 ORDER BY rank ASC"), "the velocity reads the closed sprint");
  assert.deepEqual(await api.ready({ site: "acme.atlassian.net" }, { key: "CBNVX", board: "7" }), { none: "health.no_ready_sprint_target", sprints: [] }, "the panel doesn't guess the Ready sprint");
  const r = await api.ready({ site: "acme.atlassian.net" }, { key: "CBNVX", board: "7", epics: ["CBNVX-1"], targets: parseTargets("## Targets\n- ready_sprint: Planning – Ready for a Sprint") });
  assert.equal(r.sprint.id, 61, "not the Tech Refinement one");
  assert.ok(calls.includes("sprint = 61 AND parent in (CBNVX-1) ORDER BY rank ASC"));
  await assert.rejects(api.health({ site: "x" }, { key: "CBNVX", board: "7", sprintId: "1 OR 1=1" }).then((x) => { if (x.sprint.id !== 50) throw new Error("bad pick"); throw new Error("ok"); }), /ok/, "an unknown id falls back to the running sprint");
});

test("sprintHealth: carried-over tickets say which sprint they are in now", () => {
  const issues = [issue("C-1", "indeterminate", 3, [], { customfield_10020: [{ id: 42, name: "Sprint 7", state: "closed" }, { id: 61, name: "Planning – Ready for a Sprint", state: "future" }] })];
  const h = sprintHealth({ sprint: SPRINT, issues, categories: CATS, spFields: ["customfield_10016"], sprintField: "customfield_10020" });
  assert.deepEqual(h.metrics.find((m) => m.key === "carry_over").tickets[0].nowIn, ["Planning – Ready for a Sprint"]);
});

test("nextSprint: the top of Ready in its order while it fits; no estimate stays out, no owner is flagged", () => {
  const t = (key, points, extra = {}) => ({ key, points, assignee: "Ana", ready: true, ...extra });
  const p = nextSprint([t("R-1", 5), t("R-2", null), t("R-3", 3, { assignee: "" }), t("R-4", 5), t("R-5", 1)], { unit: "points", value: 10 });
  assert.deepEqual(p.tickets, ["R-1", "R-3"]);
  assert.equal(p.used, 8); assert.equal(p.next, "R-4", "it stops there: R-5 would fit but comes after");
  assert.deepEqual(p.noEstimate, ["R-2"]); assert.deepEqual(p.noOwner, ["R-3"]);
  assert.deepEqual(nextSprint([t("R-1", 5, { ready: false })], { unit: "points", value: 10 }).notReady, ["R-1"]);
  assert.deepEqual(nextSprint([t("R-1", 5)], null).tickets, [], "no velocity, no proposal");
  assert.deepEqual(nextSprint([t("A", null), t("B", null), t("C", null)], { unit: "issues", value: 2 }).tickets, ["A", "B"], "in tickets when there are no points");
});
