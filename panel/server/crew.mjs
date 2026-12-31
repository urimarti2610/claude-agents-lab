// The team that runs a project by itself: starts each role's task, reads how it ended, looks at the PRs, merges and stops
// when the plan's limits say so. What to do is decided in ../crew.mjs; this only does it. One look every few seconds.
import path from "node:path";
import { chromeOf, toTry } from "../crew-chrome.mjs";
import { AGAIN, RESUME, promptFor } from "../crew-prompts.mjs";
import { MAX_FAILS, apply, block, brief, budget, endSprint, inSprint, newCrew, next, prStep, readReply, roleOf, runDone, runOf, say, sendBack, settingsOf, sprintOf, suiteOf, untested } from "../crew.mjs";
import { report } from "../crew-report.mjs";
import { archiveTask } from "./archive-task.mjs";
import { mergeOrQueue, watchAutoMerge } from "./auto-merge.mjs";
import { chats, save } from "./chats.mjs";
import { DATA } from "./config.mjs";
import { closeSprint, links, makeTickets, merged, openSprint, openTickets, started, ticketStates, writeDocs } from "./crew-atlassian.mjs";
import { stopSuite, suiteDue, suiteLook, suiteRuns } from "./crew-suite.mjs";
import { broadcast } from "./events.mjs";
import { gh, ghCache, ghJSON } from "./gh.mjs";
import { git, gitRun } from "./git.mjs";
import { projectRepo } from "./github.mjs";
import { hooks } from "./hooks.mjs";
import { L, langName, uiLang } from "./i18n.mjs";
import { send } from "./messages.mjs";
import { createChat } from "./new-chat.mjs";
import { newTask } from "./new-task.mjs";
import { modelOf } from "./options.mjs";
import { projectTarget, projectsNow } from "./projects.mjs";
import { cutOff, letGo } from "./runtime.mjs";
import { stopTask } from "./stop-task.mjs";
import { pc } from "./team-pc.mjs";
import { planUsage } from "./usage-plan.mjs";
import { update } from "./update.mjs";
import { clip, readJSON, short, writeJSON } from "./util.mjs";

const FILE = path.join(DATA, "crews.json");
const crews = readJSON(FILE, {}); // project -> crew
const TOGETHER = 8; // stories QA tests in one go
const LOOK_PR = 45_000, LONG = 3 * 3_600_000, MAX_ERRORS = 4;
const REASON = { you_stopped: "crew.reason_you_stopped", fails: "crew.reason_fails", dry: "crew.reason_dry", blocked: "crew.reason_blocked", finished: "crew.reason_finished", sprints: "crew.reason_sprints" };
const KIND = { define: "crew.kind_define", next: "crew.kind_next", plan: "crew.kind_plan", release: "crew.kind_release", dev: "crew.kind_dev", fix: "crew.kind_fix", qa: "crew.kind_qa", test: "crew.kind_test", web: "crew.kind_web" };
const END = new Set(["fails", "dry", "blocked", "finished", "sprints"]);
const PR_WHY = { closed: "crew.pr_closed", base: "crew.pr_base", checks: "crew.pr_checks", review: "crew.pr_review", policy: "crew.pr_policy" };
// Apart, so a test can say what the plan has left.
export const plan = { usage: planUsage };

// ---- what the page gets ----
export function crewView(project) {
  const c = crews[project];
  if (!c) return null;
  const { jobs, notes, looked, n, dry, fails, decisions, pages, model, ...rest } = c;
  return { ...rest, decided: decisions.slice(-5).map(({ role, what, why }) => ({ role, what, why })), notes: notes.length, jobs: jobs.map((j) => ({ kind: j.kind, role: roleOf(c, j.kind), story: j.story || "", chat: j.chat, at: j.at, halted: !!j.halted })), stories: c.stories.map(({ fix, how, qaSha, sha, brought, since, summary, tested, known: k, mergeFails, looked: l, ...s }) => s) };
}
// Every team in short, for the start page.
export const crewBriefs = () => Object.fromEntries(Object.values(crews).map((c) => [c.project, brief(c)]));
const keep = () => writeJSON(FILE, crews);
// `alert`: something the person should know even if they are not looking.
function changed(c, alert = "") { keep(); broadcast({ type: "crew", project: c.project, crew: crewView(c.project), brief: brief(c), ...(alert && { alert: short(alert, 400) }) }); }

