// ---------- a project open: the strip with all of them, its head, and "next waiting for me" ----------
// Both are drawn again with every live change, so they only touch the page when what they show is different: the focus,
// and how far you had scrolled, stay where they were.
const byName = (a, b) => a.localeCompare(b, LANG, { sensitivity: "base", numeric: true });
// A project's tasks, always in the same order as the classic list: by name, never by activity.
const taskOrder = (a, b) => byName(a.title || "", b.title || "") || a.created - b.created;
const tasksOf = (project) => state.chats.filter((c) => c.project === project).sort(taskOrder);
const stripProjects = () => state.projects.map((p) => p.name).sort(byName);
// The tabs closed in this browser: only for projects with no tasks. Opening the project, or a task in it, brings its tab back.
const closedTabs = new Set(JSON.parse(localStorage.getItem("panelClosedTabs") || "[]"));
const saveClosedTabs = () => localStorage.setItem("panelClosedTabs", JSON.stringify([...closedTabs]));
// The projects with a tab, as pjProject() wants them. `open` is the one on screen.
function tabProjects(open) {
  const list = stripProjects().map((name) => ({ name, on: open === name, ...projectStatus(name) })), was = closedTabs.size;
  for (const p of list) if (p.on || !p.empty) closedTabs.delete(p.name);
  if (closedTabs.size !== was) saveClosedTabs();
  return list.filter((p) => !closedTabs.has(p.name));
}
function closeTab(name) {
  if (!projectStatus(name).empty) return; // a task started meanwhile
  pjForget(name);
  const here = pageNow.name === "proyecto" && pageNow.project === name, strip = pageNow.name === "camino" ? "#cmStrip" : "#strip";
  closedTabs.add(name); saveClosedTabs();
  if (cm.project === name) { if (pageNow.name === "camino") cmPickTab(""); else cmPick(""); }
  if (here) return void goPage("camino");
  renderPages();
  $(strip).querySelector("button")?.focus({ preventScroll: true }); // the button that had it is gone
}
// What the number keys reach: the open project's tabs, or every task from the other pages.
const pageTasks = () => (pageNow.name === "proyecto" ? tasksOf(pageNow.project) : stripProjects().flatMap(tasksOf));
function stepPageTask(d) {
  const all = stripProjects().flatMap(tasksOf);
  if (!all.length) return;
  const i = all.findIndex((c) => c.id === current?.id);
  const from = i >= 0 ? i : all.findIndex((c) => c.project === pageNow.project) - (d > 0 ? 1 : 0);
  openChat(all[(Math.max(from, -1) + d + all.length) % all.length].id);
}
// The task that has been waiting for you the longest, other than the one you are looking at.
const nextWaiting = () => state.chats.filter((c) => c.status === "waiting" && c.id !== current?.id).sort((a, b) => a.updated - b.updated)[0] || null;
function openNextWaiting() { const c = nextWaiting(); if (c) openChat(c.id); else toast(L("proyecto.nobody_waiting"), 2500, "info"); }

