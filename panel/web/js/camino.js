// ---------- the ticket's path, the page a team starts on (package F) ----------
// Its steps, their order and each role's stretch come from GET /api/camino (server/camino.mjs), which reads the team's document:
// no status is named here. One answer per project with Jira; projects that share the same steps share one path.
const cm = {
  data: new Map(), errors: new Map(), busy: false, at: 0, seq: 0, // project -> /api/camino's answer; when they were read
  tab: "mio", project: sessionStorage.getItem("cmProject") || "", stage: "", q: "", more: new Set(),
  open: JSON.parse(sessionStorage.getItem("cmOpen") || "null"), // { project, key } of the ticket on screen
  role: "", how: "", howData: new Map(), howKey: "", howFresh: false, // the project whose status the Proyecto tab shows
  gh: sessionStorage.getItem("cmGh") || "", ghKey: "", was: "", landed: false, // the project the GitHub tab shows, and the tab shown last
};
const CM_TABS = ["mio", "todo", "proyecto", "github", "normas", "tareas"], CM_STUCK = 3, CM_ROWS = 8, CM_FRESH = 120_000;
const CM_FLOW = { none: "camino.flow_none", missing: "camino.flow_missing", other: "camino.flow_other" };
const cmFold = JSON.parse(localStorage.getItem("panelCmFold") || "{}"); // group -> open, once you fold or unfold it
const cmManager = () => !["dev", "qa", "pm"].includes(state.role); // sees the whole path
const cmLinked = () => (jiraStatus.configured ? stripProjects().filter((p) => state.jiraLinks?.[p]) : []);
const cmShown = () => cmLinked().filter((p) => !cm.project || p === cm.project);
const cmHas = (t, o) => !!o && t.project === o.project && t.key === o.key;
const cmCount = (one, many, n, more) => L(n === 1 ? one : many, { n, ...more });

// ---- reading it ----
async function refreshCamino(fresh) {
  const list = cmLinked(), seq = ++cm.seq;
  cm.at = Date.now();
  if (!list.length) { cm.busy = false; return renderCamino(); }
  setBusy($("#cmRefresh"), $("#pageCamino"), cm.busy = true);
  let first = fresh;
  // `fresh` empties the server's copy of Jira, so only the first one asks for it.
  const read = async (p) => {
    const q = `?project=${encodeURIComponent(p)}${first ? "&fresh=1" : ""}`; first = false;
    try {
      const d = await api("/api/camino" + q);
      for (const t of d.tickets) t.project = p;
      // Jira didn't answer: what was known stays, with the error beside it.
      if (!d.error || !cm.data.has(p)) cm.data.set(p, d);
      cm.errors.set(p, d.error);
    } catch (e) { cm.errors.set(p, e.message); }
    if (seq === cm.seq) renderPages();
  };
  if (fresh) { cm.howData.clear(); cm.howFresh = true; await read(list.shift()); }
  await Promise.all(list.map(read));
  if (seq !== cm.seq) return;
  setBusy($("#cmRefresh"), $("#pageCamino"), cm.busy = false);
  renderPages();
}
// Another view, project or ticket of this page: goCamino({ tab, project, ticket }), from here or from the open ticket.
function goCamino({ tab, project, ticket } = {}) {
  if (project != null && !ticket) cmPick(project);
  if (ticket) {
    const p = project || cmAll().find((t) => t.key === ticket)?.project;
    if (p) { if (cm.project && cm.project !== p) cmPick(p); cm.open = { project: p, key: ticket }; cm.tab = "mio"; }
  } else if (tab) cm.tab = cmTabOk(tab) ? tab : "mio";
  cmKeep();
  if (pageNow.name !== "camino") goPage("camino"); else renderCamino();
  if (!ticket) return;
  // Where the ticket starts: on a phone it takes the list's place, so the path goes up; on a wide window, only if it was passed.
  const page = $("#pageCamino"), at = $("#cmMio").getBoundingClientRect().top - page.getBoundingClientRect().top;
  if (at < 0 || page.clientWidth <= 760) page.scrollTop += at;
}
function cmPick(project) { cm.project = state.projects.some((p) => p.name === project) ? project : ""; cm.stage = ""; if (cm.project) cm.how = cm.project; sessionStorage.setItem("cmProject", cm.project); }
function cmKeep() { if (cm.open) sessionStorage.setItem("cmOpen", JSON.stringify(cm.open)); else sessionStorage.removeItem("cmOpen"); }
function cmClose() { cm.open = null; cmKeep(); closeTicket(); renderCamino(); }

