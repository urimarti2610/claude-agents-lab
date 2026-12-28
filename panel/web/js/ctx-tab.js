// ---------- Contexto tab: what Claude knows of the project ----------
// GET /api/project-info?project= has it all (server/project-info.mjs). Every live change calls renderCtxTab(), so it only
// reads again when the project's tasks moved or a minute went by, and only draws when something is different.
const cxInfo = new Map(); // project -> { d, at, sig, error, busy }
const cxTexts = new Map(); // "project\nrepo" -> the CLAUDE.md open on screen
const cxOpen = new Set();  // the same keys: which ones are unfolded
const cxMore = new Set();  // projects whose whole list of documents is shown
let cxForm = null; // { project, kind: "doc" | "jira", el }: a field being filled in; it stays through every redraw
const CX_DOCS = 6;

const cxSig = (project) => state.chats.filter((c) => c.project === project).map((c) => c.id + c.status).join() + (state.sharedDocs?.[project]?.checkedAt || "") + (state.jiraLinks?.[project] || "") + state.role;
function renderCtxTab(box, project) {
  if (!project) return;
  const c = cxInfo.get(project), stale = !c || (!c.busy && (c.sig !== cxSig(project) || Date.now() - c.at > 60_000));
  if (box.dataset.project !== project) { box.dataset.project = project; cxForm = null; cxPaint(box, project); }
  if (stale) loadCtxTab(project);
}
async function loadCtxTab(project) {
  const c = cxInfo.get(project) || {}, sig = cxSig(project), seq = (c.seq || 0) + 1;
  cxInfo.set(project, Object.assign(c, { seq, busy: true, sig, at: Date.now() }));
  cxBusy(project, true);
  let d, error = "";
  try { d = await api(`/api/project-info?project=${encodeURIComponent(project)}`); } catch (e) { error = e.message; }
  if (c.seq !== seq) return;
  const same = !error && !c.error && JSON.stringify(d) === JSON.stringify(c.d);
  Object.assign(c, { busy: false, at: Date.now(), error, d: d || c.d });
  for (const k of [...cxTexts.keys()]) if (k.startsWith(project + "\n") && !same) cxTexts.delete(k);
  const box = $("#ctxPane");
  if (box.dataset.project === project && !same) cxPaint(box, project); else cxBusy(project, false);
}
function cxBusy(project, on) {
  const box = $("#ctxPane");
  if (box.dataset.project !== project) return;
  box.setAttribute("aria-busy", String(on)); box.querySelector('[data-f="refresh"] .oct')?.classList.toggle("spin", on);
}
// The button: the shared document is checked too, as "Actualizar" does in its own window.
async function cxAgain(project) {
  if (cxInfo.get(project)?.d?.hasDoc) {
    cxBusy(project, true);
    try { contextToast(project, await api("/api/context", { project, action: "sync" })); await refreshState(); }
    catch (e) { toast(e.message, 8000, "error"); }
  }
  await loadCtxTab(project);
}
// A dialog opened from here (documents, skills, checks, Jira) may have changed what this says.
document.addEventListener("close", () => { if (sbTab === "ctx" && pageNow.name === "proyecto") loadCtxTab(pageNow.project); }, true);

// `f` names the control, so a redraw gives the focus back to it.
function cxLink(label, f, fn, icon) {
  const b = el("button", "cx-link"); b.type = "button"; b.dataset.f = f;
  if (icon) b.append(oct(icon));
  b.append(document.createTextNode(label)); b.onclick = () => fn(b);
  return b;
}
function cxButton(label, f, fn) { const b = el("button", "btn sm", label); b.type = "button"; b.dataset.f = f; b.onclick = () => fn(b); return b; }
function cxSection(title, data, body, action) {
  const s = el("section", "cx-sec"), h = el("h3", null, title), head = el("div", "cx-h");
  head.append(h); if (action) head.append(action);
  s.append(head, ...(data?.error ? [el("p", "cx-err", data.error)] : body(data)));
  return s;
}
// A line of a list: what it is, and under it how it is.
function cxRow(icon, name, side, under = [], cls = "") {
  const r = el("div", "cx-row " + cls), top = el("div", "cx-top");
  top.append(typeof name === "string" ? el("span", "cx-name", name) : name);
  if (side) top.append(typeof side === "string" ? el("span", "cx-side", side) : side);
  const mid = el("div", "cx-mid"); mid.append(top);
  if (under.length) { const u = el("div", "cx-under"); u.append(...under); mid.append(u); }
  r.append(oct(icon), mid);
  return r;
}
const cxNone = (text) => el("p", "cx-none", text);

