function renderAgentsSide() {
  renderAgentDock(); renderQualityDock(); renderDelivery();
  const list = Object.values(current?.agents || {}).reverse();
  $("#sbAgentsBox").hidden = !list.length;
  $("#sbAgents").replaceChildren(...list.map((a) => {
    const meta = [agentState(a), a.tokens ? ktok(a.tokens) + " tokens" : "", a.tools ? L("common.n_tools", { n: a.tools }) : ""].filter(Boolean).join(" · ");
    const li = el("li"), b = agentLine(a, a.status === "running" && (a.summary || a.last) ? noEmoji(a.summary || a.last) + " · " + meta : meta);
    b.onclick = () => showAgent(current.id, a.id); li.append(b); return li;
  }));
}
function agentBox(e, a) {
  const box = el("div", "agbox");
  const meta = el("div", "agmeta");
  meta.append(el("span", "agstate " + a.status, agentState(a)), el("span", "mono", a.type || "Agent"));
  if (a.model) meta.append(el("span", "mono", a.model));
  if (a.tokens) meta.append(el("span", null, ktok(a.tokens) + " tokens"));
  if (a.tools) meta.append(el("span", null, L("common.n_tools", { n: a.tools })));
  const ms = a.ms || ((a.ended || Date.now()) - a.started);
  if (ms > 0) meta.append(el("span", null, dur(ms)));
  if (a.bg) meta.append(el("span", null, L("agents.background")));
  box.append(meta);
  if (a.summary) box.append(el("div", "agsum", noEmoji(a.summary)));
  const steps = a.steps || [];
  if (steps.length) {
    const all = expanded.has(e.id + ":steps"), shown = all ? steps : steps.slice(-8);
    const ol = el("ol", "agsteps");
    for (const st of shown) {
      const li = el("li", st.k === "text" ? "txt" : "");
      li.append(oct(st.k === "text" ? "comment" : TOOL_ICON[st.icon] || "gear"), el("span", null, noEmoji(st.text)), timeEl(st.ts, hhmm(st.ts)));
      ol.append(li);
    }
    if (!all && steps.length > shown.length) { const more = el("button", "more", L("agents.see_all_n_steps", { n: steps.length })); more.type = "button"; more.onclick = (ev) => { ev.stopPropagation(); expanded.add(e.id + ":steps"); renderLog(false); }; box.append(more); }
    box.append(ol);
  } else if (a.nSteps) box.append(el("div", "agsum", L("agents.n_steps", { n: a.nSteps })));
  else if (a.status === "running") box.append(el("div", "agsum", L("agents.starting")));
  if (a.prompt) { const d = el("details"); d.append(el("summary", null, L("agents.what_asked")), el("pre", null, a.prompt)); box.append(d); }
  if (a.status === "running" && current?.running) {
    const stop = el("button", "btn sm danger"); stop.type = "button"; stop.style.justifySelf = "start";
    stop.append(oct("stop"), document.createTextNode(L("agents.stop_subagent"))); stop.title = L("agents.stops_only_subagent_claude_carries");
    stop.onclick = async (ev) => { ev.stopPropagation(); stop.disabled = true; try { await api(`/api/chats/${current.id}/agent-stop`, { id: a.id }); toast(L("agents.stopping_subagent"), 3000, "info"); } catch (err) { stop.disabled = false; toast(err.message, 6000, "error"); } };
    box.append(stop);
  }
  return box;
}

