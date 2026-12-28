// ---------- the path's GitHub tab: what needs you first, one main action per row (package D) ----------
// github.js makes the list, its buttons and what they do; here they are laid out: a tab per kind of thing (PRs, Actions,
// issues, security, releases, branches), each row with what is going on in words, its main action and the rest in "···",
// and beside them what the repo could do better (gh-advice.js).
let ghShown = ""; // the list on screen
const GH_ROW_BAD = new Set(["failure", "timed_out", "startup_failure", "action_required", "cancelled"]);

// What a PR is waiting for: { rank (lower goes first), main (the action that moves it on), states: [[kind, icon, text]] }.
function ghPrNeed(p) {
  const c = p.checks, states = [], steps = [];
  const add = (rank, main, kind, icon, text) => { states.push([kind, icon, text]); steps.push({ rank, main }); };
  if (p.state === "DIRTY") add(1, "fix", "fail", "alert", L("signals.gh_conflicts", { b: p.base }));
  if (c.fail) add(1, "fix", "fail", "x-circle-fill", L(c.fail === 1 ? "signals.gh_fails" : "signals.gh_fail_n", { n: c.fail, x: (c.failed || []).join(", ") }));
  if (p.review === "CHANGES_REQUESTED") add(2, p.unresolved ? "answer" : "fix", "fail", "file-diff", L("signals.gh_changes"));
  if (p.unresolved) add(2, "answer", "pend", "comment", L(p.unresolved === 1 ? "signals.gh_comment" : "signals.gh_comments", { n: p.unresolved }));
  if (p.draft) { add(6, "ready", "muted", "pencil", L("signals.gh_draft")); return { ...(steps[0].rank === 6 ? steps[0] : { ...steps[0], rank: 5 }), states }; }
  if (p.state === "BEHIND") add(3, "update", "pend", "sync", L("signals.gh_behind", { b: p.base }));
  if (c.pending) add(5, "more", "pend", "clock", L("signals.gh_running", { n: c.pending }));
  if (p.state === "BLOCKED" && !steps.length) add(4, "more", "pend", "eye", L(p.review === "REVIEW_REQUIRED" ? "signals.gh_waiting" : "signals.gh_blocked"));
  if (!steps.length) MERGEABLE.has(p.state) ? add(0, "merge", "ok", "check-circle-fill", L("signals.gh_ready")) : add(5, "more", "muted", "clock", L("signals.gh_unknown"));
  return { ...steps[0], states };
}
const ghByNeed = (prs) => prs.map((p) => [ghPrNeed(p).rank, p]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);

// ---------- a row ----------
// The main action and the "···" menu. items: [button, what it does with the menu]: "stay" (asks first, or ends in a redraw) or not.
function ghActs(main, items, name) {
  const box = el("div", "gh-acts");
  if (main) { main.className = "btn gh-main" + (main.classList.contains("primary") ? " primary" : ""); box.append(main); }
  items = items.filter(Boolean);
  if (!items.length) return box;
  const menu = el("details", "menu gh-menu"), sum = el("summary", "iconbtn"), pop = el("div", "pop");
  sum.append(oct("kebab-horizontal")); sum.title = L("signals.gh_more", { x: name }); sum.setAttribute("aria-label", sum.title);
  for (const [b, stay] of items) {
    if (b.matches("button, a")) { b.className = ["danger", "primary"].filter((c) => b.classList.contains(c)).join(" "); if (!stay) b.addEventListener("click", () => { menu.open = false; }); }
    pop.append(b);
  }
  menu.append(sum, pop); box.append(menu);
  menu.addEventListener("toggle", () => { if (menu.open) for (const m of document.querySelectorAll(".gh-menu[open]")) if (m !== menu) m.open = false; });
  return box;
}
function ghClose(menu, focus) { menu.open = false; if (focus) menu.querySelector("summary").focus(); }
document.addEventListener("click", (e) => { for (const m of document.querySelectorAll(".gh-menu[open]")) if (!m.contains(e.target)) ghClose(m); });
document.addEventListener("keydown", (e) => {
  const m = e.key === "Escape" && document.querySelector(".gh-menu[open]");
  if (m) { e.preventDefault(); e.stopPropagation(); ghClose(m, true); }
}, true);
// Not the moment to redraw by itself: a menu is open, or an issue is being written.
const ghInUse = () => !!document.querySelector("#ghBody .gh-menu[open]") || [...document.querySelectorAll("#ghBody .gnew:not([hidden]) .input")].some((x) => x.value.trim());