// ---- what there is ----
// With a sprint running, its tickets and yours; product sees the whole backlog until it says otherwise.
const cmOnly = () => localStorage.getItem("panelCmOnly") ?? (state.role === "pm" ? "0" : "1");
const cmIn = (t) => cmOnly() === "0" || !cm.data.get(t.project)?.sprint || t.sprint || t.mine || !!cmChat(t);
// Projects that share a Jira project bring the same ticket once each: with a task in one of them, that is the one that counts.
const cmTaken = (t) => !cmChat(t) && state.chats.some((c) => c.project !== t.project && jiraKeyOf(c) === t.key && cmShown().includes(c.project) && cm.data.get(c.project)?.tickets.some((x) => x.key === t.key));
const cmTickets = (p) => (cm.data.get(p)?.tickets || []).filter((t) => !cmTaken(t));
const cmAll = () => cmShown().flatMap(cmTickets);
const cmFound = (t) => { const q = cm.q.trim().toLowerCase(); return !q || `${t.key} ${t.summary} ${t.assignee}`.toLowerCase().includes(q); };
// Its task here, as it is now: the one that needs you first, then the last one used.
function cmChat(t) { return state.chats.filter((c) => c.project === t.project && jiraKeyOf(c) === t.key).sort((a, b) => (b.status === "waiting") - (a.status === "waiting") || b.updated - a.updated)[0] || null; }
const cmStuck = (t) => t.days >= CM_STUCK && t.kind !== "todo" && t.kind !== "done" && t.category !== "done";
const cmInMine = (t) => !!cm.data.get(t.project)?.mine.includes(t.status);
// One path per set of steps: usually one, but each project can have its own team.
function cmPaths() {
  const out = new Map();
  for (const p of cmShown()) {
    const d = cm.data.get(p); if (!d?.states.length) continue;
    const k = JSON.stringify(d.states.map((s) => flowKey(s.name)));
    if (!out.has(k)) out.set(k, { states: d.states, mine: new Set(d.mine), projects: [], tickets: [], extra: new Set() });
    const w = out.get(k), same = new Map(d.states.map((s, i) => [s.name, w.states[i].name]));
    w.projects.push(p); d.extra.forEach((s) => w.extra.add(s));
    w.tickets.push(...cmTickets(p).filter(cmIn).map((t) => ({ ...t, at: same.get(t.status) || t.status })));
  }
  return [...out.values()];
}
const cmAsks = (c) => c.pending?.questions?.[0]?.question || (c.pending?.title ? L("todos.asks_permission_x", { x: noEmoji(c.pending.title) }) : L("camino.claude_waits"));
const cmTitle = (c) => (c.title || "").replace(JIRA_IN_TITLE, "") || L("left_panel.untitled");
// Why it is on the list, in one line: the most pressing thing first.
function cmWhy(t, c) {
  const out = [];
  if (c?.status === "waiting") return cmAsks(c);
  if (t.blocked) out.push(L("camino.blocked"));
  if (t.kind === "todo" && t.criteria === false) out.push(L(t.design ? "camino.no_criteria" : "camino.no_criteria_design"));
  if (c?.status === "working") out.push(L("camino.claude_works"));
  if (t.pr && t.pr.state !== "MERGED") out.push(t.pr.checks === "fail" ? L("camino.pr_fails", { n: t.pr.number }) : t.pr.review === "CHANGES_REQUESTED" ? L("camino.pr_changes", { n: t.pr.number }) : `PR #${t.pr.number}`);
  if (!t.mine) out.push(t.assignee || L("common.unassigned"));
  if (cmStuck(t)) out.push(L("camino.days_here", { n: t.days }));
  return out.join(" · ") || L("camino.yours");
}

