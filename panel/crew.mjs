// The team that runs a project by itself ("Equipo"): what to do next, whether there is room in the plan for it, and what
// each role's answer changes. Pure: no GitHub, no Claude and no clock of its own, so all of it can be tested (server/crew.mjs acts).
//
// crew = { project, on, reason, ...what the person answered (settingsOf), product, stories, sprints, runs, jobs, notes, needs, decisions, diary }
// A run goes from a Play to its end; pausing it and going on is the same run. Its report is made from here (crew-report.mjs).
// A story goes backlog → todo (in the sprint) → dev → checks (its PR's CI) → qa → merge → done; or blocked, or dropped.
// With `fast`, testing holds nobody: a story goes checks → merge → done, and what is in is tested meanwhile, by QA (`untested`)
// and with the project's whole test suite (`due`, server/crew-suite.mjs). What fails comes back as a new story (`bug`).
import { CHROME_LEVELS, chromeOf, toTry } from "./crew-chrome.mjs";
import { JIRA_ISSUE_RE } from "./jira.mjs";
import { checkSummary } from "./server/gh.mjs";
import { clip, short } from "./server/util.mjs";

export const MAX_TRIES = 4, MAX_FAILS = 3, MAX_SPRINT = 8, LOW_BACKLOG = 4;
const HOUR = 3_600_000, WEEK = 7 * 24 * HOUR;
const MAX_STORIES = 400, MAX_NEW = 20, MAX_DIARY = 200;
export const DEFAULTS = { merge: true, deploy: false, fast: true, chrome: "off", tests: "", devs: 2, weekMax: 80, fiveMax: 80, spread: true, until: "goal", sprintsMax: 1, team: { pm: true, em: true, qa: true }, jira: true, docs: true, space: "" };
const ROLE_OF = { define: "pm", next: "pm", plan: "em", release: "em", dev: "dev", fix: "dev", qa: "qa", test: "qa", web: "em" };
// Who does it: without product the EM takes its part, and without an EM the developers.
export const roleOf = (c, kind) => { let r = ROLE_OF[kind]; if (r === "pm" && !c.team.pm) r = "em"; if (r === "em" && !c.team.em) r = "dev"; return r; };
const ACTIVE = new Set(["dev", "checks", "qa", "merge"]);

export function settingsOf(body, was = DEFAULTS) {
  const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);
  const yes = (k, from = body, old = was) => (typeof from?.[k] === "boolean" ? from[k] : old[k]);
  return {
    context: typeof body.context === "string" ? clip(body.context, 8000) : was.context || "",
    until: ["goal", "sprints", "nonstop"].includes(body.until) ? body.until : was.until, sprintsMax: num(body.sprintsMax, 1, 20, was.sprintsMax),
    team: { pm: yes("pm", body.team, was.team), em: yes("em", body.team, was.team), qa: yes("qa", body.team, was.team) },
    jira: yes("jira"), docs: yes("docs"), space: /^\d{1,20}$/.test(body.space || "") ? body.space : body.space === "" ? "" : was.space,
    goal: typeof body.goal === "string" ? clip(body.goal, 8000) : was.goal || "", deployHow: typeof body.deployHow === "string" ? clip(body.deployHow, 2000) : was.deployHow || "",
    merge: typeof body.merge === "boolean" ? body.merge : was.merge, deploy: typeof body.deploy === "boolean" ? body.deploy : was.deploy,
    // A team from before this goes on as it was until the person says otherwise.
    fast: typeof body.fast === "boolean" ? body.fast : !!was.fast, tests: typeof body.tests === "string" ? clip(body.tests, 1000) : was.tests || "",
    chrome: CHROME_LEVELS.includes(body.chrome) ? body.chrome : chromeOf(was),
    devs: num(body.devs, 1, 4, was.devs), weekMax: num(body.weekMax, 10, 100, was.weekMax), fiveMax: num(body.fiveMax, 10, 100, was.fiveMax),
    spread: typeof body.spread === "boolean" ? body.spread : was.spread !== false, // a team from before this spreads it
  };
}
export const newCrew = (project, body) => ({ project, on: false, reason: "", ...settingsOf(body), product: "", stories: [], sprints: [], runs: [], decisions: [], pages: [], jobs: [], notes: [], needs: [], diary: [], n: 0, fails: 0, dry: 0 });

