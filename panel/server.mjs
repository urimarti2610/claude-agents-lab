#!/usr/bin/env node
// Claude panel: talk to Claude Code per project from a local web page.
//
// Each "task" (chat) is one Claude Code session in a project folder, driven
// through the Claude Agent SDK in streaming-input mode, so you can keep
// writing while it works. Permission requests and Claude's questions are
// answered from the page. Chats persist on disk and resume after restarts.
//
// Listens only on 127.0.0.1. Every request must carry a matching Host header
// (blocks DNS rebinding); POSTs also need a same-origin Origin (if sent) and a
// JSON body (blocks cross-site form posts).

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { query, listSessions, getSessionMessages } from "@anthropic-ai/claude-agent-sdk";

const PORT = Number(process.env.CLAUDE_PANEL_PORT || 4777);
const DEV = process.env.CLAUDE_PANEL_DEV || path.join(os.homedir(), "dev");
const DATA = path.join(os.homedir(), ".local/share/claude-panel");
const CHATS = path.join(DATA, "chats");
const SPEND_FILE = path.join(DATA, "spend.json");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const BRANCH_RE = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,60}$/;
const IDLE_CLOSE_MS = 30 * 60 * 1000; // free the Claude process after 30 min idle
const MAX_LOG = 3000;
// Permission modes offered in the page (same as Shift+Tab in the terminal).
// bypassPermissions is deliberately not offered.
const MODES = new Set(["default", "acceptEdits", "plan", "auto"]);
const MODE_LABEL = { default: "Preguntar", acceptEdits: "Aceptar ediciones", plan: "Solo planificar", auto: "Auto" };

fs.mkdirSync(CHATS, { recursive: true });
// A stopped Claude process must never take the panel down with it.
process.on("unhandledRejection", (e) => console.error("unhandled:", e?.message || e));

function claudeBin() {
  try {
    return execFileSync("which", ["claude"], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}
const CLAUDE = claudeBin();

// ---------- helpers ----------

function git(cwd, ...args) {
  try {
    return { ok: true, out: execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "pipe"] }).trim() };
  } catch (e) {
    return { ok: false, out: (e.stderr || e.message || "").toString().trim() };
  }
}

