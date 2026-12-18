// node --test: "Listo para probar" and "Comprobaciones del DEV" with fake Jira, fake `gh` and fake data.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as quality from "./quality.mjs";
import {
  approvers,
  askingChanges,
  QUALITY_MARKER, isReadyText, lastStatusChange, readyComment, ciSummary, parseQualityComment, devChecks, verdict,
  createReadiness, allMerged, readyForQa, compact, findPlaywright, testingTools,
} from "./readiness.mjs";
import { LANGUAGES, sourceL, translate } from "./i18n/index.mjs";

const t = (text) => ({ type: "text", text });
const doc = (text) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [t(text)] }] });

// The team's words for "ready for QA" (its document's Configuración).
const PHRASES = ["listo para qa", "lista para qa", "ready for qa", "para probar", "ready to test"];
test("ready comments: the team's phrases, any case and accents, only after the last status change", () => {
  for (const s of ["Listo para QA", "LISTA PARA qa 👍", "listó para Qa", "Ready for QA!", "ya está para probar", "Ready to test.", "¿Listo para probar?", "ok, listo  para\nQA"])
    assert.ok(isReadyText(s, PHRASES), s);
  for (const s of ["no está listo", "QA pendiente", "ready for review", "prueba de carga", "listo para qatar"]) assert.ok(!isReadyText(s, PHRASES), s);
  // Without the team's words, no comment says it.
  assert.ok(!isReadyText("Listo para QA"));
  assert.ok(isReadyText("Puedes pasarlo a test", ["pasarlo a test"]));

  const histories = [
    { created: "2026-12-01T10:00:00.000+0000", items: [{ field: "status", fromString: "To Do", toString: "In Progress" }] },
    { created: "2026-12-05T10:00:00.000+0000", items: [{ field: "assignee" }] },
    { created: "2026-12-03T10:00:00.000+0000", items: [{ field: "status", fromString: "In Progress", toString: "Review" }] },
  ];
  const since = lastStatusChange(histories);
  assert.equal(since, "2026-12-03T10:00:00.000+0000");
  assert.equal(lastStatusChange([]), null);
  const comments = [
    { author: { displayName: "Ana" }, created: "2026-12-02T10:00:00.000+0000", body: doc("Listo para QA") }, // before the change: ignored
    { author: { displayName: "Bo" }, created: "2026-12-04T10:00:00.000+0000", body: doc("Ya está para probar en staging") },
    { author: { displayName: "Cy" }, created: "2026-12-06T10:00:00.000+0000", body: doc("Una duda sobre el texto") },
  ];
  const c = readyComment(comments, since, PHRASES);
  assert.equal(c.author, "Bo");
  assert.match(c.text, /para probar en staging/);
  assert.equal(readyComment(comments.slice(0, 1), since, PHRASES), null);
  assert.equal(readyComment(comments.slice(0, 1), null, PHRASES).author, "Ana");
  assert.equal(readyComment(comments, since), null, "no phrases, no ready comment");
});

test("CI of the head: green, red, running or none", () => {
  assert.equal(ciSummary([]).state, "none");
  assert.equal(ciSummary([{ conclusion: "SUCCESS" }, { state: "SUCCESS" }, { conclusion: "SKIPPED" }]).state, "success");
  assert.equal(ciSummary([{ conclusion: "SUCCESS" }, { status: "IN_PROGRESS" }]).state, "pending");
  const red = ciSummary([{ conclusion: "SUCCESS" }, { name: "e2e", conclusion: "FAILURE" }, { status: "QUEUED" }]);
  assert.equal(red.state, "failure");
  assert.deepEqual(red.failed, ["e2e"]);
  assert.deepEqual([red.total, red.ok, red.fail, red.pending], [3, 1, 1, 1]);
});

// The report as the panel posts it (quality.prReport), so the parser follows the real format.
const ITEMS = [
  { name: "Tests", kind: "command", run: "pnpm test", state: "pass", ms: 2100 },
  { name: "Lint | estilo", kind: "command", run: "pnpm lint", state: "fail", code: 1, ms: 900, out: "error en a.ts", blocking: false },
  { name: "Revisión visual", kind: "manual", state: "todo" },
  { name: "Capturas", kind: "screens", state: "pass", dir: "d1", ms: 5000, shots: [{ page: "/", vp: 375, file: "a.png" }, { page: "/", vp: 1440, file: "b.png", scheme: "dark" }, { page: "/x", vp: 375, file: "c.png", errors: ["boom"] }] },
  { name: "Diseño", kind: "design", state: "fail", dir: "d2", maxDiff: 3, shots: [{ page: "/", vp: 1440, ref: "r.png", file: "p.png", diff: "x.png", pct: 7.5 }] },
  { name: "Solo en el back", kind: "command", run: "go test", state: "skip" },
];
const img = (it, f) => (f === "c.png" ? null : `https://github.com/acme/web/blob/abc123/pr-7/${it.dir}/${f}?raw=true`);