// ---- the person's buttons ----
async function reposOf(project) {
  const p = (await projectsNow()).find((x) => x.name === project);
  if (!p) throw new Error(L("common.unknown_project"));
  return p.workspace ? p.repos.filter((r) => !r.worktreeOf).map((r) => r.name) : [];
}
export async function play(project, body) {
  const names = await reposOf(project);
  // All of it goes through pull requests: without a repo on GitHub there is nothing to merge or deploy.
  for (const name of names.length ? names : [""]) if (!(await projectRepo(project, name))) throw new Error(L("crew.needs_github", { r: name || project }));
  const c = crews[project] || newCrew(project, body), now = Date.now();
  if (!settingsOf(body, c).goal) throw new Error(L("crew.needs_goal"));
  const more = c.product && typeof body.goal === "string" && body.goal.trim() && body.goal.trim() !== c.goal;
  set(c, body);
  // Asked for something else once the product is defined: product turns it into stories first.
  if (more) c.notes.push({ text: c.goal, t: now });
  // Going on after a pause is the same run; after its end, another.
  if (!runOf(c) || runOf(c).ended) c.runs.push({ n: c.runs.length + 1, started: now, cost: 0 });
  Object.assign(c, { on: true, reason: "", fails: 0, dry: 0, looked: false, model: modelOf(body) });
  crews[project] = c;
  // Stopped by hand before: with Play, that one goes on too.
  for (const j of c.jobs) { j.errors = 0; if (chats.get(j.chat)?.stoppedAt > j.at) j.halted = true; }
  used.t = 0; // what the plan has left now, not a while ago
  changed(c);
  crewSoon();
}
// Stopped by the person, or by itself (`reason`: why). What was running is cut, and goes on from there with the next play.
export async function pause(project, reason = "") {
  const c = crews[project];
  if (!c) throw new Error(L("common.unknown_project"));
  const by = !reason;
  Object.assign(c, { on: false, reason, wait: null });
  stopSuite(project);
  await halt(c, false);
  // Ended, not only paused: its summary is made, here and in Confluence.
  if (END.has(reason) && !runOf(c).ended) { Object.assign(runOf(c), { ended: Date.now(), reason }); keep(); await writeDocs(c, { end: true }); }
  changed(c, by ? "" : L("crew.stopped_itself", { p: project, x: L(REASON[reason]) }));
}
export async function crewReport(project, n) {
  const c = known(project), r = report(c, n || undefined);
  if (!r) return null;
  // Where each ticket is now, asked of Jira: the panel may not be the one that moves it.
  return { ...r, tickets: c.jira ? await ticketStates([...r.closed, ...r.blocked, ...r.pending].map((s) => s.jira)) : {}, where: links(project), docs: c.docs };
}
const known = (project) => { const c = crews[project]; if (!c) throw new Error(L("common.unknown_project")); return c; };
export function change(project, body) { const c = known(project); set(c, body); if (body.goal !== undefined && !c.goal) throw new Error(L("crew.needs_goal")); changed(c); }
// With another level in Chrome, what couldn't be done there is worth another try.
function set(c, body) { const was = chromeOf(c); Object.assign(c, settingsOf(body, c)); if (chromeOf(c) !== was) for (const n of c.needs) untry(n); }
const untry = (n) => { delete n.tried; delete n.why; };
export function needAgain(project, id) {
  const c = known(project), n = c.needs.find((x) => x.id === id);
  if (n) { untry(n); changed(c); crewSoon(); }
}
export function note(project, text) {
  const c = known(project);
  text = clip(text, 4000);
  if (!text) throw new Error(L("task.empty_message"));
  c.notes.push({ text, t: Date.now() });
  say(c, "you", text, Date.now());
  changed(c); crewSoon();
}
export function needDone(project, id) {
  const c = known(project), i = c.needs.findIndex((n) => n.id === id);
  if (i < 0) return;
  const [n] = c.needs.splice(i, 1);
  c.notes.push({ text: `Ya está hecho lo que pedíais: ${n.text}`, t: Date.now() });
  changed(c); crewSoon();
}
export function retry(project, id) {
  const c = known(project), s = c.stories.find((x) => x.id === id && x.state === "blocked");
  if (!s) return;
  const sprint = sprintOf(c), chat = chats.get(s.chat);
  // With its PR and its task still there it goes on; if not, it starts again from the backlog.
  if (s.pr && chat && !chat.archived) Object.assign(s, { state: "checks", since: Date.now(), tries: 0, note: "", ...(sprint && { sprint: sprint.n }) });
  else { for (const k of ["pr", "chat", "qaChat", "sprint", "sha", "qaSha"]) delete s[k]; Object.assign(s, { state: sprint ? "todo" : "backlog", tries: 0, note: "", ...(sprint && { sprint: sprint.n }) }); }
  changed(c); crewSoon();
}

