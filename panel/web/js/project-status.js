// ---------- Project status, the sections only EM and PM see in the Proyecto tab ----------
// PM gets the "Producto" actions first, EM "Equipo". An action asks the server to write the data it gathered into files
// and starts a task (at a workspace's root) whose first message only says what to produce and where.
const ES_ACTIONS = {
  product: [
    ["stakeholders", "status.stakeholder_report", "status.epic_progress_risks_dates_business"],
    ["release", "status.release_notes", "status.what_finished_merged_prs_users"],
    ["readiness", "status.tickets_without_acceptance_criteria_design", "status.proposes_criteria_who_ask_design"],
    ["docs", "status.missing_documentation", "status.drafts_what_missing_request_whoever"],
    ["ready", "status.ready_check", "status.ready_check_what"],
    ["epic", "status.epic_draft", "status.epic_draft_what"],
    ["biweekly", "status.biweekly", "status.biweekly_what"],
  ],
  team: [
    ["sprint", "status.sprint_report", "status.progress_scope_added_blockers_risk"],
    ["daily", "status.prepare_daily", "status.per_person_what_moved_what"],
    ["retro", "status.prepare_retro", "status.what_went_well_what_didnt"],
    ["stuck", "status.what_been_stuck_days_why", "status.tickets_progress_dont_move_prs"],
    ["message", "status.message_team", "status.short_draft_about_how_sprint"],
    ["health", "status.sprint_health", "status.sprint_health_what"],
    ["close", "status.sprint_close", "status.sprint_close_what"],
    ["next", "status.next_sprint", "status.next_sprint_what"],
  ],
  quality: [
    ["bugs", "status.bug_labels", "status.bug_labels_what"],
    ["quality", "status.quality_review", "status.quality_review_what"],
  ],
};
// Actions that need a few words from the person first (the epic's brief): a field opens under the button.
const ES_INPUT = { epic: "status.epic_brief_label" };
function esAsk(btn, k, title) {
  const next = btn.nextElementSibling;
  if (next?.classList.contains("esask")) { next.remove(); btn.setAttribute("aria-expanded", "false"); return; }
  const form = el("form", "esask"), id = "esask-" + k, label = el("label", null, L(ES_INPUT[k])), input = el("textarea", "input");
  label.htmlFor = id; input.id = id; input.rows = 3; input.maxLength = 2000; input.required = true; input.placeholder = L("status.epic_brief_place");
  const go = el("button", "btn sm primary", L("status.start")); go.type = "submit";
  form.append(label, input, go);
  form.onsubmit = (e) => { e.preventDefault(); if (input.value.trim()) estadoAction(k, title, go, "", input.value.trim()).then(() => { if (!go.isConnected) return; form.remove(); btn.setAttribute("aria-expanded", "false"); }); };
  btn.after(form); btn.setAttribute("aria-expanded", "true"); input.focus();
}
// Which groups each role sees, its own first.
const ES_GROUPS = { pm: ["product", "team"], qa: ["quality"], em: ["team", "quality", "product"], solo: ["team", "product", "quality"] };
const ES_GROUP_NAME = { product: "status.product", team: "common.team", quality: "status.quality" };
const ES_PRODUCT = { release: "status.finished_for_users", stuck: "status.tickets_dont_move" }; // the same, without naming PRs
const esManager = () => state.role === "em" || state.role === "pm";
function esDaysLeft(s) {
  if (s.daysLeft == null) return "";
  return s.daysLeft > 1 ? L("status.n_days_left", { n: s.daysLeft }) : s.daysLeft === 1 ? L("status.1_day_left") : s.daysLeft === 0 ? L("status.ends_today") : L("status.ended_n_days_ago", { n: -s.daysLeft });
}
function esStat(value, label, kind) { const d = el("div", "esstat" + (kind ? " " + kind : "")); d.append(el("b", "num", String(value)), el("span", null, label)); return d; }
function esMore(title, rows) { const d = el("details", "esmore"); d.append(el("summary", null, title), ...rows); return d; }
const ES_CATS = [["new", "status.do", "var(--fg-muted)"], ["indeterminate", "common.progress", "var(--accent)"], ["done", "common.done", "var(--success)"]];
const esSections = {
  sprint(d) {
    const s = d.sprint;
    const { box, body } = pvBox("clock", L("common.sprint"), null, s?.name && s.start && s.end ? `${pvDate(s.start)} → ${pvDate(s.end)}` : "");
    if (!d.jira.configured) { body.append(el("div", "jnote", L("common.jira_not_connected"))); return box; }
    if (!d.jira.linked) { body.append(el("div", "jnote", L("common.p_no_jira_project_yet", { p: d.project }))); return box; }
    if (!s || s.error || s.none) { body.append(el("div", "jnote", s?.error || s?.none || L("common.no_sprint_running"))); return box; }
    const head = el("div", "esline"); head.append(el("b", null, s.name));
    const left = esDaysLeft(s); if (left) head.append(el("span", s.daysLeft < 0 ? "pvtag danger" : s.daysLeft <= 2 ? "pvtag attention" : "muted", left));
    if (s.goal) head.append(el("span", "muted", L("status.goal_g", { g: s.goal })));
    body.append(head);
    // Progress by status category: by points when the site has them, else by tickets.
    const pts = s.hasPoints && s.points > 0, total = pts ? s.points : s.issues;
    const bar = el("div", "esbar"); bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", ES_CATS.map(([k, label]) => `${L(label)}: ${s.totals[k].issues}`).join(", "));
    const legend = el("div", "eslegend");
    for (const [k, label, c] of ES_CATS) {
      const v = pts ? s.totals[k].points : s.totals[k].issues;
      if (total && v) { const i = el("i"); i.style.width = (100 * v / total) + "%"; i.style.background = c; bar.append(i); }
      const sp = el("span"); sp.style.setProperty("--c", c);
      sp.append(document.createTextNode(`${L(label)} ${s.totals[k].issues}`));
      if (s.hasPoints) sp.append(el("em", null, L("status.n_pt", { n: s.totals[k].points })));
      legend.append(sp);
    }
    body.append(bar, legend);
    const stats = el("div", "esstats");
    stats.append(esStat(`${s.donePct} %`, L("status.done_d_t_tickets", { d: s.totals.done.issues, t: s.issues })));
    if (s.hasPoints) stats.append(esStat(s.points, L("status.points")));
    stats.append(esStat(s.added.length + (s.hasPoints && s.addedPoints ? ` · ${s.addedPoints} pt` : ""), L("status.added_after_started"), s.added.length ? "warn" : ""));
    stats.append(esStat(s.blockers, L("status.blocked"), s.blockers ? "bad" : ""));
    stats.append(esStat(s.stale.length, L("status.progress_unchanged_n_days", { n: s.staleDays }), s.stale.length ? "warn" : ""));
    body.append(stats);
    if (s.added.length) body.append(esMore(L("status.added_after_started_n", { n: s.added.length }),
      s.added.map((a) => pvIssue(a, [], [a.how === "created" ? L("status.created_d", { d: pvDate(a.at) }) : L("status.added_d", { d: pvDate(a.at) }), a.points != null && L("status.n_pt", { n: a.points })]))));
    if (s.stale.length) body.append(esMore(L("status.stuck_n", { n: s.stale.length }),
      s.stale.map((x) => pvIssue({ ...x, category: "indeterminate" }, x.blocked ? [el("span", "pvtag danger", L("status.blocked_2"))] : [], [x.assignee || L("common.unassigned"), L("status.unchanged_n_days", { n: x.idleDays })]))));
    if (s.waitingQa?.length) body.append(esMore(L("status.waiting_qa_n", { n: s.waitingQa.length }),
      s.waitingQa.map((x) => pvIssue(x, [], [x.assignee || L("common.unassigned"), x.days != null && L("status.here_n_days", { n: x.days })]))));
    if (s.others?.length) body.append(el("div", "jnote", L("status.also_running_s", { s: s.others.join(", ") })));
    return box;
  },
  // The sprint along the team's workflow: where tickets pile up, and how long the oldest has been there.
  flow(d) {
    const f = d.sprint?.flow;
    if (!f) return null; // no workflow defined for this project: the Jira tab says so
    const { box, body } = pvBox("git-branch", L("status.status"), null, L("status.sprint_along_teams_workflow"));
    const ol = el("ol", "flowsteps"), slow = d.sprint.staleDays;
    for (const s of f.steps) {
      const li = el("li"), name = el("div", "fname", el("span", null, s.status));
      if (s.blocked) name.append(el("span", "pvtag danger", L("status.n_blocked", { n: s.blocked })));
      if (s.oldest >= slow && s.category !== "new") name.append(el("span", "pvtag attention", L("status.n_days", { n: s.oldest })));
      name.append(el("span", "counter num", String(s.count)));
      li.append(name);
      if (s.meaning) li.append(el("div", "muted", s.meaning));
      if (s.tickets.length) li.append(esMore(L("status.see_tickets"), s.tickets.map((x) => pvIssue(x, x.blocked ? [el("span", "pvtag danger", L("status.blocked_2"))] : [], [x.assignee || L("common.unassigned"), x.days != null && L("status.here_n_days", { n: x.days })]))));
      ol.append(li);
    }
    body.append(ol);
    if (f.outside) body.append(el("div", "jnote", L("status.n_tickets_statuses_team_document", { n: f.outside })));
    return box;
  },
  actions(d) {
    const { box, body } = pvBox("sparkle-fill", L("status.ask_claude"), null, L("status.drafts_nothing_published_without_asking"));
    for (const g of ES_GROUPS[state.role] || ES_GROUPS.em) {
      body.append(el("h4", null, L(ES_GROUP_NAME[g])));
      const grid = el("div", "esacts");
      for (const [k, title, what] of ES_ACTIONS[g]) {
        const b = el("button", "esact"); b.type = "button"; b.dataset.action = k;
        b.append(el("b", null, L(title)), el("span", null, L((state.role === "pm" && ES_PRODUCT[k]) || what)));
        b.onclick = ES_INPUT[k] ? () => esAsk(b, k, title) : () => estadoAction(k, title, b);
        grid.append(b);
      }
      body.append(grid);
    }
    body.append(el("div", "jnote", L("status.each_one_opens_task_p", { p: d.project })));
    return box;
  },
  context(d) {
    const c = d.context, { box, body } = pvBox("file", L("status.context_health"), null, c.linked && c.checkedAt ? L("status.checked", { a: ago(c.checkedAt) }) : "");
    const head = el("div", "esline"); head.append(extLink(c.url, c.title || c.url));
    const view = el("button", "linkbtn"); view.type = "button"; view.append(oct("eye"), document.createTextNode(L("common.view_context"))); view.onclick = () => openContextView(d.project);
    head.append(view); body.append(head);
    if (!c.checkedAt) body.append(el("div", "jnote", L("common.no_local_copy_yet_press")));
    if (c.error) body.append(el("div", "jnote", L("status.last_check_failed_e", { e: c.error })));
    body.append(el("h4", null, L("status.failing_links_n", { n: c.failing.length })));
    if (!c.failing.length) body.append(el("div", "jnote", L("status.every_link_reads_fine")));
    for (const f of c.failing) { const r = el("div", "jissue"); r.append(el("div", "jsum", f.title), el("div", "pvby", f.error)); body.append(r); }
    const miss = c.missingEpics;
    if (d.overview?.epics?.fromDoc) { /* the document's epics are the project: the other open ones are other projects' */ } else if (miss?.length) {
      // A long list folds: the count is what matters at a glance.
      const more = esMore(L("status.epics_document_doesnt_mention_n", { n: miss.length }), miss.map((e) => pvIssue({ ...e, status: L("common.epic"), category: "new" })));
      more.open = miss.length <= 3; body.append(more);
    } else {
      body.append(el("h4", null, L("status.epics_document_doesnt_mention")));
      body.append(el("div", "jnote", !miss ? (d.jira.linked ? L("status.checked_once_there_local_copy") : L("status.link_jira_project_check")) : L("status.every_open_epic_document")));
    }
    return box;
  },
  prs(d) {
    const p = d.prs;
    const { box, body } = pvBox("git-pull-request", "PRs", p.error ? null : p.flagged.length, p.error ? "" : L("status.n_open_d_days_without", { n: p.open, d: p.days }));
    if (p.error) { body.append(el("div", "jnote", p.error)); return box; }
    if (!p.repos?.length) body.append(el("div", "jnote", L("status.p_no_github_repos_gh", { p: d.project })));
    else if (!p.flagged.length) body.append(el("div", "jnote", L("status.no_open_pr_d_days", { d: p.days })));
    for (const x of p.flagged) {
      const row = el("div", "jissue"), top = el("div", "jtop");
      const a = extLink(x.url, `${String(x.repo).split("/")[1] || x.repo}#${x.number}`, "jkey");
      top.append(a);
      if (x.draft) top.append(el("span", "jstat new", L("common.draft")));
      if (x.noReview) top.append(el("span", "pvtag attention", L("status.no_review")));
      if (x.noKey) top.append(el("span", "pvtag attention", L("status.no_key_k", { k: p.jiraKey })));
      if (x.noTicket) top.append(el("span", "pvtag attention", x.ticket ? L("status.ticket_not_found_k", { k: x.ticket }) : L("status.no_ticket")));
      if (x.old) top.append(el("span", "pvtag " + (x.ageDays >= 2 * p.days ? "danger" : "attention"), L("status.n_days", { n: x.ageDays })));
      top.append(el("span", "jmeta", [x.author, x.idleDays != null && L("status.last_change", { a: pvAgo(Date.now() - x.idleDays * 86_400_000) })].filter(Boolean).join(" · ")));
      row.append(top, el("div", "jsum", x.title));
      body.append(row);
    }
    for (const n of p.notes || []) body.append(el("div", "jnote", n));
    return box;
  },
};
// A Claude action: the server writes the data into estado/<project>-<hex>/, then a task starts with a short message.
// `sprint`: the one picked in the sprint health section, for the actions about one sprint.
async function estadoAction(action, title, btn, sprint = "", input = "") {
  if (btn.disabled) return;
  const project = proProject, was = [...btn.childNodes];
  btn.disabled = true; btn.replaceChildren(el("b", null, L(title)), el("span", null, L("common.gathering")));
  try {
    const g = await api("/api/estado/prepare", { project, action, ...(sprint && { sprint }), ...(input && { input }) });
    const { id } = await api("/api/chats", { project, repo: "", title: g.title, estado: g.id, text: g.text, mode: prefs.mode, ...newModel() });
    toast(L("status.x_new_task_p", { x: L(title), p: project }));
    await refreshState(); openChat(id); location.hash = id;
  } catch (e) { toast(e.message, 6000, "error"); }
  finally { btn.disabled = false; btn.replaceChildren(...was); }
}
// EM / PM: Calidad and MCP y skills (for developers) go below and start folded, once; back to DEV or QA they open again.
function estadoRoleDefaults() {
  const mgr = esManager(), was = localStorage.getItem("panelRoleFolded") === "1";
  if (mgr === was) return;
  for (const k of ["qual", "ext"]) { const d = document.querySelector(`details.sb[data-k="${k}"]`); if (d) d.open = !mgr; }
  if (mgr) localStorage.setItem("panelRoleFolded", "1"); else localStorage.removeItem("panelRoleFolded");
}
new MutationObserver(estadoRoleDefaults).observe(document.body, { attributes: true, attributeFilter: ["data-role"] });

