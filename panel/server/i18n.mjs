// L("section.key", vars): what the panel says, in the language of the page. The texts are in ../i18n/<language>/server.json.
// Text meant only for Claude (deny reasons, title prompt) stays in the code.
import { LANGUAGES, SOURCE, translate } from "../i18n/index.mjs";

export const LANGS = new Set(Object.keys(LANGUAGES));
export let uiLang = SOURCE;
export const setUiLang = (v) => (uiLang = v);
export const tr = (lang, key, vars) => translate(lang, key, vars);
export function L(key, vars) { return tr(uiLang, key, vars); }
// "español", "English": the language's name inside a prompt.
export const langName = (lang) => LANGUAGES[lang].inText;
export const localeOf = (lang) => LANGUAGES[lang].locale;
