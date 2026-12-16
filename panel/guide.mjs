// What a task's chat knows about the panel it runs in: one skill (panel:guide), the same for every project but with
// that project's own facts (its shared document, its team's, Jira, language, role). Claude carries a line about it and
// reads the rest when asked for something that goes through the panel: "add this to the project's context", "how do I…".
// Like the team's skills, it is a local plugin that only the panel's own sessions load: nothing goes into ~/.claude.
import { LANGUAGES } from "./i18n/index.mjs";
import fs from "node:fs";
import path from "node:path";

export const GUIDE_PLUGIN = "panel", GUIDE_SKILL = `${GUIDE_PLUGIN}:guide`;
const DESCRIPTION = "Claude Panel, the app this chat runs in. Use it BEFORE adding, changing or saving something in the project's context " +
  "(\"añade esto al contexto del proyecto\", \"add this to the project docs\"), in the team's document or way of working, or when asked what this app can do or where something is set.";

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
2. Make the smallest edit that does it: insert or change only the part that applies. Never send back the whole page from the local copy or from Markdown: that destroys macros, tables, mentions and images.
3. If the page changed in the meantime (version or snapshot conflict), read it again and redo the edit on top.
4. Publish it, with a short version message, and read that part again to check it was saved.

No connector, or no permission on the page? Say it, and give the person the exact text, the section and the link, so they can paste it. Never look for tokens in the panel's files.`;

const GITHUB = `The file lives in a GitHub repo. Read its current version on GitHub, not the local copy. If the repo is this task's, edit it in this task's branch; if not, use a branch of its own. Then open a pull request with only that change, unless the person asks for a direct commit. Say that the context changes when the PR is merged into the branch the link points to.`;

const addTo = (f) => `1. **Pin down what "this" is**: the text, decision or link the person means, usually from this conversation. Ask only if it is really unclear.
2. **Choose where it goes.** Look at INDEX.md and proyecto.md in the local copy; if it is already there, update it instead of repeating it.

   | What it is | Where |
   | --- | --- |
   | A link (page, design, spec, epic, ticket) | The shared document, under the section it belongs to (Product, QA, Epics…), with a clear text. A new section is fine if none fits |
   | A repo | The shared document, section "Repos", as \`org/repo\` |
   | A short fact, rule or decision about the project | The shared document, section "Contexto" |
   | Detail on a subject that already has a linked page | That page, not the shared document |
   | Something long with no page yet | Propose a new page next to the document, linked from it. Ask before creating it |
   | How the team works (process, Definition of Done, Jira workflow, roles, board) | The team document: see below |
   | Something only for someone coding in one repo | That repo's CLAUDE.md or docs, not the shared context |

3. **Write it** short and self-contained, in the language the document is written in, in its style, with absolute dates. No passwords, tokens or personal data.
4. **Save it.** "Add this to the context" is already the permission to add it; don't ask again. Ask first if you would delete or rewrite what someone else wrote.
5. **Say what you did**: the text added, the section and the link to the page.

### Saving it

${sourceOf(f.doc.url) === "github" ? GITHUB : CONFLUENCE}

If what has to change is a linked page kept somewhere else, ${sourceOf(f.doc.url) === "github" ? "edit it there (a Confluence page: with the connector, only the part that applies)" : "edit it there (a GitHub file: with a pull request)"}.

### Afterwards

Never edit the files in the local copy: the panel overwrites them. It downloads the change by itself within 5 minutes, or at once with Actualizar in Preferencias → Proyectos. Tasks read the new content from then on; a task that was already running keeps its old map of files until its session starts again.

The document is links under free section titles. The panel downloads Confluence pages, Jira issues and GitHub Markdown files it links, one level deep, and every page inside a Confluence folder it links; anything else (Figma, Google Docs, PDF) stays as a link. If it has an "Enlaces" / "Links" heading, links written in the introduction or in "Contexto" are not downloaded: put those under a section.`;

const teamPart = (f) => `${f.team ? `It is ${line(f.team.url)}` : "No team document is linked: it is set in Preferencias → Equipo (which has a template), or by linking it from the \"Team\" section of the shared document"}. Other projects may share it, so show the change and get a yes before saving. Then save it like any other page${f.team && f.doc && sourceOf(f.team.url) === sourceOf(f.doc.url) ? " (as above)" : f.team ? (sourceOf(f.team.url) === "github" ? ", with a pull request" : ":\n\n" + CONFLUENCE) : ""}.

- "Configuración": the Jira board, the language of communications and who has which role.
- "Para todos", "DEV", "QA", "EM", "PM": each heading inside is a skill for those people, and its first sentence is what Claude uses to pick it. Keep that sentence specific.
- "Flujo de Jira": a table with the statuses in order. The panel moves tickets by it, so keep its columns and the exact status names.`;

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

## Other requests

| They ask for | What to do |
| --- | --- |
| Something from Jira | Local copy first, if the ticket is there. To create or change tickets, the Jira connector and the team's skills. Don't move a ticket unless asked: the panel moves the ones its workflow says |
| A pull request | \`gh pr create\`: the panel sees it and shows it in the task, with its checks. If the task comes from a ticket, start the title with its key |
| A check every task must pass | The repo's \`.claude/quality.json\`, or ⋯ → Estándares de calidad. After it changes, the person has to trust it in the panel |
| A rule for Claude in one repo | That repo's CLAUDE.md |
| "Remember this" | If the whole team needs it, offer the project's context; your own memory is only for this person |

## What only the person can do, in the panel

You can't press its buttons. Say where it is:

- **Preferencias → Proyectos**: the shared document, language of what gets published, set up a project from a document, create a project's document.
- **Preferencias → Equipo**: team document and board.
- **Top bar**: role (DEV, QA, EM, PM), spending, Nueva tarea (with its own branch and copy of the code).
- **Side panel**: Detalles (context, quality), Jira (Dar a Claude, Probar (QA)), GitHub (PRs, Actions, security), Proyecto (sprint, epics, blockers, by role).
- **Task menu (⋯)**: MCP, plugins y skills del proyecto; Estándares de calidad; Ajustes de la tarea.

Don't read or edit the panel's own files (\`~/.config/claude-panel\`, \`~/.local/share/claude-panel\`) except the folders you were given: they hold credentials and the state of other tasks. Don't stop or restart its server: this chat runs inside it.

If this doesn't answer a question about the app, its docs do: https://github.com/urimarti2610/claude-agents-lab/tree/main/docs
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
export const guideBriefing = () => `# Claude Panel\n\nEste chat es una tarea de Claude Panel, una app web local. Antes de añadir o cambiar algo en el contexto del proyecto o en el documento del equipo, o si preguntan qué puede hacer la app, usa la skill \`${GUIDE_SKILL}\`.`;
