// Quick messages (the box on the start page): finds the project or the open task a message is for, and sends it there.
// Said outright, no model is asked; if not, one short call to the quickest one. In doubt it asks the person: never a guess.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { namedProject, namedRepo, readRoute, routePrompt } from "../quick.mjs";
import { chats } from "./chats.mjs";
import { quickModel } from "./claude-info.mjs";
import { L } from "./i18n.mjs";
import { send } from "./messages.mjs";
import { newTask } from "./new-task.mjs";
import { projectContext } from "./project-context.mjs";
import { projectsNow } from "./projects.mjs";
import { addSpend } from "./spend.mjs";
import { CLAUDE } from "./system.mjs";
import { short } from "./util.mjs";

const MAX_TEXT = 20_000, MAX_TASKS = 25, KEPT = 200, ASK_MS = 20_000;

// `ask` apart, so a test can answer for the model.
export const model = {
  async ask(prompt) {
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ASK_MS);
    let out = "";
    try {
      const q = query({
        prompt,
        options: {
          cwd: os.tmpdir(), model: await quickModel(), tools: [], maxTurns: 1, settingSources: [], persistSession: false,
          systemPrompt: "Repartes mensajes entre proyectos de programación. No haces lo que piden: solo dices para cuál son. Respondes solo con JSON.",
          pathToClaudeCodeExecutable: CLAUDE, abortController: ac,
        },
      });
      for await (const m of q) if (m.type === "result") {
        if (m.subtype === "success") out = String(m.result || "");
        if (Number(m.total_cost_usd)) addSpend(Number(m.total_cost_usd));
      }
    } catch { /* no answer: the person is asked */ } finally { clearTimeout(timer); }
    return out;
  },
};

const reposOf = (p) => (p.workspace ? p.repos.filter((r) => !r.worktreeOf) : []);
// A few words on what a project is, for when the message describes it instead of naming it.
function aboutOf(p) {
  const title = projectContext.status(p.name).title;
  if (title || p.workspace) return title;
  try { return String(JSON.parse(fs.readFileSync(path.join(p.path, "package.json"), "utf8")).description || ""); } catch { return ""; }
}
// The tasks a message may go on with; not the ones the panel opened for something of its own (QA, triage, status).
const openTasks = () => [...chats.values()].filter((c) => !c.archived && !c.qa && !c.triage && !c.estado && c.asks.length)
  .sort((a, b) => b.updated - a.updated).slice(0, MAX_TASKS)
  .map((c) => ({ id: c.id, project: c.project, title: c.title, last: c.asks.at(-1)?.text }));

// Where it goes: { project, repo } (a new task), { chat } (goes on with that one) or { options } to ask the person.
export async function findPlace(text, projects) {
  const all = projects.filter((p) => !p.worktreeOf), tasks = openTasks().filter((t) => all.some((p) => p.name === t.project));
  const named = namedProject(text, all) || (all.length === 1 ? all[0] : null), mine = named ? tasks.filter((t) => t.project === named.name) : tasks;
  const repo = named ? namedRepo(text, reposOf(named)) : "";
  if (named && !mine.length) return { project: named.name, repo };
  const list = (named ? [named] : all).map((p) => ({ name: p.name, about: aboutOf(p), repos: reposOf(p).map((r) => r.name) }));
  const r = readRoute(await model.ask(routePrompt(text, list, mine)), list, mine);
  if (r?.sure && r.task) return { chat: r.task.id };
  if (named) return { project: named.name, repo: repo || r?.repo || "" };
  if (r?.sure) return { project: r.project.name, repo: r.repo };
  // In doubt: what it thought of first, then where there was something going on last.
  const names = [...new Set([r?.project?.name, ...(r?.others || []).map((p) => p.name), ...tasks.map((t) => t.project), ...all.map((p) => p.name)].filter(Boolean))].slice(0, 3);
  return { options: [...(r?.task ? [{ chat: r.task.id, title: r.task.title, project: r.task.project }] : []), ...names.map((project) => ({ project }))] };
}

const sentNew = (c) => ({ chat: c.id, project: c.project, title: c.title, isNew: true });
async function run(body, id, text) {
  // The page asks again after losing the connection: the task may be there already.
  const made = [...chats.values()].find((c) => c.quick?.id === id);
  if (made) return [200, sentNew(made)];
  const projects = await projectsNow();
  const place = body.chat ? { chat: String(body.chat) } : body.project ? { project: String(body.project), repo: "" } : await findPlace(text, projects);
  if (place.options) return [200, { options: place.options }];
  if (place.chat) {
    const c = chats.get(place.chat);
    if (!c) return [404, { error: L("common.task_not_found") }];
    if (c.archived) return [409, { error: L("common.archived_reactivate_write") }];
    send(c, text);
    const entry = c.log.findLast((e) => e.t === "user");
    return [200, { chat: c.id, project: c.project, title: c.title, isNew: false, ...(entry.queued && { uuid: entry.uuid }) }]; // uuid: it can still be taken back
  }
  const p = projects.find((x) => x.name === place.project);
  if (!p) return [400, { error: L("common.unknown_project") }];
  const repos = reposOf(p), repo = place.repo || namedRepo(text, repos) || (repos.length === 1 ? repos[0].name : ""), target = p.workspace ? repos.find((r) => r.name === repo) : p;
  // Its own copy, so several in a row never share files. Not in a workspace's root, nor in a repo with no commits yet.
  const [status, r] = await newTask({ project: p.name, repo, text, mode: body.mode, model: body.model, effort: body.effort, autoModel: body.autoModel, autoAccept: body.autoAccept, worktree: !!target?.lastCommit }, { quick: { id } });
  return status === 200 ? [200, sentNew(chats.get(r.id))] : [status, { error: short(r.error, 400) }];
}

// One at a time, in order: "haz esto" and then "y que sea azul" finds the task the first one made.
// The same id again (the phone lost the connection and asks once more) gets the first one's answer: never sent twice.
const answers = new Map(); // message id -> promise of its answer
let queue = Promise.resolve();
export function quickSend(body) {
  const id = String(body.id || ""), text = String(body.text || "").trim();
  if (!/^[\w-]{8,64}$/.test(id)) return [400, { error: L("panel.invalid_value") }];
  if (!text) return [400, { error: L("task.empty_message") }];
  if (answers.has(id)) return answers.get(id);
  const mine = queue.then(() => run(body, id, text.slice(0, MAX_TEXT))).catch((e) => [500, { error: short(e.message, 300) }]);
  queue = mine;
  answers.set(id, mine);
  mine.then(([status, r]) => { if (status !== 200 || r.options) answers.delete(id); }); // not sent yet: the next try counts
  if (answers.size > KEPT) answers.delete(answers.keys().next().value);
  return mine;
}
