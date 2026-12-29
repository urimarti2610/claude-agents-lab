// The start page's «Te espera» (web/js/landing-wait.js) with its security row (landing-security.js): what goes in, in which order, and that it stays as it was when it is drawn again.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Node } from "../testing/nodes.mjs";

const web = (f) => fs.readFileSync(new URL("../../web/js/" + f, import.meta.url), "utf8");
const chat = (id, project, over = {}) => ({ id, project, title: "Task " + id, status: "waiting", updated: 1, ...over });
const team = (state, pending = 0) => ({ state, pending, team: {}, devs: 1, jobs: [], sprint: { done: 1, total: 3 } });
const group = (id, severity = "high") => ({ severity, alerts: [{ severity, source: "gh:" + id }] });
const repo = (project, groups = [], over = {}) => ({ project, repo: "acme/" + project, repoName: "", groups, off: [], unread: false, defaultBranch: "main", ...over });

// The start page with this state. ready: project -> its PRs ready to merge; security: what /api/security says (undefined: still being read).
function page({ chats = [], crews = {}, ready = {}, security, role = "solo", projects = ["web", "docs", "api", "blog"], offices = false } = {}) {
  const box = new Node("div"), el = (tag, cls, text) => new Node(tag, cls, text), document = { activeElement: null, createTextNode: String }, went = [], calls = [], store = new Map(offices ? [["panelLandingView", "offices"]] : []); box.id = "cmLanding";
  Node.prototype.focus = function () { document.activeElement = this; };
  const button = (k, cls, label, fn) => { const b = el("button", cls); b.dataset.k = k; b.append(...label); b.onclick = fn; return b; }, fill = (k, v) => (v ? `${k}${JSON.stringify(v)}` : k);
  const state = { projects: projects.map((name) => ({ name })), chats, crews, jiraLinks: {}, archivedCount: 0, role };
  const env = {
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, document, $: (s) => (s.includes(" ") ? box.querySelector(s) : box), LANG: "en", CSS: { escape: String }, state, el, L: fill, ghSub: "", setTimeout: () => 0, clearTimeout() {},
    oct: (n, cls = "") => el("svg", `${n} ${cls}`), pjButton: button, tdButton: (cls, text) => button("", cls, text ? [text] : []), pjIcon: () => el("i"), statusIcon: () => el("svg"), autoMenu() {}, gst: () => el("span"), toast() {},
    pjDraw: (b, sig, make) => b.replaceChildren(...make()), byName: (a, b) => a.localeCompare(b), ghFold: (s) => s.toLowerCase(), projectHue: () => 1, ago: () => "", noEmoji: String, statusText: (c) => c.status, jiraKeyOf: () => null, JIRA_IN_TITLE: /x^/,
    cmLinked: () => [], cm: { data: new Map(), errors: new Map() }, cmCount: (one, many, n) => fill(n === 1 ? one : many, { n }), coDraw: () => [], ofWatch() {}, coTalking: () => false, tdTasks: (p) => state.chats.filter((c) => c.project === p),
    signalItems: (p) => (role !== "pm" && ready[p] ? [{ kind: "ok", icon: "pr", text: "READY", n: ready[p], repo: "" }] : []), GH_SEV: { low: ["", ""] }, secFixCount: String, secFixTask: (p, g) => state.chats.find((c) => c.sources?.includes(g.alerts[0].source)) || null,
    linkedTask: () => null, ownerButton: () => el("button", "owner"), secFixAll: (r, left) => ({ title: "", text: "", sources: left.flatMap((g) => g.alerts.map((a) => a.source)) }), secFixNewTask: async (p, r, title, text, sources) => { calls.push(["task", p, sources]); return { id: "new" }; },
    api: async (url, body) => { calls.push([url, body]); return page.security; }, refreshState: async () => {}, openChat() {}, openLinked() {}, openSetup() {}, location: {},
    goPage: (p, x) => went.push(["task", x.chat]), goCamino: (x) => went.push([x.tab, x.project]), goProject: (p) => went.push([store.get("panelGhSub"), p]), pjRemember: (p, x) => went.push([x.tab, p]),
  };
  page.security = security;
  const { draw, lnSec } = new Function(...Object.keys(env), `${web("landing-offices.js")}\n${web("landing.js")}\n${web("landing-wait.js")}\n${web("landing-security.js")}\nloRoom = (name) => [el("b", "room", name)];\nreturn { draw: lnDraw, lnSec };`)(...Object.values(env));
  Object.assign(lnSec, security === undefined ? { busy: true } : { data: security, at: Date.now() });
  draw();
  const wait = () => box.querySelector(".ln-wait"), has = (cls) => box.all().filter((n) => n.classList.contains(cls)), key = (k) => box.querySelector(`[data-k="${k}"]`);
  return { box, state, draw, lnSec, wait, has, key, went, calls, document, click: (k) => key(k).onclick(), rows: () => has("ln-w").map((n) => n.dataset.k || "sec"), said: () => wait().textContent };
}
const FULL = { chats: [chat("old", "web"), chat("new", "docs", { updated: 5 }), chat("busy", "web", { status: "working" })], crews: { web: team("working"), docs: team("off", 2), api: team("working", 1) }, ready: { web: 1, blog: 2 },
  security: { repos: [repo("web", [group(1, "critical")]), repo("blog", [group(2)], { off: ["codeql"] }), repo("api")], failed: [] } };