function ghButton(label, fn) { const b = el("button", "btn", label); b.type = "button"; b.onclick = () => fn(b); return b; }
const ghLink = (url) => (url ? [extLink(url, L("signals.gh_open"))] : null);
function ghState([kind, icon, text]) { return gst(kind, icon, text); }
// Title, a quiet line and the state, then the actions. `lead`: the checkbox that selects the PR.
function ghFill(row, key, { lead, title, url, sub, states, own, acts, rest = [] }) {
  row.className = "gh-row" + (row.classList.contains("pick") ? " pick" : ""); row.dataset.key = key;
  if (url) ghBox(acts, url);
  const head = el("div", "gh-title"), st = el("div", "gh-states"); st.append(...states.map(ghState));
  head.append(...(lead ? [lead] : []), url ? extLink(url, title) : el("b", null, title));
  const line = el("div", "gh-sub"); line.append(...sub.filter(Boolean).map((x) => (typeof x === "string" ? el("span", null, x) : x)));
  row.append(head, line, st, ...(own ? [own] : []), ...(acts.childElementCount ? [acts] : []), ...rest.filter(Boolean));
  return row;
}

// ---------- pull requests ----------
// Copilot's block reads GitHub by itself, so it only shows on this task's PR and where a review was asked from the menu.
const ghCopilotTask = (g, p, myBranch, task) =>
  (p.branch === myBranch || copilotSt.has(g.repo + "#" + p.number)) && (chatForBranch(p.branch) || (task && !task.archived && task) || {});
// The PR is the same GithubPr as under a ticket or in a task's details (gh-pr.js); here with this tab's buttons and its detail.
function ghPrRow(row, { p, g, project, repo, pick, acts, more, bypass, own, cop, detail, mine }) {
  const { main } = ghPrNeed(p), name = "#" + p.number, picking = row.classList.contains("pick");
  if (acts.fix) acts.fix.replaceChildren(oct("sparkle-fill"), document.createTextNode(L("signals.gh_fix")));
  const method = acts.method && el("label", "gh-how"); if (method) method.append(L("signals.gh_merge_how"), acts.method);
  const copilot = !cop && !p.draft && ghButton(L("signals.gh_copilot"), (b) => ghAction(b, L("copilot.requesting"), async () => {
    copilotSt.set(g.repo + name, await api("/api/gh/copilot-review", { project, repo, number: p.number }));
    toast(L("copilot.copilot_review_requested_n", { n: p.number }));
  }));
  const review = ghButton(L("signals.gh_review"), (b) => ghLock(b, L("github.creating_task"), () => bulkClaude("review", [p])));
  const close = bulkButton(L("signals.gh_close"), null, (b) => ghAction(b, L("signals.gh_close"), async () => {
    await api("/api/gh/close", { project, repo, number: p.number }); toast(L("signals.gh_closed", { n: p.number }));
  }), { danger: true, confirm: L("signals.gh_close_sure", { n: p.number }) });
  // The first of them that this PR has is the main one; a merge past the rules is never it.
  const all = { merge: !bypass && acts.merge, fix: acts.fix, answer: acts.answer, ready: acts.ready, update: acts.update, more };
  // In sight beside it, as under a ticket: merge, update the branch, merge on its own, and an admin's merge past the rules
  // ("Bypass and merge", after "Enable auto-merge"). The rest in "···".
  const inline = [!bypass && acts.merge, acts.update, acts.auto, bypass && acts.merge].filter((b) => b && b !== all[main]);
  const first = all[main] || more, inMenu = (b, stay) => b && b !== first && !inline.includes(b) && [b, stay];
  const box = ghActs(first, [inMenu(more), inMenu(acts.merge, true), method && [method, true], inMenu(acts.update, true), inMenu(acts.ready, true),
    inMenu(acts.fix), inMenu(acts.answer), [review], copilot && [copilot, true], ghLink(p.url), [close, true]], name);
  for (const b of inline) b.className = "btn" + (b.classList.contains("primary") ? " primary" : "");
  box.dataset.lock = `gh:${g.repo}${name}`;
  const lead = box.querySelector(".gh-main");
  if (lead) lead.after(...inline); else box.prepend(...inline);
  GithubPr(p, {
    repo: g.repo, into: row, named: false, lead: pick,
    sub: [cmtBadge(`gh:${g.repo}#${p.number}`), mine && el("b", "gh-mine", L("signals.gh_mine")), p.jiraKey && (p.jiraUrl ? extLink(p.jiraUrl, p.jiraKey) : el("span", null, p.jiraKey))],
    acts: box,
    rest: [own, cop, detail], hygiene: teamPrTitleKey(project) ? state.jiraLinks?.[project] || "" : "",
  });
  row.classList.toggle("pick", picking); row.dataset.key = name;
}