let projectsCache = { t: 0, data: [] };
function projects() {
  if (Date.now() - projectsCache.t < 10_000) return projectsCache.data;
  const out = [];
  for (const name of fs.readdirSync(DEV).sort()) {
    const p = path.join(DEV, name);
    if (!fs.existsSync(path.join(p, ".git"))) continue;
    const ts = Number(git(p, "log", "-1", "--format=%ct").out) || 0;
    out.push({ name, path: p, branch: git(p, "branch", "--show-current").out, lastCommit: ts });
  }
  out.sort((a, b) => b.lastCommit - a.lastCommit);
  projectsCache = { t: Date.now(), data: out };
  return out;
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJSON(file, data) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

const spend = readJSON(SPEND_FILE, {});
function addSpend(usd) {
  if (!(usd > 0)) return;
  spend[today()] = (spend[today()] || 0) + usd;
  writeJSON(SPEND_FILE, spend);
}

const short = (s, n) => (s = String(s ?? "").replace(/\s+/g, " ").trim()).length > n ? s.slice(0, n - 1) + "…" : s;

// Text and icon for what a tool call is doing. Icons are drawn by the page.
function describeTool(name, inp = {}) {
  const file = path.basename(inp.file_path || inp.notebook_path || inp.path || "");
  switch (name) {
    case "Edit": case "MultiEdit": case "Write": case "NotebookEdit":
      return { icon: "pencil", text: `Editando ${file || "archivos"}` };
    case "Read": return { icon: "file", text: `Leyendo ${file || "archivos"}` };
    case "Bash": return { icon: "terminal", text: short(inp.description || inp.command, 90) };
    case "Grep": case "Glob": return { icon: "search", text: `Buscando ${short(inp.pattern, 50)}` };
    case "WebFetch": return { icon: "globe", text: `Leyendo ${short(inp.url, 70)}` };
    case "WebSearch": return { icon: "globe", text: `Buscando «${short(inp.query, 60)}»` };
    case "Agent": case "Task": return { icon: "agent", text: `Ayudante: ${short(inp.description || inp.prompt, 70)}` };
    case "TodoWrite": return { icon: "checklist", text: "Actualizando su lista de tareas" };
    case "AskUserQuestion": return { icon: "question", text: "Te hace una pregunta" };
    case "ExitPlanMode": return { icon: "checklist", text: "Te propone un plan" };
    default:
      if (name.startsWith("mcp__")) return { icon: "plug", text: name.split("__").slice(1).join(" · ").replace(/_/g, " ") };
      return { icon: "gear", text: name };
  }
}

// What the transcript shows for a tool call: its argument and, for edits, a diff.
function toolDetail(name, inp = {}) {
  const cut = (v, n) => String(v ?? "").slice(0, n);
  switch (name) {
    case "Bash": return { arg: cut(inp.command, 2000) };
    case "Read": return { arg: inp.file_path || "" };
    case "Edit": return { arg: inp.file_path || "", diff: { old: cut(inp.old_string, 4000), new: cut(inp.new_string, 4000) } };
    case "MultiEdit": return { arg: inp.file_path || "", diff: { old: (inp.edits || []).map((e) => e.old_string).join("\n…\n").slice(0, 4000), new: (inp.edits || []).map((e) => e.new_string).join("\n…\n").slice(0, 4000) } };
    case "Write": return { arg: inp.file_path || "", diff: { old: "", new: cut(inp.content, 4000) } };
    case "Grep": return { arg: [inp.pattern, inp.path || inp.glob].filter(Boolean).join("  ") };
    case "Glob": return { arg: inp.pattern || "" };
    case "WebFetch": return { arg: inp.url || "" };
    case "WebSearch": return { arg: inp.query || "" };
    case "Agent": case "Task": return { arg: inp.description || "" };
    case "TodoWrite": return { arg: (inp.todos || []).map((t) => `${t.status === "completed" ? "[x]" : t.status === "in_progress" ? "[~]" : "[ ]"} ${t.content}`).join("\n").slice(0, 2000) };
    default: return { arg: cut(JSON.stringify(inp), 300) };
  }
}

function resultText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  return "";
}

function permissionDetail(name, inp = {}) {
  switch (name) {
    case "Bash": return inp.command || "";
    case "Edit": return `${inp.file_path}\n\n- ${short(inp.old_string, 400)}\n+ ${short(inp.new_string, 400)}`;
    case "Write": return `${inp.file_path}\n\n${short(inp.content, 600)}`;
    case "WebFetch": return inp.url || "";
    case "ExitPlanMode": return inp.plan || "";
    default: return short(JSON.stringify(inp, null, 1), 800);
  }
}

// ---------- chats ----------

const chats = new Map(); // id -> chat (persisted)
const runtime = new Map(); // id -> { q, input, pending: Map, idleTimer }

for (const f of fs.readdirSync(CHATS)) {
  if (!f.endsWith(".json")) continue;
  const c = readJSON(path.join(CHATS, f), null);
  if (!c) continue;
  if (c.status !== "idle") {
    c.status = "idle";
    c.activity = "";
    c.log.push({ t: "system", ts: Date.now(), text: "El panel se reinició. Escribe para continuar donde lo dejasteis." });
  }
  c.pending = null;
  chats.set(c.id, c);
}

const saveTimers = new Map();
function save(chat) {
  clearTimeout(saveTimers.get(chat.id));
  saveTimers.set(chat.id, setTimeout(() => writeJSON(path.join(CHATS, chat.id + ".json"), chat), 300));
}

function summary(c) {
  const { log, ...rest } = c;
  return { ...rest, running: runtime.has(c.id) };
}

