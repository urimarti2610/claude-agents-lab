// ---------- the project's team that works by itself: Play, what each role is doing, the sprint and its settings (Equipo) ----------
let crNow = { project: "", crew: null, read: false, error: "", where: {}, view: "", report: null }; // view: "" (the team), "ask" (the questions) or "report"
const crOpen = new Set(); // the folded parts you opened
const CR_WHY = { you_stopped: "crew.r_you_stopped", fails: "crew.r_fails", dry: "crew.r_dry", blocked: "crew.r_blocked", finished: "crew.r_finished", sprints: "crew.r_sprints" };
const CR_WAIT = { five: "crew.wait_five", week: "crew.wait_week", pace: "crew.wait_pace", unknown: "crew.wait_unknown", pc: "crew.wait_pc" };
const CR_KIND = { define: "crew.k_define", next: "crew.k_next", plan: "crew.k_plan", release: "crew.k_release", dev: "crew.k_dev", fix: "crew.k_fix", qa: "crew.k_qa", test: "crew.k_test", web: "crew.k_web" };
const CR_ROLE = { pm: "crew.pm", em: "crew.em", dev: "crew.dev", qa: "crew.qa", you: "crew.you" };
const CR_ROLE_ICON = { pm: "light-bulb", em: "project", dev: "code", qa: "checklist", you: "person" };
const CR_STATE = { todo: ["crew.s_todo", "circle"], dev: ["crew.s_dev", "sync"], checks: ["crew.s_checks", "clock"], qa: ["crew.s_qa", "checklist"], merge: ["crew.s_merge", "git-merge"], done: ["crew.s_done", "check-circle-fill"], blocked: ["crew.s_blocked", "alert"], backlog: ["crew.s_backlog", "circle"] };