function cxPaint(box, project) {
  const c = cxInfo.get(project), d = c?.d, at = box.contains(document.activeElement) && document.activeElement.dataset.f;
  const typing = cxForm?.el.contains(document.activeElement) && document.activeElement;
  const head = el("div", "cx-title"), again = el("button", "iconbtn sm"); again.type = "button"; again.dataset.f = "refresh";
  again.title = L("ctx.read_again"); again.setAttribute("aria-label", again.title); again.append(oct("sync", c?.busy ? "spin" : "")); again.onclick = () => cxAgain(project);
  head.append(el("h2", null, L("ctx.title")), again);
  const parts = [head];
  if (c?.error) { const e = el("div", "cx-note bad"); e.setAttribute("role", "alert"); e.append(el("p", null, L("ctx.could_not_read", { e: c.error })), cxButton(L("quality.retry"), "retry", () => loadCtxTab(project))); parts.push(e); }
  if (!d && !c?.error) parts.push(loading(L("common.loading")));
  if (d) parts.push(cxLast(d, project), ...(state.role === "pm" ? [] : [cxInstructions(d, project), cxRepos(d)]),  cxDocs(d, project), cxSkills(d, project), cxQuality(d), !d.jira.linked && cxJira(d, project));
  box.replaceChildren(...parts.filter(Boolean));
  box.setAttribute("aria-busy", String(!!c?.busy));
  if (typing) typing.focus({ preventScroll: true });
  else if (at) box.querySelector(`[data-f="${CSS.escape(at)}"]`)?.focus({ preventScroll: true });
}

const CX_STATUS = { working: "ctx.status_working", waiting: "ctx.status_waiting" };
function cxLast(d, project) {
  return cxSection(L("ctx.where_left"), d.last, (t) => {
    if (!t) return [cxNone(L("ctx.nothing_asked_yet"))];
    const out = [], name = cxLink(t.title || t.ask, "last", () => goPage("proyecto", { project, chat: t.chatId }));
    name.classList.add("cx-lastname");
    const when = el("p", "cx-meta"); when.append(document.createTextNode(L(CX_STATUS[t.status] || "ctx.status_idle") + " · "), timeEl(t.updated));
    out.push(name, when);
    if (t.summary) { const p = el("div", "cx-text"); p.append(renderMarkdown(t.summary)); out.push(p); }
    else out.push(el("p", "cx-text", t.ask));
    // Asking Claude for a summary costs a message: only with a click, in that same task.
    if (!t.archived && t.status === "idle") out.push(cxLink(L("ctx.ask_summary"), "summary", async (b) => {
      b.disabled = true;
      try { await goPage("proyecto", { project, chat: t.chatId }); await api(`/api/chats/${t.chatId}/send`, { text: L("quality.summarize_me_english_4_6") }); }
      catch (e) { toast(e.message, 6000, "error"); b.disabled = false; }
    }));
    return out;
  });
}

