// The departments' review of what a ticket's task delivered (see ../review.mjs): run by the panel when the task's PRs are
// open and it stops working, by a reviewer that only reads (the task's folder and the project's context), never the task
// itself. What a department can't accept becomes a question the person sends to Jira, mentioning who has that role in
// the team document. Stored in chat.delivery.review = { state, for, at, summary, depts, error, asked: { role: { at, who } } }.
import fs from "node:fs";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { textToAdf } from "../comments.mjs";
import { DEPTS, parseReview, peopleFor, reviewFor, reviewMode, reviewPrompt } from "../review.mjs";
import { panelConfig } from "./config.mjs";
import { save, summary, touch } from "./chats.mjs";
import { broadcast } from "./events.mjs";
import { gh, ghJSON } from "./gh.mjs";
import { L, langName } from "./i18n.mjs";
import { jira, jiraConfig } from "./jira-core.mjs";
import { projectContext, sharedDoc } from "./project-context.mjs";
import { qaRepos, qaTools } from "./qa-panel.mjs";
import { addSpend } from "./spend.mjs";
import { CLAUDE } from "./system.mjs";
import { publishLang, teamFor } from "./teams.mjs";
import { short } from "./util.mjs";

const MODEL = process.env.CLAUDE_PANEL_REVIEW_MODEL || "sonnet";
const READ_ONLY = ["Read", "Grep", "Glob"];
const ticketTask = (chat) => !!chat.jiraKey && !chat.qa && !chat.triage && !chat.estado;
const running = new Set();
const changed = (chat) => { save(chat); broadcast({ type: "chat", chat: summary(chat) }); };

/** On its own, once per set of open PRs: when the task has stopped and its PRs are there. */
export function maybeReview(chat) {
  const d = chat.delivery, sig = reviewFor(d?.prs);
  if (reviewMode(panelConfig.deptReview) !== "auto") return;
  if (!sig || !ticketTask(chat) || chat.archived || chat.status !== "idle" || !jiraConfig()) return;
  if (d.review?.for === sig || running.has(chat.id)) return;
  runReview(chat).catch(() => {});
}

export async function runReview(chat) {
  if (reviewMode(panelConfig.deptReview) === "off") throw new Error(L("review.turned_off"));
  if (!ticketTask(chat)) throw new Error(L("review.not_a_ticket_task"));
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("common.jira_not_set_up"));
  const d = (chat.delivery ||= {}), sig = reviewFor(d.prs);
  if (!sig) throw new Error(L("review.no_open_pr"));
  if (running.has(chat.id)) return d.review;
  running.add(chat.id);
  const asked = d.review?.for === sig ? d.review.asked : undefined;
  d.review = { state: "running", for: sig, at: Date.now(), ...(asked && { asked }) };
  changed(chat);
  try {
    const open = d.prs.filter((p) => p.state === "open" || p.state === "draft").slice(0, 3);
    const repos = await qaRepos(chat.project, "").catch(() => []);
    const [ticket, prs] = await Promise.all([
      qaTools(cfg).read(chat.jiraKey, repos).then((r) => r.md),
      Promise.all(open.map(async (p) => {
        const [v, diff] = await Promise.all([
          ghJSON(["pr", "view", String(p.number), "-R", p.repo, "--json", "title,body"]).catch(() => ({})),
          gh(["pr", "diff", String(p.number), "-R", p.repo], { timeout: 60_000 }).catch((e) => `(no se ha podido leer el diff: ${short(e.message, 200)})`),
        ]);
        return { repo: p.repo, number: p.number, title: v?.title || p.title, body: v?.body || "", diff };
      })),
    ]);
    const contextDir = sharedDoc(chat.project) ? projectContext.folder(chat.project) : "";
    const lang = publishLang(chat.project) || "";
    const prompt = reviewPrompt({ key: chat.jiraKey, ticket, prs, contextDir, lang: lang ? langName(lang) : "el idioma del ticket" });
    const out = await ask(prompt, chat, contextDir);
    const got = parseReview(out), people = teamFor(chat.project)?.config?.people;
    // Names only (never emails): the page says who the question will mention.
    for (const x of got.depts) x.people = peopleFor(people, x.role).map((p) => p.name || p.email.split("@")[0]);
    Object.assign(d.review, { state: "done", at: Date.now(), ...got, error: "" });
    const doubts = d.review.depts.filter((x) => x.verdict !== "ok").length;
    touch(chat, { t: "system", icon: doubts ? "alert" : "check-circle", text: doubts ? L("review.log_doubts", { n: doubts }) : L("review.log_ok") });
  } catch (e) {
    Object.assign(d.review, { state: "error", error: short(e.message, 300) });
    changed(chat);
  } finally { running.delete(chat.id); }
  return d.review;
}