const crRun = (c) => c?.runs.at(-1);
async function crRead(project) {
  crDraft(project);
  crNow = { project, crew: null, read: false, error: "", where: {}, view: "", report: null };
  try {
    const r = await api("/api/crew?project=" + encodeURIComponent(project)); if (crNow.project !== project) return;
    crNow.where = r.where || {}; if (!crNow.read) crNow.crew = r.crew;
    if (!crNow.view && !crNow.crew?.on && crRun(crNow.crew)?.ended) { crEnded.set(project, crRun(crNow.crew).n); crView("report"); } // it ended: what it did comes first
  } catch (e) { if (crNow.project !== project) return; crNow.error = e.message; }
  crNow.read = true; crPaint();
}
function crDraw() { if (crNow.project !== cm.project) void crRead(cm.project); crPaint(); }
function crChanged({ project, crew, brief, alert }) {
  crewAt.set(project, performance.now()); state.crews = { ...state.crews, [project]: brief }; if (!$("#cmLanding").hidden) lnDraw();
  const ended = !crew?.on && crRun(crew)?.ended, here = project === crNow.project, first = ended && crEnded.get(project) !== crRun(crew).n;
  if (first) { crEnded.set(project, crRun(crew).n); if (document.hasFocus()) inboxAdd({ kind: "info", cat: "ask", text: alert || L("crew.ended_open", { p: project }) }, false); else alertUser(alert || L("crew.ended_open", { p: project }), "", null, "ask"); showToast(L("crew.ended_open", { p: project }), Infinity, "success", { label: L("crew.see_report"), fn: () => { crNow.project = ""; goCamino({ project, tab: "equipo" }); } }, "crew:" + project); }
  else if (alert) alertUser(alert, "", null, "ask");
  if (!here) return;
  crNow.crew = crew; crNow.read = true;
  if (first && crNow.view !== "ask") crView("report"); else crPaint();
}
const crEnded = new Map(); // project -> the run whose end was already told
function crView(view) {
  crNow.view = view;
  if (view === "ask") crFill(crNow.crew);
  if (view === "report") { crNow.report = null; void crReadReport(crNow.project); }
  crPaint();
  if (view === "ask") readyToType($("#crGoal"));
}
async function crReadReport(project) {
  try { const { report } = await api("/api/crew/report?project=" + encodeURIComponent(project)); if (crNow.project === project) crNow.report = report; }
  catch (e) { if (crNow.project === project) { crNow.view = ""; toast(e.message, 6000, "error"); } }
  crPaint();
}
// The questions are yours to write: filled when they open, never by a live change.
function crFill(c) {
  const { jira, confluence, beside } = crNow.where, on = (id, v) => { $(id).checked = v; };
  $("#crGoal").value = c?.goal || ""; $("#crContext").value = c?.context || ""; $("#crHow").value = c?.deployHow || "";
  on("#crPm", c?.team.pm ?? true); on("#crEm", c?.team.em ?? true); on("#crQa", c?.team.qa ?? true);
  on("#crMerge", c?.merge ?? true); on("#crDeploy", c?.deploy ?? false); on("#crFast", c ? !!c.fast : true); $("#crTests").value = c?.tests || "";
  $(`#crForm [name="crUntil"][value="${c?.until || "goal"}"]`).checked = true; $("#crSprints").value = c?.sprintsMax ?? 1; $(`#crForm [name="crChrome"][value="${c?.chrome || "off"}"]`).checked = true;
  $("#crDevs").value = c?.devs ?? 2; $("#crWeek").value = c?.weekMax ?? 80; $("#crFive").value = c?.fiveMax ?? 80; on("#crSpread", c?.spread ?? true);
  on("#crJira", !!jira && (c?.jira ?? true)); $("#crJira").disabled = !jira; $("#crJiraHelp").textContent = jira ? L("crew.jira_help", { k: jira }) : L("crew.jira_none");
  on("#crDocs", !!confluence && (c?.docs ?? true)); $("#crDocs").disabled = !confluence; $("#crDocsHelp").textContent = L(confluence ? "crew.docs_help" : "crew.docs_none");
  crFit(); if (confluence && !beside) void crSpaces(c?.space || "");
}
function crFit() { $("#crHowBox").hidden = !$("#crDeploy").checked; $("#crTestsBox").hidden = !$("#crFast").checked; $("#crSpaceBox").hidden = !$("#crDocs").checked || crNow.where.beside; $("#crSprints").disabled = !$('#crForm [value="sprints"]').checked; }
async function crSpaces(now) {
  const box = $("#crSpace");
  if (!box.options.length) try { const { spaces } = await api("/api/crew/spaces"); box.replaceChildren(new Option(L("crew.space_pick"), ""), ...spaces.map((s) => new Option(s.name, s.id))); } catch (e) { $("#crDocsHelp").textContent = e.message; }
  box.value = now;
}
const crForm = () => ({ goal: $("#crGoal").value.trim(), context: $("#crContext").value.trim(), deployHow: $("#crHow").value.trim(), team: { pm: $("#crPm").checked, em: $("#crEm").checked, qa: $("#crQa").checked }, devs: $("#crDevs").value,
  until: $('#crForm [name="crUntil"]:checked').value, sprintsMax: $("#crSprints").value, merge: $("#crMerge").checked, deploy: $("#crDeploy").checked, fast: $("#crFast").checked, chrome: $('#crForm [name="crChrome"]:checked').value, tests: $("#crTests").value.trim(),
  ...(!$("#crJira").disabled && { jira: $("#crJira").checked }), ...(!$("#crDocs").disabled && { docs: $("#crDocs").checked, space: $("#crSpace").value || "" }), weekMax: $("#crWeek").value, fiveMax: $("#crFive").value, spread: $("#crSpread").checked });
const crAct = (what, body) => crActIn(crNow.project, what, body);
// The same for a team that may no longer be the one in the tab.
async function crActIn(project, what, body = {}) {
  try { const r = await api("/api/crew/" + what, { project, ...body }); if (crNow.project === project) { crNow.crew = r.crew; crPaint(); } return r.crew; }
  catch (e) { toast(e.message, 6000, "error"); return null; }
}
const crModel = () => { const { model, effort } = newModel(); return { ...(model && { model }), ...(effort && { effort }) }; };

