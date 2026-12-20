// Comments waiting for you where you are the owner: the Jira tickets you created or have, and your open PRs on GitHub.
// Pure functions, tested on their own (comments.test.mjs): what is new, Jira's and GitHub's answers made alike, and a reply as ADF.
// Reading, replying and remembering what was read are in server/comments-panel.mjs.
import { adfToMarkdown } from "./context.mjs";

export const WINDOW_DAYS = 14; // older comments are not "new", even never opened here
export const JIRA_ID_RE = /^jira:([A-Z][A-Z0-9_]{0,19}-\d{1,9})$/;
export const GH_ID_RE = /^gh:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d{1,9})$/;
export const THREAD_ID_RE = /^[A-Za-z0-9_=-]{1,120}$/;
export const ACCOUNT_RE = /^[A-Za-z0-9:_-]{1,128}$/;
const BODY_MAX = 4000;

const time = (s) => { const t = Date.parse(s || ""); return Number.isFinite(t) ? t : 0; };
const excerpt = (s, n = 160) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

// From when a comment is new: after you read it here, after you last wrote (you answered, so you saw it), and within the window.
export function newSince({ readAt = "", entries = [], now = Date.now() } = {}) {
  const mine = entries.filter((e) => e.mine).reduce((m, e) => Math.max(m, time(e.at)), 0);
  return Math.max(time(readAt), mine, now - WINDOW_DAYS * 86_400_000);
}
// Marks each entry `fresh` and says how many there are and which was the last one from someone else.
export function markNew(entries, readAt, now = Date.now()) {
  const since = newSince({ readAt, entries, now });
  const out = entries.map((e) => ({ ...e, fresh: !e.mine && time(e.at) > since }));
  const others = out.filter((e) => !e.mine).sort((a, b) => time(a.at) - time(b.at));
  return { entries: out, unread: out.filter((e) => e.fresh).length, last: others.at(-1) || null };
}

// ---- Jira ----
// One issue of the search (fields summary, status, issuetype, updated, comment) and who you are (accountId).
export function jiraEntries(issue, me) {
  return (issue.fields?.comment?.comments || []).map((c) => ({
    id: String(c.id), author: c.author?.displayName || "?", authorId: c.author?.accountId || "", mine: !!me && c.author?.accountId === me,
    at: c.created || "", edited: c.updated && c.updated !== c.created ? c.updated : "",
    body: (adfToMarkdown(c.body) || (typeof c.body === "string" ? c.body : "")).slice(0, BODY_MAX),
  }));
}
export function jiraItem(issue, { me, site, readAt, project = "", now = Date.now() }) {
  const f = issue.fields || {}, { entries, unread, last } = markNew(jiraEntries(issue, me), readAt, now);
  return {
    id: "jira:" + issue.key, kind: "jira", ref: issue.key, title: f.summary || "", url: `https://${site}/browse/${issue.key}`, project,
    status: f.status?.name || "", type: f.issuetype?.name || "", updated: f.updated || "", count: entries.length, unread,
    last: last && { author: last.author, at: last.at, text: excerpt(last.body) },
  };
}
// A reply as an Atlassian document: paragraphs, line breaks and, first, a mention of who it answers (one, or several).
export function textToAdf(text, mention) {
  const paras = String(text || "").trim().slice(0, BODY_MAX).split(/\n{2,}/).map((p) => ({ type: "paragraph", content: p.split("\n").flatMap((l, i) => [...(i ? [{ type: "hardBreak" }] : []), ...(l ? [{ type: "text", text: l }] : [])]) }));
  const who = (Array.isArray(mention) ? mention : [mention]).filter((m) => m?.id && ACCOUNT_RE.test(m.id)).slice(0, 10);
  if (who.length && paras[0]) paras[0].content.unshift(...who.flatMap((m) => [{ type: "mention", attrs: { id: m.id, text: "@" + String(m.name || "").slice(0, 80) } }, { type: "text", text: " " }]));
  return { type: "doc", version: 1, content: paras };
}

