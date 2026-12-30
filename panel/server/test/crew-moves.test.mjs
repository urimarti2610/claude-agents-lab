// The room of a team moves with what they do (web/js/crew-office.js): each character is the same node from one change to the next,
// so nothing starts again nor loses the focus, a story that is done is celebrated once, and only the rooms on screen move.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const board = web("js/crew-board.js"), pages = web("js/proyecto.js"), landing = web("js/landing-offices.js");
const src = [board.slice(board.indexOf("const CR_COLS"), board.indexOf("function crSprint")), pages.slice(pages.indexOf("function pjDraw"), pages.indexOf("function pjIcon")),
  web("js/crew-office.js"), landing.slice(landing.indexOf("const loCrew"), landing.indexOf("const loTeam")), landing.slice(landing.indexOf("function loSeats"), landing.indexOf("function loRoom"))].join("\n");

// Just enough of a page: a tree that knows how many times each node was taken out of it.
class Node {
  constructor(tag, cls = "", text) {
    Object.assign(this, { tag, className: cls || "", childNodes: [], parentNode: null, dataset: {}, attrs: {}, text: text ?? "", outs: 0, style: { setProperty(k, v) { this[k] = v; } } });
    const all = () => new Set(this.className.split(" ").filter(Boolean)), set = (s) => { this.className = [...s].join(" "); };
    this.classList = { contains: (c) => all().has(c), add: (c) => set(all().add(c)), remove: (c) => { const s = all(); s.delete(c); set(s); }, toggle: (c, y) => this.classList[y ? "add" : "remove"](c) };
  }
  get children() { return this.childNodes.filter((x) => x instanceof Node); } get firstChild() { return this.childNodes[0] || null; } get lastChild() { return this.childNodes.at(-1) || null; }
  get attributes() { return [{ name: "class", value: this.className }]; } get isConnected() { return this.tag === "page" || !!this.parentNode?.isConnected; }
  put(at, xs) { for (const x of xs) { x.remove?.(); if (x instanceof Node) x.parentNode = this; } this.childNodes.splice(at, 0, ...xs); }
  append(...xs) { this.put(this.childNodes.length, xs); } insertBefore(x, at) { x.remove(); this.put(at ? this.childNodes.indexOf(at) : this.childNodes.length, [x]); }
  before(...xs) { for (const x of xs) this.parentNode.insertBefore(x, this); } after(...xs) { for (const x of xs.reverse()) this.parentNode.put(this.parentNode.childNodes.indexOf(this) + 1, [x]); }
  remove() { if (!this.parentNode) return; this.outs++; const l = this.parentNode.childNodes; l.splice(l.indexOf(this), 1); this.parentNode = null; }
  replaceWith(x) { this.before(x); this.remove(); } replaceChildren(...xs) { for (const x of [...this.childNodes]) x.remove?.(); this.childNodes = []; this.append(...xs); }
  contains(x) { for (; x; x = x.parentNode) if (x === this) return true; return false; }
  setAttribute(k, v) { if (k === "class") this.className = v; else this.attrs[k] = v; } getAttribute(k) { return k === "class" ? this.className : this.attrs[k]; }
  all() { return this.children.flatMap((x) => [x, ...x.all()]); } has(cls) { return this.all().filter((x) => x.classList.contains(cls)); }
  querySelectorAll() { return []; } focus() { Node.active = this; }
  querySelector(q) { const k = q.match(/^\[data-k="(.*)"\]$/)?.[1]; return this.all().find((x) => (k ? x.dataset.k === k : q === "[data-stay]" ? x.dataset.stay === "" : x.classList.contains(q.slice(1)))) || null; }
}