// ---- CLAUDE.md ----
const cxKey = (project, repo) => project + "\n" + repo;
async function cxToggle(project, repo) {
  const k = cxKey(project, repo), paint = () => { const box = $("#ctxPane"); if (box.dataset.project === project) cxPaint(box, project); };
  if (cxOpen.delete(k)) return paint();
  cxOpen.add(k); paint();
  await cxRead(project, repo); paint();
}
async function cxRead(project, repo) {
  const k = cxKey(project, repo);
  if (cxTexts.has(k)) return;
  try { cxTexts.set(k, await api(`/api/project-info/instructions?project=${encodeURIComponent(project)}&repo=${encodeURIComponent(repo)}`)); }
  catch (e) { cxTexts.set(k, { text: "", said: e.message }); }
}
const cxProblem = (r) => r.said || L({ outside: "ctx.file_outside", big: "ctx.file_too_big" }[r.error] || "ctx.file_unreadable", { f: r.file || "CLAUDE.md" });
function cxFileText(project, repo) {
  const r = cxTexts.get(cxKey(project, repo)), box = el("div", "cx-file");
  if (!r) { box.append(loading(L("common.loading"))); cxRead(project, repo).then(() => { const b = $("#ctxPane"); if (b.dataset.project === project && cxTexts.has(cxKey(project, repo)) && box.isConnected) cxPaint(b, project); }); return box; }
  if (r.error || r.said) box.append(el("p", "cx-err", cxProblem(r)));
  else { const t = el("div", "cx-scroll"); t.tabIndex = 0; t.setAttribute("role", "region"); t.setAttribute("aria-label", r.file || "CLAUDE.md"); t.append(renderMarkdown(r.text)); box.append(t); }
  return box;
}
function cxEdit(project, repo) {
  const open = (inEditor) => async (b) => { b.disabled = true; await openFileSaying("/api/project-info/open", { project, repo }, inEditor); b.disabled = false; };
  const box = el("span", "cx-open"), ed = editorButton("cx-link", 0, open(true)); ed.dataset.f = "editor:" + repo;
  box.append(cxLink(L("common.open"), "edit:" + repo, open(false)), ed);
  return box;
}
const cxCreate = (project, repo, label = L("ctx.create_claude")) => cxButton(label, "create:" + repo, async (b) => {
  b.disabled = true;
  if (!(await startIn(project, L("ctx.create_prompt"), { repo, title: L("ctx.create_title", { p: repo || project }) }))) b.disabled = false;
});
const cxLines = (f) => (f.error ? "" : L(f.lines === 1 ? "ctx.line" : "ctx.lines", { n: f.lines }));
function cxInstructions(d, project) {
  const one = !d.workspace && Array.isArray(d.instructions) ? d.instructions[0] : null;
  return cxSection(L("ctx.instructions"), d.instructions, (list) => {
    if (one) {
      if (!one.exists) { const n = el("div", "cx-note"); n.append(el("p", null, L("ctx.no_file")), cxCreate(project, "")); return [n]; }
      if (one.error) return [el("p", "cx-err", cxProblem(one))];
      const open = cxOpen.has(cxKey(project, "")), out = [];
      if (open) out.push(cxFileText(project, ""));
      else if (one.rules.length) { const ul = el("ul", "cx-rules"); ul.append(...one.rules.map((x) => el("li", null, x))); out.push(ul); }
      const foot = el("div", "cx-foot"), more = cxLink(L(open ? "ctx.fold" : "ctx.read_whole"), "read:", () => cxToggle(project, "")); more.setAttribute("aria-expanded", String(open));
      foot.append(el("span", null, [one.file, cxLines(one)].join(" · ")), more); out.push(foot);
      return out;
    }
    // Several repos: each one's, and the folder's own when it has one.
    const out = [], have = list.filter((f) => f.exists), none = list.filter((f) => !f.exists && f.repo);
    for (const f of have) {
      const open = cxOpen.has(cxKey(project, f.repo)), b = cxLink(f.repo || L("ctx.whole_project"), "read:" + f.repo, () => cxToggle(project, f.repo));
      b.classList.add("cx-name"); b.setAttribute("aria-expanded", String(open));
      const row = cxRow(open ? "chevron-down" : "chevron-right", b, cxLines(f), f.error ? [el("span", "cx-err", cxProblem(f))] : []);
      out.push(row);
      if (open && !f.error) { const t = cxFileText(project, f.repo); t.append(cxEdit(project, f.repo)); out.push(t); }
    }
    if (none.length) {
      const n = el("div", "cx-note");
      n.append(el("p", null, L(have.length ? "ctx.repos_without" : "ctx.no_file_any")));
      for (const f of none) { const r = el("div", "cx-miss"); r.append(el("span", "cx-name", f.repo), cxCreate(project, f.repo)); n.append(r); }
      out.push(n);
    }
    return out;
  }, one?.exists && one.error !== "outside" ? cxEdit(project, "") : null);
}