test("parses the panel's quality report on a PR: standards, states, screenshots and the commit checked", () => {
  const body = quality.prReport(ITEMS, { img, sha: "1a2b3c4", prSha: "9f8e7d6c5b4a", dirty: true, when: "14 dic 2026", L: sourceL });
  assert.equal(QUALITY_MARKER, quality.PR_MARKER);
  const r = parseQualityComment(body);
  assert.equal(r.sha, "1a2b3c4");
  assert.equal(r.prSha, "9f8e7d6");
  assert.equal(r.dirty, true);
  assert.deepEqual(r.items.map((i) => [i.name, i.state]), [["Tests", "pass"], ["Lint | estilo", "fail"], ["Revisión visual", "pending"], ["Capturas", "pass"], ["Diseño", "fail"], ["Solo en el back", "skip"]]);
  assert.deepEqual([r.pass, r.fail, r.pending, r.total], [2, 2, 1, 5]);
  assert.equal(r.items[1].warnOnly, true);
  assert.match(r.items[0].result, /pnpm test/);
  assert.match(body, /\| \*\*Tests\*\* \| `pnpm test` \| 2\.1 s \|/);
  assert.match(body.trimEnd().split("\n").pop(), /^<sub>🤖 .+<\/sub>$/);
  const caps = r.items.find((i) => i.name === "Capturas").shots;
  assert.deepEqual(caps.map((s) => s.url), ["https://github.com/acme/web/blob/abc123/pr-7/d1/a.png?raw=true", "https://github.com/acme/web/blob/abc123/pr-7/d1/b.png?raw=true"]);
  assert.match(caps[0].label, /375 px/);
  assert.match(caps[1].label, /oscuro/);
  const design = r.items.find((i) => i.name === "Diseño").shots;
  assert.equal(design.length, 3);
  assert.deepEqual(design.map((s) => s.label.split(" · ").pop()), ["Diseño", "Página", "Diferencias"]);
  assert.ok(design.every((s) => s.failed));
  assert.equal(parseQualityComment("Un comentario cualquiera"), null);
  assert.equal(parseQualityComment(""), null);
});

test("the report in English, clean and at the PR's head, and links that are not GitHub's are dropped", () => {
  const L = (key, vars) => translate("en", key, vars);
  const body = quality.prReport(ITEMS.slice(0, 1), { img, sha: "1a2b3c4", prSha: "1a2b3c4ffff", dirty: false, when: "Dec 14", L });
  const r = parseQualityComment(body);
  assert.match(r.title, /Quality standards: 1 of 1 met/);
  assert.deepEqual([r.sha, r.prSha, r.dirty, r.pass, r.total], ["1a2b3c4", "", false, 1, 1]);

  const evil = `${QUALITY_MARKER}\n### ✅ x\n<sub>Comprobado en \`abcdef1\`</sub>\n\n| | Estándar | Resultado |\n|---|---|---|\n| ✅ | Shots | 1 |\n\n#### ✅ Shots\n\n| |\n|---|\n| <a href="javascript:alert(1)"><img src="x" width="240" alt="a"></a> | <a href="https://evil.example/x.png"><img src="y" width="240" alt="b"></a> |`;
  assert.deepEqual(parseQualityComment(evil).items[0].shots, []);
});

test("the dev's checks on a PR: the newest report, and whether it was checked at the PR's head", () => {
  const old = quality.prReport(ITEMS.slice(0, 2), { img, sha: "0000000", prSha: "", dirty: false, when: "", L: sourceL });
  const fresh = quality.prReport(ITEMS.slice(0, 1), { img, sha: "1a2b3c4", prSha: "", dirty: false, when: "", L: sourceL });
  const comments = [
    { author: { login: "ana" }, body: old, createdAt: "2026-12-01T00:00:00Z", url: "https://github.com/acme/web/pull/7#issuecomment-1" },
    { author: { login: "bo" }, body: "LGTM", createdAt: "2026-12-03T00:00:00Z" },
    { author: { login: "ana" }, body: fresh, createdAt: "2026-12-02T00:00:00Z", url: "https://github.com/acme/web/pull/7#issuecomment-2" },
  ];
  const at = devChecks(comments, "1a2b3c4deadbeef");
  assert.equal(at.url, "https://github.com/acme/web/pull/7#issuecomment-2");
  assert.equal(at.stale, false);
  assert.equal(at.total, 1);
  const moved = devChecks(comments, "ffffffffffff");
  assert.equal(moved.stale, true);
  assert.equal(devChecks([{ body: "nada" }], "abc"), null);
  assert.equal(devChecks(undefined, ""), null);
});

