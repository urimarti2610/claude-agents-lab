// The tasks: kept in memory, saved to disk, and told to the page when they change (touch).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CHATS } from "./config.mjs";
import { broadcast } from "./events.mjs";
import { L } from "./i18n.mjs";
import { readJSON, writeJSON } from "./util.mjs";

export const MAX_LOG = 3000;

fs.mkdirSync(CHATS, { recursive: true });

export const chats = new Map(); // id -> chat (persisted)
export const runtime = new Map(); // id -> { q, input, pending: Map, idleTimer }

for (const f of fs.readdirSync(CHATS)) {
  if (!f.endsWith(".json")) continue;
  const c = readJSON(path.join(CHATS, f), null);
  if (!c) continue;
  if (c.status !== "idle") {
    c.status = "idle";
    c.activity = "";
    c.log.push({ t: "system", ts: Date.now(), text: L("task.panel_restarted_write_continue_where") });
  }
  c.pending = null;
  c.modelOffer = null;
  // A message still queued when the panel stopped went with the old session: it is no longer waiting.
  for (const e of c.log) if (e.queued) delete e.queued;
  c.awaitingAgents = false;
  // A quality check cut by the restart: whatever was still running is unchecked again.
  if (c.quality?.running) { c.quality.running = false; for (const i of c.quality.items || []) if (i.state === "running") i.state = "queued"; c.qualityDirty = true; }
  // Their process went with the old server: don't show them working forever.
  for (const a of Object.values(c.agents || {})) if (a.status === "running") { a.status = "stopped"; a.ended ||= Date.now(); }
  chats.set(c.id, c);
}

// A busy task changes many times a second and its file can be half a megabyte:
// write it at most every 2 s, and whatever is pending when the panel stops.
const saveTimers = new Map();
const writeChat = (chat) => writeJSON(path.join(CHATS, chat.id + ".json"), chat);
export function save(chat) {
  if (saveTimers.has(chat.id)) return;
  saveTimers.set(chat.id, setTimeout(() => { saveTimers.delete(chat.id); writeChat(chat); }, 2000));
}
// Forgets an archived task for good: its file in chats/ and what the panel holds of it. Its evidence and attachments
// go with the next purge (they only stay for tasks that exist).
export function deleteChat(id) {
  clearTimeout(saveTimers.get(id)); saveTimers.delete(id);
  chats.delete(id);
  try { fs.unlinkSync(path.join(CHATS, id + ".json")); } catch {}
}
// Archived more than `days` ago (0: never). The archive date is its last change: touch() stamps it.
export function purgeOldArchived(days) {
  if (!(days > 0)) return 0;
  const limit = Date.now() - days * 86400000;
  const old = [...chats.values()].filter((c) => c.archived && !runtime.has(c.id) && c.updated < limit);
  for (const c of old) deleteChat(c.id);
  return old.length;
}
export function flushSaves() {
  for (const [id, t] of saveTimers) { clearTimeout(t); const c = chats.get(id); if (c) writeChat(c); }
  saveTimers.clear();
}

export function summary(c) {
  const { log, agents, draft, touched, work, repoWork, shellDir, ...rest } = c; // the draft can be long: only the open task (GET /api/chats/:id) carries it
  if (rest.quality?.blockedSig) rest.quality = { ...rest.quality, blockedSig: undefined };
  // The other repos it works in: the page only needs their names.
  if (repoWork) rest.repoWork = Object.keys(repoWork);
  return { ...rest, agents: agentsLite(agents), running: runtime.has(c.id), chromeOn: chromeOn(c), extIdle: extIdle(c), hasDraft: !!draft };
}
function agentsLite(agents) {
  if (!agents) return undefined;
  return Object.fromEntries(Object.entries(agents).map(([k, a]) => { const { steps, ...r } = a; return [k, { ...r, nSteps: steps?.length || 0 }]; }));
}

export function touch(chat, entry) {
  chat.updated = Date.now();
  if (entry) {
    entry.ts = Date.now();
    chat.log.push(entry);
    if (chat.log.length > MAX_LOG) chat.log.splice(0, chat.log.length - MAX_LOG);
  }
  save(chat);
  broadcast({ type: "chat", chat: summary(chat), entry: entry || null });
}

// How many of this project's latest tasks in a row (archived too) have not used an MCP that is loaded in this one:
// shown in the task's details to suggest switching it off. Only MCPs worth ≥2k tokens; skills weigh far less.
function extIdle(c) {
  const out = {};
  const heavy = Object.entries(c.ext || {}).filter(([k, x]) => k.startsWith("mcp:") && !x.calls && (x.tokens || 0) >= 2000);
  if (!heavy.length) return out;
  const mine = [...chats.values()].filter((o) => o.project === c.project && o.ext).sort((a, b) => b.updated - a.updated);
  for (const [k] of heavy) {
    let n = 0;
    for (const o of mine) { if (o.ext[k]?.calls) break; n++; }
    if (n >= 3) out[k] = n;
  }
  return out;
}

// Changes a log entry already on screen (it needs an id): the open task redraws just that row.
export function setEntry(chat, entry, fields) {
  Object.assign(entry, fields);
  save(chat);
  broadcast({ type: "chat", chat: summary(chat), update: { id: entry.id, ...fields } });
}

// Claude in Chrome per task; a task that never chose follows Claude Code's own default (/chrome in the terminal).
export function chromeOn(chat) {
  if (typeof chat.chrome === "boolean") return chat.chrome;
  if (chat.crew) return false; // a team only has it for the job that needs it (crew-chrome.mjs)
  if (Date.now() - chromeDefault.t > 30_000) chromeDefault = { t: Date.now(), on: readJSON(path.join(os.homedir(), ".claude.json"), {}).claudeInChromeDefaultEnabled === true };
  return chromeDefault.on;
}
let chromeDefault = { t: 0, on: false };
