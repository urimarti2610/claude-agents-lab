// ---------- GithubPr: one pull request, drawn the same everywhere (the GitHub tab, a ticket, a task's details) ----------
// Where it is in one word and one colour (merged, approved, changes asked, failing, waiting, draft); a quiet line (who, branch,
// size, when); what matters as tiles with icons (approvals, changes asked, comments, open threads, checks, conflicts, behind its
// base, auto-merge); then what the place adds: its buttons (ghPrActs, or the GitHub tab's own), its comments, more detail.

// The server sends a PR in two shapes: the GitHub tab's list (state = GitHub's merge state, checks not summed up) and a ticket's
// or a task's PRs (state OPEN/MERGED/CLOSED, ci, behind). Both end up as the second one, with `mergeState` when it is known.
function ghPrNorm(p, repo) {
  if (!p.checks || "ci" in p) return { ...p, repo: p.repo || repo || "" };
  const c = p.checks;
  return { ...p, repo: p.repo || repo || "", state: "OPEN", mergeState: p.state, conflicts: p.state === "DIRTY", behind: p.state === "BEHIND",
    ci: { ...c, state: !c.total ? "none" : c.fail ? "failure" : c.pending ? "pending" : "success" } };
}
// Where a PR is, as [kind (its colour), icon, word].
function ghPrVerdict(p) {
  if (p.state === "MERGED") return ["merged", "git-merge", L("common.merged")];
  if (p.state === "CLOSED") return ["closed", "x-circle", L("delivery.closed")];
  if (p.draft) return ["draft", "pencil", L("common.draft_2")];
  if (p.error) return ["draft", "git-pull-request", L("common.open")]; // GitHub did not say more
  if (p.changesBy?.length || p.review === "CHANGES_REQUESTED") return ["todo", "file-diff", L("ticket.pr_v_changes")];
  if (p.conflicts) return ["todo", "alert", L("ticket.pr_v_conflicts")];
  if (p.ci?.state === "failure") return ["todo", "x-circle-fill", L("ticket.pr_v_ci_fail")];
  if (p.approvals?.length || p.review === "APPROVED") return ["approved", "check-circle-fill", L("ticket.pr_v_approved")];
  // No review asked by the repo and GitHub would merge it now.
  if (!p.review && MERGEABLE.has(p.mergeState)) return ["approved", "check-circle-fill", L("ticket.pr_v_ready")];
  return ["waiting", "eye", L("ticket.pr_v_waiting")];
}
// A tile: an icon and a big number (or nothing), what it counts, and who, when there are names. `go`: what clicking it does.
function ghTile(kind, icon, n, label, who, go) {
  const t = el(go ? "button" : "div", "ghpr-tile " + kind), top = el("span", "ghpr-tile-n");
  if (go) { t.type = "button"; t.onclick = go; }
  top.append(oct(icon)); if (n !== "") top.append(el("b", "num", String(n)));
  t.append(top, el("span", "ghpr-tile-l", label));
  if (who?.length) { t.append(el("span", "ghpr-tile-who", who.join(", "))); t.title = `${label}: ${who.join(", ")}`; }
  return t;
}
// The checks as a bar: green what passed, red what failed, amber what is still running.
function ghCiBar(ci) {
  const bar = el("span", "ghpr-cibar");
  for (const [k, n] of [["ok", ci.ok], ["fail", ci.fail], ["pend", ci.pending]]) if (n) { const s = el("span", k); s.style.flexGrow = String(n); bar.append(s); }
  return bar;
}
function ghPrTiles(p, talk) {
  const box = el("div", "ghpr-tiles"), ap = p.approvals || [], ch = p.changesBy || [], ci = p.ci;
  box.append(ghTile(ap.length ? "ok" : "muted", ap.length ? "check-circle-fill" : "person", ap.length, L(ap.length === 1 ? "ticket.pr_t_approval" : "ticket.pr_t_approvals"), ap));
  if (ch.length || p.review === "CHANGES_REQUESTED") box.append(ghTile("pend", "file-diff", ch.length || "!", L("ticket.pr_t_changes"), ch));
  if (p.comments != null) {
    // Where the place says, else the comments dialog at this PR.
    const n = p.comments || 0, id = `gh:${p.repo}#${p.number}`;
    const open = talk || (n ? () => cmtOpen(id) : null);
    box.append(ghTile(cmtUnread(id) ? "info new" : n ? "info" : "muted", "comment-discussion", n, L(n === 1 ? "ticket.pr_t_comment" : "ticket.pr_t_comments"), null, open));
  }
  if (p.unresolved) box.append(ghTile("pend", "comment", p.unresolved, L(p.unresolved === 1 ? "ticket.pr_t_thread" : "ticket.pr_t_threads")));
  if (ci && ci.state !== "none") {
    const t = ci.state === "failure" ? ghTile("fail", "x-circle-fill", `${ci.fail}/${ci.total}`, L("ticket.pr_t_ci_fail"), ci.failed)
      : ci.state === "pending" ? ghTile("pend", "clock", `${ci.ok}/${ci.total}`, L("ticket.pr_t_ci_running", { n: ci.pending }))
      : ghTile("ok", "check-circle-fill", `${ci.ok}/${ci.total}`, L("ticket.pr_t_ci_ok"));
    t.append(ghCiBar(ci)); box.append(t);
  } else if (ci) box.append(ghTile("muted", "circle", "–", L("common.no_checks")));
  if (p.conflicts) box.append(ghTile("fail", "alert", "", L("jira_prs.conflicts")));
  else if (p.behind || p.canUpdate) box.append(ghTile("pend", "sync", "", L("signals.gh_behind", { b: p.base || "main" })));
  if (p.autoMerge) { const t = ghTile("ok", "clock", "", L("github.auto_merge_on")); t.title = L("github.auto_merge_on_title"); box.append(t); }
  return box;
}
// The PR. opts: into (the element to fill, else a new one), named (its repo before the number: false where the repo is known),
// lead (before the verdict: a checkbox), sub (more for the quiet line), talk (what the comments tile does),
// acts (its buttons), rest (what goes under them). Merged or closed, its first line is enough.
// hygiene: the project's Jira key when the team's document asks PR titles to start with one, to point out those that don't.
function GithubPr(raw, { repo, into, named = true, lead, sub = [], talk, acts, rest = [], hygiene = "" } = {}) {
  const p = ghPrNorm(raw, repo), [kind, icon, label] = ghPrVerdict(p), row = into || el("div");
  row.className = "ghpr v-" + kind; row.replaceChildren();
  const top = el("div", "ghpr-top"), badge = el("span", "ghpr-v");
  badge.append(oct(icon), document.createTextNode(label));
  const name = extLink(p.url, `${named ? String(p.repo).split("/").pop() : ""}#${p.number}`); name.title = p.repo;
  const title = el("span", "ghpr-title", p.title || ""); title.title = p.title || "";
  top.append(...(lead ? [lead] : []), badge, name, title);
  row.append(top);
  if (p.state === "MERGED" || p.state === "CLOSED") return row;
  const line = el("div", "ghpr-sub"), branch = p.branch && el("code", null, p.base ? `${p.branch} → ${p.base}` : p.branch);
  if (branch) branch.title = branch.textContent;
  const size = p.additions != null && el("span"); if (size) size.append(el("span", "add", "+" + p.additions), " ", el("span", "del", "−" + p.deletions), p.files != null ? L("github.n_files", { n: p.files }) : "");
  line.append(...[...sub, p.author && el("span", null, p.author), branch, size, p.updated && el("span", null, ago(p.updated))].filter(Boolean));
  if (line.childElementCount) row.append(line);
  const tiles = p.error ? el("p", "ghpr-st", L("qa.no_data")) : ghPrTiles(p, talk);
  if (hygiene && !p.error && !p.draft && !new RegExp(`^\\s*\\[?${hygiene}-\\d+\\b`).test(p.title || "")) {
    const t = ghTile("pend", "tag", "", L("github.title_without_key", { k: hygiene })); t.title = L("github.title_without_key_title", { k: hygiene }); tiles.append(t);
  }
  row.append(tiles);
  row.append(...[acts, ...rest].filter(Boolean));
  return row;
}

