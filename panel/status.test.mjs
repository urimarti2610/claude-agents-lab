// node --test: "Estado del proyecto": the sprint computation, PR health, context health, ticket readiness, the files an
// action writes and its first message, with fake data (no Jira, no GitHub).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { computeSprint, prHealth, prHygiene, epicsNotInDoc, ticketReadiness, actionMessage, createStatus, ESTADO_ACTIONS, ESTADO_ID_RE, WHAT, TAIL } from "./status.mjs";
import { LANGUAGES } from "./i18n/index.mjs";
import { tmpDir } from "./server/testing/tmp.mjs";

const NOW = Date.parse("2026-12-14T10:00:00Z");
const SPRINT = { id: 42, name: "Sprint 7", goal: "Pagos", startDate: "2026-12-07T09:00:00Z", activatedDate: "2026-12-07T09:30:00Z", endDate: "2026-12-21T09:00:00Z" };
const st = (key, name = key) => ({ name, statusCategory: { key } });
const issue = (key, cat, extra = {}, changelog = []) => ({
  key, fields: { summary: `Ticket ${key}`, status: st(cat), issuetype: { name: "Story", hierarchyLevel: 0 }, assignee: { displayName: "Ana" },
    created: "2026-12-01T10:00:00Z", updated: "2026-12-13T10:00:00Z", statuscategorychangedate: "2026-12-10T10:00:00Z", customfield_10016: 3, ...extra },
  changelog: { histories: changelog },
});

test("computeSprint: dates, progress by category with points, scope added, stopped and blockers", () => {
  const issues = [
    issue("UM-1", "done"),
    issue("UM-2", "done", { customfield_10016: 5 }),
    issue("UM-3", "indeterminate", { updated: "2026-12-08T10:00:00Z", assignee: null }), // stopped 6 days
    issue("UM-4", "indeterminate"),
    issue("UM-5", "new", { created: "2026-12-09T08:00:00Z" }), // created after the start
    issue("UM-6", "new", {}, [ // moved into the sprint after the start
      { created: "2026-12-10T12:00:00Z", items: [{ field: "Sprint", from: "41", to: "41, 42" }] },
    ]),
    issue("UM-7", "new", {}, [ // moved in before the start: planned
      { created: "2026-12-06T12:00:00Z", items: [{ field: "Sprint", from: "", to: "42" }] },
    ]),
    issue("UM-8", "new", { customfield_10016: null }),
    { key: "UM-9", fields: { summary: "Épica", status: st("new"), issuetype: { name: "Epic", hierarchyLevel: 1 } } }, // ignored
  ];
  const s = computeSprint({ sprint: SPRINT, issues, spFields: ["customfield_10016"], blockedKeys: ["UM-3", "UM-1", "UM-99"], site: "acme.atlassian.net", now: NOW, staleDays: 3 });
  assert.equal(s.name, "Sprint 7");
  assert.equal(s.daysLeft, 7);
  assert.equal(s.totalDays, 14);
  assert.equal(s.issues, 8);
  assert.deepEqual(s.totals, { new: { issues: 4, points: 9 }, indeterminate: { issues: 2, points: 6 }, done: { issues: 2, points: 8 } });
  assert.equal(s.points, 23);
  assert.equal(s.donePct, 25);
  assert.deepEqual(s.added.map((a) => [a.key, a.how]), [["UM-5", "created"], ["UM-6", "moved"]]);
  assert.equal(s.addedPoints, 6);
  assert.equal(s.blockers, 1, "UM-1 is done and UM-99 is not in the sprint");
  assert.deepEqual(s.stale.map((x) => [x.key, x.idleDays, x.blocked]), [["UM-3", 6, true]], "the team's stuck_days: 3");
  assert.deepEqual(computeSprint({ sprint: SPRINT, issues, now: NOW }).stale, [], "without the team's stuck_days, nothing is stopped");
  assert.equal(s.list[0].url, "https://acme.atlassian.net/browse/UM-1");
  assert.deepEqual(s.people.map((p) => p.name), ["Ana", "—"]);
});

