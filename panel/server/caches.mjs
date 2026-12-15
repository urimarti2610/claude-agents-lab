// What the panel remembers of Claude's lists (tools, models, styles, commands, usage) and each project's switched-off tools.
import path from "node:path";
import { DATA } from "./config.mjs";
import { readJSON } from "./util.mjs";

// Everything is on globally; a project only stores what it switches off.
// - MCP: saved by Claude Code itself (toggleMcpServer = what /mcp does) per folder in ~/.claude.json,
//   so `claude` in a terminal there loads the same. A switched-off server never starts.
// - Plugins: enabledPlugins in each folder's .claude/settings.local.json (never committed).
// - Skills: panel chats only, through the SDK `skills` allow-list.
// A workspace applies it to its root and to every repo inside.
export const TOOLS_FILE = path.join(DATA, "tools.json");
export const toolPrefs = readJSON(TOOLS_FILE, {}); // project -> { mcpOff: [], skillsOff: [], skillsOn: [] }
export const catalogCache = new Map(); // project path -> { t, data }
export let mcpAllCache = null;
// The models this Claude Code offers (as in /model), read once an hour from an idle process: no model call.
export let modelsCache = { t: 0, data: null, inflight: null };
// Output styles of a folder (as /output-style lists them), from the running session or an idle probe (cached 10 min).
export const stylesCache = new Map(); // cwd -> { t, data, inflight }

// /commands and skills of a folder, for the autocomplete in the box: from the running session, or an idle probe (cached 10 min).
export const commandsCache = new Map(); // cwd -> { t, data, inflight }

export let usageCache = { t: 0, data: null, inflight: null };
export const setMcpAllCache = (v) => (mcpAllCache = v);
export const setModelsCache = (v) => (modelsCache = v);
export const setUsageCache = (v) => (usageCache = v);
