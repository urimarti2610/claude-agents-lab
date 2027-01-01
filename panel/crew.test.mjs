// The team that runs a project by itself: what it does next, when it stops for the plan's limits, and what each answer changes.
import "./server/testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { addBugs, allTested, apply, backlog, budget, endSprint, forbidden, newCrew, next, prStep, readReply, roleOf, runDone, settingsOf, sprintOf, suiteOf, suiteSaid, untested } = await import("./crew.mjs");
const { markdownPage, report } = await import("./crew-report.mjs");
const NOW = Date.parse("2026-12-29T12:00:00Z"), H = 3_600_000, DAY = 24 * H;
const usage = (five, week, { fiveIn = 2 * H, weekIn = DAY } = {}) => ({ available: true, fiveHour: { pct: five, resetsAt: new Date(NOW + fiveIn).toISOString() }, sevenDay: { pct: week, resetsAt: new Date(NOW + weekIn).toISOString() } });
const MAX = { weekMax: 80, fiveMax: 80 };
const kinds = (c) => next(c).map((x) => (x.story ? `${x.kind}:${x.story}` : x.kind || Object.keys(x)[0]));
const ctx = { repos: [], now: NOW };
function crew(more) {
  const c = newCrew("web", { goal: "g", deploy: true, fast: false, ...more }); c.runs.push({ n: 1, started: NOW, cost: 0 });
  apply(c, { kind: "define" }, { product: "P", stories: [{ ref: "a", title: "A" }, { ref: "b", title: "B", after: ["a"] }, { title: "C" }, { title: "D" }] }, ctx);
  return c;
}
const planned = (ids, more) => { const c = crew(more); apply(c, { kind: "plan" }, { goal: "s", stories: ids }, ctx); return c; };

test("limits: under them it works; at one, nothing new; well past it, what runs is cut", () => {
  assert.equal(budget(usage(10, 10), MAX, NOW).go, true);
  assert.deepEqual(budget(usage(80, 10), MAX, NOW), { go: false, stop: false, why: "five", until: NOW + 2 * H });
  assert.equal(budget(usage(89, 10), MAX, NOW).stop, true);
  assert.deepEqual(budget(usage(10, 80), MAX, NOW), { go: false, stop: false, why: "week", until: NOW + DAY });
  assert.equal(budget(usage(10, 84), MAX, NOW).stop, true);
  assert.equal(budget(usage(100, 10, { fiveIn: -H }), MAX, NOW).go, true, "that window is over");
});

test("the week is spread out: ahead of the pace it waits, and until exactly when there is room again", () => {
  const early = usage(5, 40, { weekIn: 6 * DAY }), b = budget(early, MAX, NOW);
  assert.deepEqual([b.go, b.stop, b.why], [false, false, "pace"]);
  assert.ok(b.until > NOW && b.until < NOW + 6 * DAY);
  assert.equal(budget(early, MAX, b.until).go, true);
  assert.equal(budget(usage(5, 5, { weekIn: 7 * DAY }), MAX, NOW).go, true, "the first day it can start");
});

test("without spreading the week, only the maximums stop it", () => {
  const free = { ...MAX, spread: false };
  assert.equal(budget(usage(5, 40, { weekIn: 6 * DAY }), free, NOW).go, true);
  assert.equal(budget(usage(5, 80, { weekIn: 6 * DAY }), free, NOW).why, "week");
  assert.equal(budget(usage(80, 40, { weekIn: 6 * DAY }), free, NOW).why, "five");
  const { spread, ...before } = settingsOf({});
  assert.deepEqual([spread, settingsOf({}, before).spread], [true, true], "also for a team from before this");
  const off = settingsOf({ spread: false });
  assert.deepEqual([off.spread, settingsOf({}, off).spread, settingsOf({ spread: true }, off).spread], [false, false, true]);
});

test("limits that can't be read: nothing starts", () => {
  for (const u of [null, { available: false }]) assert.deepEqual([budget(u, MAX, NOW).go, budget(u, MAX, NOW).why], [false, "unknown"]);
});

