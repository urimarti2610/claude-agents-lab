// "Proponer respuesta": Claude writes a reply to a Jira ticket's comments, with all the ticket's context, for the person to review.
// The material is read by the panel (Jira's REST API and gh, like "Probar (QA)"); Claude gets one call with no tools and nothing saved.
import os from "node:os";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { JIRA_ID_RE, PR_FIELDS, ghThread } from "../comments.mjs";
import { chats } from "./chats.mjs";
import { projectOfKey } from "./comments-panel.mjs";
import { ghGraphQL, ghLogin, ownerName } from "./gh.mjs";
import { L } from "./i18n.mjs";
import { jiraCached, jiraConfig } from "./jira-core.mjs";
import { ticketOf } from "./new-chat.mjs";
import { qaRepos, qaTools } from "./qa-panel.mjs";
import { addSpend } from "./spend.mjs";
import { CLAUDE } from "./system.mjs";
import { short } from "./util.mjs";

const MODEL = "sonnet";
const GH_PR_URL_RE = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/;

// The conversation and review threads of the ticket's open PRs on GitHub (at most 3).
async function prTalk(prs) {
  const open = prs.filter((p) => p.state === "OPEN" && GH_PR_URL_RE.test(p.url)).slice(0, 3);
  if (!open.length) return "";
  const me = await ghLogin().catch(() => "");
  const line = (e) => `- ${e.author}${e.review ? ` (${e.review})` : ""} · ${e.at.slice(0, 10)}: ${short(e.body, 1200)}`;
  const parts = await Promise.all(open.map(async (p) => {
    const [, repo, n] = GH_PR_URL_RE.exec(p.url);
    try {
      const d = await ghGraphQL(`query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){${PR_FIELDS}}}}`, { ...ownerName(repo), n: Number(n) });
      const t = ghThread(d?.repository?.pullRequest || {}, { me });
      return [`## ${repo}#${n}`, "", ...t.talk.map(line),
        ...t.threads.flatMap((h) => ["", `### ${h.path}${h.line ? ":" + h.line : ""}${h.resolved ? " (resuelto)" : ""}`, ...h.entries.map(line)])].join("\n");
    } catch (e) { return `## ${repo}#${n}\n\n_No he podido leer sus comentarios: ${short(e.message, 200)}_`; }
  }));
  return ["# Comentarios en los PRs abiertos", "", ...parts].join("\n");
}

// The panel's tasks for this ticket: what the person asked and how Claude ended, newest first.
function panelTasks(key) {
  const list = [...chats.values()].filter((c) => ticketOf(c) === key && c.asks?.length).sort((a, b) => b.updated - a.updated).slice(0, 2);
  if (!list.length) return "";
  return ["# Tareas del panel sobre este ticket", "", ...list.flatMap((c) => [
    `## ${c.title || c.id}`, "", "Lo que pidió la persona:", ...c.asks.slice(-6).map((a) => `- ${short(a.text, 600)}`), "",
    "Cómo terminó el asistente:", "", short(c.lastReply || "", 3000), ""])].join("\n");
}

export async function commentsPropose(id, { to = "", draft = "" } = {}) {
  const m = String(id).match(JIRA_ID_RE);
  if (!m) throw new Error(L("comments.not_found"));
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("jira.connect_jira_first"));
  const key = m[1], project = projectOfKey(key);
  const repos = project ? await qaRepos(project, "").catch(() => []) : [];
  const [{ md, prs }, me] = await Promise.all([qaTools(cfg).read(key, repos), jiraCached(cfg, "/rest/api/3/myself", 3_600_000).catch(() => ({}))]);
  const context = [md, await prTalk(prs), panelTasks(key)].filter(Boolean).join("\n\n");
  const prompt =
    `${short(context, 60_000)}\n\n---\n\n` +
    `Escribe el próximo comentario de ${me.displayName || "la persona"} en ${key}` +
    (to ? `, respondiendo a ${short(String(to), 80)} (la mención ya la pone el panel: no empieces con su nombre)` : ", respondiendo a lo último que le han preguntado o comentado") + ". " +
    (draft.trim() ? `Parte de lo que ya ha escrito y mejóralo, sin cambiar lo que quiere decir:\n"""\n${short(draft, 3000)}\n"""\n` : "") +
    "Apóyate en el ticket, los PRs y sus comentarios, y en lo hecho en las tareas del panel; no inventes lo que no esté ahí. " +
    "Si falta algo para responder, dilo en la respuesta en lugar de suponerlo. " +
    "En el idioma de la conversación del ticket, breve y directo, en texto plano (sin títulos ni Markdown; listas con guiones solo si ayudan). " +
    "Responde solo con el texto del comentario.";
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 120_000);
  let out = "", err = "";
  try {
    const q = query({
      prompt,
      options: {
        cwd: os.tmpdir(), model: MODEL, tools: [], maxTurns: 1, settingSources: [], persistSession: false,
        systemPrompt: "Redactas comentarios de Jira en nombre de una persona del equipo de desarrollo. Respondes solo con el comentario.",
        pathToClaudeCodeExecutable: CLAUDE, abortController: ac,
      },
    });
    for await (const r of q) {
      if (r.type !== "result") continue;
      if (r.subtype === "success") out = String(r.result || ""); else err = r.subtype;
      const cost = Number(r.total_cost_usd) || 0;
      if (cost) addSpend(cost);
    }
  } finally { clearTimeout(timer); }
  if (!out.trim()) throw new Error(L("comments.propose_failed") + (err ? ` (${err})` : ""));
  return out.trim();
}
