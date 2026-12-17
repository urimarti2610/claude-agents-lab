// Set up a workspace from its shared document: read it, show the folder and repos, then create and clone.
let mountPlan = null;
function mountMsg(text, bad) { const o = $("#mOut"); o.hidden = !text; o.textContent = text || ""; o.classList.toggle("err", !!bad); }
$("#pMount").onclick = () => openMount();
function openMount(url = "") { mountPlan = null; $("#mExist").hidden = true; $("#mGo").classList.add("primary"); $("#mUrl").value = url; $("#mPlan").hidden = true; $("#mGo").disabled = true; mountMsg(""); $("#mountDlg").showModal(); $("#mUrl").focus(); if (url) mountRead(); }
async function mountRead() {
  const url = $("#mUrl").value.trim(); if (!url) return;
  const b = $("#mRead"); b.disabled = true; mountMsg(L("context.reading_document"));
  try {
    mountPlan = await api("/api/context/plan", { url });
    $("#mDoc").replaceChildren(el("b", null, mountPlan.title), document.createTextNode(" · " + L(mountPlan.links === 1 ? "context.n_link" : "context.n_links", { n: mountPlan.links })));
    $("#mRoot").textContent = mountPlan.root.replace(/\/?$/, "/"); $("#mName").value = mountPlan.name;
    const box = $("#mRepos");
    if (!mountPlan.repos.length) box.replaceChildren(el("p", "mnone", L("context.document_lists_no_repos_project")));
    else box.replaceChildren(...mountPlan.repos.map((r) => {
      // Already on this computer: use that copy (a link to its folder) unless you ask for another one.
      const row = el("div", "mrepo"), txt = el("span");
      const sel = el("select", "input"); sel.dataset.repo = r.repo; sel.setAttribute("aria-label", L("context.what_do_r", { r: r.repo }));
      const opts = r.elsewhere ? [["link", L("context.use_one_i")], ["clone", L("context.clone_another_copy_here")], ["", L("context.leave_out")]] : [["clone", L("context.clone")], ["", L("context.leave_out")]];
      for (const [v, t] of opts) { const o = el("option", null, t); o.value = v; sel.append(o); }
      txt.append(el("span", "mono", r.repo));
      txt.append(el("br"), el("small", null, r.elsewhere ? L("context.already_p", { p: r.elsewhere }) : L("context.not_computer")));
      row.append(txt, sel); return row;
    }));
    // Every repo already in one project of the panel: the natural thing is to link the document there.
    const ex = mountPlan.existing, exBox = $("#mExist");
    exBox.hidden = !ex;
    $("#mGo").classList.toggle("primary", !ex);
    if (ex) {
      const same = ex.linked === $("#mUrl").value.trim();
      const go = el("button", "btn primary sm", same ? L("context.open_context") : L("context.link_p", { p: ex.name })); go.type = "button";
      go.onclick = async () => {
        if (same) { $("#mountDlg").close(); openContextView(ex.name); return; }
        go.disabled = true;
        if (await linkProjDoc(ex.name, $("#mUrl").value.trim())) { $("#mountDlg").close(); if ($("#prefsDlg").open) renderPrefProjects(); openContextView(ex.name); }
        else go.disabled = false;
      };
      exBox.replaceChildren(el("p", null, same && ex.missing
        ? L(ex.missing === 1 ? "context.p_already_document_linked_but" : "context.p_already_document_linked_but_n", { p: ex.name, n: ex.missing })
        : same ? L("context.p_already_document_linked_theres", { p: ex.name })
        : L("context.already_all_repos_p_instead", { p: ex.name })), go);
    }
    $("#mPlan").hidden = false; $("#mGo").disabled = false; mountMsg("");
  } catch (e) { mountPlan = null; $("#mPlan").hidden = true; $("#mGo").disabled = true; mountMsg(e.message, true); }
  b.disabled = false;
}
$("#mRead").onclick = mountRead;
$("#mUrl").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); mountRead(); } });
$("#mGo").onclick = async () => {
  if (!mountPlan) return;
  const repos = [...document.querySelectorAll("#mRepos select")].filter((x) => x.value).map((x) => ({ repo: x.dataset.repo, how: x.value }));
  const name = $("#mName").value.trim();
  const b = $("#mGo"); b.disabled = true; $("#mRead").disabled = true;
  const clones = repos.filter((r) => r.how === "clone").length;
  mountMsg(clones ? L("context.cloning_n_repos_can_take", { n: clones }) : L("context.creating_folder"));
  try {
    const r = await api("/api/context/setup", { url: $("#mUrl").value.trim(), name, repos });
    const bad = r.results.filter((x) => !x.ok);
    const lines = [L("context.project_n_set_up_p", { n: r.name, p: r.path })];
    for (const x of bad) lines.push(L("context.couldnt_clone_r_e", { r: x.repo, e: x.error }));
    if (r.syncError) lines.push(L("context.context_couldnt_downloaded_e", { e: r.syncError }));
    mountMsg(lines.join("\n"), bad.length || r.syncError);
    mountPlan = null; $("#mPlan").hidden = true;
    await refreshState().catch(() => {});
    if ($("#prefsDlg").open) renderPrefProjects();
    if (!bad.length && !r.syncError) { toast(lines[0], 5000, "success"); $("#mountDlg").close(); openContextView(r.name); }
  } catch (e) { mountMsg(e.message, true); b.disabled = false; }
  $("#mRead").disabled = false;
};
// Link (or, with "", unlink) a project's shared document; true when it worked.
async function linkProjDoc(project, url) {
  try {
    await api("/api/context", { project, action: "link", url });
    toast(url ? L("context.p_s_shared_document_linked", { p: project }) : L("context.p_no_longer_shared_document", { p: project }), 4000, "success");
    await refreshState().catch(() => {});
    if (pageNow.name === "camino") { cm.howData.clear(); cm.howKey = ""; renderCamino(); }
    return true;
  } catch (e) { toast(L("context.couldnt_link_p_s_document", { p: project, e: e.message }), 10000, "error"); return false; }
}
async function saveProjDoc() {
  const docs = state.sharedDocs || {};
  const changed = [...document.querySelectorAll("#pProjects input[data-doc]")].filter((i) => i.value.trim() !== (docs[i.dataset.doc]?.url || ""));
  for (const i of changed) await linkProjDoc(i.dataset.doc, i.value.trim());
  projDocEdit.clear();
}