// ---- its tasks ----
// Its part is done or cut: nobody asks it anything now, so its Claude closes too.
const free = (chat) => { alone(chat, false); if (chat) letGo(chat); };
const alone = (chat, on) => { if (chat?.crew && chat.crew.alone !== on) { chat.crew.alone = on; save(chat); } };
// Cuts what is running. `stay`: it goes on by itself once there is room in the plan again.
async function halt(c, stay) {
  for (const j of c.jobs) {
    if (j.halted) continue;
    const chat = chats.get(j.chat);
    if (!chat) continue;
    // What already ended is read as always, not cut.
    if (chat.status === "idle") { if (!stay) free(chat); continue; }
    j.halted = true;
    await stopTask(chat).catch(() => {});
    if (!stay) alone(chat, false);
    await cutOff(chat);
  }
}
function tell(j, chat, text) {
  alone(chat, true);
  Object.assign(j, { at: Date.now(), turns: chat.turns || 0, halted: false });
  send(chat, text);
}

const slug = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "");
async function branchFor(dir, s) {
  const base = `${s.jira || "equipo/" + s.id.toLowerCase()}-${slug(s.title)}`;
  for (let i = 1; ; i++) {
    const b = i === 1 ? base : `${base}-${i}`, used = await Promise.all(["refs/heads/", "refs/remotes/origin/"].map((r) => git(dir, "rev-parse", "--verify", "--quiet", r + b)));
    if (!used.some((r) => r.ok)) return b;
  }
}
async function start(c, { kind, story: id }) {
  const s = id && c.stories.find((x) => x.id === id), role = roleOf(c, kind), names = await reposOf(c.project), waits = kind === "test" ? untested(c) : [], repo = (s || waits[0])?.repo || "";
  const { target } = projectTarget(c.project, repo), root = !target; // a workspace seen whole: product and planning
  const r = root ? null : await projectRepo(c.project, repo), base = r?.defaultBranch || "main";
  const list = kind === "web" ? toTry(c) : waits.filter((x) => x.repo === repo).slice(0, TOGETHER); // of one repo: its copy is of that one
  if (kind === "web" && !list.length) return; // done or turned off meanwhile
  const text = promptFor(kind, { c, s, list, base, repos: names, jira: ["define", "next"].includes(kind) ? await openTickets(c) : null, lang: langName(uiLang) });
  const cost0 = (chat) => { job.cost0 = chat?.costUsd || 0; };
  const job = { kind, story: id || "", errors: 0, ...(["define", "next"].includes(kind) && { notes: c.notes.length }), ...(kind === "qa" && { sha: s.sha }), ...(kind === "test" && { tests: list.map((x) => x.id) }), ...(kind === "web" && { needs: list.map((x) => x.id) }) };
  const crew = { role, kind, story: id || "", alone: true, base };
  let chat = kind === "fix" ? chats.get(s.chat) : kind === "qa" ? chats.get(s.qaChat) : null;
  if (chat?.archived) chat = null;
  if (kind === "fix" && !chat) { block(c, s, L("crew.task_gone"), Date.now()); return changed(c); }
  if (kind === "qa" && !chat) {
    delete s.qaChat; // its first look: the whole prompt
    const dev = chats.get(s.chat);
    if (!dev || dev.archived) { block(c, s, L("crew.task_gone"), Date.now()); return changed(c); }
    chat = createChat({ name: c.project, path: dev.cwd }, short(`QA · ${s.title}`, 80), "auto", { cwd: dev.cwd, ...(dev.worktree && { worktree: dev.worktree }), ...c.model, crew });
    Object.assign(job, { chat: chat.id, cost0: 0 });
    c.jobs.push(job);
    tell(job, chat, promptFor("qa", { s, base, lang: langName(uiLang) }));
    s.qaChat = chat.id;
    return changed(c);
  }
  if (chat) { cost0(chat); job.chat = chat.id; c.jobs.push(job); tell(job, chat, text); return changed(c); }

  const title = s ? `${s.jira ? s.jira + " · " : ""}${s.title}` : `${role.toUpperCase()} · ${L(KIND[kind])}`;
  const body = { project: c.project, repo, title, text, mode: "auto", chrome: kind === "web", ...(c.model.modelPref && { model: c.model.modelPref }), ...(c.model.effort && { effort: c.model.effort }), ...(s?.jira && { jiraKey: s.jira }) };
  let status, made, from = "";
  if (!root) {
    // From what is on GitHub now, not from how this computer's folder was left.
    await gitRun(target.path, ["fetch", "--quiet", "origin", base]);
    from = `origin/${base}`;
    body.worktree = true;
    body.branch = s ? await branchFor(target.path, s) : `equipo/${role}`;
  }
  [status, made] = await newTask(body, { crew }, { base: from });
  // The last one's copy is still there (it left files in it): another beside it.
  if (status === 409 && !s && !root) [status, made] = await newTask({ ...body, branch: `equipo/${role}-${Date.now().toString(36)}` }, { crew }, { base: from });
  if (status !== 200) throw new Error(made.error);
  chat = chats.get(made.id);
  Object.assign(job, { chat: chat.id, at: Date.now(), turns: 0 });
  c.jobs.push(job);
  if (s) Object.assign(s, { state: "dev", chat: chat.id, note: "", since: Date.now() });
  if (s) await started(c, s);
  changed(c);
}

