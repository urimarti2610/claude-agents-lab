// ---------- a ticket's PRs on GitHub, on the team's path: what each one is at, at a glance, and its comments ----------
// Each PR says in one colour where it is (merged, approved, changes asked, waiting for a review, draft), counts what matters in
// tiles (approvals, changes asked, comments, checks, conflicts) and carries its conversation and review threads, to read, answer
// and resolve here (comments.js draws them, the same as in the comments dialog). The ticket's own Jira comments go the same way.
const tkPrMem = new Map(); // "project|KEY" -> { t, data } of /api/jira/ticket, the PRs with what the panel can do with them
let tkPrBusy = "";
function tkPrData(project, key, fresh) {
  const k = `${project}|${key}`, got = tkPrMem.get(k);
  if (!fresh && (tkPrBusy === k || (got && Date.now() - got.t < 60_000))) return got?.data;
  tkPrBusy = k;
  api(`/api/jira/ticket?project=${encodeURIComponent(project)}&key=${encodeURIComponent(key)}${fresh ? "&fresh=1" : ""}`)
    .then((r) => tkPrMem.set(k, { t: Date.now(), data: r }), (e) => tkPrMem.set(k, { t: Date.now(), data: { error: e.message } }))
    .finally(() => { if (tkPrBusy === k) tkPrBusy = ""; if (ticketNow?.project === project && ticketNow.key === key) renderPages(); });
  return got?.data;
}
let tkSpunAt = 0; // when "Refresh" was pressed: it spins for at least 700 ms, however quick GitHub is
function tkSpin(b) { b.disabled = true; b.setAttribute("aria-busy", "true"); b.querySelector("svg")?.classList.add("spin"); }
function tkPrBox(v) {
  const { project, ticket } = v, r = tkPrData(project, ticket.key), prs = (r?.prs || []).filter((p) => p.state !== "CLOSED");
  if (!r) return ticket.pr?.number ? el("p", "tk-quiet", L("ticket.prs_loading")) : null;
  if (r.error && !prs.length) return el("p", "tk-quiet", L("ticket.prs_error", { e: r.error }));
  if (!prs.length) return null;
  const box = el("section", "tk-prs"), head = el("div", "tk-prs-head");
  // Spins while GitHub answers (the button is made again when the answer comes, still spinning if it is not over).
  const fresh = tkButton("prs-fresh", "btn sm", "sync", L("ticket.prs_refresh"), (b) => {
    tkSpunAt = Date.now(); tkSpin(b); tkPrData(project, ticket.key, true);
    setTimeout(() => { if (ticketNow?.project === project && ticketNow.key === ticket.key) renderPages(); }, 750);
  });
  if (tkPrBusy === `${project}|${ticket.key}` || Date.now() - tkSpunAt < 700) tkSpin(fresh);
  head.append(el("h3", null, L("ticket.prs_title")), fresh);
  box.append(head);
  for (const p of prs) box.append(tkPr(v, p));
  const merge = flowMem.get(project)?.data?.steps?.find((s) => s.panel === "merge");
  if (merge && prs.some((p) => p.state === "OPEN")) box.append(el("p", "tk-quiet", L("ticket.prs_on_merge", { s: merge.name })));
  return box;
}
// Where a PR is, as one word and one colour.
function tkPrVerdict(p) {
  if (p.state === "MERGED") return ["merged", "git-merge", L("common.merged")];
  if (p.draft) return ["draft", "pencil", L("common.draft_2")];
  if (p.changesBy?.length || p.review === "CHANGES_REQUESTED") return ["todo", "file-diff", L("ticket.pr_v_changes")];
  if (p.conflicts) return ["todo", "alert", L("ticket.pr_v_conflicts")];
  if (p.approvals?.length || p.review === "APPROVED") return ["approved", "check-circle-fill", L("ticket.pr_v_approved")];
  return ["waiting", "eye", L("ticket.pr_v_waiting")];
}
// A tile: a big number (or a mark), what it counts, and who, when there are names. `go`: what clicking it does.
function tkTile(kind, icon, n, label, who, go) {
  const t = el(go ? "button" : "div", "tk-tile " + kind), top = el("span", "tk-tile-n");
  if (go) { t.type = "button"; t.onclick = go; }
  top.append(oct(icon), el("b", "num", String(n)));
  t.append(top, el("span", "tk-tile-l", label));
  if (who?.length) { t.append(el("span", "tk-tile-who", who.join(", "))); t.title = `${label}: ${who.join(", ")}`; }
  return t;
}
// The checks as a bar: green what passed, red what failed, amber what is still running.
function tkCiBar(ci) {
  const bar = el("span", "tk-cibar");
  for (const [k, n] of [["ok", ci.ok], ["fail", ci.fail], ["pend", ci.pending]]) if (n) { const s = el("span", k); s.style.flexGrow = String(n); bar.append(s); }
  return bar;
}
function tkPrTiles(p, talk) {
  const box = el("div", "tk-tiles"), ap = p.approvals || [], ch = p.changesBy || [], ci = p.ci;
  box.append(tkTile(ap.length ? "ok" : "muted", ap.length ? "check-circle-fill" : "person", ap.length, L(ap.length === 1 ? "ticket.pr_t_approval" : "ticket.pr_t_approvals"), ap));
  if (ch.length || p.review === "CHANGES_REQUESTED") box.append(tkTile("pend", "file-diff", ch.length || "!", L("ticket.pr_t_changes"), ch));
  const n = p.comments || 0, open = () => { talk.open = true; talk.scrollIntoView({ block: "nearest", behavior: "smooth" }); talk.querySelector("summary")?.focus({ preventScroll: true }); };
  box.append(tkTile(cmtUnread(`gh:${p.repo}#${p.number}`) ? "info new" : n ? "info" : "muted", "comment-discussion", n, L(n === 1 ? "ticket.pr_t_comment" : "ticket.pr_t_comments"), null, open));
  if (ci && ci.state !== "none") {
    const t = ci.state === "failure" ? tkTile("fail", "x-circle-fill", `${ci.fail}/${ci.total}`, L("ticket.pr_t_ci_fail"), ci.failed)
      : ci.state === "pending" ? tkTile("pend", "clock", `${ci.ok}/${ci.total}`, L("ticket.pr_t_ci_running", { n: ci.pending }))
      : tkTile("ok", "check-circle-fill", `${ci.ok}/${ci.total}`, L("ticket.pr_t_ci_ok"));
    t.append(tkCiBar(ci)); box.append(t);
  } else if (ci) box.append(tkTile("muted", "circle", "–", L("common.no_checks")));
  if (p.conflicts) box.append(tkTile("pend", "alert", "!", L("jira_prs.conflicts")));
  return box;
}
function tkPr(v, p) {
  const [kind, icon, label] = tkPrVerdict(p), merged = p.state === "MERGED", id = `gh:${p.repo}#${p.number}`;
  const row = el("div", "tk-pr v-" + kind), top = el("div", "tk-pr-top"), badge = el("span", "tk-pr-v");
  badge.append(oct(icon), document.createTextNode(label));
  const name = extLink(p.url, `${String(p.repo).split("/").pop()}#${p.number}`); name.title = p.repo;
  top.append(badge, name, el("span", "tk-pr-title", p.title || ""));
  row.append(top);
  if (merged) return row; // done: its line is enough
  const talk = state.role !== "pm" && tkCmtBox(id, "pr", `${p.repo}#${p.number}`, L("ticket.pr_talk"));
  if (p.error) row.append(el("p", "tk-pr-st", L("qa.no_data")));
  else row.append(tkPrTiles(p, talk));
  if (p.state === "OPEN" && p.gh && state.role !== "pm") row.append(tkPrActs(v, p));
  if (talk) row.append(talk);
  return row;
}

