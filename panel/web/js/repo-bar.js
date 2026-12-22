// ---------- the repo bar: where this task works, at a glance ----------
// In a workspace a task can change several repos: one card each, with its branch, its PR and its quality standards.
// The repo in view (the outlined card) decides what Calidad and the standards dialog show. It is the one
// Claude is working in; you can pick another, and with nothing done yet it is the last one you picked in that project.
let repoData = null, repoDataFor = "", repoSeq = 0;
const lastRepo = (project) => localStorage.getItem("panelGhRepo:" + project) || "";
const projectOf = (name) => state.projects.find((p) => p.name === name);
const homeOf = (c) => c.repo || "";
// The repos a task works in: its own and the others it has changed.
const reposOf = (c) => [homeOf(c), ...(Array.isArray(c.repoWork) ? c.repoWork : Object.keys(c.repoWork || {}))].filter((n, i, all) => n && all.indexOf(n) === i);
function repoInView(c) {
  const names = projectOf(c.project)?.repos?.map((r) => r.name);
  if (!names) return "";
  return [c.activeRepo, ...reposOf(c), lastRepo(c.project), names[0]].find((n) => n && names.includes(n)) || "";
}
const ghWant = (c) => ghParent(c.project, repoInView(c));
async function refreshRepos(full = true) {
  const c = sideChat();
  if (!c || document.hidden) return;
  const seq = ++repoSeq;
  if (repoDataFor !== c.id) { repoData = null; repoDataFor = c.id; renderRepoBar(); full = true; }
  const ask = async (more) => {
    let d;
    try { d = await api(`/api/repos?${c.pseudo ? "project=" + encodeURIComponent(c.project) : "chat=" + c.id}&repo=${encodeURIComponent(lastRepo(c.project))}${more ? "&full=1" : ""}`); } catch { return; }
    if (seq !== repoSeq || sideChat()?.id !== c.id) return;
    // Read from git alone: keep what GitHub said a moment ago, if the branch is still the same.
    if (!more) for (const x of d.repos) { const o = repoData?.repos.find((y) => y.name === x.name && y.branch === x.branch); if (o) { x.pr = o.pr; x.github = o.github; x.ghError = o.ghError; } }
    const prs = (x) => x?.repos.map((r) => [r.name, r.pr?.number, r.pr?.state].join()).join("\n");
    const first = !repoData, prMoved = prs(repoData) !== prs(d); repoData = d;
    const own = !c.pseudo && d.repos.find((x) => x.name === d.home); if (own?.isRepo) syncBranch(c.id, own.branch);
    renderRepoBar();
    if (((first && d.workspace) || prMoved) && current) renderQuality(current);
  };
  await ask(false);
  if (full && seq === repoSeq) await ask(true);
}
function selectRepo(name) {
  const c = sideChat(); if (!c) return;
  localStorage.setItem("panelGhRepo:" + c.project, name);
  if (current) { current.activeRepo = name; api(`/api/chats/${current.id}/repo`, { repo: name }).catch((e) => toast(e.message, "error")); }
  repoChanged();
}
// Another repo in view: by hand, or because Claude moved to it.
function repoChanged() {
  renderRepoBar(); refreshRepos();
  if (current) renderQuality(current); else if (projView) renderProjectQuality(projView);
}
// Items checked before the panel told repos apart have none: they are the task's own repo's.
const repoItems = (c, name) => (c.quality?.items || []).filter((i) => !name || (i.repo ?? homeOf(c)) === name);
function tallyOf(items, running) {
  const t = qualityTally({ items });
  if (!t.total) return null;
  const busy = running && t.running > 0;
  return t.fail ? { cls: "fail", icon: "x-circle-fill", short: L(t.fail === 1 ? "repo_bar.1_failing" : "repo_bar.n_failing", { n: t.fail }), text: L(t.fail === 1 ? "repo_bar.1_failing" : "repo_bar.n_failing", { n: t.fail }) }
    : busy ? { cls: "", icon: "sync", spin: true, short: `${t.pass}/${t.total}`, text: L("repo_bar.checking") }
    : t.todo ? { cls: "todo", icon: "circle", short: `${t.pass}/${t.total}`, text: L("repo_bar.n_confirm", { n: t.todo }) }
    : { cls: t.running ? "" : "pass", icon: t.running ? "circle" : "check-circle-fill", short: `${t.pass}/${t.total}`, text: `${t.pass}/${t.total}` };
}
async function showQuality() {
  const box = document.querySelector('details.sb[data-k="qual"]'); if (!box) return;
  if (document.body.classList.contains("noside") || $("#panelBtn").getAttribute("aria-pressed") === "false") $("#panelBtn").click();
  $("#sbtDet").click(); box.open = true; box.scrollIntoView({ block: "start", behavior: "smooth" });
}
function repoPr(x) {
  const p = x.pr;
  if (!p) return { cls: "", icon: "git-pull-request", text: x.github?.open && x.branch === x.github.defaultBranch ? L(x.github.open === 1 ? "repo_bar.1_open_pr" : "repo_bar.n_open_prs", { n: x.github.open }) : L("common.no_pr"),
    title: L(x.github?.open === 1 ? "repo_bar.branch_no_pr_repo_1" : "repo_bar.branch_no_pr_repo_n", { n: x.github?.open || 0 }) };
  const c = p.checks || {}, t = [`#${p.number} ${p.title}`];
  let cls = "pass", mark = "check-circle-fill", say = L("repo_bar.open");
  if (p.state === "MERGED") { cls = "merged"; mark = ""; say = L("repo_bar.merged"); }
  else if (p.state === "CLOSED") { cls = ""; mark = ""; say = L("repo_bar.closed"); }
  else if (c.fail) { cls = "fail"; mark = "x-circle-fill"; say = L("common.n_t_failing", { n: c.fail, t: c.total }); }
  else if (p.merge === "DIRTY") { cls = "fail"; mark = "alert"; say = L("common.conflicts"); }
  else if (c.pending) { cls = "todo"; mark = "clock"; say = L("common.n_running", { n: c.pending }); }
  else if (p.draft) { cls = ""; mark = ""; say = L("common.draft_2"); }
  else if (!c.total) { cls = ""; mark = ""; say = L("common.no_checks"); }
  t.push(say); if (p.review === "APPROVED") t.push(L("common.approved")); if (p.review === "CHANGES_REQUESTED") t.push(L("common.changes_requested"));
  return { cls, icon: p.state === "MERGED" ? "git-merge" : "git-pull-request", text: `#${p.number}`, mark, say: p.state === "OPEN" && !p.draft ? "" : say, title: t.join("\n") };
}
// What fails in its repos (the PR's checks or conflicts, a quality standard), in the task's head: a click goes to it.
function renderRepoWarn(c, d, list) {
  const out = [];
  for (const x of c && !c.pseudo ? list : []) {
    const name = d.workspace ? x.name : "", pick = () => { if (name && name !== repoInView(c)) selectRepo(name); }, p = x.github && x.pr && repoPr(x), t = tallyOf(repoItems(c, name), c.quality?.running);
    if (p?.cls === "fail") out.push({ k: "pr:" + x.name, icon: "git-pull-request", text: `${name} ${p.text}`.trim(), title: [name, p.title].filter(Boolean).join("\n"), go: () => { pick(); tdGithub(c.project, name); } });
    if (t?.cls === "fail") out.push({ k: "q:" + x.name, icon: t.icon, text: `${L("common.quality")}: ${t.text}`, title: [name, `${L("common.quality_standards")}: ${t.text}`].filter(Boolean).join("\n"), go: () => { pick(); showQuality(); } });
  }
  const box = $("#repoWarn"); box.hidden = !out.length;
  pjDraw(box, JSON.stringify([c?.id, out]), () => out.map((o) => { const b = pjButton(o.k, "repowarn", [oct(o.icon), el("span", null, o.text)], o.go); b.title = o.title; b.setAttribute("aria-label", o.title.replaceAll("\n", ", ")); return b; }));
}
function renderRepoBar() {
  const box = $("#repoBar"), c = sideChat(), d = c && repoDataFor === c.id ? repoData : null;
  renderTrust(c, d);
  const list = (d?.repos || []).filter((x) => x.isRepo);
  // On a task it is in Detalles, and its head only says what fails; before there is one, it is where you pick the repo.
  const place = c?.pseudo ? $(".submeta") : $("#sbRepo"); if (box.parentNode !== place) place.append(box);
  renderRepoWarn(c, d, list);
  box.hidden = !list.length;
  if (!list.length) { box.replaceChildren(); return; }
  // Redrawn while a menu hangs from a button of the bar or it has the focus: give it back to the same button.
  const focus = box.contains(document.activeElement) ? document.activeElement.dataset.f : "";
  const seen = d.workspace ? repoInView(c) : "", cards = [];
  const part = (card, cls, f, title, fn, ...kids) => {
    const b = el("button", cls); b.type = "button"; b.title = title; b.dataset.f = card.dataset.repo + ":" + f; b.append(...kids); b.onclick = fn; card.append(b); return b;
  };
  for (const x of list) {
    const on = d.workspace && x.name === seen;
    const card = el("div", "repocard" + (on ? " active" : d.workspace ? " other" : "")); card.dataset.repo = x.name; card.setAttribute("role", "group"); card.setAttribute("aria-label", x.label);
    if (d.workspace) {
      const live = !c.pseudo && c.status === "working" && c.workRepo === x.name;
      const b = part(card, "rname", "name", live ? L("repo_bar.claude_working_here_now") : x.working && !c.pseudo ? L("common.task_works_repo") : L("repo_bar.selected_repo"), () => { if (!on) selectRepo(x.name); }, oct("repo"), document.createTextNode(x.name));
      if (live) b.append(el("span", "live"));
      b.setAttribute("aria-pressed", String(on));
    }
    const br = el("span", "b", x.branch || L("common.no_branch"));
    const notes = [x.ahead && L("common.n_push", { n: x.ahead }), x.behind && L("common.n_pull", { n: x.behind }), x.changes && L(x.changes === 1 ? "common.1_uncommitted_change" : "common.n_uncommitted_changes", { n: x.changes }), x.copy && L("repo_bar.separate_copy")].filter(Boolean);
    const g = part(card, "rbranch", "branch", [x.branch, ...notes, L("repo_bar.git_pull_push_branches")].filter(Boolean).join("\n"), (ev) => { ev.stopPropagation(); openGitMenu(ev.currentTarget, x.name); }, oct("git-branch"), br);
    g.setAttribute("aria-haspopup", "dialog");
    if (x.ahead) g.append(el("small", null, "↑" + x.ahead));
    if (x.behind) g.append(el("small", null, "↓" + x.behind));
    if (x.changes) g.append(el("small", "chg", "●" + x.changes));
    if (x.github) {
      const p = repoPr(x);
      part(card, "rpr " + p.cls, "pr", p.title, () => { if (d.workspace && x.name !== seen) selectRepo(x.name); tdGithub(c.project, d.workspace ? x.name : ""); },
        ...[oct(p.icon), document.createTextNode(p.text + (p.say ? " " + p.say : "")), p.mark && oct(p.mark)].filter(Boolean));
    }
    const t = !c.pseudo && tallyOf(repoItems(c, d.workspace ? x.name : ""), c.quality?.running);
    const ask = x.untrusted && !t?.spin && t?.cls !== "fail"; // its commands wait for your yes: nothing is checked until then
    const word = el("span", "qword", L("common.quality"));
    part(card, "rqual " + (ask ? "todo" : t?.cls || ""), "qual", ask ? L("quality.trust_pending") : t ? `${L("common.quality_standards")}: ${t.text}` : x.standards ? L(x.standards === 1 ? "repo_bar.1_quality_standard_checked_when" : "repo_bar.n_quality_standards_checked_when", { n: x.standards }) : L("common.repo_no_standards_yet"),
      () => { if (d.workspace && x.name !== seen) selectRepo(x.name); showQuality(); },
      oct(ask ? "lock" : t?.icon || "checklist", t?.spin ? "spin" : ""), word, document.createTextNode(t ? t.short : String(x.standards)));
    cards.push(card);
  }
  if (d.workspace && d.all.length > 1) {
    const b = el("button", "repoadd"); b.type = "button"; b.id = "repoAdd"; b.dataset.f = ":add"; b.setAttribute("aria-haspopup", "dialog"); b.setAttribute("aria-expanded", String(!!repoPop));
    b.append(oct("chevron-down"), document.createTextNode(L("common.n_repos", { n: d.all.length }))); b.title = L("common.switch_repo_n_workspace", { n: d.all.length });
    b.onclick = () => (repoPop ? closeRepoMenu() : openRepoMenu(b, d.all.map((r) => r.name), reposOf(c), (n) => { closeRepoMenu(); if (n !== seen) selectRepo(n); }, seen, Object.fromEntries(d.all.map((r) => [r.name, r.branch]))));
    cards.push(b);
  }
  box.replaceChildren(...cards);
  if (focus) [...box.querySelectorAll("button")].find((b) => b.dataset.f === focus)?.focus();
}

