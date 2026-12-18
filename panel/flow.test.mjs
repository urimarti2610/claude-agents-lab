// node --test: the team's Jira workflow: reading it from the document, matching it to a project, and what the panel does
// with a ticket when it's started or its PR is merged, against a fake Jira (no real tickets are moved).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFlow, matchFlow, kindOf, mergedState, nextStatus, startState, skipped, flowSteps, statusOrder, parseQaPlan, statusIn } from "./flow.mjs";
import { createJira } from "./jira.mjs";
import { parseTeamDoc, TEMPLATE } from "./team.mjs";
import { computeSprint } from "./status.mjs";
import { verdict } from "./readiness.mjs";

const PLAIN = `to Do > in progress > in code review > ready for QA > in QA > Ready for deployment > Post Deploy verification > Done

to do: está por hacer
in progress: se ha empezado
in code review: PR abierto
ready for QA: mergeado y PR environment creado
in QA: el QA lo está mirando
Ready for deployment: El QA lo ha comprobado y funciona
Post Deploy verification: se ha hecho deploy y se tiene que comprobar en prod
Done: Verificado`;
const KINDS = ["todo", "progress", "review", "ready", "qa", "deploy", "verify", "done"];
const flowOf = (body, title = "Flujo de Jira") => parseFlow([{ role: "all", title, name: "flujo-de-jira", body }]);
const CATS = ["new", ...Array(6).fill("indeterminate"), "done"];
const STATUSES = ["To Do", "In Progress", "In Code Review", "Ready for QA", "In QA", "Ready for Deployment", "Post Deploy Verification", "Done"].map((name, i) => ({ id: String(i + 1), name, category: CATS[i] }));
const SIMPLE = [STATUSES[0], STATUSES[1], STATUSES[7]];

test("reads the workflow written as plain lines, as a list and as the template's table", () => {
  const plain = flowOf(PLAIN);
  assert.deepEqual(plain.states.map((s) => s.kind), KINDS);
  assert.equal(plain.states[3].meaning, "mergeado y PR environment creado");
  assert.ok(plain.states.every((s) => s.by === ""));

  const list = flowOf("- **To Do**: por hacer\n- **In Progress**: empezado (lo mueve el panel)\n  - Tiene persona asignada\n- **Ready for QA**: PR mergeado (lo mueve Jira)\n- **Done**: verificado (lo mueve QA)\n\nNota: hablad antes con el equipo.");
  assert.deepEqual(list.states.map((s) => [s.name, s.by]), [["To Do", ""], ["In Progress", "panel"], ["Ready for QA", "jira"], ["Done", "person"]]);
  assert.deepEqual(list.states[1].checks, ["Tiene persona asignada"]);
  assert.equal(list.states[2].meaning, "PR mergeado");

  const table = parseFlow(parseTeamDoc(TEMPLATE));
  assert.deepEqual(table.states.map((s) => s.kind), KINDS);
  assert.deepEqual(table.states.map((s) => s.by), ["person", "panel", "jira", "jira", "person", "person", "jira", "person"]);
  assert.deepEqual(table.states[3].checks, ["El enlace al entorno está en el ticket"]);
});

test("other sections are not a workflow", () => {
  assert.equal(flowOf("Qué tipo usar: Task o Bug\nTítulo: corto", "Cómo creamos tickets en Jira"), null);
  assert.equal(flowOf("- Paso uno: abrir\n- Paso dos: mirar\n- Paso tres: cerrar", "Flujo de soporte"), null);
  assert.equal(kindOf("Verificado"), "done"); assert.equal(kindOf("Ready for review"), "review"); assert.equal(kindOf("Bloqueada"), "");
});

test("applies only to the Jira projects with those statuses", () => {
  const f = flowOf(PLAIN);
  assert.equal(matchFlow(f, SIMPLE), null);
  const m = matchFlow(f, [...STATUSES.slice(0, 6), STATUSES[7], { id: "9", name: "Blocked", category: "indeterminate" }]);
  assert.deepEqual(m.missing, ["Post Deploy verification"]); assert.deepEqual(m.extra, ["Blocked"]);
  assert.equal(mergedState(m).kind, "ready"); assert.equal(startState(m).kind, "progress");
  assert.deepEqual(skipped(m, "In Code Review", "Done"), ["ready for QA", "in QA", "Ready for deployment"]);
  assert.deepEqual(skipped(m, "In QA", "In Progress"), []);
  assert.deepEqual(flowSteps(m).filter((s) => s.panel).map((s) => [s.kind, s.panel]), [["progress", "start"], ["ready", "merge-jira"]]);
});