// ---------- issues, runs and alerts ----------
function ghIssueRow(row, { i, meta, acts, own }) {
  const name = "#" + i.number, labels = [...meta.childNodes];
  acts.close.classList.add("danger");
  return ghFill(row, name, { title: i.title, url: i.url, states: [], sub: [name, i.author, ago(i.updated), ...labels], own, acts: ghActs(acts.give, [ghLink(i.url), [acts.close, true]], name) });
}
const GH_RUN = { ok: ["check-circle-fill", "signals.gh_run_ok"], fail: ["x-circle-fill", "signals.gh_run_bad"], pend: ["clock", "signals.gh_run_going"], muted: ["skip", "signals.gh_run_skip"] };
function ghRunRow(row, { r, kind, acts, own, project, repo }) {
  const branch = el("code", null, r.branch); branch.title = r.branch;
  const all = r.status === "completed" && ghButton(L("signals.gh_rerun_all"), (b) => ghAction(b, L("signals.gh_rerun_all"), async () => {
    await api("/api/gh/rerun", { project, repo, runId: r.id }); toast(L("github.re_run_started"));
  }));
  const main = acts.fix || acts.again;
  row.dataset.run = r.workflow + "\n" + r.branch; row.dataset.bad = String(r.status === "completed" && GH_ROW_BAD.has(r.conclusion));
  return ghFill(row, "run" + r.id, { title: r.workflow, url: r.url, states: [[kind, GH_RUN[kind][0], L(GH_RUN[kind][1])]], own, sub: [branch, r.title, ago(r.created)],
    acts: ghActs(main, [acts.again && acts.again !== main && [acts.again, true], all && [all, true], ghLink(r.url)], r.workflow) });
}
const GH_SEV = { critical: ["fail", "signals.gh_sev_critical"], high: ["fail", "signals.gh_sev_high"], medium: ["pend", "signals.gh_sev_medium"], low: ["muted", "signals.gh_sev_low"] };
function ghAlertRow(row, { sev, sevText, link, side, title, where, own, fix }) {
  return ghFill(row, "alert" + link.textContent, { title: title || link.textContent, url: link.href, states: [[GH_SEV[sev]?.[0] || "pend", "alert", sevText === sev && GH_SEV[sev] ? L(GH_SEV[sev][1]) : sevText]], own,
    sub: [title ? link.textContent : "", side, ...where], acts: ghActs(fix, [], "") });
}