test("define, plan, develop, test, deploy, and round again", () => {
  assert.deepEqual(kinds(newCrew("web", { goal: "g" })), ["define"]);
  const c = crew();
  assert.deepEqual(kinds(c), ["plan"]);
  apply(c, { kind: "plan" }, { goal: "s", stories: ["H1", "H2"] }, ctx);
  assert.deepEqual(kinds(c), ["dev:H1"], "H2 waits for H1");
  const [a, b] = c.stories;
  apply(c, { kind: "dev", story: "H1" }, { ok: true }, { ...ctx, pr: { repo: "o/r", number: 1, url: "u" } });
  assert.equal(a.state, "checks"); assert.deepEqual(kinds(c), []);
  a.state = "qa";
  assert.deepEqual(kinds(c), ["qa:H1"]);
  apply(c, { kind: "qa", story: "H1", sha: "x" }, { ok: true }, ctx);
  assert.equal(a.state, "merge");
  a.state = "done";
  assert.deepEqual(kinds(c), ["dev:H2"]);
  b.state = "done";
  assert.deepEqual(kinds(c), ["release"]);
  apply(c, { kind: "release" }, { ok: false, summary: "500", fixes: [{ title: "Fix" }] }, ctx);
  assert.deepEqual(kinds(c), ["end"]);
  assert.deepEqual([endSprint(c, NOW).done, sprintOf(c)], [2, null]);
  assert.equal(c.stories[0].title, "Fix", "what broke goes first");
  assert.deepEqual(kinds(c), ["next"]);
});

test("no more at once than it was told, and without deploying if it may not", () => {
  const c = planned(["H1", "H3", "H4"], { devs: 2, deploy: false });
  assert.deepEqual(kinds(c), ["dev:H1", "dev:H3"]);
  c.jobs.push({ kind: "dev", story: "H1" });
  assert.deepEqual(kinds(c), ["dev:H3"]);
  c.jobs = [];
  for (const s of c.stories) if (s.sprint) s.state = "done";
  assert.deepEqual(kinds(c), ["end"]);
});

test("rejected again and again, a story is blocked, and what waits for it is not planned", () => {
  const c = planned(["H1"]), a = c.stories[0];
  a.pr = { number: 1 }; a.chat = "x";
  for (let i = 0; i < 4; i++) { apply(c, { kind: "qa", story: "H1" }, { ok: false, issues: ["bad"] }, ctx); assert.deepEqual(kinds(c), ["fix:H1"]); }
  apply(c, { kind: "qa", story: "H1" }, { ok: false, issues: ["bad"] }, ctx);
  assert.equal(a.state, "blocked");
  endSprint(c, NOW);
  assert.deepEqual(backlog(c).map((s) => s.id), ["H3", "H4"]);
  assert.equal(c.dry, 1);
});

test("what the person says reaches product at once, also in the middle of a sprint", () => {
  const c = planned(["H1"]); c.notes.push({ text: "x" });
  assert.deepEqual(kinds(c), ["next", "dev:H1"]);
  c.notes.push({ text: "y" });
  apply(c, { kind: "next", notes: 1 }, { drop: ["H4", "H1"] }, ctx);
  assert.deepEqual(c.notes.map((n) => n.text), ["y"], "what came meanwhile is still to be read");
  assert.deepEqual([c.stories[3].state, c.stories[0].state], ["dropped", "todo"], "what is under way is not dropped");
});

const pr = (more) => ({ state: "OPEN", baseRefName: "main", headRefOid: "s1", mergeable: "MERGEABLE", statusCheckRollup: [{ conclusion: "SUCCESS" }], ...more });
const at = (state, more) => ({ state, since: NOW - 10 * 60_000, qaSha: "s1", ...more });
const look = (s, v, merge = true) => prStep(s, pr(v), { merge, base: "main", now: NOW });
test("a PR goes in only with its checks green and the very code QA tested", () => {
  assert.deepEqual(look(at("checks")), { to: "qa" });
  assert.deepEqual(look(at("merge")), { merge: true });
  assert.deepEqual(look(at("merge"), {}, false), { hold: "yours" });
  assert.deepEqual(look(at("merge"), { headRefOid: "s2" }), { to: "qa" });
  assert.deepEqual(look(at("merge", { brought: true }), { headRefOid: "s2" }), { merge: true });
  assert.ok(look(at("merge"), { statusCheckRollup: [{ conclusion: "FAILURE", name: "test" }] }).fix.includes("test"));
  assert.ok(look(at("merge"), { mergeable: "CONFLICTING" }).fix);
  assert.equal(look(at("merge"), { statusCheckRollup: [{ status: "IN_PROGRESS" }] }), null);
  assert.equal(look(at("checks", { since: NOW - 1000 }), { statusCheckRollup: [] }), null, "its checks may still be about to start");
  assert.deepEqual(look(at("merge"), { reviewDecision: "CHANGES_REQUESTED" }), { block: "review" });
  assert.deepEqual(look(at("merge"), { baseRefName: "other" }), { block: "base" });
  assert.deepEqual(look(at("blocked"), { state: "MERGED" }), { to: "done" });
  assert.equal(look(at("blocked")), null);
});