// ---------- what you can do with a PR from a ticket or a task: merge, update, ready, fix, comments, review, Copilot, close ----------
// ctx: { project, jiraKey (the ticket it closes), scope (keeps two places' buttons apart), refresh (after an action), sent (a task got the comments) }.
function ghPrActs(ctx, p) {
  const { project, jiraKey = "" } = ctx, acts = el("div", "ghpr-acts"), body = { project, repo: p.gh.folder, number: p.number }, k = `${ctx.scope || ""}${p.repo}#${p.number}`;
  const done = (msg, warn) => { toast(msg, warn ? 8000 : 5000, warn ? "warning" : "success"); ctx.refresh(); };
  const update = () => tkButton("pr-update:" + k, "btn sm", "sync", L("common.update_branch"), (b) => ghLock(b, L("common.update_branch"), async () => {
    await api("/api/gh/update-branch", body); done(L("github.n_branch_updated", { n: p.number }));
  }));
  // A repo admin merges it now, past reviews, checks and "up to date" rules (gh pr merge --admin). Two clicks.
  const bypass = (method) => {
    const said = (r) => { const [msg, , kind] = mergeSaid(p.number, r); done(msg, kind !== "success" && kind !== "info"); };
    const b = armedButton(L("signals.gh_merge_bypass"), L("github.confirm_bypassing_rules"), () => ghLock(b, L("github.merging"), async () => {
      said(await api("/api/gh/merge", { ...body, method, deleteBranch: true, admin: true, jiraKey }));
    }), "btn sm danger");
    b.dataset.k = "pr-bypass:" + k; b.title = L("github.youre_repo_admin_merges_even");
    return b;
  };
  if (p.draft) {
    acts.append(tkButton("pr-ready:" + k, "btn sm", "eye", L("github.ready_review"), (b) => ghLock(b, L("github.ready_review"), async () => { await api("/api/gh/ready", body); done(L("github.n_ready_review", { n: p.number })); })));
    if (p.canUpdate && !p.conflicts) acts.append(update());
  } else if (p.gh.methods.length && !p.conflicts && !p.autoMerge) { // set to merge on its own: its tile says so
    const method = p.gh.methods.includes(prefs.merge) ? prefs.merge : p.gh.methods[0];
    const said = (r) => { const [msg, , kind] = mergeSaid(p.number, r); done(msg, kind !== "success" && kind !== "info"); };
    // GitHub won't merge it now (behind its base, or blocked by reviews, checks or rules): let GitHub merge it once it can
    // (auto-merge; behind, the branch is updated first) and, for a repo admin, merge it past the rules right away.
    if (p.behind || p.mergeState === "BLOCKED") {
      if (p.behind) acts.append(update());
      if (p.gh.autoMerge) {
        const auto = tkButton("pr-auto:" + k, "btn sm primary", "git-merge", L("github.auto_merge"), (b) => ghLock(b, L("github.auto_merge"), async () => {
          said(await api("/api/gh/merge", { ...body, method, deleteBranch: true, auto: true, jiraKey }));
        }));
        auto.title = p.behind ? L("github.update_auto_merge_title", { b: p.base || "main" }) : L("github.auto_merge_title", { m: MERGE_LABEL[method].toLowerCase() });
        acts.append(auto);
      }
      if (p.gh.canBypass) acts.append(bypass(method));
    } else {
      const merge = armedButton(MERGE_LABEL[method], p.ci?.state === "failure" ? L("github.sure_there_red_checks") : L("github.confirm_m", { m: MERGE_LABEL[method].toLowerCase() }), () => ghLock(merge, L("github.merging"), async () => {
        said(await api("/api/gh/merge", { ...body, method, deleteBranch: true, jiraKey }));
      }), "btn sm" + (p.approvals?.length && p.ci?.state !== "failure" ? " primary" : ""));
      merge.dataset.k = "pr-merge:" + k;
      acts.append(merge);
      if (p.canUpdate) acts.append(update()); // behind its base, though the repo does not require it
      // Checks still running: GitHub can merge it on its own once they pass.
      if (p.gh.autoMerge && p.ci?.state === "pending") acts.append(tkButton("pr-auto:" + k, "btn sm", "clock", L("github.auto_merge"), (b) => ghLock(b, L("github.auto_merge"), async () => {
        said(await api("/api/gh/merge", { ...body, method, deleteBranch: true, auto: true, jiraKey }));
      })));
    }
  } else {
    if (p.canUpdate && !p.conflicts) acts.append(update());
    // Already set to auto-merge, but still blocked: an admin need not wait for it.
    if (p.autoMerge && !p.conflicts && p.gh.canBypass && p.gh.methods.length && (p.behind || p.mergeState === "BLOCKED"))
      acts.append(bypass(p.gh.methods.includes(prefs.merge) ? prefs.merge : p.gh.methods[0]));
  }
  const { fix, menu } = ghPrClaude(ctx, p, k);
  acts.append(...[fix, extLink(p.url + "/files", L("ticket.pr_review"), "btn sm"), menu].filter(Boolean));
  // Its lock (ghLock), on each button too: a ticket shows them loose.
  acts.dataset.lock = `gh:${p.repo}#${p.number}`;
  for (const b of acts.querySelectorAll("button")) b.dataset.pr = acts.dataset.lock;
  return acts;
}
// The task working on its branch in this project, if there is one: the comments go to it instead of a new one.
const ghPrTask = (project, p) => state.chats.find((c) => c.project === project && !c.archived && (c.worktree?.branch === p.branch || c.branch === p.branch)) || null;
// What a Claude task, Copilot or a close does with it: { fix: in sight when something stops it, menu: the rest in "···", as in the GitHub tab }.
function ghPrClaude(ctx, p, k) {
  const { project, jiraKey = "" } = ctx, repo = p.gh.folder, name = "#" + p.number, base = p.base || "main";
  const source = `gh:${p.repo}#${p.number}`, ci = p.ci || {}, changes = p.changesBy?.length || p.review === "CHANGES_REQUESTED";
  const why = [ci.fail && L("github.checks_x_failing_see_gh", { x: (ci.failed || []).join(", "), n: p.number }), p.conflicts && L("github.conflicts_b", { b: base }),
    p.behind && L("github.behind_b", { b: base }), changes && L("github.changes_requested_review_see_gh", { n: p.number })].filter(Boolean).join("; ");
  const fix = why && tkButton("pr-fix:" + k, "btn sm" + (ci.fail || p.conflicts ? " primary" : ""), "sparkle-fill", L("common.fix"), (b) =>
    ghFixTask(project, repo, b, L("github.fix_pr_n_t", { n: p.number, t: p.title }), L("github.pr_n_b_repo_cant", { n: p.number, b: p.branch, repo: p.repo, why }), [source]));
  if (fix) fix.title = L("github.opens_new_task_separate_copy");
  // Its unresolved review threads: to the task on its branch, or to a new one in its own copy.
  const answer = (p.comments || p.unresolved || changes) && tkButton("pr-answer:" + k, "", "comment-discussion", L("github.address_comments"), async (b) => {
    b.disabled = true;
    let d;
    try { d = await api(`/api/gh/pr?project=${encodeURIComponent(project)}&repo=${encodeURIComponent(repo)}&number=${p.number}`); }
    catch (e) { toast(e.message, 6000, "error"); b.disabled = false; return; }
    if (!d.threads.length) { toast(L("github.no_unresolved_comments_left")); b.disabled = false; return; }
    const msg = L("github.unresolved_review_comments_pr_n", { n: p.number, b: p.branch, repo: p.repo, threads: threadsText(d.threads) }), own = ghPrTask(project, p);
    if (own) {
      try { await api(`/api/chats/${own.id}/send`, { text: msg }); toast(L("copilot.sent_x", { x: own.title || L("copilot.task") })); ctx.sent?.(own.id); }
      catch (e) { toast(e.message, 6000, "error"); }
      b.disabled = false; return;
    }
    b.disabled = false;
    ghFixTask(project, repo, b, L("github.pr_n_comments_t", { n: p.number, t: p.title }), msg + "\n\n" + L("github.folder_separate_copy_switch_prs", { n: p.number, b: p.branch }), [source]);
  });
  if (answer) answer.title = L("github.sends_unresolved_review_comments_task");
  const review = tkButton("pr-review:" + k, "", "eye", L("signals.gh_review"), (b) => ghLock(b, L("github.creating_task"), async () => {
    const line = `- #${p.number} "${p.title}" (${p.branch} → ${base})${p.draft ? L("github_bulk.draft_2") : ""}${jiraKey ? ` [Jira ${jiraKey}]` : ""} ${p.url}`;
    const { id } = await api("/api/chats", { project, repo: state.projects.find((x) => x.name === project)?.workspace ? repo : "", title: L("github_bulk.review_nums", { nums: name }).slice(0, 80),
      text: L("github_bulk.review_these_prs_repo_lines", { repo: p.repo, lines: line }), sources: [source], mode: "default", worktree: false });
    toast(L("common.task_created")); await refreshState(); openChat(id); location.hash = id;
  }));
  const copilot = !p.draft && tkButton("pr-copilot:" + k, "", "person", L("signals.gh_copilot"), (b) => ghLock(b, L("copilot.requesting"), async () => {
    copilotSt.set(p.repo + name, await api("/api/gh/copilot-review", { project, repo, number: p.number }));
    toast(L("copilot.copilot_review_requested_n", { n: p.number }));
  }));
  const close = bulkButton(L("signals.gh_close"), "x", (b) => ghLock(b, L("signals.gh_close"), async () => {
    await api("/api/gh/close", { project, repo, number: p.number }); toast(L("signals.gh_closed", { n: p.number })); ctx.refresh();
  }), { danger: true, confirm: L("signals.gh_close_sure", { n: p.number }) });
  close.dataset.k = "pr-close:" + k;
  return { fix, menu: ghActs(null, [answer && [answer], [review], copilot && [copilot, true], [close, true]], name) };
}