// Draws `make()` into the box when `sig` changed, keeping the focus (by data-k) and the scroll of the row inside (.pj-scroll).
// When the one selected is new, it is brought into view.
function pjDraw(box, sig, make) {
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  const row = box.querySelector(".pj-scroll"), left = row?.scrollLeft || 0, was = row?.querySelector("[aria-current]")?.dataset.k;
  const focus = box.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  box.replaceChildren(...make());
  const now = box.querySelector(".pj-scroll"), on = now?.querySelector("[aria-current]");
  if (now) now.scrollLeft = left;
  if (on && on.dataset.k !== was) { const at = on.closest(".pj-tabwrap") || on; now.scrollLeft = at.offsetLeft - now.offsetLeft - (now.clientWidth - at.offsetWidth) / 2; }
  if (focus) box.querySelector(`[data-k="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
function pjButton(k, cls, label, fn, on) {
  const b = el("button", cls); b.type = "button"; b.dataset.k = k;
  if (on) b.setAttribute("aria-current", "page");
  b.append(...label); b.onclick = fn;
  return b;
}
function pjIcon(project) { const i = el("span", "identicon"); identicon(i, project); i.setAttribute("aria-hidden", "true"); return i; }

function projectStatus(project) {
  const cs = state.chats.filter((c) => c.project === project), waiting = cs.filter((c) => c.status === "waiting").length;
  const st = waiting ? "waiting" : cs.some((c) => c.status === "working") ? "working" : cs.some((c) => c.turns) ? "idle" : "none";
  const key = { waiting: waiting === 1 ? "proyecto.status_waiting_one" : "proyecto.status_waiting", working: "proyecto.status_working", idle: "proyecto.status_ready", none: "proyecto.status_none" }[st];
  const n = cs.length, text = L(key, { p: project, n: waiting }) + (n ? " · " + L(n === 1 ? "proyecto.one_task" : "proyecto.n_tasks", { n }) : "");
  return { st, n, empty: !n && ![...pendingTasks.values()].some((t) => t.project === project), text, fresh: cs.some((c) => attention.has(c.id)) };
}
function renderStrip(box) {
  const list = tabProjects(pageNow.project);
  const others = state.chats.filter((c) => c.status === "waiting" && c.id !== current?.id).length;
  const hint = (keys.nextWaiting || []).map(showCombo).join(" · ");
  const where = L("proyecto.back_to", { p: pageNow.project || "" });
  pjDraw(box, JSON.stringify([list, others, hint, state.role, where]), () => {
    // Back to the view the task was opened from, always in sight: the projects scroll beside it.
    const row = el("div", "pj-scroll"), back = pjButton("back", "btn pj-back", [oct("arrow-left"), el("span", "lbl", L("proyecto.back"))], goBack);
    back.title = where; back.setAttribute("aria-label", where);
    for (const p of list) row.append(pjProject(p, () => { if (!p.on) openFromStrip(p.name); }));
    if (!others) return [back, row];
    const next = pjButton("next", "btn pj-next", [oct("alert-fill", "st-waiting"), el("span", "lbl", L("proyecto.next_waiting")), el("span", "counter num", String(others))], openNextWaiting);
    next.title = L("proyecto.next_waiting_help") + (hint ? ` (${hint})` : "");
    next.setAttribute("aria-label", `${L("proyecto.next_waiting")}: ${others}`);
    return [back, row, next];
  });
}
// Back from a task to the page of its project, on the tab it had (the ticket, its list, its tasks…). The task is closed:
// opening the project again no longer brings it back.
function goBack() {
  const p = pageNow.project;
  if (!p) return goPage("camino");
  pjRemember(p, { chat: "" }); goProject(p);
}
// A project's tab: its icon, its name, how its tasks are and how many; with none, a button to close it instead.
// `p` is projectStatus(name) with { name, on }.
function pjProject(p, fn) {
  const b = pjButton("p:" + p.name, "pj-one" + (p.fresh ? " fresh" : ""), [pjIcon(p.name), el("span", "pj-name", p.name)], fn, p.on);
  if (p.st !== "none") b.append(oct(STATUS_ICON[p.st], "st-" + p.st + (p.st === "working" ? " spin" : "")));
  if (p.n) b.append(el("span", "counter num", String(p.n)));
  b.title = p.text; b.setAttribute("aria-label", p.text);
  if (!p.empty) return b;
  const tab = el("span", "pj-closable"), x = pjButton("x:" + p.name, "iconbtn sm pj-x", [oct("x")], () => closeTab(p.name));
  x.title = L("proyecto.close_tab_help"); x.setAttribute("aria-label", L("proyecto.close_tab", { p: p.name }));
  tab.append(b, x);
  return tab;
}
// Each project keeps its own page while this window is open: its tab on the path (and the ticket open there) or the task open
// in it. Going to another project and back brings it again; closing it (the task's "Volver", the ticket's, the project's tab) forgets it.
const pjViews = JSON.parse(sessionStorage.getItem("panelPjViews") || "{}"); // project -> { tab, ticket, chat ("new": its empty task) }
const pjSaveViews = () => sessionStorage.setItem("panelPjViews", JSON.stringify(pjViews));
function pjRemember(project, v) {
  const now = { ...pjViews[project], ...v };
  for (const k of Object.keys(now)) if (!now[k]) delete now[k];
  if (JSON.stringify(now) === JSON.stringify(pjViews[project] || {})) return;
  pjViews[project] = now; pjSaveViews();
}
function pjForget(project) { if (project in pjViews) { delete pjViews[project]; pjSaveViews(); } }
// Opens a project where it was left: its task, else its tab on the path (with its ticket), else the tab each project starts on.
function goProject(project) {
  const v = pjViews[project] || {};
  if (v.chat === "new") return goPage("proyecto", { project });
  if (v.chat && state.chats.some((c) => c.id === v.chat)) return goPage("proyecto", { chat: v.chat });
  if (v.chat) pjRemember(project, { chat: "" }); // archived or gone meanwhile
  const open = v.ticket ? { project, key: v.ticket } : null;
  if (ticketNow && !cmHas(ticketNow, open)) closeTicket();
  cmPick(project);
  cm.tab = v.tab || (cmLinked().includes(project) ? "mio" : "tareas");
  cm.open = open; cmKeep();
  if (pageNow.name !== "camino") goPage("camino"); else renderCamino();
}
// One click on a project opens the task that needs you there, else the one you had open last, else its empty task.
const lastOpen = JSON.parse(sessionStorage.getItem("panelLastOpen") || "{}"); // project -> task id
function openFromStrip(project) {
  if (pjViews[project]) return goProject(project); // where it was left
  const cs = tasksOf(project), c = cs.filter((x) => x.status === "waiting").sort((a, b) => a.updated - b.updated)[0] || cs.find((x) => x.id === lastOpen[project]) || cs.toSorted((a, b) => b.updated - a.updated)[0];
  if (c) openChat(c.id); else openProject(project);
}

function renderProjectHead(box) {
  const project = pageNow.project, open = current && !current.pseudo ? current : null;
  if (open && !open.archived && lastOpen[project] !== open.id) { lastOpen[project] = open.id; sessionStorage.setItem("panelLastOpen", JSON.stringify(lastOpen)); }
  if (project) pjRemember(project, { chat: open ? open.id : "new" });
  // An archived task open keeps its place among the others: at the end it jumped there for a moment when you archived it.
  const list = open?.archived ? [...tasksOf(project).filter((c) => c.id !== open.id), open].sort(taskOrder) : tasksOf(project);
  const tabs = list.map((c) => c.archived
    ? { id: c.id, key: jiraKeyOf(c), title: (c.title || "").replace(JIRA_IN_TITLE, "") || L("left_panel.untitled"), icon: oct("archive"), text: L("common.archived"), on: true }
    : { id: c.id, key: jiraKeyOf(c), full: c.title || "", title: (c.title || "").replace(JIRA_IN_TITLE, "") || c.title || L("left_panel.untitled"), icon: statusIcon(c), text: statusText(c), on: open?.id === c.id, fresh: attention.has(c.id), arch: c.status === "idle" });
  const coming = [...pendingTasks.values()].filter((t) => t.project === project);
  const sig = JSON.stringify([project, tabs.map(({ icon, ...t }) => [t, icon.getAttribute("class"), icon.innerHTML.length]), coming, !open]);
  if (!open) $("#pjEmpty").replaceChildren(el("h2", null, L("proyecto.new_in", { p: project })), el("p", null, L("proyecto.new_help")));
  if (box.querySelector(".pj-rename")) return; // a name being written: drawn again when it is done
  pjDraw(box, sig, () => {
    const h = el("h1", null, project); // only for who can't see the strip: it is marked there
    const row = el("nav", "pj-scroll pj-tabs"); row.setAttribute("aria-label", L("proyecto.tasks_of", { p: project }));
    for (const t of tabs) {
      const b = pjButton("t:" + t.id, "pj-tab pj-task" + (t.fresh ? " fresh" : ""), [t.icon, el("span", "pj-name", t.title)], () => { if (!t.on) openChat(t.id); }, t.on);
      b.title = [t.full || t.title, t.text].filter(Boolean).join(" · ") + (t.on && !open?.archived ? "\n" + L("proyecto.rename_hint") : "");
      if (t.on && !open?.archived) { b.ondblclick = renameTask; b.onkeydown = (e) => { if (e.key === "F2") { e.preventDefault(); renameTask(); } }; }
      if (!t.arch) { row.append(b); continue; }
      // Archived from its own tab, as a browser's is closed. One Claude works in, or waits for you in, can't be.
      const wrap = el("span", "pj-tabwrap"), a = pjButton("a:" + t.id, "iconbtn sm pj-arch", [oct("archive")], async () => { a.disabled = true; await archiveChat(t.id); a.disabled = false; });
      a.title = L("common.archive"); a.setAttribute("aria-label", L("left_panel.archive_x", { x: t.title }));
      wrap.append(b, a); row.append(wrap);
    }
    for (const t of coming) { const s = el("span", "pj-tab pj-task coming"); s.setAttribute("role", "status"); s.append(oct("sync", "spin"), el("span", "pj-name", t.title)); row.append(s); }
    row.append(pjButton("new", "pj-tab", [oct("plus"), el("span", null, L("common.new_task_2"))], () => { if (open) openProject(project); else $("#text").focus(); }, !open));
    return [h, row];
  });
}

// Its name is changed in its own tab (double click, F2 or the "···" menu): Enter or leaving saves it, Esc doesn't.
function renameTask() {
  const c = current, tab = $("#projHead").querySelector('.pj-tabs button[aria-current]');
  if (!c || c.pseudo || c.archived) return;
  if (!tab) { $("#title").focus(); $("#title").select(); return; } // the classic page has it in its head
  const t = el("input", "input pj-rename"); t.value = c.title || ""; t.maxLength = 200; t.setAttribute("aria-label", L("main.rename")); t.style.width = Math.min(Math.max(tab.offsetWidth + 60, 260), 520) + "px";
  let done = false;
  const end = async (save, back) => {
    if (done) return; done = true;
    const title = t.value.trim(); t.remove(); $("#projHead").dataset.sig = "";
    if (save && title && title !== c.title) {
      const was = c.title, set = (v) => { c.title = v; const x = state.chats.find((y) => y.id === c.id); if (x) x.title = v; };
      set(title);
      api(`/api/chats/${c.id}/rename`, { title }).catch((e) => { set(was); renderPages(); toast(e.message, "error"); });
    }
    renderHeader(); renderPages();
    if (back) $("#projHead").querySelector("button[aria-current]")?.focus();
  };
  t.onkeydown = (e) => { e.stopPropagation(); if (e.isComposing) return; if (e.key === "Enter") { e.preventDefault(); end(true, true); } else if (e.key === "Escape") { e.preventDefault(); end(false, true); } };
  t.onblur = () => end(true);
  tab.replaceWith(t); t.focus(); t.select(); t.scrollIntoView({ block: "nearest", inline: "nearest" });
}
$("#renameBtn").onclick = () => { $("#moreMenu").open = false; renameTask(); };

// How much room the task has (the right panel or the console may take the rest): the head shows less text with less. In the
// classic page the name stays on one line.
function fitTitle() {
  const m = $("#main"), room = m.clientWidth - parseFloat(getComputedStyle(m).paddingRight);
  m.classList.toggle("narrow", room <= 760); m.classList.toggle("mid", room <= 1240);
  m.style.setProperty("--acts-w", m.querySelector(".pagehead .actions").offsetWidth + "px"); // the tabs end where the buttons start
}
{ const fit = new ResizeObserver(() => fitTitle()); fit.observe($("#main")); fit.observe($("#main .pagehead .actions")); }
