import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { FALLBACK, KINDS, LANGUAGES, SOURCE, fillMarkup, langOf, loadLanguages, missing, pageScript } from "./index.mjs";

const PANEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const holes = (s) => s.match(/\{\w+\}/g) || [];

test("Spanish comes first and every language says what it is", () => {
  assert.equal(Object.keys(LANGUAGES)[0], SOURCE);
  for (const [code, l] of Object.entries(LANGUAGES)) {
    for (const k of ["name", "inText", "english", "locale"]) assert.ok(l[k], `${code}: ${k}`);
    assert.ok(l.aliases.length, `${code}: aliases`);
    assert.doesNotThrow(() => new Intl.DateTimeFormat([code, l.locale]));
  }
});

test("translations use only the {holes} the text has in Spanish", () => {
  for (const [code, l] of Object.entries(LANGUAGES)) for (const kind of KINDS) for (const [key, t] of Object.entries(l[kind])) {
    assert.match(key, /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/, `${code}/${kind}`);
    const own = holes(LANGUAGES[SOURCE][kind][key] ?? assert.fail(`${code}/${kind}: ${key} isn't in Spanish`));
    for (const h of holes(t)) assert.ok(own.includes(h), `${code}/${kind}: ${key} has ${h}`);
  }
});

test("Spanish and English are complete, and every key in the code exists", () => {
  for (const code of [SOURCE, FALLBACK]) assert.deepEqual(missing(code), [], code);
  const files = (dir, deep) => fs.readdirSync(path.join(PANEL, dir), { recursive: deep }).filter((f) => /\.(js|mjs|html)$/.test(f) && !f.includes("test")).map((f) => path.join(dir, f));
  const lost = [], used = { page: new Set(), server: new Set() };
  // readiness.mjs gives the page its reasons as keys; the rest of the modules speak through the server's L.
  for (const [kind, list] of [["page", [...files("web", true), "readiness.mjs"]], ["server", [...files("server", true), ...files(".", false)]]]) for (const f of list) {
    const src = fs.readFileSync(path.join(PANEL, f), "utf8");
    for (const [, a, b] of src.matchAll(/"([a-z]\w*\.\w+)"|\{\{([\w.]+)\}\}/g)) used[kind].add(a || b);
    for (const [, a, b] of src.replace(/^\s*\/\/.*$/gm, "").matchAll(/\bL\("([^"]+)"|\{\{(\w+\.\w+)\}\}/g)) if (!((a || b) in LANGUAGES[SOURCE][kind]) && /\p{L}/u.test(a || b)) lost.push(`${f}: ${a || b}`);
  }
  assert.deepEqual(lost, []);
  for (const kind of KINDS) assert.deepEqual(Object.keys(LANGUAGES[SOURCE][kind]).filter((k) => !used[kind].has(k)), [], `${kind}.json: texts nobody uses`);
});

test("a new language is only a folder; what it lacks shows in English", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "i18n-"));
  try {
    for (const l of [SOURCE, FALLBACK]) fs.cpSync(path.join(PANEL, "i18n", l), path.join(dir, l), { recursive: true });
    fs.mkdirSync(path.join(dir, "fr"));
    fs.writeFileSync(path.join(dir, "fr/lang.json"), JSON.stringify({ name: "Français", inText: "français", english: "French", locale: "fr-FR", aliases: ["francais", "french", "fr"] }));
    fs.writeFileSync(path.join(dir, "fr/page.json"), JSON.stringify({ common: { working: "Au travail" } }));
    const all = loadLanguages(dir);
    assert.deepEqual(Object.keys(all), ["es", "en", "fr"]);
    assert.equal(langOf("french", all), "fr");
    assert.ok(!missing("fr", all).some((m) => m.kind === "page" && m.key === "common.working"));
    assert.ok(missing("fr", all).length > 1000);

    const say = (lang, ...args) => vm.runInNewContext(`${pageScript(all)};const IS_MAC = false, LANG = ${JSON.stringify(lang)};
      ${fs.readFileSync(path.join(PANEL, "web/js/i18n.js"), "utf8").match(/^function L\([\s\S]*?^}/m)[0]}; L(...${JSON.stringify(args)})`);
    assert.equal(say("fr", "common.working"), "Au travail");
    assert.equal(say("fr", "github.n_min_ago", { n: 3 }), say("en", "github.n_min_ago", { n: 3 }));
    assert.equal(say("es", "github.n_min_ago", { n: 3 }), "hace 3 min");
    assert.equal(say("en", "not.a_key"), "not.a_key");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a text can't close the page's script", () => {
  const s = pageScript({ en: { name: "x", page: { a: "</script><b>" } } });
  assert.ok(!s.includes("<"));
  const l = { es: { page: { "a.b": `<b> "x" & y` } } };
  assert.equal(fillMarkup("<i title=\"{{a.b}}\">", l), "<i title=\"&lt;b&gt; &quot;x&quot; &amp; y\">");
  assert.throws(() => fillMarkup("{{a.c}}", l), /a\.c/);
  assert.equal(vm.runInNewContext(s + ";I18N.en.texts.a"), "</script><b>");
});

test("langOf reads the language a team document says", () => {
  assert.deepEqual(["ingles", "spanish", "castellano", "klingon", "open"].map((s) => langOf(s)), ["en", "es", "es", "", ""]);
});
