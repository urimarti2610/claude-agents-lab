// Subagents of a task, and when a task with work in the background is really done.
import { settledStatus, stillRunning } from "../background.mjs";
import { runtime } from "./chats.mjs";
import { broadcast } from "./events.mjs";
import { L } from "./i18n.mjs";

// One entry per Agent/Task call, keyed by its tool_use id: what it was asked, how it goes, and its last steps.
// The steps travel apart ("agentStep" events and GET /api/chats/:id) so every chat update stays small.
const MAX_AGENTS = 15, MAX_STEPS = 80;
export function agentOf(chat, id) {
  const all = (chat.agents ||= {});
  if (!all[id]) {
    all[id] = { id, desc: "", type: "", status: "running", started: Date.now(), tools: 0, tokens: 0, steps: [] };
    const ids = Object.keys(all);
    for (const old of ids.slice(0, Math.max(0, ids.length - MAX_AGENTS))) delete all[old];
  }
  return all[id];
}
export function agentStep(chat, a, step) {
  step.ts = Date.now();
  a.steps.push(step);
  if (a.steps.length > MAX_STEPS) a.steps.splice(0, a.steps.length - MAX_STEPS);
  broadcast({ type: "agentStep", chatId: chat.id, agentId: a.id, step });
}
export function agentEnd(a, status) {
  if (a.status !== "running") return;
  a.status = status; a.ended = Date.now();
}
export const runningNow = (chat) => stillRunning(chat.agents, runtime.get(chat.id)?.live);
// When Claude ends its turn, the task stays "En segundo plano" while subagents or commands it left there are still running.
export function settleChat(chat) {
  const now = runningNow(chat), { agents: n, procs: m } = now;
  chat.status = settledStatus(now, chat.pending);
  chat.activity = n ? (n === 1 ? L("agents.waiting_1_subagent") : L("agents.waiting_n_subagents", { n }))
    : m ? (m === 1 ? L("agents.waiting_1_background_process") : L("agents.waiting_n_background_processes", { n: m })) : "";
  if (n || m) chat.activityIcon = n ? "agent" : "terminal";
  // Nothing is left: a subagent whose end never came is not shown working forever.
  else for (const a of Object.values(chat.agents || {})) agentEnd(a, "stopped");
  chat.awaitingAgents = !!(n || m);
}
