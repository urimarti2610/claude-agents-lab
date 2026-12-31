// How much of this computer the teams that work by themselves may use, all of them together (Preferences → Tareas): how many
// Claudes at once, and for them and all they run (tests, browsers, servers) some of the cores and a ceiling of memory.
// On Linux the system keeps the ceiling (taskset and a systemd slice); elsewhere they only run with less priority.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chats } from "./chats.mjs";
import { panelConfig } from "./config.mjs";
import { readJSON } from "./util.mjs";

const run = promisify(execFile), GB = 2 ** 30, LINUX = process.platform === "linux", SLICE = "claudeteams.slice";
const PART = { low: 0.25, normal: 0.5, high: 0.75 };
export const PC_LEVELS = Object.keys(PART);
export const pcLevel = () => (PC_LEVELS.includes(panelConfig.teamsPc) ? panelConfig.teamsPc : "normal");
const CORES = os.availableParallelism();

// A Claude at work with its tests takes about two cores and 3.5 GB.
export function shareOf(level, cores = CORES, memory = os.totalmem()) {
  const cpus = Math.max(1, Math.round(cores * PART[level])), mem = Math.round(memory * PART[level]);
  return { cpus, memory: mem, claudes: Math.max(1, Math.min(Math.floor(cpus / 2), Math.floor(mem / (3.5 * GB)))) };
}
// Apart, so a test can say how the computer is.
export const pc = {
  share: () => shareOf(pcLevel()),
  // Little left, whoever uses it: nothing new starts. On a Mac freemem() leaves out what can be freed, so it says nothing there.
  // `suite`: a whole test suite is running apart (crew-suite.mjs). The load is mostly its own, and nobody waits for it.
  tight: (suite = false) => (LINUX && os.freemem() < os.totalmem() * 0.1) || (!suite && os.loadavg()[0] > CORES * 2),
};

// ---- the ceiling ----
// What this computer has for it, tried once. CLAUDE_PANEL_NO_LIMITS=1: nothing (the tests, or a system where it gets in the way).
let can = null;
const works = (cmd, args) => run(cmd, args, { timeout: 5000 }).then(() => true, () => false);
const scope = (unit) => ["--user", "--scope", "--quiet", "--collect", `--slice=${SLICE}`, "--property=OOMPolicy=continue", ...(unit ? [`--unit=${unit}`] : []), "--"];
export async function limitTeams() {
  if (!LINUX || process.env.CLAUDE_PANEL_NO_LIMITS === "1") return (can = { taskset: false, scope: false });
  const { cpus, memory } = shareOf(pcLevel());
  can ||= { taskset: await works("taskset", ["-c", `0-${cpus - 1}`, "true"]), scope: await works("systemd-run", [...scope(), "true"]) };
  // Over the first line they go slower; at the second the system ends one of their processes, never one of yours.
  if (can.scope) await works("systemctl", ["--user", "set-property", "--runtime", SLICE, `MemoryHigh=${memory}`, `MemoryMax=${Math.round(memory * 1.15)}`, `MemorySwapMax=${2 * GB}`, "CPUWeight=20", "IOWeight=20"]);
  return can;
}
// What a panel that is no longer running left open: it would go on using the teams' part.
export async function endLeftovers() {
  if (!can?.scope) return;
  const { stdout } = await run("systemctl", ["--user", "list-units", "--type=scope", "--plain", "--no-legend", "claudeteam-*"], { timeout: 5000 }).catch(() => ({ stdout: "" }));
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const old = [...stdout.matchAll(/^(claudeteam-(\d+)-[\w-]+\.scope)/gm)].filter(([, , pid]) => !alive(Number(pid))).map((m) => m[1]);
  if (old.length) await works("systemctl", ["--user", "stop", ...old]);
}
/** A command as the teams run it. unit: a name for all it starts, to end it later. */
export function wrapFor(have, cpus, cmd, args, unit = "") {
  if (have?.taskset) [cmd, args] = ["taskset", ["-c", `0-${cpus - 1}`, cmd, ...args]];
  if (have?.scope) [cmd, args] = ["systemd-run", [...scope(unit), cmd, ...args]];
  return [cmd, args];
}
// `name`: for something long, so that a panel that starts again can end it (endLeftovers).
// It gets half of the teams' cores: the other half is for those who are working meanwhile.
export const longCpus = (cpus) => Math.max(1, Math.floor(cpus / 2));
export const teamWrap = (cmd, args, name = "") => wrapFor(can, name ? longCpus(shareOf(pcLevel()).cpus) : shareOf(pcLevel()).cpus, cmd, args, name && can?.scope ? unitName(name) : "");

let n = 0;
const unitName = (name = "") => `claudeteam-${process.pid}-${name && name + "-"}${Date.now().toString(36)}-${++n}`;
/** Opens a team's Claude (the SDK's spawnClaudeCodeProcess). What it leaves running ends with it. */
export function spawnTeamClaude({ command, args, cwd, env, signal }) {
  const unit = can?.scope ? unitName() : "";
  const [cmd, all] = wrapFor(can, shareOf(pcLevel()).cpus, command, args, unit);
  const child = spawn(cmd, all, { cwd, env, signal, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  try { os.setPriority(child.pid, 10); } catch {} // it may have ended already
  if (unit) child.on("exit", () => works("systemctl", ["--user", "stop", unit + ".scope"]));
  return child;
}

// ---- what each one doesn't need ----
// The account's own MCP servers that are programs: every Claude opens its copy of each (some 350 MB for two of them). A team
// goes without them; the project's own and the remote ones (claude.ai) stay.
export function mcpToSkip(cwd, project = "") {
  const all = readJSON(path.join(os.homedir(), ".claude.json"), {}), mine = readJSON(path.join(cwd, ".mcp.json"), {}).mcpServers || {};
  const own = new Set([mine, all.projects?.[cwd]?.mcpServers, all.projects?.[project]?.mcpServers].flatMap((x) => Object.keys(x || {})));
  return Object.entries(all.mcpServers || {}).filter(([name, s]) => s?.command && !own.has(name)).map(([serverName]) => ({ serverName }));
}

// Its temporary files: on disk (/tmp is often memory) and gone with the task. A short path, for the sockets some tools put there.
const TMP = path.join(os.homedir(), ".cache/claude-panel/tmp");
export const tmpOf = (chat) => path.join(TMP, chat.id.slice(0, 8));
export function teamTmp(chat) { const dir = tmpOf(chat); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); return dir; }
// Those of tasks that are archived or no longer exist.
export async function sweepTeamTmp() {
  const live = new Set([...chats.values()].filter((c) => !c.archived).map((c) => c.id.slice(0, 8)));
  const names = await fs.promises.readdir(TMP).catch(() => []);
  for (const name of names) if (!live.has(name)) await fs.promises.rm(path.join(TMP, name), { recursive: true, force: true, maxRetries: 2 }).catch(() => {});
}
