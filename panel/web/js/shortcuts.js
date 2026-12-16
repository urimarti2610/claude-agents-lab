// ---------- keyboard shortcuts (editable in Preferences) ----------
// Ctrl+N, Ctrl+Tab and Ctrl+1…9 reach the page in the desktop app; a browser keeps them for itself,
// so Alt+↑/↓ also move between tasks. On a Mac they use Command and Option: the last list, where the first one
// would not do (⌘Tab and ⌘` belong to macOS, and ⌘. is its "cancel").
const KEY_ACTIONS = [
  ["newTask", "common.new_task_2", ["Ctrl+N"], () => openNew(), ["Cmd+N"]],
  ["nextTask", "shortcuts.next_task_list", ["Ctrl+Tab", "Alt+ArrowDown"], () => stepTask(1), ["Alt+ArrowDown", "Ctrl+Tab"]],
  ["prevTask", "shortcuts.previous_task", ["Ctrl+Shift+Tab", "Alt+ArrowUp"], () => stepTask(-1), ["Alt+ArrowUp", "Ctrl+Shift+Tab"]],
  ["nextWaiting", "proyecto.next_waiting", ["Alt+J"], () => openNextWaiting(), ["Alt+J"]],
  ["mode", "shortcuts.change_mode", ["Shift+Tab"], () => cycleMode()],
  ["model", "shortcuts.change_model", [], () => cycleSelect($("#model"))],
  ["effort", "shortcuts.change_effort", [], () => !$("#effort").hidden && cycleSelect($("#effort"))],
  ["side", "common.show_hide_task_list", ["Ctrl+B"], () => pagesOn() || $("#sideToggle").click(), ["Cmd+B"]],
  ["details", "shortcuts.show_hide_details_panel", ["Ctrl+."], () => $("#panelBtn").click(), ["Alt+Cmd+B"]],
  ["console", "common.console_2", ["Ctrl+`"], () => setConsole(!termUI.open), ["Cmd+J"]],
  ["prefs", "common.preferences", ["Ctrl+,"], () => $("#prefsBtn").click(), ["Cmd+,"]],
  ["keys", "shortcuts.see_change_shortcuts", ["Ctrl+/"], () => openKeys(), ["Cmd+/"]],
];
const GO_MODS = IS_MAC ? [["Cmd", "⌘1 … 9"], ["Alt", "⌥1 … 9"], ["Alt+Cmd", "⌥⌘1 … 9"], ["Ctrl", "⌃1 … 9"], ["Ctrl+Alt", "⌃⌥1 … 9"], ["", "shortcuts.off"]]
  : [["Ctrl", "Ctrl+1 … 9"], ["Alt", "Alt+1 … 9"], ["Ctrl+Alt", "Ctrl+Alt+1 … 9"], ["", "shortcuts.off"]];
const keysDefault = (mac = IS_MAC) => ({ ...Object.fromEntries(KEY_ACTIONS.map(([id, , d, , m]) => [id, [...((mac && m) || d)]])), goTask: mac ? "Cmd" : "Ctrl" });
let keys = { ...keysDefault(), ...JSON.parse(localStorage.getItem("panelKeys") || "{}") };
// Once, on a Mac that saved the shortcuts when they were Linux's: the ones nobody changed become the Mac's.
if (IS_MAC && !localStorage.getItem("panelKeysMac")) {
  const old = keysDefault(false), mac = keysDefault(), same = (id) => JSON.stringify(keys[id]) === JSON.stringify(old[id]);
  const ids = Object.keys(old), mine = new Set(ids.filter((id) => !same(id)).flatMap((id) => keys[id]));
  for (const id of ids.filter(same)) keys[id] = Array.isArray(mac[id]) ? mac[id].filter((c) => !mine.has(c)) : mac[id];
  localStorage.setItem("panelKeys", JSON.stringify(keys)); localStorage.setItem("panelKeysMac", "1");
}
let keysDraft = null, recording = null;