// ---- my stretch: what each role looks at first ----
function cmGroups() {
  const all = cmAll().filter((t) => cmIn(t) && cmFound(t)), used = new Set(), out = [], role = state.role;
  const add = (id, title, list, { open = true, hint = "", tone = "", again = false } = {}) => {
    const rows = again ? list : list.filter((t) => !used.has(t)); rows.forEach((t) => used.add(t));
    if (rows.length) out.push({ id, title, hint, tone, open: cmFold[`${role}:${id}`] ?? open, tickets: rows });
  };
  const mineFirst = (a, b) => b.mine - a.mine || b.blocked - a.blocked || (b.days ?? 0) - (a.days ?? 0);
  const steps = new Map(); // every step of the paths on screen, by its name
  for (const w of cmPaths()) for (const s of w.states) if (!steps.has(s.name)) steps.set(s.name, { ...s, mine: w.mine.has(s.name) });
  const on = (s) => all.filter((t) => flowKey(t.status) === flowKey(s.name)).sort(mineFirst);
  if (cm.stage) {
    const s = steps.get(cm.stage) || { name: cm.stage };
    add("stage", s.name, on(s), { hint: [s.meaning, s.who && L("camino.moved_by", { q: s.who })].filter(Boolean).join(". ") });
    return out;
  }
  add("waiting", L("camino.claude_waits"), all.filter((t) => cmChat(t)?.status === "waiting"), { tone: "attention" });
  // The steps closest to the end first: finishing something goes before starting another.
  const mine = [...steps.values()].filter((s) => s.mine).reverse();
  if (role === "dev") {
    for (const s of mine) add(s.name, s.name, on(s).filter((t) => t.mine || cmChat(t) || (s.kind === "todo" && !t.assignee)));
    add("team", L("camino.of_the_team"), mine.flatMap(on), { open: false });
  } else if (role === "pm") {
    for (const s of mine.filter((x) => x.kind !== "todo")) add(s.name, L("camino.to_validate_s", { s: s.name }), on(s));
    const todo = mine.filter((x) => x.kind === "todo").flatMap(on);
    add("define", L("camino.to_define"), todo.filter((t) => !t.criteria), { hint: L("camino.to_define_hint") });
    add("defined", L("camino.defined"), todo);
    add("blocked", L("camino.blocked_n"), all.filter((t) => t.blocked), { open: false });
  } else if (!cmManager()) for (const s of mine) add(s.name, s.name, on(s));
  else {
    add("blocked", L("camino.blocked_n"), all.filter((t) => t.blocked), { tone: "danger" });
    add("stuck", L("camino.stuck_n", { n: CM_STUCK }), all.filter(cmStuck).sort((a, b) => b.days - a.days), { tone: "attention" });
    for (const s of steps.values()) if (s.kind !== "done") add(s.name, s.name, on(s), { open: false, again: true }); // as many as the path says
  }
  const extra = all.filter((t) => cm.data.get(t.project)?.extra.includes(t.status));
  add("extra", L("camino.off_path"), extra, { open: false, hint: L("camino.off_path_hint") });
  return out;
}
// Tasks that work on no ticket of the path, the ones that need you first.
function cmLoose() {
  const known = new Set(cmAll().map((t) => `${t.project}|${t.key}`)), q = cm.q.trim().toLowerCase();
  return state.chats.filter((c) => (!cm.project || c.project === cm.project) && !known.has(`${c.project}|${jiraKeyOf(c)}`) && (!q || `${c.title} ${c.project}`.toLowerCase().includes(q)))
    .sort((a, b) => TD_ORDER[a.status] - TD_ORDER[b.status] || b.updated - a.updated);
}
function cmSay() {
  const all = cmAll().filter(cmIn), inMine = all.filter(cmInMine), of = (f) => all.filter(f).length, role = state.role, waiting = of((t) => cmChat(t)?.status === "waiting");
  if (role === "dev") {
    const n = all.filter((t) => { const c = cmChat(t); return c?.status === "waiting" || (t.mine && cmInMine(t) && c?.status !== "working"); }).length, start = inMine.filter((t) => t.kind === "todo" && !t.assignee).length;
    return [n ? cmCount("camino.one_need_you", "camino.n_need_you", n) : L("camino.nothing_needs_you"), [waiting && cmCount("camino.one_claude_waits", "camino.n_claude_waits", waiting), start && cmCount("camino.one_to_start", "camino.n_to_start", start)]];
  }
  if (role === "qa") {
    const n = inMine.length, ready = inMine.filter((t) => t.kind === "ready").length;
    return [n ? cmCount("camino.one_to_test", "camino.n_to_test", n) : L("camino.nothing_to_test"), [n - ready && cmCount("camino.one_testing", "camino.n_testing", n - ready), ready && cmCount("camino.one_ready", "camino.n_ready", ready)]];
  }
  if (role === "pm") {
    const a = inMine.filter((t) => t.kind === "todo" && !t.criteria).length, b = inMine.filter((t) => t.kind !== "todo").length;
    return [a + b ? cmCount("camino.one_wait_product", "camino.n_wait_product", a + b) : L("camino.nothing_for_product"), [a && cmCount("camino.one_undefined", "camino.n_undefined", a), b && cmCount("camino.one_validate", "camino.n_validate", b)]];
  }
  const b = of((t) => t.blocked), s = of((t) => !t.blocked && cmStuck(t));
  return [b + s ? cmCount("camino.one_stuck", "camino.n_stuck", b + s) : L("camino.nothing_stuck"), [b && cmCount("camino.one_blocked", "camino.n_blocked", b), s && cmCount("camino.one_days_still", "camino.n_days_still", s, { d: CM_STUCK })]];
}