const pr = (o) => ({ repo: "acme/web", number: 7, state: "OPEN", draft: false, ci: { state: "success", failed: [] }, checks: null, ...o });
test("for QA, as the team defines it: ready for QA with its PRs merged or none; code review only with all merged", () => {
  const P = (state) => ({ state });
  assert.equal(readyForQa("ready", []), true, "ready for QA without a PR");
  assert.equal(readyForQa("ready", [P("CLOSED")]), true, "a closed PR is as good as none");
  assert.equal(readyForQa("ready", [P("MERGED")]), true);
  assert.equal(readyForQa("ready", [P("MERGED"), P("OPEN")]), false);
  assert.equal(readyForQa("review", [P("MERGED"), P("CLOSED")]), true, "nobody moved it from code review");
  assert.equal(readyForQa("review", []), false);
  assert.equal(readyForQa("review", [P("OPEN")]), false);
  for (const st of ["", "qa", "verify", "progress"]) assert.equal(readyForQa(st, [P("MERGED")]), false, st);
});

test("verdict: green, yellow and grey with their reasons", () => {
  const M = (o) => pr({ state: "MERGED", ...o });
  const grey = verdict({ status: "In Progress", category: "indeterminate", prs: [] });
  assert.equal(grey.level, "grey");
  assert.equal(grey.label, "readiness.not_yet");
  assert.ok(grey.reasons.some((r) => r.t === "common.no_linked_pr"));
  assert.equal(verdict({ status: "In Code Review", stage: "review", prs: [] }).level, "grey", "code review without a PR");

  const noPr = verdict({ status: "Ready for QA", stage: "ready", prs: [] });
  assert.equal(noPr.level, "green");
  assert.equal(noPr.label, "readiness.ready_test");
  assert.equal(verdict({ status: "Ready for QA", stage: "ready", prs: [M(), pr({ number: 8, state: "CLOSED" })] }).level, "green");
  assert.equal(verdict({ status: "Ready for QA", stage: "ready", prs: [M({ ci: { state: "failure", failed: ["e2e"], fail: 1 } })] }).level, "green", "red CI after the merge is said, not blocking");
  const review = verdict({ status: "In Code Review", stage: "review", prs: [M()] });
  assert.equal(review.level, "green");
  assert.ok(review.reasons.some((r) => r.t === "readiness.all_prs_merged_still_moved"));

  const open = verdict({ status: "Ready for QA", stage: "ready", prs: [M({ number: 6 }), pr()] });
  assert.equal(open.level, "yellow");
  assert.equal(open.label, "readiness.almost");
  assert.ok(open.reasons.some((r) => r.t === "readiness.qa_all_prs_must_merged"));
  const red = verdict({ status: "In Code Review", stage: "review", prs: [pr({ ci: { state: "failure", failed: ["e2e"], fail: 1 } })] });
  assert.equal(red.level, "yellow");
  assert.ok(red.reasons.some((r) => r.t === "readiness.p_open_ci_red_f" && r.v.p === "web#7" && r.v.f === "e2e"));
  assert.equal(verdict({ status: "In Progress", prs: [M()] }).level, "yellow", "merged, but not in a status for QA");
  const byComment = verdict({ status: "In Progress", prs: [M()], comment: { author: "Bo", text: "listo para QA" } });
  assert.equal(byComment.level, "yellow", "a comment is said, it doesn't make it green");
  assert.ok(byComment.reasons.some((r) => r.t === "readiness.commented_x" && r.v.a === "Bo"));

  const inQa = verdict({ status: "In QA", past: true, inQa: true, prs: [M()] });
  assert.deepEqual([inQa.level, inQa.label], ["grey", "readiness.qa"]);

  // The dev's checks: failing ones hold it back; stale ones are said.
  const failing = verdict({ status: "Ready for QA", stage: "ready", prs: [M({ checks: { pass: 1, fail: 1, total: 2, sha: "abc1234", head: "abc1234ff", stale: false } })] });
  assert.equal(failing.level, "yellow");
  assert.ok(failing.reasons.some((r) => r.t === "readiness.devs_checks_f_n_fail"));
  const stale = verdict({ status: "Ready for QA", stage: "ready", prs: [M({ checks: { pass: 2, fail: 0, total: 2, sha: "abc1234", head: "fff0000aaa", stale: true } })] });
  assert.equal(stale.level, "green");
  assert.ok(stale.reasons.some((r) => r.t === "readiness.checks_pr_b" && r.v.b === "fff0000"));
  assert.ok(verdict({ status: "Ready for QA", stage: "ready", prs: [M()] }).reasons.some((r) => r.t === "common.dev_hasnt_attached_any_checks"));
});