// Server-sent events
const clients = new Set();
function broadcast(event) {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(data);
}

function touch(chat, entry) {
  chat.updated = Date.now();
  if (entry) {
    entry.ts = Date.now();
    chat.log.push(entry);
    if (chat.log.length > MAX_LOG) chat.log.splice(0, chat.log.length - MAX_LOG);
  }
  save(chat);
  broadcast({ type: "chat", chat: summary(chat), entry: entry || null });
}

function makeInput() {
  const buf = [];
  let wake = null;
  let closed = false;
  return {
    push(text) {
      buf.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null });
      wake?.();
    },
    close() {
      closed = true;
      wake?.();
    },
    async *iter() {
      for (;;) {
        while (buf.length) yield buf.shift();
        if (closed) return;
        await new Promise((r) => (wake = r));
        wake = null;
      }
    },
  };
}

function armIdle(chat) {
  const rt = runtime.get(chat.id);
  if (!rt) return;
  clearTimeout(rt.idleTimer);
  rt.idleTimer = setTimeout(() => {
    if (chat.status === "idle") rt.input.close();
  }, IDLE_CLOSE_MS);
}

function startRuntime(chat) {
  const input = makeInput();
  const rt = { input, pending: new Map(), idleTimer: null, q: null, tools: new Map() };
  runtime.set(chat.id, rt);

  const canUseTool = (toolName, toolInput, { signal, suggestions }) =>
    new Promise((resolve) => {
      const pid = crypto.randomUUID();
      const isQuestion = toolName === "AskUserQuestion";
      chat.pending = {
        id: pid,
        kind: isQuestion ? "question" : "permission",
        tool: toolName,
        title: describeTool(toolName, toolInput).text,
        icon: describeTool(toolName, toolInput).icon,
        detail: isQuestion ? "" : permissionDetail(toolName, toolInput),
        questions: isQuestion ? toolInput.questions || [] : undefined,
        canAlways: !isQuestion && Array.isArray(suggestions) && suggestions.length > 0,
      };
      chat.status = "waiting";
      rt.pending.set(pid, { resolve, toolInput, suggestions, toolName });
      touch(chat, isQuestion ? { t: "tool", icon: "question", text: "Te ha hecho una pregunta" } : { t: "tool", icon: "lock", text: `Pide permiso: ${describeTool(toolName, toolInput).text}` });
      signal?.addEventListener("abort", () => {
        if (rt.pending.delete(pid)) {
          chat.pending = null;
          resolve({ behavior: "deny", message: "Cancelado" });
          touch(chat);
        }
      });
    });

  const q = query({
    prompt: input.iter(),
    options: {
      cwd: chat.cwd,
      resume: chat.sdkSessionId || undefined,
      canUseTool,
      settingSources: ["user", "project", "local"],
      systemPrompt: { type: "preset", preset: "claude_code" },
      pathToClaudeCodeExecutable: CLAUDE,
      permissionMode: MODES.has(chat.mode) ? chat.mode : undefined,
    },
  });
  rt.q = q;

  (async () => {
    try {
      for await (const msg of q) handleMessage(chat, msg);
    } catch (e) {
      touch(chat, { t: "error", text: "Error de Claude: " + short(e.message, 500) });
    } finally {
      clearTimeout(rt.idleTimer);
      for (const p of rt.pending.values()) p.resolve({ behavior: "deny", message: "Sesión cerrada" });
      runtime.delete(chat.id);
      chat.status = "idle";
      chat.activity = "";
      chat.pending = null;
      touch(chat);
    }
  })();
  return rt;
}

