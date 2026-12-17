// ---------- GitHub (right sidebar): PRs, Actions, Dependabot ----------
let ghFor = null, ghSeq = 0;
const ghOpen = new Set(); // PR numbers with the detail open
const ghSecClosed = new Set(JSON.parse(localStorage.getItem("panelGhClosed") || "[]"));
function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  return m < 1 ? L("common.now") : m < 60 ? L("github.n_min_ago", { n: m }) : m < 1440 ? L("github.n_h_ago", { n: Math.round(m / 60) }) : L("github.n_d_ago", { n: Math.round(m / 1440) });
}
function extLink(href, text, cls) { const a = el("a", cls, text); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; }
function gst(kind, icon, text) { const s = el("span", "gst " + kind); s.append(oct(icon), document.createTextNode(text)); return s; }
// A PR's status as an icon (and a number when there is one); the words go to the tooltip and screen readers.
function gchip(kind, icon, label, text = "") { const s = gst(kind, icon, text); s.title = label; s.setAttribute("role", "img"); s.setAttribute("aria-label", label); return s; }
// Review, comments, checks and conflicts of a PR in four fixed columns, empty when there is nothing, so
// they line up from one PR to the next. Used by GitHub → PRs and by the PRs under each Jira ticket.
function prStatus({ review, comments, commentsLabel, ci, conflicts, extra }) {
  const st = el("span", "prst"), [rev, com, chk, warn] = [0, 0, 0, 0].map(() => st.appendChild(el("span")));
  if (review === "APPROVED") rev.append(gchip("ok", "check", L("common.approved")));
  else if (review === "CHANGES_REQUESTED") rev.append(gchip("fail", "file-diff", L("common.changes_requested")));
  else if (review === "REVIEW_REQUIRED") rev.append(gchip("pend", "eye", L("jira_prs.waiting_review")));
  if (comments) com.append(gchip(commentsLabel ? "pend" : "muted", "comment", commentsLabel || L(comments === 1 ? "jira_prs.1_comment" : "jira_prs.n_comments", { n: comments }), String(comments)));
  if (ci?.state === "failure") chk.append(gchip("fail", "x-circle-fill", [L("common.n_t_failing", { n: ci.fail, t: ci.total }), ...(ci.failed || [])].join("\n"), `${ci.fail}/${ci.total}`));
  else if (ci?.state === "pending") chk.append(gchip("pend", "clock", L("common.n_running", { n: ci.pending }), String(ci.pending)));
  else if (ci?.state === "success") chk.append(gchip("ok", "check-circle-fill", `${ci.ok}/${ci.total} ok`, `${ci.ok}/${ci.total}`));
  else if (ci?.state === "none") chk.append(gchip("muted", "circle", L("common.no_checks")));
  if (conflicts) warn.append(gchip("fail", "alert", L("jira_prs.conflicts")));
  else if (extra) warn.append(extra);
  return st;
}
function gsec(k, title, count, children) {
  const d = el("details", "gsec"); d.open = !ghSecClosed.has(k);
  const sum = el("summary"); sum.append(oct("chevron-down"), document.createTextNode(title));
  if (count != null) { const c = el("span", "counter num", String(count)); sum.append(c); }
  d.append(sum, ...children);
  d.addEventListener("toggle", () => { d.open ? ghSecClosed.delete(k) : ghSecClosed.add(k); localStorage.setItem("panelGhClosed", JSON.stringify([...ghSecClosed])); });
  return d;
}
// In a workspace the same branch name can live in several repos: only match chats in the repo the GitHub box shows.
// A workspace sub-folder that is a worktree of a sibling repo shares that repo's GitHub.
function ghRepoOf(c) {
  const x = state.projects.find((p) => p.name === c.project)?.repos?.find((r) => r.name === c.repo);
  return x ? x.worktreeOf || x.name : "";
}
const ghParent = (project, name) => state.projects.find((p) => p.name === project)?.repos?.find((r) => r.name === name)?.worktreeOf || name;
function chatForBranch(branch) {
  // The open task may work in this repo without living in it.
  if (current && repoDataFor === current.id && repoData?.repos.some((x) => x.name && x.working && x.branch === branch && ghParent(current.project, x.name) === ghRepoName)) return current;
  return state.chats.find((c) => c.project === sideChat()?.project && (!ghRepoName || ghRepoOf(c) === ghRepoName) && (c.worktree?.branch === branch || c.branch === branch));
}
// Tasks opened from a row of the right panel keep that row's key (c.sources): the row links back to the newest one,
// open or archived (state.archivedLinks). An archived one opens read only, with "Reactivar" to unarchive it.
const ghKey = (g, what) => `gh:${g.repo}${what}`;
const bySource = (key) => (c) => (c.sources || []).includes(key);
function linkedTask(project, match) {
  return [...state.chats, ...(state.archivedLinks || [])].filter((c) => c.project === project && match(c))
    .sort((a, b) => !!a.archived - !!b.archived || (b.updated || 0) - (a.updated || 0))[0] || null;
}
// Back to work on an archived task: unarchived with its copy and branch, ready to be written to. Nothing is sent.
async function reopenTask(t, btn) {
  btn.disabled = true;
  try {
    const r = await api(`/api/chats/${t.id}/unarchive`, {});
    await refreshState(); await openChat(t.id);
    toast(r.gone ? L("github.task_reactivated_but_claude_no") : L("github.task_reactivated_tell_what_missing"), r.gone ? 8000 : 4000, r.gone ? "warning" : "success");
  } catch (e) { toast(e.message, 8000, "error"); btn.disabled = false; }
}
function openLinked(t) { openChat(t.id); location.hash = t.id; }
function ownerButton(t, fallback, what) {
  const own = el("button", "jowner" + (t.archived ? " arch" : "")); own.type = "button";
  own.append(t.archived ? oct("archive") : statusIcon(t), el("span", null, L("github.claude")), el("b", null, (t.title || "").replace(JIRA_IN_TITLE, "") || fallback),
    el("span", "st", t.archived ? L("common.archived") : statusText(t)));
  own.title = t.archived ? L("github.open_archived_claude_task_worked", { k: what }) : L("github.open_claude_task_working_k", { k: what });
  own.onclick = () => openLinked(t);
  return own;
}
// One GitHub action at a time: while it runs the whole GitHub pane is locked (inert) and the button that
// started it shows a spinner, so a second click can't start a task or setting change on top of it.
let ghBusy = false;
async function ghLock(btn, busyLabel, fn) {
  if (ghBusy) return;
  ghBusy = true;
  const pane = $("#ghPane"), was = [...btn.childNodes];
  pane.inert = true; pane.classList.add("busy"); pane.setAttribute("aria-busy", "true");
  btn.disabled = true; btn.classList.add("working"); btn.replaceChildren(oct("sync", "spin"), document.createTextNode(busyLabel));
  let ok = false;
  try { ok = (await fn()) !== false; }
  catch (e) { toast(e.message, 8000, "error"); }
  finally {
    ghBusy = false; pane.inert = false; pane.classList.remove("busy"); pane.removeAttribute("aria-busy");
    btn.classList.remove("working"); btn.replaceChildren(...was); btn.disabled = ok; // done: stays off until the panel redraws
  }
}
// "Que lo arregle Claude" from GitHub: like a Jira issue, always its own new task in its own git worktree.
// `sources`: the keys of the rows it comes from, so they link to it.
function ghFixTask(project, repo, btn, title, text, sources = []) {
  return ghLock(btn, L("github.creating_task"), async () => {
    const { id } = await api("/api/chats", { project, repo: state.projects.find((x) => x.name === project)?.workspace ? repo : "", title: title.slice(0, 80), text, sources, mode: prefs.mode, ...newModel(), worktree: true });
    toast(L("common.task_created"));
    await refreshState(); openChat(id); location.hash = id;
  });
}
// A GitHub change (merge, turn on alerts…): same lock, kept until the list is redrawn with the result.
// Meanwhile ghHold keeps background refreshes from redrawing that list.
let ghHold = null;
function ghAction(btn, busyLabel, fn) {
  return ghLock(btn, busyLabel, async () => {
    let release;
    ghHold = { view: ghFor, done: new Promise((r) => { release = r; }) };
    try { await fn(); } finally { ghHold = null; release(); }
    await refreshGh(true);
  });
}
// Hard to undo: first click arms (label changes for 5 s), second runs fn. fn returns false to re-arm after a failure.
function armedButton(label, confirmLabel, fn, cls = "btn sm") {
  const b = el("button", cls, label); b.type = "button";
  let armed = false, t;
  b.onclick = async () => {
    if (!armed) { armed = true; b.textContent = confirmLabel; clearTimeout(t); t = setTimeout(() => { armed = false; b.textContent = label; }, 5000); return; }
    clearTimeout(t); b.disabled = true;
    if ((await fn()) === false) { b.disabled = false; armed = false; b.textContent = label; }
  };
  return b;
}
// Unresolved review threads as text Claude can work from.
function threadsText(threads) {
  return threads.map((t, k) => `${k + 1}. ${t.path}${t.line ? ":" + t.line : ""}${t.outdated ? " (outdated)" : ""}\n` +
    t.comments.map((c) => `   ${c.author}: ${c.body.replace(/\n/g, "\n   ")}`).join("\n")).join("\n\n");
}
// GitHub issue -> its own agent on branch issue-<n>-<slug> (git worktree) -> PR with "Closes #n". The merge stays a human click.
const ISSUE_BRANCH = /^issue-(\d+)(?:-|$)/;
function ghIssueOf(c) { const m = (c.worktree?.branch || c.branch || "").match(ISSUE_BRANCH); return m ? Number(m[1]) : 0; }
function ghIssueToClaude(project, repo, g, i, btn) {
  return ghLock(btn, L("github.creating_task"), async () => {
    // Assigning is a courtesy: on someone else's repo it may not be allowed, and the task still starts.
    api("/api/gh/issue-assign", { project, repo, number: i.number }).catch(() => {});
    const branch = issueBranch({ key: "issue-" + i.number, summary: i.title });
    const text = L("github.work_issue_n_repo_t", { n: i.number, repo: g.repo, t: i.title, url: i.url || "" });
    const ws = state.projects.find((x) => x.name === project)?.workspace;
    const { id } = await api("/api/chats", { project, repo: ws ? repo : "", title: `#${i.number} · ${i.title}`.slice(0, 80), text, sources: [ghKey(g, "#" + i.number)], mode: prefs.mode, ...newModel(), worktree: true, branch });
    toast(L("github.n_new_agent_branch_b", { n: i.number, b: branch }));
    await refreshState(); openChat(id); location.hash = id;
  });
}

