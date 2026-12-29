// Telling a team something from its room on the start page (web/js/crew-orders.js), with a stand-in for the browser's speech
// recognition: which team it goes to, what happens to the drafts, and that a live change touches neither.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const web = (f) => fs.readFileSync(new URL("../../web/js/" + f, import.meta.url), "utf8");
const offices = web("landing-offices.js"), PUT = offices.slice(offices.indexOf("function loPut"), offices.indexOf("// Nobody is using them"));

class Node {
  constructor(tag, cls, text) { Object.assign(this, { tag, childNodes: [], parentNode: null, dataset: {}, style: {}, attrs: {}, on: {}, value: "", hidden: false, moved: 0, text: text ?? "" }); this.classes = new Set((cls || "").split(" ")); 
    this.classList = { add: (...c) => c.forEach((x) => this.classes.add(x)), remove: (...c) => c.forEach((x) => this.classes.delete(x)), toggle: (c, y) => (y ? this.classes.add(c) : this.classes.delete(c)) }; }
  get textContent() { return this.text + this.childNodes.map((x) => x.textContent ?? x).join(""); }
  set textContent(v) { this.text = v; this.childNodes = []; }
  put(at, xs) { for (const x of xs) if (x instanceof Node) { x.remove(); x.parentNode = this; } this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, ...xs); }
  append(...xs) { this.put(-1, xs); }
  before(...xs) { for (const x of xs) this.parentNode.put(this.parentNode.childNodes.indexOf(this), [x]); }
  after(...xs) { for (const x of xs.reverse()) this.parentNode.put(this.parentNode.childNodes.indexOf(this) + 1, [x]); }
  remove() { if (!this.parentNode) return; this.moved++; const l = this.parentNode.childNodes; l.splice(l.indexOf(this), 1); this.parentNode = null; }
  replaceChildren(...xs) { for (const x of [...this.childNodes]) if (x instanceof Node) x.remove(); this.childNodes = []; this.append(...xs); }
  contains(x) { for (; x; x = x.parentNode) if (x === this) return true; return false; }
  checkVisibility() { for (let x = this; x; x = x.parentNode) if (x.hidden) return false; return true; }
  setAttribute(k, v) { this.attrs[k] = v; } removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); }
  fire(t, e = {}) { for (const f of this.on[t] || []) f({ button: 0, detail: 1, clientX: 300, clientY: 300, preventDefault() {}, ...e }); }
  dispatchEvent() { this.oninput?.(); } setPointerCapture() {} blur() {} focus() { Node.active = this; }
  requestSubmit() { return this.onsubmit({ preventDefault() {} }); }
}

