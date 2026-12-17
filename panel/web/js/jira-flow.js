// ---------- the team's Jira workflow, in sight for every role: Jira tab, project context and Preferences ----------
// It comes from the "Flujo de Jira" section of the team document; the panel only moves tickets as it says.
const flowMem = new Map(); // project -> { t, data }
async function loadFlow(project, fresh) {
  const hit = flowMem.get(project);
  if (!fresh && hit && Date.now() - hit.t < 60_000) return hit.data;
  const data = await api("/api/jira/flow?project=" + encodeURIComponent(project));
  flowMem.set(project, { t: Date.now(), data });
  return data;
}
const flowKey = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const flowStep = (project, status) => flowMem.get(project)?.data?.steps?.find((s) => flowKey(s.name) === flowKey(status));
function flowList(steps) {
  const ol = el("ol", "flowsteps");
  for (const s of steps) {
    const li = el("li"), name = el("div", "fname", el("span", null, s.name));
    if (s.by) name.append(el("small", null, L("jira_flow.moved_q", { q: s.by === "panel" ? L("jira_flow.panel") : s.who })));
    if (s.inJira === false) name.append(el("span", "pvtag attention", L("jira_flow.not_jira")));
    li.append(name);
    if (s.meaning) li.append(el("div", null, s.meaning));
    if (s.checks?.length) { const ul = el("ul"); s.checks.forEach((c) => ul.append(el("li", null, c))); li.append(ul); }
    const does = { start: L("jira_flow.panel_give_claude_start_move"), review: L("jira_flow.panel_when_claude_opens_pr"), merge: L("jira_flow.panel_merging_pr_here_moves"),
      "merge-jira": s.by === "person" ? L("jira_flow.panel_merging_pr_doesnt_move", { q: s.who }) : L("jira_flow.panel_merging_pr_doesnt_move_jira") }[s.panel];
    if (does) li.append(el("div", "fpanel", does));
    ol.append(li);
  }
  return ol;
}
function flowBody(d) {
  const out = [], src = el("p", "flowsrc");
  const prefs = () => { const b = el("button", "linkbtn", L("jira_flow.define_preferences_team")); b.type = "button"; b.onclick = () => { document.querySelectorAll("dialog[open]").forEach((x) => x.close()); $("#prefsBtn").click(); $("#ptTeam").click(); }; return b; };
  if (d.steps || d.defined) {
    src.append(document.createTextNode(L("jira_flow.s", { s: d.doc.section })), extLink(d.doc.url, d.doc.title || d.doc.url),
      document.createTextNode((d.doc.checkedAt ? " · " + L("common.checked_t", { t: ago(d.doc.checkedAt) }) : "") + ". " + L("jira_flow.change_document")));
    out.push(src);
  }
  if (d.steps) {
    out.push(flowList(d.steps));
    if (d.extra?.length) out.push(el("p", "flowsrc", L("jira_flow.jira_statuses_document_doesnt_explain", { x: d.extra.join(", ") })));
    return out;
  }
  out.push(el("p", "flowsrc", d.defined ? L("jira_flow.k_doesnt_follow_teams_workflow", { k: d.linked }) : L("jira_flow.team_hasnt_defined_what_each")));
  out.push(el("p", "flowsrc", d.after?.length
    ? L("jira_flow.meanwhile_merging_pr_doesnt_move", { k: d.linked, x: d.after.join(", ") })
    : L("jira_flow.meanwhile_start_moves_ticket_progress")));
  if (!d.defined) out.push(prefs());
  return out;
}
// A folded box on top of the issues; it loads on its own and doesn't hold the list.
function flowSlot(project) {
  const box = el("details", "flowbox"), sum = el("summary"), body = el("div", "pvbody", loading(L("common.loading")));
  sum.append(oct("chevron-down"), oct("git-branch"), document.createTextNode(L("common.jira_workflow")));
  box.append(sum, body); box.open = localStorage.getItem("panelFlowOpen") === "1";
  sum.addEventListener("click", () => localStorage.setItem("panelFlowOpen", box.open ? "0" : "1"));
  const had = flowMem.has(project);
  loadFlow(project).then((d) => {
    const why = d.steps ? L("jira_flow.what_each_status_means_who") : d.defined ? L("jira_flow.project_works_another_way") : L("jira_flow.not_defined");
    sum.append(el("small", null, why)); body.replaceChildren(...flowBody(d));
    if (!had && d.steps && box.isConnected) refreshJira(); // the statuses' tooltips
  }, (e) => body.replaceChildren(el("div", "jnote", e.message)));
  return box;
}
// Inside an open ticket: its status → the ones Jira allows from here, and a button to confirm. Nothing moves until then.
let jiraMove = { key: "", id: "" }; // what is picked and not confirmed yet, kept when the list is read again
async function issueMoves(i, box, done) { // done: once it has moved
  box.replaceChildren(loading(L("common.loading")));
  let ts;
  try { ts = (await api("/api/jira/transitions", { key: i.key, project: sideChat()?.project || ticketNow?.project || "" })).transitions; }
  catch (e) { box.replaceChildren(el("span", "jnote", e.message)); return; }
  const menu = el("div", "jtrans"); menu.setAttribute("role", "group"); menu.setAttribute("aria-label", L("jira_flow.change_status_x", { x: i.key }));
  const choices = ts.filter((t) => t.to !== i.status).sort((a, b) => statusRank(a.to, a.category) - statusRank(b.to, b.category));
  const now = el("span", "jstat " + i.category, i.status); now.title = L("jira_flow.current_status");
  menu.append(now);
  if (!choices.length) { menu.append(el("span", "jnote", L("jira_flow.no_other_statuses_available"))); box.replaceChildren(menu); return; }
  const arrow = el("span", null, "→"); arrow.setAttribute("aria-hidden", "true");
  const sel = el("select", "input"); sel.setAttribute("aria-label", L("jira_flow.new_status_x", { x: i.key }));
  // Two ways to the same status: the name of each one tells them apart.
  const twice = (t) => choices.some((x) => x !== t && x.to === t.to);
  sel.append(new Option(L("jira_flow.pick_status"), ""), ...choices.map((t) => new Option(twice(t) ? `${t.to} (${t.name})` : t.to, t.id)));
  const ok = el("button", "btn sm primary", L("jira_flow.confirm")); ok.type = "button";
  const what = el("div", "jwhat"), skip = el("div", "jskip"); skip.setAttribute("role", "alert");
  // What the picked status means for the team and, in sight before confirming, the steps the move would jump over.
  const picked = () => choices.find((t) => t.id === sel.value);
  const sync = () => {
    const t = picked(); ok.disabled = !t;
    what.textContent = t ? [t.meaning, ...(t.checks || [])].filter(Boolean).join(" · ") : ""; what.hidden = !what.textContent;
    skip.textContent = t?.skips?.length ? L("jira_flow.t_skips_s", { t: t.to, s: t.skips.join(", ") }) : ""; skip.hidden = !skip.textContent;
  };
  if (jiraMove.key === i.key && choices.some((t) => t.id === jiraMove.id)) sel.value = jiraMove.id;
  sel.onchange = () => { jiraMove = { key: i.key, id: sel.value }; sync(); };
  ok.onclick = async () => {
    const t = picked(); if (!t) return;
    ok.disabled = sel.disabled = true;
    try { const r = await api("/api/jira/transition", { key: i.key, id: t.id }); jiraMove = { key: "", id: "" }; jrMove = null; toast(`${i.key} → ${r.status}`); refreshJira(true); done?.(); }
    catch (e) { toast(e.message, 6000, "error"); sel.disabled = false; sync(); }
  };
  const pick = el("div", "jpick"); pick.append(sel, ok);
  // The next status of the workflow, one click away; the list stays for any other.
  const nx = choices.find((t) => t.next);
  if (nx) {
    const go = el("button", "btn sm primary jnext"); go.type = "button"; go.append(oct("chevron-right"), document.createTextNode(L("jira_flow.move_to_x", { x: nx.to })));
    go.title = [L("jira_flow.move_to_x_title", { k: i.key, x: nx.to }), nx.meaning].filter(Boolean).join(" · ");
    go.onclick = () => { sel.value = nx.id; sync(); ok.click(); };
    ok.classList.remove("primary");
    pick.prepend(go);
  }
  menu.append(arrow, pick, what, skip); sync();
  box.replaceChildren(menu);
}
// The status after this one, as the list shows it: the team's workflow, else the board's columns. The server checks
// that Jira allows it; the button only names it.
function nextStatusFor(project, i) {
  if (i.category === "done") return null;
  const steps = (flowMem.get(project)?.data?.steps || []).filter((s) => s.inJira !== false).map((s) => s.name);
  for (const order of [steps, jiraOrder]) {
    const at = order.findIndex((x) => flowKey(x) === flowKey(i.status));
    if (at >= 0) return order[at + 1] || null;
  }
  return null;
}
async function moveNext(i, project, to, btn) {
  if (btn) btn.disabled = true;
  try { const r = await api("/api/jira/transition", { key: i.key, to, project }); toast(`${i.key} → ${r.status}`); refreshJira(true); refreshCamino?.(true); }
  catch (e) { toast(e.message, 6000, "error"); if (btn?.isConnected) btn.disabled = false; }
}
async function startIssue(i, btn) {
  if (btn) btn.disabled = true;
  try { const r = await api("/api/jira/start", { key: i.key }); toast(r.status ? `${i.key} → ${r.status}` : L("jira_flow.x_assigned", { x: i.key })); return r; }
  catch (e) { toast(e.message, 6000, "error"); throw e; }
  finally { if (btn) btn.disabled = false; }
}
function issueBranch(i) {
  const slug = (i.summary || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "");
  return slug ? `${i.key}-${slug}` : i.key;
}
// "Probar (QA)": the server gathers the issue, its comments and its PRs into files (read only), then a task in its own copy
// on branch qa/KEY, with Claude in Chrome on, starts with a short message pointing at them. Jira is not touched.
const QA_STATUS_RE = /\b(qa|review|revisi[oó]n|test|testing|prueba|pruebas|verif|validat|validaci[oó]n|uat)/i;
async function qaIssue(i, btn) {
  const cur = sideChat();
  if (!cur || btn.disabled) return;
  const project = cur.project;
  const ws = state.projects.find((x) => x.name === project)?.workspace;
  const repo = cur.pseudo ? (ws ? ghRepoName : "") : cur.repo || "";
  const isRepo = cur.pseudo ? !ws || !!repo : cur.isRepo !== false;
  const was = [...btn.childNodes];
  btn.disabled = true; btn.replaceChildren(oct("sync", "spin"), document.createTextNode(L("common.gathering")));
  try {
    const g = await api("/api/jira/qa", { project, repo, key: i.key });
    const branch = `qa/${i.key}`;
    const { id } = await api("/api/chats", { project, repo, title: `${i.key} · QA · ${i.summary}`.slice(0, 80), jiraKey: i.key, qa: g.id, text: g.text,
      chrome: true, mode: prefs.mode, ...newModel(), worktree: isRepo, branch: isRepo ? branch : "" });
    toast(L("jira_flow.x_qa_task_n_pr", { x: i.key, n: g.prs.length }));
    await refreshState(); openChat(id); location.hash = id;
  } catch (e) { toast(e.message, 6000, "error"); }
  finally { btn.disabled = false; btn.replaceChildren(...was); }
  refreshJira(true);
}
// Jira -> its own agent on its own branch (git worktree) -> PR. The merge stays a human click in the GitHub tab.
// `pending`: the token of a task already on the left ("Crear y dar a Claude"), which then shows how far its copy is.
async function giveToClaude(i, btn, pending) {
  const cur = sideChat();
  if (!cur) return;
  let review;
  try { ({ review } = await startIssue(i, btn)); } catch { return; }
  const project = cur.project;
  const ws = state.projects.find((x) => x.name === project)?.workspace;
  // From an open folder with no task: in a workspace, the repo the GitHub tab shows.
  const repo = cur.pseudo ? (ws ? ghRepoName : "") : cur.repo || "";
  const isRepo = cur.pseudo ? !ws || !!repo : cur.isRepo !== false;
  const text = L("jira_flow.work_key_sum_url_1", { key: i.key, sum: i.summary, url: i.url || "" })
    + (flowStep(project, i.status) ? "\n" + (teamFlowSkill(project) ? L("jira_flow.4_dont_move_ticket_jira", { k: teamFlowSkill(project) }) : L("jira_flow.4_dont_move_ticket_jira_each")) : "\n" + L("jira_flow.4_dont_move_ticket_jira_2"))
    + (review?.to && review.by === "panel" ? " " + L("jira_flow.when_finish_panel_moves_t", { t: review.to }) : "")
    + "\n" + L("jira_flow.5_when_finish_tell_me");
  if (pending) pendingSet(pending, { pct: 0 });
  try {
    const { id } = await api("/api/chats", { project, repo, title: `${i.key} · ${i.summary}`.slice(0, 80), jiraKey: i.key, text, mode: prefs.mode, ...newModel(), worktree: isRepo, branch: isRepo ? issueBranch(i) : "", ...(pending && { prepare: pending }) });
    toast(isRepo ? L("jira_flow.x_new_agent_branch_b", { x: i.key, b: issueBranch(i) }) : L("jira_flow.x_new_agent", { x: i.key }));
    pendingTasks.delete(pending); // the real one takes its place in the redraw
    await refreshState(); openChat(id); location.hash = id;
  } catch (e) { toast(e.message, 6000, "error"); }
  refreshJira(true);
}
document.querySelectorAll("#jira .jscope[data-view]").forEach((b) => b.onclick = () => {
  jiraSprint = b.dataset.view === "sprint"; jiraOpenCat = b.dataset.view === "done" ? "done" : "";
  localStorage.setItem("panelJiraSprint", jiraSprint ? "1" : "0"); localStorage.setItem("panelJiraOpenCat", jiraOpenCat); refreshJira();
});
$("#jiraMine").onclick = () => { jiraScope = jiraScope === "mine" ? "open" : "mine"; localStorage.setItem("panelJiraScope", jiraScope); refreshJira(); };
$("#jiraRefresh").onclick = () => refreshJira(true);
// Search as you type (Jira is asked once you stop for a moment); Esc clears it.
$("#jiraQ").addEventListener("input", (e) => { clearTimeout(jiraQTimer); jiraQTimer = setTimeout(() => { if (jiraQ !== e.target.value) { jiraQ = e.target.value; refreshJira(); } }, 400); });
$("#jiraQ").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { clearTimeout(jiraQTimer); jiraQ = e.target.value; refreshJira(); }
  if (e.key === "Escape" && e.target.value) { e.preventDefault(); e.stopPropagation(); e.target.value = ""; clearTimeout(jiraQTimer); jiraQ = ""; refreshJira(); }
});
$("#jiraEpic").onchange = (e) => { if (e.target.value) jiraEpics.set(jiraFor, e.target.value); else jiraEpics.delete(jiraFor); refreshJira(); };

