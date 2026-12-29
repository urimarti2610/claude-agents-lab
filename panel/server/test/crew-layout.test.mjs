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
