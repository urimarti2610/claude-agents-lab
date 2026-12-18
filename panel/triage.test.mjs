import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTriage, gaps, adfText, order, cell } from "./triage.mjs";
import { parseRules } from "./rules.mjs";

const NOW = Date.parse("2026-12-14T12:00:00Z");
const doc = (...paras) => ({ type: "doc", content: paras.map((t) => ({ type: "paragraph", content: [{ type: "text", text: t }] })) });
const issue = (key, f = {}) => ({ key, fields: { summary: key + " title", issuetype: { name: "Story", hierarchyLevel: 0 }, status: { name: "To Do" }, created: "2026-12-10T10:00:00Z", ...f } });

// The team's Definition of Ready, its own words: what the triage marks as missing.
const DOR = parseRules([{ title: "Definition of Ready", markdown: "- Linked to an epic\n- Estimated in story points\n- A description\n- Acceptance criteria\n- Someone assigned\n- Design attached if it is UI" }]).dor;

test("ADF text and what a ticket is missing, of what the team's Definition of Ready asks", () => {
  assert.equal(adfText(doc("Hola", "mundo")), "Hola\nmundo\n");
  const all = gaps({ created: "2026-12-12T00:00:00Z" }, "customfield_10016", NOW, DOR);
  assert.deepEqual(all.gaps, ["epic", "estimate", "description", "assignee"], "no criteria gap on top of no description");
  assert.equal(all.isNew, true);
  const ok = gaps({ parent: { key: "AIG-1" }, customfield_10016: 3, assignee: { displayName: "Ana" }, description: doc("Criterios de aceptación: se ve la lista."), created: "2026-10-01T00:00:00Z" }, "customfield_10016", NOW, DOR);
  assert.deepEqual(ok.gaps, []);
  assert.equal(ok.isNew, false);
  assert.ok(ok.days > 60);
  // Given/when/then counts as criteria; no estimation field, no estimate gap; a bug too needs what the team asks.
  assert.deepEqual(gaps({ parent: {}, assignee: {}, description: doc("Given a user", "when they log in", "then they see the home") }, "", NOW, DOR).gaps, []);
  assert.deepEqual(gaps({ parent: {}, assignee: {}, issuetype: { name: "Bug" }, description: doc("Falla al guardar") }, "", NOW, DOR).gaps, ["criteria"]);
  assert.deepEqual(gaps({ parent: {}, assignee: {}, description: doc("Hacer la cosa") }, "", NOW, DOR).gaps, ["criteria"]);
  // Only what the list asks; without one, nothing is missing.
  const two = parseRules([{ title: "DoR", markdown: "- Épica\n- Responsable" }]).dor;
  assert.deepEqual(gaps({ created: "2026-12-12T00:00:00Z" }, "customfield_10016", NOW, two).gaps, ["epic", "assignee"]);
  assert.deepEqual(gaps({ created: "2026-12-12T00:00:00Z" }, "customfield_10016", NOW, null).gaps, []);
});

test("most to fix first, then the oldest", () => {
  const rows = [{ gaps: ["a"], created: "2026-12-01" }, { gaps: ["a", "b"], created: "2026-12-10" }, { gaps: ["a"], created: "2026-11-01" }];
  assert.deepEqual(rows.sort(order).map((r) => r.created), ["2026-12-10", "2026-11-01", "2026-12-01"]);
});

function fakeJira(routes) {
  const calls = [];
  const cache = new Map();
  const request = async (cfg, method, p, body) => { calls.push([method, p, body]); for (const [re, v] of routes) if (re.test(p)) return typeof v === "function" ? v(p, body) : v; throw new Error("no route " + p); };
  return { calls, cache, request, cached: (cfg, p, ttl, body) => request(cfg, body ? "POST" : "GET", p, body) };
}
const CFG = { site: "x.atlassian.net" };