// `speech: false`: Firefox or the Linux app. Each post waits for the test to answer it.
function page({ speech = true } = {}) {
  Node.active = null;
  const nodes = {}, store = {}, posts = [], recs = [], toasts = [], ticks = new Set(), clock = { now: 1000 }, asked = [];
  const el = (tag, cls, text) => new Node(tag, cls, text), team = (state, x) => ({ state, said: null, team: { pm: true, em: true, qa: true }, ...x });
  const state = { crews: { web: team("working"), cafe: team("off"), recetas: team("ended") } };
  class Rec {
    constructor() { recs.push(this); } start() {} abort() {} stop() { this.stopped = true; }
    say(...parts) { this.onresult({ results: parts.map((transcript) => [{ transcript }]) }); }
  }
  const env = { window: speech ? { SpeechRecognition: Rec } : {}, navigator: { userAgent: "Linux", languages: ["es-ES"] }, LANG: "es", TOUCH: false, $: (s) => (nodes[s] ||= el("x")), state, el, tdButton: (cls, text) => el("button", cls, text), oct: () => "", pjIcon: () => "",
    L: (k, v) => k + (v ? "(" + Object.values(v).join(",") + ")" : ""), CR_ROLE: { pm: "Producto", em: "EM", dev: "Dev" }, crFace: () => "", timeEl: () => "", hhmm: () => "", readyToType: (f) => f.focus(), toast: (m) => toasts.push(m), crModel: () => ({ model: "opus" }), crAskIn: (p) => asked.push(p),
    crNow: { project: "otro" }, draftKey: (id) => "draft:" + id, draftId: () => "", sendText() {}, localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v), removeItem: (k) => delete store[k] },
    pjDraw: (box, sig, make) => { if (box.dataset.sig !== sig) { box.dataset.sig = sig; box.replaceChildren(...make()); } },
    crActIn: (project, what, body, failed) => new Promise((ok) => posts.push({ project, what, body, failed, ok })), loGrid: el("div"),
    setInterval: (f) => (ticks.add(f), f), clearInterval: (f) => ticks.delete(f), setTimeout() {}, addEventListener() {}, removeEventListener() {}, document: { addEventListener() {}, createTextNode: (x) => x, get activeElement() { return Node.active; } }, Date: { now: () => clock.now }, Event: class {} };
  const api = new Function(...Object.keys(env), `${web("crew-orders.js")}\n${web("voice.js")}\n${PUT}\nreturn { coRooms, coDraw, coTalking, crDraft, crKept, loPut, open: () => coOpen, vc: () => vc };`)(...Object.values(env));
  // The page: a card per team, and what is drawn again around them with each live change.
  const box = el("section"), cards = {};
  for (const p of Object.keys(state.crews)) { cards[p] = el("article"); cards[p].append(...api.coDraw(p)); env.loGrid.append(cards[p]); }
  const live = (changes = {}) => { for (const [p, x] of Object.entries(changes)) Object.assign(state.crews[p], x); api.loPut(box, [el("top"), el("wait"), env.loGrid, el("rest")]); for (const p in cards) api.coDraw(p); for (const f of [...ticks]) f(); };
  live(); env.loGrid.moved = 0;
  const room = (p) => api.coRooms.get(p);
  return { ...api, box, grid: env.loGrid, state, store, posts, recs, toasts, asked, clock, live, room, tab: env.$("#crText"), tabForm: env.$("#crTell"),
    type(p, text) { room(p).field.focus(); room(p).field.value = text; room(p).field.oninput(); },
    hold(p) { room(p).mic.fire("pointerdown"); recs.at(-1).onstart(); clock.now += 1000; },
    async answer(i, ok = true, t = 50) { posts[i].ok(ok ? { diary: [{ role: "you", t }] } : null); await new Promise(setImmediate); } };
}
const told = (p) => p.posts.map((x) => [x.project, x.what, x.body.text]);

