// Our own list over a <select>: what you pick counts even if the page fills the select again while the list is open.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = fs.readFileSync(new URL("../../web/js/setup.js", import.meta.url), "utf8");
const cut = src.slice(src.indexOf("(() => {\n  const pop = "));

class Node {
  constructor(text = "") { this.textContent = text; this.kids = []; this.style = {}; this.on = {}; this.offsetWidth = this.offsetHeight = 100; const c = new Set(); this.classList = { add: (x) => c.add(x), remove: (x) => c.delete(x), contains: (x) => c.has(x) }; }
  setAttribute() {} focus() {} scrollIntoView() {} closest() { return null; } matches() { return false; }
  append(...n) { this.kids.push(...n); } prepend(...n) { this.kids.unshift(...n); } replaceChildren(...n) { this.kids = n; }
  contains(n) { return n === this || this.kids.includes(n); }
}
class Select extends Node {
  size = 1; top = 500; selectedIndex = 0; changes = [];
  fill(...values) {
    for (const o of this.options || []) { o.isConnected = false; o.index = 0; }
    this.options = values.map((value, index) => ({ value, index, textContent: value, isConnected: true, parentElement: this, selected: index === this.selectedIndex }));
  }
  getBoundingClientRect() { return { top: this.top, bottom: this.top + 28, left: 10, width: 100 }; }
  dispatchEvent(e) { if (e.type === "change") this.changes.push(this.options[this.selectedIndex].value); }
}
function setup(n) {
  const doc = {}, win = {}, body = new Node();
  new Function("el", "L", "document", "HTMLElement", "HTMLSelectElement", "addEventListener", "innerHeight", "innerWidth", cut)(
    (_tag, _cls, text) => new Node(text), (k) => k, { body, addEventListener: (ev, fn) => { doc[ev] = fn; } },
    Node, Select, (ev, fn) => { win[ev] = fn; }, 900, 1440);
  const s = new Select(), names = Array.from({ length: n }, (_, i) => "m" + i);
  s.fill(...names);
  doc.mousedown({ target: s, button: 0, preventDefault() {} });
  const pop = body.kids[0];
  return { s, names, win, open: () => s.classList.contains("selopen"), click: (name) => pop.kids.find((k) => k.textContent === name).onclick() };
}

for (const n of [4, 14]) {
  test(`${n} options, filled again while the list is open: the one picked is the one set, at the first try`, () => {
    const t = setup(n);
    t.s.fill(...t.names);
    t.click("m2");
    assert.deepEqual(t.s.changes, ["m2"]);
  });
}

test("the option picked is no longer there: nothing changes", () => {
  const t = setup(4);
  t.s.fill("m0", "m1");
  t.click("m2");
  assert.deepEqual(t.s.changes, []);
});

test("a scroll elsewhere leaves the list open; one that moves the select closes it", () => {
  const t = setup(4);
  t.win.scroll({ target: new Node() });
  assert.equal(t.open(), true);
  t.s.top = 300; t.win.scroll({ target: new Node() });
  assert.equal(t.open(), false);
});