function handleMessage(chat, msg) {
  if (msg.type === "system" && msg.subtype === "init") {
    chat.sdkSessionId = msg.session_id;
    chat.model = msg.model;
    touch(chat);
    return;
  }
  if (msg.type === "assistant") {
    if (msg.parent_tool_use_id) {
      // Subagent work: show as activity only, keep the conversation readable.
      const tu = (msg.message?.content || []).find((b) => b.type === "tool_use");
      if (tu) {
        chat.activity = "Ayudante · " + describeTool(tu.name, tu.input).text;
        chat.activityIcon = "agent";
        touch(chat);
      }
      return;
    }
    for (const b of msg.message?.content || []) {
      if (b.type === "text" && b.text.trim()) {
        chat.lastReply = b.text;
        chat.activity = "Escribiendo";
        chat.activityIcon = "comment";
        touch(chat, { t: "claude", text: b.text });
      } else if (b.type === "tool_use" && b.name !== "AskUserQuestion") {
        const d = describeTool(b.name, b.input);
        chat.activity = d.text;
        chat.activityIcon = d.icon;
        const entry = { t: "tool", id: b.id, name: b.name, icon: d.icon, text: d.text, ...toolDetail(b.name, b.input) };
        runtime.get(chat.id)?.tools.set(b.id, entry);
        touch(chat, entry);
      }
    }
    return;
  }
  if (msg.type === "user" && !msg.parent_tool_use_id && Array.isArray(msg.message?.content)) {
    const tools = runtime.get(chat.id)?.tools;
    for (const b of msg.message.content) {
      if (b.type !== "tool_result") continue;
      const entry = tools?.get(b.tool_use_id);
      if (!entry) continue;
      const out = resultText(b.content);
      entry.output = out.length > 6000 ? out.slice(0, 6000) + "\n…" : out;
      entry.outLines = out ? out.split("\n").length : 0;
      entry.isError = !!b.is_error;
      tools.delete(b.tool_use_id);
      save(chat);
      broadcast({ type: "chat", chat: summary(chat), update: { id: entry.id, output: entry.output, outLines: entry.outLines, isError: entry.isError } });
    }
    return;
  }
  if (msg.type === "result") {
    const mu = Object.values(msg.modelUsage || {});
    if (mu.length) {
      const sum = (k) => mu.reduce((a, m) => a + (m[k] || 0), 0);
      chat.tokens = { input: sum("inputTokens"), output: sum("outputTokens"), cacheRead: sum("cacheReadInputTokens"), cacheWrite: sum("cacheCreationInputTokens") };
    }
    const rtc = runtime.get(chat.id);
    rtc?.q.getContextUsage().then((c) => {
      chat.context = { pct: Math.round(c.percentage), used: c.totalTokens, max: c.maxTokens };
      touch(chat);
    }).catch(() => {});
    usageCache.t = 0;
    const total = Number(msg.total_cost_usd) || 0;
    if (total > (chat.costUsd || 0)) addSpend(total - (chat.costUsd || 0));
    chat.costUsd = Math.max(chat.costUsd || 0, total);
    chat.status = "idle";
    chat.activity = "";
    chat.turns = (chat.turns || 0) + 1;
    if (msg.is_error || msg.subtype !== "success") {
      touch(chat, { t: "error", text: "La tarea se cortó: " + (msg.subtype || "error") });
    } else {
      touch(chat, { t: "done", text: `Terminado en ${Math.round((msg.duration_ms || 0) / 1000)} s`, turnTokens: (msg.usage?.input_tokens || 0) + (msg.usage?.output_tokens || 0) + (msg.usage?.cache_read_input_tokens || 0) + (msg.usage?.cache_creation_input_tokens || 0) });
    }
    armIdle(chat);
  }
}

function send(chat, text) {
  const rt = runtime.get(chat.id) || startRuntime(chat);
  clearTimeout(rt.idleTimer);
  chat.asks.push({ ts: Date.now(), text });
  if (!chat.title) chat.title = short(text, 70);
  chat.status = chat.pending ? "waiting" : "working";
  if (!chat.activity) { chat.activity = "Pensando"; chat.activityIcon = "sync"; }
  rt.input.push(text);
  touch(chat, { t: "user", text });
}

