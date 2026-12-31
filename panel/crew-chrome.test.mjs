// What the team may do in the person's Chrome: each level's limits, and what happens with what it asked for.
import "./server/testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { chromeNo, toTry } = await import("./crew-chrome.mjs");
const { apply, brief, newCrew, next, settingsOf } = await import("./crew.mjs");
const { crewBriefing, promptFor } = await import("./crew-prompts.mjs");
const T = "mcp__claude-in-chrome__", no = (level, tool, input = {}) => !!chromeNo(level, T + tool, input, 4777), ctx = { repos: [], now: 1 };

test("each level: what it can't do is refused, also inside a batch", () => {
  const click = { action: "left_click" }, shot = { action: "screenshot" };
  assert.deepEqual(["off", "look", "create", "all", "?"].map((l) => no(l, "computer", click)), [true, true, false, false, true]);
  assert.deepEqual(["off", "look", "create", "all"].map((l) => no(l, "computer", shot)), [true, false, false, false]);
  assert.deepEqual(["look", "create", "all"].map((l) => no(l, "javascript_tool")), [true, true, false]);
  assert.deepEqual(["look", "create", "all"].map((l) => no(l, "something_new")), [true, true, false]);
  const batch = (...actions) => ({ actions });
  assert.equal(no("look", "browser_batch", batch({ name: "computer", input: shot })), false);
  assert.equal(no("look", "browser_batch", batch({ name: "computer", input: shot }, { name: "computer", input: click })), true);
  assert.equal(no("look", "browser_batch", batch({ name: T + "form_input", input: {} })), true);
  assert.equal(no("all", "browser_batch", {}), true);
  assert.equal(no("all", "browser_batch", batch({ name: "browser_batch", input: batch() })), true);
});

test("only web pages, and never the panel's own", () => {
  for (const url of ["http://127.0.0.1:4777/", "localhost:4777", "http://[::1]:4777/x", "http://127.1:4777", "http://2130706433:4777/", "http://a.localhost:4777", "javascript:alert(1)", "file:///etc/passwd", "chrome://settings", ""]) assert.equal(no("all", "navigate", { url }), true, url);
  for (const url of ["https://example.com", "example.com/a?b=c", "http://localhost:3000", "back"]) assert.equal(no("look", "navigate", { url }), false, url);
});

function crew(more) {
  const c = newCrew("web", { goal: "g", ...more }); Object.assign(c, { on: true }); c.runs.push({ n: 1, started: 1, cost: 0 });
  apply(c, { kind: "define" }, { product: "P", stories: [{ title: "A" }], needs: ["Mira X", "Paga Y"] }, ctx);
  return c;
}
const has = (c) => next(c).some((x) => x.kind === "web");

test("off unless the person says so; a team from before too", () => {
  assert.equal(newCrew("web", {}).chrome, "off"); assert.equal(settingsOf({}, { team: {} }).chrome, "off"); assert.equal(settingsOf({ chrome: "root" }).chrome, "off");
  assert.equal(has(crew()), false);
});

test("what is done is news for product, not the person's word; what isn't waits for them with why, and isn't tried again", () => {
  const c = crew({ chrome: "create" }), [a, b] = c.needs;
  assert.equal(has(c), true); assert.equal(brief(c).pending, 0);
  const job = { kind: "web", needs: [a.id, b.id] };
  assert.throws(() => apply(c, job, { results: [{ need: a.id, ok: true }] }, ctx));
  c.jobs.push({ kind: "web" }); assert.equal(has(c), false); c.jobs = [];
  assert.deepEqual(apply(c, job, { results: [{ need: a.id, ok: true, said: "X va bien" }, { need: b.id, ok: false, said: "Es un pago" }], needs: ["Otra"] }, ctx).needs, ["Paga Y"]);
  assert.deepEqual(c.needs.map((n) => [n.text, n.tried, n.why]), [["Paga Y", true, "Es un pago"]]);
  assert.equal(toTry(c).length, 0); assert.equal(brief(c).pending, 1);
  const text = promptFor("next", { c, jira: null, repos: [], lang: "es" });
  assert.match(text, /El equipo ya ha hecho[\s\S]*X va bien/); assert.doesNotMatch(text, /La persona acaba de decir/);
});

test("the run doesn't end with something left to try", () => {
  const c = crew({ chrome: "look", team: { pm: false } }); c.stories[0].state = "done";
  assert.deepEqual(next(c).map((x) => x.kind), ["web"]);
  c.jobs.push({ kind: "web" }); assert.deepEqual(next(c), []);
  c.jobs = []; for (const n of c.needs) n.tried = true;
  assert.deepEqual(next(c), [{ empty: true }]);
});

test("whoever does it is told the level, and the rest to ask for it", () => {
  const c = crew({ chrome: "look" }), text = promptFor("web", { c, list: toTry(c), lang: "es" });
  assert.match(text, /Solo mirar/); assert.match(text, /No ha autorizado desplegar/); assert.ok(text.includes(c.needs[1].id));
  const told = (kind, level) => /en su Chrome/.test(crewBriefing({ crew: { role: "em", kind } }, "", level));
  assert.deepEqual([told("dev", "look"), told("dev", "off"), told("web", "look")], [true, false, false]);
});
