// node --test: bug label rules, the labels in use, and the quality review's numbers, with fake data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { labelGaps, vocabulary, qualityMetrics, labelReport, windowDays, createBugs } from "./bugs.mjs";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const CATS = { 1: "new", 2: "indeterminate", 3: "done" };
const st = (cat) => ({ name: cat, statusCategory: { key: cat } });
const bug = (key, labels, extra = {}, histories = []) => ({ key, fields: { summary: `Bug ${key}`, status: st("new"), issuetype: { name: "Bug" }, priority: { name: "High" }, labels, created: "2026-12-10T10:00:00Z", ...extra }, changelog: { histories } });
const move = (when, from, to) => ({ created: when, items: [{ field: "status", from, to }] });

test("labelGaps: one impact, discovery and component; a root cause before closing", () => {
  const good = ["quality-impact-high", "quality-discovery-qa", "quality-component-media"];
  assert.deepEqual(labelGaps(good), { missing: [], repeated: [], ok: true });
  assert.deepEqual(labelGaps(good, true).missing, ["root-cause"]);
  assert.deepEqual(labelGaps([...good, "quality-root-cause-code"], true).ok, true);
  assert.deepEqual(labelGaps(["quality-impact-high", "quality-impact-low", "frontend"]), { missing: ["discovery", "component"], repeated: ["impact"], ok: false });
});

test("vocabulary: the quality labels in use, by group, the most used first", () => {
  const v = vocabulary([bug("A", ["quality-impact-high", "quality-escape"]), bug("B", ["quality-impact-low", "quality-impact-high", "x"])]);
  assert.deepEqual(v.impact, [{ label: "quality-impact-high", uses: 2 }, { label: "quality-impact-low", uses: 1 }]);
  assert.deepEqual(v.flags, [{ label: "quality-escape", uses: 1 }]);
});

test("qualityMetrics: escaped, reopen rate against the max, recurrence; CI and observability unavailable", () => {
  const issues = [
    bug("B-1", ["quality-escape"], { status: st("done") }, [move("2026-12-11T10:00:00Z", "2", "3")]), // resolved in the window
    bug("B-2", ["quality-recurrence"], {}, [move("2026-12-05T10:00:00Z", "2", "3"), move("2026-12-12T10:00:00Z", "3", "2")]), // resolved, then reopened
    bug("B-3", [], { created: "2026-10-01T10:00:00Z", status: st("done") }, [move("2026-10-02T10:00:00Z", "2", "3")]), // old
  ];
  const m = qualityMetrics({ issues, categories: CATS, targets: { reopen_rate_max: { raw: "5% (28 days)", num: 5 } }, days: 28, now: NOW, site: "acme.atlassian.net" });
  assert.equal(m.created, 2);
  assert.deepEqual(m.escaped.tickets.map((x) => x.key), ["B-1"]);
  assert.deepEqual({ r: m.reopenRate.reopened, t: m.reopenRate.resolved, pct: m.reopenRate.pct, flag: m.reopenRate.flag }, { r: 1, t: 2, pct: 50, flag: true });
  assert.equal(m.recurrence.pct, 50);
  assert.deepEqual(m.unavailable, ["ci_health", "observability"]);
  assert.equal(m.escaped.tickets[0].url, "https://acme.atlassian.net/browse/B-1");
  assert.equal(qualityMetrics({ issues: [], categories: CATS }).reopenRate.pct, null, "nothing resolved: no rate, not zero");
});

test("windowDays and labelReport", () => {
  assert.equal(windowDays({ reopen_rate_max: { raw: "5% (28 days)" } }), 28);
  assert.equal(windowDays({ reopen_rate_max: { raw: "5% (14 días)" } }), 14);
  assert.equal(windowDays({}), 28);
  const r = labelReport([bug("C-1", ["quality-impact-high", "quality-discovery-qa", "quality-component-x"]), bug("C-2", ["quality-impact-high", "ui"], { status: st("done") })]);
  assert.deepEqual(r.map((x) => [x.key, x.missing, x.labels]), [["C-2", ["discovery", "component", "root-cause"], ["quality-impact-high"]]]);
});

test("createBugs: three searches scoped to the project's bug type, merged", async () => {
  const jqls = [];
  const jira = { cached: async (cfg, p, ttl, body) => {
    if (p === "/rest/api/3/status") return [{ id: "3", name: "Done", statusCategory: { key: "done" } }];
    jqls.push(body.jql);
    return { issues: body.jql.includes("statusCategory != Done") ? [bug("D-1", [])] : [], isLast: true };
  } };
  const r = await createBugs({ jira, L: (k) => k, now: () => NOW }).report({ site: "x" }, { key: "CBNVX", targets: { bug_type: { raw: 'Defect"' } } });
  assert.ok(jqls.every((j) => j.startsWith('project = "CBNVX" AND issuetype = "Defect"')), "quotes can't break the JQL");
  assert.equal(r.open, 1);
  assert.deepEqual(r.labels.map((x) => x.key), ["D-1"]);
});
