// ---------- the project's team that works by itself: Play, what each role is doing, the sprint and its settings (Equipo) ----------
let crNow = { project: "", crew: null, read: false, error: "", where: {}, view: "", report: null }; // view: "" (the team), "ask" (the questions) or "report"
const crOpen = new Set(); // the folded parts you opened
const CR_WHY = { you_stopped: "crew.r_you_stopped", fails: "crew.r_fails", dry: "crew.r_dry", blocked: "crew.r_blocked", finished: "crew.r_finished", sprints: "crew.r_sprints" };
const CR_WAIT = { five: "crew.wait_five", week: "crew.wait_week", pace: "crew.wait_pace", unknown: "crew.wait_unknown" };
const CR_KIND = { define: "crew.k_define", next: "crew.k_next", plan: "crew.k_plan", release: "crew.k_release", dev: "crew.k_dev", fix: "crew.k_fix", qa: "crew.k_qa" };
const CR_ROLE = { pm: "crew.pm", em: "crew.em", dev: "crew.dev", qa: "crew.qa", you: "crew.you" };
const CR_ROLE_ICON = { pm: "light-bulb", em: "project", dev: "code", qa: "checklist", you: "person" };
const CR_STATE = { todo: ["crew.s_todo", "circle"], dev: ["crew.s_dev", "sync"], checks: ["crew.s_checks", "clock"], qa: ["crew.s_qa", "checklist"], merge: ["crew.s_merge", "git-merge"], done: ["crew.s_done", "check-circle-fill"], blocked: ["crew.s_blocked", "alert"], backlog: ["crew.s_backlog", "circle"] };

const crRun = (c) => c?.runs.at(-1);
// What you were writing to a team stays with its project.
const crWhere = (project) => "crew:" + project;
let crWriting = "";
function crDraft(project) {
  if (project === crWriting) return;
  const t = $("#crText"), text = t.value.trim(), key = draftKey(crWhere(project));
  if (crWriting && text) localStorage.setItem(draftKey(crWhere(crWriting)), text);
  crWriting = project; t.value = localStorage.getItem(key) || ""; localStorage.removeItem(key);
}
async function crRead(project) {
  crDraft(project);
  crNow = { project, crew: null, read: false, error: "", where: {}, view: "", report: null };
  try {
    const r = await api("/api/crew?project=" + encodeURIComponent(project)); if (crNow.project !== project) return;
    crNow.where = r.where || {}; if (!crNow.read) crNow.crew = r.crew;
    if (!crNow.crew?.on && crRun(crNow.crew)?.ended) { crEnded.set(project, crRun(crNow.crew).n); crView("report"); } // it ended: what it did comes first
  } catch (e) { if (crNow.project !== project) return; crNow.error = e.message; }
  crNow.read = true; crPaint();
}
function crDraw() { if (crNow.project !== cm.project) void crRead(cm.project); crPaint(); }
function crChanged({ project, crew, alert }) {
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
  on("#crMerge", c?.merge ?? true); on("#crDeploy", c?.deploy ?? false);
  $(`#crForm [name="crUntil"][value="${c?.until || "goal"}"]`).checked = true; $("#crSprints").value = c?.sprintsMax ?? 1;
  $("#crDevs").value = c?.devs ?? 2; $("#crWeek").value = c?.weekMax ?? 80; $("#crFive").value = c?.fiveMax ?? 80;
  on("#crJira", !!jira && (c?.jira ?? true)); $("#crJira").disabled = !jira; $("#crJiraHelp").textContent = jira ? L("crew.jira_help", { k: jira }) : L("crew.jira_none");
  on("#crDocs", !!confluence && (c?.docs ?? true)); $("#crDocs").disabled = !confluence; $("#crDocsHelp").textContent = L(confluence ? "crew.docs_help" : "crew.docs_none");
  crFit(); if (confluence && !beside) void crSpaces(c?.space || "");
}
function crFit() { $("#crHowBox").hidden = !$("#crDeploy").checked; $("#crSpaceBox").hidden = !$("#crDocs").checked || crNow.where.beside; $("#crSprints").disabled = !$('#crForm [value="sprints"]').checked; }
async function crSpaces(now) {
  const box = $("#crSpace");
  if (!box.options.length) try { const { spaces } = await api("/api/crew/spaces"); box.replaceChildren(new Option(L("crew.space_pick"), ""), ...spaces.map((s) => new Option(s.name, s.id))); } catch (e) { $("#crDocsHelp").textContent = e.message; }
  box.value = now;
}
const crForm = () => ({ goal: $("#crGoal").value.trim(), context: $("#crContext").value.trim(), deployHow: $("#crHow").value.trim(), team: { pm: $("#crPm").checked, em: $("#crEm").checked, qa: $("#crQa").checked }, devs: $("#crDevs").value,
  until: $('#crForm [name="crUntil"]:checked').value, sprintsMax: $("#crSprints").value, merge: $("#crMerge").checked, deploy: $("#crDeploy").checked,
  ...(!$("#crJira").disabled && { jira: $("#crJira").checked }), ...(!$("#crDocs").disabled && { docs: $("#crDocs").checked, space: $("#crSpace").value || "" }), weekMax: $("#crWeek").value, fiveMax: $("#crFive").value });
