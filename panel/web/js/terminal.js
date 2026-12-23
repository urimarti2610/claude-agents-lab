// ---------- consola (shell real en la carpeta de la tarea; no pasa por Claude) ----------
const termUI = { term: null, fit: null, es: null, chatId: null, open: localStorage.getItem("panelConsole") === "1" };
function termEnsure() {
  if (termUI.term) return;
  termUI.term = new Terminal({ fontFamily: getComputedStyle(document.body).getPropertyValue("--mono") || "monospace", fontSize: 13, cursorBlink: true, scrollback: 10000,
    theme: { background: "#0d1117" } });
  termUI.fit = new FitAddon.FitAddon();
  termUI.term.loadAddon(termUI.fit);
  termUI.term.open($("#termBox"));
  termClipboard(termUI.term);
  termUI.term.onData((d) => termUI.chatId && api(`/api/chats/${termUI.chatId}/term/input`, { data: d }).catch(() => {}));
  termUI.term.onResize(({ rows, cols }) => termUI.chatId && api(`/api/chats/${termUI.chatId}/term/resize`, { rows, cols }).catch(() => {}));
  new ResizeObserver(() => { if (!$("#termPane").hidden) termUI.fit.fit(); }).observe($("#termBox"));
}
// Copy and paste like in any Linux terminal, and also like everywhere else:
// Ctrl+C copies when there's a selection (without one it stops the command, as always), Ctrl+Shift+C copies,
// Ctrl+V and Ctrl+Shift+V paste, and right click copies the selection or, with nothing selected, pastes.
function termClipboard(term) {
  const copy = () => {
    const sel = term.getSelection(); if (!sel) return false;
    navigator.clipboard.writeText(sel).then(() => toast(L("common.copied")), () => toast(L("common.could_not_copy"), "error"));
    term.clearSelection(); return true;
  };
  const paste = () => navigator.clipboard.readText().then((t) => { if (t) term.paste(t); term.focus(); },
    () => toast(L("terminal.could_not_read_clipboard_try"), 5000, "error"));
  term.attachCustomKeyEventHandler((e) => {
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey, k = e.key.toLowerCase();
    if (!mod || (k !== "c" && k !== "v")) return true;
    if (k === "v") {
      // Plain Ctrl+V: let the browser paste into xterm (no clipboard permission needed). Shift: read it ourselves.
      if (e.shiftKey && e.type === "keydown") { e.preventDefault(); paste(); }
      return false;
    }
    if (e.shiftKey || term.hasSelection()) { if (e.type === "keydown") { e.preventDefault(); copy(); } return false; }
    return true; // Ctrl+C with nothing selected: interrupt
  });
  term.element.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!copy()) paste(); });
}
function termAttach() {
  if (!termUI.open || !current) return;
  if (termUI.chatId === current.id && termUI.es) return;
  termUI.es?.close();
  termUI.chatId = current.id;
  $("#termPath").textContent = current.cwd || current.project;
  termUI.term.reset();
  const es = new EventSource(`/api/chats/${current.id}/term`);
  termUI.es = es;
  es.onmessage = (m) => {
    const j = JSON.parse(m.data);
    if (j.d) termUI.term.write(j.d);
    if (j.exit) { termUI.term.write("\r\n\x1b[2m" + L("terminal.console_closed_click_restart") + "\x1b[0m\r\n"); es.close(); if (termUI.es === es) termUI.es = null; }
  };
  setTimeout(() => { termUI.fit.fit(); const { rows, cols } = termUI.term; api(`/api/chats/${current.id}/term/resize`, { rows, cols }).catch(() => {}); }, 50);
}
function setConsole(open) {
  if (open && ON_PHONE) return toast(L("phone.only_on_computer"), "warning");
  if (open && !current) return toast(L("terminal.open_task_first"), "warning");
  termUI.open = open; localStorage.setItem("panelConsole", open ? "1" : "0");
  $("#consoleBtn").setAttribute("aria-checked", String(open));
  $("#termPane").hidden = !open; $("#mainWrap").classList.toggle("withTerm", open);
  if (!open) return;
  termEnsure(); termAttach(); termUI.term.focus();
}
// Type text into this task's console without pressing Enter. Bracketed paste keeps multi-line text from running line by line.
async function typeInConsole(text) {
  if (!current || !text) return;
  setConsole(true);
  const id = current.id, data = "\x1b[200~" + text + "\x1b[201~";
  for (let i = 0; i < 15; i++) {
    try { await api(`/api/chats/${id}/term/input`, { data }); termUI.term?.focus(); toast(L("terminal.console_check_press_enter"), "info"); return; }
    catch { await new Promise((r) => setTimeout(r, 200)); } // the shell is still starting
  }
  toast(L("terminal.console_not_responding"), "error");
}
$("#consoleBtn").onclick = () => setConsole(!termUI.open || termUI.chatId !== current?.id);
$("#termClose").onclick = () => setConsole(false);
$("#termRestart").onclick = async () => {
  if (!termUI.chatId) return;
  termUI.es?.close(); termUI.es = null;
  await api(`/api/chats/${termUI.chatId}/term/close`, {}).catch(() => {});
  termUI.chatId = null; setTimeout(termAttach, 200);
};

$("#gitInit").onclick = async () => {
  if (!current) return;
  try { const r = await api(`/api/chats/${current.id}/git-init`, {}); Object.assign(current, r); renderHeader(); toast(L("terminal.git_repository_created")); refreshState(); }
  catch (e) { toast(e.message, 6000, "error"); }
};

renderFoldOpts();