// ---- the plan's limits ----
// go: new work may start. stop: what is running has to be cut now. until: when there will be room again.
// The week is spread out: what may be used grows with it, with a sixth of it in hand, so Monday doesn't eat Friday's. Without `spread`, only the two maximums count.
export function budget(u, { weekMax, fiveMax, spread = true }, now) {
  if (!u?.available) return { go: false, stop: false, why: "unknown", until: 0 };
  const at = (w) => (w?.resetsAt ? new Date(w.resetsAt).getTime() || 0 : 0);
  const pct = (w) => (at(w) && at(w) <= now ? 0 : Number(w?.pct) || 0); // already reset: a new window starts from nothing
  const five = pct(u.fiveHour), week = pct(u.sevenDay), end = at(u.sevenDay);
  if (week >= weekMax) return { go: false, stop: week >= Math.min(98, weekMax + 3), why: "week", until: end };
  if (five >= fiveMax) return { go: false, stop: five >= Math.min(97, fiveMax + 8), why: "five", until: at(u.fiveHour) };
  if (spread && end > now) {
    const share = (t) => weekMax * Math.min(1, 1 - (end - t) / WEEK + 1 / 6);
    if (week >= share(now)) return { go: false, stop: false, why: "pace", until: Math.min(end, Math.ceil(end - (1 + 1 / 6 - (week + 1) / weekMax) * WEEK)) };
  }
  return { go: true, stop: false, why: "", until: 0 };
}

// ---- what to do next ----
export const sprintOf = (c) => c.sprints.findLast((s) => !s.ended) || null;
export const inSprint = (c, s) => (s ? c.stories.filter((x) => x.sprint === s.n) : []);
const story = (c, id) => c.stories.find((x) => x.id === id);
const depsDone = (c, s) => s.after.every((id) => { const d = story(c, id); return !d || d.state === "done" || d.state === "dropped"; });
// What a sprint can take: the backlog, less what waits (also through others) for a story that is blocked.
export function backlog(c) {
  const no = new Set(c.stories.filter((s) => s.state === "blocked").map((s) => s.id));
  for (let n = -1; n !== no.size;) { n = no.size; for (const s of c.stories) if (s.state === "backlog" && s.after.some((id) => no.has(id))) no.add(s.id); }
  return c.stories.filter((s) => s.state === "backlog" && !no.has(s.id));
}

