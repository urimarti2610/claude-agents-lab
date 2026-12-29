// ---------- the start page's security: every open alert of every project, and one button to fix them all ----------
// The server reads and groups them (server/security.mjs); the tasks are the ones of GitHub → Security (gh-secfix.js), one per repo. It is the last row of «Te espera», which draws it (landing-wait.js). Classes start with .lns-
const lnSec = { at: 0, busy: false, data: null, error: "", armed: "", doing: "", open: false }; // armed: what a second click does; doing: what is going on now
const LNS_FRESH = 300_000, SEV_RANK = { critical: 4, high: 3, medium: 2, low: 1 };
async function lnSecLoad() {
  if (lnSec.busy) return;
  lnSec.busy = true;
  try { lnSec.data = await api("/api/security"); lnSec.error = ""; } catch (e) { lnSec.error = e.message; }
  lnSec.busy = false; lnSec.at = Date.now(); lnSecDraw();
}
const lnSecDraw = () => { if (!$("#cmLanding").hidden) lnDraw(); };
const lnsN = (one, many, n, x) => L(n === 1 ? one : many, { n, ...x });
const LNS_OFF = { alerts: "landing_security.off_alerts", codeql: "landing_security.off_codeql", "secret-scanning": "landing_security.off_secrets" };
const lnsName = (r) => (r.repoName ? `${r.project}/${r.repoName}` : r.project);
const lnsAlerts = (groups) => groups.reduce((n, g) => n + g.alerts.length, 0);
// The groups of a repo no open task is working on.
const lnsLeft = (r) => r.groups.filter((g) => !secFixTask(r.project, g));
const lnsReviewKey = (r) => `gh:${r.repo}:security-review`;
const lnsReviewing = (r) => { const t = linkedTask(r.project, (c) => (c.sources || []).includes(lnsReviewKey(r))); return t && !t.archived ? t : null; };