// ---- comments, kept through redraws: a fold that reads the conversation when it opens. It starts closed, always: its line says what is new ----
const tkCmtOwn = new Map(); // id -> the item for a ticket or PR that is not in the comments list (not yours, or older)
const tkCmtItem = (id, kind, ref) => cmt.items.find((x) => x.id === id) || tkCmtOwn.get(id) || tkCmtOwn.set(id, { id, kind, ref, unread: 0, count: 0 }).get(id);
const tkPeeking = new Set();
// What is in it before it is opened: one look, without counting it as read.
function tkCmtPeek(d) {
  const id = d.dataset.tkc;
  if (cmt.threads.has(id) || tkPeeking.has(id)) return;
  tkPeeking.add(id);
  api("/api/comments/thread?id=" + encodeURIComponent(id)).then((t) => {
    if (!cmt.threads.has(id)) cmt.threads.set(id, t);
    const x = tkCmtOwn.get(id); if (x && !cmt.items.some((i) => i.id === id)) x.unread = t.unread || 0;
    tkCmtSum(d);
  }, () => {}).finally(() => tkPeeking.delete(id));
}
function tkCmtBox(id, kind, ref, title) {
  const k = "cmt:" + id;
  let d = tkNodes.get(k);
  if (!d) {
    d = el("details", "tk-talk"); d.dataset.tkc = id;
    const s = el("summary"), body = el("div", "cmt-body tk-talk-body");
    s.dataset.k = "sum:" + id; s.dataset.title = title;
    d.append(s, body);
    body.onThread = () => tkCmtSum(d);
    d.addEventListener("toggle", () => { if (d.open) cmtFill(body, tkCmtItem(id, kind, ref)); });
    tkNodes.set(k, d);
  }
  tkCmtSum(d); tkCmtPeek(d);
  return d;
}
// Its line when folded: how many comments, how many new, review threads still open or all resolved.
function tkCmtSum(d) {
  const id = d.dataset.tkc, s = d.firstChild, t = cmt.threads.get(id), x = cmt.items.find((i) => i.id === id) || tkCmtOwn.get(id);
  const all = t && [...(t.entries || []), ...(t.talk || []), ...(t.threads || []).flatMap((h) => h.entries)];
  const n = all ? all.length : x?.count || 0, fresh = x?.unread || 0, threads = t?.threads || [], open = threads.filter((h) => !h.resolved).length;
  const bits = [el("span", "counter num", String(n))];
  if (fresh) bits.push(el("span", "tk-talk-chip new", L(fresh === 1 ? "comments.n_new_1" : "comments.n_new", { n: fresh })));
  if (open) { const c = el("span", "tk-talk-chip open"); c.append(oct("comment"), document.createTextNode(L(open === 1 ? "ticket.thread_open_1" : "ticket.thread_open_n", { n: open }))); bits.push(c); }
  else if (threads.length) { const c = el("span", "tk-talk-chip done"); c.append(oct("check"), document.createTextNode(L("ticket.threads_done"))); bits.push(c); }
  s.replaceChildren(oct("chevron-right", "tk-talk-chev"), oct("comment-discussion"), el("span", "tk-talk-t", s.dataset.title), ...bits);
  d.classList.toggle("has-new", !!fresh);
}