test("every verdict text has its English in i18n/en/page.json", () => {
  const src = fs.readFileSync(new URL("./readiness.mjs", import.meta.url), "utf8");
  const texts = [...src.matchAll(/R\("([^"]+)"/g)].map((m) => m[1]).concat(["readiness.ready_test", "readiness.almost", "readiness.not_yet", "readiness.qa", "readiness.past_qa"]);
  assert.ok(texts.length > 15);
  for (const s of texts) assert.ok(LANGUAGES.en.page[s], `EN for ${s}`);
});

// ---------- batched gathering ----------
function fakes() {
  const calls = { search: [], gh: [], dev: [] };
  const report = quality.prReport(ITEMS.slice(0, 1), { img, sha: "aaaa111", prSha: "", dirty: false, when: "", L: sourceL });
  const issues = {
    "UM-1": { id: "101", key: "UM-1", fields: { status: { name: "Ready for QA", statusCategory: { key: "indeterminate" } }, comment: { comments: [] } }, changelog: { histories: [] } },
    "UM-2": { id: "102", key: "UM-2", fields: { status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
      comment: { comments: [{ author: { displayName: "Ana" }, created: "2026-12-10T00:00:00.000+0000", body: doc("Ready for QA") }] } }, changelog: { histories: [{ created: "2026-12-09T00:00:00.000+0000", items: [{ field: "status" }] }] } },
    "UM-3": { id: "103", key: "UM-3", fields: { status: { name: "To Do", statusCategory: { key: "new" } }, comment: { comments: [] } }, changelog: { histories: [] } },
  };
  const search = async (body) => {
    calls.search.push(body);
    const keys = /key in \(([^)]*)\)/.exec(body.jql)[1].split(", ");
    return { issues: keys.map((k) => issues[k]).filter(Boolean) };
  };
  const gh = async (args) => {
    calls.gh.push(args);
    if (args[1] === "list") return JSON.stringify([
      { number: 7, title: "UM-1: pausa", state: "MERGED", url: "https://github.com/acme/web/pull/7", headRefName: "UM-1-pausa", body: "", isDraft: false, updatedAt: "2026-12-10T00:00:00Z" },
      { number: 8, title: "Arreglo", state: "OPEN", url: "https://github.com/acme/web/pull/8", headRefName: "UM-2-fix", body: "", isDraft: false, updatedAt: "2026-12-11T00:00:00Z" },
      { number: 9, title: "UM-10 otra", state: "OPEN", url: "https://github.com/acme/web/pull/9", headRefName: "x", body: "", isDraft: false, updatedAt: "2026-12-11T00:00:00Z" },
    ]);
    if (args[1] === "view") {
      const n = Number(args[2].split("/").pop());
      return JSON.stringify({
        number: n, state: n === 7 ? "MERGED" : "OPEN", isDraft: false, headRefOid: n === 7 ? "aaaa111bbbb" : "cccc222",
        statusCheckRollup: n === 8 ? [{ name: "test", conclusion: "FAILURE" }] : [{ name: "test", conclusion: "SUCCESS" }],
        comments: n === 7 ? [{ author: { login: "ana" }, body: report, createdAt: "2026-12-10T00:00:00Z", url: "https://github.com/acme/web/pull/7#issuecomment-5" }]
          : n === 8 ? [{ author: { login: "luis" }, body: "¿Y el caso vacío?" }] : [],
        reviews: n === 8 ? [{ state: "CHANGES_REQUESTED", body: "Falta un test" }, { state: "COMMENTED", body: "" }] : [],
        reviewDecision: n === 8 ? "CHANGES_REQUESTED" : n === 7 ? "APPROVED" : "",
        mergeable: n === 8 ? "CONFLICTING" : "MERGEABLE",
      });
    }
    throw new Error("unexpected gh " + args.join(" "));
  };
  const devPrs = async (id) => {
    calls.dev.push(id);
    return { prs: id === "103" ? [{ repo: "acme/api", number: 3, title: "Old", state: "OPEN", url: "https://github.com/acme/api/pull/3", branch: "b", updated: "" }] : [] };
  };
  return { calls, search, gh, devPrs };
}

