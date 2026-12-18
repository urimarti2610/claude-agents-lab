// Comments on your tickets and PRs: the list with what is new, one conversation, answering, resolving, and read or not.
import { GH_ID_RE, JIRA_ID_RE } from "../../comments.mjs";
import { commentsPropose } from "../comments-propose.mjs";
import { commentsList, commentsReply, commentsResolve, commentsThread, markRead } from "../comments-panel.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { short } from "../util.mjs";

const validId = (id) => JIRA_ID_RE.test(id) || GH_ID_RE.test(id);

export const get = {
  async "/api/comments"({ res, url }) {
    try { return sendJSON(res, 200, await commentsList(url.searchParams.has("fresh"))); }
    catch (e) { return sendJSON(res, 200, { items: [], error: short(e.message, 300) }); }
  },
  async "/api/comments/thread"({ res, url }) {
    const id = String(url.searchParams.get("id") || "");
    if (!validId(id)) return sendJSON(res, 400, { error: L("comments.not_found") });
    try { return sendJSON(res, 200, await commentsThread(id)); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
};

export const post = {
  // Read now; or, with `from`, new again from that comment on.
  async "/api/comments/read"({ res, body }) {
    const id = String(body.id || "");
    if (!validId(id)) return sendJSON(res, 400, { error: L("comments.not_found") });
    markRead(id, body.from ? String(body.from) : "");
    return sendJSON(res, 200, { ok: true });
  },
  async "/api/comments/reply"({ res, body }) {
    const id = String(body.id || "");
    if (!validId(id)) return sendJSON(res, 400, { error: L("comments.not_found") });
    try { await commentsReply(id, { text: body.text, thread: String(body.thread || ""), mention: body.mention || null }); return sendJSON(res, 200, { ok: true }); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
  // A reply written by Claude with the ticket or PR, its comments and the panel's tasks, for the person to review before sending.
  async "/api/comments/propose"({ res, body }) {
    const id = String(body.id || "");
    if (!validId(id)) return sendJSON(res, 400, { error: L("comments.not_found") });
    try { return sendJSON(res, 200, { text: await commentsPropose(id, { to: String(body.to || ""), draft: String(body.draft || ""), thread: String(body.thread || "") }) }); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  async "/api/comments/resolve"({ res, body }) {
    try { await commentsResolve(String(body.id || ""), String(body.thread || ""), body.resolve !== false); return sendJSON(res, 200, { ok: true }); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
};
