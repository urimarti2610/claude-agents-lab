// The team's room (web/js/crew-office.js): who has a desk, what each one is doing, and that nothing overlaps.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const src = web("js/crew-office.js");
const board = web("js/crew-board.js"), COUNT = board.slice(board.indexOf("const CR_COLS"), board.indexOf("function crSprint"));
const { OF_CELL, OF_TRAY, ofSeats, ofShell, ofDesk, ofPlant, ofBoard, ofTray, ofSprintSaid, crProgress } = new Function("localStorage", "L", "el", "oct", "document", COUNT + src + "return { OF_CELL, OF_TRAY, ofSeats, ofShell, ofDesk, ofPlant, ofBoard, ofTray, ofSprintSaid, crProgress };")(
  { getItem: () => null }, (k, v) => k.replace("crew.", "") + (v ? Object.values(v).join("/") : ""), () => ({ append() {} }), () => "", { createTextNode: (x) => x });
const ALL = { pm: true, em: true, qa: true };
const crew = (x) => ({ on: true, wait: null, devs: 2, team: ALL, jobs: [], stories: [], ...x });
const job = (role, chat, x) => ({ role, kind: role === "qa" ? "qa" : "dev", story: "", chat, halted: false, ...x });
const ids = (c) => ofSeats(c).seats.map((s) => s.id);
const seen = (c) => Object.fromEntries(ofSeats(c).seats.map((s) => [s.id, [s.job?.chat || "", s.pose, s.more]]));

test("a desk per role of the team and as many developers as it has", () => {
  assert.deepEqual(ids(crew({ devs: 1 })), ["pm", "em", "dev1", "qa"]);
  assert.deepEqual(ids(crew({ devs: 4 })), ["pm", "em", "dev1", "dev2", "dev3", "dev4", "qa"]);
  const alone = ofSeats(crew({ devs: 3, team: { pm: false, em: false, qa: false } }));
  assert.deepEqual([alone.seats.map((s) => s.id), alone.plants], [["dev1", "dev2", "dev3"], ["pm", "em", "qa"]]);
});
test("the desks and the tray are never closer than 4 tiles", () => {
  const cells = [...Object.values(OF_CELL), OF_TRAY];
  cells.forEach(([x, y], i) => cells.slice(i + 1).forEach(([a, b]) => assert.ok(Math.max(Math.abs(x - a), Math.abs(y - b)) >= 4)));
});
test("working, with nothing to do, waiting for the plan and paused", () => {
  const jobs = [job("dev", "a")];
  assert.deepEqual(seen(crew({ devs: 1, jobs })), { pm: ["", "wait", 0], em: ["", "wait", 0], dev1: ["a", "work", 0], qa: ["", "wait", 0] });
  const limit = crew({ devs: 2, jobs, wait: { why: "five" } });
  assert.equal(ofSeats(limit).state, "limit");
  assert.deepEqual([seen(limit).dev1, seen(limit).dev2], [["a", "work", 0], ["", "rest", 0]]); // what was running may go on
  const paused = ofSeats(crew({ on: false, jobs }));
  assert.equal(paused.state, "paused");
  assert.ok(paused.seats.every((s) => s.pose === "sleep" && !s.active));
});
test("a stopped job keeps its desk and its conversation, but it is not work, and goes after the ones that run", () => {
  const c = crew({ devs: 2, jobs: [job("dev", "stopped", { halted: true }), job("dev", "runs")] });
  assert.deepEqual([seen(c).dev1, seen(c).dev2], [["runs", "work", 0], ["stopped", "wait", 0]]);
});
test("more jobs than desks: a developer's desk for each one up to 4, and then how many more", () => {
  assert.deepEqual(ids(crew({ devs: 1, jobs: ["a", "b", "c"].map((x) => job("dev", x)) })), ["pm", "em", "dev1", "dev2", "dev3", "qa"]);
  const c = seen(crew({ devs: 4, jobs: ["a", "b", "c", "d", "e", "f"].map((x) => job("dev", x)).concat(job("qa", "q1", { halted: true }), job("qa", "q2")) }));
  assert.deepEqual([c.dev3, c.dev4, c.qa], [["c", "work", 0], ["d", "work", 2], ["q2", "work", 1]]);
});
test("the job says its role: one of a role that was turned off still has its desk", () => {
  const { seats, plants } = ofSeats(crew({ team: { pm: false, em: true, qa: false }, jobs: [job("em", "x", { kind: "next" }), job("qa", "y")] }));
  assert.deepEqual([seats.map((s) => s.id), plants], [["em", "dev1", "dev2", "qa"], ["pm"]]);
});
const SPRINT = { sprints: [{ n: 1, ended: 5 }, { n: 2 }], stories: ["todo", "dev", "checks", "qa", "merge", "done", "blocked", "dropped"].map((state) => ({ state, sprint: 2 })).concat({ state: "done", sprint: 1 }) };
const count = (markup, cls) => markup.split(`"${cls}"`).length - 1;
test("the whiteboard: a note per story, in the board's columns, and the same numbers as text", () => {
  const p = crProgress(SPRINT), drawn = ofBoard(p), said = ofSprintSaid(SPRINT, p);
  assert.deepEqual(["todo", "dev", "review", "done", "blocked"].map((k) => count(drawn, "of-n-" + k)), [1, 1, 3, 1, 1]);
  assert.equal(said.tag, "sprint_n2 · done_of1/7");
  assert.equal(said.text, "sprint_n2, done_so_far1/7. s_todo: 1, col_dev: 1, col_review: 3, col_done: 1, blocked: 1");
  const many = { sprints: [{ n: 1 }], stories: Array.from({ length: 12 }, () => ({ state: "done", sprint: 1 })) };
  assert.equal(count(ofBoard(crProgress(many)), "of-n-done"), 8); // the drawing has room for 8; the text says them all
  assert.match(ofSprintSaid(many, crProgress(many)).text, /col_done: 12/);
});
test("with no open sprint the whiteboard is empty, and is a way to the board only if there is one to see", () => {
  assert.doesNotMatch(ofBoard(null), /of-n-/);
  const never = ofSprintSaid({ sprints: [] }, null), between = ofSprintSaid({ sprints: [{ n: 1, ended: 5 }] }, null);
  assert.deepEqual([never.text, never.go, between.text, between.go], ["no_sprint", "board_go", "no_open_sprint", ""]);
});
test("the tray: a paper per thing that waits, up to a pile, and nothing that calls you when it is empty", () => {
  assert.deepEqual([0, 1, 3, 40].map((n) => count(ofTray(n), "of-box of-paper")), [0, 1, 3, 6]);
  assert.deepEqual([0, 1].map((n) => [count(ofTray(n), "of-bang"), count(ofTray(n), "of-box of-tray full")]), [[0, 0], [1, 1]]);
});
test("the room can be many times on the page: no ids, and nothing read from the open team", () => {
  assert.doesNotMatch(ofShell(true) + ofDesk(6, 6, true) + ofPlant(2, 2) + ofBoard(crProgress(SPRINT)) + ofTray(3), /\sid=|url\(#|href=|NaN/);
  assert.doesNotMatch(src.replace(/^\s*\/\/.*$/gm, ""), /crNow/);
});