// What it cost, on this run's account.
function pay(c, j) { const chat = chats.get(j.chat), run = runOf(c), usd = (chat?.costUsd || 0) - (j.cost0 || 0); if (run && usd > 0) run.cost += usd; }
// A job that can't end: its story is blocked and the rest goes on; too many in a row and the team stops.
function failed(c, j, why) {
  const s = c.stories.find((x) => x.id === j.story), now = Date.now();
  c.jobs = c.jobs.filter((x) => x !== j);
  pay(c, j);
  c.fails++;
  if (s) block(c, s, why, now);
  for (const n of c.needs) if (j.needs?.includes(n.id)) Object.assign(n, { tried: true, why: clip(why, 600) });
  if (j.kind === "release" && sprintOf(c)) sprintOf(c).release = { ok: false, url: "", summary: clip(why, 600), t: now };
  say(c, roleOf(c, j.kind), L("crew.job_failed", { k: L(KIND[j.kind]), x: short(why, 300) }), now);
  free(chats.get(j.chat));
}
async function pullOf(c, j, reply) {
  const s = c.stories.find((x) => x.id === j.story), r = await projectRepo(c.project, s.repo);
  const mine = (chats.get(j.chat)?.delivery?.prs || []).filter((p) => p.repo === r.repo).at(-1);
  const said = String(reply.pr || "").match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/);
  const pr = mine || (said && said[1] === r.repo ? { repo: said[1], number: Number(said[2]), url: said[0] } : null);
  return pr && { repo: pr.repo, number: pr.number, url: pr.url };
}
// How each job is going. Returns those to wake up: cut by a restart, by the limits or by an error.
async function review(c) {
  const wake = [], now = Date.now();
  for (const j of [...c.jobs]) {
    const chat = chats.get(j.chat);
    if (!chat || chat.archived) { failed(c, j, L("crew.task_gone")); changed(c); continue; }
    if (chat.stoppedAt > j.at && !j.halted) { await pause(c.project, "you_stopped"); return []; }
    if (chat.status !== "idle") {
      if (now - j.at > LONG) { await stopTask(chat).catch(() => {}); failed(c, j, L("crew.took_too_long")); changed(c); }
      continue;
    }
    if (j.again) { wake.push([j, chat]); continue; } // asked for its answer again as soon as there is room
    const end = chat.log.findLast((e) => e.ts >= j.at && (e.t === "done" || e.t === "error"));
    if (j.halted || end?.t !== "done") {
      // At the plan's limit it is nobody's fault: it waits for the reset like the rest.
      if (!j.halted && end && !chat.planLimit?.full) j.errors++;
      if (j.errors > MAX_ERRORS) { failed(c, j, end?.text || ""); changed(c); }
      else { j.halted = true; wake.push([j, chat]); }
      continue;
    }
    const r = readReply(chat.lastReply);
    try {
      if (!r) throw new Error("no answer");
      const pr = ["dev", "fix"].includes(j.kind) ? await pullOf(c, j, r) : null;
      const { needs } = apply(c, j, r, { repos: await reposOf(c.project), pr, now });
      c.jobs = c.jobs.filter((x) => x !== j);
      pay(c, j);
      c.fails = 0;
      free(chat);
      // What it will try in Chrome first is not the person's yet.
      changed(c, needs.length && (j.kind === "web" || !toTry(c).length) ? L("crew.needs_you", { p: c.project, x: needs.join(" · ") }) : "");
      if (["define", "next", "release", "test"].includes(j.kind)) await makeTickets(c, keep);
      if (j.kind === "plan") await openSprint(c, sprintOf(c), inSprint(c, sprintOf(c)).map((s) => s.jira).filter(Boolean));
      if (j.kind === "define") await writeDocs(c);
      if (!j.story) await archiveTask(chat); // product and planning leave no conversation behind; a story's stay until it is in
    } catch (e) {
      if (j.asked) { failed(c, j, L("crew.no_answer")); changed(c); }
      else { j.asked = true; j.again = true; wake.push([j, chat]); console.log("Equipo:", c.project, j.kind, short(e.message, 200)); }
    }
  }
  return wake;
}