function createChat(project, title, mode) {
  const id = crypto.randomUUID();
  const chat = {
    id, project: project.name, cwd: project.path, title: title || "",
    mode: MODES.has(mode) ? mode : "default",
    created: Date.now(), updated: Date.now(), status: "idle", activity: "",
    costUsd: 0, asks: [], log: [], pending: null, archived: false,
    sdkSessionId: null, lastReply: "",
  };
  chats.set(id, chat);
  save(chat);
  return chat;
}

function chatBranch(chat) {
  return git(chat.cwd, "branch", "--show-current").out;
}

// ---------- plan usage (same data as /usage) ----------

const usageCache = { t: 0, data: null, inflight: null };
async function planUsage() {
  if (usageCache.data && Date.now() - usageCache.t < 60_000) return usageCache.data;
  if (usageCache.inflight) return usageCache.inflight;
  usageCache.inflight = (async () => {
    const live = [...runtime.values()][0];
    let q = live?.q, ac = null, wake = null;
    if (!q) {
      // No task open: start an idle Claude Code process just to ask; no model call is made.
      ac = new AbortController();
      const never = { async *[Symbol.asyncIterator]() { await new Promise((r) => (wake = r)); } };
      q = query({ prompt: never, options: { cwd: DEV, pathToClaudeCodeExecutable: CLAUDE, settingSources: [], abortController: ac } });
    }
    try {
      const u = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
      const rl = u.rate_limits || {};
      const win = (w) => (w ? { pct: w.utilization_precise ?? w.utilization, resetsAt: w.resets_at } : null);
      usageCache.data = {
        available: !!u.rate_limits_available, plan: u.subscription_type,
        fiveHour: win(rl.five_hour), sevenDay: win(rl.seven_day),
        meter: rl.meter || { warning: 75, critical: 90 },
      };
      usageCache.t = Date.now();
    } finally {
      wake?.();
      ac?.abort();
    }
    return usageCache.data;
  })().finally(() => (usageCache.inflight = null));
  return usageCache.inflight;
}

// ---------- bring terminal sessions into the panel ----------

const SID_RE = /^[0-9a-f-]{36}$/i;
const inDev = (dir) => !!dir && (dir === DEV || dir.startsWith(DEV + path.sep)) && !dir.includes(`${path.sep}.claude${path.sep}worktrees`);

// Folders where an interactive `claude` is running in a terminal right now.
function openTerminalCwds() {
  const cwds = new Set();
  for (const pid of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      if (fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim() !== "claude") continue;
      const argv = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
      if (argv.some((a) => a === "daemon" || a === "bg-pty-host" || a === "--bg" || a === "stream-json" || a === "--print" || a === "-p")) continue;
      cwds.add(fs.readlinkSync(`/proc/${pid}/cwd`));
    } catch {}
  }
  return cwds;
}

async function terminalSessions() {
  const imported = new Set([...chats.values()].map((c) => c.sdkSessionId).filter(Boolean));
  const all = await listSessions({ limit: 60 });
  const open = openTerminalCwds();
  const newestInCwd = new Map();
  for (const x of all) if (!newestInCwd.has(x.cwd) || newestInCwd.get(x.cwd).lastModified < x.lastModified) newestInCwd.set(x.cwd, x);
  const projectOf = (dir) => { const r = git(dir, "rev-parse", "--show-toplevel"); return path.basename(r.ok && r.out ? r.out : dir); };
  return all
    .filter((x) => inDev(x.cwd) && !imported.has(x.sessionId) && !x.archived)
    .map((x) => ({
      sessionId: x.sessionId, cwd: x.cwd, project: projectOf(x.cwd),
      open: open.has(x.cwd) && newestInCwd.get(x.cwd) === x,
      title: short(x.customTitle || x.summary || x.firstPrompt || "(sin título)", 90), branch: x.gitBranch || "",
      lastModified: x.lastModified,
    }))
    .sort((a, b) => b.open - a.open || b.lastModified - a.lastModified)
    .slice(0, 30);
}

