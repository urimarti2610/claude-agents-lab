// ---------- language: L("section.key", vars). I18N is i18n/<language>/page.json, put here by server/page.mjs ----------
const pickLang = (want) => want.find((l) => l && Object.hasOwn(I18N, l));
const LANG = pickLang([localStorage.getItem("panelLang"), navigator.language, (navigator.language || "").split("-")[0]]) || "en";
const langLabel = (code) => I18N[code]?.name || code;
document.documentElement.lang = LANG;
// Opened from the person's phone (server/phone.mjs), not on the computer the panel runs on.
const ON_PHONE = !["127.0.0.1", "localhost"].includes(location.hostname);
document.documentElement.classList.toggle("onphone", ON_PHONE);
// A screen touched with a finger, where focusing a field opens the keyboard over what you were reading.
const TOUCH = matchMedia("(hover: none) and (pointer: coarse)").matches;
// Keys are written the Linux way (Ctrl, Alt); on a Mac they are shown with its symbols, and Ctrl in a text means ⌘ there.
const IS_MAC = /^Mac/i.test(navigator.userAgentData?.platform || navigator.platform || "");
const macKeys = (s) => s.replace(/\b(?:(?:Ctrl|Shift|Alt)\+)+/g, (m) => (/Alt/.test(m) ? "⌥" : "") + (/Shift/.test(m) ? "⇧" : "") + (/Ctrl/.test(m) ? "⌘" : ""));
function L(key, vars) {
  let s = I18N[LANG].texts[key] ?? I18N.en.texts[key] ?? I18N.es.texts[key] ?? key;
  if (IS_MAC) s = macKeys(s);
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "") : s;
}
document.documentElement.style.setProperty("--mine-label", JSON.stringify(L("common.task_2")));
// Static markup (text nodes and title / placeholder / aria-label): it comes in Spanish, so its key is looked up by that text.
if (LANG !== "es" || IS_MAC) {
  const keyOf = new Map(Object.entries(I18N.es.texts).map(([k, t]) => [t, k]));
  const there = (text) => { const k = text.trim(), t = keyOf.has(k) ? L(keyOf.get(k)) : IS_MAC ? macKeys(k) : k; return text.replace(k, () => t); };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) { if (n.parentElement.closest("script, style")) continue; const t = there(n.nodeValue); if (t !== n.nodeValue) n.nodeValue = t; }
  for (const a of ["title", "placeholder", "aria-label"]) document.querySelectorAll(`[${a}]`).forEach((e) => { const v = e.getAttribute(a), t = there(v); if (t !== v) e.setAttribute(a, t); });
}
const PREFS_DEFAULT = { model: "", autoModel: "", autoAccept: false, effort: "", mode: localStorage.getItem("panelMode") || "default", worktree: "busy", merge: "squash", mascot: true };
let prefs = { ...PREFS_DEFAULT, ...JSON.parse(localStorage.getItem("panelPrefs") || "{}") };
$("#pLang").replaceChildren(...Object.keys(I18N).map((code) => new Option(langLabel(code), code)));
