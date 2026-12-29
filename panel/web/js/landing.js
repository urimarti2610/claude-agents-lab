// ---------- no project open: the page to choose one ----------
// A card per project with something going on: its tasks, its sprint and tickets, and GitHub's notices; the rest, in a list. One click opens its page (camino.js) on its first tab. Classes start with .ln-
let lnQ = "";
const LN_FIND = 8; // from this many projects on, a box to find one

// The tickets of a project that are yours to look at, as "Mi tramo" counts them: managers, what is stuck.
function lnTickets(p) {
  const all = cmTickets(p).filter(cmIn);
  if (cmManager()) return { n: all.filter((t) => t.blocked || cmStuck(t)).length, key: ["landing.one_stuck", "landing.n_stuck"] };
  return { n: all.filter((t) => cmChat(t)?.status === "waiting" || (cmInMine(t) && (t.mine || (t.kind === "todo" && !t.assignee)))).length, key: ["landing.one_mine", "landing.n_mine"] };
}
const LN_TASKS = 3; // tasks named on a card
// What GitHub says that is not going well, in one icon with how many; each one, when you point at it (and in its GitHub tab).
function lnAlerts(name) {
  const bad = signalItems(name).filter((x) => x.kind !== "ok"); if (!bad.length) return null;
  const s = el("span", "ln-alerts" + (bad.some((x) => x.kind === "bad") ? " bad" : "")), text = bad.map((x) => x.text).join(" · ");
  s.append(oct("alert"), document.createTextNode(String(bad.length))); s.title = text; s.dataset.say = text; return s;
}
// Where its code is and its last commit: said when you point at it.
const lnWhere = (p) => [state.role !== "pm" && (p.workspace ? L(p.repos.length === 1 ? "todos.one_repo" : "todos.n_repos", { n: p.repos.length }) : p.branch),
  p.lastCommit ? L("todos.last_commit_t", { t: ago(p.lastCommit * 1000) }) : L("todos.no_commits")].filter(Boolean).join(" · ");
