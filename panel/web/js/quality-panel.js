// Calidad in Detalles: the standards of each repo the task works in, and of the one in view.
function renderQuality(c) {
  const box = $("#sbQual"), ws = !!projectOf(c.project)?.workspace, seen = ws ? repoInView(c) : "";
  const names = ws ? [...new Set([...reposOf(c), ...(seen ? [seen] : []), ...(c.quality?.items || []).map((i) => i.repo ?? homeOf(c))])] : [""];
  box.replaceChildren(...names.map((name) => {
    const items = ws ? (c.quality?.items || []).filter((i) => (i.repo ?? homeOf(c)) === name) : c.quality?.items || [];
    const g = el("div", "qgroup" + (name && name === seen && names.length > 1 ? " active" : ""));
    if (ws) {
      const h = el("h3"), t = tallyOf(items, c.quality?.running);
      h.append(oct(name ? "repo" : "file-directory"), el("span", "rname", name || L("quality.workspace_root")));
      if (t) h.append(el("span", "rtally " + t.cls, t.text));
      g.append(h);
    }
    g.append(items.length ? qualityItems(c, items, name) : qualityEmpty(c, name));
    return g;
  }));
  const items = c.quality?.items || [];
  if (!items.length) return;
  if (c.quality.gaveUp) box.append(el("div", "jnote", L("quality.claude_did_not_fix_see")));
  box.append(qualityActions(c, qualityTally(c.quality)));
}
// Nothing checked yet: list the repo's standards right away, so a new task shows what it will be held to.
function qualityEmpty(c, name) {
  const std = projStandards(c, name), d = el("div", "qempty"), list = std.d ? standardsList(std.d) : null;
  const untouched = c.quality && (!name || reposOf(c).includes(name));
  d.append(el("span", null, untouched ? L("quality.what_task_changed_not_covered")
    : !std.d ? L("quality.when_task_changes_files_panel")
    : list ? L("quality.checked_when_task_changes_files")
    : name ? L("common.repo_no_standards_yet") : L("quality.project_no_standards_yet_i")));
  if (list) d.append(list);
  const b = el("button", "btn sm"); b.type = "button"; b.append(oct("checklist"), document.createTextNode(L("quality.see_add_standards"))); b.onclick = () => openQuality(name);
  d.append(b);
  return d;
}
function qualityItems(c, items, repo) {
  const ul = el("ul", "qlist");
  for (const it of items) {
    const li = el("li", "qi " + it.state);
    li.append(oct(Q_ICON[it.state] || "circle", it.state === "running" ? "spin" : ""), el("span", "qn", it.name));
    const acts = el("span", "qa");
    const act = (label, title, fn) => { const b = el("button", "linkbtn", label); b.type = "button"; b.title = title; b.onclick = async () => { b.disabled = true; try { await fn(); } catch (e) { toast(e.message, "error"); } finally { b.disabled = false; } }; acts.append(b); };
    if (it.kind === "manual" && it.state === "todo") act(L("common.done_2"), L("quality.confirm_met"), () => qualPost("item", { key: it.key, action: "done" }));
    if (it.kind === "manual" && it.state === "pass") act(L("common.undo"), L("quality.back_waiting_confirmation"), () => qualPost("item", { key: it.key, action: "undo" }));
    if (it.state === "setup") act(it.figma ? L("quality.connect_figma") : L("quality.set_up"), it.figma ? L("quality.panel_needs_figma_token_download") : L("quality.add_frames_compare"), () => openQuality(repo));
    if (it.state === "untrusted") act(L("common.review"), L("quality.look_repos_commands_before_letting"), () => openQuality(repo));
    if (it.state === "skip") act(L("common.turn_back"), L("quality.counts_again_task"), () => qualPost("item", { key: it.key, action: "unskip" }));
    else if (it.state !== "running") act(L("quality.skip"), L("quality.dont_count_task_e_g"), () => qualPost("item", { key: it.key, action: "skip" }));
    li.append(acts);
    const meta = el("span", "qm");
    meta.append(el("span", null, Q_STATE[it.state] || it.state));
    if (it.kind === "command") meta.append(el("span", "mono", it.run));
    else if (it.kind === "screens") meta.append(el("span", "mono", it.run || ""), el("span", null, it.shots?.length ? L("common.n_screenshots", { n: it.shots.length }) : L("quality.screenshots")));
    else if (it.kind === "design") {
      meta.append(el("span", "mono", it.run || ""));
      const pcts = (it.shots || []).map((x) => x.pct).filter((x) => x != null);
      if (pcts.length) meta.append(el("span", "num", L("quality.up_p_off", { p: Math.max(...pcts) })));
      else meta.append(el("span", null, L("quality.compare_design_2")));
    } else meta.append(el("span", null, L("quality.person_confirms")));
    if (it.ms != null && it.state !== "running") meta.append(el("span", "num", fmtSecs(it.ms)));
    if (it.state === "fail" && !it.blocking) meta.append(el("span", null, L("common.only_warns")));
    if (it.state === "stopped" && it.stoppedBy) meta.append(el("span", null, L("quality.stopped_when_x_failed", { x: it.stoppedBy })));
    meta.append(el("span", null, it.scope === "repo" ? L("quality.repo_2") : L("common.yours")));
    li.append(meta);
    if ((it.kind === "screens" || it.kind === "design") && it.shots?.length && it.state !== "running") li.append(shotStrip(c, it));
    if (it.out && it.state === "setup") li.append(el("div", "qnote", it.out));
    if (it.out && (it.state === "fail" || it.state === "pass")) {
      // A failing standard's output follows Plegado; what you open or close yourself stays so across re-renders.
      const det = el("details"), ok = `${c.id}:${it.key}:${it.state}`;
      const dflt = it.state === "fail" && !foldKinds.has("qual");
      det.open = qualOutOpen.has(ok) ? qualOutOpen.get(ok) : dflt;
      det.ontoggle = () => { if (det.open === dflt) qualOutOpen.delete(ok); else qualOutOpen.set(ok, det.open); };
      det.append(el("summary", null, L("common.output")), el("pre", null, it.out));
      li.append(det);
    }
    ul.append(li);
  }
  const out = el("div"), foot = el("div", "qacts"); out.append(ul);
  // The report on the branch's PR: one comment with the results and the images, kept up to date after each check.
  if (!c.quality.running && (repo || !projectOf(c.project)?.workspace) && items.some((i) => i.state !== "skip")) {
    const pr = !repo || repo === homeOf(c) ? c.quality.pr : c.quality.prs?.[repo];
    const off = !!c.qualityPrOff?.includes(repo === homeOf(c) ? "" : repo), projAuto = state.qualityAutoPr?.[c.project] !== false;
    const open = repoDataFor === c.id && repoData?.repos.find((x) => x.name === repo)?.pr?.state === "OPEN";
    const prBtn = (cls, text, title, action) => {
      const x = el("button", cls, text); x.type = "button"; x.title = title;
      x.onclick = () => { x.disabled = true; qualPost("pr", { action, repo }).catch((e) => { x.disabled = false; toast(e.message, "error"); }); };
      return x;
    };
    // Attached by hand only with a PR to attach it to, and when it doesn't go there on its own.
    if (pr || (open && (off || !projAuto))) foot.append(attachButton(pr, repo));
    else if (projAuto && !off) {
      const w = el("span", "qpr"); w.append(el("span", "muted", L("quality.goes_pr_by_itself")), prBtn("btn sm", L("quality.dont_attach"), L("quality.dont_attach_help"), "forget"));
      foot.append(w);
    } else if (off && projAuto) foot.append(prBtn("btn sm", L("quality.attach_by_itself"), L("quality.attach_by_itself_help"), "auto"));
    if (pr) {
      const a = el("a", "qprlink", L("quality.view_comment")); a.href = pr.commentUrl; a.target = "_blank"; a.rel = "noopener";
      a.title = L("quality.posted_t", { t: new Date(pr.at).toLocaleString() });
      const w = el("span", "qpr"); w.append(a, prBtn("linkbtn", L("quality.stop_updating"), L("quality.comment_stays_pr_but_panel"), "forget")); foot.append(w);
    }
  }
  if (foot.childElementCount) out.append(foot);
  return out;
}
function attachButton(pr, repo) {
  const b = el("button", "btn sm"); b.type = "button";
  const label = () => b.replaceChildren(oct("git-pull-request"), document.createTextNode(pr ? L("quality.update_pr_n", { n: pr.number }) : L("quality.attach_pr")));
  label();
  b.title = pr ? L("quality.publishes_results_images_again_same")
    : L("quality.posts_comment_results_screenshots_branchs", { b: "claude-panel-evidence" });
  b.onclick = async () => {
    b.disabled = true; b.replaceChildren(oct("sync", "spin"), document.createTextNode(L("quality.uploading_github")));
    try { await qualPost("pr", { repo }); toast(L("quality.results_posted_pr")); }
    catch (e) { toast(e.message, "error"); label(); b.disabled = false; }
  };
  return b;
}
// What goes for the whole task: check again, or send Claude back to fix it.
function qualityActions(c, t) {
  const foot = el("div", "qacts");
  const busy = c.status !== "idle";
  if (c.quality.running) {
    const b = el("button", "btn sm"); b.type = "button"; b.append(oct("stop"), document.createTextNode(L("quality.stop_check")));
    b.onclick = () => qualPost("stop").catch((e) => toast(e.message, "error")); foot.append(b);
  } else {
    const b = el("button", "btn sm"); b.type = "button"; b.disabled = busy; b.append(oct("sync"), document.createTextNode(L("quality.check_now")));
    b.title = busy ? L("quality.working_checked_when_finishes") : L("quality.runs_checks_again_tasks_folder");
    b.onclick = () => qualPost("check").catch((e) => toast(e.message, "error")); foot.append(b);
    if (t.fail && !busy) {
      const f = el("button", "btn sm primary"); f.type = "button"; f.append(oct("tools"), document.createTextNode(L("quality.ask_claude_fix")));
      f.onclick = () => qualPost("fix").catch((e) => toast(e.message, "error")); foot.append(f);
    }
  }
  return foot;
}
// The standards a project has (the repo's and the person's own), as a plain list; null when there are none.
function standardsList(d) {
  const list = [...(d.repo?.standards || []).map((s) => ({ ...s, scope: "repo" })), ...(d.mine || []).map((s) => ({ ...s, scope: "me" }))];
  if (!list.length) return null;
  const ul = el("ul", "qlist");
  for (const s of list) {
    const li = el("li", "qi");
    li.append(oct(s.kind === "manual" ? "person" : s.kind === "screens" || s.kind === "design" ? "eye" : "terminal"), el("span", "qn", s.name));
    const meta = el("span", "qm");
    if (s.run || s.url) meta.append(el("span", "mono", s.run || s.url));
    meta.append(el("span", null, s.scope === "repo" ? L("quality.repo_2") : L("common.yours")));
    li.append(meta); ul.append(li);
  }
  return ul;
}
// A task with nothing checked yet: its project's standards, read once (again after a minute or after saving them).
const projStd = new Map(); // chat id + repo -> { d, at, loading }
function projStandards(c, repo = "") {
  const key = c.id + "\n" + repo;
  let e = projStd.get(key);
  if (!e || (!e.loading && Date.now() - e.at > 60_000)) {
    e = { d: e?.d || null, at: Date.now(), loading: true }; projStd.set(key, e);
    api(`/api/chats/${c.id}/quality?repo=${encodeURIComponent(repo)}`).then((d) => { e.d = d; }, () => {}).finally(() => {
      e.loading = false; e.at = Date.now();
      if (current?.id === c.id) renderQuality(current);
    });
  }
  return e;
}
// A folder with no task: what will be checked in its tasks, and the way into the dialog.
async function renderProjectQuality(p, d) {
  const box = $("#sbQual"), repo = repoInView({ project: p });
  if (!d) {
    box.replaceChildren(loading(L("common.reading")));
    try { d = await api(`/api/projects/quality?project=${encodeURIComponent(p)}&repo=${encodeURIComponent(repo)}`); } catch { d = null; }
    if (projView !== p || current || repoInView({ project: p }) !== repo) return; // moved on meanwhile
  }
  box.replaceChildren();
  const g = el("div", "qgroup"); if (repo) { const h = el("h3"); h.append(oct("repo"), el("span", "rname", repo)); g.append(h); }
  const list = d && standardsList(d);
  const wrap = el("div", "qempty");
  wrap.append(el("span", null, list
    ? repo ? L("quality.checked_every_task_changes_files") : L("quality.checked_every_task_project_changes")
    : repo ? L("common.repo_no_standards_yet") : L("quality.project_no_standards_yet_i")));
  if (list) wrap.append(list);
  const b = el("button", "btn sm"); b.type = "button"; b.append(oct("checklist"), document.createTextNode(L("quality.see_add_standards"))); b.onclick = () => openQuality(repo);
  wrap.append(b); g.append(wrap); box.append(g);
}
const fmtSecs = (ms) => ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
$("#qualManage").onclick = (ev) => { ev.preventDefault(); openQuality(); };
$("#qualBtn").onclick = () => { $("#moreMenu").open = false; openQuality(); };

