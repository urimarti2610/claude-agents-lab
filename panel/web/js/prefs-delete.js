// Preferences → Proyectos: reading the folder again, and deleting a project's folder after asking.
// Both draw the rows again, keeping what is picked in them and not saved yet.
async function reloadPrefProjects() {
  const picks = () => [...document.querySelectorAll("#pProjects select")].map((s) => [s.dataset.lang ? "lang" : "qualpr", s.dataset.lang || s.dataset.qualpr, s]);
  await refreshState();
  const before = picks().map(([k, p, s]) => [k, p, s.value]);
  renderPrefProjects(); renderTeam();
  for (const [k, p, s] of picks()) { const was = before.find((b) => b[0] === k && b[1] === p); if (was) s.value = was[2]; }
}
$("#pRefresh").onclick = async () => {
  const b = $("#pRefresh"); b.disabled = true;
  try { const r = await api("/api/projects/refresh", {}); await reloadPrefProjects(); toast(L("preferences.projects_refreshed_n", { n: r.projects }), 3000, "success"); }
  catch (e) { toast(e.message, 6000, "error"); }
  b.disabled = false;
};
function lossLine(r) {
  const bits = [
    r.changes && L("preferences.lost_changes_n", { n: r.changes }),
    r.env.length && L("preferences.lost_env_l", { l: r.env.slice(0, 4).join(", ") + (r.env.length > 4 ? "…" : "") }),
    r.noRemote ? L("preferences.lost_no_remote") : r.commits && L(r.copy ? "preferences.lost_commits_branch_n" : "preferences.lost_commits_n", { n: r.commits }),
    r.stashes && L("preferences.lost_stashes_n", { n: r.stashes }),
    r.outside.length && L("preferences.lost_outside_l", { l: r.outside.slice(0, 4).join(", ") + (r.outside.length > 4 ? `… (${r.outside.length})` : "") }),
    r.unknown && L("preferences.lost_unknown"),
  ].filter(Boolean);
  return `${r.name}: ${bits.join(" · ")}`;
}
async function askDeleteProject(project, btn) {
  let d;
  btn.disabled = true;
  try { d = await api("/api/projects/delete", { project }); }
  catch (e) { return toast(e.message, 8000, "error"); }
  finally { btn.disabled = false; }
  const dlg = $("#delProjDlg"), go = $("#delProjGo"), name = $("#delProjName"), err = $("#delProjErr"), risky = d.loss.length > 0;
  $("#delProjTitle").textContent = L("preferences.delete_project_q", { p: project });
  $("#delProjWhat").textContent = L(d.link ? "preferences.delete_link_p" : "preferences.delete_folder_p", { p: d.path });
  $("#delProjCopy").hidden = !d.worktreeOf || d.link;
  $("#delProjCopy").textContent = L(d.branch ? "preferences.delete_copy_p_b" : "preferences.delete_copy_p", { p: d.worktreeOf, b: d.branch });
  $("#delProjLoss").hidden = $("#delProjType").hidden = !risky;
  $("#delProjLoss ul").replaceChildren(...d.loss.map((r) => el("li", null, lossLine(r))));
  $("#delProjType span").textContent = L("preferences.type_name_p", { p: project });
  go.lastElementChild.textContent = L(d.link ? "preferences.remove_link" : "preferences.delete_folder");
  name.value = ""; err.hidden = true;
  // With something to lose, the name has to be typed.
  const sync = () => { go.disabled = risky && name.value.trim() !== project; };
  name.oninput = sync; sync();
  name.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); if (!go.disabled) go.click(); } };
  go.onclick = async () => {
    go.disabled = true; err.hidden = true;
    try { await api("/api/projects/delete", { project, seen: d.seen }); }
    catch (e) { err.textContent = e.message; err.hidden = false; sync(); return; }
    dlg.close(); toast(L("preferences.p_deleted", { p: project }), 4000, "success");
    await reloadPrefProjects().catch(() => {});
  };
  dlg.showModal();
}
