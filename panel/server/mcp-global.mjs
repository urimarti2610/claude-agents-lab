// MCP servers for the whole account.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { catalogCache, mcpAllCache, setMcpAllCache, toolPrefs } from "./caches.mjs";
import { runtime } from "./chats.mjs";
import { L } from "./i18n.mjs";
import { CLAUDE } from "./system.mjs";
import { withProbe } from "./tools.mjs";
import { readJSON, short } from "./util.mjs";

// Chats in a folder Claude Code has no switches for yet (a git worktree copy) still follow the project.
export function applyMcpOff(chat, q) {
  const off = toolPrefs[chat.project]?.mcpOff;
  if (!off?.length) return;
  q.initializationResult()
    .then(() => q.mcpServerStatus())
    .then((st) => { for (const s of st) if (off.includes(s.name) && s.status !== "disabled") q.toggleMcpServer(s.name, false).catch(() => {}); })
    .catch(() => {});
}

// "Off everywhere" = deniedMcpServers in ~/.claude/settings.json: Claude Code merges it from every source, so it blocks
// the server in every folder, claude.ai connectors included, and taking it out of the list undoes it.
// "Uninstall" = `claude mcp remove -s user`, only for servers you added yourself (user scope). claude.ai connectors
// are removed on claude.ai, and plugin ones with /plugin.
const USER_SETTINGS = path.join(os.homedir(), ".claude", "settings.json");
const mcpNorm = (s) => String(s).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, ""); // same as usage.mjs
const deniedMcp = () => (readJSON(USER_SETTINGS, {}).deniedMcpServers || []).map((d) => d.serverName).filter(Boolean);
export async function mcpAll(fresh) {
  if (fresh || !mcpAllCache || Date.now() - mcpAllCache.t > 10 * 60_000) {
    const list = await withProbe(os.homedir(), async (q) => (await q.mcpServerStatus()).map((s) => ({ name: s.name, source: s.source || s.scope || "" })));
    setMcpAllCache({ t: Date.now(), list });
  }
  const off = deniedMcp();
  // A denied server no longer shows up in Claude Code: keep it in the list so it can be turned back on.
  const list = mcpAllCache.list.filter((m) => !off.includes(m.name)).map((m) => ({ ...m, key: mcpNorm(m.name), off: false }));
  for (const name of off) list.push({ name, key: mcpNorm(name), source: name.startsWith("claude.ai ") ? "claudeai" : "", off: true });
  return list;
}
export async function setMcpGlobal(key, action) {
  if (!key || key.length > 200) throw new Error(L("common.invalid_name"));
  const m = (await mcpAll()).find((x) => x.key === mcpNorm(key) || x.name === key);
  if (!m) throw new Error(L("mcp.cant_find_mcp_server"));
  if (action === "off" || action === "on") {
    const cur = readJSON(USER_SETTINGS, {});
    const rest = (cur.deniedMcpServers || []).filter((d) => d.serverName !== m.name);
    cur.deniedMcpServers = action === "off" ? [...rest, { serverName: m.name }] : rest;
    if (!cur.deniedMcpServers.length) delete cur.deniedMcpServers;
    fs.mkdirSync(path.dirname(USER_SETTINGS), { recursive: true });
    fs.writeFileSync(USER_SETTINGS + ".tmp", JSON.stringify(cur, null, 2) + "\n");
    fs.renameSync(USER_SETTINGS + ".tmp", USER_SETTINGS);
    // Tasks already running stop using it now; new ones read the settings.
    if (action === "off") for (const r of runtime.values()) { try { r.q?.toggleMcpServer(m.name, false).catch(() => {}); } catch {} }
  } else if (action === "remove") {
    if (m.source !== "user") throw new Error(m.source === "claudeai" ? L("mcp.claude_ai_connectors_removed_claude") : L("mcp.didnt_add_server_turn_off"));
    await new Promise((ok, ko) => execFile(CLAUDE || "claude", ["mcp", "remove", "-s", "user", "--", m.name], { timeout: 30_000, encoding: "utf8" },
      (err, _o, stderr) => (err ? ko(new Error(short(stderr || err.message, 300))) : ok())));
  } else throw new Error(L("common.invalid_action"));
  setMcpAllCache(null); catalogCache.clear();
  return { name: m.name };
}
