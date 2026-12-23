// What a phone that isn't paired gets instead of the panel: a page of its own, with nothing about the projects.
import { SOURCE } from "../i18n/index.mjs";
import { LANGS, tr } from "./i18n.mjs";

const langOf = (accept) => String(accept || "").split(",").map((l) => l.trim().slice(0, 2).toLowerCase()).find((l) => LANGS.has(l)) || (accept ? "en" : SOURCE);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function pairPage(accept) {
  const lang = langOf(accept), t = (key) => esc(tr(lang, key));
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark">
<title>Claude Panel</title><link rel="icon" href="/icon.svg?v=2" type="image/svg+xml"><link rel="manifest" href="/manifest.webmanifest">
<style>
  :root { --bg: #f6f8fa; --card: #fff; --fg: #1f2328; --muted: #59636e; --border: #d1d9e0; --green: #1f883d; --red: #d1242f; --accent: #0969da; }
  @media (prefers-color-scheme: dark) { :root { --bg: #010409; --card: #0d1117; --fg: #f0f6fc; --muted: #9198a1; --border: #3d444d; --green: #238636; --red: #f85149; --accent: #4493f8; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 24px 16px; background: var(--bg); color: var(--fg); font: 16px/1.5 -apple-system, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif; }
  form { width: min(360px, 100%); display: grid; gap: 16px; padding: 24px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); }
  img { width: 48px; height: 48px; } h1 { margin: 0; font-size: 20px; } p { margin: 0; color: var(--muted); font-size: 14px; }
  label { display: grid; gap: 6px; font-size: 14px; font-weight: 600; }
  input { font: 600 22px ui-monospace, monospace; letter-spacing: .08em; text-align: center; text-transform: uppercase; width: 100%; padding: 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--fg); }
  button { font: inherit; font-weight: 600; min-height: 48px; border: 0; border-radius: 6px; background: var(--green); color: #fff; } button:disabled { opacity: .6; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; } #err { color: var(--red); } #err:empty { display: none; }
</style></head><body>
<form id="f"><img src="/icon.svg?v=2" alt=""><h1>${t("phone.pair_title")}</h1><p>${t("phone.pair_where")}</p>
<label>${t("phone.pair_code")}<input id="c" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="9" required></label>
<p id="err" role="alert"></p><button id="b">${t("phone.pair_connect")}</button></form>
<script>
  const c = document.getElementById("c"), b = document.getElementById("b"), err = document.getElementById("err");
  // The code comes after the "#", which the browser never sends or logs; then it leaves the address too.
  const fill = () => { const h = location.hash.slice(1); if (/^[A-Z0-9]{8}$/.test(h)) { c.value = h.slice(0, 4) + "-" + h.slice(4); b.focus(); } if (h) history.replaceState(null, "", "/"); };
  fill(); addEventListener("hashchange", fill);
  // Paired already, but the browser left the cookie behind on the way here: asked from this page, it does send it.
  fetch("/api/paired", { cache: "no-store" }).then((r) => { if (r.ok) location.replace("/"); }, () => {});
  document.getElementById("f").onsubmit = async (e) => {
    e.preventDefault(); b.disabled = true; err.textContent = "";
    try {
      const r = await fetch("/api/pair", { method: "POST", headers: { "Content-Type": "application/json", "X-Panel-Lang": document.documentElement.lang }, body: JSON.stringify({ code: c.value }) });
      if (r.ok) return location.replace("/");
      err.textContent = (await r.json().catch(() => ({}))).error || "Error";
    } catch { err.textContent = ${JSON.stringify(tr(lang, "phone.pair_offline")).replace(/</g, "\\u003c")}; }
    b.disabled = false;
  };
</script></body></html>`;
}
