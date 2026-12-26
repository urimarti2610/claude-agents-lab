// ---------- new task ----------
function renderProjects() {
  const f = $("#projFilter").value.trim().toLowerCase();
  const box = $("#projList"); box.replaceChildren();
  const list = state.projects.filter((p) => p.name.toLowerCase().includes(f));
  if (!list.length) box.append(el("div", "blank", L("new_task.no_repo_d_matches", { d: state.root || "~/dev" })));
  for (const p of list) {
    const b = el("button", "proj"); b.type = "button"; b.setAttribute("aria-pressed", String(selectedProject === p.name));
    const ic = el("span", "identicon"); identicon(ic, p.name);
    const br = el("span", "mono");
    if (p.workspace) br.append(oct("repo"), document.createTextNode(`${p.repos.filter((x) => !x.worktreeOf).length} repos`));
    else br.append(oct("git-branch"), document.createTextNode(p.branch));
    b.append(ic, el("b", null, p.name), br);
    if (selectedProject === p.name) b.append(oct("check", "sel"));
    b.onclick = () => { selectedProject = p.name; renderRepos(); updWorktree(); renderProjects(); readyToType($("#newText")); };
    box.append(b);
  }
}
// Workspace (several repos in one ~/dev folder): pick a repo, or the root to work across all of them.
function renderRepos(preset) {
  const p = state.projects.find((x) => x.name === selectedProject);
  const sel = $("#newRepo"); const keep = preset ?? sel.value;
  $("#repoField").hidden = !p?.workspace;
  sel.replaceChildren();
  if (!p?.workspace) return;
  sel.append(new Option(L("new_task.whole_workspace_root_no_git"), ""));
  for (const x of p.repos) sel.append(new Option(x.worktreeOf ? L("new_task.x_worktree_b", { x: x.name, of: x.worktreeOf, b: x.branch }) : `${x.name} (${x.branch})`, x.name));
  sel.value = p.repos.some((x) => x.name === keep) ? keep : "";
  updRepo();
}
function selectedTarget() {
  const p = state.projects.find((x) => x.name === selectedProject);
  if (!p?.workspace) return p;
  return p.repos.find((x) => x.name === $("#newRepo").value) || null;
}
function updRepo() {
  const root = !selectedTarget() && !!selectedProject;
  $("#newBranch").disabled = root; $("#newWorktree").disabled = root;
  if (root) { $("#newBranch").value = ""; $("#newWorktree").checked = false; }
  $("#repoHint").textContent = root
    ? L("new_task.root_claude_sees_every_repo")
    : L("new_task.where_claude_works_inside_workspace");
  updBranchHint();
}
$("#newRepo").addEventListener("change", () => { updWorktree(); updRepo(); });
function setDlgTab(t) {
  $("#dtNew").setAttribute("aria-selected", String(t === "new")); $("#dtImport").setAttribute("aria-selected", String(t === "import")); $("#dtArch").setAttribute("aria-selected", String(t === "arch"));
  $("#newPane").hidden = t !== "new"; $("#importPane").hidden = t !== "import"; $("#archPane").hidden = t !== "arch"; $("#createBtn").hidden = t !== "new";
  if (t === "import") loadSessions();
  if (t === "arch") loadArchived();
}
$("#dtNew").onclick = () => setDlgTab("new");
$("#dtImport").onclick = () => setDlgTab("import");
$("#dtArch").onclick = () => setDlgTab("arch");
async function loadArchived(kept) {
  $("#archDelAll").hidden = true;
  const box = $("#archList"); box.replaceChildren(el("div", "blank", L("common.loading")));
  let list;
  let wts = [];
  try { ({ chats: list, worktrees: wts = [] } = await api("/api/archived")); } catch (e) { box.replaceChildren(el("div", "blank", e.message)); return; }
  renderArchWt(wts, kept);
  renderArchDelAll(list);
  box.replaceChildren();
  if (!list.length) box.append(el("div", "blank", L("new_task.no_archived_tasks")));
  for (const x of list) {
    const row = el("div", "sessrow");
    const b = el("button", "sess"); b.type = "button";
    const ic = el("span", "identicon"); identicon(ic, x.project);
    const mid = el("div");
    const top = el("div", "t"); top.append(el("b", null, x.repo ? `${x.project} / ${x.repo}` : x.project), document.createTextNode(" · " + (x.title || L("new_task.untitled"))));
    const m = el("div", "m"); m.append(timeEl(x.updated));
    mid.append(top, m);
    b.append(ic, mid, el("span", "go", L("common.view")));
    // Opens it read only; the "Reactivar" bar where the message box goes unarchives it.
    b.onclick = () => { $("#dlg").close(); openChat(x.id); };
    // Two clicks, like "Borrar copias": it deletes the conversation for good.
    const del = el("button", "btn sm danger"); del.type = "button"; del.append(oct("x"), document.createTextNode(L("new_task.delete")));
    del.title = L("new_task.delete_task");
    del.onclick = async () => {
      if (del.dataset.armed !== "1") {
        del.dataset.armed = "1"; del.lastChild.textContent = L("new_task.delete_task_click_again");
        clearTimeout(del._t); del._t = setTimeout(() => { del.dataset.armed = ""; del.lastChild.textContent = L("new_task.delete"); }, 6000);
        return;
      }
      clearTimeout(del._t); del.disabled = true;
      try { await api(`/api/chats/${x.id}/delete`, {}); }
      catch (e) { del.disabled = false; del.dataset.armed = ""; del.lastChild.textContent = L("new_task.delete"); return toast(e.message, 5000, "error"); }
      toast(L("new_task.task_deleted"));
      await refreshState(); loadArchived();
    };
    row.append(b, del);
    box.append(row);
  }
}
// Deletes the tasks listed, not whatever is archived by the time of the second click.
function renderArchDelAll(list) {
  const b = $("#archDelAll"), label = b.lastElementChild;
  const reset = () => { clearTimeout(b._t); b.disabled = false; b.dataset.armed = ""; label.textContent = L("new_task.delete_all"); };
  reset();
  b.hidden = list.length < 2; // a single one has its own button
  b.onclick = async () => {
    if (b.dataset.armed !== "1") {
      b.dataset.armed = "1"; label.textContent = L("new_task.delete_all_n_click_again", { n: list.length });
      b._t = setTimeout(reset, 6000);
      return;
    }
    clearTimeout(b._t); b.disabled = true; label.textContent = L("new_task.deleting");
    let r;
    try { r = await api("/api/delete-archived", { ids: list.map((x) => x.id) }); }
    catch (e) { reset(); return toast(e.message, "error"); }
    toast(L("new_task.deleted_n_tasks", { n: r.deleted }), r.kept.length ? "info" : "success");
    await refreshState();
    if (current?.archived && list.some((x) => x.id === current.id)) openProject(current.project); // it was open, read only
    loadArchived(r.kept);
  };
}
// Copies (worktrees) archiving couldn't delete (changes not committed): remove them in one go once they're clean.
function renderArchWt(wts, kept) {
  const box = $("#archWt");
  box.hidden = !wts.length && !kept?.length;
  box.replaceChildren();
  if (wts.length) {
    const row = el("div", "row");
    row.append(el("span", null, wts.length === 1 ? L("new_task.1_separate_copy_worktree_these") : L("new_task.n_separate_copies_worktrees_these", { n: wts.length })));
    const b = el("button", "btn sm danger"); b.type = "button"; b.append(oct("archive"), document.createTextNode(L("new_task.delete_copies")));
    b.title = L("new_task.deletes_their_folders_branches_stay");
    b.onclick = async () => {
      if (b.dataset.armed !== "1") {
        b.dataset.armed = "1"; b.lastChild.textContent = L("new_task.delete_n_click_again", { n: wts.length });
        clearTimeout(b._t); b._t = setTimeout(() => { b.dataset.armed = ""; b.lastChild.textContent = L("new_task.delete_copies"); }, 6000);
        return;
      }
      clearTimeout(b._t); b.disabled = true; b.lastChild.textContent = L("new_task.deleting");
      let r;
      try { r = await api("/api/purge-worktrees", {}); }
      catch (e) { b.disabled = false; b.dataset.armed = ""; b.lastChild.textContent = L("new_task.delete_copies"); return toast(e.message, "error"); }
      toast(L("new_task.deleted_n_copies", { n: r.removed.length }), r.kept.length ? "info" : "success");
      let left = [];
      try { left = (await api("/api/archived")).worktrees || []; } catch {}
      renderArchWt(left.filter((w) => !r.kept.some((k) => k.path === w.path)), r.kept);
    };
    row.append(b); box.append(row);
    const d = el("details"); d.append(el("summary", null, L("new_task.see_which")));
    const ul = el("ul"); for (const w of wts) ul.append(el("li", "mono", `${w.project} · ${w.branch || w.path.split("/").pop()}`));
    d.append(ul); box.append(d);
  }
  if (kept?.length) {
    box.append(el("span", null, L("new_task.n_stay", { n: kept.length })));
    const ul = el("ul"); for (const k of kept) ul.append(el("li", null, `${k.project} · ${k.branch || k.path.split("/").pop()} — ${k.reason}`));
    box.append(ul);
  }
}
function openArchived() { openNew(); setDlgTab("arch"); }
async function loadSessions() {
  const box = $("#importList"); box.replaceChildren(el("div", "blank", L("new_task.looking_sessions")));
  let list;
  try { list = (await api("/api/sessions")).sessions; } catch (e) { box.replaceChildren(el("div", "blank", e.message)); return; }
  box.replaceChildren();
  if (!list.length) box.append(el("div", "blank", L("new_task.no_terminal_sessions_left_bring")));
  for (const x of list) {
    const b = el("button", "sess"); b.type = "button";
    const ic = el("span", "identicon"); identicon(ic, x.project);
    const mid = el("div");
    const top = el("div", "t"); top.append(el("b", null, x.repo ? `${x.project} / ${x.repo}` : x.project), document.createTextNode(" · " + x.title));
    const m = el("div", "m");
    if (x.branch) { const br = el("span", "mono"); br.append(oct("git-branch"), document.createTextNode(" " + x.branch)); m.append(br); }
    m.append(timeEl(x.lastModified));
    if (x.open) { const w = el("span", "warn"); w.append(oct("terminal"), document.createTextNode(L("new_task.open_terminal_after_bringing_close"))); m.append(w); }
    mid.append(top, m);
    b.append(ic, mid, el("span", "go", L("new_task.bring")));
    b.onclick = async () => {
      b.disabled = true;
      try { const { id } = await api("/api/import", { sessionId: x.sessionId }); $("#dlg").close(); await refreshState(); openChat(id); toast(L("new_task.session_brought_if_still_open"), 6000); }
      catch (e) { toast(e.message, 6000, "error"); b.disabled = false; }
    };
    box.append(b);
  }
}
function openNew(preset) {
  selectedProject = typeof preset === "string" ? preset : null; $("#projFilter").value = ""; $("#newBranch").value = ""; $("#newTitle").value = ""; $("#newText").value = "";
  $("#newBranch").placeholder = L("new_task.current_branch"); $("#newMode").value = prefs.mode;
  renderRepos(typeof preset === "string" && current?.project === preset ? current.repo || "" : "");
  updWorktree(true);
  $("#newChrome").checked = !!state.chromeDefault;
  renderProjects(); setDlgTab("new"); $("#dlg").showModal();
  if (selectedProject) readyToType($("#newText"));
  else readyToType($("#projFilter"));
}
// Copy-aside is on by default when the project already has an agent.
function updWorktree(reset) {
  const t = selectedTarget();
  const busy = !!t && state.chats.some((c) => c.project === selectedProject && (c.repo || "") === (t.path === state.projects.find((x) => x.name === selectedProject)?.path ? "" : t.name));
  if (reset || busy !== updWorktree.busy) $("#newWorktree").checked = wantWorktree(busy) && !$("#newWorktree").disabled;
  updWorktree.busy = busy;
  $("#wtHint").textContent = busy
    ? L("new_task.p_already_agents_one_works", { p: selectedProject })
    : L("new_task.own_folder_own_branch_does");
  updBranchHint();
}
function updBranchHint() {
  const p = selectedTarget();
  $("#newBranch").placeholder = !p && selectedProject ? L("new_task.no_git_root") : $("#newWorktree").checked ? L("new_task.automatic_agent") : p ? L("new_task.current_branch_2") + p.branch : L("new_task.current_branch");
}
$("#newWorktree").addEventListener("change", updBranchHint);
$("#newRootBtn").onclick = () => pickRoot(() => { selectedProject = null; renderRepos(); updWorktree(true); renderProjects(); readyToType($("#projFilter")); });
$("#newBtn").onclick = openNew; $("#welcomeNew").onclick = openNew;
$("#projFilter").addEventListener("input", renderProjects);
$("#projFilter").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#projList .proj")?.click(); } });
$("#createBtn").onclick = async (e) => {
  e.preventDefault();
  if (!selectedProject) return toast(L("new_task.pick_project_list"), "warning");
  try {
    const { id } = await api("/api/chats", { project: selectedProject, repo: $("#newRepo").value, branch: $("#newBranch").value.trim(), title: $("#newTitle").value.trim(), text: $("#newText").value.trim(), mode: $("#newMode").value, ...newModel(), chrome: $("#newChrome").checked, worktree: $("#newWorktree").checked });
    $("#dlg").close(); await refreshState(); openChat(id);
  } catch (err) { toast(err.message, 6000, "error"); }
};

