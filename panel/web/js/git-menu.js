// Git menu from the branch pill: status, fetch/pull/push and switching or creating a branch in the task's folder.
let gitPop = null;
function closeGitMenu() { gitPop?.remove(); gitPop = null; document.removeEventListener("click", gitOutside, true); }
function gitOutside(e) { if (gitPop && !gitPop.contains(e.target) && !e.target.closest(".rbranch")) closeGitMenu(); }
// `repo`: one of the workspace's ("" when the project is a single repo). With no task open, it works on the project's folder.
async function openGitMenu(anchor, repo = "") {
  if (gitPop) { const same = gitPop.anchor === anchor; closeGitMenu(); if (same) return; }
  const id = current?.id, project = sideChat().project;
  const git = (body) => (id ? api(`/api/chats/${id}/git`, { ...body, repo }) : api("/api/projects/git", { ...body, project, repo }));
  const sync = (g) => { if (id && repo === (repoData?.home || "")) syncBranch(id, g.branch); const x = sideChat()?.id === repoDataFor && repoData.repos.find((c) => c.name === repo); if (x) { Object.assign(x, { branch: g.branch, upstream: g.upstream, ahead: g.ahead, behind: g.behind, changes: g.changes }); renderRepoBar(); } };
  const pop = el("div", "gitpop"); pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Git");
  const r = anchor.getBoundingClientRect();
  pop.style.top = r.bottom + 6 + "px"; pop.style.left = Math.min(r.left, innerWidth - 336) + "px";
  pop.append(loading(L("common.loading")));
  document.body.append(pop); gitPop = pop; pop.anchor = anchor;
  document.addEventListener("click", gitOutside, true);
  pop.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeGitMenu(); anchor.focus(); } });
  const run = async (op, extra = {}, btn) => {
    pop.querySelectorAll("button, input").forEach((x) => (x.disabled = true));
    if (btn) btn.textContent = L("…");
    try { const g = await git({ op, ...extra }); toast(g.note); render(g); sync(g); refreshRepos(true); if (op === "switch" || op === "create") refreshState(); }
    catch (e) { toast(e.message, 8000, "error"); load(); }
  };
  const render = (g) => {
    if (gitPop !== pop) return;
    const st = el("div", "gst");
    if (repo) st.append(el("b", null, repo + " ·"));
    st.append(el("b", null, g.branch || L("common.no_branch")));
    st.append(el("span", null, g.upstream ? `→ ${g.upstream}` : L("git_menu.no_remote_branch")));
    if (g.ahead) st.append(el("span", null, L("common.n_push", { n: g.ahead })));
    if (g.behind) st.append(el("span", null, L("common.n_pull", { n: g.behind })));
    if (g.changes) st.append(el("span", null, L(g.changes === 1 ? "common.1_uncommitted_change" : "common.n_uncommitted_changes", { n: g.changes })));
    if (!g.ahead && !g.behind && g.upstream) st.append(el("span", null, L("git_menu.up_date")));
    const acts = el("div", "gacts");
    const b = (label, op, title) => { const x = el("button", "btn sm", label); x.type = "button"; if (title) x.title = title; x.onclick = () => run(op, {}, x); acts.append(x); return x; };
    b("Fetch", "fetch", L("git_menu.gets_remotes_news_without_touching"));
    const pull = b(g.behind ? `Pull ↓${g.behind}` : "Pull", "pull", L("git_menu.fast_forward_only_if_branches"));
    pull.disabled = !g.upstream;
    b(g.ahead ? `Push ↑${g.ahead}` : "Push", "push", g.upstream ? L("git_menu.pushes_commits_never_forced") : L("git_menu.creates_branch_origin_tracks"));
    const filter = el("input", "input"); filter.placeholder = L("git_menu.switch_another_branch_create_one"); filter.setAttribute("aria-label", L("common.branch"));
    const list = el("div", "glist");
    // With uncommitted changes, ask first: take them along or stash them.
    const choice = el("div", "gchoice"); choice.hidden = true;
    const go = (op, branch) => {
      if (!g.changes) return run(op, { branch });
      choice.replaceChildren(el("div", null, L(g.changes === 1 ? "git_menu.1_uncommitted_change_what_should" : "git_menu.n_uncommitted_changes_what_should", { n: g.changes, b: branch })));
      const row = el("div", "gacts");
      const opt = (label, w, title) => { const x = el("button", "btn sm", label); x.type = "button"; x.title = title; x.onclick = () => run(op, { branch, with: w }, x); row.append(x); return x; };
      opt(L("git_menu.take_along"), "carry", L("git_menu.switches_branch_keeping_changes_git"));
      opt(L("git_menu.stash"), "stash", L("git_menu.puts_aside_git_stash_switches"));
      // Discarding can't be undone: first click arms, second one runs.
      const del = el("button", "btn sm danger", L("git_menu.discard")); del.type = "button";
      del.title = L("git_menu.puts_files_back_last_commit");
      let armed = false;
      del.onclick = () => {
        if (!armed) { armed = true; del.textContent = L("git_menu.sure_theyre_lost"); setTimeout(() => { armed = false; del.textContent = L("git_menu.discard"); }, 5000); return; }
        run(op, { branch, with: "discard" }, del);
      };
      row.append(del);
      const no = el("button", "linkbtn", L("common.cancel")); no.type = "button"; no.onclick = () => { choice.hidden = true; filter.focus(); };
      row.append(no); choice.append(row); choice.hidden = false; row.querySelector("button").focus();
    };
    const fill = () => {
      const q = filter.value.trim(); list.replaceChildren();
      for (const name of g.branches.filter((n) => n.toLowerCase().includes(q.toLowerCase()))) {
        const x = el("button"); x.type = "button"; x.append(oct(name === g.branch ? "check" : "git-branch"), document.createTextNode(name));
        if (name === g.branch) { x.setAttribute("aria-current", "true"); x.disabled = true; }
        else x.onclick = () => go("switch", name);
        list.append(x);
      }
      if (q && !g.branches.includes(q)) { const x = el("button"); x.type = "button"; x.append(oct("plus"), document.createTextNode(L("git_menu.create_branch_b", { b: q }))); x.onclick = () => go("create", q); list.append(x); }
      list.hidden = !list.childElementCount;
    };
    filter.oninput = fill;
    filter.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); list.querySelector("button:not([disabled])")?.click(); } };
    fill();
    pop.replaceChildren(st, acts, filter, choice, list);
    readyToType(filter);
  };
  const load = async () => {
    try { const g = await git({ op: "status" }); render(g); sync(g); }
    catch (e) { if (gitPop === pop) pop.replaceChildren(el("div", "jnote", e.message)); }
  };
  load();
}

// The header's branch is read when the task opens; git can change it later (the Git menu, Claude running
// `git switch`, the terminal). Keep the open task and its sidebar row in step with what git says now.
function syncBranch(id, branch) {
  if (typeof branch !== "string") return;
  const row = state.chats.find((c) => c.id === id);
  if (row && row.branch !== branch) { row.branch = branch; renderSide(); }
  if (current?.id === id && current.branch !== branch) { current.branch = branch; renderHeader(); }
}