test("computeSprint: without story points or dates", () => {
  const s = computeSprint({ sprint: { id: 1, name: "S" }, issues: [issue("UM-1", "new", { customfield_10016: undefined })], spFields: [], now: NOW });
  assert.equal(s.hasPoints, false);
  assert.equal(s.points, null);
  assert.equal(s.daysLeft, null);
  assert.deepEqual(s.added, []);
});

test("prHealth: old, without review, drafts are not waiting for review", () => {
  const list = prHealth([
    { number: 1, title: "Old", createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-13T10:00:00Z", reviewDecision: "APPROVED", latestReviews: [{ state: "APPROVED" }], author: { login: "ana" } },
    { number: 2, title: "New, no review", createdAt: "2026-12-14T08:00:00Z", updatedAt: "2026-12-14T08:00:00Z", reviewDecision: "REVIEW_REQUIRED", latestReviews: [] },
    { number: 3, title: "Draft", createdAt: "2026-12-14T08:00:00Z", updatedAt: "2026-12-14T08:00:00Z", isDraft: true, latestReviews: [] },
    { number: 4, title: "Commented", createdAt: "2026-12-13T08:00:00Z", updatedAt: "2026-12-14T08:00:00Z", reviewDecision: "", latestReviews: [{ state: "COMMENTED" }] },
  ], { repo: "o/r", now: NOW, days: 3 });
  assert.deepEqual(list.map((p) => [p.number, p.old, p.noReview, p.review]), [[1, true, false, "approved"], [2, false, true, "none"], [3, false, false, "none"], [4, false, false, "commented"]]);
  assert.equal(list[0].ageDays, 13);
  assert.equal(list[0].repo, "o/r");
  assert.equal(prHealth([{ number: 1, createdAt: "2026-12-01T10:00:00Z" }], { now: NOW })[0].old, false, "without the team's pr_old_days, no PR is old");
});

test("epicsNotInDoc: by key or by title, not by a longer key", () => {
  const epics = [{ key: "UM-1", summary: "Pagos con tarjeta" }, { key: "UM-2", summary: "Login" }, { key: "UM-3", summary: "Exportar informes" }, { key: "UM-4", summary: "Algo" }];
  const text = "Ver UM-1 y UM-40.\n## Exportar   informes\n";
  assert.deepEqual(epicsNotInDoc(epics, text).map((e) => e.key), ["UM-2", "UM-4"]);
});

test("ticketReadiness: criteria from a field or the description, design from a link or an image", () => {
  const doc = (...c) => ({ type: "doc", version: 1, content: c });
  const p = (text) => ({ type: "paragraph", content: [{ type: "text", text }] });
  const h = (text) => ({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] });
  assert.deepEqual(ticketReadiness({ fields: { description: doc(p("Hacer algo")) } }), { criteria: false, design: false });
  assert.deepEqual(ticketReadiness({ fields: { description: doc(h("Criterios de aceptación"), p("Se ve el botón")) } }), { criteria: true, design: false });
  assert.deepEqual(ticketReadiness({ fields: { description: doc(p("Diseño: https://www.figma.com/file/abc")), customfield_1: doc(p("Dado X")) } }, { customfield_1: "Acceptance Criteria" }), { criteria: true, design: true });
  assert.equal(ticketReadiness({ fields: { attachment: [{ filename: "a.png", mimeType: "image/png" }] } }).design, true);
});

test("actionMessage: short, names the folder and the draft, says to ask before publishing", () => {
  const folder = "/home/someone/.local/share/claude-panel/estado/" + "un-proyecto-con-nombre-bastante-largo-ok-0123abcd";
  for (const a of Object.keys(ESTADO_ACTIONS)) {
    const m = actionMessage(a, { project: "x".repeat(200), folder });
    assert.ok(m.length <= 650, `${a}: ${m.length} characters`);
    assert.ok(m.includes(folder) && m.includes("ESTADO.md") && m.includes(`drafts/${ESTADO_ACTIONS[a].out}`), a);
    assert.match(m, /pregúntame antes de publicar/);
  }
  assert.throws(() => actionMessage("nope", { project: "p", folder }));
});