// ---- drawing it ----
function renderCamino() {
  // Each role has its own stretch, and product gets less: nothing of another role's answer stays.
  if (cm.role !== state.role) { if (cm.role) { cm.seq++; cm.busy = false; cm.data.clear(); cm.errors.clear(); cm.howData.clear(); cm.howKey = ""; cm.stage = ""; } cm.role = state.role; }
  const linked = cmLinked(), known = cmShown().some((p) => cm.data.has(p));
  if (Date.now() - cm.at > CM_FRESH || (!cm.busy && linked.some((p) => !cm.data.has(p) && !cm.errors.get(p)))) void refreshCamino();
  if (cm.project && !state.projects.some((p) => p.name === cm.project)) cmPick("");
  const [title, sub] = known ? cmSay() : [L("camino.title"), [cm.project && !linked.includes(cm.project) ? L("camino.p_no_jira", { p: cm.project }) + "." : !linked.length ? L("camino.no_jira_sub") : cm.busy ? L("common.loading") : ""]];
  tdText($("#cmTitle"), title); tdText($("#cmSub"), sub.filter(Boolean).join(" "));
  const sprint = cmShown().map((p) => cm.data.get(p)?.sprint).filter(Boolean), one = new Set(sprint.map((s) => s.name)).size === 1 && sprint[0];
  tdText($("#cmSprint"), one ? [one.name, esDaysLeft(one)].filter(Boolean).join(", ") : ""); $("#cmSprint").title = one?.goal ? L("status.goal_g", { g: one.goal }) : "";
  cmDrawStrip();
  $("#cmNew").hidden = !cmShown().length;
  cmDrawPaths();
  // Solo, with no project in Jira yet: its tasks are what there is.
  if (!cm.landed) { cm.landed = true; if (state.role === "solo" && !linked.length && cm.tab === "mio" && !cm.open) cm.tab = "tareas"; }
  $("#cmTab-github").hidden = state.role === "pm"; // product sees nothing of GitHub
  if (!cmTabOk(cm.tab)) cm.tab = "mio";
  if (cm.tab !== cm.was) { if (cm.tab === "github") cm.ghKey = ""; cm.was = cm.tab; } // the GitHub tab reads GitHub again each time it opens
  for (const b of $("#cmTabs").children) { const on = b.dataset.tab === cm.tab; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; $("#" + b.getAttribute("aria-controls")).hidden = !on; }
  // On a phone they don't all fit: the open one is brought into view.
  const bar = $("#cmTabs"), on = $("#cmTab-" + cm.tab);
  if (bar.dataset.on !== cm.tab) { bar.dataset.on = cm.tab; bar.scrollLeft = on.offsetLeft - bar.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2; }
  tdText($("#cmTab-mio"), L(cmManager() ? "camino.what_matters" : "camino.my_stretch"));
  tdText($("#cmTaskN"), String(state.chats.filter((c) => !cm.project || c.project === cm.project).length));
  cmDrawNotes();
  if (cm.tab !== "mio") closeTicket();
  ({ mio: cmDrawMine, todo: cmDrawAll, proyecto: cmDrawHow, github: cmDrawGh, normas: cmDrawNorms, tareas: cmDrawTasks })[cm.tab]();
}
// With more than one project, a tab each, and how its tasks are: what finished or waits elsewhere is in sight from here.
function cmDrawStrip() {
  const box = $("#cmStrip"), list = tabProjects(cm.project);
  box.hidden = state.projects.length < 2;
  if (box.hidden) return;
  pjDraw(box, JSON.stringify([list, cm.project]), () => {
    const row = el("div", "pj-scroll");
    row.append(pjButton("all", "pj-one", [oct("tasklist"), el("span", null, L("camino.all_projects"))], () => cmPickTab(""), !cm.project));
    for (const p of list) row.append(pjProject(p, () => cmPickTab(p.name)));
    return [row];
  });
}
function cmPickTab(project) {
  if (project === cm.project) return;
  cmPick(project);
  if (cm.open && cm.project && cm.open.project !== cm.project) cmClose(); else renderCamino();
}
function cmDrawPaths() {
  $("#pageCamino .cm-page").classList.toggle("tight", !!cm.open); // a ticket open: the room is for it
  const paths = cmPaths(), many = paths.length > 1, everyone = cmManager();
  const rows = paths.map((w) => ({ other: !!cm.open && !w.projects.includes(cm.open.project), name: many ? w.projects.join(", ") : "", steps: w.states.map((s) => ({ n: s.name, mine: !everyone && w.mine.has(s.name), count: w.tickets.filter((t) => t.at === s.name).length,
    bad: everyone ? w.tickets.filter((t) => t.at === s.name && (t.blocked || cmStuck(t))).length : 0, help: [s.meaning, s.who && L("camino.moved_by", { q: s.who }), ...(s.checks || [])].filter(Boolean).join("\n") })) }));
  const first = !$("#cmPaths").firstChild;
  pjDraw($("#cmPaths"), JSON.stringify([rows, cm.stage, state.role]), () => rows.map((r, i) => {
    const box = el("div", "cm-route" + (r.other ? " other" : "")), row = el("div", "cm-path pj-scroll"); row.setAttribute("role", "group"); row.setAttribute("aria-label", [L("camino.title"), r.name].filter(Boolean).join(": "));
    row.style.setProperty("--n", r.steps.length);
    for (const s of r.steps) {
      const b = pjButton(`s${i}:${s.n}`, "cm-step" + (s.mine ? " mine" : ""), [el("span", null, s.n)], () => { cm.stage = cm.stage === s.n ? "" : s.n; cm.tab = "mio"; if (cm.open) cmClose(); else renderCamino(); });
      const n = el("b", "num", String(s.count)); b.append(n);
      if (s.bad) { const x = el("span", "cm-bad num"); x.append(oct("alert"), document.createTextNode(String(s.bad))); x.title = L("camino.stuck_title"); n.append(x); }
      b.setAttribute("aria-pressed", String(cm.stage === s.n)); b.title = s.help; row.append(b);
    }
    if (r.name) box.append(el("p", "cm-of", r.name));
    box.append(row); return box;
  }));
  // On a phone the path starts at your stretch, not at its first step.
  if (first) for (const row of $("#cmPaths").querySelectorAll(".cm-path")) { const m = row.querySelector(".mine"); if (m) row.scrollLeft = m.offsetLeft - row.offsetLeft - parseFloat(getComputedStyle(row).paddingLeft); }
  for (const row of $("#cmPaths").querySelectorAll(".cm-path")) { row.onscroll = () => cmEdges(row); cmEdges(row); }
}
// A path with more steps than fit fades on the side where it goes on.
function cmEdges(row) { const left = row.scrollWidth - row.clientWidth - row.scrollLeft; row.classList.toggle("before", row.scrollLeft > 2); row.classList.toggle("after", left > 2); }
new ResizeObserver(() => { for (const row of $("#cmPaths").querySelectorAll(".cm-path")) cmEdges(row); }).observe($("#cmPaths"));
// What is missing, and how to get it: an error of Jira's, or a project whose steps don't come from a team document.
function cmDrawNotes() {
  const bad = cmShown().filter((p) => cm.errors.get(p)), why = {};
  for (const p of cmShown()) { const f = cm.data.get(p)?.flow; if (f && f !== "document" && !cm.errors.get(p)) (why[f] ||= []).push(p); }
  const more = cmShown().filter((p) => cm.data.get(p)?.more);
  pjDraw($("#cmNotes"), JSON.stringify([bad.map((p) => [p, cm.errors.get(p)]), why, more, cmFold.how]), () => [
    ...bad.map((p) => { const d = el("div", "cm-note bad"); d.setAttribute("role", "alert"); d.append(oct("alert"), el("p", null, L("camino.jira_error", { p, e: cm.errors.get(p) })), tdButton("btn sm", L("camino.try_again"))); d.lastChild.onclick = () => refreshCamino(true); return d; }),
    ...Object.entries(why).map(([f, list]) => {
      const d = el("details", "cm-note"), s = el("summary", null, L(CM_FLOW[f], { p: list.join(", ") })), body = el("div"), copy = tdButton("btn sm", L("camino.copy_table")), prefs = tdButton("btn sm", L("camino.team_document")); s.dataset.k = "flow:" + f;
      copy.prepend(oct("copy")); prefs.prepend(oct("gear"));
      copy.onclick = async () => { try { await navigator.clipboard.writeText(L("camino.table_example")); toast(L("project_tab.example_copied"), 2500, "success"); } catch (e) { toast(e.message, "error"); } };
      prefs.onclick = () => { $("#prefsBtn").click(); $("#ptTeam").click(); };
      const acts = el("div", "cm-links"); acts.append(prefs, copy);
      body.append(el("p", null, L("camino.flow_how")), renderMarkdown(L("camino.table_example")), acts); d.append(s, body); return d;
    }),
    ...(more.length ? [el("p", "cm-note", L("camino.more_tickets", { p: more.join(", ") }))] : []),
  ]);
}