function tkPrActs(v, p) {
  const { project, ticket } = v, acts = el("div", "tk-acts"), body = { project, repo: p.gh.folder, number: p.number }, k = `${p.repo}#${p.number}`;
  const done = (msg, warn) => { toast(msg, warn ? 8000 : 5000, warn ? "warning" : "success"); tkPrData(project, ticket.key, true); refreshCamino(true); };
  const update = () => tkButton("pr-update:" + k, "btn sm", "sync", L("common.update_branch"), (b) => ghLock(b, L("common.update_branch"), async () => {
    await api("/api/gh/update-branch", body); done(L("github.n_branch_updated", { n: p.number }));
  }));
  if (p.draft) {
    acts.append(tkButton("pr-ready:" + k, "btn sm", "eye", L("github.ready_review"), (b) => ghLock(b, L("github.ready_review"), async () => { await api("/api/gh/ready", body); done(L("github.n_ready_review", { n: p.number })); })));
    if (p.canUpdate && !p.conflicts) acts.append(update());
  } else if (p.gh.methods.length && !p.conflicts) {
    const method = p.gh.methods.includes(prefs.merge) ? prefs.merge : p.gh.methods[0];
    const said = (r) => { const [msg, , kind] = mergeSaid(p.number, r); done(msg, kind !== "success" && kind !== "info"); };
    if (p.autoMerge) { const on = gst("ok", "clock", L("github.auto_merge_on")); on.title = L("github.auto_merge_on_title"); acts.append(on); }
    else if (p.behind) {
      // The repo wants the branch up to date with its base: bring it in, and (if the repo allows) let GitHub merge it after.
      acts.append(update());
      if (p.gh.autoMerge) acts.append(tkButton("pr-auto:" + k, "btn sm primary", "git-merge", L("github.update_auto_merge"), (b) => ghLock(b, L("github.update_auto_merge"), async () => {
        said(await api("/api/gh/merge", { ...body, method, deleteBranch: true, auto: true, jiraKey: ticket.key }));
      })));
    } else {
      const merge = armedButton(MERGE_LABEL[method], p.ci?.state === "failure" ? L("github.sure_there_red_checks") : L("github.confirm_m", { m: MERGE_LABEL[method].toLowerCase() }), () => ghLock(merge, L("github.merging"), async () => {
        said(await api("/api/gh/merge", { ...body, method, deleteBranch: true, jiraKey: ticket.key }));
      }), "btn sm" + (p.approvals?.length && p.ci?.state !== "failure" ? " primary" : ""));
      merge.dataset.k = "pr-merge:" + k;
      acts.append(merge);
      if (p.canUpdate) acts.append(update()); // behind its base, though the repo does not require it
      // Checks still running: GitHub can merge it on its own once they pass.
      if (p.gh.autoMerge && p.ci?.state === "pending") acts.append(tkButton("pr-auto:" + k, "btn sm", "clock", L("github.auto_merge"), (b) => ghLock(b, L("github.auto_merge"), async () => {
        said(await api("/api/gh/merge", { ...body, method, deleteBranch: true, auto: true, jiraKey: ticket.key }));
      })));
    }
  }
  acts.append(...tkPrClaude(v, p));
  acts.append(extLink(p.url + "/files", L("ticket.pr_review"), "btn sm"));
  return acts;
}