// Its team (Equipo), in one row: how it is, how far its sprint is and what waits for you. A button of its own, beside the card's.
const LN_TEAM = { off: ["pause", "crew.st_off"], waiting: ["hourglass", "crew.st_waiting"], working: ["sync", "crew.st_working"], starting: ["sync", "crew.st_starting"], ended: ["check-circle-fill", "landing.team_ended"] };
function lnTeam(name, t) {
  const [icon, label] = LN_TEAM[t.state], text = el("span", "ln-team-txt"), more = el("small"), said = [L(label)];
  const part = (x, cls) => { if (more.firstChild) more.append(" · "); more.append(el("span", cls, x)); said.push(x); };
  if (t.sprint) part(L("crew.done_so_far", { d: t.sprint.done, t: t.sprint.total }));
  if (t.pending) part(cmCount("landing.one_pending", "landing.n_pending", t.pending), "ln-pend");
  text.append(el("b", null, `${L("crew.tab")} · ${L(label)}`)); if (more.firstChild) text.append(more);
  const b = pjButton("lt:" + name, "ln-team", [oct(icon, `cr-st ${t.state === "ended" ? "working" : t.state}`), text, oct("chevron-right")], () => { goCamino({ project: name, tab: "equipo" }); $("#pageCamino").scrollTop = 0; });
  b.setAttribute("aria-label", [L("landing.team_of", { p: name }), ...said].join(". ")); return b;
}
// Something going on: a task, a ticket that needs you, or its team at work or waiting for you.
const lnActive = (p) => state.chats.some((c) => c.project === p.name) || (cmLinked().includes(p.name) && cm.data.has(p.name) && lnTickets(p.name).n > 0) || [state.crews?.[p.name]].some((t) => t && (t.pending > 0 || !["off", "ended"].includes(t.state)));
function lnCard(p) {
  const name = p.name, jira = cmLinked().includes(name), d = cm.data.get(name), cs = tdTasks(name), alerts = lnAlerts(name), team = state.crews?.[name];
  // Two places to go, so two buttons side by side: the project, and its team.
  const card = el("div", "ln-card" + (cs.some((c) => c.status === "waiting") ? " needs" : "")), open = pjButton("ln:" + name, "ln-open", [], () => lnOpen(name));
  card.style.setProperty("--td-hue", projectHue(name)); open.title = lnWhere(p);
  const head = el("span", "ln-head"); head.append(pjIcon(name), el("span", "ln-name", name));
  if (alerts) head.append(alerts);
  if (jira) head.append(el("span", "ln-key", state.jiraLinks[name]));
  // Its tasks, the ones that need you first.
  const tasks = el("span", "ln-tasks"), said = [];
  for (const c of cs.slice(0, LN_TASKS)) {
    const t = el("span", "ln-task" + (c.status === "waiting" ? " needs" : "")), title = (jiraKeyOf(c) && (c.title || "").replace(JIRA_IN_TITLE, "")) || c.title || L("left_panel.untitled");
    t.append(statusIcon(c), el("span", null, title)); tasks.append(t); said.push(`${title} (${statusText(c)})`);
  }
  if (cs.length > LN_TASKS) { const t = L("landing.n_more_tasks", { n: cs.length - LN_TASKS }); tasks.append(el("span", "ln-task more", t)); said.push(t); }
  // Jira, below, and the PRs ready to merge.
  const rows = el("span", "ln-rows"), row = (icon, text, cls = "") => { const r = el("span", "ln-row " + cls); r.append(oct(icon), el("span", null, text)); rows.append(r); said.push(text); };
  if (jira && !d) row("sync", L(cm.errors.get(name) ? "landing.jira_error" : "common.loading"), "quiet");
  else if (jira) {
    if (d.sprint) row("clock", [d.sprint.name, esDaysLeft(d.sprint)].filter(Boolean).join(" · "));
    const t = lnTickets(name);
    if (t.n) row("issue-opened", cmCount(t.key[0], t.key[1], t.n), "strong");
  }
  for (const x of signalItems(name)) if (x.kind === "ok") row(x.icon, x.text);
  open.append(head, ...(tasks.childNodes.length ? [tasks] : []), ...(rows.childNodes.length ? [rows] : []));
  open.setAttribute("aria-label", [name, alerts?.dataset.say, ...said].filter(Boolean).join(". "));
  card.append(open, ...(team ? [lnTeam(name, team)] : []));
  return card;
}
// A project with nothing going on: its name, and GitHub's icon when something is wrong.
function lnMini(p) {
  const alerts = lnAlerts(p.name), b = pjButton("ln:" + p.name, "ln-mini", [pjIcon(p.name), el("span", "ln-name", p.name), ...(alerts ? [alerts] : [])], () => lnOpen(p.name));
  b.title = lnWhere(p); b.setAttribute("aria-label", [p.name, alerts?.dataset.say].filter(Boolean).join(". ")); return b;
}
// What waits for you, in every project: straight to it.
function lnWaiting() {
  const cs = state.chats.filter((c) => c.status === "waiting").sort((a, b) => b.updated - a.updated);
  if (!cs.length) return null;
  const box = el("section", "ln-wait"), h = el("h2", null, L("landing.waiting_title")); h.id = "lnWaitH"; box.setAttribute("aria-labelledby", h.id);
  const list = el("div", "ln-wait-list");
  for (const c of cs) {
    const b = tdButton("ln-wait-row"), txt = el("span", "ln-wait-txt"), title = (jiraKeyOf(c) && (c.title || "").replace(JIRA_IN_TITLE, "")) || c.title || L("left_panel.untitled");
    const ask = c.pending?.questions?.[0]?.question || (c.pending?.title ? L("todos.asks_permission_x", { x: noEmoji(c.pending.title) }) : statusText(c));
    txt.append(el("b", null, title), el("span", null, ask));
    b.dataset.k = "w:" + c.id; b.style.setProperty("--td-hue", projectHue(c.project));
    b.append(pjIcon(c.project), el("span", "ln-wait-p", c.project), txt, oct("chevron-right"));
    b.onclick = () => goPage("proyecto", { chat: c.id });
    list.append(b);
  }
  box.append(h, list);
  return box;
}
// Opens a project where it was left, or on its first tab: its stretch of the path, or its tasks when it has no Jira.
function lnOpen(name) { goProject(name); $("#pageCamino").scrollTop = 0; }

