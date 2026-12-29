// ---------- subagents ----------
const agentState = (a) => ({ running: L("common.working"), done: L("agents.done"), failed: L("agents.failed"), stopped: L("agents.stopped") })[a.status] || a.status;
const dur = (ms) => (ms >= 60_000 ? `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s` : `${Math.round(ms / 1000)} s`);
// One subagent on one line: its type as a violet tag, what it was asked, how long it has been at it, and
// (below, or after it in the strip above the composer) what it is doing now.
const agentTime = (a) => { const t = el("time", null, dur((a.ended || Date.now()) - a.started)); if (a.status === "running") t.dataset.start = a.started; return t; };
function agentLine(a, extra) {
  const b = el("button", "sa " + a.status); b.type = "button";
  b.append(oct(a.status === "running" ? "cpu" : a.status === "done" ? "check" : "x", a.status === "running" ? "pulse" : ""));
  // Background tasks (Bash in the background, Monitor…) come with no type or description, only a summary.
  b.append(el("span", "agtag", a.type || (a.taskId ? L("agents.background") : "Agent")), el("span", "sadesc", a.desc || noEmoji(a.summary || "")));
  if (a.started && (a.status === "running" || (a.ended || 0) - a.started >= 1000)) b.append(agentTime(a));
  const last = extra || (a.status === "running" && noEmoji(a.summary || a.last || ""));
  if (last) b.append(el("span", "salast", last));
  b.title = `${a.type || "Agent"} · ${a.desc || ""}\n${agentState(a)}${a.summary ? "\n" + a.summary : a.last ? "\n" + a.last : ""}`;
  return b;
}
// Running subagents of the open task, stuck to the top of the message box: click one to see its steps, or stop it.
let dockOpen = false;
function renderAgentDock() {
  const dock = $("#agentDock"), list = Object.values(current?.agents || {}).filter((a) => a.status === "running");
  dock.hidden = !list.length;
  if (!list.length) return dock.replaceChildren();
  // Several are one line that unfolds; one alone is its own line.
  const many = list.length > 1, head = el("button", "adhead"), focus = dock.contains(document.activeElement) && document.activeElement === dock.querySelector(".adhead"); head.type = "button";
  if (!many) dockOpen = false;
  head.append(oct("cpu"), el("span", null, L("agents.n_subagents_working", { n: list.length })), oct("chevron-down")); head.setAttribute("aria-expanded", String(dockOpen));
  head.onclick = () => { dockOpen = !dockOpen; renderAgentDock(); };
  dock.replaceChildren(...(many ? [head] : []), ...(many && !dockOpen ? [] : list).map((a) => {
    const row = el("div", "adrow"), b = agentLine(a);
    b.onclick = () => showAgent(current.id, a.id);
    row.append(b);
    if (current.running) {
      const stop = el("button", "iconbtn sm"); stop.type = "button"; stop.title = L("agents.stop_subagent"); stop.setAttribute("aria-label", L("agents.stop_subagent"));
      stop.append(oct("square"));
      stop.onclick = async () => { stop.disabled = true; try { await api(`/api/chats/${current.id}/agent-stop`, { id: a.id }); toast(L("agents.stopping_subagent"), 3000, "info"); } catch (err) { stop.disabled = false; toast(err.message, 6000, "error"); } };
      row.append(stop);
    }
    return row;
  }));
  if (focus && many) head.focus({ preventScroll: true });
}
// Running subagents' clocks tick without repainting anything else.
setInterval(() => { for (const t of document.querySelectorAll("time[data-start]")) t.textContent = dur(Date.now() - Number(t.dataset.start)); }, 1000);
// Opens the task (if needed), unfolds the Agent row and brings it into view.
async function showAgent(chatId, agentId) {
  if (current?.id !== chatId) { await openChat(chatId); location.hash = chatId; }
  if ($("#log").hidden) $("#tabConv").click();
  foldRow(agentId, false); renderLog(false);
  const row = document.querySelector(`#log [data-tid="${CSS.escape(agentId)}"]`);
  if (row) { follow = false; row.scrollIntoView({ block: "center", behavior: "smooth" }); row.classList.add("flash"); setTimeout(() => row.classList.remove("flash"), 1500); }
}
