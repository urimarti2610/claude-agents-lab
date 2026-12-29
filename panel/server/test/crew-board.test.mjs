// The team's open sprint as a board (web/js/crew-board.js): what counts, and where each story goes.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const src = fs.readFileSync(new URL("../../web/js/crew-board.js", import.meta.url), "utf8");
const crProgress = new Function(src.slice(src.indexOf("const CR_COLS"), src.indexOf("function crSprint")) + "return crProgress;")();
const STATES = ["todo", "dev", "checks", "qa", "merge", "done", "blocked", "dropped"];
const story = (state, sprint = 2) => ({ id: `${state}-${sprint}`, state, sprint });
const ids = (list) => list.map((s) => s.id);

test("each story of the open sprint is there once, in the column of its state", () => {
  const p = crProgress({ sprints: [{ n: 1, ended: 5 }, { n: 2 }], stories: [...STATES.map((s) => story(s)), story("done", 1), story("blocked", 1), { id: "b", state: "backlog" }] });
  assert.equal(p.sprint.n, 2);
  assert.deepEqual(Object.fromEntries(Object.entries(p.cols).map(([k, l]) => [k, ids(l)])), { todo: ["todo-2"], dev: ["dev-2"], review: ["checks-2", "qa-2", "merge-2"], done: ["done-2"] });
  assert.deepEqual(ids(p.blocked), ["blocked-2"]);
});
test("done and total: blocked ones count, dropped ones and other sprints don't", () => {
  const p = crProgress({ sprints: [{ n: 1, ended: 5 }, { n: 2 }], stories: [...STATES.map((s) => story(s)), story("done", 1)] });
  assert.deepEqual([p.done, p.total], [1, 7]);
  assert.equal(Object.values(p.cols).flat().length + p.blocked.length, p.total);
});
test("a sprint with nothing in it, and no open sprint", () => {
  const p = crProgress({ sprints: [{ n: 1 }], stories: [] });
  assert.deepEqual([p.done, p.total, p.blocked, Object.values(p.cols).flat()], [0, 0, [], []]);
  assert.equal(crProgress({ sprints: [{ n: 1, ended: 5 }], stories: [story("done", 1)] }), null);
  assert.equal(crProgress({ sprints: [], stories: [] }), null);
});