// ---------- the page ----------
function ghSection(key, title, { count, action, rows, urgent }) {
  const s = el("section", "gh-sec"), head = el("div", "gh-head"), h = el("h3", null, title); s.id = "gh-" + key;
  h.id = "gh-h-" + key; s.setAttribute("aria-labelledby", h.id); if (count) h.append(el("span", "gh-n num", String(count)));
  head.append(h, ...(action ? [action] : [])); s.append(head, ...rows);
  return { s, urgent, key, title, count };
}
// The tab shown of the GitHub page, kept in this browser.
let ghSub = localStorage.getItem("panelGhSub") || "";
function ghGo(key) {
  ghSub = key; localStorage.setItem("panelGhSub", key);
  for (const t of document.querySelectorAll("#ghBody .gh-subtab")) { const on = t.dataset.sub === key; t.setAttribute("aria-selected", String(on)); t.tabIndex = on ? 0 : -1; }
  for (const p of document.querySelectorAll("#ghBody .gh-sec[role=tabpanel]")) p.hidden = p.id !== "gh-" + key;
}
const ghQuiet = (text) => el("p", "gh-quiet", text);
const ghFolds = new Set(["sec"]); // the ones open: the security settings start so, in their own tab
function ghFolded(key, title, note, children) {
  const d = el("details", "gh-fold"), sum = el("summary"); d.open = ghFolds.has(key);
  sum.append(oct("chevron-down"), el("span", null, title), ...(note ? [el("span", "gh-n", note)] : [])); d.append(sum, ...children);
  d.addEventListener("toggle", () => (d.open ? ghFolds.add(key) : ghFolds.delete(key)));
  return d;
}
// What another repo of the folder has, worst first: [[kind, icon, text]].
function ghWhy(x) {
  const out = [], deploy = typeof x.deploy === "string" ? x.deploy : "";
  if (x.failing) out.push(["fail", "git-pull-request", L(x.failing === 1 ? "signals.pr_failing" : "signals.prs_failing", { n: x.failing })]);
  if (x.deploy) out.push(["fail", "x-circle-fill", deploy && !SIGNAL_DEPLOY.test(deploy) ? L("signals.run_failed", { n: deploy }) : L("signals.deploy_failed")]);
  if (x.alerts) out.push(["pend", "alert", L(x.alerts === 1 ? "signals.alert_open" : "signals.alerts_open", { n: x.alerts })]);
  if (x.ready) out.push(["ok", "git-pull-request", L(x.ready === 1 ? "signals.pr_ready" : "signals.prs_ready", { n: x.ready })]);
  return out;
}
// The other repos of the folder that have something: what each has, and a button to go there. Broken ones first.
function ghElsewhere(project, repo) {
  const by = signalsOf(project)?.byRepo || {}, rank = (x) => (x.failing || x.deploy ? 0 : x.alerts ? 1 : 2);
  const names = Object.keys(by).filter((n) => n !== repo).sort((a, b) => rank(by[a]) - rank(by[b]) || a.localeCompare(b));
  if (!names.length) return [];
  const box = el("section", "gh-else"), h = el("h3", null, L("signals.gh_elsewhere")); h.id = "gh-h-else";
  box.setAttribute("aria-labelledby", h.id); box.append(h);
  for (const n of names) {
    const why = ghWhy(by[n]), b = el("button", "gh-else-row"), name = el("span", "gh-else-name"), states = el("span", "gh-else-why"), go = el("span", "gh-else-go");
    b.type = "button"; b.dataset.tone = why[0]?.[0] || "ok";
    b.setAttribute("aria-label", L("signals.gh_elsewhere_aria", { r: n, why: why.map((w) => w[2]).join(", ") }));
    name.append(oct("repo"), el("span", null, n));
    states.append(...why.map(([kind, icon, text]) => gst(kind, icon, text)));
    go.append(el("span", null, L("signals.gh_elsewhere_go")), oct("chevron-right"));
    const what = el("span", "gh-else-what"); what.append(name, states);
    b.append(what, go); b.onclick = () => ghPickRepo(n);
    box.append(b);
  }
  return [box];
}
function ghSections(box, { g, project, prBox, issueBox, runBox, secBox, repoBox, stale, secFix }) {
  const isRow = (x) => x.classList.contains("gh-row"), rowsOf = (list) => list.filter(isRow), out = [];
  // Where the keyboard was, to leave it there after the redraw.
  const at = box.contains(document.activeElement) && document.activeElement.closest("[data-key]")?.dataset.key;

  const reviewAll = g.prs.length > 1 && ghButton(L("signals.gh_review_all"), (b) => ghLock(b, L("github.creating_task"), () => bulkClaude("review", bulkCtx.g.prs)));
  if (reviewAll) ghBox(reviewAll, "review-all").className = "linkbtn";
  ghPrBar.hidden = g.prs.length < 4 && !ghPrQ && !ghPrBy;
  out.push(ghSection("prs", "Pull requests", { count: g.prs.length, action: reviewAll, rows: g.prs.length ? prBox : [...prBox.filter((x) => !x.classList.contains("gempty")), ghQuiet(L("github.no_open_prs"))], urgent: g.prs.some((p) => ghPrNeed(p).rank < 4) }));

  // The newest run of each workflow and branch says how it is now: the failing ones in sight, the rest folded.
  const seen = new Set(), now = [], older = [];
  for (const r of rowsOf(runBox)) { const last = !seen.has(r.dataset.run); seen.add(r.dataset.run); (last && r.dataset.bad === "true" ? now : older).push(r); }
  const runs = now.length ? now : [ghQuiet(L(g.runs.length ? "signals.gh_runs_fine" : "github.no_github_actions_runs"))];
  out.push(ghSection("runs", "Actions", { count: now.length, rows: [...runs, ...(older.length ? [ghFolded("runs", L("signals.gh_runs_more"), String(older.length), older)] : [])], urgent: now.length }));

  const alerts = rowsOf(secBox),
    // A heading with nothing under it (on, and its alerts already in sight) is left out.
    setup = secBox.filter((x) => !isRow(x) && !x.classList.contains("gempty")).filter((x, i, l) => !x.matches(".ghsec") || (l[i + 1] && !l[i + 1].matches(".ghsec")));
  const off = setup.reduce((n, x) => n + x.matches(".gsoff") + x.querySelectorAll(".gsoff").length, 0);
  // Two alerts or more: on top, the card that fixes them all or a few groups at a time (gh-secfix.js).
  out.push(ghSection("sec", L("signals.gh_security"), { count: alerts.length, rows: [...(secFix ? [secFix] : []), ...(alerts.length ? alerts : off === 3 ? [] : [ghQuiet(L("signals.gh_security_fine"))]),
    ghFolded("sec", L("signals.gh_settings"), off ? L("signals.gh_settings_off", { n: off }) : "", setup)], urgent: alerts.length }));

  if (g.issues) {
    const [add, form] = issueBox; add.classList.remove("gempty");
    out.push(ghSection("issues", L("signals.gh_issues"), { count: g.issues.length, action: add, rows: [form, ...(g.issues.length ? rowsOf(issueBox) : [ghQuiet(L("github.no_open_issues"))])] }));
  }
  // Releases and branches, each in its own tab: github.js gives them one after the other, each under its heading.
  const cut = repoBox.findIndex((x, i) => i > 0 && x.matches?.("h3.ghsec"));
  out.push(ghSection("releases", "Releases", { rows: repoBox.slice(1, cut < 0 ? undefined : cut) }));
  if (cut >= 0) out.push(ghSection("branches", L("signals.gh_branches"), { count: stale.length, rows: repoBox.slice(cut + 1) }));

  // One tab per kind of thing; the one you chose stays, else the first that needs you.
  const keys = out.map((x) => x.key);
  if (!keys.includes(ghSub)) ghSub = out.find((x) => x.urgent)?.key || "prs";
  const bar = el("div", "gh-subtabs"); bar.setAttribute("role", "tablist"); bar.setAttribute("aria-label", g.repo);
  for (const x of out) {
    const t = el("button", "gh-subtab" + (x.urgent ? " urgent" : "")); t.type = "button"; t.setAttribute("role", "tab"); t.id = "gh-t-" + x.key; t.dataset.sub = x.key;
    t.setAttribute("aria-controls", "gh-" + x.key); t.append(el("span", null, x.title));
    if (x.count) t.append(el("span", "counter num" + (x.urgent ? " alert" : ""), String(x.count)));
    bar.append(t); x.s.setAttribute("role", "tabpanel"); x.s.setAttribute("aria-labelledby", t.id);
  }
  bar.onclick = (e) => { const t = e.target.closest("[data-sub]"); if (t) ghGo(t.dataset.sub); };
  bar.onkeydown = (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
    e.preventDefault(); ghGo(keys[(keys.indexOf(ghSub) + d + keys.length) % keys.length]); bar.querySelector(`[data-sub="${ghSub}"]`).focus();
  };
  const top = el("div", "gh-top"); top.append(oct("repo"), extLink(g.url, g.repo), ghRefresh);
  const main = el("div", "gh-main-col"); main.append(bar, ...out.map((x) => x.s));
  const cols = el("div", "gh-cols"); cols.append(main, ghAdvice({ g, project, repo: ghRepoName, stale, failing: now.length, off, urgent: out }));
  const page = el("div", "gh-page"); page.append(top, ...ghElsewhere(project, ghRepoName), cols);
  box.replaceChildren(page);
  ghGo(ghSub);
  if (at) [...page.querySelectorAll("[data-key]")].find((x) => x.dataset.key === at)?.querySelector(".gh-main, summary")?.focus();
}