// ---- drawing it ----
function crPaint() {
  const { crew: c, read, error, view, report } = crNow, team = !!c && !view, rep = !!c && view === "report";
  $("#crTeam").hidden = !team; $("#crForm").hidden = view !== "ask";
  $("#crSave").textContent = L(c?.on ? "crew.save" : "crew.start");
  pjDraw($("#crTop"), JSON.stringify([read, error, view, c && [c.on, c.reason, c.wait, c.jobs.length, crRun(c)], LANG]), () => (error ? [el("p", "cm-note bad", error)] : !read ? [el("p", "cm-none", L("common.loading"))] : view === "ask" ? [] : c ? [crHead(c, view)] : [crIntro()]));
  // Each block is drawn on its own, around the order box (#crTell), which is never drawn again: it would lose what you write.
  const part = (id, data, make, on = team) => pjDraw($(id), JSON.stringify([on && data, LANG]), () => (on ? make().filter(Boolean) : []));
  part("#crWho", c && [c.jobs, c.stories, c.on, c.team], () => [crWho(c)]);
  part("#crWait", c && [c.needs, c.chrome, c.on], () => [crNeeds(c)]);
  part("#crNow", c && [c.stories, c.sprints, c.jobs, c.fast, c.suite, c.testing, c.due], () => [crSprint(c), crBlocked(c)]);
  part("#crDiary", c && [c.diary, crOpen.has("diary"), new Date().toDateString()], () => [crDiary(c)]);
  part("#crFold", c && [c.stories, c.sprints, c.product, [...crOpen]], () => [crBacklog(c), crPast(c), crProduct(c)]);
  part("#crRep", [report, [...crOpen]], () => (report ? crReport(report) : [el("p", "cm-none", L("common.loading"))]), rep);
}
// Two columns with width for them, or one. The blocks are put in the order they are read, so Tab goes the same way, and it is they
// that move around the order box: taken out of the page, even for a moment, it would lose the focus or what is being recorded.
const CR_TWO = 1101;
function crPlace(two) {
  const box = $("#crTeam"), on = document.activeElement;
  if (box.classList.contains("two") === two) return;
  const [who, wait, now, diary, fold] = ["#crWho", "#crWait", "#crNow", "#crDiary", "#crFold"].map((id) => $(id)), tell = $("#crTell");
  box.classList.toggle("two", two);
  if (two) { box.prepend(who); $("#crMain").append(wait, now, fold); } else { tell.before(wait, who); tell.after(now, diary, fold); }
  if (on !== document.activeElement && box.contains(on)) on.focus({ preventScroll: true });
}
new ResizeObserver(([{ contentRect: { width } }]) => { if (width) crPlace(width >= CR_TWO); }).observe($("#pageCamino"));
const crButton = (k, icon, text, fn, cls = "") => pjButton(k, "btn " + cls, icon ? [oct(icon), text] : [text], fn);
function crHead(c, view) {
  const box = el("div", "cr-head"), text = el("div"), acts = el("div", "cr-headacts"), run = crRun(c), ended = !c.on && run?.ended, waiting = c.on && c.wait, st = !c.on ? "off" : waiting ? "waiting" : c.jobs.length ? "working" : "starting";
  const name = view === "report" ? L(ended ? "crew.rep_title" : "crew.rep_so_far") : { off: L("crew.st_off"), waiting: L(c.wait?.why === "pc" ? "crew.st_queued" : "crew.st_waiting"), working: L("crew.st_working"), starting: L("crew.st_starting") }[st];
  text.append(el("h2", null, name));
  const day = (t) => new Intl.DateTimeFormat(LANG, { weekday: "long", hour: "2-digit", minute: "2-digit" }).format(t);
  const why = waiting ? L(CR_WAIT[c.wait.why], { t: c.wait.why === "five" ? hhmm(c.wait.until) : day(c.wait.until) }) : !c.on && c.reason ? L(CR_WHY[c.reason]) : "";
  if (why) text.append(el("p", null, why));
  // The same key both ways, so the focus stays on it.
  acts.append(view === "report" ? crButton("cr-view", "", L("crew.see_team"), () => crView("")) : crButton("cr-edit", "", L("crew.edit"), () => crView("ask")));
  if (view !== "report" && run) acts.append(crButton("cr-view", "", L("crew.see_report"), () => crView("report")));
  // After its end the questions come again; after a pause it just goes on.
  const b = ended ? crButton("cr-play", "play", L("crew.new_run"), () => crView("ask"), "primary cr-play")
    : crButton("cr-play", c.on ? "pause" : "play", L(c.on ? "crew.pause" : "crew.play"), async () => { b.disabled = true; await crAct(c.on ? "pause" : "play", c.on ? {} : crModel()); b.disabled = false; }, "cr-play" + (c.on ? "" : " primary"));
  acts.append(b);
  box.append(oct(ended ? "check-circle-fill" : { off: "pause", waiting: "hourglass", working: "sync", starting: "sync" }[st], `cr-st ${ended ? "working" : st}` + (st === "working" ? " spin" : "")), text, acts);
  return box;
}
function crNeeds(c) {
  if (!c.needs.length) return null;
  const chrome = c.chrome && c.chrome !== "off", box = el("section", "cr-needs"), ul = el("ul"), h = el("h3"); h.append(oct("alert-fill"), document.createTextNode(L("crew.needs"))); box.setAttribute("aria-label", L("crew.needs"));
  for (const n of c.needs) {
    const li = el("li"), b = pjButton("n:" + n.id, "btn sm", [L("crew.need_done")], async () => { b.disabled = true; if (!(await crAct("need", { id: n.id }))) b.disabled = false; }), text = el("span", null, n.text), acts = el("div");
    if (chrome && !n.tried) text.append(el("small", null, L(c.on ? "crew.chrome_first" : "crew.chrome_on_play")));
    else if (n.why) text.append(el("small", null, L("crew.chrome_left", { x: n.why })));
    if (chrome && n.tried) { const again = pjButton("na:" + n.id, "btn sm", [L("crew.chrome_again")], async () => { again.disabled = true; if (!(await crAct("need", { id: n.id, again: true }))) again.disabled = false; }); acts.append(again); }
    acts.append(b); li.append(text, acts); ul.append(li);
  }
  box.append(h, ul);
  if (!chrome) box.append(pjButton("n-chrome", "linkbtn", [L("crew.chrome_offer")], () => { crView("ask"); const on = $('#crForm [name="crChrome"]:checked'); on.focus(); on.closest("fieldset").scrollIntoView({ block: "center" }); }));
  return box;
}
const crJob = (c, j) => L(CR_KIND[j.kind], { t: c.stories.find((s) => s.id === j.story)?.title || "" });
// Who does what: [{ role, jobs, more }], with the roles of the team, and one that was turned off while it still has a job. The jobs
// that run go first, then the ones left half done (`halted`, also all of them in a pause); `more` are the ones that don't fit.
const CR_JOBS = 4;
function crRoles(c) {
  const runs = (j) => c.on && !j.halted;
  return ["pm", "em", "dev", "qa"].map((role) => [role, c.jobs.filter((j) => j.role === role).sort((a, b) => runs(b) - runs(a))])
    .filter(([role, all]) => role === "dev" || c.team[role] || all.length)
    .map(([role, all]) => ({ role, jobs: all.slice(0, CR_JOBS).map((j) => ({ ...j, halted: !runs(j) })), more: Math.max(0, all.length - CR_JOBS) }));
}
function crWho(c) {
  const box = el("ul", "cr-roles"); box.setAttribute("aria-label", L("crew.who_does"));
  for (const { role, jobs, more } of crRoles(c)) {
    const li = el("li", "r-" + role), does = el("div"); does.append(el("h3", null, L(CR_ROLE[role])));
    if (!jobs.length) does.append(el("p", null, L("crew.idle")));
    for (const j of jobs) {
      const text = j.halted ? L("crew.half_done", { t: crJob(c, j) }) : crJob(c, j), b = pjButton("j:" + j.chat, "linkbtn", [el("span", null, text)], () => goPage("proyecto", { chat: j.chat }));
      b.title = `${text}\n${L("crew.open_task")}`; does.append(b);
    }
    if (more) does.append(el("p", null, L("crew.more_jobs", { n: more })));
    li.append(crFace(role), does); box.append(li);
  }
  return box;
}
// Its name (opens its task), its ticket and PR, and trying it again: the same on the board and in the lists.
function crName(s) {
  const chat = state.chats.find((x) => x.id === s.chat), name = chat ? pjButton("s:" + s.id, "linkbtn", [s.title], () => goPage("proyecto", { chat: chat.id })) : el("span", null, s.title);
  name.title = [s.detail, s.criteria.length && `${L("crew.criteria")}:\n${s.criteria.map((x) => "- " + x).join("\n")}`].filter(Boolean).join("\n\n");
  return name;
}
const crLinks = (s) => [s.jira && jiraTag(s.jira, "a"), s.pr && extLink(s.pr.url, "#" + s.pr.number, "num")].filter(Boolean);
function crRetry(s) { const b = pjButton("r:" + s.id, "btn sm", [L("crew.retry")], async () => { b.disabled = true; if (!(await crAct("retry", { story: s.id }))) b.disabled = false; }); return b; }
function crStory(s) {
  const li = el("li", "cr-story s-" + s.state), top = el("div"), yours = s.state === "merge" && s.hold, [label, icon] = CR_STATE[s.state];
  top.append(crName(s), ...crLinks(s));
  li.append(oct(icon), top, el("span", "cr-tag" + (yours ? " yours" : ""), L(yours ? "crew.s_yours" : label)));
  if (s.note && s.state === "blocked") li.append(el("p", null, s.note));
  if (s.state === "blocked") li.append(crRetry(s));
  return li;
}
const crList = (list) => { const ul = el("ul", "cr-list"); ul.append(...list.map(crStory)); return ul; };
function crRelease(r) { const p = el("p", "cr-release" + (r.ok ? "" : " bad")); p.append(oct(r.ok ? "check-circle-fill" : "alert"), el("span", null, `${L(r.ok ? "crew.deployed" : "crew.deploy_failed")}. ${r.summary}`)); if (r.url) p.append(extLink(r.url, r.url.replace(/^https?:\/\//, ""))); return p; }
function crBlocked(c) {
  const now = c.sprints.findLast((x) => !x.ended)?.n, list = c.stories.filter((s) => s.state === "blocked" && s.sprint !== now);
  if (!list.length) return null;
  const box = el("section", "cr-sprint"); box.setAttribute("aria-label", L("crew.blocked")); box.append(el("h3", null, L("crew.blocked")), crList(list)); return box;
}
function crFold(id, title, n, make) {
  const d = el("details", "pvbox"), sum = el("summary"), body = el("div", "pvbody"); sum.dataset.k = "f:" + id; d.open = crOpen.has(id);
  sum.append(oct("chevron-down"), document.createTextNode(title)); if (n) sum.append(el("span", "counter num", String(n)));
  if (d.open) body.append(...make());
  d.ontoggle = () => { if (d.open === crOpen.has(id)) return; if (d.open) { crOpen.add(id); if (!body.firstChild) body.append(...make()); } else crOpen.delete(id); };
  d.append(sum, body); return d;
}
function crBacklog(c) { const list = c.stories.filter((s) => s.state === "backlog"); return list.length ? crFold("backlog", L("crew.backlog"), list.length, () => [crList(list)]) : null; }
function crPast(c) {
  const list = c.sprints.filter((s) => s.ended).reverse();
  return list.length ? crFold("past", L("crew.past"), list.length, () => list.map((s) => { const d = el("div", "cr-past"), h = el("h4", null, L("crew.sprint_n", { n: s.n })); h.append(el("span", "muted num", L("crew.done_of", { d: s.done, t: s.total }))); d.append(h, el("p", null, s.goal)); if (s.release) d.append(crRelease(s.release)); return d; })) : null;
}
function crProduct(c) { return c.product ? crFold("product", L("crew.product"), 0, () => [renderMarkdown(c.product)]) : null; }

$("#crForm").onsubmit = async (e) => {
  e.preventDefault();
  const on = crNow.crew?.on, form = crForm(), b = $("#crSave");
  if (!form.goal) { toast(L("crew.goal"), 3000, "info"); return $("#crGoal").focus(); }
  if (form.docs && !crNow.where.beside && !form.space) { toast(L("crew.space_pick"), 3000, "info"); return $("#crSpace").focus(); }
  b.disabled = true;
  const c = await crAct(on ? "save" : "play", { ...form, ...(!on && crModel()) });
  b.disabled = false;
  if (!c) return;
  if (on) toast(L("crew.saved"), 2500, "success");
  crView("");
};
$("#crForm").onchange = crFit;
$("#crCancel").onclick = () => crView("");
