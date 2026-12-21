import assert from "node:assert/strict";
import { test } from "node:test";
import { textToAdf } from "./comments.mjs";
import { effectiveMode, parseReview, peopleFor, reviewFor, reviewMode, reviewPrompt } from "./review.mjs";

const DEPTS = [{ id: "d1", name: "Producto", role: "pm", look: "¿es lo que pide el ticket?" }, { id: "d2", name: "Ingeniería", role: "dev", look: "" }, { id: "d3", name: "Seguridad", role: "", look: "secretos y permisos" }];

test("the prompt carries the ticket, each PR's diff and where the requirements are", () => {
  const p = reviewPrompt({ key: "AB-1", ticket: "Mostrar siempre 5 imágenes", prs: [{ repo: "o/r", number: 7, title: "AB-1: imágenes", body: "Refactor", diff: "-const MAX = 4\n+const MAX_IMAGES = 4" }], depts: DEPTS, contextDir: "/ctx", lang: "español" });
  for (const s of ["# Ticket AB-1", "Mostrar siempre 5 imágenes", "PR o/r#7", "+const MAX_IMAGES = 4", "/ctx", "INDEX.md", "Producto (id \"d1\"): ¿es lo que pide el ticket?", "Ingeniería", "Seguridad (id \"d3\"): secretos y permisos", "d1|d2|d3", "en español"]) assert.ok(p.includes(s), s);
  assert.ok(!/\bQA\b/.test(p)); // only the document's departments
  assert.match(reviewPrompt({ key: "AB-1" }), /no tiene documentos compartidos/);
});

test("the answer becomes one verdict per department, in the document's order, and a question when it isn't ok", () => {
  const r = parseReview('Aquí va:\n{"summary":"No del todo","depts":[{"id":"d3","verdict":"ok","why":"Sin secretos","ask":"nada"},{"id":"d1","verdict":"doubt","short":"¿4 o 5 fotos?","why":"Pide 5, quedan 4","ask":"¿4 o 5?"},{"id":"d2","verdict":"weird","why":"Refactor correcto"},{"id":"d9","verdict":"no"}]}', DEPTS);
  assert.deepEqual(r.depts.map((d) => d.id), ["d1", "d2", "d3"]);
  assert.equal(r.summary, "No del todo");
  assert.deepEqual(r.depts[0], { id: "d1", name: "Producto", role: "pm", verdict: "doubt", short: "¿4 o 5 fotos?", why: "Pide 5, quedan 4", ask: "¿4 o 5?" });
  assert.equal(r.depts[1].short, ""); // an older answer without it: the page shows the verdict instead
  assert.equal(r.depts[1].verdict, "doubt"); // unknown verdict: someone has to look
  assert.equal(r.depts[1].ask, "Refactor correcto"); // no question: the reason goes instead
  assert.equal(r.depts[2].ask, ""); // ok: nothing to ask
  assert.throws(() => parseReview("sin JSON", DEPTS));
  assert.throws(() => parseReview('{"depts":[]}', DEPTS));
});

test("who to mention comes from the team document's people, by role", () => {
  const people = [{ name: "Ana", email: "a@x", role: "pm" }, { name: "Luis", email: "", role: "qa" }, { name: "Eva", role: "pm" }];
  assert.deepEqual(peopleFor(people, "pm").map((p) => p.name), ["Ana", "Eva"]);
  assert.deepEqual(peopleFor(undefined, "pm"), []);
  assert.deepEqual(peopleFor(people, ""), []); // a department with no role mentions nobody
});

test("a new open PR asks for another review; merged or closed ones don't count", () => {
  assert.equal(reviewFor([{ url: "b", state: "open" }, { url: "a", state: "draft" }, { url: "c", state: "merged" }]), "a b");
  assert.equal(reviewFor([{ url: "c", state: "closed" }]), "");
});

test("a Jira comment can mention several people", () => {
  const doc = textToAdf("¿4 o 5?", [{ id: "a1", name: "Ana" }, { id: "bad id!", name: "X" }, { id: "e2", name: "Eva" }]);
  const first = doc.content[0].content;
  assert.deepEqual(first.filter((n) => n.type === "mention").map((n) => n.attrs.id), ["a1", "e2"]);
  assert.equal(first.at(-1).text, "¿4 o 5?");
  assert.equal(textToAdf("hola", { id: "a1", name: "Ana" }).content[0].content[0].type, "mention"); // one, as before
});

test("the review is on its own unless Preferences says otherwise", () => {
  assert.equal(reviewMode(undefined), "auto");
  assert.equal(reviewMode("manual"), "manual");
  assert.equal(reviewMode("off"), "off");
  assert.equal(reviewMode("nope"), "auto");
});

test("the project's document decides whether there is a review; Preferences can only hold it back", () => {
  const doc = { mode: "auto", depts: DEPTS };
  assert.equal(effectiveMode("auto", null), "none");
  assert.equal(effectiveMode("auto", { mode: "auto", depts: [] }), "none");
  assert.equal(effectiveMode(undefined, doc), "auto");
  assert.equal(effectiveMode("manual", doc), "manual");
  assert.equal(effectiveMode("auto", { ...doc, mode: "manual" }), "manual");
  assert.equal(effectiveMode("off", doc), "off");
  assert.equal(effectiveMode("auto", { ...doc, mode: "off" }), "off");
});
