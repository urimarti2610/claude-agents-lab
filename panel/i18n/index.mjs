// The texts of the panel: one folder per language, found by itself, with the same keys in each.
//   lang.json    its name, locale and the words a team document may use for it
//   server.json  what the server says, and the prompts it writes     { "section": { "key": "text with {holes}" } }
//   page.json    what the page says                                  used as L("section.key", { holes })
// To add a language, copy en/ (for example to fr/) and translate the values. What it lacks shows in English.
//
//   pnpm run i18n                  what each language is missing
//   pnpm run i18n find "Enviar ya" the key of a text (or part of it) and where it is used
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
// SOURCE is the language a new text is written in first and the page's markup has; FALLBACK fills what another one lacks.
export const SOURCE = "es", FALLBACK = "en", KINDS = ["server", "page"];

const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const flat = (sections) => Object.fromEntries(Object.entries(sections).flatMap(([s, texts]) => Object.entries(texts).map(([k, t]) => [`${s}.${k}`, t])));

// code -> { name, inText, english, locale, aliases, server: { "section.key": text }, page: {…} }, the source language first.
export function loadLanguages(dir = DIR) {
  const codes = fs.readdirSync(dir).filter((d) => /^[a-z]{2}(-[A-Z]{2})?$/.test(d) && fs.existsSync(path.join(dir, d, "lang.json")));
  codes.sort((a, b) => (b === SOURCE) - (a === SOURCE) || a.localeCompare(b));
  return Object.fromEntries(codes.map((code) => {
    const texts = (kind) => { const f = path.join(dir, code, kind + ".json"); return fs.existsSync(f) ? flat(read(f)) : {}; };
    return [code, { ...read(path.join(dir, code, "lang.json")), server: texts("server"), page: texts("page") }];
  }));
}

export const LANGUAGES = loadLanguages();

// The text of a key with its {holes} filled. Something that isn't a key (a name, a status) comes back as it is.
export function translate(lang, key, vars, kind = "server", languages = LANGUAGES) {
  const t = languages[lang]?.[kind][key] ?? languages[FALLBACK][kind][key] ?? languages[SOURCE][kind][key] ?? key;
  return vars ? t.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "") : t;
}
// The L of a module used without the server (tests, scripts).
export const sourceL = (key, vars) => translate(SOURCE, key, vars);

// The language a person wrote ("ingles", "spanish"…, already without accents and in lower case), or "".
export function langOf(text, languages = LANGUAGES) {
  const words = new Set(text.split(/[^\p{L}]+/u));
  return Object.keys(languages).sort((a, b) => (b === FALLBACK) - (a === FALLBACK)).find((c) => languages[c].aliases.some((a) => words.has(a))) || "";
}

// What the page needs, as a script. "<" is escaped so no text can close it.
export function pageScript(languages = loadLanguages()) {
  const data = Object.fromEntries(Object.entries(languages).map(([c, l]) => [c, { name: l.name, texts: l.page }]));
  return `const I18N = ${JSON.stringify(data).replace(/</g, "\\u003c")};\n`;
}

const ESCAPE = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
// {{section.key}} in the markup: the page goes out in the source language, and web/js/i18n.js changes it to the person's.
export const fillMarkup = (html, languages = loadLanguages()) => html.replace(/\{\{([\w.]+)\}\}/g, (_, key) => {
  const t = languages[SOURCE].page[key];
  if (t === undefined) throw new Error(`No text for {{${key}}}`);
  return t.replace(/[&<>"]/g, (c) => ESCAPE[c]);
});

export const missing = (code, languages = LANGUAGES) => KINDS.flatMap((kind) =>
  Object.keys(languages[SOURCE][kind]).filter((key) => !(key in languages[code][kind])).map((key) => ({ kind, key })));

function find(text) {
  const panel = path.join(DIR, ".."), want = text.toLowerCase(), keys = new Set();
  for (const l of Object.values(LANGUAGES)) for (const kind of KINDS) for (const [k, t] of Object.entries(l[kind])) if (k === text || t.toLowerCase().includes(want)) keys.add(k);
  const files = ["web", "server", "."].flatMap((d) => fs.readdirSync(path.join(panel, d), { recursive: d !== "." }).filter((f) => /\.(js|mjs|html)$/.test(f)).map((f) => path.join(d, f)));
  const lines = files.map((f) => [f, fs.readFileSync(path.join(panel, f), "utf8").split("\n")]);
  for (const key of keys) {
    const at = lines.flatMap(([f, ls]) => ls.flatMap((l, i) => (l.includes(`"${key}"`) || l.includes(`{{${key}}}`) ? [`${f}:${i + 1}`] : [])));
    const t = translate(SOURCE, key, null, key in LANGUAGES[SOURCE].page ? "page" : "server");
    console.log(`${key}  ${at.join(" ") || "(not used)"}\n  ${t.length > 120 ? t.slice(0, 120) + "…" : t}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "find" && process.argv[3]) find(process.argv[3]);
  else for (const code of Object.keys(LANGUAGES)) {
    const left = missing(code);
    console.log(`${code} ${LANGUAGES[code].name}: ${left.length ? left.length + " missing" : "complete"}`);
    for (const { kind, key } of left) console.log(`  ${kind}.json  ${key}`);
  }
}
