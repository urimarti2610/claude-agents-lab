// The start page's projects and their teams (web/js/landing.js): without any team, the page says nothing about them.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Node } from "../testing/nodes.mjs";

const web = (f) => fs.readFileSync(new URL("../../web/js/" + f, import.meta.url), "utf8"), KEY = "panelLandingView";

const team = (state, pending = 0) => ({ state, pending, sprint: null });
// The start page with these teams and this choice saved. `web` has a task and `docs` nothing going on.
function page({ crews = {}, saved } = {}) {
  const store = new Map(saved ? [[KEY, saved]] : []), box = new Node("div"), el = (tag, cls, text) => new Node(tag, cls, text); box.id = "cmLanding";
  const button = (k, cls, label, fn) => { const b = el("button", cls); b.dataset.k = k; b.append(...label); b.onclick = fn; return b; };
  const env = {
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }, document: { activeElement: null, createTextNode: String }, $: () => box, LANG: "en",
    state: { projects: [{ name: "web" }, { name: "docs" }], chats: [{ id: "a", project: "web", title: "Pay", status: "idle" }], crews, jiraLinks: {}, archivedCount: 0, role: "solo" },
    el, L: (k) => k, oct: (n) => el("svg", n), pjButton: button, tdButton: (cls, text = "") => button("", cls, [text]), pjIcon: () => el("i"), statusIcon: () => el("svg"), autoMenu() {},
    pjDraw: (b, sig, make) => b.replaceChildren(...make()), byName: (a, b) => a.localeCompare(b), ghFold: (s) => s.toLowerCase(), projectHue: () => 1, ago: () => "", noEmoji: String, statusText: () => "", jiraKeyOf: () => null,
    JIRA_IN_TITLE: /x^/, cmLinked: () => [], cm: { data: new Map(), errors: new Map() }, cmCount: (one, n) => n, signalItems: () => [], lnSecurity: () => null, lnSec: { open: false }, openSetup() {}, goCamino() {}, goPage() {}, goProject() {}, CSS: { escape: String },
  };
  env.tdTasks = (p) => env.state.chats.filter((c) => c.project === p);
  const lnDraw = new Function(...Object.keys(env), `${web("landing.js")}\n${web("landing-wait.js")}\nreturn lnDraw;`)(...Object.values(env));
  lnDraw();
  const has = (cls) => box.all().filter((n) => n.className.split(" ").includes(cls));
  return { box, store, has, state: env.state, draw: lnDraw,
    said: () => box.textContent + box.all().map((n) => `${n.title || ""} ${n.attrs["aria-label"] || ""}`).join(" ") };
}
const TEAM_WORDS = /crew\.|landing\.team_/;
const places = (p) => ["ln-open", "ln-mini"].map((c) => p.has(c).map((b) => b.dataset.k));

test("without any team there is not a word about teams", () => {
  for (const p of [page(), page({ crews: { gone: team("working") } })]) {
    assert.equal(p.has("ln-team").length, 0); assert.doesNotMatch(p.said(), TEAM_WORDS);
    assert.deepEqual(places(p), [["ln:web"], ["ln:docs"]]);
  }
});
test("who had Oficinas saved sees the projects, and the choice is forgotten", () => {
  const p = page({ crews: { web: team("off") }, saved: "offices" });
  assert.deepEqual([places(p), p.store.has(KEY)], [[["ln:web"], ["ln:docs"]], false]);
});
test("the card of a project without a team doesn't mention it, and a team at work brings its project's card", () => {
  const p = page({ crews: { docs: team("working") } }), card = (k) => p.has("ln-card").find((c) => c.children[0].dataset.k === k);
  assert.equal(card("ln:web").children.length, 1); assert.doesNotMatch(card("ln:web").textContent + card("ln:web").children[0].attrs["aria-label"], TEAM_WORDS);
  assert.equal(card("ln:docs").children.length, 2);
});