// "Ctrl+Shift+Tab": modifiers in a fixed order, then the key. A symbol already says whether Shift was
// pressed (Shift+7 is "/" on a Spanish keyboard), so Shift only counts with letters and named keys.
function comboOf(e) {
  let k = e.keyCode === 9 ? "Tab" : e.key;
  if (!k || ["Control", "Alt", "Shift", "Meta", "AltGraph", "Dead", "Unidentified", "Process"].includes(k)) return null;
  if (e.altKey && /^(Key[A-Z]|Digit\d)$/.test(e.code)) k = e.code.slice(-1); // Option+N on a Mac types "˜"
  if (k === " ") k = "Space";
  const sym = k.length === 1 && !/[a-z]/i.test(k);
  if (k.length === 1) k = k.toUpperCase();
  return [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && !sym && "Shift", e.metaKey && "Cmd", k].filter(Boolean).join("+");
}
const ARROWS = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };
const MAC_MODS = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Cmd: "⌘" };
const showCombo = (c) => {
  c = c.replace(/Arrow(Up|Down|Left|Right)/, (a) => ARROWS[a]);
  return IS_MAC ? c.replace(/(Ctrl|Alt|Shift|Cmd)\+/g, (_, m) => MAC_MODS[m]) : c.replace(/(^|\+)Cmd\+/, "$1Super+");
};
// A shortcut needs Ctrl, Alt or Cmd; Shift is enough only with a key that does not type (Shift+Tab, Shift+F2); F-keys alone are fine.
const plain = (c) => !/(^|\+)(Ctrl|Alt|Cmd)\+/.test(c);
const comboOk = (c) => !plain(c) || /^Shift\+(Tab|F\d+|Arrow\w+|Page\w+|Home|End|Insert|Delete)$/.test(c) || /^F\d+$/.test(c);

function keyHints() {
  const hint = (id) => (keys[id] || []).map(showCombo).join(" · ");
  for (const [sel, id, base] of [["#sideToggle", "side", "common.show_hide_task_list"], ["#panelBtn", "details", "common.show_hide_details_jira_panel"],
    ["#sbClose", "details", "common.hide_panel"], ["#consoleBtn", "console", "common.console_project_folder_alongside_what"],
    ["#newBtn", "newTask", "common.new_task_2"], ["#mode", "mode", "common.how_much_claude_asks_before"]]) {
    const h = hint(id); $(sel).title = L(base) + (h ? ` (${h})` : "");
  }
}
keyHints();

function stepTask(d) {
  if (pagesOn()) return stepPageTask(d);
  const rows = [...document.querySelectorAll("#side .task")];
  if (!rows.length) return;
  const i = rows.findIndex((r) => r.classList.contains("active"));
  const next = rows[i < 0 ? (d > 0 ? 0 : rows.length - 1) : (i + d + rows.length) % rows.length];
  next.click(); next.scrollIntoView({ block: "nearest" });
}
function cycleMode() {
  const sel = $("#mode"), i = MODES.findIndex((m) => m[0] === sel.value);
  sel.value = MODES[(i + 1) % MODES.length][0];
  sel.dispatchEvent(new Event("change"));
  $("#text").focus();
}
function openKeys() {
  if (!$("#prefsDlg").open) $("#prefsBtn").click();
  prefsTab($("#ptKeys"));
}

document.addEventListener("keydown", (e) => {
  if (e.isComposing || e.defaultPrevented || recording || document.querySelector("dialog[open]")) return;
  const c = comboOf(e); if (!c) return;
  // Shortcuts without Ctrl/Alt (Shift+Tab) only while writing to Claude or with nothing focused,
  // so they don't take Shift+Tab away from the other fields and buttons.
  const f = document.activeElement;
  if (plain(c) && f && f !== document.body && f !== $("#text")) return;
  const act = KEY_ACTIONS.find(([id]) => keys[id]?.includes(c));
  if (act) { e.preventDefault(); act[3](); return; }
  const m = /^(.*)\+([1-9])$/.exec(c);
  if (m && keys.goTask && m[1] === keys.goTask) {
    if (pagesOn()) { const t = pageTasks()[+m[2] - 1]; if (t) { e.preventDefault(); openChat(t.id); } return; }
    const row = document.querySelectorAll("#side .task")[+m[2] - 1];
    if (row) { e.preventDefault(); row.click(); row.scrollIntoView({ block: "nearest" }); }
  }
});

