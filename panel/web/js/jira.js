// ---------- Jira (right sidebar, per project) ----------
// What it lists: the current sprint (done included), what is open, or what is done. Always grouped by status.
let jiraScope = localStorage.getItem("panelJiraScope") === "mine" ? "mine" : "open";
let jiraSprint = localStorage.getItem("panelJiraSprint") === "1";
let jiraFor = null, jiraSeq = 0; // project the box shows
// Search and filters on top of the list. Text and epic are per panel project and last while the page is open;
// the view is remembered.
let jiraQ = "", jiraOpenCat = localStorage.getItem("panelJiraOpenCat") === "done" ? "done" : "", jiraQTimer = 0;
const jiraView = () => (jiraSprint ? "sprint" : jiraOpenCat || "open");
const jiraFold = JSON.parse(localStorage.getItem("panelJiraFold") || "{}"); // status -> open, once you fold or unfold it
let jiraOpenKey = ""; // the ticket whose actions are in sight, kept when the list is read again
let jiraForm = null; // { project, el }: the new ticket being written, too
const jiraMaking = new Map(); // token -> { project, summary }: tickets being created, at the top of the list
const jiraEpics = new Map(); // panel project -> epic key, or "all": the whole Jira project, not only the document's epics
let jiraFromDoc = false; // the project's document lists its epics: the list shows only their tickets
let jiraOrder = []; // the project's statuses as its board shows them, left to right
// Where a status goes: its place in the board; one it doesn't know, after those, by category.
const statusRank = (name, category) => { const n = jiraOrder.findIndex((x) => flowKey(x) === flowKey(name)); return n >= 0 ? n : jiraOrder.length + ({ new: 0, indeterminate: 1, done: 2 }[category] ?? 0); };
const jiraFiltered = () => !!(jiraQ.trim() || jiraEpics.get(jiraFor) || jiraScope === "mine");
async function refreshJira(fresh) {
  document.querySelectorAll("#jira .jscope[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === jiraView())));
  $("#jiraMine").setAttribute("aria-pressed", String(jiraScope === "mine"));
  const box = $("#jiraBody");
  const cur = sideChat();
  if (!cur) { box.replaceChildren(el("div", "jnote", L("common.open_task_see_jira"))); return; }
  const project = cur.project, seq = ++jiraSeq;
  if (jiraFor !== project) { box.replaceChildren(loading(L("common.loading"))); jiraQ = ""; $("#jiraQ").value = ""; }
  jiraFor = project;
  const epic = jiraEpics.get(project) || "";
  const filt = (jiraQ.trim() ? "&q=" + encodeURIComponent(jiraQ.trim()) : "") + (epic ? "&epic=" + encodeURIComponent(epic) : "") + (!jiraSprint && jiraOpenCat ? "&cat=" + jiraOpenCat : "");
  setBusy($("#jiraRefresh"), box, true);
  // Each ticket picks its main action from the team's workflow, so it is read first.
  const flow = loadFlow(project).catch(() => {});
  let j;
  try { j = await api(`/api/jira?project=${encodeURIComponent(project)}&scope=${jiraScope}${jiraSprint ? "&sprint=1" : ""}${filt}${fresh ? "&fresh=1" : ""}`).finally(() => seq === jiraSeq && setBusy($("#jiraRefresh"), box, false)); }
  catch (e) {
    if (seq !== jiraSeq) return;
    const again = el("button", "linkbtn", L("jira.try_again")); again.type = "button"; again.onclick = () => refreshJira(true);
    const n = el("div", "jnote", e.message + " "); n.append(again); box.replaceChildren(n); return;
  }
  await flow;
  if (sideChat()?.project !== project || seq !== jiraSeq) return; // switched task meanwhile
  if (!j.configured) { setJiraStatus({ configured: false }); return; }
  $("#jira").classList.toggle("unlinked", !j.linked);
  $("#jiraFilters").hidden = $("#jiraAdd").hidden = !j.linked;
  if (j.linked) {
    const sel = $("#jiraEpic"), epics = j.epics || [];
    sel.replaceChildren(new Option(L(j.fromDoc ? "jira.project_epics" : epic ? "jira.all_epics" : "common.epics"), ""), ...epics.map((e) => new Option(`${e.key} · ${e.summary}`, e.key)), ...(j.fromDoc ? [new Option(L("jira.everything_k", { k: j.linked }), "all")] : []));
    jiraFromDoc = !!j.fromDoc;
    // An epic that was closed or moved meanwhile: the filter goes away with it.
    if (epic && !(epic === "all" && j.fromDoc) && !epics.some((e) => e.key === epic)) { jiraEpics.delete(project); return refreshJira(); }
    sel.value = jiraEpics.get(project) || ""; sel.hidden = !epics.length; sel.classList.toggle("on", !!sel.value);
  }
  $("#cntJira").hidden = !j.linked || !!j.error; $("#cntJira").textContent = String(j.issues?.length ?? 0);
  if (j.error && !j.linked) { box.replaceChildren(el("div", "jnote", j.error)); return; }
  jrAround(project, j);
  if (!j.linked) {
    const sel = el("select", "input"); sel.setAttribute("aria-label", L("jira.jira_project"));
    sel.append(new Option(L("jira.pick_jira_project"), ""), ...j.projects.map((p) => new Option(`${p.key} · ${p.name}`, p.key)).sort((a, b) => a.text.localeCompare(b.text, LANG, { sensitivity: "base", numeric: true })));
    const ok = el("button", "btn sm", L("common.link")); ok.type = "button";
    ok.onclick = async () => {
      if (!sel.value) return toast(L("jira.pick_project"), "warning");
      try { await api("/api/jira/link", { project, key: sel.value }); toast(`${project} → ${sel.value}`); refreshJira(true); } catch (e) { toast(e.message, "error"); }
    };
    const row = el("div", "jrow"); row.append(sel, ok);
    box.replaceChildren(el("div", "jnote", L("common.p_no_jira_project_yet", { p: project })), row); return;
  }
  const list = el("div", "jlist"), note = (text, ...more) => { const n = el("div", "jnote", text); n.append(...more); return n; };
  if (jiraSprint && !j.error) list.append(note(j.sprints?.length
    ? j.sprints.map((x) => x.end ? L("jira.s_ends_d", { s: x.name, d: new Date(x.end).toLocaleDateString(LANG, { day: "numeric", month: "short" }) }) : x.name).join(" · ")
    : L("common.no_sprint_running")));
  if (j.error) list.append(note(j.error));
  else if (!j.issues.length) {
    const clear = el("button", "linkbtn", L("jira.clear_filters")); clear.type = "button";
    clear.onclick = () => { jiraQ = ""; $("#jiraQ").value = ""; jiraEpics.delete(project); jiraScope = "open"; localStorage.setItem("panelJiraScope", jiraScope); refreshJira(); };
    list.append(jiraFiltered() ? note(L("jira.nothing_matches_search_filters"), " ", clear)
      : note(L(jiraSprint ? "jira.no_issues_current_sprint" : jiraOpenCat ? "jira.there_no_done_issues" : "jira.no_open_issues")));
  }
  // One group per status, in the order of the board's columns.
  const groups = new Map(); jiraOrder = j.order || [];
  for (const i of j.issues) { if (!groups.has(i.status)) groups.set(i.status, []); groups.get(i.status).push(i); }
  for (const [status, issues] of [...groups].sort(([a, [x]], [b, [y]]) => statusRank(a, x.category) - statusRank(b, y.category))) {
    const g = el("details", "jgroup"), head = el("summary"), key = flowKey(status);
    head.append(oct("chevron-down"), el("span", "jstat " + issues[0].category, status), el("span", "counter num", String(issues.length)));
    head.title = flowStep(project, status)?.meaning || ""; // what this status means for the team
    g.append(head);
    g.open = jiraFold[key] ?? !(jiraSprint && issues[0].category === "done");
    head.addEventListener("click", () => { jiraFold[key] = !g.open; localStorage.setItem("panelJiraFold", JSON.stringify(jiraFold)); });
    list.append(g);
    for (const i of cmtFirst(issues)) {
      const row = jrRow(i, project);
      g.append(row);
      qaDecorateRow(row, i, project); // role QA: "Listo para probar" and the e2e buttons (its own block below)
    }
  }
  if (j.more) list.append(note(L("jira.there_more_than_fit_here")));
  list.prepend(...[...jiraMaking.values()].filter((m) => m.project === project).map((m) => makingRow(m.summary)));

  if (jiraForm?.project !== project || jiraForm.key !== j.linked) jiraForm = { project, key: j.linked, el: newIssueForm(project, j.linked) };
  $("#jiraAdd").setAttribute("aria-expanded", String(!jiraForm.el.hidden));
  // Reading the list again must not take the cursor out of the ticket being written.
  const typing = jiraForm.el.contains(document.activeElement) && document.activeElement;
  const back = jrKeep(box);
  box.replaceChildren(jiraForm.el, list);
  if (typing) typing.focus(); else if (back) back();
  qaAfterJira(list, project, fresh);
  devPrsAfterJira(list, project, fresh); // the other roles: how each open ticket's PRs are doing (jira-prs.js)
}
// A ticket's type as a small Jira-like glyph (bug, story, task…), muted: it only tells, the name is in the tooltip.
const JTYPE = {
  bug: '<rect x="2" y="2" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="2.6"/>',
  story: '<path d="M4 1.75h8c.41 0 .75.34.75.75v11.4a.5.5 0 0 1-.8.4L8 11.3l-3.95 3a.5.5 0 0 1-.8-.4V2.5c0-.41.34-.75.75-.75Z"/>',
  task: '<rect x="2" y="2" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="m5 8.2 2 2 4-4.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  subtask: '<rect x="1.75" y="1.75" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="6.25" y="6.25" width="8" height="8" rx="1.5"/>',
  epic: '<path d="M9.3 1.2 3.4 8.9a.5.5 0 0 0 .4.8h3.1l-1.1 4.9c-.1.5.5.8.8.4l5.9-7.7a.5.5 0 0 0-.4-.8H9l1.1-4.9c.1-.5-.5-.8-.8-.4Z"/>',
  other: '<rect x="2" y="2" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/>',
};
function jiraTypeIcon(type) {
  const t = String(type || "").toLowerCase();
  const kind = /sub/.test(t) ? "subtask" : /bug|error|defect|fallo|incid/.test(t) ? "bug" : /stor|histori/.test(t) ? "story"
    : /epic|épica/.test(t) ? "epic" : /task|tarea|tasca|spike|chore/.test(t) ? "task" : "other";
  const s = document.createElementNS(SVGNS, "svg");
  s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("class", "jtype jt-" + kind); s.setAttribute("role", "img"); s.setAttribute("aria-label", type || kind);
  s.innerHTML = `<title></title>${JTYPE[kind]}`; s.firstChild.textContent = type || ""; // constant markup; the name only as text
  return s;
}
// A ticket being created: a row at the top of the Jira list until Jira answers.
function makingRow(summary) {
  const row = el("div", "jissue making"); row.setAttribute("role", "status"); row.setAttribute("aria-busy", "true");
  const top = el("div", "jtop"); top.append(oct("sync", "spin"), document.createTextNode(L("jira.creating_jira")));
  row.append(top, el("div", "jsum", summary));
  return row;
}
function newIssueForm(project, linked) {
  const form = el("div", "jnew"); form.hidden = true;
  const sum = el("input", "input"); sum.placeholder = L("common.title"); sum.setAttribute("aria-label", L("jira.issue_title"));
  const desc = el("textarea", "input"); desc.rows = 3; desc.placeholder = L("common.description_optional"); desc.setAttribute("aria-label", L("common.description"));
  const btn = (label, cls, fn) => { const b = el("button", "btn sm" + cls, label); b.type = "button"; b.onclick = fn; return b; };
  const extra = jrFields(project); // its type and epic
  const create = async (thenGive) => {
    if (!sum.value.trim()) return toast(L("common.give_title"), "warning");
    const all = form.querySelectorAll("button"); all.forEach((b) => (b.disabled = true));
    // In sight while Jira answers: the ticket in the list and, to give it to Claude, its task on the left.
    const summary = sum.value.trim(), token = crypto.randomUUID().replace(/-/g, "");
    jiraMaking.set(token, { project, summary }); form.hidden = true;
    $("#jiraBody .jlist")?.prepend(makingRow(summary));
    if (thenGive) pendingSet(token, { project, title: summary });
    try {
      const made = await api("/api/jira/create", { project, summary, description: desc.value.trim(), ...(extra && extra.value()) });
      toast(L("common.x_created", { x: made.key }));
      jiraForm = null; jiraMaking.delete(token);
      if (jiraFromDoc && !(extra && extra.value().epic) && jiraFor === project && !jiraEpics.get(project)) jiraEpics.set(project, "all"); // it has no epic yet: keep it in sight
      refreshJira(true);
      if (thenGive) { pendingSet(token, { key: made.key }); await giveToClaude({ key: made.key, summary, status: "", url: made.url }, null, token); }
    } catch (e) {
      toast(e.message, 6000, "error"); jiraMaking.delete(token); form.hidden = false; all.forEach((b) => (b.disabled = false)); refreshJira();
    } finally { if (pendingTasks.has(token)) pendingSet(token, null); }
  };
  const btns = el("div", "jbtns");
  btns.append(btn(L("jira.create") + linked, " primary", () => create(false)), btn(L("common.create_give_claude"), "", () => create(true)), btn(L("common.cancel"), "", () => { jiraForm = null; refreshJira(); $("#jiraAdd").focus(); }));
  form.append(...[sum, desc, extra && extra.box, btns].filter(Boolean));
  return form;
}
$("#jiraAdd").onclick = () => {
  if (!jiraForm) return;
  const f = jiraForm.el; f.hidden = !f.hidden; $("#jiraAdd").setAttribute("aria-expanded", String(!f.hidden));
  if (!f.hidden) f.querySelector("input").focus();
};