function page() {
  Node.active = null;
  const el = (tag, cls, text) => new Node(tag, cls, text), root = el("page"), box = el("div"), eyes = [], timers = []; root.append(box);
  const document = { hidden: false, createElementNS: (_, tag) => el(tag), createTextNode: String, addEventListener: (_, fn) => (document.changed = fn), get activeElement() { return Node.active?.isConnected ? Node.active : null; } };
  class IntersectionObserver { constructor(fn) { this.fn = fn; this.on = new Set(); eyes.push(this); } observe(x) { this.on.add(x); } unobserve(x) { this.on.delete(x); } }
  const env = { localStorage: { getItem: () => null }, document, IntersectionObserver, SVGNS: "", LANG: "es", CSS: { escape: String }, el, oct: () => "", L: (k, v) => k + (v ? Object.values(v).join("/") : ""), cmCount: (_, k, n) => n + k, goPage() {},
    crJob: (c, j) => "does " + (c.stories.find((s) => s.id === j.story)?.title || j.story), setTimeout: (fn) => timers.push(fn), clearTimeout: (i) => { if (i) timers[i - 1] = null; },
    crSvgG: (cls, markup) => { const g = el("g", cls); g.markup = markup; return g; }, crPosed: (who, role, pose) => who.setAttribute("class", `cr-face r-${role} p-${pose}`),
    crFace: (role, pose) => { const f = el("svg", `cr-face r-${role} p-${pose}`); f.append(el("g", "life")); return f; } };
  const api = new Function(...Object.keys(env), src + "\nreturn { crOffice, pjDraw, loCrew, loSeats };")(...Object.values(env));
  const see = (on) => { for (const eye of eyes) eye.fn([...eye.on].map((target) => ({ target, isIntersecting: on }))); };
  return { box, document, see, eyes, end: () => timers.splice(0).forEach((f) => f?.()), ...api, room: () => box.has("of-room")[0], faces: () => Object.fromEntries(box.has("cr-face").map((x, i) => [x.className.match(/r-(\w+)/)[1] + i, x])),
    // A room inside another box, with things that come and go around both: more than the start page does (loRoom), where only its card is around.
    tab: (c, needs = 0) => api.pjDraw(box, JSON.stringify([c, needs]), () => { const now = el("div", "of-now"); now.append(api.crOffice(c, { over: api.loSeats("web", c) })); if (needs) now.append(el("section", "needs")); return [now, el("section", "board")]; }),
    // As the start page does it (loRoom).
    card: (t) => api.pjDraw(box, JSON.stringify(t), () => { const c = api.loCrew("web", t); return [api.crOffice(c, { size: "small", over: api.loSeats("web", c) }), el("div", "body")]; }) };
}
const job = (role, story, x) => ({ role, kind: "dev", story, chat: "c-" + story, halted: false, ...x });
const crew = (states, x) => ({ project: "web", on: true, wait: null, devs: 2, team: { pm: true, em: true, qa: true }, jobs: [job("dev", "H1")], sprints: [{ n: 1 }], pending: 0,
  stories: Object.entries(states).map(([id, state]) => ({ id, title: id, state, sprint: 1 })), ...x });
const party = (p) => p.room().classList.contains("party");

