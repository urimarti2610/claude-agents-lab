// node --test: issue creation and the project overview against a fake Jira (no real tickets are created).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createJira, QA_STATUS_RE } from "./jira.mjs";

const SITE = "acme.atlassian.net";
const CFG = { site: SITE, email: "a@b.c", token: "t" };
const NOW = Date.parse("2026-12-14T10:00:00Z");
const cat = (key) => ({ key });
const st = (name, key = "new", id = "1") => ({ id, name, statusCategory: cat(key) });

function fakeJira() {
  const s = { calls: [], created: [] };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  s.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    assert.equal(u.hostname, SITE);
    const body = opts.body ? JSON.parse(opts.body) : null;
    s.calls.push({ method: opts.method, path: u.pathname, body });
    if (u.pathname === "/rest/api/3/myself") return json({ accountId: "me-1" });
    if (u.pathname === "/rest/api/3/issue/createmeta/UM/issuetypes") return json({ issueTypes: [
      { id: "1", name: "Epic", subtask: false, hierarchyLevel: 1 },
      { id: "2", name: "Task", subtask: false, hierarchyLevel: 0 },
      { id: "3", name: "Bug", subtask: false, hierarchyLevel: 0 },
      { id: "4", name: "Subtask", subtask: true, hierarchyLevel: -1 },
    ] });
    if (u.pathname === "/rest/api/3/issue" && opts.method === "POST") { s.created.push(body.fields); return json({ key: "UM-99" }, 201); }
    if (u.pathname === "/rest/api/3/field") return json([
      { id: "customfield_10021", name: "Flagged", clauseNames: ["Flagged", "cf[10021]"] },
      { id: "customfield_10023", name: "Target end", clauseNames: ["Target end"], schema: { custom: "com.atlassian.jpo:jpo-custom-field-baseline-end" } },
    ]);
    if (u.pathname === "/rest/api/3/project/UM/statuses") return json([{ statuses: [st("To Do", "new", "10"), st("In Review", "indeterminate", "11"), st("QA", "indeterminate", "12"), st("Listo para QA", "indeterminate", "13"), st("Tested", "done", "14"), st("Done", "done", "15")] }]);
    if (u.pathname === "/rest/api/3/project/PLAY/statuses") return json([{ statuses: [st("Ready for UAT", "indeterminate", "77")] }]);
    if (u.pathname === "/rest/api/3/search/jql") {
      const q = body.jql;
      if (/issuetype = Epic/.test(q)) return json({ isLast: true, issues: [
        { key: "UM-1", fields: { summary: "Player", status: st("In Progress", "indeterminate"), duedate: "2026-12-01" } },
        { key: "UM-2", fields: { summary: "Search", status: st("To Do"), customfield_10023: "2026-12-20" } },
        { key: "UM-3", fields: { summary: "Later", status: st("To Do"), duedate: "2027-06-01" } },
      ] });
      if (/^key in/.test(q)) return json({ isLast: true, issues: [
        { key: "PLAY-7", fields: { summary: "Subtitles", status: st("Doing", "indeterminate") } },
        { key: "UM-1", fields: { summary: "Player", status: st("In Progress", "indeterminate"), duedate: "2026-12-01" } },
        { key: "UM-9", fields: { summary: "Old work", status: st("Done", "done"), duedate: "2026-01-01" } },
      ] });
      if (/^parent in/.test(q)) {
        // Two pages: the overview must follow nextPageToken.
        if (!body.nextPageToken) return json({ nextPageToken: "p2", issues: [
          { key: "UM-10", fields: { parent: { key: "UM-1" }, status: st("Done", "done") } },
          { key: "UM-11", fields: { parent: { key: "UM-1" }, status: st("To Do") } },
        ] });
        return json({ isLast: true, issues: [{ key: "UM-12", fields: { parent: { key: "UM-2" }, status: st("To Do") } }] });
      }
      if (/flagged is not EMPTY/.test(q)) return json({ issues: [
        { key: "UM-20", fields: { summary: "Flagged one", status: st("In Progress", "indeterminate"), assignee: { displayName: "Ana" }, customfield_10021: [{ value: "Impediment" }], issuelinks: [] },
          changelog: { histories: [{ created: "2026-12-10T09:00:00.000+0100", items: [{ field: "Flagged", fieldId: "customfield_10021", toString: "Impediment" }] }] } },
        { key: "UM-21", fields: { summary: "Waits for API", status: st("To Do"), customfield_10021: null, issuelinks: [
          { type: { inward: "is blocked by" }, inwardIssue: { key: "UM-30", fields: { summary: "API", status: st("In Progress", "indeterminate") } } },
        ] }, changelog: { histories: [{ created: "2026-12-05T09:00:00.000+0100", items: [{ field: "Link", to: "UM-30", toString: "This issue is blocked by UM-30" }] }] } },
        // Its only blocker is done: not blocked any more.
        { key: "UM-22", fields: { summary: "Was blocked", status: st("To Do"), customfield_10021: null, issuelinks: [
          { type: { inward: "is blocked by" }, inwardIssue: { key: "UM-31", fields: { summary: "Old", status: st("Done", "done") } } },
        ] } },
      ] });
      if (/statusCategoryChangedDate/.test(q)) return json({ issues: [
        { key: "UM-40", fields: { summary: "Check login", status: st("QA", "indeterminate"), issuetype: { name: "Story", hierarchyLevel: 0 }, updated: "2026-12-13T10:00:00.000+0100" } },
        { key: "UM-41", fields: { summary: "Shipped", status: st("Done", "done"), issuetype: { name: "Task", hierarchyLevel: 0 }, statuscategorychangedate: "2026-12-12T10:00:00.000+0100" } },
      ] });
    }
    return json({ errorMessages: ["unexpected " + u.pathname] }, 404);
  };
  return s;
}

