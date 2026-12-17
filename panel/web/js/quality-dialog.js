// The dialog: the repo's standards (whole team) and your own (every project), with an editor.
// With no task open (a folder's empty task) it works on that folder's standards: same dialog, no checks.
let qualFor = null, qualData = null, qualProject = null, qualRepo = "";
const qualApi = (what, body) => qualProject
  ? (what ? api(`/api/projects/quality/${what}`, { ...body, project: qualProject, repo: qualRepo }) : api(`/api/projects/quality?project=${encodeURIComponent(qualProject)}&repo=${encodeURIComponent(qualRepo)}`))
  : api(`/api/chats/${qualFor}/quality${what ? "/" + what : `?repo=${encodeURIComponent(qualRepo)}`}`, body && { ...body, repo: qualRepo });
// `repo`: whose standards, in a workspace (the one in view when not given). "" is the workspace's own root folder.
// `project`: a project's own checks from a page with no task open (its «Contexto y normas»).
async function openQuality(repo, project) {
  const c = project ? { id: "project:" + project, project, repo: "", pseudo: true } : sideChat();
  if (!c) return;
  const p = projectOf(c.project);
  repo = p?.workspace ? repo ?? repoInView(c) : "";
  if (qualFor !== c.id || qualRepo !== repo) { qualProposals = null; qualAbout = ""; }
  qualFor = c.id; qualRepo = repo; qualProject = c.pseudo ? c.project : null; qualData = null; qualShowProps = false;
  $("#qualTitle").textContent = L("quality.quality_standards_p", { p: repo ? `${c.project} / ${repo}` : c.project });
  const sel = $("#qualRepo"); $("#qualRepoBox").hidden = !p?.workspace;
  if (p?.workspace) {
    sel.replaceChildren(...p.repos.map((r) => new Option(r.name, r.name)));
    if (!homeOf(c)) sel.append(new Option(L("quality.workspace_root"), ""));
    sel.value = repo; sel.onchange = () => openQuality(sel.value);
  }
  $("#qualBody").replaceChildren(loading(L("common.reading")));
  if (!$("#qualDlg").open) $("#qualDlg").showModal();
  try { const d = await qualApi(); if (qualRepo !== repo || qualFor !== c.id) return; qualData = d; renderQualList(); }
  catch (e) { $("#qualBody").replaceChildren(el("div", "jnote", e.message)); }
}
async function saveQual(scope, list) {
  qualData = await qualApi("save", { scope, standards: list });
  projStd.clear();
  if (current) renderQuality(current);
  if (qualProject && projView === qualProject && !current) renderProjectQuality(qualProject);
  refreshRepos(false);
  toast(scope !== "repo" ? L("quality.saved_applies_all_projects") : qualData.publish?.state === "running" ? L("quality.saved_f_opening_pr_github", { f: qualData.repo.file }) : L("quality.saved_f", { f: qualData.repo.file }));
}
const kindLabel = (k) => (k === "manual" ? L("quality.person_confirms") : k === "screens" ? L("quality.screenshots") : k === "design" ? L("quality.design") : L("common.command"));
// Figma: a personal token, kept only on this computer (never sent to the page nor to Claude).
function figmaBox(onChange) {
  const d = qualData, box = el("div", "qfigma");
  if (d.figma?.configured) {
    box.append(oct("check-circle-fill"), el("span", null, d.figma.handle ? L("quality.figma_connected_h", { h: d.figma.handle }) : L("quality.figma_connected")));
    const b = el("button", "linkbtn", L("common.disconnect")); b.type = "button";
    b.onclick = async () => { b.disabled = true; try { await api("/api/figma/disconnect", {}); d.figma = { configured: false }; onChange(); } catch (e) { b.disabled = false; toast(e.message, "error"); } };
    box.append(b);
    return box;
  }
  box.classList.add("off");
  const t = el("div"); t.append(el("b", null, L("quality.connect_figma_compare_frames")),
    el("small", "muted", L("quality.figma_settings_security_personal_access")));
  const i = el("input", "input mono"); i.type = "password"; i.autocomplete = "off"; i.placeholder = "figd_…"; i.setAttribute("aria-label", L("quality.figma_token"));
  const b = el("button", "btn sm primary", L("common.connect")); b.type = "button";
  const go = async () => {
    if (!i.value.trim()) return i.focus();
    b.disabled = true; i.disabled = true;
    try { const r = await api("/api/figma/config", { token: i.value.trim() }); i.value = ""; d.figma = { configured: true, handle: r.handle || "" }; toast(L("quality.figma_connected")); onChange(); }
    catch (e) { b.disabled = false; i.disabled = false; toast(e.message, "error"); }
  };
  b.onclick = go; i.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } };
  const r = el("div", "qacts"); r.append(i, b); t.append(r);
  box.append(oct("plug"), t);
  return box;
}
function renderQualList() {
  const d = qualData; if (!d) return;
  const tags = (s) => {
    const t = el("span", "tags");
    const tag = (x, cls = "") => t.append(el("span", "tag " + cls, x));
    tag(kindLabel(s.kind));
    if (s.kind === "design") { tag(s.frames.length ? L(s.frames.length === 1 ? "quality.1_frame" : "quality.n_frames", { n: s.frames.length }) : L("quality.no_frames_yet"), s.frames.length ? "" : "heavy"); tag(L("quality.max_n_off", { n: s.maxDiff })); }
    if (s.kind === "screens") tag(`${s.viewports.join(" · ")} px${s.dark ? " · " + L("quality.light_dark") : ""}`);
    tag(s.blocking === false ? L("common.only_warns") : L("quality.blocks"), s.blocking === false ? "" : "heavy");
    tag(s.files?.length ? L("quality.if_g_change", { g: s.files.join(", ") }) : L("quality.if_any_file_changes"));
    return t;
  };
  const section = (scope, title, note, list, intro) => {
    const box = el("section", "qsec");
    const h = el("h3"); h.append(document.createTextNode(title), el("small", null, note)); box.append(h);
    if (intro) box.append(intro);
    if (!list.length) box.append(el("div", "jnote", scope === "repo" ? L("common.repo_no_standards_yet") : L("quality.no_standards_own_yet")));
    list.forEach((s, i) => {
      const r = el("div", "trow");
      const mid = el("div", "tmid"); mid.append(el("span", "tname", s.name));
      if (s.run) mid.append(el("span", "tdesc mono", s.run));
      if (s.kind === "screens") mid.append(el("span", "tdesc mono", s.pages.map((p) => s.url + p).join("  ") + (s.start ? `  ← ${s.start}` : "")));
      if (s.kind === "design") mid.append(el("span", "tdesc mono", s.frames.map((x) => `${x.page} ${x.vp}${x.scheme === "dark" ? "◐" : ""}`).join("  ") || s.url));
      if (s.note) mid.append(el("span", "tdesc", s.note));
      mid.append(tags(s));
      const acts = el("span", "rowacts");
      const edit = el("button", "iconbtn sm"); edit.type = "button"; edit.title = L("common.edit"); edit.setAttribute("aria-label", L("quality.edit_x", { x: s.name })); edit.append(oct("pencil"));
      edit.onclick = () => renderQualForm(scope, i);
      const del = el("button", "iconbtn sm"); del.type = "button"; del.title = L("common.remove"); del.setAttribute("aria-label", L("quality.remove_x", { x: s.name })); del.append(oct("x"));
      del.onclick = async () => {
        del.disabled = true;
        try { await saveQual(scope, list.filter((_, k) => k !== i)); renderQualList(); }
        catch (e) { del.disabled = false; toast(e.message, "error"); }
      };
      acts.append(edit, del); r.append(mid, acts); box.append(r);
    });
    const add = el("button", "btn sm"); add.type = "button"; add.append(oct("plus"), document.createTextNode(L("quality.add_standard")));
    add.onclick = () => renderQualForm(scope, -1);
    const row = el("div", "qacts"); row.append(add); box.append(row);
    return box;
  };
  let intro = null;
  if (d.repo.error) intro = el("div", "qtrust", L("quality.f_cant_read_e", { f: d.repo.file, e: d.repo.error }));
  else if (d.repo.hasCommands && !d.repo.trusted) {
    intro = el("div", "qtrust");
    intro.append(el("b", null, L("quality.repo_comes_commands_panel_would")),
      el("span", null, L("quality.check_below_dont_run_until")));
    const b = el("button", "btn sm"); b.type = "button"; b.append(oct("shield-check"), document.createTextNode(L("quality.trust_these_commands")));
    b.onclick = async () => {
      b.disabled = true;
      try { qualData = await qualApi("trust", { hash: d.repo.hash }); toast(L("quality.commands_approved")); renderQualList(); refreshRepos(false); }
      catch (e) { b.disabled = false; toast(e.message, "error"); }
    };
    const r = el("div"); r.append(b); intro.append(r);
  }
  // Nothing yet: proposals first. Otherwise they stay one click away.
  const empty = !d.repo.standards.length && !d.mine.length;
  const needsFigma = [...d.repo.standards, ...d.mine].some((s) => s.kind === "design" && (!s.frames.length || s.frames.some((x) => /figma\.com/.test(x.ref))));
  $("#qualBody").replaceChildren(...[
    empty || qualShowProps ? proposalsBox() : null,
    needsFigma ? figmaBox(renderQualList) : null,
    section("repo", L("quality.repo"), L("quality.whole_team_f", { f: d.repo.file }), d.repo.standards, intro),
    d.repo.exists ? publishLine(d) : null,
    section("me", L("quality.yours"), L("quality.all_projects_only_computer"), d.mine, null),
  ].filter(Boolean));
  const foot = [];
  if (!empty && !qualShowProps) {
    const more = el("button", "btn", L("quality.see_proposals")); more.type = "button";
    more.onclick = () => { qualShowProps = true; renderQualList(); $("#qualBody").scrollTop = 0; };
    foot.push(more);
  }
  foot.push(Object.assign(el("button", "btn primary", L("common.done_2")), { value: "ok" }));
  $("#qualFoot").replaceChildren(...foot);
}
// Where the repo's file stands on GitHub: saving it opens or updates a PR by itself (see qualityPublish on the server).
function publishLine(d) {
  const p = d.publish; if (!p) return null;
  const box = el("div", "qsugg");
  if (p.state === "running") box.append(oct("sync"), el("span", null, L("quality.uploading_github")));
  else if (p.state === "pr") {
    const a = el("a", "qprlink", L("quality.github_pr_n_updated_itself", { n: p.number }));
    a.href = p.url; a.target = "_blank"; a.rel = "noopener noreferrer"; box.append(oct("git-pull-request"), a);
  } else if (p.state === "same") box.append(oct("check"), el("span", null, L("quality.already_same_githubs_main_branch")));
  else if (p.state === "local") box.append(oct("info"), el("span", null, L("quality.repo_isnt_github_file_stays")));
  else {
    const b = el("button", "btn sm", L("quality.retry")); b.type = "button";
    b.onclick = async () => { b.disabled = true; try { qualData = await qualApi("publish", {}); renderQualList(); } catch (e) { b.disabled = false; toast(e.message, "error"); } };
    box.append(oct("alert"), el("span", null, L("quality.couldnt_upload_github_e", { e: p.error || "" })), b);
  }
  return box;
}
// Proposals: ready-made ones from the repo's files, or tailored by Claude from the repo and what you tell about your team.
let qualProposals = null, qualShowProps = false, qualAbout = "";
function proposalsBox() {
  const d = qualData;
  const have = new Set([...d.repo.standards, ...d.mine].flatMap((s) => [s.run, (s.kind === "screens" || s.kind === "design") && s.kind + ":" + s.url, s.name.toLowerCase()]).filter(Boolean));
  const list = (qualProposals || d.suggestions).filter((p) => !have.has(p.run) && !have.has(p.name.toLowerCase()) && !((p.kind === "screens" || p.kind === "design") && have.has(p.kind + ":" + p.url)));
  const box = el("section", "qsec qprops");
  const h = el("h3"); h.append(document.createTextNode(L("quality.proposals")), el("small", null, qualProposals ? L("quality.tailored_claude") : L("quality.based_whats_repo"))); box.append(h);
  box.append(el("p", null, L("quality.tick_ones_want_add_can")));
  const checks = [];
  if (!list.length) box.append(el("div", "jnote", qualProposals ? L("quality.nothing_new_propose") : L("quality.i_cant_find_test_lint")));
  for (const p of list) {
    const r = el("label", "trow");
    const cb = el("input"); cb.type = "checkbox"; cb.checked = p.kind !== "manual" && p.blocking !== false;
    const mid = el("div", "tmid"); mid.append(el("span", "tname", p.name));
    if (p.run) mid.append(el("span", "tdesc mono", p.run));
    if (p.kind === "screens") mid.append(el("span", "tdesc mono", `${(p.pages || ["/"]).map((x) => p.url + x).join("  ")} · ${(p.viewports || []).join("/")} px`));
    if (p.kind === "design") mid.append(el("span", "tdesc mono", `${p.url || ""}${p.frames?.length ? " · " + L("quality.n_frames", { n: p.frames.length }) : " · " + L("quality.youll_add_figma_frames_later")}`));
    if (p.why) mid.append(el("span", "tdesc", p.why));
    const t = el("span", "tags");
    t.append(el("span", "tag", kindLabel(p.kind)), el("span", "tag" + (p.blocking === false || p.kind === "manual" ? "" : " heavy"), p.blocking === false || p.kind === "manual" ? L("common.only_warns") : L("quality.blocks")));
    if (p.files?.length) t.append(el("span", "tag", L("quality.if_g_change", { g: p.files.join(", ") })));
    mid.append(t); r.append(cb, mid); box.append(r); checks.push([cb, p]);
  }
  const acts = el("div", "qacts");
  const addTo = (scope, label, icon) => {
    const b = el("button", "btn sm" + (scope === "repo" ? " primary" : "")); b.type = "button"; b.append(oct(icon), document.createTextNode(label)); b.disabled = !list.length;
    b.onclick = async () => {
      const pick = checks.filter(([cb]) => cb.checked).map(([, p]) => { const { why, ...s } = p; return s; });
      if (!pick.length) return toast(L("quality.tick_least_one"), "info");
      b.disabled = true;
      try { await saveQual(scope, [...(scope === "repo" ? d.repo.standards : d.mine), ...pick]); qualShowProps = false; renderQualList(); }
      catch (e) { b.disabled = false; toast(e.message, "error"); }
    };
    acts.append(b);
  };
  addTo("repo", L("quality.add_repo_team"), "repo");
  addTo("me", L("quality.add_just_me"), "person");
  box.append(acts);
  // Tailored: Claude reads the repo's README, PRODUCT/CLAUDE/CONTRIBUTING, CI and team size, plus this text.
  const about = el("textarea", "input"); about.rows = 2; about.value = qualAbout;
  about.placeholder = L("quality.optional_tell_about_app_team");
  about.oninput = () => { qualAbout = about.value; };
  const ask = el("button", "btn sm"); ask.type = "button"; ask.append(oct("sparkle-fill"), document.createTextNode(L(qualProposals ? "quality.propose_again" : "quality.tailored_proposals_claude")));
  ask.title = L("quality.claude_reads_readme_repos_docs");
  ask.onclick = async () => {
    ask.disabled = true; about.disabled = true;
    ask.replaceChildren(oct("sync", "spin"), document.createTextNode(L("quality.claude_reading_repo")));
    try { qualProposals = (await qualApi("propose", { about: about.value })).proposals; renderQualList(); }
    catch (e) { toast(e.message, "error"); ask.disabled = false; about.disabled = false; ask.replaceChildren(oct("sparkle-fill"), document.createTextNode(L("quality.tailored_proposals_claude"))); }
  };
  const ar = el("div", "qform"); ar.append(el("p", "muted", L("quality.want_some_tailored_team_claude")), about); const ar2 = el("div", "qacts"); ar2.append(ask); ar.append(ar2);
  box.append(ar);
  return box;
}
// Add (index -1) or edit one standard of a scope.
function renderQualForm(scope, index) {
  const d = qualData, list = scope === "repo" ? d.repo.standards : d.mine;
  const cur = index >= 0 ? list[index] : { kind: "command", blocking: true };
  const f = el("div", "qform");
  const field = (label, help, input) => { const l = el("label", "field"); l.append(document.createTextNode(label)); if (help) l.append(el("small", null, help)); l.append(input); return l; };
  const input = (v, ph) => { const i = el("input", "input"); i.value = v || ""; if (ph) i.placeholder = ph; i.autocomplete = "off"; return i; };
  if (index < 0) {
    const sg = el("div", "qsugg"); sg.append(el("span", null, L("quality.quick")));
    for (const x of [...(qualProposals || []), ...d.suggestions, { name: L("quality.manual_review_qa"), kind: "manual", note: L("quality.someone_team_tries_change_hand") }].slice(0, 10)) {
      const b = el("button", "btn sm"); b.type = "button"; b.textContent = x.run || (x.kind === "screens" || x.kind === "design" ? kindLabel(x.kind) + " " + x.url : x.name); b.title = x.name;
      b.onclick = () => { name.value = x.name; run.value = x.run || ""; note.value = x.note || ""; files.value = (x.files || []).join(", "); bc.checked = x.blocking !== false; fillScreens(x); fillDesign(x); setKind(x.kind || "command"); };
      sg.append(b);
    }
    f.append(sg);
  }
  const name = input(cur.name, L("quality.e_g_tests_pass"));
  f.append(field(L("quality.name"), null, name));
  const seg = el("div", "seg"); seg.setAttribute("role", "radiogroup"); seg.setAttribute("aria-label", L("quality.how_checked"));
  const radio = (v, label) => { const l = el("label"); const r = el("input"); r.type = "radio"; r.name = "qkind"; r.value = v; r.checked = (cur.kind || "command") === v; r.onchange = () => setKind(v); l.append(r, document.createTextNode(label)); return l; };
  seg.append(radio("command", L("quality.command_checks")), radio("screens", L("quality.screenshots_2")), radio("design", L("quality.compare_design")), radio("manual", L("quality.person_confirms_2")));
  f.append(field(L("quality.how_checked"), null, seg));
  const run = input(cur.run, "pnpm test");
  const runF = field(L("quality.command"), L("quality.runs_tasks_folder_exit_code"), run);
  run.classList.add("mono");
  f.append(runF);
  // Screenshots: where the app is, which pages, at which widths, light/dark, how to start it, what fails.
  const scr = el("div", "qform qscr");
  const url = input(cur.url, "http://localhost:5173"); url.classList.add("mono");
  scr.append(field(L("quality.app_address"), L("quality.where_served_computer_localhost_127"), url));
  const pages = el("textarea", "input mono"); pages.rows = 2; pages.value = (cur.pages || ["/"]).join("\n"); pages.placeholder = "/\n/checkout";
  scr.append(field(L("quality.pages"), L("quality.one_path_per_line"), pages));
  const vpBox = el("div", "seg"), vpChecks = [];
  for (const w of [375, 768, 1280, 1440, 1920]) {
    const l = el("label"); const cb = el("input"); cb.type = "checkbox"; cb.value = w; l.append(cb, document.createTextNode(`${w} px`)); vpBox.append(l); vpChecks.push(cb);
  }
  const vpMore = input("", L("quality.others_e_g_390_1024")); vpMore.style.maxWidth = "180px"; vpBox.append(vpMore);
  scr.append(field(L("quality.widths"), L("quality.mobile_375_tablet_768_desktop"), vpBox));
  const chk = (label, help, on) => { const l = el("label", "check"); const cb = el("input"); cb.type = "checkbox"; cb.checked = on; const t = el("span"); t.append(document.createTextNode(label), ...(help ? [el("small", "muted", help)] : [])); l.append(cb, t); scr.append(l); return cb; };
  const darkC = chk(L("quality.dark_mode_too"), null, false);
  const errC = chk(L("quality.fails_javascript_errors"), L("quality.uncaught_errors_console_errors"), true);
  const ovC = chk(L("quality.fails_if_page_overflows_sideways"), L("quality.horizontal_scroll_usual_sign_something"), true);
  const start = input(cur.start, "pnpm run dev"); start.classList.add("mono");
  scr.append(field(L("quality.start_command_optional"), L("quality.if_address_doesnt_answer_panel"), start));
  f.append(scr);
  function fillScreens(x) {
    if (x.kind !== "screens") return;
    url.value = x.url || ""; pages.value = (x.pages || ["/"]).join("\n"); start.value = x.start || "";
    const vps = x.viewports || [375, 1440];
    for (const cb of vpChecks) cb.checked = vps.includes(Number(cb.value));
    vpMore.value = vps.filter((v) => !vpChecks.some((cb) => Number(cb.value) === v)).join(", ");
    darkC.checked = !!x.dark; errC.checked = x.errors !== false; ovC.checked = x.overflow !== false;
  }
  fillScreens({ kind: "screens", ...(cur.kind === "screens" ? cur : {}) });
  // Design: each frame is a page at a width (and light/dark) next to its design: a Figma frame link or a PNG in the repo.
  const des = el("div", "qform qscr");
  des.append(el("p", "muted", L("quality.each_frame_page_width_compared")));
  const dUrl = input("", "http://localhost:5173"); dUrl.classList.add("mono");
  des.append(field(L("quality.app_address"), L("quality.where_served_computer_localhost_127"), dUrl));
  const fr = el("div", "qframes");
  const frRow = (x = {}) => {
    const r = el("div", "qframe");
    const pg = input(x.page || "/", "/"); pg.classList.add("mono"); pg.setAttribute("aria-label", L("common.page"));
    const w = input(x.vp ? String(x.vp) : "", "375"); w.inputMode = "numeric"; w.setAttribute("aria-label", L("quality.width_px"));
    const sc = el("select", "input"); sc.setAttribute("aria-label", L("quality.theme"));
    for (const [v, t] of [["light", L("quality.light")], ["dark", L("common.dark")]]) { const o = el("option", null, t); o.value = v; o.selected = (x.scheme || "light") === v; sc.append(o); }
    const ref = input(x.ref, L("quality.figma_frame_link_design_home")); ref.classList.add("mono"); ref.setAttribute("aria-label", L("common.design"));
    const del = el("button", "iconbtn sm"); del.type = "button"; del.title = L("common.remove"); del.setAttribute("aria-label", L("quality.remove_frame")); del.append(oct("x")); del.onclick = () => r.remove();
    r.append(pg, w, sc, ref, del); r.read = () => ({ page: pg.value.trim() || "/", vp: Number(w.value), scheme: sc.value, ref: ref.value.trim() });
    r.empty = () => !ref.value.trim() && !w.value.trim();
    fr.append(r);
  };
  const frHead = el("div", "qframe head"); for (const t of [L("common.page"), L("quality.width"), L("quality.theme"), L("common.design"), ""]) frHead.append(el("span", null, t));
  const addFr = el("button", "btn sm"); addFr.type = "button"; addFr.append(oct("plus"), document.createTextNode(L("quality.add_frame"))); addFr.onclick = () => { frRow(); fr.lastChild.querySelector("input").focus(); };
  const frWrap = el("div"); frWrap.append(frHead, fr, addFr);
  des.append(field(L("quality.frames"), L("quality.figma_right_click_frame_copy"), frWrap));
  const figmaSlot = el("div"); des.append(figmaSlot);
  const drawFigma = () => figmaSlot.replaceChildren(figmaBox(drawFigma));
  drawFigma();
  const maxD = input("", "3"); maxD.inputMode = "decimal"; maxD.style.maxWidth = "90px";
  des.append(field(L("quality.maximum_difference"), L("quality.share_differing_pixels_allowed_0"), maxD));
  const dchk = (label, help) => { const l = el("label", "check"); const cb = el("input"); cb.type = "checkbox"; const t = el("span"); t.append(document.createTextNode(label), el("small", "muted", help)); l.append(cb, t); des.append(l); return cb; };
  const revC = dchk(L("quality.ai_reviewer"), L("quality.claude_looks_design_screenshot_flags"));
  const dErrC = dchk(L("quality.fails_javascript_errors"), L("quality.uncaught_errors_console_errors"));
  const dStart = input("", "pnpm run dev"); dStart.classList.add("mono");
  des.append(field(L("quality.start_command_optional"), L("quality.if_address_doesnt_answer_panel"), dStart));
  f.append(des);
  function fillDesign(x) {
    if (x.kind !== "design") return;
    dUrl.value = x.url || ""; dStart.value = x.start || ""; maxD.value = String(x.maxDiff ?? 3);
    revC.checked = x.review !== false; dErrC.checked = x.errors !== false;
    fr.replaceChildren(); for (const y of x.frames?.length ? x.frames : [{}]) frRow(y);
  }
  fillDesign({ kind: "design", ...(cur.kind === "design" ? cur : {}) });
  const files = input((cur.files || []).join(", "), "src/**/*.ts, *.css");
  f.append(field(L("quality.only_if_these_files_change"), L("quality.comma_separated_patterns_empty_any"), files));
  const blk = el("label", "check"); const bc = el("input"); bc.type = "checkbox"; bc.checked = cur.blocking !== false;
  const bt = el("span"); bt.append(document.createTextNode(L("quality.blocks_2")), el("small", "muted", L("quality.if_fails_claude_keeps_working")));
  blk.append(bc, bt); f.append(blk);
  const note = el("textarea", "input"); note.rows = 3; note.value = cur.note || ""; note.placeholder = L("quality.e_g_integration_tests_need");
  f.append(field(L("quality.note_claude"), L("quality.claude_reads_when_starts_when"), note));
  function setKind(k) {
    for (const r of seg.querySelectorAll("input")) r.checked = r.value === k;
    runF.hidden = k !== "command"; blk.hidden = k === "manual"; scr.hidden = k !== "screens"; des.hidden = k !== "design";
  }
  setKind(cur.kind || "command");
  $("#qualBody").replaceChildren(f);
  const back = el("button", "btn", L("common.cancel")); back.type = "button"; back.onclick = renderQualList;
  const save = el("button", "btn primary", index >= 0 ? L("common.save") : L("quality.add")); save.type = "button";
  save.onclick = async () => {
    const kind = seg.querySelector("input:checked")?.value || "command";
    const std = { ...(cur.id && { id: cur.id }), name: name.value, kind, run: run.value, files: files.value, blocking: kind !== "manual" && bc.checked, note: note.value, ...(cur.timeout && { timeout: cur.timeout }) };
    if (kind === "screens") Object.assign(std, { run: undefined, url: url.value, pages: pages.value, start: start.value, dark: darkC.checked, errors: errC.checked, overflow: ovC.checked,
      viewports: [...vpChecks.filter((cb) => cb.checked).map((cb) => Number(cb.value)), ...vpMore.value.split(/[,\s]+/).map(Number).filter(Boolean)] });
    if (kind === "design") Object.assign(std, { run: undefined, url: dUrl.value, start: dStart.value, maxDiff: maxD.value === "" ? 3 : Number(maxD.value.replace(",", ".")),
      review: revC.checked, errors: dErrC.checked, frames: [...fr.children].filter((r) => !r.empty()).map((r) => r.read()) });
    const next = index >= 0 ? list.map((x, k) => (k === index ? std : x)) : [...list, std];
    save.disabled = true;
    try { await saveQual(scope, next); renderQualList(); }
    catch (e) { save.disabled = false; toast(e.message, "error"); }
  };
  $("#qualFoot").replaceChildren(back, save);
  name.focus();
}
$("#sumBtn").onclick = () => api(`/api/chats/${current.id}/send`, { text:
  L("quality.summarize_me_english_4_6") }).catch((e) => toast(e.message, "error"));

