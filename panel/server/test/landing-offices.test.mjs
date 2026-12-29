// The start page as offices (web/js/landing-offices.js): which room goes first, and what each one is drawn from.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { brief, newCrew } from "../../crew.mjs";

const src = fs.readFileSync(new URL("../../web/js/landing-offices.js", import.meta.url), "utf8");
const pure = src.slice(src.indexOf("const loRank"), src.indexOf("const loTeam"));
const { loOrder, loCrew } = new Function("byName", pure + "return { loOrder, loCrew };")((a, b) => a.localeCompare(b));
const t = (state, pending = 0) => ({ state, pending });

test("first the ones that need you, then the ones at work, and last the ones that stopped", () => {
  const crews = { ended: t("ended"), off: t("off"), working: t("working"), credits: t("waiting"), starting: t("starting"), asks: t("working", 2), "asks and paused": t("off", 1) };
  assert.deepEqual(loOrder(Object.keys(crews), crews), ["asks", "asks and paused", "credits", "starting", "working", "ended", "off"]);
});
test("while a room is in use none changes place: a new one goes last and one that is gone leaves", () => {
  const crews = { a: t("off"), b: t("working"), c: t("working", 1), d: t("off", 3) };
  assert.deepEqual(loOrder(["a", "b", "c", "d"], crews, ["a", "b", "gone", "c"]), ["a", "b", "c", "d"]);
  assert.deepEqual(loOrder(["a", "b", "c", "d"], crews), ["c", "d", "b", "a"]);
});
test("the summary as the team of a room: paused, waiting for credits and at work", () => {
  const sum = { team: { pm: true, em: true, qa: false }, devs: 2, jobs: [{ role: "dev", kind: "dev", story: "H1", title: "Pagar", chat: "x", halted: false }] };
  const how = (state) => { const c = loCrew("web", { ...sum, state }); return [c.on, c.wait]; };
  assert.deepEqual(["off", "ended", "waiting", "working", "starting"].map(how), [[false, false], [false, false], [true, true], [true, false], [true, false]]);
  assert.deepEqual(loCrew("web", { ...sum, state: "working" }).stories, [{ id: "H1", title: "Pagar" }]);
});
test("its whiteboard and its tray say what the team's own do, also with no open sprint", () => {
  const board = fs.readFileSync(new URL("../../web/js/crew-board.js", import.meta.url), "utf8"), crProgress = new Function(board.slice(board.indexOf("const CR_COLS"), board.indexOf("function crSprint")) + "return crProgress;")();
  const c = { ...newCrew("x", { goal: "x" }), needs: [{ id: "N1", text: "x" }], sprints: [{ n: 1, ended: 5 }, { n: 2 }], jobs: [{ kind: "dev", story: "H1", chat: "a" }],
    stories: ["dev", "todo", "qa", "merge", "done", "blocked", "dropped"].map((state, i) => ({ id: "H" + (i + 1), title: "x", state, sprint: 2, after: [] })).concat({ id: "H8", title: "x", state: "done", sprint: 1, after: [] }) };
  const counts = (p) => p && [p.done, p.total, p.blocked.length, Object.values(p.cols).map((l) => l.length)], small = () => loCrew("x", brief(c));
  assert.deepEqual(counts(crProgress(small())), counts(crProgress(c)));
  assert.equal(small().pending, 2);
  c.sprints[1].ended = 6; assert.equal(crProgress(small()), null);
});
test("the rooms ask the server for nothing", () => assert.doesNotMatch(src, /\bapi\(|fetch\(/));
