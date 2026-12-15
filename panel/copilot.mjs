// GitHub Copilot code review on a task's PR: where it stands, and the message that hands its comments to Claude.
// Pure functions over the REST answers (`gh api …`), so they can be tested without GitHub. The server does the calls.
import { sourceL } from "./i18n/index.mjs";


// Copilot shows up under several logins: "Copilot" (requested reviewer, inline comments),
// "copilot-pull-request-reviewer[bot]" (the review itself, REST) and without "[bot]" (GraphQL).
export const isCopilot = (login) => /^copilot(-pull-request-reviewer)?(\[bot\])?$/i.test(String(login || ""));

// Its review runs as a dynamic Actions workflow: "Running Copilot Code Review", dynamic/agents/copilot-pull-request-reviewer.
// (Not the Copilot coding agent's runs.)
export const COPILOT_RUN_RE = /copilot[ -]?(code[ -]review|pull-request-reviewer)/i;

// Above this many comments, or this much text, the comments go to a file and Claude gets its path.
export const INLINE_MAX = 5;
export const INLINE_CHARS = 2500;

// Where the review is.
// pr: GET repos/{r}/pulls/{n}; reviews: …/reviews; comments: …/comments (review comments);
// requested: logins of the pending review requests, from GraphQL (REST's requested_reviewers leaves bots like Copilot out);
// runs: optional GET repos/{r}/actions/runs?head_sha=… workflow_runs (see COPILOT_RUN_RE).
// state: "none" | "requested" (asked, not started) | "reviewing" (its run is going) | "done" (review left, nothing pending).
export function copilotState({ pr, reviews = [], comments = [], requested = [], runs = [] }) {
  const pending = [...requested, ...(pr?.requested_reviewers || []).map((u) => u.login)].some(isCopilot);
  const mine = reviews.filter((r) => isCopilot(r.user?.login) && r.submitted_at)
    .sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at)));
  const last = mine[mine.length - 1] || null;
  const run = runs.filter((r) => COPILOT_RUN_RE.test(`${r.name || ""} ${r.path || ""}`))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  // Its run going, for this request (not left over from before the last review).
  const running = !!run && run.status !== "completed" && (pending || !last || String(run.created_at) > String(last.submitted_at));
  const list = last ? reviewComments(last, comments) : [];
  const state = running ? "reviewing" : pending ? "requested" : last ? "done" : "none";
  return {
    state,
    reviewed: !!last, // an earlier review stays usable while a new one is on its way
    count: list.length,
    submitted: last?.submitted_at || null,
    url: last?.html_url || null,
    commit: last?.commit_id ? String(last.commit_id).slice(0, 7) : null,
    stale: !!last && !!pr?.head?.sha && last.commit_id !== pr.head.sha, // the branch has moved since
    comments: list,
  };
}

// The inline comments of one review (not the replies to them), in file order.
export function reviewComments(review, comments) {
  return comments.filter((c) => c.pull_request_review_id === review.id && !c.in_reply_to_id)
    .map((c) => ({
      path: String(c.path || ""), line: c.line ?? c.original_line ?? null, outdated: c.line == null,
      body: String(c.body || "").trim(), url: c.html_url || null,
    }))
    .sort((a, b) => a.path.localeCompare(b.path) || (a.line || 0) - (b.line || 0));
}

const where = (c) => `${c.path}${c.line ? ":" + c.line : ""}`;
const clip = (s, n) => (s.length > n ? s.slice(0, n) + "…" : s);

// The message for Claude. Few, short comments go inline; otherwise `file` (the full list as Markdown) goes in a file
// the server writes in the panel's data folder and attaches, and the message only says so.
// Returns { text, file } where file is null or the Markdown to write.
export function copilotPrompt({ repo, number, branch, comments }, L = sourceL) {
  const v = { n: number, b: branch, repo, count: comments.length };
  const ask = L("copilot.fix_what_right_about_where", v);
  if (!comments.length) return { text: L("copilot.copilot_reviewed_pr_n_b", v), file: null };
  const inline = comments.map((c, i) => `${i + 1}. ${where(c)}${c.outdated ? " (outdated)" : ""}\n${c.body.replace(/^/gm, "   ")}`).join("\n\n");
  if (comments.length <= INLINE_MAX && inline.length <= INLINE_CHARS) {
    return { text: L("copilot.copilot_reviewed_pr_n_b_repo", v) + "\n\n" + inline + "\n\n" + ask, file: null };
  }
  const file = [`# Copilot review: ${repo}#${number} (${branch})`, "",
    ...comments.map((c, i) => `## ${i + 1}. ${where(c)}${c.outdated ? " (outdated)" : ""}\n\n${c.body}\n${c.url ? `\n${c.url}\n` : ""}`)].join("\n");
  return { text: L("copilot.copilot_reviewed_pr_n_b_repo_left", v) + "\n\n" + ask, file };
}

// What gh says when Copilot can't be asked, turned into something the person can act on; null when it's another error.
export function requestError(message, L = sourceL) {
  const m = String(message || "");
  if (/copilot/i.test(m) && /(not (available|enabled|supported)|not a collaborator|could not (resolve|find)|unknown|does not have|no access|plan|license|subscription|not found)/i.test(m) ||
      /reviews? may only be requested from collaborators/i.test(m) && /copilot/i.test(m)) {
    return L("copilot.copilot_cant_review_prs_repo", { m: clip(m, 200) });
  }
  if (/unknown flag|@copilot.*not supported|enterprise server/i.test(m)) {
    return L("copilot.gh_version_cant_request_review", { m: clip(m, 200) });
  }
  return null;
}
