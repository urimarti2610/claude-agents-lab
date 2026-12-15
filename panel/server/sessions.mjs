// Bringing sessions from the terminal into the panel.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getSessionMessages, listSessions } from "@anthropic-ai/claude-agent-sdk";
import { MAX_LOG, chats, save, summary } from "./chats.mjs";
import { DEV, tilde } from "./config.mjs";
import { broadcast } from "./events.mjs";
import { L } from "./i18n.mjs";
import { createChat } from "./new-chat.mjs";
import { locate } from "./projects.mjs";
import { describeTool, resultText, toolDetail } from "./tool-text.mjs";
import { short } from "./util.mjs";

export const SID_RE = /^[0-9a-f-]{36}$/i;
const inDev = (dir) => !!dir && (dir === DEV || dir.startsWith(DEV + path.sep)) && !dir.includes(`${path.sep}.claude${path.sep}worktrees`);

// Folders where an interactive `claude` is running in a terminal right now.
const NOT_INTERACTIVE = new Set(["daemon", "bg-pty-host", "--bg", "stream-json", "--print", "-p"]);
function openTerminalCwds() {
  const cwds = new Set();
  if (process.platform === "linux") {
    for (const pid of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(pid)) continue;
      try {
        if (fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim() !== "claude") continue;
        const argv = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
        if (argv.some((a) => NOT_INTERACTIVE.has(a))) continue;
        cwds.add(fs.readlinkSync(`/proc/${pid}/cwd`));
      } catch {}
    }
    return cwds;
  }
  // macOS: no /proc. ps finds the processes, lsof their working folders.
  try {
    const pids = execFileSync("ps", ["-axo", "pid=,comm=,args="], { encoding: "utf8", timeout: 4000 }).split("\n")
      .map((l) => l.trim().split(/\s+/))
      .filter(([pid, comm, ...argv]) => /^\d+$/.test(pid) && path.basename(comm || "") === "claude" && !argv.some((a) => NOT_INTERACTIVE.has(a)))
      .map(([pid]) => pid);
    if (!pids.length) return cwds;
    // lsof exits 1 when one of the processes is gone by now; its output is still good.
    let out;
    try { out = execFileSync("lsof", ["-a", "-d", "cwd", "-Fn", "-p", pids.join(",")], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }); }
    catch (e) { out = String(e.stdout || ""); }
    for (const l of out.split("\n")) if (l.startsWith("n/")) cwds.add(l.slice(1));
  } catch {}
  return cwds;
}

export async function terminalSessions() {
  const imported = new Set([...chats.values()].map((c) => c.sdkSessionId).filter(Boolean));
  const all = await listSessions({ limit: 60 });
  const open = openTerminalCwds();
  const newestInCwd = new Map();
  for (const x of all) if (!newestInCwd.has(x.cwd) || newestInCwd.get(x.cwd).lastModified < x.lastModified) newestInCwd.set(x.cwd, x);
  return all
    .filter((x) => inDev(x.cwd) && !imported.has(x.sessionId) && !x.archived)
    .map((x) => ({
      sessionId: x.sessionId, cwd: x.cwd, ...locate(x.cwd),
      open: open.has(x.cwd) && newestInCwd.get(x.cwd) === x,
      title: short(x.customTitle || x.summary || x.firstPrompt || L("sessions.untitled"), 90), branch: x.gitBranch || "",
      lastModified: x.lastModified,
    }))
    .sort((a, b) => b.open - a.open || b.lastModified - a.lastModified)
    .slice(0, 30);
}

// Rebuild the panel's log from a Claude Code transcript.
export async function importSession(sessionId) {
  const info = (await listSessions({ limit: 200 })).find((x) => x.sessionId === sessionId);
  if (!info || !inDev(info.cwd)) throw new Error(L("sessions.cant_find_session_d", { d: tilde(DEV) }));
  const msgs = await getSessionMessages(sessionId);
  const chat = createChat({ name: locate(info.cwd).project, path: info.cwd }, short(info.customTitle || info.summary || info.firstPrompt || "", 80));
  chat.sdkSessionId = sessionId;
  chat.lastUuid = msgs.findLast((m) => m.uuid && !m.parent_tool_use_id && (m.type === "user" || m.type === "assistant"))?.uuid || null;
  chat.titleManual = !!info.customTitle; // a /rename from the terminal stays; a summary can be improved
  const ts = info.lastModified;
  const tools = new Map();
  let prev = null;
  for (const m of msgs) {
    const content = m.message?.content;
    if (m.parent_tool_use_id) continue;
    const ids = { uuid: m.uuid, prev };
    if (m.uuid && (m.type === "user" || m.type === "assistant")) prev = m.uuid;
    if (m.type === "user") {
      if (typeof content === "string") {
        if (content.trim() && !content.startsWith("<")) { chat.log.push({ t: "user", ts, text: content, ...ids }); chat.asks.push({ ts, text: content }); }
        continue;
      }
      for (const b of content || []) {
        if (b.type === "text" && b.text.trim() && !b.text.startsWith("<")) { chat.log.push({ t: "user", ts, text: b.text, ...ids }); chat.asks.push({ ts, text: b.text }); }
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
  chat.log.push({ t: "system", icon: "terminal", ts: Date.now(), text: L("sessions.session_brought_terminal_if_still") });
  chat.updated = Date.now();
  save(chat);
  broadcast({ type: "chat", chat: summary(chat), entry: null });
  return chat;
}
