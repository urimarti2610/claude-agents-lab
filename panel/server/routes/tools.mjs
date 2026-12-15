// MCP servers, plugins, skills and quality standards of a project.
import { chats } from "../chats.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { mcpAll, setMcpGlobal } from "../mcp-global.mjs";
import { projectQualityChat, qualityAction, qualityPayload } from "../quality-actions.mjs";
import { qualityCatchUp } from "../quality-publish.mjs";
import { qualityScope } from "../quality-state.mjs";
import { history } from "../spend.mjs";
import { setTool, toolCatalog } from "../tools.mjs";
import { short } from "../util.mjs";

export const get = {
  async "/api/tools"({ res, url }) {
    try {
      return sendJSON(res, 200, await toolCatalog(String(url.searchParams.get("project") || ""), url.searchParams.has("fresh")));
    } catch (e) {
      return sendJSON(res, 200, { error: short(e.message, 300) });
    }
  },
  async "/api/mcp/use"({ res, url }) {
    try { return sendJSON(res, 200, await history.mcpUse(String(url.searchParams.get("project") || ""))); }
    catch (e) { return sendJSON(res, 500, { error: short(e.message, 300) }); }
  },
  async "/api/mcp/global"({ res, url }) {
    try { return sendJSON(res, 200, { mcp: await mcpAll(url.searchParams.has("fresh")) }); }
    catch (e) { return sendJSON(res, 500, { error: short(e.message, 300) }); }
  },
  async "/api/projects/quality"({ res, url }) {
    try { const chat = projectQualityChat(url.searchParams.get("project"), url.searchParams.get("repo")); await qualityCatchUp(chat); return sendJSON(res, 200, qualityPayload(chat)); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
  async "/api/chats/:id/quality"({ res, url, parts }) {
    const chat = chats.get(parts[2]);
    if (!chat) return sendJSON(res, 404, { error: L("common.task_not_found") });
    const name = url.searchParams.get("repo") || "";
    try { await qualityCatchUp(chat, qualityScope(chat, name).cwd); return sendJSON(res, 200, qualityPayload(chat, name)); }
    catch (e) { return sendJSON(res, 500, { error: short(e.message, 300) }); }
  },
};

export const post = {
  // Links from the page open in the person's default browser (their profile and logins),
  // not in the panel's own Chrome window. Only web links; nothing else gets handed to xdg-open.
  async "/api/tools"({ res, body }) {
    try {
      await setTool(String(body.project || ""), String(body.kind || ""), String(body.name || ""), !!body.enabled);
      return sendJSON(res, 200, { ok: true });
    } catch (e) {
      return sendJSON(res, 400, { error: short(e.message, 300) });
    }
  },
  async "/api/projects/quality/:action"({ res, parts, body }) {
    try { return sendJSON(res, 200, await qualityAction(projectQualityChat(body.project, body.repo), parts[3], body)); }
    catch (e) { return sendJSON(res, e.message === "not found" ? 404 : 400, { error: short(e.message, 300) }); }
  },
  async "/api/mcp/global"({ res, body }) {
    try { return sendJSON(res, 200, await setMcpGlobal(String(body.name || ""), String(body.action || ""))); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
};
