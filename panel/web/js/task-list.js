// ---------- task list ----------
// Tasks on their way, shown until the server has them: "Creando…" (Jira), then "Preparando workspace… N%" (its copy).
// token -> { project, title, key, pct }; pct comes from the server's "prepare" events.
const pendingTasks = new Map();
function pendingSet(token, v) {
  if (v) pendingTasks.set(token, { ...pendingTasks.get(token), ...v }); else pendingTasks.delete(token);
  renderSide();
}
function pendingRow(t) {
  const row = el("div", "task pending"); row.setAttribute("role", "status"); row.setAttribute("aria-busy", "true");
  const what = el("div", "what");
  if (t.key) what.append(jiraTag(t.key));
  what.append(document.createTextNode(t.title));
  const bar = el("div", "pbar" + (t.pct == null ? " wait" : "")), fill = el("i"); fill.style.width = (t.pct || 0) + "%"; bar.append(fill);
  const mid = el("div"); mid.append(what, el("div", "meta", t.pct == null ? L("left_panel.creating") : L("left_panel.preparing_workspace_n", { n: t.pct })), bar);
  row.append(oct("sync", "spin"), mid);
  return row;
}
const FILTERS = [["all", L("left_panel.all"), null], ["waiting", L("left_panel.waiting"), "waiting"], ["working", L("common.progress"), "working"], ["idle", L("left_panel.ready"), "idle"]];
const openFolders = new Set(JSON.parse(localStorage.getItem("panelOpenFolders") || "[]"));
function renderSide() {
  updateMascot();
  const counts = { all: state.chats.length, waiting: 0, working: 0, idle: 0 };
  for (const c of state.chats) counts[c.status]++;
  const fbox = $("#filters"); fbox.replaceChildren();
  for (const [k, label, st] of FILTERS) {
    const b = el("button"); b.type = "button"; b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(filter === k));
    b.append(document.createTextNode(label), el("span", "counter num", String(counts[k])));
    b.onclick = () => { filter = k; localStorage.setItem("panelFilter", k); renderSide(); };
    fbox.append(b);
  }
  const order = { waiting: 0, working: 1, idle: 2 };
  const list = state.chats.filter((c) => filter === "all" || c.status === filter).sort((a, b) => (a.title || "").localeCompare(b.title || "", LANG, { sensitivity: "base", numeric: true }) || a.created - b.created);
  const box = $("#tasks"); box.replaceChildren();
  if (!list.length) {
    const b = el("div", "blank"); b.append(oct(filter === "waiting" ? "check-circle" : "comment-discussion"));
    b.append(el("h2", null, L(filter === "waiting" ? "left_panel.nobody_waiting" : filter === "all" ? "left_panel.no_tasks_yet" : "left_panel.nothing_here")));
    b.append(el("p", null, L(filter === "all" ? "left_panel.click_new_task_open_claude" : "left_panel.switch_tabs_see_rest")));
    box.append(b);
  }
  // Group by project: the group with someone waiting first, then the most recently active.
  const groups = new Map();
  for (const c of list) { if (!groups.has(c.project)) groups.set(c.project, []); groups.get(c.project).push(c); }
  for (const t of pendingTasks.values()) if (!groups.has(t.project)) groups.set(t.project, []);
  // A folder that had tasks stays in the list after archiving them all, until closed by hand.
  const known = new Set(state.projects.map((p) => p.name));
  let changed = false;
  for (const c of state.chats) if (!openFolders.has(c.project)) { openFolders.add(c.project); changed = true; }
  for (const p of [...openFolders]) if (!known.has(p)) { openFolders.delete(p); changed = true; }
  if (changed) localStorage.setItem("panelOpenFolders", JSON.stringify([...openFolders]));
  if (filter === "all") for (const p of openFolders) if (!groups.has(p)) groups.set(p, []);
  if (groups.size && box.firstChild?.classList?.contains("blank")) box.replaceChildren();
  // Fixed order, never by activity: projects and tasks alphabetically.
  const sorted = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], LANG, { sensitivity: "base", numeric: true }));
  for (const [project, cs] of sorted) {
    const g = el("div", "pgroup");
    const head = el("div", "phead" + (cs.some((c) => attention.has(c.id)) ? " notify" : ""));
    const isFolded = folded.has(project);
    const fold = el("button", "fold"); fold.type = "button"; fold.setAttribute("aria-expanded", String(!isFolded));
    const ic = el("span", "identicon"); identicon(ic, project);
    fold.append(oct(isFolded ? "chevron-right" : "chevron-down"), ic, el("span", "name", project), el("span", "counter num", String(cs.length)));
    fold.onclick = () => { isFolded ? folded.delete(project) : folded.add(project); localStorage.setItem("panelFolded", JSON.stringify([...folded])); renderSide(); };
    const add = el("button", "btn sm add"); add.type = "button"; add.title = prefs.plus === "dialog" ? L("left_panel.new_task_p", { p: project }) : L("left_panel.new_task_p_right_away", { p: project }); add.setAttribute("aria-label", add.title);
    add.append(oct("plus"));
    add.onclick = () => prefs.plus === "dialog" ? openNew(project) : quickNew(project, add);
    if (!cs.length && !state.chats.some((c) => c.project === project)) {
      const x = el("button", "btn sm"); x.type = "button"; x.title = L("left_panel.close_p_folder_comes_back", { p: project }); x.setAttribute("aria-label", x.title);
      x.append(oct("x")); x.onclick = () => closeFolder(project);
      head.append(fold, add, x);
    } else head.append(fold, add);
    g.append(head);
    const coming = [...pendingTasks.values()].filter((t) => t.project === project);
    if (!isFolded) g.append(...coming.map(pendingRow));
    if (!isFolded && !cs.length && !coming.length) {
      const e = el("button", "task pempty" + (projView === project ? " active" : "")); e.type = "button";
      e.title = L("left_panel.empty_task_type_start_prs");
      e.append(oct("circle"), el("div", "what", L("common.new_task")));
      e.onclick = () => openProject(project);
      g.append(e);
    }
    if (!isFolded) for (const c of cs) {
      const row = el("button", "task" + (current?.id === c.id ? " active" : "") + (attention.has(c.id) ? " notify" : "")); row.type = "button"; row.title = statusText(c);
      if (current?.id === c.id) row.setAttribute("aria-current", "true");
      const mid = el("div");
      const meta = el("div", "meta"); meta.append(document.createTextNode(statusText(c) + " · "), timeEl(c.updated));
      if (reposOf(c).length) meta.append(el("span", "mono", reposOf(c).join(" + ")));
      if (c.worktree) meta.append(el("span", "wt", c.worktree.branch));
      if (c.context) meta.append(el("span", "mono", `ctx ${c.context.pct}%`));
      const qt = qualityTally(c.quality);
      if (qt.fail) meta.append(el("span", "qbad", L(qt.fail === 1 ? "left_panel.quality_1_failing" : "left_panel.quality_n_failing", { n: qt.fail })));
      else if (qt.todo && c.status === "idle") meta.append(el("span", "qtodo", L("left_panel.quality_n_confirm", { n: qt.todo })));
      const what = el("div", "what"), jk = jiraKeyOf(c);
      if (jk) { what.append(jiraTag(jk)); row.title += " · Jira " + jk; }
      what.append(document.createTextNode(jk ? (c.title || "").replace(JIRA_IN_TITLE, "") || jk : c.title || L("left_panel.untitled")));
      mid.append(what, meta);
      row.append(statusIcon(c), mid);
      row.onclick = () => openChat(c.id);
      const arch = el("button", "iconbtn sm arch"); arch.type = "button";
      arch.title = L("common.archive"); arch.setAttribute("aria-label", L("left_panel.archive_x", { x: c.title || L("common.task") })); arch.append(oct("archive"));
      arch.onclick = (ev) => { ev.stopPropagation(); archiveChat(c.id); };
      const wrap = el("div", "taskrow"); wrap.append(row, arch);
      g.append(wrap);
      const busy = Object.values(c.agents || {}).filter((a) => a.status === "running");
      if (busy.length) {
        const sl = el("div", "salist");
        for (const a of busy) { const b = agentLine(a); b.onclick = () => showAgent(c.id, a.id); sl.append(b); }
        g.append(sl);
      }
    }
    box.append(g);
  }
  const foot = $("#sideFoot"); foot.replaceChildren(); foot.hidden = !state.archivedCount;
  if (state.archivedCount) {
    const a = el("button", "linkbtn archlink"); a.type = "button"; a.append(oct("archive"), document.createTextNode(L("left_panel.archived_n", { n: state.archivedCount })));
    a.onclick = openArchived; foot.append(a);
  }
  renderPages();
  document.title = (counts.waiting ? `(${counts.waiting}) ` : "") + "Claude · Panel";
}

