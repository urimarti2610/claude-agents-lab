// GitHub, Dependabot, Copilot and review requests.
import { JIRA_ISSUE_RE } from "../../jira.mjs";
import { chats } from "../chats.mjs";
import { mergeOrQueue, watchAutoMerge } from "../auto-merge.mjs";
import { copilotRequest, copilotReview, copilotToClaude } from "../copilot-panel.mjs";
import { handOver } from "../delivery-flow.mjs";
import { DEFAULT_CHECKS, dependabotApply } from "../dependabot.mjs";
import { gh, ghCache, updateBranchArgs } from "../gh.mjs";
import { repoBar } from "../git-state.mjs";
import { REMOTE_BRANCH_RE } from "../git.mjs";
import { githubForProject, prDetail, projectRepo } from "../github.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { prCards } from "../qa-panel.mjs";
import { hideReview, reviewsWithProjects } from "../reviews.mjs";
import { signalsSoon } from "../signals.mjs";
import { jiraMerged } from "../status-panel.mjs";
import { myRole } from "../teams.mjs";
import { short } from "../util.mjs";

const product = () => myRole() === "pm"; // sees nothing of GitHub, so it isn't even asked

export const get = {
  async "/api/repos"({ res, url }) {
    const q = (k) => String(url.searchParams.get(k) || ""), chat = q("chat") ? chats.get(q("chat")) : null;
    if (q("chat") && !chat) return sendJSON(res, 404, { error: L("common.task_not_found") });
    try { return sendJSON(res, 200, await repoBar(chat ? chat.project : q("project"), chat, q("repo"), url.searchParams.has("full") && !product())); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
  async "/api/gh"({ res, url }) {
    const project = String(url.searchParams.get("project") || "");
    if (product()) return sendJSON(res, 200, { project, repo: "", repos: [] });
    try {
      return sendJSON(res, 200, await githubForProject(project, String(url.searchParams.get("repo") || ""), url.searchParams.has("fresh")));
    } catch (e) {
      return sendJSON(res, 200, { error: short(e.message, 300) });
    }
  },
  async "/api/reviews"({ res }) {
    if (product()) return sendJSON(res, 200, { reviews: [] });
    try { return sendJSON(res, 200, { reviews: await reviewsWithProjects() }); }
    catch (e) { return sendJSON(res, 200, { reviews: [], error: short(e.message, 300) }); }
  },
  async "/api/gh/pr"({ res, url }) {
    const number = Number(url.searchParams.get("number"));
    try {
      const r = await projectRepo(String(url.searchParams.get("project") || ""), String(url.searchParams.get("repo") || ""));
      if (!r || !Number.isInteger(number) || number < 1) return sendJSON(res, 400, { error: L("github.invalid_pr") });
      return sendJSON(res, 200, await prDetail(r.repo, number));
    } catch (e) {
      return sendJSON(res, 502, { error: short(e.message, 300) });
    }
  },
  // A task's PRs in full (urls=a,b), as a ticket shows them: state, checks, reviews, comments and what the panel can do with them.
  async "/api/gh/prs"({ res, url }) {
    if (product()) return sendJSON(res, 200, { prs: [] });
    const urls = String(url.searchParams.get("urls") || "").split(",").filter(Boolean).slice(0, 10);
    try { return sendJSON(res, 200, { prs: await prCards(String(url.searchParams.get("project") || ""), urls, url.searchParams.has("fresh")) }); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  async "/api/gh/copilot"({ res, url }) {
    const number = Number(url.searchParams.get("number"));
    try {
      const r = await projectRepo(String(url.searchParams.get("project") || ""), String(url.searchParams.get("repo") || ""));
      if (!r || !Number.isInteger(number) || number < 1) return sendJSON(res, 400, { error: L("github.invalid_pr") });
      const st = await copilotReview(r.repo, number);
      return sendJSON(res, 200, { ...st, comments: undefined });
    } catch (e) {
      return sendJSON(res, 502, { error: short(e.message, 300) });
    }
  },
};

export const post = {
  async "/api/reviews/hide"({ res, body }) {
    const u = String(body.url || ""), updated = String(body.updated || "");
    if (!/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(u) || (body.hide !== false && !updated)) return sendJSON(res, 400, { error: L("github.invalid_pr") });
    hideReview(u, updated, body.hide !== false);
    return sendJSON(res, 200, { ok: true });
  },
  // GitHub actions from the panel. Each one is a click by the person; nothing here runs on its own.
  async "/api/gh/*"({ res, parts, body }) {
    try {
      const project = String(body.project || "");
      const r = await projectRepo(project, String(body.repo || ""));
      if (!r) return sendJSON(res, 400, { error: L("github.project_no_github_repo") });
      const number = Number(body.number);
      const okNumber = Number.isInteger(number) && number > 0;
      res.once("finish", () => { if (res.statusCode === 200) signalsSoon(project); }); // what the page with every project says of it
      if (parts[2] === "merge") {
        const method = String(body.method || "");
        if (!okNumber) return sendJSON(res, 400, { error: L("github.invalid_pr") });
        if (!r.methods.includes(method)) return sendJSON(res, 400, { error: L("github.merge_type_not_allowed_repo") });
        if (body.admin && !r.canBypass) return sendJSON(res, 403, { error: L("github.only_repo_admin_can_bypass") });
        // The repo may want the branch up to date first: then it is updated and left to GitHub's auto-merge.
        const done = await mergeOrQueue(r, number, { method, deleteBranch: !!body.deleteBranch, admin: !!body.admin, auto: !!body.auto });
        ghCache.clear();
        const key = String(body.jiraKey || "");
        if (!done.merged) {
          if (done.auto) watchAutoMerge(project, String(body.repo || ""), r.repo, number, JIRA_ISSUE_RE.test(key) ? key : "");
          return sendJSON(res, 200, { ok: true, merged: false, updated: !!done.updated, auto: !!done.auto, jiraKey: key || null });
        }
        // Close the loop: the Jira issue named in the PR moves on, as far as the team's workflow says.
        let jiraStatus = null, jiraNote = null, jiraError = null;
        if (key && JIRA_ISSUE_RE.test(key)) {
          try { const m = await jiraMerged(project, key); jiraStatus = m.status || null; jiraNote = m.note || null; } catch (e) { jiraError = short(e.message, 200); }
        }
        for (const c of chats.values()) if (c.delivery?.prs?.some((p) => p.repo === r.repo && p.number === number)) handOver(c);
        return sendJSON(res, 200, { ok: true, merged: true, jiraKey: key || null, jiraStatus, jiraNote, jiraError });
      }
      if (parts[2] === "ready") {
        if (!okNumber) return sendJSON(res, 400, { error: L("github.invalid_pr") });
        await gh(["pr", "ready", String(number), "-R", r.repo]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "rerun") {
        const id = String(body.runId || "");
        if (!/^\d{1,20}$/.test(id)) return sendJSON(res, 400, { error: L("github.invalid_run") });
        await gh(["run", "rerun", id, "-R", r.repo, ...(body.failedOnly ? ["--failed"] : [])]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "close") {
        if (!okNumber) return sendJSON(res, 400, { error: L("github.invalid_pr") });
        const comment = short(String(body.comment || ""), 2000).trim();
        await gh(["pr", "close", String(number), "-R", r.repo, ...(comment ? ["--comment", comment] : [])]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "issue-close") {
        if (!okNumber) return sendJSON(res, 400, { error: L("github.invalid_issue") });
        const comment = short(String(body.comment || ""), 2000).trim();
        await gh(["issue", "close", String(number), "-R", r.repo, ...(comment ? ["--comment", comment] : [])]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "issue-create") {
        const title = String(body.title || "").trim();
        const text = String(body.body || "").trim();
        if (!title || title.length > 256 || /[\r\n]/.test(title)) return sendJSON(res, 400, { error: L("github.give_title_one_line") });
        if (text.length > 20_000) return sendJSON(res, 400, { error: L("github.description_too_long") });
        const out = (await gh(["issue", "create", "-R", r.repo, "--title", title, "--body", text])).trim();
        ghCache.clear();
        const url = out.split(/\s+/).find((x) => /^https:\/\/github\.com\/.+\/issues\/\d+$/.test(x)) || "";
        return sendJSON(res, 200, { ok: true, url, number: Number(url.split("/").pop()) || null });
      }
      if (parts[2] === "issue-assign") {
        // Before giving an issue to Claude: assign it to you, like a Jira issue. Best effort on the page's side.
        if (!okNumber) return sendJSON(res, 400, { error: L("github.invalid_issue") });
        await gh(["issue", "edit", String(number), "-R", r.repo, "--add-assignee", "@me"]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "branch-delete") {
        // Several at once; each one is checked, and the default branch is never touched.
        const names = Array.isArray(body.branches) ? body.branches.map(String) : [];
        if (!names.length || names.length > 100 || names.some((b) => !REMOTE_BRANCH_RE.test(b) || b === r.defaultBranch)) return sendJSON(res, 400, { error: L("github.invalid_branch") });
        const failed = [];
        for (const b of names) {
          try { await gh(["api", "-X", "DELETE", `repos/${r.repo}/git/refs/heads/${b.split("/").map(encodeURIComponent).join("/")}`]); }
          catch (e) { failed.push(`${b}: ${short(e.message, 120)}`); }
        }
        ghCache.clear();
        return sendJSON(res, 200, { ok: true, deleted: names.length - failed.length, failed });
      }
      if (parts[2] === "codeql") {
        // CodeQL "default setup": GitHub picks the languages and runs it on push and PRs. Needs admin.
        await gh(["api", "-X", "PATCH", `repos/${r.repo}/code-scanning/default-setup`, "-f", "state=configured"]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "secret-scanning") {
        await gh(["api", "-X", "PATCH", `repos/${r.repo}`, "-f", "security_and_analysis[secret_scanning][status]=enabled", "-f", "security_and_analysis[secret_scanning_push_protection][status]=enabled"]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "copilot-review") {
        if (!okNumber) return sendJSON(res, 400, { error: L("github.invalid_pr") });
        const st = await copilotRequest(r.repo, number);
        return sendJSON(res, 200, { ok: true, ...st, comments: undefined });
      }
      if (parts[2] === "copilot-claude") {
        if (!okNumber) return sendJSON(res, 400, { error: L("github.invalid_pr") });
        const c = typeof body.chat === "string" ? chats.get(body.chat) : null;
        if (!c || c.project !== project) return sendJSON(res, 404, { error: L("common.task_not_found") });
        if (c.archived) return sendJSON(res, 409, { error: L("common.archived_reactivate_write") });
        return sendJSON(res, 200, { ok: true, ...(await copilotToClaude(c, r.repo, number)) });
      }
      if (parts[2] === "update-branch") {
        // Brings the base branch into the PR branch (a merge commit), the same as GitHub's "Update branch".
        if (!okNumber) return sendJSON(res, 400, { error: L("github.invalid_pr") });
        await gh(updateBranchArgs(r.repo, number), { timeout: 60_000 });
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "dependabot") {
        const checks = String(body.checks || "").trim() || DEFAULT_CHECKS;
        if (checks.length > 500 || /[\r\n]/.test(checks)) return sendJSON(res, 400, { error: L("github.checks_must_single_line") });
        const out = await dependabotApply(project, String(body.repo || ""), r, { checks, deploy: !!body.deploy });
        ghCache.clear();
        return sendJSON(res, 200, { ok: true, ...out });
      }
      if (parts[2] === "alerts") {
        // Turns Dependabot alerts on (needs admin on the repo). Turning them off stays on GitHub.
        await gh(["api", "-X", "PUT", `repos/${r.repo}/vulnerability-alerts`]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "autofix") {
        // Dependabot security updates: GitHub opens the fix PRs itself.
        await gh(["api", "-X", body.enable ? "PUT" : "DELETE", `repos/${r.repo}/automated-security-fixes`]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true, autoFix: !!body.enable });
      }
    } catch (e) {
      return sendJSON(res, 502, { error: short(e.message, 300) });
    }
    return sendJSON(res, 404, { error: "not found" });
  },
};