// ---- its PRs ----
async function finish(c, s) {
  Object.assign(s, { state: "done", note: "", hold: "", mergedAt: Date.now(), ...(c.fast && c.team.qa && !s.qaSha && { untested: true }) });
  suiteDue(c, s);
  keep();
  await merged(c, s);
  say(c, c.team.em ? "em" : "dev", L("crew.merged", { t: s.title, n: s.pr.number }), Date.now());
  for (const id of [s.qaChat, s.chat]) { const chat = chats.get(id); if (chat && !chat.archived && chat.status === "idle") await archiveTask(chat); }
  changed(c);
}
async function lookAtPrs(c) {
  for (const s of c.stories) {
    if (!s.pr || !["checks", "merge", "blocked", ...(c.fast ? ["qa"] : [])].includes(s.state) || Date.now() - (s.looked || 0) < LOOK_PR || c.jobs.some((j) => j.story === s.id)) continue;
    s.looked = Date.now();
    let r, v;
    try {
      r = await projectRepo(c.project, s.repo);
      v = await ghJSON(["pr", "view", String(s.pr.number), "-R", s.pr.repo, "--json", "state,isDraft,headRefOid,baseRefName,isCrossRepository,mergeable,reviewDecision,statusCheckRollup"]);
    } catch (e) { console.log("Equipo:", c.project, short(e.message, 200)); continue; } // no network: the next look
    s.sha = v.headRefOid;
    const step = prStep(s, v, { merge: c.merge, base: r.defaultBranch, now: Date.now(), qa: c.team.qa && !c.fast, fast: c.fast });
    if (!step) continue;
    if (step.to === "done") { await finish(c, s); continue; }
    if (step.to) Object.assign(s, { state: step.to, since: Date.now(), ...(step.to === "merge" && { looked: 0 }) });
    else if (step.fix) sendBack(c, s, step.fix, Date.now());
    else if (step.block) block(c, s, L(PR_WHY[step.block]), Date.now());
    else if (step.hold) { if (s.hold === step.hold) continue; s.hold = step.hold; changed(c, L(step.hold === "unchecked" ? "crew.unchecked" : "crew.ready_to_merge", { p: c.project, t: s.title })); continue; }
    else if (step.merge) {
      try {
        if (v.isDraft) await gh(["pr", "ready", String(s.pr.number), "-R", s.pr.repo]);
        const done = await mergeOrQueue(r, s.pr.number, { method: r.methods.includes("squash") ? "squash" : r.methods[0], deleteBranch: true });
        ghCache.clear();
        if (done.merged) {
          await finish(c, s); continue;
        }
        s.brought = true;
        if (done.auto) watchAutoMerge(c.project, s.repo, s.pr.repo, s.pr.number, ""); // its ticket is moved here (finish)
      } catch (e) {
        s.mergeFails = (s.mergeFails || 0) + 1;
        if (s.mergeFails >= 3) { s.mergeFails = 0; block(c, s, L("crew.merge_refused", { e: short(e.message, 300) }), Date.now()); }
      }
    }
    changed(c);
  }
}

