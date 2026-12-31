// Telling the team something from its tab (web/js/crew-orders.js): which team it goes to, and what happens to what you are writing.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const src = fs.readFileSync(new URL("../../web/js/crew-orders.js", import.meta.url), "utf8");
// Each post waits for the test to answer it.
function page() {
  const tab = { value: "", focus() {} }, form = {}, store = {}, posts = [], toasts = [];
  const env = { $: (s) => (s === "#crText" ? tab : form), L: (k) => k, toast: (m) => toasts.push(m), draftKey: (id) => "draft:" + id,
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v), removeItem: (k) => delete store[k] },
    crActIn: (project, what, body) => new Promise((ok) => posts.push({ told: [project, what, body.text], ok })) };
  const api = new Function(...Object.keys(env), src + "\nreturn { crDraft, crKept };")(...Object.values(env));
  return { ...api, tab, store, posts, toasts, type(text) { tab.value = text; tab.oninput(); }, send: () => form.onsubmit({ preventDefault() {} }), async answer(i, ok = true) { posts[i].ok(ok ? {} : null); await new Promise(setImmediate); } };
}

test("each project's draft stays with it, also when it is sent with another project open", async () => {
  const p = page(); p.crDraft("web"); p.type("Los pagos"); p.crDraft("cafe"); assert.equal(p.tab.value, "");
  p.crDraft("web"); assert.equal(p.tab.value, "Los pagos");
  p.send(); p.crDraft("cafe"); p.type("Otra cosa"); await p.answer(0);
  assert.deepEqual([p.posts[0].told, p.tab.value, p.crKept("web"), p.crKept("cafe")], [["web", "note", "Los pagos"], "Otra cosa", "", "Otra cosa"]);
});
test("if it can't be sent the text stays, also what is written meanwhile", async () => {
  const p = page(); p.crDraft("web"); p.type("Uno"); p.send(); await p.answer(0, false);
  assert.deepEqual([p.tab.value, p.crKept("web"), p.toasts], ["Uno", "Uno", []]);
  p.send(); p.type("Uno y dos"); await p.answer(1);
  assert.deepEqual([p.tab.value, p.crKept("web"), p.toasts], ["y dos", "y dos", ["crew.told"]]);
});
test("nothing written, nothing sent", () => { const p = page(); p.crDraft("web"); p.type("  "); p.send(); assert.deepEqual([p.posts, p.store], [[], {}]); });
