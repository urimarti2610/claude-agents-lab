// GitHub actions side by side: each one locks its own PR, not the others, and a list drawn again leaves the ones at work as they were.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ghCache, ghCached } from "../gh.mjs";

const src = fs.readFileSync(new URL("../../web/js/github-base.js", import.meta.url), "utf8");
const cut = src.slice(src.indexOf("const ghBusy"), src.indexOf('// "Que lo arregle Claude"')) + src.slice(src.indexOf("function ghAction"), src.indexOf("// Hard to undo: first click arms"));

function setup() {
  const page = { boxes: [], said: [], redraws: 0 };
  const box = (lock, { using = false } = {}) => ({
    dataset: { lock }, inert: false, using, setAttribute() {}, removeAttribute() {},
    querySelector() { return this.using ? {} : null; },
    replaceWith(old) { page.boxes[page.boxes.indexOf(this)] = old; },
  });
  const btn = (own, pr) => {
    const cls = new Set();
    return { dataset: pr ? { pr } : {}, disabled: false, childNodes: [], replaceChildren() {}, closest: (s) => (s === "[data-lock]" ? own : null),
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) } };
  };
  const root = { querySelectorAll: () => [...page.boxes] };
  const fns = new Function("document", "toast", "L", "oct", "refreshGh", "ghFor", cut + "; return { ghLock, ghAction, ghBoxes, ghKeep };")(
    { ...root, createTextNode: (t) => t }, (m) => page.said.push(m), (k) => k, () => ({}), async () => { page.redraws++; page.onRedraw?.(); }, "p");
  const draw = (...locks) => { const before = fns.ghBoxes(root); page.boxes = locks.map((l) => box(l)); fns.ghKeep(root, before); };
  return { page, box, btn, draw, ...fns };
}
const later = () => { let done, fail; const p = new Promise((a, b) => { done = a; fail = b; }); return { p, done, fail }; };

test("two PRs at once: only their own buttons wait", async () => {
  const t = setup(), [a, b, c] = (t.page.boxes = ["#1", "#2", "#3"].map((l) => t.box(l))), one = later(), two = later(), ran = [];
  const p1 = t.ghLock(t.btn(a), "…", () => (ran.push(1), one.p)), p2 = t.ghLock(t.btn(b), "…", () => (ran.push(2), two.p));
  assert.deepEqual(ran, [1, 2]);
  assert.deepEqual([a.inert, b.inert, c.inert], [true, true, false]);
  one.done(); await p1;
  assert.deepEqual([a.inert, b.inert], [false, true]);
  two.fail(new Error("no")); await p2;
  assert.equal(b.inert, false);
  assert.deepEqual(t.page.said, ["no"]);
});

test("the same PR takes no second action, not even from another place or among several", async () => {
  const t = setup(), a = t.box("#1"), one = later(); t.page.boxes = [a];
  const p = t.ghLock(t.btn(a), "…", () => one.p);
  let ran = 0;
  await t.ghLock(t.btn(null, "#1"), "…", () => ran++);
  await t.ghLock(t.btn(null), "…", () => ran++, ["#2", "#1"]);
  assert.equal(ran, 0);
  assert.deepEqual(t.page.said, ["github.still_working", "github.still_working"]);
  one.done(); await p;
  await t.ghLock(t.btn(null, "#1"), "…", () => ran++);
  assert.equal(ran, 1);
});

test("one ends and the list is drawn again: it is new, the one at work and the one in use stay", async () => {
  const t = setup(), [a, b, c, d] = (t.page.boxes = ["#1", "#2", "#3", "#4"].map((l) => t.box(l, { using: l === "#3" }))), one = later(), two = later();
  t.page.onRedraw = () => t.draw("#1", "#2", "#3", "#4");
  const p1 = t.ghAction(t.btn(a), "…", () => one.p), p2 = t.ghAction(t.btn(b), "…", () => two.p);
  one.done(); await p1;
  assert.equal(t.page.redraws, 1);
  assert.deepEqual(t.page.boxes.map((x, i) => x === [a, b, c, d][i]), [false, true, true, false]);
  assert.deepEqual(t.page.boxes.map((x) => x.inert), [false, true, false, false]);
  two.done(); await p2;
  assert.notEqual(t.page.boxes[1], b);
  assert.equal(t.page.boxes[1].inert, false);
});

test("what was being read when a change cleared the cache is not kept", async () => {
  const old = later(), first = ghCached("test:par", 60_000, () => old.p);
  ghCache.clear(); old.done("before"); assert.equal(await first, "before");
  assert.equal(await ghCached("test:par", 60_000, async () => "after"), "after");
  assert.equal(await ghCached("test:par", 60_000, async () => "again"), "after");
});
