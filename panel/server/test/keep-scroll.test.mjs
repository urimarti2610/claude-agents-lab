// A page drawn again that is shorter for a moment: what you were reading comes back, unless you moved since.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = fs.readFileSync(new URL("../../web/js/pages.js", import.meta.url), "utf8");
const cut = src.slice(src.indexOf("function keepScroll"), src.indexOf("const caminoScroll"));

// A box that scrolls like the browser's: its scrollTop never goes past where its content ends.
function setup() {
  let now = 10_000, top = 0, height = 2000;
  const page = {}, sized = [];
  const box = {
    clientHeight: 600, children: [{}],
    get scrollHeight() { return height; },
    get scrollTop() { return top; },
    set scrollTop(v) { top = Math.max(0, Math.min(v, height - 600)); },
    on: {}, addEventListener(ev, fn) { this.on[ev] = fn; },
  };
  const keepScroll = new Function("addEventListener", "performance", "ResizeObserver", cut + "; return keepScroll;")(
    (ev, fn) => { page[ev] = fn; },
    { now: () => now },
    class { constructor(fn) { sized.push(fn); } observe() {} },
  );
  const keep = keepScroll(box);
  return {
    box, keep,
    wait: (ms) => { now += ms; },
    you: (ev = "wheel") => page[ev](),
    scrollTo(v) { box.scrollTop = v; box.on.scroll(); },
    resize(h) { height = h; box.scrollTop = top; for (const fn of sized) fn(); }, // the browser cuts what no longer fits
  };
}

test("shorter for a moment, then as before: back where you were", () => {
  const t = setup();
  t.you(); t.scrollTo(1200); t.wait(2000);
  t.resize(700); // "Cargando…"
  assert.equal(t.box.scrollTop, 100);
  t.resize(2000);
  assert.equal(t.box.scrollTop, 1200);
});

test("as it grows back bit by bit, as far as it reaches each time", () => {
  const t = setup();
  t.you(); t.scrollTo(1200); t.wait(2000);
  t.resize(700); t.resize(1500);
  assert.equal(t.box.scrollTop, 900);
  t.resize(2000);
  assert.equal(t.box.scrollTop, 1200);
});

test("you scrolled, clicked or typed meanwhile: it stays where you left it", () => {
  for (const ev of ["wheel", "pointerdown", "keydown", "touchmove"]) {
    const t = setup();
    t.you(); t.scrollTo(1200); t.wait(2000);
    t.resize(700); t.wait(2000); t.you(ev); t.wait(2000);
    t.resize(2000);
    assert.equal(t.box.scrollTop, 100, ev);
  }
});

test("another view, or long after: nothing to go back to", () => {
  const a = setup();
  a.you(); a.scrollTo(1200); a.wait(2000);
  a.keep.forget(); a.resize(700); a.resize(2000);
  assert.equal(a.box.scrollTop, 100);
  const b = setup();
  b.you(); b.scrollTo(1200); b.wait(2000);
  b.resize(700); b.wait(20_000); b.resize(2000);
  assert.equal(b.box.scrollTop, 100);
});

test("moved up without reaching the end (the browser keeping what is in sight): left alone", () => {
  const t = setup();
  t.you(); t.scrollTo(1200); t.wait(2000);
  t.scrollTo(1000); t.resize(1900);
  assert.equal(t.box.scrollTop, 1000);
});
