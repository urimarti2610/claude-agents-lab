// ---------- no project open: the page to choose one ----------
// A card per project with what it has going on: its Jira and sprint, its tasks and what waits for you, and GitHub's
// notices. One click opens its page (camino.js) on its first tab. Classes start with .ln-
let lnQ = "";
const LN_FIND = 8; // from this many projects on, a box to find one

// The tickets of a project that are yours to look at, as "Mi tramo" counts them: managers, what is stuck.
function lnTickets(p) {
  const all = cmTickets(p).filter(cmIn);
  if (cmManager()) return { n: all.filter((t) => t.blocked || cmStuck(t)).length, key: ["landing.one_stuck", "landing.n_stuck"] };
  return { n: all.filter((t) => cmChat(t)?.status === "waiting" || (cmInMine(t) && (t.mine || (t.kind === "todo" && !t.assignee)))).length, key: ["landing.one_mine", "landing.n_mine"] };
}
function lnCard(p) {
  const name = p.name, jira = cmLinked().includes(name), d = cm.data.get(name), cs = state.chats.filter((c) => c.project === name);
  const waiting = cs.filter((c) => c.status === "waiting").length, working = cs.filter((c) => c.status === "working").length;
  const card = pjButton("ln:" + name, "ln-card" + (waiting ? " needs" : ""), [], () => lnOpen(name));
  card.style.setProperty("--td-hue", projectHue(name));
  const head = el("span", "ln-head"), title = el("span", "ln-name", name);
  head.append(pjIcon(name), title);
  if (jira) head.append(el("span", "ln-key", state.jiraLinks[name]));
  const rows = el("span", "ln-rows"), row = (icon, text, cls = "") => { const r = el("span", "ln-row " + cls); r.append(oct(icon), el("span", null, text)); rows.append(r); };
  // Jira: the sprint, and how many tickets want you.
  if (!jira) row("issue-opened", L("landing.no_jira"), "quiet");
  else if (!d) row("sync", L(cm.errors.get(name) ? "landing.jira_error" : "common.loading"), "quiet");
  else {
    if (d.sprint) row("clock", [d.sprint.name, esDaysLeft(d.sprint)].filter(Boolean).join(" · "));
    const t = lnTickets(name);
    row("issue-opened", t.n ? cmCount(t.key[0], t.key[1], t.n) : L("landing.nothing_mine"), t.n ? "strong" : "quiet");
  }
  // Its tasks: what waits, what works, how many.
  if (!cs.length) row("comment-discussion", L("landing.no_tasks"), "quiet");
  else row(waiting ? "alert-fill" : working ? "sync" : "comment-discussion",
    [waiting && cmCount("landing.one_waits", "landing.n_wait", waiting), working && cmCount("landing.one_works", "landing.n_work", working), L(cs.length === 1 ? "proyecto.one_task" : "proyecto.n_tasks", { n: cs.length })].filter(Boolean).join(" · "),
    waiting ? "attention" : working ? "working" : "");
  if (working && !waiting) rows.lastChild.firstChild.classList.add("spin");
  // GitHub, as the tasks' panels say it.
  const sig = signalItems(name);
  if (sig.length) { const r = el("span", "ln-signals"); r.append(...sig.map((x) => { const s = el("span", "ln-signal " + x.kind); s.append(oct(x.icon), el("span", null, x.text)); return s; })); rows.append(r); }
  const foot = el("span", "ln-foot");
  if (state.role !== "pm") foot.append(el("span", null, p.workspace ? L(p.repos.length === 1 ? "todos.one_repo" : "todos.n_repos", { n: p.repos.length }) : p.branch || ""));
  foot.append(el("span", null, p.lastCommit ? L("todos.last_commit_t", { t: ago(p.lastCommit * 1000) }) : L("todos.no_commits")));
  card.append(head, rows, foot);
  card.setAttribute("aria-label", [name, ...[...rows.children].map((r) => r.textContent)].join(". "));
  return card;
}
// Opens a project on its first tab: its stretch of the path, or its tasks when it has no Jira.
function lnOpen(name) { cm.tab = cmLinked().includes(name) ? "mio" : "tareas"; cm.stage = ""; cmPickTab(name); $("#pageCamino").scrollTop = 0; }

function lnDraw() {
  const box = $("#cmLanding"), all = state.projects.toSorted((a, b) => byName(a.name, b.name)), q = ghFold(lnQ.trim());
  const list = all.filter((p) => !q || ghFold(p.name).includes(q));
  const waiting = state.chats.filter((c) => c.status === "waiting"), where = new Set(waiting.map((c) => c.project)).size;
  const sub = !all.length ? "" : waiting.length ? L(waiting.length === 1 ? "landing.one_waits_in" : where === 1 ? "landing.n_wait_one" : "landing.n_wait_in", { n: waiting.length, p: where }) : L("landing.n_projects", { n: all.length });
  const cards = list.map(lnCard), sig = JSON.stringify([cards.map((c) => [c.dataset.k, c.className, c.getAttribute("aria-label")]), sub, lnQ, all.length > LN_FIND, state.archivedCount, LANG]);
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  const typing = document.activeElement?.id === "lnQ", focus = box.contains(document.activeElement) && document.activeElement.dataset.k;
  const top = el("div", "ln-top"), say = el("div"), h = el("h1", null, L("landing.title")); h.id = "lnTitle";
  say.append(h, el("p", null, sub || L("landing.empty_sub")));
  const acts = el("div", "ln-acts");
  if (all.length > LN_FIND) {
    const find = el("input", "input"); find.type = "search"; find.id = "lnQ"; find.value = lnQ; find.placeholder = L("landing.find"); find.setAttribute("aria-label", L("landing.find"));
    find.oninput = () => { lnQ = find.value; lnDraw(); };
    find.onkeydown = (e) => { if (e.key === "Enter") box.querySelector(".ln-card")?.click(); };
    acts.append(find);
  }
  if (state.archivedCount) { const b = tdButton("btn", L("left_panel.archived_n", { n: state.archivedCount })); b.prepend(oct("archive")); b.dataset.k = "arch"; b.onclick = () => openArchived(); acts.append(b); }
  const imp = tdButton("btn", L("todos.import")); imp.prepend(oct("terminal")); imp.dataset.k = "import"; imp.onclick = () => { openNew(); $("#dtImport").click(); };
  const add = tdButton("btn", L("landing.add")); add.prepend(oct("plus")); add.dataset.k = "add"; add.onclick = () => openSetup();
  acts.append(imp, add);
  top.append(say, acts);
  const grid = el("div", "ln-grid");
  if (!all.length) {
    const e = el("div", "td-empty"), go = tdButton("btn primary", L("todos.choose_folder")); go.onclick = () => openSetup();
    e.append(el("h2", null, L("todos.empty")), el("p", null, L("todos.empty_help")), go); grid.append(e);
  } else if (!list.length) grid.append(el("p", "cm-none", L("landing.none_found", { q: lnQ })));
  else grid.append(...cards);
  box.replaceChildren(top, grid);
  if (typing) { const f = $("#lnQ"); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
  else if (focus) box.querySelector(`[data-k="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