// One row of the list: a ticket, or a task without one.
function cmRow(r) {
  const b = pjButton(r.k, "cm-item" + (r.needs ? " needs" : ""), [], r.go, false), text = el("span", "cm-text"), icon = el("span", "cm-icon");
  if (r.on) b.setAttribute("aria-current", "true");
  icon.append(r.chat ? statusIcon(r.chat) : jiraTypeIcon(r.type));
  text.append(el("span", "cm-name", r.title), el("span", "cm-why" + (r.bad ? " bad" : ""), (r.key ? r.key + " · " : "") + r.why));
  b.append(icon, text);
  if (r.key) b.append(cmtBadge("jira:" + r.key, true));
  if (!cm.project) { const i = pjIcon(r.project); i.title = r.project; b.append(i); }
  return b;
}
const cmTicketRow = (t, pre) => { const c = cmChat(t); return { k: `${pre}:${t.project}:${t.key}`, project: t.project, key: t.key, title: t.summary, why: cmWhy(t, c), type: t.type, bad: t.blocked && c?.status !== "waiting", needs: c?.status === "waiting", on: cmHas(t, cm.open), chat: c, cmt: cmtUnread("jira:" + t.key),
  go: () => goCamino({ project: t.project, ticket: t.key }) }; };
function cmDrawMine() {
  const groups = cmGroups().map((g) => ({ ...g, rows: cmtFirst(g.tickets).map((t) => cmTicketRow(t, "t")) })), known = cmShown().some((p) => cm.data.has(p)), fold = (id, open) => cmFold[`${state.role}:${id}`] ?? open;
  const loose = cm.stage ? [] : cmLoose();
  if (loose.length) groups.push({ id: "loose", title: L("camino.loose"), hint: "", tone: "", open: fold("loose", true),
    rows: loose.map((c) => ({ k: "c:" + c.id, project: c.project, title: cmTitle(c), key: jiraKeyOf(c), needs: c.status === "waiting", chat: c, why: c.status === "waiting" ? cmAsks(c) : [!cm.project && c.project, statusText(c), ago(c.updated)].filter(Boolean).join(" · "), go: () => goPage("proyecto", { chat: c.id }) })) });
  const sig = JSON.stringify([groups.map((g) => [g.id, g.title, g.hint, g.open, cm.more.has(g.id), g.rows.map(({ chat, go, ...r }) => [r, chat?.status, !!chat?.turns, chat?.awaitingAgents])]), cm.q, cm.stage, known, cm.project]);
  pjDraw($("#cmList"), sig, () => {
    const out = groups.map((g) => {
      const d = el("details", "cm-group" + (g.tone ? " " + g.tone : "")), s = el("summary"), all = cm.more.has(g.id) || g.rows.length <= CM_ROWS + 1; s.dataset.k = "g:" + g.id;
      s.append(oct("chevron-right"), el("h2", null, g.title), el("span", "counter num", String(g.rows.length))); d.open = g.open; d.append(s);
      s.onclick = () => { cmFold[`${state.role}:${g.id}`] = !d.open; localStorage.setItem("panelCmFold", JSON.stringify(cmFold)); };
      if (g.hint) d.append(el("p", "cm-hint", g.hint));
      d.append(...(all ? g.rows : g.rows.slice(0, CM_ROWS)).map(cmRow));
      if (!all) d.append(pjButton("more:" + g.id, "linkbtn cm-more", [L("todos.n_more", { n: g.rows.length - CM_ROWS })], () => { cm.more.add(g.id); renderCamino(); }));
      return d;
    });
    if (cm.stage) out.unshift(pjButton("stage", "linkbtn cm-clear", [oct("x"), L("camino.clear_stage", { s: cm.stage })], () => { cm.stage = ""; renderCamino(); }));
    if (!groups.some((g) => g.id !== "loose") && known) out.unshift(el("p", "cm-none", cm.q ? L("camino.nothing_found", { q: cm.q }) : cm.stage ? L("camino.stage_empty") : L("camino.stretch_empty")));
    if (cm.q && cmOnly() !== "0" && cmAll().some((t) => cmFound(t) && !cmIn(t))) out.push(pjButton("out", "linkbtn cm-more", [L("camino.search_outside")], () => { localStorage.setItem("panelCmOnly", "0"); renderCamino(); }));
    return out;
  });
  $("#cmOnly").hidden = !cmShown().some((p) => cm.data.get(p)?.sprint); $("#cmOnly").setAttribute("aria-pressed", String(cmOnly() !== "0"));
  const t = cm.open && (cm.data.get(cm.open.project)?.tickets || []).find((x) => x.key === cm.open.key), wait = cm.open && !t && !cm.data.has(cm.open.project) && cm.busy;
  if (cm.open && !t && !wait && !cm.busy) { toast(L("camino.ticket_gone", { k: cm.open.key }), 4000, "info"); cm.open = null; cmKeep(); }
  $("#cmMio").classList.toggle("opened", !!cm.open); $("#cmBack").hidden = $("#cmTicket").hidden = !cm.open; $("#cmPickOne").hidden = !!cm.open;
  if (wait) return void $("#cmTicket").replaceChildren(loading(L("common.loading")));
  if (t) return renderTicket($("#cmTicket"), t, cm.data.get(t.project));
  closeTicket(); $("#cmTicket").replaceChildren(); cmDrawPickOne();
}
// No ticket open: what to do here. Without Jira, the way to it.
function cmDrawPickOne() {
  const names = cmLinked(), k = names.length ? `pick:${LANG}` : `none:${cm.project}:${!!jiraStatus.configured}:${LANG}`;
  if ($("#cmPickOne").dataset.k === k) return;
  $("#cmPickOne").dataset.k = k;
  if (!names.length) return void $("#cmPickOne").replaceChildren(cmNoJira(cm.project));
  const box = el("div", "cm-pick"), go = tdButton("btn", L("camino.see_project")); go.prepend(oct("graph"));
  go.onclick = () => goCamino({ tab: "proyecto" });
  box.append(oct("tasklist"), el("h2", null, L("camino.pick_ticket")), el("p", null, L("camino.pick_ticket_help")), go);
  $("#cmPickOne").replaceChildren(box);
}

