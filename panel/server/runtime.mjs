// One Claude session per task: start it, feed it messages, read what it says, close it when idle.
import crypto from "node:crypto";
import fs from "node:fs";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { isAgentEvent } from "../background.mjs";
import { deliveryBriefing } from "../delivery.mjs";
import { GUIDE_SKILL, guideBriefing } from "../guide.mjs";
import { forbidden } from "../crew.mjs";
import { chromeNo } from "../crew-chrome.mjs";
import { CREW_LOOK, CREW_SERVER, crewBriefing, crewNote } from "../crew-prompts.mjs";
import { cutTurn, readUuids } from "../queue.mjs";
import { quickBriefing } from "../quick.mjs";
import { freshClaude } from "./claude-update.mjs";
import { agentEnd, agentOf, agentStep, runningNow, settleChat } from "./agents.mjs";
import { toolPrefs, usageCache } from "./caches.mjs";
import { chats, chromeOn, runtime, save, setEntry, summary, touch } from "./chats.mjs";
import { EVIDENCE, IDLE_CLOSE_MS, PORT, UPLOADS, panelConfig } from "./config.mjs";
import { handOver, notePrCall, notePrResults, planQa } from "./delivery-flow.mjs";
import { maybeReview } from "./dept-review.mjs";
import { broadcast } from "./events.mjs";
import { hooks } from "./hooks.mjs";
import { L } from "./i18n.mjs";
import { langBriefing } from "./lang.mjs";
import { applyMcpOff } from "./mcp-global.mjs";
import { EFFORTS, MODES } from "./options.mjs";
import { projectContext, sharedDoc } from "./project-context.mjs";
import { noteTouched, qualityBriefing, repoBriefing } from "./quality-state.mjs";
import { qualityStop } from "./quality-stop.mjs";
import { addSpend } from "./spend.mjs";
import { CLAUDE } from "./system.mjs";
import { mcpToSkip, spawnTeamClaude, teamTmp } from "./team-pc.mjs";
import { briefSkip, guideOn, sessionPlugins, teamSkillNames, teamSkillsSig } from "./teams.mjs";
import { retitle } from "./titles.mjs";
import { describeTool, noteExt, permissionDetail, resultText, toolDetail } from "./tool-text.mjs";
import { account } from "./usage-plan.mjs";
import { projectTarget } from "./projects.mjs";
import { clip, short } from "./util.mjs";

// The last background task is done: Claude usually picks up its result in a new turn (which ends with its own
// "result"); if it doesn't within a few seconds, the task is ready.
function settleSoon(chat, rt) {
  chat.activity = L("task.thinking"); chat.activityIcon = "sync";
  clearTimeout(rt.settleTimer);
  rt.settleTimer = setTimeout(() => { if (!chat.awaitingAgents) return; settleChat(chat); touch(chat); armIdle(chat); }, 8000);
}

function makeInput() {
  const buf = [];
  let wake = null;
  let closed = false;
  return {
    // content: plain text, or a list of blocks (text + images).
    push(content, uuid) {
      buf.push({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, ...(uuid && { uuid }) });
      wake?.();
    },
    close() {
      closed = true;
      wake?.();
    },
    // Takes back a message the session has not read yet (its uuid, or every one): true / the uuids taken.
    drop(uuid) {
      const i = buf.findIndex((m) => m.uuid === uuid);
      if (i >= 0) buf.splice(i, 1);
      return i >= 0;
    },
    dropAll() {
      return buf.splice(0).map((m) => m.uuid).filter(Boolean);
    },
    async *iter() {
      for (;;) {
        while (buf.length) yield buf.shift();
        if (closed) return;
        await new Promise((r) => (wake = r));
        wake = null;
      }
    },
  };
}

export function armIdle(chat) {
  if (chat.status === "idle") { handOver(chat, { move: true }).then(() => maybeReview(chat)); planQa(chat); }
  const rt = runtime.get(chat.id);
  if (!rt) return;
  clearTimeout(rt.idleTimer);
  if (retireStale(chat) || (rt.letGo && retire(chat))) return;
  rt.idleTimer = setTimeout(() => {
    if (chat.status === "idle") rt.input.close();
  }, IDLE_CLOSE_MS);
}

