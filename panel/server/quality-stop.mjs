// Checks when Claude finishes a turn: sends it back if a standard fails.
import * as quality from "../quality.mjs";
import { touch } from "./chats.mjs";
import { tilde } from "./config.mjs";
import { L } from "./i18n.mjs";
import { runQuality } from "./quality-run.mjs";
import { keepCheck, lookAtWork, qualityDir, qualityName, workSig } from "./quality-state.mjs";
import { short } from "./util.mjs";

const qualityTally = (items) => {
  const n = (s) => items.filter((i) => i.state === s).length;
  return { pass: n("pass"), fail: n("fail"), todo: n("todo"), untrusted: n("untrusted"), waiting: n("waiting"), total: items.filter((i) => i.state !== "skip").length };
};

// Stop hook: Claude wants to end its turn. Failing blocking commands send it back, up to MAX_ATTEMPTS times per message.
export async function qualityStop(chat, input, signal) {
  // Background work still running: Claude is not done yet; the turn that picks it up ends with its own Stop.
  // A dev server or monitor left running does not count: the check may even need it.
  if ((input?.background_tasks || []).some((t) => !/^(shell|monitor|local_bash)$/.test(t.type))) return {};
  let failed;
  try {
    await lookAtWork(chat);
    keepCheck(chat);
    failed = await runQuality(chat, { signal });
    (chat.work ||= {}).since = Date.now(); // after the checks: what they write is not Claude's
  }
  catch (e) { touch(chat, { t: "error", text: L("quality.couldnt_check_quality") + short(e.message, 300) }); return {}; }
  if (!failed || !chat.quality) return {};
  if (!failed.length) { sayResult(chat); return {}; }
  const reason = sendBack(chat, failed);
  return reason ? { decision: "block", reason } : {};
}
// How it went, in the conversation.
export function sayResult(chat) {
  const t = qualityTally(chat.quality.items), v = { p: t.pass, n: t.total };
  const where = qualityDir(chat) === chat.cwd ? "" : L("quality.d", { d: tilde(qualityDir(chat)) });
  touch(chat, { t: "system", icon: t.fail || t.untrusted ? "alert" : "checklist", text: (t.fail ? L("quality.quality_p_n_met_what", v)
    : t.untrusted ? L("quality.quality_p_n_met_untrusted", { ...v, m: t.untrusted })
    : t.todo ? L("quality.quality_p_n_met_m", { ...v, m: t.todo })
    : t.waiting ? L("quality.quality_p_n_met_waiting", v) : L("quality.quality_p_n_met", v)) + where });
}
// What Claude is told to fix; "" when it won't or can't: from there the person decides.
export function sendBack(chat, failed) {
  const q = chat.quality;
  // Sent back, it changed nothing and the failure is the same: it has explained why it won't fix it. Your call, not another loop.
  const sig = failed.map((f) => f.std.key + "\n" + f.res.out).join("\n"), work = workSig(chat);
  if (q.blockedSig === sig && (!chat.qualityEdited || q.blockedWork === work)) {
    q.gaveUp = true;
    touch(chat, { t: "system", icon: "alert", text: L("quality.quality_x_fails_claude_changed", { x: failed.map((f) => qualityName(f.std)).join(", ") }) });
    return "";
  }
  if ((q.attempts || 0) >= quality.MAX_ATTEMPTS) {
    q.gaveUp = true;
    touch(chat, { t: "error", text: L("quality.quality_x_still_fails_after", { x: failed.map((f) => qualityName(f.std)).join(", "), n: quality.MAX_ATTEMPTS }) });
    return "";
  }
  q.attempts = (q.attempts || 0) + 1;
  q.blockedSig = sig; q.blockedWork = work; chat.qualityEdited = false;
  chat.qualityDirty = true; // the fix may come through Bash, which we don't see: check again at the next stop
  chat.dirtyRepos = [...new Set([...failed.map((f) => f.std.repo || ""), ...q.items.filter((i) => i.state === "stopped").map((i) => i.repo || "")])];
  touch(chat, { t: "system", icon: "alert", text: L("quality.quality_x_fails_claude_keeps", { x: failed.map((f) => qualityName(f.std)).join(", "), a: q.attempts, n: quality.MAX_ATTEMPTS }) });
  return quality.failReason(failed, q.attempts, L, q.items.filter((i) => i.state === "stopped"));
}
