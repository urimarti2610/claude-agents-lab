// The path's list (web/js/camino.js) when several projects share one Jira project: each brings the same ticket.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const src = fs.readFileSync(new URL("../../web/js/camino.js", import.meta.url), "utf8");
const part = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
const code = part("const cmTaken", "const cmFound") + part("function cmChat", "const cmStuck");
const ticket = (project, key) => ({ project, key });
// What the list has, with these tasks and these projects on screen.
const listed = (chats, shown = ["web", "api"]) => {
  const data = new Map(["web", "api"].map((p) => [p, { tickets: [ticket(p, "SH-1"), ticket(p, "SH-2")] }]));
  return new Function("cm", "state", "cmShown", "jiraKeyOf", code + "\nreturn cmAll();")({ data }, { chats }, () => shown, (c) => c.jiraKey).map((t) => `${t.project}:${t.key}`);
};
const task = (project, jiraKey) => ({ project, jiraKey, status: "working", updated: 1 });

test("a ticket given to Claude in one project is not there again as another project's", () => {
  assert.deepEqual(listed([task("api", "SH-1")]), ["web:SH-2", "api:SH-1", "api:SH-2"]);
});
test("with a task in each project, both stay; without any, so do all: either project can take it", () => {
  assert.equal(listed([task("api", "SH-1"), task("web", "SH-1")]).length, 4);
  assert.equal(listed([]).length, 4);
});
test("a task in a project that is not on screen hides nothing", () => {
  assert.deepEqual(listed([task("api", "SH-1")], ["web"]), ["web:SH-1", "web:SH-2"]);
  assert.equal(listed([task("other", "SH-1")]).length, 4);
});

// Search, step and "only the sprint" belong to the project they were set in.
function filters() {
  const input = { value: "" }, saved = {}, store = { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; } };
  const cm = { project: "web", q: "", stage: "", filters: new Map(), data: new Map(["web", "api"].map((p) => [p, { sprint: { name: "S" } }])) };
  const own = part("function cmPick", "function cmKeep") + part("const cmOnlyBy", "// Projects that share");
  const fns = new Function("cm", "state", "$", "sessionStorage", "localStorage", "renderCamino", own + "\nreturn { cmPick, cmOnly, cmSetOnly, cmIn };")(
    cm, { role: "dev", projects: [{ name: "web" }, { name: "api" }] }, () => input, store, store, () => {});
  return { cm, input, ...fns };
}
test("another project starts without the search and step of the one you leave, and each gets its own back", () => {
  const { cm, input, cmPick } = filters();
  cm.q = input.value = "login"; cm.stage = "Review";
  cmPick("api");
  assert.deepEqual([cm.q, cm.stage, input.value], ["", "", ""]);
  cm.q = input.value = "cart";
  cmPick("web");
  assert.deepEqual([cm.q, cm.stage, input.value], ["login", "Review", "login"]);
  cmPick("web"); // the same one again: nothing is lost
  assert.deepEqual([cm.q, cm.stage], ["login", "Review"]);
  cmPick(""); // the start page has none
  assert.deepEqual([cm.q, cm.stage], ["", ""]);
  cmPick("api");
  assert.equal(input.value, "cart");
});
test("seeing what is outside the sprint in one project doesn't change the others", () => {
  const { cmPick, cmOnly, cmSetOnly, cmIn } = filters();
  cmSetOnly("0");
  assert.equal(cmIn({ project: "web" }), true);
  assert.equal(!!cmIn({ project: "api" }), false);
  cmPick("api"); assert.equal(cmOnly(), "1");
  cmPick("web"); assert.equal(cmOnly(), "0");
});