test("readiness of the tickets on screen: one Jira search, one PR list per repo, then each matched PR; cached 60 s", async () => {
  const f = fakes();
  let clock = 1_000_000;
  // The team's workflow (its document): which status is QA's turn.
  const flow = { states: [{ name: "To Do", kind: "todo" }, { name: "In Progress", kind: "progress" }, { name: "Ready for QA", kind: "ready" }, { name: "Done", kind: "done" }] };
  const rd = createReadiness({ search: f.search, gh: f.gh, devPrs: f.devPrs, flowFor: async () => flow, now: () => clock });
  const r = await rd.forIssues(["UM-1", "UM-2", "UM-3", "bad key", "UM-1"], { repos: ["acme/web", "nope; rm -rf /"], phrases: PHRASES });
  assert.deepEqual(Object.keys(r).sort(), ["UM-1", "UM-2", "UM-3"]);
  assert.equal(f.calls.search.length, 1);
  assert.equal(f.calls.search[0].jql, "key in (UM-1, UM-2, UM-3)");
  assert.deepEqual(f.calls.search[0].fields, ["status", "comment"]);
  assert.equal(f.calls.gh.filter((a) => a[1] === "list").length, 1, "invalid repos are skipped, one list per repo");
  assert.deepEqual(f.calls.gh.find((a) => a[1] === "list").slice(0, 8), ["pr", "list", "--repo", "acme/web", "--state", "all", "--limit", "100"]);
  // Only UM-3 found nothing on GitHub: only it asks Jira's development panel.
  assert.deepEqual(f.calls.dev, ["103"]);

  assert.equal(r["UM-1"].verdict.level, "green"); // merged + QA status
  assert.deepEqual(r["UM-1"].prs.map((p) => p.number), [7]); // #9 says UM-10, not UM-1
  assert.equal(r["UM-1"].prs[0].checks.total, 1);
  assert.equal(r["UM-1"].prs[0].checks.stale, false);
  assert.equal(r["UM-2"].verdict.level, "yellow"); // ready comment, but CI red
  assert.equal(r["UM-2"].comment.author, "Ana");
  assert.equal(r["UM-2"].prs[0].ci.state, "failure");
  // The dev's summary: reviewers, conflicts and people's comments (the panel's report and empty reviews don't count).
  assert.deepEqual(["review", "conflicts", "comments"].map((k) => r["UM-2"].prs[0][k]), ["CHANGES_REQUESTED", true, 2]);
  assert.deepEqual(["review", "conflicts", "comments"].map((k) => r["UM-1"].prs[0][k]), ["APPROVED", false, 0]);
  assert.equal(r["UM-3"].prs[0].url, "https://github.com/acme/api/pull/3");
  assert.equal(r["UM-3"].verdict.level, "yellow"); // PR open and green, status To Do

  // The list gets counts, not the standards.
  const c = compact(r["UM-1"]);
  assert.equal(c.prs[0].checks.items, undefined);
  assert.equal(c.prs[0].checks.total, 1);

  // Within a minute nothing is asked again; after it, again.
  const before = f.calls.gh.length;
  await rd.forIssues(["UM-1", "UM-2"], { repos: ["acme/web"] });
  assert.equal(f.calls.search.length, 1);
  assert.equal(f.calls.gh.length, before);
  clock += 61_000;
  await rd.forIssues(["UM-1"], { repos: ["acme/web"] });
  assert.equal(f.calls.search.length, 2);
  assert.equal(f.calls.search[1].jql, "key in (UM-1)");
  // Read only: gh only lists and views.
  assert.ok(f.calls.gh.every((a) => a[0] === "pr" && ["list", "view"].includes(a[1])));
});