test("create: default type is Task, assigned to me, no parent", async () => {
  const f = fakeJira(), J = createJira({ fetchImpl: f.fetch });
  const made = await J.create(CFG, "UM", { summary: "Hola", description: "Desc" });
  assert.deepEqual(made, { key: "UM-99", url: `https://${SITE}/browse/UM-99` });
  assert.equal(f.created.length, 1);
  assert.deepEqual(f.created[0].issuetype, { id: "2" });
  assert.deepEqual(f.created[0].assignee, { accountId: "me-1" });
  assert.equal(f.created[0].parent, undefined);
  assert.equal(f.created[0].description.content[0].content[0].text, "Desc");
});

test("create: chosen type and open epic as parent", async () => {
  const f = fakeJira(), J = createJira({ fetchImpl: f.fetch });
  await J.create(CFG, "UM", { summary: "Bug!", typeId: "3", epic: "UM-2" });
  assert.deepEqual(f.created[0].issuetype, { id: "3" });
  assert.deepEqual(f.created[0].parent, { key: "UM-2" });
  assert.equal(f.created[0].description, undefined);
});

test("create: refuses epics, sub-tasks, unknown types and epics that are not open", async () => {
  const f = fakeJira(), J = createJira({ fetchImpl: f.fetch });
  for (const typeId of ["1", "4", "77"]) await assert.rejects(J.create(CFG, "UM", { summary: "x", typeId }), /no se puede crear/);
  await assert.rejects(J.create(CFG, "UM", { summary: "x", epic: "UM-77" }), /no es una épica abierta/);
  await assert.rejects(J.create(CFG, "um; drop", { summary: "x" }), /no válida/);
  assert.equal(f.created.length, 0);
});

// The team's workflow (its document) for UM: which statuses come before QA. PLAY follows none.
const UM_FLOW = { title: "Flujo", states: [{ name: "To Do", kind: "todo" }, { name: "In Review", kind: "review" }, { name: "Listo para QA", kind: "ready" }, { name: "QA", kind: "qa" }, { name: "Done", kind: "done" }] };
const teamFlow = (key) => (key === "UM" ? UM_FLOW : null);

