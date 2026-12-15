// PRs waiting for the person's review.
import path from "node:path";
import { DATA } from "./config.mjs";
import { ghCached, ghJSON } from "./gh.mjs";
import { localRepos } from "./github.mjs";
import { readJSON, writeJSON } from "./util.mjs";

// PRs where someone asked you for a review, in any repo (not only this project's).
export async function reviewRequests() {
  const list = await ghJSON(["search", "prs", "--review-requested=@me", "--state=open", "--limit", "30", "--json", "number,title,repository,url,author,updatedAt,isDraft"]);
  return (list || []).map((p) => ({ number: p.number, title: p.title, repo: p.repository?.nameWithOwner, url: p.url, author: p.author?.login, updated: p.updatedAt, draft: p.isDraft }));
}
// Review requests you hid: url -> the PR's updatedAt when hidden. Any later change to the PR
// (commits, comments, a new request) moves updatedAt, so it shows up again by itself.
export const REV_HIDDEN_FILE = path.join(DATA, "reviews-hidden.json");
export const revHidden = readJSON(REV_HIDDEN_FILE, {});
export const isHiddenReview = (p) => revHidden[p.url] === p.updated;
export function hideReview(url, updated, hide) {
  if (hide) revHidden[url] = updated; else delete revHidden[url];
  writeJSON(REV_HIDDEN_FILE, revHidden);
}
// Review requests, each with the local project that holds its repo (if any), so Claude can review it there.
export async function reviewsWithProjects() {
  const [list, local] = await Promise.all([ghCached("reviews", 60_000, () => reviewRequests()), localRepos()]);
  const where = new Map(local.map(([project, repo, r]) => [r.repo, { project, localRepo: repo }]));
  return list.map((x) => ({ ...x, ...where.get(x.repo), hidden: isHiddenReview(x) }));
}
