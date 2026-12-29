// The Team tab in two halves (web/html/camino.html, crPaint in web/js/crew.js, web/css/crew.css): the order of its blocks and what is never drawn again.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const html = web("html/camino.html"), js = web("js/crew.js"), office = web("css/crew-office.css");
const paint = js.slice(js.indexOf("function crPaint"), js.indexOf("const crButton"));

test("the blocks are on the page in the order they are read: the room, what waits for you, the order box, the sprint and the rest", () => {
  const at = ["crTop", "crTeam", "crRoom", "crWait", "crTell", "crNow", "crMore", "crRep", "crForm"].map((id) => html.indexOf(`id="${id}"`));
  assert.ok(at.every((n) => n > 0)); assert.deepEqual(at, at.toSorted((a, b) => a - b));
  assert.match(paint, /"#crNow".*\[crSprint\(c\), crBlocked\(c\)\]/);
  assert.match(paint, /"#crMore".*\[crDiary\(c\), crBacklog\(c\), crPast\(c\), crProduct\(c\)\]/);
});
test("the order box is out of everything that is drawn again: what you write stays", () => {
  for (const id of ["crRoom", "crWait", "crNow", "crMore", "crRep"]) assert.ok(html.includes(`<div id="${id}"></div>`) || html.includes(`<div id="${id}" class="cr-split-main"></div>`), id);
  assert.doesNotMatch(paint, /crTell"/);
});
test("the room and its tags grow up to the same width", () => {
  assert.match(office, /--of-u: calc\(min\(100cqw, var\(--of-max, 836px\)\) \/ 800\)/);
  assert.match(office, /max-width: var\(--of-max, 836px\)/);
});

// crew.js and crGo with a page of stand-ins: what each half has in each view.
function page(report = null) {
  const nodes = {}, drawn = {}, calls = [];
  const $ = (id) => (nodes[id] ||= { hidden: false, classes: new Set(), classList: { toggle: (k, on) => (on ? nodes[id].classes.add(k) : nodes[id].classes.delete(k)) },
    querySelector: (to) => ({ scrollIntoView: () => calls.push([to, api.now().view, drawn["#crNow"].length]), focus() {} }) });
  const pjDraw = (box, sig, make) => { if (box.sig === sig) return; box.sig = sig; const id = Object.keys(nodes).find((k) => nodes[k] === box); drawn[id] = make(); calls.push(id); };
  const code = js.slice(0, js.indexOf("const crRun")) + js.slice(js.indexOf("function crView"), js.indexOf("// The questions are yours")) + paint + web("js/crew-board.js").match(/^function crGo.*$/m)[0];
  const stubs = { $, pjDraw, LANG: "en", ofView: "office", L: (k) => k, el: (tag, cls, text) => text, api: async () => ({ report }), toast() {}, crRun: () => null, crFill() {}, readyToType() {},
    crHead: () => "head", crIntro: () => "intro", crWho: () => "room", crNeeds: () => "needs", crSprint: () => "sprint", crBlocked: () => null, crDiary: () => "diary", crBacklog: () => null, crPast: () => null, crProduct: () => null, crReport: () => ["1", "2", "3", "4", "5"] };
  const api = new Function(...Object.keys(stubs), code + "return { crView, crGo, crPaint, now: () => crNow, set: (x) => Object.assign(crNow, x) };")(...Object.values(stubs));
  return { ...api, $, drawn, calls };
}
const settled = () => new Promise((r) => setImmediate(r));

test("the summary takes the place of the blocks and the room is not even drawn again", async () => {
  const p = page({ n: 1 }); p.set({ project: "a", read: true, crew: { jobs: [] } }); p.crPaint();
  assert.deepEqual([p.drawn["#crRoom"], p.drawn["#crNow"], p.drawn["#crRep"]], [["room"], ["sprint"], []]);
  p.calls.length = 0; p.crView("report");
  assert.deepEqual(p.drawn["#crRep"], ["common.loading"]); // still on its way
  await settled();
  assert.deepEqual([p.drawn["#crRep"].length, p.drawn["#crWait"], p.drawn["#crNow"], p.drawn["#crMore"], p.$("#crTeam").hidden], [5, [], [], [], false]);
  assert.ok(p.$("#crTeam").classes.has("rep")); assert.ok(!p.calls.includes("#crRoom"));
  p.crView("");
  assert.ok(!p.$("#crTeam").classes.has("rep")); assert.ok(!p.calls.includes("#crRoom")); assert.deepEqual(p.drawn["#crRep"], []);
});
test("without the team yet, or with its questions open, there are no halves", async () => {
  const p = page({ n: 1 }); p.set({ project: "a" }); p.crView("report"); await settled();
  assert.deepEqual([p.$("#crTeam").hidden, p.drawn["#crRoom"], p.drawn["#crRep"]], [true, [], []]);
  p.set({ read: true, crew: { jobs: [] } }); p.crPaint();
  assert.deepEqual([p.$("#crTeam").hidden, p.drawn["#crRoom"], p.drawn["#crRep"].length], [false, ["room"], 5]);
  p.crView("ask");
  assert.deepEqual([p.$("#crTeam").hidden, p.$("#crForm").hidden, p.drawn["#crRep"]], [true, false, []]);
});
test("from the summary, the whiteboard and the tray go to the team's view first, with its blocks already drawn", async () => {
  for (const [where, to] of [["board", "#crBoard"], ["wait", "[data-wait]"]]) {
    const p = page({ n: 1 }); p.set({ project: "a", read: true, crew: { jobs: [] } }); p.crView("report"); await settled();
    p.crGo(where); assert.deepEqual(p.calls.at(-1), [to, "", 1]);
  }
});
test("with one column the summary goes before the room, and with two it is where the blocks were", () => {
  assert.match(web("css/crew.css"), /@container cm \(max-width: 1100px\) \{[^\n]*\.cr-split\.rep > \.cr-split-side \{ order: -1; \}/);
  assert.match(web("css/crew.css"), /\.cr-split\.rep \.cr-tell \{ display: none; \}/);
  const side = html.slice(html.indexOf('class="cr-split-side"'), html.indexOf('id="crForm"')); assert.ok(side.includes('id="crRep"'));
});
