// ---------- Contexto del proyecto: what the panel downloaded from the shared document, as Claude finds it ----------
let ctxProject = "", ctxFile = "", ctxData = null;
const CTX_KIND = { index: "context.map_claude", confluence: "Confluence", github: "GitHub", jira: "Jira" };
// Someone in product sees no GitHub here either: neither addresses, nor repos, nor its name.
const ctxHides = (url) => state.role === "pm" && /^https:\/\/([\w-]+\.)*github\.com(\/|$)/i.test(url || "");
async function openContextView(project, file) {
  ctxProject = project; ctxFile = file || "proyecto.md";
  $("#ctxTitle").textContent = L("context.p_s_context", { p: project });
  $("#ctxSub").textContent = ""; $("#ctxFoot").textContent = "";
  $("#ctxList").replaceChildren(); $("#ctxRepos").hidden = true; $("#ctxView").replaceChildren(el("div", "jnote", L("common.loading")));
  if (!$("#ctxDlg").open) $("#ctxDlg").showModal();
  await loadContextView();
}
async function loadContextView() {
  const project = ctxProject;
  let d;
  try { d = await api("/api/context/files", { project }); }
  catch (e) { $("#ctxList").replaceChildren(); $("#ctxView").replaceChildren(el("div", "jnote err", e.message)); return; }
  if (project !== ctxProject) return;
  ctxData = d;
  if (state.role !== "pm") loadMissingRepos(project);
  const st = d.status || {};
  $("#ctxSub").replaceChildren();
  const a = el(ctxHides(d.url) ? "span" : "a", null, `«${d.title}»`); if (a.tagName === "A") { a.href = d.url; a.target = "_blank"; a.rel = "noopener noreferrer"; }
  $("#ctxSub").append(a, document.createTextNode(" · " + [d.repos.length && state.role !== "pm" ? L("context.repos_r", { r: d.repos.join(", ") }) : "", d.checkedAt ? L("common.checked_t", { t: ago(d.checkedAt) }) : ""].filter(Boolean).join(" · ")));
  $("#ctxFoot").textContent = L("context.local_copy_f_claude_only", { f: d.folder });
  const list = $("#ctxList"); list.replaceChildren();
  const fileBtn = (f) => {
    const b = el("button"); b.type = "button"; b.dataset.file = f.file;
    b.setAttribute("aria-current", String(f.file === ctxFile));
    const kb = f.size >= 1024 ? `${Math.round(f.size / 1024)} KB` : `${f.size} B`;
    b.append(el("span", null, f.title || f.file), el("small", null, [state.role === "pm" && f.kind === "github" ? "" : L(CTX_KIND[f.kind] || f.kind), f.children ? L("context.n_issues", { n: f.children }) : "", kb].filter(Boolean).join(" · ")));
    b.onclick = () => showContextFile(f);
    return b;
  };
  const [idx, doc, ...rest] = d.files;
  // The review first: what the people who keep the document may want to fix.
  if (d.review) {
    const warns = d.review.issues.filter((i) => i.level === "warn").length;
    const rb = el("button"); rb.type = "button"; rb.dataset.file = ":review"; rb.setAttribute("aria-current", String(ctxFile === ":review"));
    rb.append(el("span", null, L("context.context_review")), el("small", warns ? "warn" : null, warns ? L("context.n_warnings", { n: warns }) : L("context.no_warnings")));
    rb.onclick = () => showContextReview();
    list.append(rb);
  }
  list.append(fileBtn(doc), fileBtn(idx));
  // Grouped by the document's own sections (Team, Product, QA…), in its order; without any, one "Descargado" list.
  const bySection = new Map();
  for (const f of rest) bySection.set(f.section || "", [...(bySection.get(f.section || "") || []), f]);
  for (const [name, files] of [...bySection].sort((x, y) => !!x[0] - !!y[0])) list.append(el("h3", null, name ? `${name} (${files.length})` : L("context.downloaded_n", { n: files.length })), ...files.map(fileBtn));
  // The team's workflow is part of what a project's people (and Claude) need to know, though it lives in the team document.
  const fb = el("button"); fb.type = "button"; fb.dataset.file = ":flow"; fb.setAttribute("aria-current", String(ctxFile === ":flow"));
  fb.append(el("span", null, L("common.jira_workflow")), el("small", null, L("context.team_document"))); fb.onclick = () => showContextFlow();
  list.append(el("h3", null, L("context.team")), fb);
  const others = d.others.filter((o) => !ctxHides(o.url));
  if (others.length) {
    list.append(el("h3", null, L("context.other_links_n", { n: others.length })));
    for (const o of others) {
      const row = el("div", "cother"), link = el("a", null, o.title || o.url); link.title = o.url; link.href = o.url; link.target = "_blank"; link.rel = "noopener noreferrer";
      row.append(link, o.error ? el("small", "err", o.error) : el("small", null, [o.section, L("context.not_downloaded_only_listed")].filter(Boolean).join(" · ")));
      list.append(row);
    }
  }
  if (st.error) list.prepend(el("div", "cother", el("small", "err", L("common.couldnt_check_e", { e: st.error }))));
  if (ctxFile === ":flow") showContextFlow(); else if (ctxFile === ":review" && d.review) showContextReview(); else showContextFile(d.files.find((f) => f.file === ctxFile) || doc);
}
// The document's repos this project doesn't have: use the copy you already have, clone it, or leave it out.
async function loadMissingRepos(project) {
  const box = $("#ctxRepos");
  let d;
  try { d = await api("/api/context/missing", { project }); } catch { d = { repos: [] }; }
  if (project !== ctxProject) return;
  box.hidden = !d.repos.length;
  if (!d.repos.length) { box.replaceChildren(); return; }
  const btn = (label, cls, fn) => { const b = el("button", "btn sm" + cls, label); b.type = "button"; b.onclick = fn; return b; };
  const add = (repo, how) => async (ev) => {
    for (const b of box.querySelectorAll("button")) b.disabled = true;
    if (how === "clone") ev.currentTarget.textContent = L("context.cloning");
    try {
      await api("/api/context/repo", { project, repo, how });
      if (how !== "skip") toast(L("context.r_added_p", { r: repo, p: project }), 4000, "success");
    } catch (e) { toast(e.message, 8000, "error"); }
    await refreshState().catch(() => {});
    if ($("#prefsDlg").open) renderPrefProjects();
    if (project === ctxProject) await loadMissingRepos(project);
  };
  const rows = d.repos.map((r) => {
    const row = el("div"), txt = el("span");
    txt.append(el("span", "mono", r.repo), el("br"), el("small", null, [r.skipped ? L("context.left_out") : "", r.elsewhere ? L("context.already_p", { p: r.elsewhere }) : L("context.not_computer")].filter(Boolean).join(" · ")));
    row.append(txt);
    if (d.workspace) {
      if (r.elsewhere) row.append(btn(L("context.use_one_i"), r.skipped ? "" : " primary", add(r.repo, "link")));
      row.append(btn(r.elsewhere ? L("context.clone_another_copy_here") : L("context.clone"), r.elsewhere || r.skipped ? "" : " primary", add(r.repo, "clone")));
    }
    if (!r.skipped) row.append(btn(L("context.leave_out"), "", add(r.repo, "skip")));
    return row;
  });
  const head = el("div", null, el("b", null, L("context.repos_document_not_p", { p: project })));
  if (!d.workspace) head.append(btn(L("context.set_up_folder_all"), " primary", () => { $("#ctxDlg").close(); openMount(d.url); }));
  box.replaceChildren(head, ...rows);
}
// What may be missing, left over, too short or too long, and what it all weighs for Claude. Worked out by the server from
// the local copy (no AI); each point opens the file it is about.
const REVIEW_GROUPS = [["falta", "context.whats_missing"], ["sobra", "context.whats_left_over"], ["corto", "context.too_short"], ["largo", "context.too_long"]];
function showContextReview() {
  const r = ctxData?.review;
  if (!r) return;
  ctxFile = ":review";
  for (const b of document.querySelectorAll("#ctxList button")) b.setAttribute("aria-current", String(b.dataset.file === ":review"));
  const n = (x) => x.toLocaleString(LANG);
  const sum = el("p", "crev-sum");
  sum.append(
    document.createTextNode(L("context.when_each_task_starts_claude")), el("b", null, L("context.n_tokens", { n: n(r.briefTokens) })),
    document.createTextNode(". " + L("context.reading_everything_f_files_would", { f: r.files, t: n(r.tokens), i: n(r.indexTokens), b: r.biggest.title, bt: n(r.biggest.tokens) })),
  );
  const box = el("div", "crev");
  for (const [kind, title] of REVIEW_GROUPS) {
    const items = r.issues.filter((i) => i.kind === kind);
    const ul = el("ul");
    for (const i of items) {
      const li = el("li", i.level === "warn" ? "warn" : null);
      li.append(el("span", null, i.text));
      const f = i.file && ctxData.files.find((x) => x.file === i.file);
      if (f) { const b = el("button", null, L("common.view")); b.type = "button"; b.onclick = () => showContextFile(f); li.append(b); }
      ul.append(li);
    }
    if (!items.length) ul.append(el("li", null, el("span", null, L("context.nothing_point_out"))));
    box.append(el("h3", null, L(title)), ul);
  }
  const view = $("#ctxView");
  view.replaceChildren(el("h2", null, L("context.context_review")), sum, box, el("p", "crev-sum", L("context.worked_out_local_copy_without")));
  view.scrollTop = 0;
}
async function showContextFlow() {
  ctxFile = ":flow";
  for (const b of document.querySelectorAll("#ctxList button")) b.setAttribute("aria-current", String(b.dataset.file === ":flow"));
  const view = $("#ctxView"), project = ctxProject;
  let d;
  try { d = await loadFlow(project, true); } catch (e) { view.replaceChildren(el("div", "jnote err", e.message)); return; }
  if (ctxFile !== ":flow" || project !== ctxProject) return;
  view.replaceChildren(el("h2", null, L("common.jira_workflow")), ...(d.linked ? flowBody(d) : [el("p", "flowsrc", L("common.p_no_jira_project_yet", { p: project }))]));
  view.scrollTop = 0;
}
async function showContextFile(f) {
  ctxFile = f.file;
  for (const b of document.querySelectorAll("#ctxList button")) b.setAttribute("aria-current", String(b.dataset.file === f.file));
  const view = $("#ctxView");
  let r;
  try { r = await api("/api/context/file", { project: ctxProject, file: f.file }); }
  catch (e) { view.replaceChildren(el("div", "jnote err", e.message)); return; }
  if (ctxFile !== f.file) return;
  const src = el("div", "ctxsrc");
  if (!ctxHides(f.url)) src.append(el("span", "mono", f.file));
  if (f.url && !ctxHides(f.url)) { const a = el("a", null, L("context.open_original")); a.href = f.url; a.target = "_blank"; a.rel = "noopener noreferrer"; src.append(a); }
  view.replaceChildren(src, renderMarkdown(r.content));
  view.scrollTop = 0;
}
$("#ctxRefresh").onclick = async () => {
  const b = $("#ctxRefresh"); b.disabled = true; b.classList.add("busy");
  try { const p = ctxProject; contextToast(p, await api("/api/context", { project: p, action: "sync" })); }
  catch (e) { toast(e.message, 8000, "error"); }
  await refreshState().catch(() => {});
  if ($("#ctxDlg").open) await loadContextView();
  b.disabled = false; b.classList.remove("busy");
};