// ---- what a Claude task, Copilot or a close does with a PR: the same as the GitHub tab, from the ticket ----
// The task working on its branch in this project, if there is one: the comments go to it instead of a new one.
const tkPrTask = (project, p) => state.chats.find((c) => c.project === project && !c.archived && (c.worktree?.branch === p.branch || c.branch === p.branch)) || null;
function tkPrClaude(v, p) {
  const { project, ticket } = v, repo = p.gh.folder, k = `${p.repo}#${p.number}`, name = "#" + p.number, base = p.base || "main";
  const source = `gh:${p.repo}#${p.number}`, ci = p.ci || {}, changes = p.changesBy?.length || p.review === "CHANGES_REQUESTED";
  const why = [ci.fail && L("github.checks_x_failing_see_gh", { x: (ci.failed || []).join(", "), n: p.number }), p.conflicts && L("github.conflicts_b", { b: base }),
    p.behind && L("github.behind_b", { b: base }), changes && L("github.changes_requested_review_see_gh", { n: p.number })].filter(Boolean).join("; ");
  const fix = why && tkButton("pr-fix:" + k, "btn sm" + (ci.fail || p.conflicts ? " primary" : ""), "sparkle-fill", L("common.fix"), (b) =>
    ghFixTask(project, repo, b, L("github.fix_pr_n_t", { n: p.number, t: p.title }), L("github.pr_n_b_repo_cant", { n: p.number, b: p.branch, repo: p.repo, why }), [source]));
  if (fix) fix.title = L("github.opens_new_task_separate_copy");
  // Its unresolved review threads: to the task on its branch, or to a new one in its own copy.
  const answer = (p.comments || changes) && tkButton("pr-answer:" + k, "", "comment-discussion", L("github.address_comments"), async (b) => {
    b.disabled = true;
    let d;
    try { d = await api(`/api/gh/pr?project=${encodeURIComponent(project)}&repo=${encodeURIComponent(repo)}&number=${p.number}`); }
    catch (e) { toast(e.message, 6000, "error"); b.disabled = false; return; }
    if (!d.threads.length) { toast(L("github.no_unresolved_comments_left")); b.disabled = false; return; }
    const msg = L("github.unresolved_review_comments_pr_n", { n: p.number, b: p.branch, repo: p.repo, threads: threadsText(d.threads) }), own = tkPrTask(project, p);
    if (own) {
      try { await api(`/api/chats/${own.id}/send`, { text: msg }); toast(L("copilot.sent_x", { x: own.title || L("copilot.task") })); tkTalk(own.id, true); }
      catch (e) { toast(e.message, 6000, "error"); }
      b.disabled = false; return;
    }
    b.disabled = false;
    ghFixTask(project, repo, b, L("github.pr_n_comments_t", { n: p.number, t: p.title }), msg + "\n\n" + L("github.folder_separate_copy_switch_prs", { n: p.number, b: p.branch }), [source]);
  });
  if (answer) answer.title = L("github.sends_unresolved_review_comments_task");
  const review = tkButton("pr-review:" + k, "", "eye", L("signals.gh_review"), (b) => ghLock(b, L("github.creating_task"), async () => {
    const line = `- #${p.number} "${p.title}" (${p.branch} → ${base})${p.draft ? L("github_bulk.draft_2") : ""} [Jira ${ticket.key}] ${p.url}`;
    const { id } = await api("/api/chats", { project, repo: state.projects.find((x) => x.name === project)?.workspace ? repo : "", title: L("github_bulk.review_nums", { nums: name }).slice(0, 80),
      text: L("github_bulk.review_these_prs_repo_lines", { repo: p.repo, lines: line }), sources: [source], mode: "default", worktree: false });
    toast(L("common.task_created")); await refreshState(); openChat(id); location.hash = id;
  }));
  const copilot = !p.draft && tkButton("pr-copilot:" + k, "", "person", L("signals.gh_copilot"), (b) => ghLock(b, L("copilot.requesting"), async () => {
    copilotSt.set(p.repo + name, await api("/api/gh/copilot-review", { project, repo, number: p.number }));
    toast(L("copilot.copilot_review_requested_n", { n: p.number }));
  }));
  const close = bulkButton(L("signals.gh_close"), "x", (b) => ghLock(b, L("signals.gh_close"), async () => {
    await api("/api/gh/close", { project, repo, number: p.number }); toast(L("signals.gh_closed", { n: p.number })); tkPrData(project, ticket.key, true);
  }), { danger: true, confirm: L("signals.gh_close_sure", { n: p.number }) });
  close.dataset.k = "pr-close:" + k;
  // The fix in sight when something stops it; the rest in "···", as in the GitHub tab.
  const menu = ghActs(null, [answer && [answer], [review], copilot && [copilot, true], [close, true]], name);
  return [fix, menu].filter(Boolean);
}

