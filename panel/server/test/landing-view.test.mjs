// The start page's Proyectos / Oficinas switch (web/js/landing.js): only once a project has a team. Without any, the page says nothing about teams.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const web = (f) => fs.readFileSync(new URL("../../web/js/" + f, import.meta.url), "utf8"), KEY = "panelLandingView";

// Just enough of a page for lnDraw: what it draws is kept as a tree of plain nodes.
class Node {
  constructor(tag, cls = "", text) { Object.assign(this, { tag, className: cls || "", kids: [], attrs: {}, dataset: {}, style: { setProperty() {} }, classList: { toggle() {} } }); if (text != null) this.append(text); }
  append(...x) { for (const k of x) { if (k instanceof Node) { k.remove(); k.parent = this; } this.kids.push(k); } }
  prepend(x) { this.kids.unshift(x); }
  replaceChildren(...x) { for (const k of [...this.kids]) k.remove?.(); this.kids = []; this.append(...x); }
  insertBefore(x, at) { x.remove(); x.parent = this; this.kids.splice(at ? this.kids.indexOf(at) : this.kids.length, 0, x); }
  remove() { if (this.parent) this.parent.kids.splice(this.parent.kids.indexOf(this), 1); this.parent = null; }
  setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k] ?? null; }
  get children() { return this.kids.filter((k) => k instanceof Node); } get childNodes() { return this.kids; } get firstChild() { return this.kids[0] || null; } get lastChild() { return this.kids.at(-1) || null; }
  get textContent() { return this.kids.map((k) => k.textContent ?? k).join(""); }
  get isConnected() { return this.id === "cmLanding" || !!this.parent?.isConnected; }
  all() { return this.children.flatMap((k) => [k, ...k.all()]); }
  querySelector() { return null; } contains() { return false; } matches() { return false; } addEventListener() {}
}

const team = (state, pending = 0) => ({ state, pending, team: {}, devs: 1, jobs: [], sprint: null });
// The start page with these teams and this choice saved. `web` has a task and `docs` nothing going on.
function page({ crews = {}, saved } = {}) {
  const store = new Map(saved ? [[KEY, saved]] : []), box = new Node("div"), el = (tag, cls, text) => new Node(tag, cls, text); box.id = "cmLanding";
  const button = (k, cls, label, fn) => { const b = el("button", cls); b.dataset.k = k; b.append(...label); b.onclick = fn; return b; };
  const env = {
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, document: { activeElement: null, createTextNode: String }, $: () => box, LANG: "en",
    state: { projects: [{ name: "web" }, { name: "docs" }], chats: [{ id: "a", project: "web", title: "Pay", status: "idle" }], crews, jiraLinks: {}, archivedCount: 0, role: "solo" },
    el, L: (k) => k, oct: (n) => el("svg", n), pjButton: button, tdButton: (cls, text = "") => button("", cls, [text]), pjIcon: () => el("i"), statusIcon: () => el("svg"), autoMenu() {},
    pjDraw: (b, sig, make) => b.replaceChildren(...make()), byName: (a, b) => a.localeCompare(b), ghFold: (s) => s.toLowerCase(), projectHue: () => 1, ago: () => "", noEmoji: String, statusText: () => "", jiraKeyOf: () => null,
    JIRA_IN_TITLE: /x^/, cmLinked: () => [], cm: { data: new Map(), errors: new Map() }, cmCount: (one, n) => n, signalItems: () => [], lnSecurity: () => null, openSetup() {}, coDraw: () => [], goCamino() {}, goPage() {}, goProject() {}, ofWatch() {}, coTalking: () => false,
  };
  // The drawing of each room (crew-office) and its order box (crew-orders) have their own tests: here, only that there is a room.
  env.tdTasks = (p) => env.state.chats.filter((c) => c.project === p);
  const lnDraw = new Function(...Object.keys(env), `${web("landing-offices.js")}\n${web("landing.js")}\nloRoom = (name) => [el("b", "room", name)];\nreturn lnDraw;`)(...Object.values(env));
  lnDraw();
  const has = (cls) => box.all().filter((n) => n.className.split(" ").includes(cls));
  return { box, store, has, state: env.state, draw: lnDraw, view: () => has("lo-switch")[0]?.children.find((b) => b.attrs["aria-pressed"] === "true").dataset.k,
    said: () => box.textContent + box.all().map((n) => `${n.title || ""} ${n.attrs["aria-label"] || ""}`).join(" ") };
}
const TEAM_WORDS = /crew\.|landing\.(view|offices|projects|no_team|no_sprint|make_team|team_)/;
const noTeams = (p) => {
  assert.equal(p.has("lo-switch").length + p.has("lo-card").length + p.has("lo-none").length + p.has("ln-team").length, 0);
  assert.doesNotMatch(p.said(), TEAM_WORDS);
  assert.deepEqual(["ln-open", "ln-mini"].map((c) => p.has(c).map((b) => b.dataset.k)), [["ln:web"], ["ln:docs"]]);
};

test("without any team there is no switch, no rooms and not a word about teams", () => noTeams(page()));
test("with Oficinas saved and no team it opens Proyectos, and the choice is kept for when there is one", () => {
  const p = page({ saved: "offices" });
  noTeams(p); assert.equal(p.store.get(KEY), "offices");
  p.state.crews = { web: team("starting") }; p.draw();
  assert.equal(p.view(), "lv:offices"); assert.equal(p.has("lo-card").length, 1);
});
test("a team of a project that is not in the list doesn't count", () => noTeams(page({ crews: { gone: team("working") }, saved: "offices" })));
test("with a team, also paused or ended, there is a switch: Proyectos first, or the last choice", () => {
  for (const s of ["working", "waiting", "off", "ended"]) {
    assert.equal(page({ crews: { web: team(s) } }).view(), "lv:projects", s);
    const p = page({ crews: { web: team(s) }, saved: "offices" });
    assert.equal(p.view(), "lv:offices", s);
    assert.deepEqual([p.has("lo-card").map((c) => c.dataset.project), p.has("lo-none").map((b) => b.dataset.k)], [["web"], ["lo:docs"]]);
  }
});
test("in Proyectos, the card of a project without a team doesn't mention it", () => {
  const p = page({ crews: { docs: team("working") } }), card = (k) => p.has("ln-card").find((c) => c.children[0].dataset.k === k);
  assert.equal(card("ln:web").children.length, 1); assert.doesNotMatch(card("ln:web").textContent + card("ln:web").children[0].attrs["aria-label"], TEAM_WORDS);
  assert.equal(card("ln:docs").children.length, 2);
});
test("the first team brings the switch without reloading, even when it changes nothing else on the page", () => {
  const p = page();
  p.state.crews = { docs: team("off") }; p.draw(); // paused: `docs` stays in the list, as it was
  assert.equal(p.view(), "lv:projects");
});