test("a Jira in another language still follows the document: its own statuses come translated", () => {
  const es = { "To Do": "Tareas por hacer", "In Progress": "En curso", Done: "Finalizada" };
  const m = matchFlow(flowOf(PLAIN), STATUSES.map((s) => (es[s.name] ? { ...s, name: es[s.name], en: s.name } : s)));
  assert.deepEqual([m.states[0].name, m.states[1].name, m.states.at(-1).name], ["Tareas por hacer", "En curso", "Finalizada"]);
  assert.equal(m.states[1].kind, "progress"); assert.deepEqual([m.missing, m.extra], [[], []]);
  assert.deepEqual(skipped(m, "En curso", "Finalizada"), ["in code review", "ready for QA", "in QA", "Ready for deployment", "Post Deploy verification"]);
});

// A Jira with one issue, UM-1, that can go to any status.
function fake(statuses, at) {
  const s = { at, moves: [] }, cat = (x) => ({ id: x.id, name: x.name, statusCategory: { key: x.category } });
  const json = (b) => new Response(JSON.stringify(b), { status: 200 });
  s.fetch = async (url, o) => {
    const p = new URL(url).pathname;
    if (p === "/rest/api/3/project/UM/statuses") return json([{ statuses: statuses.map(cat) }]);
    if (p === "/rest/api/3/issue/UM-1") return json({ fields: { status: cat(statuses.find((x) => x.name === s.at)) } });
    if (p === "/rest/api/3/issue/UM-1/transitions" && o.method === "POST") { s.at = statuses.find((x) => "t" + x.id === JSON.parse(o.body).transition.id).name; s.moves.push(s.at); return new Response(null, { status: 204 }); }
    if (p === "/rest/api/3/issue/UM-1/transitions") return json({ transitions: [...statuses].reverse().map((x) => ({ id: "t" + x.id, name: "Go " + x.name, to: cat(x) })) });
    return new Response("{}", { status: 404 });
  };
  return s;
}
const CFG = { site: "acme.atlassian.net", email: "a@b.c", token: "x" };
const run = async (what, statuses, at, flow = null) => { const f = fake(statuses, at); const r = await createJira({ fetchImpl: f.fetch, teamFlow: () => flow })[what](CFG, "UM-1"); return { ...r, moves: f.moves }; };
const panelMoves = flowOf(PLAIN.replace("environment creado", "environment creado (lo mueve el panel)"));

test("merged: never to done over QA and the deploy", async () => {
  // Nothing says who moves it: Jira does, the panel leaves it and says so.
  let r = await run("merged", STATUSES, "In Code Review", flowOf(PLAIN));
  assert.deepEqual(r.moves, []); assert.match(r.note, /la mueve Jira/);
  r = await run("merged", STATUSES, "In Code Review", panelMoves);
  assert.deepEqual(r.moves, ["Ready for QA"]); assert.equal(r.status, "Ready for QA");
  // Already there, or further: not moved, and never backwards.
  for (const at of ["Ready for QA", "In QA", "Done"]) assert.deepEqual((await run("merged", STATUSES, at, panelMoves)).moves, [], at);
  // No workflow in the team's document, or one this Jira doesn't follow: the panel doesn't move it, and says why.
  r = await run("merged", STATUSES, "In Code Review");
  assert.deepEqual(r.moves, []); assert.match(r.note, /no tiene flujo de Jira/);
  assert.deepEqual((await run("merged", SIMPLE, "In Progress")).moves, []);
  assert.deepEqual((await run("merged", SIMPLE, "In Progress", panelMoves)).moves, []);
});