// ---- the Proyecto tab: how the project is doing, in each role's order ----
function cmProjectSelect(names, on, label, set = (v) => { cm.how = v; }) {
  const f = el("label", "cm-for"), s = el("select", "input"); s.dataset.k = "how";
  s.append(...names.map((n) => new Option(n, n))); s.value = on; s.onchange = () => { set(s.value); renderCamino(); };
  f.append(el("span", null, label), s); return f;
}
function cmHowProject(names) {
  if (cm.project) return cm.project;
  if (!cm.how && cm.busy) return ""; // which one matters most is known once they are all read
  if (!names.includes(cm.how)) cm.how = names.find((p) => cm.data.get(p)?.sprint) || names.find((p) => cm.data.get(p)?.tickets.some((t) => t.mine)) || names[0] || "";
  return cm.how;
}
async function cmReadHow(project) {
  const was = cm.howData.get(project);
  if (was?.busy || (was && Date.now() - was.at < CM_FRESH)) return;
  cm.howData.set(project, { ...was, busy: true, at: was?.at || 0 });
  // Neither a DEV (it is in the GitHub tab) nor product needs the PRs here; QA only needs Jira's overview.
  let d, error = "";
  const fresh = cm.howFresh, q = `?project=${encodeURIComponent(project)}${fresh ? "&fresh=1" : ""}`; cm.howFresh = false;
  try {
    if (state.role !== "qa") d = await api("/api/estado" + q + (["dev", "pm"].includes(state.role) ? "&light=1" : ""));
    else { const o = await api("/api/jira/overview" + q); d = { project, at: Date.now(), jira: { configured: o.configured, linked: o.linked }, overview: o.configured && o.linked ? o : null }; }
  } catch (e) { error = e.message; }
  cm.howData.set(project, { data: d || was?.data, error, at: Date.now() });
  if (pageNow.name === "camino") renderCamino();
}
function cmDrawHow() {
  const box = $("#cmHow"), names = cmLinked(), project = cmHowProject(names), linked = names.includes(project);
  if (!project && cm.busy) { if (cm.howKey !== "wait") { cm.howKey = "wait"; box.replaceChildren(loading(L("common.loading"))); } return; }
  if (!linked) {
    const k = `none:${project}:${!!jiraStatus.configured}:${LANG}`;
    if (cm.howKey !== k) { cm.howKey = k; box.replaceChildren(cmNoJira(project)); }
    return;
  }
  void cmReadHow(project);
  const h = cm.howData.get(project), d = h?.data, key = `${project}:${state.role}:${d?.at}:${h?.error}:${cm.project}:${!!state.sharedDocs?.[project]}`;
  // These sections act on proProject (project-tab.js), and a task opened meanwhile may leave its own there: also when
  // they stay as they are.
  proOn(project);
  if (cm.howKey === key) return;
  cm.howKey = key;
  const f = box.contains(document.activeElement) ? document.activeElement : null, typing = f?.dataset.f, was = f?.dataset.k, caret = typing && f.selectionStart, head = el("div", "cm-howhead"), title = el("h2", null, L("camino.how_p", { p: project })); title.tabIndex = -1;
  head.append(title);
  if (!cm.project && names.length > 1) { const s = cmProjectSelect(names, project, L("camino.project")); s.firstChild.className = "cm-sr"; head.append(s); }
  if (esManager()) { const b = tdButton("btn", L("common.triage")); b.prepend(oct("checklist")); b.dataset.k = "tri"; b.onclick = () => openTriage(project); head.append(b); }
  const open = tdButton("btn", L("camino.open_project")); open.dataset.k = "open"; open.onclick = () => openFromStrip(project); head.append(open);
  const boxes = !d ? [h?.error ? el("div", "cm-none", h.error) : loading(L("common.loading"))] : proBoxes(d, state.role === "solo" ? "em" : state.role);
  if (d && h.error) boxes.unshift(el("div", "cm-none", h.error));
  if (d && !state.sharedDocs?.[project]) { const x = el("details", "cm-note"); x.append(el("summary", null, L("camino.no_project_document")), proEmpty(project)); boxes.push(x); }
  const cols = el("div", "cm-how"); cols.append(...boxes); box.replaceChildren(head, cols);
  const back = (typing || was) && box.querySelector(typing ? `[data-f="${typing}"]` : `[data-k="${was}"]`);
  if (back) { back.focus({ preventScroll: true }); if (caret != null && back.setSelectionRange) back.setSelectionRange(caret, caret); }
}
// No Jira yet: what the path needs, and the way to each thing from here. The tasks and the projects work all the same.
function cmNoJira(project) {
  const box = el("div", "cm-start"), ol = el("ol"), step = (title, text, ...more) => { const li = el("li"); li.append(el("h3", null, title), el("p", null, text), ...more); ol.append(li); };
  box.append(el("h2", null, project && jiraStatus.configured ? L("camino.p_no_jira", { p: project }) : L("camino.start_title")), el("p", null, L("camino.start_text")), ol);
  if (!jiraStatus.configured) { const b = tdButton("btn primary", L("common.connect_jira")); b.onclick = () => $("#jiraBtn").click(); step(L("project_tab.connect_jira"), L("camino.connect_text"), b); }
  else {
    const slot = el("div"), names = stripProjects(), sel = cmProjectSelect(names, project || names[0] || "", L("camino.project")), pick = sel.querySelector("select");
    const form = () => slot.replaceChildren(jrLinkForm(pick.value, "", (key) => { if (key) { cm.howKey = ""; void refreshCamino(true); } }));
    pick.onchange = form; if (names.length) form();
    step(L("camino.link_title"), L("camino.link_text"), ...(project ? [] : [sel]), slot);
  }
  const doc = tdButton("btn", L("camino.team_document")); doc.onclick = () => { $("#prefsBtn").click(); $("#ptTeam").click(); };
  step(L("camino.document_title"), L("camino.flow_how"), doc);
  const tasks = tdButton("btn", L("camino.projects_tasks")); tasks.onclick = () => goCamino({ tab: "tareas" });
  step(L("camino.meanwhile_title"), L("camino.meanwhile_text"), tasks);
  return box;
}

