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
  return state.chats.find((c) => c.project === ghChat()?.project && (!ghRepoName || ghRepoOf(c) === ghRepoName) && (c.worktree?.branch === branch || c.branch === branch));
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
// GitHub actions run side by side: each one locks only the buttons of what it works on (the PR, the alert, the setting…), the
// box with that `data-lock`, and the button that started it shows a spinner. A second click can't go on top of it, not even
// from another place that shows the same PR (their buttons say whose they are in `data-pr`).
const ghBusy = new Map(); // lock -> { done }: done, it only waits for its list to be drawn again
const ghLockOf = (btn) => btn.dataset.pr || btn.closest("[data-lock]")?.dataset.lock || "";
// A box of the GitHub tab that is locked as a whole; the project and repo in sight tell it from the same one of another.
function ghBox(node, name) { node.dataset.lock = `${ghFor}|${name}`; return node; }
function ghMark() {
  for (const box of document.querySelectorAll("[data-lock]")) {
    const on = ghBusy.has(box.dataset.lock);
    box.inert = on; if (on) box.setAttribute("aria-busy", "true"); else box.removeAttribute("aria-busy");
  }
}
// `also`: more locks it takes (several PRs at once).
async function ghLock(btn, busyLabel, fn, also = []) {
  const locks = [...new Set([ghLockOf(btn), ...also])].filter(Boolean), run = { done: false };
  if (btn.classList.contains("working")) return;
  if (locks.some((k) => ghBusy.has(k))) return toast(L("github.still_working"), 4000, "info");
  const was = [...btn.childNodes];
  for (const k of locks) ghBusy.set(k, run);
  btn.disabled = true; btn.classList.add("working"); btn.replaceChildren(oct("sync", "spin"), document.createTextNode(busyLabel));
  ghMark();
  let ok = false;
  try { ok = (await fn(run)) !== false; }
  catch (e) { toast(e.message, 8000, "error"); }
  finally {
    for (const k of locks) ghBusy.delete(k);
    btn.classList.remove("working"); btn.replaceChildren(...was); btn.disabled = ok; // done: stays off until the panel redraws
    if (ok) btn.closest(".gh-menu")?.removeAttribute("open"); // an open menu is not drawn again
    ghMark();
  }
}
// A list drawn again because one action ended leaves the others as they were: ghBoxes before drawing, ghKeep after. What stays
// is the box of an action still running, and the one you are in (its menu open, or asking "sure?").
const ghBoxes = (root) => new Map([...root.querySelectorAll("[data-lock]")].map((b) => [b.dataset.lock, b]));
function ghStays(box) {
  const run = ghBusy.get(box.dataset.lock);
  return run ? !run.done : !!box.querySelector(".gh-menu[open], [data-armed]");
}
function ghKeep(root, before) {
  for (const box of root.querySelectorAll("[data-lock]")) {
    const old = before.get(box.dataset.lock);
    if (old && old !== box && ghStays(old)) box.replaceWith(old);
  }
  ghMark();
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
function ghAction(btn, busyLabel, fn, also) {
  return ghLock(btn, busyLabel, async (run) => {
    await fn();
    run.done = true;
    await refreshGh(true);
  }, also);
}
// Hard to undo: first click arms (label changes for 5 s), second runs fn. fn returns false to re-arm after a failure.
function armedButton(label, confirmLabel, fn, cls = "btn sm") {
  const b = el("button", cls, label); b.type = "button";
  let armed = false, t;
  b.onclick = async () => {
    if (!armed) { armed = true; b.dataset.armed = "1"; b.textContent = confirmLabel; clearTimeout(t); t = setTimeout(() => { armed = false; delete b.dataset.armed; b.textContent = label; }, 5000); return; }
    clearTimeout(t); delete b.dataset.armed; b.disabled = true;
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
  b.append(oct(behind ? "sync" : "git-merge"), document.createTextNode(L("github.auto_merge")));
  const m = g.methods.includes(prefs.merge) ? prefs.merge : g.methods[0];
  b.title = behind ? L("github.update_auto_merge_title", { b: p.base }) : L("github.auto_merge_title", { m: MERGE_LABEL[m].toLowerCase() });
  b.onclick = () => ghAction(b, L("github.auto_merge"), async () => {
    const r = await api("/api/gh/merge", { project, repo, number: p.number, method: m, deleteBranch: true, auto: true, jiraKey: p.jiraKey || "" });
    toast(...mergeSaid(p.number, r)); jiraChanged();
  });
  return b;
}
