// The standard "every check of the PR passes": follows the checks of the task's PRs on GitHub, and lets its ticket go on.
import { chats, save, touch } from "./chats.mjs";
import { releaseTicket } from "./delivery-flow.mjs";
import { checkSummary, ghJSON } from "./gh.mjs";
import { git } from "./git.mjs";
import { projectRepo } from "./github.mjs";
import { L } from "./i18n.mjs";
import { repoDir } from "./quality-state.mjs";

const SETTLE = 60_000; // GitHub adds a PR's checks little by little: all green counts once its commit has been there a while
const looking = new Map(); // chat id -> the look going on
const pending = (chat) => (chat.quality?.items || []).filter((i) => i.kind === "checks" && (i.state === "waiting" || i.state === "fail"));

export function lookAtChecks(chat, { settle = SETTLE } = {}) {
  if (!looking.has(chat.id)) looking.set(chat.id, look(chat, settle).finally(() => looking.delete(chat.id)));
  return looking.get(chat.id);
}
async function look(chat, settle) {
  for (const it of pending(chat)) {
    let prs = (chat.delivery?.prs || []).filter((p) => p.state !== "closed");
    if (it.repo) { const r = await projectRepo(chat.project, it.repo).catch(() => null); prs = prs.filter((p) => r && p.repo.toLowerCase() === r.repo.toLowerCase()); }
    if (!prs.length) continue;
    let now;
    try { now = await checksOf(chat, it, prs, settle); } catch { continue; } // GitHub doesn't answer: the next look will say
    if (!chat.quality.items.includes(it)) continue; // checked again meanwhile
    const was = it.state, same = was === now.state && it.out === now.out;
    Object.assign(it, now);
    if (same) save(chat);
    else touch(chat, was !== now.state && now.state !== "waiting" ? { t: "system", icon: now.state === "pass" ? "checklist" : "alert", text: `${it.name}: ${now.out}` } : undefined);
  }
  await releaseTicket(chat);
}
async function checksOf(chat, it, prs, settle) {
  const dir = repoDir(chat, it.repo || ""), seen = { ...it.seen }, notes = [];
  const [branch, head] = (await Promise.all([git(dir, "branch", "--show-current"), git(dir, "rev-parse", "HEAD")])).map((r) => (r.ok ? r.out.trim() : ""));
  const states = await Promise.all(prs.map(async (p) => {
    if (p.state === "merged") return "pass";
    const v = await ghJSON(["pr", "view", String(p.number), "-R", p.repo, "--json", "state,headRefName,headRefOid,statusCheckRollup"]);
    if (v.state === "MERGED") return "pass";
    const s = checkSummary(v.statusCheckRollup || []), n = `#${p.number}`;
    if (seen[p.url]?.sha !== v.headRefOid) seen[p.url] = { sha: v.headRefOid, t: Date.now() };
    if (branch && branch === v.headRefName && head !== v.headRefOid) { notes.push(L("quality.checks_not_pushed", { n })); return "waiting"; }
    if (s.fail) { notes.push(L("quality.checks_n_fail_x", { n, x: s.failed.join(", ") })); return "fail"; }
    if (!s.total) { notes.push(L("quality.checks_none", { n })); return "waiting"; }
    if (s.pending || Date.now() - seen[p.url].t < settle) { notes.push(L("quality.checks_running", { n, a: s.ok, b: s.total })); return "waiting"; }
    return "pass";
  }));
  const state = states.includes("fail") ? "fail" : states.includes("waiting") ? "waiting" : "pass";
  return { state, out: state === "pass" ? L("quality.checks_pass") : notes.join("\n"), seen };
}
// Every minute: the tasks whose PR still has checks to pass.
export async function checksSweep() {
  for (const chat of chats.values()) if (!chat.archived && (chat.delivery?.ticket?.held || (pending(chat).length && chat.delivery?.prs?.some((p) => p.state === "open" || p.state === "draft")))) await lookAtChecks(chat);
}
