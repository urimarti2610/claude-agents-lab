// ---------- mascots (see the CSS): one per task, each with its own look and state ----------
const mascotBox = $("#mascots"), mascotTpl = $("#mascotTpl"), mascotReduce = matchMedia("(prefers-reduced-motion: reduce)");
const MASCOT_COLORS = ["#C96442", "#2A9D8F", "#4C7BD9", "#8E6BD8", "#D9609B", "#5BA350", "#D4A017", "#6E8CA0"];
const mascots = new Map(); // chat id -> { el, text, x, dir, speed, mode, partyUntil }
let mascotSeen = null, mascotRaf = 0, mascotLast = 0; // ids already in the list (null until the first sync: no entrances on load)
function mascotOn() { return prefs.mascot !== false && !mascotReduce.matches; }
function mascotHash(id) { let h = 2166136261; for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }
function mascotMax() { return Math.max(8, $(".topbar").clientWidth - 30); }
function mascotMake(chat, enter) {
  const el = mascotTpl.content.firstElementChild.cloneNode(true), h = mascotHash(chat.id);
  el.style.setProperty("--mc", MASCOT_COLORS[h % MASCOT_COLORS.length]);
  el.dataset.acc = String((h >>> 8) % 5);
  const m = { el, text: el.querySelector("text"), flag: el.querySelector(".flag"), held: false, x: 8 + Math.random() * (mascotMax() - 8), dir: h & 1 ? 1 : -1, speed: 0, mode: "", partyUntil: 0 };
  el.onclick = () => { openChat(chat.id); location.hash = chat.id; };
  // Under the pointer it stops and raises its flag, to the left when there's no room on the right.
  el.onmouseenter = () => { m.held = true; el.classList.toggle("flip-flag", m.x + 11 + m.flag.offsetWidth > mascotMax()); };
  el.onmouseleave = () => { m.held = false; };
  if (enter) { el.classList.add("enter"); setTimeout(() => el.classList.remove("enter"), 800); }
  mascotBox.append(el); mascots.set(chat.id, m);
  return m;
}
function mascotDrop(id, exit) {
  const m = mascots.get(id); if (!m) return;
  mascots.delete(id);
  if (!exit) { m.el.remove(); return; }
  m.el.classList.add("exit"); m.text.textContent = "";
  setTimeout(() => m.el.remove(), 850);
}
function updateMascot() {
  const on = mascotOn(), chats = state?.chats || [];
  mascotBox.hidden = !on; $(".topbar").classList.toggle("mascot-on", prefs.mascot !== false);
  const ids = new Set(chats.map((c) => c.id));
  if (!on) { for (const id of [...mascots.keys()]) mascotDrop(id, false); cancelAnimationFrame(mascotRaf); mascotRaf = 0; if (state?.ready) mascotSeen = ids; return; }
  // Gone from the list (archived or deleted): it says goodbye.
  for (const id of [...mascots.keys()]) if (!ids.has(id)) mascotDrop(id, true);
  // Room for about one every 34 px; the most urgent tasks first, the rest wait off stage.
  const rank = { waiting: 0, working: 1, idle: 2 }, cap = Math.max(1, Math.min(12, Math.floor(mascotMax() / 34)));
  const shown = chats.map((c, i) => [c, i]).sort((a, b) => (rank[a[0].status] ?? 3) - (rank[b[0].status] ?? 3) || a[1] - b[1]).slice(0, cap).map(([c]) => c);
  const keep = new Set(shown.map((c) => c.id));
  for (const id of [...mascots.keys()]) if (!keep.has(id)) mascotDrop(id, false);
  const now = Date.now(), working = chats.filter((c) => c.status === "working").length;
  for (const c of shown) {
    const m = mascots.get(c.id) || mascotMake(c, mascotSeen && !mascotSeen.has(c.id));
    const name = c.title || c.project;
    let mode, bubble = "", title;
    if (c.status === "waiting") { mode = "wait"; bubble = "!"; title = L("mascots.p_needs_click_open", { p: name }); }
    else if (now < m.partyUntil) { mode = "party"; bubble = "✓"; title = L("common.p_done", { p: name }); }
    else if (c.status === "working") { mode = "run"; title = L("mascots.p_working_click_open", { p: name }); }
    else { mode = "sleep"; bubble = "z"; title = L("mascots.p_resting_click_open", { p: name }); }
    m.el.title = title;
    m.flag.textContent = c.project || "";
    if (mode !== m.mode) { m.mode = mode; m.el.classList.remove("run", "wait", "party", "sleep"); m.el.classList.add(mode); m.text.textContent = bubble; }
    m.el.classList.toggle("left", m.dir < 0);
    m.speed = Math.min(80, 40 + 8 * (working - 1)) * (0.85 + (mascotHash(c.id) % 30) / 100);
    mascotPlace(m);
  }
  if (state?.ready) mascotSeen = ids; // before the first load every task is already there: none of them "arrives"
  if (working && !mascotRaf) { mascotLast = 0; mascotRaf = requestAnimationFrame(mascotStep); }
}
function mascotPlace(m, max = mascotMax()) {
  m.x = Math.min(Math.max(8, m.x), max);
  m.el.style.transform = `translateX(${m.x}px)`;
}
function mascotStep(t) {
  const runners = [...mascots.values()].filter((m) => m.mode === "run");
  if (!runners.length) { mascotRaf = 0; return; }
  const dt = mascotLast ? Math.min(50, t - mascotLast) / 1000 : 0; mascotLast = t;
  const max = mascotMax();
  for (const m of runners) {
    if (m.held) continue;
    m.x += m.dir * m.speed * dt; mascotPlace(m, max);
    // Turn at the edges, and now and then on its own so it doesn't look like a screensaver.
    if ((m.x <= 8 && m.dir < 0) || (m.x >= max && m.dir > 0) || Math.random() < dt * 0.04) { m.dir *= -1; m.el.classList.toggle("left", m.dir < 0); }
  }
  mascotRaf = requestAnimationFrame(mascotStep);
}
function mascotParty(chat) {
  const m = mascots.get(chat.id); if (!m) return;
  m.partyUntil = Date.now() + 1900; updateMascot(); setTimeout(updateMascot, 2000);
}
mascotReduce.addEventListener("change", updateMascot);
addEventListener("resize", () => { if (mascotOn()) { const max = mascotMax(); for (const m of mascots.values()) mascotPlace(m, max); } });
