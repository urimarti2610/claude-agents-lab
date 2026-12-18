// ---------- Triaje: the team board's backlog (Preferences → Equipo → Tablero del equipo) ----------
const TRI_GAP = { epic: "common.no_epic", estimate: "triage.not_estimated_2", criteria: "triage.no_acceptance_criteria_2", description: "triage.no_description_2", assignee: "common.unassigned" };
const TRI_FILTERS = [["all", "common.all"], ["new", "triage.new_7_days"], ["epic", "common.no_epic"], ["estimate", "triage.not_estimated_2"], ["criteria", "triage.no_criteria"], ["assignee", "common.unassigned"]];
let triData = null, triFilter = "all", triProject = "", triSeq = 0;
async function loadBoards() {
  const sel = $("#pBoard"), cur = state.teamBoard;
  sel.replaceChildren(new Option(L("common.none"), ""));
  if (cur) sel.append(new Option(cur.name, cur.id));
  sel.value = cur?.id || "";
  $("#pBoardOpen").hidden = !cur;
  try {
    const r = await fetch("/api/triage/boards").then((x) => x.json());
    const opts = (r.boards || []).map((b) => new Option(`${b.name}${b.project ? " · " + b.project : ""}`, String(b.id)));
    sel.replaceChildren(new Option(L("common.none"), ""), ...opts);
    if (cur && !opts.some((o) => o.value === String(cur.id))) sel.append(new Option(cur.name, cur.id));
    sel.value = cur?.id || "";
  } catch {}
}
$("#pBoard").onchange = async (e) => {
  try { const r = await api("/api/triage/board", { id: e.target.value }); state.teamBoard = r.board; toast(r.board ? L("triage.team_board_b", { b: r.board.name }) : L("triage.no_team_board"), 3000, "success"); }
  catch (err) { toast(err.message, 6000, "error"); }
  $("#pBoardOpen").hidden = !state.teamBoard;
};
$("#pBoardOpen").onclick = () => { $("#prefsDlg").close(); openTriage(cm.project || state.projects[0]?.name || ""); };
function openTriage(project) {
  triProject = project; triData = null;
  $("#triBody").replaceChildren(loading(L("common.loading")));
  if (!$("#triDlg").open) $("#triDlg").showModal();
  loadTriage(false);
}
async function loadTriage(fresh) {
  const seq = ++triSeq;
  $("#triRefresh").disabled = true;
  let d;
  try { d = await fetch(`/api/triage?project=${encodeURIComponent(triProject)}${fresh ? "&fresh=1" : ""}`).then((r) => r.json()); }
  catch (e) { d = { error: e.message }; }
  $("#triRefresh").disabled = false;
  if (seq !== triSeq) return;
  triData = d;
  renderTriage();
}
function renderTriage() {
  const d = triData, body = $("#triBody"), sub = $("#triSub");
  sub.replaceChildren(); $("#triClaude").hidden = true;
  if (!d?.configured) { $("#triChips").replaceChildren(); body.replaceChildren(el("div", "jnote", L("triage.connect_jira_see_triage"))); return; }
  if (!d.board || !d.issues) {
    $("#triChips").replaceChildren();
    const go = el("button", "btn sm", L("triage.pick_team_board")); go.type = "button";
    go.onclick = () => { $("#triDlg").close(); $("#prefsBtn").click(); $("#ptTeam").click(); };
    body.replaceChildren(el("div", "tri", el("div", "jnote", d.error ? L("triage.couldnt_read_board_e", { e: d.error }) : L("triage.havent_picked_team_board_yet"))), el("div", "tri", go));
    return;
  }
  const a = el("a", null, d.board.name); a.href = d.board.url; a.target = "_blank"; a.rel = "noopener noreferrer";
  sub.append(a, document.createTextNode(" · " + L(d.board.withSprints ? "triage.n_backlog_no_sprint" : "triage.n_do", { n: d.issues.length }) + (d.skill ? " · " + L("triage.team_skill_k", { k: d.skill }) : "")));
  $("#triClaude").hidden = !d.issues.length;
  const count = (k) => k === "all" ? d.issues.length : k === "new" ? d.issues.filter((i) => i.isNew).length : d.issues.filter((i) => i.gaps.includes(k)).length;
  // Only the filters for what the team's Definition of Ready asks: without one, nothing is "missing".
  $("#triChips").replaceChildren(...TRI_FILTERS.filter(([k]) => k === "all" || k === "new" || ((d.checks || []).includes(k) && (k !== "estimate" || d.estimateField))).map(([k, label]) => {
    const b = el("button", null, `${L(label)} ${count(k)}`); b.type = "button"; b.setAttribute("aria-pressed", String(triFilter === k));
    b.onclick = () => { triFilter = k; renderTriage(); };
    return b;
  }));
  const list = d.issues.filter((i) => triFilter === "all" || (triFilter === "new" ? i.isNew : i.gaps.includes(triFilter)));
  if (!list.length) { body.replaceChildren(el("div", "tri", el("div", "jnote", L(d.issues.length ? "triage.nothing_filter" : "triage.nothing_waiting_triage")))); return; }
  body.replaceChildren(...(d.dor ? [] : [el("div", "tri", el("div", "jnote", L("triage.dor_not_defined")))]), ...list.map((i) => triRow(i, d)));
}
function triRow(i, d) {
  const row = el("div", "tri"), hd = el("div", "trihd"), a = el("a", null, i.key);
  a.href = i.url; a.target = "_blank"; a.rel = "noopener noreferrer";
  hd.append(jiraTypeIcon(i.type), a, el("span", "tsum", i.summary), el("small", null, [i.status, i.days === 0 ? L("common.today") : L(i.days === 1 ? "triage.1_day_ago" : "common.n_days_ago", { n: i.days }), i.reporter && L("triage.p", { p: i.reporter })].filter(Boolean).join(" · ")));
  const gaps = el("div", "tgaps");
  if (i.isNew) gaps.append(el("span", "tgap new", L("triage.new")));
  for (const g of i.gaps) gaps.append(el("span", "tgap", L(TRI_GAP[g])));
  if (!i.gaps.length && d.dor) gaps.append(el("span", "tgap ok", L("triage.complete")));
  const acts = el("div", "tacts");
  const change = async (action, value, ctl) => {
    ctl.disabled = true;
    try { await api("/api/triage/act", { key: i.key, action, value }); toast(L("triage.k_updated_jira", { k: i.key }), 2500, "success"); await loadTriage(true); }
    catch (e) { toast(e.message, 8000, "error"); ctl.disabled = false; }
  };
  const pick = (label, opts, cur, action) => {
    const sel = el("select", "input"); sel.setAttribute("aria-label", L(label) + " · " + i.key);
    sel.append(new Option(L(label) + "…", ""), ...opts.map(([v, t]) => new Option(t, v)));
    sel.value = cur || "";
    sel.onchange = () => { if (sel.value !== (cur || "")) change(action, sel.value, sel); };
    return sel;
  };
  if (d.priorities.length) acts.append(pick("triage.priority", d.priorities.map((p) => [p.id, p.name]), i.priorityId, "priority"));
  if (d.epics.length) acts.append(pick("common.epic", d.epics.map((e) => [e.key, `${e.key} · ${e.summary}`.slice(0, 60)]), i.epic?.key, "epic"));
  if (d.sprints.length) acts.append(pick("common.sprint", d.sprints.map((x) => [String(x.id), x.name]), "", "sprint"));
  if (!i.assignee) { const me = el("button", "linkbtn", L("triage.assign_me")); me.type = "button"; me.onclick = () => change("assign", "me", me); acts.append(me); }
  else acts.append(el("small", null, L("triage.p_2", { p: i.assignee })));
  // Asking for what is missing: a draft you can edit, published only when you press Publicar.
  const ask = el("button", "linkbtn", L("triage.ask_whats_missing")); ask.type = "button";
  ask.onclick = () => {
    ask.hidden = true;
    const box = el("div", "tcomment"), ta = el("textarea", "input");
    const miss = i.gaps.filter((g) => g !== "assignee" && g !== "epic").map((g) => "- " + L(TRI_GAP[g]).toLowerCase());
    ta.value = (i.reporter ? L("triage.hi_p", { p: i.reporter.split(" ")[0] }) : "") + L("triage.plan_issue_we_still_need") + "\n" + (miss.join("\n") || "- ") + "\n\n" + L("triage.could_add_thanks");
    ta.setAttribute("aria-label", L("triage.comment_k", { k: i.key }));
    const pub = el("button", "btn sm primary", L("triage.post_jira")); pub.type = "button";
    const no = el("button", "btn sm", L("common.cancel")); no.type = "button";
    pub.onclick = () => change("comment", ta.value, pub);
    no.onclick = () => { box.remove(); ask.hidden = false; };
    const btns = el("div"); btns.append(pub, no);
    box.append(ta, btns); row.append(box); ta.focus();
  };
  if (i.gaps.some((g) => g === "description" || g === "criteria" || g === "estimate")) acts.append(ask);
  row.append(hd, gaps, acts);
  return row;
}
$("#triRefresh").onclick = () => loadTriage(true);
$("#triClaude").onclick = async () => {
  const b = $("#triClaude"), project = triProject || cm.project || state.projects[0]?.name;
  if (!project) return toast(L("triage.open_project_first"), 4000, "warning");
  b.disabled = true;
  try {
    const g = await api("/api/triage/claude", { project });
    const { id } = await api("/api/chats", { project, title: L("triage.triage_b_2", { b: g.board }).slice(0, 80), triage: g.id, text: g.text, mode: prefs.mode, ...newModel(), worktree: false });
    toast(L("triage.triage_n_issues_claude_preparing", { n: g.count }));
    $("#triDlg").close();
    await refreshState(); openChat(id); location.hash = id;
  } catch (e) { toast(e.message, 8000, "error"); }
  b.disabled = false;
};