test("an answer is its last readable block; without a verdict it is no answer", () => {
  assert.deepEqual(readReply('x\n```json\n{"a":1}\n```\ny\n```json\n{"a":2}\n```'), { a: 2 });
  for (const t of ["", "done", "```json\n{oops\n```", "```json\n[1]\n```"]) assert.equal(readReply(t), null);
  const c = planned(["H1"]);
  assert.throws(() => apply(c, { kind: "qa", story: "H1" }, { summary: "fine" }, ctx));
  assert.throws(() => apply(c, { kind: "qa", story: "H1" }, { ok: false }, ctx));
  assert.throws(() => apply(crew(), { kind: "plan" }, { stories: ["H99"] }, ctx));
});

test("stories can't wait for each other in a circle, and only a real repo and ticket are kept", () => {
  const c = newCrew("web", { goal: "g" });
  apply(c, { kind: "define" }, { product: "P", stories: [{ ref: "a", title: "A", after: ["b"], repo: "../x", jira: "no" }, { ref: "b", title: "B", after: ["a", "b"], repo: "api", jira: "WEB-3" }] }, { repos: ["web", "api"], now: NOW });
  assert.deepEqual(c.stories.map((s) => [s.after, s.repo, s.jira]), [[[], "web", ""], [["H1"], "api", "WEB-3"]]);
});

test("nobody but the panel merges, and nothing goes straight to the main branch", () => {
  for (const no of ["gh pr merge 3 --squash", "cd a && gh pr merge", "gh api -X PUT repos/o/r/pulls/3/merge", "git push origin main", "git push origin HEAD:main", "git push origin +HEAD:refs/heads/main", "git push --force", "git push -f origin x", "git -C a push origin main", "gh repo delete o/r"]) assert.ok(forbidden(no), no);
  for (const yes of ["git push -u origin equipo/h1-main", "git push --force-with-lease", "git push", "gh pr view 3", "git merge origin/main", "gh pr create --base main", "git push origin feat && git log main"]) assert.equal(forbidden(yes), "", yes);
});

test("who comes to work changes who does what", () => {
  const c = crew({ team: { pm: false, em: false, qa: false } });
  assert.deepEqual(next(c), [{ take: ["H1", "H2", "H3", "H4"] }], "nobody plans: in order");
  assert.deepEqual([roleOf(c, "define"), roleOf(c, "release"), roleOf(crew(), "define")], ["dev", "dev", "pm"]);
  assert.deepEqual(prStep(at("checks"), pr(), { merge: true, base: "main", now: NOW, qa: false }), { to: "merge" });
  assert.deepEqual(prStep(at("merge", { qaSha: "" }), pr(), { merge: true, base: "main", now: NOW, qa: false }), { merge: true });
});

test("with no QA and no checks nobody has looked at it: the person merges", () => {
  assert.deepEqual(prStep(at("merge"), pr({ statusCheckRollup: [] }), { merge: true, base: "main", now: NOW, qa: false }), { hold: "unchecked" });
});

test("so many sprints and no more", () => {
  const c = planned(["H1"], { until: "sprints", sprintsMax: 1 });
  assert.equal(runDone(c), false); endSprint(c, NOW); assert.equal(runDone(c), true);
  c.runs.push({ n: 2, started: NOW + 1 }); assert.equal(runDone(c), false, "the next run counts its own");
});

test("the summary: what is in, its PRs, and who decided what and why", () => {
  const c = planned(["H1", "H3"]), pull = { repo: "o/r", number: 1, url: "https://github.com/o/r/pull/1" };
  apply(c, { kind: "dev", story: "H1" }, { ok: true, summary: "made", decisions: [{ what: "SQLite", why: "one user" }, { what: "", why: "x" }] }, { ...ctx, pr: pull });
  Object.assign(c.stories[0], { state: "done", mergedAt: NOW + 5, tested: "opened it" });
  apply(c, { kind: "dev", story: "H3" }, { ok: false, summary: "no key" }, ctx);
  const r = report(c);
  assert.deepEqual(r.closed.map((s) => [s.title, s.summary, s.tested]), [["A", "made", "opened it"]]);
  assert.deepEqual(r.prs.map((p) => [p.number, p.state]), [[1, "merged"]]);
  assert.deepEqual(r.blocked.map((s) => s.note), ["no key"]);
  assert.deepEqual(r.decisions.map((d) => [d.role, d.story, d.what, d.why]), [["dev", "A", "SQLite", "one user"]]);
  c.runs[0].ended = NOW + 10; c.runs.push({ n: 2, started: NOW + 20 });
  assert.deepEqual([report(c).closed.length, report(c, 1).closed.length], [0, 1]);
});