// A session keeps the Claude account it started with. After switching accounts, close the ones that are not working:
// they start again, with the new account, on their next message. Messages sent while it closes wait in rt.retired.
// The same when the team's skills changed since it started (a document was updated): it starts again with the new ones,
// but not while something it left in the background is still running.
function retireStale(chat) {
  const rt = runtime.get(chat.id);
  if (!rt || rt.retired || chat.status !== "idle" || chat.log.some((e) => e.queued)) return false;
  if (rt.account === account.key() && (rt.skills === teamSkillsSig(chat.project) || runningNow(chat).procs)) return false;
  return retire(chat);
}
function retire(chat) {
  const rt = runtime.get(chat.id);
  if (!rt || rt.retired || chat.status !== "idle" || chat.log.some((e) => e.queued)) return false;
  rt.retired = [];
  rt.input.close();
  return true;
}
// Stopped while its session closes: what waited for the next one doesn't start it. Claude reads it with the next message.
const unread = new Map(); // chat id -> [[content, uuid]]
export function stopRetired(chat) {
  const rt = runtime.get(chat.id);
  if (!rt?.retired?.length) return false;
  unread.set(chat.id, [...(unread.get(chat.id) || []), ...rt.retired.splice(0)]);
  return true;
}
// A team's task that has nothing to do now: its Claude, and what it left running, closes when its turn ends instead of
// staying open half an hour. Its next message opens it again where it was.
export function letGo(chat) {
  const rt = runtime.get(chat.id);
  if (rt && !retire(chat)) rt.letGo = true;
}
// The same for one that was just stopped, whatever it had running in the background (a test suite, a server): if it doesn't
// settle by itself, its Claude is closed, and all of that ends with it.
export async function cutOff(chat, ms = 3000) {
  letGo(chat);
  const rt = runtime.get(chat.id);
  for (const end = Date.now() + ms; rt && runtime.get(chat.id) === rt && chat.status !== "idle"; await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) return void rt.q.close();
}

// The folder of its project or repo, not of its own copy.
const folderOf = (chat) => { try { const { proj, target } = projectTarget(chat.project, chat.repo); return (target || proj).path; } catch { return ""; } };
// A session's controls (interrupt, setModel…) before its Claude Code exists: each call waits for it.
const later = (ready) => new Proxy({}, { get: (_, k) => (...a) => ready.then((q) => q[k](...a)) });