test("reviewed: to the review status when the PR is opened, only if the panel moves it and without jumping", async () => {
  const byPanel = flowOf(PLAIN), rev = byPanel.states.find((s) => s.kind === "review");
  // Without the team's workflow, nowhere.
  const free = await run("reviewed", STATUSES, "In Progress");
  assert.deepEqual([free.moved, free.plan.to, free.moves.length], [false, null, 0]);
  const jira = await run("reviewed", STATUSES, "In Progress", { ...byPanel, states: byPanel.states.map((s) => (s === rev ? { ...s, by: "jira" } : s)) });
  assert.deepEqual([jira.moved, jira.plan.by, jira.plan.to, jira.moves.length], [false, "jira", rev.name, 0]);
  const mine = { ...byPanel, states: byPanel.states.map((s) => (s === rev ? { ...s, by: "panel" } : s)) };
  const moved = await run("reviewed", STATUSES, "In Progress", mine);
  assert.deepEqual([moved.moved, moved.from, moved.status, moved.moves.length], [true, "In Progress", "In Code Review", 1]);
  for (const at of ["In Code Review", "In QA", "Done"]) { const r = await run("reviewed", STATUSES, at, mine); assert.deepEqual([r.moved, r.status, r.moves.length], [false, at, 0], at); }
  const jump = await run("reviewed", STATUSES, "To Do", mine);
  assert.equal(jump.moved, false); assert.match(jump.note, /In Progress/i);
  const three = await run("reviewed", STATUSES.filter((s) => /^(To Do|In Progress|Done)$/i.test(s.name)), "In Progress", mine);
  assert.deepEqual([three.moved, three.plan.to], [false, null]);
});
test("start: to the workflow's in progress, not to the first status Jira offers, and never backwards; without one, nowhere", async () => {
  assert.deepEqual((await run("start", STATUSES, "To Do", panelMoves)).moves, ["In Progress"]);
  assert.deepEqual((await run("start", STATUSES, "In QA", panelMoves)).moves, []);
  assert.deepEqual((await run("start", STATUSES, "To Do")).moves, []);
});

test("for QA, with the workflow: code review and ready for QA, not in QA nor after the deploy; with the day it got to its status", async () => {
  const bodies = [], f = async (url, o) => {
    const p = new URL(url).pathname;
    if (p.endsWith("/UM/statuses")) return new Response(JSON.stringify([{ statuses: STATUSES.map((x) => ({ id: x.id, name: x.name, statusCategory: { key: x.category } })) }]));
    if (p.endsWith("/search/jql")) { const b = JSON.parse(o.body); bodies.push(b); return new Response(JSON.stringify({ isLast: true, issues: /statusCategoryChangedDate/.test(b.jql) ? [{ key: "UM-5", fields: { summary: "x", status: { name: "In QA", statusCategory: { key: "indeterminate" } }, statuscategorychangedate: "2026-12-01T10:00:00Z" }, changelog: { histories: [{ created: "2026-12-13T10:00:00Z", items: [{ field: "status" }] }] } }] : [] })); }
    return new Response("[]");
  };
  const o = await createJira({ fetchImpl: f, teamFlow: () => flowOf(PLAIN) }).overview(CFG, "UM");
  assert.deepEqual(o.qa.groups.map((g) => g.kind), ["review", "ready"]);
  assert.match(bodies.find((b) => /statusCategoryChangedDate/.test(b.jql)).jql, /status in \(3, 4\)/);
  assert.equal(o.qa.issues[0].since, "2026-12-13T10:00:00Z");
});

test("transitions: what each status means and what the move skips", async () => {
  const f = fake(STATUSES, "In Code Review");
  const t = Object.fromEntries((await createJira({ fetchImpl: f.fetch, teamFlow: () => flowOf(PLAIN) }).transitions(CFG, "UM-1")).map((x) => [x.to, x]));
  assert.deepEqual(t["Ready for QA"].skips, []); assert.match(t["Ready for QA"].meaning, /mergeado/);
  assert.equal(t.Done.skips.length, 4); assert.deepEqual(t["To Do"].skips, []);
  // "Move to …": the status right after this one, only one of them.
  assert.equal(t["Ready for QA"].next, true); assert.deepEqual(Object.values(t).filter((x) => x.next).length, 1);
});

test("transitions: the next status without a workflow comes from the board, and a done ticket has none", async () => {
  const next = async (at, flow = null) => (await createJira({ fetchImpl: fake(STATUSES, at).fetch, teamFlow: () => flow }).transitions(CFG, "UM-1")).find((x) => x.next)?.to;
  assert.equal(await next("In QA"), "Ready for Deployment");
  assert.equal(await next("To Do", flowOf(PLAIN)), "In Progress");
  assert.equal(await next("Done"), undefined);
});

