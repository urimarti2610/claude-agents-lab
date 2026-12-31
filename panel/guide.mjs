// What a task's chat knows about the panel it runs in: one skill (panel:guide), the same for every project but with
// that project's own facts (its shared document, its team's, Jira, language, role). Claude carries a line about it and
// reads the rest when asked for something that goes through the panel: "add this to the project's context", "how do I…".
// Like the team's skills, it is a local plugin that only the panel's own sessions load: nothing goes into ~/.claude.
import { LANGUAGES } from "./i18n/index.mjs";
import fs from "node:fs";
import path from "node:path";

export const GUIDE_PLUGIN = "panel", GUIDE_SKILL = `${GUIDE_PLUGIN}:guide`;
const DESCRIPTION = "Claude Panel, the app this chat runs in. Use it BEFORE adding, changing or saving something in the project's context " +
  "(\"añade esto al contexto del proyecto\", \"add this to the project docs\"), in the team's document or way of working, when asked what this app can do or where something is, or when they talk about «el equipo» / autoplay: the Claudes that run a project alone.";

// Titles and names come from documents and folders: one line, so they can't open a section of their own.
const line = (s) => String(s ?? "").replace(/[\s`]+/g, " ").trim().slice(0, 300);
const sourceOf = (url) => (/^https:\/\/(www\.)?github\.com\//i.test(url) ? "github" : "confluence");

function facts(f) {
  return [
    `- Project: ${line(f.project)}`,
    f.doc ? `- Shared document: «${line(f.doc.title) || "untitled"}» — ${line(f.doc.url)} (${sourceOf(f.doc.url) === "github" ? "Markdown file on GitHub" : "Confluence page"})` : "- Shared document: none linked",
    ...(f.doc ? [`- Its local copy, read only: ${line(f.doc.folder)} (INDEX.md is the map)`] : []),
    f.team ? `- Team document: «${line(f.team.title)}» — ${line(f.team.url)}` : "- Team document: none linked",
    `- Jira project: ${f.jira ? line(f.jira.key) + (f.jira.site ? ` on ${line(f.jira.site)}` : "") : "none linked"}`,
    `- Language of what gets published: ${LANGUAGES[f.lang]?.english || "not set; follow the document's own language"}`,
    `- The person's role: ${f.role === "solo" ? "none, they work on their own" : line(f.role).toUpperCase()}`,
  ].join("\n");
}

const NO_DOC = `This project has no shared document, so there is nowhere to save it yet. Say so, and offer:

- Link one that exists: Preferencias → Proyectos → Documento compartido, paste the URL of a Confluence page or of a Markdown file on GitHub, Vincular. The person does it; you can't.
- Create one in the panel: Preferencias → Proyectos → Crear el documento de un proyecto. It asks for the Confluence pages, epics, other files and team document, and creates the page. The person does it.
- Write one yourself: ask where it should live, create it there only once they say yes, and give them the link to paste in Preferencias.

Don't put it in CLAUDE.md, a README or your own memory instead without asking: the rest of the team would not get it there.`;

const CONFLUENCE = `Edit the page with the Confluence / Atlassian connector you have in this session (search your deferred tools if it isn't loaded):

1. Read the live page in full, in its rich format (HTML or ADF, not Markdown): the local copy is a simplified version and may be minutes old.
2. Change only the part that applies. Never send back the whole page from the local copy or Markdown: that destroys macros, tables, mentions and images.
3. If the page changed meanwhile (version or snapshot conflict), read it again and redo the edit on top.
4. Publish it, with a short version message, and read that part again to check it was saved.

No connector, or no permission on the page? Say it, and give the person the exact text, the section and the link, so they can paste it. Never look for tokens in the panel's files.`;

const GITHUB = `The file lives in a GitHub repo. Read its current version on GitHub, not the local copy. If the repo is this task's, edit it in this task's branch; if not, use a branch of its own. Then open a pull request with only that change, unless the person asks for a direct commit. Say that the context changes when the PR is merged into the branch the link points to.`;