export function startRuntime(chat) {
  const input = makeInput();
  account.check();
  const rt = { account: account.key(), skills: teamSkillsSig(chat.project), input, pending: new Map(), idleTimer: null, q: null, tools: new Map(), live: null, prCalls: new Map() };
  runtime.set(chat.id, rt);

  const canUseTool = (toolName, toolInput, { signal, suggestions }) =>
    new Promise((resolve) => {
      // The team that works by itself (crew.mjs): nobody is there to answer, so what needs a person is not done.
      if (chat.crew?.alone) {
        if (toolName !== "AskUserQuestion") touch(chat, { t: "tool", icon: "x", text: L("crew.not_allowed_alone", { x: describeTool(toolName, toolInput).text }) });
        return resolve({ behavior: "deny", message: toolName === "AskUserQuestion" ? "Nadie va a contestar: decide tú lo más razonable y dilo en tu resumen." : "No hay nadie que lo autorice. Hazlo de otra forma permitida, o deja en «needs» lo que falta." });
      }
      if (toolName === CREW_LOOK) return resolve({ behavior: "allow", updatedInput: toolInput }); // only looks
      const pid = crypto.randomUUID();
      const isQuestion = toolName === "AskUserQuestion";
      chat.pending = {
        id: pid,
        kind: isQuestion ? "question" : "permission",
        tool: toolName,
        title: describeTool(toolName, toolInput).text,
        icon: describeTool(toolName, toolInput).icon,
        detail: isQuestion ? "" : permissionDetail(toolName, toolInput),
        questions: isQuestion ? toolInput.questions || [] : undefined,
        canAlways: !isQuestion && Array.isArray(suggestions) && suggestions.length > 0,
      };
      chat.status = "waiting";
      rt.pending.set(pid, { resolve, toolInput, suggestions, toolName });
      touch(chat, isQuestion ? { t: "tool", icon: "question", text: L("task.asked_question") } : { t: "tool", icon: "lock", text: L("task.asks_permission_x", { x: describeTool(toolName, toolInput).text }) });
      signal?.addEventListener("abort", () => {
        if (rt.pending.delete(pid)) {
          if (chat.pending?.id === pid) {
            chat.pending = null;
            // Nothing left to answer: back to what it was doing.
            if (chat.status === "waiting") { if (chat.awaitingAgents) settleChat(chat); else chat.status = "working"; }
          }
          resolve({ behavior: "deny", message: "Cancelado" });
          touch(chat);
        }
      });
    });

  const shared = sharedDoc(chat.project) ? projectContext.briefing(chat.project, briefSkip(chat.project)) : "";
  const team = chat.crew ? null : hooks.crewTools(chat);
  const brief = [repoBriefing(chat), qualityBriefing(chat), langBriefing(chat), deliveryBriefing(chat.delivery), quickBriefing(chat), crewBriefing(chat, hooks.crewSuite(chat), hooks.crewChrome(chat)), team?.started && crewNote(), guideOn(chat.project) && guideBriefing(), shared].filter(Boolean).join("\n\n");
  // The team that works by itself keeps to its part of the computer (team-pc.mjs).
  const tmp = chat.crew && teamTmp(chat), skip = chat.crew ? mcpToSkip(chat.cwd, folderOf(chat)) : [];
  const env = { ...(panelConfig.suggestNearLimit === true && { CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: "true" }), ...(tmp && { TMPDIR: tmp }) };
  const settings = { ...(typeof chat.fast === "boolean" && { fastMode: chat.fast }), ...(chat.outputStyle && { outputStyle: chat.outputStyle }), ...(skip.length && { deniedMcpServers: skip }) };
  const options = {
    cwd: chat.cwd,
    ...(chat.crew && { spawnClaudeCodeProcess: spawnTeamClaude }),
    resume: chat.sdkSessionId || undefined,
    canUseTool,
    // The project's own team, for the chats that are not part of it.
    ...(team && { mcpServers: { [CREW_SERVER]: team.server } }),
    settingSources: ["user", "project", "local"],
    systemPrompt: { type: "preset", preset: "claude_code", ...(brief && { append: brief }) },
    // Quality standards: when Claude ends a turn that changed files, the panel checks them and may send it back to work.
    hooks: {
      Stop: [{ timeout: 3600, hooks: [(input, _id, { signal }) => qualityStop(chat, input, signal)] }],
      ...(chat.crew && { PreToolUse: [{ matcher: "Bash", hooks: [async (input) => {
        const why = chat.crew.alone && forbidden(input?.tool_input?.command, chat.crew.base, hooks.crewSuite(chat));
        return why ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: why } } : {};
      }] }, { matcher: "mcp__claude-in-chrome__.*", hooks: [async (input) => {
        // The level as it is now, so lowering it counts at once. What it allows still goes through the task's mode.
        const why = chat.crew.alone && chromeNo(hooks.crewChrome(chat), input?.tool_name, input?.tool_input, PORT);
        return why ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: why } } : {};
      }] }] }),
    },
    pathToClaudeCodeExecutable: CLAUDE,
    permissionMode: MODES.has(chat.mode) ? chat.mode : undefined,
    // Subagents: their text too (not only their tool calls), and a one-line summary of what each is doing every ~30 s.
    forwardSubagentText: true,
    // Backups of the files Claude changes, so a message's changes can be undone (rewindFiles).
    enableFileCheckpointing: true,
    // Pasted files live in the panel's own folder: Claude may read them without asking.
    // The project's shared context too: Claude reads those files instead of asking Confluence or Jira.
    // A QA task's material (issue, comments, PRs), where Claude also leaves its evidence.
    additionalDirectories: [UPLOADS, EVIDENCE, ...(tmp ? [tmp] : []), ...(shared ? [projectContext.folder(chat.project)] : []), ...(chat.qaDir && fs.existsSync(chat.qaDir) ? [chat.qaDir] : []), ...(chat.estadoDir && fs.existsSync(chat.estadoDir) ? [chat.estadoDir] : [])],
    // After each turn, a guess of what you'll ask next (rides on the prompt cache, so nearly free).
    promptSuggestions: true,
    // Claude Code stops them near the plan's limit (from 75 % of the week) unless this is set (Preferences → Modelo).
    ...(Object.keys(env).length && { env: { ...process.env, ...env } }),
    agentProgressSummaries: true,
    model: chat.modelPref || undefined,
    // Task settings (… → Ajustes de la tarea): spend cap and backup model only take effect when a session starts.
    fallbackModel: chat.fallbackModel || undefined,
    maxBudgetUsd: chat.budgetUsd > 0 ? chat.budgetUsd : undefined,
    settings: Object.keys(settings).length ? settings : undefined,
    settingsDelivery: "argv", // no secrets in them, and any version of Claude Code reads them
    effort: EFFORTS.has(chat.effort) ? chat.effort : undefined,
    // --replay-user-messages: Claude Code says when it reads each message, also halfway through a turn (see queue.mjs).
    // Claude in Chrome: SDK sessions only get it with the CLI's --chrome flag.
    extraArgs: { "replay-user-messages": null, ...(chromeOn(chat) && { chrome: null }) },
    // Skills switched off for this project in the panel (panel chats only; the terminal has no per-project switch).
    skills: toolPrefs[chat.project]?.skillsOff?.length && toolPrefs[chat.project].skillsOn ? [...toolPrefs[chat.project].skillsOn, ...teamSkillNames(chat.project), ...(guideOn(chat.project) ? [GUIDE_SKILL] : [])] : undefined,
    // The panel's own guide, and the team's skills (Preferences → Equipo), for everyone and for this person's role.
    plugins: sessionPlugins(chat.project),
  };
  // Claude Code opens once it is up to date (see claude-update.mjs). Until then rt.q holds what is asked of it.
  const ready = freshClaude().then(() => query({ prompt: input.iter(), options }));
  rt.q = later(ready);
  applyMcpOff(chat, rt.q);

  (async () => {
    try {
      for await (const msg of await ready) handleMessage(chat, msg);
    } catch (e) {
      touch(chat, { t: "error", text: L("task.claude_error") + short(e.message, 500) });
    } finally {
      clearTimeout(rt.idleTimer);
      for (const p of rt.pending.values()) p.resolve({ behavior: "deny", message: "Sesión cerrada" });
      runtime.delete(chat.id);
      for (const a of Object.values(chat.agents || {})) agentEnd(a, "stopped");
      clearTimeout(rt.settleTimer);
      const waiting = rt.retired || [];
      chat.awaitingAgents = false;
      chat.status = waiting.length ? "working" : "idle";
      chat.activity = waiting.length ? L("task.thinking") : "";
      chat.pending = null;
      for (const e of chat.log) if (e.queued) setEntry(chat, e, { queued: false });
      touch(chat);
      for (const [content, uuid] of waiting) deliverNow(chat, content, uuid);
    }
  })();
  return rt;
}