// On a Mac, an Esc the page doesn't use takes the window out of full screen. So the page always uses it: whoever
// wanted it has had it by now (this listener is the last one), and an open dialog is closed here as the browser would.
if (IS_MAC) {
  const opened = [], show = HTMLDialogElement.prototype.showModal; // in the order they opened: the last one is on top
  HTMLDialogElement.prototype.showModal = function () { show.call(this); opened.splice(0, opened.length, ...opened.filter((d) => d !== this && d.open), this); };
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || document.fullscreenElement) return;
    e.preventDefault();
    const dlg = opened.filter((d) => d.open).pop();
    if (dlg && !e.repeat && dlg.dispatchEvent(new Event("cancel", { cancelable: true }))) dlg.close();
  });
}

// The editor in Preferences works on a copy; Guardar keeps it, Cancelar drops it.
function renderKeys() {
  const dl = $("#pKeys"); dl.replaceChildren();
  for (const [id, label] of KEY_ACTIONS) {
    const dd = el("dd");
    for (const c of keysDraft[id]) {
      const chip = el("span", "chip"), x = el("button", null, "×"); x.type = "button";
      x.title = L("shortcuts.remove_k", { k: showCombo(c) }); x.setAttribute("aria-label", x.title);
      x.onclick = () => { keysDraft[id] = keysDraft[id].filter((k) => k !== c); renderKeys(); };
      chip.append(el("kbd", null, showCombo(c)), x); dd.append(chip);
    }
    const add = el("button", "addkey" + (recording === id ? " rec" : ""), recording === id ? L("shortcuts.press_combination_esc_cancels") : "+");
    add.type = "button"; add.title = L("shortcuts.add_shortcut", { a: L(label) });
    add.onclick = () => { recording = recording === id ? null : id; renderKeys(); };
    dd.append(add);
    dl.append(el("dt", null, L(label)), dd);
  }
  const go = el("select", "input"); go.setAttribute("aria-label", L("shortcuts.go_task_1_9_list"));
  for (const [v, t] of GO_MODS) { const o = el("option", null, L(t)); o.value = v; go.append(o); }
  go.value = keysDraft.goTask; go.onchange = () => { keysDraft.goTask = go.value; };
  const ddGo = el("dd"); ddGo.append(go);
  dl.append(el("dt", null, L("shortcuts.go_task_1_9_list")), ddGo);
  const ddFix = el("dd", "fixed"); ddFix.append(el("kbd", null, "Enter"), " / ", el("kbd", null, showCombo(IS_MAC ? "Cmd+Enter" : "Ctrl+Enter")), " · ", el("kbd", null, showCombo("Shift+Enter")));
  dl.append(el("dt", "fixed", L("shortcuts.send_new_line")), ddFix);
}
window.addEventListener("keydown", (e) => {
  if (!recording) return;
  e.preventDefault(); e.stopPropagation();
  if (e.key === "Escape") { recording = null; return renderKeys(); }
  const c = comboOf(e); if (!c) return; // just a modifier so far
  if (!comboOk(c)) return toast(L(IS_MAC ? "shortcuts.k_wont_do_use_command" : "shortcuts.k_wont_do_use_ctrl", { k: showCombo(c) }), 5000, "warning");
  const id = recording; recording = null;
  for (const [other, label] of KEY_ACTIONS) if (other !== id && keysDraft[other].includes(c)) {
    keysDraft[other] = keysDraft[other].filter((k) => k !== c);
    toast(L("shortcuts.k_no_longer", { k: showCombo(c), a: L(label) }), 4000, "info");
  }
  if (!keysDraft[id].includes(c)) keysDraft[id].push(c);
  renderKeys();
}, true);
$("#prefsDlg").addEventListener("cancel", (e) => { if (recording) { e.preventDefault(); recording = null; renderKeys(); } });
$("#prefsDlg").addEventListener("close", () => { recording = null; });
$("#pKeysReset").onclick = () => { keysDraft = keysDefault(); renderKeys(); };
applyCols(); if (narrow.matches) setRight(false);

const sbClosed = new Set(JSON.parse(localStorage.getItem("panelSbClosed") || "[]"));
document.querySelectorAll("details.sb[data-k]").forEach((d) => {
  d.open = !sbClosed.has(d.dataset.k);
  d.addEventListener("toggle", () => { d.open ? sbClosed.delete(d.dataset.k) : sbClosed.add(d.dataset.k); localStorage.setItem("panelSbClosed", JSON.stringify([...sbClosed])); });
});