test("a page for Confluence: Markdown it understands, and nothing else gets through as markup", () => {
  assert.equal(markdownPage("# A\n\n- **b** `c`\n- d\n\ne <script>\n1. f"), "<h2>A</h2><ul><li><strong>b</strong> <code>c</code></li><li>d</li></ul><p>e &lt;script&gt;</p><ol><li>f</li></ol>");
  assert.equal(markdownPage('[x](javascript:1) [y](https://a.b/"c)'), '<p>[x](javascript:1) <a href="https://a.b/&quot;c">y</a></p>');
});

test("settings stay within what they can be", () => {
  const s = settingsOf({ devs: 99, weekMax: 100, fiveMax: "x", merge: "yes", goal: 3 });
  assert.deepEqual([s.devs, s.weekMax, s.fiveMax, s.merge, s.goal], [4, 100, 80, true, ""]);
  // Both limits go up to 100 % of the plan, and no further.
  for (const k of ["weekMax", "fiveMax"]) assert.deepEqual([99, 100, 101, 140].map((v) => settingsOf({ [k]: v })[k]), [99, 100, 100, 100], k);
});

// ---- the team that goes fast ----
const quick = (ids, more) => planned(ids, { fast: true, deploy: false, devs: 3, ...more });
const comesIn = (c, id) => Object.assign(c.stories.find((s) => s.id === id), { state: "done", untested: true, mergedAt: NOW });

test("fast: a PR goes in without waiting for QA, still with its checks green and no conflicts", () => {
  const go = (s, v) => prStep(s, pr(v), { merge: true, base: "main", now: NOW, qa: false, fast: true });
  assert.deepEqual(go(at("checks")), { to: "merge" });
  assert.deepEqual(go(at("merge", { qaSha: "" }), { statusCheckRollup: [] }), { merge: true });
  assert.deepEqual(go(at("qa", { qaSha: "" })), { merge: true }, "one that was waiting for QA when it was switched on");
  assert.ok(go(at("merge"), { mergeable: "CONFLICTING" }).fix);
  assert.ok(go(at("merge"), { statusCheckRollup: [{ conclusion: "FAILURE", name: "t" }] }).fix);
});

test("fast: testing takes no developer's place, goes all together, and one at a time", () => {
  const c = quick(["H1", "H3", "H4"]);
  assert.deepEqual(kinds(c), ["dev:H1", "dev:H3", "dev:H4"]);
  comesIn(c, "H1"); comesIn(c, "H3");
  assert.deepEqual(kinds(c), ["test", "dev:H4", "pull"].slice(0, 2));
  c.jobs.push({ kind: "test", story: "", tests: ["H1", "H3"] });
  assert.deepEqual(kinds(c), ["dev:H4"]);
});

test("fast: a free developer takes the next story that can start, within a limit", () => {
  const c = quick(["H1"]);
  c.stories[0].state = "dev"; c.jobs.push({ kind: "dev", story: "H1" });
  assert.deepEqual(next(c), [{ pull: "H3" }, { pull: "H4" }], "H2 waits for H1");
  for (let i = 0; i < 9; i++) c.stories.push({ id: "X" + i, state: "done", sprint: 1, after: [] });
  assert.deepEqual(next(c), [], "the sprint has an end");
  assert.deepEqual(next({ ...quick(["H1"]), fast: false, stories: c.stories, jobs: c.jobs }), []);
});

