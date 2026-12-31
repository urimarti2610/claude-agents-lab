#!/usr/bin/env node
// A panel to look at while working on it: a throwaway home with invented projects, tasks, PRs and tickets, and stand-ins for
// `claude`, `gh` and Jira. It never touches your own tasks, your projects or the network, and it doesn't update itself.
//   node panel/server/testing/demo.mjs [port] [role]     role: solo (default), dev, qa, em or pm
// DEMO_FULL=1 adds a project with every case of the GitHub tab. Each change asked of GitHub is written to gh.json.log in the
// throwaway home (its path is printed), and while gh.json.down exists there `gh` fails as if there was no network.
// Reload the page after changing web/; start it again after changing server/. Ctrl+C removes everything it made.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CREWS, DOCS, FULL, JIRA, PROJECTS, TASKS } from "./demo-data.mjs";
import { SITE, demoFetch } from "./demo-jira.mjs";

const PORT = Number(process.argv[2]) || 4790, ROLE = process.argv[3] || "solo";
if (PORT === 4777) { console.error("4777 is the installed panel's port: pick another one"); process.exit(1); }
const here = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "claude-panel-demo-")), DEV = path.join(HOME, "dev"), DATA = path.join(HOME, ".local/share/claude-panel");
process.on("exit", () => fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 3 }));

// Nothing of the real session or panel gets in: INVOCATION_ID would make a restart restart the installed one.
for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|GH_|GITHUB_|GIT_|INVOCATION_ID)/.test(k)) delete process.env[k];
const bin = path.join(HOME, "bin");
Object.assign(process.env, {
  HOME, PATH: bin + path.delimiter + process.env.PATH, CLAUDE_PANEL_DEV: DEV, CLAUDE_PANEL_PORT: String(PORT), CLAUDE_PANEL_NO_UPDATE: "1", CLAUDE_PANEL_NO_LIMITS: "1",
  DEMO_GH: path.join(HOME, "gh.json"), FAKE_TAILSCALE: path.join(HOME, "tailscale.json"), FAKE_CLAUDE_ACTS: path.join(HOME, "acts.json"),
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "demo", GIT_AUTHOR_EMAIL: "demo@example.com", GIT_COMMITTER_NAME: "demo", GIT_COMMITTER_EMAIL: "demo@example.com",
});
globalThis.fetch = demoFetch;

const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data)); };
for (const [name, from] of [["claude", "fake-claude.cjs"], ["gh", "demo-gh.cjs"], ["tailscale", "fake-tailscale.cjs"]]) { write(path.join(bin, name), fs.readFileSync(path.join(here, from), "utf8")); fs.chmodSync(path.join(bin, name), 0o755); }