// ---- the whole path, the norms, and every project with its tasks ----
function cmDrawAll() {
  const paths = cmPaths(), everyone = cmManager(), known = cmShown().some((p) => cm.data.has(p));
  const model = paths.map((w) => ({ name: paths.length > 1 ? w.projects.join(", ") : "", cols: [...w.states, ...[...w.extra].map((name) => ({ name, off: true }))].map((s) => ({ n: s.name, off: s.off, help: s.meaning || "", mine: !everyone && w.mine.has(s.name),
    rows: w.tickets.filter((t) => t.at === s.name && cmFound(t)).map((t) => ({ ...cmTicketRow(t, "b"), who: t.assignee || L("common.unassigned"), warn: t.blocked ? L("camino.blocked") : cmStuck(t) ? L("camino.days_here", { n: t.days }) : "" })) })) }));
  const left = [...$("#cmTodo").querySelectorAll(".cm-board")].map((b) => b.scrollLeft);
  const sig = JSON.stringify([known, cm.project, cmOnly(), [...cm.more], model.map((w) => [w.name, w.cols.map((c) => [c.n, c.mine, c.rows.map(({ chat, go, ...r }) => [r, chat?.status])])])]);
  if ($("#cmTodo").dataset.sig === sig) return;
  pjDraw($("#cmTodo"), sig, () => {
    if (!model.length) return [el("p", "cm-none", known || !cmShown().length ? L("camino.no_path") : L("common.loading"))];
    return model.flatMap((w, i) => {
      const board = el("div", "cm-board"); board.style.setProperty("--n", w.cols.length); board.tabIndex = 0; board.setAttribute("role", "group"); board.setAttribute("aria-label", [L("camino.whole_path"), w.name].filter(Boolean).join(": "));
      for (const c of w.cols) {
        const col = el("section", "cm-col" + (c.mine ? " mine" : "")), h = el("h2", null, c.n), id = `col:${i}:${c.n}`, all = cm.more.has(id) || c.rows.length <= 21; h.append(el("span", "num", String(c.rows.length))); h.title = c.off ? L("camino.off_path_hint") : c.help; col.append(h);
        for (const r of all ? c.rows : c.rows.slice(0, 20)) {
          const b = pjButton(r.k, "cm-card" + (r.needs ? " needs" : ""), [], r.go, r.on), top = el("span", "cm-cardtop"), who = el("span", "cm-who", r.who);
          top.append(r.chat ? statusIcon(r.chat) : jiraTypeIcon(r.type), el("span", null, r.key)); if (!cm.project) { const ic = pjIcon(r.project); ic.title = r.project; top.append(ic); }
          b.append(top, el("span", "cm-name", r.title), who);
          if (r.warn) { const x = el("span", "cm-warn"); x.append(oct("alert"), document.createTextNode(r.warn)); b.append(x); }
          if (r.needs) { const x = el("span", "cm-warn"); x.append(document.createTextNode(L("camino.claude_waits"))); b.append(x); }
          col.append(b);
        }
        if (!all) col.append(pjButton("more:" + id, "linkbtn cm-more", [L("todos.n_more", { n: c.rows.length - 20 })], () => { cm.more.add(id); renderCamino(); }));
        board.append(col);
      }
      return [...(w.name ? [el("p", "cm-of", w.name)] : []), board];
    });
  });
  $("#cmTodo").querySelectorAll(".cm-board").forEach((b, i) => { const m = b.querySelector(".mine"); b.scrollLeft = left[i] ?? (m ? m.offsetLeft - b.offsetLeft - parseFloat(getComputedStyle(b).paddingLeft) : 0); });
}
function cmDrawNorms() {
  const names = stripProjects(), project = cmHowProject(names);
  pjDraw($("#cmNormasFor"), JSON.stringify([names, project, cm.project]), () => (cm.project || names.length < 2 ? [] : [cmProjectSelect(names, project, L("camino.norms_of"))]));
  if (project) renderNormas($("#cmNormasBox"), project, cm.data.get(project) || null);
}
// ---- the GitHub tab: the project's repo, as github.js and gh-tab.js draw it, whatever task is open ----
const cmTabOk = (t) => CM_TABS.includes(t) && !(t === "github" && state.role === "pm");
function cmGhProject() {
  const names = stripProjects();
  if (cm.project) return cm.project;
  if (!names.includes(cm.gh)) cm.gh = names.includes(cm.how) ? cm.how : names[0] || "";
  return cm.gh;
}
const ghOnScreen = () => pageNow.name === "camino" && cm.tab === "github" && state.role !== "pm";
const ghShows = (project) => ghOnScreen() && cmGhProject() === project;
function cmDrawGh() {
  const names = stripProjects(), project = cmGhProject();
  pjDraw($("#cmGhFor"), JSON.stringify([names, project, cm.project]), () => (cm.project || names.length < 2 ? [] : [cmProjectSelect(names, project, L("camino.github_of"), (v) => { cm.gh = v; sessionStorage.setItem("cmGh", v); })]));
  if (!project) { cm.ghKey = ""; return void $("#ghBody").replaceChildren(el("p", "cm-none", L("todos.empty"))); }
  if (cm.ghKey !== project) { cm.ghKey = project; void refreshGh(); }
}

