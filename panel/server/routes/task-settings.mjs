// POST /api/chats/:id/<action>, how it runs: model, effort, mode, title, archive.
import fs from "node:fs";
import { offerWaits } from "../auto-model.mjs";
import { modelsCache } from "../caches.mjs";
import { deleteChat, runtime, touch } from "../chats.mjs";
import { listStyles } from "../claude-info.mjs";
import { purgeWorktrees } from "../copies.mjs";
import { handOver, sessionKept } from "../delivery-flow.mjs";
import { purgeUploads } from "../files.mjs";
import { git, gitLong } from "../git.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { EFFORTS, MODEL_RE, MODES, MODE_LABEL } from "../options.mjs";
import { invalidateGit } from "../projects.mjs";
import { retitle } from "../titles.mjs";
import { short } from "../util.mjs";

export const actions = {
  async chrome({ res, body, chat }) {
    const rt = runtime.get(chat.id);
    if (rt && chat.status !== "idle") return sendJSON(res, 409, { error: L("common.working_wait_finish_stop") });
    chat.chrome = !!body.on;
    rt?.input.close(); // the next message starts the session again with or without --chrome
    touch(chat, { t: "system", icon: "globe", text: L(chat.chrome ? "task_settings.claude_chrome" : "task_settings.claude_chrome_off") });
    return sendJSON(res, 200, { ok: true, chrome: chat.chrome });
  },
  async styles({ res, chat }) {
    try { return sendJSON(res, 200, await listStyles(chat.cwd)); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 200) }); }
  },
  // … → Ajustes de la tarea. Fast mode and style change live; spend cap and backup model, from the next session.
  async settings({ res, body, chat }) {
    const rt = runtime.get(chat.id), notes = [];
    if ("fast" in body) {
      const fast = !!body.fast;
      if (rt) { try { await rt.q.applyFlagSettings({ fastMode: fast }); } catch (e) { return sendJSON(res, 409, { error: L("task_settings.claude_does_not_accept_fast") + short(e.message, 200) }); } }
      if (fast !== !!chat.fast) notes.push(L(fast ? "task_settings.fast_mode" : "task_settings.fast_mode_off"));
      chat.fast = fast;
    }
    if ("outputStyle" in body) {
      const st = String(body.outputStyle || "").slice(0, 80);
      if (rt) { try { await rt.q.applyFlagSettings({ outputStyle: st || null }); } catch (e) { return sendJSON(res, 409, { error: L("task_settings.claude_does_not_accept_style") + short(e.message, 200) }); } }
      if (st !== (chat.outputStyle || "")) notes.push(L("task_settings.style_s", { s: st || L("common.default") }));
      chat.outputStyle = st || null;
    }
    let restart = false;
    if ("budgetUsd" in body) {
      const b = Math.max(0, Math.min(1000, Number(body.budgetUsd) || 0));
      if (b !== (chat.budgetUsd || 0)) { notes.push(b ? L("task_settings.spend_cap_b_per_session", { b }) : L("task_settings.no_spend_cap")); restart = true; }
      chat.budgetUsd = b || null;
    }
    if ("fallbackModel" in body) {
      const fm = String(body.fallbackModel || "");
      if (fm && !MODEL_RE.test(fm)) return sendJSON(res, 400, { error: L("task_settings.invalid_model") });
      if (fm !== (chat.fallbackModel || "")) { notes.push(fm ? L("task_settings.backup_model_m", { m: modelsCache.data?.find((m) => m.value === fm)?.displayName || fm }) : L("task_settings.no_backup_model")); restart = true; }
      chat.fallbackModel = fm || null;
    }
    // Spend cap and backup model are session options: an idle session closes so the next message starts with them.
    if (restart && rt && chat.status === "idle") rt.input.close();
    else if (restart && rt) notes.push(L("task_settings.applies_once_finishes_what_doing"));
    if (notes.length) touch(chat, { t: "system", icon: "gear", text: L("task_settings.settings") + notes.join(" · ") });
    return sendJSON(res, 200, { ok: true, fast: !!chat.fast, outputStyle: chat.outputStyle || "", budgetUsd: chat.budgetUsd || 0, fallbackModel: chat.fallbackModel || "" });
  },
  async "agent-stop"({ res, body, chat }) {
    const a = chat.agents?.[String(body.id || "")];
    const rt = runtime.get(chat.id);
    if (!a || a.status !== "running" || !rt) return sendJSON(res, 409, { error: L("task_settings.subagent_no_longer_working") });
    if (!a.taskId) return sendJSON(res, 409, { error: L("task_settings.cant_stopped_yet_wait_few") });
    try { await rt.q.stopTask(a.taskId); } catch (e) { return sendJSON(res, 409, { error: L("task_settings.could_not_stop") + short(e.message, 200) }); }
    return sendJSON(res, 200, { ok: true });
  },
  async model({ res, body, chat }) {
    const model = String(body.model || "");
    if (model && !MODEL_RE.test(model)) return sendJSON(res, 400, { error: L("task_settings.invalid_model") });
    const rt = runtime.get(chat.id);
    if (rt) {
      try { await rt.q.setModel(model || undefined); }
      catch (e) { return sendJSON(res, 409, { error: L("task_settings.claude_does_not_accept_model") + short(e.message, 200) }); }
    }
    chat.modelPref = model || null;
    chat.autoModel = null; // chosen by hand: the automatic model no longer applies
    offerWaits.get(chat.id)?.(false);
    const name = modelsCache.data?.find((m) => m.value === model)?.displayName || model || L("common.default");
    touch(chat, { t: "system", text: L("task_settings.model_m", { m: name }) });
    return sendJSON(res, 200, { ok: true, model: chat.modelPref });
  },
  async effort({ res, body, chat }) {
    const effort = String(body.effort || "");
    if (effort && !EFFORTS.has(effort)) return sendJSON(res, 400, { error: L("task_settings.invalid_level") });
    const rt = runtime.get(chat.id);
    if (rt) {
      try { await rt.q.applyFlagSettings({ effortLevel: effort || null }); }
      catch (e) { return sendJSON(res, 409, { error: L("task_settings.claude_does_not_accept_level") + short(e.message, 200) }); }
    }
    chat.effort = effort || null;
    const EFFORT_ES = { low: "common.low", medium: "common.medium", high: "common.high", xhigh: "common.very_high", max: "common.max" };
    touch(chat, { t: "system", text: L("task_settings.effort_e", { e: effort ? L(EFFORT_ES[effort]) : L("task_settings.models_default") }) });
    return sendJSON(res, 200, { ok: true, effort: chat.effort });
  },
  async mode({ res, body, chat }) {
    const mode = String(body.mode || "");
    if (!MODES.has(mode)) return sendJSON(res, 400, { error: L("task_settings.invalid_mode") });
    const rt = runtime.get(chat.id);
    if (rt) {
      try {
        const r = await rt.q.setPermissionMode(mode);
        chat.mode = r?.mode && MODES.has(r.mode) ? r.mode : mode;
      } catch (e) {
        return sendJSON(res, 409, { error: L("task_settings.claude_does_not_accept_mode") + short(e.message, 200) });
      }
    } else {
      chat.mode = mode; // applied when the session starts again
    }
    touch(chat, { t: "system", text: L("task_settings.mode_m", { m: MODE_LABEL[chat.mode] ? L(MODE_LABEL[chat.mode]) : chat.mode }) });
    return sendJSON(res, 200, { ok: true, mode: chat.mode });
  },
  async rename({ res, body, chat }) {
    chat.title = short(body.title, 80);
    // Typed by the person: automatic titles leave it alone. Clearing it hands it back to them.
    chat.titleManual = !!chat.title;
    touch(chat);
    if (!chat.title) retitle(chat);
    return sendJSON(res, 200, { ok: true });
  },
  async archive({ res, chat }) {
    const rt = runtime.get(chat.id);
    if (rt && chat.status !== "idle") return sendJSON(res, 409, { error: L("task_settings.working_stop_before_archiving") });
    rt?.input.close();
    chat.archived = true;
    touch(chat);
    let kept = [];
    if (chat.worktree?.path && !chat.worktree.removed) {
      try { ({ kept } = await purgeWorktrees({ only: chat.worktree.path, closing: chat.id })); } catch (e) { kept = [{ reason: short(e.message, 160) }]; }
    }
    purgeUploads();
    return sendJSON(res, 200, { ok: true, kept });
  },
  // Only an archived task. Its copy goes first (one with changes stays on disk: the task is no longer there to open it).
  async delete({ res, chat }) {
    if (!chat.archived) return sendJSON(res, 409, { error: L("task_settings.only_archived_can_be_deleted") });
    if (chat.worktree?.path && !chat.worktree.removed) {
      try { await purgeWorktrees({ only: chat.worktree.path, closing: chat.id }); } catch {}
    }
    deleteChat(chat.id);
    purgeUploads();
    return sendJSON(res, 200, { ok: true });
  },
  async unarchive({ res, chat }) {
    // Its copy was removed with "Borrar copias": make it again from its branch, at the same place.
    const wt = chat.worktree;
    let note = "";
    if (wt?.removed) {
      if (!fs.existsSync(wt.path)) {
        try {
          // Its branch may have been deleted after the merge: then from the remote's, or from the main one.
          let from = "";
          if (!(await git(wt.repo, "rev-parse", "--verify", "--quiet", `refs/heads/${wt.branch}`)).ok)
            for (const ref of [`origin/${wt.branch}`, "origin/HEAD", "HEAD"]) if ((await git(wt.repo, "rev-parse", "--verify", "--quiet", ref + "^{commit}")).ok) { from = ref; break; }
          await gitLong(wt.repo, "worktree", "add", ...(from ? ["--no-track", "-b", wt.branch, wt.path, from] : [wt.path, wt.branch]));
          if (from) note = L("task_settings.branch_b_no_longer_existed", { b: wt.branch, r: from });
          invalidateGit();
        }
        catch (e) { return sendJSON(res, 409, { error: L("task_settings.could_not_make_separate_copy") + short(e.message, 200) }); }
      }
      delete wt.removed;
    }
    chat.archived = false;
    // Claude Code deletes old conversations (30 days by default): resuming one that is gone would fail, so it starts afresh.
    const gone = !!chat.sdkSessionId && !runtime.has(chat.id) && !sessionKept(chat.sdkSessionId);
    if (gone) chat.sdkSessionId = null;
    touch(chat, note ? { t: "system", icon: "git-branch", text: note } : undefined);
    if (gone) touch(chat, { t: "system", icon: "alert", text: L("task_settings.claude_code_no_longer_keeps") });
    if (chat.delivery?.prs?.length) await handOver(chat); // Claude must know which of its PRs are merged
    return sendJSON(res, 200, { ok: true, gone });
  },
};