// The projects: real git repos, so branches and changes are read as always.
const repos = {};
for (const p of [...PROJECTS, ...(process.env.DEMO_FULL ? [FULL] : [])]) for (const r of p.repos) {
  const dir = path.join(DEV, p.name, r.name), full = (p === FULL ? "demo/" : "acme/") + (r.name || p.name), git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  write(path.join(dir, "README.md"), `# ${r.name || p.name}\n`);
  write(path.join(dir, "package.json"), JSON.stringify({ name: r.name || p.name, scripts: { test: "node --test", build: "node build.mjs" } }, null, 2));
  if (r.claudeMd) write(path.join(dir, "CLAUDE.md"), `# ${r.name || p.name}\n\n- Escribe en español, con frases cortas.\n- Pasa los tests antes de dar algo por hecho.\n`);
  if (r.pnpm) write(path.join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  if (r.e2e) write(path.join(dir, "playwright.config.ts"), "export default {};\n");
  if (r.skill) write(path.join(dir, ".claude/skills", r.skill, "SKILL.md"), `---\nname: ${r.skill}\ndescription: Demo\n---\n`);
  if (r.checks) write(path.join(dir, ".claude/quality.json"), { standards: r.checks });
  for (let i = 0; i < (r.changes || 0); i++) write(path.join(dir, `pagina-${i + 1}.md`), "Guardado\n");
  git("init", "-qb", "main"); git("add", "."); git("commit", "-qm", "Primer commit");
  // The full project really pushes (the Dependabot setup does): to a folder here, never to GitHub.
  const remote = p === FULL ? path.join(HOME, "github.com", full + ".git") : `https://github.com/${full}.git`;
  git("remote", "add", "origin", remote);
  if (p === FULL) { fs.mkdirSync(remote, { recursive: true }); execFileSync("git", ["init", "-q", "--bare", remote]); git("push", "-q", "origin", "main"); }
  for (let i = 0; i < (r.changes || 0); i++) write(path.join(dir, `pagina-${i + 1}.md`), "Sin guardar\n");
  repos[full] = { prs: (r.prs || []).map((x) => ({ ...x, url: `https://github.com/${full}/pull/${x.number}` })), runs: r.runs || [], alerts: r.alerts || [], issues: r.issues === null ? null : r.issues || [], code: r.code || [], secrets: r.secrets || [], branches: r.branches || [], release: r.release || null, off: r.off || {}, files: r.pnpm ? ["package.json", "pnpm-lock.yaml"] : [] };
}
write(process.env.FAKE_TAILSCALE, { status: { BackendState: "Running", Self: { DNSName: "pc.demo-net.ts.net.", UserID: 1 }, User: { 1: { LoginName: "marta@example.com" } }, CertDomains: ["pc.demo-net.ts.net"] } });
write(process.env.DEMO_GH, { repos, docs: DOCS, at: new Date().toISOString() });

write(path.join(HOME, ".config/claude-panel/config.json"), { onboarded: true, role: ROLE, sharedDoc: { cafe: "https://github.com/acme/docs/blob/main/cafe.md", academia: "https://github.com/acme/docs/blob/main/academia.md" } });
write(path.join(HOME, ".config/claude-panel/jira.json"), { site: SITE, email: "marta@example.com", token: "demo" });
write(path.join(DATA, "crews.json"), CREWS);
write(path.join(DATA, "jira-links.json"), Object.fromEntries(Object.entries(JIRA).map(([key, j]) => [j.project, key])));
write(process.env.FAKE_CLAUDE_ACTS, Object.fromEntries(TASKS.filter((t) => t.act).map((t) => [t.ask, t])));
TASKS.filter((t) => !t.act).forEach((t, i) => {
  const ts = Date.now() - t.hours * 3_600_000, id = `00000000-0000-4000-8000-00000000000${i}`;
  write(path.join(DATA, "chats", id + ".json"), { id, project: t.project, cwd: path.join(DEV, t.project), title: t.title, titleManual: true, mode: "default", created: ts - 900_000, updated: ts, status: "idle", activity: "",
    costUsd: 0.2, turns: 1, asks: [{ ts: ts - 900_000, text: t.ask }], pending: null, archived: !!t.archived, sdkSessionId: null, lastReply: t.reply,
    log: [{ t: "user", ts: ts - 900_000, text: t.ask }, { t: "claude", ts: ts - 1000, text: t.reply }], ...(t.jiraKey && { jiraKey: t.jiraKey }), ...(t.delivery && { delivery: t.delivery }) });
});

for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => setTimeout(() => process.exit(0), 50));
await import("../../server.mjs");

// The documents first, so the team's workflow is there from the start; then the tasks that are busy.
const { projectContext, sharedDoc } = await import("../project-context.mjs");
const { refreshProjectTeams } = await import("../teams.mjs");
for (const p of ["cafe", "academia"]) await projectContext.sync(p, sharedDoc(p)).catch((e) => console.error(p, e.message));
refreshProjectTeams();
const { projectsNow } = await import("../projects.mjs");
const { createChat } = await import("../new-chat.mjs");
const { send } = await import("../messages.mjs");
const list = await projectsNow();
for (const t of TASKS.filter((x) => x.act)) {
  const chat = createChat(list.find((p) => p.name === t.project), t.title, "default", t.jiraKey ? { jiraKey: t.jiraKey } : {});
  send(chat, t.ask);
}
console.log(`Demo (${ROLE}): http://127.0.0.1:${PORT}`);
if (process.env.DEMO_FULL) console.log("gh: " + process.env.DEMO_GH);