test("a task's PRs by link: read like a ticket's, without Jira; bad links dropped, `fresh` reads them again", async () => {
  const f = fakes();
  const rd = createReadiness({ search: f.search, gh: f.gh, devPrs: f.devPrs });
  const prs = await rd.forPrs(["https://github.com/acme/web/pull/8", "https://evil.example/acme/web/pull/1", "https://github.com/acme/web/pull/8"]);
  assert.equal(f.calls.search.length, 0);
  assert.deepEqual(prs.map((p) => [p.repo, p.number, p.state, p.ci.state, p.conflicts, p.review]), [["acme/web", 8, "OPEN", "failure", true, "CHANGES_REQUESTED"]]);
  const views = () => f.calls.gh.filter((a) => a[1] === "view").length;
  await rd.forPrs(["https://github.com/acme/web/pull/8"]);
  assert.equal(views(), 1, "cached");
  await rd.forPrs(["https://github.com/acme/web/pull/8"], { fresh: true });
  assert.equal(views(), 2);
});

test("Playwright configs: at the root or two folders down, never in node_modules", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pw-test-"));
  const mk = (p) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), ""); };
  mk("a/playwright.config.ts");
  mk("b/apps/web/playwright.config.mjs");
  mk("b/node_modules/x/playwright.config.js");
  mk("b/.cache/playwright.config.js");
  mk("c/deep/er/still/playwright.config.ts");
  mk("c/playwright.config.json");
  assert.deepEqual(findPlaywright([path.join(root, "a")]), [{ dir: path.join(root, "a"), config: "playwright.config.ts" }]);
  assert.deepEqual(findPlaywright([path.join(root, "b")]).map((x) => x.config), [path.join("apps", "web", "playwright.config.mjs")]);
  assert.deepEqual(findPlaywright([path.join(root, "c"), path.join(root, "missing")]), []);
  fs.rmSync(root, { recursive: true, force: true });
});

test("testing skills and plugins, by name or description", () => {
  const cat = {
    skills: [{ name: "webapp-testing", description: "Test web apps", enabled: false }, { name: "e2e-runner", description: "", enabled: true },
      { name: "deploy", description: "Ships it" }, { name: "qa-helper", description: "Ayuda" }, { name: "pw", description: "Runs Playwright specs" }],
    plugins: [{ name: "playwright@official", enabled: false }, { name: "github@official", enabled: true }],
  };
  const r = testingTools(cat);
  assert.deepEqual(r.skills.map((s) => [s.name, s.enabled]), [["webapp-testing", false], ["e2e-runner", true], ["qa-helper", true], ["pw", true]]);
  assert.deepEqual(r.plugins, [{ name: "playwright@official", enabled: false }]);
  assert.deepEqual(testingTools(null), { skills: [], plugins: [] });
});

test("the QA queue: ready for QA without a PR stays, code review only with its PRs merged", async () => {
  assert.equal(allMerged([{ state: "MERGED" }, { state: "CLOSED" }]), true);
  assert.equal(allMerged([{ state: "CLOSED" }]), false);
  const f = fakes();
  const flow = { states: [{ name: "In Progress", kind: "progress" }, { name: "Ready for QA", kind: "ready" }, { name: "Done", kind: "done" }] };
  const rd = createReadiness({ search: f.search, gh: f.gh, devPrs: f.devPrs, flowFor: async () => flow });
  // UM-1: Ready for QA with #7 merged. UM-2: In Progress. UM-9: unknown to Jira.
  const { ready, waiting } = await rd.splitForQa([{ key: "UM-1", summary: "a" }, { key: "UM-2", summary: "b" }, { key: "UM-9", summary: "c" }], { repos: ["acme/web"] });
  assert.deepEqual(ready.map((i) => [i.key, i.prs.map((p) => p.number)]), [["UM-1", [7]]]);
  assert.deepEqual(waiting.map((i) => i.key), ["UM-2", "UM-9"]);
});

test("approvers: each reviewer's last say counts, and a comment doesn't take back an approval", () => {
  const r = (login, state) => ({ author: { login }, state });
  assert.deepEqual(approvers([r("ana", "APPROVED"), r("bo", "CHANGES_REQUESTED"), r("ana", "COMMENTED"), r("cy", "APPROVED"), r("cy", "CHANGES_REQUESTED"), r("bo", "APPROVED")]), ["ana", "bo"]);
  assert.deepEqual(approvers([r("ana", "APPROVED"), r("ana", "DISMISSED")]), []);
  assert.deepEqual(approvers(undefined), []);
  assert.deepEqual(askingChanges([r("ana", "CHANGES_REQUESTED"), r("bo", "CHANGES_REQUESTED"), r("bo", "APPROVED"), r("ana", "COMMENTED")]), ["ana"]);
  assert.deepEqual(askingChanges(undefined), []);
});
