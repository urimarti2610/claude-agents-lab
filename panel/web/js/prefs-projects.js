// Preferences → Proyectos: one row per project with what Claude publishes in (empty = the app's language) and its
// shared document (state, view, refresh; a link field only while adding or changing it).
function docStatus(d) {
  if (!d) return [L("preferences.no_shared_document"), ""];
  if (d.syncing && !d.checkedAt) return [L("common.downloading"), ""];
  const ok = [d.title ? `«${d.title}»` : "", L(d.sources === 1 ? "preferences.n_source" : "preferences.n_sources", { n: d.sources }), d.checkedAt ? L("common.checked_t", { t: ago(d.checkedAt) }) : L("preferences.no_local_copy")].filter(Boolean).join(" · ");
  const bad = d.error ? L("common.couldnt_check_e", { e: d.error }) : d.failing?.length ? L(d.failing.length === 1 ? "preferences.1_link_error_see_view" : "preferences.n_links_errors_see_view", { n: d.failing.length })
    : d.omitted ? L("preferences.document_too_many_links_n", { n: d.omitted }) : "";
  return [ok, bad];
}
// "Faltan 2 repos del documento": opens the context view, where each one can be added.
// What a check of the context says: that it was done, and the skills that came, went or changed with it.
function contextToast(project, r) {
  const s = r.skills || {}, list = (a) => a.slice(0, 5).join(", ") + (a.length > 5 ? "…" : "");
  const bits = [["preferences.new_l", s.added], ["preferences.removed_l", s.removed], ["preferences.changed_l", s.changed]].filter(([, a]) => a?.length).map(([t, a]) => L(t, { l: list(a) }));
  const done = L("preferences.p_s_context_checked", { p: project });
  const news = bits.length ? `Skills · ${bits.join(" · ")}. ${L("preferences.open_tasks_get_their_next")}` : "";
  ctxNews.clear(); if (news) ctxNews.set(project, news);
  toast(news ? `${done}. ${news}` : done, news ? 9000 : 3000, "success");
}
const ctxNews = new Map(); // project -> that line, also in its row of Preferences (the window covers the toast)
function missingLink(project, d) {
  if (!d?.missing?.length) return null;
  const b = el("button", "linkbtn"); b.type = "button"; b.title = d.missing.join(", ");
  b.append(oct("repo"), document.createTextNode(L(d.missing.length === 1 ? "preferences.1_repo_document_missing" : "preferences.n_repos_document_missing", { n: d.missing.length })));
  b.onclick = () => openContextView(project);
  return b;
}
const projDocEdit = new Set();
function renderPrefProjects() {
  const box = $("#pProjects"), docs = state.sharedDocs || {}, langs = state.publishLang || {};
  if (!state.projects.length) { box.replaceChildren(el("div", "pproj", L("preferences.there_no_projects_folder_yet"))); return; }
  box.replaceChildren(...[...state.projects].sort((a, b) => a.name.localeCompare(b.name, LANG, { numeric: true, sensitivity: "base" })).map((p) => {
    const d = docs[p.name], row = el("div", "pproj"), head = el("div", "pjhead");
    const sel = el("select", "input"); sel.dataset.lang = p.name;
    sel.setAttribute("aria-label", L("preferences.language_prs_comments_p", { p: p.name }));
    const tl = state.projectTeams?.[p.name]?.config?.lang;
    for (const [v, t] of [["", tl ? L("preferences.publishes_teams_language_l", { l: langLabel(tl) }) : L("preferences.publishes_apps_language_l", { l: langLabel(LANG) })], ...Object.keys(I18N).map((c) => [c, L("preferences.publishes_l", { l: langLabel(c) })])]) { const o = el("option", null, t); o.value = v; sel.append(o); }
    sel.value = langs[p.name] || "";
    const rep = el("select", "input"); rep.dataset.qualpr = p.name;
    rep.setAttribute("aria-label", L("preferences.quality_report_p", { p: p.name }));
    rep.append(new Option(L("preferences.quality_report_by_itself"), "auto"), new Option(L("preferences.quality_report_by_hand"), "hand"));
    rep.value = state.qualityAutoPr?.[p.name] === false ? "hand" : "auto";
    const del = el("button", "iconbtn pjdel"); del.type = "button"; del.append(oct("trash"));
    del.title = L("preferences.delete_project_p", { p: p.name }); del.setAttribute("aria-label", del.title);
    del.onclick = () => askDeleteProject(p.name, del);
    const name = el("b", null, p.name);
    if (p.worktreeOf) name.append(el("small", null, L("preferences.copy_of_p_b", { p: p.worktreeOf, b: p.branch || "—" })));
    head.append(name, del, sel, rep);
    const line = el("div", "pdocline");
    if (projDocEdit.has(p.name)) {
      line.append(docEditor(p.name, d, (ok) => { projDocEdit.delete(p.name); renderPrefProjects(); if (ok && !d) openContextView(p.name); }));
    } else if (!d) {
      const add = el("button", "linkbtn"); add.type = "button"; add.append(oct("plus"), document.createTextNode(L("common.add_external_document")));
      add.onclick = () => { projDocEdit.add(p.name); renderPrefProjects(); row.ownerDocument.querySelector(`[data-doc="${CSS.escape(p.name)}"]`)?.focus(); };
      line.append(el("span", null, L("preferences.no_shared_document")), add);
    } else {
      const [text, bad] = docStatus(d);
      const lb = (label, fn) => { const b = el("button", "linkbtn", label); b.type = "button"; b.onclick = () => fn(b); return b; };
      const act = (action, done) => async (b) => {
        b.disabled = true;
        try { const r = await api("/api/context", { project: p.name, action }); state.sharedDocs = { ...state.sharedDocs }; if (r.shared) state.sharedDocs[p.name] = r.shared; if (action === "sync") contextToast(p.name, r); else toast(done, 3000, "success"); }
        catch (e) { toast(e.message, 8000, "error"); }
        await refreshState().catch(() => {}); renderPrefProjects(); renderTeam();
      };
      line.append(el("span", null, text),
        lb(L("common.view_context"), () => openContextView(p.name)),
        lb(L("common.refresh"), act("sync")),
        lb(L("common.change"), () => { projDocEdit.add(p.name); renderPrefProjects(); }),
        lb(L("preferences.clear_cache"), act("clear", L("preferences.p_s_local_copy_cleared", { p: p.name }))));
      const miss = missingLink(p.name, d); if (miss) line.append(miss);
      if (bad) line.append(el("small", "err", bad));
      if (ctxNews.has(p.name)) { const n = el("small", null, ctxNews.get(p.name)); n.setAttribute("role", "status"); line.append(n); }
    }
    row.append(head, line);
    return row;
  }));
}
// The field to link (or change, or with an empty one remove) a project's shared document; done(true) once it worked.
function docEditor(project, d, done, link = (url) => linkProjDoc(project, url)) {
  const box = el("div", "plink");
  const inp = el("input", "input"); inp.type = "url"; inp.dataset.doc = project; inp.value = d?.url || "";
  inp.placeholder = L("common.confluence_page_github_md_file"); inp.setAttribute("aria-label", L("preferences.shared_document_p", { p: project }));
  const go = el("button", "btn sm primary", ""); go.type = "button";
  const cancel = el("button", "btn sm", L("common.cancel")); cancel.type = "button"; cancel.onclick = () => done(false);
  const sync = () => { go.textContent = L(!inp.value.trim() && d ? "common.remove" : d ? "common.change" : "common.link"); go.disabled = inp.value.trim() === (d?.url || ""); };
  inp.oninput = sync; sync();
  // Linked right here: reading the document takes a few seconds and says how it went.
  go.onclick = async () => {
    go.disabled = true; inp.disabled = true; cancel.disabled = true; go.textContent = L("common.downloading");
    const ok = await link(inp.value.trim());
    if (ok) done(true); else { inp.disabled = false; cancel.disabled = false; sync(); inp.focus(); }
  };
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); if (!go.disabled) go.click(); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); }
  });
  box.append(inp, go, cancel);
  setTimeout(() => inp.focus(), 0);
  return box;
}