// What a merge from the panel ended in, as toast() arguments: merged (and where its Jira ticket went), or left to
// GitHub's auto-merge after bringing the base in (the repo wants branches up to date), or updated and to merge later.
function mergeSaid(n, r) {
  if (r.merged === false) return r.auto ? [L(r.updated ? "github.n_updated_auto_merge" : "github.n_auto_merge", { n }), 8000, "info"] : [L("github.n_updated_merge_later", { n }), 10_000, "warning"];
  return [L("github.n_merged", { n }) + (r.jiraStatus ? ` · ${r.jiraKey} → ${r.jiraStatus}` : r.jiraError ? ` · Jira: ${r.jiraError}` : r.jiraNote ? ` · ${r.jiraNote}` : ""), r.jiraError || r.jiraNote ? 8000 : 5000, r.jiraError ? "warning" : "success"];
}
// GitHub's auto-merge for PR `p` of repo `g`: brings the base in first when the repo wants the branch up to date
// (`behind`), and GitHub merges it once its checks pass.
function autoMergeBtn(g, p, project, repo, behind) {
  const b = el("button", "btn sm" + (behind ? " primary" : "")); b.type = "button";
  b.append(oct(behind ? "sync" : "git-merge"), document.createTextNode(L(behind ? "github.update_auto_merge" : "github.auto_merge")));
  const m = g.methods.includes(prefs.merge) ? prefs.merge : g.methods[0];
  b.title = behind ? L("github.update_auto_merge_title", { b: p.base }) : L("github.auto_merge_title", { m: MERGE_LABEL[m].toLowerCase() });
  b.onclick = () => ghAction(b, L(behind ? "github.update_auto_merge" : "github.auto_merge"), async () => {
    const r = await api("/api/gh/merge", { project, repo, number: p.number, method: m, deleteBranch: true, auto: true, jiraKey: p.jiraKey || "" });
    toast(...mergeSaid(p.number, r)); refreshJira(true);
  });
  return b;
}