let sbTab = "det";
// The tab used last. Contexto goes apart: a panel from before it existed reads the same browser, and would show no tab at all.
const lastTab = () => (localStorage.getItem("panelCtxTab") ? "ctx" : localStorage.getItem("panelSbTab"));
function setSbTab(t, remember = true) {
  if (t === "jira" && $("#sbtJira").hidden) t = "det";
  if (t === "ctx" && !pagesOn()) t = "det";
  if (t === "pro" && !proRole()) t = "det";
  if (t === "gh" && $("#sbtGh").disabled && sbTab !== "gh") t = "det"; // still loading, or no repo: stay where you are
  sbTab = t;
  if (remember) { if (t === "ctx") localStorage.setItem("panelCtxTab", "1"); else { localStorage.removeItem("panelCtxTab"); localStorage.setItem("panelSbTab", t); } }
  $("#sbtCtx").setAttribute("aria-selected", String(t === "ctx")); $("#sbtDet").setAttribute("aria-selected", String(t === "det")); $("#sbtJira").setAttribute("aria-selected", String(t === "jira")); $("#sbtGh").setAttribute("aria-selected", String(t === "gh")); $("#sbtPro").setAttribute("aria-selected", String(t === "pro"));
  $("#ctxPane").hidden = t !== "ctx"; $("#sbDetails").hidden = t !== "det"; $("#jira").hidden = t !== "jira"; $("#ghPane").hidden = t !== "gh"; $("#proPane").hidden = t !== "pro";
  const bar = $("#memory .sbtabs");
  if (pagesOn()) bar.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  else if (bar.scrollWidth > bar.clientWidth) bar.scrollLeft = t === "pro" || t === "gh" ? bar.scrollWidth : 0;
  if (t === "jira") refreshJira();
  if (t === "gh") refreshGh();
  if (t === "pro") refreshProject();
  pageNow.tab = t; if (t === "ctx") renderPages();
}
$("#sbtCtx").onclick = () => setSbTab("ctx");
$("#sbtDet").onclick = () => setSbTab("det");
$("#sbtJira").onclick = () => setSbTab("jira");
$("#sbtGh").onclick = () => setSbTab("gh");
$("#sbtPro").onclick = () => setSbTab("pro");

// Top bar on narrow windows: ⋯ lists the buttons CSS hid (marked tbx) and, narrower still, holds the plan meters.
const usageMq = matchMedia("(max-width: 640px)");
function placeUsage() {
  const u = $("#usage"), pop = $("#topMore .pop");
  if (usageMq.matches) pop.prepend(u); else $(".topTools").before(u);
  $(".topbar").classList.toggle("nousage", usageMq.matches);
  usageFlag();
}
// The ⋯ button shows a dot when a meter hidden inside it is close to the limit.
function usageFlag() {
  const s = $("#topMore > summary"), inMenu = usageMq.matches;
  s.classList.toggle("crit", inMenu && !!$("#usage .bar.crit"));
  s.classList.toggle("warn", inMenu && !$("#usage .bar.crit") && !!$("#usage .bar.warn"));
}
usageMq.addEventListener("change", placeUsage);
placeUsage();
$("#topMore").addEventListener("toggle", () => {
  const pop = $("#topMore .pop");
  if (!$("#topMore").open) return;
  pop.querySelectorAll(":scope > button").forEach((b) => b.remove());
  for (const src of document.querySelectorAll(".topTools .tbx")) {
    if (src.hidden || getComputedStyle(src).display !== "none") continue;
    const b = el("button"); b.type = "button"; b.setAttribute("role", "menuitem"); b.title = src.title;
    if (src.id === "jiraBtn") b.append($("#jiraDot").cloneNode(), el("span", null, $("#jiraBtnLabel").textContent));
    else b.append(src.querySelector("svg").cloneNode(true), el("span", null, src.getAttribute("aria-label")));
    const cnt = src.querySelector(".counter"); if (cnt && !cnt.hidden) b.append(el("span", "counter num", cnt.textContent));
    b.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
    b.onclick = () => { $("#topMore").open = false; src.click(); };
    pop.append(b);
  }
});
document.addEventListener("click", (ev) => { const m = $("#topMore"); if (m.open && !m.contains(ev.target)) m.open = false; });

// More-actions menu: close after a pick or a click elsewhere.
$("#moreMenu .pop").addEventListener("click", () => { $("#moreMenu").open = false; });
document.addEventListener("click", (ev) => { const m = $("#moreMenu"); if (m.open && !m.contains(ev.target)) m.open = false; });