// A button that asks before it does: the first click arms it, for five seconds. What it says survives a redraw.
let lnsDisarm;
function lnsAsk(key, fn) {
  if (lnSec.doing) return;
  clearTimeout(lnsDisarm);
  if (lnSec.armed === key) { lnSec.armed = ""; return fn(); }
  lnSec.armed = key; lnsDisarm = setTimeout(() => { lnSec.armed = ""; lnSecDraw(); }, 5000);
  lnSecDraw();
}
async function lnsDo(key, fn) {
  if (lnSec.doing) return;
  lnSec.doing = key; lnSecDraw();
  try { await fn(); } catch (e) { toast(e.message, 8000, "error"); }
  finally { lnSec.doing = ""; lnSecDraw(); }
}
// One task per repo, with everything nobody is fixing yet. One that fails doesn't stop the rest.
function lnsFix(key, repos) {
  return lnsDo(key, async () => {
    const failed = []; let n = 0, why = "";
    for (const r of repos) {
      const left = lnsLeft(r); if (!left.length) continue;
      const { title, text, sources } = secFixAll(r, left);
      try { await secFixNewTask(r.project, r.repoName, title, text, sources); n++; } catch (e) { failed.push(lnsName(r)); why = e.message; }
    }
    if (n) toast(lnsN("landing_security.created_one", "landing_security.created", n), 6000, "success");
    if (failed.length) toast(`${L("landing_security.failed", { list: failed.join(", ") })}. ${why}`, 9000, "error");
    await refreshState();
  });
}
function lnsReview(r) {
  const t = lnsReviewing(r); if (t) return openLinked(t);
  return lnsDo("review", async () => {
    const br = `fix/security-review-${new Date().toISOString().slice(0, 10)}`;
    const { id } = await secFixNewTask(r.project, r.repoName, L("landing_security.review_title", { r: r.repoName || r.project }), L("landing_security.task_review", { repo: r.repo, br, base: r.defaultBranch }), [lnsReviewKey(r)]);
    toast(L("common.task_created")); await refreshState(); openChat(id); location.hash = id;
  });
}
// Turns on in GitHub what each repo is missing.
function lnsTurnOn(repos) {
  return lnsDo("off", async () => {
    const failed = []; let done = 0, why = "";
    for (const r of repos) for (const what of r.off) {
      try { await api("/api/gh/" + what, { project: r.project, repo: r.repoName }); done++; } catch (e) { failed.push(`${lnsName(r)} (${L(LNS_OFF[what])})`); why = e.message; }
    }
    if (done) toast(L("landing_security.off_done"), 6000, "success");
    if (failed.length) toast(`${L("landing_security.off_failed", { list: failed.join(", ") })}. ${why}`, 9000, "error");
    await lnSecLoad();
  });
}
function lnsButton(k, cls, icon, text, fn, busy) {
  const b = tdButton(cls, text); b.dataset.k = "sec:" + k; b.onclick = fn;
  if (lnSec.doing) b.setAttribute("aria-disabled", "true"); // not `disabled`: it would lose the focus. lnsAsk and lnsDo do nothing meanwhile
  if (busy) b.prepend(oct("sync", "spin")); else if (icon) b.prepend(oct(icon));
  return b;
}
function lnsRow(r) {
  const row = el("div", "lns-repo-row"), sev = GH_SEV[r.groups[0].severity] || GH_SEV.low, left = lnsLeft(r), task = r.groups.map((g) => secFixTask(r.project, g)).find(Boolean);
  const see = tdButton("lns-repo"); see.dataset.k = "sec:see:" + r.repo; see.onclick = () => lnGitHub(r.project, "sec", r.repoName);
  see.append(pjIcon(r.project), el("b", null, lnsName(r)), gst(sev[0], "alert", L(sev[1])), el("span", "muted", secFixCount(lnsAlerts(r.groups))));
  see.title = L("landing_security.see_aria", { r: lnsName(r) });
  row.append(see);
  if (task) { const own = ownerButton(task, lnsName(r), lnsName(r)); own.dataset.k = "sec:task:" + r.repo; row.append(own); }
  if (left.length) {
    const fix = lnsButton("fix:" + r.repo, "btn sm", "sparkle-fill", L("landing_security.fix_one"), () => lnsFix("fix:" + r.repo, [r]), lnSec.doing === "fix:" + r.repo);
    fix.setAttribute("aria-label", L("landing_security.fix_one_aria", { r: lnsName(r) })); row.append(fix);
  }
  return row;
}
// What there is to say and do, or null when there is no GitHub to speak of. title and sub: in a line; acts: its buttons; fold: each repo and what is not watched;
// total: open alerts; todo: repos with alerts nobody is fixing; failed: it could not be read; sig: what doesn't show in the text.
function lnSecurity() {
  if (state.role === "pm" || !state.projects.length) return null;
  if (!lnSec.busy && Date.now() - lnSec.at > LNS_FRESH) void lnSecLoad();
  const { repos = [], failed = [] } = lnSec.data || {};
  if (lnSec.data && !repos.length && !failed.length && !lnSec.error) return null;
  const acts = [], fold = [], note = (text, ...more) => { const p = el("div", "lns-note"); p.append(el("span", null, text), ...more); fold.push(p); };
  const bad = repos.filter((r) => r.groups.length).sort((a, b) => SEV_RANK[b.groups[0].severity] - SEV_RANK[a.groups[0].severity] || lnsAlerts(b.groups) - lnsAlerts(a.groups));
  const total = bad.reduce((n, r) => n + lnsAlerts(r.groups), 0), todo = bad.filter((r) => lnsLeft(r).length), broken = !!lnSec.error || (!!lnSec.data && !repos.length);
  let title, sub = "";
  if (!lnSec.data && !lnSec.error) title = L("landing_security.reading");
  else if (!repos.length) title = L("landing_security.error");
  else if (!total) { const n = repos.filter((r) => !r.unread).length; title = L("landing_security.fine"); sub = lnsN("landing_security.read_one", "landing_security.read_n", n); }
  else {
    const of = (s) => bad.flatMap((r) => r.groups).flatMap((g) => g.alerts).filter((a) => a.severity === s).length, c = of("critical"), hi = of("high");
    title = total === 1 ? L("landing_security.one_alert_in") : lnsN("landing_security.n_alerts_one", "landing_security.n_alerts_in", bad.length, { n: total, r: bad.length });
    sub = [!todo.length && L("landing_security.all_going"), c && lnsN("landing_security.one_critical", "landing_security.n_critical", c), hi && lnsN("landing_security.one_high", "landing_security.n_high", hi)].filter(Boolean).join(" · ");
  }
  if (broken && repos.length) sub = L("landing_security.error"); // what was read before stays
  if (broken) acts.push(lnsButton("retry", "btn", "sync", L("landing_security.retry"), () => { void lnSecLoad(); lnSecDraw(); }, lnSec.busy));
  if (repos.length) {
    const m = el("details", "menu lns-review"), sum = el("summary", "btn"), pop = el("div", "pop");
    sum.append(oct(lnSec.doing === "review" ? "sync" : "search", lnSec.doing === "review" ? "spin" : ""), el("span", "lns-long", L("landing_security.review")), el("span", "lns-short", L("landing_security.review_short"))); sum.setAttribute("aria-label", L("landing_security.review")); sum.title = L("landing_security.review_why"); sum.dataset.k = "sec:review";
    pop.append(el("p", "lns-why", L("landing_security.review_why")));
    for (const r of repos) { const t = lnsReviewing(r), b = tdButton("", lnsName(r)); b.prepend(t ? statusIcon(t) : oct("repo")); b.dataset.k = "sec:review:" + r.repo; b.onclick = () => lnsReview(r); pop.append(b); }
    m.append(sum, pop); m.open = !!$("#cmLanding .lns-review")?.open; autoMenu(m); acts.push(m);
  }
  if (todo.length) {
    const sure = lnsN("landing_security.fix_all_sure_one", "landing_security.fix_all_sure", todo.length), on = lnSec.doing === "all", armed = lnSec.armed === "all";
    const b = lnsButton("all", "btn primary" + (armed ? " sure" : ""), "sparkle-fill", on ? L("landing_security.creating") : armed ? sure : L("landing_security.fix_all"), () => lnsAsk("all", () => lnsFix("all", todo)), on);
    b.title = L("landing_security.fix_all_why"); acts.push(b);
  }
  fold.push(...bad.map(lnsRow));
  const off = repos.filter((r) => r.off.length);
  if (off.length) {
    const sure = lnsN("landing_security.off_sure_one", "landing_security.off_sure", off.length), on = lnSec.doing === "off";
    const b = lnsButton("off", "btn sm", "shield-check", on ? L("landing_security.off_doing") : lnSec.armed === "off" ? sure : L("landing_security.off_on"), () => lnsAsk("off", () => lnsTurnOn(off)), on);
    const what = off.map((r) => `${lnsName(r)} (${r.off.map((x) => L(LNS_OFF[x])).join(", ")})`).join("; ");
    b.title = L("landing_security.off_why", { list: what }); note(L("landing_security.off", { list: what }), b);
  }
  const unread = [...repos.filter((r) => r.unread).map(lnsName), ...failed];
  if (unread.length && repos.length) note(L("landing_security.unread", { list: unread.join(", ") }));
  return { title, sub, acts, fold, total, todo: todo.length, failed: broken, sig: [lnSec.busy, lnSec.doing, lnSec.armed, repos.map((r) => [r.repo, lnsReviewing(r)?.status, lnsLeft(r).flatMap((g) => g.alerts.map((a) => a.source))])] };
}
