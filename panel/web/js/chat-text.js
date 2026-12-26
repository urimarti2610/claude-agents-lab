// ---------- chat text: font, size and line height ----------
// Density sets the space between entries and paragraphs, and a line height that the slider can fine-tune.
const DENSITY = { compact: { lh: 1.4, gap: 8, par: 0.4 }, comfy: { lh: 1.6, gap: 14, par: 0.6 }, wide: { lh: 1.85, gap: 22, par: 0.9 } };
// Side panels (tasks on the left, Jira/GitHub/details on the right): a factor on the space around each row.
const PANE_SP = { compact: 0.7, comfy: 1, wide: 1.4 };
// On a phone, what is comfortable at arm's length: bigger, and your messages in the same font (monospace leaves few words a line).
const CHAT_TEXT_DEFAULT = { density: "comfy", font: "sans", name: "", size: TOUCH ? 16 : 14, lh: 1.6, monoMine: !TOUCH, pane: "comfy" };
let chatText = { ...CHAT_TEXT_DEFAULT, ...JSON.parse(localStorage.getItem("panelChatText") || "{}") };
// null: the panel's own font.
function fontStack(t) {
  if (t.font === "serif") return 'Georgia, "Noto Serif", "DejaVu Serif", serif';
  if (t.font === "mono") return "var(--mono)";
  const name = t.font === "custom" ? t.name.replace(/["';{}()\\]/g, "").trim() : "";
  return name ? `"${name}", system-ui, sans-serif` : null;
}
function applyChatText(t) {
  const st = document.documentElement.style, f = fontStack(t);
  f ? st.setProperty("--chat-font", f) : st.removeProperty("--chat-font");
  st.setProperty("--chat-size", t.size + "px");
  st.setProperty("--chat-lh", String(t.lh));
  const d = DENSITY[t.density] || DENSITY.comfy;
  st.setProperty("--chat-gap", d.gap + "px"); st.setProperty("--chat-par", d.par + "em");
  st.setProperty("--pane-sp", String(PANE_SP[t.pane] || 1));
  document.body.style.setProperty("--mine-font", t.monoMine ? "var(--mono)" : "var(--chat-font, var(--sans))");
}
applyChatText(chatText);
for (let n = 12; n <= 20; n++) { const o = el("option", null, n + " px"); o.value = n; $("#pSize").append(o); }
function chatTextControls(t) {
  $("#pFont").value = t.font; $("#pFontName").value = t.name; $("#pFontName").hidden = t.font !== "custom";
  $("#pSize").value = t.size; $("#pLh").value = t.lh; $("#pLhOut").textContent = Number(t.lh).toFixed(2);
  $("#pMonoMine").checked = t.monoMine;
  $("#pDensity").dataset.v = t.density;
  for (const b of $("#pDensity").children) b.setAttribute("aria-pressed", String(b.dataset.d === t.density));
  $("#pPane").dataset.v = t.pane;
  for (const b of $("#pPane").children) b.setAttribute("aria-pressed", String(b.dataset.d === t.pane));
}
const readChatText = () => ({ density: $("#pDensity").dataset.v || "comfy", font: $("#pFont").value, name: $("#pFontName").value, size: +$("#pSize").value, lh: +$("#pLh").value, monoMine: $("#pMonoMine").checked, pane: $("#pPane").dataset.v || "comfy" });
for (const id of ["#pFont", "#pFontName", "#pSize", "#pLh", "#pMonoMine"]) $(id).addEventListener("input", () => {
  const t = readChatText(); $("#pFontName").hidden = t.font !== "custom"; $("#pLhOut").textContent = t.lh.toFixed(2); applyChatText(t);
});
for (const b of $("#pDensity").children) b.onclick = () => {
  const t = { ...readChatText(), density: b.dataset.d, lh: DENSITY[b.dataset.d].lh };
  chatTextControls(t); applyChatText(t);
};
for (const b of $("#pPane").children) b.onclick = () => {
  const t = { ...readChatText(), pane: b.dataset.d };
  chatTextControls(t); applyChatText(t);
};
$("#pTextReset").onclick = () => { const t = { ...CHAT_TEXT_DEFAULT, pane: readChatText().pane }; chatTextControls(t); applyChatText(t); };
// Closing without Guardar goes back to what was saved.
$("#prefsDlg").addEventListener("close", () => applyChatText(chatText));