test("fast: what fails is a new story of the open sprint, first of all, and what waited for it has a verdict", () => {
  const c = quick(["H1", "H3"]), job = { kind: "test", story: "", tests: ["H1", "H3"] };
  comesIn(c, "H1"); comesIn(c, "H3");
  assert.throws(() => apply(c, job, { results: [{ story: "H1", ok: true }] }, ctx), /no verdict/, "one is missing");
  assert.throws(() => apply(c, job, { results: [{ story: "H1", ok: true }, { story: "H3", ok: false }] }, ctx), /no verdict/, "it fails, and doesn't say what");
  apply(c, job, { results: [{ story: "H1", ok: true, summary: "played" }, { story: "H3", ok: false }], bugs: [{ title: "It crashes", after: ["H4"] }] }, ctx);
  const bug = c.stories[0];
  assert.deepEqual([bug.title, bug.state, bug.sprint, bug.bug, bug.after], ["It crashes", "todo", 1, true, []]);
  assert.deepEqual([untested(c).length, c.stories.find((s) => s.id === "H1").tested], [0, "played"]);
  assert.equal(kinds(c)[0], "dev:" + bug.id);
  endSprint(c, NOW);
  assert.equal(addBugs(c, [{ title: "Later" }], ctx)[0].state, "backlog", "no sprint open: the next one takes it");
});

test("fast: the next sprint doesn't wait for the tests; production and the end of the run do", () => {
  const done = (more) => { const c = quick(["H1"], more); for (const s of c.stories) s.state = "done"; c.looked = true; c.due = { "": ["H1"] }; return c; };
  assert.deepEqual(kinds(done()), ["end"]);
  assert.deepEqual(kinds(done({ deploy: true })), []);
  assert.deepEqual(kinds(done({ until: "sprints", sprintsMax: 1 })), []);
  const c = done({ deploy: true }); c.due = { "": [] };
  assert.equal(allTested(c), true); assert.deepEqual(kinds(c), ["release"]);
  c.suite = { "": { ok: false } }; assert.deepEqual(kinds(c), ["end"], "nothing broken is deployed");
  const over = done(); endSprint(over, NOW); over.looked = true;
  assert.deepEqual(kinds(over), [], "nothing left to do, but something still to test");
  over.due = {}; assert.deepEqual(kinds(over), ["empty"]);
});

test("the whole suite: the person's word, or a script or a usual runner that the EM says", () => {
  assert.equal(suiteOf({ tests: " tests/all.sh \n" }), "tests/all.sh");
  assert.equal(suiteOf({ tests: "api: pnpm test\nweb: make test" }, "web"), "make test"); assert.equal(suiteOf({ tests: "api: pnpm test" }, "web"), ""); assert.equal(suiteOf({}), "");
  for (const yes of ["tests/all.sh", "./run.sh", "pnpm test", "make test"]) assert.equal(suiteSaid(yes), yes);
  for (const no of ["rm -rf x", "../x.sh", "a/../../x.sh", "/bin/x.sh", "curl x", "pnpm test; rm x", "bash -c x", "", null, 3]) assert.equal(suiteSaid(no), "", String(no));
  assert.equal(suiteSaid("api: pnpm test\nweb: rm x\nother", ["api", "web"]), "api: pnpm test");
  const c = crew({ fast: true }); apply(c, { kind: "plan" }, { stories: ["H1"], tests: "tests/all.sh" }, ctx); assert.equal(c.tests, "tests/all.sh");
  const mine = crew({ fast: true, tests: "make t" }); apply(mine, { kind: "plan" }, { stories: ["H1"], tests: "tests/all.sh" }, ctx); assert.equal(mine.tests, "make t");
});

test("the team doesn't launch the whole suite; a part of it, or looking at it, yes", () => {
  const no = (x, suite = "tests/all.sh") => forbidden(x, "main", suite);
  for (const x of ["tests/all.sh", "./tests/all.sh > log 2>&1 &", "cd a && JOBS=2 bash tests/all.sh", "(nohup timeout 900 tests/all.sh &>log) &", "tests/all.sh 2>&1 | tail -5", "if ! tests/all.sh; then echo x; fi"]) assert.ok(no(x), x);
  for (const x of ["cat tests/all.sh", "git diff tests/all.sh", "godot -s tests/bag.gd", "bash -n tests/all.sh", "echo tests/all.sh"]) assert.equal(no(x), "", x);
  assert.ok(no("pnpm test", "pnpm test")); assert.equal(no("pnpm test a.test.mjs", "pnpm test"), "");
  assert.equal(forbidden("tests/all.sh"), "", "with nobody else to run it, it may");
});

test("a team from before goes on as it was; a new one goes fast", () => {
  assert.equal(newCrew("x", {}).fast, true);
  assert.equal(settingsOf({}, { ...newCrew("x", {}), fast: undefined }).fast, false);
});
