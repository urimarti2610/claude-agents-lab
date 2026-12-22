// MCP servers, plugins and skills of each project, on or off.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { freshClaude } from "./claude-update.mjs";
import { TOOLS_FILE, catalogCache, toolPrefs } from "./caches.mjs";
import { chats, runtime } from "./chats.mjs";
import { L } from "./i18n.mjs";
import { locate, projects } from "./projects.mjs";
import { CLAUDE } from "./system.mjs";
import { sessionPlugins } from "./teams.mjs";
import { readJSON, short, writeJSON } from "./util.mjs";

// Worktrees are left out: Claude Code reads their main repo's switches.
const projectPaths = (proj) => (proj.workspace ? [proj.path, ...proj.repos.filter((r) => !r.worktreeOf).map((r) => r.path)] : [proj.path]);

// An idle Claude Code in a folder, just to ask it things; no model call is made.
export async function withProbe(cwd, fn) {
  await freshClaude();
  const ac = new AbortController();
  let wake;
  const never = { async *[Symbol.asyncIterator]() { await new Promise((r) => (wake = r)); } };
  const q = query({ prompt: never, options: { cwd, settingSources: ["user", "project", "local"], plugins: sessionPlugins(locate(cwd).project), pathToClaudeCodeExecutable: CLAUDE, abortController: ac, persistSession: false } });
  try {
    await q.initializationResult();
    return await fn(q);
  } finally {
    wake?.();
    ac.abort();
  }
}

// A few at a time: each probe is a whole Claude Code process.
async function eachLimited(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e })); }
  }));
  return out;
}

const pluginState = (dir, name) => {
  const local = readJSON(path.join(dir, ".claude", "settings.local.json"), {}).enabledPlugins || {};
  const shared = readJSON(path.join(dir, ".claude", "settings.json"), {}).enabledPlugins || {};
  return name in local ? !!local[name] : name in shared ? !!shared[name] : undefined;
};

// Server name as it appears in tool names (mcp__<key>__tool), the way Claude Code normalizes it.
const mcpKey = (name) => name.replace(/[^a-zA-Z0-9_-]/g, "_");

export async function toolCatalog(projectName, fresh) {
  const proj = projects().find((p) => p.name === projectName);
  if (!proj) throw new Error(L("common.unknown_project"));
  let hit = catalogCache.get(proj.path);
  if (fresh || !hit || Date.now() - hit.t > 10 * 60_000) {
    const data = await withProbe(proj.path, async (q) => {
      // Remote servers are still connecting right after start; give them a moment so their tools count.
      let st = await q.mcpServerStatus();
      for (const end = Date.now() + 10_000; st.some((s) => s.status === "pending") && Date.now() < end; st = await q.mcpServerStatus()) await new Promise((r) => setTimeout(r, 500));
      const [cmds, ctx] = await Promise.all([q.supportedCommands(), q.getContextUsage({ detail: "summary" }).catch(() => null)]);
      // What each server puts in the context window: its tool schemas (deferred ones only once searched) and instructions.
      const cost = {};
      for (const t of ctx?.mcpTools || []) {
        const c = (cost[t.serverName] ||= { tokens: 0, deferred: 0 });
        c[t.isLoaded === false ? "deferred" : "tokens"] += t.tokens;
      }
      for (const i of ctx?.mcpInstructions || []) (cost[mcpKey(i.serverName)] ||= { tokens: 0, deferred: 0 }).tokens += i.tokens;
      // A skill only puts its name and description in the context until it is used.
      const skillTok = new Map((ctx?.skills?.skillFrontmatter || []).map((x) => [x.name, x.tokens]));
      return {
        mcp: st.map((s) => ({ name: s.name, status: s.status, source: s.source || s.scope || "", type: s.config?.type || "", tools: s.tools?.length || 0, ...cost[mcpKey(s.name)] })),
        skills: cmds.filter((c) => !c.builtin).map((c) => ({ name: c.name, description: short(c.description || "", 160), tokens: skillTok.get(c.name) })),
      };
    });
    hit = { t: Date.now(), data };
    catalogCache.set(proj.path, hit);
    // Skills installed since the last look stay on: the allow-list is everything minus what was switched off.
    const pref = toolPrefs[proj.name];
    if (pref?.skillsOff?.length) {
      pref.skillsOn = data.skills.map((x) => x.name).filter((n) => !pref.skillsOff.includes(n));
      writeJSON(TOOLS_FILE, toolPrefs);
    }
  }
  const pref = toolPrefs[proj.name] || {};
  const globalPlugins = readJSON(path.join(os.homedir(), ".claude", "settings.json"), {}).enabledPlugins || {};
  const cat = {
    project: proj.name, workspace: !!proj.workspace, folders: projectPaths(proj).length, checked: hit.t,
    mcp: hit.data.mcp.map((m) => ({ ...m, enabled: m.status !== "disabled" && !(pref.mcpOff || []).includes(m.name) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    plugins: Object.keys(globalPlugins).sort().map((name) => {
      const here = pluginState(proj.path, name);
      return { name, global: !!globalPlugins[name], enabled: here ?? !!globalPlugins[name] };
    }),
    skills: hit.data.skills.map((x) => ({ ...x, enabled: !(pref.skillsOff || []).includes(x.name) })).sort((a, b) => a.name.localeCompare(b.name)),
  };
  return cat;
}

export async function setTool(projectName, kind, name, enabled) {
  const proj = projects().find((p) => p.name === projectName);
  if (!proj) throw new Error(L("common.unknown_project"));
  if (!name || name.length > 200) throw new Error(L("common.invalid_name"));
  const pref = (toolPrefs[proj.name] ||= {});
  const flip = (list) => (enabled ? (list || []).filter((n) => n !== name) : [...new Set([...(list || []), name])]);
  let failed = [];
  if (kind === "mcp") {
    // From a task's details the name comes as it appears in tool names (mcp__<key>__…): resolve the real one.
    const known = (await toolCatalog(proj.name)).mcp.map((m) => m.name);
    if (!known.includes(name)) name = known.find((n) => mcpKey(n) === name) || name;
    pref.mcpOff = flip(pref.mcpOff);
    const res = await eachLimited(projectPaths(proj), 3, (dir) => withProbe(dir, (q) => q.toggleMcpServer(name, enabled)));
    // A server that only exists in some folders (e.g. one added to a single repo) fails elsewhere: that's fine.
    failed = res.filter((x) => !x.ok).length === res.length ? [short(res[0].e?.message || "error", 200)] : [];
    for (const c of chats.values()) if (c.project === proj.name) runtime.get(c.id)?.q.toggleMcpServer(name, enabled).catch(() => {});
  } else if (kind === "plugin") {
    // settings.local.json is per folder, worktrees included.
    for (const dir of proj.workspace ? [proj.path, ...proj.repos.map((r) => r.path)] : [proj.path]) {
      const file = path.join(dir, ".claude", "settings.local.json");
      const cur = readJSON(file, {});
      cur.enabledPlugins = { ...(cur.enabledPlugins || {}), [name]: !!enabled };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(cur, null, 2) + "\n");
    }
  } else if (kind === "skill") {
    const all = (await toolCatalog(proj.name)).skills.map((x) => x.name); // before the change: reading it again may rewrite skillsOn
    pref.skillsOff = flip(pref.skillsOff);
    pref.skillsOn = all.filter((n) => !pref.skillsOff.includes(n));
  } else throw new Error(L("common.invalid_type"));
  writeJSON(TOOLS_FILE, toolPrefs);
  if (kind !== "skill") catalogCache.delete(proj.path);
  if (failed.length) throw new Error(failed[0]);
}
