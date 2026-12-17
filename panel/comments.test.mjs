// node --test: what counts as a new comment on your tickets and PRs, and a reply as ADF.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GH_ID_RE, JIRA_ID_RE, byAttention, ghItem, ghThread, jiraItem, markNew, textToAdf } from "./comments.mjs";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const at = (h) => new Date(NOW - h * 3_600_000).toISOString(); // h hours ago
const adf = (text) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const jc = (id, who, h, text = "hola") => ({ id, author: { accountId: who, displayName: who.toUpperCase() }, created: at(h), updated: at(h), body: adf(text) });
const issue = (comments) => ({ key: "UM-12", fields: { summary: "Login", status: { name: "En curso" }, issuetype: { name: "Task" }, updated: at(1), comment: { comments, total: comments.length } } });

test("others' comments after you read it are new; yours never are", () => {
  const r = markNew([{ id: 1, mine: false, at: at(5) }, { id: 2, mine: false, at: at(2) }, { id: 3, mine: true, at: at(1) }], at(3), NOW);
  assert.deepEqual(r.entries.map((e) => e.fresh), [false, false, false], "you wrote after the second: you saw it");
  const s = markNew([{ id: 1, mine: false, at: at(5) }, { id: 2, mine: false, at: at(2) }], at(3), NOW);
  assert.equal(s.unread, 1);
  assert.equal(s.last.id, 2);
});

test("never read here: new since your last comment, and only within two weeks", () => {
  const r = markNew([{ id: 1, mine: false, at: at(24 * 20) }, { id: 2, mine: true, at: at(10) }, { id: 3, mine: false, at: at(4) }], "", NOW);
  assert.deepEqual(r.entries.map((e) => e.fresh), [false, false, true]);
});

test("a Jira ticket: its comments as text, who is you, and the last one from someone else", () => {
  const it = jiraItem(issue([jc("1", "me", 30), jc("2", "ana", 3, "¿Lo miras?"), jc("3", "luis", 2, "Yo también")]), { me: "me", site: "acme.atlassian.net", readAt: at(2.5), project: "web", now: NOW });
  assert.equal(it.id, "jira:UM-12");
  assert.equal(it.url, "https://acme.atlassian.net/browse/UM-12");
  assert.equal(it.unread, 1);
  assert.deepEqual(it.last, { author: "LUIS", at: at(2), text: "Yo también" });
  assert.ok(JIRA_ID_RE.test(it.id));
});

const login = (l, bot) => ({ login: l, __typename: bot ? "Bot" : "User" });
const pr = {
  number: 7, title: "Arregla login", url: "https://github.com/o/r/pull/7", updatedAt: at(1), isDraft: false, headRefName: "UM-12-login", repository: { nameWithOwner: "o/r" },
  comments: { nodes: [
    { id: "c1", author: login("ana"), body: "Mira el test", createdAt: at(6), url: "u1" },
    { id: "c2", author: login("github-actions", true), body: "Preview listo", createdAt: at(5), url: "u2" },
  ] },
  reviews: { nodes: [
    { id: "r1", author: login("luis"), body: "", state: "COMMENTED", submittedAt: at(4) }, // only wraps its line comments
    { id: "r2", author: login("luis"), body: "", state: "CHANGES_REQUESTED", submittedAt: at(3), url: "u3" },
  ] },
  reviewThreads: { nodes: [
    { id: "t1", isResolved: false, isOutdated: false, path: "a.js", line: 4, viewerCanReply: true, viewerCanResolve: true, comments: { nodes: [
      { id: "tc1", author: login("luis"), body: "¿Y si es null?", createdAt: at(4), url: "u4" },
      { id: "tc2", author: login("copilot-pull-request-reviewer", true), body: "Copilot dice", createdAt: at(3.5), url: "u5" },
    ] } },
    { id: "t2", isResolved: true, path: "b.js", line: 1, comments: { nodes: [{ id: "tc3", author: login("me"), body: "hecho", createdAt: at(8), url: "u6" }] } },
  ] },
};

test("a PR: conversation and threads, bots that only report left out, Copilot kept", () => {
  const t = ghThread(pr, { me: "me", readAt: "", now: NOW });
  assert.deepEqual(t.talk.map((e) => e.id), ["c1", "r2"]);
  assert.equal(t.talk[1].review, "changes");
  assert.deepEqual(t.threads.map((x) => x.id), ["t1", "t2"]);
  assert.deepEqual(t.threads[0].entries.map((e) => e.author), ["luis", "copilot-pull-request-reviewer"]);
  assert.equal(t.unread, 4, "everything after your last word (8 h ago) from someone else");
  const it = ghItem(pr, { me: "me", readAt: at(3.8), project: "web", now: NOW });
  assert.equal(it.id, "gh:o/r#7");
  assert.ok(GH_ID_RE.test(it.id));
  assert.equal(it.unread, 2, "Copilot and the changes requested");
  assert.equal(it.open, 1);
  assert.deepEqual([it.last.text, it.last.review], ["", "changes"]);
});

test("what has something new goes first, then by the newest", () => {
  const list = [{ id: "a", unread: 0, updated: at(1) }, { id: "b", unread: 2, updated: at(9) }, { id: "c", unread: 1, last: { at: at(2) } }, { id: "d", unread: 0, updated: at(0.5) }];
  assert.deepEqual(list.sort(byAttention).map((x) => x.id), ["c", "b", "d", "a"]);
});

test("a reply as ADF: paragraphs, line breaks and the mention first", () => {
  assert.deepEqual(textToAdf("Hecho.\nMíralo\n\nGracias", { id: "acc-1", name: "Ana" }).content, [
    { type: "paragraph", content: [{ type: "mention", attrs: { id: "acc-1", text: "@Ana" } }, { type: "text", text: " " }, { type: "text", text: "Hecho." }, { type: "hardBreak" }, { type: "text", text: "Míralo" }] },
    { type: "paragraph", content: [{ type: "text", text: "Gracias" }] },
  ]);
  assert.equal(textToAdf("x", { id: "bad id!" }).content[0].content.length, 1, "an id that doesn't look like one is not mentioned");
});