function handleMessage(chat, msg) {
  // Claude has read these messages (and everything queued before them).
  for (const uuid of readUuids(msg)) pickedUp(chat, uuid);
  // A replay is not a new step of the conversation: "Bifurcar desde aquí" can't cut there.
  if (msg.uuid && !msg.isReplay && !msg.parent_tool_use_id && (msg.type === "assistant" || msg.type === "user")) chat.lastUuid = msg.uuid;
  if (msg.type === "system" && msg.subtype === "init") {
    chat.sdkSessionId = msg.session_id;
    chat.model = msg.model;
    touch(chat);
    return;
  }
  if (msg.type === "system" && msg.subtype === "background_tasks_changed") {
    const rt = runtime.get(chat.id);
    if (!rt) return;
    rt.live = msg.tasks || [];
    // Mid-turn nothing changes: the turn's own "result" settles the task. Once it has ended, follow the list.
    if (chat.status === "idle" || chat.awaitingAgents) {
      clearTimeout(rt.settleTimer);
      const now = runningNow(chat);
      if (now.agents || now.procs) { settleChat(chat); touch(chat); }
      else if (chat.awaitingAgents) { settleSoon(chat, rt); touch(chat); }
    }
    return;
  }
  if (msg.type === "system" && /^task_(started|progress|notification)$/.test(msg.subtype) && isAgentEvent(msg, chat.agents)) {
    const a = agentOf(chat, msg.tool_use_id);
    if (msg.description && !a.desc) a.desc = msg.description;
    if (msg.subagent_type) a.type = msg.subagent_type;
    if (msg.task_id) a.taskId = msg.task_id;
    if (typeof msg.is_backgrounded === "boolean") a.bg = msg.is_backgrounded;
    if (msg.usage) { a.tokens = msg.usage.total_tokens || a.tokens; a.tools = msg.usage.tool_uses ?? a.tools; a.ms = msg.usage.duration_ms; }
    if (msg.summary) a.summary = short(msg.summary, 300);
    if (msg.subtype === "task_notification") {
      agentEnd(a, msg.status === "completed" ? "done" : msg.status === "failed" ? "failed" : "stopped");
      const rt = runtime.get(chat.id), now = runningNow(chat);
      if (chat.awaitingAgents && rt && !now.agents && !now.procs) settleSoon(chat, rt);
    }
    touch(chat);
    return;
  }
  if (msg.type === "assistant") {
    if (msg.parent_tool_use_id) {
      // Subagent work: kept on its Agent row (and the task list), not in the conversation.
      const a = agentOf(chat, msg.parent_tool_use_id);
      let changed = false;
      for (const b of msg.message?.content || []) {
        if (b.type === "tool_use") {
          notePrCall(chat, b);
          noteExt(chat, b.name, b.input, b.id, true);
          noteTouched(chat, b.name, b.input, true);
          const d = describeTool(b.name, b.input);
          a.last = d.text; a.seen = (a.seen || 0) + 1; a.tools = Math.max(a.tools, a.seen);
          agentStep(chat, a, { k: "tool", icon: d.icon, text: d.text });
          chat.activity = L("task.helper") + d.text;
          chat.activityIcon = "agent";
          changed = true;
        } else if (b.type === "text" && b.text.trim()) {
          agentStep(chat, a, { k: "text", text: clip(b.text, 1200) });
          changed = true;
        }
      }
      if (changed) touch(chat);
      return;
    }
    // Claude speaks on its own (a background subagent or command finished): it is working again.
    if (chat.awaitingAgents || chat.status === "idle") { chat.awaitingAgents = false; chat.status = "working"; }
    for (const b of msg.message?.content || []) {
      if (b.type === "text" && b.text.trim()) {
        chat.lastReply = b.text;
        chat.activity = L("task.writing");
        chat.activityIcon = "comment";
        touch(chat, { t: "claude", text: b.text });
      } else if (b.type === "tool_use" && b.name !== "AskUserQuestion") {
        const d = describeTool(b.name, b.input);
        notePrCall(chat, b);
        noteExt(chat, b.name, b.input, b.id);
        noteTouched(chat, b.name, b.input);
        chat.activity = d.text;
        chat.activityIcon = d.icon;
        const entry = { t: "tool", id: b.id, name: b.name, icon: d.icon, text: d.text, ...toolDetail(b.name, b.input) };
        if (b.name === "Agent" || b.name === "Task") {
          const a = agentOf(chat, b.id);
          a.desc = b.input?.description || short(b.input?.prompt, 80) || "";
          a.type = b.input?.subagent_type || "general-purpose";
          a.prompt = clip(b.input?.prompt, 2000);
          if (b.input?.model) a.model = b.input.model;
        }
        runtime.get(chat.id)?.tools.set(b.id, entry);
        touch(chat, entry);
      }
    }
    return;
  }
  if (msg.type === "user" && Array.isArray(msg.message?.content)) notePrResults(chat, msg.message.content);
  // A subagent's own subagents: their end comes inside its messages.
  if (msg.type === "user" && msg.parent_tool_use_id && Array.isArray(msg.message?.content)) {
    let ended = false;
    for (const b of msg.message.content) {
      const a = b.type === "tool_result" && chat.agents?.[b.tool_use_id];
      if (a && !a.bg && a.status === "running") { agentEnd(a, b.is_error ? "failed" : "done"); ended = true; }
    }
    if (ended) touch(chat);
    return;
  }
  if (msg.type === "user" && !msg.parent_tool_use_id && Array.isArray(msg.message?.content)) {
    const tools = runtime.get(chat.id)?.tools;
    for (const b of msg.message.content) {
      if (b.type !== "tool_result") continue;
      const entry = tools?.get(b.tool_use_id);
      if (!entry) continue;
      const out = resultText(b.content);
      entry.output = out.length > 6000 ? out.slice(0, 6000) + "\n…" : out;
      entry.outLines = out ? out.split("\n").length : 0;
      entry.isError = !!b.is_error;
      tools.delete(b.tool_use_id);
      const a = chat.agents?.[b.tool_use_id];
      if (a && !a.bg) agentEnd(a, b.is_error ? "failed" : "done");
      save(chat);
      broadcast({ type: "chat", chat: summary(chat), update: { id: entry.id, output: entry.output, outLines: entry.outLines, isError: entry.isError } });
    }
    return;
  }
  // Near or at the plan's limit: the page says why there are no suggestions (see renderSuggest).
  if (msg.type === "rate_limit_event") {
    if (runtime.get(chat.id)?.account !== account.key()) return; // the limit of the account used before
    const r = msg.rate_limit_info || {};
    const next = r.status && r.status !== "allowed" && r.resetsAt ? { full: r.status === "rejected", until: r.resetsAt * 1000 } : null;
    if (JSON.stringify(next) !== JSON.stringify(chat.planLimit || null)) { chat.planLimit = next; touch(chat); }
    return;
  }
  if (msg.type === "prompt_suggestion") {
    chat.suggestion = short(msg.suggestion, 500) || null;
    touch(chat);
    return;
  }
  if (msg.type === "result") {
    const mu = Object.values(msg.modelUsage || {});
    if (mu.length) {
      const sum = (k) => mu.reduce((a, m) => a + (m[k] || 0), 0);
      chat.tokens = { input: sum("inputTokens"), output: sum("outputTokens"), cacheRead: sum("cacheReadInputTokens"), cacheWrite: sum("cacheCreationInputTokens") };
    }
    const rtc = runtime.get(chat.id);
    rtc?.q.getContextUsage().then((c) => {
      chat.context = { pct: Math.round(c.percentage), used: c.totalTokens, max: c.maxTokens };
      // Tokens each MCP server's loaded tools take in this task's context (deferred ones count once loaded).
      const mcpTok = {};
      for (const t of c.mcpTools || []) if (t.isLoaded !== false) mcpTok[t.serverName] = (mcpTok[t.serverName] || 0) + t.tokens;
      for (const [k, x] of Object.entries(chat.ext ||= {})) if (k.startsWith("mcp:")) x.tokens = mcpTok[k.slice(4)] || 0;
      for (const [srv, n] of Object.entries(mcpTok)) (chat.ext["mcp:" + srv] ||= { calls: 0 }).tokens = n;
      touch(chat);
    }).catch(() => {});
    usageCache.t = 0;
    const total = Number(msg.total_cost_usd) || 0;
    if (total > (chat.costUsd || 0)) addSpend(total - (chat.costUsd || 0));
    chat.costUsd = Math.max(chat.costUsd || 0, total);
    clearTimeout(rtc?.settleTimer);
    settleChat(chat);
    chat.turns = (chat.turns || 0) + 1;
    // Cut short by "Enviar ya": Claude goes straight on with the queued messages, so the task neither failed nor is ready.
    const cut = rtc?.cutting && cutTurn(msg);
    if (rtc) rtc.cutting = false;
    if (cut) {
      if (chat.log.some((e) => e.queued)) { chat.awaitingAgents = false; chat.status = "working"; chat.activity = L("task.thinking"); chat.activityIcon = "sync"; }
      touch(chat);
    } else if (msg.is_error || msg.subtype !== "success") {
      touch(chat, { t: "error", text: L("task.task_stopped") + (msg.subtype || "error") });
    } else {
      touch(chat, { t: "done", text: L("task.done_n_s", { n: Math.round((msg.duration_ms || 0) / 1000) }), turnTokens: (msg.usage?.input_tokens || 0) + (msg.usage?.output_tokens || 0) + (msg.usage?.cache_read_input_tokens || 0) + (msg.usage?.cache_creation_input_tokens || 0) });
    }
    armIdle(chat);
    if (!msg.is_error && msg.subtype === "success") retitle(chat);
  }
}
export function deliverNow(chat, content, uuid) {
  if (!chats.has(chat.id)) return;
  const rt = runtime.get(chat.id) || startRuntime(chat);
  if (rt.retired) { rt.retired.push([content, uuid]); return; }
  clearTimeout(rt.idleTimer);
  for (const m of unread.get(chat.id) || []) rt.input.push(...m);
  unread.delete(chat.id);
  rt.input.push(content, uuid);
}
function pickedUp(chat, uuid) {
  const at = chat.log.findIndex((e) => e.t === "user" && e.uuid === uuid);
  if (at < 0) return;
  for (let i = 0; i <= at; i++) if (chat.log[i].queued) setEntry(chat, chat.log[i], { queued: false });
}
hooks.retireStale = retireStale;
