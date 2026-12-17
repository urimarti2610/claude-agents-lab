// Comments on what is yours: Jira tickets you created or have, and your open PRs. Read, answer, resolve, and what you already read.
// Straight through Jira's REST API and gh (never an MCP). What counts as new, and the shapes, are in ../comments.mjs.
import path from "node:path";
import { ACCOUNT_RE, GH_ID_RE, JIRA_ID_RE, PR_FIELDS, THREAD_ID_RE, byAttention, ghItem, ghThread, jiraEntries, jiraItem, markNew, textToAdf } from "../comments.mjs";
import { DATA } from "./config.mjs";
import { ghGraphQL, ghInput, ghLogin, ownerName } from "./gh.mjs";
import { localRepos } from "./github.mjs";
import { L } from "./i18n.mjs";
import { jira, jiraCached, jiraConfig, jiraLinks } from "./jira-core.mjs";
import { myRole } from "./teams.mjs";
import { readJSON, writeJSON } from "./util.mjs";

// id ("jira:ABC-12", "gh:owner/repo#5") -> when you last read it here (ISO). Old marks go: the window is two weeks.
export const READ_FILE = path.join(DATA, "comments-read.json");
const readAt = readJSON(READ_FILE, {});
const KEEP_MS = 60 * 86_400_000;
// Read now, or unread from `from` on (the last comment you want to see as new again).
export function markRead(id, from = "") {
  const back = Date.parse(from);
  readAt[id] = new Date(Number.isFinite(back) ? back - 1 : Date.now()).toISOString();
  for (const [k, v] of Object.entries(readAt)) if (Date.now() - Date.parse(v) > KEEP_MS) delete readAt[k];
  writeJSON(READ_FILE, readAt);
}
const product = () => myRole() === "pm"; // sees nothing of GitHub

// What Jira and GitHub said, kept a minute; who is new is worked out on each request, so reading something shows at once.
const TTL = 60_000;
const memo = new Map(); // "jira" | "gh" -> { t, data }
async function once(key, fresh, fn) {
  const hit = memo.get(key);
  if (!fresh && hit && Date.now() - hit.t < TTL) return hit.data;
  const data = await fn();
  memo.set(key, { t: Date.now(), data });
  return data;
}
export const forgetComments = () => memo.clear();

// ---- Jira ----
const JQL = "(reporter = currentUser() OR assignee = currentUser()) AND updated >= -14d ORDER BY updated DESC";
const jiraMe = async (cfg) => (await jiraCached(cfg, "/rest/api/3/myself", 3_600_000)).accountId || "";
// A panel project for a Jira key: the first that links its Jira project.
export const projectOfKey = (key) => Object.keys(jiraLinks).find((p) => jiraLinks[p] === key.split("-")[0]) || "";
async function latestComments(cfg, key) {
  const r = await jira(cfg, "GET", `/rest/api/3/issue/${encodeURIComponent(key)}/comment?orderBy=-created&maxResults=100`);
  return (r.comments || []).reverse();
}
async function jiraIssues(cfg, fresh) {
  return once("jira", fresh, async () => {
    const r = await jira(cfg, "POST", "/rest/api/3/search/jql", { jql: JQL, maxResults: 50, fields: ["summary", "status", "issuetype", "updated", "comment"] });
    const issues = r.issues || [];
    // The search may bring only the first comments of a long ticket: those ask for their newest ones.
    await Promise.all(issues.filter((i) => (i.fields?.comment?.total || 0) > (i.fields?.comment?.comments || []).length).map(async (i) => {
      try { i.fields.comment.comments = await latestComments(cfg, i.key); } catch {}
    }));
    return issues;
  });
}

// ---- GitHub ----
const LOGIN_RE = /^[A-Za-z0-9-]{1,39}$/;
async function ghPrs(fresh) {
  return once("gh", fresh, async () => {
    const me = await ghLogin();
    if (!LOGIN_RE.test(me)) throw new Error(L("comments.no_github_user"));
    const d = await ghGraphQL(`query($q:String!){search(query:$q,type:ISSUE,first:25){nodes{... on PullRequest{${PR_FIELDS}}}}}`, { q: `is:pr is:open author:${me} archived:false sort:updated-desc` });
    return { me, prs: (d?.search?.nodes || []).filter((p) => p?.number) };
  });
}
async function repoProjects() {
  try { return new Map((await localRepos()).map(([project, , r]) => [r.repo, project])); } catch { return new Map(); }
}

