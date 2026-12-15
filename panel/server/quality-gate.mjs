// Before Claude finishes the task (opens or merges its PR, moves its ticket) its standards are checked. What fails goes back
// to Claude to fix; what still isn't met, for whatever reason, is decided by the person.
import { finishes } from "../delivery.mjs";
import { touch } from "./chats.mjs";
import { ticketTask } from "./delivery-flow.mjs";
import { L } from "./i18n.mjs";
import { lookAtChecks } from "./pr-checks.mjs";
import { runQuality } from "./quality-run.mjs";
import { acceptOpen, isAccepted, keepCheck, lookAtWork, noteTouched, openStandards } from "./quality-state.mjs";
import { sayResult, sendBack } from "./quality-stop.mjs";
import { short } from "./util.mjs";

const deny = (reason) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });
const STATES = { fail: "quality.state_fail", todo: "quality.state_todo", untrusted: "quality.state_untrusted", setup: "quality.state_setup", waiting: "quality.checks_waiting" };
const ASK = { pr: "quality.gate_ask_pr", merge: "quality.gate_ask_merge", jira: "quality.gate_ask_jira" };
const queue = new Map(); // chat id -> the last one: two PRs opened at once are checked one after the other

// PreToolUse hook. ask(questions) → what the person answers, as for Claude's own questions.
export function qualityGate(chat, input, ask, signal) {
  const step = finishes(input?.tool_name, input?.tool_input);
  if (!step) return Promise.resolve({});
  const run = (queue.get(chat.id) || Promise.resolve()).then(() => gate(chat, step, input, ask, signal));
  const done = run.catch(() => {}).then(() => { if (queue.get(chat.id) === done) queue.delete(chat.id); });
  queue.set(chat.id, done);
  return run;
}

async function gate(chat, step, input, ask, signal) {
  let problem = ""; // the check itself could not be done
  const check = async () => {
    problem = "";
    try {
      await lookAtWork(chat);
      keepCheck(chat);
      const failed = await runQuality(chat, { signal });
      if (step !== "pr") await lookAtChecks(chat);
      return failed;
    } catch (e) { problem = short(e.message, 300); return null; }
    finally {
      (chat.work ||= {}).since = Date.now(); // what the checks write is not Claude's
      noteTouched(chat, input.tool_name, input.tool_input, !!input.agent_id); // this call may commit: the end of the turn looks again
    }
  };
  const failed = await check();
  if (signal?.aborted) return deny(L("quality.gate_stopped"));
  if (failed?.length) {
    const back = sendBack(chat, failed);
    if (back) return deny(`${back}\n\n${L("quality.gate_not_done")}`);
  } else if (failed) sayResult(chat);

  for (;;) {
    const open = openStandards(chat, { checks: step !== "pr" });
    if (!problem && (!open.length || isAccepted(chat, open))) return {};
    // The panel moves the ticket by itself when the PR's checks pass: nobody has to decide anything yet.
    if (!problem && step === "jira" && ticketTask(chat) && open.every((s) => s.state === "waiting")) return deny(L("quality.gate_wait_checks"));
    const onlyYou = !problem && open.every((s) => s.state === "todo");
    const confirm = { label: L("quality.gate_confirm"), description: L("quality.gate_confirm_more") }, again = { label: L("quality.gate_again"), description: L("quality.gate_again_more") };
    const go = { label: L("quality.gate_go"), description: L("quality.gate_go_more") }, no = { label: L("quality.gate_no"), description: L("quality.gate_no_more") };
    const what = problem ? L("quality.couldnt_check_quality") + problem : open.map((s) => `${s.name} (${L(STATES[s.state] || "quality.state_unchecked")})`).join(", ");
    const question = L(ASK[step], { x: what });
    const r = await ask([{ question, header: L("quality.gate_header"), multiSelect: false, options: [onlyYou ? confirm : again, go, no] }]);
    const said = r?.behavior === "allow" ? r.updatedInput?.answers?.[question] : null;
    if (!said || signal?.aborted) return deny(L("quality.gate_stopped"));
    if (onlyYou && said === confirm.label) {
      for (const i of chat.quality.items) if (i.state === "todo" && open.some((s) => s.key === i.key)) Object.assign(i, { state: "pass", by: Date.now() });
      touch(chat);
    } else if (!onlyYou && said === again.label) {
      for (const i of chat.quality?.items || []) if (/^(fail|stopped|untrusted|setup)$/.test(i.state) && i.kind !== "checks") i.state = "queued";
      if (!chat.qualityDirty) { chat.qualityDirty = true; chat.dirtyRepos = []; } // only those: the rest keep their result
      await check();
      if (signal?.aborted) return deny(L("quality.gate_stopped"));
    } else if (said === go.label) {
      if (!problem) acceptOpen(chat, open);
      touch(chat, { t: "system", icon: "alert", text: L("quality.accepted_x", { x: what }) });
      return {};
    } else return deny(L("quality.gate_refused") + (said === no.label ? "" : "\n" + said));
  }
}
