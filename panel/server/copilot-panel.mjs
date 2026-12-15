// Copilot's review of a PR, asked for and handed to Claude (see ../copilot.mjs).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as copilot from "../copilot.mjs";
import { UPLOADS } from "./config.mjs";
import { attachmentsOf } from "./files.mjs";
import { gh, ghGraphQL, ghJSON, ghList, ownerName } from "./gh.mjs";
import { L } from "./i18n.mjs";
import { send } from "./messages.mjs";

export async function copilotReview(repo, number) {
  const [pr, reviews, comments, requested] = await Promise.all([
    ghJSON(["api", `repos/${repo}/pulls/${number}`]),
    ghList(`repos/${repo}/pulls/${number}/reviews?per_page=100`),
    ghList(`repos/${repo}/pulls/${number}/comments?per_page=100`),
    // Pending reviewers, bots included (REST's requested_reviewers leaves Copilot out).
    ghGraphQL(`query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){reviewRequests(first:20){nodes{requestedReviewer{... on Bot{login} ... on User{login}}}}}}}`, { ...ownerName(repo), n: number })
      .then((d) => (d?.repository?.pullRequest?.reviewRequests?.nodes || []).map((x) => x.requestedReviewer?.login).filter(Boolean)),
  ]);
  // A Copilot review can run as an Actions workflow on the PR's head commit: while it runs, Copilot is reviewing.
  const sha = /^[0-9a-f]{40}$/.test(pr?.head?.sha || "") ? pr.head.sha : "";
  const runs = sha ? await ghJSON(["api", `repos/${repo}/actions/runs?head_sha=${sha}&per_page=30`]).then((d) => d?.workflow_runs || []).catch(() => []) : [];
  return { ...copilot.copilotState({ pr, reviews, comments, requested, runs }), branch: pr?.head?.ref || "", open: pr?.state === "open" };
}
export async function copilotRequest(repo, number) {
  try {
    await gh(["pr", "edit", String(number), "-R", repo, "--add-reviewer", "@copilot"], { timeout: 60_000 });
  } catch (e) {
    throw new Error(copilot.requestError(e.message, L) || e.message);
  }
  // gh can finish without error and GitHub still drop the request (no Copilot for this repo or account): check it stuck.
  const st = await copilotReview(repo, number);
  // (A review takes Copilot well over the second this takes, so "done" here means the request did not stick either.)
  if (st.state !== "requested" && st.state !== "reviewing") {
    throw new Error(L("copilot.github_didnt_accept_copilot_reviewer"));
  }
  return st;
}
// Hands Copilot's comments to the task: inline when they are few, otherwise in a file attached to the message.
export async function copilotToClaude(chat, repo, number) {
  const st = await copilotReview(repo, number);
  if (!st.reviewed) throw new Error(L("copilot.copilot_hasnt_left_review_yet"));
  const { text, file } = copilot.copilotPrompt({ repo, number, branch: st.branch, comments: st.comments }, L);
  let files = [];
  if (file) {
    const dir = path.join(UPLOADS, `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(4).toString("hex")}`);
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `copilot-pr-${number}.md`);
    fs.writeFileSync(f, file);
    files = attachmentsOf([f]);
  }
  console.log(`[copilot] ${repo}#${number} -> task ${chat.id}: ${st.count} comment(s)${file ? ", in " + files[0]?.path : ", inline"}`);
  send(chat, text, files);
  return { count: st.count, file: files[0]?.path || null };
}