test("tasks (newest first), teams and PRs by name, and security always last, in one box above the projects", () => {
  const p = page(FULL), at = p.box.children.map((n) => n.className);
  assert.deepEqual(p.rows(), ["w:new", "w:old", "wt:api", "wt:docs", "wp:blog", "sec:list"]); // web has a team: its PR isn't here
  assert.equal(p.has("ln-wait").length, 1); assert.ok(at.indexOf("ln-wait") < at.indexOf("ln-grid"));
  assert.equal(p.has("counter")[0].textContent, "6");
  assert.deepEqual(page({ ...FULL, offices: true }).rows(), p.rows());
});
test("each row says its project and what it waits for, and goes where it is solved", () => {
  const p = page({ ...FULL, chats: [chat("q", "web", { pending: { title: "x", questions: [{ question: "Red or blue?" }] } }), chat("p", "web", { pending: { title: "git push" } })] });
  assert.match(p.key("w:q").attrs["aria-label"], /^web\. Task q\. Red or blue\?\. landing\.answer$/);
  assert.match(p.key("w:p").attrs["aria-label"], /git push.*landing\.see_permission$/);
  for (const k of ["w:q", "wt:api", "wp:blog"]) p.click(k);
  assert.deepEqual(p.went, [["task", "q"], ["equipo", "api"], ["github", "blog"], ["prs", "blog"]]);
});
test("what is in the block is not said again in a card", () => {
  const p = page({ ...FULL, chats: [chat("a", "blog")] });
  assert.doesNotMatch(p.has("ln-card").map((c) => c.textContent + c.children[0].attrs["aria-label"]).join(), /READY/);
  assert.match(p.has("ln-top")[0].textContent, /landing\.n_projects/);
});
test("with more than 6, the first 5 and a button for the rest; security stays in sight", () => {
  const p = page({ ...FULL, crews: {}, ready: {}, chats: Array.from({ length: 8 }, (_, i) => chat("t" + i, "web", { updated: 9 - i })) });
  assert.equal(p.rows().length, 6); assert.equal(p.rows().at(-1), "sec:list");
  p.key("wmore").focus(); p.click("wmore");
  assert.equal(p.rows().length, 9); assert.equal(p.document.activeElement, p.key("wmore"));
});
test("nothing waits: a line, with security's actions folded in it", () => {
  const p = page({ security: { repos: [repo("web", [], { off: ["codeql"] })], failed: [] } });
  assert.equal(p.has("ln-wait-list").length, 0); assert.match(p.said(), /landing\.nothing_waits/);
  assert.equal(p.box.querySelector("#lnSecFold").hidden, true); p.click("sec:list"); assert.equal(p.box.querySelector("#lnSecFold").hidden, false);
  assert.ok(p.key("sec:off") && p.key("sec:review") && !p.key("sec:all"));
});
test("alerts that already have their task don't wait for you, and are not said to be none", () => {
  const p = page({ chats: [chat("fix", "web", { status: "working", sources: ["gh:1"] })], security: { repos: [repo("web", [group(1)])], failed: [] } });
  assert.equal(p.has("ln-wait-list").length, 0); assert.match(p.said(), /one_alert_in.*all_going/); assert.equal(p.key("sec:all"), null);
});
test("security that can't be read says so and can be tried again; what was read before stays", async () => {
  const p = page(); Object.assign(p.lnSec, { busy: false, at: Date.now(), error: "no network" }); p.draw();
  assert.match(p.said(), /landing_security\.error/); assert.ok(p.key("sec:retry"));
  page.security = FULL.security; p.click("sec:retry"); await new Promise(setImmediate);
  assert.ok(p.key("sec:all")); assert.equal(p.key("sec:retry"), null);
  p.lnSec.error = "again"; p.draw(); assert.ok(p.key("sec:retry") && p.key("sec:all"));
});
test("fixing everything and turning protections on ask for a second click", async () => {
  const p = page(FULL);
  p.key("sec:all").focus(); p.click("sec:all"); assert.equal(p.calls.length, 0); assert.match(p.key("sec:all").textContent, /fix_all_sure/); assert.equal(p.document.activeElement, p.key("sec:all"));
  p.click("sec:all"); await new Promise(setImmediate); assert.deepEqual(p.calls, [["task", "web", ["gh:1"]], ["task", "blog", ["gh:2"]]]);
  p.click("sec:off"); assert.equal(p.calls.length, 2); p.click("sec:off"); await new Promise(setImmediate);
  assert.deepEqual(p.calls[2], ["/api/gh/codeql", { project: "blog", repo: "" }]);
  const one = page(FULL); one.click("sec:fix:acme/blog"); await new Promise(setImmediate); assert.deepEqual(one.calls, [["task", "blog", ["gh:2"]]]);
});
test("a live change keeps the focus, what was unfolded and the review menu", () => {
  const p = page(FULL); p.click("sec:list"); p.has("lns-review")[0].open = true; p.key("wt:docs").focus();
  p.state.chats = [...p.state.chats, chat("more", "api", { updated: 9 })]; p.draw();
  assert.equal(p.rows()[0], "w:more"); assert.equal(p.document.activeElement, p.key("wt:docs"));
  assert.equal(p.box.querySelector("#lnSecFold").hidden, false); assert.equal(p.has("lns-review")[0].open, true);
  p.state.crews = { ...p.state.crews, docs: team("off") }; p.draw(); // answered: its row is gone
  assert.equal(p.document.activeElement.id, "lnWaitH");
});
test("security arriving later goes under the rows already there, also with the repos folded", () => {
  const p = page({ ...FULL, security: undefined }); assert.match(p.said(), /landing_security\.reading/);
  const before = p.rows().slice(0, -1); Object.assign(p.lnSec, { busy: false, at: Date.now(), data: FULL.security }); p.draw();
  assert.deepEqual(p.rows().slice(0, -1), before); assert.ok(p.key("sec:all"));
});
test("without teams none is mentioned; product sees neither security nor PRs", () => {
  const p = page({ ...FULL, crews: {} }); assert.doesNotMatch(p.said(), /team|crew\./); assert.deepEqual(p.rows(), ["w:new", "w:old", "wp:blog", "wp:web", "sec:list"]);
  const pm = page({ ...FULL, role: "pm" }); assert.deepEqual(pm.rows(), ["w:new", "w:old", "wt:api", "wt:docs"]); assert.doesNotMatch(pm.said(), /landing_security/);
});
test("the block asks the server for nothing", () => assert.doesNotMatch(web("landing-wait.js"), /\bapi\(|fetch\(/));
