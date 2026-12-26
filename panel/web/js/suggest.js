// ---------- suggested next message and /commands ----------
function renderSuggest() {
  const box = $("#suggest"), idle = current?.status === "idle", sg = idle && current.suggestion;
  // No suggestion because the plan is near its limit: say so, or it looks like they are gone.
  const lim = current?.planLimit, off = idle && !sg && current.turns && current.mode !== "plan" && lim && lim.until > Date.now() && (lim.full || !state.suggestNearLimit);
  box.hidden = !(sg || off) || !!$("#text").value;
  if (box.hidden) return;
  if (off) {
    const t = el("span", "sgoff", L(lim.full ? "chat.suggested_replies_paused_reached_plans" : "chat.suggested_replies_paused_near_plans", { r: resetText(lim.until) }));
    if (!lim.full) {
      const b = el("button", "linkbtn", L("common.change")); b.type = "button"; b.title = L("chat.opens_preferences_where_can_keep");
      b.onclick = () => { $("#prefsBtn").click(); prefsTab($("#ptModel")); $("#pSuggest").focus(); };
      t.append(" ", b);
    }
    box.replaceChildren(t);
    return;
  }
  const b = el("button", "sgbtn"); b.type = "button"; b.title = L("chat.claude_thinks_what_youll_ask");
  b.append(oct("sparkle-fill"), el("span", null, sg), el("kbd", null, "Tab"));
  b.onclick = sendSuggestion;
  box.replaceChildren(b);
}
// Click: sent as is. Tab: into the box, to change it before sending.
function sendSuggestion() { if (!current?.suggestion || $("#text").value) return; $("#text").value = current.suggestion; current.suggestion = null; $("#suggest").hidden = true; sendText(); }
function useSuggestion() { $("#text").value = current.suggestion; autosize(); histMark(); readyToType($("#text")); renderSuggest(); }

let cmdCache = { key: "", list: null }, cmdSel = 0, cmdItems = [];
async function commandsFor() {
  const key = current ? "chat:" + current.id : projView ? "project:" + projView : "";
  if (!key) return [];
  if (cmdCache.key === key && cmdCache.list) return cmdCache.list;
  if (cmdCache.key !== key) cmdCache = { key, list: null, p: api(`/api/commands?${current ? "chat=" + encodeURIComponent(current.id) : "project=" + encodeURIComponent(projView)}`).then((r) => r.commands, () => []) };
  const list = await cmdCache.p;
  // A failed read is not kept: the next key tries again.
  if (cmdCache.key === key) { if (list.length) cmdCache.list = list; else cmdCache = { key: "", list: null }; }
  return list;
}
const hideCmdPop = () => { $("#cmdPop").hidden = true; cmdItems = []; };
async function updateCmdPop() {
  const v = $("#text").value, m = /^\/([^\s]*)$/.exec(v);
  if (!m) return hideCmdPop();
  const all = await commandsFor();
  if ($("#text").value !== v) return;
  const q = m[1].toLowerCase(), starts = (c) => c.name.toLowerCase().startsWith(q) || (c.aliases || []).some((a) => a.toLowerCase().startsWith(q));
  cmdItems = [...all.filter(starts), ...all.filter((c) => q && !starts(c) && c.name.toLowerCase().includes(q))].slice(0, 30);
  if (!cmdItems.length) return hideCmdPop();
  cmdSel = Math.min(cmdSel, cmdItems.length - 1);
  renderCmdPop();
}
function renderCmdPop() {
  const ul = $("#cmdPop");
  ul.replaceChildren(...cmdItems.map((c, i) => {
    const li = el("li"); li.setAttribute("role", "option"); li.setAttribute("aria-selected", String(i === cmdSel));
    li.append(el("b", null, "/" + c.name), el("span", "hint", c.argumentHint || ""), el("small", null, c.description || ""));
    li.title = c.description || "";
    li.onmousedown = (ev) => { ev.preventDefault(); acceptCmd(i); };
    return li;
  }));
  ul.hidden = false;
  ul.children[cmdSel]?.scrollIntoView({ block: "nearest" });
}
function acceptCmd(i) { const c = cmdItems[i]; if (!c) return; $("#text").value = "/" + c.name + " "; hideCmdPop(); autosize(); histMark(); $("#text").focus(); }
$("#text").addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  // Ctrl+Z undoes, Ctrl+Shift+Z or Ctrl+Y redoes (Cmd on a Mac), with our own history (see histMark).
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === "z" || (k === "y" && !e.shiftKey))) { stop(); histStep(k === "z" && !e.shiftKey ? -1 : 1); return; }
  // Ctrl+Enter (Cmd+Enter on a Mac) always sends, whatever is open: the / list, a suggestion, Shift held.
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { stop(); hideCmdPop(); sendText(); return; }
  if (!$("#cmdPop").hidden && cmdItems.length) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { stop(); cmdSel = (cmdSel + (e.key === "ArrowDown" ? 1 : -1) + cmdItems.length) % cmdItems.length; renderCmdPop(); return; }
    if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.shiftKey)) { stop(); acceptCmd(cmdSel); return; }
    if (e.key === "Escape") { stop(); hideCmdPop(); return; }
  }
  if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !$("#text").value && !$("#suggest").hidden) { stop(); useSuggestion(); }
}, true);
$("#text").addEventListener("input", () => { cmdSel = 0; updateCmdPop(); renderSuggest(); });
document.addEventListener("mousedown", (e) => { if (!$("#cmdPop").hidden && !e.target.closest("#cmdPop, #text")) hideCmdPop(); });

