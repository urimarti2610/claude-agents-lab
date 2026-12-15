// ---------- an MCP server for the whole account: off in every folder (and the terminal), or uninstalled ----------
let mcpGlobalList = null, mcpGlobalLoading = null;
function loadMcpGlobal(fresh) {
  mcpGlobalLoading ||= api("/api/mcp/global" + (fresh ? "?fresh=1" : ""))
    .then((d) => { mcpGlobalList = d.mcp || []; }, () => { mcpGlobalList ||= []; })
    .finally(() => { mcpGlobalLoading = null; renderInbox(); if (current?.id) renderDetails(current); });
  return mcpGlobalLoading;
}
const mcpKeyNorm = (k) => String(k).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
const mcpFind = (key) => mcpGlobalList?.find((m) => m.key === mcpKeyNorm(key));
async function mcpGlobalSet(key, action) {
  try {
    const r = await api("/api/mcp/global", { name: key, action });
    toast(action === "off" ? L("mcp.x_turned_off_every_project", { x: r.name })
      : action === "on" ? L("mcp.x_turned_again", { x: r.name }) : L("mcp.x_uninstalled", { x: r.name }));
    await loadMcpGlobal(true);
  } catch (e) { toast(e.message, 6000, "error"); return false; }
}
// The buttons for one server, by where it comes from. Loads the list the first time (then redraws).
function mcpGlobalButtons(key) {
  if (!mcpGlobalList) { loadMcpGlobal(); return []; }
  const m = mcpFind(key);
  if (!m) return [];
  if (m.off) return [el("span", null, L("mcp.off_everywhere")), sbtn(L("mcp.turn"), (ev) => { ev.currentTarget.disabled = true; mcpGlobalSet(key, "on"); })];
  const out = [armedButton(L("mcp.off_everywhere_2"), L("mcp.turn_off_every_project"), () => mcpGlobalSet(key, "off"))];
  out[0].title = L("mcp.stops_loading_every_project_claude");
  if (m.source === "user") {
    const b = armedButton(L("mcp.uninstall"), L("mcp.sure_configuration_deleted"), () => mcpGlobalSet(key, "remove"));
    b.title = L("mcp.claude_mcp_remove_s_user");
    out.push(b);
  } else if (m.source === "claudeai") {
    const b = sbtn(L("mcp.remove_claude_ai"), () => api("/api/open", { url: "https://claude.ai/settings/connectors" }).catch(() => {}),
      L("mcp.claude_ai_connectors_disconnected_claude"));
    out.push(b);
  }
  return out;
}
