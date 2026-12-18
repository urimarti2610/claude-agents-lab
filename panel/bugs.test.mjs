// node --test: the team's bug label rules, the labels in use, and the quality review's numbers, with fake data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { labelGaps, vocabulary, qualityMetrics, labelReport, windowDays, createBugs } from "./bugs.mjs";
import { parseRules } from "./rules.mjs";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const CATS = { 1: "new", 2: "indeterminate", 3: "done" };
const st = (cat) => ({ name: cat, statusCategory: { key: cat } });
const bug = (key, labels, extra = {}, histories = []) => ({ key, fields: { summary: `Bug ${key}`, status: st("new"), issuetype: { name: "Bug" }, priority: { name: "High" }, labels, created: "2026-12-10T10:00:00Z", ...extra }, changelog: { histories } });
const move = (when, from, to) => ({ created: when, items: [{ field: "status", from, to }] });
// A team's rules, in its document's words.
const RULES = parseRules([{ title: "Team", markdown: `## Etiquetas de bugs
- Una de quality-impact-*
- Una de quality-discovery-*
- Una de quality-component-*
- Una de quality-root-cause-* antes de cerrarlo
- quality-escape: el bug llegó a producción
- quality-recurrence: ya había pasado antes
- quality-known-issue: lo conocemos y lo aceptamos
` }]).bugLabels;

test("the rules come from the document: groups, one only once closed, and the labels that mark escaped and recurring bugs", () => {
  assert.deepEqual(RULES.groups.map((g) => [g.prefix, g.closed]), [["quality-impact-", false], ["quality-discovery-", false], ["quality-component-", false], ["quality-root-cause-", true]]);
  assert.deepEqual([RULES.escape, RULES.recurrence, RULES.flags.length], ["quality-escape", "quality-recurrence", 3]);
  assert.equal(parseRules([{ title: "Team", markdown: "## Otra cosa\n- Una de quality-impact-*" }]).bugLabels, null);
});

test("labelGaps: one of each group; a root cause before closing; nothing without the team's rules", () => {
  const good = ["quality-impact-high", "quality-discovery-qa", "quality-component-media"];
  assert.deepEqual(labelGaps(good, false, RULES), { missing: [], repeated: [], ok: true });
  assert.deepEqual(labelGaps(good, true, RULES).missing, ["quality-root-cause-*"]);
  assert.deepEqual(labelGaps([...good, "quality-root-cause-code"], true, RULES).ok, true);
  assert.deepEqual(labelGaps(["quality-impact-high", "quality-impact-low", "frontend"], false, RULES), { missing: ["quality-discovery-*", "quality-component-*"], repeated: ["quality-impact-*"], ok: false });
  assert.deepEqual(labelGaps(["frontend"], true), { missing: [], repeated: [], ok: true });
  // Another team, other labels.
  const own = parseRules([{ title: "Bug labels", markdown: "- One of sev-*\n- escaped: reached customers" }]).bugLabels;
  assert.deepEqual(labelGaps(["ui"], false, own).missing, ["sev-*"]);
});

test("vocabulary: the labels of the team's rules in use, by group, the most used first", () => {
  const v = vocabulary([bug("A", ["quality-impact-high", "quality-escape"]), bug("B", ["quality-impact-low", "quality-impact-high", "x"])], RULES);
  assert.deepEqual(v["quality-impact-*"], [{ label: "quality-impact-high", uses: 2 }, { label: "quality-impact-low", uses: 1 }]);
  assert.deepEqual(v.flags, [{ label: "quality-escape", uses: 1 }]);
  assert.deepEqual(vocabulary([bug("A", ["quality-impact-high"])]), { flags: [] });
});

test("qualityMetrics: escaped, reopen rate against the max, recurrence; CI and observability unavailable", () => {
  const issues = [
    bug("B-1", ["quality-escape"], { status: st("done") }, [move("2026-12-11T10:00:00Z", "2", "3")]), // resolved in the window
    bug("B-2", ["quality-recurrence"], {}, [move("2026-12-05T10:00:00Z", "2", "3"), move("2026-12-12T10:00:00Z", "3", "2")]), // resolved, then reopened
    bug("B-3", [], { created: "2026-10-01T10:00:00Z", status: st("done") }, [move("2026-10-02T10:00:00Z", "2", "3")]), // old
  ];
  const m = qualityMetrics({ issues, categories: CATS, targets: { reopen_rate_max: { raw: "5% (28 days)", num: 5 } }, days: 28, now: NOW, site: "acme.atlassian.net", rules: RULES });
  assert.equal(m.created, 2);
  assert.deepEqual(m.escaped.tickets.map((x) => x.key), ["B-1"]);
  assert.deepEqual({ r: m.reopenRate.reopened, t: m.reopenRate.resolved, pct: m.reopenRate.pct, flag: m.reopenRate.flag }, { r: 1, t: 2, pct: 50, flag: true });
  assert.equal(m.recurrence.pct, 50);
  assert.deepEqual(m.unavailable, ["ci_health", "observability"]);
  assert.equal(m.escaped.tickets[0].url, "https://acme.atlassian.net/browse/B-1");
  assert.equal(qualityMetrics({ issues: [], categories: CATS }).reopenRate.pct, null, "nothing resolved: no rate, not zero");
  // Without the team's labels: escaped and recurring are unavailable, not zero; the reopen rate needs no label.
  const free = qualityMetrics({ issues, categories: CATS, days: 28, now: NOW });
  assert.deepEqual([free.escaped.unavailable, free.escaped.count, free.recurrence.unavailable, free.reopenRate.reopened], [true, null, true, 1]);
});

test("windowDays and labelReport", () => {
  assert.equal(windowDays({ reopen_rate_max: { raw: "5% (28 days)" } }), 28);
  assert.equal(windowDays({ reopen_rate_max: { raw: "5% (14 días)" } }), 14);
  assert.equal(windowDays({}), 28);
  const list = [bug("C-1", ["quality-impact-high", "quality-discovery-qa", "quality-component-x"]), bug("C-2", ["quality-impact-high", "ui"], { status: st("done") })];
  const r = labelReport(list, "", RULES);
  assert.deepEqual(r.map((x) => [x.key, x.missing, x.labels]), [["C-2", ["quality-discovery-*", "quality-component-*", "quality-root-cause-*"], ["quality-impact-high"]]]);
  assert.deepEqual(labelReport(list), [], "no rules, nothing to report");
});

test("createBugs: three searches scoped to the project's bug type, merged", async () => {
  const jqls = [];
  const jira = { cached: async (cfg, p, ttl, body) => {
    if (p === "/rest/api/3/status") return [{ id: "3", name: "Done", statusCategory: { key: "done" } }];
    jqls.push(body.jql);
    return { issues: body.jql.includes("statusCategory != Done") ? [bug("D-1", [])] : [], isLast: true };
  } };
  const api = createBugs({ jira, L: (k) => k, now: () => NOW });
  const r = await api.report({ site: "x" }, { key: "ABC", targets: { bug_type: { raw: 'Defect"' } }, rules: RULES });
  assert.ok(jqls.every((j) => j.startsWith('project = "ABC" AND issuetype = "Defect"')), "quotes can't break the JQL");
  assert.equal(r.open, 1);
  assert.deepEqual([r.rules, r.labels.map((x) => x.key)], [true, ["D-1"]]);
  const none = await api.report({ site: "x" }, { key: "ABC" });
  assert.deepEqual([none.rules, none.labels], [false, []]);
});