test("every action has its English, and the page knows its title", () => {
  const { server, page } = LANGUAGES.en;
  for (const s of [...Object.values(WHAT), TAIL, ...Object.values(ESTADO_ACTIONS).map((a) => a.title)]) assert.ok(server[s], s);
  for (const a of Object.values(ESTADO_ACTIONS)) assert.ok(page[a.title], a.title);
});

test("write: one folder per action with the data, ESTADO.md and drafts/; folderOf only takes the panel's ids", async () => {
  const dir = tmpDir("estado-");
  try {
    const api = createStatus({ jira: {}, gh: async () => "[]", dir, now: () => NOW });
    const sprint = computeSprint({ sprint: SPRINT, issues: [issue("UM-1", "done"), issue("UM-5", "new", { created: "2026-12-09T08:00:00Z" })], spFields: ["customfield_10016"], now: NOW });
    const w = api.write("../mi proyecto", "daily", { jiraKey: "UM", sprint, epics: [{ key: "UM-9", summary: "E", warn: "late" }], prs: { open: 2, flagged: [{}], days: 3 }, context: { linked: false }, qa: { issues: [] } });
    assert.match(w.id, ESTADO_ID_RE);
    assert.ok(w.id.startsWith("mi-proyecto-"), w.id);
    assert.equal(path.dirname(w.folder), dir);
    assert.ok(fs.statSync(path.join(w.folder, "drafts")).isDirectory());
    for (const f of ["ESTADO.md", "sprint.json", "epics.json", "prs.json", "context.json", "qa.json", "blockers.json"]) assert.ok(fs.existsSync(path.join(w.folder, f)), f);
    assert.ok(!fs.existsSync(path.join(w.folder, "tickets.json")));
    const md = fs.readFileSync(path.join(w.folder, "ESTADO.md"), "utf8");
    assert.match(md, /Sprint 7: 2026-12-07 → 2026-12-21, quedan 7 días/);
    assert.match(md, /Añadido después de empezar: 1 tickets/);
    assert.match(md, /1 vencidas o en riesgo/);
    assert.match(md, /pregunta antes de publicar/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(w.folder, "sprint.json"), "utf8")).name, "Sprint 7");
    assert.equal(w.text, actionMessage("daily", { project: "../mi proyecto", folder: w.folder }));
    assert.equal(api.folderOf(w.id), w.folder);
    for (const bad of ["../x-0123abcd", ".x-0123abcd", "x", w.id + "/..", "x-0123abcz"]) assert.equal(api.folderOf(bad), null, bad);
    assert.equal(api.folderOf("nope-0123abcd"), null, "not written by the panel");
    assert.throws(() => api.write("p", "nope", {}));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("sprint and prs against a fake Jira client and a fake gh", async () => {
  const calls = [];
  const jira = {
    async cached(cfg, apiPath, ttl, body) {
      calls.push(apiPath + (body ? " " + body.jql : ""));
      if (apiPath.startsWith("/rest/agile/1.0/board?")) return { values: [{ id: 7, location: { projectKey: "OTHER" } }, { id: 8, location: { projectKey: "UM" } }] };
      if (apiPath === "/rest/agile/1.0/board/8/sprint?state=active") return { values: [SPRINT] };
      if (apiPath === "/rest/api/3/field") return [{ id: "customfield_10016", name: "Story point estimate", schema: { custom: "com.pyxis.greenhopper.jira:jsw-story-points" } }];
      if (apiPath === "/rest/api/3/search/jql") {
        assert.ok(body.fields.includes("customfield_10016"));
        assert.equal(body.expand, "changelog");
        return body.nextPageToken ? { issues: [issue("UM-2", "new")], isLast: true } : { issues: [issue("UM-1", "done")], nextPageToken: "p2" };
      }
      throw new Error("unexpected " + apiPath);
    },
  };
  const ghCalls = [];
  const gh = async (args) => {
    ghCalls.push(args);
    if (args.includes("o/broken")) throw new Error("gh: no access");
    return JSON.stringify([{ number: 5, title: "x", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", latestReviews: [] }]);
  };
  const api = createStatus({ jira, gh, dir: os.tmpdir(), now: () => NOW });
  const s = await api.sprint({ site: "acme.atlassian.net" }, "UM", Promise.resolve(["UM-2"]));
  assert.equal(s.issues, 2);
  assert.equal(s.blockers, 1);
  assert.equal(s.totals.done.points, 3);
  assert.ok(calls.some((c) => c.includes("sprint = 42 ORDER")));
  // With epics in the project's document, only their tickets of the sprint.
  await api.sprint({ site: "acme.atlassian.net" }, "UM", [], ["UM-1", "PLAY-7"]);
  assert.ok(calls.some((c) => c.includes("sprint = 42 AND parent in (UM-1, PLAY-7) ORDER")));
  const pr = await api.prs(["o/r", "o/broken", "o/r", "bad repo"]);
  assert.equal(ghCalls.length, 2, "one gh call per valid repo, no duplicates");
  assert.ok(ghCalls.every((a) => a[0] === "pr" && a[1] === "list"));
  assert.equal(pr.open, 1);
  assert.equal(pr.flagged.length, 1);
  assert.equal(pr.notes.length, 1);

  const none = createStatus({ jira: { cached: async (c, p) => (p.includes("/sprint") ? { values: [] } : { values: [{ id: 1 }] }) }, gh, dir: os.tmpdir() });
  assert.ok((await none.sprint({ site: "x" }, "UM")).none);
});

test("computeSprint: what waits for QA, the longest first, and the team's own idle days", () => {
  const flow = { states: [{ name: "In Progress", kind: "progress", id: "a" }, { name: "Ready for QA", kind: "ready", id: "b" }, { name: "In QA", kind: "qa", id: "c" }], missing: [] };
  const issues = [
    issue("Q-1", "indeterminate", { status: st("indeterminate", "Ready for QA") }, [{ created: "2026-12-12T10:00:00Z", items: [{ field: "status", from: "1", to: "2" }] }]),
    issue("Q-2", "indeterminate", { status: st("indeterminate", "Ready for QA") }, [{ created: "2026-12-09T10:00:00Z", items: [{ field: "status", from: "1", to: "2" }] }]),
    issue("Q-3", "indeterminate", { status: st("indeterminate", "In QA"), updated: "2026-12-12T09:00:00Z" }),
  ];
  const s = computeSprint({ sprint: SPRINT, issues, now: NOW, flow, staleDays: 1 });
  assert.deepEqual(s.waitingQa.map((x) => [x.key, x.days]), [["Q-2", 5], ["Q-1", 2]]);
  assert.equal(s.staleDays, 1);
  assert.ok(s.stale.some((x) => x.key === "Q-3"), "idle for 1+ days with the team's stuck_days = 1");
  assert.deepEqual(computeSprint({ sprint: SPRINT, issues, now: NOW }).waitingQa, [], "no workflow, no QA step to wait in");
});

test("prHygiene: the title starts with the project's key; the ticket it names (title, else branch)", () => {
  assert.deepEqual(prHygiene({ title: "CBNVX-12: upload" }, "CBNVX"), { ticket: "CBNVX-12", noKey: false });
  assert.deepEqual(prHygiene({ title: "[CBNVX-12] upload" }, "CBNVX"), { ticket: "CBNVX-12", noKey: false });
  assert.deepEqual(prHygiene({ title: "Upload photos", headRefName: "cbnvx-12-upload" }, "CBNVX"), { ticket: "CBNVX-12", noKey: true });
  assert.deepEqual(prHygiene({ title: "OTHER-3: x" }, "CBNVX"), { ticket: "", noKey: true });
  assert.deepEqual(prHygiene({ title: "WIP", isDraft: true }, "CBNVX"), { ticket: "", noKey: false }, "drafts are left alone");
  assert.deepEqual(prHygiene({ title: "anything" }, ""), { ticket: "", noKey: false }, "no Jira project, nothing to say");
});

test("actionMessage: what the person gave an action goes at the end, only for actions that take it", () => {
  const m = actionMessage("epic", { project: "p", folder: "/f", input: "https://acme.atlassian.net/wiki/x" });
  assert.match(m, /https:\/\/acme\.atlassian\.net\/wiki\/x$/);
  assert.ok(!actionMessage("sprint", { project: "p", folder: "/f", input: "ignored" }).includes("ignored"));
});