async function crAct(what, body = {}) {
  const project = crNow.project;
  try { const r = await api("/api/crew/" + what, { project, ...body }); if (crNow.project === project) { crNow.crew = r.crew; crPaint(); } return r.crew; }
  catch (e) { toast(e.message, 6000, "error"); return null; }
}
const crModel = () => { const { model, effort } = newModel(); return { ...(model && { model }), ...(effort && { effort }) }; };

// ---- drawing it ----
function crPaint() {
  const { crew: c, read, error, view, report } = crNow, team = !!c && !view;
  $("#crTell").hidden = !team; $("#crForm").hidden = view !== "ask";
  $("#crSave").textContent = L(c?.on ? "crew.save" : "crew.start");
  pjDraw($("#crTop"), JSON.stringify([read, error, view, c && [c.on, c.reason, c.wait, c.jobs.length, crRun(c)], LANG]), () => (error ? [el("p", "cm-note bad", error)] : !read ? [el("p", "cm-none", L("common.loading"))] : view === "ask" ? [] : c ? [crHead(c, view)] : [crIntro()]));
  pjDraw($("#crNow"), JSON.stringify([view, view === "report" ? report : c && [c.needs, c.jobs, c.stories, c.sprints], [...crOpen]]), () => (view === "report" ? (report ? crReport(report) : [el("p", "cm-none", L("common.loading"))]) : team ? [crNeeds(c), crRoles(c), crSprint(c), crBlocked(c)].filter(Boolean) : []));
  pjDraw($("#crMore"), JSON.stringify([view, c && [c.stories, c.sprints, c.product, c.diary], [...crOpen]]), () => (team ? [crBacklog(c), crPast(c), crProduct(c), crDiary(c)].filter(Boolean) : []));
}
const crButton = (k, icon, text, fn, cls = "") => pjButton(k, "btn " + cls, icon ? [oct(icon), text] : [text], fn);
function crIntro() { const d = el("div", "cr-intro"); d.append(el("h2", null, L("crew.intro_title")), el("p", null, L("crew.intro")), crButton("cr-play", "play", L("crew.play"), () => crView("ask"), "primary cr-play")); return d; }
function crHead(c, view) {
  const box = el("div", "cr-head"), text = el("div"), acts = el("div", "cr-headacts"), run = crRun(c), ended = !c.on && run?.ended, waiting = c.on && c.wait, st = !c.on ? "off" : waiting ? "waiting" : c.jobs.length ? "working" : "starting";
  const name = view === "report" ? L(ended ? "crew.rep_title" : "crew.rep_so_far") : { off: L("crew.st_off"), waiting: L("crew.st_waiting"), working: L("crew.st_working"), starting: L("crew.st_starting") }[st];
  text.append(el("h2", null, name));
  const day = (t) => new Intl.DateTimeFormat(LANG, { weekday: "long", hour: "2-digit", minute: "2-digit" }).format(t);
  const why = waiting ? L(CR_WAIT[c.wait.why], { t: c.wait.why === "five" ? hhmm(c.wait.until) : day(c.wait.until) }) : !c.on && c.reason ? L(CR_WHY[c.reason]) : "";
  if (why) text.append(el("p", null, why));
  acts.append(view === "report" ? crButton("cr-team", "", L("crew.see_team"), () => crView("")) : crButton("cr-edit", "", L("crew.edit"), () => crView("ask")));
  if (view !== "report" && run) acts.append(crButton("cr-report", "", L("crew.see_report"), () => crView("report")));
  // After its end the questions come again; after a pause it just goes on.
  const b = ended ? crButton("cr-play", "play", L("crew.new_run"), () => crView("ask"), "primary cr-play")
    : crButton("cr-play", c.on ? "pause" : "play", L(c.on ? "crew.pause" : "crew.play"), async () => { b.disabled = true; await crAct(c.on ? "pause" : "play", c.on ? {} : crModel()); b.disabled = false; }, "cr-play" + (c.on ? "" : " primary"));
  acts.append(b);
  box.append(oct(ended ? "check-circle-fill" : { off: "pause", waiting: "hourglass", working: "sync", starting: "sync" }[st], `cr-st ${ended ? "working" : st}` + (st === "working" ? " spin" : "")), text, acts);
  return box;
}
function crNeeds(c) {
  if (!c.needs.length) return null;
  const box = el("section", "cr-needs"), ul = el("ul"), h = el("h3"); h.append(oct("alert-fill"), document.createTextNode(L("crew.needs")));
  for (const n of c.needs) { const li = el("li"), b = pjButton("n:" + n.id, "btn sm", [L("crew.need_done")], async () => { b.disabled = true; if (!(await crAct("need", { id: n.id }))) b.disabled = false; }); li.append(el("span", null, n.text), b); ul.append(li); }
  box.append(h, ul); return box;
}
function crRoles(c) {
  const box = el("ul", "cr-roles"), title = (id) => c.stories.find((s) => s.id === id)?.title || "";
  for (const role of ["pm", "em", "dev", "qa"]) {
    const li = el("li"), jobs = c.jobs.filter((j) => j.role === role), h = el("h3"); h.append(oct(CR_ROLE_ICON[role]), document.createTextNode(L(CR_ROLE[role]))); li.append(h);
    if (!jobs.length) li.append(el("p", "muted", L("crew.idle")));
    for (const j of jobs) { const b = pjButton("j:" + j.chat, "linkbtn", [L(CR_KIND[j.kind], { t: title(j.story) })], () => goPage("proyecto", { chat: j.chat })); b.title = L("crew.open_task"); li.append(b); }
    li.classList.toggle("busy", c.on && jobs.some((j) => !j.halted)); box.append(li);
  }
  return box;
}
function crStory(s) {
  const li = el("li", "cr-story s-" + s.state), top = el("div"), yours = s.state === "merge" && s.hold, [label, icon] = CR_STATE[s.state], chat = state.chats.find((x) => x.id === s.chat);
  const name = chat ? pjButton("s:" + s.id, "linkbtn", [s.title], () => goPage("proyecto", { chat: chat.id })) : el("span", null, s.title);
  name.title = [s.detail, s.criteria.length && `${L("crew.criteria")}:\n${s.criteria.map((x) => "- " + x).join("\n")}`].filter(Boolean).join("\n\n");
  top.append(name);
  if (s.jira) top.append(jiraTag(s.jira, "a"));
  if (s.pr) top.append(extLink(s.pr.url, "#" + s.pr.number, "num"));
  li.append(oct(icon), top, el("span", "cr-tag" + (yours ? " yours" : ""), L(yours ? "crew.s_yours" : label)));
  if (s.note && s.state === "blocked") li.append(el("p", null, s.note));
  if (s.state === "blocked") { const b = pjButton("r:" + s.id, "btn sm", [L("crew.retry")], async () => { b.disabled = true; if (!(await crAct("retry", { story: s.id }))) b.disabled = false; }); li.append(b); }
  return li;
}
const crList = (list) => { const ul = el("ul", "cr-list"); ul.append(...list.map(crStory)); return ul; };
function crRelease(r) { const p = el("p", "cr-release" + (r.ok ? "" : " bad")); p.append(oct(r.ok ? "check-circle-fill" : "alert"), el("span", null, `${L(r.ok ? "crew.deployed" : "crew.deploy_failed")}. ${r.summary}`)); if (r.url) p.append(extLink(r.url, r.url.replace(/^https?:\/\//, ""))); return p; }
function crSprint(c) {
  const s = c.sprints.findLast((x) => !x.ended), box = el("section", "cr-sprint");
  if (!s) { if (!c.sprints.length) box.append(el("h3", null, L("crew.no_sprint"))); return c.sprints.length ? null : box; }
  const mine = c.stories.filter((x) => x.sprint === s.n && x.state !== "dropped"), h = el("h3", null, L("crew.sprint_n", { n: s.n }));
  h.append(el("span", "muted num", L("crew.done_of", { d: mine.filter((x) => x.state === "done").length, t: mine.length })));
  box.append(h); if (s.goal) box.append(el("p", null, s.goal));
  box.append(crList(mine)); return box;
}
function crBlocked(c) {
  const now = c.sprints.findLast((x) => !x.ended)?.n, list = c.stories.filter((s) => s.state === "blocked" && s.sprint !== now);
  if (!list.length) return null;
  const box = el("section", "cr-sprint"); box.append(el("h3", null, L("crew.blocked")), crList(list)); return box;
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
function crDiary(c) {
  const box = el("section", "cr-diary"), ul = el("ul"); box.append(el("h3", null, L("crew.diary")));
  if (!c.diary.length) box.append(el("p", "muted", L("crew.diary_empty")));
  for (const d of c.diary.slice(-60).reverse()) { const li = el("li"); li.append(oct(CR_ROLE_ICON[d.role]), el("b", null, L(CR_ROLE[d.role])), el("span", null, d.text), timeEl(d.t, FMT_DAY.format(d.t) + " " + hhmm(d.t))); ul.append(li); }
  box.append(ul); return box;
}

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
$("#crTell").onsubmit = async (e) => { e.preventDefault(); const t = $("#crText"), text = t.value.trim(); if (!text) return t.focus(); if (await crAct("note", { text })) { t.value = ""; toast(L("crew.told"), 3000, "success"); } };