// Rebuild the panel's log from a Claude Code transcript.
async function importSession(sessionId) {
  const info = (await listSessions({ limit: 200 })).find((x) => x.sessionId === sessionId);
  if (!info || !inDev(info.cwd)) throw new Error("No encuentro esa sesión en ~/dev");
  const msgs = await getSessionMessages(sessionId);
  const r = git(info.cwd, "rev-parse", "--show-toplevel");
  const top = r.ok && r.out ? r.out : info.cwd;
  const chat = createChat({ name: path.basename(top), path: info.cwd }, short(info.customTitle || info.summary || info.firstPrompt || "", 80));
  chat.sdkSessionId = sessionId;
  const ts = info.lastModified;
  const tools = new Map();
  for (const m of msgs) {
    const content = m.message?.content;
    if (m.parent_tool_use_id) continue;
    if (m.type === "user") {
      if (typeof content === "string") {
        if (content.trim() && !content.startsWith("<")) { chat.log.push({ t: "user", ts, text: content }); chat.asks.push({ ts, text: content }); }
        continue;
      }
      for (const b of content || []) {
        if (b.type === "text" && b.text.trim() && !b.text.startsWith("<")) { chat.log.push({ t: "user", ts, text: b.text }); chat.asks.push({ ts, text: b.text }); }
        if (b.type === "tool_result" && tools.has(b.tool_use_id)) {
          const e = tools.get(b.tool_use_id); const out = resultText(b.content);
          e.output = out.length > 6000 ? out.slice(0, 6000) + "\n…" : out; e.outLines = out ? out.split("\n").length : 0; e.isError = !!b.is_error;
        }
      }
    } else if (m.type === "assistant") {
      for (const b of content || []) {
        if (b.type === "text" && b.text.trim()) { chat.log.push({ t: "claude", ts, text: b.text }); chat.lastReply = b.text; }
        else if (b.type === "tool_use") {
          const d = describeTool(b.name, b.input);
          const e = { t: "tool", ts, id: b.id, name: b.name, icon: d.icon, text: d.text, ...toolDetail(b.name, b.input) };
          tools.set(b.id, e); chat.log.push(e);
        }
      }
    }
  }
  if (chat.log.length > MAX_LOG) chat.log.splice(0, chat.log.length - MAX_LOG);
  chat.turns = chat.log.filter((e) => e.t === "claude").length;
  chat.log.push({ t: "system", icon: "terminal", ts: Date.now(), text: "Sesión traída de la terminal. Si sigue abierta allí, ciérrala (/exit) antes de escribir aquí." });
  chat.updated = Date.now();
  save(chat);
  broadcast({ type: "chat", chat: summary(chat), entry: null });
  return chat;
}

// ---------- HTTP ----------

function sendJSON(res, code, body) {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 200_000) throw new Error("too big");
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || "{}");
}