// One reviewer, read-only (its only tools are these three), in the task's folder (the PR's branch) and the project's context.
async function ask(prompt, chat, contextDir) {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 600_000);
  const dirs = [contextDir].filter((x) => x && fs.existsSync(x));
  let out = "", err = "";
  try {
    const q = query({
      prompt,
      options: {
        cwd: fs.existsSync(chat.cwd || "") ? chat.cwd : contextDir || process.cwd(), model: MODEL, tools: READ_ONLY, allowedTools: READ_ONLY,
        additionalDirectories: dirs, maxTurns: 40, settingSources: [], persistSession: false, pathToClaudeCodeExecutable: CLAUDE, abortController: ac,
        systemPrompt: "Revisas cambios de código antes de darlos por buenos, con el punto de vista de Producto, Ingeniería y QA. Solo lees; al final respondes con JSON válido.",
      },
    });
    for await (const r of q) {
      if (r.type !== "result") continue;
      if (r.subtype === "success") out = String(r.result || ""); else err = r.subtype;
      const cost = Number(r.total_cost_usd) || 0;
      if (cost) addSpend(cost);
    }
  } finally { clearTimeout(timer); }
  if (!out.trim()) throw new Error(L("review.failed") + (err ? ` (${err})` : ""));
  return out;
}

// The Atlassian accounts of the people the team document gives this role, by email (or name).
async function accountsOf(cfg, people) {
  const found = await Promise.all(people.map(async (p) => {
    const q = p.email || p.name;
    if (!q) return null;
    const list = await jira(cfg, "GET", `/rest/api/3/user/search?query=${encodeURIComponent(q)}&maxResults=2`).catch(() => []);
    const u = (Array.isArray(list) ? list : []).find((x) => x.accountType !== "app" && x.active !== false);
    return u?.accountId ? { id: u.accountId, name: u.displayName || p.name } : null;
  }));
  return found.filter(Boolean);
}

/** The person's button: the question for a department as a ticket comment, mentioning who has that role in the team document. */
export async function askDept(chat, role, text) {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("common.jira_not_set_up"));
  const r = chat.delivery?.review;
  if (!DEPTS.includes(role) || !r?.depts?.some((x) => x.role === role)) throw new Error(L("review.not_found"));
  text = String(text || "").trim().slice(0, 4000);
  if (!text) throw new Error(L("comments.empty"));
  const who = await accountsOf(cfg, peopleFor(teamFor(chat.project)?.config?.people, role));
  await jira(cfg, "POST", `/rest/api/3/issue/${encodeURIComponent(chat.jiraKey)}/comment`, { body: textToAdf(text, who) });
  (r.asked ||= {})[role] = { at: Date.now(), who: who.map((x) => x.name) };
  touch(chat, { t: "system", icon: "comment", text: L("review.log_asked", { k: chat.jiraKey, d: L({ pm: "review.dept_pm", dev: "review.dept_dev", qa: "review.dept_qa" }[role]), who: who.map((x) => x.name).join(", ") || "—" }) });
  return { who: who.map((x) => x.name) };
}