test("the characters are the same ones after a change, and never leave the page, whatever changes around them", () => {
  const p = page(); p.tab(crew({ H1: "dev" })); const was = p.faces(), room = p.room();
  const outs = () => Object.values(p.faces()).map((x) => { let n = 0; for (; x !== p.box; x = x.parentNode) n += x.outs; return n; }), before = outs();
  p.tab(crew({ H1: "dev", H2: "todo" }, { pending: 3, jobs: [job("dev", "H1"), job("qa", "H2")] }), 1);
  p.tab(crew({ H1: "dev" }, { wait: { why: "five" } }));
  p.tab(crew({ H1: "dev" }, { on: false }), 2);
  const now = p.faces();
  assert.equal(Object.keys(now).length, 5);
  for (const k in was) { assert.equal(now[k], was[k]); assert.match(now[k].className, /p-sleep/); }
  assert.deepEqual(outs(), before);
  assert.equal(p.room(), room); assert.deepEqual(p.box.children.map((x) => x.className), ["of-now", "board"]); assert.equal(p.box.has("needs").length, 1);
});
test("a change that is not about a desk leaves it alone, with the focus, the same button and the same drawing", () => {
  const p = page(); p.tab(crew({ H1: "dev", H2: "todo" }));
  const seat = p.box.querySelector('[data-k="lo:web:dev1"]'), pieces = () => p.box.has("cr-face").map((x) => x.parentNode.firstChild), desks = pieces(), outs = () => { let n = 0; for (let x = seat; x !== p.box; x = x.parentNode) n += x.outs; return n; }, before = outs();
  seat.focus(); p.tab(crew({ H1: "dev", H2: "blocked" }, { pending: 1 }), 1);
  assert.equal(p.document.activeElement, seat); assert.equal(outs(), before); assert.deepEqual(pieces().map((x, i) => x === desks[i]), desks.map(() => true));
  p.tab(crew({ H1: "dev", H2: "blocked" }, { jobs: [job("dev", "H2")] })); // now it is: another task, and the focus goes to its new button
  assert.notEqual(p.document.activeElement, seat); assert.equal(p.document.activeElement.dataset.k, "lo:web:dev1");
});
test("who comes and who goes doesn't touch the others", () => {
  const p = page(); p.tab(crew({}, { devs: 1, jobs: [] })); const [pm] = p.box.has("r-pm"), [dev] = p.box.has("r-dev"), outs = pm.parentNode.outs;
  p.tab(crew({}, { devs: 4, jobs: [], team: { pm: true, em: false, qa: false } }));
  assert.deepEqual([p.box.has("r-pm")[0], p.box.has("r-dev")[0], p.box.has("r-dev").length, p.box.has("r-em").length], [pm, dev, 4, 0]);
  assert.equal(pm.parentNode.outs, outs);
});
test("a story that is done is celebrated once, and nothing when the page opens", () => {
  const p = page(); p.tab(crew({ H1: "done", H2: "dev" })); p.see(true);
  assert.equal(party(p), false);
  p.tab(crew({ H1: "done", H2: "done" })); assert.equal(party(p), true);
  p.end(); assert.equal(party(p), false);
  p.tab(crew({ H1: "done", H2: "done" }, { pending: 1 })); p.see(false); p.see(true); assert.equal(party(p), false);
  p.tab(crew({ H1: "done", H2: "done" }, { sprints: [{ n: 1, ended: 5 }, { n: 2 }] })); assert.equal(party(p), false);
  // From Proyectos, or from another page, the room opens again: what was done meanwhile is not new.
  p.pjDraw(p.box, "list", () => []); p.tab(crew({ H1: "done", H2: "done", H3: "done" })); p.see(true); assert.equal(party(p), false);
});
test("what is done while the room is not on screen waits until you see it, once", () => {
  const p = page(); p.tab(crew({ H1: "dev" })); p.see(false); p.tab(crew({ H1: "done" })); assert.equal(party(p), false);
  p.see(true); assert.equal(party(p), true);
  p.see(false); assert.equal(party(p), false); p.see(true); assert.equal(party(p), false);
});
test("only a room on screen moves, none with the browser's tab hidden, and one that is gone is not watched", () => {
  const p = page(), moves = () => p.room().classList.contains("moving"); p.tab(crew({})); assert.equal(moves(), false);
  p.see(true); assert.equal(moves(), true);
  p.document.hidden = true; p.document.changed(); assert.equal(moves(), false);
  p.document.hidden = false; p.document.changed(); assert.equal(moves(), true);
  p.see(false); assert.equal(moves(), false);
  p.see(true); const room = p.room(); p.pjDraw(p.box, "list", () => []); p.see(false);
  assert.deepEqual([room.classList.contains("moving"), p.eyes.length, p.eyes[0].on.size], [false, 1, 0]);
});
test("a small room does the same, with the team's summary: also for the last story of a sprint, that ends with it", () => {
  const sum = (done, states, x) => ({ state: "working", team: { pm: true, em: true, qa: true }, devs: 1, pending: 0, done, sprint: states && { done: 0, total: states.length, states }, jobs: [{ ...job("dev", "H1"), title: "Pay" }], ...x });
  const p = page(); p.card(sum(4, ["dev"])); p.see(true); const was = p.faces(), seat = p.box.has("lo-seat")[0], outs = seat.outs; seat.focus(); assert.equal(party(p), false);
  p.card(sum(4, ["dev"], { pending: 2 })); assert.deepEqual([p.document.activeElement, seat.outs, party(p)], [seat, outs, false]);
  p.card(sum(5, null)); assert.equal(party(p), true);
  assert.ok(Object.entries(p.faces()).every(([k, x]) => x === was[k])); assert.deepEqual(p.box.children.map((x) => x.className), ["of-office small", "body"]);
});
test("what moves only moves transform and opacity, in a room on screen, and never with reduced motion", () => {
  const css = web("css/crew-face.css") + web("css/crew-office.css");
  for (const [, body] of css.matchAll(/@keyframes \w+ \{((?:[^{}]*\{[^}]*\})+)/g)) for (const [, prop] of body.matchAll(/[{;]\s*([\w-]+):/g)) assert.match(prop, /^(transform|opacity)$/);
  const still = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{(?:[^{}]*\{[^}]*\})+\s*\}/g, "");
  assert.doesNotMatch(still, /animation/);
  for (const [, rule] of css.matchAll(/([^{}]*)\{ animation: /g)) assert.match(rule, /\.moving/);
});