const server = http.createServer(async (req, res) => {
  if (!ALLOWED_HOSTS.has(req.headers.host || "")) return sendJSON(res, 403, { error: "bad host" });
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split("/").filter(Boolean); // e.g. ["api","chats",id,"send"]

  if (req.method === "GET") {
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
      });
      return res.end(fs.readFileSync(path.join(HERE, "index.html")));
    }
    if (url.pathname === "/api/state") {
      const list = [...chats.values()].filter((c) => !c.archived).map((c) => ({ ...summary(c), branch: chatBranch(c) }));
      const total = Object.values(spend).reduce((a, b) => a + b, 0);
      return sendJSON(res, 200, { chats: list, projects: projects(), spendToday: spend[today()] || 0, spendTotal: total });
    }
    if (parts[0] === "api" && parts[1] === "chats" && parts[2] && parts.length === 3) {
      const c = chats.get(parts[2]);
      return c ? sendJSON(res, 200, { ...summary(c), branch: chatBranch(c), log: c.log }) : sendJSON(res, 404, { error: "no existe" });
    }
    if (url.pathname === "/api/sessions") {
      try {
        return sendJSON(res, 200, { sessions: await terminalSessions() });
      } catch (e) {
        return sendJSON(res, 500, { error: "No puedo leer las sesiones: " + short(e.message, 200) });
      }
    }
    if (url.pathname === "/api/usage") {
      try {
        return sendJSON(res, 200, await planUsage());
      } catch (e) {
        return sendJSON(res, 200, { available: false, error: short(e.message, 200) });
      }
    }
    if (url.pathname === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write(": hi\n\n");
      clients.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
      req.on("close", () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }
    return sendJSON(res, 404, { error: "not found" });
  }

  if (req.method !== "POST") return sendJSON(res, 405, { error: "method" });
  const origin = req.headers.origin;
  if ((origin && !ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ""))) || !(req.headers["content-type"] || "").startsWith("application/json")) {
    return sendJSON(res, 403, { error: "forbidden" });
  }
  let body;
  try {
    body = await readBody(req);
  } catch {
    return sendJSON(res, 400, { error: "JSON inválido" });
  }

  // New task
  if (url.pathname === "/api/chats") {
    projectsCache.t = 0;
    const proj = projects().find((p) => p.name === body.project);
    if (!proj) return sendJSON(res, 400, { error: "Proyecto desconocido" });
    const branch = String(body.branch || "").trim();
    if (branch && branch !== proj.branch) {
      if (!BRANCH_RE.test(branch)) return sendJSON(res, 400, { error: "Nombre de rama no válido" });
      const busy = [...chats.values()].some((c) => c.cwd === proj.path && runtime.has(c.id));
      if (busy) return sendJSON(res, 409, { error: `Hay otra tarea abierta en ${proj.name}. Cambiar de rama le movería los archivos. Termínala o usa la rama actual (${proj.branch}).` });
      const exists = git(proj.path, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`).ok;
      const r = exists ? git(proj.path, "switch", branch) : git(proj.path, "switch", "-c", branch);
      if (!r.ok) return sendJSON(res, 409, { error: "git: " + r.out });
      projectsCache.t = 0;
    }
    const chat = createChat(proj, short(body.title, 80), body.mode);
    if (String(body.text || "").trim()) send(chat, String(body.text).trim());
    else touch(chat);
    return sendJSON(res, 200, { id: chat.id });
  }

  if (url.pathname === "/api/import") {
    const sid = String(body.sessionId || "");
    if (!SID_RE.test(sid)) return sendJSON(res, 400, { error: "Id de sesión no válido" });
    if ([...chats.values()].some((c) => c.sdkSessionId === sid)) return sendJSON(res, 409, { error: "Esa sesión ya está en el panel" });
    try {
      const chat = await importSession(sid);
      return sendJSON(res, 200, { id: chat.id });
    } catch (e) {
      return sendJSON(res, 400, { error: short(e.message, 300) });
    }
  }

  const chat = parts[0] === "api" && parts[1] === "chats" ? chats.get(parts[2]) : null;
  if (!chat) return sendJSON(res, 404, { error: "Tarea no encontrada" });
  const action = parts[3];

  if (action === "send") {
    const text = String(body.text || "").trim();
    if (!text) return sendJSON(res, 400, { error: "Mensaje vacío" });
    send(chat, text);
    return sendJSON(res, 200, { ok: true });
  }

  if (action === "answer") {
    const rt = runtime.get(chat.id);
    const p = rt?.pending.get(body.pendingId);
    if (!p) return sendJSON(res, 409, { error: "Esa pregunta ya no está pendiente" });
    rt.pending.delete(body.pendingId);
    const kind = chat.pending?.kind;
    chat.pending = null;
    chat.status = "working";
    if (kind === "question") {
      const answers = {};
      for (const [k, v] of Object.entries(body.answers || {})) answers[String(k)] = short(v, 2000);
      p.resolve({ behavior: "allow", updatedInput: { ...p.toolInput, answers } });
      touch(chat, { t: "user", text: Object.values(answers).join(" · ") || "(sin respuesta)" });
    } else if (body.decision === "allow" || body.decision === "always") {
      // Approving a plan leaves plan mode, as in the terminal.
      if (p.toolName === "ExitPlanMode" && chat.mode === "plan") chat.mode = "default";
      p.resolve({ behavior: "allow", updatedInput: p.toolInput, ...(body.decision === "always" ? { updatedPermissions: p.suggestions } : {}) });
      touch(chat, { t: "tool", icon: "check", text: body.decision === "always" ? "Permitido (y no volverá a preguntar)" : "Permitido" });
    } else {
      const why = short(body.message, 500);
      p.resolve({ behavior: "deny", message: why ? `El usuario no lo permite: ${why}` : "El usuario no lo permite. Pregúntale cómo seguir." });
      touch(chat, { t: "tool", icon: "x", text: "No permitido" + (why ? `: ${why}` : "") });
    }
    return sendJSON(res, 200, { ok: true });
  }

  if (action === "stop") {
    const rt = runtime.get(chat.id);
    if (rt) await rt.q.interrupt().catch(() => {});
    touch(chat, { t: "system", icon: "stop", text: "Parado por ti" });
    return sendJSON(res, 200, { ok: true });
  }

  if (action === "mode") {
    const mode = String(body.mode || "");
    if (!MODES.has(mode)) return sendJSON(res, 400, { error: "Modo no válido" });
    const rt = runtime.get(chat.id);
    if (rt) {
      try {
        const r = await rt.q.setPermissionMode(mode);
        chat.mode = r?.mode && MODES.has(r.mode) ? r.mode : mode;
      } catch (e) {
        return sendJSON(res, 409, { error: "Claude no acepta ese modo: " + short(e.message, 200) });
      }
    } else {
      chat.mode = mode; // applied when the session starts again
    }
    touch(chat, { t: "system", text: `Modo: ${MODE_LABEL[chat.mode] || chat.mode}` });
    return sendJSON(res, 200, { ok: true, mode: chat.mode });
  }

  if (action === "rename") {
    chat.title = short(body.title, 80);
    touch(chat);
    return sendJSON(res, 200, { ok: true });
  }

  if (action === "archive") {
    const rt = runtime.get(chat.id);
    if (rt && chat.status !== "idle") return sendJSON(res, 409, { error: "Está trabajando. Párala antes de archivarla." });
    rt?.input.close();
    chat.archived = true;
    touch(chat);
    return sendJSON(res, 200, { ok: true });
  }

  if (action === "terminal") {
    if (!chat.sdkSessionId) return sendJSON(res, 409, { error: "Esta tarea aún no ha empezado" });
    const rt = runtime.get(chat.id);
    if (rt && chat.status !== "idle") return sendJSON(res, 409, { error: "Está trabajando. Espera a que termine o párala." });
    rt?.input.close();
    if (!/^[A-Za-z0-9-]+$/.test(chat.sdkSessionId)) return sendJSON(res, 500, { error: "id raro" });
    spawn("ptyxis", ["--new-window", "-d", chat.cwd, "--", "zsh", "-ic", `claude --resume ${chat.sdkSessionId}; exec zsh`], { detached: true, stdio: "ignore" }).unref();
    touch(chat, { t: "system", icon: "terminal", text: "Abierta en una terminal. Si escribes allí, vuelve aquí después y sigue: el panel retoma la conversación." });
    return sendJSON(res, 200, { ok: true });
  }

  return sendJSON(res, 404, { error: "not found" });
});

server.listen(PORT, "127.0.0.1", () => console.log(`Panel en http://127.0.0.1:${PORT}`));
