// POST /api/chats/:id/<action>, the conversation: send, answer, stop, undo, fork.
import path from "node:path";
import { forkSession, getSessionMessages } from "@anthropic-ai/claude-agent-sdk";
import { agentEnd, settleChat } from "../agents.mjs";
import { offerWaits } from "../auto-model.mjs";
import { runtime, setEntry, touch } from "../chats.mjs";
import { attachmentsOf } from "../files.mjs";
import { gitStateCache } from "../git.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { held, send, unsend, unsent } from "../messages.mjs";
import { createChat } from "../new-chat.mjs";
import { armIdle, startRuntime } from "../runtime.mjs";
import { short } from "../util.mjs";

export const actions = {
  async send({ res, body, chat }) {
    if (chat.archived) return sendJSON(res, 409, { error: L("common.archived_reactivate_write") });
    const text = String(body.text || "").trim();
    const files = attachmentsOf(body.files);
    if (!text && !files.length) return sendJSON(res, 400, { error: L("task.empty_message") });
    send(chat, text, files);
    return sendJSON(res, 200, { ok: true });
  },
  async "model-offer"({ res, body, chat }) {
    const settle = offerWaits.get(chat.id);
    if (!settle || chat.modelOffer?.id !== body.id) return sendJSON(res, 409, { error: L("task.there_no_pending_model_switch") });
    settle(body.accept === true);
    return sendJSON(res, 200, { ok: true });
  },
  async answer({ res, body, chat }) {
    const rt = runtime.get(chat.id);
    const p = rt?.pending.get(body.pendingId);
    if (!p) return sendJSON(res, 409, { error: L("task.question_no_longer_pending") });
    rt.pending.delete(body.pendingId);
    const kind = chat.pending?.kind;
    chat.pending = null;
    chat.status = "working";
    if (kind === "question") {
      const answers = {};
      for (const [k, v] of Object.entries(body.answers || {})) answers[String(k)] = short(v, 2000);
      p.resolve({ behavior: "allow", updatedInput: { ...p.toolInput, answers } });
      touch(chat, { t: "user", text: Object.values(answers).join(" · ") || L("task.no_answer") });
    } else if (body.decision === "allow" || body.decision === "always") {
      // Approving a plan leaves plan mode, as in the terminal.
      if (p.toolName === "ExitPlanMode" && chat.mode === "plan") chat.mode = "default";
      p.resolve({ behavior: "allow", updatedInput: p.toolInput, ...(body.decision === "always" ? { updatedPermissions: p.suggestions } : {}) });
      touch(chat, { t: "tool", icon: "check", text: body.decision === "always" ? L("task.allowed_wont_ask_again") : L("task.allowed") });
    } else {
      const why = short(body.message, 500);
      p.resolve({ behavior: "deny", message: why ? `El usuario no lo permite: ${why}` : "El usuario no lo permite. Pregúntale cómo seguir." });
      touch(chat, { t: "tool", icon: "x", text: L("task.denied") + (why ? `: ${why}` : "") });
    }
    return sendJSON(res, 200, { ok: true });
  },
  async stop({ res, chat }) {
    // Stop means stop: the messages still queued behind the turn are dropped too, instead of running next.
    const rt = runtime.get(chat.id);
    if (rt) rt.cutting = false;
    const gone = new Set(rt?.input.dropAll());
    for (const [u, id] of held) if (id === chat.id) { held.delete(u); gone.add(u); }
    if (rt) {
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
    return sendJSON(res, 200, { ok: true, unsent: n });
  },
  // "Enviar ya": cuts what Claude is doing so it reads every queued message now, in order.
  async sendnow({ res, chat }) {
    const rt = runtime.get(chat.id), waiting = chat.log.filter((e) => e.queued);
    if (!waiting.length) return sendJSON(res, 409, { error: L("task.there_no_queued_messages_claude") });
    if (!rt || rt.retired || waiting.some((e) => held.has(e.uuid))) return sendJSON(res, 409, { error: L("task.task_starting_messages_go_out") });
    // A second click must not cut the turn that is about to read them.
    if (rt.cutting || waiting.some((e) => rt.forced?.has(e.uuid))) return sendJSON(res, 409, { error: L("task.claude_already_getting_queued_messages") });
    rt.cutting = true;
    rt.forced = new Set(waiting.map((e) => e.uuid));
    try { await rt.q.interrupt(); } catch {
      rt.cutting = false; rt.forced = null;
      return sendJSON(res, 502, { error: L("task.couldnt_interrupt_what_claude_doing") });
    }
    touch(chat, { t: "system", icon: "zap", text: L("task.cut_short_send_n_queued", { n: waiting.length }) });
    return sendJSON(res, 200, { ok: true });
  },
  // A message sent while Claude works, taken back before Claude reads it. Its text goes back to the message box.
  async unsend({ res, body, chat }) {
    const entry = chat.log.find((e) => e.t === "user" && e.uuid && e.uuid === body.uuid);
    if (!entry) return sendJSON(res, 404, { error: L("task.message_not_found") });
    if (entry.queued && await unsend(chat, entry)) {
      unsent(chat, entry);
      touch(chat);
      return sendJSON(res, 200, { ok: true, text: entry.text, files: entry.files || [] });
    }
    if (entry.queued) setEntry(chat, entry, { queued: false });
    return sendJSON(res, 409, { error: L("task.claude_already_read_if_dont") });
  },
  // Undo: files back to how they were before one of your messages. The conversation stays as it is.
  async rewind({ res, body, chat }) {
    const entry = chat.log.find((e) => e.t === "user" && e.uuid && e.uuid === body.uuid);
    if (!entry) return sendJSON(res, 404, { error: L("task.message_cant_undone_predates_feature") });
    if (chat.status !== "idle") return sendJSON(res, 409, { error: L("task.wait_claude_finish_stop_before") });
    if (!chat.sdkSessionId) return sendJSON(res, 409, { error: L("task.task_not_started_yet") });
    const rt = runtime.get(chat.id) || startRuntime(chat);
    let r;
    // The preview lists the files; the real rewind only says whether it worked, so it goes after one.
    try {
      await rt.q.initializationResult();
      r = await rt.q.rewindFiles(entry.uuid, { dryRun: true });
      if (r?.canRewind && !body.dryRun) { const done = await rt.q.rewindFiles(entry.uuid); r = { ...r, ...done, filesChanged: r.filesChanged, insertions: r.insertions, deletions: r.deletions }; }
    }
    catch (e) { armIdle(chat); return sendJSON(res, 409, { error: L("task.could_not_undo") + short(e.message, 200) }); }
    armIdle(chat);
    if (!r?.canRewind) return sendJSON(res, 409, { error: r?.error ? L("task.could_not_undo") + short(r.error, 200) : L("task.there_no_copy_files_moment") });
    const files = (r.filesChanged || []).map((f) => path.relative(chat.cwd, f) || f);
    if (!body.dryRun) {
      touch(chat, { t: "system", icon: "history", text: L("task.undone_n_files_back_before", { n: files.length, m: short(entry.text, 60), a: r.insertions || 0, d: r.deletions || 0 }) });
      gitStateCache.delete(chat.cwd);
    }
    return sendJSON(res, 200, { ok: true, files, insertions: r.insertions || 0, deletions: r.deletions || 0, skippedLinks: r.skippedLinks || 0 });
  },
  // Fork: a new task that starts from this conversation (whole, or cut just before one of your messages).
  async fork({ res, body, chat }) {
    const at = body.uuid ? chat.log.findIndex((e) => e.t === "user" && e.uuid === body.uuid) : -1;
    if (body.uuid && at < 0) return sendJSON(res, 404, { error: L("task.message_cant_used_fork_predates") });
    const cut = at >= 0 ? chat.log[at].prev : undefined;
    let sessionId = null;
    if (chat.sdkSessionId && !(at >= 0 && !cut)) {
      try { ({ sessionId } = await forkSession(chat.sdkSessionId, { dir: chat.cwd, ...(cut && { upToMessageId: cut }) })); }
      catch (e) { return sendJSON(res, 409, { error: L("task.could_not_fork") + short(e.message, 200) }); }
    }
    const base = chat.title || L("common.task");
    const copy = createChat({ name: chat.project, path: chat.cwd }, short(L("task.t_fork", { t: base }), 80), chat.mode, {
      cwd: chat.cwd, ...(chat.repo && { repo: chat.repo }), ...(chat.worktree && { worktree: chat.worktree }), ...(chat.jiraKey && { jiraKey: chat.jiraKey }),
      ...(chat.modelPref && { modelPref: chat.modelPref }), ...(chat.effort && { effort: chat.effort }), ...(typeof chat.chrome === "boolean" && { chrome: chat.chrome }),
      sdkSessionId: sessionId, lastUuid: null, forkOf: chat.id,
    });
    // The fork renumbers every message: the copied ones can't be undone or forked from, and "prev" for the next one is the fork's own last message.
    if (sessionId) copy.lastUuid = (await getSessionMessages(sessionId, { dir: chat.cwd }).catch(() => [])).findLast((m) => m.uuid && !m.parent_tool_use_id && (m.type === "user" || m.type === "assistant"))?.uuid || null;
    copy.log = (at >= 0 ? chat.log.slice(0, at) : chat.log.slice()).map(({ uuid, prev, ...e }) => e);
    copy.asks = (at >= 0 ? chat.asks.slice(0, chat.log.slice(0, at).filter((e) => e.t === "user").length) : chat.asks.slice());
    copy.titleManual = true;
    touch(copy, { t: "system", icon: "git-branch", text: L("task.forked_t", { t: short(base, 60) }) + (at >= 0 ? L("task.just_before_m", { m: short(chat.log[at].text, 60) }) : "") + L("task.shares_folder_original_file_changes") });
    return sendJSON(res, 200, { ok: true, id: copy.id, text: at >= 0 ? chat.log[at].text : "" });
  },
};