const cmPanels = new Map(); // project -> its panel, with its tasks (todos.js)
function cmDrawTasks() {
  // No project yet: where to start.
  if (!state.projects.length) {
    if ($("#cmGrid .td-empty")) return;
    const box = el("div", "td-empty"), go = tdButton("btn primary", L("todos.choose_folder")); go.onclick = () => openSetup();
    box.append(el("h2", null, L("todos.empty")), el("p", null, L("todos.empty_help")), go); return void $("#cmGrid").replaceChildren(box);
  }
  $("#cmArch").hidden = !state.archivedCount; tdText($("#cmArchLbl"), L("left_panel.archived_n", { n: state.archivedCount || 0 }));
  const list = state.projects.filter((p) => !cm.project || p.name === cm.project).sort((a, b) => byName(a.name, b.name));
  tdFill($("#cmGrid"), list.map((p) => { if (!cmPanels.has(p.name)) cmPanels.set(p.name, tdPanel(p.name)); tdPaint(cmPanels.get(p.name), p); return cmPanels.get(p.name).box; }));
  for (const p of list) tdGrow(cmPanels.get(p.name).text);
  if (tdLastFor !== state.archivedCount && list.some((p) => !state.chats.some((c) => c.project === p.name))) void tdLoadLast();
}

// ---- its controls ----
$("#cmTabs").onclick = (e) => { const b = e.target.closest("[role=tab]"); if (b) { cm.tab = b.dataset.tab; renderCamino(); } };
$("#cmTabs").onkeydown = (e) => {
  const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
  e.preventDefault(); const tabs = CM_TABS.filter(cmTabOk); cm.tab = tabs[(tabs.indexOf(cm.tab) + d + tabs.length) % tabs.length]; renderCamino(); $("#cmTab-" + cm.tab).focus();
};
$("#cmRefresh").onclick = () => { refreshCamino(true); if (ghOnScreen()) refreshGh(true); };
$("#cmBack").onclick = () => { const k = cm.open && `t:${cm.open.project}:${cm.open.key}`; cmClose(); $("#cmList").querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus(); };
$("#cmQ").oninput = (e) => { cm.q = e.target.value; renderCamino(); };
$("#cmOnly").onclick = () => { localStorage.setItem("panelCmOnly", cmOnly() === "0" ? "1" : "0"); renderCamino(); };
$("#cmArch").onclick = () => openArchived();
$("#cmImport").onclick = () => { openNew(); $("#dtImport").click(); };
// The form is the Proyecto tab's: in sight, with its title ready to write.
$("#cmNew").onclick = async () => {
  cm.tab = "proyecto"; cm.stage = ""; if (cm.open) cmClose(); else renderCamino();
  const form = () => $("#cmHow .pvform");
  for (let i = 0; i < 50 && !form(); i++) await new Promise((r) => setTimeout(r, 100));
  const f = form(); if (!f) return;
  f.closest("details").open = proFold.create = true; localStorage.setItem("panelProFold", JSON.stringify(proFold)); f.scrollIntoView({ block: "center" }); f.querySelector('[data-f="sum"]')?.focus({ preventScroll: true });
};
// What others move in Jira shows up on its own while the page is on screen.
setInterval(() => { if (pageNow.name === "camino" && !document.hidden && !cm.busy && Date.now() - cm.at > CM_FRESH) void refreshCamino(); }, 30_000);
