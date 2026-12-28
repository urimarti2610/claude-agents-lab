import test from "node:test";
import assert from "node:assert/strict";
import { namedProject, namedRepo, quickBriefing, readRoute, routePrompt } from "./quick.mjs";

const P = ["playus", "playus-web", "Escoge-tu-Aventura", "web"].map((name) => ({ name, repos: [] }));
const named = (text) => namedProject(text, P)?.name;

test("a project named outright, however it is written", () => {
  assert.equal(named("Ostras, en Playus me gustaría compartir un vídeo"), "playus");
  assert.equal(named("en escoge tu aventura, añade un final"), "Escoge-tu-Aventura");
  assert.equal(named("Playus: el botón no va"), "playus");
  assert.equal(named("proyecto web, cambia el título"), "web");
  assert.equal(named("in playus web, fix the header"), "playus-web", "the longer name, not the one inside it");
});

test("a word that happens to be a project, two projects or none: not clear", () => {
  assert.equal(named("arregla la web"), undefined);
  assert.equal(named("en playus haz lo mismo que en escoge tu aventura"), undefined);
  assert.equal(named("me gustaría un botón azul"), undefined);
  assert.equal(named("en playuses"), undefined);
});

test("a repo of a workspace", () => {
  const repos = [{ name: "api" }, { name: "front-end" }];
  assert.equal(namedRepo("en tienda, el front end va lento", repos), "front-end");
  assert.equal(namedRepo("el api y el front-end", repos), "");
});

test("the model's answer only counts if it is one of what it was given", () => {
  const tasks = [{ id: "a", project: "web", title: "Botón" }], read = (o) => readRoute("Vale:\n" + JSON.stringify(o), P, tasks);
  assert.match(routePrompt("y que sea azul", P, tasks), /P1\. playus[\s\S]*T1\. \[web\] Botón[\s\S]*y que sea azul/);
  const r = read({ proyecto: "P1", tarea: "T1", seguro: true });
  assert.deepEqual([r.task.id, r.project.name, r.sure], ["a", "web", true], "the project is the task's");
  assert.equal(read({ proyecto: "P9", seguro: true }).sure, false);
  assert.equal(read({ proyecto: "P1", seguro: "true" }).sure, false);
  assert.deepEqual(read({ proyecto: "P1", otros: ["P1", "P2", "P2", "T1", 7] }).others.map((p) => p.name), ["playus-web"]);
  assert.equal(read({ proyecto: "P1", repo: "../x", seguro: true }).repo, "");
  for (const out of ["", "no sé", "{broken}"]) assert.equal(readRoute(out, P, tasks), null);
});

test("only a quick task gets the briefing, and it never merges", () => {
  assert.equal(quickBriefing({}), "");
  assert.match(quickBriefing({ quick: { id: "x" }, worktree: {} }), /No lo mergees/);
  assert.doesNotMatch(quickBriefing({ quick: { id: "x" }, worktree: {} }), /copia aparte/);
  assert.match(quickBriefing({ quick: { id: "x" } }), /git worktree/);
});
