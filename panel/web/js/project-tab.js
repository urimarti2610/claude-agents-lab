// ---------- Proyecto tab: blockers, epics, QA, sprint, context, PRs and Claude actions, by role ----------
// What it shows, and in which order, comes from the role select in the top bar. A DEV gets the short version.
const PRO_ORDER = {
  dev: ["sprint", "blocked", "epics", "create"],
  qa: ["qa", "blocked", "epics", "create"],
  em: ["sprint", "flow", "blocked", "actions", "prs", "epics", "qa", "context", "create"],
  pm: ["epics", "sprint", "flow", "actions", "context", "blocked", "create"],
};
const PRO_OPEN = { dev: 3, qa: 3, em: 4, pm: 4 }; // how many start open: what matters most to each role
const proRole = () => (PRO_ORDER[state?.role] ? state.role : null);
// The tab that opens when you never picked one: a DEV starts in Detalles, the rest in Proyecto.
const firstTab = () => (soloMode() ? "ctx" : proRole() && state.role !== "dev" ? "pro" : "det");
let proProject = null, proData = null, proKey = "", proSeq = 0;
const proCache = new Map(); // "<role kind>:<project>" -> data, shown at once while it's read again
const proFold = JSON.parse(localStorage.getItem("panelProFold") || "{}"); // section -> open, once you fold or unfold it
let pvDraft = {}; // the create form, kept while refreshing
const pvDate = (d) => new Date(d).toLocaleDateString(LANG, { day: "numeric", month: "short", ...(new Date(d).getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
function pvAgo(d) {
  const days = Math.floor((Date.now() - new Date(d)) / 86_400_000);
  return days < 1 ? L("common.today") : days === 1 ? L("project_tab.yesterday") : L("common.n_days_ago", { n: days });
}
// The project the sections below act on. A ticket half written waits for you in its own.
const pvDrafts = new Map();
function proOn(project) {
  if (proProject === project) return;
  pvDrafts.set(proProject, pvDraft); pvDraft = pvDrafts.get(project) || {}; proProject = project;
}
async function refreshProject(fresh) {
  const role = proRole();
  if (!role || sbTab !== "pro") return;
  const box = $("#proBody"), project = sideChat()?.project;
  $("#proTri").hidden = !project || !esManager();
  if (!project) { proKey = ""; $("#proSub").textContent = ""; box.replaceChildren(el("div", "jnote", L("project_tab.open_task_see_project"))); return; }
  // No document, no project to show: what it is and how to add it, left alone while nothing changes (you may be typing).
  const empty = !!state.sharedDocs && !state.sharedDocs[project];
  $("#proRefresh").hidden = empty;
  if (empty) {
    const k = `empty:${project}:${!!jiraStatus.configured}`;
    $("#proTri").hidden = true; proSeq++;
    if (proKey !== k) { proOn(project); proData = null; proKey = k; $("#proSub").textContent = project; setBusy($("#proRefresh"), box, false); box.replaceChildren(proEmpty(project)); }
    return;
  }
  const key = `${role === "qa" ? "overview" : role === "dev" || role === "pm" ? "light" : "status"}:${project}`, seq = ++proSeq;
  if (proKey !== key) {
    proData = proCache.get(key) || null;
    if (!proData) { $("#proSub").textContent = project; box.replaceChildren(loading(L("common.loading"))); }
  }
  proOn(project); proKey = key;
  if (proData) renderProject();
  setBusy($("#proRefresh"), box, true);
  let d;
  try {
    const q = `?project=${encodeURIComponent(project)}${fresh ? "&fresh=1" : ""}`;
    if (role !== "qa") d = await api("/api/estado" + q + (role === "dev" || role === "pm" ? "&light=1" : ""));
    else {
      // QA only needs Jira: same shape as the status, without the sprint, the PRs or the context.
      const o = await api("/api/jira/overview" + q);
      d = { project, jira: { configured: o.configured, linked: o.linked }, overview: o.configured && o.linked ? o : null };
    }
  } catch (e) { if (seq === proSeq) box.replaceChildren(el("div", "jnote", e.message)); return; }
  finally { if (seq === proSeq) setBusy($("#proRefresh"), box, false); }
  proCache.set(key, d);
  if (seq !== proSeq) return;
  proData = d; renderProject();
}
// The project document to start from: the sections the panel understands, and what goes in each.
const proTemplate = () => `## Repos
org/repo

## Team
- ${L("project_tab.link_team_page")}

## Epics
- ${L("project_tab.link_each_jira_epic")}

## Links
- ${L("project_tab.links_design_documentation")}`;
function proEmpty(project) {
  const box = el("div", "proempty"), steps = el("ol");
  const btn = (icon, label, fn, cls = "") => { const b = el("button", "btn sm" + cls); b.type = "button"; b.append(oct(icon), document.createTextNode(label)); b.onclick = () => fn(b); return b; };
  const step = (title, text, ...more) => { const li = el("li"); li.append(el("b", null, title), el("p", null, text), ...more); steps.append(li); };
  box.append(el("h3", null, L("project_tab.p_no_project_document_yet", { p: project })),
    el("p", null, L("project_tab.confluence_page_projects_links_repos")), steps);
  if (!jiraStatus.configured) step(L("project_tab.connect_jira"), L("project_tab.panel_reads_confluence_jira_same"), btn("plug", L("common.connect_jira"), () => $("#jiraBtn").click()));
  step(L("project_tab.create_page_confluence"), L("project_tab.one_section_per_topic_links"),
    btn("pencil", L("newdoc.create_answering_questions"), () => openNewDoc(project), " primary"), el("pre", null, proTemplate()), btn("copy", L("project_tab.copy_example"), async () => {
      try { await navigator.clipboard.writeText(proTemplate()); toast(L("project_tab.example_copied"), 2500, "success"); } catch (e) { toast(e.message, "error"); }
    }));
  const add = () => btn("plus", L("project_tab.link_document"), (b) => b.replaceWith(docEditor(project, null, (ok) => { if (!ok) box.querySelector(".plink")?.replaceWith(add()); })));
  step(L("project_tab.paste_link_here"), L("project_tab.panel_downloads_keeps_up_date"), add());
  return box;
}
// The sections of a project's status in a role's order; the first ones open. Also in the team's page (camino.js).
function proBoxes(d, role) {
  const boxes = PRO_ORDER[role].map((k, i) => {
    const b = k === "context" && !d.context.linked ? null : esSections[k] ? esSections[k](d) : d.overview && (k !== "qa" || d.overview.qa) ? pvSections[k](d.overview) : null;
    if (!b) return null;
    b.open = proFold[k] ?? i < PRO_OPEN[role]; b.dataset.sec = k;
    b.firstElementChild.addEventListener("click", () => { proFold[k] = !b.open; localStorage.setItem("panelProFold", JSON.stringify(proFold)); });
    return b;
  }).filter(Boolean);
  if (d.jira.error) boxes.unshift(el("div", "jnote", d.jira.error));
  return boxes;
}
function renderProject() {
  const d = proData, box = $("#proBody"), role = proRole();
  if (!d || !role) return;
  // Redrawing must not take the cursor out of the ticket being written: its text is kept in pvDraft.
  const typing = box.contains(document.activeElement) && document.activeElement.dataset.f;
  $("#proSub").textContent = d.jira.linked ? L("project_tab.p_jira_project_k", { p: proProject, k: d.jira.linked }) : proProject;
  const boxes = proBoxes(d, role);
  if (role === "qa" && !d.overview) boxes.push(el("div", "jnote", d.jira.configured ? L("common.p_no_jira_project_yet", { p: proProject }) : L("common.jira_not_connected")));
  box.replaceChildren(...boxes);
  if (typing) box.querySelector(`[data-f="${typing}"]`)?.focus();
}
$("#proRefresh").onclick = () => refreshProject(true);
$("#proTri").onclick = () => openTriage(proProject);
// Changing the role redraws the tab for the new role, or leaves it if it's gone.
new MutationObserver(() => {
  estadoRoleDefaults();
  if (sbTab === "pro") proRole() ? refreshProject() : setSbTab("det");
}).observe(document.body, { attributes: true, attributeFilter: ["data-role"] });
function pvIssue(i, extra = [], meta = []) {
  const row = el("div", "jissue");
  const top = el("div", "jtop");
  const key = el("a", "jkey", i.key); key.href = i.url; key.target = "_blank"; key.rel = "noopener noreferrer";
  top.append(jiraTypeIcon(i.type), key, el("span", "jstat " + i.category, i.status), ...extra, el("span", "jmeta", meta.filter(Boolean).join(" · ")));
  row.append(top, el("div", "jsum", i.summary));
  return row;
}
function pvBox(icon, title, count, aside) {
  const box = el("details", "pvbox"), h = el("summary");
  h.append(oct("chevron-down"), oct(icon), document.createTextNode(title));
  if (count != null) h.append(el("span", "counter num", String(count)));
  if (aside) h.append(el("small", null, aside));
  const body = el("div", "pvbody");
  box.append(h, body);
  return { box, body };
}
const pvSections = {
  blocked(d) {
    const b = d.blocked, { box, body } = pvBox("stop", L("project_tab.blockers"), b.error ? null : b.issues.length, L("project_tab.flagged_blocked_unresolved_issue"));
    if (b.error) body.append(el("div", "jnote", b.error));
    else if (!b.issues.length) body.append(el("div", "jnote", L("project_tab.nothing_blocked_right_now")));
    for (const i of b.issues) {
      const tags = i.flagged ? [el("span", "pvtag danger", L("project_tab.impediment"))] : [];
      const row = pvIssue(i, tags, [i.assignee || L("common.unassigned"), i.since && L("project_tab.since_d", { d: pvDate(i.since), a: pvAgo(i.since) })]);
      if (i.by.length) {
        const by = el("div", "pvby"); by.append(document.createTextNode(L("project_tab.blocked")));
        for (const x of i.by) {
          const a = el("a", null, x.key); a.href = x.url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.title = `${x.summary} · ${x.status}`;
          by.append(a);
        }
        row.append(by);
      }
      body.append(row);
    }
    return box;
  },
  epics(d) {
    const e = d.epics, late = e.items.filter((x) => x.warn).length;
    const closed = e.items.filter((x) => x.category === "done"), open = e.items.filter((x) => x.category !== "done");
    const { box, body } = pvBox("tasklist", L("common.epics"), e.error ? null : e.items.length, late ? L("project_tab.n_overdue_risk", { n: late }) : e.fromDoc ? L("project_tab.documents_their_progress") : L("project_tab.open_their_progress"));
    if (e.error) body.append(el("div", "jnote", e.error));
    else if (!open.length) body.append(el("div", "jnote", L("project_tab.there_no_open_epics")));
    const progress = (done, total, label) => {
      const pct = total ? Math.round(100 * done / total) : 0;
      const prog = el("div", "pvprog"), bar = el("div", "bar"), fill = el("i");
      fill.style.width = pct + "%"; bar.append(fill);
      bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100"); bar.setAttribute("aria-valuenow", String(pct));
      bar.setAttribute("aria-label", label);
      prog.append(bar, el("span", "num", total ? L("project_tab.d_t_done_p", { d: done, t: total, p: pct }) : L("project_tab.no_tickets")));
      return prog;
    };
    // The document's epics are the whole project: how far it is, closed ones included.
    if (e.fromDoc && e.items.length > 1) {
      const all = el("div", "pvall"), sum = (k) => e.items.reduce((n, x) => n + x[k], 0);
      all.append(el("b", null, L("project_tab.whole_project")), progress(sum("done"), sum("total"), L("project_tab.progress_x", { x: proProject })));
      body.append(all);
    }
    const epicRow = (x) => {
      const tags = x.warn === "late" ? [el("span", "pvtag danger", L("project_tab.overdue"))] : x.warn === "risk" ? [el("span", "pvtag attention", L("project_tab.risk"))] : [];
      const when = x.due && (x.dueKind === "target" ? L("project_tab.target_d", { d: pvDate(x.due) }) : L("project_tab.due_d", { d: pvDate(x.due) }));
      const row = pvIssue(x, tags, [when]);
      row.append(progress(x.done, x.total, L("project_tab.progress_x", { x: x.key })));
      return row;
    };
    body.append(...open.slice(0, 5).map(epicRow));
    if (open.length > 5) body.append(esMore(L("project_tab.n_more_epics", { n: open.length - 5 }), open.slice(5).map(epicRow)));
    if (closed.length) body.append(esMore(L("project_tab.closed_n", { n: closed.length }), closed.map(epicRow)));
    return box;
  },
  qa(d) {
    const q = d.qa, { box, body } = pvBox("check-circle", L("project_tab.qa"), q.error ? null : q.issues.length, q.statuses?.length ? L("project_tab.statuses_s", { s: q.statuses.join(", ") }) : "");
    if (q.error) { body.append(el("div", "jnote", q.error)); return box; }
    if (!q.statuses.length) body.append(el("div", "jnote", L("project_tab.k_s_workflow_no_code", { k: d.linked })));
    else body.append(el("div", "muted", L("project_tab.ready_qa_all_prs_merged")));
    if (q.prsError) body.append(el("div", "jnote", L("project_tab.prs_couldnt_checked_m", { m: q.prsError })));
    else if (q.statuses.length && !q.issues.length) body.append(el("div", "jnote", L("project_tab.nothing_waiting_qa")));
    const prs = (i) => i.prs?.length ? i.prs.map((p) => `${String(p.repo).split("/").pop()}#${p.number}` + (p.state === "MERGED" ? "" : ` (${p.state === "OPEN" ? L("project_tab.open") : p.state})`)).join(", ") : i.prs && L("common.no_linked_pr");
    const row = (i) => pvIssue(i, [], [i.assignee || L("common.unassigned"), i.since && L("project_tab.since_d", { d: pvDate(i.since), a: pvAgo(i.since) }), prs(i)]);
    // With the team's workflow, one group per status, in its order.
    if (q.groups) for (const g of q.groups) {
      const of = q.issues.filter((i) => flowKey(i.status) === flowKey(g.status));
      body.append(el("h4", null, `${g.status} (${of.length})`), ...(g.meaning ? [el("div", "muted", g.meaning)] : []), ...of.map(row));
    } else body.append(...q.issues.map(row));
    if (q.waiting?.length) body.append(esMore(L("project_tab.those_statuses_waiting_their_prs", { n: q.waiting.length }), q.waiting.map(row)));
    const done = L("project_tab.done_last_n_days", { n: q.recentDays || 14 }) + ` (${q.done.length})`;
    if (q.done.length) body.append(esMore(done, q.done.map((i) => pvIssue(i, [], [i.assignee || L("common.unassigned"), i.since && pvDate(i.since)]))));
    else body.append(el("h4", null, done), el("div", "jnote", L("project_tab.nothing_finished_these_days")));
    return box;
  },
  create(d) {
    const { box } = pvBox("plus", L("project_tab.create_ticket"), null, L("project_tab.k_assigned", { k: d.linked }));
    box.querySelector(".pvbody").remove();
    const c = d.create, form = el("div", "pvform");
    if (c.error) { form.append(el("div", "jnote wide", c.error)); box.append(form); return box; }
    const field = (label, input, wide) => { const f = el("label", "field" + (wide ? " wide" : "")); f.append(document.createTextNode(label), input); return f; };
    const type = el("select", "input");
    for (const t of c.types) type.append(new Option(t.name, t.id));
    // QA files bugs; everyone else starts from a task.
    const want = state.role === "qa" ? /^(bug|error|fallo)$/i : /^(task|tarea)$/i;
    type.value = c.types.find((t) => t.id === pvDraft.type)?.id || c.types.find((t) => want.test(t.name))?.id || c.types[0]?.id || "";
    const epic = el("select", "input");
    epic.append(new Option(L("common.no_epic"), ""), ...c.epics.map((e) => new Option(`${e.key} · ${e.summary}`, e.key)));
    const sum = el("input", "input"); sum.maxLength = 250; sum.autocomplete = "off";
    const desc = el("textarea", "input"); desc.rows = 3; desc.maxLength = 5000;
    // With epics in the project's document, only their tickets are shown: the only one is picked, and it says what happens without one.
    const only = d.epics.fromDoc && c.epics.length === 1 ? c.epics[0].key : "";
    epic.value = pvDraft.epic === "" || c.epics.some((e) => e.key === pvDraft.epic) ? pvDraft.epic : only;
    sum.value = pvDraft.summary || ""; desc.value = pvDraft.description || "";
    type.onchange = () => (pvDraft.type = type.value); epic.onchange = () => (pvDraft.epic = epic.value);
    sum.oninput = () => (pvDraft.summary = sum.value); desc.oninput = () => (pvDraft.description = desc.value);
    type.dataset.f = "type"; epic.dataset.f = "epic"; sum.dataset.f = "sum"; desc.dataset.f = "desc";
    const go = el("button", "btn primary", L("project_tab.create_k", { k: d.linked })); go.type = "button";
    go.onclick = async () => {
      if (!sum.value.trim()) { sum.focus(); return toast(L("common.give_title"), "warning"); }
      const project = proProject;
      go.disabled = true;
      try {
        const made = await api("/api/jira/create", { project, summary: sum.value.trim(), description: desc.value.trim(), type: type.value, epic: epic.value });
        toast(L("common.x_created", { x: made.key }));
        sum.value = ""; desc.value = ""; pvDraft.summary = pvDraft.description = "";
        if (pageNow.name === "camino") refreshCamino(true); else refreshProject(true);
        if (jiraFor === project) refreshJira(true);
      } catch (e) { toast(e.message, 6000, "error"); }
      finally { go.disabled = false; }
    };
    const btns = el("div", "jbtns wide"); btns.append(go);
    form.append(field(L("common.type"), type), field(L("project_tab.epic_optional"), epic), ...(d.epics.fromDoc ? [el("p", "pvhint", L("camino.epic_hint"))] : []), field(L("common.title"), sum, true), field(L("common.description_optional"), desc, true), btns);
    box.append(form);
    return box;
  },
};
