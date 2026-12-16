// ---------- layout: what can be hidden or folded (remembered in this browser) ----------
// Three columns: the task list ("side"), the session ("chat") and the right panel ("right"). Each one is shown or
// hidden (remembered), can be the only one on screen (full screen, not remembered) and, on wide screens, has the
// width you drag it to (remembered; the session takes what is left). The console beside the session has a grip too.
const pref = (k, d) => (localStorage.getItem(k) ?? d) === "1";
const narrow = matchMedia("(max-width: 1180px)");
let colMax = null; // "side" | "chat" | "right" while one column is full screen
function applyCols() {
  const wide = !narrow.matches, max = wide ? colMax : null;
  const shown = (c, k) => (max ? max === c : pref(k, "1"));
  $(".layout").classList.toggle("noside", !shown("side", "panelSide"));
  $(".layout").classList.toggle("nomain", max === "side");
  $("#mainWrap").classList.toggle("noterm", !!max);
  $("#main").classList.toggle("nochat", wide && !shown("chat", "panelChat"));
  if (wide) $("#scroller").classList.toggle("noside", !shown("right", "panelRight"));
  for (const b of [$("#stopBtn"), $("#consoleBtn"), $("#chatBtn"), $("#panelBtn")]) if (!b.hasAttribute("aria-label")) b.setAttribute("aria-label", b.querySelector(".lbl").textContent); // some heads show only the icon
  $("#sideToggle").setAttribute("aria-pressed", String(shown("side", "panelSide")));
  if (wide) $("#panelBtn").setAttribute("aria-pressed", String(shown("right", "panelRight")));
  for (const b of document.querySelectorAll(".colmax")) {
    const on = max === b.dataset.col, t = L(on ? "main.exit_full_screen" : "main.full_screen");
    b.setAttribute("aria-pressed", String(on)); b.title = t; b.setAttribute("aria-label", t);
    b.replaceChildren(oct(on ? "screen-normal" : "screen-full"));
  }
}
// Showing or hiding a column leaves full screen. The session and the right panel never both hide: hiding one shows the other.
function setCol(k, open) {
  colMax = null;
  localStorage.setItem(k, open ? "1" : "0");
  const other = { panelChat: "panelRight", panelRight: "panelChat" }[k];
  if (!open && other) localStorage.setItem(other, "1");
  applyCols();
}
const setSide = (open) => setCol("panelSide", open);
function setRight(open) {
  if (narrow.matches) {
    $("#scroller").classList.toggle("drawer", open);
    $("#scroller").style.setProperty("--sc-top", (document.body.dataset.page === "proyecto" ? $("#main") : $("#scroller")).getBoundingClientRect().top + "px");
    $("#panelBtn").setAttribute("aria-pressed", String(open));
    return;
  }
  setCol("panelRight", open);
}
$("#sideToggle").onclick = () => setSide(!(colMax ? colMax === "side" : pref("panelSide", "1")));
$("#panelBtn").onclick = () => setRight(narrow.matches ? !$("#scroller").classList.contains("drawer") : !(colMax ? colMax === "right" : pref("panelRight", "1")));
narrow.addEventListener("change", () => { $("#scroller").classList.remove("drawer"); colMax = null; if (narrow.matches) setRight(false); applyCols(); });
$("#sbClose").onclick = () => setRight(false);
$("#sideHide").onclick = () => setSide(false);
$("#chatHide").onclick = () => { setCol("panelChat", false); $("#chatBtn").focus(); };
$("#chatBtn").onclick = () => { setCol("panelChat", true); $("#text").focus(); };
for (const b of document.querySelectorAll(".colmax")) b.onclick = () => { colMax = colMax === b.dataset.col ? null : b.dataset.col; applyCols(); };

// Widths: the grip sits on the column's inner edge. Arrows move it, double click goes back to the default width.
// The cap in CSS (a share of the page) keeps a saved width from crushing the session when the window shrinks.
const COL_W = { side: { key: "panelSideW", v: "--side-w", min: 180, cap: "50%", el: () => $("#side"), dir: 1 },
  right: { key: "panelRightW", v: "--right-w", min: 240, cap: "70%", el: () => $("#memory"), dir: -1 },
  term: { key: "panelTermW", v: "--term-w", min: 280, cap: "70%", el: () => $("#termPane"), dir: -1 } };
const CHAT_MIN = 320;
function setColW(c, px) {
  const o = COL_W[c], root = document.documentElement.style;
  if (px == null) { localStorage.removeItem(o.key); root.removeProperty(o.v); return; }
  localStorage.setItem(o.key, String(Math.round(px))); root.setProperty(o.v, `min(${Math.round(px)}px, ${o.cap})`);
}
for (const c of Object.keys(COL_W)) { const w = +localStorage.getItem(COL_W[c].key); if (w) setColW(c, w); }
// What the column may take: whatever the column that stretches (the session, or the other panel) has above its minimum.
function colRoom(c) {
  const chat = $("#scroller > :first-child");
  const flex = !$("#main").hidden ? (chat.offsetWidth || $("#memory").offsetWidth) : $("#welcome").offsetWidth;
  return COL_W[c].el().offsetWidth + Math.max(0, flex - CHAT_MIN);
}
const clampW = (c, w, room) => Math.max(COL_W[c].min, Math.min(room, w));
for (const g of document.querySelectorAll(".colgrip")) {
  const c = g.dataset.col, o = COL_W[c];
  g.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); g.setPointerCapture(e.pointerId);
    const x0 = e.clientX, w0 = o.el().offsetWidth, room = colRoom(c);
    document.body.classList.add("resizing"); g.classList.add("drag");
    g.onpointermove = (m) => setColW(c, clampW(c, w0 + (m.clientX - x0) * o.dir, room));
    g.onpointerup = g.onpointercancel = () => { g.onpointermove = g.onpointerup = g.onpointercancel = null; document.body.classList.remove("resizing"); g.classList.remove("drag"); };
  };
  g.ondblclick = () => setColW(c, null);
  g.onkeydown = (e) => {
    const d = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
    if (!d) return;
    e.preventDefault(); setColW(c, clampW(c, o.el().offsetWidth + d * o.dir, colRoom(c)));
  };
}