// ---- testing what is already in ----
// The project's whole test suite: one command, or in a workspace a line per repo ("api: pnpm test").
export function suiteOf(c, repo = "") {
  const lines = String(c.tests || "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (!repo) return lines[0] || "";
  return lines.find((l) => l.startsWith(repo + ":"))?.slice(repo.length + 1).trim() || "";
}
// The EM may say which one it is when the person hasn't. The panel runs it, so only a script of the repo or a usual runner.
const RUNNER = /^(npm|pnpm|yarn|bun|make|just|cargo|go|pytest|tox|mvn|gradle|\.\/gradlew|\.\/mvnw|dotnet|flutter|composer|rake|mix)$/, SCRIPT = /^(\.\/)?(?!\.\.?\/)[\w.-]+(\/(?!\.\.?\/)[\w.-]+)*\.(sh|py|mjs|cjs|js|ts|rb)$/;
export function suiteSaid(text, repos = []) {
  return texts(String(text || "").split("\n"), 20, 300).filter((l) => {
    const name = repos.find((r) => l.startsWith(r + ":")), [cmd = ""] = (name ? l.slice(name.length + 1) : l).trim().split(/\s+/);
    return (!repos.length || name) && !/[|&;<>`$(){}\\]/.test(l) && (RUNNER.test(cmd) || SCRIPT.test(cmd));
  }).join("\n");
}
export const untested = (c) => c.stories.filter((s) => s.untested && s.state === "done");
// Everything that is in has been looked at. Whether it was right is another matter: that is a bug, one more story.
export const allTested = (c) => !c.fast || (!untested(c).length && !c.jobs.some((j) => j.kind === "test") && !Object.values(c.due || {}).some((ids) => ids.length));
const suiteOk = (c) => !c.fast || Object.values(c.suite || {}).every((r) => r.ok);
// What failed once merged goes before anything new, in the sprint that is open.
export function addBugs(c, list, { repos }) {
  const sprint = sprintOf(c), added = addStories(c, list, { repos, top: true });
  for (const s of added) Object.assign(s, { bug: true, after: [], ...(sprint && { state: "todo", sprint: sprint.n }) });
  return added;
}

// The jobs to start now: [{ kind, story }], or { end: true } (the sprint is over) or { empty: true } (nothing left to do).
// { pull }: a story of the backlog that comes into the open sprint, because there is a developer free.
export function next(c) {
  const has = (...kinds) => c.jobs.some((j) => kinds.includes(j.kind)), out = [];
  if (!c.product) return has("define") ? [] : [{ kind: "define" }];
  if (c.notes.length && !has("next", "define")) out.push({ kind: "next" });
  // One at a time, with all that has come in meanwhile: what goes together is tested together.
  if (c.fast && c.team.qa && untested(c).length && !has("test")) out.push({ kind: "test" });
  // What it asks the person for, first in their Chrome if they let it. It takes no developer's place.
  if (toTry(c).length && !has("web")) out.push({ kind: "web" });
  const asking = has("web") || out.some((x) => x.kind === "web"), sprint = sprintOf(c);
  if (!sprint) {
    if (out.some((x) => x.kind === "next") || has("next", "plan")) return out;
    const ready = backlog(c);
    if (c.team.pm && !c.looked && ready.length < LOW_BACKLOG) return [...out, { kind: "next" }];
    // Without an EM nobody plans: the next few, in product's order.
    if (!ready.length) return allTested(c) && !asking ? [...out, { empty: true }] : out;
    return [...out, c.team.em ? { kind: "plan" } : { take: ready.slice(0, 4).map((s) => s.id) }];
  }
  const mine = inSprint(c, sprint), busy = new Set(c.jobs.map((j) => j.story).filter(Boolean));
  let room = c.devs - busy.size;
  const start = (kind, s) => { if (room > 0) { out.push({ kind, story: s.id }); room--; } };
  // What is nearly done goes first: it frees what waits for it.
  for (const s of mine) if (s.state === "qa" && !c.fast && !busy.has(s.id)) start("qa", s);
  for (const s of mine) if (s.state === "dev" && !busy.has(s.id)) start(s.chat && s.fix ? "fix" : "dev", s);
  const ready = mine.filter((s) => s.state === "todo" && !busy.has(s.id) && depsDone(c, s));
  for (const s of ready) start("dev", s);
  const active = busy.size || mine.some((s) => ACTIVE.has(s.state));
  // The last stories of a sprint don't leave the other developers waiting.
  if (c.fast && active && room > 0) for (const s of backlog(c).filter((x) => depsDone(c, x)).slice(0, Math.max(0, Math.min(room, MAX_SPRINT - mine.length)))) out.push({ pull: s.id });
  if (!ready.length && !active) {
    const merged = mine.some((s) => s.state === "done"), last = c.until === "sprints" && c.sprints.filter((s) => s.run === runOf(c)?.n && s.ended).length + 1 >= c.sprintsMax;
    // Nothing reaches production, nor is a run over, with something still to be tested.
    if (((c.deploy || last) && !allTested(c)) || (last && asking)) return out;
    if (c.deploy && merged && !sprint.release && suiteOk(c)) { if (!has("release")) out.push({ kind: "release" }); }
    else out.push({ end: true });
  }
  return out;
}

// ---- a story's PR ----
// What its state on GitHub asks for: { to } (another state), { fix } (back to the developer), { merge }, { hold } (the person's turn) or null (wait).
export function prStep(s, v, { merge, base, now, qa = true, fast = false }) {
  if (v.state === "MERGED") return { to: "done" };
  if (s.state === "blocked") return null;
  if (v.state === "CLOSED") return { block: "closed" };
  if (v.isCrossRepository || v.baseRefName !== base) return { block: "base" };
  const ci = checkSummary(v.statusCheckRollup || []);
  if (v.mergeable === "CONFLICTING") return { fix: `La rama del PR tiene conflictos con ${base}. Trae ${base} al día (git fetch y merge), resuélvelos sin perder lo de nadie, pasa los tests y haz push.` };
  if (ci.fail) return { fix: `Fallan estos checks del PR: ${ci.failed.slice(0, 10).map((x) => short(x, 100)).join(", ")}. Mira su log (gh run view --log-failed), arregla la causa, no desactives ni borres tests, y haz push.` };
  if (now - (s.since || 0) > 3 * HOUR && ci.pending) return { block: "checks" };
  if (ci.pending || v.mergeable === "UNKNOWN") return null;
  if (!ci.total && now - (s.since || 0) < 90_000) return null; // its checks may not have started yet
  if (s.state === "checks") return { to: qa ? "qa" : "merge" };
  // Something new was pushed after QA said yes: it looks again. Bringing the base in, which the panel itself asks for, doesn't count.
  if (qa && v.headRefOid !== s.qaSha && !s.brought) return { to: "qa" };
  if (v.reviewDecision === "CHANGES_REQUESTED") return { block: "review" };
  if (s.brought && now - (s.since || 0) > 3 * HOUR) return { block: "policy" }; // left to GitHub, and it doesn't merge it
  if (merge && !qa && !fast && !ci.total) return { hold: "unchecked" }; // no QA and no checks: nobody has looked at it
  return merge ? { merge: true } : { hold: "yours" };
}

// ---- what each role answers: a ```json block at the end ----
export function readReply(text) {
  const blocks = [...String(text || "").matchAll(/```json\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  for (const b of blocks.reverse()) try { const r = JSON.parse(b); if (r && typeof r === "object" && !Array.isArray(r)) return r; } catch {}
  return null;
}
const texts = (v, n, len) => (Array.isArray(v) ? v : []).filter((x) => typeof x === "string" && x.trim()).slice(0, n).map((x) => clip(x, len));

export function say(c, role, text, now) {
  text = clip(text, 600);
  if (!text) return;
  c.diary.push({ t: now, role, text });
  if (c.diary.length > MAX_DIARY) c.diary.splice(0, c.diary.length - MAX_DIARY);
}
function addStories(c, list, { repos, top = false }) {
  const refs = new Map(), added = [];
  for (const x of (Array.isArray(list) ? list : []).slice(0, MAX_NEW)) {
    const title = short(x?.title, 120);
    if (!title || c.stories.length + added.length >= MAX_STORIES || c.stories.some((s) => s.state !== "dropped" && s.state !== "done" && s.title === title)) continue;
    const s = {
      id: `H${++c.n}`, title, detail: clip(x.detail, 4000), criteria: texts(x.criteria, 12, 400), repo: repos.includes(x.repo) ? x.repo : repos[0] || "", want: x.after, after: [],
      jira: JIRA_ISSUE_RE.test(String(x.jira || "")) ? String(x.jira) : "", state: "backlog", tries: 0
    };
    if (typeof x.ref === "string") refs.set(x.ref, s.id);
    added.push(s);
  }
  // Only on what was already there or comes before it: a circle would wait for itself forever.
  for (const [i, s] of added.entries()) {
    const known = new Set([...c.stories.map((o) => o.id), ...added.slice(0, i).map((o) => o.id)]);
    s.after = texts(s.want, 10, 40).map((r) => refs.get(r) || r).filter((id) => known.has(id));
    delete s.want;
  }
  if (top) c.stories.unshift(...added); else c.stories.push(...added);
  return added;
}
// `stuck`: the story this same answer leaves blocked, so what it asks for and the story are one thing waiting, not two (brief).
function addNeeds(c, list, stuck = "") {
  const fresh = texts(list, 6, 400).filter((t) => !c.needs.some((n) => n.text === t));
  for (const text of fresh) c.needs.push({ id: `N${++c.n}`, text, ...(stuck && { story: stuck }) });
  return fresh;
}
export function block(c, s, why, now) { s.state = "blocked"; s.note = clip(why, 600); s.since = now; delete s.fix; }
export function sendBack(c, s, why, now) {
  s.tries++;
  if (s.tries > MAX_TRIES) return block(c, s, why, now);
  Object.assign(s, { state: "dev", fix: why, since: now, brought: false, qaSha: "" });
}

// A job ended with this answer. Returns { needs } (new things only the person can do), or throws when the answer is no use.
export function apply(c, job, r, { repos, pr, now }) {
  const s = job.story && story(c, job.story), role = roleOf(c, job.kind);
  if (job.kind === "define" || job.kind === "next") {
    const product = clip(r.product, 12_000);
    if (job.kind === "define" && !product) throw new Error("no product");
    if (product) c.product = product;
    for (const id of texts(r.drop, 100, 20)) { const d = story(c, id); if (d && ["backlog", "blocked"].includes(d.state)) d.state = "dropped"; }
    addStories(c, r.stories, { repos });
    const order = texts(r.order, MAX_STORIES, 20), at = (x) => (order.includes(x.id) ? order.indexOf(x.id) : order.length);
    if (order.length) c.stories.sort((a, b) => at(a) - at(b));
    c.notes.splice(0, job.notes || 0);
    c.looked = true;
  } else if (job.kind === "plan") {
    const can = new Set(backlog(c).map((x) => x.id)), ids = [...new Set(texts(r.stories, MAX_SPRINT, 20))].filter((id) => can.has(id));
    if (!ids.length) throw new Error("no stories");
    const n = c.sprints.length + 1;
    c.sprints.push({ n, goal: short(r.goal, 300), started: now, run: runOf(c)?.n });
    ids.forEach((id) => Object.assign(story(c, id), { state: "todo", sprint: n, note: "" }));
    for (const id of ids) if (typeof r.notes?.[id] === "string") story(c, id).how = clip(r.notes[id], 2000);
    // One that waits for something left out of the sprint would never start: that comes in too.
    for (let i = 0; i < ids.length; i++) for (const d of story(c, ids[i]).after) if (story(c, d)?.state === "backlog") { Object.assign(story(c, d), { state: "todo", sprint: n }); ids.push(d); }
    c.looked = false;
    if (c.fast && !c.tests) c.tests = suiteSaid(r.tests, repos);
  } else if (job.kind === "test") {
    const said = new Map((Array.isArray(r.results) ? r.results : []).filter((x) => typeof x?.ok === "boolean").map((x) => [x.story, x])), bugs = Array.isArray(r.bugs) ? r.bugs : [];
    if (job.tests.some((id) => !said.has(id)) || ([...said.values()].some((x) => !x.ok) && !bugs.length)) throw new Error("no verdict");
    for (const id of job.tests) { const x = story(c, id); if (x) { x.untested = false; x.tested = clip(said.get(id).summary, 1500); x.passed = said.get(id).ok; } }
    addBugs(c, bugs, { repos });
  } else if (role === "dev") {
    if (pr) { if (s.pr?.url !== pr.url) pr.opened = now; s.pr = { ...s.pr, ...pr }; s.run = runOf(c)?.n; }
    if (r.summary) s.summary = clip(r.summary, 1500);
    delete s.fix;
    if (r.ok === false || !s.pr) block(c, s, short(r.summary, 600) || "sin PR", now);
    else Object.assign(s, { state: "checks", since: now });
  } else if (job.kind === "qa") {
    const issues = texts(r.issues, 12, 800);
    if (typeof r.ok !== "boolean" || (!r.ok && !issues.length)) throw new Error("no verdict");
    if (r.summary) s.tested = clip(r.summary, 1500);
    if (r.ok) Object.assign(s, { state: "merge", qaSha: job.sha, since: now, note: "" });
    else sendBack(c, s, "QA lo ha probado y no lo da por bueno:\n" + issues.map((x) => "- " + x).join("\n"), now);
  } else if (job.kind === "release") {
    if (typeof r.ok !== "boolean") throw new Error("no verdict");
    sprintOf(c).release = { ok: r.ok, url: /^https?:\/\/[^\s"'<>]+$/.test(r.url || "") ? short(r.url, 300) : "", summary: clip(r.summary, 1000), t: now };
    if (!r.ok) { addStories(c, r.fixes, { repos, top: true }); c.looked = false; }
  }
  if (job.kind === "web") return webDone(c, job, r, now);
  for (const d of (Array.isArray(r.decisions) ? r.decisions : []).slice(0, 5)) {
    const what = clip(d?.what, 400), why = clip(d?.why, 600);
    if (what && !c.decisions.some((x) => x.what === what)) c.decisions.push({ t: now, run: runOf(c)?.n, role, story: s?.id || "", what, why });
  }
  if (c.decisions.length > 300) c.decisions.splice(0, c.decisions.length - 300);
  say(c, role, r.say || r.summary, now);
  return { needs: addNeeds(c, r.needs, s?.state === "blocked" ? s.id : "") };
}
// What was tried in the person's Chrome: what is done is news for product; the rest waits for them, with why.
function webDone(c, job, r, now) {
  const said = new Map((Array.isArray(r.results) ? r.results : []).filter((x) => typeof x?.ok === "boolean").map((x) => [x.need, x])), left = [];
  if (job.needs.some((id) => !said.has(id))) throw new Error("no verdict");
  for (const n of c.needs.filter((x) => job.needs.includes(x.id))) {
    const x = said.get(n.id), text = clip(x.said, 600);
    if (!x.ok) { Object.assign(n, { tried: true, why: text }); left.push(n.text); continue; }
    c.needs = c.needs.filter((o) => o !== n);
    c.notes.push({ text: clip(`${n.text}\n→ ${text}`, 1200), t: now, by: "team" });
    say(c, roleOf(c, "web"), text || n.text, now);
  }
  return { needs: left };
}
export const runOf = (c) => c.runs.at(-1) || null;
// The little the start page shows of each project's team: how it is, how far its open sprint is (as crProgress counts it, in
// web/js/crew-board.js) and how many things wait for the person. It goes with every change, so no more than that.
export function brief(c) {
  const sprint = sprintOf(c), trying = c.on ? toTry(c).length : 0, mine = inSprint(c, sprint).filter((s) => s.state !== "dropped"), asked = new Set(c.needs.map((n) => n.story).filter(Boolean));
  return {
    state: !c.on ? (runOf(c)?.ended ? "ended" : "off") : c.wait ? (c.wait.why === "pc" ? "queued" : "waiting") : c.jobs.length ? "working" : "starting",
    sprint: sprint && { done: mine.filter((s) => s.state === "done").length, total: mine.length },
    pending: c.needs.length - trying + c.stories.filter((s) => (s.state === "blocked" && !asked.has(s.id)) || (s.state === "merge" && s.hold)).length,
  };
}
// The sprints this run was asked for are done.
export const runDone = (c) => c.until === "sprints" && c.sprints.filter((s) => s.run === runOf(c)?.n && s.ended).length >= c.sprintsMax;
export function endSprint(c, now) {
  const s = sprintOf(c), mine = inSprint(c, s);
  s.ended = now;
  s.done = mine.filter((x) => x.state === "done").length; s.total = mine.length;
  for (const x of mine) if (x.state === "todo") { x.state = "backlog"; delete x.sprint; } // it waited for one that got blocked
  c.dry = s.done ? 0 : c.dry + 1;
  c.looked = false;
  return s;
}

// ---- what a role must not run by itself ----
// A seat belt, not a wall: merging is the panel's, and only after QA and the checks.
const NO = [
  [/\bgh\s+pr\s+merge\b|\bgh\s+api\b[^|;&]*\/merge\b|mergePullRequest/, "Los merges los hace el panel, cuando QA y los checks dicen que sí. Deja el PR abierto y termina."],
  [/\bgit\b[^|;&]*\bpush\b[^|;&]*(\s--force(?!-with-lease)\b|\s-[a-zA-Z]*f\b|\s--mirror\b|\s--delete\b)/, "Nada de push forzado ni de borrar ramas remotas: corrige con un commit nuevo."],
  [/\bgh\s+repo\s+(delete|archive|edit|rename)\b/, "Los ajustes del repo son de la persona. Si hace falta, dilo en «needs»."],
];
// `suite`: the project's whole test suite, when it is the panel that runs it.
export function forbidden(command, base = "main", suite = "") {
  const text = String(command || ""), hit = NO.find(([re]) => re.test(text));
  if (hit) return hit[1];
  if (suite && runs(text, suite)) return "La batería entera la pasa el panel, de una en una y sobre lo que ya ha entrado: no la lances ni la esperes. Pasa solo los tests de lo que has tocado.";
  for (const [, args] of text.matchAll(/\bgit\b[^|;&\n]*?\bpush\b([^|;&\n]*)/g)) if (args.trim().split(/\s+/).some((a) => a.replace(/^\+/, "").split(":").at(-1).replace(/^refs\/heads\//, "") === base)) return `Nadie sube directamente a ${base}: todo va por PR.`;
  return "";
}
// Is `suite` one of the commands in this line, as it is? With something more (a file, a filter) it is only a part of it.
function runs(text, suite) {
  const plain = (s) => s.replace(/\d?>>?\s*(&\d|\S+)/g, " ").replace(/["'(){}]/g, " ").trim().split(/\s+/).map((w) => w.replace(/^\.\//, "")).join(" ");
  const bare = (s) => { for (let was; was !== s;) { was = s; s = s.replace(/^(\w+=\S*|env|time|nohup|setsid|exec|command|do|then|if|while|until|!|(ba|z)?sh|nice( -n ?-?\d+| -\d+)?|timeout( -\S+)* \S+)\s+/, ""); } return s; };
  return text.split(/[;|&\n]+(?!\d)/).some((s) => bare(plain(s)) === bare(plain(suite)));
}