// Everything at once: each source answers or says why not, without stopping the other.
export async function commentsList(fresh) {
  const cfg = jiraConfig(), out = { items: [], jira: { configured: !!cfg }, gh: { shown: !product() } };
  const jiraPart = cfg && (async () => {
    const [issues, me] = await Promise.all([jiraIssues(cfg, fresh), jiraMe(cfg)]);
    return issues.map((i) => jiraItem(i, { me, site: cfg.site, readAt: readAt["jira:" + i.key], project: projectOfKey(i.key) }));
  })();
  const ghPart = !product() && (async () => {
    const [{ me, prs }, where] = await Promise.all([ghPrs(fresh), repoProjects()]);
    return prs.map((p) => ghItem(p, { me, readAt: readAt[`gh:${p.repository?.nameWithOwner}#${p.number}`], project: where.get(p.repository?.nameWithOwner) || "" }));
  })();
  const [j, g] = await Promise.allSettled([jiraPart || [], ghPart || []]);
  if (j.status === "fulfilled") out.items.push(...j.value); else out.jira.error = j.reason.message;
  if (g.status === "fulfilled") out.items.push(...g.value); else out.gh.error = g.reason.message;
  out.items.sort(byAttention);
  return out;
}

// One conversation in full, with what is new in it marked (before it is marked as read: the page does that after showing it).
export async function commentsThread(id) {
  const jm = id.match(JIRA_ID_RE), gm = id.match(GH_ID_RE);
  if (jm) {
    const cfg = jiraConfig();
    if (!cfg) throw new Error(L("jira.connect_jira_first"));
    const key = jm[1];
    const [issue, comments, me] = await Promise.all([
      jira(cfg, "GET", `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,status,issuetype`), latestComments(cfg, key), jiraMe(cfg)]);
    const { entries, unread } = markNew(jiraEntries({ fields: { comment: { comments } } }, me), readAt[id]);
    return { id, kind: "jira", ref: key, title: issue.fields?.summary || "", url: `https://${cfg.site}/browse/${key}`, status: issue.fields?.status?.name || "", entries, unread };
  }
  if (gm) {
    if (product()) throw new Error(L("comments.no_github_for_role"));
    const [repo, number] = [gm[1], Number(gm[2])], me = await ghLogin();
    const d = await ghGraphQL(`query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){${PR_FIELDS}}}}`, { ...ownerName(repo), n: number });
    const pr = d?.repository?.pullRequest;
    if (!pr) throw new Error(L("comments.not_found"));
    const t = ghThread(pr, { me, readAt: readAt[id] });
    return { id, kind: "pr", ref: `${repo}#${number}`, title: pr.title || "", url: pr.url || "", talk: t.talk, threads: t.threads, unread: t.unread };
  }
  throw new Error(L("comments.not_found"));
}

// Answer: on Jira a comment (mentioning who you answer, if you said), on GitHub in the conversation or in a review thread.
export async function commentsReply(id, { text, thread = "", mention = null }) {
  text = String(text || "").trim();
  if (!text) throw new Error(L("comments.empty"));
  const jm = id.match(JIRA_ID_RE), gm = id.match(GH_ID_RE);
  if (jm) {
    const cfg = jiraConfig();
    if (!cfg) throw new Error(L("jira.connect_jira_first"));
    const who = mention && ACCOUNT_RE.test(String(mention.id || "")) ? { id: String(mention.id), name: String(mention.name || "") } : null;
    await jira(cfg, "POST", `/rest/api/3/issue/${encodeURIComponent(jm[1])}/comment`, { body: textToAdf(text, who) });
  } else if (gm) {
    if (product()) throw new Error(L("comments.no_github_for_role"));
    if (thread) {
      if (!THREAD_ID_RE.test(thread)) throw new Error(L("comments.not_found"));
      await ghGraphQL("mutation($t:ID!,$b:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$t,body:$b}){comment{id}}}", { t: thread, b: text.slice(0, 60_000) });
    } else await ghInput(["api", "-X", "POST", `repos/${gm[1]}/issues/${gm[2]}/comments`, "--input", "-"], { body: text.slice(0, 60_000) });
  } else throw new Error(L("comments.not_found"));
  markRead(id); forgetComments();
}

// Resolve a review thread of your PR, or open it again.
export async function commentsResolve(id, thread, resolve) {
  if (!GH_ID_RE.test(id) || !THREAD_ID_RE.test(String(thread || ""))) throw new Error(L("comments.not_found"));
  if (product()) throw new Error(L("comments.no_github_for_role"));
  const m = resolve ? "resolveReviewThread" : "unresolveReviewThread";
  await ghGraphQL(`mutation($t:ID!){${m}(input:{threadId:$t}){thread{id isResolved}}}`, { t: thread });
  forgetComments();
}