// ---- room in the computer ----
// Every team shares the same few places (team-pc.mjs). While another one waits for a place, none takes more than its part.
const waiting = new Set(), lastStart = new Map();
const atWork = (c) => (c.on ? c.jobs.filter((j) => !j.halted).length : 0);
function place(c) {
  const on = Object.values(crews).filter((x) => x.on), all = on.reduce((n, x) => n + atWork(x), 0), { claudes } = pc.share();
  const others = on.some((x) => x !== c && waiting.has(x.project));
  if (all >= claudes || (others && atWork(c) >= Math.ceil(claudes / on.length)) || (all && pc.tight(suiteRuns()))) { waiting.add(c.project); return false; }
  lastStart.set(c.project, Date.now());
  return true;
}
// Said only when none of its jobs is going: with one at work, the team is working.
function sayPlace(c) {
  const why = c.on && waiting.has(c.project) && !atWork(c);
  if (why === (c.wait?.why === "pc")) return;
  c.wait = why ? { why: "pc", until: 0 } : null;
  changed(c);
}

// ---- one look ----
let used = { t: 0, data: null };
async function room(c, busy) {
  // Asking opens a Claude process when no task has one: often while working, seldom while waiting.
  if (Date.now() - used.t > (busy || (c.wait?.until && c.wait.until <= Date.now()) ? 55_000 : 5 * 60_000)) used = { t: Date.now(), data: await plan.usage().catch(() => null) };
  return budget(used.data, c, Date.now());
}
async function step(c) {
  const wake = await review(c);
  if (!c.on) return;
  await lookAtPrs(c);
  // What product took off the list: its conversations go too.
  for (const s of c.stories) if (s.state === "dropped" && (s.chat || s.qaChat)) {
    for (const id of [s.qaChat, s.chat]) { const chat = chats.get(id); if (chat && !chat.archived && chat.status === "idle") await archiveTask(chat); }
    delete s.chat; delete s.qaChat;
  }
  const b = await room(c, c.jobs.some((j) => !j.halted));
  const wait = !b.go ? { why: b.why, until: b.until } : c.wait?.why === "pc" ? c.wait : null;
  if (JSON.stringify(wait) !== JSON.stringify(c.wait || null)) { c.wait = wait; changed(c); }
  if (b.stop) return halt(c, true);
  // A new version of the panel waits for the tasks to end: nothing new until it has restarted.
  if (!b.go || update.pending || update.restarting) return;
  if (c.fails >= MAX_FAILS) return pause(c.project, "fails");
  waiting.delete(c.project);
  // Apart from everything: nobody waits for it.
  void suiteLook(c, async (bugs) => { if (bugs === null) say(c, "qa", L("crew.suite_cant"), Date.now()); else if (bugs.length) { say(c, "qa", L("crew.suite_failed"), Date.now()); await makeTickets(c, keep); } changed(c); crewSoon(); });
  for (const [j, chat] of wake) if (c.on && (j.again || place(c))) { const again = j.again; j.again = false; tell(j, chat, again ? AGAIN : RESUME); }
  for (const what of next(c)) {
    if (!c.on) return;
    if (what.take) { // nobody plans: the next stories, as they come
      apply(c, { kind: "plan" }, { goal: "", stories: what.take }, { repos: [], now: Date.now() });
      await openSprint(c, sprintOf(c), inSprint(c, sprintOf(c)).map((s) => s.jira).filter(Boolean));
      changed(c);
    } else if (what.pull) {
      Object.assign(c.stories.find((x) => x.id === what.pull), { state: "todo", sprint: sprintOf(c).n, note: "" });
      changed(c); crewSoon();
    } else if (what.end) {
      const s = endSprint(c, Date.now());
      say(c, "em", L("crew.sprint_over", { n: s.n, d: s.done, t: s.total }), Date.now());
      changed(c);
      await closeSprint(c, s);
      if (runDone(c)) return pause(c.project, "sprints");
      if (c.dry >= 2) return pause(c.project, "dry");
      await writeDocs(c);
      changed(c);
    } else if (what.empty) return pause(c.project, c.stories.some((s) => s.state === "blocked") ? "blocked" : "finished");
    else if (!place(c)) break;
    else try { await start(c, what); } catch (e) {
      const s = c.stories.find((x) => x.id === what.story);
      c.fails++;
      say(c, roleOf(c, what.kind), L("crew.job_failed", { k: L(KIND[what.kind]), x: short(e.message, 300) }), Date.now());
      if (s && c.fails >= MAX_FAILS) block(c, s, e.message, Date.now());
      changed(c);
      break;
    }
  }
  sayPlace(c);
}
hooks.crewSuite = (chat) => { const c = chat.crew && crews[chat.project]; return c?.fast ? suiteOf(c, c.stories.find((s) => s.id === chat.crew.story)?.repo || "") : ""; };
hooks.crewChrome = (chat) => chromeOf(chat.crew && crews[chat.project]);
let looking = null;
export function crewSweep() {
  return (looking ||= (async () => {
    // First the one with fewer at work, and then the one that has waited longer.
    for (const c of Object.values(crews).sort((a, b) => atWork(a) - atWork(b) || (lastStart.get(a.project) || 0) - (lastStart.get(b.project) || 0))) if (c.on) try { await step(c); } catch (e) { console.error("Equipo:", c.project, short(e.message, 300)); }
  })().finally(() => (looking = null)));
}
let soon;
const crewSoon = () => { clearTimeout(soon); soon = setTimeout(() => crewSweep(), 300); soon.unref(); };
export const crewRoom = async (project) => { const c = crews[project]; if (!used.data) used = { t: Date.now(), data: await plan.usage().catch(() => null) }; return { usage: used.data, ...(c && { budget: budget(used.data, c, Date.now()) }), where: links(project) }; };
