// ---------- the start page's «Te espera»: everything that waits for you, in every project, in one box ----------
// Tasks, teams, PRs ready to merge and, always last, security (landing-security.js). Drawn from what the page already has. Classes start with .ln-wait and .ln-w-
const LN_WAIT_MAX = 6; // rows shown whole; with more, one less and a button for the rest
let lnWaitAll = false;

// The rows, in order, without drawing anything: { kind, project, … }. ready(project): its PRs ready to merge, or nothing.
function lnWaitRows({ projects, chats, crews = {}, ready }) {
  const names = projects.map((p) => p.name).sort(byName);
  return [
    ...chats.filter((c) => c.status === "waiting").sort((a, b) => b.updated - a.updated).map((chat) => ({ kind: "task", project: chat.project, chat })),
    ...names.filter((n) => crews[n]?.pending > 0).map((n) => ({ kind: "team", project: n, team: crews[n] })),
    // With a team, merging is the team's; what is left to you is already in its `pending`.
    ...names.filter((n) => !crews[n]).map((n) => ({ kind: "pr", project: n, pr: ready(n) })).filter((x) => x.pr),
  ];
}
// What each kind of row says and where it goes.
const LN_WAIT = {
  task: ({ chat: c }) => ({
    k: "w:" + c.id, icon: "alert-fill", tone: "attention", title: (jiraKeyOf(c) && (c.title || "").replace(JIRA_IN_TITLE, "")) || c.title || L("left_panel.untitled"),
    sub: c.pending?.questions?.[0]?.question || (c.pending?.title ? L("todos.asks_permission_x", { x: noEmoji(c.pending.title) }) : statusText(c)),
    act: L(c.pending?.title && !c.pending.questions?.length ? "landing.see_permission" : "landing.answer"), go: () => goPage("proyecto", { chat: c.id }),
  }),
  team: ({ project, team: t }) => ({
    k: "wt:" + project, icon: "person", tone: "attention", title: cmCount("landing.team_waits_one", "landing.team_waits", t.pending),
    sub: [L(LN_TEAM[t.state][1]), t.sprint && L("crew.done_so_far", { d: t.sprint.done, t: t.sprint.total })].filter(Boolean).join(" · "),
    act: L("landing.see_team"), go: () => { goCamino({ project, tab: "equipo" }); $("#pageCamino").scrollTop = 0; },
  }),
  pr: ({ project, pr }) => ({
    k: "wp:" + project, icon: "git-pull-request", tone: "success", title: cmCount("landing.pr_waits_one", "landing.pr_waits", pr.n), sub: L("landing.pr_waits_sub"),
    act: L(pr.n === 1 ? "landing.see_pr" : "landing.see_prs"), go: () => lnGitHub(project, "prs", pr.repo),
  }),
};
// The project's GitHub tab, on one of its parts and, in a folder with several repos, on one of them.
function lnGitHub(project, sub, repo) {
  ghSub = sub; localStorage.setItem("panelGhSub", sub);
  if (repo) localStorage.setItem("panelGhRepo:" + project, repo);
  pjRemember(project, { chat: "", ticket: "", tab: "github" }); lnOpen(project);
}
// One thing: the whole row is its button.
function lnWaitRow(x) {
  const w = LN_WAIT[x.kind](x), txt = el("span", "ln-w-txt"), small = el("small"), act = el("span", "ln-w-go");
  small.append(el("span", "ln-w-in", x.project), el("span", null, w.sub)); txt.append(el("b", null, w.title), small); act.append(el("span", null, w.act), oct("chevron-right"));
  const b = pjButton(w.k, "ln-w", [oct(w.icon, "ln-w-" + w.tone), pjIcon(x.project), el("span", "ln-w-p", x.project), txt, act], w.go), li = el("li");
  b.setAttribute("aria-label", `${x.project}. ${w.title}. ${w.sub}. ${w.act}`); li.append(b); return li;
}
// What unfolds security, with what it unfolds after it.
function lnSecToggle(cls, label) {
  const b = pjButton("sec:list", cls, label, () => { lnSec.open = !lnSec.open; lnDraw(); });
  b.setAttribute("aria-expanded", String(lnSec.open)); b.setAttribute("aria-controls", "lnSecFold"); return b;
}
function lnSecFold(nodes) { const d = el("div", "lns-fold"); d.id = "lnSecFold"; d.hidden = !lnSec.open; d.append(...nodes); return d; }
// Security as the last row: what is open, its actions, and each repo when it is unfolded.
function lnSecRow(s) {
  const li = el("li"), row = el("div", "lns-row"), txt = el("span", "ln-w-txt"), small = el("small", "num"), acts = el("div", "lns-acts"), label = [oct("shield-check", s.todo ? "ln-w-danger" : "ln-w-muted"), txt];
  txt.append(el("b", null, `${L("landing_security.title")} · ${s.title}`), small); small.append(el("span", null, s.sub));
  if (s.fold.length) { const more = el("span", "lns-more", L(s.total ? "landing_security.by_repo" : "landing_security.details")); more.append(oct("chevron-right", "lns-tw")); small.append(more); }
  const say = s.fold.length ? lnSecToggle("ln-w", label) : el("div", "ln-w"); if (!s.fold.length) say.append(...label);
  acts.append(...s.acts); row.append(say, acts); li.append(row, ...(s.fold.length ? [lnSecFold(s.fold)] : [])); return li;
}
// Nothing waits: one line, with security's actions folded.
function lnCalm(s) {
  const line = el("div", "ln-calm" + (s?.total || s?.failed ? " long" : "")), h = el("h2", null, L("landing.nothing_waits")); h.id = "lnWaitH"; line.append(oct("check"), h);
  if (!s) return [line];
  line.append(el("span", "ln-calm-txt", s.total || s.failed ? [s.title, s.sub].filter(Boolean).join(" · ") : s.sub ? L("landing_security.none") : s.title)); line.lastChild.title = line.lastChild.textContent;
  if (s.failed) line.append(...s.acts.filter((b) => b.dataset.k === "sec:retry"));
  const review = s.acts.find((b) => b.classList.contains("menu"));
  if (!review) return [line];
  const p = el("div", "lns-note"); p.append(el("span", null, L("landing_security.review_what")), review);
  line.append(lnSecToggle("ln-calm-more", [L("landing_security.title"), oct("chevron-right", "lns-tw")]));
  return [line, lnSecFold([p, ...s.fold])];
}
// The block. dataset.sig: all it shows, for lnDraw to know if it changed.
function lnWaiting() {
  const rows = lnWaitRows({ projects: state.projects, chats: state.chats, crews: state.crews, ready: (p) => signalItems(p).find((x) => x.kind === "ok") }), sec = lnSecurity();
  if (!state.projects.length && !rows.length) return null;
  const box = el("section", "ln-wait"), n = rows.length + (sec?.todo ? 1 : 0); box.setAttribute("aria-labelledby", "lnWaitH");
  if (!n) box.append(...lnCalm(sec));
  else {
    const h = el("h2", null, L("landing.waiting_title")), list = el("ul", "ln-wait-list"), many = rows.length > LN_WAIT_MAX; h.id = "lnWaitH"; h.append(el("span", "counter num", String(n)));
    list.append(...(many && !lnWaitAll ? rows.slice(0, LN_WAIT_MAX - 1) : rows).map(lnWaitRow));
    if (many) {
      const li = el("li"), b = pjButton("wmore", "ln-w-more", [lnWaitAll ? L("landing.see_less") : L("landing.see_more", { n: rows.length - LN_WAIT_MAX + 1 })], () => { lnWaitAll = !lnWaitAll; lnDraw(); });
      b.setAttribute("aria-expanded", String(lnWaitAll)); li.append(b); list.append(li);
    }
    if (sec) list.append(lnSecRow(sec));
    box.append(h, list);
  }
  box.querySelector("#lnWaitH").tabIndex = -1; // where the focus goes when what had it is no longer there
  box.dataset.sig = JSON.stringify([box.textContent, lnWaitAll, lnSec.open, sec?.sig, rows.map((x) => [x.kind, x.project, x.chat?.id, x.pr?.repo])]);
  return box;
}