test("overview: blockers, epics with progress and warnings, QA", async () => {
  const f = fakeJira(), J = createJira({ fetchImpl: f.fetch, now: () => NOW, teamFlow });
  const o = await J.overview(CFG, "UM", { epicRiskDays: 14 });

  assert.deepEqual(o.blocked.issues.map((i) => i.key), ["UM-21", "UM-20"]); // longest blocked first
  const [b21, b20] = o.blocked.issues;
  assert.equal(b20.flagged, true); assert.equal(b20.assignee, "Ana"); assert.match(b20.since, /^2026-12-10/);
  assert.equal(b21.flagged, false); assert.deepEqual(b21.by.map((x) => x.key), ["UM-30"]); assert.match(b21.since, /^2026-12-05/);

  const e = Object.fromEntries(o.epics.items.map((x) => [x.key, x]));
  assert.deepEqual([e["UM-1"].done, e["UM-1"].total, e["UM-1"].warn, e["UM-1"].dueKind], [1, 2, "late", "due"]);
  assert.deepEqual([e["UM-2"].done, e["UM-2"].total, e["UM-2"].warn, e["UM-2"].dueKind, e["UM-2"].due], [0, 1, "risk", "target", "2026-12-20"]);
  assert.deepEqual([e["UM-3"].total, e["UM-3"].warn], [0, ""]);

  // Without the team's epic_risk_days, only a late epic is flagged.
  const plain = Object.fromEntries((await createJira({ fetchImpl: fakeJira().fetch, now: () => NOW, teamFlow }).overview(CFG, "UM")).epics.items.map((x) => [x.key, x.warn]));
  assert.deepEqual([plain["UM-1"], plain["UM-2"]], ["late", ""]);

  // For QA, as the team's workflow defines it: code review or ready for QA; "QA" itself is QA already on it.
  assert.deepEqual(o.qa.statuses, ["In Review", "Listo para QA"]);
  assert.deepEqual(o.qa.issues.map((i) => i.key), ["UM-40"]);
  assert.deepEqual(o.qa.done.map((i) => i.key), ["UM-41"]);
  assert.deepEqual(o.create.types.map((t) => t.name), ["Task", "Bug"]);
  assert.deepEqual(o.create.epics.map((t) => t.key), ["UM-1", "UM-2", "UM-3"]);

  // QA JQL is built from status ids only; the blocker search asks for the changelog.
  const qaJql = f.calls.find((c) => /statusCategoryChangedDate/.test(c.body?.jql || "")).body.jql;
  assert.match(qaJql, /status in \(11, 13\)/);
  assert.equal(f.calls.find((c) => /flagged/.test(c.body?.jql || "")).body.expand, "changelog");

  // Cached: a second overview within a minute asks Jira nothing.
  const n = f.calls.length;
  await J.overview(CFG, "UM", { epicRiskDays: 14 });
  assert.equal(f.calls.length, n);

  // Without the team's workflow, no status is QA's: only what was done lately.
  const free = await createJira({ fetchImpl: fakeJira().fetch, now: () => NOW }).overview(CFG, "UM");
  assert.deepEqual([free.qa.statuses, free.qa.issues.map((i) => i.key)], [[], ["UM-40"]]);
});

test("QA status names, Spanish and English", () => {
  for (const s of ["QA", "Ready for QA", "In Review", "Code review", "Testing", "En revisión", "Pruebas", "En pruebas", "Validación", "UAT", "Verificar"]) assert.ok(QA_STATUS_RE.test(s), s);
  for (const s of ["To Do", "In Progress", "Done", "Contest", "Latest", "Bloqueada"]) assert.ok(!QA_STATUS_RE.test(s), s);
});

test("overview: the document's epics rule, from any Jira project and closed ones too", async () => {
  const f = fakeJira(), J = createJira({ fetchImpl: f.fetch, now: () => NOW, teamFlow });
  const o = await J.overview(CFG, "UM", { docEpics: ["UM-1", "UM-9", "PLAY-7", "bad key"] });
  assert.equal(o.epics.fromDoc, true);
  assert.deepEqual(o.epics.items.map((e) => [e.key, e.category, e.warn]), [["UM-1", "indeterminate", "late"], ["UM-9", "done", ""], ["PLAY-7", "indeterminate", ""]]);
  // The Jira project's other epics (UM-2, UM-3) are other projects': not asked for, nor offered for a new ticket.
  assert.ok(!f.calls.some((c) => /issuetype = Epic/.test(c.body?.jql || "")));
  assert.deepEqual(o.create.epics.map((e) => e.key), ["UM-1"]);
  // Blockers and QA: only those epics' tickets, with the QA statuses of the team's workflow (PLAY follows none).
  const jql = (re) => f.calls.find((c) => re.test(c.body?.jql || "")).body.jql;
  assert.match(jql(/flagged/), /^parent in \(UM-1, UM-9, PLAY-7\) AND/);
  assert.match(jql(/statusCategoryChangedDate/), /^parent in \(UM-1, UM-9, PLAY-7\) AND \(status in \(11, 13\) OR/);
  assert.ok(!f.calls.some((c) => /bad key/.test(c.body?.jql || "")));
});