test("nextStatus: the first allowed one after it, never backwards", () => {
  const order = ["To Do", "In Progress", "Review", "Done"];
  assert.equal(nextStatus(order, "in progress", ["Done", "To Do", "Review"]), "Review");
  assert.equal(nextStatus(order, "Review", ["To Do"]), null);
  assert.equal(nextStatus(order, "Elsewhere", ["Done"]), null);
});

test("the sprint by status, with the oldest ticket of each", () => {
  const issue = (key, n, moved) => ({ key, fields: { summary: key, status: { name: STATUSES[n].name, statusCategory: { key: CATS[n] } }, created: "2026-12-01T10:00:00Z", updated: "2026-12-14T10:00:00Z" },
    changelog: { histories: moved ? [{ created: "2026-12-02T10:00:00Z", items: [{ field: "status" }] }, { created: moved, items: [{ field: "status" }] }] : [] } });
  const s = computeSprint({ sprint: { id: 1 }, now: Date.parse("2026-12-15T10:00:00Z"), flow: matchFlow(flowOf(PLAIN), STATUSES), blockedKeys: ["UM-2"],
    issues: [issue("UM-1", 3, "2026-12-14T10:00:00Z"), issue("UM-2", 3, "2026-12-10T10:00:00Z"), issue("UM-3", 7, "2026-12-09T10:00:00Z")] });
  const ready = s.flow.steps[3];
  assert.deepEqual([ready.count, ready.oldest, ready.blocked, ready.tickets[0].key], [2, 5, 1, "UM-2"]);
  assert.equal(s.flow.steps[7].count, 1); assert.equal(s.flow.steps[7].oldest, null);
  assert.equal(computeSprint({ sprint: { id: 1 }, issues: [] }).flow, undefined);
});

test("a ticket past QA is not ready to test", () => {
  const prs = [{ repo: "o/r", number: 1, state: "MERGED", ci: { state: "success" } }];
  assert.equal(verdict({ status: "Ready for deployment", past: true, prs }).label, "readiness.past_qa");
  assert.equal(verdict({ status: "Ready for QA", stage: "ready", prs }).level, "green");
});

test("statuses in the order of the board's columns, with the ones it leaves out in their place", async () => {
  const blocked = { id: "9", name: "Blocked", category: "indeterminate" }, all = [...STATUSES].reverse().concat(blocked);
  const board = ["1", "9", "2", "3", "4", "5", "8"]; // To Do, Blocked, In Progress… without the two deploy statuses
  const names = ["To Do", "Blocked", "In Progress", "In Code Review", "Ready for QA", "In QA"];
  assert.deepEqual(statusOrder(all, board, matchFlow(flowOf(PLAIN), all)), [...names, "Ready for Deployment", "Post Deploy Verification", "Done"]);
  // No board: the workflow's order; neither: to do, in progress, done.
  assert.deepEqual(statusOrder(all, [], matchFlow(flowOf(PLAIN), all)), [...STATUSES.slice(0, 7).map((s) => s.name), "Blocked", "Done"]);
  assert.deepEqual(statusOrder([SIMPLE[2], SIMPLE[1], SIMPLE[0]]), ["To Do", "In Progress", "Done"]);

  // The first board with this project's statuses rules; one of another project or that fails is passed over.
  const asked = [], f = async (url) => {
    const p = new URL(url).pathname; asked.push(p);
    const of = (ids) => new Response(JSON.stringify({ columnConfig: { columns: ids.map((id) => ({ name: "c" + id, statuses: [{ id }] })) } }));
    if (p.endsWith("/UM/statuses")) return new Response(JSON.stringify([{ statuses: all.map((x) => ({ id: x.id, name: x.name, statusCategory: { key: x.category } })) }]));
    if (p.endsWith("/board/5/configuration")) return new Response("{}", { status: 404 });
    if (p.endsWith("/board/6/configuration")) return of(["100", "101"]);
    return of(board);
  };
  const o = await createJira({ fetchImpl: f }).order(CFG, "UM", [5, 6, 7, 8]);
  assert.deepEqual(o.slice(0, 6), names); assert.equal(o.at(-1), "Done");
  assert.ok(!asked.some((p) => p.includes("/board/8/")));
});