function cxRepos(d) {
  return cxSection(L(d.workspace ? "ctx.repos" : "ctx.repo"), d.repos, (list) => list.map((r) => {
    if (!r.isRepo) return cxRow("file-directory", r.name, "", [el("span", null, L("ctx.no_git"))]);
    const under = [];
    if (r.changes) under.push(el("span", "cx-warn", L(r.changes === 1 ? "ctx.change" : "ctx.changes", { n: r.changes })));
    if (r.ahead) under.push(el("span", null, L(r.ahead === 1 ? "ctx.ahead_1" : "ctx.ahead_n", { n: r.ahead })));
    if (r.behind) under.push(el("span", null, L(r.behind === 1 ? "ctx.behind_1" : "ctx.behind_n", { n: r.behind })));
    if (r.pr) { const a = extLink(r.pr.url, `PR #${r.pr.number}${r.pr.draft ? L("ctx.draft") : ""}`); a.title = r.pr.title; under.push(a); }
    const branch = el("span", "cx-side mono", r.branch || L("ctx.no_branch")); branch.title = r.branch;
    return cxRow("repo", r.name, branch, under.length ? under : [el("span", null, L("ctx.up_to_date"))]);
  }));
}

// ---- documents ----
function cxFormIn(project, kind) { return cxForm?.project === project && cxForm.kind === kind ? cxForm.el : null; }
function cxSetForm(project, kind, node) { cxForm = node ? { project, kind, el: node } : null; cxPaint($("#ctxPane"), project); node?.querySelector("input, select")?.focus(); }
const CX_KIND = { confluence: "Confluence", github: "GitHub", jira: "Jira", link: "ctx.only_listed" };
function cxDocs(d, project) {
  const edit = () => cxSetForm(project, "doc", docEditor(project, d.hasDoc ? { url: d.docUrl } : null, (ok) => { cxSetForm(project, "doc", null); if (ok) loadCtxTab(project); }));
  return cxSection(L("ctx.documents"), d.docs, (list) => {
    const form = cxFormIn(project, "doc");
    if (!d.hasDoc) {
      if (form) return [form];
      const acts = el("div", "cx-acts"); acts.append(cxLink(L("project_tab.link_document"), "doc-link", edit), cxLink(L("ctx.write_one"), "doc-new", () => openNewDoc(project)));
      return [cxNone(L("ctx.no_document")), acts];
    }
    const out = form ? [form] : [], all = cxMore.has(project), st = d.docStatus || {};
    if (st.error) out.push(el("p", "cx-err", L("common.couldnt_check_e", { e: st.error })));
    if (!list.length && !st.error) out.push(cxNone(L(st.syncing ? "common.downloading" : "ctx.no_copy")));
    for (const x of list.slice(0, all ? undefined : CX_DOCS)) {
      const name = x.file ? cxLink(x.title, "doc:" + x.file, () => openContextView(project, x.file)) : x.url ? extLink(x.url, x.title) : el("span", null, x.title);
      name.classList.add("cx-name");
      out.push(cxRow("file", name, "", [x.error ? el("span", "cx-err", x.error) : el("span", null, CX_KIND[x.kind] ? L(CX_KIND[x.kind]) : x.kind)].filter((n) => n.textContent)));
    }
    const acts = el("div", "cx-foot"); if (st.checkedAt) acts.append(el("span", null, L("common.checked_t", { t: ago(st.checkedAt) })));
    if (list.length > CX_DOCS) acts.append(cxLink(all ? L("ctx.see_fewer") : L("ctx.see_n_more", { n: list.length - CX_DOCS }), "docs-more", () => { all ? cxMore.delete(project) : cxMore.add(project); cxPaint($("#ctxPane"), project); }));
    if (acts.childNodes.length) out.push(acts);
    const miss = state.role !== "pm" && state.sharedDocs?.[project] && missingLink(project, state.sharedDocs[project]); if (miss) out.push(miss);
    return out;
  }, d.hasDoc && !cxFormIn(project, "doc") ? cxLink(L("common.change"), "doc-change", edit) : null);
}

