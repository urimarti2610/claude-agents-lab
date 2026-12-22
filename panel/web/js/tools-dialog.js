// ---------- MCP, plugins and skills per project ----------
let toolsFor = null, toolsData = null, toolsUse = null, mcpShow = "all"; // toolsUse: each MCP's use in this project (last 30 days), read apart
const MCP_SOURCE = { claudeai: L("tools.claude_ai_remote"), user: L("common.yours"), local: L("tools.projects"), project: ".mcp.json", plugin: L("tools.plugin"), dynamic: L("tools.plugin") };
async function openTools(project) {
  toolsFor = project; toolsData = null; toolsUse = null; mcpShow = "all";
  $("#toolsTitle").textContent = L("tools.tools_p", { p: project });
  $("#toolsSub").textContent = "";
  $("#toolsFilter").value = "";
  $("#toolsBody").replaceChildren(loading(L("tools.reading_what_claude_code_loads")));
  $("#toolsDlg").showModal();
  loadToolsUse();
  await loadTools(false);
}
async function loadToolsUse() {
  const project = toolsFor;
  let u;
  try { u = await api(`/api/mcp/use?project=${encodeURIComponent(project)}`); } catch (e) { u = { error: e.message }; }
  if (project !== toolsFor) return;
  toolsUse = u;
  renderTools();
}
// A server waiting for authorization brings no tools; a connected one sends its tool list and instructions with every request.
const mcpOn = (m) => m.enabled && !["needs-auth", "failed", "disabled"].includes(m.status);
const mcpUsed = (m) => (toolsUse?.mcp ? toolsUse.mcp[mcpKeyNorm(m.name)] || { calls: 0, fixedCost: 0, allCalls: 0 } : null);
const MCP_SHOW = {
  all: [L("common.all"), () => true],
  auth: [L("tools.authorized"), mcpOn],
  noauth: [L("tools.not_authorized"), (m) => m.status === "needs-auth", L("tools.without_authorization_load_no_tools")],
  idle: [L("tools.cost_tokens_not_used"), (m) => mcpOn(m) && mcpUsed(m)?.calls === 0 && !!(m.tools || m.tokens || m.deferred),
    L("tools.connected_but_not_single_call")],
};
async function loadTools(fresh) {
  const project = toolsFor;
  let d;
  try { d = await api(`/api/tools?project=${encodeURIComponent(project)}${fresh ? "&fresh=1" : ""}`); } catch (e) { d = { error: e.message }; }
  if (project !== toolsFor) return;
  if (d.error) { $("#toolsBody").replaceChildren(el("div", "jnote", d.error)); return; }
  toolsData = d;
  $("#toolsSub").textContent = (d.workspace ? L("tools.applies_root_n_repos", { n: d.folders - 1 }) : "") +
    L("tools.everything_globally_here_turn_off");
  renderTools();
}
function renderTools() {
  const d = toolsData; if (!d) return;
  const f = $("#toolsFilter").value.trim().toLowerCase();
  const match = (x) => !f || x.name.toLowerCase().includes(f) || (x.description || "").toLowerCase().includes(f);
  const section = (title, note, items, row, top) => {
    const box = el("section");
    const h = el("h3"); h.append(document.createTextNode(title), el("small", null, note)); box.append(h);
    if (top) box.append(...top);
    const list = items.filter(match);
    if (!list.length) box.append(el("div", "jnote", L(f ? "tools.no_matches" : "tools.none")));
    for (const x of list) box.append(row(x));
    return box;
  };
  const toggleRow = (kind, x, tags, desc) => {
    const r = el("label", "trow" + (x.enabled ? "" : " off"));
    const sw = el("input", "sw"); sw.type = "checkbox"; sw.checked = x.enabled; sw.setAttribute("role", "switch");
    sw.setAttribute("aria-label", L(x.enabled ? "tools.turn_off_x" : "tools.turn_x", { x: x.name }));
    sw.onchange = async () => {
      sw.disabled = true;
      if (kind === "mcp" && d.workspace) toast(L("tools.applying_n_folders", { n: d.folders }), 20_000, "info");
      try {
        await api("/api/tools", { project: d.project, kind, name: x.name, enabled: sw.checked });
        x.enabled = sw.checked; r.classList.toggle("off", !x.enabled);
        toast(L(x.enabled ? "tools.x_turned_p" : "common.x_turned_off_p", { x: x.name, p: d.project }));
        if (kind === "plugin") loadTools(true); // its skills and MCP come and go with it
      } catch (e) { sw.checked = !sw.checked; toast(e.message, 6000, "error"); }
      finally { sw.disabled = false; }
    };
    const mid = el("div", "tmid"); mid.append(el("span", "tname", x.name)); if (desc) mid.append(el("span", "tdesc", desc));
    r.append(sw, mid, ...tags.filter(Boolean));
    return r;
  };
  const heavy = (t) => el("span", "tag heavy", t);
  const tag = (t) => el("span", "tag", t);
  const ctxTag = (n, help, extra = "") => { const t = el("span", "tag num", `≈${ktok(n)} tok${extra}`); t.title = help; return t; };
  const chips = el("div", "trichips"); chips.setAttribute("role", "group"); chips.setAttribute("aria-label", L("tools.filter_mcp_servers"));
  for (const [k, [label, test]] of Object.entries(MCP_SHOW)) {
    const wait = k === "idle" && !toolsUse?.mcp;
    const b = el("button", null, wait ? label : `${label} · ${d.mcp.filter(test).length}`);
    b.type = "button"; b.disabled = wait; b.setAttribute("aria-pressed", String(k === mcpShow));
    if (wait) b.title = toolsUse?.error ? L("common.could_not_read_usage_e", { e: toolsUse.error }) : L("tools.reading_usage_history");
    b.onclick = () => { mcpShow = k; renderTools(); $("#toolsBody .trichips [aria-pressed=true]")?.focus(); };
    chips.append(b);
  }
  const [, shown, showNote] = MCP_SHOW[mcpShow];
  const mcpList = d.mcp.filter(shown);
  if (mcpShow === "idle") mcpList.sort((a, b) => mcpUsed(b).fixedCost - mcpUsed(a).fixedCost || (b.tokens || 0) - (a.tokens || 0));
  const useTag = (m) => {
    const u = mcpUsed(m); if (!u || !mcpOn(m)) return null;
    const t = tag((u.calls ? L(u.calls === 1 ? "common.1_use" : "common.n_uses", { n: u.calls }) : L("tools.not_used")) + (u.fixedCost >= 0.01 ? ` · ${usd(u.fixedCost)}` : ""));
    t.title = L("tools.project_last_30_days_n", { n: u.calls, x: usd(u.fixedCost), a: u.allCalls });
    return t;
  };
  $("#toolsBody").replaceChildren(
    section(L("tools.mcp_servers"), L("tools.off_does_not_start"), mcpList, (m) => toggleRow("mcp", m, [
      m.type === "stdio" ? heavy(L("tools.local_process")) : tag(MCP_SOURCE[m.source] || m.source || m.type),
      m.tools ? tag(L("common.n_tools", { n: m.tools })) : null,
      m.tokens ? ctxTag(m.tokens, L("tools.tokens_takes_every_tasks_context")) : null,
      m.deferred ? ctxTag(m.deferred, L("tools.deferred_tools_only_take_context"), L("tools.deferred")) : null,
      useTag(m),
      m.status === "needs-auth" ? tag(L("tools.not_authorized_2")) : m.status === "failed" ? tag(L("tools.failing")) : null,
    ]), [chips, ...(showNote ? [el("p", "mcpnote", showNote)] : [])]),
    section("Plugins", L("tools.bring_skills_sometimes_mcp"), d.plugins, (p) => toggleRow("plugin", p, [p.global ? null : tag(L("tools.off_globally"))])),
    section(L("common.skills_commands"), L("tools.only_panel_tasks"), d.skills, (x) => toggleRow("skill", x, [x.name.includes(":") ? tag("plugin") : null,
      x.tokens ? ctxTag(x.tokens, L("tools.tokens_name_description_take_every")) : null], x.description)),
  );
}
$("#toolsFilter").addEventListener("input", renderTools);
$("#toolsRefresh").onclick = () => { $("#toolsBody").replaceChildren(loading(L("common.reading"))); loadToolsUse(); loadTools(true); };
// Claude in Chrome for this task: the label says what it is now; clicking flips it (applies from the next message).
function sayChrome() {
  if (!current) return;
  const on = !!current.chromeOn;
  $("#chromeBtn").setAttribute("aria-checked", String(on));
  $("#chromeLbl").textContent = L(on ? "tools.claude_chrome" : "tools.claude_chrome_off");
}
$("#moreMenu").addEventListener("toggle", () => { if ($("#moreMenu").open) sayChrome(); else $("#foldMenu").open = false; });
$("#chromeBtn").onclick = async () => {
  $("#moreMenu").open = false;
  if (!current) return;
  try { const r = await api(`/api/chats/${current.id}/chrome`, { on: !current.chromeOn }); current.chromeOn = r.chrome; toast(L(r.chrome ? "tools.claude_chrome_applies_next_message" : "tools.claude_chrome_off_applies_next")); }
  catch (e) { toast(e.message, 6000, "error"); }
};
$("#extManage").onclick = (ev) => { ev.preventDefault(); const c = sideChat(); if (c) openTools(c.project); };
$("#toolsBtn").onclick = () => { $("#moreMenu").open = false; if (current) openTools(current.project); };