test("load: the backlog of a board with sprints, epics left out; without sprints, what is to do", async () => {
  const jira = fakeJira([
    [/\/board\/7$/, { id: 7, name: "Carbon", type: "simple", location: { projectKey: "CS" } }],
    [/\/board\/7\/configuration/, { estimation: { field: { fieldId: "customfield_10016" } } }],
    [/\/board\/7\/sprint/, { values: [{ id: 11, name: "CS 12", state: "active" }] }],
    [/\/board\/7\/backlog/, { total: 3, issues: [issue("CS-1"), issue("CS-2", { issuetype: { name: "Epic", hierarchyLevel: 1 } }), issue("CS-3", { parent: { key: "CS-2", fields: { summary: "Pagos" } }, customfield_10016: 5, created: "2026-01-01T00:00:00Z" })] }],
    [/\/board\/7\/epic/, { values: [{ key: "CS-2", summary: "Pagos" }] }],
    [/\/priority$/, [{ id: "3", name: "Medium" }]],
  ]);
  const t = createTriage({ jira, dir: fs.mkdtempSync(path.join(os.tmpdir(), "tri-")), now: () => NOW });
  const d = await t.load(CFG, "7", { dor: DOR });
  assert.equal(d.board.withSprints, true);
  assert.deepEqual([d.dor, d.checks], [true, ["epic", "estimate", "description", "criteria", "assignee"]]);
  assert.equal(d.board.url, "https://x.atlassian.net/jira/software/projects/CS/boards/7/backlog");
  assert.deepEqual(d.issues.map((i) => i.key), ["CS-1", "CS-3"]);
  assert.deepEqual(d.issues[1].epic, { key: "CS-2", summary: "Pagos" });
  assert.equal(d.issues[1].estimate, 5);
  assert.deepEqual(d.sprints, [{ id: 11, name: "CS 12", state: "active" }]);
  assert.ok(jira.calls.some(([, p]) => /backlog\?jql=statusCategory%20!%3D%20Done/.test(p)));

  const k = fakeJira([
    [/\/board\/8$/, { id: 8, name: "Kanban", type: "kanban", location: {} }],
    [/configuration/, {}], [/\/board\/8\/issue/, { issues: [issue("K-1")] }], [/epic/, {}], [/priority/, []],
  ]);
  const d2 = await createTriage({ jira: k, dir: os.tmpdir(), now: () => NOW }).load(CFG, "8");
  assert.equal(d2.board.withSprints, false);
  assert.ok(k.calls.some(([, p]) => /\/board\/8\/issue\?jql=statusCategory%20%3D%202/.test(p)));
  assert.ok(!k.calls.some(([, p]) => /sprint/.test(p)));
  await assert.rejects(t.load(CFG, "7; DROP"), /Tablero no válido/);
});

test("act: each change goes to the right endpoint, and bad values never reach Jira", async () => {
  const jira = fakeJira([[/myself/, { accountId: "me-1" }], [/./, {}]]);
  const t = createTriage({ jira, dir: os.tmpdir() });
  await t.act(CFG, { key: "CS-1", action: "priority", value: "2" });
  await t.act(CFG, { key: "CS-1", action: "epic", value: "CS-2" });
  await t.act(CFG, { key: "CS-1", action: "sprint", value: "11" });
  await t.act(CFG, { key: "CS-1", action: "assign", value: "me" });
  await t.act(CFG, { key: "CS-1", action: "comment", value: "¿Qué navegador?\n\nGracias" });
  const w = jira.calls.filter(([m]) => m !== "GET");
  assert.deepEqual(w.map(([m, p]) => `${m} ${p}`), ["PUT /rest/api/3/issue/CS-1", "PUT /rest/api/3/issue/CS-1", "POST /rest/agile/1.0/sprint/11/issue", "PUT /rest/api/3/issue/CS-1/assignee", "POST /rest/api/3/issue/CS-1/comment"]);
  assert.deepEqual(w[0][2], { fields: { priority: { id: "2" } } });
  assert.deepEqual(w[3][2], { accountId: "me-1" });
  assert.equal(w[4][2].body.content.length, 2);
  const before = jira.calls.length;
  for (const bad of [{ key: "cs-1", action: "priority", value: "2" }, { key: "CS-1", action: "priority", value: "x" }, { key: "CS-1", action: "epic", value: "../x" }, { key: "CS-1", action: "sprint", value: "1 OR 1" }, { key: "CS-1", action: "comment", value: "  " }, { key: "CS-1", action: "delete" }, { key: "CS-1", action: "assign", value: "a b" }])
    await assert.rejects(t.act(CFG, bad));
  assert.equal(jira.calls.length, before);
});

test("prepare: a folder with the backlog and a short first message; found again only by its id", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tri-"));
  const t = createTriage({ jira: fakeJira([]), dir, now: () => NOW });
  const data = { board: { id: 7, name: "Carbon" }, sprints: [{ id: 11, name: "CS 12" }], epics: [{ key: "CS-2" }], issues: Array.from({ length: 80 }, (_, n) => ({ key: `CS-${n + 1}`, type: "Story", summary: "x | y ".repeat(20), priority: "", epic: null, days: 3, gaps: ["epic", "criteria"] })) };
  const r = t.prepare(data, "carbon-squad:triaje");
  assert.ok(r.text.length < 600, `message has ${r.text.length} characters`);
  assert.match(r.text, /carbon-squad:triaje/);
  assert.match(r.text, /no cambies nada en Jira/);
  const md = fs.readFileSync(path.join(r.folder, "BACKLOG.md"), "utf8");
  assert.match(md, /\| CS-1 \| Story \| x \\\| y/);
  assert.match(md, /sin épica, sin criterios de aceptación/);
  assert.equal(t.folderOf(r.id), r.folder);
  for (const bad of ["../x", "7-zz", "", r.id + "/.."]) assert.equal(t.folderOf(bad), null);
});

test("a table cell escapes backslashes before pipes and stays on one line", () => {
  assert.equal(cell("a|b"), "a\\|b");
  assert.equal(cell("C:\\"), "C:\\\\");
  assert.equal(cell("ends in \\|x"), "ends in \\\\\\|x");
  assert.equal(cell("two\n  lines"), "two lines");
  assert.equal(cell(""), "—");
  assert.equal(cell(null), "—");
});