function cxSkills(d, project) {
  return cxSection(L("ctx.skills"), d.skills, (list) => {
    if (!list.length) return [cxNone(L("ctx.no_skills"))];
    const ul = el("ul", "cx-tags");
    for (const s of list) { const li = el("li", null, s.title); li.title = [s.name, s.from].filter(Boolean).join(" · "); ul.append(li); }
    const team = list.filter((s) => s.team);
    return team.length ? [ul, el("p", "cx-meta", L(team.length === 1 ? "ctx.one_from_team" : "ctx.n_from_team", { n: team.length, t: team[0].from }))] : [ul];
  }, cxLink(L("ctx.manage"), "skills", () => openTools(project)));
}

function cxQuality(d) {
  return cxSection(L("ctx.before_done"), d.quality, (list) => list.length
    ? list.map((q) => cxRow("shield-check", q.name, "", [q.mine ? L("ctx.yours") : d.workspace ? q.repo : "", q.kind === "manual" ? L("quality.person_confirms") : ""].filter(Boolean).map((t) => el("span", null, t)), "ok"))
    : [cxNone(L("ctx.no_checks"))], cxLink(L("ctx.manage"), "quality", () => openQuality()));
}

// ---- Jira: only while the project isn't linked; from then on it has its own tab ----
function cxJira(d, project) {
  return cxSection("Jira", d.jira, () => {
    const form = cxFormIn(project, "jira");
    if (form) return [form];
    if (!d.jira.configured) return [cxNone(L("ctx.jira_off")), cxLink(L("common.connect_jira"), "jira", () => $("#jiraBtn").click())];
    return [cxNone(L("ctx.no_jira")), cxLink(L("ctx.link_jira"), "jira", async (b) => {
      b.disabled = true;
      try {
        const j = await api(`/api/jira?project=${encodeURIComponent(project)}`);
        if (j.error) throw new Error(j.error);
        cxSetForm(project, "jira", cxJiraForm(project, j.projects || []));
      } catch (e) { toast(e.message, 6000, "error"); b.disabled = false; }
    })];
  });
}
function cxJiraForm(project, projects) {
  const box = el("div", "cx-form"), sel = el("select", "input"); sel.setAttribute("aria-label", L("jira.jira_project"));
  sel.append(new Option(L("jira.pick_jira_project"), ""), ...projects.map((p) => new Option(`${p.key} · ${p.name}`, p.key)).sort((a, b) => a.text.localeCompare(b.text, LANG, { sensitivity: "base", numeric: true })));
  const ok = el("button", "btn sm primary", L("common.link")), no = el("button", "btn sm", L("common.cancel")); ok.type = no.type = "button"; ok.disabled = true;
  sel.onchange = () => { ok.disabled = !sel.value; };
  no.onclick = () => cxSetForm(project, "jira", null);
  ok.onclick = async () => {
    ok.disabled = sel.disabled = true;
    try { await api("/api/jira/link", { project, key: sel.value }); toast(`${project} → ${sel.value}`, "success"); cxForm = null; await refreshState(); await loadCtxTab(project); jiraChanged(); }
    catch (e) { toast(e.message, 6000, "error"); ok.disabled = sel.disabled = false; }
  };
  box.append(sel, ok, no);
  return box;
}
