// The project's other chats and the team that works by itself: what they see of it and what they can change.
import { HOME } from "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { newCrew } from "../../crew.mjs";

const DATA = path.join(HOME, ".local/share/claude-panel"), now = Date.now();
const story = (id, title, state, more) => ({ id, title, detail: "", criteria: [], repo: "", after: [], jira: "", state, tries: 0, ...more });
const crew = (project, more) => ({ ...newCrew(project, { goal: "Una web" }), product: "# Web", runs: [{ n: 1, started: now, cost: 0 }], sprints: [{ n: 1, goal: "Pagar", started: now, run: 1 }], n: 9,
  stories: [story("H1", "Pagar con tarjeta", "dev", { sprint: 1 }), story("H2", "Buscar", "blocked", { sprint: 1, note: "falla con tildes" }), story("H3", "Compartir", "backlog")],
  needs: [{ id: "N8", text: "Una clave de pagos" }], decisions: [{ t: now, run: 1, role: "pm", what: "Sin registro", why: "menos pasos" }], ...more });
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(path.join(DATA, "crews.json"), JSON.stringify({ off: crew("off"), on: crew("on", { on: true, jobs: [{ kind: "dev", story: "H1", chat: "x", at: now }] }) }));
const { crewActs } = await import("../crew-tools.mjs");
const { hooks } = await import("../hooks.mjs");
const { crewView } = await import("../crew.mjs");
const acts = (project) => crewActs({ project, title: "Arreglar el menú" });

test("status says what it does, what is blocked and what it needs; without a team, how to start one", () => {
  const s = acts("on").status();
  for (const x of ["State: working", "H1 · Pagar con tarjeta · dev · DEV on it", "falla con tildes", "N8 · Una clave de pagos", "Sin registro", "H3 · Compartir"]) assert.ok(s.includes(x), x + "\n" + s);
  assert.doesNotMatch(s, /undefined|\[object/);
  assert.match(acts("off").status(), /State: paused/);
  assert.match(acts("none").status(), /no team yet/);
  assert.throws(() => acts("none").tell({ message: "x" }), /no team yet/);
});

test("what a chat tells reaches product and the diary with the task's name, and says when it will be read", () => {
  assert.match(acts("off").tell({ message: "Los pagos, después" }), /presses Play/);
  const c = crewView("off");
  assert.equal(c.notes, 1); assert.equal(c.on, false);
  assert.match(c.diary.at(-1).text, /Arreglar el menú.*Los pagos, después/);
  assert.match(acts("on").tell({ message: "Prioriza la búsqueda" }), /^Told/);
});

test("only a blocked story is retried and only what was asked for is done", () => {
  assert.throws(() => acts("off").retry_story({ story: "H1" }), /isn't blocked/);
  assert.throws(() => acts("off").retry_story({ story: "H99" }), /no story/);
  acts("off").retry_story({ story: "H2" });
  assert.equal(crewView("off").stories.find((s) => s.id === "H2").state, "todo");
  assert.throws(() => acts("off").need_done({ need: "N1" }), /asks for nothing/);
  acts("off").need_done({ need: "N8" });
  assert.equal(crewView("off").needs.length, 0);
});

test("a chat can pause it, and there is no way to start it", async () => {
  await acts("on").pause();
  assert.equal(crewView("on").on, false);
  assert.match(await acts("on").pause(), /wasn't working/);
  assert.deepEqual(Object.keys(acts("on")), ["status", "tell", "pause", "retry_story", "need_done"]);
  const of = (project) => hooks.crewTools({ project, title: "" });
  assert.deepEqual([of("on").server.type, of("on").started, of("none").started], ["sdk", true, false]);
});
