// The team that runs a project by itself, through the real server: from Play to a merged and deployed sprint, and what stops it.
import { HOME } from "../testing/home.mjs";
import { get, ghCalls, git, post, repo, until } from "../testing/serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { crewSweep, crewView, plan } = await import("../crew.mjs");
const { apply, brief, newCrew } = await import("../../crew.mjs");
const { chats } = await import("../chats.mjs");
const { clients } = await import("../events.mjs");
const { refreshProjects } = await import("../projects.mjs");
const dir = repo("web"), remote = path.join(HOME, "github.com/acme/web.git");
fs.mkdirSync(remote, { recursive: true });
git(remote, "init", "-q", "--bare"); git(dir, "remote", "add", "origin", remote); git(dir, "push", "-q", "origin", "main");
repo("local");
await refreshProjects();

let pct = 10;
plan.usage = async () => ({ available: true, fiveHour: { pct, resetsAt: new Date(Date.now() + 3_600_000).toISOString() }, sevenDay: { pct: 1, resetsAt: new Date(Date.now() + 86_400_000).toISOString() } });
const ACTS = path.join(HOME, "acts.json");
process.env.FAKE_CLAUDE_ACTS = ACTS;
const answer = (r) => ({ act: "said", say: "ok\n```json\n" + JSON.stringify(r) + "\n```" });
const acts = (more) => fs.writeFileSync(ACTS, JSON.stringify({
  "Define el producto*": answer({ product: "# Web", stories: [{ title: "Página de inicio", criteria: ["se ve"] }], needs: ["Una clave de pagos"], say: "Definido" }),
  "Planifica el sprint*": answer({ goal: "Que se vea", stories: ["H1"] }),
  "Haz esta historia*": answer({ ok: true, pr: "https://github.com/acme/web/pull/7", summary: "hecho", decisions: [{ what: "Sin framework", why: "una sola página" }] }),
  "Prueba esta historia*": answer({ ok: true, summary: "probado" }),
  "El sprint 1*": answer({ ok: true, url: "https://web.example", summary: "desplegado" }),
  "Repasa el backlog*": answer({ stories: [], say: "Está todo" }),
  ...more,
}));
const gitHub = (more) => { process.env.FAKE_GH_PR = JSON.stringify({ state: "OPEN", baseRefName: "main", headRefOid: "s1", mergeable: "MERGEABLE", statusCheckRollup: [{ conclusion: "SUCCESS" }], ...more }); };
const crew = () => crewView("web");
// Looks as the timer would, without its waits, until `check`. Stuck is a while with nothing new, not a slow computer: a sprint is
// many processes one after another.
async function run(check) {
  for (let last = "", since = 0, end = performance.now() + 60_000; !check();) {
    const now = JSON.stringify([crew(), [...chats.values()].map((c) => [c.status, c.log.length])]);
    if (now !== last) { last = now; since = performance.now(); }
    if (performance.now() - since > 10_000 || performance.now() > end) throw new Error("stuck: " + JSON.stringify(crew()));
    await crewSweep(); await new Promise((r) => setTimeout(r, 30));
  }
}
const GOAL = { project: "web", goal: "Una web", devs: 1, deploy: true };

test("it needs a goal and a repo on GitHub", async () => {
  assert.equal((await post("/api/crew/play", { project: "local", goal: "x" })).status, 400);
  assert.equal((await post("/api/crew/play", { project: "web", goal: " " })).status, 400);
  assert.equal((await post("/api/crew/play", { project: "../web", goal: "x" })).status, 400);
  assert.equal((await get("/api/crew?project=web")).json().crew, null);
});