// ---- GitHub ----
// What a PR is asked for, on the list and when it is opened: conversation, reviews and review threads.
export const PR_FIELDS = `number title url updatedAt isDraft headRefName repository { nameWithOwner }
  comments(last: 30) { nodes { id author { login __typename } body createdAt url } }
  reviews(last: 20) { nodes { id author { login __typename } body state submittedAt url } }
  reviewThreads(last: 40) { nodes { id isResolved isOutdated path line viewerCanReply viewerCanResolve viewerCanUnresolve
    comments(last: 20) { nodes { id author { login __typename } body createdAt url } } } }`;
// Bots that only report (CI, previews, coverage) are not someone talking to you; Copilot's review is.
const noise = (a) => a?.__typename === "Bot" && !/copilot/i.test(a.login || "");
const REVIEW_SAYS = { APPROVED: "approved", CHANGES_REQUESTED: "changes", DISMISSED: "dismissed" };
const ghEntry = (c, me, extra = {}) => ({ id: c.id, author: c.author?.login || "ghost", mine: !!me && c.author?.login === me, at: c.createdAt || c.submittedAt || "", url: c.url || "", body: String(c.body || "").slice(0, BODY_MAX), ...extra });

// The PR as one conversation (comments and reviews, by date) and its review threads, each entry marked new or not.
export function ghThread(pr, { me, readAt, now = Date.now() }) {
  const talk = [
    ...(pr.comments?.nodes || []).filter((c) => !noise(c.author)).map((c) => ghEntry(c, me)),
    // A review with no words and no verdict is only the wrapper of its line comments, which are in the threads.
    ...(pr.reviews?.nodes || []).filter((r) => !noise(r.author) && (r.body?.trim() || REVIEW_SAYS[r.state])).map((r) => ghEntry(r, me, { review: REVIEW_SAYS[r.state] || "" })),
  ].sort((a, b) => time(a.at) - time(b.at));
  const threads = (pr.reviewThreads?.nodes || []).map((t) => ({
    id: t.id, path: t.path || "", line: t.line || null, resolved: !!t.isResolved, outdated: !!t.isOutdated,
    canReply: t.viewerCanReply !== false, canResolve: !!t.viewerCanResolve, canUnresolve: !!t.viewerCanUnresolve,
    entries: (t.comments?.nodes || []).filter((c) => !noise(c.author)).map((c) => ghEntry(c, me)),
  })).filter((t) => t.entries.length);
  // New is counted over everything together: answering anywhere on the PR means you were there.
  const all = [...talk, ...threads.flatMap((t) => t.entries)], since = newSince({ readAt, entries: all, now });
  const fresh = (e) => ({ ...e, fresh: !e.mine && time(e.at) > since });
  const out = { talk: talk.map(fresh), threads: threads.map((t) => ({ ...t, entries: t.entries.map(fresh) })) };
  const marked = [...out.talk, ...out.threads.flatMap((t) => t.entries)];
  const last = marked.filter((e) => !e.mine).sort((a, b) => time(a.at) - time(b.at)).at(-1) || null;
  return { ...out, unread: marked.filter((e) => e.fresh).length, count: marked.length, last };
}
export function ghItem(pr, { me, readAt, project = "", now = Date.now() }) {
  const repo = pr.repository?.nameWithOwner || "", t = ghThread(pr, { me, readAt, now });
  return {
    id: `gh:${repo}#${pr.number}`, kind: "pr", ref: `${repo}#${pr.number}`, repo, number: pr.number, title: pr.title || "", url: pr.url || "",
    project, draft: !!pr.isDraft, branch: pr.headRefName || "", updated: pr.updatedAt || "", count: t.count, unread: t.unread,
    open: t.threads.filter((x) => !x.resolved).length,
    last: t.last && { author: t.last.author, at: t.last.at, text: excerpt(t.last.body), review: t.last.review || "" },
  };
}

// The list: what has something new first (newest first), then the rest by when it last moved.
export const byAttention = (a, b) => (b.unread > 0) - (a.unread > 0) || time(b.last?.at || b.updated) - time(a.last?.at || a.updated);
