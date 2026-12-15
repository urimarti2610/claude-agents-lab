// Dependabot setup from the platform templates.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gh, ghCached, ghFile, ghJSON, ghLogin } from "./gh.mjs";
import { gitLong } from "./git.mjs";
import { L } from "./i18n.mjs";
import { projectTarget } from "./projects.mjs";

// Same result as `pnpm dependabot-sync --apply` there, for one repo: settings now, the two files in a PR.
// Only for repos of the signed-in GitHub account (its auto-merge workflow is not for other people's repos), and only when
// the templates repo can be read: CLAUDE_PANEL_DEPENDABOT_TEMPLATES=owner/repo, holding templates/dependabot.
const PLATFORM = process.env.CLAUDE_PANEL_DEPENDABOT_TEMPLATES || "urimarti2610/platform";
const DEPENDABOT_BRANCH = "chore/dependabot-platform";
export const DEFAULT_CHECKS = "pnpm run --if-present build && pnpm run --if-present test";
export async function dependabotSetup(r) {
  return ghCached("dbs:" + r.repo, 600_000, async () => {
    if (r.repo.split("/")[0].toLowerCase() !== (await ghLogin()).toLowerCase()) return { mine: false };
    const templates = await ghCached("dbt", 3_600_000, () => ghFile(PLATFORM, "templates/dependabot/dependabot.yml"));
    if (!templates) return { mine: false };
    const names = async (dir) => {
      try { return (await ghJSON(["api", `repos/${r.repo}/contents${dir ? "/" + dir : ""}?ref=${encodeURIComponent(r.defaultBranch)}`])).map((x) => x.name); } catch { return []; }
    };
    // The pnpm project: at the root, or else in a folder up to two levels down (this repo keeps it in panel/).
    const lockDir = async () => {
      try {
        const t = await ghJSON(["api", `repos/${r.repo}/git/trees/${encodeURIComponent(r.defaultBranch)}?recursive=1`]);
        const dirs = (t.tree || []).map((x) => x.path).filter((p) => /(^|\/)pnpm-lock\.yaml$/.test(p) && !p.includes("node_modules/"))
          .map((p) => path.posix.dirname(p)).map((d) => (d === "." ? "" : d)).filter((d) => d.split("/").length <= 2 || d === "");
        return dirs.sort((a, b) => (a ? a.split("/").length : 0) - (b ? b.split("/").length : 0) || a.localeCompare(b))[0] ?? null;
      } catch { return null; }
    };
    const [root, workflows, cfg, prUrl] = await Promise.all([
      names(""), names(".github/workflows"), ghFile(r.repo, ".github/dependabot.yml", r.defaultBranch),
      gh(["pr", "list", "-R", r.repo, "--head", DEPENDABOT_BRANCH, "--state", "open", "--json", "url", "-q", ".[0].url"]).then((x) => x.trim(), () => ""),
    ]);
    return {
      mine: true, installed: !!cfg?.includes(`Managed by ${PLATFORM}`), prUrl: prUrl || null,
      ...(await (async () => { const dir = root.includes("pnpm-lock.yaml") ? "" : await lockDir(); return { pnpm: dir !== null, pnpmDir: dir || "" }; })()),
      deploy: workflows.includes("deploy.yml"), defaultChecks: DEFAULT_CHECKS,
    };
  });
}
// The two files, rendered like platform's scripts/dependabot-sync.mjs does with no per-repo additions.
async function dependabotFiles({ checks, deploy, dir = "" }) {
  const [cfg, caller] = await Promise.all(["dependabot.yml", "dependabot-automerge.yml"].map((f) => ghFile(PLATFORM, `templates/dependabot/${f}`)));
  if (!cfg || !caller) throw new Error(L("dependabot.cant_read_templates_p", { p: PLATFORM }));
  // A project in a sub-folder: Dependabot's npm entry and the checks job both point there.
  const withLines = [`      checks: ${JSON.stringify(checks)}`, dir && `      working-directory: ${dir}`, deploy && `      deploy-workflow: "deploy.yml"`].filter(Boolean);
  const npmDir = (y) => (dir ? y.replace(/(package-ecosystem: npm[^\n]*\n\s*directory: )\/\n/, `$1/${dir}\n`) : y);
  return {
    ".github/dependabot.yml": npmDir(cfg).replace("{{NPM_GROUPS}}", "").replace("{{ACTIONS_DIRECTORIES}}", "    directory: /").replace("{{EXTRA_UPDATES}}", ""),
    ".github/workflows/dependabot.yml": caller.replace("{{WITH}}", `    with:\n${withLines.join("\n")}\n`),
  };
}
export async function dependabotApply(project, repoName, r, { checks, deploy }) {
  const st = await dependabotSetup(r);
  if (!st.mine) throw new Error(L("dependabot.only_repos_github_account"));
  if (!st.pnpm) throw new Error(L("dependabot.r_no_pnpm_lock_yaml", { r: r.repo, b: r.defaultBranch }));
  const files = await dependabotFiles({ checks, deploy: deploy && st.deploy, dir: st.pnpmDir });
  // Repo settings, as the sync script sets them. One that fails (an org policy, say) does not stop the rest.
  const notes = [];
  for (const [what, args] of [
    ["Dependabot alerts", ["api", "-X", "PUT", `repos/${r.repo}/vulnerability-alerts`]],
    ["Dependabot security updates", ["api", "-X", "PUT", `repos/${r.repo}/automated-security-fixes`]],
    ["Actions may approve PRs", ["api", "-X", "PUT", `repos/${r.repo}/actions/permissions/workflow`, "-f", "default_workflow_permissions=read", "-F", "can_approve_pull_request_reviews=true"]],
    ["label needs-review", ["label", "create", "needs-review", "-R", r.repo, "--color", "D93F0B", "--description", "Dependabot: a human must review", "--force"]],
  ]) {
    try { await gh(args); } catch (e) { notes.push(`${what}: ${e.message}`); }
  }
  // pnpm/action-setup in the checks job takes pnpm's version from package.json; without it the job fails.
  const pkg = await ghFile(r.repo, (st.pnpmDir ? st.pnpmDir + "/" : "") + "package.json", r.defaultBranch);
  if (pkg && !/"packageManager"\s*:\s*"pnpm@/.test(pkg)) notes.push(L("dependabot.add_packagemanager_pnpm_f_without", { f: (st.pnpmDir ? st.pnpmDir + "/" : "") + "package.json" }));
  const secrets = await gh(["secret", "list", "--app", "dependabot", "-R", r.repo]).catch(() => "");
  if (!secrets.split("\n").some((l) => l.startsWith("PACKAGES_READ_TOKEN"))) {
    notes.push(L("dependabot.packages_read_token_secret_missing", { r: r.repo }));
  }
  // The files go in a PR made from a temporary worktree of the default branch: the project's folder is not touched.
  const { target } = projectTarget(project, repoName);
  const base = r.defaultBranch;
  await gitLong(target.path, "fetch", "origin", base);
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), "claude-panel-dependabot-"));
  try {
    await gitLong(target.path, "worktree", "add", "-B", DEPENDABOT_BRANCH, wt, `origin/${base}`);
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true });
      fs.writeFileSync(path.join(wt, file), content);
    }
    await gitLong(wt, "add", ...Object.keys(files));
    if (!await gitLong(wt, "status", "--porcelain")) return { prUrl: st.prUrl, notes, upToDate: true };
    await gitLong(wt, "commit", "-m", "ci: Dependabot setup from platform");
    await gitLong(wt, "push", "-f", "-u", "origin", DEPENDABOT_BRANCH);
  } finally {
    try { await gitLong(target.path, "worktree", "remove", "--force", wt); } catch {}
    fs.rmSync(wt, { recursive: true, force: true });
  }
  const body = [
    `Dependabot setup from \`${PLATFORM}\` (\`templates/dependabot\`), opened from the Claude panel:`,
    "",
    `Checks: \`${checks}\`${st.pnpmDir ? ` in \`${st.pnpmDir}/\`` : ""}${deploy && st.deploy ? ". After a merge: dispatches `deploy.yml`." : "."}`,
  ].join("\n");
  const prUrl = st.prUrl || (await gh(["pr", "create", "-R", r.repo, "--base", base, "--head", DEPENDABOT_BRANCH, "--title", "ci: Dependabot setup from platform", "--body", body])).trim();
  return { prUrl, notes };
}
