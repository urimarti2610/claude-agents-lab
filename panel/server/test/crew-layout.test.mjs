// The Team tab (web/html/camino.html, crPaint and crPlace in web/js/crew.js): who does what, the order of its blocks, and what is never drawn again.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Node } from "../testing/nodes.mjs";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const html = web("html/camino.html"), js = web("js/crew.js"), piece = (from, to) => js.slice(js.indexOf(from), js.indexOf(to));
const paint = piece("function crPaint", "const CR_TWO"), place = piece("const CR_TWO", "const crButton"), who = piece("const crJob", "// Its name (opens its task)");
const ONE = ["crWait", "crWho", "crTell", "crNow", "crDiary", "crFold"], TWO = ["crWho", "crWait", "crNow", "crFold", "crTell", "crDiary"];

test("on the page the blocks come as with one column: what waits for you, who does what, the order box, the sprint, the diary and what is folded", () => {
  const at = ["crTop", "crTeam", "crMain", "crSide", ...ONE, "crRep", "crForm"].map((id) => html.indexOf(`id="${id}"`));
  assert.ok(at.every((n) => n > 0)); assert.deepEqual(at, at.toSorted((a, b) => a - b));
  assert.match(paint, /"#crNow".*\[crSprint\(c\), crBlocked\(c\)\]/);
  assert.match(paint, /"#crFold".*\[crBacklog\(c\), crPast\(c\), crProduct\(c\)\]/);
});
test("the order box is out of everything that is drawn again: what you write stays", () => {
  for (const id of ["crWho", "crWait", "crNow", "crDiary", "crFold"]) assert.ok(html.includes(`<div id="${id}"></div>`), id);
  assert.doesNotMatch(paint, /crTell"/);
});
test("there is no room in the tab, nor a switch for it", () => {
  for (const f of ["js/crew.js", "js/crew-intro.js", "js/crew-board.js"]) assert.doesNotMatch(web(f).replace(/\/\/ .*$/gm, ""), /\bof[A-Z]\w*|\bOF_|crOffice/, f);
  for (const f of ["js/crew.js", "js/crew-office.js"]) assert.doesNotMatch(web(f), /panelCrewView|ofView|ofSwitch/, f);
});

// The blocks in a small page, to put them in one column and in two.
class Box extends Node {
  outs = 0; names = new Set();
  constructor(id) { super("div"); this.id = id; this.classList = { contains: (c) => this.names.has(c), toggle: (c, on) => this.names[on ? "add" : "delete"](c) }; }
  remove() { if (this.parent) { this.outs++; if (this.contains(Box.active)) Box.active = null; } super.remove(); } // out of the page, the focus is lost
  prepend(x) { x.remove(); super.prepend(x); }
  before(...xs) { for (const x of xs) this.parent.insertBefore(x, this); }
  after(...xs) { for (const x of xs.reverse()) { x.remove(); this.parent.insertBefore(x, this.parent.kids[this.parent.kids.indexOf(this) + 1]); } }
  focus() { Box.active = this; }
}
function columns() {
  const all = Object.fromEntries(["crTeam", "crMain", "crSide", ...ONE, "crText", "aJob"].map((id) => [id, new Box(id)]));
  all.crTeam.append(all.crMain, all.crSide); all.crSide.append(...ONE.map((id) => all[id])); all.crTell.append(all.crText); all.crWho.append(all.aJob);
  let seen; class ResizeObserver { constructor(fn) { seen = (width) => fn([{ contentRect: { width } }]); } observe() {} }
  new Function("$", "document", "ResizeObserver", place)((q) => all[q.slice(1)], { get activeElement() { return Box.active; } }, ResizeObserver);
  Box.active = null;
  return { all, wide: (w) => seen(w), order: () => all.crTeam.all().map((x) => x.id).filter((id) => ONE.includes(id)) };
}
test("with 1101px the blocks go in two columns, and with less in one: Tab always goes as you read", () => {
  const p = columns(), ids = (box) => p.all[box].children.map((x) => x.id);
  p.wide(1100); assert.deepEqual([p.order(), p.all.crTeam.classList.contains("two")], [ONE, false]);
  p.wide(1101); assert.deepEqual([p.order(), p.all.crTeam.classList.contains("two")], [TWO, true]);
  assert.deepEqual([ids("crTeam"), ids("crMain"), ids("crSide")], [["crWho", "crMain", "crSide"], ["crWait", "crNow", "crFold"], ["crTell", "crDiary"]]);
  p.wide(0); assert.deepEqual(p.order(), TWO); // the page is hidden: nothing moves
  p.wide(375); assert.deepEqual(p.order(), ONE);
});
test("changing the columns never takes the order box out of the page, and the focus stays where it was", () => {
  const p = columns();
  for (const id of ["crText", "aJob"]) { p.all[id].focus(); for (const w of [1440, 800, 1440, 375]) { p.wide(w); assert.equal(Box.active, p.all[id], `${id} at ${w}`); } }
  assert.equal(p.all.crTell.outs, 0);
});

// Who does what.
const crew = (x) => ({ on: true, wait: null, devs: 2, team: { pm: true, em: true, qa: true }, jobs: [], stories: [{ id: "H1", title: "Pay" }], ...x });
const job = (role, chat, x) => ({ role, kind: role === "qa" ? "qa" : "dev", story: "H1", chat, halted: false, ...x });
const went = [], strip = new Function("L", "el", "CR_KIND", "CR_ROLE", "crFace", "crPose", "pjButton", "goPage", who + "return { crRoles, crWho };")(
  (k, v) => k.replace("crew.", "") + (v ? ":" + Object.values(v).join("/") : ""), (tag, cls, text) => new Node(tag, cls, text), { dev: "crew.k_dev", qa: "crew.k_qa" }, { pm: "crew.pm", em: "crew.em", dev: "crew.dev", qa: "crew.qa" },
  (role) => new Node("svg", role), () => "work", (k, cls, label, fn) => { const b = new Node("button", cls); b.dataset.k = k; b.append(...label); b.onclick = fn; return b; }, (page, { chat }) => went.push([page, chat]));
const does = (c) => Object.fromEntries(strip.crRoles(c).map((r) => [r.role, [r.jobs.map((j) => j.chat + (j.halted ? " (half)" : "")), r.more]]));
const said = (c) => strip.crWho(c).children.map((li) => li.children[1].children.map((x) => x.textContent));

test("a place per role of the team, and the ones without work say so", () => {
  assert.deepEqual(said(crew()), [["pm", "idle"], ["em", "idle"], ["dev", "idle"], ["qa", "idle"]]);
  assert.deepEqual(said(crew({ team: { pm: false, em: false, qa: false } })), [["dev", "idle"]]);
});
test("a line per job of the developers, each one a button to its conversation", () => {
  const c = crew({ jobs: ["a", "b", "c", "d"].map((x) => job("dev", x)) }), buttons = strip.crWho(c).all().filter((x) => x.tag === "button");
  assert.deepEqual(said(c)[2], ["dev", ...Array(4).fill("k_dev:Pay")]);
  buttons[1].onclick(); assert.deepEqual(went, [["proyecto", "b"]]);
  assert.equal(buttons[1].title, "k_dev:Pay\nopen_task"); // the whole of it, when it is cut
});
test("what is half done says it and goes after what runs; in a pause, all of it", () => {
  const jobs = [job("dev", "stopped", { halted: true }), job("dev", "runs")];
  assert.deepEqual(does(crew({ jobs })).dev, [["runs", "stopped (half)"], 0]);
  assert.deepEqual(does(crew({ jobs, wait: { why: "five" } })).dev, [["runs", "stopped (half)"], 0]); // what was running may go on
  assert.deepEqual(does(crew({ jobs, on: false })).dev, [["stopped (half)", "runs (half)"], 0]);
  assert.equal(said(crew({ jobs }))[2][2], "half_done:k_dev:Pay");
});
test("a role that was turned off stays while it has a job, and past four jobs it says how many more", () => {
  assert.deepEqual(does(crew({ team: { pm: false, em: true, qa: false }, jobs: [job("qa", "q")] })), { em: [[], 0], dev: [[], 0], qa: [["q"], 0] });
  const c = crew({ jobs: ["a", "b", "c", "d", "e", "f"].map((x) => job("dev", x)) });
  assert.deepEqual(does(c).dev, [["a", "b", "c", "d"], 2]); assert.equal(said(c)[2].at(-1), "more_jobs:2");
});

// crew.js with a page of stand-ins: what there is in each view.
function page(report = null) {
  const nodes = {}, drawn = {}, calls = [];
  const $ = (id) => (nodes[id] ||= { hidden: false });
  const pjDraw = (box, sig, make) => { if (box.sig === sig) return; box.sig = sig; const id = Object.keys(nodes).find((k) => nodes[k] === box); drawn[id] = make(); calls.push(id); };
  const code = js.slice(0, js.indexOf("const crRun")) + piece("function crView", "// The questions are yours") + paint;
  const stubs = { $, pjDraw, LANG: "en", L: (k) => k, el: (tag, cls, text) => text, api: async () => ({ report }), toast() {}, crRun: () => null, crFill() {}, readyToType() {},
    crHead: () => "head", crIntro: () => "intro", crWho: () => "who", crNeeds: () => "needs", crSprint: () => "sprint", crBlocked: () => null, crDiary: () => "diary", crBacklog: () => null, crPast: () => null, crProduct: () => null, crReport: () => ["1", "2", "3", "4", "5"] };
  const api = new Function(...Object.keys(stubs), code + "return { crView, crPaint, crOpen, set: (x) => Object.assign(crNow, x) };")(...Object.values(stubs));
  return { ...api, $, drawn, calls };
}
const settled = () => new Promise((r) => setImmediate(r));
const crewNow = (x) => ({ jobs: [], stories: [], sprints: [], diary: [], needs: [], ...x });

test("the summary is alone, with nothing of the team around it, and the team comes back", async () => {
  const p = page({ n: 1 }); p.set({ project: "a", read: true, crew: crewNow() }); p.crPaint();
  assert.deepEqual([p.drawn["#crWho"], p.drawn["#crNow"], p.drawn["#crDiary"], p.drawn["#crRep"], p.$("#crTeam").hidden], [["who"], ["sprint"], ["diary"], [], false]);
  p.crView("report");
  assert.deepEqual(p.drawn["#crRep"], ["common.loading"]); // still on its way
  await settled();
  assert.deepEqual([p.drawn["#crRep"].length, p.$("#crTeam").hidden, ...["#crWho", "#crWait", "#crNow", "#crDiary", "#crFold"].map((id) => p.drawn[id].length)], [5, true, 0, 0, 0, 0, 0]);
  p.crView("");
  assert.deepEqual([p.drawn["#crRep"], p.drawn["#crWho"], p.$("#crTeam").hidden], [[], ["who"], false]);
});
test("without the team yet, or with its questions open, there are no blocks", async () => {
  const p = page({ n: 1 }); p.set({ project: "a" }); p.crView("report"); await settled();
  assert.deepEqual([p.$("#crTeam").hidden, p.drawn["#crWho"], p.drawn["#crRep"]], [true, [], []]);
  p.set({ read: true, crew: crewNow() }); p.crPaint(); assert.equal(p.drawn["#crRep"].length, 5);
  p.crView("ask");
  assert.deepEqual([p.$("#crTeam").hidden, p.$("#crForm").hidden, p.drawn["#crRep"]], [true, false, []]);
});
test("a line in the diary draws only the diary, and opening what is folded doesn't draw it again", () => {
  const p = page(); p.set({ project: "a", read: true, crew: crewNow() }); p.crPaint(); p.calls.length = 0;
  p.set({ crew: crewNow({ diary: [{ t: 1, role: "you", text: "x" }] }) }); p.crPaint(); assert.deepEqual(p.calls, ["#crDiary"]);
  p.calls.length = 0; p.crOpen.add("backlog"); p.crPaint(); assert.deepEqual(p.calls, ["#crFold"]);
});