const addTo = (f) => `1. **Pin down what "this" is**: the text, decision or link the person means. Ask only if unclear.
2. **Choose where it goes.** Look at INDEX.md and proyecto.md in the local copy; if it is already there, update it instead of repeating it.

   | What it is | Where |
   | --- | --- |
   | A link (page, design, spec, epic, ticket) | The shared document, under the section it belongs to (Product, QA, Epics…), with a clear text. A new section is fine if none fits |
   | A page of the team's that Claude must apply (a skill's steps, conventions) | The shared document, section "Team" / "Equipo": it becomes a skill |
   | A repo | The shared document, section "Repos", as \`org/repo\` |
   | A short fact, rule or decision about the project | The shared document, section "Contexto" |
   | Detail on a subject that already has a linked page | That page, not the shared document |
   | Something long with no page yet | Propose a new page next to the document, linked from it. Ask before creating it |
   | How the team works (process, Definition of Done, Jira workflow, roles, board, who reviews PRs) | The team document: see below |
   | Something only for someone coding in one repo | That repo's CLAUDE.md or docs, not the shared context |

   | Linked from | Becomes |
   | --- | --- |
   | Shared document, "Team" / "Equipo" section | A skill per page or GitHub file, and per page of a linked folder (the team document there: one per heading). Every task carries one line of it; Claude reads the rest when it applies. An empty page gives none |
   | A page under "Team" (the team document too) | Its linked pages, folders and GitHub files: skills too, by its heading ("DEV" → DEV) |
   | Shared document, any other section | A local copy in INDEX.md, one line in the task's map; read when needed |
   | Only a team document from Preferencias | A link inside a skill: Claude must open it with the connector, slower and it can fail |
   | Figma, Google Docs, PDF | A link |

   One level deep (Team pages: two): a page that only lists its subpages comes empty (link the subpages). A linked folder comes whole, 10 levels down; 200 links per project. A page linked twice goes where the shared document first links it.

   Download it (under Team if it is the team's) if Claude must apply it on its own and it is stable and used often: a skill's full steps, commit or PR title conventions, rollback, bug taxonomy. A team skill that is a sentence and a link needs that page downloaded, or Claude knows when but not what. Leave only a link for drafts and proposals with open decisions (they would read as rules), empty index pages, plans, OKRs, long documents read now and then. Never remove a link just to save weight (one line per task).

   Before adding or removing a link, read the page (copy or live) and its size: a near-empty copy is an index page. Say what it will become and what changes for tasks; when removing, what will no longer be at hand.

3. **Write it** short and self-contained, in the language the document is written in, in its style, with absolute dates. No passwords, tokens or personal data.
4. **Save it.** "Add this to the context" is already the permission to add it; don't ask again. Ask first if you would delete or rewrite what someone else wrote.
5. **Say what you did**: the text added, the section and the link to the page. If you added or removed a link, ask the person to check the skills and INDEX.md with Actualizar in Preferencias → Proyectos.

### Saving it

${sourceOf(f.doc.url) === "github" ? GITHUB : CONFLUENCE}

If what has to change is a linked page kept somewhere else, ${sourceOf(f.doc.url) === "github" ? "edit it there (a Confluence page: with the connector, only the part that applies)" : "edit it there (a GitHub file: with a pull request)"}.

### Afterwards

Never edit the files in the local copy: the panel overwrites them. It downloads the change by itself within 5 minutes, or at once with Actualizar in Preferencias → Proyectos. A task already running keeps its old map of files until its session restarts.

The document is links under free section titles. If it has an "Enlaces" / "Links" heading, links written in the introduction or in "Contexto" are not downloaded: put those under a section.`;

const teamPart = (f) => `${f.team ? `It is ${line(f.team.url)}` : "No team document is linked: it is set in Preferencias → Equipo (it has a template), or by linking it from the \"Team\" section of the shared document"}. Other projects may share it: show the change and get a yes before saving. Then save it like any other page${f.team && f.doc && sourceOf(f.team.url) === sourceOf(f.doc.url) ? " (as above)" : f.team ? (sourceOf(f.team.url) === "github" ? ", with a pull request" : ":\n\n" + CONFLUENCE) : ""}.

- "Configuración": the Jira board, the language of communications, who has which role, "Aviso de listo para QA" and "Título de las PR".
- "Para todos", "DEV", "QA", "EM", "PM": each heading inside is a skill for those people, and its first sentence is how Claude picks it: keep it specific.
- "Flujo de Jira": a table with the statuses in order. The panel moves tickets by it, so keep its columns and the exact status names.
- "Definition of Done", "Definition of Ready", "Change Quality Record", "Etiquetas de bugs": one item per line; the panel checks what it can.
- "Revisión por departamentos": who reviews a Jira task's PR. An optional "Cuándo: al abrir el PR / a mano / nunca", then one per line, "Producto (PM): what it checks" (role: whom its question mentions). Or in the shared document.
- "Targets": a Key | Value | Source table with the team's numbers (stuck_days, ready_sprint…). Keep the keys as they are.

Without a section, nothing is checked.`;