test("in short, for the start page: how it is, its open sprint and what waits for you, each thing once", () => {
  const c = newCrew("x", { goal: "secreto", context: "secreto" }), S = (id, state, more) => ({ id, title: "secreto", state, sprint: 2, after: [], ...more });
  assert.deepEqual(brief(c), { said: null, state: "off", sprint: null, done: 0, pending: 0, team: { pm: true, em: true, qa: true }, devs: c.devs, jobs: [] });
  Object.assign(c, {
    runs: [{ n: 1, started: 1 }], sprints: [{ n: 1, ended: 5 }, { n: 2, goal: "secreto" }], diary: [{ t: 1, role: "pm", text: "secreto" }, { t: 2, role: "pm", text: "Los\npagos " + "x".repeat(400) }, { t: 3, role: "qa", text: "secreto" }, { t: 4, role: "you", text: "secreto" }], needs: [{ id: "N1", text: "secreto" }],
    stories: [S("H1", "done"), S("H2", "done", { sprint: 1 }), S("H3", "dropped"), S("H4", "blocked", { hold: "yours" }), S("H5", "merge", { hold: "yours" }), S("H6", "merge"), S("H7", "dev"), S("H8", "blocked", { sprint: 1 }), { id: "H9", state: "backlog", after: [] }]
  });
  const { team, devs, jobs, said: line, ...said } = brief(c);
  // Only the last line of who reads the orders, cut short.
  assert.deepEqual([line.t, line.role, line.text.length, line.text.startsWith("Los pagos xxx")], [2, "pm", 240, true]);
  assert.equal(brief({ ...c, team: { pm: false, em: true, qa: true } }).said, null);
  assert.deepEqual(said, { state: "off", sprint: { done: 1, total: 5, states: ["done", "blocked", "merge", "merge", "dev"] }, done: 2, pending: 4 });
  // An answer that blocks its story and asks for what it lacks is one thing to do, until the story is tried again.
  apply(c, { kind: "dev", story: "H7" }, { ok: false, summary: "falta la clave", needs: ["La clave"] }, { repos: [], now: 1 });
  assert.equal(brief(c).pending, 5);
  c.stories.find((s) => s.id === "H7").state = "dev";
  assert.equal(brief(c).pending, 5);
  const state = (more) => brief({ ...c, ...more }).state;
  assert.deepEqual([state({ on: true }), state({ on: true, jobs: [{}] }), state({ on: true, jobs: [{}], wait: { why: "five" } }), state({ runs: [{ n: 1, ended: 5 }] })], ["starting", "working", "waiting", "ended"]);
  assert.ok(!JSON.stringify(brief(c)).includes("secreto"));
});
test("in short, what its room is drawn from: who is in it and what each one is on, with only that story's title", () => {
  const c = newCrew("x", { goal: "secreto", team: { pm: false, em: true, qa: true }, devs: 3 });
  Object.assign(c, {
    on: true, stories: [{ id: "H1", title: "Pagar", detail: "secreto", state: "dev", after: [] }, { id: "H2", title: "secreto", state: "todo", after: [] }],
    jobs: [{ kind: "dev", story: "H1", chat: "a", at: 1, halted: true }, { kind: "next", chat: "b", at: 1, asked: true }]
  });
  const b = brief(c);
  assert.deepEqual([b.team, b.devs, b.jobs], [{ pm: false, em: true, qa: true }, 3, [{ role: "dev", kind: "dev", story: "H1", title: "Pagar", chat: "a", halted: true }, { role: "em", kind: "next", story: "", title: "", chat: "b", halted: false }]]);
  assert.ok(!JSON.stringify(b).includes("secreto"));
});

test("no room in the plan: nothing starts, and it says until when", async () => {
  acts(); gitHub(); pct = 85;
  assert.equal((await post("/api/crew/play", GOAL)).status, 200);
  await run(() => crew().wait);
  assert.equal(crew().wait.why, "five");
  assert.equal(chats.size, 0);
});

test("from Play to production, with nobody there, and it stops when there is nothing left", async () => {
  pct = 10;
  await post("/api/crew/pause", { project: "web" });
  assert.equal(crew().on, false);
  // Each story's PR is looked at again only after a while: here, at once.
  const real = Date.now; let ahead = 0;
  Date.now = () => real() + (ahead += 400);
  try {
    await post("/api/crew/play", GOAL);
    await run(() => !crew().on);
  } finally { Date.now = real; }
  const c = crew();
  assert.equal(c.reason, "finished");
  assert.deepEqual(c.stories.map((s) => [s.title, s.state, s.pr.number]), [["Página de inicio", "done", 7]]);
  assert.deepEqual([c.sprints.length, c.sprints[0].done, c.sprints[0].release.url], [1, 1, "https://web.example"]);
  assert.deepEqual(c.needs.map((n) => n.text), ["Una clave de pagos"]);
  const r = (await get("/api/crew/report?project=web")).json().report;
  assert.deepEqual([r.reason, r.closed.length, r.prs[0].state, r.decisions[0].role, r.decisions[0].why], ["finished", 1, "merged", "dev", "una sola página"]);
  assert.ok(r.ended >= r.started);
  const merges = ghCalls().filter((a) => a[0] === "pr" && a[1] === "merge");
  assert.equal(merges.length, 1); assert.ok(!merges[0].includes("--admin"), "never past the repo's own rules");
  assert.ok([...chats.values()].every((x) => x.archived && x.mode === "auto" && !x.crew.alone), "nothing left open");
  assert.equal(git(dir, "status", "--porcelain"), ""); assert.equal(git(dir, "branch", "--show-current"), "main");
});

