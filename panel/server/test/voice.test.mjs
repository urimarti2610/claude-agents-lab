// Talking instead of writing (web/js/voice.js), with a stand-in for the browser's speech recognition: what is sent, and when.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../../web/js/voice.js", import.meta.url), "utf8");

function page({ android = false } = {}) {
  const node = () => {
    const on = {}, cls = new Set();
    return { value: "", style: {}, append() {}, replaceChildren() {}, remove() {}, setAttribute() {}, setPointerCapture() {}, blur() {}, checkVisibility: () => true,
      classList: { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), toggle: (c, y) => (y ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) },
      addEventListener: (t, f) => (on[t] ||= []).push(f), dispatchEvent() {}, fire: (t, e = {}) => (on[t] || []).forEach((f) => f({ button: 0, detail: 1, clientX: 300, clientY: 300, preventDefault() {}, ...e })) };
  };
  const nodes = {}, recs = [], sent = [], toasts = [], store = {}, where = { id: "task-1" }, clock = { now: 1000 };
  const $ = (s) => (nodes[s] ||= node());
  class Rec {
    constructor() { recs.push(this); }
    start() {} abort() {}
    stop() { this.stopped = true; }
    say(...parts) { this.onresult({ results: parts.map((transcript) => [{ transcript }]) }); }
  }
  const env = { window: { SpeechRecognition: Rec }, navigator: { userAgent: android ? "Android 15" : "Linux", languages: ["es-ES"] }, LANG: "es", TOUCH: android, $, crNow: { project: "web" }, crWhere: (x) => "crew:" + x, el: node, tdButton: node, oct: () => "",
    L: (k) => k, toast: (m) => toasts.push(m), localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) }, draftKey: (id) => "draft:" + id, draftId: () => where.id,
    sendText: () => { sent.push($("#text").value); $("#text").value = ""; }, setInterval: () => 0, clearInterval() {}, setTimeout() {}, addEventListener() {}, removeEventListener() {}, document: node(), Date: { now: () => clock.now }, Event: class {} };
  new Function(...Object.keys(env), source)(...Object.values(env));
  const b = $("#voiceBtn"), last = () => recs.at(-1);
  return { $, b, last, recs, sent, toasts, store, where, clock, text: $("#text"), box: $("#composer .editor"),
    hold() { b.fire("pointerdown"); last().onstart(); clock.now += 1000; }, end() { last().onend(); } };
}

test("hold, talk and let go: sent once, when the last words are in", () => {
  const p = page(); p.hold(); p.last().say("arregla");
  p.b.fire("pointerup"); p.b.fire("click");
  assert.deepEqual([p.last().stopped, p.sent], [true, []]);
  p.last().say("arregla", " el menú"); p.end(); p.end();
  assert.deepEqual(p.sent, ["arregla el menú"]);
});

test("sliding left sends nothing", () => {
  const p = page(); p.hold(); p.last().say("no");
  p.b.fire("pointermove", { clientX: 150 }); p.b.fire("pointerup"); p.end();
  assert.deepEqual([p.sent, p.text.value, p.box.classList.contains("vc-on")], [[], "", false]);
});

test("a tap, or letting go while the browser asks for the microphone, goes on hands-free until the next tap", () => {
  const p = page(); p.b.fire("pointerdown"); p.clock.now += 3000; p.b.fire("pointerup"); p.b.fire("click");
  p.last().onstart(); p.last().say("una"); p.clock.now += 5000; p.end(); // a silence: another session follows
  assert.equal(p.recs.length, 2);
  p.last().say("dos"); p.b.fire("pointerdown"); p.b.fire("pointerup"); p.b.fire("click"); p.end();
  assert.deepEqual(p.sent, ["una dos"]);
});

test("if it fails, what was understood stays in the box and is not sent", () => {
  const p = page(); p.hold(); p.last().say("a medias"); p.last().onerror({ error: "network" }); p.end(); p.b.fire("pointerup");
  assert.deepEqual([p.sent, p.text.value, p.toasts.at(-1)], [[], "a medias", "voice.no_network"]);
});

test("with another task open by the end, it goes to the first one's draft, never to the other", () => {
  const p = page(); p.hold(); p.last().say("para la primera"); p.b.fire("pointerup"); p.where.id = "task-2"; p.end();
  assert.deepEqual([p.sent, p.text.value, p.store["draft:task-1"]], [[], "", "para la primera"]);
});

test("the team's box has its own microphone, and it sends to the team", () => {
  const p = page(); let told = 0; p.$("#crTell").requestSubmit = () => told++;
  const b = p.$("#crVoice"); b.fire("pointerdown"); p.last().onstart(); p.clock.now += 1000; p.last().say("los pagos, después"); b.fire("pointerup"); p.end();
  assert.deepEqual([told, p.$("#crText").value, p.sent], [1, "los pagos, después", []]);
});

test("Chrome on Android repeats what came before in each result: it is written once", () => {
  const p = page({ android: true }); p.hold(); p.last().say("pon", "pon un", "pon un botón"); p.b.fire("pointerup"); p.end();
  assert.deepEqual(p.sent, ["pon un botón"]);
});
