// What a task hands over: its PRs and its ticket, moved as the team's workflow says (see ../delivery.mjs).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addPrs, createsPr, pendingPrs, prState, prsIn } from "../delivery.mjs";
import { parseQaPlan } from "../flow.mjs";
import { runtime, save, summary, touch } from "./chats.mjs";
import { broadcast } from "./events.mjs";
import { ghJSON } from "./gh.mjs";
import { L } from "./i18n.mjs";
import { jiraApi, jiraCache, jiraConfig } from "./jira-core.mjs";
import { isAccepted, openStandards } from "./quality-state.mjs";
import { teamFor } from "./teams.mjs";
import { resultText } from "./tool-text.mjs";
import { short } from "./util.mjs";

// Whether Claude Code still has a conversation, in any folder. If its history can't be read, it counts as kept.
export function sessionKept(id) {
  const root = path.join(os.homedir(), ".claude/projects");
  try { return fs.readdirSync(root).some((d) => fs.existsSync(path.join(root, d, path.basename(id) + ".jsonl"))); } catch { return true; }
}

// chat.delivery = { prs: [{ url, repo, number, title, state }], ticket: { key, plan, from, status, moved, note, error, acted }, t }.
// The PRs are read from Claude's own `gh pr create` calls. When the turn ends, the panel (not Claude) moves the ticket,
// as far as the team's workflow lets it.
export const ticketTask = (chat) => !!chat.jiraKey && !chat.qa && !chat.triage;
export function notePrCall(chat, b) {
  const n = createsPr(b.name, b.input);
  if (n) runtime.get(chat.id)?.prCalls.set(b.id, n);
}
export function notePrResults(chat, content) {
  const calls = runtime.get(chat.id)?.prCalls;
  for (const b of content) {
    const n = b.type === "tool_result" && calls?.get(b.tool_use_id);
    if (!n) continue;
    calls.delete(b.tool_use_id);
    if (addPrs((chat.delivery ||= {}), prsIn(resultText(b.content), n))) touch(chat);
  }
}
// What will happen at the end, known from the start: the page shows it above the message box.
export async function planTicket(chat) {
  const cfg = jiraConfig();
  if (!cfg || !ticketTask(chat) || chat.delivery?.ticket) return;
  try {
    const plan = await jiraApi.reviewPlan(cfg, chat.jiraKey.replace(/-\d+$/, ""));
    (chat.delivery ||= {}).ticket ||= { key: chat.jiraKey, plan };
    save(chat);
    broadcast({ type: "chat", chat: summary(chat) });
  } catch (e) { console.log("Plan del ticket:", short(e.message, 200)); }
}
// The same for a "Probar (QA)" task: the team document's steps, and where the ticket goes if it passes or fails. The person
// says which with a button (qaResult). Read again as the task goes on: the document and the ticket change meanwhile.
export const qaTask = (chat) => !!chat.jiraKey && !!chat.qa && !chat.qaKind;
export async function planQa(chat) {
  const cfg = jiraConfig(), team = teamFor(chat.project);
  if (!cfg || !team || !qaTask(chat)) return;
  const before = JSON.stringify({ ...chat.delivery?.ticket, t: 0 });
  try {
    const [plan, now] = await Promise.all([jiraApi.qaPlan(cfg, chat.jiraKey.replace(/-\d+$/, ""), parseQaPlan(team.skills || [])), jiraApi.issueStatus(cfg, chat.jiraKey)]);
    const t = ((chat.delivery ||= {}).ticket ||= { key: chat.jiraKey });
    if (t.status !== now.name) t.note = "";
    Object.assign(t, { plan: { qa: { ...plan, url: team.url } }, status: now.name, t: Date.now() });
    if (JSON.stringify({ ...t, t: 0 }) === before) return;
    save(chat);
    broadcast({ type: "chat", chat: summary(chat) });
  } catch (e) { console.log("Plan de QA:", short(e.message, 200)); }
}
export async function qaResult(chat, result) {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("common.jira_not_set_up"));
  const t = chat.delivery?.ticket, to = t?.plan?.qa?.[result]?.to;
  if (!to) throw new Error(L("delivery.team_document_doesnt_say_which"));
  const r = await jiraApi.tested(cfg, chat.jiraKey, to);
  jiraCache.clear();
  Object.assign(t, { status: r.status, note: r.note, ...(r.moved && { from: r.from, moved: r.status, result }) });
  touch(chat, r.moved ? { t: "system", icon: "issue", text: L(result === "ok" ? "delivery.k_b_qa_passed" : "delivery.k_b_qa_found_errors", { k: chat.jiraKey, a: r.from, b: r.status }) } : undefined);
  return { status: r.status, moved: r.moved, note: r.note };
}
const delivering = new Set();
export async function handOver(chat, { move = false } = {}) {
  if (delivering.has(chat.id) || (!chat.delivery && !ticketTask(chat))) return;
  delivering.add(chat.id);
  const d = (chat.delivery ||= {}), before = JSON.stringify({ ...d, t: 0 });
  let moved = "";
  try {
    // Opened some other way (a script, the API): the PR of the task's own branch.
    if (move && !d.prs?.length && ticketTask(chat) && chat.worktree?.branch && fs.existsSync(chat.cwd)) {
      const own = await ghJSON(["pr", "list", "--head", chat.worktree.branch, "--json", "url", "--limit", "1"], { cwd: chat.cwd }).catch(() => []);
      if (own?.[0]) addPrs(d, prsIn(own[0].url));
    }
    await Promise.all((d.prs || []).filter((p) => !p.title || p.state === "open" || p.state === "draft").map(async (p) => {
      const v = await ghJSON(["pr", "view", String(p.number), "-R", p.repo, "--json", "title,state,isDraft"]).catch(() => null);
      if (v) { p.title = short(v.title, 160); p.state = prState(v); }
    }));
    const cfg = ticketTask(chat) ? jiraConfig() : null, todo = pendingPrs(d);
    if (cfg) {
      const t = (d.ticket ||= { key: chat.jiraKey });
      try {
        if (!todo.length) delete t.held;
        const open = move && todo.length ? openStandards(chat) : [];
        if (open.length && !isAccepted(chat, open) && (t.plan ||= (await jiraApi.reviewPlan(cfg, chat.jiraKey.replace(/-\d+$/, ""))).plan).by === "panel") {
          // Not done yet: the ticket goes on when they are met, or when the person says so (POST …/quality/accept).
          t.held = open.map(({ name, state }) => ({ name, state }));
        } else if (move && todo.length) {
          delete t.held;
          const r = await jiraApi.reviewed(cfg, chat.jiraKey);
          Object.assign(t, { plan: r.plan, status: r.status, note: r.note, error: "", acted: [...(t.acted || []), ...todo.map((p) => p.url)] });
          if (r.moved) { t.from = r.from; t.moved = r.status; moved = L("delivery.k_b_pr_opened", { k: chat.jiraKey, a: r.from, b: r.status }); }
        } else if (d.prs?.length) {
          const now = (await jiraApi.issueStatus(cfg, chat.jiraKey)).name;
          if (now !== t.status) { t.status = now; t.note = ""; }
        }
      } catch (e) { t.error = short(e.message, 200); }
    }
  } finally { delivering.delete(chat.id); }
  d.t = Date.now();
  if (moved) return touch(chat, { t: "system", icon: "issue", text: moved });
  save(chat);
  if (JSON.stringify({ ...d, t: 0 }) !== before) broadcast({ type: "chat", chat: summary(chat) });
}
// Its standards may be met now, or accepted by the person: the ticket that waited for them goes on. Nothing is asked to
// GitHub or Jira while they aren't.
export async function releaseTicket(chat) {
  const t = chat.delivery?.ticket;
  if (!t?.held || chat.status !== "idle" || chat.archived) return;
  const open = openStandards(chat);
  if (!open.length || isAccepted(chat, open)) return handOver(chat, { move: true });
  const held = open.map(({ name, state }) => ({ name, state }));
  if (JSON.stringify(held) !== JSON.stringify(t.held)) { t.held = held; touch(chat); }
}
