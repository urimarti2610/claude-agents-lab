// ---------- beside the GitHub tab: what this repo could do better, worst first ----------
// Only from what the tab already read (/api/gh) and what Claude knows of the project (/api/project-info, ctx-tab.js keeps
// it): nothing here asks GitHub again. Each one says why, and takes you to where it is fixed.
const GH_TONE = { bad: 0, warn: 1, tip: 2 };

function ghAdviceList({ g, project, repo, stale, failing, off }) {
  const out = [], add = (tone, icon, title, text, act) => out.push({ tone, icon, title, text, act });
  const tab = (key) => ({ label: L("advice.see"), fn: () => { ghGo(key); document.querySelector("#ghBody .gh-subtabs")?.scrollIntoView({ block: "nearest" }); } });
  const settings = (path) => g.url && { label: L("advice.open_settings"), url: `${g.url}/settings${path}` };
  const prs = g.prs || [], need = prs.map(ghPrNeed);
  // What is broken now.
  if (failing) add("bad", "x-circle-fill", L(failing === 1 ? "advice.run_failing_1" : "advice.runs_failing_n", { n: failing }), L("advice.runs_failing_why"), tab("runs"));
  const fix = need.filter((n) => n.main === "fix").length;
  if (fix) add("bad", "git-pull-request", L(fix === 1 ? "advice.pr_fix_1" : "advice.prs_fix_n", { n: fix }), L("advice.prs_fix_why"), tab("prs"));
  const alerts = (g.security?.alerts?.length || 0) + (g.security?.code?.alerts?.length || 0) + (g.security?.secrets?.alerts?.length || 0);
  if (alerts) add("bad", "alert", L(alerts === 1 ? "advice.alert_1" : "advice.alerts_n", { n: alerts }), L("advice.alerts_why"), tab("sec"));
  // What is waiting for someone.
  const ready = need.filter((n) => n.main === "merge").length;
  if (ready) add("warn", "git-merge", L(ready === 1 ? "advice.pr_ready_1" : "advice.prs_ready_n", { n: ready }), L("advice.prs_ready_why"), tab("prs"));
  const old = prs.filter((p) => Date.now() - new Date(p.updated) > 7 * 86_400_000).length;
  if (old) add("warn", "clock", L(old === 1 ? "advice.pr_old_1" : "advice.prs_old_n", { n: old }), L("advice.prs_old_why"), tab("prs"));
  const answer = prs.filter((p) => p.unresolved).length;
  if (answer) add("warn", "comment", L(answer === 1 ? "advice.pr_comments_1" : "advice.prs_comments_n", { n: answer }), L("advice.prs_comments_why"), tab("prs"));
  // How the repo is set up.
  if (off) add("warn", "shield-check", L(off === 1 ? "advice.security_off_1" : "advice.security_off_n", { n: off }), L("advice.security_off_why"), tab("sec"));
  else if (g.security?.enabled && !g.security.autoFix) add("tip", "shield-check", L("advice.autofix"), L("advice.autofix_why"), tab("sec"));
  const db = g.dependabot || {};
  if (db.mine && db.pnpm && !db.installed && !db.prUrl) add("tip", "sync", L("advice.dependabot"), L("advice.dependabot_why"), tab("sec"));
  if (stale?.length) add("tip", "git-branch", L(stale.length === 1 ? "advice.branch_1" : "advice.branches_n", { n: stale.length }), L("advice.branches_why"), tab("branches"));
  if (!g.deleteBranchOnMerge) add("tip", "git-branch", L("advice.delete_on_merge"), L("advice.delete_on_merge_why"), settings(""));
  if (!g.autoMerge && g.methods?.length) add("tip", "git-merge", L("advice.auto_merge"), L("advice.auto_merge_why"), settings(""));
  const rel = g.release || {};
  if (!rel.error && !rel.latest) add("tip", "tag", L("advice.first_release"), L("advice.first_release_why"), tab("releases"));
  else if (rel.ahead >= 20) add("tip", "tag", L("advice.release_due", { n: rel.ahead }), L("advice.release_due_why"), tab("releases"));
  // What Claude gets from this repo.
  const info = cxInfo.get(project)?.d;
  if (!cxInfo.has(project)) loadCtxTab(project).then(() => { if (ghShows(project)) ghAdviceRedraw(); });
  if (info && state.role !== "pm") {
    const mine = (Array.isArray(info.instructions) ? info.instructions : []).find((f) => (f.repo || "") === (info.workspace ? repo : ""));
    if (mine && !mine.exists) add("warn", "file", L("advice.no_claude_md"), L("advice.no_claude_md_why"), { label: L("ctx.create_claude"), fn: (b) => { b.disabled = true; startIn(project, L("ctx.create_prompt"), { repo: info.workspace ? repo : "", title: L("ctx.create_title", { p: repo || project }) }).then((id) => { if (!id) b.disabled = false; }); } });
    if (Array.isArray(info.quality) && !info.quality.length) add("tip", "checklist", L("advice.no_checks"), L("advice.no_checks_why"), { label: L("advice.set_checks"), fn: () => openQuality() });
  }
  return out.sort((a, b) => GH_TONE[a.tone] - GH_TONE[b.tone]);
}

let ghAdviceArgs = null;
function ghAdviceRedraw() { const box = document.querySelector("#ghBody .gh-advice"); if (box && ghAdviceArgs) box.replaceWith(ghAdvice(ghAdviceArgs)); }
function ghAdvice(args) {
  ghAdviceArgs = args;
  const box = el("aside", "gh-advice"), h = el("h3", null, L("advice.title")); h.id = "gh-h-advice";
  box.setAttribute("aria-labelledby", h.id); box.append(h);
  const list = ghAdviceList(args);
  if (!list.length) { const ok = el("p", "gh-advice-ok"); ok.append(oct("check-circle-fill"), el("span", null, L("advice.all_good"))); box.append(ok); return box; }
  box.append(el("p", "gh-advice-sub", L("advice.sub")));
  const ul = el("ul");
  for (const a of list) {
    const li = el("li", "gh-tip " + a.tone), mid = el("div");
    mid.append(el("b", null, a.title), el("p", null, a.text));
    if (a.act?.url) { const l = extLink(a.act.url, a.act.label); l.className = "linkbtn"; mid.append(l); }
    else if (a.act) { const b = el("button", "linkbtn", a.act.label); b.type = "button"; b.onclick = () => a.act.fn(b); mid.append(b); }
    li.append(oct(a.icon), mid); ul.append(li);
  }
  box.append(ul);
  return box;
}
