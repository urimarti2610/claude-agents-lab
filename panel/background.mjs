// What is still running once Claude's turn has ended: the task stays "En segundo plano" until it finishes.
// Claude Code reports it twice: one event when each thing starts and ends, and the full list every time it changes
// (background_tasks_changed). An end can go missing, so once there is a list, the list is what counts.

// Whether a task_* event is about a subagent. Only some of them say their type: without it, a background command
// must not pass for a subagent.
export function isAgentEvent(msg, agents) {
  if (!msg.tool_use_id) return false;
  return msg.task_type ? msg.task_type === "local_agent" : !!(msg.subagent_type || agents?.[msg.tool_use_id]);
}

// live: the last list of this session, or null if none has come yet. Then only the start and end events are left;
// a subagent known to be in the foreground can't outlive the turn.
export function stillRunning(agents, live) {
  const tasks = (live || []).filter((t) => !t.ambient);
  const inList = tasks.filter((t) => t.task_type === "local_agent").length;
  return {
    agents: live ? inList : Object.values(agents || {}).filter((a) => a.status === "running" && a.bg !== false).length,
    procs: tasks.filter((t) => t.task_type !== "local_agent").length,
  };
}

// The state of a task whose turn has ended. A permission asked by something in the background still needs you.
export function settledStatus({ agents, procs }, pending) {
  if (!agents && !procs) return "idle";
  return pending ? "waiting" : "working";
}