function lnDraw() {
  const box = $("#cmLanding"), all = state.projects.toSorted((a, b) => byName(a.name, b.name)), q = ghFold(lnQ.trim());
  const list = all.filter((p) => !q || ghFold(p.name).includes(q));
  const waiting = state.chats.filter((c) => c.status === "waiting"), where = new Set(waiting.map((c) => c.project)).size;
  const sub = !all.length ? "" : waiting.length ? L(waiting.length === 1 ? "landing.one_waits_in" : where === 1 ? "landing.n_wait_one" : "landing.n_wait_in", { n: waiting.length, p: where }) : L("landing.n_projects", { n: all.length });
  // Offices: the rooms draw themselves, each on its own (landing-offices.js); here, only that they are there and who has none.
  const teams = all.some((p) => state.crews?.[p.name]), offices = teams && loView === "offices", rooms = offices ? loDraw(list) : null;
  const cards = offices ? [] : list.filter(lnActive).map(lnCard), minis = offices ? list.filter((p) => !state.crews[p.name]).map(loNone) : list.filter((p) => !lnActive(p)).map(lnMini), wait = lnWaiting(), sec = lnSecurity(), sig = JSON.stringify([[...cards.flatMap((c) => [c, ...c.children]), ...minis].map((c) => [c.dataset.k, c.className, c.title, c.getAttribute("aria-label")]), wait?.textContent, sec?.dataset.sig, sub, lnQ, all.length > LN_FIND, state.archivedCount, LANG, teams, offices, !!rooms?.firstChild]);
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  const typing = document.activeElement?.id === "lnQ", focus = box.contains(document.activeElement) && document.activeElement.dataset.k;
  const top = el("div", "ln-top"), say = el("div"), h = el("h1", null, L(offices ? "landing.offices" : "landing.title")); h.id = "lnTitle";
  say.append(h, el("p", null, sub || L("landing.empty_sub")));
  const acts = el("div", "ln-acts");
  if (teams) acts.append(loSwitch());
  if (all.length > LN_FIND) {
    const find = el("input", "input"); find.type = "search"; find.id = "lnQ"; find.value = lnQ; find.placeholder = L("landing.find"); find.setAttribute("aria-label", L("landing.find"));
    find.oninput = () => { lnQ = find.value; lnDraw(); };
    find.onkeydown = (e) => { if (e.key === "Enter") box.querySelector(".ln-open, .lo-name, .ln-mini")?.click(); };
    acts.append(find);
  }
  const add = tdButton("btn", L("landing.add")); add.prepend(oct("plus")); add.dataset.k = "add"; add.onclick = () => openSetup();
  // The rest, in a menu; open, it stays so when the page is drawn again.
  const more = el("details", "menu"), sum = el("summary", "btn"), pop = el("div", "pop"), item = (k, icon, text, fn) => { const b = tdButton("", text); b.prepend(oct(icon)); b.dataset.k = k; b.onclick = fn; pop.append(b); };
  sum.append(oct("kebab-horizontal")); sum.title = L("main.more_actions"); sum.setAttribute("aria-label", sum.title); sum.dataset.k = "more";
  if (state.archivedCount) item("arch", "archive", L("left_panel.archived_n", { n: state.archivedCount }), () => openArchived());
  item("import", "terminal", L("todos.import"), () => { openNew(); $("#dtImport").click(); });
  more.append(sum, pop); more.open = !!box.querySelector(".ln-acts .menu")?.open; autoMenu(more);
  acts.append(add, more);
  top.append(say, acts);
  const grid = rooms?.firstChild ? rooms : el("div", "ln-grid");
  if (!all.length) {
    const e = el("div", "td-empty"), go = tdButton("btn primary", L("todos.choose_folder")); go.onclick = () => openSetup();
    e.append(el("h2", null, L("todos.empty")), el("p", null, L("todos.empty_help")), go); grid.append(e);
  } else if (!list.length) grid.append(el("p", "cm-none", L("landing.none_found", { q: lnQ })));
  else if (grid !== rooms) grid.append(...cards);
  let rest = null;
  if (minis.length) { rest = el("section", "ln-more"); const l = el("div", "ln-list"); l.append(...minis); if (cards.length || offices) rest.append(el("h2", null, L(offices ? "landing.no_team" : "landing.others"))); rest.append(l); }
  box.replaceChildren(...[top, wait, sec, grid.childNodes.length && grid, rest].filter(Boolean));
  if (typing) { const f = $("#lnQ"); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
  else if (focus) box.querySelector(`[data-k="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
