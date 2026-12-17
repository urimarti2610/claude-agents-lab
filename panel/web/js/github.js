// Workspace: which repo the box shows. Follows the task's repo unless picked by hand; at the root, the last one picked.
let ghRepoName = "";
// The GitHub tab is always shown: "loading" (greyed, spinner) on a first load, "off" (greyed, why in its tooltip)
// with no repo or an error, "ready" otherwise. Background refreshes of the same repo leave it as it is.
function ghTabState(st, why) {
  const t = $("#sbtGh");
  t.disabled = st !== "ready";
  t.classList.toggle("loading", st === "loading");
  t.setAttribute("aria-busy", String(st === "loading"));
  t.title = st === "loading" ? L("github.loading_github") : st === "off" ? why : "";
  if (st !== "ready") $("#cntGh").hidden = true;
}
// Resolves once the list on screen is up to date, also when a newer refresh overtakes this one.
let ghLast = null;
async function refreshGh(fresh) {
  let run = ghLast = loadGh(fresh);
  for (await run; run !== ghLast; await run) run = ghLast;
}
async function loadGh(fresh) {
  const cur = sideChat();
  if (!cur || state.role === "pm") return; // product sees nothing of GitHub
  const project = cur.project, seq = ++ghSeq;
  const want = ghWant(cur);
  const pages = ghPages(), key = project + "\n" + want + (pages ? "\npage" : "");
  const box = $("#ghBody");
  if (ghFor !== key) { box.replaceChildren(loading(L("common.loading"))); ghTabState("loading"); }
  ghFor = key;
  setBusy(ghRefresh, box, true);
  let g;
  try { g = await api(`/api/gh?project=${encodeURIComponent(project)}&repo=${encodeURIComponent(want)}${fresh ? "&fresh=1" : ""}`); }
  catch (e) { g = { error: e.message }; }
  // An action is running on this list: don't redraw it halfway, the action ends with its own refresh.
  if (ghHold?.view === key) await ghHold.done;
  if (seq !== ghSeq) return;
  setBusy(ghRefresh, box, false);
  if (!fresh && ghShown === key && ghInUse()) return; // a menu or a half-written issue: the next refresh will do (gh-tab.js)
  ghRepoName = g.repoName || "";
  const repo = ghRepoName;
  renderGhRepos(cur, project, g.repos || []);
  const has = !!g.repo;
  ghTabState(has ? "ready" : "off", g.error || L("github.project_no_github_repo"));
  // Loading GitHub never switches tabs: the GitHub tab only opens when you click it.
  if (!has && !g.error) { if (sbTab === "gh") setSbTab("det", false); return; }
  if (g.error) { const n = el("div", "jnote", g.error); box.replaceChildren(n); n.style.display = "flex"; n.style.alignItems = "center"; n.append(ghRefresh); return; }
  const alerts = g.security?.alerts || [];
  const failing = g.prs.filter((p) => p.checks.fail).length;
  $("#cntGh").hidden = false; $("#cntGh").textContent = String(g.prs.length);
  $("#cntGh").title = L("github.n_open_prs", { n: g.prs.length }) + (failing ? L("github.n_red_checks", { n: failing }) : "") + (g.issues?.length ? L("github.n_open_issues", { n: g.issues.length }) : "") + (g.security?.code?.alerts?.length || g.security?.secrets?.alerts?.length || alerts.length ? L("github.n_security_alerts", { n: alerts.length + (g.security?.code?.alerts?.length || 0) + (g.security?.secrets?.alerts?.length || 0) }) : "");

  if (pages) g.prs = ghByNeed(g.prs);
  g.prs = cmtFirst(g.prs, (p) => `gh:${g.repo}#${p.number}`); // new comments on it: first
  // Pull requests
  if (prSelFor !== ghFor) { prSel.clear(); prSelFor = ghFor; prPicking = false; }
  for (const n of [...prSel]) if (!g.prs.some((p) => p.number === n)) prSel.delete(n);
  bulkCtx = { g, project, repo };
  const prBox = [];
  if (!g.prs.length) prBox.push(gempty("git-pull-request", L("github.no_open_prs")));
  const multi = g.prs.length > 1; // selecting only makes sense with two or more
  const inView = repoData?.repos.find((x) => x.name && x.working && ghParent(project, x.name) === ghRepoName);
  const myBranch = inView && repoDataFor === cur.id ? inView.branch : !ghRepoName || ghRepoOf(cur) === ghRepoName ? cur.worktree?.branch || cur.branch : "";
  const prRows = [];
  for (const p of g.prs) {
    const row = el("div", "gpr" + (multi && prPicking ? " pick" : ""));
    row.dataset.by = p.author || ""; row.dataset.find = ghFold(["#" + p.number, p.title, p.branch, p.jiraKey, p.author].join(" ")); prRows.push([row, p]);
    const top = el("div", "gtop");
    const pick = el("input", "prsel"); pick.hidden = !(multi && prPicking); pick.type = "checkbox"; pick.checked = prSel.has(p.number);
    pick.setAttribute("aria-label", L("github.select_n", { n: p.number }));
    pick.onchange = () => { pick.checked ? prSel.add(p.number) : prSel.delete(p.number); renderBulk(); };
    top.append(pick, gchip(p.draft ? "muted" : "ok", p.draft ? "pencil" : "git-pull-request", L(p.draft ? "common.draft_2" : "common.open")), extLink(p.url, "#" + p.number), cmtBadge(`gh:${g.repo}#${p.number}`));
    if (p.jiraKey) top.append(p.jiraUrl ? extLink(p.jiraUrl, p.jiraKey) : el("span", null, p.jiraKey));
    top.append(el("span", null, `${p.author || ""} · ${ago(p.updated)}`));
    const title = el("div", "gtitle" + (p.branch === myBranch ? " mine" : ""), p.title);
    const meta = el("div", "gmeta prline");
    const br = el("code", null, `${p.branch} → ${p.base}`); meta.append(br);
    const diff = el("span"); diff.append(el("span", "add", `+${p.additions}`), document.createTextNode(" "), el("span", "del", `−${p.deletions}`), document.createTextNode(L("github.n_files", { n: p.files }))); meta.append(diff);
    // Branch and size on the left; on the right the same status columns as the PRs under a Jira ticket.
    br.title = br.textContent;
    const c = p.checks;
    meta.append(prStatus({ review: p.review, comments: p.unresolved,
      commentsLabel: p.unresolved && L(p.unresolved === 1 ? "github.1_unresolved_comment" : "github.n_unresolved_comments", { n: p.unresolved }),
      ci: { ...c, state: !c.total ? "none" : c.fail ? "failure" : c.pending ? "pending" : "success" }, conflicts: p.state === "DIRTY" }));
    const note = STATE_NOTE[p.state] && p.state !== "DRAFT" && p.state !== "DIRTY" ? el("div", "jnote", STATE_NOTE[p.state]) : null;

    // All the buttons in one line: what GitHub does now (merge, update branch), then what a Claude task does.
    const btns = el("div", "gbtns"), acts = {}; // acts: the same buttons by name, for the project page (gh-tab.js)
    // Blocked by branch protection, but an admin can merge anyway (gh pr merge --admin).
    const bypass = p.state === "BLOCKED" && g.canBypass;
    const label = bypass ? L(pages ? "signals.gh_merge_bypass" : "github.merge_bypass") : pages ? L("signals.gh_merge") : "Merge";
    // GitHub's "Update branch": shown whenever the PR is behind its base and you can push to it.
    const updateBtn = () => {
      const upd = el("button", "btn sm"); upd.type = "button"; upd.append(oct("sync"), document.createTextNode(L("common.update_branch")));
      upd.title = L("github.brings_latest_b_into_pr", { b: p.base });
      upd.onclick = () => ghAction(upd, L("common.update_branch"), async () => { await api("/api/gh/update-branch", { project, repo, number: p.number }); toast(L("github.n_branch_updated", { n: p.number })); });
      return upd;
    };
    const autoBtn = (behind) => autoMergeBtn(g, p, project, repo, behind);
    const canAuto = g.autoMerge && g.methods.length && !p.draft && !p.autoMerge && p.state !== "DIRTY";
    if (p.autoMerge) { const on = gst("ok", "clock", L("github.auto_merge_on")); on.title = L("github.auto_merge_on_title"); btns.append(on); }
    if (p.draft) {
      const ready = el("button", "btn sm", L("github.ready_review")); ready.type = "button";
      ready.onclick = () => ghAction(ready, L("github.ready_review"), async () => { await api("/api/gh/ready", { project, repo, number: p.number }); toast(L("github.n_ready_review", { n: p.number })); });
      btns.append(acts.ready = ready);
    } else if (p.state === "BEHIND") {
      // Not mergeable until it has the base's latest commits: offer that instead of Merge, and both in one click.
      btns.append(acts.update = updateBtn());
      if (canAuto) btns.append(acts.auto = autoBtn(true));
    } else if (g.methods.length && (MERGEABLE.has(p.state) || bypass)) {
      const sel = el("select", "input"); sel.setAttribute("aria-label", L("github.merge_type"));
      for (const m of g.methods) sel.append(new Option(MERGE_LABEL[m], m));
      sel.value = g.methods.includes(prefs.merge) ? prefs.merge : g.methods[0];
      const merge = el("button", "btn sm primary"); merge.type = "button"; merge.append(oct("git-merge"), document.createTextNode(label));
      if (bypass) merge.title = L("github.youre_repo_admin_merges_even");
      let armed = false, armT;
      merge.onclick = async () => {
        // Two clicks: merging is hard to undo.
        if (!armed) {
          armed = true; merge.lastChild.textContent = bypass ? L("github.confirm_bypassing_rules") : c.fail ? L("github.sure_there_red_checks") : L("github.confirm_m", { m: MERGE_LABEL[sel.value].toLowerCase() });
          merge.classList.replace("primary", "danger"); clearTimeout(armT);
          armT = setTimeout(() => { armed = false; merge.lastChild.textContent = label; merge.classList.replace("danger", "primary"); }, 5000);
          return;
        }
        clearTimeout(armT); armed = false; merge.lastChild.textContent = label; merge.classList.replace("danger", "primary");
        return ghAction(merge, L("github.merging"), async () => {
          const r = await api("/api/gh/merge", { project, repo, number: p.number, method: sel.value, deleteBranch: true, admin: bypass, jiraKey: p.jiraKey || "" });
          toast(...mergeSaid(p.number, r));
          refreshJira(true);
        });
      };
      const split = el("span", "gsplit"); split.append(acts.method = sel, acts.merge = merge); // the method and its button read as one control
      btns.append(split);
    } else if (canAuto && p.state !== "UNKNOWN") btns.append(acts.auto = autoBtn(p.canUpdate)); // blocked (checks, reviews): merges once they pass
    // Behind but not BEHIND (the repo doesn't require up-to-date branches, or it's a draft or blocked): also offer it, like GitHub.
    if (p.canUpdate && p.state !== "BEHIND" && !acts.update) btns.append(acts.update = updateBtn());
    // The newest task sent to this PR from here (fix, comments, several at once): open or archived.
    // The buttons stay: a PR can need a different kind of help later.
    const prKey = ghKey(g, "#" + p.number), prTask = linkedTask(project, bySource(prKey));
    const prOwn = prTask && ownerButton(prTask, "#" + p.number, "#" + p.number);
    if ((c.fail || p.state === "DIRTY" || p.state === "BEHIND" || p.review === "CHANGES_REQUESTED")) {
      const fix = el("button", "btn sm"); fix.type = "button"; fix.append(oct("sparkle-fill"), document.createTextNode(L("common.fix")));
      fix.title = L("github.opens_new_task_separate_copy");
      const why = [c.fail && L("github.checks_x_failing_see_gh", { x: c.failed.join(", "), n: p.number }),
        p.state === "DIRTY" && L("github.conflicts_b", { b: p.base }), p.state === "BEHIND" && L("github.behind_b", { b: p.base }),
        p.review === "CHANGES_REQUESTED" && L("github.changes_requested_review_see_gh", { n: p.number })].filter(Boolean).join("; ");
      fix.onclick = () => ghFixTask(project, repo, fix, L("github.fix_pr_n_t", { n: p.number, t: p.title }),
        L("github.pr_n_b_repo_cant", { n: p.number, b: p.branch, repo: g.repo, why }), [prKey]);
      btns.append(acts.fix = fix);
    }
    if (p.unresolved) {
      const ans = el("button", "btn sm"); ans.type = "button"; ans.append(oct("comment-discussion"), document.createTextNode(L("github.address_comments")));
      ans.title = L("github.sends_unresolved_review_comments_task");
      ans.onclick = async () => {
        ans.disabled = true;
        let d;
        try { d = await api(`/api/gh/pr?project=${encodeURIComponent(project)}&repo=${encodeURIComponent(repo)}&number=${p.number}`); }
        catch (e) { toast(e.message, 6000, "error"); ans.disabled = false; return; }
        if (!d.threads.length) { toast(L("github.no_unresolved_comments_left")); refreshGh(true); return; }
        const msg = L("github.unresolved_review_comments_pr_n", { n: p.number, b: p.branch, repo: g.repo, threads: threadsText(d.threads) });
        if (chatForBranch(p.branch)) { await sendToAgent(p.branch, msg); ans.disabled = false; }
        else ghFixTask(project, repo, ans, L("github.pr_n_comments_t", { n: p.number, t: p.title }),
          msg + "\n\n" + L("github.folder_separate_copy_switch_prs", { n: p.number, b: p.branch }), [prKey]);
      };
      btns.append(acts.answer = ans);
    }
    const more = el("button", "linkbtn gmore", L(ghOpen.has(p.number) ? "common.hide" : "github.show_changes")); more.type = "button";
    top.append(more);
    const detail = el("div", "gdetail"); detail.hidden = !ghOpen.has(p.number);
    const loadDetail = async () => {
      detail.replaceChildren(loading(L("common.loading")));
      try {
        const d = await api(`/api/gh/pr?project=${encodeURIComponent(project)}&repo=${encodeURIComponent(repo)}&number=${p.number}`);
        const parts = [];
        if (d.checks.length) {
          const ul = el("ul");
          for (const k of d.checks) {
            const kind = ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(k.state) ? "ok" : ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(k.state) ? "fail" : "pend";
            const li = el("li"); li.append(gst(kind, kind === "ok" ? "check-circle-fill" : kind === "fail" ? "x-circle-fill" : "clock", ""));
            li.append(k.url ? extLink(k.url, k.name, "p") : el("span", "p", k.name)); ul.append(li);
          }
          parts.push(el("b", null, "Checks"), ul);
        }
        const fl = el("ul");
        for (const f of d.files) { const li = el("li"); li.append(el("span", "p", f.path), el("span", "add", `+${f.additions}`), el("span", "del", `−${f.deletions}`)); fl.append(li); }
        parts.push(el("b", null, L("github.files_n", { n: d.files.length }) + ` · ${d.commits} commit${d.commits === 1 ? "" : "s"}`), fl);
        if (d.body) { parts.push(el("b", null, L("common.description")), el("pre", null, d.body)); }
        if (d.threads?.length) {
          parts.push(el("b", null, L("github.unresolved_comments_n", { n: d.threads.length })));
          for (const t of d.threads) {
            const th = el("div", "gthread");
            const where = `${t.path}${t.line ? ":" + t.line : ""}`;
            th.append(t.url ? extLink(t.url, where, "p") : el("span", "p", where));
            if (t.outdated) th.append(el("span", "jnote", L("github.code_changed_since")));
            for (const c of t.comments) { const q = el("div", "gq"); q.append(el("b", null, c.author + ": "), document.createTextNode(c.body)); th.append(q); }
            parts.push(th);
          }
        }
        if (d.reviews.length) parts.push(el("div", "jnote", L("github.reviews") + d.reviews.map((r) => `${r.author} (${r.state.toLowerCase()})`).join(", ")));
        detail.replaceChildren(...parts);
      } catch (e) { detail.replaceChildren(el("div", "jnote", e.message)); }
    };
    if (!detail.hidden) loadDetail();
    more.onclick = () => {
      detail.hidden = !detail.hidden; more.textContent = L(detail.hidden ? "github.show_changes" : "common.hide");
      detail.hidden ? ghOpen.delete(p.number) : (ghOpen.add(p.number), loadDetail());
    };
    // Copilot review: only on this task's PR, where its comments have a task to go to.
    // It loads later than the rest, so it goes under the buttons: showing up must not move them.
    const copTask = pages ? ghCopilotTask(g, p, myBranch, prTask) : p.branch === myBranch && chatForBranch(p.branch);
    const cop = copTask ? copilotBlock(project, repo, g, p, copTask) : null;
    if (pages) ghPrRow(row, { p, g, project, repo, pick, acts, more, bypass, own: prOwn, cop, detail, mine: p.branch === myBranch });
    else row.append(top, title, meta, ...(note ? [note] : []), ...(prOwn ? [prOwn] : []), btns, ...(cop ? [cop] : []), detail);
    prBox.push(row); if (!pages) ghTabsFitter.observe(btns);
  }
  // A branch with work but no PR yet: one click asks its agent to open it.
  if (myBranch && myBranch !== g.defaultBranch && !g.prs.some((p) => p.branch === myBranch) && !cur.pseudo && (inView || cur.isRepo !== false)) {
    const mk = el("button", "btn sm"); mk.type = "button"; mk.append(oct("git-pull-request"), document.createTextNode(L("github.create_pr_b", { b: myBranch })));
    mk.onclick = () => sendToAgent(myBranch, L("github.open_pr_branch_b_against", { b: myBranch, base: g.defaultBranch }) + (inView && inView.name !== (cur.repo || "") ? " " + L("github.repo_r", { r: inView.name }) : ""));
    const wrap = el("div", "gbtns"); wrap.style.margin = "6px 0"; wrap.append(mk); prBox.unshift(wrap);
  }
  // Several Dependabot PRs: one task combines them in a single PR, makes it build and pass CI.
  const deps = g.prs.filter((p) => /^dependabot\//.test(p.branch));
  if (deps.length > 1) {
    const base = deps[0].base || g.defaultBranch;
    const comb = el("button", "btn sm"); comb.type = "button"; comb.append(oct("git-merge"), document.createTextNode(L("github.combine_n_dependabot_prs_into", { n: deps.length })));
    comb.title = L("github.opens_new_task_combines_into");
    comb.onclick = () => {
      const br = `deps/combinado-${new Date().toISOString().slice(0, 10)}`;
      const lines = deps.map((p) => `- #${p.number} ${p.title} (${p.branch})`).join("\n");
      ghFixTask(project, repo, comb, L("github.combine_n_dependabot_prs", { n: deps.length }), L("github.combine_into_one_pr_n", { n: deps.length, repo: g.repo, lines, br, base }), [ghKey(g, ":dependabot-prs")]);
    };
    const wrap = el("div", "gbtns"); wrap.style.margin = "6px 0";
    const depTask = linkedTask(project, bySource(ghKey(g, ":dependabot-prs")));
    if (!depTask || depTask.archived) wrap.append(comb);
    const depOwn = depTask && ownerButton(depTask, "Dependabot", "Dependabot");
    if (depOwn) depOwn.style.marginTop = "0";
    prBox.unshift(...(depOwn ? [depOwn] : []), wrap);
  }
  if (multi) prBox.unshift(bulkBox);
  if (multi) { ghPrFilterFill(g.prs); prBox.unshift(ghPrBar); }
  ghPrRows = { rows: prRows, g: multi ? g : null };
  ghPrFilter();

  // Issues: each one can become its own Claude task on its own branch; the PR it opens closes the issue on merge.
  const issueBox = [];
  if (g.issues === null) issueBox.push(gempty("issue-opened", L("github.repo_issues_turned_off")));
  else {
    const add = el("button", "linkbtn", L("github.new_issue")); add.type = "button";
    const form = el("div", "gnew"); form.hidden = true;
    const ti = el("input", "input"); ti.placeholder = L("common.title"); ti.setAttribute("aria-label", L("github.issue_title"));
    const de = el("textarea", "input"); de.rows = 3; de.placeholder = L("common.description_optional"); de.setAttribute("aria-label", L("common.description"));
    const mk = el("button", "btn primary sm", L("github.create_issue")); mk.type = "button";
    const mkGive = el("button", "btn sm", L("common.create_give_claude")); mkGive.type = "button";
    const doCreate = async (thenGive) => {
      if (!ti.value.trim()) return toast(L("common.give_title"), "warning");
      mk.disabled = mkGive.disabled = true;
      try {
        const made = await api("/api/gh/issue-create", { project, repo, title: ti.value.trim(), body: de.value.trim() });
        toast(L("github.issue_n_created", { n: made.number }));
        if (thenGive && made.number) await ghIssueToClaude(project, repo, g, { number: made.number, title: ti.value.trim(), url: made.url }, mkGive);
        refreshGh(true);
      } catch (e) { toast(e.message, 6000, "error"); mk.disabled = mkGive.disabled = false; }
    };
    mk.onclick = () => doCreate(false); mkGive.onclick = () => doCreate(true);
    const fb = el("div", "gbtns"); fb.append(mk, mkGive);
    form.append(ti, de, fb);
    add.onclick = () => { form.hidden = !form.hidden; add.hidden = !form.hidden; if (!form.hidden) ti.focus(); };
    issueBox.push(add, form);
    if (!g.issues.length) issueBox.push(gempty("issue-opened", L("github.no_open_issues")));
    for (const i of g.issues) {
      const row = el("div", "gpr");
      const top = el("div", "gtop");
      top.append(oct("issue-opened"), extLink(i.url, "#" + i.number), el("span", null, `${i.author || ""} · ${ago(i.updated)}`));
      const meta = el("div", "gmeta");
      for (const lb of i.labels) { const t = el("span", "glabel"); const dot = el("i"); if (lb.color) dot.style.background = "#" + lb.color; t.append(dot, document.createTextNode(lb.name)); meta.append(t); }
      if (i.assignees.length) meta.append(gst("muted", "person", i.assignees.join(", ")));
      const btns = el("div", "gbtns"), acts = {};
      const owner = linkedTask(project, (c) => bySource(ghKey(g, "#" + i.number))(c) || (!c.archived && (!ghRepoName || ghRepoOf(c) === ghRepoName) && ghIssueOf(c) === i.number));
      const own = owner && ownerButton(owner, "#" + i.number, "#" + i.number);
      if (!owner || owner.archived) {
        const give = el("button", "btn sm"); give.type = "button"; give.append(oct("play"), document.createTextNode(L("common.give_claude")));
        give.title = L("github.assigns_opens_new_claude_task");
        give.onclick = () => ghIssueToClaude(project, repo, g, i, give);
        btns.append(acts.give = give);
      }
      const close = el("button", "btn sm", L("common.close")); close.type = "button";
      let armed = false, armT;
      close.onclick = async () => {
        if (!armed) { armed = true; close.textContent = L("github.close_n", { n: i.number }); clearTimeout(armT); armT = setTimeout(() => { armed = false; close.textContent = L("common.close"); }, 5000); return; }
        clearTimeout(armT); close.disabled = true;
        try { await api("/api/gh/issue-close", { project, repo, number: i.number }); toast(L("github.n_closed", { n: i.number })); refreshGh(true); }
        catch (e) { toast(e.message, 6000, "error"); close.disabled = false; armed = false; close.textContent = L("common.close"); }
      };
      btns.append(close);
      if (pages) ghIssueRow(row, { i, meta, acts: { ...acts, close }, own });
      else row.append(top, el("div", "gtitle", i.title), ...(meta.childElementCount ? [meta] : []), ...(own ? [own] : []), btns);
      issueBox.push(row);
    }
  }

  // Actions
  const runBox = [];
  if (!g.runs.length) runBox.push(gempty("play", L("github.no_github_actions_runs")));
  for (const r of g.runs) {
    const row = el("div", "gpr");
    const top = el("div", "gtop");
    const done = r.status === "completed";
    const kind = !done ? "pend" : r.conclusion === "success" ? "ok" : ["skipped", "neutral"].includes(r.conclusion) ? "muted" : "fail";
    top.append(gst(kind, kind === "ok" ? "check-circle-fill" : kind === "fail" ? "x-circle-fill" : kind === "pend" ? "clock" : "skip", ""), extLink(r.url, r.workflow), el("span", null, `${r.event} · ${ago(r.created)}`));
    const meta = el("div", "gmeta"); meta.append(el("code", null, r.branch), el("span", null, done ? r.conclusion : r.status));
    const acts = {};
    if (!pages) row.append(top, el("div", "gtitle", r.title), meta);
    const runTask = linkedTask(project, bySource(ghKey(g, ":run:" + r.id)));
    const runOwn = runTask && ownerButton(runTask, r.workflow, r.workflow);
    if (runOwn && !pages) row.append(runOwn);
    if (done && kind === "fail") {
      const b = el("div", "gbtns");
      const again = el("button", "btn sm", L("github.re_run_failed")); again.type = "button";
      again.onclick = async () => { again.disabled = true; try { await api("/api/gh/rerun", { project, repo, runId: r.id, failedOnly: true }); toast(L("github.re_run_started")); refreshGh(true); } catch (e) { toast(e.message, 6000, "error"); again.disabled = false; } };
      const fix = el("button", "btn sm"); fix.type = "button"; fix.append(oct("sparkle-fill"), document.createTextNode(L("github.let_claude_look")));
      fix.title = L("github.opens_new_task_separate_copy_looks");
      fix.onclick = () => ghFixTask(project, repo, fix, L("github.workflow_w_fails_b", { w: r.workflow, b: r.branch }),
        L("github.w_workflow_failed_branch_b", { w: r.workflow, b: r.branch, url: r.url, id: r.id, repo: g.repo }), [ghKey(g, ":run:" + r.id)]);
      b.append(acts.again = again); if (!runTask || runTask.archived) b.append(acts.fix = fix); if (!pages) row.append(b);
    }
    if (pages) ghRunRow(row, { r, kind, acts, own: runOwn, project, repo });
    runBox.push(row);
  }

  // Security: Dependabot, code scanning and secret scanning, each with its heading, its setup and its alerts.
  const sec = g.security || {};
  const secBox = [];
  const secHead = (title, n) => { const h = el("h3", "ghsec", title); if (n) h.append(el("span", "counter num alert", String(n))); return h; };
  // A feature that is off: what's missing, and the button that turns it on (on its own line, not squeezed into the text).
  const secOff = (text, btn) => { const d = el("div", "gsoff"); d.append(oct("info"), el("p", null, text)); if (btn) d.append(btn); return d; };
  const turnOn = (label, title, busy, fn) => {
    const b = el("button", "btn sm"); b.type = "button"; b.append(oct("shield-check"), document.createTextNode(label)); b.title = title;
    b.onclick = () => ghAction(b, busy, fn);
    return b;
  };
  // An alert: severity, link and source on top, what it is, then where (left) and the Claude button (right).
  // linked: the task Claude opened for this alert (open or archived): the row links to it; an open one hides the fix button.
  const secRow = (sev, sevText, link, side, title, where, fixLabel, fixTitle, fixTask, linked, what) => {
    const row = el("div", "gpr gsalert");
    const own = linked && ownerButton(linked, what, what);
    const top = el("div", "gtop"); top.append(el("span", "sev " + sev, sevText), link, el("span", "gside", side || ""));
    const foot = el("div", "gfoot");
    const meta = el("div", "gmeta"); meta.append(...where);
    const fix = el("button", "btn sm gfix"); fix.type = "button"; fix.append(oct("sparkle-fill"), document.createTextNode(fixLabel)); fix.title = fixTitle;
    fix.onclick = () => fixTask(fix);
    if (pages) return ghAlertRow(row, { sev, sevText, link, side, title, where, own, fix: !linked || linked.archived ? fix : null });
    foot.append(meta, ...(!linked || linked.archived ? [fix] : []));
    row.append(top, ...(title ? [el("div", "gtitle", title)] : []), ...(own ? [own] : []), foot);
    return row;
  };

  // Dependabot. Your own repos: install the Dependabot setup of urimarti2610/platform (settings now, files in a PR).
  const db = g.dependabot || {};
  secBox.push(secHead("Dependabot", alerts.length));
  const card = el("div", "gcard"); // setup and settings together, alerts below
  if (db.mine) {
    const box = el("div", "dbsetup");
    if (db.installed) box.append(oct("check-circle-fill", "ok"), el("span", null, L("github.dependabot_set_up_platform_template")));
    else if (db.prUrl) { const t = el("span"); t.append(document.createTextNode(L("github.dependabot_setup_pr_open")), extLink(db.prUrl, "#" + db.prUrl.split("/").pop())); box.append(oct("git-pull-request"), t); }
    else if (!db.pnpm) box.append(oct("info"), el("span", "muted", L("github.dependabot_auto_merge_platform_template")));
    else {
      const open = el("button", "btn sm"); open.type = "button"; open.append(oct("shield-check"), document.createTextNode(L("github.turn_dependabot_platform_template")));
      open.setAttribute("aria-expanded", "false");
      const form = el("div", "dbform"); form.hidden = true;
      const checks = el("input", "input mono"); checks.value = db.defaultChecks; checks.setAttribute("aria-label", L("github.checks_before_auto_merge"));
      const lbl = el("label", "field"); lbl.append(document.createTextNode(L("github.checks_before_auto_merge")), el("small", null, L("github.command_must_fail_if_update")), checks);
      const dep = el("input"); dep.type = "checkbox";
      const depL = el("label", "dbdeploy"); depL.append(dep, document.createTextNode(L("github.deploy_after_merge_deploy_yml")));
      const go = el("button", "btn sm primary", L("github.turn_open_pr")); go.type = "button";
      go.onclick = () => ghAction(go, L("github.turning"), async () => {
        const r = await api("/api/gh/dependabot", { project, repo, checks: checks.value, deploy: dep.checked });
        toast((r.upToDate ? L("github.dependabot_already_up_date") : L("github.dependabot_pr_opened")) + (r.notes.length ? " " + r.notes.join(" · ") : ""), r.notes.length ? 15_000 : 5000, r.notes.length ? "warning" : "success");
      });
      const acts = el("div", "gbtns"); acts.append(go);
      form.append(lbl, ...(db.deploy ? [depL] : []), el("div", "muted", L("github.turns_security_alerts_updates_lets")), acts);
      open.onclick = () => { form.hidden = !form.hidden; open.setAttribute("aria-expanded", String(!form.hidden)); };
      box.classList.add("off"); box.append(open, form);
    }
    card.append(box);
  }
  if (!sec.enabled) {
    card.append(secOff(sec.error || L("github.dependabot_not_available"), sec.disabled &&
      turnOn(L("github.turn_alerts"), L("github.turns_dependabot_alerts_github_need"), L("github.turning"),
        async () => { await api("/api/gh/alerts", { project, repo }); toast(L("github.dependabot_alerts_turned")); })));
  } else {
    const auto = el("label", "gset");
    const cb = el("input"); cb.type = "checkbox"; cb.checked = !!sec.autoFix;
    cb.onchange = async () => {
      cb.disabled = true;
      try { await api("/api/gh/autofix", { project, repo, enable: cb.checked }); toast(L(cb.checked ? "github.dependabot_open_prs_patches" : "github.automatic_patches_turned_off")); refreshGh(true); }
      catch (e) { toast(e.message, 6000, "error"); cb.checked = !cb.checked; } finally { cb.disabled = false; }
    };
    auto.append(cb, el("b", null, L("github.automatic_security_patches")), el("small", null, L("github.dependabot_opens_pr_fixed_version")));
    card.append(auto);
  }
  secBox.push(card);
  if (sec.enabled && !alerts.length) secBox.push(gempty("shield-check", L("github.no_known_vulnerabilities_dependencies")));
  for (const a of alerts) {
    secBox.push(secRow(a.severity, a.severity, extLink(a.url, a.package), a.cve || a.ghsa, a.summary,
      [el("code", null, a.manifest || ""), el("span", null, a.fixedIn ? L("github.fixed_v", { v: a.fixedIn }) : L("github.no_patch_yet"))],
      L("github.let_claude_fix"), L("github.opens_new_task_separate_copy_updates"),
      (fix) => ghFixTask(project, repo, fix, L("github.fix_pkg_sev", { pkg: a.package, sev: a.severity }), L("github.dependabot_reports_sev_pkg_man", { sev: a.severity, pkg: a.package + (a.cve ? " " + a.cve : ""), man: a.manifest, sum: a.summary, url: a.url }) +
        (a.fixedIn ? L("github.update_dependency_v_later", { v: a.fixedIn }) : L("github.update_dependency")) +
        L("github.if_transitive_override_resolution_check"), [ghKey(g, ":dependabot#" + a.number)]),
      linkedTask(project, bySource(ghKey(g, ":dependabot#" + a.number))), a.package));
  }

  // Code scanning
  const cs = sec.code || {}, csAlerts = cs.alerts || [];
  secBox.push(secHead("Code scanning", csAlerts.length));
  if (!cs.enabled) {
    secBox.push(secOff(cs.error || L("github.code_scanning_not_available"), cs.notSetUp &&
      turnOn(L("github.turn_codeql"), L("github.turns_codeql_default_setup_github"), L("github.turning"),
        async () => { await api("/api/gh/codeql", { project, repo }); toast(L("github.codeql_first_analysis_takes_few")); })));
  } else if (!csAlerts.length) secBox.push(gempty("shield-check", L("github.no_security_problems_code")));
  for (const a of csAlerts) {
    secBox.push(secRow(a.severity, a.severity, extLink(a.url, a.rule || "#" + a.number), a.tool, a.description || a.message,
      [el("code", null, `${a.path || ""}${a.line ? ":" + a.line : ""}`)],
      L("github.let_claude_fix"), L("github.opens_new_task_separate_copy_fixes"),
      (fix) => ghFixTask(project, repo, fix, L("github.fix_r_p", { r: a.rule || "#" + a.number, p: a.path || "" }),
        L("github.tool_reports_sev_p_rule",
          { tool: a.tool || "Code scanning", sev: a.severity, p: `${a.path || ""}${a.line ? ":" + a.line : ""}`, rule: a.rule || "", msg: a.message || a.description || "", url: a.url, base: g.defaultBranch }), [ghKey(g, ":code-scanning#" + a.number)]),
      linkedTask(project, bySource(ghKey(g, ":code-scanning#" + a.number))), a.rule || "#" + a.number));
  }

  // Secret scanning (the page only gets the type of secret, never its value)
  const ss = sec.secrets || {}, ssAlerts = ss.alerts || [];
  secBox.push(secHead("Secret scanning", ssAlerts.length));
  if (!ss.enabled) {
    secBox.push(secOff(ss.error || L("github.secret_scanning_not_available"), ss.disabled &&
      turnOn(L("github.turn_secret_scanning"), L("github.turns_secret_scanning_push_protection"), L("github.turning"),
        async () => { await api("/api/gh/secret-scanning", { project, repo }); toast(L("github.secret_scanning")); })));
  } else if (!ssAlerts.length) secBox.push(gempty("shield-check", L("github.no_secrets_found_repo")));
  for (const a of ssAlerts) {
    const where = [el("span", null, ago(a.created))];
    if (a.bypassed) where.push(gst("fail", "alert", L("github.push_protection_bypassed")));
    secBox.push(secRow(a.validity === "active" ? "critical" : "high", a.validity === "active" ? L("github.active") : "secret", extLink(a.url, "#" + a.number), "", a.type, where,
      L("github.let_claude_look"), L("github.opens_new_task_removes_code"),
      (fix) => ghFixTask(project, repo, fix, L("github.exposed_secret_t", { t: a.type }),
        L("github.github_found_secret_t_repo", { t: a.type, repo: g.repo, url: a.url, n: a.number, base: g.defaultBranch }), [ghKey(g, ":secret-scanning#" + a.number)]),
      linkedTask(project, bySource(ghKey(g, ":secret-scanning#" + a.number))), "#" + a.number));
  }
  const secCount = alerts.length + csAlerts.length + ssAlerts.length;

  // Repo: releases and branches to clean up
  const repoBox = [];
  const rel = g.release || {};
  repoBox.push(el("h3", "ghsec", "Releases"));
  const relTask = (btn) => ghFixTask(project, repo, btn, L("github.release_r", { r: g.repo }),
    L("github.prepare_release_repo_last_1",
      { repo: g.repo, base: g.defaultBranch, last: rel.latest ? L("github.latest_t", { t: rel.latest.tag }) : L("github.first_one"), range: rel.latest ? `git log ${rel.latest.tag}..origin/${g.defaultBranch} --oneline` : `git log origin/${g.defaultBranch} --oneline`, style: rel.latest ? L("github.same_style_previous_one_gh", { t: rel.latest.tag }) : "" }), [ghKey(g, ":release")]);
  if (rel.error) repoBox.push(el("div", "jnote", rel.error));
  else {
    const card = el("div", "jnote");
    if (rel.latest) {
      card.append(document.createTextNode(L("github.latest")), extLink(rel.latest.url, rel.latest.tag), document.createTextNode(` · ${ago(rel.latest.published)}`));
      if (rel.ahead != null) card.append(document.createTextNode(" · " + (rel.ahead ? L(rel.ahead === 1 ? "github.1_new_commit_b" : "github.n_new_commits_b", { n: rel.ahead, b: g.defaultBranch }) : L("github.nothing_new_b", { b: g.defaultBranch }))));
    } else card.append(document.createTextNode(L("github.no_releases_yet")));
    repoBox.push(card);
    if (rel.commits?.length) {
      const ul = el("ul", "gcommits");
      for (const c of rel.commits) { const li = el("li"); li.append(extLink(c.url, c.sha), el("span", null, c.title)); li.title = c.title; ul.append(li); }
      repoBox.push(ul);
    }
    const relOwn = linkedTask(project, bySource(ghKey(g, ":release")));
    if (relOwn) repoBox.push(ownerButton(relOwn, "Release", "Release"));
    if ((!rel.latest || rel.ahead) && !(relOwn && !relOwn.archived)) {
      const b = el("div", "gbtns"); b.style.margin = "6px 0";
      const mk = el("button", "btn sm"); mk.type = "button"; mk.append(oct("sparkle-fill"), document.createTextNode(L(rel.latest ? "github.let_claude_prepare_release" : "github.let_claude_prepare_first_release")));
      mk.title = L("github.opens_new_task_proposes_version");
      mk.onclick = () => relTask(mk);
      b.append(mk); repoBox.push(b);
    }
  }
  // Branches: skip the ones a task of this panel is using.
  const stale = (g.branches || []).filter((b) => !chatForBranch(b.name));
  const brH = el("h3", "ghsec", L("github.branches_clean_up")); if (stale.length) brH.append(el("span", "counter num", String(stale.length)));
  repoBox.push(brH);
  const delBranches = async (names) => {
    try {
      const r = await api("/api/gh/branch-delete", { project, repo, branches: names });
      toast(r.failed.length ? L("github.deleted_n_failed_f", { n: r.deleted, f: r.failed.join(" · ") }) : L(r.deleted === 1 ? "github.branch_deleted" : "github.n_branches_deleted", { n: r.deleted }), r.failed.length ? 10_000 : 5000, r.failed.length ? "warning" : "success");
      refreshGh(true);
    } catch (e) { toast(e.message, 6000, "error"); return false; }
  };
  if (!stale.length) repoBox.push(gempty("git-branch", L("github.no_old_branches_github")));
  const merged = stale.filter((b) => b.why === "merged");
  if (merged.length > 1) {
    const w = el("div", "gbtns"); w.style.margin = "6px 0";
    w.append(armedButton(L("github.delete_n_already_merged", { n: merged.length }), L("github.delete_n_branches_github", { n: merged.length }), () => delBranches(merged.map((b) => b.name))));
    repoBox.push(w);
  }
  const WHY = { merged: L("github.pr_n_merged"), closed: L("github.pr_n_closed_unmerged"), old: L("common.no_pr") };
  for (const b of stale) {
    const row = el("div", "gpr");
    const top = el("div", "gtop"); top.append(oct("git-branch"), el("code", null, b.name));
    const meta = el("div", "gmeta");
    const why = WHY[b.why].replace("{n}", b.pr?.number ?? "");
    meta.append(b.pr ? extLink(b.pr.url, why) : el("span", null, why));
    if (b.date) meta.append(el("span", null, L("github.last_commit_t", { t: ago(b.date) })));
    const btns = el("div", "gbtns");
    const del = armedButton(L("github.delete"), b.why === "merged" ? L("github.delete_github") : L("github.sure_unmerged_work"), () => delBranches([b.name]));
    if (b.why !== "merged") del.title = L("github.commits_not_b_if_dont", { b: g.defaultBranch });
    btns.append(del);
    row.append(top, meta, btns);
    repoBox.push(row);
  }
  const runsFailing = g.runs.filter((x) => x.status === "completed" && !["success", "skipped", "neutral"].includes(x.conclusion)).length;
  const typing = ghPrBar.contains(document.activeElement) && document.activeElement; // a refresh must not take the cursor out of the search
  if (pages) ghSections(box, { g, project, prBox, issueBox, runBox, secBox, repoBox, stale });
  else box.replaceChildren(ghTabs([
    { k: "prs", title: "PRs", count: g.prs.length, alert: failing, children: prBox },
    ...(g.issues === null ? [] : [{ k: "issues", title: "Issues", count: g.issues.length, children: issueBox }]),
    { k: "runs", title: "Actions", count: runsFailing || null, alert: runsFailing, children: runBox },
    { k: "repo", title: "Repo", count: stale.length || null, children: repoBox },
    { k: "sec", title: "Security", count: secCount || null, alert: secCount, children: secBox },
  ]));
  ghShown = key;
  if (typing) typing.focus();
}
// PRs: a search (number, title, branch, Jira key) and whose they are. Kept while the page is open; filtering only hides rows,
// GitHub isn't read again. Selecting several (pr-bulk.js) works on the ones in sight.
const ghFold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
let ghPrQ = "", ghPrBy = "", ghPrRows = { rows: [], g: null };
const ghPrBar = el("div", "gprfilter"), ghPrQIn = el("input", "input"), ghPrBySel = el("select", "input"), ghPrNone = gempty("search", L("github.no_prs_match"));
ghPrQIn.type = "search"; ghPrQIn.placeholder = L("github.search_prs"); ghPrQIn.setAttribute("aria-label", L("github.search_prs")); ghPrQIn.autocomplete = "off"; ghPrQIn.spellcheck = false;
ghPrBySel.setAttribute("aria-label", L("github.filter_prs_person"));
ghPrBar.append(ghPrQIn, ghPrBySel);
ghPrQIn.oninput = () => { ghPrQ = ghPrQIn.value; ghPrFilter(); };
ghPrBySel.onchange = () => { ghPrBy = ghPrBySel.value; ghPrFilter(); };
function ghPrFilterFill(prs) {
  const people = [...new Set(prs.map((p) => p.author).filter(Boolean))].sort((a, b) => a.localeCompare(b, LANG, { sensitivity: "base" }));
  if (ghPrBy && !people.includes(ghPrBy)) ghPrBy = "";
  ghPrBySel.replaceChildren(new Option(L("github.everyone"), ""), ...people.map((x) => new Option(x, x)));
  ghPrBySel.value = ghPrBy; ghPrBySel.classList.toggle("on", !!ghPrBy);
}
function ghPrFilter() {
  const q = ghFold(ghPrQ.trim()), seen = [];
  for (const [row, p] of ghPrRows.rows) {
    row.hidden = !!ghPrRows.g && ((ghPrBy && row.dataset.by !== ghPrBy) || (q && !row.dataset.find.includes(q)));
    if (row.hidden) { prSel.delete(p.number); row.querySelector(".prsel").checked = false; } else seen.push(p);
  }
  ghPrBySel.classList.toggle("on", !!ghPrBy);
  const last = ghPrRows.rows.at(-1)?.[0];
  if (seen.length || !ghPrRows.g) ghPrNone.remove(); else last?.after(ghPrNone);
  if (ghPrRows.g) bulkCtx = { ...bulkCtx, g: { ...ghPrRows.g, prs: seen } };
  bulkBox.hidden = seen.length < 2;
  renderBulk();
}
// Right panel bars that stay on top while it scrolls: each one sticks under the one above.
const stickyBars = new ResizeObserver((entries) => {
  for (const e of entries) $("#memory").style.setProperty(e.target.classList.contains("gtabs") ? "--gtabs-h" : "--sbtabs-h", e.target.offsetHeight + "px");
});
stickyBars.observe($("#memory .sbtabs"));
// PRs | Actions | Security as tabs; the last one picked stays picked.
let ghTab = localStorage.getItem("panelGhTab") || "prs";
const GH_TAB_ICON = { prs: "git-pull-request", issues: "issue-opened", runs: "play", repo: "repo", sec: "shield-check" };
// Widest layout that fits in one row: every name, then only the open tab's name, then icons only.
// A PR's buttons use it too: .compact leaves the secondary buttons as just their icon.
function ghTabsFit(bar) {
  bar.classList.remove("compact", "icons");
  for (const c of ["compact", "icons"]) { if (bar.scrollWidth <= bar.clientWidth) return; bar.classList.add(c); }
}
const ghTabsFitter = new ResizeObserver((entries) => entries.forEach((e) => ghTabsFit(e.target)));
function ghTabs(tabs) {
  const wrap = el("div", "gtabs-wrap");
  const bar = el("div", "gtabs"); bar.setAttribute("role", "tablist"); bar.setAttribute("aria-label", "GitHub");
  if (!tabs.some((t) => t.k === ghTab)) ghTab = tabs[0].k;
  const panels = [];
  for (const t of tabs) {
    const b = el("button"); b.type = "button"; b.setAttribute("role", "tab"); b.id = "ghtab-" + t.k;
    b.setAttribute("aria-controls", "ghpanel-" + t.k); b.setAttribute("aria-selected", String(t.k === ghTab));
    b.append(oct(GH_TAB_ICON[t.k]), el("span", "tablbl", t.title)); b.title = t.title;
    if (t.count != null) b.append(el("span", "counter num" + (t.alert ? " alert" : ""), String(t.count)));
    const p = el("div", "gpanel"); p.id = "ghpanel-" + t.k; p.setAttribute("role", "tabpanel"); p.setAttribute("aria-labelledby", b.id);
    p.hidden = t.k !== ghTab; p.append(...t.children);
    b.onclick = () => {
      ghTab = t.k; localStorage.setItem("panelGhTab", ghTab);
      bar.querySelectorAll("[role=tab]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
      panels.forEach((x) => (x.hidden = x !== p));
      ghTabsFit(bar);
    };
    bar.append(b); panels.push(p);
  }
  bar.append(ghRefresh);
  wrap.append(bar, ...panels);
  stickyBars.observe(bar); ghTabsFitter.observe(bar);
  return wrap;
}
// Reload sits at the end of the PRs | Actions | Security bar (built again on every redraw, so the button lives here).
const ghRefresh = el("button", "iconbtn sm"); ghRefresh.type = "button"; ghRefresh.id = "ghRefresh";
ghRefresh.title = L("github.reload_github"); ghRefresh.setAttribute("aria-label", L("github.refresh_github")); ghRefresh.append(oct("sync"));
ghRefresh.onclick = () => refreshGh(true);


