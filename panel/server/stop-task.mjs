// Stopping what a task is doing: from its button, or when the team that runs a project by itself has to stop.
import { agentEnd, settleChat } from "./agents.mjs";
import { runtime, touch } from "./chats.mjs";
import { L } from "./i18n.mjs";
import { held, unsent } from "./messages.mjs";
import { armIdle, stopRetired } from "./runtime.mjs";

// How many queued messages went with it.
export async function stopTask(chat) {
  // Stop means stop: the messages still queued behind the turn are dropped too, instead of running next.
  const rt = runtime.get(chat.id);
  if (rt) rt.cutting = false;
  const gone = new Set(rt?.input.dropAll());
  for (const [u, id] of held) if (id === chat.id) { held.delete(u); gone.add(u); }
  if (rt && !stopRetired(chat)) {
    const turnOver = chat.awaitingAgents;
    const r = await rt.q.interrupt({ cancelQueued: true }).catch(() => null);
    for (const u of r?.cancelled || []) gone.add(u);
    // The turn had already ended and only background work was left: that is what there is to stop.
    if (turnOver && chat.awaitingAgents) {
      const ids = (rt.live || Object.values(chat.agents || {}).filter((a) => a.status === "running" && a.taskId).map((a) => ({ task_id: a.taskId }))).filter((t) => !t.ambient).map((t) => t.task_id);
      const stopped = new Set();
      await Promise.all(ids.map((id) => rt.q.stopTask(id).then(() => stopped.add(id), () => {})));
      if (rt.live) rt.live = rt.live.filter((t) => !stopped.has(t.task_id));
      for (const a of Object.values(chat.agents || {})) if (stopped.has(a.taskId)) agentEnd(a, "stopped");
      // Claude may have started a turn meanwhile: then its own end settles the task.
      if (chat.awaitingAgents && runtime.get(chat.id) === rt) { clearTimeout(rt.settleTimer); settleChat(chat); armIdle(chat); }
    }
  }
  let n = 0;
  for (const e of chat.log) if (e.queued && gone.has(e.uuid)) { unsent(chat, e); n++; }
  touch(chat, { t: "system", icon: "stop", text: n ? L("task.stopped_n_queued_message_s", { n }) : L("task.stopped") });
  return n;
}