test("the page gets every team in short, and the same with each change", async () => {
  const { team, devs, diary } = crew(), { t, role, text } = diary.findLast((d) => d.role === "pm"), short = { web: { said: { t, role, text }, state: "ended", sprint: null, done: crew().stories.filter((s) => s.state === "done").length, pending: 1, team, devs, jobs: [] } }, sent = [];
  assert.deepEqual((await get("/api/state")).json().crews, short);
  const page = { write: (x) => sent.push(x) }; clients.add(page);
  try { await post("/api/crew/save", { project: "web", devs: 1 }); } finally { clients.delete(page); }
  const told = sent.map((x) => JSON.parse(x.slice(5))).find((m) => m.type === "crew");
  assert.deepEqual(told.brief, { ...short.web, devs: 1 });
  assert.deepEqual([told.crew.pending, crew().pending], [1, 1], "the tray of its room, as many as the start page");
});

test("what it asked for, done by the person, goes to product as news", async () => {
  await post("/api/crew/need", { project: "web", id: crew().needs[0].id });
  assert.deepEqual([crew().needs.length, crew().notes], [0, 1]);
});

test("pausing cuts what is running; Play goes on from there; stopping one of its tasks pauses all", async () => {
  acts({ "Repasa el backlog*": { act: "slow" }, "Te habías quedado*": { act: "slow" } });
  await post("/api/crew/play", GOAL);
  await run(() => crew().jobs.length);
  const chat = chats.get(crew().jobs[0].chat);
  await until(() => chat.log.some((e) => e.t === "claude"));
  await post("/api/crew/pause", { project: "web" });
  await until(() => chat.status === "idle");
  assert.equal(crew().jobs[0].halted, true); assert.equal(chat.crew.alone, false);
  await post("/api/crew/play", GOAL);
  await run(() => chat.status === "working");
  assert.equal(chat.crew.alone, true);
  assert.match(chat.asks.at(-1).text, /sigue donde lo dejaste/);
  await until(() => chat.log.filter((e) => e.t === "claude").length > 1);
  await post(`/api/chats/${chat.id}/stop`);
  await run(() => !crew().on);
  assert.equal(crew().reason, "you_stopped");
});

test("well past the limit what runs is cut, and it goes on by itself when there is room", async () => {
  await post("/api/crew/play", GOAL);
  const chat = chats.get(crew().jobs[0].chat);
  await run(() => chat.status === "working");
  const real = Date.now; let ahead = 0;
  Date.now = () => real() + ahead;
  try {
    pct = 100; ahead = 60_000;
    await run(() => crew().jobs[0].halted);
    await until(() => chat.status === "idle");
    acts({ "Te habías quedado*": answer({ stories: [], say: "ya" }) });
    pct = 10; ahead = 4_000_000;
    await run(() => !crew().on);
  } finally { Date.now = real; }
  assert.equal(crew().reason, "finished");
});

test("a permission nobody can give is refused at once, not left waiting", async () => {
  const { createChat } = await import("../new-chat.mjs");
  const chat = createChat({ name: "web", path: dir }, "T", "auto", { crew: { role: "dev", kind: "dev", alone: true, base: "main" } });
  await post(`/api/chats/${chat.id}/send`, { text: "permission" });
  await until(() => chat.turns);
  assert.match(chat.log.filter((e) => e.t === "claude").at(-1).text, /"deny"/);
  assert.equal(chat.pending, null);
});