test("what is written in a room goes to its team only, not to the one open in the tab, and it shows it arrived", async () => {
  const p = page(); p.room("web").tell.onclick(); p.type("web", " Los pagos, antes "); p.room("web").form.requestSubmit();
  p.room("web").form.requestSubmit(); // twice: once
  assert.deepEqual(told(p), [["web", "note", "Los pagos, antes"]]);
  await p.answer(0);
  assert.match(p.room("web").said.textContent, /orders\.got\(web\).*Los pagos, antes.*orders\.when_soon\(Producto\)/);
  assert.deepEqual([p.room("web").field.value, p.store, p.room("cafe").said.textContent], ["", {}, ""]);
});
test("a live change while writing or talking keeps the box, the text, the recording and who it is for", async () => {
  const p = page(); p.room("cafe").tell.onclick(); p.type("cafe", "Primero"); const { form, field } = p.room("cafe");
  p.live({ web: { state: "waiting" }, cafe: { state: "working" } });
  assert.deepEqual([p.room("cafe").form === form, form.hidden, field.value, p.grid.moved], [true, false, "Primero", 0]);
  p.hold("cafe"); p.recs.at(-1).say("el horario");
  assert.equal(p.coTalking(), true); // no room changes place
  p.live({ web: { state: "ended", said: { t: 9, role: "pm", text: "x" } }, cafe: { state: "ended" } });
  assert.deepEqual([!!p.vc(), p.vc().held, p.recs.length, p.grid.moved], [true, true, 1, 0]);
  p.room("cafe").mic.fire("pointerup"); p.recs.at(-1).onend();
  assert.deepEqual(told(p), [["cafe", "note", "Primero el horario"]]);
});
test("sliding to cancel sends nothing and leaves what was written", () => {
  const p = page(); p.room("web").tell.onclick(); p.type("web", "A mano"); p.hold("web"); p.recs.at(-1).say("no");
  p.room("web").mic.fire("pointermove", { clientX: 150 }); p.room("web").mic.fire("pointerup"); p.recs.at(-1).onend();
  assert.deepEqual([p.posts, p.room("web").field.value, p.vc()], [[], "A mano", null]);
});
test("if it can't be sent the text stays, also what is written meanwhile", async () => {
  const p = page(); p.type("web", "Uno"); p.room("web").form.requestSubmit(); await p.answer(0, false);
  assert.deepEqual([p.room("web").field.value, p.crKept("web"), p.room("web").said.textContent, p.posts[0].failed], ["Uno", "Uno", "", "orders.failed"]);
  p.room("web").form.requestSubmit(); p.type("web", "Uno y dos"); await p.answer(1);
  assert.deepEqual([p.room("web").field.value, p.crKept("web")], ["y dos", "y dos"]);
});
test("one box open at a time, each with its own draft; opening another while talking sends nothing", () => {
  const p = page(); p.room("web").tell.onclick(); p.type("web", "De web"); p.hold("web"); p.recs.at(-1).say("y más"); p.room("web").mic.fire("lostpointercapture");
  p.room("cafe").tell.onclick(); p.live(); p.recs.at(-1).onend();
  assert.deepEqual([p.open(), p.room("web").form.hidden, p.room("cafe").form.hidden, p.room("cafe").field.value], ["cafe", true, false, ""]);
  assert.deepEqual([p.posts, p.crKept("web")], [[], "De web y más"]);
  p.room("web").tell.onclick(); assert.equal(p.room("web").field.value, "De web y más");
});
test("the draft is the same in the room and in the Team tab, and each one's stays with its project", async () => {
  const p = page(); p.type("web", "Desde la sala"); p.crDraft("web");
  assert.equal(p.tab.value, "Desde la sala");
  p.tab.value = "Desde la pestaña"; p.tab.oninput(); assert.equal(p.room("web").field.value, "Desde la pestaña");
  // Sent from the tab, with another project open by the time it arrives.
  p.tabForm.requestSubmit(); p.crDraft("cafe"); p.tab.value = "Otra cosa"; p.tab.oninput(); await p.answer(0);
  assert.deepEqual([told(p), p.tab.value, p.crKept("web"), p.crKept("cafe")], [[["web", "note", "Desde la pestaña"]], "Otra cosa", "", "Otra cosa"]);
});
test("when it will be read: paused or ended, with Play; without product, who reads it", async () => {
  const p = page(), said = (x) => p.room(x).said.textContent;
  for (const [i, x] of ["cafe", "recetas"].entries()) { p.type(x, "Hola"); p.room(x).form.requestSubmit(); await p.answer(i); }
  assert.match(said("cafe"), /when_play\(Producto\)/); assert.match(said("recetas"), /when_run\(Producto\)/);
  p.live({ cafe: { state: "waiting", team: { pm: false, em: true } } }); assert.match(said("cafe"), /when_credits\(EM\)/);
});
test("what the team wrote before the order isn't shown; what it writes after is, as its latest line", async () => {
  const p = page(); p.live({ web: { said: { t: 40, role: "pm", text: "De antes" } } }); p.type("web", "Hola"); p.room("web").form.requestSubmit(); await p.answer(0);
  assert.doesNotMatch(p.room("web").said.textContent, /De antes/);
  p.live({ web: { said: { t: 60, role: "pm", text: "Apuntado" } } });
  assert.match(p.room("web").said.textContent, /orders\.last_of\(Producto,web\).*Apuntado/);
});
test("pause and resume act on that team, and one that ended goes to its questions", async () => {
  const p = page(); p.room("web").play.onclick(); p.room("web").play.onclick(); p.room("cafe").play.onclick(); p.room("recetas").play.onclick();
  assert.deepEqual(p.posts.map((x) => [x.project, x.what, x.body]), [["web", "pause", {}], ["cafe", "play", { model: "opus" }]]);
  assert.deepEqual(p.asked, ["recetas"]);
});
test("without speech recognition there is no microphone, and it can be written and sent", async () => {
  const p = page({ speech: false }); assert.equal(p.room("web").mic, undefined);
  p.type("web", "Hola"); p.room("web").form.requestSubmit(); await p.answer(0);
  assert.deepEqual(told(p), [["web", "note", "Hola"]]); assert.match(p.room("web").said.textContent, /got/);
});
