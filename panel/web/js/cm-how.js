// ---------- the Proyecto tab of a project's page: how it is doing, at a glance and then in detail ----------
// Its numbers on top (each one takes you where it is), the role's sections in the middle (project-tab.js and
// project-status.js draw them) and, beside them, creating a ticket and the project's links.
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

// One number, what it counts, and a line under it. With `go`, a button that takes you there.
function cmTile(k, value, label, sub, { tone = "", go, bar } = {}) {
  const t = go ? tdButton("cm-tile" + (tone ? " " + tone : "")) : el("div", "cm-tile" + (tone ? " " + tone : ""));
  t.dataset.k = "tile:" + k; if (go) t.onclick = go;
  t.append(el("span", "cm-tlabel", label), el("b", "num", String(value)));
  if (bar != null) { const b = el("span", "cm-tbar"); const i = el("i"); i.style.width = Math.max(0, Math.min(100, bar)) + "%"; b.append(i); t.append(b); }
  if (sub) t.append(el("span", "cm-tsub", sub));
  return t;
}
function cmHowTiles(project, d) {
  const out = [], s = d?.sprint, cs = state.chats.filter((c) => c.project === project), wait = cs.filter((c) => c.status === "waiting").length;
  if (s && !s.error && !s.none && s.name) out.push(cmTile("sprint", `${s.donePct} %`, s.name, [esDaysLeft(s), L("status.done_d_t_tickets", { d: s.totals.done.issues, t: s.issues })].filter(Boolean).join(" · "), { bar: s.donePct, tone: s.daysLeft < 0 ? "danger" : "" }));
  if (cm.data.has(project)) {
    const t = lnTickets(project);
    out.push(cmTile("mine", t.n, L(cmManager() ? "camino.tile_stuck" : "camino.tile_mine"), L(cmManager() ? "camino.tile_stuck_sub" : "camino.tile_mine_sub"), { tone: t.n ? "accent" : "", go: () => goCamino({ tab: "mio" }) }));
  }
  const blocked = s?.blockers ?? d?.overview?.blocked?.issues?.length;
  if (blocked != null) out.push(cmTile("blocked", blocked, L("camino.blocked_n"), blocked ? L("camino.tile_blocked_sub") : L("camino.tile_none_blocked"), { tone: blocked ? "danger" : "", go: blocked ? () => $('#cmHow [data-sec="blocked"]')?.scrollIntoView({ block: "start", behavior: "smooth" }) : null }));
  out.push(cmTile("tasks", cs.length, L("camino.tasks"), wait ? cmCount("landing.one_waits", "landing.n_wait", wait) : L("camino.tile_tasks_sub"), { tone: wait ? "attention" : "", go: cs.length ? () => $("#cmHow [data-sec=\"tasks\"]")?.scrollIntoView({ block: "start", behavior: "smooth" }) : () => openProject(project) }));
  const g = state.role !== "pm" && signalsOf(project);
  if (g?.prs) out.push(cmTile("prs", g.prs.open || 0, L("camino.tile_prs"), [g.prs.ready && L(g.prs.ready === 1 ? "signals.pr_ready" : "signals.prs_ready", { n: g.prs.ready }), g.prs.failing && L(g.prs.failing === 1 ? "signals.pr_failing" : "signals.prs_failing", { n: g.prs.failing })].filter(Boolean).join(" · ") || L("camino.tile_prs_sub"),
    { go: () => goCamino({ tab: "github" }) }));
  const row = el("div", "cm-tiles"); row.append(...out); return row;
}
// The project's places, outside the panel: its Jira, the team's and the project's documents, its repos.
function cmHowLinks(project, d) {
  const box = el("section", "cm-side-box"), ul = el("ul", "cm-linklist"), add = (icon, a, sub) => { const li = el("li"); li.append(oct(icon)); const m = el("div"); m.append(a); if (sub) m.append(el("small", null, sub)); li.append(m); ul.append(li); };
  box.append(el("h3", null, L("camino.links")));
  const key = state.jiraLinks?.[project], jira = d?.jira?.projectUrl || (key && jiraStatus.site ? `https://${jiraStatus.site}/browse/${encodeURIComponent(key)}` : "");
  if (jira) add("issue-opened", extLink(jira, L("camino.jira_project_k", { k: key })), "Jira");
  const team = cm.data.get(project)?.doc;
  if (team?.url && !ctxHides(team.url)) add("person", extLink(team.url, team.title || L("team.team_document")), L("camino.team_doc_sub"));
  const doc = state.sharedDocs?.[project];
  if (doc?.url && !ctxHides(doc.url)) add("file", extLink(doc.url, doc.title || L("camino.project_document")), doc.checkedAt ? L("common.checked_t", { t: ago(doc.checkedAt) }) : L("camino.project_document"));
  if (state.role !== "pm") for (const r of doc?.repos || []) add("repo", extLink("https://github.com/" + r, r), "GitHub");
  if (!ul.childNodes.length) ul.append(el("li", "cm-quiet", L("camino.no_links")));
  box.append(ul);
  const acts = el("div", "cm-links");
  const ctx = tdButton("btn sm", L("camino.norms")); ctx.prepend(oct("checklist")); ctx.dataset.k = "go-norms"; ctx.onclick = () => goCamino({ tab: "normas" });
  acts.append(ctx); box.append(acts);
  return box;
}
// Beside the rest (a third column on a wide screen): the project's tasks (the ones that wait for you first) and how GitHub is. Each goes
// to its tab, where the rest of it is.
const CM_HOW_TASKS = 8;
function cmHowMore(project) {
  const more = el("aside", "cm-how-more"), cs = state.chats.filter((c) => c.project === project)
    .toSorted((a, b) => (b.status === "waiting") - (a.status === "waiting") || (b.status === "working") - (a.status === "working") || b.updated - a.updated), all = cm.more.has("how:" + project) || cs.length <= CM_HOW_TASKS;
  const tasks = el("section", "cm-side-box"); tasks.dataset.sec = "tasks"; tasks.append(el("h3", null, L("camino.tasks")));
  if (!cs.length) tasks.append(el("p", "cm-quiet", L("camino.no_tasks_yet")));
  else {
    const ul = el("ul", "cm-mini");
    for (const c of all ? cs : cs.slice(0, CM_HOW_TASKS)) {
      const li = el("li"), b = tdButton("cm-item" + (c.status === "waiting" ? " needs" : "")), txt = el("span", "cm-text");
      txt.append(el("span", "cm-name", cmTitle(c)), el("span", "cm-why", c.status === "waiting" ? cmAsks(c) : [statusText(c), ago(c.updated)].filter(Boolean).join(" · ")));
      b.dataset.k = "more:" + c.id; b.append(el("span", "cm-icon"), txt); b.firstChild.append(statusIcon(c)); b.onclick = () => goPage("proyecto", { chat: c.id });
      li.append(b); ul.append(li);
    }
    tasks.append(ul);
  }
  if (!all) { const b = tdButton("btn sm", L("camino.see_all_n", { n: cs.length })); b.prepend(oct("comment-discussion")); b.dataset.k = "more-tasks"; b.onclick = () => { cm.more.add("how:" + project); renderCamino(); }; tasks.append(b); }
  more.append(tasks);
  if (state.role !== "pm") {
    const gh = el("section", "cm-side-box"), sig = signalItems(project); gh.append(el("h3", null, "GitHub"));
    const ul = el("ul", "cm-linklist");
    if (!sig.length) { const li = el("li", "ln-signal ok"); li.append(oct("check-circle-fill"), el("span", null, L("camino.github_fine"))); ul.append(li); }
    for (const x of sig) { const li = el("li", "ln-signal " + x.kind); li.append(oct(x.icon), el("span", null, x.repo ? `${x.text} · ${x.repo}` : x.text)); ul.append(li); }
    const go = tdButton("btn sm", L("camino.tile_prs_sub")); go.prepend(oct("git-pull-request")); go.dataset.k = "more-gh"; go.onclick = () => goCamino({ tab: "github" });
    gh.append(ul, go); more.append(gh);
  }
  return more;
}
function cmDrawHow() {
  const box = $("#cmHow"), names = cmLinked(), project = cmHowProject(names), linked = names.includes(project);
  if (!project && cm.busy) { if (cm.howKey !== "wait") { cm.howKey = "wait"; box.replaceChildren(loading(L("common.loading"))); } return; }
  if (!linked) {
    // No Jira: its tasks and its GitHub, and beside them how to have the rest.
    const k = JSON.stringify(["none", project, !!jiraStatus.configured, LANG, state.role, cm.more.has("how:" + project), project && signalItems(project), state.chats.filter((c) => c.project === project).map((c) => [c.id, c.title, c.status, ago(c.updated)])]);
    if (cm.howKey === k || box.querySelector(".cm-start form")?.contains(document.activeElement)) return;
    cm.howKey = k;
    const cols = el("div", "cm-how nojira"); cols.append(...(project ? [cmHowMore(project)] : []), cmNoJira(project));
    pjDraw(box, k, () => [cols]);
    return;
  }
  void cmReadHow(project);
  const h = cm.howData.get(project), d = h?.data, sig = signalsOf(project), key = JSON.stringify([project, state.role, d?.at, h?.error, cm.project, !!state.sharedDocs?.[project], cm.data.get(project)?.tickets.length, lnTickets(project).n,
    state.chats.filter((c) => c.project === project).map((c) => c.status), sig?.at, cm.more.has("how:" + project)]);
  // These sections act on proProject (project-tab.js), and a task opened meanwhile may leave its own there: also when
  // they stay as they are.
  proOn(project);
  if (cm.howKey === key) return;
  cm.howKey = key; delete box.dataset.sig;
  const f = box.contains(document.activeElement) ? document.activeElement : null, typing = f?.dataset.f, was = f?.dataset.k, caret = typing && f.selectionStart, head = el("div", "cm-howhead"), title = el("h2", null, L("camino.how_p", { p: project })); title.tabIndex = -1;
  head.append(title);
  if (esManager()) { const b = tdButton("btn", L("common.triage")); b.prepend(oct("checklist")); b.dataset.k = "tri"; b.onclick = () => openTriage(project); head.append(b); }
  const boxes = !d ? [h?.error ? el("div", "cm-none", h.error) : loading(L("common.loading"))] : proBoxes(d, state.role === "solo" ? "em" : state.role);
  if (d && h.error) boxes.unshift(el("div", "cm-none", h.error));
  // Creating a ticket and what the project links to go beside the rest, always in sight.
  const side = el("aside", "cm-how-side"), main = el("div", "cm-how-main");
  side.append(cmHowLinks(project, d));
  for (const b of boxes) {
    if (b.dataset?.sec === "create") { if (proFold.create == null) b.open = true; side.append(b); }
    else main.append(b);
  }
  if (d && !state.sharedDocs?.[project]) { const x = el("details", "cm-note"); x.append(el("summary", null, L("camino.no_project_document")), proEmpty(project)); main.append(x); }
  const cols = el("div", "cm-how"); cols.append(main, cmHowMore(project), side);
  box.replaceChildren(head, cmHowTiles(project, d), cols);
  const back = (typing || was) && box.querySelector(typing ? `[data-f="${typing}"]` : `[data-k="${was}"]`);
  if (back) { back.focus({ preventScroll: true }); if (caret != null && back.setSelectionRange) back.setSelectionRange(caret, caret); }
}