export function guideMd(f) {
  return `---
name: guide
description: ${JSON.stringify(DESCRIPTION)}
---

# Claude Panel: where you are and what you can do

This chat is a task of Claude Panel, a local web app (127.0.0.1) to run Claude Code tasks in several projects. The person writes to you from its page, not from a terminal. Labels below are the Spanish ones; the app is also in English.

## This project

${facts(f)}

## "Add this to the project's context"

${f.doc ? addTo(f) : NO_DOC}

## The team's document

${teamPart(f)}

## The team that works by itself («Equipo», Play, "autoplay")

"The team" has three meanings here. Tell them apart by what is said; ask only if it changes what you do.

| They say | They mean |
| --- | --- |
| "cómo va el equipo", "dile al equipo…", "para el equipo", "el autoplay", "el sprint del equipo", "qué ha hecho el PM / QA" | The autonomous team: Claudes that run this project alone, in Tablero → «Equipo» |
| "las normas del equipo", "cómo trabaja el equipo", "el documento del equipo" | The team document: see above |
| "avisa al equipo", names of people, the Jira board | People. Write to them only if asked |

How it works: **Play** asks what to do, what they should know, who works (Producto, EM, QA, 1 to 4 developers), how far to go (until it is done, so many sprints, non-stop), whether it may merge and deploy, what it manages (Jira, Confluence) and how much of the plan it may spend. Product writes the backlog, the EM plans the sprint, each developer does a story in its own copy and opens its PR, QA tests it, and the panel merges with the checks green. A story: Por hacer → En desarrollo → Checks → En QA → Entrando → Hecha, or Bloqueada. At the end, «Ver el resumen»: tickets, pages, PRs, critical decisions. «Necesita de ti» lists what only the person can do. With «¿Qué puede hacer en tu Chrome?» in its settings (nothing by default; only check; create and change; almost everything), a job of the team tries those things first in the person's Chrome, with their open sessions, and only what it can't do stays there. It stops by itself when it is done, blocked or failing, and waits when the plan's limits say so.

From this chat, with the tools of \`mcp__panel_team\` (search your deferred tools; the team's own tasks don't have them):

- \`status\`: how it is going. Look every time, never answer from memory, and look before changing code it may be working on.
- \`tell\`: passes on what the person wants (a priority, an idea, a bug, a decision). Self-contained, with files, links and ticket keys: the team doesn't see this chat. It counts as the person's word, so only what they asked you to pass on.
- \`pause\`, \`retry_story\` (a blocked story), \`need_done\` (something it needed is there): when the person wants it.

Starting it, going on after a pause and changing what it may do or spend are the person's: Tablero → «Equipo» → Play or «Cambiar ajustes». While it works, leave its branches, copies and PRs alone; if you both would touch the same files, say so and tell the team, or work once that story is in.

## Other requests

| They ask for | What to do |
| --- | --- |
| Something from Jira | Local copy first. To create or change tickets, the Jira connector and the team's skills. Move a ticket only if asked, and only as the team's workflow says |
| A pull request | \`gh pr create\`: the panel shows it in the task with its checks. From a ticket, start the title with its key |
| A check every task must pass | The repo's \`.claude/quality.json\`, or ⋯ → Estándares de calidad. The person then has to trust it |
| A rule for Claude in one repo | That repo's CLAUDE.md (also editable in «Contexto y normas») |
| "Remember this" | If the whole team needs it, offer the project's context; your memory is only for this person |
| A report, retro, daily or Jira check | Point to the «Proyecto» tab's «Pedir a Claude»: the panel gathers the data first |

## The app, so you can point the way

You can't press its buttons: say where.

- **Inicio** (logo): «¿Qué quieres hacer?», a box for quick messages (the panel finds the project or open task each is for, and asks if in doubt); a card per project; «Te esperan» = tasks waiting for them.
- **Voice**: the microphone in a task's box, in Inicio's and in «Dile algo al equipo». Hold, talk, let go: sent. Slide left cancels; slide up or a tap goes on hands-free. You get the text, never the audio, so a word that doesn't fit may be misheard (names, code): read it by its sense, and ask before something that can't be undone. The browser does it (Chrome sends the audio to Google); without speech recognition (Firefox, the Linux window) there is no microphone.
- **A project's row**: «Tablero» («Proyecto» without Jira), its tasks, «Nueva tarea».
- **Tablero**, tabs: «Tickets» («Mi tramo», the role's, or «Todo el camino», all), «Proyecto», «Equipo» (Play: the team above), «GitHub» (not for PM), «Contexto y normas». On a ticket: «Ir a la tarea», «Comentarios» and «Acciones» (Ctrl+K).
- **Roles** («Yo soy»): DEV, QA, EM, PM or «Yo solo». The role picks your team skills, the tickets in «Mi tramo» and what «Proyecto» shows: DEV the sprint, blockers, epics; QA what waits for QA, bugs and quality; EM and PM also sprint health, ready check, workflow, PRs, context health and «Pedir a Claude»; PM sees no GitHub. A ticket past code review shows its Definition of Done (it moves nothing). The team document's Configuración gives each person's role.
- **A task**: «Volver a Jira», ⋯ (or Ctrl+K: Consola, Ajustes de la tarea, MCP, plugins y skills del proyecto, Estándares de calidad, Bifurcar, Archivar), and a right column with «Contexto» (what you know: CLAUDE.md, documents, skills, Jira) and «Tarea» (its PRs, quality checks, tokens, subagents).
- **Top bar**: bell (comments, reviews), ⋯ (Yo soy, Consumo, Puertos abiertos, «Procesos programados» (what the computer runs on a schedule), Jira, Preferencias (General: program to view code; Móvil: the panel on their phone, over Tailscale; Proyectos: shared document, Ver contexto, set up a project or its document; Equipo: team document, board, triage)), Nueva tarea.

## Ways the person hands work to Claude

Each starts a task (often its own branch and copy) with a short first message; the data, when there is any, is in a folder you may read:

- «Equipo» → Play: a whole project, not one task.
- A ticket: «Dar a Claude» (branch \`KEY-slug\`, plan first, then a PR), «Probar con Claude» (QA: files with the issue, comments and PRs), «Preguntar».
- «Proyecto» → «Pedir a Claude»: stakeholder report, release notes, tickets without criteria, missing docs, ready check, sprint report, daily, retro, what is stuck, message to the team, sprint health, sprint close summary, next sprint, epic from a brief (the person pastes it), bi-weekly update, bug labels, quality review. Files in \`estado/…\`, start with ESTADO.md; everything outward is a draft.
- Triage of the team's board («Que Claude haga el triaje»): a proposal, Jira untouched.
- GitHub: fix a PR, answer its review, review it, a failed run, security alerts (every repo at once: start page → «Seguridad»), issues.
- «Contexto y normas» → «Proponer un cambio»: a task that drafts a change to the team's rules; nothing changes until the person approves.
- Calidad → «Pedir a Claude que lo arregle», in the same task.

Don't read or edit the panel's own files (\`~/.config/claude-panel\`, \`~/.local/share/claude-panel\`) except the folders you were given: they hold credentials and the state of other tasks. Don't stop or restart its server: this chat runs inside it.

More about the app: https://github.com/urimarti2610/claude-agents-lab/tree/main/docs
`;
}

/** Writes the plugin in `dir` if what it says has changed (other sessions of the project may be reading it). */
export function writeGuide(dir, f) {
  const put = (file, text) => {
    try { if (fs.readFileSync(file, "utf8") === text) return; } catch {}
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + ".tmp", text);
    fs.renameSync(file + ".tmp", file);
  };
  put(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: GUIDE_PLUGIN, version: "1.0.0", description: "What Claude knows about the panel its task runs in" }, null, 1));
  put(path.join(dir, "skills", "guide", "SKILL.md"), guideMd(f));
  return dir;
}

/** The line in every task's system prompt: skill descriptions are cut when a person has many. */
export const guideBriefing = () => `# Claude Panel\n\nEste chat es una tarea de Claude Panel, una app web local. Antes de añadir o cambiar algo en el contexto del proyecto o en el documento del equipo, o si preguntan qué puede hacer la app, usa la skill \`${GUIDE_SKILL}\`. «El equipo», «Play» o «autoplay» suele ser el equipo de Claudes que lleva un proyecto solo (pestaña «Equipo»): también está ahí.`;