test("how the team tests: the steps and where the ticket goes, however it is written", () => {
  const plan = (body, title = "Cómo probamos un ticket", role = "qa") => { const p = parseQaPlan([{ role, title, name: "x", body }]); return p && [p.steps, p.ok, p.fail]; };
  assert.deepEqual(plan("- probar A, B, C\n- dejar pruebas\n- ok? -> pasar a Ready for Deployment\n- error? -> pasar a ToDo"), [["probar A, B, C", "dejar pruebas"], "Ready for Deployment", "ToDo"]);
  for (const [ok, fail] of [["OK → Ready for Deployment", "Error → To Do"], ["**Si va bien**: pasar a «Ready for Deployment»", "Si falla, devolverlo a To Do"], ["✅ OK: Ready for Deployment", "❌ KO: To Do"],
    ["Si funciona pasarlo a Ready for Deployment", "Si no funciona pasarlo a To Do"], ["| OK | Ready for Deployment |", "| Error | To Do |"], ["If it passes, move it to Ready for Deployment", "If it fails, move it back to To Do"], ["OK -&gt; Ready for Deployment", "Error -&gt; To Do"]]) {
    const [, o, f] = plan(`${ok}\n${fail}`);
    assert.equal(statusIn(o, STATUSES.map((s) => s.name)), "Ready for Deployment", ok);
    assert.equal(statusIn(f, STATUSES.map((s) => s.name)), "To Do", fail);
  }
  // Not an outcome: it says how, not where.
  assert.deepEqual(plan("- Fallos: cómo se reportan\n- Errores: con captura"), [["Fallos: cómo se reportan", "Errores: con captura"], "", ""]);
  // Each step as a skill of its own.
  const many = parseQaPlan([{ role: "qa", title: "Probar el login", body: "Con dos usuarios." }, { role: "qa", title: "Dejar pruebas", body: "En el ticket." }, { role: "qa", title: "Resultado", body: "OK → Ready for Deployment" }, { role: "dev", title: "Tests", body: "- x" }]);
  assert.deepEqual([many.steps, many.ok], [["Probar el login", "Dejar pruebas"], "Ready for Deployment"]);
  assert.equal(parseQaPlan([{ role: "all", title: "Flujo de Jira", body: PLAIN }, { role: "dev", title: "Cómo probamos", body: "OK → Done" }]), null);
  const tpl = parseQaPlan(parseTeamDoc(TEMPLATE));
  assert.deepEqual([tpl.steps.length, tpl.ok, tpl.fail], [2, "Ready for Deployment", "To Do"]);
});

test("qaPlan: this Jira's names, what it lacks, and the workflow when the document says nothing", async () => {
  const of = (statuses, flow, plan) => createJira({ fetchImpl: fake(statuses, "To Do").fetch, teamFlow: () => flow }).qaPlan(CFG, "UM", plan);
  const doc = { title: "QA", steps: ["a"], ok: "ready for deployment y avisar", fail: "ToDo" };
  let p = await of(STATUSES, flowOf(PLAIN), doc);
  assert.deepEqual([p.ok, p.fail, p.steps], [{ to: "Ready for Deployment" }, { to: "To Do" }, ["a"]]);
  p = await of(SIMPLE, null, doc);
  assert.deepEqual([p.ok, p.fail], [{ unknown: "ready for deployment y avisar" }, { to: "To Do" }]);
  p = await of(STATUSES, flowOf(PLAIN), null);
  assert.equal(p.ok.to, "Ready for deployment"); assert.equal(p.ok.by, "jira"); assert.equal(p.fail, null);
});

test("tested: moves the ticket where QA says, through In QA and over nothing else", async () => {
  const go = async (at, to, statuses = STATUSES) => { const f = fake(statuses, at); const r = await createJira({ fetchImpl: f.fetch, teamFlow: () => flowOf(PLAIN) }).tested(CFG, "UM-1", to); return { ...r, moves: f.moves }; };
  assert.deepEqual((await go("In QA", "Ready for Deployment")).moves, ["Ready for Deployment"]);
  assert.deepEqual((await go("Ready for QA", "Ready for Deployment")).moves, ["In QA", "Ready for Deployment"]);
  assert.deepEqual((await go("In QA", "To Do")).moves, ["To Do"]);
  const early = await go("In Code Review", "Ready for Deployment");
  assert.deepEqual([early.moved, early.moves], [false, []]); assert.match(early.note, /Ready for QA/i);
  const there = await go("To Do", "To Do");
  assert.deepEqual([there.moved, there.note, there.moves], [false, "", []]);
});
