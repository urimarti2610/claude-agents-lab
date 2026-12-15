#!/usr/bin/env node
// Claude panel: talk to Claude Code per project from a local web page.
//
// Each "task" (chat) is one Claude Code session in a project folder, driven
// through the Claude Agent SDK in streaming-input mode, so you can keep
// writing while it works. Permission requests and Claude's questions are
// answered from the page. Chats persist on disk and resume after restarts.
//
// Listens only on 127.0.0.1. Every request must carry a matching Host header
// (blocks DNS rebinding); POSTs also need a same-origin Origin (if sent) and a
// JSON body (blocks cross-site form posts).

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFile, execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { query, listSessions, getSessionMessages, forkSession } from "@anthropic-ai/claude-agent-sdk";
import { createUsage } from "./usage.mjs";
import * as quality from "./quality.mjs";
import { createContext } from "./context.mjs";
import { findFile, real, repoRoot, workSince } from "./changes.mjs";
import { GUIDE_SKILL, guideBriefing, writeGuide } from "./guide.mjs";
import { pageSkill, parseTeamConfig, parseTeamDoc, roleInTeam, skillChanges, skillsFor, writePlugin } from "./team.mjs";
import { AFTER_MERGE, flowSteps, kindOf, parseFlow, parseQaPlan } from "./flow.mjs";
import { createTriage, BOARD_ID_RE } from "./triage.mjs";
import { createJira, JIRA_KEY_RE, JIRA_ISSUE_RE } from "./jira.mjs";
import { createQa, QA_MODES } from "./qa.mjs";
import { createReadiness, compact as readyCompact, findPlaywright, testingTools } from "./readiness.mjs";
import { createStatus, epicsNotInDoc, ESTADO_ACTIONS } from "./status.mjs";
import * as copilot from "./copilot.mjs";
import { cutTurn, readUuids } from "./queue.mjs";
import { isAgentEvent, settledStatus, stillRunning } from "./background.mjs";
import { addPrs, createsPr, deliveryBriefing, pendingPrs, prsIn, prState } from "./delivery.mjs";
import { createAccount } from "./account.mjs";
import { branchPr, noteRepo, parseStatus, repoOfPath, shellWork } from "./repos.mjs";

const PORT = Number(process.env.CLAUDE_PANEL_PORT || 4777);
// The projects folder: every folder directly inside it is a project. Chosen in the page (setup wizard,
// New task, Preferences) and kept in CONFIG; CLAUDE_PANEL_DEV fixes it and the page can't change it.
const CONFIG = path.join(os.homedir(), ".config/claude-panel/config.json");
const expandHome = (p) => String(p || "").replace(/^~(?=\/|$)/, os.homedir());
const ROOT_FROM_ENV = !!process.env.CLAUDE_PANEL_DEV;
let panelConfig = (() => { try { return JSON.parse(fs.readFileSync(CONFIG, "utf8")) || {}; } catch { return {}; } })();
let DEV = path.resolve(expandHome(process.env.CLAUDE_PANEL_DEV || panelConfig.root || path.join(os.homedir(), "dev")));
// ~/dev rather than /home/me/dev, for what the page shows.
const tilde = (p) => p === os.homedir() ? "~" : p.startsWith(os.homedir() + path.sep) ? "~" + p.slice(os.homedir().length) : p;
const DATA = path.join(os.homedir(), ".local/share/claude-panel");
// Files and images pasted or dropped into the message box. Outside every repo, so they never end up in a commit.
const UPLOADS = path.join(DATA, "uploads");
// Screenshots taken by the quality standards: one folder per task, one per check inside (the last few).
const EVIDENCE = path.join(DATA, "evidence");
// It has to exist when a session starts: Claude gets it as an extra folder it may read without asking.
fs.mkdirSync(EVIDENCE, { recursive: true });
// "Probar (QA)" from the Jira tab: one folder per QA task with the issue, its comments and its PRs as Markdown (qa.mjs).
const QA_DIR = path.join(DATA, "qa");
const TRIAGE_DIR = path.join(DATA, "triage");
// "Estado del proyecto" → a Claude action (report, daily, retro…): one folder per task with the data the panel gathered (status.mjs).
const ESTADO_DIR = path.join(DATA, "estado");
const UPLOAD_MAX = 30 * 1024 * 1024;
// Images Claude can see as images (the API takes these four, up to ~5 MB each); any other file goes by its path.
const IMAGE_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const IMAGE_MAX = 5 * 1024 * 1024;
// A path the panel itself saved in UPLOADS, or null (no path tricks to read other files).
function uploadPath(p) {
  const abs = path.resolve(UPLOADS, String(p || ""));
  if (!abs.startsWith(UPLOADS + path.sep)) return null;
  try { return fs.statSync(abs).isFile() ? abs : null; } catch { return null; }
}
function attachmentsOf(list) {
  return (Array.isArray(list) ? list : []).slice(0, 20).map(uploadPath).filter(Boolean).map((p) => {
    const ext = path.extname(p).toLowerCase();
    return { path: p, name: path.basename(p), size: fs.statSync(p).size, image: !!IMAGE_TYPES[ext] };
  });
}
const CHATS = path.join(DATA, "chats");
const SPEND_FILE = path.join(DATA, "spend.json");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const BRANCH_RE = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,60}$/;
const IDLE_CLOSE_MS = 30 * 60 * 1000; // free the Claude process after 30 min idle
const MAX_LOG = 3000;
// Permission modes offered in the page (same as Shift+Tab in the terminal).
// bypassPermissions is deliberately not offered.
const MODES = new Set(["default", "acceptEdits", "plan", "auto"]);
const MODE_LABEL = { default: "Preguntar", acceptEdits: "Aceptar ediciones", plan: "Solo planificar", auto: "Auto" };
// Language of what the panel shows: Spanish text is the key, EN holds its English.
// Text meant only for Claude (deny reasons, title prompt) stays as is.
const LANGS = new Set(["es", "en"]);
let uiLang = "es";
const EN = {
  "No se pudo descargar «{t}»: {e}": "Couldn't download \"{t}\": {e}",
  "{n} enlaces pasan del límite de {m} y no se descargan": "{n} links go past the limit of {m} and aren't downloaded",
  "No hay nada de {a}: ninguna sección ni página lo nombra": "Nothing about {a}: no section or page names it",
  "producto": "product",
  "técnico": "technical design",
  "QA": "QA",
  "No enlaza ninguna épica de Jira": "It links no Jira epic",
  "No dice qué repos tiene el proyecto (una sección «Repos» con org/repo)": "It doesn't say which repos the project has (a \"Repos\" section with org/repo)",
  "{n} enlaces no se descargan (Figma, Google Docs…): Claude solo los ve si tiene un conector": "{n} links aren't downloaded (Figma, Google Docs…): Claude only sees them if it has a connector",
  "«{t}» parece un borrador o una página antigua": "\"{t}\" looks like a draft or an old page",
  "{t} está cerrada: ¿sigue haciendo falta?": "{t} is closed: is it still needed?",
  "Hay {n} páginas con el mismo título, «{t}»: ¿alguna repetida?": "There are {n} pages with the same title, \"{t}\": is one repeated?",
  "«{t}» está cortada: pasa de {k} k caracteres": "\"{t}\" is cut: it goes past {k} k characters",
  "«{t}» es muy larga (~{n} k tokens): partirla ayuda a leer solo lo que hace falta": "\"{t}\" is very long (~{n} k tokens): splitting it helps read only what's needed",
  "«{t}» casi no tiene texto: puede ser un esbozo o contenido que no se pudo leer (macros, incrustados)": "\"{t}\" has almost no text: it may be a stub or content that couldn't be read (macros, embeds)",
  "El documento enlaza muy poco ({n} páginas o tickets): a Claude le faltará contexto": "The document links very little ({n} pages or tickets): Claude will lack context",
  "Enlaza {n} ficheros: el mapa que recibe Claude lista unos {m} y el resto está en INDEX.md": "It links {n} files: the map Claude gets lists about {m} and the rest is in INDEX.md",
  "{k} sigue en «{s}», que no está en el flujo del equipo": "{k} stays in \"{s}\", which is not in the team's workflow",
  "{k} sigue en «{s}»: a «{t}» la mueve {q}": "{k} stays in \"{s}\": {q} moves it to \"{t}\"",
  "{k} sigue en «{s}»: a «{t}» la mueve Jira": "{k} stays in \"{s}\": Jira moves it to \"{t}\"",
  "{k} sigue en «{s}»: pasarla a «{t}» se saltaría {x}": "{k} stays in \"{s}\": moving it to \"{t}\" would skip {x}",
  "{k}: {a} → {b}, QA OK": "{k}: {a} → {b}, QA passed",
  "{k}: {a} → {b}, QA con errores": "{k}: {a} → {b}, QA found errors",
  "El documento del equipo no dice a qué estado pasa": "The team document doesn't say which status it goes to",
  "INDEX.md trae también cómo prueba el equipo: eso manda sobre estos pasos.": "INDEX.md also has how the team tests: that comes before these steps.",
  "{k}: {a} → {b}, al abrir el PR": "{k}: {a} → {b}, as its PR was opened",
  "La rama {b} ya no existía: la copia se ha vuelto a crear desde {r}.": "Branch {b} no longer existed: the copy was made again from {r}.",
  "Claude Code ya no guarda esta conversación: aquí la sigues leyendo, pero Claude no la recuerda. Cuéntale lo que necesite en el próximo mensaje.": "Claude Code no longer keeps this conversation: you can still read it here, but Claude doesn't remember it. Tell it what it needs in your next message.",
  "{k} sigue en «{s}»: Jira no deja pasarla a «{t}» desde ahí": "{k} stays in \"{s}\": Jira doesn't allow moving it to \"{t}\" from there",
  "{k} sigue en «{s}»: el proyecto tiene estados después del merge ({x}). Define el flujo en el documento del equipo": "{k} stays in \"{s}\": the project has statuses after the merge ({x}). Define the workflow in the team document",
  "Arregla lo que tenga razón. Con lo que no estés de acuerdo, no lo cambies: dime en una línea por qué. Prueba, haz commit y push a {b}. No contestes ni resuelvas los hilos en GitHub. No hagas merge.": "Fix what it is right about. Where you disagree, don't change it: tell me why in one line. Test, commit and push to {b}. Don't reply to or resolve the threads on GitHub. Don't merge.",
  "Copilot ha revisado el PR #{n} ({b}) de {repo} y no ha dejado comentarios en el código.": "Copilot reviewed PR #{n} ({b}) of {repo} and left no comments on the code.",
  "Copilot ha revisado el PR #{n} ({b}) de {repo} y ha dejado {count} comentario(s):": "Copilot reviewed PR #{n} ({b}) of {repo} and left {count} comment(s):",
  "Copilot ha revisado el PR #{n} ({b}) de {repo} y ha dejado {count} comentarios. Están en el archivo adjunto (archivo:línea y texto de cada uno).": "Copilot reviewed PR #{n} ({b}) of {repo} and left {count} comments. They are in the attached file (file:line and text of each).",
  "Copilot no puede revisar PR en este repo o con tu cuenta (hace falta Copilot con revisión de código activada). Detalle: {m}": "Copilot can't review PRs in this repo or with your account (it needs Copilot with code review turned on). Details: {m}",
  "Tu versión de gh no sabe pedir revisión a Copilot: actualiza gh (2.80 o más nueva). Detalle: {m}": "Your gh version can't request a review from Copilot: update gh (2.80 or newer). Details: {m}",
  "GitHub no ha aceptado a Copilot como revisor: Copilot no puede revisar PR en este repo o con tu cuenta (hace falta Copilot con revisión de código activada).": "GitHub didn't accept Copilot as a reviewer: Copilot can't review PRs in this repo or with your account (it needs Copilot with code review turned on).",
  "Copilot aún no ha dejado su revisión": "Copilot hasn't left its review yet",
  "No encuentro ese servidor MCP": "Can't find that MCP server",
  "Los conectores de claude.ai se quitan en claude.ai → Ajustes → Conectores": "claude.ai connectors are removed on claude.ai → Settings → Connectors",
  "Este servidor no lo añadiste tú: apágalo en todo, o quita el plugin que lo trae con /plugin": "You didn't add this server: turn it off everywhere, or remove the plugin that brings it with /plugin",
  "Acción no válida": "Invalid action",
  "{k} no tiene tablero": "{k} has no board",
  "No hay ningún sprint en curso.": "No sprint is running.",
  "Sprint no válido": "Invalid sprint",
  "Informe para stakeholders": "Stakeholder report",
  "Notas de la release": "Release notes",
  "Tickets sin criterios de aceptación o sin diseño": "Tickets without acceptance criteria or design",
  "Documentación que falta": "Missing documentation",
  "Informe del sprint": "Sprint report",
  "Preparar la daily": "Prepare the daily",
  "Preparar la retro": "Prepare the retro",
  "Qué lleva días parado y por qué": "What has been stuck for days, and why",
  "Mensaje al equipo": "Message to the team",
  "Escribe un informe para stakeholders de {p}: avance de las épicas, riesgos y fechas, en lenguaje de negocio.": "Write a stakeholder report for {p}: epic progress, risks and dates, in business language.",
  "Redacta las notas de la release de {p} con lo terminado y los PRs fusionados: qué cambia para quien lo usa, agrupado.": "Draft the release notes of {p} from what was finished and the merged PRs: what changes for its users, grouped.",
  "Revisa los tickets abiertos de {p} sin criterios de aceptación o sin diseño (tickets.json): propón los criterios que faltan o a quién pedir el diseño.": "Review the open tickets of {p} without acceptance criteria or design (tickets.json): propose the missing criteria or who to ask for the design.",
  "Busca la documentación que le falta a {p} (épicas que el documento compartido no menciona, enlaces que fallan, huecos) y redacta lo que falta o la petición a quien deba darlo.": "Find the documentation {p} is missing (epics the shared document doesn't mention, failing links, gaps) and draft what is missing or the request to whoever should provide it.",
  "Escribe el informe del sprint de {p}: avance, alcance añadido, bloqueos y riesgo de no llegar a la fecha.": "Write the sprint report of {p}: progress, scope added, blockers and the risk of missing the date.",
  "Prepara la daily de {p}: por persona, qué se movió desde ayer, en qué está y qué la bloquea, y los temas a hablar.": "Prepare the daily of {p}: per person, what moved since yesterday, what they are on and what blocks them, and the topics to discuss.",
  "Prepara la retro del sprint de {p}: qué fue bien y qué no, con datos (alcance añadido, bloqueos, lo parado) y preguntas para el equipo.": "Prepare the sprint retro of {p}: what went well and what didn't, with data (scope added, blockers, what got stuck) and questions for the team.",
  "Averigua qué lleva días parado en {p} (tickets en curso sin moverse, PRs sin revisión) y por qué, con git y gh; propón cómo desbloquearlo.": "Find out what has been stuck for days in {p} (tickets in progress that don't move, PRs without review) and why, with git and gh; propose how to unblock it.",
  "Redacta un mensaje al equipo de {p} sobre cómo va el sprint: corto, claro y con lo que necesita cada uno.": "Draft a message to the {p} team about how the sprint is going: short, clear and with what each person needs.",
  "Los datos ya los ha reunido el panel en {dir}: empieza por ESTADO.md. Deja el borrador en drafts/{out} de esa carpeta. Lo que vaya fuera (Jira, Confluence, mensajes) es solo un borrador: pregúntame antes de publicar nada.": "The panel already gathered the data in {dir}: start with ESTADO.md. Leave the draft in drafts/{out} in that folder. Anything that goes outward (Jira, Confluence, messages) is only a draft: ask me before publishing anything.",
  "Arregla lo que falla de los estándares de calidad del proyecto:": "Fix what fails in the project's quality standards:",
  "comparado con el diseño": "compared with the design",
  "Imágenes (míralas con Read; en la de diferencias, lo rojo es distinto):": "Images (look at them with Read; in the differences one, red is what differs):",
  "diseño {d}, página {p}, diferencias {x}": "design {d}, page {p}, differences {x}",
  "capturas de {u}": "screenshots of {u}",
  "Capturas (míralas con Read):": "Screenshots (look at them with Read):",
  "Nota:": "Note:",
  "comando no válido": "invalid command",
  "no existe: {c}": "not found: {c}",
  "parado": "stopped",
  "sin comprobar: falló «{x}» antes": "not checked: “{x}” failed first",
  "Sin comprobar todavía (se paró al fallar «{x}»): {l}. Se comprobarán todos cuando termines otra vez.": "Not checked yet (stopped when “{x}” failed): {l}. They all get checked when you finish again.",
  "salió con código {c}": "exited with code {c}",
  "cancelado": "cancelled",
  "{s} {why} antes de que respondiera {u}": "{s} {why} before {u} answered",
  "{u} no respondió en {n} s tras {s}": "{u} didn't answer within {n} s after {s}",
  "No encuentro Chrome ni Chromium. Instala Google Chrome, o pon su ruta en CLAUDE_PANEL_CHROME.": "Can't find Chrome or Chromium. Install Google Chrome, or set its path in CLAUDE_PANEL_CHROME.",
  "{u} no responde. Arranca la app (p. ej. con su script dev) o pon un comando de arranque en el estándar.": "{u} isn't answering. Start the app (e.g. with its dev script) or add a start command to the standard.",
  "{p} a {w} px (oscuro)": "{p} at {w} px (dark)",
  "{p} a {w} px": "{p} at {w} px",
  "no se pudo abrir": "couldn't open",
  "{n} error(es) de JavaScript": "{n} JavaScript error(s)",
  "la página se sale de lado (scroll horizontal)": "the page overflows sideways (horizontal scroll)",
  "{n} captura(s) de {t}": "{n} screenshot(s) of {t}",
  "Figma no acepta el token (403): revisa que sea válido y tenga permiso de lectura de archivos": "Figma doesn't accept the token (403): check that it's valid and can read files",
  "Figma no encuentra ese archivo o frame (404): ¿tu cuenta tiene acceso?": "Figma can't find that file or frame (404): does your account have access?",
  "Figma limita las peticiones (429): espera un minuto y vuelve a comprobar": "Figma is rate limiting (429): wait a minute and check again",
  "Figma respondió {s}": "Figma answered {s}",
  "Figma no devuelve el tamaño del frame {n}": "Figma doesn't return the size of frame {n}",
  "Figma no exportó el frame {n}": "Figma didn't export frame {n}",
  "No se pudo descargar la exportación de Figma ({s})": "Couldn't download the Figma export ({s})",
  "Este estándar aún no tiene frames: edítalo y añade los de Figma (o PNG del repo).": "This standard has no frames yet: edit it and add the Figma ones (or PNGs from the repo).",
  "Conecta Figma (un token personal) para comparar con sus frames.": "Connect Figma (a personal token) to compare with its frames.",
  "falta la referencia": "the reference is missing",
  "la referencia mide {r} px de ancho y el frame {w}: expórtala a 1x o 2x de ese ancho": "the reference is {r} px wide and the frame {w}: export it at 1x or 2x that width",
  "referencia": "reference",
  "{p} % de píxeles distintos del diseño (máximo {m} %)": "{p} % of pixels differ from the design (max {m} %)",
  "alto: diseño {d} px, página {a} px": "height: design {d} px, page {a} px",
  "el revisor ve diferencias claras": "the reviewer sees clear differences",
  "{p} {w} px oscuro: {pct} % distinto": "{p} {w} px dark: {pct} % different",
  "{p} {w} px: {pct} % distinto": "{p} {w} px: {pct} % different",
  "{n} observación(es) del revisor": "{n} reviewer note(s)",
  "Todavía no has terminado: no se cumplen los estándares de calidad del proyecto.": "You're not done yet: the project's quality standards aren't met.",
  "(sin salida)": "(no output)",
  "{r} salió con código {c}": "{r} exited with code {c}",
  "Arréglalo y termina otra vez; el panel lo volverá a comprobar (intento {a} de {m}). Si no se puede cumplir (p. ej. el fallo no tiene que ver con tu cambio), explícalo y para.": "Fix it and finish again; the panel will check again (attempt {a} of {m}). If it can't be met (e.g. the failure has nothing to do with your change), explain why and stop.",
  "No se pudo actualizar el informe en la PR: ":"Couldn't update the report on the PR: ",
  "Aún no hay resultados que adjuntar": "There are no results to attach yet",
  "Ya se está adjuntando": "Already attaching",
  "Esta rama aún no tiene PR: ábrela y vuelve a intentarlo": "This branch has no PR yet: open it and try again",
  "Estándares de calidad: {p} de {n} cumplidos": "Quality standards: {p} of {n} met",
  "Estándares de calidad: 1 falla": "Quality standards: 1 failing",
  "Estándares de calidad: {n} fallan": "Quality standards: {n} failing",
  "Comprobado en {sha}": "Checked at {sha}",
  "con cambios sin commit": "with uncommitted changes",
  "la PR va por {sha}: puede no incluir lo comprobado": "the PR is at {sha}: it may not include what was checked",
  "desde el panel de Claude": "from the Claude panel",
  "Estándar": "Standard",
  "Resultado": "Result",
  "saltado en esta tarea": "skipped in this task",
  "comandos del repo sin aprobar": "repo commands not approved",
  "falta configurarlo": "needs setting up",
  "confirmado por una persona": "confirmed by a person",
  "pendiente de que lo confirme una persona": "waiting for a person to confirm it",
  "hasta {p} % distinto (máx {m} %)": "up to {p} % off (max {m} %)",
  "{n} capturas": "{n} screenshots",
  "código {c}": "exit code {c}",
  "solo avisa": "warning only",
  "salida": "output",
  "oscuro": "dark",
  "Diseño": "Design",
  "Página": "Page",
  "Diferencias": "Differences",
  "Pega el token completo": "Paste the whole token",
  "Ese enlace de Figma no apunta a un frame: cópialo con clic derecho en el frame → Copiar enlace (lleva node-id)": "That Figma link doesn't point to a frame: copy it with right-click on the frame → Copy link to selection (it has node-id)",
  "La referencia es un enlace de Figma o un PNG dentro del repo (p. ej. design/checkout-375.png)": "The reference is a Figma link or a PNG inside the repo (e.g. design/checkout-375.png)",
  "Cada frame necesita un ancho entre {a} y {b} px": "Each frame needs a width between {a} and {b} px",
  "Preguntar": "Ask",
  "Puerto no válido": "Invalid port",
  "Ese proyecto ya no tiene contenedores abiertos": "That project has no running containers any more",
  "Ya no hay nada escuchando en el puerto {p}": "Nothing is listening on port {p} any more",
  "Ese puerto es de otro usuario del sistema: ciérralo tú con sudo": "That port belongs to another system user: close it yourself with sudo",
  "Es el propio panel: ciérralo en Preferencias → Parar y cerrar": "That is the panel itself: close it in Preferences → Stop and close",
  "No tienes permiso para cerrar ese proceso": "You are not allowed to close that process",
  "No puedo leer los puertos: ": "Can't read the ports: ",
  "Aceptar ediciones": "Accept edits",
  "Solo planificar": "Plan only",
  "Auto": "Auto",
  "Modo: {m}": "Mode: {m}",
  "Modelo: {m}": "Model: {m}",
  "Claude no acepta el modo rápido: ": "Claude does not accept fast mode: ",
  "Claude no acepta ese estilo: ": "Claude does not accept that style: ",
  "modo rápido activado": "fast mode on",
  "modo rápido desactivado": "fast mode off",
  "estilo: {s}": "style: {s}",
  "límite de gasto: {b} $ por sesión": "spend cap: ${b} per session",
  "sin límite de gasto": "no spend cap",
  "modelo de reserva: {m}": "backup model: {m}",
  "sin modelo de reserva": "no backup model",
  "se aplica cuando termine lo que está haciendo": "applies once it finishes what it is doing",
  "Ajustes: ": "Settings: ",
  "Ese subagente ya no está trabajando": "That subagent is no longer working",
  "la carpeta del panel está en la rama {b} y una tarea trabaja en ella": "the panel folder is on branch {b} and a task is working in it",
  "hay cambios sin guardar en la carpeta del panel y una tarea trabaja en ella": "the panel folder has unsaved changes and a task is working in it",
  "No se pudo pasar a {m}: ": "Could not switch to {m}: ",
  "Esperando a 1 subagente": "Waiting for 1 subagent",
  "Esperando a {n} subagentes": "Waiting for {n} subagents",
  "Esperando a 1 proceso en segundo plano": "Waiting for 1 background process",
  "Esperando a {n} procesos en segundo plano": "Waiting for {n} background processes",
  "Aún no se puede parar: espera unos segundos": "It can't be stopped yet: wait a few seconds",
  "No se pudo parar: ": "Could not stop it: ",
  "No encuentro ese proyecto": "I can't find that project",
  "la carpeta del panel está en la rama {b}, no en {m}": "the panel folder is on branch {b}, not {m}",
  "hay commits locales en {m} que no están en origin": "there are local commits on {m} that aren't on origin",
  "hay cambios sin guardar en la carpeta del panel": "there are unsaved changes in the panel folder",
  "No se pudieron instalar las dependencias: ": "Could not install the dependencies: ",
  "Ya se está actualizando": "Already updating",
  "no es una copia de git": "it isn't a git worktree",
  "tiene commits que no están en ninguna rama": "it has commits that are in no branch",
  "{b} ya está abierta en otra carpeta ({d}). Una rama solo puede estar en una carpeta a la vez: trabaja allí o crea otra rama aquí.": "{b} is already open in another folder ({d}). A branch can only be in one folder at a time: work there or create another branch here.",
  "tiene cambios sin guardar": "it has unsaved changes",
  "No se pudo volver a crear su copia aparte: ": "Could not make its separate copy again: ",
  "No se pudo actualizar: ": "Could not update: ",
  "Ese mensaje no se puede deshacer (es de antes de esta función)": "That message can't be undone (it predates this feature)",
  "Espera a que Claude termine (o páralo) antes de deshacer": "Wait for Claude to finish (or stop it) before undoing",
  "Esta tarea aún no ha empezado": "This task hasn't started yet",
  "No se pudo deshacer: ": "Could not undo: ",
  "No hay copia de los archivos de ese momento": "There is no copy of the files from that moment",
  "Deshecho: {n} archivos como estaban antes de «{m}» (+{a} −{d})": "Undone: {n} files back to before “{m}” (+{a} −{d})",
  "Ese mensaje no se puede usar para bifurcar (es de antes de esta función)": "That message can't be used to fork (it predates this feature)",
  "No se pudo bifurcar: ": "Could not fork: ",
  "tarea": "task",
  "{t} (bifurcada)": "{t} (fork)",
  "Bifurcada de «{t}»": "Forked from “{t}”",
  ", justo antes de «{m}»": ", just before “{m}”",
  ". Comparte carpeta con la original: los cambios de archivos de una se ven en la otra.": ". It shares the folder with the original: file changes in one show in the other.",
  "Esfuerzo: {e}": "Effort: {e}",
  "el de siempre": "the default",
  "el del modelo": "the model's default",
  "bajo": "low",
  "medio": "medium",
  "alto": "high",
  "muy alto": "very high",
  "máximo": "max",
  "Modelo no válido": "Invalid model",
  "Modelo: {m} (automático: parece trabajo rutinario; cámbialo abajo si hace falta)": "Model: {m} (automatic: looks like routine work; change it below if needed)",
  "Eligiendo modelo": "Choosing the model",
  "Modelo: {m} (aceptaste el cambio: parece trabajo rutinario)": "Model: {m} (you accepted the switch: looks like routine work)",
  "Sigue con {m}": "Staying on {m}",
  "Ya no hay cambio de modelo pendiente": "There is no pending model switch anymore",
  "Nivel no válido": "Invalid level",
  "Claude no acepta ese modelo: ": "Claude does not accept that model: ",
  "Claude no acepta ese nivel: ": "Claude does not accept that level: ",
  "No se pudo leer la lista de modelos: ": "Could not read the list of models: ",
  "Proyecto desconocido": "Unknown project",
  "{r} no es un repo de {p}": "{r} is not a repo of {p}",
  "Nombre no válido": "Invalid name",
  "Tipo no válido": "Invalid type",
  "archivos": "files",
  "Editando {x}": "Editing {x}",
  "Leyendo {x}": "Reading {x}",
  "Buscando {x}": "Searching {x}",
  "Buscando «{x}»": "Searching “{x}”",
  "Ayudante: {x}": "Helper: {x}",
  "Ayudante · ": "Helper · ",
  "Actualizando su lista de tareas": "Updating its to-do list",
  "Te hace una pregunta": "Asks you a question",
  "Te propone un plan": "Proposes a plan",
  "Usa la skill {x}": "Uses the {x} skill",
  "El panel se reinició. Escribe para continuar donde lo dejasteis.": "The panel restarted. Write to continue where you left off.",
  "Te ha hecho una pregunta": "Asked you a question",
  "Pide permiso: {x}": "Asks for permission: {x}",
  "Error de Claude: ": "Claude error: ",
  "Escribiendo": "Writing",
  "Pensando": "Thinking",
  "La tarea se cortó: ": "The task stopped: ",
  "Terminado en {n} s": "Done in {n} s",
  "Jira rechaza el token. Revisa email y token en ": "Jira rejects the token. Check email and token in ",
  "Este proyecto no tiene Jira vinculado": "This project has no linked Jira",
  "No encuentro un tipo de incidencia para crear en ": "No issue type to create in ",
  "Jira no está configurado": "Jira is not set up",
  "Dependabot alerts está desactivado en este repo": "Dependabot alerts are turned off in this repo",
  "(sin título)": "(untitled)",
  "No encuentro esa sesión en {d}": "Can't find that session in {d}",
  "No encuentro esa carpeta": "Can't find that folder",
  "Eso no es una carpeta": "That is not a folder",
  "No puedo leer esa carpeta": "Can't read that folder",
  "Escribe la ruta completa de la carpeta": "Type the full path of the folder",
  "La carpeta de proyectos la fija CLAUDE_PANEL_DEV al arrancar el panel": "The projects folder is fixed by CLAUDE_PANEL_DEV when the panel starts",
  "Sesión traída de la terminal. Si sigue abierta allí, ciérrala (/exit) antes de escribir aquí.": "Session brought from the terminal. If it is still open there, close it (/exit) before writing here.",
  "no existe": "does not exist",
  "No puedo leer las sesiones: ": "Can't read the sessions: ",
  "JSON inválido": "Invalid JSON",
  "Hay {n} tareas trabajando: se cortarán": "{n} tasks are working: they will be cut off",
  "En la raíz de {p} no hay git: elige un repo para trabajar en una rama o copia aparte.": "There is no git at the root of {p}: pick a repo to work on a branch or a separate copy.",
  "Nombre de rama no válido": "Invalid branch name",
  "{b} ya está en la carpeta principal. Pon otra rama para la copia aparte.": "{b} is already in the main folder. Use another branch for the separate copy.",
  "Ya hay una copia aparte con esa rama": "There is already a separate copy with that branch",
  "Ya hay una copia aparte con esa rama, pero ninguna tarea abierta la usa. Bórrala desde los avisos (campana) y vuelve a intentarlo.": "There is already a separate copy with that branch, but no open task uses it. Delete it from the notifications (bell) and try again.",
  "Una tarea abierta usa esa copia": "An open task uses that copy",
  "No se borró: ": "Not deleted: ",
  "Hay otra tarea abierta en {p}. Cambiar de rama le movería los archivos. Termínala o usa la rama actual ({b}).": "Another task is open in {p}. Switching branch would move its files. Finish it or use the current branch ({b}).",
  "Enlace no válido": "Invalid link",
  "Solo abro enlaces web": "I only open web links",
  "Id de sesión no válido": "Invalid session id",
  "Esa sesión ya está en el panel": "That session is already in the panel",
  "Este proyecto no tiene repo en GitHub": "This project has no GitHub repo",
  "PR no válido": "Invalid PR",
  "Issue no válido": "Invalid issue",
  "Rama no válida": "Invalid branch",
  "Code scanning no está configurado en este repo.": "Code scanning is not set up in this repo.",
  "Code scanning necesita GitHub Advanced Security en este repo privado.": "Code scanning needs GitHub Advanced Security in this private repo.",
  "Secret scanning está desactivado en este repo.": "Secret scanning is turned off in this repo.",
  "Ponle un título (una línea)": "Give it a title (one line)",
  "La descripción es demasiado larga": "The description is too long",
  "Solo un admin del repo puede saltarse las reglas": "Only a repo admin can bypass the rules",
  "Ese tipo de merge no está permitido en el repo": "That merge type is not allowed in the repo",
  "Ejecución no válida": "Invalid run",
  "El sitio es del tipo tu-sitio.atlassian.net": "The site looks like your-site.atlassian.net",
  "Email no válido": "Invalid email",
  "Pega el token de API completo": "Paste the whole API token",
  "Jira no acepta ese email y token. Revisa que el token sea de esta cuenta.": "Jira does not accept that email and token. Check the token belongs to this account.",
  "Clave de proyecto Jira no válida": "Invalid Jira project key",
  "Ponle un título": "Give it a title",
  "Incidencia no válida": "Invalid issue",
  "Tarea no encontrada": "Task not found",
  "Mensaje vacío": "Empty message",
  "Archivos adjuntos:": "Attached files:",
  "El archivo pasa de {mb} MB": "The file is over {mb} MB",
  "No se pudo guardar el archivo": "Couldn't save the file",
  "Esa pregunta ya no está pendiente": "That question is no longer pending",
  "(sin respuesta)": "(no answer)",
  "Permitido (y no volverá a preguntar)": "Allowed (and won't ask again)",
  "Permitido": "Allowed",
  "No permitido": "Denied",
  "Parado por ti": "Stopped by you",
  "Parado por ti. {n} mensaje(s) en cola sin enviar.": "Stopped by you. {n} queued message(s) not sent.",
  "Mensaje no encontrado": "Message not found",
  "Cortado por ti para enviar ya {n} mensaje(s) en cola": "Cut short by you to send {n} queued message(s) now",
  "No hay mensajes en cola: Claude ya los ha leído.": "There are no queued messages: Claude has already read them.",
  "Claude ya está recibiendo los mensajes en cola.": "Claude is already getting the queued messages.",
  "La tarea está arrancando: los mensajes salen en cuanto esté lista.": "The task is starting: the messages go out as soon as it is ready.",
  "No se pudo cortar lo que Claude está haciendo. Los mensajes siguen en cola.": "Couldn't interrupt what Claude is doing. The messages are still queued.",
  "Claude ya lo ha leído. Si no quieres que siga con ello, pulsa Parar.": "Claude has already read it. If you don't want it to go on with it, press Stop.",
  "Modo no válido": "Invalid mode",
  "Archivo no válido": "Invalid file",
  "No encuentro {f}": "Can't find {f}",
  "Hay varios {f}: {l}": "There are several {f}: {l}",
  "No encuentro VS Code (el comando `code`). Instálalo o pon su ruta en CLAUDE_PANEL_EDITOR.": "Can't find VS Code (the `code` command). Install it or put its path in CLAUDE_PANEL_EDITOR.",
  "Claude no acepta ese modo: ": "Claude does not accept that mode: ",
  "La terminal no está abierta": "The terminal is not open",
  "Demasiado texto de golpe": "Too much text at once",
  "Ya es un repositorio git": "It is already a git repository",
  "Solo creo repositorios en una carpeta de proyecto dentro de {d}": "I only create repositories in a project folder inside {d}",
  "Repositorio git creado (rama main)": "Git repository created (branch main)",
  "Está trabajando. Párala antes de archivarla.": "It is working. Stop it before archiving it.",
  "Está archivada. Reactívala para escribirle.": "It is archived. Reactivate it to write to it.",
  "Esta tarea aún no ha empezado": "This task has not started yet",
  "Está trabajando. Espera a que termine o párala.": "It is working. Wait for it to finish or stop it.",
  "No pude abrir la terminal: ": "Could not open the terminal: ",
  "No puedo leer las plantillas de {p}": "Can't read the templates in {p}",
  "Solo se activa en repos de tu cuenta de GitHub": "Only for repos of your GitHub account",
  "{r} no tiene pnpm-lock.yaml en {b}: pásalo a pnpm primero": "{r} has no pnpm-lock.yaml on {b}: move it to pnpm first",
  "Añade \"packageManager\": \"pnpm@…\" a {f}: sin él fallan los checks del auto-merge": "Add \"packageManager\": \"pnpm@…\" to {f}: without it the auto-merge checks fail",
  "Falta el secreto PACKAGES_READ_TOKEN: gh secret set PACKAGES_READ_TOKEN --app dependabot -R {r}": "The PACKAGES_READ_TOKEN secret is missing: gh secret set PACKAGES_READ_TOKEN --app dependabot -R {r}",
  "Los checks van en una sola línea": "Checks must be a single line",
  "El tablero de {k} no tiene sprints": "The {k} board has no sprints",
  "Aquí no hay un repositorio git": "There is no git repository here",
  "Fetch hecho": "Fetched",
  "La rama {b} no sigue ninguna rama remota": "Branch {b} does not track a remote branch",
  "Pull de {u}": "Pulled {u}",
  "No estás en ninguna rama": "You are not on a branch",
  "Push de {b}": "Pushed {b}",
  "Nombre de rama no válido": "Invalid branch name",
  "Hay {n} cambios sin commit: elige si te los llevas a la otra rama o los guardas en stash": "There are {n} uncommitted changes: choose whether to take them to the other branch or stash them",
  "Ahora en {b}. Tus cambios están en el stash (git stash pop para recuperarlos)": "Now on {b}. Your changes are in the stash (git stash pop to get them back)",
  "Ahora en {b}, con tus cambios sin commit": "Now on {b}, with your uncommitted changes",
  "Cambios descartados. Ahora en {b}": "Changes discarded. Now on {b}",
  "Otra tarea está trabajando en esta carpeta. Espera a que termine.": "Another task is working in this folder. Wait for it to finish.",
  "Ahora en {b}": "Now on {b}",
  "Ese cambio de estado ya no está disponible": "That status change is no longer available",
  "Estado no válido": "Invalid status",
  "Claude in Chrome activado": "Claude in Chrome on",
  "Claude in Chrome desactivado": "Claude in Chrome off",
  "Abierta en una terminal. Si escribes allí, vuelve aquí después y sigue: el panel retoma la conversación.": "Opened in a terminal. If you write there, come back here afterwards and carry on: the panel picks up the conversation.",
  "Aprobado por el responsable del código": "Approved by the code owner",
  "Calidad: falla {x}. Claude no ha cambiado nada y explica por qué; decide tú.": "Quality: {x} fails. Claude changed nothing and explains why; your call.",
  "Calidad: falla {x}. Claude sigue para arreglarlo ({a} de {n}).": "Quality: {x} fails. Claude keeps going to fix it ({a} of {n}).",
  "Calidad: {p} de {n} cumplidos": "Quality: {p} of {n} met",
  " · en {d}": " · in {d}",
  "Calidad: no pude ver con git qué ha cambiado ({e}). Solo cuento lo que Claude editó con sus herramientas.": "Quality: I couldn't ask git what changed ({e}). Only what Claude edited with its tools counts.",
  "Calidad: hay cambios en {d}, pero otra tarea trabaja ahí ahora: no sé de quién son y no los compruebo.": "Quality: there are changes in {d}, but another task is working there now: I can't tell whose they are, so they are not checked.",
  "Calidad: compruebo {d}, donde se trabajó lo último. También hay cambios en {o}, sin comprobar.": "Quality: checking {d}, the last folder worked in. There are changes in {o} too, not checked.",
  "Calidad: {d} no tiene los estándares del repo ({f}), así que no se comprueban ahí.": "Quality: {d} doesn't have the repo's standards ({f}), so they are not checked there.",
  "Calidad: {p} de {n} cumplidos (lo que falla no bloquea)": "Quality: {p} of {n} met (what fails doesn't block)",
  "Calidad: {p} de {n} cumplidos; {m} te toca confirmarlo a ti": "Quality: {p} of {n} met; {m} for you to confirm",
  "Calidad: sigue fallando {x} tras {n} intentos. Revísalo tú.": "Quality: {x} still fails after {n} tries. Please check it.",
  "Claude no ha devuelto propuestas válidas. Prueba otra vez.": "Claude returned no valid proposals. Try again.",
  "Comprobando calidad: {x}": "Checking quality: {x}",
  "El archivo ha cambiado: vuelve a mirarlo": "The file has changed: look at it again",
  "El repo tiene CODEOWNERS: hay dueños por zona": "The repo has CODEOWNERS: areas have owners",
  "El script «{k}» de package.json": "The “{k}” script in package.json",
  "Está trabajando: se comprobará al terminar": "It is working: it will be checked when it finishes",
  "Lint sin errores": "Lint passes",
  "No hay nada que arreglar": "Nothing to fix",
  "No se pudo comprobar la calidad: ": "Couldn't check quality: ",
  "Objetivo «{k}» del Makefile": "Makefile target “{k}”",
  "Proyecto Go": "Go project",
  "Proyecto Python": "Python project",
  "Proyecto Rust": "Rust project",
  "Revisión visual en el navegador": "Visual check in the browser",
  "Si cambias la interfaz, di qué pantallas tocaste y cómo verlas, y prueba claro/oscuro y una ventana estrecha.": "If you change the UI, say which screens you touched and how to see them, and try light/dark and a narrow window.",
  "Sin avisos de go vet": "No go vet warnings",
  "Tests en verde": "Tests pass",
  "Tests end-to-end": "End-to-end tests",
  "Tiene interfaz: alguien mira el cambio en pantalla (claro y oscuro, móvil y escritorio)": "It has a UI: someone looks at the change on screen (light and dark, mobile and desktop)",
  "Tiene Playwright instalado": "Playwright is installed",
  "Tipos correctos": "Types check",
  "Usa TypeScript y no hay script de tipos": "Uses TypeScript and has no type-check script",
  "Ya se está comprobando": "Already checking",
  "Falta el comando": "The command is missing",
  "Lista no válida": "Invalid list",
  "Máximo {n} estándares": "At most {n} standards",
  "Ponle un nombre": "Give it a name",
  "Sin tuberías, redirecciones ni &&: pon un script (p. ej. pnpm run check) y llámalo": "No pipes, redirections or &&: put it in a script (e.g. pnpm run check) and call that",
  "Compila": "Builds",
  "Comprobaciones del proyecto": "Project checks",
  "Formato correcto": "Formatting is correct",
  "Esa captura ya no existe": "That screenshot no longer exists",
  "Capturas de la app en móvil y escritorio": "App screenshots on mobile and desktop",
  "Tiene interfaz y el script «{k}»: el panel la abre en Chrome, guarda capturas y falla con errores de JavaScript o scroll horizontal": "It has a UI and a “{k}” script: the panel opens it in Chrome, saves screenshots and fails on JavaScript errors or horizontal scroll",
  "Pon la dirección de la app, p. ej. http://localhost:5173": "Enter the app's address, e.g. http://localhost:5173",
  "Solo direcciones de tu equipo (localhost, 127.0.0.1, *.localhost, *.test)": "Only addresses on your computer (localhost, 127.0.0.1, *.localhost, *.test)",
  "Estándares del repo: PR abierta, #{n}": "Repo standards: PR opened, #{n}",
  "Estándares del repo: PR #{n} actualizada": "Repo standards: PR #{n} updated",
  "No se pudieron subir los estándares a GitHub: ": "Couldn't upload the standards to GitHub: ",
  "El archivo ya es igual en {b}.": "The file is already the same on {b}.",
  "estándares de calidad": "quality standards",
  "Los estándares de calidad del repo, guardados desde el panel. Con esto, todo el equipo comprueba lo mismo:": "The repo's quality standards, saved from the panel. With this, the whole team checks the same things:",
  "Si se vuelven a cambiar antes de fusionarla, esta PR se actualiza sola.": "If they change again before it is merged, this PR updates itself.",
  "Este repo aún no tiene estándares.": "This repo has no standards yet.",
  "Ese proyecto no existe": "That project doesn't exist",
  "Idioma no válido": "Not a valid language",
  "Contexto compartido al día: {n} fuentes de «{t}»": "Shared context up to date: {n} sources from “{t}”",
  "Contexto compartido: no se pudo comprobar ({e}). Claude usa la copia local de {d}.": "Shared context: couldn't check ({e}). Claude uses the local copy from {d}.",
  "Contexto compartido: no se pudo descargar ({e})": "Shared context: couldn't download it ({e})",
  "Ese enlace es demasiado largo": "That link is too long",
  "Este proyecto no tiene documento compartido": "This project has no shared document",
  "[Cortado: el original es más largo]": "[Cut: the original is longer]",
  "Atlassian rechaza el token: revisa la conexión de Jira (sirve también para Confluence)": "Atlassian rejects the token: check the Jira connection (it is used for Confluence too)",
  "Tu cuenta no tiene permiso para leerlo (403)": "Your account isn't allowed to read it (403)",
  "No existe o tu cuenta no tiene acceso (404)": "It doesn't exist or your account has no access (404)",
  "Demasiadas peticiones (429): se reintentará en la próxima comprobación": "Too many requests (429): it will be retried on the next check",
  "Respondió {s}": "Answered {s}",
  "Fuente": "Source",
  "versión {v}": "version {v}",
  "Estado: {s}": "Status: {s}",
  "Asignada a {p}": "Assigned to {p}",
  "Prioridad: {p}": "Priority: {p}",
  "Vence: {d}": "Due: {d}",
  "Descripción": "Description",
  "Tickets ({n})": "Tickets ({n})",
  "Clave": "Key",
  "Título": "Title",
  "Estado": "Status",
  "Asignada": "Assignee",
  "(sin frames)": "(no frames)",
  "Conecta Jira primero: Confluence usa la misma cuenta de Atlassian": "Connect Jira first: Confluence uses the same Atlassian account",
  "Ese enlace no es una página de Confluence de {s} ni un fichero Markdown de GitHub": "That link isn't a Confluence page on {s} or a Markdown file on GitHub",
  "Ese enlace no es una página de Confluence ni un fichero Markdown de GitHub": "That link isn't a Confluence page or a Markdown file on GitHub",
  "Ese fichero de GitHub no es Markdown (.md)": "That GitHub file isn't Markdown (.md)",
  "Ese enlace de GitHub no es un fichero": "That GitHub link isn't a file",
  "El fichero es demasiado grande para leerlo (más de 1 MB)": "The file is too big to read (over 1 MB)",
  "Instala GitHub CLI (gh) e inicia sesión para leer ficheros de GitHub": "Install GitHub CLI (gh) and sign in to read files from GitHub",
  "GitHub no acepta tu sesión: ejecuta gh auth login": "GitHub doesn't accept your session: run gh auth login",
  "GitHub no respondió": "GitHub didn't answer",
  "GitHub tarda en responder": "GitHub is slow to answer",
  "Confluence tarda en responder": "Confluence is slow to answer",
  "documento del proyecto": "project document",
  "Ficheros": "Files",
  "Otros enlaces (no descargados)": "Other links (not downloaded)",
  "Confluence no acepta tu cuenta (401): puede que este sitio no tenga Confluence o que tu usuario no tenga acceso": "Confluence doesn't accept your account (401): this site may not have Confluence, or your user has no access to it",
  "Pega el enlace al documento": "Paste the link to the document",
  "El nombre de la carpeta solo puede llevar letras, números, puntos, guiones y guiones bajos": "The folder name can only have letters, numbers, dots, hyphens and underscores",
  "Ya existe una carpeta {n} con cosas dentro: elige otro nombre": "There is already a folder {n} with things in it: pick another name",
  "Ya se está montando {n}": "{n} is already being set up",
  "ya estaba": "already there",
  "enlazado a {p}": "linked to {p}",
  "Ya no lo encuentro en este ordenador": "I can no longer find it on this computer",
  "Ese repo no falta en {p}": "{p} is not missing that repo",
  "{p} es un solo repo: monta una carpeta con todos los del documento": "{p} is a single repo: set up a folder with all the document's repos",
  "Ya hay una carpeta {n} en {p}": "There is already a folder {n} in {p}",
  "Índice": "Index",
  "Rol no válido": "Invalid role",
  "Valor no válido": "Invalid value",
  "Conecta Jira primero": "Connect Jira first",
  "Tablero no válido": "Invalid board",
  "Ticket no válido": "Invalid issue",
  "Prioridad no válida": "Invalid priority",
  "Persona no válida": "Invalid person",
  "El comentario está vacío": "The comment is empty",
  "sin épica": "no epic",
  "sin estimar": "not estimated",
  "sin criterios de aceptación": "no acceptance criteria",
  "sin descripción": "no description",
  "sin asignar": "unassigned",
  "Triaje de {b}": "Triage of {b}",
  "{n} tickets en el backlog, sin sprint. Sprints: {s}. Épicas abiertas: {e}.": "{n} issues in the backlog, in no sprint. Sprints: {s}. Open epics: {e}.",
  "Ticket": "Issue",
  "Tipo": "Type",
  "Prioridad": "Priority",
  "Épica": "Epic",
  "Edad": "Age",
  "Le falta": "Missing",
  "Detalle de cada ticket (descripción incluida): backlog.json.": "Each issue in detail (description included): backlog.json.",
  "Haz el triaje del backlog del tablero {b}: {n} tickets en {f}/BACKLOG.md (detalle en backlog.json). {s}Por ticket, propón prioridad, épica, sprint, estimación y quién lo coge, y qué le falta; si le falta información, redacta el comentario para pedirla. Primero la propuesta en una tabla; no cambies nada en Jira hasta que te diga qué aplicar.": "Triage the backlog of the {b} board: {n} issues in {f}/BACKLOG.md (details in backlog.json). {s}For each issue, propose priority, epic, sprint, estimate and who takes it, and what it is missing; if it lacks information, draft the comment asking for it. First the proposal as a table; don't change anything in Jira until I say what to apply.",
  "Sigue la skill {k} del equipo. ": "Follow the team's {k} skill. ",
  "Elige primero el tablero del equipo (Preferencias → Equipo)": "Pick the team's board first (Preferences → Team)",
  "No hay nada pendiente de triaje en {b}": "Nothing waiting for triage in {b}",
  "Aún no hay documento del equipo": "No team document yet",
  "Esa skill no existe": "That skill doesn't exist",
  "El documento no tiene apartados: pon un título por cada cosa (por ejemplo «Definition of Done») y, si quieres, agrúpalos en «Para todos», «DEV», «QA», «EM» y «PM».": "The document has no sections: give each thing a heading (for example \"Definition of Done\") and, if you like, group them under \"Para todos\", \"DEV\", \"QA\", \"EM\" and \"PM\".",
  "Ese fichero no está en el contexto": "That file is not in the context",
  "Aún no hay copia local: pulsa Actualizar": "No local copy yet: press Refresh",
  "Ese tipo de incidencia no se puede crear en {k}": "That issue type can't be created in {k}",
  "{x} no es una épica abierta de {k}": "{x} is not an open epic of {k}",
  "Tipo de incidencia no válido": "Invalid issue type",
  "Épica no válida": "Invalid epic",
  "Prueba {key} como QA: \"{sum}\". El material está en {dir}: empieza por INDEX.md (incidencia, criterios, comentarios y PRs). 1) Lista los casos de prueba manuales. 2) Pruébalos en el navegador con Claude in Chrome si la app arranca en local. 3) Lanza los e2e de Playwright relacionados, si los hay. 4) Acaba con un informe: pasa / falla / no se puede probar, con las rutas de las evidencias. Pregúntame antes de ejecutar nada que escriba en entornos compartidos.":
    "QA-test {key}: \"{sum}\". The material is in {dir}: start with INDEX.md (issue, criteria, comments and PRs). 1) List the manual test cases. 2) Run them in the browser with Claude in Chrome if the app runs locally. 3) Run the related Playwright e2e tests, if any. 4) Finish with a report: passed / failed / not testable, with the paths of the evidence. Ask me before running anything that writes to shared environments.",
  "Tipo de tarea no válido": "Invalid task type",
  "Este proyecto no tiene configuración de Playwright": "This project has no Playwright config",
  "Skills de pruebas que puedes usar: {list}.": "Testing skills you can use: {list}.",
  "Escribe el test e2e de Playwright de {key}: \"{sum}\". El material está en {dir}: empieza por INDEX.md (incidencia, criterios, PRs y dónde está la configuración de Playwright). 1) Sigue el estilo de los specs que ya hay. 2) Un test por criterio de aceptación. 3) Ejecútalo hasta que pase con el código del PR; si falla por un bug de la app, dilo. 4) Guarda la salida en evidence/ y haz commit del spec en esta rama; no abras PR sin preguntarme.":
    "Write the Playwright e2e test for {key}: \"{sum}\". The material is in {dir}: start with INDEX.md (issue, criteria, PRs and where the Playwright config is). 1) Follow the style of the existing specs. 2) One test per acceptance criterion. 3) Run it until it passes against the PR's code; if it fails because of an app bug, say so. 4) Save the output in evidence/ and commit the spec on this branch; don't open a PR without asking me.",
  "Ejecuta los e2e de Playwright para {key}: \"{sum}\". El material está en {dir}: empieza por INDEX.md. 1) Trae el código del PR como dice prs.md. 2) Lanza primero los specs relacionados con el ticket y luego el resto. 3) Acaba con un informe: pasan / fallan / inestables, con las rutas de las trazas y capturas en evidence/. No cambies el código para que pasen.":
    "Run the Playwright e2e tests for {key}: \"{sum}\". The material is in {dir}: start with INDEX.md. 1) Bring in the PR's code as prs.md says. 2) Run the specs related to the ticket first, then the rest. 3) Finish with a report: passing / failing / flaky, with the paths of the traces and screenshots in evidence/. Don't change the code to make them pass.",
};
function tr(lang, es, vars) {
  const s = lang === "en" ? EN[es] ?? es : es;
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "") : s;
}
function L(es, vars) { return tr(uiLang, es, vars); }
// Language for what gets published (PRs, comments, commits): set per project in Preferences → Proyectos.
const LANG_NAME = { es: "español", en: "English" };
// Unset, it is the one its team's document says (when the project's own document links it), or the app's, as before.
const teamLang = (project) => { const l = projectTeams.get(project)?.config?.lang; return LANGS.has(l) ? l : ""; };
const publishLang = (project) => (LANGS.has(panelConfig.publishLang?.[project]) ? panelConfig.publishLang[project] : teamLang(project));
const pubLang = (chat) => publishLang(chat.project) || uiLang;
const pubL = (chat) => (es, vars) => tr(pubLang(chat), es, vars);
// What Claude is told, only when the project has its own publishing language.
function langBriefing(chat) {
  const lang = publishLang(chat.project);
  if (!lang) return "";
  const name = LANG_NAME[lang];
  return `# Idioma de publicación\n\nEn este proyecto, todo lo que se publica fuera de esta conversación va en ${name}, aunque la persona te hable en otro idioma: ` +
    `títulos y descripciones de PR, comentarios en GitHub (PR, issues, revisiones), comentarios en Jira, mensajes de commit y los comentarios que escribas en el código ` +
    `(los que añadas o cambies; no traduzcas los que ya existen si no te lo piden). ` +
    `Con la persona sigue hablando en su idioma.`;
}

fs.mkdirSync(CHATS, { recursive: true });
// Where the credits went, read from Claude Code's own history (usage.mjs).
const history = createUsage({ projectsDir: path.join(os.homedir(), ".claude/projects"), cacheFile: path.join(DATA, "usage-cache.json"), dev: () => DEV });
// A stopped Claude process must never take the panel down with it.
process.on("unhandledRejection", (e) => console.error("unhandled:", e?.message || e));

function claudeBin() {
  try {
    return execFileSync("which", ["claude"], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}
const CLAUDE = claudeBin();
// VS Code's `code` command: CLAUDE_PANEL_EDITOR, then PATH, then where installers usually put it
// (a panel started from the desktop may not have ~/.local/bin in its PATH).
function vscodeBin() {
  const env = process.env.CLAUDE_PANEL_EDITOR;
  if (env) return env;
  const dirs = [...(process.env.PATH || "").split(path.delimiter), path.join(os.homedir(), ".local/bin"), "/usr/local/bin", "/usr/bin", "/opt/homebrew/bin", "/snap/bin",
    "/Applications/Visual Studio Code.app/Contents/Resources/app/bin"];
  for (const d of dirs) {
    const f = d && path.join(d, "code");
    try { if (f && fs.statSync(f).isFile()) return f; } catch {}
  }
  return null;
}

// ---------- helpers ----------

// Async on purpose: a synchronous git call stops the whole server (every page, every stream) until it returns.
function git(cwd, ...args) {
  return new Promise((resolve) => {
    execFile("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 4000 }, (err, stdout, stderr) => {
      resolve(err ? { ok: false, out: String(stderr || err.message || "").trim() } : { ok: true, out: String(stdout).trim() });
    });
  });
}

// A project is a folder directly under the projects folder (DEV, ~/dev by default): either a git repo, or a "workspace"
// (no .git of its own) holding several repos one level down, e.g. frontend + backend + shopify app.
// A sub-folder that is a git worktree of a sibling is listed as such (`worktreeOf`), not as another repo.
async function repoInfo(name, p) {
  const [common, branch, last] = await Promise.all([
    git(p, "rev-parse", "--path-format=absolute", "--git-common-dir"),
    git(p, "branch", "--show-current"),
    git(p, "log", "-1", "--format=%ct"),
  ]);
  // Real paths on both sides: a repo linked into a workspace (a symbolic link) is that repo, not a worktree of it.
  const real = (x) => { try { return fs.realpathSync(x); } catch { return x; } };
  const main = common.ok ? real(path.dirname(common.out)) : real(p);
  return { name, path: p, branch: branch.out, lastCommit: Number(last.out) || 0, worktreeOf: main !== real(p) ? path.basename(main) : null };
}
// The project list is served from memory and refreshed in the background once it is 10 s old,
// so no request waits on the git scan of every repo in ~/dev.
let projectsCache = { t: 0, data: [], inflight: null };
function refreshProjects() {
  // A scan of a projects folder that was changed meanwhile is thrown away, and the new one starts.
  if (!projectsCache.inflight || projectsCache.root !== DEV) {
    const root = DEV;
    const run = projectsCache.inflight = scanProjects()
      .then((data) => { if (root === DEV) { projectsCache.data = data; projectsCache.t = Date.now(); } return data; })
      .finally(() => { if (projectsCache.inflight === run) projectsCache.inflight = null; });
    projectsCache.root = root;
  }
  return projectsCache.inflight;
}
function projects() {
  if (Date.now() - projectsCache.t >= 10_000) refreshProjects().catch(() => {});
  return projectsCache.data;
}
// Same, but waits for the scan on first use and right after an invalidation (a branch switch, a git init).
async function projectsNow() {
  if (!projectsCache.t) await refreshProjects();
  return projectsCache.data;
}
// Something changed a repo's branch or created one: forget what we knew about git.
function invalidateGit() {
  projectsCache.t = 0;
  gitStateCache.clear();
}
async function scanProjects() {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(DEV).sort(); } catch { return out; } // the folder was moved or deleted
  for (const name of names) {
    const p = path.join(DEV, name);
    let st;
    try { st = fs.statSync(p); } catch { continue; }
    if (!st.isDirectory() || name.startsWith(".")) continue;
    if (fs.existsSync(path.join(p, ".git"))) {
      const r = await repoInfo(name, p);
      out.push({ name, path: p, branch: r.branch, lastCommit: r.lastCommit });
      continue;
    }
    let subs = [];
    try { subs = fs.readdirSync(p, { withFileTypes: true }); } catch { continue; }
    const repos = (await Promise.all(subs
      .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !d.name.startsWith(".") && fs.existsSync(path.join(p, d.name, ".git")))
      .map((d) => repoInfo(d.name, path.join(p, d.name)))))
      .sort((a, b) => a.name.localeCompare(b.name));
    // A folder with no repo counts when it has a shared document: a workspace with only the project's context
    // (e.g. for someone in product with no GitHub access), worked on from its root.
    if (!repos.length && !panelConfig.sharedDoc?.[name]) continue;
    out.push({ name, path: p, branch: "", workspace: true, repos, lastCommit: repos.length ? Math.max(...repos.map((r) => r.lastCommit)) : 0 });
  }
  out.sort((a, b) => b.lastCommit - a.lastCommit);
  return out;
}
// The git folder a request is about: the project itself, or one repo of a workspace.
// `repo` empty on a workspace means its root (no git there).
function projectTarget(projectName, repo) {
  const proj = projects().find((p) => p.name === projectName);
  if (!proj) throw new Error(L("Proyecto desconocido"));
  if (!proj.workspace) return { proj, target: proj };
  if (!repo) return { proj, target: null };
  const target = proj.repos.find((r) => r.name === repo);
  if (!target) throw new Error(L("{r} no es un repo de {p}", { r: repo, p: proj.name }));
  return { proj, target };
}
// Top-level ~/dev folder a path belongs to (the project), and the workspace repo inside it, if any.
function locate(dir) {
  const rel = path.relative(DEV, dir);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return { project: path.basename(dir), repo: "" };
  const [project] = rel.split(path.sep);
  const proj = projects().find((p) => p.name === project);
  const repo = proj?.workspace ? proj.repos.find((r) => dir === r.path || dir.startsWith(r.path + path.sep))?.name || "" : "";
  return { project, repo };
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJSON(file, data) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

const spend = readJSON(SPEND_FILE, {});
function addSpend(usd) {
  if (!(usd > 0)) return;
  spend[today()] = (spend[today()] || 0) + usd;
  writeJSON(SPEND_FILE, spend);
}

// Cut to n characters keeping line breaks (for text that is shown as written).
const clip = (s, n) => (s = String(s ?? "").trim()).length > n ? s.slice(0, n - 1) + "…" : s;
const short = (s, n) => (s = String(s ?? "").replace(/\s+/g, " ").trim()).length > n ? s.slice(0, n - 1) + "…" : s;

// Text and icon for what a tool call is doing. Icons are drawn by the page.
function describeTool(name, inp = {}) {
  const file = path.basename(inp.file_path || inp.notebook_path || inp.path || "");
  switch (name) {
    case "Edit": case "MultiEdit": case "Write": case "NotebookEdit":
      return { icon: "pencil", text: L("Editando {x}", { x: file || L("archivos") }) };
    case "Read": return { icon: "file", text: L("Leyendo {x}", { x: file || L("archivos") }) };
    case "Bash": return { icon: "terminal", text: short(inp.description || inp.command, 90) };
    case "Grep": case "Glob": return { icon: "search", text: L("Buscando {x}", { x: short(inp.pattern, 50) }) };
    case "WebFetch": return { icon: "globe", text: L("Leyendo {x}", { x: short(inp.url, 70) }) };
    case "WebSearch": return { icon: "globe", text: L("Buscando «{x}»", { x: short(inp.query, 60) }) };
    case "Agent": case "Task": return { icon: "agent", text: L("Ayudante: {x}", { x: short(inp.description || inp.prompt, 70) }) };
    case "TodoWrite": return { icon: "checklist", text: L("Actualizando su lista de tareas") };
    case "AskUserQuestion": return { icon: "question", text: L("Te hace una pregunta") };
    case "ExitPlanMode": return { icon: "checklist", text: L("Te propone un plan") };
    case "Skill": return { icon: "gear", text: L("Usa la skill {x}", { x: inp.skill || "?" }) };
    default:
      if (name.startsWith("mcp__")) return { icon: "plug", text: name.split("__").slice(1).join(" · ").replace(/_/g, " ") };
      return { icon: "gear", text: name };
  }
}

// MCP servers and skills this task has used: calls, when last, and (MCP) the tool schemas loaded in its context.
// Each keeps its last 20 calls (which tool, with what) to show what it looked up.
function noteExt(chat, name, inp = {}, id, sub) {
  const key = name.startsWith("mcp__") ? "mcp:" + name.split("__")[1] : name === "Skill" && inp.skill ? "skill:" + inp.skill : null;
  if (!key) return;
  const x = ((chat.ext ||= {})[key] ||= { calls: 0 });
  x.calls++; x.last = Date.now();
  const tool = name === "Skill" ? "" : name.split("__").slice(2).join("__");
  const arg = name === "Skill" ? String(inp.args || "") : Object.entries(inp).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(" · ");
  x.recent = [...(x.recent || []), { tool, arg: short(arg, 200), ts: x.last, id, ...(sub && { sub: true }) }].slice(-20);
}

// What the transcript shows for a tool call: its argument and, for edits, a diff.
function toolDetail(name, inp = {}) {
  const cut = (v, n) => String(v ?? "").slice(0, n);
  switch (name) {
    case "Bash": return { arg: cut(inp.command, 2000) };
    case "Read": return { arg: inp.file_path || "" };
    case "Edit": return { arg: inp.file_path || "", diff: { old: cut(inp.old_string, 4000), new: cut(inp.new_string, 4000) } };
    case "MultiEdit": return { arg: inp.file_path || "", diff: { old: (inp.edits || []).map((e) => e.old_string).join("\n…\n").slice(0, 4000), new: (inp.edits || []).map((e) => e.new_string).join("\n…\n").slice(0, 4000) } };
    case "Write": return { arg: inp.file_path || "", diff: { old: "", new: cut(inp.content, 4000) } };
    case "Grep": return { arg: [inp.pattern, inp.path || inp.glob].filter(Boolean).join("  ") };
    case "Glob": return { arg: inp.pattern || "" };
    case "WebFetch": return { arg: inp.url || "" };
    case "WebSearch": return { arg: inp.query || "" };
    case "Agent": case "Task": return { arg: inp.description || "" };
    case "Skill": return { arg: [inp.skill, inp.args].filter(Boolean).join("  ") };
    case "TodoWrite": return { arg: (inp.todos || []).map((t) => `${t.status === "completed" ? "[x]" : t.status === "in_progress" ? "[~]" : "[ ]"} ${t.content}`).join("\n").slice(0, 2000) };
    default: return { arg: cut(JSON.stringify(inp), 300) };
  }
}

function resultText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  return "";
}

function permissionDetail(name, inp = {}) {
  switch (name) {
    case "Bash": return inp.command || "";
    case "Edit": return `${inp.file_path}\n\n- ${short(inp.old_string, 400)}\n+ ${short(inp.new_string, 400)}`;
    case "Write": return `${inp.file_path}\n\n${short(inp.content, 600)}`;
    case "WebFetch": return inp.url || "";
    case "ExitPlanMode": return inp.plan || "";
    default: return short(JSON.stringify(inp, null, 1), 800);
  }
}

// ---------- chats ----------

const chats = new Map(); // id -> chat (persisted)
const runtime = new Map(); // id -> { q, input, pending: Map, idleTimer }

for (const f of fs.readdirSync(CHATS)) {
  if (!f.endsWith(".json")) continue;
  const c = readJSON(path.join(CHATS, f), null);
  if (!c) continue;
  if (c.status !== "idle") {
    c.status = "idle";
    c.activity = "";
    c.log.push({ t: "system", ts: Date.now(), text: L("El panel se reinició. Escribe para continuar donde lo dejasteis.") });
  }
  c.pending = null;
  c.modelOffer = null;
  // A message still queued when the panel stopped went with the old session: it is no longer waiting.
  for (const e of c.log) if (e.queued) delete e.queued;
  c.awaitingAgents = false;
  // A quality check cut by the restart: whatever was still running is unchecked again.
  if (c.quality?.running) { c.quality.running = false; for (const i of c.quality.items || []) if (i.state === "running") i.state = "queued"; c.qualityDirty = true; }
  // Their process went with the old server: don't show them working forever.
  for (const a of Object.values(c.agents || {})) if (a.status === "running") { a.status = "stopped"; a.ended ||= Date.now(); }
  chats.set(c.id, c);
}

// A busy task changes many times a second and its file can be half a megabyte:
// write it at most every 2 s, and whatever is pending when the panel stops.
const saveTimers = new Map();
const writeChat = (chat) => writeJSON(path.join(CHATS, chat.id + ".json"), chat);
function save(chat) {
  if (saveTimers.has(chat.id)) return;
  saveTimers.set(chat.id, setTimeout(() => { saveTimers.delete(chat.id); writeChat(chat); }, 2000));
}
function flushSaves() {
  for (const [id, t] of saveTimers) { clearTimeout(t); const c = chats.get(id); if (c) writeChat(c); }
  saveTimers.clear();
}
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { flushSaves(); process.exit(0); });

// Restart from the page (kill + start). Under systemd (INVOCATION_ID is set) systemd does it; otherwise
// (start.sh, by hand) a detached copy starts once this one is gone.
const BOOT = Date.now();
// Stop from the page: close the app window (its own Chrome profile, see app.sh; the native windows close
// themselves when the page tells them) and stop the server.
// Under systemd, a stop (not a crash) so Restart=on-failure doesn't bring it back.
function stopSelf() {
  flushSaves();
  execFile("pkill", ["-o", "-f", "--", `--user-data-dir=${path.join(DATA, "chrome")}`], () => {});
  setTimeout(() => {
    if (process.env.INVOCATION_ID) {
      spawn("systemctl", ["--user", "--no-block", "stop", process.env.CLAUDE_PANEL_UNIT || "claude-panel.service"], { detached: true, stdio: "ignore" }).unref();
      setTimeout(() => process.exit(0), 5000);
    } else process.exit(0);
  }, 500);
}
function restartSelf() {
  flushSaves();
  if (process.env.INVOCATION_ID) {
    spawn("systemctl", ["--user", "--no-block", "restart", process.env.CLAUDE_PANEL_UNIT || "claude-panel.service"], { detached: true, stdio: "ignore" }).unref();
    setTimeout(() => process.exit(0), 5000); // in case systemd doesn't stop us
    return;
  }
  // The script is fixed; node's path and arguments go in as $0 "$@" so the shell never parses them.
  spawn("/bin/sh", ["-c", 'sleep 1; exec "$0" "$@"', process.execPath, ...process.argv.slice(1)], { cwd: process.cwd(), env: process.env, detached: true, stdio: "inherit" }).unref();
  process.exit(0);
}

// ---------- self-update ----------
// When the app opens, the page asks: if this checkout is on main, clean and behind origin/main, it pulls
// (fast-forward only), reinstalls dependencies if the lockfile changed, and restarts the server.
// Anything else (another branch, local edits or commits, offline) is left alone.
const REPO = path.resolve(HERE, "..");
const UPDATE_BRANCH = process.env.CLAUDE_PANEL_UPDATE_BRANCH || "main";
const update = { busy: false, pending: null };
// The page this server started with: while a downloaded update waits for a restart, the page must match the running code.
const BOOT_HTML = fs.readFileSync(path.join(HERE, "index.html"));
const busyChats = () => [...chats.values()].filter((x) => !x.archived && runtime.has(x.id) && x.status !== "idle");
// Checks, downloads and restarts. With tasks working, it downloads now and restarts by itself once they are all done.
async function runUpdate() {
  const c = await withVersions(await updateCheck());
  if (c.status !== "available") return c;
  if (update.pending?.to === c.to) return { ...c, status: "pending", busy: busyChats().length };
  await updateApply(c);
  if (busyChats().length) {
    update.pending = c;
    console.log(`Descargado ${c.fromVersion} → ${c.toVersion}: se reinicia cuando terminen las tareas`);
    return { ...c, status: "pending", busy: busyChats().length };
  }
  console.log(`Actualizado ${c.fromVersion} → ${c.toVersion} (${c.commits} commits), reiniciando`);
  setTimeout(restartSelf, 300);
  return { ...c, status: "updated", started: BOOT };
}
// The downloaded version starts as soon as nothing is working.
setInterval(() => { if (update.pending && !update.restarting && !busyChats().length) { update.restarting = true; console.log("Tareas terminadas: reiniciando con la versión nueva"); restartSelf(); } }, 5000).unref();
// The commit this server started from: if the folder moved since (a pull by hand), a restart alone brings the new code.
let bootHead = null;
// The version shown in Preferences: the release tag (vX.Y.Z) of the commit this server runs. Every push to main
// publishes one (.github/workflows/release.yml). A commit after the last tag (by hand, or its release not fetched
// yet) shows as that tag plus how many commits ahead. Read again after each update check, which brings the tags.
let version = null;
async function loadVersion() {
  const r = await git(REPO, "log", "-1", "--format=%H%x00%cI", bootHead || "HEAD");
  if (!r.ok) return;
  const [commit, date] = r.out.split("\0");
  if (!bootHead) bootHead = commit;
  const [d, origin] = await Promise.all([
    git(REPO, "describe", "--tags", "--long", "--match", "v[0-9]*.[0-9]*.[0-9]*", commit),
    git(REPO, "remote", "get-url", "origin"),
  ]);
  const m = d.ok && d.out.match(/^(v\d+\.\d+\.\d+)-(\d+)-g[0-9a-f]+$/);
  const gh = origin.ok && origin.out.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/)?.[1];
  version = { tag: m ? m[1] : null, ahead: m ? Number(m[2]) : 0, commit, date, url: gh ? `https://github.com/${gh}` : null };
}
loadVersion();
// A commit's version name: its tag, or the last tag + commits after it ("v0.3.0+2") when its release isn't out yet.
async function versionOf(commit) {
  const d = await git(REPO, "describe", "--tags", "--long", "--match", "v[0-9]*.[0-9]*.[0-9]*", commit);
  const m = d.ok && d.out.match(/^(v\d+\.\d+\.\d+)-(\d+)-g[0-9a-f]+$/);
  return m ? (m[2] === "0" ? m[1] : `${m[1]}+${m[2]}`) : commit.slice(0, 7);
}
// The jump an update makes, for the page and the log: from the running version to the new one.
async function withVersions(c) {
  if (c.status === "available") [c.fromVersion, c.toVersion] = await Promise.all([versionOf(bootHead || c.from), versionOf(c.to)]);
  return c;
}
// A task working right now inside the panel's own folder (not in a copy of it): switching its branch under it would break its work.
const busyInRepo = () => [...chats.values()].some((x) => !x.archived && runtime.has(x.id) && x.status !== "idle" && !x.worktree && x.cwd && (path.resolve(x.cwd) === REPO || path.resolve(x.cwd).startsWith(REPO + path.sep)));
async function updateCheck() {
  if (process.env.CLAUDE_PANEL_NO_UPDATE) return { status: "off" };
  const br = await git(REPO, "rev-parse", "--abbrev-ref", "HEAD");
  if (!br.ok) return { status: "skipped", reason: "no git" };
  // Another branch or changes not committed: it goes back to main first (the changes kept with git stash),
  // unless a task is working in this folder right now.
  const dirty = await git(REPO, "status", "--porcelain", "--untracked-files=no");
  if (!dirty.ok) return { status: "skipped", reason: short(dirty.out, 200) };
  const prep = { from: br.out !== UPDATE_BRANCH ? br.out : null, stash: !!dirty.out };
  const needsPrep = !!(prep.from || prep.stash);
  if (needsPrep && busyInRepo()) return { status: "skipped", reason: prep.from ? L("la carpeta del panel está en la rama {b} y una tarea trabaja en ella", { b: prep.from }) : L("hay cambios sin guardar en la carpeta del panel y una tarea trabaja en ella") };
  try { await gitLong(REPO, "fetch", "--quiet", "origin", UPDATE_BRANCH); }
  catch (e) { return { status: "offline", reason: short(e.message, 200) }; }
  // The release tags, for the version in Preferences; best effort (a local tag clashing with origin's must not block updates).
  await git(REPO, "fetch", "--quiet", "--tags", "origin");
  await loadVersion();
  const remote = await git(REPO, "rev-parse", "FETCH_HEAD");
  // Where main is locally (it may not exist yet: then it starts at origin's).
  const local = await git(REPO, "rev-parse", "--verify", "--quiet", `refs/heads/${UPDATE_BRANCH}`);
  const head = local.ok ? local : remote;
  if (!head.ok || !remote.ok) return { status: "current" };
  if (head.out !== remote.out && !(await git(REPO, "merge-base", "--is-ancestor", head.out, remote.out)).ok) return { status: "skipped", reason: L("hay commits locales en {m} que no están en origin", { m: UPDATE_BRANCH }) };
  if (needsPrep) return { status: "available", from: head.out, to: remote.out, commits: Number((await git(REPO, "rev-list", "--count", `${head.out}..${remote.out}`)).out) || 0, prep };
  if (head.out === remote.out) return bootHead && bootHead !== head.out ? { status: "available", from: bootHead, to: head.out, commits: 0, restartOnly: true } : { status: "current" };
  const n = await git(REPO, "rev-list", "--count", `HEAD..${remote.out}`);
  return { status: "available", from: head.out, to: remote.out, commits: Number(n.out) || 0 };
}
// Back to main: changes not committed go to git stash (git stash list / git stash pop to get them back).
async function updatePrep(prep) {
  let stashed = false;
  if (prep.stash) {
    const msg = `claude-panel: antes de actualizar (${prep.from || UPDATE_BRANCH}, ${new Date().toISOString().slice(0, 16)})`;
    await gitLong(REPO, "stash", "push", "--quiet", "-m", msg);
    stashed = true;
    console.log(`Cambios sin guardar de la carpeta del panel guardados con git stash: «${msg}»`);
  }
  if (prep.from) {
    try { await gitLong(REPO, "switch", "--quiet", UPDATE_BRANCH); }
    catch (e) {
      if (stashed) await git(REPO, "stash", "pop", "--quiet");
      throw new Error(L("No se pudo pasar a {m}: ", { m: UPDATE_BRANCH }) + short(e.message, 300));
    }
    console.log(`Carpeta del panel: ${prep.from} → ${UPDATE_BRANCH}`);
  }
}
const pnpmRun = (args) => new Promise((resolve, reject) => {
  const PATH = [process.env.PATH, path.join(os.homedir(), ".local/bin"), path.join(os.homedir(), ".local/share/pnpm"), "/usr/local/bin", "/opt/homebrew/bin"].filter(Boolean).join(path.delimiter);
  execFile("pnpm", args, { cwd: HERE, timeout: 180_000, maxBuffer: 8 << 20, env: { ...process.env, PATH, CI: "1" } }, (err, _o, stderr) => {
    if (err) { err.message = String(stderr || err.message).trim(); reject(err); } else resolve();
  });
});
async function updateApply(c) {
  if (c.prep) await updatePrep(c.prep);
  const now = await git(REPO, "rev-parse", "HEAD");
  if (!c.restartOnly && now.out !== c.to) await gitLong(REPO, "merge", "--ff-only", "--quiet", c.to);
  const changed = (await git(REPO, "diff", "--name-only", bootHead || c.from, c.to)).out.split("\n");
  if (changed.some((f) => f === "panel/package.json" || f === "panel/pnpm-lock.yaml")) {
    try { await pnpmRun(["install", "--frozen-lockfile", "--silent"]); }
    catch (e) {
      // New code with the old dependencies could fail to start: go back to where we were.
      if (!c.restartOnly) await git(REPO, "reset", "--keep", c.from);
      throw new Error(L("No se pudieron instalar las dependencias: ") + short(e.message, 300));
    }
  }
}

// ---------- files of archived tasks: their copies (worktrees) and uploads ----------
// Archiving a task deletes its copy and the files attached in it; the server also does it once at start for the
// ones archived before. Only copies the panel made (chat.worktree) that still exist and that no open task uses
// (forks share a folder). `closing`: the task being archived now, whose session may still be shutting down.
function archivedWorktrees(closing) {
  const open = [...chats.values()].filter((c) => !c.archived || (c.id !== closing && runtime.has(c.id))).flatMap((c) => [c.cwd, c.worktree?.path]).filter(Boolean);
  const used = (wt) => open.some((d) => d === wt || d.startsWith(wt + path.sep));
  const out = new Map();
  for (const c of chats.values()) {
    const wt = c.archived && c.worktree?.path;
    if (!wt || used(wt) || !fs.existsSync(wt)) continue;
    if (!out.has(wt)) out.set(wt, { path: wt, branch: c.worktree.branch, project: c.project, chats: [] });
    out.get(wt).chats.push(c);
  }
  return [...out.values()];
}
// git refuses to remove a copy with changes not committed (or untracked files): those stay. Branches stay too,
// so no commit is lost; reopening the task makes its copy again from its branch.
// Runs fn after the previous fn queued for the same repo has finished (git locks don't wait, they fail).
const repoQueues = new Map();
function inRepoQueue(key, fn) {
  const run = (repoQueues.get(key) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  repoQueues.set(key, tail);
  tail.then(() => { if (repoQueues.get(key) === tail) repoQueues.delete(key); });
  return run;
}
// Removes one copy the panel made (<repo>/.claude/worktrees/<name>) and returns its repo; throws why it stays.
// A copy whose checkout was cut halfway (git already forgot it: its .git points nowhere) can hold no commit,
// so its folder just goes.
async function removeCopy(dir) {
  const repo = path.dirname(path.dirname(path.dirname(dir)));
  let link = "";
  try { link = fs.readFileSync(path.join(dir, ".git"), "utf8").match(/^gitdir:\s*(.+)$/m)?.[1].trim() || ""; } catch {}
  if (link && !fs.existsSync(path.resolve(dir, link))) {
    fs.rmSync(dir, { recursive: true, force: true });
    await git(repo, "worktree", "prune");
    return repo;
  }
  const common = await git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (!common.ok || path.dirname(common.out) === dir) throw new Error(L("no es una copia de git"));
  const dirty = await git(dir, "status", "--porcelain");
  if (!dirty.ok || dirty.out) throw new Error(dirty.ok ? L("tiene cambios sin guardar") : short(dirty.out, 160));
  // Detached HEAD: its commits may be in no branch, and removing the copy would lose them.
  const head = await git(dir, "symbolic-ref", "-q", "HEAD");
  const inBranch = head.ok || await git(dir, "branch", "-a", "--contains", "HEAD").then((r) => r.ok && !!r.out);
  if (!inBranch) throw new Error(L("tiene commits que no están en ninguna rama"));
  await gitLong(path.dirname(common.out), "worktree", "remove", dir);
  return path.dirname(common.out);
}
async function purgeWorktrees({ only, closing } = {}) {
  const removed = [], kept = [];
  for (const w of archivedWorktrees(closing)) {
    if (only && w.path !== only) continue;
    const info = { path: w.path, branch: w.branch, project: w.project };
    let repo;
    try { repo = await removeCopy(w.path); }
    catch (e) { kept.push({ ...info, reason: short(e.message, 160) }); continue; }
    for (const c of w.chats) { c.worktree = { ...c.worktree, repo, removed: true }; save(c); }
    removed.push(info);
  }
  if (removed.length) invalidateGit();
  return { removed, kept };
}
// Where a new task's copy for this branch goes.
const copyDir = (repoPath, branch) => path.join(repoPath, ".claude", "worktrees", branch.replace(/[^A-Za-z0-9._-]+/g, "-"));
// Open tasks working in (or inside) a folder.
const openIn = (dir) => [...chats.values()].some((c) => !c.archived && [c.cwd, c.worktree?.path].some((d) => d && (d === dir || d.startsWith(dir + path.sep))));
// Upload folders (one per attached file) that no open task mentions. One no task mentions at all (attached but
// never sent) waits a day, in case it is about to be sent.
function purgeUploads() {
  const dirsOf = (list) => new Set(list.flatMap((c) => c.log || []).flatMap((e) => e.files || []).map((f) => path.dirname(String(f.path || ""))));
  const open = dirsOf([...chats.values()].filter((c) => !c.archived)), any = dirsOf([...chats.values()]);
  purgeEvidence(); // first: it must run even when there is no uploads folder yet
  purgeEstado();
  let n = 0;
  let names = [];
  try { names = fs.readdirSync(UPLOADS); } catch { return 0; }
  for (const name of names) {
    const dir = path.join(UPLOADS, name);
    if (open.has(dir)) continue;
    try {
      if (!any.has(dir) && Date.now() - fs.statSync(dir).mtimeMs < 86400000) continue;
      fs.rmSync(dir, { recursive: true, force: true }); n++;
    } catch {}
  }
  return n;
}
// Screenshots of archived (or gone) tasks.
function purgeEvidence() {
  let names = [];
  try { names = fs.readdirSync(EVIDENCE); } catch {}
  for (const id of names) {
    const c = chats.get(id);
    if (c && !c.archived) continue;
    try { fs.rmSync(path.join(EVIDENCE, id), { recursive: true, force: true }); } catch {}
  }
  // QA folders: kept while their task is open; one no task uses (gathered but never started) waits a day.
  const used = new Map([...chats.values()].filter((c) => c.qa).map((c) => [c.qa, c]));
  try { names = fs.readdirSync(QA_DIR); } catch { names = []; }
  for (const id of names) {
    const c = used.get(id), dir = path.join(QA_DIR, id);
    try {
      if (c ? !c.archived : Date.now() - fs.statSync(dir).mtimeMs < 86400000) continue;
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

// "Estado del proyecto" folders: kept while their task is open; one no task uses (prepared but never started) waits a day.
function purgeEstado() {
  const used = new Map([...chats.values()].filter((c) => c.estado).map((c) => [c.estado, c]));
  let names = [];
  try { names = fs.readdirSync(ESTADO_DIR); } catch { return; }
  for (const id of names) {
    const c = used.get(id), dir = path.join(ESTADO_DIR, id);
    try {
      if (c ? !c.archived : Date.now() - fs.statSync(dir).mtimeMs < 86400000) continue;
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

function summary(c) {
  const { log, agents, draft, touched, work, repoWork, shellDir, ...rest } = c; // the draft can be long: only the open task (GET /api/chats/:id) carries it
  if (rest.quality?.blockedSig) rest.quality = { ...rest.quality, blockedSig: undefined };
  // The other repos it works in: the page only needs their names.
  if (repoWork) rest.repoWork = Object.keys(repoWork);
  return { ...rest, agents: agentsLite(agents), running: runtime.has(c.id), chromeOn: chromeOn(c), extIdle: extIdle(c), hasDraft: !!draft };
}

// ---------- subagents ----------
// One entry per Agent/Task call, keyed by its tool_use id: what it was asked, how it goes, and its last steps.
// The steps travel apart ("agentStep" events and GET /api/chats/:id) so every chat update stays small.
const MAX_AGENTS = 15, MAX_STEPS = 80;
function agentsLite(agents) {
  if (!agents) return undefined;
  return Object.fromEntries(Object.entries(agents).map(([k, a]) => { const { steps, ...r } = a; return [k, { ...r, nSteps: steps?.length || 0 }]; }));
}
function agentOf(chat, id) {
  const all = (chat.agents ||= {});
  if (!all[id]) {
    all[id] = { id, desc: "", type: "", status: "running", started: Date.now(), tools: 0, tokens: 0, steps: [] };
    const ids = Object.keys(all);
    for (const old of ids.slice(0, Math.max(0, ids.length - MAX_AGENTS))) delete all[old];
  }
  return all[id];
}
function agentStep(chat, a, step) {
  step.ts = Date.now();
  a.steps.push(step);
  if (a.steps.length > MAX_STEPS) a.steps.splice(0, a.steps.length - MAX_STEPS);
  broadcast({ type: "agentStep", chatId: chat.id, agentId: a.id, step });
}
function agentEnd(a, status) {
  if (a.status !== "running") return;
  a.status = status; a.ended = Date.now();
}
const runningNow = (chat) => stillRunning(chat.agents, runtime.get(chat.id)?.live);
// When Claude ends its turn, the task stays "En segundo plano" while subagents or commands it left there are still running.
function settleChat(chat) {
  const now = runningNow(chat), { agents: n, procs: m } = now;
  chat.status = settledStatus(now, chat.pending);
  chat.activity = n ? (n === 1 ? L("Esperando a 1 subagente") : L("Esperando a {n} subagentes", { n }))
    : m ? (m === 1 ? L("Esperando a 1 proceso en segundo plano") : L("Esperando a {n} procesos en segundo plano", { n: m })) : "";
  if (n || m) chat.activityIcon = n ? "agent" : "terminal";
  // Nothing is left: a subagent whose end never came is not shown working forever.
  else for (const a of Object.values(chat.agents || {})) agentEnd(a, "stopped");
  chat.awaitingAgents = !!(n || m);
}
// The last background task is done: Claude usually picks up its result in a new turn (which ends with its own
// "result"); if it doesn't within a few seconds, the task is ready.
function settleSoon(chat, rt) {
  chat.activity = L("Pensando"); chat.activityIcon = "sync";
  clearTimeout(rt.settleTimer);
  rt.settleTimer = setTimeout(() => { if (!chat.awaitingAgents) return; settleChat(chat); touch(chat); armIdle(chat); }, 8000);
}

// Server-sent events
const clients = new Set();
function broadcast(event) {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(data);
}

function touch(chat, entry) {
  chat.updated = Date.now();
  if (entry) {
    entry.ts = Date.now();
    chat.log.push(entry);
    if (chat.log.length > MAX_LOG) chat.log.splice(0, chat.log.length - MAX_LOG);
  }
  save(chat);
  broadcast({ type: "chat", chat: summary(chat), entry: entry || null });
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

function armIdle(chat) {
  if (chat.status === "idle") { handOver(chat, { move: true }); planQa(chat); }
  const rt = runtime.get(chat.id);
  if (!rt) return;
  clearTimeout(rt.idleTimer);
  if (retireStale(chat)) return;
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
  rt.retired = [];
  rt.input.close();
  return true;
}

function startRuntime(chat) {
  const input = makeInput();
  account.check();
  const rt = { account: account.key(), skills: teamSkillsSig(chat.project), input, pending: new Map(), idleTimer: null, q: null, tools: new Map(), live: null, prCalls: new Map() };
  runtime.set(chat.id, rt);

  const canUseTool = (toolName, toolInput, { signal, suggestions }) =>
    new Promise((resolve) => {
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
      touch(chat, isQuestion ? { t: "tool", icon: "question", text: L("Te ha hecho una pregunta") } : { t: "tool", icon: "lock", text: L("Pide permiso: {x}", { x: describeTool(toolName, toolInput).text }) });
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
  const brief = [repoBriefing(chat), qualityBriefing(chat), langBriefing(chat), deliveryBriefing(chat.delivery), guideOn(chat.project) && guideBriefing(), shared].filter(Boolean).join("\n\n");
  const q = query({
    prompt: input.iter(),
    options: {
      cwd: chat.cwd,
      resume: chat.sdkSessionId || undefined,
      canUseTool,
      settingSources: ["user", "project", "local"],
      systemPrompt: { type: "preset", preset: "claude_code", ...(brief && { append: brief }) },
      // Quality standards: when Claude ends a turn that changed files, the panel checks them and may send it back to work.
      hooks: { Stop: [{ timeout: 3600, hooks: [(input, _id, { signal }) => qualityStop(chat, input, signal)] }] },
      pathToClaudeCodeExecutable: CLAUDE,
      permissionMode: MODES.has(chat.mode) ? chat.mode : undefined,
      // Subagents: their text too (not only their tool calls), and a one-line summary of what each is doing every ~30 s.
      forwardSubagentText: true,
      // Backups of the files Claude changes, so a message's changes can be undone (rewindFiles).
      enableFileCheckpointing: true,
      // Pasted files live in the panel's own folder: Claude may read them without asking.
      // The project's shared context too: Claude reads those files instead of asking Confluence or Jira.
      // A QA task's material (issue, comments, PRs), where Claude also leaves its evidence.
      additionalDirectories: [UPLOADS, EVIDENCE, ...(shared ? [projectContext.folder(chat.project)] : []), ...(chat.qaDir && fs.existsSync(chat.qaDir) ? [chat.qaDir] : []), ...(chat.estadoDir && fs.existsSync(chat.estadoDir) ? [chat.estadoDir] : [])],
      // After each turn, a guess of what you'll ask next (rides on the prompt cache, so nearly free).
      promptSuggestions: true,
      // Claude Code stops them near the plan's limit (from 75 % of the week) unless this is set (Preferences → Modelo).
      ...(panelConfig.suggestNearLimit === true && { env: { ...process.env, CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: "true" } }),
      agentProgressSummaries: true,
      model: chat.modelPref || undefined,
      // Task settings (… → Ajustes de la tarea): spend cap and backup model only take effect when a session starts.
      fallbackModel: chat.fallbackModel || undefined,
      maxBudgetUsd: chat.budgetUsd > 0 ? chat.budgetUsd : undefined,
      settings: typeof chat.fast === "boolean" || chat.outputStyle ? { ...(typeof chat.fast === "boolean" && { fastMode: chat.fast }), ...(chat.outputStyle && { outputStyle: chat.outputStyle }) } : undefined,
      effort: EFFORTS.has(chat.effort) ? chat.effort : undefined,
      // --replay-user-messages: Claude Code says when it reads each message, also halfway through a turn (see queue.mjs).
      // Claude in Chrome: SDK sessions only get it with the CLI's --chrome flag.
      extraArgs: { "replay-user-messages": null, ...(chromeOn(chat) && { chrome: null }) },
      // Skills switched off for this project in the panel (panel chats only; the terminal has no per-project switch).
      skills: toolPrefs[chat.project]?.skillsOff?.length && toolPrefs[chat.project].skillsOn ? [...toolPrefs[chat.project].skillsOn, ...teamSkillNames(chat.project), ...(guideOn(chat.project) ? [GUIDE_SKILL] : [])] : undefined,
      // The panel's own guide, and the team's skills (Preferences → Equipo), for everyone and for this person's role.
      plugins: sessionPlugins(chat.project),
    },
  });
  rt.q = q;
  applyMcpOff(chat, q);

  (async () => {
    try {
      for await (const msg of q) handleMessage(chat, msg);
    } catch (e) {
      touch(chat, { t: "error", text: L("Error de Claude: ") + short(e.message, 500) });
    } finally {
      clearTimeout(rt.idleTimer);
      for (const p of rt.pending.values()) p.resolve({ behavior: "deny", message: "Sesión cerrada" });
      runtime.delete(chat.id);
      for (const a of Object.values(chat.agents || {})) agentEnd(a, "stopped");
      clearTimeout(rt.settleTimer);
      const waiting = rt.retired || [];
      chat.awaitingAgents = false;
      chat.status = waiting.length ? "working" : "idle";
      chat.activity = waiting.length ? L("Pensando") : "";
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
          chat.activity = L("Ayudante · ") + d.text;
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
        chat.activity = L("Escribiendo");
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
      if (chat.log.some((e) => e.queued)) { chat.awaitingAgents = false; chat.status = "working"; chat.activity = L("Pensando"); chat.activityIcon = "sync"; }
      touch(chat);
    } else if (msg.is_error || msg.subtype !== "success") {
      touch(chat, { t: "error", text: L("La tarea se cortó: ") + (msg.subtype || "error") });
    } else {
      touch(chat, { t: "done", text: L("Terminado en {n} s", { n: Math.round((msg.duration_ms || 0) / 1000) }), turnTokens: (msg.usage?.input_tokens || 0) + (msg.usage?.output_tokens || 0) + (msg.usage?.cache_read_input_tokens || 0) + (msg.usage?.cache_creation_input_tokens || 0) });
    }
    armIdle(chat);
    if (!msg.is_error && msg.subtype === "success") retitle(chat);
  }
}

// Whether Claude Code still has a conversation, in any folder. If its history can't be read, it counts as kept.
function sessionKept(id) {
  const root = path.join(os.homedir(), ".claude/projects");
  try { return fs.readdirSync(root).some((d) => fs.existsSync(path.join(root, d, path.basename(id) + ".jsonl"))); } catch { return true; }
}

// ---------- what a task hands over: its PRs and its ticket (delivery.mjs) ----------
// chat.delivery = { prs: [{ url, repo, number, title, state }], ticket: { key, plan, from, status, moved, note, error, acted }, t }.
// The PRs are read from Claude's own `gh pr create` calls. When the turn ends, the panel (not Claude) moves the ticket,
// as far as the team's workflow lets it.
const ticketTask = (chat) => !!chat.jiraKey && !chat.qa && !chat.triage;
function notePrCall(chat, b) {
  const n = createsPr(b.name, b.input);
  if (n) runtime.get(chat.id)?.prCalls.set(b.id, n);
}
function notePrResults(chat, content) {
  const calls = runtime.get(chat.id)?.prCalls;
  for (const b of content) {
    const n = b.type === "tool_result" && calls?.get(b.tool_use_id);
    if (!n) continue;
    calls.delete(b.tool_use_id);
    if (addPrs((chat.delivery ||= {}), prsIn(resultText(b.content), n))) touch(chat);
  }
}
// What will happen at the end, known from the start: the page shows it above the message box.
async function planTicket(chat) {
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
const qaTask = (chat) => !!chat.jiraKey && !!chat.qa && !chat.qaKind;
async function planQa(chat) {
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
async function qaResult(chat, result) {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("Jira no está configurado"));
  const t = chat.delivery?.ticket, to = t?.plan?.qa?.[result]?.to;
  if (!to) throw new Error(L("El documento del equipo no dice a qué estado pasa"));
  const r = await jiraApi.tested(cfg, chat.jiraKey, to);
  jiraCache.clear();
  Object.assign(t, { status: r.status, note: r.note, ...(r.moved && { from: r.from, moved: r.status, result }) });
  touch(chat, r.moved ? { t: "system", icon: "issue", text: L(result === "ok" ? "{k}: {a} → {b}, QA OK" : "{k}: {a} → {b}, QA con errores", { k: chat.jiraKey, a: r.from, b: r.status }) } : undefined);
  return { status: r.status, moved: r.moved, note: r.note };
}
const delivering = new Set();
async function handOver(chat, { move = false } = {}) {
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
        if (move && todo.length) {
          const r = await jiraApi.reviewed(cfg, chat.jiraKey);
          Object.assign(t, { plan: r.plan, status: r.status, note: r.note, error: "", acted: [...(t.acted || []), ...todo.map((p) => p.url)] });
          if (r.moved) { t.from = r.from; t.moved = r.status; moved = L("{k}: {a} → {b}, al abrir el PR", { k: chat.jiraKey, a: r.from, b: r.status }); }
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

// ---------- tools per project: MCP servers, plugins, skills ----------
// Everything is on globally; a project only stores what it switches off.
// - MCP: saved by Claude Code itself (toggleMcpServer = what /mcp does) per folder in ~/.claude.json,
//   so `claude` in a terminal there loads the same. A switched-off server never starts.
// - Plugins: enabledPlugins in each folder's .claude/settings.local.json (never committed).
// - Skills: panel chats only, through the SDK `skills` allow-list.
// A workspace applies it to its root and to every repo inside.
const TOOLS_FILE = path.join(DATA, "tools.json");
const toolPrefs = readJSON(TOOLS_FILE, {}); // project -> { mcpOff: [], skillsOff: [], skillsOn: [] }
const catalogCache = new Map(); // project path -> { t, data }

// Worktrees are left out: Claude Code reads their main repo's switches.
const projectPaths = (proj) => (proj.workspace ? [proj.path, ...proj.repos.filter((r) => !r.worktreeOf).map((r) => r.path)] : [proj.path]);

// An idle Claude Code in a folder, just to ask it things; no model call is made.
async function withProbe(cwd, fn) {
  const ac = new AbortController();
  let wake;
  const never = { async *[Symbol.asyncIterator]() { await new Promise((r) => (wake = r)); } };
  const q = query({ prompt: never, options: { cwd, settingSources: ["user", "project", "local"], plugins: sessionPlugins(locate(cwd).project), pathToClaudeCodeExecutable: CLAUDE, abortController: ac, persistSession: false } });
  try {
    await q.initializationResult();
    return await fn(q);
  } finally {
    wake?.();
    ac.abort();
  }
}

// A few at a time: each probe is a whole Claude Code process.
async function eachLimited(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e })); }
  }));
  return out;
}

const pluginState = (dir, name) => {
  const local = readJSON(path.join(dir, ".claude", "settings.local.json"), {}).enabledPlugins || {};
  const shared = readJSON(path.join(dir, ".claude", "settings.json"), {}).enabledPlugins || {};
  return name in local ? !!local[name] : name in shared ? !!shared[name] : undefined;
};

// Server name as it appears in tool names (mcp__<key>__tool), the way Claude Code normalizes it.
const mcpKey = (name) => name.replace(/[^a-zA-Z0-9_-]/g, "_");

async function toolCatalog(projectName, fresh) {
  const proj = projects().find((p) => p.name === projectName);
  if (!proj) throw new Error(L("Proyecto desconocido"));
  let hit = catalogCache.get(proj.path);
  if (fresh || !hit || Date.now() - hit.t > 10 * 60_000) {
    const data = await withProbe(proj.path, async (q) => {
      // Remote servers are still connecting right after start; give them a moment so their tools count.
      let st = await q.mcpServerStatus();
      for (const end = Date.now() + 10_000; st.some((s) => s.status === "pending") && Date.now() < end; st = await q.mcpServerStatus()) await new Promise((r) => setTimeout(r, 500));
      const [cmds, ctx] = await Promise.all([q.supportedCommands(), q.getContextUsage({ detail: "summary" }).catch(() => null)]);
      // What each server puts in the context window: its tool schemas (deferred ones only once searched) and instructions.
      const cost = {};
      for (const t of ctx?.mcpTools || []) {
        const c = (cost[t.serverName] ||= { tokens: 0, deferred: 0 });
        c[t.isLoaded === false ? "deferred" : "tokens"] += t.tokens;
      }
      for (const i of ctx?.mcpInstructions || []) (cost[mcpKey(i.serverName)] ||= { tokens: 0, deferred: 0 }).tokens += i.tokens;
      // A skill only puts its name and description in the context until it is used.
      const skillTok = new Map((ctx?.skills?.skillFrontmatter || []).map((x) => [x.name, x.tokens]));
      return {
        mcp: st.map((s) => ({ name: s.name, status: s.status, source: s.source || s.scope || "", type: s.config?.type || "", tools: s.tools?.length || 0, ...cost[mcpKey(s.name)] })),
        skills: cmds.filter((c) => !c.builtin).map((c) => ({ name: c.name, description: short(c.description || "", 160), tokens: skillTok.get(c.name) })),
      };
    });
    hit = { t: Date.now(), data };
    catalogCache.set(proj.path, hit);
    // Skills installed since the last look stay on: the allow-list is everything minus what was switched off.
    const pref = toolPrefs[proj.name];
    if (pref?.skillsOff?.length) {
      pref.skillsOn = data.skills.map((x) => x.name).filter((n) => !pref.skillsOff.includes(n));
      writeJSON(TOOLS_FILE, toolPrefs);
    }
  }
  const pref = toolPrefs[proj.name] || {};
  const globalPlugins = readJSON(path.join(os.homedir(), ".claude", "settings.json"), {}).enabledPlugins || {};
  const cat = {
    project: proj.name, workspace: !!proj.workspace, folders: projectPaths(proj).length, checked: hit.t,
    mcp: hit.data.mcp.map((m) => ({ ...m, enabled: m.status !== "disabled" && !(pref.mcpOff || []).includes(m.name) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    plugins: Object.keys(globalPlugins).sort().map((name) => {
      const here = pluginState(proj.path, name);
      return { name, global: !!globalPlugins[name], enabled: here ?? !!globalPlugins[name] };
    }),
    skills: hit.data.skills.map((x) => ({ ...x, enabled: !(pref.skillsOff || []).includes(x.name) })).sort((a, b) => a.name.localeCompare(b.name)),
  };
  return cat;
}

// How many of this project's latest tasks in a row (archived too) have not used an MCP that is loaded in this one:
// shown in the task's details to suggest switching it off. Only MCPs worth ≥2k tokens; skills weigh far less.
function extIdle(c) {
  const out = {};
  const heavy = Object.entries(c.ext || {}).filter(([k, x]) => k.startsWith("mcp:") && !x.calls && (x.tokens || 0) >= 2000);
  if (!heavy.length) return out;
  const mine = [...chats.values()].filter((o) => o.project === c.project && o.ext).sort((a, b) => b.updated - a.updated);
  for (const [k] of heavy) {
    let n = 0;
    for (const o of mine) { if (o.ext[k]?.calls) break; n++; }
    if (n >= 3) out[k] = n;
  }
  return out;
}

async function setTool(projectName, kind, name, enabled) {
  const proj = projects().find((p) => p.name === projectName);
  if (!proj) throw new Error(L("Proyecto desconocido"));
  if (!name || name.length > 200) throw new Error(L("Nombre no válido"));
  const pref = (toolPrefs[proj.name] ||= {});
  const flip = (list) => (enabled ? (list || []).filter((n) => n !== name) : [...new Set([...(list || []), name])]);
  let failed = [];
  if (kind === "mcp") {
    // From a task's details the name comes as it appears in tool names (mcp__<key>__…): resolve the real one.
    const known = (await toolCatalog(proj.name)).mcp.map((m) => m.name);
    if (!known.includes(name)) name = known.find((n) => mcpKey(n) === name) || name;
    pref.mcpOff = flip(pref.mcpOff);
    const res = await eachLimited(projectPaths(proj), 3, (dir) => withProbe(dir, (q) => q.toggleMcpServer(name, enabled)));
    // A server that only exists in some folders (e.g. one added to a single repo) fails elsewhere: that's fine.
    failed = res.filter((x) => !x.ok).length === res.length ? [short(res[0].e?.message || "error", 200)] : [];
    for (const c of chats.values()) if (c.project === proj.name) runtime.get(c.id)?.q.toggleMcpServer(name, enabled).catch(() => {});
  } else if (kind === "plugin") {
    // settings.local.json is per folder, worktrees included.
    for (const dir of proj.workspace ? [proj.path, ...proj.repos.map((r) => r.path)] : [proj.path]) {
      const file = path.join(dir, ".claude", "settings.local.json");
      const cur = readJSON(file, {});
      cur.enabledPlugins = { ...(cur.enabledPlugins || {}), [name]: !!enabled };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(cur, null, 2) + "\n");
    }
  } else if (kind === "skill") {
    const all = (await toolCatalog(proj.name)).skills.map((x) => x.name); // before the change: reading it again may rewrite skillsOn
    pref.skillsOff = flip(pref.skillsOff);
    pref.skillsOn = all.filter((n) => !pref.skillsOff.includes(n));
  } else throw new Error(L("Tipo no válido"));
  writeJSON(TOOLS_FILE, toolPrefs);
  if (kind !== "skill") catalogCache.delete(proj.path);
  if (failed.length) throw new Error(failed[0]);
}

// Chats in a folder Claude Code has no switches for yet (a git worktree copy) still follow the project.
function applyMcpOff(chat, q) {
  const off = toolPrefs[chat.project]?.mcpOff;
  if (!off?.length) return;
  q.initializationResult()
    .then(() => q.mcpServerStatus())
    .then((st) => { for (const s of st) if (off.includes(s.name) && s.status !== "disabled") q.toggleMcpServer(s.name, false).catch(() => {}); })
    .catch(() => {});
}

// ---------- MCP servers for the whole account (every folder, the terminal too) ----------
// "Off everywhere" = deniedMcpServers in ~/.claude/settings.json: Claude Code merges it from every source, so it blocks
// the server in every folder, claude.ai connectors included, and taking it out of the list undoes it.
// "Uninstall" = `claude mcp remove -s user`, only for servers you added yourself (user scope). claude.ai connectors
// are removed on claude.ai, and plugin ones with /plugin.
const USER_SETTINGS = path.join(os.homedir(), ".claude", "settings.json");
const mcpNorm = (s) => String(s).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, ""); // same as usage.mjs
const deniedMcp = () => (readJSON(USER_SETTINGS, {}).deniedMcpServers || []).map((d) => d.serverName).filter(Boolean);
let mcpAllCache = null;
async function mcpAll(fresh) {
  if (fresh || !mcpAllCache || Date.now() - mcpAllCache.t > 10 * 60_000) {
    const list = await withProbe(os.homedir(), async (q) => (await q.mcpServerStatus()).map((s) => ({ name: s.name, source: s.source || s.scope || "" })));
    mcpAllCache = { t: Date.now(), list };
  }
  const off = deniedMcp();
  // A denied server no longer shows up in Claude Code: keep it in the list so it can be turned back on.
  const list = mcpAllCache.list.filter((m) => !off.includes(m.name)).map((m) => ({ ...m, key: mcpNorm(m.name), off: false }));
  for (const name of off) list.push({ name, key: mcpNorm(name), source: name.startsWith("claude.ai ") ? "claudeai" : "", off: true });
  return list;
}
async function setMcpGlobal(key, action) {
  if (!key || key.length > 200) throw new Error(L("Nombre no válido"));
  const m = (await mcpAll()).find((x) => x.key === mcpNorm(key) || x.name === key);
  if (!m) throw new Error(L("No encuentro ese servidor MCP"));
  if (action === "off" || action === "on") {
    const cur = readJSON(USER_SETTINGS, {});
    const rest = (cur.deniedMcpServers || []).filter((d) => d.serverName !== m.name);
    cur.deniedMcpServers = action === "off" ? [...rest, { serverName: m.name }] : rest;
    if (!cur.deniedMcpServers.length) delete cur.deniedMcpServers;
    fs.mkdirSync(path.dirname(USER_SETTINGS), { recursive: true });
    fs.writeFileSync(USER_SETTINGS + ".tmp", JSON.stringify(cur, null, 2) + "\n");
    fs.renameSync(USER_SETTINGS + ".tmp", USER_SETTINGS);
    // Tasks already running stop using it now; new ones read the settings.
    if (action === "off") for (const r of runtime.values()) { try { r.q?.toggleMcpServer(m.name, false).catch(() => {}); } catch {} }
  } else if (action === "remove") {
    if (m.source !== "user") throw new Error(m.source === "claudeai" ? L("Los conectores de claude.ai se quitan en claude.ai → Ajustes → Conectores") : L("Este servidor no lo añadiste tú: apágalo en todo, o quita el plugin que lo trae con /plugin"));
    await new Promise((ok, ko) => execFile(CLAUDE || "claude", ["mcp", "remove", "-s", "user", "--", m.name], { timeout: 30_000, encoding: "utf8" },
      (err, _o, stderr) => (err ? ko(new Error(short(stderr || err.message, 300))) : ok())));
  } else throw new Error(L("Acción no válida"));
  mcpAllCache = null; catalogCache.clear();
  return { name: m.name };
}

// ---------- quality standards (see quality.mjs) ----------
// The person's own standards (every project) and the hashes of repo files whose commands they trusted.
const QUALITY_FILE = path.join(DATA, "quality.json");
const qualityPrefs = readJSON(QUALITY_FILE, {});
qualityPrefs.standards ||= [];
qualityPrefs.trusted ||= [];
const saveQualityPrefs = () => writeJSON(QUALITY_FILE, qualityPrefs);
const qualityRuns = new Map(); // chat id -> AbortController of the check running now
// How many commands run side by side. Test runners, linters and builds already use every core on their own
// (vitest starts one worker per core), so more than a couple at once only adds memory, not speed: five at once
// filled 30 GB and swap and the system killed the desktop. At most one per 8 cores (2 on 16),
// and one per 6 GB of memory still available (so checks already running in other tasks leave less room).
const commandLanes = (n) => {
  const cores = os.availableParallelism?.() || os.cpus().length;
  const byMemory = Math.floor(os.freemem() / (6 * 2 ** 30)); // freemem = MemAvailable on Linux
  return Math.max(1, Math.min(n, Math.ceil(cores / 8), byMemory));
};

// Files the task changed (its own edits and its subagents'), relative to the folder checked: what decides which standards
// apply. Edit and Write say so themselves; what a command changed, and in which copy of the repo, is asked to git when the
// turn ends (lookAtWork, changes.mjs).
const EDIT_TOOLS = /^(Edit|MultiEdit|Write|NotebookEdit)$/;
// The folder whose files are checked: the task's, or the copy (worktree) of its repo where it last worked.
const qualityDir = (chat) => (chat.workdir && fs.existsSync(chat.workdir) ? chat.workdir : chat.cwd);
const workText = new Map(); // chat id -> this turn's commands and edited paths, to know which copies it names
function noteTouched(chat, name, inp, sub = false) {
  const abs = EDIT_TOOLS.test(name) ? inp?.file_path || inp?.notebook_path : "", said = abs || (name === "Bash" ? inp?.command : "");
  if (typeof said !== "string" || !said) return;
  (chat.work ||= {}).pending = true;
  workText.set(chat.id, ((workText.get(chat.id) || "") + "\n" + said).slice(-200_000));
  if (!abs) return noteShell(chat, inp, sub);
  const dir = qualityDir(chat), full = path.resolve(chat.cwd, abs), rel = path.relative(dir, full).split(path.sep).join("/");
  // In a workspace: which repo it belongs to, also outside the task's own folder.
  const hit = workspaceRepo(chat, full), home = homeRepo(chat);
  if (hit) {
    noteRepo(chat, home, { ...hit, file: true });
    if (hit.name !== home) qualityChanged(chat, hit.name);
  }
  if (!rel || rel.startsWith("../") || path.isAbsolute(rel)) return;
  // Inside a copy that hangs from this folder (.claude/worktrees/x): git says it, as that copy's.
  for (let d = path.dirname(full); d !== dir && d.startsWith(dir); d = path.dirname(d)) { try { if (fs.statSync(path.join(d, ".git")).isFile()) return; } catch {} }
  addTouched(chat, [rel]);
}
function addTouched(chat, files) {
  qualityChanged(chat, homeRepo(chat));
  chat.touched = [...new Set([...(chat.touched || []), ...files])].slice(-500);
}
// Something changed in a repo since its standards were checked: only those are checked again.
function qualityChanged(chat, repo) {
  chat.qualityDirty = true;
  chat.qualityEdited = true; // changed something since it was last sent back
  const list = (chat.dirtyRepos ||= []);
  if (!list.includes(repo)) list.push(repo);
}
// The turn is ending: what did it change, and where? Since the message that started it, or the last time this looked.
async function lookAtWork(chat) {
  if (!chat.work?.pending) return;
  const text = workText.get(chat.id) || "", say = (t, v) => touch(chat, { t: "system", icon: "alert", text: L(t, v) });
  let found;
  const top = await repoRoot(chat.cwd), home = homeRepo(chat);
  try {
    const proj = projects().find((p) => p.name === chat.project);
    found = await workSince({
      repos: top ? [chat.cwd, ...Object.entries(chat.repoWork || {}).filter(([n, w]) => n !== home && fs.existsSync(w.dir)).map(([, w]) => w.dir)] : proj?.workspace ? proj.repos.filter((r) => !r.worktreeOf).map((r) => r.path) : [],
      since: chat.work.since || chat.asks.at(-1)?.ts || Date.now(), text, known: chat.work.copies || [],
      busy: [...chats.values()].filter((c) => c.id !== chat.id && !c.archived && c.status !== "idle").flatMap((c) => [c.cwd, c.workdir].filter(Boolean)),
    });
  } catch (e) { return say("Calidad: no pude ver con git qué ha cambiado ({e}). Solo cuento lo que Claude editó con sus herramientas.", { e: short(e.message, 200) }); }
  workText.delete(chat.id);
  chat.work.pending = false;
  // Each one as the folder to check and the files in it: a task may work in a folder of the repo, or above several repos.
  const places = new Map(), latest = new Map(); // repo -> the copy of it where the latest change is
  for (const [i, w] of found.entries()) {
    if (w.shared) { say("Calidad: hay cambios en {d}, pero otra tarea trabaja ahí ahora: no sé de quién son y no los compruebo.", { d: tilde(w.root) }); continue; }
    // In a workspace, each repo keeps its own list and is checked on its own. The latest one is where it works now.
    const hit = workspaceRepo(chat, w.root);
    if (hit && hit.name !== home) {
      const last = latest.get(hit.name);
      if (last) { say("Calidad: compruebo {d}, donde se trabajó lo último. También hay cambios en {o}, sin comprobar.", { d: tilde(last), o: tilde(w.root) }); continue; }
      latest.set(hit.name, w.root);
      for (const rel of w.files) noteRepo(chat, home, { name: hit.name, dir: hit.dir, rel, file: true }, i === 0);
      qualityChanged(chat, hit.name);
      if (!w.home) { chat.work.copies = [...new Set([w.root, ...(chat.work.copies || [])])].slice(0, 10); continue; }
      if (top) continue;
    }
    const under = top ? path.relative(top, real(chat.cwd)) : "", sub = path.join(w.root, under);
    const dir = w.home ? chat.cwd : fs.existsSync(sub) ? sub : w.root;
    const prefix = top && dir !== w.root && under ? under.split(path.sep).join("/") + "/" : "", into = !top && w.home ? path.relative(chat.cwd, w.repo) + "/" : "";
    const files = w.files.filter((f) => f.startsWith(prefix)).map((f) => into + f.slice(prefix.length));
    if (files.length) places.set(dir, [...(places.get(dir) || []), ...files]);
    if (!w.home) chat.work.copies = [...new Set([w.root, ...(chat.work.copies || [])])].slice(0, 10);
  }
  if (!places.size) return;
  const [[dir, files], ...others] = places;
  if (dir !== qualityDir(chat)) {
    chat.touched = [];
    if (dir === chat.cwd) delete chat.workdir; else chat.workdir = dir;
  }
  addTouched(chat, files);
  if (others.length) say("Calidad: compruebo {d}, donde se trabajó lo último. También hay cambios en {o}, sin comprobar.", { d: tilde(dir), o: others.map(([d]) => tilde(d)).join(", ") });
  if (dir !== chat.cwd && quality.readRepo(chat.cwd).exists && !quality.readRepo(dir).exists) say("Calidad: {d} no tiene los estándares del repo ({f}), así que no se comprueban ahí.", { d: tilde(dir), f: quality.REPO_FILE });
}

// ---------- the repos a task works in (see repos.mjs) ----------
const workspaceOf = (project) => projects().find((p) => p.name === project && p.workspace);
const workspaceRepo = (chat, abs) => { const ws = workspaceOf(chat.project); return ws ? repoOfPath(ws.repos, abs) : null; };
// The repo the task's own folder belongs to; "" at the root of a workspace and in a project that is a single repo.
const homeRepo = (chat) => chat.repo || locate(chat.cwd).repo;
// A command that commits, pushes or opens a PR in a repo: the task works there too, whoever edited the files.
function noteShell(chat, inp, sub) {
  if (!workspaceOf(chat.project)) return;
  const { dirs, cwd } = shellWork(inp?.command, chat.shellDir || chat.cwd);
  for (const d of dirs) { const hit = workspaceRepo(chat, d); if (hit) noteRepo(chat, homeRepo(chat), hit); }
  // The main conversation's shell stays where a cd left it (inside the task's folder); a subagent's does not.
  if (!sub) chat.shellDir = cwd === chat.cwd || !cwd.startsWith(chat.cwd + path.sep) ? undefined : cwd;
}
// The checkout of one repo for a task: its own folder, the copy it works in, or the workspace's.
function repoDir(chat, name) {
  if (!name || name === homeRepo(chat)) return qualityDir(chat);
  const w = chat.repoWork && Object.hasOwn(chat.repoWork, name) ? chat.repoWork[name] : null;
  if (w && fs.existsSync(w.dir)) return w.dir;
  return projectTarget(chat.project, name).target?.path || chat.cwd;
}
// Each folder with standards of its own: the task's, and every other repo it has changed. `at` tells apart
// the keys of standards with the same name in two repos.
function qualityScopes(chat) {
  const home = homeRepo(chat), ws = workspaceOf(chat.project);
  const touched = chat.touched || [];
  const root = ws && !home && chat.cwd === ws.path;
  // A task from before the panel told repos apart: its files say where it worked.
  if (root && !chat.repoWork) for (const f of touched) { const hit = repoOfPath(ws.repos, path.join(chat.cwd, f)); if (hit) noteRepo(chat, "", { ...hit, file: true }); }
  const inRepo = (f) => ws.repos.some((r) => f.startsWith(r.name + "/"));
  return [
    // At the root, your own standards are checked in each repo; here, only for files outside all of them.
    { repo: home, at: "", cwd: qualityDir(chat), touched, mine: root ? touched.filter((f) => !inRepo(f)) : touched },
    ...Object.entries(chat.repoWork || {}).filter(([name, w]) => name !== home && fs.existsSync(w.dir))
      .map(([name, w]) => ({ repo: name, at: "@" + name, cwd: w.dir, touched: w.touched, mine: w.touched })),
  ];
}
// One of them by name; a repo the task has not changed yet shows what it would be held to.
function qualityScope(chat, name = "") {
  const home = homeRepo(chat);
  if (!name || name === home) return qualityScopes(chat)[0];
  return qualityScopes(chat).find((s) => s.repo === name) || { repo: name, at: "@" + name, cwd: repoDir(chat, name), touched: [], mine: [] };
}

function qualityState(scope) {
  const { repo, all } = quality.standardsFor(scope.cwd, qualityPrefs.standards);
  const hasCommands = repo.standards.some((s) => s.kind !== "manual"); // commands, and screenshots (they start the app)
  const trusted = !hasCommands || qualityPrefs.trusted.includes(repo.hash);
  const applies = all.filter((s) => quality.matches(s, s.scope === "me" ? scope.mine : scope.touched))
    .map((s) => ({ ...s, key: s.key + scope.at, cwd: scope.cwd, trusted, ...(scope.repo && { repo: scope.repo }) }));
  return { repo, all, trusted, hasCommands, applies };
}
const qualityName = (x) => (x.repo ? `${x.repo}: ${x.name}` : x.name);

function qualityBriefing(chat) {
  try {
    const ws = workspaceOf(chat.project), home = homeRepo(chat);
    const others = (ws?.repos || []).filter((r) => r.name !== home && !r.worktreeOf).map((r) => ({ name: r.name, standards: quality.readRepo(r.path).standards })).filter((r) => r.standards.length);
    return quality.briefing(quality.standardsFor(qualityDir(chat), qualityPrefs.standards).all, others, !!home);
  } catch { return ""; }
}
// At the root of a workspace with a repo picked in the panel: what a request that names none is about.
function repoBriefing(chat) {
  const ws = workspaceOf(chat.project);
  if (!ws || homeRepo(chat) || !chat.activeRepo || !ws.repos.some((r) => r.name === chat.activeRepo)) return "";
  return `# Repos of this project\n\nThis folder holds several git repos: ${ws.repos.filter((r) => !r.worktreeOf).map((r) => r.name).join(", ")}. The person has "${chat.activeRepo}" selected in the panel: when a request doesn't say which repo it is about, take that one. Each repo has its own branch, pull requests and standards.`;
}

// Checks the standards that apply to what the task changed. Manual ones go back to "to confirm" when there are new changes.
// Returns the failed blocking commands, or null when there was nothing to check.
async function runQuality(chat, { force = false, signal } = {}) {
  if (!force && !chat.qualityDirty) return null;
  if (qualityRuns.has(chat.id)) return null;
  const applies = qualityScopes(chat).flatMap((s) => qualityState(s).applies);
  const prev = new Map((chat.quality?.items || []).map((i) => [i.key, i]));
  const off = new Set(chat.qualityOff || []);
  // Changed since the last check, repo by repo: the others keep their result.
  const dirty = chat.dirtyRepos && new Set(chat.dirtyRepos);
  const freshIn = (s) => !!chat.qualityDirty && (!dirty || dirty.has(s.repo || ""));
  const settled = (s) => !force && !freshIn(s) && !off.has(s.key) && /^(pass|fail|todo|setup)$/.test(prev.get(s.key)?.state || "");
  const clean = () => { chat.qualityDirty = false; chat.dirtyRepos = []; };
  if (!applies.length) {
    clean();
    if (chat.quality) { chat.quality.items = []; chat.quality.at = Date.now(); }
    return null;
  }
  const ac = new AbortController();
  signal?.addEventListener("abort", () => ac.abort());
  qualityRuns.set(chat.id, ac);
  const items = applies.map((s) => settled(s) ? prev.get(s.key) : ({
    key: s.key, ...(s.repo && { repo: s.repo }), scope: s.scope, name: s.name, kind: s.kind, run: s.kind === "screens" ? `${s.url}${s.pages.length === 1 ? s.pages[0] : ""}` : s.kind === "design" ? s.url : s.run, note: s.note, blocking: s.blocking !== false,
    ...((s.kind === "screens" || s.kind === "design") && prev.get(s.key)?.shots && { prev: { dir: prev.get(s.key).dir, shots: prev.get(s.key).shots } }),
    ...(s.kind === "design" && { maxDiff: s.maxDiff }),
    state: off.has(s.key) ? "skip"
      : s.kind === "manual" ? (!freshIn(s) && prev.get(s.key)?.state === "pass" ? "pass" : "todo")
      : s.scope === "repo" && !s.trusted ? "untrusted" : "queued",
    ...(s.kind === "manual" && !freshIn(s) && prev.get(s.key)?.by && { by: prev.get(s.key).by }),
  }));
  chat.quality = { ...(chat.quality || {}), items, at: Date.now(), running: true };
  const failed = [];
  const activity = chat.activity, icon = chat.activityIcon;
  // Everything runs at once, and the first blocking failure stops the rest: Claude is going back anyway, so it
  // hears about it as soon as possible instead of after the slowest check. "stop" also follows the person's stop (ac).
  const stop = new AbortController();
  ac.signal.addEventListener("abort", () => stop.abort());
  let firstFail = null;
  const running = new Set();
  const showActivity = () => {
    if (!running.size) return;
    chat.activity = L("Comprobando calidad: {x}", { x: [...running].join(", ") }); chat.activityIcon = "checklist";
  };
  const runOne = async (it) => {
    if (stop.signal.aborted) return;
    const std = applies.find((s) => s.key === it.key), name = qualityName(it);
    it.state = "running"; running.add(name); showActivity(); touch(chat);
    let res;
    try {
      if (std.kind === "screens" || std.kind === "design") {
        const dir = `${Date.now().toString(36)}-${std.id}`, out = path.join(EVIDENCE, chat.id, dir);
        res = std.kind === "screens" ? await quality.runScreens(std, std.cwd, out, stop.signal, L)
          : await quality.runDesign(std, std.cwd, out, stop.signal, { figmaToken: figmaConfig()?.token, review: designReview, L });
        res.dir = out;
        Object.assign(it, { dir, shots: res.shots.map(({ page, vp, scheme, file, ref, diff, pct, size, review, source, status, errors, overflow, failed }) =>
          std.kind === "screens" ? { page, vp, scheme, file: failed ? null : file, status, errors: errors.slice(0, 5), overflow, failed }
            : { page, vp, scheme, file, ref, diff, pct, size, review, source, status, errors: errors.slice(0, 5), failed }) });
      } else res = await quality.runCommand(std, std.cwd, stop.signal, L);
    } catch (e) { res = { ok: false, code: null, out: short(String(e?.message || e), 2000), ms: 0 }; }
    finally { running.delete(name); showActivity(); }
    // Cut short: by the person (it stays to check) or by another standard's blocking failure.
    if (stop.signal.aborted) { Object.assign(it, ac.signal.aborted ? { state: "queued" } : { state: "stopped", stoppedBy: firstFail }); touch(chat); return; }
    if (res.setup) { Object.assign(it, { state: "setup", out: res.out, figma: !!res.figma, ms: res.ms }); touch(chat); return; }
    Object.assign(it, { state: res.ok ? "pass" : "fail", out: res.out, code: res.code, ms: res.ms });
    if (!res.ok && it.blocking) { failed.push({ std, res }); firstFail ||= name; stop.abort(); }
    touch(chat);
  };
  // Blocking ones first, the quickest last time first. Screenshots and design comparisons go one after another
  // (they may start the same app on the same port); commands run side by side, as many as commandLanes allows.
  const todo = items.filter((it) => it.state === "queued")
    .sort((a, b) => (b.blocking - a.blocking) || ((prev.get(a.key)?.ms ?? 1e9) - (prev.get(b.key)?.ms ?? 1e9)));
  const browser = todo.filter((it) => it.kind === "screens" || it.kind === "design"), commands = todo.filter((it) => it.kind === "command");
  const lane = async (list) => { while (list.length && !stop.signal.aborted) await runOne(list.shift()); };
  try {
    await Promise.all([lane(browser), ...Array.from({ length: commandLanes(commands.length) }, () => lane(commands))]);
    // Never started because a blocking one had already failed.
    if (firstFail && !ac.signal.aborted) for (const it of todo) if (it.state === "queued") Object.assign(it, { state: "stopped", stoppedBy: firstFail });
  } finally {
    qualityRuns.delete(chat.id);
    chat.quality.running = false;
    if (chat.activity?.startsWith(L("Comprobando calidad: {x}", { x: "" }))) { chat.activity = activity; chat.activityIcon = icon; }
  }
  if (!ac.signal.aborted) clean();
  // Attached to its PR once: the comment follows each later check (same comment, new images).
  if (!ac.signal.aborted) for (const name of ["", ...Object.keys(chat.quality.prs || {})]) if (qualityPr(chat, name)?.commentId)
    qualityToPr(chat, name).catch((e) => touch(chat, { t: "error", text: L("No se pudo actualizar el informe en la PR: ") + short(e.message, 300) }));
  pruneEvidence(chat);
  return failed;
}

// Keep only the screenshots the task still shows: each standard's last check and the one before (to compare).
function pruneEvidence(chat) {
  const keep = new Set((chat.quality?.items || []).flatMap((i) => [i.dir, i.prev?.dir]).filter(Boolean));
  let names = [];
  try { names = fs.readdirSync(path.join(EVIDENCE, chat.id)); } catch { return; }
  for (const n of names) if (!keep.has(n)) { try { fs.rmSync(path.join(EVIDENCE, chat.id, n), { recursive: true, force: true }); } catch {} }
}

// ---------- the quality report on the task's PR ----------
// The images go to an orphan branch of the repo through GitHub's git data API (blobs, tree, commit, ref),
// so the task's folder and branch are never touched; the comment links them by commit, so they stay valid
// when the branch moves on. One comment per PR, edited after each later check.
const EVIDENCE_BRANCH = "claude-panel-evidence";
const PR_IMG_MAX = 8 << 20, PR_IMG_COUNT = 40;
function ghInput(args, input, { cwd = DEV, timeout = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile("gh", args, { cwd, timeout, maxBuffer: 8 << 20, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      if (err) return reject(new Error(short(stderr || err.message, 400).replace(/^gh: /, "")));
      resolve(stdout ? JSON.parse(stdout) : null);
    });
    child.stdin.end(JSON.stringify(input));
  });
}
const prAttaching = new Set();
// One report per repo, each on its own PR: the task's own repo in `quality.pr`, the others in `quality.prs`.
const qualityPr = (chat, name) => (!name || name === homeRepo(chat) ? chat.quality?.pr : chat.quality?.prs?.[name]);
function setQualityPr(chat, name, pr) {
  const own = !name || name === homeRepo(chat), box = own ? chat.quality : (chat.quality.prs ||= {}), key = own ? "pr" : name;
  if (pr) box[key] = pr; else delete box[key];
}
async function qualityToPr(chat, name = "") {
  const home = homeRepo(chat), cwd = repoDir(chat, name), lock = chat.id + "\n" + (name || home);
  const items = (chat.quality?.items || []).filter((i) => (i.repo ?? home) === (name || home));
  if (!items.length) throw new Error(L("Aún no hay resultados que adjuntar"));
  if (qualityRuns.has(chat.id)) throw new Error(L("Ya se está comprobando"));
  if (prAttaching.has(lock)) throw new Error(L("Ya se está adjuntando"));
  prAttaching.add(lock);
  try {
    let pr;
    try { pr = await ghJSON(["pr", "view", "--json", "number,url,state,headRefOid"], { cwd }); }
    catch (e) { throw new Error(/no pull requests? found/i.test(e.message) ? L("Esta rama aún no tiene PR: ábrela y vuelve a intentarlo") : e.message); }
    const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(pr?.url || "");
    if (!m) throw new Error(L("Esta rama aún no tiene PR: ábrela y vuelve a intentarlo"));
    const repo = m[1], number = Number(m[2]);
    const [head, status] = await Promise.all([git(cwd, "rev-parse", "HEAD"), git(cwd, "status", "--porcelain")]);
    // Upload this check's images (not the previous check's), each once.
    const seen = new Map();
    for (const [it, f] of quality.reportFiles(items)) {
      const abs = path.join(EVIDENCE, chat.id, it.dir, f);
      if (seen.size >= PR_IMG_COUNT || seen.has(abs)) continue;
      try { if (fs.statSync(abs).size <= PR_IMG_MAX) seen.set(abs, `pr-${number}/${it.dir}/${f}`); } catch {}
    }
    let commit = null;
    if (seen.size) {
      const tree = [];
      const list = [...seen];
      for (let i = 0; i < list.length; i += 4) {
        await Promise.all(list.slice(i, i + 4).map(async ([abs, p]) => {
          const b = await ghInput(["api", "-X", "POST", `repos/${repo}/git/blobs`, "--input", "-"], { content: fs.readFileSync(abs).toString("base64"), encoding: "base64" });
          tree.push({ path: p, mode: "100644", type: "blob", sha: b.sha });
        }));
      }
      const parent = await ghJSON(["api", `repos/${repo}/git/ref/heads/${EVIDENCE_BRANCH}`]).then((r) => r.object.sha).catch(() => null);
      const t = await ghInput(["api", "-X", "POST", `repos/${repo}/git/trees`, "--input", "-"], { tree });
      const c = await ghInput(["api", "-X", "POST", `repos/${repo}/git/commits`, "--input", "-"],
        { message: `Quality evidence for #${number}`, tree: t.sha, parents: parent ? [parent] : [] });
      if (parent) await ghInput(["api", "-X", "PATCH", `repos/${repo}/git/refs/heads/${EVIDENCE_BRANCH}`, "--input", "-"], { sha: c.sha, force: false });
      else await ghInput(["api", "-X", "POST", `repos/${repo}/git/refs`, "--input", "-"], { ref: `refs/heads/${EVIDENCE_BRANCH}`, sha: c.sha });
      commit = c.sha;
    }
    const body = quality.prReport(items, {
      img: (it, f) => { const p = seen.get(path.join(EVIDENCE, chat.id, it.dir, f)); return p && commit ? `https://github.com/${repo}/blob/${commit}/${p}?raw=true` : null; },
      sha: head.ok ? head.out.slice(0, 7) : "?", prSha: pr.headRefOid || "", dirty: status.ok && !!status.out,
      when: new Date().toLocaleString(pubLang(chat) === "en" ? "en-GB" : "es-ES", { dateStyle: "medium", timeStyle: "short" }), L: pubL(chat),
    });
    // The comment we wrote before: remembered, or found again by its marker among the person's own comments.
    const was = qualityPr(chat, name), prev = was?.number === number && was.repo === repo ? was.commentId : null;
    let id = prev;
    if (!id) {
      const me = await ghJSON(["api", "user", "--jq", "{login: .login}"]).catch(() => null);
      const found = await gh(["api", "--paginate", `repos/${repo}/issues/${number}/comments`, "--jq", `.[] | select(.user.login == "${String(me?.login || "").replace(/[^A-Za-z0-9-]/g, "")}" and (.body | startswith("${quality.PR_MARKER}"))) | .id`]).catch(() => "");
      id = Number(found.trim().split("\n").pop()) || null;
    }
    let cm = id ? await ghInput(["api", "-X", "PATCH", `repos/${repo}/issues/comments/${id}`, "--input", "-"], { body }).catch(() => null) : null;
    if (!cm) cm = await ghInput(["api", "-X", "POST", `repos/${repo}/issues/${number}/comments`, "--input", "-"], { body });
    const done = { repo, number, url: pr.url, commentId: cm.id, commentUrl: cm.html_url, at: Date.now(), sha: head.ok ? head.out.slice(0, 7) : "" };
    setQualityPr(chat, name, done);
    touch(chat);
    return done;
  } finally { prAttaching.delete(lock); }
}

// ---------- the repo's standards go to GitHub by themselves ----------
// Saving the repo's standards opens (or updates) one PR with just `.claude/quality.json`, from its own branch off the
// default branch, through GitHub's contents API: the task's folder, branch and index are never touched. While the file
// is untracked here it goes into .git/info/exclude, so the pull that brings the merged one overwrites it instead of
// stopping with "untracked files would be overwritten". Without a GitHub remote the file just stays on disk.
const QUALITY_BRANCH = "claude-panel/quality-standards";
const publishing = new Map(); // repo root -> { again }: saved again while uploading, so it uploads once more at the end
const published = new Map(); // repo root -> { state: "running"|"pr"|"same"|"local"|"error", url?, number?, error? }
const rootOf = new Map(); // task folder -> repo root, so the dialog can show how its last upload went
async function qualityRoot(cwd) {
  const r = await git(cwd, "rev-parse", "--show-toplevel", "--show-prefix");
  if (!r.ok) return null;
  const [root, prefix = ""] = r.out.split("\n");
  return { root, file: path.posix.join(prefix, quality.REPO_FILE.split(path.sep).join("/")) };
}
// Resolves once the upload has started (so the answer to the save already says "running"); the result comes as a chat event.
async function qualityPublish(chat, cwd = qualityDir(chat)) {
  const where = await qualityRoot(cwd);
  if (!where) return;
  rootOf.set(cwd, where.root);
  const cur = publishing.get(where.root);
  if (cur) { cur.again = true; return; }
  const job = { again: false };
  publishing.set(where.root, job);
  published.set(where.root, { state: "running" });
  (async () => {
    try {
      do { job.again = false; published.set(where.root, await publishOnce(chat, where, cwd)); } while (job.again);
    } catch (e) { published.set(where.root, { state: "error", error: short(e.message, 300) }); }
    finally { publishing.delete(where.root); }
    const p = published.get(where.root);
    // Saved from a folder with no task open: there is no conversation to write in, so the page just hears about it.
    const say = (entry) => (chat.pseudo ? broadcast({ type: "qualityPublished", id: chat.id, entry: entry || null }) : touch(chat, entry));
    if (p.state === "pr") say({ t: "system", icon: "check", text: L(p.created ? "Estándares del repo: PR abierta, #{n}" : "Estándares del repo: PR #{n} actualizada", { n: p.number }), url: p.url });
    else if (p.state === "error") say({ t: "error", text: L("No se pudieron subir los estándares a GitHub: ") + p.error });
    else say();
  })();
}
// Standards saved before this existed (or by hand) and never committed: opening the dialog uploads them too, once per run.
const caughtUp = new Set();
async function qualityCatchUp(chat, cwd = qualityDir(chat)) {
  if (caughtUp.has(cwd) || rootOf.has(cwd)) return;
  caughtUp.add(cwd);
  if (!quality.readRepo(cwd).exists) return;
  const where = await qualityRoot(cwd);
  if (where && !(await git(where.root, "ls-files", "--error-unmatch", "--", where.file)).ok) await qualityPublish(chat, cwd).catch(() => {});
}
async function publishOnce(chat, { root, file }, cwd) {
  const L = pubL(chat); // what goes to GitHub, in the project's publishing language
  const tracked = await git(root, "ls-files", "--error-unmatch", "--", file);
  if (!tracked.ok) {
    const ex = await git(root, "rev-parse", "--git-path", "info/exclude");
    if (ex.ok) {
      const f = path.resolve(root, ex.out), line = "/" + file;
      const have = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
      if (!have.split("\n").includes(line)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, (have && !have.endsWith("\n") ? "\n" : "") + line + "\n"); }
    }
  }
  let info;
  try { info = await ghJSON(["repo", "view", "--json", "nameWithOwner,defaultBranchRef"], { cwd: root }); } catch { return { state: "local" }; }
  const repo = info?.nameWithOwner, base = info?.defaultBranchRef?.name;
  if (!REPO_RE.test(repo || "") || !base) return { state: "local" };
  const content = fs.readFileSync(path.join(cwd, quality.REPO_FILE), "utf8");
  const url = `repos/${repo}/contents/${file.split("/").map(encodeURIComponent).join("/")}`;
  const open = (await ghJSON(["pr", "list", "--repo", repo, "--head", QUALITY_BRANCH, "--state", "open", "--json", "number,url"]))?.[0];
  if ((await ghFile(repo, file, base)) === content) {
    // Already the same as the default branch: a PR still open for an older version has nothing left to do.
    if (open) await gh(["pr", "close", String(open.number), "--repo", repo, "--delete-branch", "--comment", L("El archivo ya es igual en {b}.", { b: base })]).catch(() => {});
    return { state: "same" };
  }
  if (!open) {
    // A fresh branch off the default branch (a leftover one from an older, merged PR is moved back onto it).
    const sha = (await ghJSON(["api", `repos/${repo}/git/ref/heads/${encodeURIComponent(base)}`])).object.sha;
    await ghInput(["api", "-X", "POST", `repos/${repo}/git/refs`, "--input", "-"], { ref: `refs/heads/${QUALITY_BRANCH}`, sha })
      .catch(() => ghInput(["api", "-X", "PATCH", `repos/${repo}/git/refs/heads/${QUALITY_BRANCH}`, "--input", "-"], { sha, force: true }));
  }
  const now = await ghJSON(["api", `${url}?ref=${encodeURIComponent(QUALITY_BRANCH)}`]).catch(() => null);
  if (!now || Buffer.from(now.content || "", "base64").toString("utf8") !== content)
    await ghInput(["api", "-X", "PUT", url, "--input", "-"], {
      message: `chore: ${L("estándares de calidad")} (${file})`, content: Buffer.from(content).toString("base64"), branch: QUALITY_BRANCH, ...(now?.sha && { sha: now.sha }),
    });
  let names = [];
  try { names = JSON.parse(content).standards.map((s) => `- ${s.name}`); } catch {}
  const body = L("Los estándares de calidad del repo, guardados desde el panel. Con esto, todo el equipo comprueba lo mismo:") + "\n\n" + names.join("\n") +
    "\n\n" + L("Si se vuelven a cambiar antes de fusionarla, esta PR se actualiza sola.");
  if (open) {
    await ghInput(["api", "-X", "PATCH", `repos/${repo}/pulls/${open.number}`, "--input", "-"], { body }).catch(() => {});
    return { state: "pr", number: open.number, url: open.url, created: false };
  }
  const pr = await ghInput(["api", "-X", "POST", `repos/${repo}/pulls`, "--input", "-"], {
    title: `chore: ${L("estándares de calidad")} (${file})`, head: QUALITY_BRANCH, base, body,
  });
  return { state: "pr", number: pr.number, url: pr.html_url, created: true };
}

// ---------- Figma (REST API with the person's own token) and the design reviewer ----------
// {"token":"figd_…","handle":"…"}; kept out of the repo, chmod 600. Never sent to the page or to Claude.
const FIGMA_CONFIG = path.join(os.homedir(), ".config/claude-panel/figma.json");
const figmaConfig = () => { const c = readJSON(FIGMA_CONFIG, null); return c?.token ? c : null; };

// ---------- Shared project context (context.mjs): a team document linked to a project, kept in local files ----------
// panelConfig.sharedDoc = { "<project>": "https://<site>/wiki/spaces/…/pages/<id>/…" or "https://github.com/<o>/<r>/blob/<ref>/<file>.md" }.
// Downloaded through the REST APIs with the Jira (Atlassian) credentials above, and GitHub files through
// `gh api` with the person's own login; never through an MCP.
const CONTEXT_DIR = path.join(DATA, "context");
const projectContext = createContext({ dir: CONTEXT_DIR, atlassian: () => jiraConfig(), L, onSync: (p) => refreshProjectTeam(p) });
const sharedDoc = (project) => panelConfig.sharedDoc?.[project] || "";
// The team's pages that Claude already gets as skills: the map of the shared context leaves them out.
const briefSkip = (p) => (projectTeams.get(p)?.plugin ? projectTeams.get(p).files : []);
const sharedInfo = (p) => ({ url: sharedDoc(p), ...projectContext.status(p), missing: missingRepos(p).filter((r) => !r.skipped).map((r) => r.repo) });
const sharedDocs = () => Object.fromEntries(Object.keys(panelConfig.sharedDoc || {}).map((p) => [p, sharedInfo(p)]));
// Every few minutes, so what Claude reads is at most that old even in the middle of a task.
// ---------- the team's way of working, as skills (Preferences → Equipo) ----------
// One document per person (the team's: Confluence page or GitHub Markdown file). Its sections for everyone and for
// this person's role (Yo soy) become skills in a local plugin that only the panel's tasks load: Claude sees their names
// and one-line descriptions, and reads one when it applies. Checked with the project contexts, every 5 minutes.
const TEAM_DIR = path.join(DATA, "team"), TEAM_FILE = path.join(TEAM_DIR, "team.json"), TEAM_PLUGIN = path.join(TEAM_DIR, "plugin");
let team = readJSON(TEAM_FILE, null); // { url, title, version, skills: [{ role, title, name, description, body }], checkedAt, plugin }
let teamError = "", teamInflight = null;
// The role: the one picked in Preferences, else what the team's document says of this Atlassian account, else dev.
const myRole = () => (ROLES.has(panelConfig.role) ? panelConfig.role : docRole()?.role || "dev");
function docRole() {
  for (const t of [globalTeam(), ...projectTeams.values()]) {
    const role = t?.config && roleInTeam(t.config.people, jiraMe);
    if (role) return { role, team: t.title };
  }
  return null;
}
// Who this is in Atlassian, to find them in the team's list of roles.
let jiraMe = {};
async function loadMe() {
  const cfg = jiraConfig();
  if (!cfg) { jiraMe = {}; return; }
  jiraMe = { name: "", email: cfg.email };
  try { const me = await jiraCached(cfg, "/rest/api/3/myself", 3_600_000); jiraMe = { name: me.displayName || "", email: me.emailAddress || cfg.email }; } catch {}
  buildTeams();
}
// Each project's own team, from the Team section of its shared document: the team document it links (the page with a
// "Configuración" section, else one with sections per role or the Jira workflow) and the other pages there (way of
// working, definition of done…), each one a skill. Built from the local copy of the context each time it is checked.
// Without a team document of its own, those pages go on top of the one in Preferences → Equipo.
const projectTeams = new Map(); // project -> { url, title, config, skills, flow, files, dir, plugin, sig, builtFor }
const globalTeam = () => (panelConfig.teamDoc && team?.url === panelConfig.teamDoc ? team : null);
const teamFor = (project) => projectTeams.get(project) || globalTeam();
const projectTeamDir = (project) => path.join(DATA, "project-teams", crypto.createHash("sha1").update(project).digest("hex").slice(0, 12));
function refreshProjectTeam(project) {
  const pages = sharedDoc(project) ? projectContext.teamPages(project) : [];
  if (!pages.length) {
    if (projectTeams.delete(project)) fs.rmSync(projectTeamDir(project), { recursive: true, force: true });
    return buildTeams();
  }
  const base = globalTeam();
  const sig = JSON.stringify([pages.map((p) => [p.url, p.title, p.section, p.version]), base?.url, base?.version]);
  if (projectTeams.get(project)?.sig !== sig) {
    const parsed = pages.map((p) => ({ ...p, config: parseTeamConfig(p.markdown), parts: parseTeamDoc(p.markdown, p.title) }));
    const doc = parsed.find((p) => p.config) || parsed.find((p) => new Set(p.parts.map((x) => x.role)).size > 1 || (p.parts.length > 1 && parseFlow(p.parts)));
    const from = doc ? { url: doc.url, title: doc.title, config: doc.config, skills: doc.parts } : base ? { url: base.url, title: base.title, config: base.config, skills: base.skills } : { url: sharedDoc(project), title: projectContext.status(project).title, config: null, skills: [] };
    const skills = [...from.skills], names = new Set(skills.map((x) => x.name));
    for (const p of parsed) {
      if (p === doc || (!doc && base?.title === p.title)) continue;
      const k = pageSkill(p);
      if (k.body.length < 3) continue;
      for (let n = 2, name = k.name; names.has(k.name); n++) k.name = `${name}-${n}`;
      names.add(k.name); skills.push(k);
    }
    projectTeams.set(project, { ...from, skills, flow: parseFlow(skills), files: pages.map((p) => p.file), dir: projectTeamDir(project), sig });
  }
  buildTeams();
}
// Writes the plugins that are out of date: the team's, and each project's. They follow the role, which a document can change.
function buildTeams() {
  const role = myRole(), g = globalTeam();
  if (g && (g.builtFor !== role || !fs.existsSync(TEAM_PLUGIN))) { buildTeamPlugin(g, TEAM_PLUGIN, role); fs.mkdirSync(TEAM_DIR, { recursive: true }); writeJSON(TEAM_FILE, g); }
  for (const t of projectTeams.values()) if (t.builtFor !== role || !fs.existsSync(path.join(t.dir, "plugin"))) { fs.mkdirSync(t.dir, { recursive: true }); buildTeamPlugin(t, path.join(t.dir, "plugin"), role); }
  applyTeamSkills();
}
// Skills that came or went: the lists of each project's skills are read again, and open tasks get them with their next message.
const appliedSkills = new Map(); // project -> teamSkillsSig, the last time its lists were right
function applyTeamSkills() {
  const known = new Set([...appliedSkills.keys(), ...Object.keys(panelConfig.sharedDoc || {}), ...[...chats.values()].map((c) => c.project)]);
  const changed = new Set([...known].filter((p) => appliedSkills.get(p) !== teamSkillsSig(p)));
  if (!changed.size) return;
  for (const p of changed) appliedSkills.set(p, teamSkillsSig(p));
  catalogCache.clear(); commandsCache.clear();
  for (const id of [...runtime.keys()]) { const c = chats.get(id); if (c && changed.has(c.project)) retireStale(c); }
}
function refreshProjectTeams() { for (const p of Object.keys(panelConfig.sharedDoc || {})) refreshProjectTeam(p); }
function buildTeamPlugin(t, dir, role) {
  t.builtFor = role;
  const mine = skillsFor(t.skills || [], role);
  if (!mine.length) { fs.rmSync(dir, { recursive: true, force: true }); t.plugin = ""; return; }
  // The workflow is the one skill a mistake is costly without: say when to read it, and the rules that go with it.
  const flow = parseFlow(t.skills);
  t.plugin = writePlugin(dir, { team: t.title, url: t.url, skills: mine.map((s) => (s.name !== flow?.skill ? s : {
    ...s, description: `The team's Jira statuses in order: ${flow.states.map((x) => x.name).join(" > ")}. Read it before moving a Jira ticket or calling one done.`, body: s.body + "\n\n" + FLOW_RULES })) });
}
const FLOW_RULES = `## Rules for Claude

- Don't move a ticket unless you were asked to, and never when this says Jira or someone else moves it.
- Move it one status at a time, only when what that status means is already true. Never skip a status.
- A merged PR is not a finished ticket: it is done only when the last status says so.`;
// A project's workflow (a "Flujo de Jira" heading in its team's document, or a Team page about it).
let flowMemo = { team: null, flow: null };
function teamFlow(project = "") {
  const own = projectTeams.get(project);
  if (own) return own.flow;
  const g = globalTeam();
  if (!g) return null;
  if (flowMemo.team !== g) flowMemo = { team: g, flow: parseFlow(g.skills || []) };
  return flowMemo.flow;
}
// The same from a Jira project's key: the panel project linked to it, or whose document has epics there.
function flowOfKey(key) {
  const mine = [...projectTeams.keys()];
  return teamFlow(mine.find((p) => jiraLinks[p] === key) || mine.find((p) => docEpics(p).some((k) => k.startsWith(key + "-"))) || "");
}
function teamSync(force = false) {
  const url = panelConfig.teamDoc;
  if (!url) return Promise.resolve(null);
  if (teamInflight) return teamInflight;
  teamInflight = (async () => {
    try {
      const d = await projectContext.readDoc(url);
      if (force || !team || team.config === undefined || team.url !== url || team.version !== d.version || !fs.existsSync(TEAM_PLUGIN)) {
        team = { url, title: d.title, version: d.version, skills: parseTeamDoc(d.markdown, d.title), config: parseTeamConfig(d.markdown), checkedAt: Date.now() };
        refreshProjectTeams(); buildTeams();
      } else team.checkedAt = Date.now();
      fs.mkdirSync(TEAM_DIR, { recursive: true });
      writeJSON(TEAM_FILE, team);
      teamError = "";
      return team;
    } catch (e) { teamError = e.message; throw e; } finally { teamInflight = null; }
  })();
  return teamInflight;
}
// What the page shows of a team: Preferences → Equipo's, or (with a project) that project's.
function teamStatus(project = "") {
  if (!project && !panelConfig.teamDoc) return null;
  const t = project ? projectTeams.get(project) : globalTeam(), role = myRole(), flow = teamFlow(project);
  if (project && !t) return null;
  return {
    url: t?.url || panelConfig.teamDoc, title: t?.title || "", ...(project ? {} : { checkedAt: t?.checkedAt || 0, error: teamError, syncing: !!teamInflight }),
    flow: flow && { title: flow.title, states: flow.states, skill: flowSkill(project) }, config: configStatus(t),
    skills: (t?.skills || []).map(({ role: r, title, name, description }) => ({ role: r, title, name, description, mine: r === "all" || r === role })),
  };
}
function flowSkill(project) {
  const t = teamFor(project), flow = teamFlow(project);
  return flow && t?.plugin && skillsFor(t.skills, myRole()).some((x) => x.name === flow.skill) ? `${t.plugin}:${flow.skill}` : "";
}
const configStatus = (t) => t?.config && { board: boardOf(t)?.id || "", lang: t.config.lang, people: t.config.people.length, me: roleInTeam(t.config.people, jiraMe), unknown: t.config.unknown };
// The short version, for every project on each refresh of the page.
const projectTeamsInfo = () => Object.fromEntries([...projectTeams].map(([p, t]) => [p, { url: t.url, title: t.title, skills: skillsFor(t.skills, myRole()).length, flowSkill: flowSkill(p), config: configStatus(t) }]));
// The plugin for a session, and its skills' full names (plugin:skill) for a project that only allows some skills.
const teamPlugins = (project) => { const t = teamFor(project), dir = t?.dir ? path.join(t.dir, "plugin") : TEAM_PLUGIN; return t?.plugin && fs.existsSync(dir) ? [{ type: "local", path: dir }] : undefined; };
// Without the ones switched off for this project in "MCP, plugins y skills".
const teamSkillsOn = (project) => {
  const t = teamFor(project), off = toolPrefs[project]?.skillsOff || [];
  return t?.plugin ? skillsFor(t.skills, myRole()).map((x) => ({ ...x, full: `${t.plugin}:${x.name}` })).filter((x) => !off.includes(x.full)) : [];
};
const teamSkillNames = (project) => teamSkillsOn(project).map((x) => x.full);
// Changes only when what Claude would get changes, not with every version of the document.
const teamSkillsSig = (project) => crypto.createHash("sha1").update(JSON.stringify(teamSkillsOn(project).map((x) => [x.full, x.title, x.description, x.body]))).digest("hex");
// What every task knows about the panel (guide.mjs), with this project's facts as they are when its session starts.
const guideOn = (project) => !toolPrefs[project]?.skillsOff?.includes(GUIDE_SKILL);
function guidePlugin(project) {
  const url = sharedDoc(project), t = teamFor(project), key = jiraLinks[project];
  try {
    return [{ type: "local", path: writeGuide(path.join(DATA, "guide", crypto.createHash("sha1").update(String(project)).digest("hex").slice(0, 12)), {
      project, role: myRole(), lang: publishLang(project),
      doc: url ? { url, title: projectContext.status(project).title, folder: projectContext.folder(project) } : null,
      // A project's Team pages without a team document among them have no document of their own to name.
      team: t && t.url !== url ? { url: t.url, title: t.title } : null,
      jira: key ? { key, site: jiraConfig()?.site || "" } : null,
    }) }];
  } catch (e) { console.error("guide:", e.message); return []; } // a full disk must not stop the task
}
const sessionPlugins = (project) => [...guidePlugin(project), ...(teamPlugins(project) || [])];

const CONTEXT_EVERY = 5 * 60_000;
async function contextSweep() {
  await loadMe().catch(() => {});
  await teamSync().catch(() => {});
  for (const [project, url] of Object.entries(panelConfig.sharedDoc || {})) await projectContext.sync(project, url).catch(() => {});
}
// Setting up a workspace from its document: the folder name, what is already cloned somewhere, and the clone itself.
const ROLES = new Set(["dev", "qa", "em", "pm"]);
const GH_REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const FOLDER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const setupBusy = new Set();
function freeFolderName(title) {
  const base = String(title || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "proyecto";
  for (let i = 1; i < 100; i++) {
    const n = i === 1 ? base : `${base}-${i}`;
    if (!fs.existsSync(path.join(DEV, n))) return n;
  }
  return `${base}-${Date.now()}`;
}
// owner/repo (lowercase) -> where it is already cloned: the projects folder first, then the usual places people keep
// code (~/, ~/code, ~/src…), two levels down. Only .git/config is read (no git, no network), so it is quick and works
// offline; a worktree's .git file points to its repo's config.
const CODE_ROOTS = [["dev", 2], ["code", 2], ["src", 2], ["projects", 2], ["Projects", 2], ["git", 2], ["repos", 2], ["workspace", 2], ["work", 2], ["Developer", 2], ["Documents/GitHub", 2], ["", 1]];
function githubRemote(dir) {
  let gitDir = path.join(dir, ".git");
  try {
    if (fs.statSync(gitDir).isFile()) {
      gitDir = path.resolve(dir, fs.readFileSync(gitDir, "utf8").match(/^gitdir:\s*(.+)$/m)?.[1].trim() || "");
      const common = path.join(gitDir, "commondir");
      if (fs.existsSync(common)) gitDir = path.resolve(gitDir, fs.readFileSync(common, "utf8").trim());
    }
  } catch { return ""; }
  let cfg = "";
  try { cfg = fs.readFileSync(path.join(gitDir, "config"), "utf8"); } catch { return ""; }
  const url = cfg.match(/\[remote "origin"\][^[]*?\burl\s*=\s*(\S+)/)?.[1] || "";
  return url.match(/github[\w.-]*[:/]+([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i)?.[1].toLowerCase() || "";
}
async function clonedRepos(want = []) {
  const out = new Map(), missing = new Set(want.map((r) => r.toLowerCase()));
  if (!missing.size) return out;
  const seen = new Set();
  let budget = 4000;
  const visit = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of entries) {
      if (!missing.size || budget-- <= 0) return;
      if (!d.isDirectory() || d.name.startsWith(".") || d.name === "node_modules") continue;
      const p = path.join(dir, d.name);
      if (seen.has(p)) continue;
      seen.add(p);
      if (fs.existsSync(path.join(p, ".git"))) {
        const r = githubRemote(p);
        if (missing.has(r)) { out.set(r, p); missing.delete(r); }
      } else if (depth > 1) visit(p, depth - 1);
    }
  };
  visit(DEV, 2);
  const home = os.homedir();
  for (const [sub, depth] of CODE_ROOTS) visit(path.join(home, sub), depth);
  return out;
}
// The panel project a folder belongs to, when it is in the projects folder ("" otherwise).
const projectOfPath = (p) => { const rel = path.relative(DEV, p); return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep)[0] : ""; };
// With gh (it knows the person's GitHub login, private repos included); plain git over HTTPS when gh is not installed.
function cloneRepo(repo, dest) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0", NO_COLOR: "1" };
    const done = (err, _out, stderr) => err ? reject(new Error(String(stderr || err.message).trim().replace(/^gh: /, ""))) : resolve();
    execFile("gh", ["repo", "clone", repo, dest, "--", "--quiet"], { cwd: DEV, timeout: 600_000, env }, (err, out, stderr) => {
      if (err?.code === "ENOENT") return execFile("git", ["clone", "--quiet", `https://github.com/${repo}.git`, dest], { cwd: DEV, timeout: 600_000, env }, done);
      done(err, out, stderr);
    });
  });
}
const repoDest = (dir, repo) => path.join(dir, repo.split("/")[1].replace(/\.git$/, ""));
// Puts a repo inside a workspace folder: a symbolic link to the copy you already have (how "link"), or a clone.
async function addRepo(dir, repo, how, local) {
  const dest = repoDest(dir, repo);
  if (how === "link") {
    const at = local.get(repo.toLowerCase());
    if (!at) throw new Error(L("Ya no lo encuentro en este ordenador"));
    fs.symlinkSync(at, dest, "dir");
    return L("enlazado a {p}", { p: tilde(at) });
  }
  try { await cloneRepo(repo, dest); } catch (e) { fs.rmSync(dest, { recursive: true, force: true }); throw e; }
  return "";
}
// The repos a project's document lists and the project doesn't have: someone added one after you set it up.
// `skipped` ones were left out on purpose (panelConfig.skipRepos): the context view still offers them, nothing else does.
function missingRepos(project) {
  const listed = projectContext.status(project).repos.filter((r) => GH_REPO_RE.test(r));
  const proj = listed.length && projects().find((p) => p.name === project);
  if (!proj) return [];
  const have = new Set((proj.workspace ? proj.repos : [proj]).map((r) => githubRemote(r.path)));
  const skip = new Set(panelConfig.skipRepos?.[project] || []);
  return listed.filter((r) => !have.has(r.toLowerCase())).map((repo) => ({ repo, skipped: skip.has(repo) }));
}
function skipRepos(project, repos) {
  const map = { ...panelConfig.skipRepos };
  if (repos.length) map[project] = repos; else delete map[project];
  saveConfig({ skipRepos: map });
}
// What the last run left on disk is enough to start with; the account's name follows.
setTimeout(() => { try { refreshProjectTeams(); } catch (e) { console.error("equipo", e); } loadMe().catch(() => {}); }, 0);
setTimeout(() => contextSweep().catch(() => {}), 15_000).unref();
setInterval(() => contextSweep().catch(() => {}), CONTEXT_EVERY).unref();
const REVIEW_MODEL = process.env.CLAUDE_PANEL_REVIEW_MODEL || "sonnet";

// An AI reviewer that only looks: the design and the page, side by side, and lists what a person would notice.
async function designReview(refPath, shotPath, frame) {
  const img = (f) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: quality.reviewImage(f) } });
  const text = `Imagen 1: el diseño (frame de ${frame.vp} px de ancho${frame.scheme === "dark" ? ", modo oscuro" : ""}). Imagen 2: la página real, ${frame.page}, al mismo ancho.
Compáralas como lo haría una diseñadora exigente con el "pixel perfect": espaciados, márgenes, tamaños, alineación, colores, tipografía (familia, tamaño, peso), bordes y radios, iconos, textos que faltan o sobran, orden de los elementos.
Ignora diferencias de suavizado de fuentes y el contenido que es claramente de ejemplo (nombres, cifras) si la forma coincide.
Responde SOLO con JSON: {"ok": true|false, "issues": [{"what": "qué difiere, concreto y con valores si los ves (p. ej. 'el botón tiene ~6 px de padding vertical; en el diseño ~16 px')", "where": "elemento", "severity": "alta|media|baja"}]}. "alta" = se nota a simple vista. Máximo 8 issues, en ${uiLang === "en" ? "English" : "español"}.`;
  const msg = { type: "user", message: { role: "user", content: [img(refPath), img(shotPath), { type: "text", text }] }, parent_tool_use_id: null };
  let out = "";
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 120_000);
  try {
    const q = query({
      prompt: (async function* () { yield msg; })(),
      options: { cwd: os.tmpdir(), model: REVIEW_MODEL, tools: [], maxTurns: 1, settingSources: [], persistSession: false, pathToClaudeCodeExecutable: CLAUDE, abortController: ac,
        systemPrompt: "Revisas implementaciones de interfaz contra su diseño. Solo miras las dos imágenes y respondes con JSON válido." },
    });
    for await (const m of q) if (m.type === "result") { if (m.subtype === "success") out = String(m.result || ""); const cost = Number(m.total_cost_usd) || 0; if (cost) addSpend(cost); }
  } finally { clearTimeout(timer); }
  const j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
  return { ok: !!j.ok, issues: (Array.isArray(j.issues) ? j.issues : []).slice(0, 8).map((x) => ({ what: short(String(x.what || ""), 300), where: short(String(x.where || ""), 80), severity: ["alta", "media", "baja"].includes(x.severity) ? x.severity : "media" })) };
}

const qualityTally = (items) => {
  const n = (s) => items.filter((i) => i.state === s).length;
  return { pass: n("pass"), fail: n("fail"), todo: n("todo"), untrusted: n("untrusted"), total: items.filter((i) => i.state !== "skip").length };
};

// Stop hook: Claude wants to end its turn. Failing blocking commands send it back, up to MAX_ATTEMPTS times per message.
async function qualityStop(chat, input, signal) {
  // Background work still running: Claude is not done yet; the turn that picks it up ends with its own Stop.
  // A dev server or monitor left running does not count: the check may even need it.
  if ((input?.background_tasks || []).some((t) => !/^(shell|monitor|local_bash)$/.test(t.type))) return {};
  let failed;
  try {
    await lookAtWork(chat);
    failed = await runQuality(chat, { signal });
    (chat.work ||= {}).since = Date.now(); // after the checks: what they write is not Claude's
  }
  catch (e) { touch(chat, { t: "error", text: L("No se pudo comprobar la calidad: ") + short(e.message, 300) }); return {}; }
  if (!failed || !chat.quality) return {};
  const q = chat.quality, t = qualityTally(q.items);
  if (!failed.length) {
    const where = qualityDir(chat) === chat.cwd ? "" : L(" · en {d}", { d: tilde(qualityDir(chat)) });
    touch(chat, { t: "system", icon: t.fail ? "alert" : "checklist", text: (t.fail ? L("Calidad: {p} de {n} cumplidos (lo que falla no bloquea)", { p: t.pass, n: t.total })
      : t.todo ? L("Calidad: {p} de {n} cumplidos; {m} te toca confirmarlo a ti", { p: t.pass, n: t.total, m: t.todo }) : L("Calidad: {p} de {n} cumplidos", { p: t.pass, n: t.total })) + where });
    return {};
  }
  // Sent back, it changed nothing and the failure is the same: it has explained why it won't fix it. Your call, not another loop.
  const sig = failed.map((f) => f.std.key + "\n" + f.res.out).join("\n");
  if (q.blockedSig === sig && !chat.qualityEdited) {
    q.gaveUp = true;
    touch(chat, { t: "system", icon: "alert", text: L("Calidad: falla {x}. Claude no ha cambiado nada y explica por qué; decide tú.", { x: failed.map((f) => qualityName(f.std)).join(", ") }) });
    return {};
  }
  if ((q.attempts || 0) >= quality.MAX_ATTEMPTS) {
    q.gaveUp = true;
    touch(chat, { t: "error", text: L("Calidad: sigue fallando {x} tras {n} intentos. Revísalo tú.", { x: failed.map((f) => qualityName(f.std)).join(", "), n: quality.MAX_ATTEMPTS }) });
    return {};
  }
  q.attempts = (q.attempts || 0) + 1;
  q.blockedSig = sig; chat.qualityEdited = false;
  chat.qualityDirty = true; // the fix may come through Bash, which we don't see: check again at the next stop
  chat.dirtyRepos = [...new Set([...failed.map((f) => f.std.repo || ""), ...q.items.filter((i) => i.state === "stopped").map((i) => i.repo || "")])];
  touch(chat, { t: "system", icon: "alert", text: L("Calidad: falla {x}. Claude sigue para arreglarlo ({a} de {n}).", { x: failed.map((f) => qualityName(f.std)).join(", "), a: q.attempts, n: quality.MAX_ATTEMPTS }) });
  return { decision: "block", reason: quality.failReason(failed, q.attempts, L, q.items.filter((i) => i.state === "stopped")) };
}

// Ready-made proposals for this folder, read from its build files: each with why it is proposed.
function qualitySuggestions(cwd) {
  const out = [];
  const has = (f) => fs.existsSync(path.join(cwd, f));
  const add = (name, run, why, extra = {}) => { if (!out.some((x) => x.run && x.run === run)) out.push({ name, kind: run ? "command" : "manual", ...(run && { run }), why, ...extra }); };
  const pkg = readJSON(path.join(cwd, "package.json"), null);
  const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  if (pkg?.scripts) {
    const pm = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lockb") || has("bun.lock") ? "bun" : "npm";
    const cmd = (k) => k === "test" ? `${pm} test` : pm === "npm" ? `npm run ${k}` : `${pm} run ${k}`;
    const NAMES = { test: "Tests en verde", lint: "Lint sin errores", typecheck: "Tipos correctos", "type-check": "Tipos correctos", check: "Comprobaciones del proyecto", build: "Compila", "format:check": "Formato correcto", e2e: "Tests end-to-end", "test:e2e": "Tests end-to-end" };
    for (const [k, name] of Object.entries(NAMES)) if (pkg.scripts[k]) add(L(name), cmd(k), L("El script «{k}» de package.json", { k }), k === "build" || k.includes("e2e") ? { blocking: false } : {});
    if (!pkg.scripts.typecheck && !pkg.scripts["type-check"] && deps.typescript && has("tsconfig.json")) add(L("Tipos correctos"), `${pm === "npm" ? "npx" : pm + " exec"} tsc --noEmit`, L("Usa TypeScript y no hay script de tipos"));
    if (deps["@playwright/test"] && !pkg.scripts.e2e && !pkg.scripts["test:e2e"]) add(L("Tests end-to-end"), `${pm === "npm" ? "npx" : pm + " exec"} playwright test`, L("Tiene Playwright instalado"), { blocking: false });
  }
  if (has("Cargo.toml")) { add(L("Tests en verde"), "cargo test", L("Proyecto Rust")); add(L("Lint sin errores"), "cargo clippy -- -D warnings", L("Proyecto Rust")); }
  if (has("go.mod")) { add(L("Tests en verde"), "go test ./...", L("Proyecto Go")); add(L("Sin avisos de go vet"), "go vet ./...", L("Proyecto Go")); }
  if (has("pyproject.toml") || has("pytest.ini") || has("setup.py")) add(L("Tests en verde"), "pytest -q", L("Proyecto Python"));
  try {
    const mk = fs.readFileSync(path.join(cwd, "Makefile"), "utf8");
    for (const k of ["test", "lint", "check"]) if (new RegExp(`^${k}:`, "m").test(mk)) add(`make ${k}`, `make ${k}`, L("Objetivo «{k}» del Makefile", { k }));
  } catch {}
  // Something a person sees: a visual check nobody can run as a command (yet).
  const ui = ["react", "vue", "svelte", "@angular/core", "next", "nuxt", "solid-js", "astro"].some((d) => deps[d]) || fs.existsSync(path.join(cwd, "index.html"));
  // Screenshots of the app: when there is a UI and a script that serves it, guess its address from the framework.
  const devScript = pkg?.scripts && ["dev", "start", "serve"].find((k) => pkg.scripts[k]);
  if (ui && devScript && !out.some((x) => x.kind === "screens")) {
    const sc = pkg.scripts[devScript];
    const port = /--port[ =](\d{2,5})|-p[ =](\d{2,5})/.exec(sc)?.slice(1).find(Boolean) || /(?:^|[\s:=])(\d{4,5})(?=\s|$)/.exec(sc)?.[1]
      || (deps.next || deps.nuxt || deps["react-scripts"] || deps["@remix-run/dev"] ? 3000 : deps.astro ? 4321 : deps["@angular/core"] ? 4200 : deps.vite || deps["@sveltejs/kit"] ? 5173 : 3000);
    const pm = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lockb") || has("bun.lock") ? "bun" : "npm";
    out.push({ name: L("Capturas de la app en móvil y escritorio"), kind: "screens", url: `http://localhost:${port}`, pages: ["/"], viewports: [375, 1440], dark: false,
      start: `${pm} run ${devScript}`, files: ["**/*.{tsx,jsx,vue,svelte,astro,html,css,scss}"],
      why: L("Tiene interfaz y el script «{k}»: el panel la abre en Chrome, guarda capturas y falla con errores de JavaScript o scroll horizontal", { k: devScript }) });
  }
  if (ui) add(L("Revisión visual en el navegador"), "", L("Tiene interfaz: alguien mira el cambio en pantalla (claro y oscuro, móvil y escritorio)"),
    { note: L("Si cambias la interfaz, di qué pantallas tocaste y cómo verlas, y prueba claro/oscuro y una ventana estrecha.") });
  if (has(".github/CODEOWNERS") || has("CODEOWNERS")) add(L("Aprobado por el responsable del código"), "", L("El repo tiene CODEOWNERS: hay dueños por zona"));
  return out.slice(0, 12);
}

// Proposals tailored by Claude: it reads what the repo says about itself (no tools, nothing runs) plus what the
// person tells about their team, and answers with standards for them to review. Nothing is saved here.
async function qualityPropose(scope, about) {
  const cwd = scope.cwd;
  const read = (f, n = 3000) => { try { return fs.readFileSync(path.join(cwd, f), "utf8").slice(0, n); } catch { return ""; } };
  const pkg = readJSON(path.join(cwd, "package.json"), null);
  let root = [];
  try { root = fs.readdirSync(cwd).filter((f) => !/^(node_modules|\.git)$/.test(f)).slice(0, 80); } catch {}
  let workflows = [];
  try { workflows = fs.readdirSync(path.join(cwd, ".github/workflows")).filter((f) => /\.ya?ml$/.test(f)).slice(0, 3); } catch {}
  // Team size only (names stay here): how many people committed in the last year.
  const authors = await git(cwd, "shortlog", "-sne", "--no-merges", "--since=1.year", "HEAD");
  const people = authors.ok ? authors.out.split("\n").filter(Boolean).length : 0;
  const parts = [
    ["Archivos en la raíz", root.join("  ")],
    ["package.json", pkg ? JSON.stringify({ name: pkg.name, scripts: pkg.scripts, dependencies: Object.keys(pkg.dependencies || {}), devDependencies: Object.keys(pkg.devDependencies || {}) }).slice(0, 3000) : ""],
    ...["README.md", "PRODUCT.md", "CLAUDE.md", "CONTRIBUTING.md", "AGENTS.md"].map((f) => [f, read(f)]),
    ...workflows.map((f) => [".github/workflows/" + f, read(".github/workflows/" + f, 2000)]),
    ["CODEOWNERS", read(".github/CODEOWNERS", 800) || read("CODEOWNERS", 800)],
    ["Equipo", people ? `${people} personas han hecho commits en el último año` : ""],
    ["Estándares que ya tiene", JSON.stringify(qualityState(scope).all.map(({ name, kind, run }) => ({ name, kind, run })))],
    ["Lo que cuenta la persona de su app, equipo o empresa", String(about || "").slice(0, 2000)],
  ].filter(([, v]) => v);
  const prompt = parts.map(([k, v]) => `## ${k}\n${v}`).join("\n\n") + `

Propón entre 3 y 8 estándares de calidad para las tareas que Claude Code hace en este repo: lo que este equipo debería exigir antes de dar un cambio por terminado.
- "command": lo comprueba un comando que ya existe en el repo (un script, un objetivo de make, lo que corre en CI). Sin tuberías, redirecciones ni &&. Código de salida 0 = cumple. No inventes scripts que no existen.
- "screens": el panel abre la app en Chrome y guarda capturas como prueba (para personas y para Claude); falla si una página no carga, con errores de JavaScript o con scroll horizontal. Campos: "url" (dirección local donde se sirve, p. ej. http://localhost:5173), "pages" (rutas, p. ej. ["/", "/checkout"]), "viewports" (anchos en px, p. ej. [375, 1440]), "dark" (true para capturar también en modo oscuro), "start" (comando que sirve la app si no está arrancada, p. ej. "pnpm run dev"). Proponlo solo si el repo tiene interfaz web.
- "design": como "screens", pero compara cada frame con su diseño (un frame de Figma o un PNG del repo) y falla si difiere más de "maxDiff" % de píxeles o si un revisor con IA ve diferencias claras. Campos: "url", "start", "frames" ([] si aún no se conocen los enlaces: la persona los añadirá), "maxDiff" (p. ej. 3). Proponlo si la persona habla de Figma, diseño o "pixel perfect".
- "manual": lo confirma una persona (revisión visual, QA, aprobación de alguien concreto…).
- "files": patrones glob cuando solo aplica a una parte (p. ej. ["src/ui/**"]); vacío = cualquier cambio.
- "blocking": false para lo lento o lo que solo debe avisar.
- "note": instrucción breve para Claude (cómo cumplirlo, qué mirar).
- "why": por qué se lo propones a este equipo, en una frase.
Escribe en el idioma de la persona (${uiLang === "en" ? "English" : "español"}). Responde SOLO con JSON: {"standards":[{"name","kind","run","url","pages","viewports","dark","start","frames","maxDiff","files","blocking","note","why"}]}`;
  let out = "";
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 120_000);
  try {
    const q = query({
      prompt,
      options: {
        cwd: os.tmpdir(), model: PROPOSE_MODEL, tools: [], maxTurns: 1, settingSources: [], persistSession: false,
        systemPrompt: "Ayudas a equipos de software a definir estándares de calidad concretos y comprobables. Respondes solo con JSON válido.",
        pathToClaudeCodeExecutable: CLAUDE, abortController: ac,
      },
    });
    for await (const m of q) {
      if (m.type === "result") {
        if (m.subtype === "success") out = String(m.result || "");
        const cost = Number(m.total_cost_usd) || 0;
        if (cost) addSpend(cost);
      }
    }
  } finally { clearTimeout(timer); }
  let list = [];
  try { list = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)).standards || []; } catch {}
  const ok = list.slice(0, 10).flatMap((x) => { try { return [{ ...quality.clean(x, L), why: String(x.why || "").slice(0, 300) }]; } catch { return []; } });
  if (!ok.length) throw new Error(L("Claude no ha devuelto propuestas válidas. Prueba otra vez."));
  return ok;
}
const PROPOSE_MODEL = process.env.CLAUDE_PANEL_PROPOSE_MODEL || "sonnet";

function qualityPayload(chat, name = "") {
  const scope = qualityScope(chat, name), st = qualityState(scope);
  return {
    name: scope.repo,
    repo: { file: quality.REPO_FILE, exists: st.repo.exists, hash: st.repo.hash, error: st.repo.error || null, standards: st.repo.standards, trusted: st.trusted, hasCommands: st.hasCommands },
    mine: qualityPrefs.standards,
    applies: st.applies.map((s) => s.key),
    touched: scope.touched.length,
    off: chat.qualityOff || [],
    quality: chat.quality || null,
    running: qualityRuns.has(chat.id),
    figma: figmaConfig() ? { configured: true, handle: figmaConfig().handle || "" } : { configured: false },
    busy: chat.status !== "idle",
    suggestions: qualitySuggestions(scope.cwd),
    publish: published.get(rootOf.get(scope.cwd)) || null,
  };
}

// A folder open with no task: the dialog works on its standards through a stand-in with nothing touched yet.
// Only what the dialog does (read, save, publish, propose, trust); checks belong to a task.
function projectQualityChat(project, repo) {
  const { proj, target } = projectTarget(String(project || ""), String(repo || ""));
  return { id: "project:" + proj.name, pseudo: true, project: proj.name, ...(proj.workspace && target && { repo: target.name }), cwd: (target || proj).path, status: "idle", touched: [] };
}

// POST /api/chats/:id/quality/<what>
async function qualityAction(chat, what, body) {
  if (chat.pseudo && !["save", "publish", "propose", "trust"].includes(what)) throw new Error("not found");
  const name = String(body.repo || ""), scope = qualityScope(chat, name);
  if (what === "save") {
    const list = quality.cleanList(body.standards, L);
    if (body.scope === "repo") {
      // Saved from the panel by the person: those commands are theirs, so trusted.
      const hash = quality.writeRepo(scope.cwd, list);
      qualityPrefs.trusted = [...new Set([...qualityPrefs.trusted, hash])].slice(-200);
      await qualityPublish(chat, scope.cwd).catch(() => {});
    } else if (body.scope === "me") qualityPrefs.standards = list;
    else throw new Error(L("Tipo no válido"));
    saveQualityPrefs();
  } else if (what === "publish") {
    if (!quality.readRepo(scope.cwd).exists) throw new Error(L("Este repo aún no tiene estándares."));
    await qualityPublish(chat, scope.cwd);
  } else if (what === "propose") {
    return { proposals: await qualityPropose(scope, body.about) };
  } else if (what === "trust") {
    const { repo } = qualityState(scope);
    if (!repo.exists || repo.hash !== body.hash) throw new Error(L("El archivo ha cambiado: vuelve a mirarlo"));
    qualityPrefs.trusted = [...new Set([...qualityPrefs.trusted, repo.hash])].slice(-200);
    saveQualityPrefs();
  } else if (what === "check") {
    if (chat.status !== "idle") throw new Error(L("Está trabajando: se comprobará al terminar"));
    if (qualityRuns.has(chat.id)) throw new Error(L("Ya se está comprobando"));
    runQuality(chat, { force: true }).then(() => touch(chat)).catch((e) => touch(chat, { t: "error", text: L("No se pudo comprobar la calidad: ") + short(e.message, 300) }));
  } else if (what === "stop") {
    qualityRuns.get(chat.id)?.abort();
  } else if (what === "pr") {
    if (body.action === "forget") { if (chat.quality) setQualityPr(chat, name, null); touch(chat); }
    else await qualityToPr(chat, name);
  } else if (what === "item") {
    const key = String(body.key || "");
    if (!/^(repo|me):[a-z0-9-]{1,40}(@[^/\\\x00-\x1f]{1,120})?$/.test(key)) throw new Error(L("Nombre no válido"));
    const it = chat.quality?.items?.find((i) => i.key === key);
    if (body.action === "skip" || body.action === "unskip") {
      const off = new Set(chat.qualityOff || []);
      body.action === "skip" ? off.add(key) : off.delete(key);
      chat.qualityOff = [...off];
      if (it) it.state = body.action === "skip" ? "skip" : it.kind === "manual" ? "todo" : "queued";
    } else if ((body.action === "done" || body.action === "undo") && it?.kind === "manual") {
      it.state = body.action === "done" ? "pass" : "todo";
      it.by = body.action === "done" ? Date.now() : undefined;
    } else throw new Error(L("Tipo no válido"));
    touch(chat);
  } else if (what === "fix") {
    const failed = (chat.quality?.items || []).filter((i) => i.state === "fail");
    if (!failed.length) throw new Error(L("No hay nada que arreglar"));
    const dir = (i) => path.join(EVIDENCE, chat.id, i.dir);
    send(chat, L("Arregla lo que falla de los estándares de calidad del proyecto:") + "\n\n" +
      failed.map((i) => (i.kind === "design"
        ? `✗ ${qualityName(i)} (${L("comparado con el diseño")}):\n\`\`\`\n${i.out || ""}\n\`\`\`` + (i.shots?.length ? "\n" + L("Imágenes (míralas con Read; en la de diferencias, lo rojo es distinto):") + "\n" + i.shots.filter((x) => x.file && x.ref).map((x) => `- ${x.page} ${x.vp} px: ` + L("diseño {d}, página {p}, diferencias {x}", { d: path.join(dir(i), x.ref), p: path.join(dir(i), x.file), x: path.join(dir(i), x.diff) })).join("\n") : "")
        : i.kind === "screens"
        ? `✗ ${qualityName(i)} (${L("capturas de {u}", { u: i.run })}):\n\`\`\`\n${i.out || ""}\n\`\`\`` + (i.shots?.length ? "\n" + L("Capturas (míralas con Read):") + " " + i.shots.filter((x) => x.file).map((x) => path.join(dir(i), x.file)).join(", ") : "")
        : `✗ ${qualityName(i)} (\`${i.run}\`, ${L("código {c}", { c: i.code ?? "?" })}):\n\`\`\`\n${i.out || ""}\n\`\`\``) + (i.note ? `\n${L("Nota:")} ${i.note}` : "")).join("\n\n"));
    for (const i of failed) qualityChanged(chat, i.repo || "");
  } else throw new Error("not found");
  return qualityPayload(chat, name);
}

// ---------- automatic titles ----------
// After each turn a small one-shot call (no tools, nothing saved to disk) checks whether the
// title still says what the conversation is about now, and replaces it if not.
// A title typed by the person (rename) is never touched again.
const TITLE_MODEL = process.env.CLAUDE_PANEL_TITLE_MODEL || "haiku";
const retitling = new Set();
async function retitle(chat) {
  if (chat.titleManual || retitling.has(chat.id) || !chat.asks?.length) return;
  retitling.add(chat.id);
  const asks = chat.asks.slice(-8).map((a, i) => `${i + 1}. ${short(a.text, 400)}`).join("\n");
  const prompt =
    `Título actual de una conversación con un asistente de programación: "${chat.title || "(ninguno)"}"\n` +
    `Proyecto: ${chat.project}\n\nÚltimos mensajes de la persona:\n${asks}\n\n` +
    `Última respuesta del asistente (recortada):\n${short(chat.lastReply || "", 1500)}\n\n` +
    `¿Describe el título actual el tema principal de la conversación ahora? Si sí, responde solo IGUAL. ` +
    `Si no (es una frase copiada del primer mensaje, o el tema ha cambiado), responde solo un título nuevo. ` +
    `Si la conversación ha pasado por varios temas, el título los engloba (p. ej. "Cambios en el panel"), no solo el primero; lo reciente pesa más. ` +
    `Formato: ` +
    `en el idioma de la persona, 2-6 palabras, máximo 50 caracteres, sin comillas ni punto final, sin el nombre del proyecto.`;
  let out = "";
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 60_000);
    const q = query({
      prompt,
      options: {
        cwd: os.tmpdir(), model: TITLE_MODEL, tools: [], maxTurns: 1, settingSources: [], persistSession: false,
        systemPrompt: "Pones títulos cortos a conversaciones. Respondes solo con el título o con IGUAL.",
        pathToClaudeCodeExecutable: CLAUDE, abortController: ac,
      },
    });
    for await (const m of q) {
      if (m.type === "result") {
        if (m.subtype === "success") out = String(m.result || "");
        const cost = Number(m.total_cost_usd) || 0;
        if (cost) addSpend(cost);
      }
    }
    clearTimeout(timer);
  } catch {
    // A title is never worth an error in the chat.
  } finally {
    retitling.delete(chat.id);
  }
  const title = out.trim().split("\n")[0].replace(/^["'«“]+|["'»”.]+$/g, "").trim();
  if (!title || /^igual$/i.test(title) || title.length > 80 || chat.titleManual || title === chat.title) return;
  chat.title = title;
  touch(chat);
}

// ---------- automatic model ----------
// Preferences → "Modelo automático": a task's first message goes through a small one-shot call (Haiku, no tools,
// nothing saved) that says whether it is routine work; if so, the task runs on the cheaper model chosen there.
// Decided once, before the session starts (switching models mid-task would drop the prompt cache). Picking a model
// in the task's selector before that turns it off for the task. On any failure the task keeps its model.
const autoPicks = new Map(); // chat id -> promise that settles once the model is decided
async function pickModel(chat, text, files) {
  const target = chat.autoModel;
  chat.autoModel = null;
  const prompt =
    `Primer mensaje de una tarea para un asistente de programación (Claude Code) en el proyecto ${chat.project}:\n\n` +
    `${short(text, 3000) || "(sin texto)"}${files.length ? `\n\n(Adjunta ${files.length} archivo(s): ${files.map((f) => f.name).join(", ")})` : ""}\n\n` +
    `¿Es trabajo rutinario? Rutinario: renombrar, tests sencillos, documentación, comentarios, traducciones, erratas, ` +
    `cambios pequeños y bien acotados, preguntas rápidas sobre el código, comandos de git. ` +
    `No rutinario: diseñar o planificar, depurar un fallo de causa desconocida, refactorizar varias partes, ` +
    `funcionalidades nuevas, seguridad, rendimiento, revisiones de código, o si no está claro. Responde solo RUTINA o COMPLEJA.`;
  let out = "";
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 15_000);
    const q = query({
      prompt,
      options: {
        cwd: os.tmpdir(), model: TITLE_MODEL, tools: [], maxTurns: 1, settingSources: [], persistSession: false,
        systemPrompt: "Clasificas tareas de programación. Respondes solo RUTINA o COMPLEJA.",
        pathToClaudeCodeExecutable: CLAUDE, abortController: ac,
      },
    });
    for await (const m of q) {
      if (m.type === "result") {
        if (m.subtype === "success") out = String(m.result || "");
        const cost = Number(m.total_cost_usd) || 0;
        if (cost) addSpend(cost);
      }
    }
    clearTimeout(timer);
  } catch {
    // Not worth an error: the task just keeps its model.
  }
  if (!chats.has(chat.id) || !/^\W*rutina/i.test(out.trim())) return;
  const all = await listModels().catch(() => modelsCache.data || []);
  const nameOf = (v) => (v ? all.find((m) => m.value === v)?.displayName || v
    : all.find((m) => m.value === "default")?.description?.split(" · ")[0] || L("el de siempre"));
  const name = nameOf(target);
  if (chat.autoAccept) {
    chat.modelPref = target;
    return touch(chat, { t: "system", icon: "zap", text: L("Modelo: {m} (automático: parece trabajo rutinario; cámbialo abajo si hace falta)", { m: name }) });
  }
  // Ask first: a card over the composer with a short countdown. No answer in time = the task keeps its model.
  chat.modelOffer = { id: crypto.randomUUID(), model: target, name, from: nameOf(chat.modelPref), ms: OFFER_MS };
  touch(chat);
  const accepted = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), OFFER_MS);
    offerWaits.set(chat.id, (v) => { clearTimeout(timer); resolve(v); });
  });
  offerWaits.delete(chat.id);
  chat.modelOffer = null;
  if (!chats.has(chat.id)) return;
  if (accepted) { chat.modelPref = target; touch(chat, { t: "system", icon: "zap", text: L("Modelo: {m} (aceptaste el cambio: parece trabajo rutinario)", { m: name }) }); }
  else touch(chat, { t: "system", icon: "cpu", text: L("Sigue con {m}", { m: nameOf(chat.modelPref) }) });
}
const OFFER_MS = 10_000;
const offerWaits = new Map(); // chat id -> settle(accepted) of the model switch offered to the user

// The message reaches Claude: its session starts (or wakes) here.
// With a shared document, a session that starts first checks it is up to date (waiting a few seconds at most);
// messages sent meanwhile wait in line behind it, in order.
const contextWaits = new Map(); // chat id -> promise of the messages waiting for the check
function deliver(chat, content, uuid) {
  if (!chats.has(chat.id)) return;
  const url = sharedDoc(chat.project);
  if (!runtime.has(chat.id) && (contextWaits.has(chat.id) || url)) {
    const before = contextWaits.get(chat.id) || projectContext.fresh(chat.project, url).then((r) => {
      const st = projectContext.status(chat.project);
      if (r.ok) touch(chat, { t: "system", icon: "file", text: L("Contexto compartido al día: {n} fuentes de «{t}»", { n: st.sources, t: st.title }) });
      else touch(chat, { t: "system", icon: "alert", text: st.checkedAt ? L("Contexto compartido: no se pudo comprobar ({e}). Claude usa la copia local de {d}.", { e: r.error, d: new Date(st.checkedAt).toLocaleString(uiLang) }) : L("Contexto compartido: no se pudo descargar ({e})", { e: r.error }) });
    }).catch(() => {});
    const next = before.then(() => deliverNow(chat, content, uuid));
    contextWaits.set(chat.id, next);
    next.finally(() => { if (contextWaits.get(chat.id) === next) contextWaits.delete(chat.id); });
    return;
  }
  deliverNow(chat, content, uuid);
}
function deliverNow(chat, content, uuid) {
  if (!chats.has(chat.id)) return;
  const rt = runtime.get(chat.id) || startRuntime(chat);
  if (rt.retired) { rt.retired.push([content, uuid]); return; }
  clearTimeout(rt.idleTimer);
  rt.input.push(content, uuid);
}

function send(chat, text, files = []) {
  chat.draft = null; // a draft left by a link (see draftOf) is gone once something is sent
  if (chat.autoModel && !chat.sdkSessionId && !runtime.has(chat.id) && !autoPicks.has(chat.id)) {
    autoPicks.set(chat.id, pickModel(chat, text, files).finally(() => autoPicks.delete(chat.id)));
  }
  // Sent while Claude works: it waits in Claude Code's queue, and can still be taken back (POST …/unsend) until Claude reads it.
  const queued = chat.status !== "idle";
  // From here on, what changes is this turn's; a turn cut short before its check keeps its own start.
  if (!queued && !chat.work?.pending) (chat.work ||= {}).since = Date.now();
  const uuid = crypto.randomUUID();
  chat.asks.push({ ts: Date.now(), text, uuid });
  // A new message from the person: Claude gets its full number of tries at the quality standards again.
  if (chat.quality) { chat.quality.attempts = 0; chat.quality.gaveUp = false; chat.quality.blockedSig = null; }
  if (!chat.title) chat.title = short(text || files.map((f) => f.name).join(", "), 70);
  chat.status = chat.pending ? "waiting" : "working";
  if (!chat.activity || chat.awaitingAgents) { chat.activity = L("Pensando"); chat.activityIcon = "sync"; }
  chat.awaitingAgents = false;
  // uuid: what "Deshacer desde aquí" rewinds to; prev: the last message before it, where "Bifurcar desde aquí" cuts.
  chat.suggestion = null;
  let content = text;
  if (files.length) {
    // Images go in as images (Claude sees them); every file also goes by its path, so Claude can open it with its tools.
    const list = files.map((f) => "- " + f.path).join("\n");
    content = [
      ...files.filter((f) => f.image && f.size <= IMAGE_MAX).map((f) => ({ type: "image", source: { type: "base64", media_type: IMAGE_TYPES[path.extname(f.path).toLowerCase()], data: fs.readFileSync(f.path).toString("base64") } })),
      { type: "text", text: (text ? text + "\n\n" : "") + L("Archivos adjuntos:") + "\n" + list },
    ];
  }
  // While the model is being chosen, later messages wait behind it, in order.
  const pick = autoPicks.get(chat.id);
  if (pick) {
    chat.activity = L("Eligiendo modelo"); chat.activityIcon = "sync";
    held.set(uuid, chat.id);
    pick.then(() => {
      if (!held.delete(uuid)) return; // taken back meanwhile
      if (chat.activity === L("Eligiendo modelo")) chat.activity = L("Pensando");
      deliver(chat, content, uuid);
    });
  } else deliver(chat, content, uuid);
  touch(chat, { t: "user", text, uuid, prev: chat.lastUuid || null, ...(queued && { id: uuid, queued: true }), ...(files.length && { files: files.map(({ path: p, name, image }) => ({ path: p, name, image })) }) });
}
const held = new Map(); // uuid -> chat id: messages waiting in the panel while the model is chosen

// Changes a log entry already on screen (it needs an id): the open task redraws just that row.
function setEntry(chat, entry, fields) {
  Object.assign(entry, fields);
  save(chat);
  broadcast({ type: "chat", chat: summary(chat), update: { id: entry.id, ...fields } });
}
function pickedUp(chat, uuid) {
  const at = chat.log.findIndex((e) => e.t === "user" && e.uuid === uuid);
  if (at < 0) return;
  for (let i = 0; i <= at; i++) if (chat.log[i].queued) setEntry(chat, chat.log[i], { queued: false });
}
// A queued message that will not reach Claude: marked "not sent", and gone from the list of what you asked.
function unsent(chat, entry) {
  setEntry(chat, entry, { queued: false, cancelled: true });
  chat.asks = chat.asks.filter((a) => a.uuid !== entry.uuid);
}
// Takes back one queued message: true if Claude will not see it.
async function unsend(chat, entry) {
  if (held.get(entry.uuid) === chat.id) { held.delete(entry.uuid); return true; }
  const rt = runtime.get(chat.id);
  if (rt?.input.drop(entry.uuid)) return true;
  return rt ? await rt.q.cancelAsyncMessage(entry.uuid).catch(() => false) : false;
}

// A new task's first message (with whatever was pasted), or nothing yet.
// Unsent text for a new task, left in its message box for the person to read, change and send. Nothing is sent.
// Comes from the "#drafts=" link the page confirms first (importDrafts in index.html).
const DRAFT_MAX = 150_000;
function draftOf(body) {
  return typeof body.draft === "string" && body.draft.trim() ? { draft: body.draft.slice(0, DRAFT_MAX) } : {};
}

function startWith(chat, body) {
  const text = String(body.text || "").trim(), files = attachmentsOf(body.files);
  if (text || files.length) send(chat, text, files);
  else touch(chat);
  planTicket(chat);
  planQa(chat);
}

// Claude in Chrome per task; a task that never chose follows Claude Code's own default (/chrome in the terminal).
function chromeOn(chat) {
  if (typeof chat.chrome === "boolean") return chat.chrome;
  if (Date.now() - chromeDefault.t > 30_000) chromeDefault = { t: Date.now(), on: readJSON(path.join(os.homedir(), ".claude.json"), {}).claudeInChromeDefaultEnabled === true };
  return chromeDefault.on;
}
let chromeDefault = { t: 0, on: false };

// The Jira issue a task works on ("Dar a Claude"): shown in the list, the header and the Jira tab.
const jiraOf = (body) => (JIRA_ISSUE_RE.test(String(body.jiraKey || "")) ? { jiraKey: String(body.jiraKey) } : {});
// Older tasks have it only in their title ("KEY-1 · …") or branch, as in the page's jiraKeyOf.
const ticketOf = (c) => c.jiraKey || (c.title?.match(/^([A-Z][A-Z0-9_]{0,19}-\d{1,9}) · /) || c.worktree?.branch?.match(/^([A-Z][A-Z0-9_]{0,19}-\d{1,9})(?:-|$)/) || [])[1] || "";
// A QA task ("Probar (QA)"): the folder the panel wrote for it with /api/jira/qa, found again by its id (never a path from the page).
// "Que Claude haga el triaje": the backlog files the panel wrote, found again by their id. They ride in the same
// read-only extra folder as a QA task's material.
const triageOf = (body) => {
  const dir = body.triage ? triage.folderOf(String(body.triage)) : null;
  return dir ? { triage: String(body.triage), qaDir: dir } : {};
};
const qaOf = (body) => {
  const dir = body.qa ? qaTools().folderOf(String(body.qa)) : null;
  if (!dir) return {};
  // e2e tasks (write / run Playwright) use the same folders; their kind is read from the folder, not from the page.
  const mode = qaTools().modeOf(String(body.qa));
  return { qa: String(body.qa), qaDir: dir, ...(mode && mode !== "qa" && { qaKind: mode }) };
};
// A task started from "Estado del proyecto": the folder the panel wrote for it with /api/estado/prepare, found again by its id.
const estadoOf = (body) => {
  const dir = body.estado ? statusApi.folderOf(String(body.estado)) : null;
  return dir ? { estado: String(body.estado), estadoDir: dir } : {};
};
// What a task was opened for from the right panel ("Que lo arregle Claude" on a PR, a failed run, an alert…):
// keys like "gh:owner/repo#12". The panel finds the task again from that row, archived or not.
const SOURCE_RE = /^[\w.\/#:@-]{1,200}$/;
const sourcesOf = (body) => {
  const list = [...new Set((Array.isArray(body.sources) ? body.sources : []).map(String).filter((x) => SOURCE_RE.test(x)))].slice(0, 50);
  return list.length ? { sources: list } : {};
};
// Model and effort chosen for a task: kept on the chat, used when its session starts, changed live while it runs.
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const MODEL_RE = /^[\w.\-\[\]]{1,80}$/;
const modelOf = (body) => ({ ...(MODEL_RE.test(body.model || "") && { modelPref: body.model }), ...(EFFORTS.has(body.effort) && { effort: body.effort }),
  ...(MODEL_RE.test(body.autoModel || "") && body.autoModel !== body.model && { autoModel: body.autoModel, autoAccept: body.autoAccept === true }) });
// The models this Claude Code offers (as in /model), read once an hour from an idle process: no model call.
let modelsCache = { t: 0, data: null, inflight: null };
// Output styles of a folder (as /output-style lists them), from the running session or an idle probe (cached 10 min).
const stylesCache = new Map(); // cwd -> { t, data, inflight }
async function listStyles(cwd) {
  const rt = [...runtime.entries()].find(([id]) => chats.get(id)?.cwd === cwd)?.[1];
  let c = stylesCache.get(cwd);
  if (!c) stylesCache.set(cwd, (c = { t: 0, data: null, inflight: null }));
  if (c.data && Date.now() - c.t < 600_000) return c.data;
  c.inflight ||= (rt ? rt.q.initializationResult() : withProbe(cwd, (q) => q.initializationResult()))
    .then((r) => { c.data = { styles: r.available_output_styles || [], current: r.output_style || "" }; c.t = Date.now(); return c.data; })
    .finally(() => { c.inflight = null; });
  return c.inflight;
}

// /commands and skills of a folder, for the autocomplete in the box: from the running session, or an idle probe (cached 10 min).
const commandsCache = new Map(); // cwd -> { t, data, inflight }
async function listCommands(cwd) {
  const rt = [...runtime.entries()].find(([id]) => chats.get(id)?.cwd === cwd)?.[1];
  let c = commandsCache.get(cwd);
  if (!c) commandsCache.set(cwd, (c = { t: 0, data: null, inflight: null }));
  if (c.data && Date.now() - c.t < 600_000) return c.data;
  c.inflight ||= (rt ? rt.q.supportedCommands() : withProbe(cwd, (q) => q.supportedCommands()))
    .then((list) => { c.data = list.map(({ name, description, argumentHint, aliases }) => ({ name, description, argumentHint, aliases })); c.t = Date.now(); return c.data; })
    .finally(() => { c.inflight = null; });
  return c.inflight;
}
async function listModels() {
  if (modelsCache.data && Date.now() - modelsCache.t < 3600_000) return modelsCache.data;
  const c = modelsCache; // switching accounts starts another one
  c.inflight ||= withProbe(DEV, (q) => q.supportedModels())
    .then((m) => { c.data = m.map(({ value, resolvedModel, displayName, description, supportsEffort, supportedEffortLevels, supportsFastMode }) => ({ value, resolvedModel, displayName, description, supportsEffort, supportedEffortLevels, supportsFastMode })); c.t = Date.now(); return c.data; })
    .finally(() => { c.inflight = null; });
  return c.inflight;
}

function createChat(project, title, mode, extra = {}) {
  const id = crypto.randomUUID();
  const chat = {
    id, project: project.name, cwd: project.path, title: title || "",
    titleManual: !!title, // given by the person (form, Jira); automatic titles skip it
    mode: MODES.has(mode) ? mode : "default",
    created: Date.now(), updated: Date.now(), status: "idle", activity: "",
    costUsd: 0, asks: [], log: [], pending: null, archived: false,
    sdkSessionId: null, lastReply: "",
    ...extra,
  };
  chats.set(id, chat);
  save(chat);
  return chat;
}

// Branch, or why there is none: a folder outside git gets "", not git's error text.
// Cached per folder for 15 s and refreshed in the background, so the task list does not run
// two git commands per task on every load. `fresh` waits for a new read.
const gitStateCache = new Map(); // cwd -> { t, data, inflight }
async function readGitState(cwd) {
  const inside = await git(cwd, "rev-parse", "--is-inside-work-tree");
  if (!inside.ok || inside.out !== "true") return { isRepo: false, branch: "" };
  const b = await git(cwd, "branch", "--show-current");
  return { isRepo: true, branch: b.ok ? b.out : "" };
}
function gitState(cwd, fresh = false) {
  let c = gitStateCache.get(cwd);
  if (!c) gitStateCache.set(cwd, (c = { t: 0, data: null, inflight: null }));
  if (fresh || (!c.inflight && Date.now() - c.t > 15_000)) {
    const p = readGitState(cwd).then((data) => {
      if (c.inflight === p) { c.data = data; c.t = Date.now(); c.inflight = null; }
      return data;
    });
    c.inflight = p;
    if (fresh || !c.data) return p;
  }
  return c.data ? Promise.resolve(c.data) : c.inflight;
}
async function chatGit(chat, fresh = false) {
  const { repo } = locate(chat.cwd);
  const g = await gitState(chat.cwd, fresh);
  if (!g.isRepo) {
    // Offer `git init` only in a project folder directly under ~/dev, never in ~/dev itself,
    // and never at the root of a workspace: a repo there would wrap the repos inside it.
    const ws = projects().some((p) => p.workspace && p.path === chat.cwd);
    return { branch: "", isRepo: false, repo, canInit: !ws && path.dirname(chat.cwd) === DEV && fs.existsSync(chat.cwd) };
  }
  return { branch: g.branch, isRepo: true, repo, canInit: false };
}

// Git from the header: status, fetch, pull (fast-forward only), push (never forced), switch or create a branch.
// `where` gives the folder: one of the repos of a task (`chat`), or of a project open with no task.
async function gitAction(res, body, where, chat = null) {
  let cwd;
  try { cwd = where(); } catch (e) { return sendJSON(res, 400, { error: e.message }); }
  const op = String(body.op || "status");
  const g = (...a) => gitLong(cwd, ...a);
  const st = async () => {
    const [br, up, dirty, list] = await Promise.all([
      git(cwd, "branch", "--show-current"),
      git(cwd, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"),
      // Only tracked files: untracked ones (e.g. .claude/worktrees/) don't stop a switch; git itself refuses if one would be overwritten.
      git(cwd, "status", "--porcelain", "--untracked-files=no"),
      git(cwd, "for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"),
    ]);
    if (!br.ok) throw new Error(L("Aquí no hay un repositorio git"));
    let ahead = 0, behind = 0;
    if (up.ok) {
      const c = await git(cwd, "rev-list", "--left-right", "--count", "HEAD...@{u}");
      if (c.ok) [ahead, behind] = c.out.split(/\s+/).map(Number);
    }
    return { branch: br.out, upstream: up.ok ? up.out : "", ahead, behind, changes: dirty.ok && dirty.out ? dirty.out.split("\n").length : 0, branches: list.ok ? list.out.split("\n").filter(Boolean).slice(0, 30) : [] };
  };
  try {
    if (op === "status") {
      const s = await st();
      // Git moved on outside the panel (Claude, the terminal): the cached branch of the task list is stale.
      if (gitStateCache.get(cwd)?.data?.branch !== s.branch) gitStateCache.delete(cwd);
      return sendJSON(res, 200, s);
    }
        if (chat && runtime.has(chat.id) && chat.status !== "idle") return sendJSON(res, 409, { error: L("Está trabajando. Espera a que termine o párala.") });
    const before = await st();
    let note;
    if (op === "fetch") { await g("fetch", "--prune"); note = L("Fetch hecho"); }
    else if (op === "pull") {
      if (!before.upstream) throw new Error(L("La rama {b} no sigue ninguna rama remota", { b: before.branch }));
      await g("pull", "--ff-only"); note = L("Pull de {u}", { u: before.upstream });
    } else if (op === "push") {
      if (!before.branch) throw new Error(L("No estás en ninguna rama"));
      await (before.upstream ? g("push") : g("push", "-u", "origin", before.branch)); note = L("Push de {b}", { b: before.branch });
    } else if (op === "switch" || op === "create") {
      const b = String(body.branch || "").trim();
      if (!b || b.startsWith("-") || !(await git(cwd, "check-ref-format", "--branch", b)).ok) throw new Error(L("Nombre de rama no válido"));
      // Uncommitted changes: the person chooses to take them along (plain git switch, which refuses on conflict) or to stash them.
      const keep = before.changes ? String(body.with || "") : "";
      if (before.changes && !["carry", "stash", "discard"].includes(keep)) throw new Error(L("Hay {n} cambios sin commit: elige si te los llevas a la otra rama o los guardas en stash", { n: before.changes }));
      // Another task working in the same folder would have its files changed under it.
      const busy = [...chats.values()].some((c) => c.id !== chat?.id && !c.archived && (c.cwd === cwd || Object.values(c.repoWork || {}).some((w) => w.dir === cwd)) && runtime.has(c.id) && c.status !== "idle");
      if (busy) throw new Error(L("Otra tarea está trabajando en esta carpeta. Espera a que termine."));
      // A branch can only be in one folder at a time (git worktrees): say where, before stashing or discarding anything.
      if (op === "switch") {
        const wl = (await git(cwd, "worktree", "list", "--porcelain")).out.split("\n\n");
        const other = wl.map((blk) => ({ dir: (blk.match(/^worktree (.+)$/m) || [])[1], br: (blk.match(/^branch refs\/heads\/(.+)$/m) || [])[1] }))
          .find((w) => w.br === b && w.dir && path.resolve(w.dir) !== path.resolve(cwd));
        if (other) throw new Error(L("{b} ya está abierta en otra carpeta ({d}). Una rama solo puede estar en una carpeta a la vez: trabaja allí o crea otra rama aquí.", { b, d: other.dir.replace(os.homedir(), "~") }));
      }
      if (keep === "stash") await g("stash", "push", "-m", `panel: ${before.branch || "HEAD"} antes de ir a ${b}`);
      // Discard: only tracked files go back to the last commit; untracked files are left alone.
      if (keep === "discard") await g("reset", "--hard", "HEAD");
      try { await (op === "create" ? g("switch", "-c", b) : g("switch", b)); }
      catch (e) { if (keep === "stash") await g("stash", "pop").catch(() => {}); throw e; }
      note = keep === "stash" ? L("Ahora en {b}. Tus cambios están en el stash (git stash pop para recuperarlos)", { b })
        : keep === "carry" ? L("Ahora en {b}, con tus cambios sin commit", { b })
        : keep === "discard" ? L("Cambios descartados. Ahora en {b}", { b }) : L("Ahora en {b}", { b });
      invalidateGit();
    } else return sendJSON(res, 400, { error: "op" });
    if (chat) touch(chat, { t: "system", icon: "git-branch", text: String(body.repo || "") ? `${body.repo}: ${note}` : note });
    return sendJSON(res, 200, { ok: true, note, ...(await st()) });
  } catch (e) {
    return sendJSON(res, 409, { error: "git: " + short(e.message, 400) });
  }
}

// ---------- the header's repo bar ----------
// One entry per repo the task works in (plus the one in view): its branch, what is not pushed or committed, the
// branch's PR and how many standards it has. `full` also asks GitHub; without it only git is read, which is instant.
const openPrs = (repo) => ghCached("prs:" + repo, 20_000, () => ghJSON(["pr", "list", "-R", repo, "--state", "open", "--limit", "30", "--json",
  "number,title,headRefName,baseRefName,author,isDraft,url,reviewDecision,mergeStateStatus,statusCheckRollup,additions,deletions,changedFiles,updatedAt"]));
async function repoBar(project, chat, picked, full) {
  const proj = (await projectsNow()).find((p) => p.name === project);
  if (!proj) throw new Error(L("Proyecto desconocido"));
  const names = proj.workspace ? proj.repos.map((r) => r.name) : [""], known = (n) => !!n && names.includes(n);
  if (chat) qualityScopes(chat); // a task from before this existed: finds where it worked
  const home = chat ? homeRepo(chat) : "";
  const working = [home, ...Object.keys(chat?.repoWork || {})].filter((n, i, all) => known(n) && all.indexOf(n) === i);
  const active = !proj.workspace ? "" : [chat?.activeRepo, working[0], picked, names[0]].find(known) || "";
  const shown = !proj.workspace ? [""] : known(active) && !working.includes(active) ? [...working, active] : working;
  const one = async (name) => {
    const cwd = chat ? repoDir(chat, name) : projectTarget(project, name).target?.path || proj.path;
    const st = await git(cwd, "status", "--porcelain=v2", "--branch", "--untracked-files=no");
    const out = { name, label: name || proj.name, isRepo: st.ok, working: !proj.workspace || working.includes(name), ...parseStatus(st.ok ? st.out : ""), standards: 0,
      copy: cwd !== (proj.workspace ? proj.repos.find((r) => r.name === name)?.path : proj.path) };
    try { out.standards = quality.standardsFor(cwd, qualityPrefs.standards).all.length; } catch {}
    if (!full || !st.ok) return out;
    try {
      const r = await projectRepo(project, name);
      if (!r) return { ...out, github: null };
      const open = await openPrs(r.repo);
      let pr = open.find((p) => p.headRefName === out.branch);
      if (pr) pr = { ...pr, state: "OPEN" };
      else if (out.branch && out.branch !== r.defaultBranch)
        pr = branchPr(await ghCached(`prb:${r.repo}:${out.branch}`, 60_000, () => ghJSON(["pr", "list", "-R", r.repo, "--head", out.branch, "--state", "all", "--limit", "5", "--json", "number,title,url,state,isDraft,reviewDecision,mergeStateStatus"])));
      return { ...out, github: { repo: r.repo, defaultBranch: r.defaultBranch, open: open.length }, pr: pr && {
        number: pr.number, title: pr.title, url: pr.url, state: pr.state, draft: pr.isDraft, review: pr.reviewDecision || "", merge: pr.mergeStateStatus || "", checks: checkSummary(pr.statusCheckRollup || undefined) } };
    } catch (e) { return { ...out, ghError: short(e.message, 200) }; }
  };
  return { project, workspace: !!proj.workspace, home, active, repos: await Promise.all(shown.map(one)),
    all: proj.workspace ? proj.repos.map((r) => ({ name: r.name, branch: r.branch })) : [] };
}

// ---------- plan usage (same data as /usage) ----------

let usageCache = { t: 0, data: null, inflight: null };
async function planUsage() {
  account.check();
  const c = usageCache; // switching accounts starts another one, so a late answer about the old account is not kept
  if (c.data && Date.now() - c.t < 60_000) return c.data;
  if (c.inflight) return c.inflight;
  c.inflight = (async () => {
    // Only a session of the current account: one started before switching answers with the old account's limits.
    const live = [...runtime.values()].find((r) => r.q && !r.retired && r.account === account.key());
    let q = live?.q, ac = null, wake = null;
    if (!q) {
      // No task open: start an idle Claude Code process just to ask; no model call is made.
      ac = new AbortController();
      const never = { async *[Symbol.asyncIterator]() { await new Promise((r) => (wake = r)); } };
      q = query({ prompt: never, options: { cwd: DEV, pathToClaudeCodeExecutable: CLAUDE, settingSources: [], abortController: ac } });
    }
    try {
      const u = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
      const rl = u.rate_limits || {};
      const win = (w) => (w ? { pct: w.utilization_precise ?? w.utilization, resetsAt: w.resets_at } : null);
      c.data = {
        available: !!u.rate_limits_available, plan: u.subscription_type,
        fiveHour: win(rl.five_hour), sevenDay: win(rl.seven_day),
        meter: rl.meter || { warning: 75, critical: 90 },
      };
      c.t = Date.now();
    } finally {
      wake?.();
      ac?.abort();
    }
    return c.data;
  })().finally(() => (c.inflight = null));
  return c.inflight;
}

// ---------- another Claude account ----------

// Signing in with another account (/login, here or in a terminal) leaves everything read with the old one out of date:
// plan limits, models, the account's MCP connectors and the sessions already open.
const ACCOUNT_FILE = path.join(DATA, "account.json"); // { key }: the account of the last run, hashed
function forgetAccount() {
  writeJSON(ACCOUNT_FILE, { key: account.key() });
  usageCache = { t: 0, data: null, inflight: null };
  modelsCache = { t: 0, data: null, inflight: null };
  mcpAllCache = null;
  for (const c of [catalogCache, commandsCache, stylesCache]) c.clear();
  for (const chat of chats.values()) {
    retireStale(chat);
    if (!chat.planLimit) continue;
    chat.planLimit = null;
    save(chat);
    broadcast({ type: "chat", chat: summary(chat) });
  }
}
const account = createAccount({ home: os.homedir(), onChange: ({ signedIn }) => { forgetAccount(); broadcast({ type: "account", signedIn }); } });
if (readJSON(ACCOUNT_FILE, {}).key !== account.key()) forgetAccount(); // switched while the panel was closed
setInterval(() => account.check(), 3000).unref();

// ---------- Jira (REST API with the person's own API token) ----------

// {"site":"acme.atlassian.net","email":"you@example.com","token":"..."}; kept out of the repo, chmod 600.
const JIRA_CONFIG = path.join(os.homedir(), ".config/claude-panel/jira.json");
const JIRA_LINKS_FILE = path.join(DATA, "jira-links.json"); // panel project name -> Jira project key
const jiraLinks = readJSON(JIRA_LINKS_FILE, {});
// Requests, their short cache, creation and the project overview live in jira.mjs (tested with a fake fetch).
const jiraApi = createJira({ L, configPath: JIRA_CONFIG, teamFlow: (key) => flowOfKey(key) });
const jiraCache = jiraApi.cache; // url -> { t, data }
const jira = jiraApi.request, jiraCached = jiraApi.cached;

const triage = createTriage({ jira: jiraApi, dir: TRIAGE_DIR, L });
// The team's board (Preferences → Equipo): where triage looks. Defaults to nothing until someone picks it.
const teamBoard = () => (BOARD_ID_RE.test(String(panelConfig.teamBoard?.id || "")) ? panelConfig.teamBoard : null);
// The board a team's document gives, on this person's own Jira site only. A project uses its team's, else the one above.
const boardOf = (t) => { const b = t?.config?.board; return b && BOARD_ID_RE.test(b.id) && b.host === jiraConfig()?.site.toLowerCase() ? { id: b.id, name: "" } : null; };
const boardFor = (project) => boardOf(teamFor(project)) || teamBoard();
// The team's triage skill, if its document has one (a heading with "triaje" / "triage").
const triageSkill = (project) => {
  const t = teamFor(project), s = t?.plugin && skillsFor(t.skills || [], myRole()).find((x) => /triaj|triage/i.test(x.name));
  return s ? `${t.plugin}:${s.name}` : "";
};
function jiraConfig() {
  const c = readJSON(JIRA_CONFIG, null);
  if (!c?.site || !c?.email || !c?.token) return null;
  const site = String(c.site).replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return /^[A-Za-z0-9.-]+\.atlassian\.net$/.test(site) ? { ...c, site } : null;
}

const issueRow = (cfg, i) => ({
  key: i.key,
  summary: i.fields?.summary || "",
  status: i.fields?.status?.name || "?",
  category: i.fields?.status?.statusCategory?.key || "new", // new | indeterminate | done
  priority: i.fields?.priority?.name || "",
  type: i.fields?.issuetype?.name || "",
  assignee: i.fields?.assignee?.displayName || "",
  url: `https://${cfg.site}/browse/${i.key}`,
});

// Everything the right-hand Jira box needs for one panel project.
// Text for a JQL string literal: backslashes and quotes escaped, no line breaks.
const jqlText = (s) => String(s).replace(/[\r\n]+/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const JIRA_CAT_ID = { new: 2, indeterminate: 4, done: 3 }; // statusCategory ids: To Do, In Progress, Done (same on every site and language)
// Filters on top of the list: text (summary, description, comments, or an issue key), an epic, and a status category.
function jiraFilters({ q = "", epic = "", cat = "" } = {}) {
  const out = [];
  const raw = String(q).trim().slice(0, 100);
  // `text ~` is a Lucene search: + - & | ! ( ) { } [ ] ^ ~ * ? \ : " would be operators (and "UM-12" a syntax error).
  const words = raw.replace(/[+\-&|!(){}[\]^~*?\\:"/]+/g, " ").replace(/\s+/g, " ").trim();
  const key = raw.toUpperCase();
  if (JIRA_ISSUE_RE.test(key)) out.push(`(key = "${key}"` + (words ? ` OR text ~ "${jqlText(words)}"` : "") + ")");
  else if (words) out.push(`text ~ "${jqlText(words)}"`);
  if (JIRA_ISSUE_RE.test(epic)) out.push(`parent = "${epic}"`);
  if (JIRA_CAT_ID[cat]) out.push(`statusCategory = ${JIRA_CAT_ID[cat]}`);
  return out;
}
async function jiraForProject(projectName, scope, sprint, fresh, filters = {}) {
  const cfg = jiraConfig();
  if (!cfg) return { configured: false, configPath: JIRA_CONFIG };
  if (fresh) jiraCache.clear();
  const key = jiraLinks[projectName];
  if (!key) {
    const list = await jiraCached(cfg, "/rest/api/3/project/search?maxResults=100&orderBy=name", 300_000);
    return { configured: true, site: cfg.site, linked: null, projects: (list.values || []).map((p) => ({ key: p.key, name: p.name })) };
  }
  // A project can show up in several boards (other projects' boards may pull it in through their filter):
  // prefer the one that belongs to this project.
  const boards = await jiraCached(cfg, `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(key)}&maxResults=50`, 600_000).catch(() => ({}));
  const board = boards.values?.find((b) => b.location?.projectKey === key) || boards.values?.[0];
  // Current sprint = the board's active one. openSprints() would also bring the future ones.
  // Scrum and team-managed ("simple") boards can both have sprints; kanban ones answer with an error.
  let active = [];
  if (sprint) {
    const r = board && await jiraCached(cfg, `/rest/agile/1.0/board/${board.id}/sprint?state=active`, 60_000).catch(() => null);
    if (!r) throw new Error(L("El tablero de {k} no tiene sprints", { k: key }));
    active = r.values || [];
  }
  const sprintIds = active.map((x) => x.id);
  // The current sprint shows everything in it, closed included; otherwise only what is still open.
  const extra = jiraFilters(filters);
  // Outside the sprint only what is still open, unless a status was picked (Hechas included).
  // An epic of another Jira project (the document can list some) brings its own tickets.
  const away = JIRA_ISSUE_RE.test(filters.epic || "") && !filters.epic.startsWith(key + "-");
  const jql = (away ? `parent = "${filters.epic}"` : `project = "${key}"`) + (sprint || JIRA_CAT_ID[filters.cat] ? "" : " AND statusCategory != Done") + (scope === "mine" ? " AND assignee = currentUser()" : "") +
    (sprint ? ` AND sprint in (${sprintIds.join(",")})` : "") + extra.map((x) => " AND " + x).join("") + " ORDER BY statusCategory DESC, rank ASC";
  // Open epics, for the epic filter. "Epic" is the type's name in JQL whatever the site's language; no epics → no filter.
  const epicsP = jiraCached(cfg, "/rest/api/3/search/jql", 300_000, { jql: `project = "${key}" AND issuetype = Epic AND statusCategory != Done ORDER BY rank ASC`, maxResults: 50, fields: ["summary"] })
    .then((r) => (r.issues || []).map((i) => ({ key: i.key, summary: i.fields?.summary || "" }))).catch(() => []);
  // The document's epics too, closed or from other Jira projects, after the open ones.
  const listed = docEpics(projectName).slice(0, 100);
  const docP = !listed.length ? [] : jiraCached(cfg, "/rest/api/3/search/jql", 300_000, { jql: `key in (${listed.join(", ")})`, maxResults: 100, fields: ["summary"] })
    .then((r) => (r.issues || []).map((i) => ({ key: i.key, summary: i.fields?.summary || "" }))).catch(() => []);
  // The groups go in the order of the board's columns: the team's board, else the project's.
  const orderP = jiraApi.order(cfg, away ? filters.epic.replace(/-\d+$/, "") : key, [boardFor(projectName)?.id, board?.id].filter(Boolean)).catch(() => []);
  const found = sprint && !sprintIds.length ? { issues: [] } // no sprint running
    : await jiraCached(cfg, "/rest/api/3/search/jql", 30_000, { jql, maxResults: sprint ? 100 : 50, fields: ["summary", "status", "priority", "issuetype", "assignee"] });
  const base = `https://${cfg.site}/jira/software/projects/${key}`;
  return {
    configured: true, site: cfg.site, linked: key,
    boardUrl: board ? `${base}/boards/${board.id}` : `https://${cfg.site}/browse/${key}`,
    backlogUrl: board && board.type === "scrum" ? `${base}/boards/${board.id}/backlog` : null,
    // Epics (and anything above them) are containers, not work to pick up: leave them out of the list.
    issues: (found.issues || []).filter((i) => !(i.fields?.issuetype?.hierarchyLevel > 0)).map((i) => issueRow(cfg, i)),
    epics: [...new Map([...(await epicsP), ...(await docP)].map((e) => [e.key, e])).values()], filtered: extra.length > 0, more: !!found.nextPageToken,
    sprints: active.map((x) => ({ name: x.name, end: x.endDate || null })), order: await orderP,
  };
}

// Creates an issue in the project's linked Jira project, assigned to you; optionally of a type and under an epic.
async function jiraCreate(projectName, summary, description, { typeId = "", epic = "" } = {}) {
  const cfg = jiraConfig();
  const key = jiraLinks[projectName];
  if (!cfg || !key) throw new Error(L("Este proyecto no tiene Jira vinculado"));
  return jiraApi.create(cfg, key, { summary, description, typeId, epic });
}

// The workflow the panel follows for a project, for everyone to see: its steps, where it comes from and, when there is
// none for this project, what the panel does instead.
async function jiraFlow(projectName) {
  const cfg = jiraConfig(), key = cfg ? jiraLinks[projectName] || null : null, flow = teamFlow(projectName), own = projectTeams.get(projectName);
  const doc = own ? { url: own.url, title: own.title, checkedAt: projectContext.status(projectName).checkedAt, section: flow?.title || "" } : panelConfig.teamDoc ? { url: panelConfig.teamDoc, title: team?.url === panelConfig.teamDoc ? team.title : "", checkedAt: team?.url === panelConfig.teamDoc ? team.checkedAt : 0, section: flow?.title || "" } : null;
  if (!key) return { linked: null, doc };
  const on = flow ? await jiraApi.flowFor(cfg, key) : null;
  if (on) return { linked: key, doc, steps: flowSteps(on), missing: on.missing, extra: on.extra };
  const after = (await jiraApi.statuses(cfg, key)).filter((s) => s.category !== "done" && AFTER_MERGE.has(kindOf(s.name))).map((s) => s.name);
  return { linked: key, doc, defined: !!flow, after };
}

const docEpics = (project) => (sharedDoc(project) ? projectContext.epics(project) : []);
// A project with no Jira yet takes the one its document's epics belong to (the most common, if there are several).
function linkJiraFromDoc(project) {
  if (jiraLinks[project] || !jiraConfig()) return;
  const n = new Map();
  for (const k of docEpics(project)) { const p = k.replace(/-\d+$/, ""); n.set(p, (n.get(p) || 0) + 1); }
  const key = [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!key) return;
  jiraLinks[project] = key;
  writeJSON(JIRA_LINKS_FILE, jiraLinks);
}

// Proyecto tab: blockers, epics with progress and QA of the linked Jira project, for QA, product and EMs.
async function jiraOverview(projectName, fresh) {
  const cfg = jiraConfig();
  if (!cfg) return { configured: false };
  const key = jiraLinks[projectName];
  if (!key) return { configured: true, linked: null };
  if (fresh) jiraCache.clear();
  const [o, repos] = await Promise.all([jiraApi.overview(cfg, key, { docEpics: docEpics(projectName) }), projectRepos(projectName)]);
  return { configured: true, ...o, qa: await qaByPrs(o.qa, repos) };
}

// Assign to me and move to "in progress" (the team's workflow decides which; never backwards).
async function jiraStart(issueKey) {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("Jira no está configurado"));
  const me = await jiraCached(cfg, "/rest/api/3/myself", 3_600_000);
  await jira(cfg, "PUT", `/rest/api/3/issue/${issueKey}/assignee`, { accountId: me.accountId });
  const r = await jiraApi.start(cfg, issueKey);
  jiraCache.clear();
  // Where it goes once its PR is open, for the message that starts Claude's task.
  return { ...r, review: await jiraApi.reviewPlan(cfg, issueKey.replace(/-\d+$/, "")).catch(() => null) };
}

// The statuses an issue can move to from where it is now (Jira workflows decide which).
async function jiraTransitions(issueKey) {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("Jira no está configurado"));
  return jiraApi.transitions(cfg, issueKey);
}
async function jiraTransition(issueKey, id) {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("Jira no está configurado"));
  const t = (await jiraTransitions(issueKey)).find((x) => x.id === id);
  if (!t) throw new Error(L("Ese cambio de estado ya no está disponible"));
  await jira(cfg, "POST", `/rest/api/3/issue/${issueKey}/transitions`, { transition: { id } });
  jiraCache.clear();
  return { status: t.to, category: t.category };
}

// "Probar (QA)": reads (never writes) the issue, its comments and its PRs and writes them as Markdown for a QA task.
function qaTools(cfg = jiraConfig()) {
  return createQa({ dir: QA_DIR, site: cfg?.site || "", L, jira: (apiPath) => jira(cfg, "GET", apiPath), gh: (args) => gh(args) });
}
// GitHub repos (owner/name) to search: the task's repo, or every repo of a workspace.
async function qaRepos(projectName, repo) {
  const { proj, target } = projectTarget(projectName, repo);
  const names = target ? [target === proj ? "" : target.name] : (proj.repos || []).map((r) => r.name);
  return (await Promise.all(names.map((n) => projectRepo(projectName, n).catch(() => null)))).map((r) => r?.repo).filter(Boolean);
}
async function jiraQa(projectName, repo, key, mode = "qa") {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("Jira no está configurado"));
  // GitHub repos to search when Jira's development panel has no PRs: the task's repo, or every repo of a workspace.
  const repos = await qaRepos(projectName, repo);
  // Playwright configs and the person's testing skills, mentioned to Claude (paths inside each repo, never from the page).
  // "Probar (QA)" doesn't wait for a catalog nobody asked for yet: it uses it only when it's already there.
  const setup = await qaSetup(projectName, mode === "qa" ? { cachedOnly: true } : { wait: 8000 }).catch(() => ({ playwright: [], skills: [] }));
  if (mode !== "qa" && !setup.playwright.length) throw new Error(L("Este proyecto no tiene configuración de Playwright"));
  return qaTools(cfg).gather(key, { repos, mode, playwright: setup.playwright, skills: setup.skills.filter((x) => x.enabled).map((x) => x.name), team: parseQaPlan(teamFor(projectName)?.skills || []) });
}

// ---------- "Listo para probar" and Playwright for QA (readiness.mjs) ----------
// Read only: Jira's search (cached 60 s, like the rest of the tab), its development panel and `gh`.
const readiness = createReadiness({
  search: (body) => { const cfg = jiraConfig(); if (!cfg) throw new Error(L("Jira no está configurado")); return jiraCached(cfg, "/rest/api/3/search/jql", 60_000, body); },
  devPrs: (id) => qaTools().linkedPrs(id),
  flowFor: async (key) => { const cfg = jiraConfig(); return cfg ? jiraApi.flowFor(cfg, key) : null; },
  gh: (args) => gh(args),
});
async function jiraReady(projectName, keys, fresh) {
  if (!jiraConfig()) throw new Error(L("Jira no está configurado"));
  const repos = await qaRepos(projectName, "");
  return readiness.forIssues(keys, { repos, fresh });
}
// Where the project's Playwright configs are (its repo, or each repo of a workspace) and its testing skills and plugins.
// The tool catalog needs an idle Claude Code (no model call), cached 10 min; `wait` caps how long to wait for it.
async function qaSetup(projectName, { wait = 0, cachedOnly = false } = {}) {
  const proj = projects().find((p) => p.name === projectName);
  if (!proj) throw new Error(L("Proyecto desconocido"));
  const dirs = proj.workspace ? proj.repos.filter((r) => !r.worktreeOf).map((r) => ({ name: r.name, path: r.path })) : [{ name: "", path: proj.path }];
  const playwright = dirs.flatMap((d) => findPlaywright([d.path]).map((x) => ({ repo: d.name, config: x.config })));
  let cat = null, catError = "";
  if (cachedOnly && !catalogCache.has(proj.path)) return { playwright, ...testingTools(null) };
  const p = toolCatalog(proj.name).catch((e) => { catError = short(e.message, 200); return null; });
  cat = wait ? await Promise.race([p, new Promise((r) => setTimeout(() => r(null), wait))]) : await p;
  return { playwright, ...testingTools(cat), ...(catError && { toolsError: catError }) };
}

// ---------- "Estado del proyecto" (status.mjs): sprint, epics, context health, PRs and QA in one screen ----------
const statusApi = createStatus({ jira: jiraApi, gh: (args) => gh(args), dir: ESTADO_DIR, L });
const estadoCache = new Map(); // project (with "dev:" before for the light one) -> { t, data, inflight }
// GitHub repos of a project: its own, or every repo of a workspace (a worktree of a sibling shares its repo).
async function projectRepos(projectName) {
  const proj = projects().find((p) => p.name === projectName);
  if (!proj) return [];
  const names = proj.workspace ? proj.repos.map((r) => r.name) : [""];
  return [...new Set((await Promise.all(names.map((n) => projectRepo(projectName, n).catch(() => null)))).map((r) => r?.repo).filter(Boolean))];
}
// For QA, as the team defines it: its status (jira.mjs) and its PRs (readiness.mjs readyForQa, through `gh`).
// The rest wait on their PRs. A copy: the overview is cached in jira.mjs. Both the Proyecto tab of QA and the status use it.
async function qaByPrs(qa, repos) {
  if (!qa || qa.error || !qa.issues.length) return qa;
  try { const { ready, waiting } = await readiness.splitForQa(qa.issues, { repos }); return { ...qa, issues: ready, waiting }; }
  catch (e) { return { ...qa, prsError: short(e.message, 300) }; }
}
// Every section on its own: one that fails shows its error and the others still load. Cached a minute per project.
// `light`: what a DEV sees (sprint, blockers, epics), from Jira alone: the PRs are in their GitHub tab.
async function gatherStatus(project, light) {
  const cfg = jiraConfig(), key = cfg ? jiraLinks[project] || null : null;
  const part = (p) => p.then((data) => ({ data }), (e) => ({ error: short(e.message, 300) }));
  const ovP = cfg && key ? part(jiraApi.overview(cfg, key, { docEpics: docEpics(project) })) : Promise.resolve({ data: null });
  const reposP = light ? Promise.resolve([]) : projectRepos(project);
  const [ov, sp, pr] = await Promise.all([
    ovP,
    cfg && key ? part(statusApi.sprint(cfg, key, ovP.then((r) => (r.data?.blocked?.issues || []).map((i) => i.key)))) : Promise.resolve({ data: null }),
    part(reposP.then((repos) => statusApi.prs(repos))),
  ]);
  const qa = light ? null : await qaByPrs(ov.data?.qa || null, await reposP);
  const url = sharedDoc(project), st = url ? projectContext.status(project) : null;
  const epics = ov.data?.epics?.items || [];
  const context = {
    linked: !!url, url, title: st?.title || "", checkedAt: st?.checkedAt || 0, error: st?.error || "", failing: st?.failing || [],
    folder: url ? projectContext.folder(project) : "",
    // Only once there is a local copy and the epics could be read.
    // With epics of its own, the document says which count: the rest of the open ones are the missing ones.
    missingEpics: url && st?.checkedAt && !ov.data?.epics?.error ? ov.data?.epics?.fromDoc ? ov.data.epics.outside : epicsNotInDoc(epics, statusApi.contextText(projectContext.folder(project))) : null,
    epicsChecked: epics.length,
  };
  const o = ov.data;
  return {
    project, at: Date.now(),
    jira: { configured: !!cfg, linked: key, site: cfg?.site || "", projectUrl: o?.projectUrl || "", error: ov.error || "" },
    sprint: sp.error ? { error: sp.error } : sp.data,
    overview: o ? { linked: o.linked, site: o.site, blocked: o.blocked, epics: o.epics, qa, create: o.create } : null,
    context, prs: pr.error ? { error: pr.error, flagged: [], all: [], open: 0 } : pr.data,
  };
}
function projectStatus(project, fresh, light = false) {
  const id = (light ? "dev:" : "") + project, hit = estadoCache.get(id);
  if (fresh) { jiraCache.clear(); estadoCache.delete(id); }
  else if (hit?.inflight) return hit.inflight;
  else if (hit && Date.now() - hit.t < 60_000) return Promise.resolve(hit.data);
  const run = gatherStatus(project, light).then((data) => { estadoCache.set(id, { t: Date.now(), data }); return data; })
    .catch((e) => { estadoCache.delete(id); throw e; });
  estadoCache.set(id, { ...(hit || {}), inflight: run });
  return run;
}
// What the page shows: the sprint without its full ticket list.
const statusForPage = (d) => ({ ...d, sprint: d.sprint?.list ? { ...d.sprint, list: undefined } : d.sprint, context: { ...d.context, folder: d.context.folder ? tilde(d.context.folder) : "" } });
// A Claude action: writes what was gathered (plus what only that action needs) and returns its first message.
async function prepareStatus(project, action) {
  const a = ESTADO_ACTIONS[action];
  const d = await projectStatus(project, false);
  const cfg = jiraConfig(), key = d.jira.linked;
  const ov = d.overview;
  const extra = {};
  if (a.needs?.includes("tickets") && cfg && key) extra.tickets = await statusApi.tickets(cfg, key, d.sprint?.id).catch((e) => ({ error: short(e.message, 300) }));
  if (a.needs?.includes("merged")) extra.merged = await statusApi.merged(d.prs?.repos || []).catch(() => []);
  const w = statusApi.write(project, action, {
    jiraKey: key, sprint: d.sprint, blocked: ov?.blocked?.issues || [], epics: ov?.epics?.items || [], qa: ov?.qa || null,
    context: d.context, prs: d.prs, ...extra,
  });
  return { id: w.id, text: w.text, title: short(`${L(a.title)} · ${project}`, 80) };
}

// A PR was merged from the panel: its issue goes where the team's workflow says, or stays with a note (jira.mjs, merged).
async function jiraMerged(issueKey) {
  const cfg = jiraConfig();
  return cfg && JIRA_ISSUE_RE.test(issueKey) ? jiraApi.merged(cfg, issueKey) : {};
}

// ---------- GitHub (through the `gh` CLI and the person's own login) ----------

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ISSUE_IN_TEXT_RE = /\b([A-Z][A-Z0-9]{0,9}-\d{1,7})\b/;
const ghCache = new Map(); // key -> { t, data }

function gh(args, { cwd = DEV, timeout = 25_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile("gh", args, { cwd, timeout, maxBuffer: 8 << 20, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      if (err) return reject(new Error(short(stderr || err.message, 400).replace(/^gh: /, "")));
      resolve(stdout);
    });
  });
}
const ghJSON = async (args, opts) => JSON.parse((await gh(args, opts)) || "null");
async function ghCached(key, ttl, fn) {
  const hit = ghCache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.data;
  const data = await fn();
  ghCache.set(key, { t: Date.now(), data });
  return data;
}

// owner/name of the project's GitHub remote, or null when it has none.
// In a workspace, `repo` names the sub-folder; without it there is no single GitHub repo.
async function projectRepo(projectName, repo) {
  const { target: proj } = projectTarget(projectName, repo);
  if (!proj) return null;
  return ghCached("repo:" + proj.path, 600_000, async () => {
    const remote = await git(proj.path, "remote", "get-url", "origin");
    if (!remote.ok) return null;
    const m = remote.out.match(/github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/);
    if (!m || !REPO_RE.test(m[1])) return null;
    const info = await ghJSON(["repo", "view", m[1], "--json", "nameWithOwner,url,defaultBranchRef,squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed,deleteBranchOnMerge,visibility,viewerPermission"]);
    return {
      repo: info.nameWithOwner, url: info.url, defaultBranch: info.defaultBranchRef?.name || "main", visibility: info.visibility,
      methods: [info.squashMergeAllowed && "squash", info.mergeCommitAllowed && "merge", info.rebaseMergeAllowed && "rebase"].filter(Boolean),
      deleteBranchOnMerge: !!info.deleteBranchOnMerge,
      // Admins may merge past branch protection (unless it also applies to admins: GitHub then refuses and says so).
      canBypass: info.viewerPermission === "ADMIN",
    };
  });
}

function checkSummary(rollup = []) {
  const s = { total: rollup.length, ok: 0, fail: 0, pending: 0, failed: [] };
  for (const c of rollup) {
    const state = String(c.conclusion || c.state || c.status || "").toUpperCase();
    if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(state)) s.ok++;
    else if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(state)) { s.fail++; s.failed.push(c.name || c.context || "check"); }
    else s.pending++;
  }
  return s;
}

const SEVERITY_RANK = { critical: 4, high: 3, medium: 2, low: 1 };
async function dependabotAlerts(repo) {
  try {
    const list = await ghJSON(["api", `repos/${repo}/dependabot/alerts?state=open&per_page=100`]);
    return {
      enabled: true,
      alerts: (list || []).map((a) => ({
        number: a.number, url: a.html_url, severity: a.security_advisory?.severity || a.security_vulnerability?.severity || "low",
        package: a.dependency?.package?.name, ecosystem: a.dependency?.package?.ecosystem, manifest: a.dependency?.manifest_path,
        summary: a.security_advisory?.summary, ghsa: a.security_advisory?.ghsa_id, cve: a.security_advisory?.cve_id,
        fixedIn: a.security_vulnerability?.first_patched_version?.identifier || null, created: a.created_at,
      })).sort((x, y) => (SEVERITY_RANK[y.severity] || 0) - (SEVERITY_RANK[x.severity] || 0)),
    };
  } catch (e) {
    const off = /disabled|not enabled/i.test(e.message);
    return { enabled: false, disabled: off, alerts: [], error: off ? L("Dependabot alerts está desactivado en este repo") : e.message };
  }
}
// Open issues; null when the repo has issues turned off.
async function openIssues(repo) {
  try {
    const list = await ghJSON(["issue", "list", "-R", repo, "--state", "open", "--limit", "50", "--json",
      "number,title,author,assignees,labels,updatedAt,url"]);
    return (list || []).map((i) => ({
      number: i.number, title: i.title, url: i.url, author: i.author?.login, updated: i.updatedAt,
      assignees: (i.assignees || []).map((a) => a.login),
      labels: (i.labels || []).map((l) => ({ name: l.name, color: /^[0-9a-f]{6}$/i.test(l.color || "") ? l.color : "" })),
    }));
  } catch (e) {
    if (/disabled issues/i.test(e.message)) return null;
    throw e;
  }
}
// GraphQL through gh: strings with -f, numbers with -F (typed).
const ghGraphQL = async (query, vars = {}) => (await ghJSON(["api", "graphql", "-f", `query=${query}`,
  ...Object.entries(vars).flatMap(([k, v]) => [typeof v === "number" ? "-F" : "-f", `${k}=${v}`])]))?.data;
const ownerName = (repo) => { const [owner, name] = repo.split("/"); return { owner, name }; };

// PRs where someone asked you for a review, in any repo (not only this project's).
async function reviewRequests() {
  const list = await ghJSON(["search", "prs", "--review-requested=@me", "--state=open", "--limit", "30", "--json", "number,title,repository,url,author,updatedAt,isDraft"]);
  return (list || []).map((p) => ({ number: p.number, title: p.title, repo: p.repository?.nameWithOwner, url: p.url, author: p.author?.login, updated: p.updatedAt, draft: p.isDraft }));
}
// Every GitHub repo with a folder here: [project, workspace sub-repo or "", repo info]. Worktrees share their repo's.
async function localRepos() {
  const out = [], done = new Set();
  const targets = projects().flatMap((p) => p.workspace ? p.repos.filter((x) => !x.worktreeOf).map((x) => [p.name, x.name]) : [[p.name, ""]]);
  for (const [name, repo] of targets) {
    let r;
    try { r = await projectRepo(name, repo); } catch { continue; }
    if (!r || done.has(r.repo)) continue;
    done.add(r.repo);
    out.push([name, repo, r]);
  }
  return out;
}
// Review requests you hid: url -> the PR's updatedAt when hidden. Any later change to the PR
// (commits, comments, a new request) moves updatedAt, so it shows up again by itself.
const REV_HIDDEN_FILE = path.join(DATA, "reviews-hidden.json");
const revHidden = readJSON(REV_HIDDEN_FILE, {});
const isHiddenReview = (p) => revHidden[p.url] === p.updated;
function hideReview(url, updated, hide) {
  if (hide) revHidden[url] = updated; else delete revHidden[url];
  writeJSON(REV_HIDDEN_FILE, revHidden);
}
// Review requests, each with the local project that holds its repo (if any), so Claude can review it there.
async function reviewsWithProjects() {
  const [list, local] = await Promise.all([ghCached("reviews", 60_000, () => reviewRequests()), localRepos()]);
  const where = new Map(local.map(([project, repo, r]) => [r.repo, { project, localRepo: repo }]));
  return list.map((x) => ({ ...x, ...where.get(x.repo), hidden: isHiddenReview(x) }));
}

// Unresolved review threads per open PR (number -> count). One query for the whole list.
// Per open PR, from one GraphQL call: unresolved review threads, and whether GitHub would show its "Update branch"
// button (the head is behind the base and you can push to it), which mergeStateStatus only says when the repo
// requires branches to be up to date (BEHIND).
async function prExtras(repo) {
  try {
    const d = await ghGraphQL(`query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:OPEN,first:30,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number viewerCanUpdateBranch reviewThreads(first:100){nodes{isResolved}}}}}}`, ownerName(repo));
    return Object.fromEntries((d?.repository?.pullRequests?.nodes || []).map((p) => [p.number, { unresolved: p.reviewThreads.nodes.filter((t) => !t.isResolved).length, canUpdate: !!p.viewerCanUpdateBranch }]));
  } catch { return {}; }
}
async function prThreads(repo, number) {
  const d = await ghGraphQL(`query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){reviewThreads(first:100){nodes{isResolved isOutdated path line comments(first:20){nodes{author{login} body url}}}}}}}`, { ...ownerName(repo), n: number });
  return (d?.repository?.pullRequest?.reviewThreads?.nodes || []).filter((t) => !t.isResolved).slice(0, 40).map((t) => ({
    path: t.path, line: t.line, outdated: t.isOutdated, url: t.comments.nodes[0]?.url || null,
    comments: t.comments.nodes.map((c) => ({ author: c.author?.login || "", body: String(c.body || "").slice(0, 1500) })),
  }));
}

// Code scanning (CodeQL and other tools).
const CS_SEVERITY = { error: "high", warning: "medium", note: "low" };
async function codeScanning(repo) {
  try {
    const list = await ghJSON(["api", `repos/${repo}/code-scanning/alerts?state=open&per_page=100`]);
    return {
      enabled: true,
      alerts: (list || []).map((a) => {
        const i = a.most_recent_instance || {};
        return {
          number: a.number, url: a.html_url, severity: a.rule?.security_severity_level || CS_SEVERITY[a.rule?.severity] || "low",
          rule: a.rule?.id, description: a.rule?.description, tool: a.tool?.name, path: i.location?.path, line: i.location?.start_line, message: i.message?.text,
        };
      }).sort((x, y) => (SEVERITY_RANK[y.severity] || 0) - (SEVERITY_RANK[x.severity] || 0)),
    };
  } catch (e) {
    const notSetUp = /no analysis found|not enabled/i.test(e.message);
    const needsGhas = /advanced security/i.test(e.message);
    return { enabled: false, notSetUp, needsGhas, alerts: [], error: notSetUp ? L("Code scanning no está configurado en este repo.") : needsGhas ? L("Code scanning necesita GitHub Advanced Security en este repo privado.") : e.message };
  }
}
// Secret scanning. The secret itself never leaves the server: only its type and where to see it on GitHub.
async function secretScanning(repo) {
  try {
    const list = await ghJSON(["api", `repos/${repo}/secret-scanning/alerts?state=open&per_page=100`]);
    return {
      enabled: true,
      alerts: (list || []).map((a) => ({ number: a.number, url: a.html_url, type: a.secret_type_display_name || a.secret_type, created: a.created_at, validity: a.validity || "unknown", bypassed: !!a.push_protection_bypassed })),
    };
  } catch (e) {
    const off = /disabled|not enabled|not found/i.test(e.message);
    return { enabled: false, disabled: off, alerts: [], error: off ? L("Secret scanning está desactivado en este repo.") : e.message };
  }
}

// Latest release and what the default branch has gained since.
async function releaseInfo(r) {
  const [latest] = (await ghJSON(["release", "list", "-R", r.repo, "--limit", "1", "--exclude-drafts", "--exclude-pre-releases", "--json", "tagName,name,publishedAt"])) || [];
  if (!latest) return { latest: null };
  let ahead = null, commits = [];
  try {
    const cmp = await ghJSON(["api", `repos/${r.repo}/compare/${encodeURIComponent(latest.tagName)}...${encodeURIComponent(r.defaultBranch)}`]);
    ahead = cmp.ahead_by;
    commits = (cmp.commits || []).slice(-40).reverse().map((c) => ({ sha: c.sha.slice(0, 7), title: String(c.commit?.message || "").split("\n")[0], url: c.html_url }));
  } catch {}
  return { latest: { tag: latest.tagName, name: latest.name, published: latest.publishedAt, url: `${r.url}/releases/tag/${encodeURIComponent(latest.tagName)}` }, ahead, commits };
}

// Remote branches worth deleting: their PR is merged or closed, or they have no PR and no commits for 30 days.
const STALE_DAYS = 30;
async function staleBranches(r) {
  const d = await ghGraphQL(`query($owner:String!,$name:String!){repository(owner:$owner,name:$name){refs(refPrefix:"refs/heads/",first:100){nodes{name branchProtectionRule{id} target{... on Commit{committedDate}} associatedPullRequests(first:1,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number state url}}}}}}`, ownerName(r.repo));
  const out = [];
  for (const b of d?.repository?.refs?.nodes || []) {
    if (b.name === r.defaultBranch || b.branchProtectionRule || b.name === EVIDENCE_BRANCH) continue; // the quality images the PR comments show
    const pr = b.associatedPullRequests.nodes[0];
    const date = b.target?.committedDate || null;
    const days = date ? (Date.now() - new Date(date)) / 86_400_000 : 0;
    const why = pr?.state === "MERGED" ? "merged" : pr?.state === "CLOSED" ? "closed" : !pr && days > STALE_DAYS ? "old" : null;
    if (why) out.push({ name: b.name, why, date, pr: pr ? { number: pr.number, url: pr.url } : null });
  }
  return out.sort((x, y) => String(x.date).localeCompare(String(y.date)));
}
const REMOTE_BRANCH_RE = /^(?!-)(?!\/)(?!.*\.\.)(?!.*\/$)[A-Za-z0-9._\/-]{1,200}$/; // longer than BRANCH_RE: Dependabot names

async function securityFixesOn(repo) {
  try { return !!(await ghJSON(["api", `repos/${repo}/automated-security-fixes`])).enabled; } catch { return false; }
}

// ---------- Dependabot setup from urimarti2610/platform (templates/dependabot) ----------
// Same result as `pnpm dependabot-sync --apply` there, for one repo: settings now, the two files in a PR.
// Only for repos of the signed-in GitHub account (its auto-merge workflow is not for other people's repos), and only when
// the templates repo can be read: CLAUDE_PANEL_DEPENDABOT_TEMPLATES=owner/repo, holding templates/dependabot.
const PLATFORM = process.env.CLAUDE_PANEL_DEPENDABOT_TEMPLATES || "urimarti2610/platform";
const DEPENDABOT_BRANCH = "chore/dependabot-platform";
const DEFAULT_CHECKS = "pnpm run --if-present build && pnpm run --if-present test";
const ghLogin = () => ghCached("login", 3_600_000, async () => (await gh(["api", "user", "-q", ".login"])).trim());
// A text file of a GitHub repo, or null if it is not there.
async function ghFile(repo, file, ref) {
  try {
    const j = await ghJSON(["api", `repos/${repo}/contents/${file}` + (ref ? `?ref=${encodeURIComponent(ref)}` : "")]);
    return Buffer.from(j.content, "base64").toString("utf8");
  } catch { return null; }
}
async function dependabotSetup(r) {
  return ghCached("dbs:" + r.repo, 600_000, async () => {
    if (r.repo.split("/")[0].toLowerCase() !== (await ghLogin()).toLowerCase()) return { mine: false };
    const templates = await ghCached("dbt", 3_600_000, () => ghFile(PLATFORM, "templates/dependabot/dependabot.yml"));
    if (!templates) return { mine: false };
    const names = async (dir) => {
      try { return (await ghJSON(["api", `repos/${r.repo}/contents${dir ? "/" + dir : ""}?ref=${encodeURIComponent(r.defaultBranch)}`])).map((x) => x.name); } catch { return []; }
    };
    // The pnpm project: at the root, or else in a folder up to two levels down (this repo keeps it in panel/).
    const lockDir = async () => {
      try {
        const t = await ghJSON(["api", `repos/${r.repo}/git/trees/${encodeURIComponent(r.defaultBranch)}?recursive=1`]);
        const dirs = (t.tree || []).map((x) => x.path).filter((p) => /(^|\/)pnpm-lock\.yaml$/.test(p) && !p.includes("node_modules/"))
          .map((p) => path.posix.dirname(p)).map((d) => (d === "." ? "" : d)).filter((d) => d.split("/").length <= 2 || d === "");
        return dirs.sort((a, b) => (a ? a.split("/").length : 0) - (b ? b.split("/").length : 0) || a.localeCompare(b))[0] ?? null;
      } catch { return null; }
    };
    const [root, workflows, cfg, prUrl] = await Promise.all([
      names(""), names(".github/workflows"), ghFile(r.repo, ".github/dependabot.yml", r.defaultBranch),
      gh(["pr", "list", "-R", r.repo, "--head", DEPENDABOT_BRANCH, "--state", "open", "--json", "url", "-q", ".[0].url"]).then((x) => x.trim(), () => ""),
    ]);
    return {
      mine: true, installed: !!cfg?.includes(`Managed by ${PLATFORM}`), prUrl: prUrl || null,
      ...(await (async () => { const dir = root.includes("pnpm-lock.yaml") ? "" : await lockDir(); return { pnpm: dir !== null, pnpmDir: dir || "" }; })()),
      deploy: workflows.includes("deploy.yml"), defaultChecks: DEFAULT_CHECKS,
    };
  });
}
// The two files, rendered like platform's scripts/dependabot-sync.mjs does with no per-repo additions.
async function dependabotFiles({ checks, deploy, dir = "" }) {
  const [cfg, caller] = await Promise.all(["dependabot.yml", "dependabot-automerge.yml"].map((f) => ghFile(PLATFORM, `templates/dependabot/${f}`)));
  if (!cfg || !caller) throw new Error(L("No puedo leer las plantillas de {p}", { p: PLATFORM }));
  // A project in a sub-folder: Dependabot's npm entry and the checks job both point there.
  const withLines = [`      checks: ${JSON.stringify(checks)}`, dir && `      working-directory: ${dir}`, deploy && `      deploy-workflow: "deploy.yml"`].filter(Boolean);
  const npmDir = (y) => (dir ? y.replace(/(package-ecosystem: npm[^\n]*\n\s*directory: )\/\n/, `$1/${dir}\n`) : y);
  return {
    ".github/dependabot.yml": npmDir(cfg).replace("{{NPM_GROUPS}}", "").replace("{{ACTIONS_DIRECTORIES}}", "    directory: /").replace("{{EXTRA_UPDATES}}", ""),
    ".github/workflows/dependabot.yml": caller.replace("{{WITH}}", `    with:\n${withLines.join("\n")}\n`),
  };
}
// fetch and push can take a while: async, so the rest of the panel keeps answering meanwhile.
const gitLong = (cwd, ...args) => gitRun(cwd, args);
// gitLong, with git's stderr as it comes when asked (its progress: "Updating files:  12% (5616/46434)").
const gitRun = (cwd, args, onStderr) => new Promise((resolve, reject) => {
  // No prompts: a push that needs a password fails with git's message instead of hanging.
  const child = execFile("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 120_000, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (err, stdout, stderr) => {
    if (err) { err.message = String(stderr || err.message).split(/[\r\n]+/).filter((l) => !/^(Updating files:|Preparing worktree)/.test(l.trim())).join("\n").trim() || err.message; reject(err); }
    else resolve(String(stdout).trim());
  });
  if (onStderr) child.stderr.on("data", onStderr);
});
async function dependabotApply(project, repoName, r, { checks, deploy }) {
  const st = await dependabotSetup(r);
  if (!st.mine) throw new Error(L("Solo se activa en repos de tu cuenta de GitHub"));
  if (!st.pnpm) throw new Error(L("{r} no tiene pnpm-lock.yaml en {b}: pásalo a pnpm primero", { r: r.repo, b: r.defaultBranch }));
  const files = await dependabotFiles({ checks, deploy: deploy && st.deploy, dir: st.pnpmDir });
  // Repo settings, as the sync script sets them. One that fails (an org policy, say) does not stop the rest.
  const notes = [];
  for (const [what, args] of [
    ["Dependabot alerts", ["api", "-X", "PUT", `repos/${r.repo}/vulnerability-alerts`]],
    ["Dependabot security updates", ["api", "-X", "PUT", `repos/${r.repo}/automated-security-fixes`]],
    ["Actions may approve PRs", ["api", "-X", "PUT", `repos/${r.repo}/actions/permissions/workflow`, "-f", "default_workflow_permissions=read", "-F", "can_approve_pull_request_reviews=true"]],
    ["label needs-review", ["label", "create", "needs-review", "-R", r.repo, "--color", "D93F0B", "--description", "Dependabot: a human must review", "--force"]],
  ]) {
    try { await gh(args); } catch (e) { notes.push(`${what}: ${e.message}`); }
  }
  // pnpm/action-setup in the checks job takes pnpm's version from package.json; without it the job fails.
  const pkg = await ghFile(r.repo, (st.pnpmDir ? st.pnpmDir + "/" : "") + "package.json", r.defaultBranch);
  if (pkg && !/"packageManager"\s*:\s*"pnpm@/.test(pkg)) notes.push(L("Añade \"packageManager\": \"pnpm@…\" a {f}: sin él fallan los checks del auto-merge", { f: (st.pnpmDir ? st.pnpmDir + "/" : "") + "package.json" }));
  const secrets = await gh(["secret", "list", "--app", "dependabot", "-R", r.repo]).catch(() => "");
  if (!secrets.split("\n").some((l) => l.startsWith("PACKAGES_READ_TOKEN"))) {
    notes.push(L("Falta el secreto PACKAGES_READ_TOKEN: gh secret set PACKAGES_READ_TOKEN --app dependabot -R {r}", { r: r.repo }));
  }
  // The files go in a PR made from a temporary worktree of the default branch: the project's folder is not touched.
  const { target } = projectTarget(project, repoName);
  const base = r.defaultBranch;
  await gitLong(target.path, "fetch", "origin", base);
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), "claude-panel-dependabot-"));
  try {
    await gitLong(target.path, "worktree", "add", "-B", DEPENDABOT_BRANCH, wt, `origin/${base}`);
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true });
      fs.writeFileSync(path.join(wt, file), content);
    }
    await gitLong(wt, "add", ...Object.keys(files));
    if (!await gitLong(wt, "status", "--porcelain")) return { prUrl: st.prUrl, notes, upToDate: true };
    await gitLong(wt, "commit", "-m", "ci: Dependabot setup from platform");
    await gitLong(wt, "push", "-f", "-u", "origin", DEPENDABOT_BRANCH);
  } finally {
    try { await gitLong(target.path, "worktree", "remove", "--force", wt); } catch {}
    fs.rmSync(wt, { recursive: true, force: true });
  }
  const body = [
    `Dependabot setup from \`${PLATFORM}\` (\`templates/dependabot\`), opened from the Claude panel:`,
    "",
    `Checks: \`${checks}\`${st.pnpmDir ? ` in \`${st.pnpmDir}/\`` : ""}${deploy && st.deploy ? ". After a merge: dispatches `deploy.yml`." : "."}`,
  ].join("\n");
  const prUrl = st.prUrl || (await gh(["pr", "create", "-R", r.repo, "--base", base, "--head", DEPENDABOT_BRANCH, "--title", "ci: Dependabot setup from platform", "--body", body])).trim();
  return { prUrl, notes };
}

async function githubForProject(projectName, repoName, fresh) {
  if (fresh) ghCache.clear();
  const proj = projects().find((p) => p.name === projectName);
  // Workspace: the box picks one repo at a time; worktrees share their repo's GitHub, so they are left out.
  const choices = proj?.workspace ? proj.repos.filter((x) => !x.worktreeOf).map((x) => x.name) : null;
  if (choices) {
    const own = proj.repos.find((x) => x.name === repoName);
    repoName = own?.worktreeOf || own?.name || choices[0];
  }
  const r = await projectRepo(projectName, repoName);
  if (!r) return { repo: null, ...(choices && { repos: choices, repoName }) };
  const [prs, issues, runs, sec, autoFix, dependabot, threads, codeScan, secrets, release, branches] = await Promise.all([
    openPrs(r.repo),
    ghCached("issues:" + r.repo, 20_000, () => openIssues(r.repo)),
    ghCached("runs:" + r.repo, 20_000, () => ghJSON(["run", "list", "-R", r.repo, "--limit", "12", "--json",
      "databaseId,workflowName,displayTitle,status,conclusion,headBranch,event,url,createdAt"])),
    ghCached("sec:" + r.repo, 300_000, () => dependabotAlerts(r.repo)),
    ghCached("fix:" + r.repo, 600_000, () => securityFixesOn(r.repo)),
    dependabotSetup(r).catch(() => ({ mine: false })),
    ghCached("prx:" + r.repo, 20_000, () => prExtras(r.repo)),
    ghCached("cs:" + r.repo, 300_000, () => codeScanning(r.repo)),
    ghCached("ss:" + r.repo, 300_000, () => secretScanning(r.repo)),
    ghCached("rel:" + r.repo, 120_000, () => releaseInfo(r)).catch((e) => ({ error: short(e.message, 200) })),
    ghCached("br:" + r.repo, 120_000, () => staleBranches(r)).catch(() => []),
  ]);
  const site = jiraConfig()?.site;
  return {
    ...r,
    ...(choices && { repos: choices, repoName }),
    prs: prs.map((p) => {
      const key = (p.title.match(ISSUE_IN_TEXT_RE) || p.headRefName.match(ISSUE_IN_TEXT_RE) || [])[1] || null;
      return {
        number: p.number, title: p.title, branch: p.headRefName, base: p.baseRefName, author: p.author?.login, draft: p.isDraft, url: p.url,
        review: p.reviewDecision || "", state: p.mergeStateStatus, checks: checkSummary(p.statusCheckRollup),
        additions: p.additions, deletions: p.deletions, files: p.changedFiles, updated: p.updatedAt,
        jiraKey: key, jiraUrl: key && site ? `https://${site}/browse/${key}` : null, unresolved: threads[p.number]?.unresolved || 0,
        canUpdate: !!threads[p.number]?.canUpdate || p.mergeStateStatus === "BEHIND",
      };
    }),
    issues,
    runs: runs.map((x) => ({ id: x.databaseId, workflow: x.workflowName, title: x.displayTitle, status: x.status, conclusion: x.conclusion, branch: x.headBranch, event: x.event, url: x.url, created: x.createdAt })),
    security: { ...sec, autoFix, code: codeScan, secrets },
    release, branches,
    dependabot,
  };
}

async function prDetail(repo, number) {
  const [p, threads] = await Promise.all([
    ghJSON(["pr", "view", String(number), "-R", repo, "--json", "body,files,statusCheckRollup,reviews,commits"]),
    prThreads(repo, number).catch(() => []),
  ]);
  return {
    body: String(p.body || "").slice(0, 4000),
    files: (p.files || []).slice(0, 200).map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })),
    checks: (p.statusCheckRollup || []).map((c) => ({ name: c.name || c.context, state: String(c.conclusion || c.state || c.status || "").toUpperCase(), url: c.detailsUrl || c.targetUrl || null })),
    reviews: (p.reviews || []).slice(-5).map((r) => ({ author: r.author?.login, state: r.state })),
    commits: (p.commits || []).length,
    threads,
  };
}

// ---------- Copilot code review on a PR (asked from the task's PR, then handed to Claude) ----------
// Every array of a paginated REST list (`--paginate --slurp` gives one array per page).
const ghList = async (endpoint) => ((await ghJSON(["api", "--paginate", "--slurp", endpoint])) || []).flat();
async function copilotReview(repo, number) {
  const [pr, reviews, comments, requested] = await Promise.all([
    ghJSON(["api", `repos/${repo}/pulls/${number}`]),
    ghList(`repos/${repo}/pulls/${number}/reviews?per_page=100`),
    ghList(`repos/${repo}/pulls/${number}/comments?per_page=100`),
    // Pending reviewers, bots included (REST's requested_reviewers leaves Copilot out).
    ghGraphQL(`query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){reviewRequests(first:20){nodes{requestedReviewer{... on Bot{login} ... on User{login}}}}}}}`, { ...ownerName(repo), n: number })
      .then((d) => (d?.repository?.pullRequest?.reviewRequests?.nodes || []).map((x) => x.requestedReviewer?.login).filter(Boolean)),
  ]);
  // A Copilot review can run as an Actions workflow on the PR's head commit: while it runs, Copilot is reviewing.
  const sha = /^[0-9a-f]{40}$/.test(pr?.head?.sha || "") ? pr.head.sha : "";
  const runs = sha ? await ghJSON(["api", `repos/${repo}/actions/runs?head_sha=${sha}&per_page=30`]).then((d) => d?.workflow_runs || []).catch(() => []) : [];
  return { ...copilot.copilotState({ pr, reviews, comments, requested, runs }), branch: pr?.head?.ref || "", open: pr?.state === "open" };
}
async function copilotRequest(repo, number) {
  try {
    await gh(["pr", "edit", String(number), "-R", repo, "--add-reviewer", "@copilot"], { timeout: 60_000 });
  } catch (e) {
    throw new Error(copilot.requestError(e.message, L) || e.message);
  }
  // gh can finish without error and GitHub still drop the request (no Copilot for this repo or account): check it stuck.
  const st = await copilotReview(repo, number);
  // (A review takes Copilot well over the second this takes, so "done" here means the request did not stick either.)
  if (st.state !== "requested" && st.state !== "reviewing") {
    throw new Error(L("GitHub no ha aceptado a Copilot como revisor: Copilot no puede revisar PR en este repo o con tu cuenta (hace falta Copilot con revisión de código activada)."));
  }
  return st;
}
// Hands Copilot's comments to the task: inline when they are few, otherwise in a file attached to the message.
async function copilotToClaude(chat, repo, number) {
  const st = await copilotReview(repo, number);
  if (!st.reviewed) throw new Error(L("Copilot aún no ha dejado su revisión"));
  const { text, file } = copilot.copilotPrompt({ repo, number, branch: st.branch, comments: st.comments }, L);
  let files = [];
  if (file) {
    const dir = path.join(UPLOADS, `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(4).toString("hex")}`);
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `copilot-pr-${number}.md`);
    fs.writeFileSync(f, file);
    files = attachmentsOf([f]);
  }
  console.log(`[copilot] ${repo}#${number} -> task ${chat.id}: ${st.count} comment(s)${file ? ", in " + files[0]?.path : ", inline"}`);
  send(chat, text, files);
  return { count: st.count, file: files[0]?.path || null };
}

// Background sweep: new Dependabot alerts in any project repo reach the page as a notification.
const SEC_SEEN_FILE = path.join(DATA, "security-seen.json");
const secSeen = readJSON(SEC_SEEN_FILE, {}); // repo -> [alert numbers already shown]
async function securitySweep() {
  for (const [name, , r] of await localRepos()) {
    const p = { name };
    const sec = await dependabotAlerts(r.repo);
    ghCache.set("sec:" + r.repo, { t: Date.now(), data: sec });
    if (!sec.enabled) continue;
    const first = !(r.repo in secSeen);
    const seen = new Set(secSeen[r.repo] || []);
    const fresh = sec.alerts.filter((a) => !seen.has(a.number));
    secSeen[r.repo] = sec.alerts.map((a) => a.number);
    if (!first && fresh.length) broadcast({ security: { project: p.name, repo: r.repo, count: fresh.length, top: fresh[0] } });
  }
  writeJSON(SEC_SEEN_FILE, secSeen);
}
// New review requests for you (any repo) reach the page as a notification too.
const REV_SEEN_FILE = path.join(DATA, "reviews-seen.json");
let revSeen = readJSON(REV_SEEN_FILE, null); // [urls already shown], null before the first sweep
async function reviewSweep() {
  const list = await reviewRequests();
  ghCache.set("reviews", { t: Date.now(), data: list });
  const seen = new Set(revSeen || []);
  // A hidden PR that changed since counts as new again; hidden PRs no longer requested are forgotten.
  const changed = list.filter((p) => revHidden[p.url] && !isHiddenReview(p));
  const fresh = list.filter((p) => !seen.has(p.url) && !isHiddenReview(p)).concat(changed.filter((p) => seen.has(p.url)));
  if (revSeen && fresh.length) broadcast({ reviews: { count: fresh.length, top: fresh[0] } });
  revSeen = list.map((p) => p.url);
  writeJSON(REV_SEEN_FILE, revSeen);
  const open = new Set(revSeen);
  const stale = Object.keys(revHidden).filter((u) => !open.has(u));
  if (changed.length || stale.length) {
    for (const p of changed) delete revHidden[p.url];
    for (const u of stale) delete revHidden[u];
    writeJSON(REV_HIDDEN_FILE, revHidden);
  }
}
setTimeout(() => reviewSweep().catch(() => {}), 45_000);
setInterval(() => reviewSweep().catch(() => {}), 5 * 60_000);
setTimeout(() => securitySweep().catch(() => {}), 30_000);
setInterval(() => securitySweep().catch(() => {}), 30 * 60_000);

// ---------- web terminal: a real shell in the task's folder, typed into directly ----------

// The pty comes from ptybridge.py (Python's pty module), so no native Node module is needed.
const terms = new Map(); // chat id -> { proc, backlog: string[], size, clients: Set<res> }
const TERM_BACKLOG = 400_000; // bytes of output replayed to a page that reconnects

function termOpen(chat) {
  let t = terms.get(chat.id);
  if (t) return t;
  const proc = spawn("python3", ["-I", path.join(HERE, "ptybridge.py")], {
    cwd: chat.cwd,
    env: { ...process.env, SHELL: process.env.SHELL || "/bin/zsh" },
    stdio: ["pipe", "pipe", "ignore", "pipe"],
  });
  t = { proc, backlog: [], size: 0, clients: new Set() };
  terms.set(chat.id, t);
  const push = (text) => {
    t.backlog.push(text);
    t.size += text.length;
    while (t.size > TERM_BACKLOG && t.backlog.length > 1) t.size -= t.backlog.shift().length;
    const frame = `data: ${JSON.stringify({ d: text })}\n\n`;
    for (const res of t.clients) res.write(frame);
  };
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", push);
  proc.on("exit", () => {
    for (const res of t.clients) res.write(`data: ${JSON.stringify({ exit: true })}\n\n`);
    terms.delete(chat.id);
  });
  for (const s of [proc.stdin, proc.stdio[3]]) s.on("error", () => {});
  return t;
}

// ---------- bring terminal sessions into the panel ----------

const SID_RE = /^[0-9a-f-]{36}$/i;
const inDev = (dir) => !!dir && (dir === DEV || dir.startsWith(DEV + path.sep)) && !dir.includes(`${path.sep}.claude${path.sep}worktrees`);

// Folders where an interactive `claude` is running in a terminal right now.
const NOT_INTERACTIVE = new Set(["daemon", "bg-pty-host", "--bg", "stream-json", "--print", "-p"]);
function openTerminalCwds() {
  const cwds = new Set();
  if (process.platform === "linux") {
    for (const pid of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(pid)) continue;
      try {
        if (fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim() !== "claude") continue;
        const argv = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
        if (argv.some((a) => NOT_INTERACTIVE.has(a))) continue;
        cwds.add(fs.readlinkSync(`/proc/${pid}/cwd`));
      } catch {}
    }
    return cwds;
  }
  // macOS: no /proc. ps finds the processes, lsof their working folders.
  try {
    const pids = execFileSync("ps", ["-axo", "pid=,comm=,args="], { encoding: "utf8", timeout: 4000 }).split("\n")
      .map((l) => l.trim().split(/\s+/))
      .filter(([pid, comm, ...argv]) => /^\d+$/.test(pid) && path.basename(comm || "") === "claude" && !argv.some((a) => NOT_INTERACTIVE.has(a)))
      .map(([pid]) => pid);
    if (!pids.length) return cwds;
    // lsof exits 1 when one of the processes is gone by now; its output is still good.
    let out;
    try { out = execFileSync("lsof", ["-a", "-d", "cwd", "-Fn", "-p", pids.join(",")], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }); }
    catch (e) { out = String(e.stdout || ""); }
    for (const l of out.split("\n")) if (l.startsWith("n/")) cwds.add(l.slice(1));
  } catch {}
  return cwds;
}

async function terminalSessions() {
  const imported = new Set([...chats.values()].map((c) => c.sdkSessionId).filter(Boolean));
  const all = await listSessions({ limit: 60 });
  const open = openTerminalCwds();
  const newestInCwd = new Map();
  for (const x of all) if (!newestInCwd.has(x.cwd) || newestInCwd.get(x.cwd).lastModified < x.lastModified) newestInCwd.set(x.cwd, x);
  return all
    .filter((x) => inDev(x.cwd) && !imported.has(x.sessionId) && !x.archived)
    .map((x) => ({
      sessionId: x.sessionId, cwd: x.cwd, ...locate(x.cwd),
      open: open.has(x.cwd) && newestInCwd.get(x.cwd) === x,
      title: short(x.customTitle || x.summary || x.firstPrompt || L("(sin título)"), 90), branch: x.gitBranch || "",
      lastModified: x.lastModified,
    }))
    .sort((a, b) => b.open - a.open || b.lastModified - a.lastModified)
    .slice(0, 30);
}

// Rebuild the panel's log from a Claude Code transcript.
async function importSession(sessionId) {
  const info = (await listSessions({ limit: 200 })).find((x) => x.sessionId === sessionId);
  if (!info || !inDev(info.cwd)) throw new Error(L("No encuentro esa sesión en {d}", { d: tilde(DEV) }));
  const msgs = await getSessionMessages(sessionId);
  const chat = createChat({ name: locate(info.cwd).project, path: info.cwd }, short(info.customTitle || info.summary || info.firstPrompt || "", 80));
  chat.sdkSessionId = sessionId;
  chat.lastUuid = msgs.findLast((m) => m.uuid && !m.parent_tool_use_id && (m.type === "user" || m.type === "assistant"))?.uuid || null;
  chat.titleManual = !!info.customTitle; // a /rename from the terminal stays; a summary can be improved
  const ts = info.lastModified;
  const tools = new Map();
  let prev = null;
  for (const m of msgs) {
    const content = m.message?.content;
    if (m.parent_tool_use_id) continue;
    const ids = { uuid: m.uuid, prev };
    if (m.uuid && (m.type === "user" || m.type === "assistant")) prev = m.uuid;
    if (m.type === "user") {
      if (typeof content === "string") {
        if (content.trim() && !content.startsWith("<")) { chat.log.push({ t: "user", ts, text: content, ...ids }); chat.asks.push({ ts, text: content }); }
        continue;
      }
      for (const b of content || []) {
        if (b.type === "text" && b.text.trim() && !b.text.startsWith("<")) { chat.log.push({ t: "user", ts, text: b.text, ...ids }); chat.asks.push({ ts, text: b.text }); }
        if (b.type === "tool_result" && tools.has(b.tool_use_id)) {
          const e = tools.get(b.tool_use_id); const out = resultText(b.content);
          e.output = out.length > 6000 ? out.slice(0, 6000) + "\n…" : out; e.outLines = out ? out.split("\n").length : 0; e.isError = !!b.is_error;
        }
      }
    } else if (m.type === "assistant") {
      for (const b of content || []) {
        if (b.type === "text" && b.text.trim()) { chat.log.push({ t: "claude", ts, text: b.text }); chat.lastReply = b.text; }
        else if (b.type === "tool_use") {
          const d = describeTool(b.name, b.input);
          const e = { t: "tool", ts, id: b.id, name: b.name, icon: d.icon, text: d.text, ...toolDetail(b.name, b.input) };
          tools.set(b.id, e); chat.log.push(e);
        }
      }
    }
  }
  if (chat.log.length > MAX_LOG) chat.log.splice(0, chat.log.length - MAX_LOG);
  chat.turns = chat.log.filter((e) => e.t === "claude").length;
  chat.log.push({ t: "system", icon: "terminal", ts: Date.now(), text: L("Sesión traída de la terminal. Si sigue abierta allí, ciérrala (/exit) antes de escribir aquí.") });
  chat.updated = Date.now();
  save(chat);
  broadcast({ type: "chat", chat: summary(chat), entry: null });
  return chat;
}

// ---------- Local ports ----------
// What is listening on this machine (TCP), which ~/dev project each one belongs to, and a way to close it.
// A process belongs to the project its working folder is in; a container to the folder of its compose file.

function run(bin, args, timeout = 5000) {
  return new Promise((resolve) => {
    execFile(bin, args, { encoding: "utf8", timeout, maxBuffer: 8 << 20 }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: String(stdout || ""), err: String(stderr || err?.message || "") }));
  });
}
const splitAddr = (a) => { const i = a.lastIndexOf(":"); return [a.slice(0, i).replace(/^\[|\]$/g, "").replace(/%.*$/, ""), Number(a.slice(i + 1))]; };
// Every TCP socket in LISTEN: [{ addr, port, pid?, name? }]. pid is missing for other users' (root's) processes.
async function listeners() {
  const ss = await run("ss", ["-ltnpH"]);
  if (ss.ok) {
    return ss.out.split("\n").filter(Boolean).map((line) => {
      const cols = line.trim().split(/\s+/);
      const [addr, port] = splitAddr(cols[3] || "");
      const m = line.match(/users:\(\("([^"]*)",pid=(\d+)/);
      return { addr, port, pid: m ? Number(m[2]) : 0, name: m ? m[1] : "" };
    }).filter((l) => l.port > 0);
  }
  // macOS (no ss): lsof, one field per line (p = pid, c = command, n = address).
  const lo = await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-FpcnT"]);
  const out = [];
  let pid = 0, name = "";
  for (const line of lo.out.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    else if (line[0] === "c") name = line.slice(1);
    else if (line[0] === "n") { const [addr, port] = splitAddr(line.slice(1)); if (port > 0) out.push({ addr: addr === "*" ? "0.0.0.0" : addr, port, pid, name }); }
  }
  return out;
}
async function procInfo(pid) {
  let cwd = "", cmd = "";
  try { cwd = fs.readlinkSync(`/proc/${pid}/cwd`); } catch {
    const r = await run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]);
    cwd = (r.out.split("\n").find((l) => l[0] === "n") || "").slice(1);
  }
  try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean).join(" "); } catch {
    cmd = (await run("ps", ["-o", "command=", "-p", String(pid)])).out.trim();
  }
  return { cwd, cmd };
}
// Running containers that publish ports, with podman or docker (whichever answers).
async function containers() {
  for (const bin of ["podman", "docker"]) {
    const r = await run(bin, ["ps", "--format", "json"], 8000);
    if (!r.ok) continue;
    const text = r.out.trim();
    const rows = !text ? [] : text.startsWith("[") ? JSON.parse(text) : text.split("\n").map((l) => JSON.parse(l));
    return rows.map((c) => {
      // podman: Labels object, Ports [{host_port, container_port, range}]; docker: "a=b,c=d" and "0.0.0.0:8080->80/tcp, …".
      const labels = typeof c.Labels === "string" ? Object.fromEntries(c.Labels.split(",").map((kv) => kv.split("=")).filter((kv) => kv.length >= 2).map(([k, ...v]) => [k, v.join("=")])) : c.Labels || {};
      const ports = [];
      if (Array.isArray(c.Ports)) for (const p of c.Ports) for (let i = 0; i < (p.range || 1); i++) ports.push({ host: p.host_port + i, inner: p.container_port + i });
      else for (const m of String(c.Ports || "").matchAll(/:(\d+)->(\d+)\//g)) ports.push({ host: Number(m[1]), inner: Number(m[2]) });
      return {
        bin, id: String(c.Id || c.ID || "").slice(0, 12), name: [].concat(c.Names || [])[0] || "", image: c.Image || "", ports,
        compose: labels["com.docker.compose.project"] || labels["io.podman.compose.project"] || "",
        service: labels["com.docker.compose.service"] || "",
        dir: labels["com.docker.compose.project.working_dir"] || "",
      };
    });
  }
  return [];
}
// The project (and task, if the panel has one there) a folder belongs to.
function ownerOf(dir) {
  if (!dir) return { project: "", repo: "", worktree: "" };
  const rel = path.relative(DEV, dir);
  const inDev = rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  const wt = dir.match(/\/\.claude\/worktrees\/([^/]+)/)?.[1] || "";
  const task = [...chats.values()].filter((c) => !c.archived && c.cwd && (dir === c.cwd || dir.startsWith(c.cwd + path.sep)))
    .sort((a, b) => b.cwd.length - a.cwd.length || b.updated - a.updated)[0];
  return { ...(inDev ? locate(dir) : { project: "", repo: "" }), worktree: wt, ...(task && { task: { id: task.id, title: task.title } }) };
}
async function localPorts() {
  const [ls, cs] = await Promise.all([listeners(), containers().catch(() => [])]);
  const byPort = new Map();
  for (const c of cs) for (const p of c.ports) byPort.set(p.host, { c, inner: p.inner });
  const seen = new Map(); // one row per (port, pid): the IPv4 and IPv6 sockets of the same server are one thing
  const infos = new Map();
  for (const l of ls) {
    const key = `${l.port}:${l.pid}`;
    const row = seen.get(key);
    if (row) { if (!row.addrs.includes(l.addr)) row.addrs.push(l.addr); continue; }
    const r = { port: l.port, addrs: [l.addr], pid: l.pid || 0, name: l.name || "", project: "" };
    const ct = byPort.get(l.port);
    if (ct) {
      Object.assign(r, { kind: "container", container: { bin: ct.c.bin, id: ct.c.id, name: ct.c.name, image: ct.c.image, inner: ct.inner, compose: ct.c.compose, service: ct.c.service }, ...ownerOf(ct.c.dir) });
      if (!r.project) r.project = ct.c.compose;
    } else if (l.pid) {
      if (!infos.has(l.pid)) infos.set(l.pid, procInfo(l.pid));
      const { cwd, cmd } = await infos.get(l.pid);
      Object.assign(r, { kind: "process", cwd: cwd.startsWith(os.homedir()) ? "~" + cwd.slice(os.homedir().length) : cwd, cmd: short(cmd, 300), ...ownerOf(cwd) });
      if (l.pid === process.pid) r.self = true;
    } else {
      r.kind = "system"; // another user's process (root, systemd…): nothing to close from here
    }
    seen.set(key, r);
  }
  const rows = [...seen.values()];
  // Ports only this machine can reach vs. open to the network (0.0.0.0, ::, *, or a LAN address).
  for (const r of rows) r.exposed = r.addrs.some((a) => !/^(127\.|::1$|localhost$)/.test(a));
  rows.sort((a, b) => (a.kind === "system") - (b.kind === "system") || (!a.project) - (!b.project) || (a.project || "").localeCompare(b.project || "") || a.port - b.port);
  return { ports: rows, engine: cs[0]?.bin || "" };
}
// Close what listens on a port. Everything is checked again against what is listening right now,
// so the page can only ever stop a process or container that holds a port, never an arbitrary pid.
async function closePort(body) {
  const port = Number(body.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(L("Puerto no válido"));
  const { ports } = await localPorts();
  if (body.compose) {
    const ids = ports.filter((p) => p.kind === "container" && p.container.compose && p.container.compose === String(body.compose)).map((p) => p.container);
    if (!ids.length) throw new Error(L("Ese proyecto ya no tiene contenedores abiertos"));
    // Every container of the compose project, also the ones without ports (a database behind the app).
    const all = (await containers()).filter((c) => c.compose === String(body.compose));
    const r = await run(ids[0].bin, ["stop", ...new Set(all.map((c) => c.id))], 60_000);
    if (!r.ok) throw new Error(short(r.err, 300));
    return { ok: true, stopped: all.length };
  }
  const row = ports.find((p) => p.port === port && (body.container ? p.container?.id === String(body.container) : p.pid === Number(body.pid)));
  if (!row) throw new Error(L("Ya no hay nada escuchando en el puerto {p}", { p: port }));
  if (row.kind === "container") {
    const r = await run(row.container.bin, ["stop", row.container.id], 60_000);
    if (!r.ok) throw new Error(short(r.err, 300));
    return { ok: true };
  }
  if (row.kind !== "process") throw new Error(L("Ese puerto es de otro usuario del sistema: ciérralo tú con sudo"));
  if (row.self) throw new Error(L("Es el propio panel: ciérralo en Preferencias → Parar y cerrar"));
  try { process.kill(row.pid, body.force ? "SIGKILL" : "SIGTERM"); }
  catch (e) { throw new Error(e.code === "EPERM" ? L("No tienes permiso para cerrar ese proceso") : short(e.message, 200)); }
  // Give it a moment to let go of the port; if it still holds it, the page offers to force it.
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (!(await listeners()).some((l) => l.port === port && l.pid === row.pid)) return { ok: true };
  }
  return { ok: false, still: true };
}

// ---------- setup: projects folder, GitHub and Jira (first-run wizard, New task, Preferences) ----------

function saveConfig(patch) {
  panelConfig = { ...panelConfig, ...patch };
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true, mode: 0o700 });
  writeJSON(CONFIG, panelConfig);
}
// A folder the person typed or picked: absolute (~ allowed), existing, a directory. Returns the resolved path.
function folderFrom(raw) {
  const s = String(raw || "").trim();
  if (!s || s.length > 1000 || s.includes("\0") || !(s.startsWith("/") || s.startsWith("~"))) throw new Error(L("Escribe la ruta completa de la carpeta"));
  const abs = path.resolve(expandHome(s));
  let st;
  try { st = fs.statSync(abs); } catch { throw new Error(L("No encuentro esa carpeta")); }
  if (!st.isDirectory()) throw new Error(L("Eso no es una carpeta"));
  return abs;
}
const hasGit = (p) => { try { return fs.existsSync(path.join(p, ".git")); } catch { return false; } };
// Sub-folders of a folder, for the folder picker: name, whether it is a git repo, and how many repos it holds
// one level down (a good projects folder holds several).
function listDirs(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { throw new Error(L("No puedo leer esa carpeta")); }
  const dirs = entries.filter((d) => !d.name.startsWith(".") && (d.isDirectory() || (d.isSymbolicLink() && (() => { try { return fs.statSync(path.join(dir, d.name)).isDirectory(); } catch { return false; } })())))
    .map((d) => d.name).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })).slice(0, 400);
  return {
    path: dir, label: tilde(dir), parent: path.dirname(dir) !== dir ? path.dirname(dir) : null, home: os.homedir(),
    git: hasGit(dir), repos: dirs.filter((n) => hasGit(path.join(dir, n))).length,
    dirs: dirs.map((name) => ({ name, path: path.join(dir, name), git: hasGit(path.join(dir, name)) })),
  };
}
// Usual places for code, to offer in the wizard: the ones that exist, with how many repos each holds.
function rootSuggestions() {
  const h = os.homedir();
  const cands = [DEV, ...["dev", "code", "Code", "projects", "Projects", "src", "repos", "git", "workspace", "Developer", "Documents/GitHub", "Documents/code", "go/src"].map((d) => path.join(h, d))];
  const out = [];
  for (const p of [...new Set(cands)]) {
    try { if (!fs.statSync(p).isDirectory()) continue; } catch { continue; }
    let repos = 0;
    try { repos = fs.readdirSync(p, { withFileTypes: true }).filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !d.name.startsWith(".") && hasGit(path.join(p, d.name))).length; } catch {}
    out.push({ path: p, label: tilde(p), repos, current: p === DEV });
  }
  return out;
}
// `gh` installed and logged in? Who as? Never shows or sends the token.
function ghStatus() {
  return new Promise((resolve) => {
    execFile("gh", ["api", "user", "--jq", ".login"], { timeout: 10_000, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      if (err?.code === "ENOENT") return resolve({ installed: false, loggedIn: false });
      if (err) return resolve({ installed: true, loggedIn: false, error: short(stderr || err.message, 200).replace(/^gh: /, "") });
      resolve({ installed: true, loggedIn: true, user: String(stdout).trim() });
    });
  });
}
async function setupState() {
  const cfg = jiraConfig();
  let rootOk = false;
  try { rootOk = fs.statSync(DEV).isDirectory(); } catch {}
  return {
    onboarded: !!panelConfig.onboarded, root: DEV, rootLabel: tilde(DEV), rootOk, rootLocked: ROOT_FROM_ENV,
    suggestions: rootSuggestions(), gh: await ghStatus(), jira: cfg ? { configured: true, site: cfg.site, email: cfg.email } : { configured: false },
  };
}
function setRoot(raw) {
  if (ROOT_FROM_ENV) throw new Error(L("La carpeta de proyectos la fija CLAUDE_PANEL_DEV al arrancar el panel"));
  const abs = folderFrom(raw);
  saveConfig({ root: abs });
  DEV = abs;
  projectsCache.data = [];
  invalidateGit();
  modelsCache.t = 0;
  return abs;
}

// ---------- HTTP ----------

function sendJSON(res, code, body) {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 200_000) throw new Error("too big");
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || "{}");
}

const server = http.createServer(async (req, res) => {
  if (!ALLOWED_HOSTS.has(req.headers.host || "")) return sendJSON(res, 403, { error: "bad host" });
  if (LANGS.has(req.headers["x-panel-lang"])) uiLang = req.headers["x-panel-lang"];
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split("/").filter(Boolean); // e.g. ["api","chats",id,"send"]

  if (req.method === "GET") {
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
      });
      return res.end(update.pending ? BOOT_HTML : fs.readFileSync(path.join(HERE, "index.html")));
    }
    if (url.pathname === "/api/commands") {
      const chat = chats.get(url.searchParams.get("chat") || "");
      const proj = !chat && projects().find((p) => p.name === url.searchParams.get("project"));
      const cwd = chat?.cwd || proj?.path;
      if (!cwd) return sendJSON(res, 404, { error: L("No encuentro ese proyecto") });
      try { return sendJSON(res, 200, { commands: await listCommands(cwd) }); }
      catch (e) { return sendJSON(res, 502, { error: short(e.message, 200) }); }
    }
    if (url.pathname === "/api/models") {
      try { return sendJSON(res, 200, { models: await listModels() }); }
      catch (e) { return sendJSON(res, 502, { error: L("No se pudo leer la lista de modelos: ") + short(e.message, 200) }); }
    }
    if (url.pathname === "/api/state") {
      const projs = await projectsNow();
      const list = await Promise.all([...chats.values()].filter((c) => !c.archived).map(async (c) => ({ ...summary(c), ...(await chatGit(c)) })));
      const total = Object.values(spend).reduce((a, b) => a + b, 0);
      const archivedCount = [...chats.values()].filter((c) => c.archived).length;
      // Archived tasks opened from the right panel, so its rows can still link to them.
      const archivedLinks = [...chats.values()].filter((c) => c.archived && (c.sources?.length || ticketOf(c)))
        .map((c) => ({ id: c.id, title: c.title, project: c.project, repo: c.repo || "", updated: c.updated, archived: true, sources: c.sources || [], jiraKey: ticketOf(c), qa: c.qa || "", qaKind: c.qaKind || "", delivery: c.delivery }));
      return sendJSON(res, 200, { chats: list, projects: projs, spendToday: spend[today()] || 0, spendTotal: total, chromeDefault: chromeOn({}), archivedCount, archivedLinks, jiraSite: jiraConfig()?.site || "", root: tilde(DEV), rootLocked: ROOT_FROM_ENV, onboarded: !!panelConfig.onboarded, publishLang: panelConfig.publishLang || {}, role: myRole(), roleSet: ROLES.has(panelConfig.role), docRole: docRole(), projectTeams: projectTeamsInfo(), suggestNearLimit: panelConfig.suggestNearLimit === true, team: teamStatus(), teamBoard: teamBoard(), sharedDocs: sharedDocs(), started: BOOT, version, updatePending: update.pending ? { commits: update.pending.commits } : null });
    }
    if (parts[0] === "api" && parts[1] === "chats" && parts[2] && parts.length === 3) {
      const c = chats.get(parts[2]);
      if (!c) return sendJSON(res, 404, { error: L("no existe") });
      // ?tail=N: only the last N entries, so opening a long task does not ship and paint all of it.
      // logTotal and msgCount describe the whole log; the page asks for the rest when you want it.
      const tail = Number(url.searchParams.get("tail")) || 0;
      if (c.delivery?.prs?.length && Date.now() - (c.delivery.t || 0) > 60_000) handOver(c); // merged meanwhile? (answers later, as an event)
      if (qaTask(c) && !c.archived && Date.now() - (c.delivery?.ticket?.t || 0) > 60_000) planQa(c);
      const log = tail > 0 ? c.log.slice(-tail) : c.log;
      const msgCount = c.log.reduce((n, e) => n + (e.t === "user" || e.t === "claude" ? 1 : 0), 0);
      return sendJSON(res, 200, { ...summary(c), draft: c.draft || null, agents: c.agents, ...(await chatGit(c)), log, logTotal: c.log.length, msgCount });
    }
    if (url.pathname === "/api/sessions") {
      try {
        return sendJSON(res, 200, { sessions: await terminalSessions() });
      } catch (e) {
        return sendJSON(res, 500, { error: L("No puedo leer las sesiones: ") + short(e.message, 200) });
      }
    }
    if (url.pathname === "/api/usage") {
      try {
        return sendJSON(res, 200, await planUsage());
      } catch (e) {
        return sendJSON(res, 200, { available: false, error: short(e.message, 200) });
      }
    }
    if (url.pathname === "/api/ports") {
      try { return sendJSON(res, 200, await localPorts()); }
      catch (e) { return sendJSON(res, 500, { error: L("No puedo leer los puertos: ") + short(e.message, 200) }); }
    }
    if (url.pathname === "/api/setup") return sendJSON(res, 200, await setupState());
    if (url.pathname === "/api/dirs") {
      try { return sendJSON(res, 200, listDirs(folderFrom(url.searchParams.get("path") || DEV))); }
      catch (e) {
        // The projects folder may not exist yet: start from home.
        if (!url.searchParams.get("path")) return sendJSON(res, 200, listDirs(os.homedir()));
        return sendJSON(res, 400, { error: e.message });
      }
    }
    if (url.pathname === "/api/figma/status") {
      const c = figmaConfig();
      return sendJSON(res, 200, c ? { configured: true, handle: c.handle || "" } : { configured: false });
    }
    if (url.pathname === "/api/jira/status") {
      const cfg = jiraConfig();
      return sendJSON(res, 200, cfg ? { configured: true, site: cfg.site, email: cfg.email } : { configured: false });
    }
    if (url.pathname === "/api/repos") {
      const q = (k) => String(url.searchParams.get(k) || ""), chat = q("chat") ? chats.get(q("chat")) : null;
      if (q("chat") && !chat) return sendJSON(res, 404, { error: L("Tarea no encontrada") });
      try { return sendJSON(res, 200, await repoBar(chat ? chat.project : q("project"), chat, q("repo"), url.searchParams.has("full"))); }
      catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    }
    if (url.pathname === "/api/gh") {
      const project = String(url.searchParams.get("project") || "");
      try {
        return sendJSON(res, 200, await githubForProject(project, String(url.searchParams.get("repo") || ""), url.searchParams.has("fresh")));
      } catch (e) {
        return sendJSON(res, 200, { error: short(e.message, 300) });
      }
    }
    if (url.pathname === "/api/reviews") {
      try { return sendJSON(res, 200, { reviews: await reviewsWithProjects() }); }
      catch (e) { return sendJSON(res, 200, { reviews: [], error: short(e.message, 300) }); }
    }
    if (url.pathname === "/api/gh/pr") {
      const number = Number(url.searchParams.get("number"));
      try {
        const r = await projectRepo(String(url.searchParams.get("project") || ""), String(url.searchParams.get("repo") || ""));
        if (!r || !Number.isInteger(number) || number < 1) return sendJSON(res, 400, { error: L("PR no válido") });
        return sendJSON(res, 200, await prDetail(r.repo, number));
      } catch (e) {
        return sendJSON(res, 502, { error: short(e.message, 300) });
      }
    }
    if (url.pathname === "/api/gh/copilot") {
      const number = Number(url.searchParams.get("number"));
      try {
        const r = await projectRepo(String(url.searchParams.get("project") || ""), String(url.searchParams.get("repo") || ""));
        if (!r || !Number.isInteger(number) || number < 1) return sendJSON(res, 400, { error: L("PR no válido") });
        const st = await copilotReview(r.repo, number);
        return sendJSON(res, 200, { ...st, comments: undefined });
      } catch (e) {
        return sendJSON(res, 502, { error: short(e.message, 300) });
      }
    }
    if (url.pathname === "/api/tools") {
      try {
        return sendJSON(res, 200, await toolCatalog(String(url.searchParams.get("project") || ""), url.searchParams.has("fresh")));
      } catch (e) {
        return sendJSON(res, 200, { error: short(e.message, 300) });
      }
    }
    // Triage of the team's board: its backlog with what each ticket is missing; the boards to pick it from.
    if (url.pathname === "/api/triage") {
      const project = url.searchParams.get("project") || "", cfg = jiraConfig(), b = boardFor(project);
      if (!cfg) return sendJSON(res, 200, { configured: false });
      if (!b) return sendJSON(res, 200, { configured: true, board: null });
      try { return sendJSON(res, 200, { configured: true, ...(await triage.load(cfg, b.id, { fresh: url.searchParams.has("fresh") })), skill: triageSkill(project) }); }
      catch (e) { return sendJSON(res, 200, { configured: true, board: b, error: short(e.message, 300) }); }
    }
    if (url.pathname === "/api/triage/boards") {
      const cfg = jiraConfig();
      if (!cfg) return sendJSON(res, 200, { boards: [] });
      try { return sendJSON(res, 200, { boards: await triage.boards(cfg, url.searchParams.get("q") || "") }); }
      catch (e) { return sendJSON(res, 200, { boards: [], error: short(e.message, 300) }); }
    }
    if (url.pathname === "/api/estado") {
      const project = String(url.searchParams.get("project") || "");
      if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("Proyecto desconocido") });
      try { return sendJSON(res, 200, statusForPage(await projectStatus(project, url.searchParams.has("fresh"), url.searchParams.has("light")))); }
      catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
    }
    if (url.pathname === "/api/jira/flow") {
      const project = String(url.searchParams.get("project") || "");
      if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("Proyecto desconocido") });
      try { return sendJSON(res, 200, await jiraFlow(project)); }
      catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
    }
    if (url.pathname === "/api/jira/overview") {
      const project = String(url.searchParams.get("project") || "");
      if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("Proyecto desconocido") });
      try { return sendJSON(res, 200, await jiraOverview(project, url.searchParams.has("fresh"))); }
      catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
    }
    // "Listo para probar" of the tickets on screen (keys=A-1,A-2…), or one ticket in full (key=A-1) with the dev's checks.
    if (url.pathname === "/api/jira/ready" || url.pathname === "/api/jira/ticket") {
      const project = String(url.searchParams.get("project") || "");
      if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("Proyecto desconocido") });
      const one = url.pathname === "/api/jira/ticket";
      const keys = one ? [String(url.searchParams.get("key") || "")] : String(url.searchParams.get("keys") || "").split(",").slice(0, 60);
      if (!keys.length || !keys.every((k) => JIRA_ISSUE_RE.test(k))) return sendJSON(res, 400, { error: L("Incidencia no válida") });
      try {
        const got = await jiraReady(project, keys, url.searchParams.has("fresh"));
        if (one) return sendJSON(res, 200, got[keys[0]] || { error: L("Incidencia no válida") });
        return sendJSON(res, 200, { items: Object.fromEntries(Object.entries(got).map(([k, v]) => [k, readyCompact(v)])) });
      } catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
    }
    if (url.pathname === "/api/qa/setup") {
      try { return sendJSON(res, 200, await qaSetup(String(url.searchParams.get("project") || ""))); }
      catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    }
    if (url.pathname === "/api/jira") {
      const project = String(url.searchParams.get("project") || "");
      const scope = url.searchParams.get("scope") === "mine" ? "mine" : "open";
      try {
        const filters = { q: url.searchParams.get("q") || "", epic: url.searchParams.get("epic") || "", cat: url.searchParams.get("cat") || "" };
        return sendJSON(res, 200, await jiraForProject(project, scope, url.searchParams.get("sprint") === "1", url.searchParams.has("fresh"), filters));
      } catch (e) {
        return sendJSON(res, 200, { configured: true, linked: jiraLinks[project] || null, error: short(e.message, 300), issues: [] });
      }
    }
    if (url.pathname === "/api/mcp/use") {
      try { return sendJSON(res, 200, await history.mcpUse(String(url.searchParams.get("project") || ""))); }
      catch (e) { return sendJSON(res, 500, { error: short(e.message, 300) }); }
    }
    if (url.pathname === "/api/mcp/global") {
      try { return sendJSON(res, 200, { mcp: await mcpAll(url.searchParams.has("fresh")) }); }
      catch (e) { return sendJSON(res, 500, { error: short(e.message, 300) }); }
    }
    if (url.pathname === "/api/spend") {
      const days = [1, 7, 30, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 30;
      try {
        return sendJSON(res, 200, await history.report(days));
      } catch (e) {
        return sendJSON(res, 500, { error: short(e.message, 300) });
      }
    }
    if (url.pathname === "/api/archived") {
      const list = [...chats.values()].filter((c) => c.archived).sort((a, b) => b.updated - a.updated)
        .map((c) => ({ id: c.id, title: c.title, project: c.project, repo: locate(c.cwd).repo || "", updated: c.updated, turns: c.turns || 0 }));
      const worktrees = archivedWorktrees().map(({ path: p, branch, project }) => ({ path: p, branch, project }));
      return sendJSON(res, 200, { chats: list, worktrees });
    }
    // Web app manifest and icons: lets the browser install the panel as an app.
    const APP_FILES = { "manifest.webmanifest": "application/manifest+json", "icon.svg": "image/svg+xml", "icon-192.png": "image/png", "icon-512.png": "image/png" };
    if (parts.length === 1 && APP_FILES[parts[0]]) {
      res.writeHead(200, { "Content-Type": APP_FILES[parts[0]], "Cache-Control": "max-age=3600" });
      return res.end(fs.readFileSync(path.join(HERE, parts[0])));
    }
    if (parts[0] === "vendor") {
      const files = {
        "xterm.js": ["@xterm/xterm/lib/xterm.js", "text/javascript"],
        "xterm.css": ["@xterm/xterm/css/xterm.css", "text/css"],
        "addon-fit.js": ["@xterm/addon-fit/lib/addon-fit.js", "text/javascript"],
      };
      const f = files[parts[1]];
      if (!f || parts.length !== 2) return sendJSON(res, 404, { error: "not found" });
      res.writeHead(200, { "Content-Type": f[1] + "; charset=utf-8", "Cache-Control": "max-age=3600" });
      return res.end(fs.readFileSync(path.join(HERE, "node_modules", f[0])));
    }
    // A screenshot of a quality check: only files the panel itself wrote, by strict names.
    if (parts[0] === "api" && parts[1] === "chats" && parts[3] === "evidence" && parts.length === 6) {
      const chat = chats.get(parts[2]);
      if (!chat || !/^[a-z0-9]+-[a-z0-9-]{1,40}$/.test(parts[4]) || !/^[a-zA-Z0-9-]{1,80}\.png$/.test(parts[5])) return sendJSON(res, 404, { error: "not found" });
      const file = path.join(EVIDENCE, chat.id, parts[4], parts[5]);
      let st;
      try { st = fs.statSync(file); } catch { return sendJSON(res, 404, { error: L("Esa captura ya no existe") }); }
      res.writeHead(200, { "Content-Type": "image/png", "Content-Length": st.size, "Cache-Control": "private, max-age=86400, immutable", "X-Content-Type-Options": "nosniff" });
      fs.createReadStream(file).pipe(res);
      return;
    }
    if (url.pathname === "/api/projects/quality") {
      try { const chat = projectQualityChat(url.searchParams.get("project"), url.searchParams.get("repo")); await qualityCatchUp(chat); return sendJSON(res, 200, qualityPayload(chat)); }
      catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    }
    if (parts[0] === "api" && parts[1] === "chats" && parts[3] === "quality" && parts.length === 4) {
      const chat = chats.get(parts[2]);
      if (!chat) return sendJSON(res, 404, { error: L("Tarea no encontrada") });
      const name = url.searchParams.get("repo") || "";
      try { await qualityCatchUp(chat, qualityScope(chat, name).cwd); return sendJSON(res, 200, qualityPayload(chat, name)); }
      catch (e) { return sendJSON(res, 500, { error: short(e.message, 300) }); }
    }
    if (parts[0] === "api" && parts[1] === "chats" && parts[3] === "term" && parts.length === 4) {
      const c = chats.get(parts[2]);
      if (!c) return sendJSON(res, 404, { error: L("no existe") });
      const t = termOpen(c);
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write(`data: ${JSON.stringify({ d: t.backlog.join("") })}\n\n`);
      t.clients.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
      req.on("close", () => {
        clearInterval(ping);
        t.clients.delete(res);
      });
      return;
    }
    // A pasted file, to show it in the conversation. Only files the panel saved itself.
    if (url.pathname === "/api/file") {
      const p = uploadPath(url.searchParams.get("path"));
      if (!p) return sendJSON(res, 404, { error: "not found" });
      const type = IMAGE_TYPES[path.extname(p).toLowerCase()];
      res.writeHead(200, {
        "Content-Type": type || "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=86400",
        ...(!type && { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(p))}` }),
      });
      return fs.createReadStream(p).pipe(res);
    }
    if (url.pathname === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write(": hi\n\n");
      clients.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
      req.on("close", () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }
    return sendJSON(res, 404, { error: "not found" });
  }

  if (req.method !== "POST") return sendJSON(res, 405, { error: "method" });
  const origin = req.headers.origin;
  // Pasted or dropped file: raw bytes, name in X-Filename (a custom header, so other sites can't post here).
  if (url.pathname === "/api/upload") {
    if ((origin && !ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ""))) || !req.headers["x-filename"]) return sendJSON(res, 403, { error: "forbidden" });
    let name = "";
    try { name = decodeURIComponent(String(req.headers["x-filename"])); } catch {}
    name = path.basename(name).replace(/[^\p{L}\p{N}._ -]+/gu, "_").replace(/^[.\s]+/, "").slice(-120) || "archivo";
    if (Number(req.headers["content-length"]) > UPLOAD_MAX) return sendJSON(res, 413, { error: L("El archivo pasa de {mb} MB", { mb: UPLOAD_MAX >> 20 }) });
    const dir = path.join(UPLOADS, `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(4).toString("hex")}`);
    const file = path.join(dir, name);
    try {
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > UPLOAD_MAX) return sendJSON(res, 413, { error: L("El archivo pasa de {mb} MB", { mb: UPLOAD_MAX >> 20 }) });
        chunks.push(c);
      }
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, Buffer.concat(chunks));
    } catch {
      return sendJSON(res, 500, { error: L("No se pudo guardar el archivo") });
    }
    return sendJSON(res, 200, attachmentsOf([file])[0]);
  }
  if ((origin && !ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ""))) || !(req.headers["content-type"] || "").startsWith("application/json")) {
    return sendJSON(res, 403, { error: "forbidden" });
  }
  let body;
  try {
    body = await readBody(req);
  } catch {
    return sendJSON(res, 400, { error: L("JSON inválido") });
  }

  if (url.pathname === "/api/setup/root") {
    try { setRoot(body.path); await refreshProjects(); return sendJSON(res, 200, { ok: true, root: tilde(DEV), projects: projectsCache.data.length }); }
    catch (e) { return sendJSON(res, 400, { error: e.message }); }
  }
  if (url.pathname === "/api/reviews/hide") {
    const u = String(body.url || ""), updated = String(body.updated || "");
    if (!/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(u) || (body.hide !== false && !updated)) return sendJSON(res, 400, { error: L("PR no válido") });
    hideReview(u, updated, body.hide !== false);
    return sendJSON(res, 200, { ok: true });
  }
  if (url.pathname === "/api/setup/done") {
    saveConfig({ onboarded: true });
    return sendJSON(res, 200, { ok: true });
  }
  if (url.pathname === "/api/stop") {
    const busy = [...chats.values()].filter((c) => !c.archived && runtime.has(c.id) && c.status !== "idle");
    if (busy.length && !body.force) return sendJSON(res, 409, { error: L("Hay {n} tareas trabajando: se cortarán", { n: busy.length }), busy: busy.length });
    sendJSON(res, 200, { ok: true });
    setTimeout(stopSelf, 300);
    return;
  }
  // Self-update when the app opens. {apply:false}: only look; {apply:true}: pull, then restart.
  if (url.pathname === "/api/update") {
    if (update.busy) return sendJSON(res, 409, { error: L("Ya se está actualizando") });
    update.busy = true;
    try {
      if (!body.apply) return sendJSON(res, 200, { ...(await withVersions(await updateCheck())), version });
      return sendJSON(res, 200, await runUpdate());
    } catch (e) {
      return sendJSON(res, 500, { error: L("No se pudo actualizar: ") + short(e.message, 300) });
    } finally { update.busy = false; }
    return;
  }
  if (url.pathname === "/api/purge-worktrees") {
    // One copy in the way of a new task ({project, repo, branch}): only when no open task uses it.
    if (body.branch) {
      let proj;
      try { ({ target: proj } = projectTarget(String(body.project || ""), String(body.repo || ""))); }
      catch (e) { return sendJSON(res, 400, { error: e.message }); }
      const branch = String(body.branch);
      if (!proj || !BRANCH_RE.test(branch)) return sendJSON(res, 400, { error: L("Nombre de rama no válido") });
      const dir = copyDir(proj.path, branch);
      const err = await inRepoQueue(proj.path, async () => {
        if (!fs.existsSync(dir)) return "";
        if (openIn(dir)) return L("Una tarea abierta usa esa copia");
        try { await removeCopy(dir); } catch (e) { return L("No se borró: ") + short(e.message, 160); }
        for (const c of chats.values()) if (c.worktree?.path === dir) { c.worktree = { ...c.worktree, repo: proj.path, removed: true }; save(c); }
        return "";
      });
      invalidateGit();
      return err ? sendJSON(res, 409, { error: err }) : sendJSON(res, 200, { ok: true });
    }
    try { return sendJSON(res, 200, await purgeWorktrees()); }
    catch (e) { return sendJSON(res, 500, { error: short(e.message, 300) }); }
  }
  if (url.pathname === "/api/restart") {
    // Working tasks get cut: say so first, and only go ahead when asked again (force).
    const busy = [...chats.values()].filter((c) => !c.archived && runtime.has(c.id) && c.status !== "idle");
    if (busy.length && !body.force) return sendJSON(res, 409, { error: L("Hay {n} tareas trabajando: se cortarán", { n: busy.length }), busy: busy.length });
    sendJSON(res, 200, { ok: true, started: BOOT });
    setTimeout(restartSelf, 300);
    return;
  }

  // New task
  if (url.pathname === "/api/chats") {
    invalidateGit();
    let ws, proj;
    try { ({ proj: ws, target: proj } = projectTarget(body.project, String(body.repo || ""))); }
    catch (e) { return sendJSON(res, 400, { error: e.message }); }
    let branch = String(body.branch || "").trim();
    // Workspace root: Claude sees every repo, but there is no git there to branch or copy.
    if (!proj) {
      if (body.worktree || branch) return sendJSON(res, 400, { error: L("En la raíz de {p} no hay git: elige un repo para trabajar en una rama o copia aparte.", { p: ws.name }) });
      const seen = ws.repos.some((r) => r.name === body.activeRepo) ? { activeRepo: body.activeRepo } : {}; // the one selected in the page
      const chat = createChat(ws, short(body.title, 80), body.mode, { ...seen, ...jiraOf(body), ...qaOf(body), ...triageOf(body), ...estadoOf(body), ...sourcesOf(body), ...modelOf(body), ...draftOf(body), ...(typeof body.chrome === "boolean" && { chrome: body.chrome }) });
      startWith(chat, body);
      return sendJSON(res, 200, { id: chat.id });
    }
    const where = { name: ws.name, path: proj.path };
    // Another agent in the same project: its own git worktree (own folder, own branch), so they never share files.
    if (body.worktree) {
      if (!branch) branch = `agent/${new Date().toISOString().slice(5, 10)}-${crypto.randomBytes(2).toString("hex")}`;
      if (!BRANCH_RE.test(branch)) return sendJSON(res, 400, { error: L("Nombre de rama no válido") });
      if (branch === proj.branch) return sendJSON(res, 409, { error: L("{b} ya está en la carpeta principal. Pon otra rama para la copia aparte.", { b: branch }) });
      const dir = copyDir(proj.path, branch);
      // The page that asked shows how far the checkout is ("Preparando workspace… 12%"), by its own token.
      const prepare = /^[a-z0-9]{8,32}$/.test(String(body.prepare || "")) ? String(body.prepare) : "";
      let shown = -1;
      const progress = prepare ? (chunk) => {
        for (const m of String(chunk).matchAll(/Updating files:\s+(\d{1,3})%/g)) {
          const pct = Math.min(100, Number(m[1]));
          if (pct !== shown) { shown = pct; broadcast({ type: "prepare", token: prepare, pct }); }
        }
      } : null;
      // Two `git worktree add` at once in the same repo fight over .git/config.lock and one fails:
      // queue them per repo (several "Que lo arregle Claude" clicks in a row).
      const err = await inRepoQueue(proj.path, async () => {
        if (fs.existsSync(dir)) return openIn(dir) ? L("Ya hay una copia aparte con esa rama")
          : { error: L("Ya hay una copia aparte con esa rama, pero ninguna tarea abierta la usa. Bórrala desde los avisos (campana) y vuelve a intentarlo."), purge: { project: ws.name, repo: proj.name, branch } };
        const exists = (await git(proj.path, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)).ok;
        // gitLong: checking out a big repo takes well over git()'s 4 s, and a killed checkout leaves a half-made copy.
        try { await gitRun(proj.path, ["worktree", "add", ...(prepare ? [] : ["--quiet"]), ...(exists ? [dir, branch] : ["-b", branch, dir])], progress); return ""; }
        catch (e) { return "git: " + short(e.message, 300); }
      });
      if (err) return sendJSON(res, 409, typeof err === "string" ? { error: err } : err);
      try {
        const local = path.join(proj.path, ".claude", "settings.local.json");
        if (fs.existsSync(local)) { fs.mkdirSync(path.join(dir, ".claude"), { recursive: true }); fs.copyFileSync(local, path.join(dir, ".claude", "settings.local.json")); }
      } catch {}
      // Keep the copies out of `git status` without touching the project's .gitignore.
      const exclude = path.join((await git(proj.path, "rev-parse", "--git-common-dir")).out, "info", "exclude");
      const abs = path.isAbsolute(exclude) ? exclude : path.join(proj.path, exclude);
      try {
        const cur = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
        if (!cur.split("\n").includes("/.claude/worktrees/")) {
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.appendFileSync(abs, (cur && !cur.endsWith("\n") ? "\n" : "") + "/.claude/worktrees/\n");
        }
      } catch {}
      const chat = createChat(where, short(body.title, 80), body.mode, { cwd: dir, worktree: { path: dir, branch }, ...jiraOf(body), ...qaOf(body), ...triageOf(body), ...estadoOf(body), ...sourcesOf(body), ...modelOf(body), ...draftOf(body), ...(typeof body.chrome === "boolean" && { chrome: body.chrome }) });
      startWith(chat, body);
      return sendJSON(res, 200, { id: chat.id });
    }
    if (branch && branch !== proj.branch) {
      if (!BRANCH_RE.test(branch)) return sendJSON(res, 400, { error: L("Nombre de rama no válido") });
      const busy = [...chats.values()].some((c) => c.cwd === proj.path && runtime.has(c.id));
      if (busy) return sendJSON(res, 409, { error: L("Hay otra tarea abierta en {p}. Cambiar de rama le movería los archivos. Termínala o usa la rama actual ({b}).", { p: proj.name, b: proj.branch }) });
      const exists = (await git(proj.path, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)).ok;
      const r = await (exists ? git(proj.path, "switch", branch) : git(proj.path, "switch", "-c", branch));
      if (!r.ok) return sendJSON(res, 409, { error: "git: " + r.out });
      invalidateGit();
    }
    const chat = createChat(where, short(body.title, 80), body.mode, { ...jiraOf(body), ...qaOf(body), ...triageOf(body), ...estadoOf(body), ...sourcesOf(body), ...modelOf(body), ...draftOf(body), ...(typeof body.chrome === "boolean" && { chrome: body.chrome }) });
    startWith(chat, body);
    return sendJSON(res, 200, { id: chat.id });
  }

  // Links from the page open in the person's default browser (their profile and logins),
  // not in the panel's own Chrome window. Only web links; nothing else gets handed to xdg-open.
  if (url.pathname === "/api/tools") {
    try {
      await setTool(String(body.project || ""), String(body.kind || ""), String(body.name || ""), !!body.enabled);
      return sendJSON(res, 200, { ok: true });
    } catch (e) {
      return sendJSON(res, 400, { error: short(e.message, 300) });
    }
  }

  // Git in a project open with no task, from the header.
  if (url.pathname === "/api/projects/git") {
    return gitAction(res, body, () => {
      const { target } = projectTarget(String(body.project || ""), String(body.repo || ""));
      if (!target) throw new Error(L("Aquí no hay un repositorio git"));
      return target.path;
    });
  }
  if (parts[0] === "api" && parts[1] === "projects" && parts[2] === "quality" && parts.length === 4) {
    try { return sendJSON(res, 200, await qualityAction(projectQualityChat(body.project, body.repo), parts[3], body)); }
    catch (e) { return sendJSON(res, e.message === "not found" ? 404 : 400, { error: short(e.message, 300) }); }
  }

  if (url.pathname === "/api/mcp/global") {
    try { return sendJSON(res, 200, await setMcpGlobal(String(body.name || ""), String(body.action || ""))); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  }

  if (url.pathname === "/api/ports/close") {
    try { return sendJSON(res, 200, await closePort(body)); }
    catch (e) { return sendJSON(res, 409, { error: e.message }); }
  }

  if (url.pathname === "/api/open") {
    let target;
    try { target = new URL(String(body.url || "")); } catch { return sendJSON(res, 400, { error: L("Enlace no válido") }); }
    if (!["http:", "https:"].includes(target.protocol)) return sendJSON(res, 400, { error: L("Solo abro enlaces web") });
    spawn(process.platform === "darwin" ? "open" : "xdg-open", [target.href], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
    return sendJSON(res, 200, { ok: true });
  }

  if (url.pathname === "/api/import") {
    const sid = String(body.sessionId || "");
    if (!SID_RE.test(sid)) return sendJSON(res, 400, { error: L("Id de sesión no válido") });
    if ([...chats.values()].some((c) => c.sdkSessionId === sid)) return sendJSON(res, 409, { error: L("Esa sesión ya está en el panel") });
    try {
      const chat = await importSession(sid);
      return sendJSON(res, 200, { id: chat.id });
    } catch (e) {
      return sendJSON(res, 400, { error: short(e.message, 300) });
    }
  }

  // GitHub actions from the panel. Each one is a click by the person; nothing here runs on its own.
  if (parts[0] === "api" && parts[1] === "gh") {
    try {
      const project = String(body.project || "");
      const r = await projectRepo(project, String(body.repo || ""));
      if (!r) return sendJSON(res, 400, { error: L("Este proyecto no tiene repo en GitHub") });
      const number = Number(body.number);
      const okNumber = Number.isInteger(number) && number > 0;
      if (parts[2] === "merge") {
        const method = String(body.method || "");
        if (!okNumber) return sendJSON(res, 400, { error: L("PR no válido") });
        if (!r.methods.includes(method)) return sendJSON(res, 400, { error: L("Ese tipo de merge no está permitido en el repo") });
        if (body.admin && !r.canBypass) return sendJSON(res, 403, { error: L("Solo un admin del repo puede saltarse las reglas") });
        const args = ["pr", "merge", String(number), "-R", r.repo, "--" + method];
        if (body.deleteBranch) args.push("--delete-branch");
        if (body.admin) args.push("--admin");
        await gh(args, { timeout: 60_000 });
        ghCache.clear();
        // Close the loop: the Jira issue named in the PR moves on, as far as the team's workflow says.
        let jiraStatus = null, jiraNote = null, jiraError = null;
        const key = String(body.jiraKey || "");
        if (key && JIRA_ISSUE_RE.test(key)) {
          try { const m = await jiraMerged(key); jiraStatus = m.status || null; jiraNote = m.note || null; } catch (e) { jiraError = short(e.message, 200); }
        }
        for (const c of chats.values()) if (c.delivery?.prs?.some((p) => p.repo === r.repo && p.number === number)) handOver(c);
        return sendJSON(res, 200, { ok: true, jiraKey: key || null, jiraStatus, jiraNote, jiraError });
      }
      if (parts[2] === "ready") {
        if (!okNumber) return sendJSON(res, 400, { error: L("PR no válido") });
        await gh(["pr", "ready", String(number), "-R", r.repo]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "rerun") {
        const id = String(body.runId || "");
        if (!/^\d{1,20}$/.test(id)) return sendJSON(res, 400, { error: L("Ejecución no válida") });
        await gh(["run", "rerun", id, "-R", r.repo, ...(body.failedOnly ? ["--failed"] : [])]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "close") {
        if (!okNumber) return sendJSON(res, 400, { error: L("PR no válido") });
        const comment = short(String(body.comment || ""), 2000).trim();
        await gh(["pr", "close", String(number), "-R", r.repo, ...(comment ? ["--comment", comment] : [])]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "issue-close") {
        if (!okNumber) return sendJSON(res, 400, { error: L("Issue no válido") });
        const comment = short(String(body.comment || ""), 2000).trim();
        await gh(["issue", "close", String(number), "-R", r.repo, ...(comment ? ["--comment", comment] : [])]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "issue-create") {
        const title = String(body.title || "").trim();
        const text = String(body.body || "").trim();
        if (!title || title.length > 256 || /[\r\n]/.test(title)) return sendJSON(res, 400, { error: L("Ponle un título (una línea)") });
        if (text.length > 20_000) return sendJSON(res, 400, { error: L("La descripción es demasiado larga") });
        const out = (await gh(["issue", "create", "-R", r.repo, "--title", title, "--body", text])).trim();
        ghCache.clear();
        const url = out.split(/\s+/).find((x) => /^https:\/\/github\.com\/.+\/issues\/\d+$/.test(x)) || "";
        return sendJSON(res, 200, { ok: true, url, number: Number(url.split("/").pop()) || null });
      }
      if (parts[2] === "issue-assign") {
        // Before giving an issue to Claude: assign it to you, like a Jira issue. Best effort on the page's side.
        if (!okNumber) return sendJSON(res, 400, { error: L("Issue no válido") });
        await gh(["issue", "edit", String(number), "-R", r.repo, "--add-assignee", "@me"]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "branch-delete") {
        // Several at once; each one is checked, and the default branch is never touched.
        const names = Array.isArray(body.branches) ? body.branches.map(String) : [];
        if (!names.length || names.length > 100 || names.some((b) => !REMOTE_BRANCH_RE.test(b) || b === r.defaultBranch)) return sendJSON(res, 400, { error: L("Rama no válida") });
        const failed = [];
        for (const b of names) {
          try { await gh(["api", "-X", "DELETE", `repos/${r.repo}/git/refs/heads/${b.split("/").map(encodeURIComponent).join("/")}`]); }
          catch (e) { failed.push(`${b}: ${short(e.message, 120)}`); }
        }
        ghCache.clear();
        return sendJSON(res, 200, { ok: true, deleted: names.length - failed.length, failed });
      }
      if (parts[2] === "codeql") {
        // CodeQL "default setup": GitHub picks the languages and runs it on push and PRs. Needs admin.
        await gh(["api", "-X", "PATCH", `repos/${r.repo}/code-scanning/default-setup`, "-f", "state=configured"]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "secret-scanning") {
        await gh(["api", "-X", "PATCH", `repos/${r.repo}`, "-f", "security_and_analysis[secret_scanning][status]=enabled", "-f", "security_and_analysis[secret_scanning_push_protection][status]=enabled"]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "copilot-review") {
        if (!okNumber) return sendJSON(res, 400, { error: L("PR no válido") });
        const st = await copilotRequest(r.repo, number);
        return sendJSON(res, 200, { ok: true, ...st, comments: undefined });
      }
      if (parts[2] === "copilot-claude") {
        if (!okNumber) return sendJSON(res, 400, { error: L("PR no válido") });
        const c = typeof body.chat === "string" ? chats.get(body.chat) : null;
        if (!c || c.project !== project) return sendJSON(res, 404, { error: L("Tarea no encontrada") });
        if (c.archived) return sendJSON(res, 409, { error: L("Está archivada. Reactívala para escribirle.") });
        return sendJSON(res, 200, { ok: true, ...(await copilotToClaude(c, r.repo, number)) });
      }
      if (parts[2] === "update-branch") {
        // Brings the base branch into the PR branch (a merge commit), the same as GitHub's "Update branch".
        if (!okNumber) return sendJSON(res, 400, { error: L("PR no válido") });
        await gh(["pr", "update-branch", String(number), "-R", r.repo], { timeout: 60_000 });
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "dependabot") {
        const checks = String(body.checks || "").trim() || DEFAULT_CHECKS;
        if (checks.length > 500 || /[\r\n]/.test(checks)) return sendJSON(res, 400, { error: L("Los checks van en una sola línea") });
        const out = await dependabotApply(project, String(body.repo || ""), r, { checks, deploy: !!body.deploy });
        ghCache.clear();
        return sendJSON(res, 200, { ok: true, ...out });
      }
      if (parts[2] === "alerts") {
        // Turns Dependabot alerts on (needs admin on the repo). Turning them off stays on GitHub.
        await gh(["api", "-X", "PUT", `repos/${r.repo}/vulnerability-alerts`]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "autofix") {
        // Dependabot security updates: GitHub opens the fix PRs itself.
        await gh(["api", "-X", body.enable ? "PUT" : "DELETE", `repos/${r.repo}/automated-security-fixes`]);
        ghCache.clear();
        return sendJSON(res, 200, { ok: true, autoFix: !!body.enable });
      }
    } catch (e) {
      return sendJSON(res, 502, { error: short(e.message, 300) });
    }
    return sendJSON(res, 404, { error: "not found" });
  }

  // Triage: pick the team's board, change one ticket, or prepare the files for Claude to propose the triage.
  if (url.pathname === "/api/triage/board") {
    const id = String(body.id ?? "");
    if (!id) { saveConfig({ teamBoard: null }); return sendJSON(res, 200, { ok: true, board: null }); }
    const cfg = jiraConfig();
    if (!cfg) return sendJSON(res, 400, { error: L("Conecta Jira primero") });
    if (!BOARD_ID_RE.test(id)) return sendJSON(res, 400, { error: L("Tablero no válido") });
    try {
      const b = await jiraCached(cfg, `/rest/agile/1.0/board/${id}`, 600_000);
      const board = { id: String(b.id), name: String(b.name || "").slice(0, 120), type: b.type };
      saveConfig({ teamBoard: board });
      return sendJSON(res, 200, { ok: true, board });
    } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  }
  if (url.pathname === "/api/triage/act") {
    const cfg = jiraConfig();
    if (!cfg) return sendJSON(res, 400, { error: L("Conecta Jira primero") });
    try { await triage.act(cfg, { key: body.key, action: String(body.action || ""), value: body.value }); return sendJSON(res, 200, { ok: true }); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  }
  if (url.pathname === "/api/triage/claude") {
    const project = String(body.project || ""), cfg = jiraConfig(), b = boardFor(project);
    if (!cfg || !b) return sendJSON(res, 400, { error: L("Elige primero el tablero del equipo (Preferencias → Equipo)") });
    try {
      const data = await triage.load(cfg, b.id);
      if (!data.issues.length) return sendJSON(res, 400, { error: L("No hay nada pendiente de triaje en {b}", { b: data.board.name }) });
      const r = triage.prepare(data, triageSkill(project));
      return sendJSON(res, 200, { id: r.id, text: r.text, count: data.issues.length, board: data.board.name });
    } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  // "Estado del proyecto" → a Claude action: the panel writes the data, the page then starts the task with { estado: id }.
  }
  if (url.pathname === "/api/estado/prepare") {
    const project = String(body.project || ""), action = String(body.action || "");
    if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("Proyecto desconocido") });
    if (!Object.hasOwn(ESTADO_ACTIONS, action)) return sendJSON(res, 400, { error: L("Acción no válida") });
    try { return sendJSON(res, 200, await prepareStatus(project, action)); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  }
  // The team's document: link (or unlink with url ""), check it now, or read one skill.
  if (url.pathname === "/api/team") {
    const action = String(body.action || "");
    try {
      if (action === "link") {
        const link = String(body.url || "").trim();
        if (link.length > 2000) return sendJSON(res, 400, { error: L("Ese enlace es demasiado largo") });
        if (!link) {
          saveConfig({ teamDoc: "" });
          team = null; teamError = "";
          fs.rmSync(TEAM_DIR, { recursive: true, force: true });
          refreshProjectTeams();
          return sendJSON(res, 200, { ok: true, team: null });
        }
        // Saved only once it could be read.
        const prev = panelConfig.teamDoc;
        saveConfig({ teamDoc: link });
        try { await teamSync(true); } catch (e) { saveConfig({ teamDoc: prev || "" }); teamError = ""; throw e; }
        if (!team.skills.length) return sendJSON(res, 200, { ok: true, team: teamStatus(), warning: L("El documento no tiene apartados: pon un título por cada cosa (por ejemplo «Definition of Done») y, si quieres, agrúpalos en «Para todos», «DEV», «QA», «EM» y «PM».") });
      } else if (action === "sync") {
        if (!panelConfig.teamDoc) return sendJSON(res, 400, { error: L("Aún no hay documento del equipo") });
        await teamSync(true);
      } else if (action === "project") {
        const t = teamStatus(String(body.project || "-"));
        return t ? sendJSON(res, 200, t) : sendJSON(res, 404, { error: L("Ese proyecto no existe") });
      } else if (action === "skill") {
        const project = String(body.project || "");
        const s = (project ? projectTeams.get(project) : globalTeam())?.skills.find((x) => x.name === String(body.name || ""));
        if (!s) return sendJSON(res, 404, { error: L("Esa skill no existe") });
        return sendJSON(res, 200, { name: s.name, title: s.title, role: s.role, body: s.body });
      } else return sendJSON(res, 400, { error: "action" });
    } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    return sendJSON(res, 200, { ok: true, team: teamStatus() });
  }
  // Suggested next messages near the plan's limit: on or off (Preferences → Modelo).
  if (url.pathname === "/api/suggestions") {
    if (typeof body.nearLimit !== "boolean") return sendJSON(res, 400, { error: L("Valor no válido") });
    if (body.nearLimit !== (panelConfig.suggestNearLimit === true)) {
      saveConfig({ suggestNearLimit: body.nearLimit });
      // It is set when Claude Code starts: idle tasks start again with their next message; busy ones keep theirs until they close.
      for (const c of chats.values()) { const rt = runtime.get(c.id); if (rt && c.status === "idle" && !runningNow(c).procs) rt.input.close(); }
    }
    return sendJSON(res, 200, { ok: true, nearLimit: body.nearLimit });
  }
  // Who uses this panel (the select in the top bar): dev, qa, em or pm. It changes what the page puts first.
  if (url.pathname === "/api/role") {
    const role = String(body.role || "");
    // Empty: whatever the team's document says.
    if (role && !ROLES.has(role)) return sendJSON(res, 400, { error: L("Rol no válido") });
    saveConfig({ role });
    // The team's skills follow the role: everyone's plus this role's.
    try { buildTeams(); } catch {}
    return sendJSON(res, 200, { ok: true, role: myRole(), team: teamStatus() });
  }
  // Figma: the token goes from the form to a 0600 file, checked against Figma first.
  if (url.pathname === "/api/projects/lang") {
    const project = String(body.project || ""), lang = String(body.lang || "");
    const known = async () => (await projectsNow()).some((p) => p.name === project);
    if (!(await known()) && !(invalidateGit(), await known())) return sendJSON(res, 404, { error: L("Ese proyecto no existe") });
    if (lang && !LANGS.has(lang)) return sendJSON(res, 400, { error: L("Idioma no válido") });
    const map = { ...panelConfig.publishLang };
    if (lang) map[project] = lang; else delete map[project];
    saveConfig({ publishLang: map });
    return sendJSON(res, 200, { ok: true });
  }
  // Set up a workspace from a shared document: first what it would take (plan), then do it (setup):
  // a folder in the projects folder, each repo the document lists cloned inside, and the document linked to it.
  if (url.pathname === "/api/context/plan") {
    const link = String(body.url || "").trim();
    if (!link || link.length > 2000) return sendJSON(res, 400, { error: L("Pega el enlace al documento") });
    let doc;
    try { doc = await projectContext.preview(link); } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    const name = freeFolderName(doc.title);
    const list = doc.repos.filter((r) => GH_REPO_RE.test(r));
    const local = await clonedRepos(list);
    const repos = list.map((r) => { const at = local.get(r.toLowerCase()) || ""; return { repo: r, elsewhere: at ? tilde(at) : "", project: at ? projectOfPath(at) : "" }; });
    // Every repo already lives in one project of the panel: link the document there instead of a second copy.
    const owners = new Set(repos.map((r) => r.project));
    const only = repos.length && owners.size === 1 && !owners.has("") ? [...owners][0] : "";
    // So is a project that already has this very document, even if the document has grown: its context view offers the rest.
    const mine = only || (await projectsNow()).find((p) => panelConfig.sharedDoc?.[p.name] === link)?.name || "";
    const existing = mine ? { name: mine, linked: panelConfig.sharedDoc?.[mine] || "", missing: repos.filter((r) => r.project !== mine && missingRepos(mine).some((m) => m.repo === r.repo)).length } : null;
    return sendJSON(res, 200, { title: doc.title, url: doc.url, links: doc.links, name, root: tilde(DEV), repos, existing });
  }
  if (url.pathname === "/api/context/setup") {
    const link = String(body.url || "").trim(), name = String(body.name || "").trim();
    // Each repo is cloned, or, with how "link", the copy you already have is linked in (a symbolic link: same folder,
    // same branches; the panel looks it up again here, a path never comes from the page).
    const repos = (Array.isArray(body.repos) ? body.repos : []).map((r) => (typeof r === "string" ? { repo: r, how: "clone" } : { repo: String(r?.repo || ""), how: r?.how === "link" ? "link" : "clone" }))
      .filter((r) => GH_REPO_RE.test(r.repo)).slice(0, 30);
    if (!link || link.length > 2000) return sendJSON(res, 400, { error: L("Pega el enlace al documento") });
    if (!FOLDER_RE.test(name)) return sendJSON(res, 400, { error: L("El nombre de la carpeta solo puede llevar letras, números, puntos, guiones y guiones bajos") });
    const dir = path.join(DEV, name);
    let existing = [];
    try { existing = fs.readdirSync(dir); } catch {}
    if (fs.existsSync(dir) && (!fs.statSync(dir).isDirectory() || existing.some((f) => !f.startsWith(".")))) return sendJSON(res, 409, { error: L("Ya existe una carpeta {n} con cosas dentro: elige otro nombre", { n: name }) });
    if (setupBusy.has(name)) return sendJSON(res, 409, { error: L("Ya se está montando {n}", { n: name }) });
    setupBusy.add(name);
    try {
      // The document must be readable before anything is created.
      let doc;
      try { doc = await projectContext.preview(link); } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
      fs.mkdirSync(dir, { recursive: true });
      const results = [];
      const local = repos.some((r) => r.how === "link") ? await clonedRepos(repos.filter((r) => r.how === "link").map((r) => r.repo)) : new Map();
      for (const { repo: r, how } of repos) {
        if (fs.existsSync(repoDest(dir, r))) { results.push({ repo: r, ok: true, note: L("ya estaba") }); continue; }
        try { results.push({ repo: r, ok: true, note: await addRepo(dir, r, how, local) }); }
        catch (e) { results.push({ repo: r, ok: false, error: short(e.message, 300) }); }
      }
      // What was left out on purpose is not announced as missing later.
      skipRepos(name, doc.repos.filter((r) => !repos.some((x) => x.repo === r)));
      const map = { ...panelConfig.sharedDoc, [name]: link };
      saveConfig({ sharedDoc: map });
      invalidateGit();
      let syncError = "";
      try { await projectContext.sync(name, link, { force: true }); linkJiraFromDoc(name); } catch (e) { syncError = short(e.message, 300); }
      return sendJSON(res, 200, { ok: true, name, path: tilde(dir), results, syncError });
    } finally { setupBusy.delete(name); }
  }
  // Repos the document lists and the project doesn't have: the list (with the copy you may already have somewhere else),
  // adding one (link to that copy, or clone), or leaving it out.
  if (url.pathname === "/api/context/missing" || url.pathname === "/api/context/repo") {
    const project = String(body.project || "");
    const proj = (await projectsNow()).find((p) => p.name === project);
    if (!proj || !sharedDoc(project)) return sendJSON(res, 404, { error: L("Este proyecto no tiene documento compartido") });
    const missing = missingRepos(project);
    if (url.pathname === "/api/context/missing") {
      const local = await clonedRepos(missing.map((r) => r.repo));
      // A project that is one repo can't hold others inside: those need a folder for all of them.
      return sendJSON(res, 200, { workspace: !!proj.workspace, url: sharedDoc(project), repos: missing.map((r) => ({ ...r, elsewhere: local.has(r.repo.toLowerCase()) ? tilde(local.get(r.repo.toLowerCase())) : "" })) });
    }
    const repo = String(body.repo || ""), how = String(body.how || "");
    if (!missing.some((r) => r.repo === repo)) return sendJSON(res, 404, { error: L("Ese repo no falta en {p}", { p: project }) });
    if (!["link", "clone", "skip"].includes(how)) return sendJSON(res, 400, { error: "how" });
    const others = (panelConfig.skipRepos?.[project] || []).filter((r) => r !== repo);
    if (how === "skip") { skipRepos(project, [...others, repo]); return sendJSON(res, 200, { ok: true }); }
    if (!proj.workspace) return sendJSON(res, 400, { error: L("{p} es un solo repo: monta una carpeta con todos los del documento", { p: project }) });
    if (setupBusy.has(project)) return sendJSON(res, 409, { error: L("Ya se está montando {n}", { n: project }) });
    if (fs.existsSync(repoDest(proj.path, repo))) return sendJSON(res, 409, { error: L("Ya hay una carpeta {n} en {p}", { n: path.basename(repoDest(proj.path, repo)), p: project }) });
    setupBusy.add(project);
    try { await addRepo(proj.path, repo, how, how === "link" ? await clonedRepos([repo]) : new Map()); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    finally { setupBusy.delete(project); }
    skipRepos(project, others);
    invalidateGit();
    await projectsNow();
    return sendJSON(res, 200, { ok: true });
  }
  // The local copy of a project's context, to look at it: the list of files, or one of them.
  if (url.pathname === "/api/context/files" || url.pathname === "/api/context/file") {
    const project = String(body.project || "");
    if (!panelConfig.sharedDoc?.[project]) return sendJSON(res, 404, { error: L("Este proyecto no tiene documento compartido") });
    const list = projectContext.files(project);
    if (!list) return sendJSON(res, 404, { error: L("Aún no hay copia local: pulsa Actualizar") });
    if (url.pathname === "/api/context/files") return sendJSON(res, 200, { ...list, folder: tilde(list.folder), status: projectContext.status(project), review: projectContext.review(project, briefSkip(project)) });
    try { return sendJSON(res, 200, { file: String(body.file || ""), content: projectContext.read(project, String(body.file || "")) }); }
    catch (e) { return sendJSON(res, 404, { error: short(e.message, 300) }); }
  }
  // Shared project context: link (or unlink, with url "") a team document, check it now, or forget the local copy.
  if (url.pathname === "/api/context") {
    const project = String(body.project || ""), action = String(body.action || "");
    const known = async () => (await projectsNow()).some((p) => p.name === project);
    if (!(await known()) && !(invalidateGit(), await known())) return sendJSON(res, 404, { error: L("Ese proyecto no existe") });
    const map = { ...panelConfig.sharedDoc };
    const before = teamSkillsOn(project);
    try {
      if (action === "link") {
        const link = String(body.url || "").trim();
        if (link.length > 2000) return sendJSON(res, 400, { error: L("Ese enlace es demasiado largo") });
        if (!link) {
          delete map[project];
          saveConfig({ sharedDoc: map });
          projectContext.clear(project); refreshProjectTeam(project);
          return sendJSON(res, 200, { ok: true, shared: null });
        }
        // Saved only once the document could be read: a typo or a page without access is said right away.
        await projectContext.sync(project, link, { force: link !== map[project] });
        map[project] = link;
        saveConfig({ sharedDoc: map });
        refreshProjectTeam(project);
        linkJiraFromDoc(project);
      } else if (action === "sync") {
        if (!map[project]) return sendJSON(res, 400, { error: L("Este proyecto no tiene documento compartido") });
        await projectContext.sync(project, map[project]);
        // Its skills may come, all or some, from the document in Preferences → Equipo.
        const own = projectTeams.get(project), base = globalTeam();
        if (panelConfig.teamDoc && (!own || !base || own.url === base.url)) await teamSync().catch(() => {});
      } else if (action === "clear") {
        projectContext.clear(project); refreshProjectTeam(project);
      } else return sendJSON(res, 400, { error: "action" });
    } catch (e) {
      return sendJSON(res, 400, { error: short(e.message, 300) });
    }
    return sendJSON(res, 200, { ok: true, shared: map[project] ? sharedInfo(project) : null, skills: skillChanges(before, teamSkillsOn(project)) });
  }
  if (url.pathname === "/api/figma/config") {
    const token = String(body.token || "").trim();
    if (!token || token.length > 500 || /\s/.test(token)) return sendJSON(res, 400, { error: L("Pega el token completo") });
    let me;
    try { me = await quality.figmaMe(token, L); } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    fs.mkdirSync(path.dirname(FIGMA_CONFIG), { recursive: true, mode: 0o700 });
    fs.writeFileSync(FIGMA_CONFIG, JSON.stringify({ token, handle: me.handle || me.email || "" }), { mode: 0o600 });
    fs.chmodSync(FIGMA_CONFIG, 0o600);
    return sendJSON(res, 200, { ok: true, handle: me.handle || me.email || "" });
  }
  if (url.pathname === "/api/figma/disconnect") {
    fs.rmSync(FIGMA_CONFIG, { force: true });
    return sendJSON(res, 200, { ok: true });
  }
  if (parts[0] === "api" && parts[1] === "jira") {
    try {
      const project = String(body.project || "");
      // Connect from the page: the token goes from the form to a 0600 file, checked against Jira first.
      if (parts[2] === "config") {
        const site = String(body.site || "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
        const email = String(body.email || "").trim();
        const token = String(body.token || "").trim();
        if (!/^[A-Za-z0-9.-]+\.atlassian\.net$/.test(site)) return sendJSON(res, 400, { error: L("El sitio es del tipo tu-sitio.atlassian.net") });
        if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 200) return sendJSON(res, 400, { error: L("Email no válido") });
        if (!token || token.length > 1000 || /\s/.test(token)) return sendJSON(res, 400, { error: L("Pega el token de API completo") });
        let me;
        try {
          me = await jira({ site, email, token }, "GET", "/rest/api/3/myself");
        } catch {
          return sendJSON(res, 400, { error: L("Jira no acepta ese email y token. Revisa que el token sea de esta cuenta.") });
        }
        fs.mkdirSync(path.dirname(JIRA_CONFIG), { recursive: true, mode: 0o700 });
        fs.writeFileSync(JIRA_CONFIG, JSON.stringify({ site, email, token }), { mode: 0o600 });
        fs.chmodSync(JIRA_CONFIG, 0o600);
        jiraCache.clear();
        loadMe().catch(() => {});
        return sendJSON(res, 200, { ok: true, site, name: me.displayName || email });
      }
      if (parts[2] === "disconnect") {
        fs.rmSync(JIRA_CONFIG, { force: true });
        jiraCache.clear();
        jiraMe = {};
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "link") {
        if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("Proyecto desconocido") });
        const key = String(body.key || "").trim().toUpperCase();
        if (key && !JIRA_KEY_RE.test(key)) return sendJSON(res, 400, { error: L("Clave de proyecto Jira no válida") });
        if (key) jiraLinks[project] = key; else delete jiraLinks[project];
        writeJSON(JIRA_LINKS_FILE, jiraLinks);
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "create") {
        const summary = short(body.summary, 250);
        if (!summary) return sendJSON(res, 400, { error: L("Ponle un título") });
        const typeId = String(body.type || ""), epic = String(body.epic || "");
        if (typeId && !/^\d{1,10}$/.test(typeId)) return sendJSON(res, 400, { error: L("Tipo de incidencia no válido") });
        if (epic && !JIRA_ISSUE_RE.test(epic)) return sendJSON(res, 400, { error: L("Épica no válida") });
        return sendJSON(res, 200, await jiraCreate(project, summary, short(body.description, 5000), { typeId, epic }));
      }
      if (parts[2] === "transitions" || parts[2] === "transition") {
        const key = String(body.key || "");
        if (!JIRA_ISSUE_RE.test(key)) return sendJSON(res, 400, { error: L("Incidencia no válida") });
        if (parts[2] === "transitions") return sendJSON(res, 200, { transitions: await jiraTransitions(key) });
        const id = String(body.id || "");
        if (!/^\d{1,10}$/.test(id)) return sendJSON(res, 400, { error: L("Estado no válido") });
        return sendJSON(res, 200, await jiraTransition(key, id));
      }
      if (parts[2] === "qa") {
        const key = String(body.key || "");
        if (!JIRA_ISSUE_RE.test(key)) return sendJSON(res, 400, { error: L("Incidencia no válida") });
        if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("Proyecto desconocido") });
        const mode = String(body.mode || "qa");
        if (!QA_MODES.has(mode)) return sendJSON(res, 400, { error: L("Tipo de tarea no válido") });
        const g = await jiraQa(project, String(body.repo || ""), key, mode);
        return sendJSON(res, 200, { id: g.id, mode: g.mode, text: g.text, issue: g.issue, prs: g.prs, comments: g.comments });
      }
      if (parts[2] === "start") {
        const key = String(body.key || "");
        if (!JIRA_ISSUE_RE.test(key)) return sendJSON(res, 400, { error: L("Incidencia no válida") });
        return sendJSON(res, 200, await jiraStart(key));
      }
    } catch (e) {
      return sendJSON(res, 502, { error: short(e.message, 300) });
    }
    return sendJSON(res, 404, { error: "not found" });
  }

  const chat = parts[0] === "api" && parts[1] === "chats" ? chats.get(parts[2]) : null;
  if (!chat) return sendJSON(res, 404, { error: L("Tarea no encontrada") });
  const action = parts[3];

  // A file the chat talks about, opened in VS Code (in the window of the folder or copy it is in).
  if (action === "vscode") {
    const raw = String(body.file || "").trim();
    if (!raw || raw.length > 1000 || raw.includes("\0")) return sendJSON(res, 400, { error: L("Archivo no válido") });
    const line = Math.max(0, Math.min(1e7, parseInt(body.line, 10) || 0));
    // Where the task works now, its folder, the other copies it used and, above several repos, each of them.
    const ws = projects().find((p) => p.name === chat.project);
    const dirs = [...new Set([qualityDir(chat), chat.cwd, ...(chat.work?.copies || []), ...(ws?.workspace && chat.cwd === ws.path ? ws.repos.map((r) => r.path) : [])])].filter((d) => fs.existsSync(d));
    const found = await findFile(raw.replace(/^~(?=\/|$)/, os.homedir()), dirs, chat.touched || []), abs = found.abs;
    if (!abs) return sendJSON(res, 404, { error: found.many ? L("Hay varios {f}: {l}", { f: raw, l: found.many.slice(0, 4).map((f) => path.relative(dirs.find((d) => f.startsWith(d + path.sep)), f)).join(", ") + (found.many.length > 4 ? "…" : "") }) : L("No encuentro {f}", { f: raw }) });
    const st = fs.statSync(abs), home = dirs.filter((d) => abs === d || abs.startsWith(d + path.sep)).sort((a, b) => b.length - a.length)[0];
    const bin = vscodeBin();
    if (!bin) return sendJSON(res, 409, { error: L("No encuentro VS Code (el comando `code`). Instálalo o pon su ruta en CLAUDE_PANEL_EDITOR.") });
    const target = st.isFile() && line ? `${abs}:${line}` : abs;
    const args = home && abs !== home ? [home, "-g", target] : st.isFile() ? ["-g", target] : [abs];
    spawn(bin, args, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
    return sendJSON(res, 200, { ok: true });
  }

  // A QA task's verdict, from its two buttons: the ticket goes where the team document says.
  if (action === "qa-result") {
    if (!qaTask(chat) || !["ok", "fail"].includes(body.result)) return sendJSON(res, 400, { error: "bad request" });
    try { return sendJSON(res, 200, await qaResult(chat, body.result)); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  }

  if (action === "quality" && parts.length === 5) {
    try { return sendJSON(res, 200, await qualityAction(chat, parts[4], body)); }
    catch (e) { return sendJSON(res, e.message === "not found" ? 404 : 400, { error: short(e.message, 300) }); }
  }

  if (action === "send") {
    if (chat.archived) return sendJSON(res, 409, { error: L("Está archivada. Reactívala para escribirle.") });
    const text = String(body.text || "").trim();
    const files = attachmentsOf(body.files);
    if (!text && !files.length) return sendJSON(res, 400, { error: L("Mensaje vacío") });
    send(chat, text, files);
    return sendJSON(res, 200, { ok: true });
  }

  if (action === "model-offer") {
    const settle = offerWaits.get(chat.id);
    if (!settle || chat.modelOffer?.id !== body.id) return sendJSON(res, 409, { error: L("Ya no hay cambio de modelo pendiente") });
    settle(body.accept === true);
    return sendJSON(res, 200, { ok: true });
  }

  if (action === "answer") {
    const rt = runtime.get(chat.id);
    const p = rt?.pending.get(body.pendingId);
    if (!p) return sendJSON(res, 409, { error: L("Esa pregunta ya no está pendiente") });
    rt.pending.delete(body.pendingId);
    const kind = chat.pending?.kind;
    chat.pending = null;
    chat.status = "working";
    if (kind === "question") {
      const answers = {};
      for (const [k, v] of Object.entries(body.answers || {})) answers[String(k)] = short(v, 2000);
      p.resolve({ behavior: "allow", updatedInput: { ...p.toolInput, answers } });
      touch(chat, { t: "user", text: Object.values(answers).join(" · ") || L("(sin respuesta)") });
    } else if (body.decision === "allow" || body.decision === "always") {
      // Approving a plan leaves plan mode, as in the terminal.
      if (p.toolName === "ExitPlanMode" && chat.mode === "plan") chat.mode = "default";
      p.resolve({ behavior: "allow", updatedInput: p.toolInput, ...(body.decision === "always" ? { updatedPermissions: p.suggestions } : {}) });
      touch(chat, { t: "tool", icon: "check", text: body.decision === "always" ? L("Permitido (y no volverá a preguntar)") : L("Permitido") });
    } else {
      const why = short(body.message, 500);
      p.resolve({ behavior: "deny", message: why ? `El usuario no lo permite: ${why}` : "El usuario no lo permite. Pregúntale cómo seguir." });
      touch(chat, { t: "tool", icon: "x", text: L("No permitido") + (why ? `: ${why}` : "") });
    }
    return sendJSON(res, 200, { ok: true });
  }

  if (action === "stop") {
    // Stop means stop: the messages still queued behind the turn are dropped too, instead of running next.
    const rt = runtime.get(chat.id);
    if (rt) rt.cutting = false;
    const gone = new Set(rt?.input.dropAll());
    for (const [u, id] of held) if (id === chat.id) { held.delete(u); gone.add(u); }
    if (rt) {
      const turnOver = chat.awaitingAgents;
      const r = await rt.q.interrupt({ cancelQueued: true }).catch(() => null);
      for (const u of r?.cancelled || []) gone.add(u);
      // The turn had already ended and only background work was left: that is what there is to stop.
      if (turnOver && chat.awaitingAgents) {
        const ids = (rt.live || Object.values(chat.agents || {}).filter((a) => a.status === "running" && a.taskId).map((a) => ({ task_id: a.taskId }))).filter((t) => !t.ambient).map((t) => t.task_id);
        const stopped = new Set();
        await Promise.all(ids.map((id) => rt.q.stopTask(id).then(() => stopped.add(id), () => {})));
        if (rt.live) rt.live = rt.live.filter((t) => !stopped.has(t.task_id));
        for (const a of Object.values(chat.agents || {})) if (stopped.has(a.taskId)) agentEnd(a, "stopped");
        // Claude may have started a turn meanwhile: then its own end settles the task.
        if (chat.awaitingAgents && runtime.get(chat.id) === rt) { clearTimeout(rt.settleTimer); settleChat(chat); armIdle(chat); }
      }
    }
    let n = 0;
    for (const e of chat.log) if (e.queued && gone.has(e.uuid)) { unsent(chat, e); n++; }
    touch(chat, { t: "system", icon: "stop", text: n ? L("Parado por ti. {n} mensaje(s) en cola sin enviar.", { n }) : L("Parado por ti") });
    return sendJSON(res, 200, { ok: true, unsent: n });
  }

  // "Enviar ya": cuts what Claude is doing so it reads every queued message now, in order.
  if (action === "sendnow") {
    const rt = runtime.get(chat.id), waiting = chat.log.filter((e) => e.queued);
    if (!waiting.length) return sendJSON(res, 409, { error: L("No hay mensajes en cola: Claude ya los ha leído.") });
    if (!rt || rt.retired || waiting.some((e) => held.has(e.uuid))) return sendJSON(res, 409, { error: L("La tarea está arrancando: los mensajes salen en cuanto esté lista.") });
    // A second click must not cut the turn that is about to read them.
    if (rt.cutting || waiting.some((e) => rt.forced?.has(e.uuid))) return sendJSON(res, 409, { error: L("Claude ya está recibiendo los mensajes en cola.") });
    rt.cutting = true;
    rt.forced = new Set(waiting.map((e) => e.uuid));
    try { await rt.q.interrupt(); } catch {
      rt.cutting = false; rt.forced = null;
      return sendJSON(res, 502, { error: L("No se pudo cortar lo que Claude está haciendo. Los mensajes siguen en cola.") });
    }
    touch(chat, { t: "system", icon: "zap", text: L("Cortado por ti para enviar ya {n} mensaje(s) en cola", { n: waiting.length }) });
    return sendJSON(res, 200, { ok: true });
  }

  // A message sent while Claude works, taken back before Claude reads it. Its text goes back to the message box.
  if (action === "unsend") {
    const entry = chat.log.find((e) => e.t === "user" && e.uuid && e.uuid === body.uuid);
    if (!entry) return sendJSON(res, 404, { error: L("Mensaje no encontrado") });
    if (entry.queued && await unsend(chat, entry)) {
      unsent(chat, entry);
      touch(chat);
      return sendJSON(res, 200, { ok: true, text: entry.text, files: entry.files || [] });
    }
    if (entry.queued) setEntry(chat, entry, { queued: false });
    return sendJSON(res, 409, { error: L("Claude ya lo ha leído. Si no quieres que siga con ello, pulsa Parar.") });
  }

  if (action === "chrome") {
    const rt = runtime.get(chat.id);
    if (rt && chat.status !== "idle") return sendJSON(res, 409, { error: L("Está trabajando. Espera a que termine o párala.") });
    chat.chrome = !!body.on;
    rt?.input.close(); // the next message starts the session again with or without --chrome
    touch(chat, { t: "system", icon: "globe", text: L(chat.chrome ? "Claude in Chrome activado" : "Claude in Chrome desactivado") });
    return sendJSON(res, 200, { ok: true, chrome: chat.chrome });
  }

  // Undo: files back to how they were before one of your messages. The conversation stays as it is.
  if (action === "rewind") {
    const entry = chat.log.find((e) => e.t === "user" && e.uuid && e.uuid === body.uuid);
    if (!entry) return sendJSON(res, 404, { error: L("Ese mensaje no se puede deshacer (es de antes de esta función)") });
    if (chat.status !== "idle") return sendJSON(res, 409, { error: L("Espera a que Claude termine (o páralo) antes de deshacer") });
    if (!chat.sdkSessionId) return sendJSON(res, 409, { error: L("Esta tarea aún no ha empezado") });
    const rt = runtime.get(chat.id) || startRuntime(chat);
    let r;
    // The preview lists the files; the real rewind only says whether it worked, so it goes after one.
    try {
      await rt.q.initializationResult();
      r = await rt.q.rewindFiles(entry.uuid, { dryRun: true });
      if (r?.canRewind && !body.dryRun) { const done = await rt.q.rewindFiles(entry.uuid); r = { ...r, ...done, filesChanged: r.filesChanged, insertions: r.insertions, deletions: r.deletions }; }
    }
    catch (e) { armIdle(chat); return sendJSON(res, 409, { error: L("No se pudo deshacer: ") + short(e.message, 200) }); }
    armIdle(chat);
    if (!r?.canRewind) return sendJSON(res, 409, { error: r?.error ? L("No se pudo deshacer: ") + short(r.error, 200) : L("No hay copia de los archivos de ese momento") });
    const files = (r.filesChanged || []).map((f) => path.relative(chat.cwd, f) || f);
    if (!body.dryRun) {
      touch(chat, { t: "system", icon: "history", text: L("Deshecho: {n} archivos como estaban antes de «{m}» (+{a} −{d})", { n: files.length, m: short(entry.text, 60), a: r.insertions || 0, d: r.deletions || 0 }) });
      gitStateCache.delete(chat.cwd);
    }
    return sendJSON(res, 200, { ok: true, files, insertions: r.insertions || 0, deletions: r.deletions || 0, skippedLinks: r.skippedLinks || 0 });
  }
  // Fork: a new task that starts from this conversation (whole, or cut just before one of your messages).
  if (action === "fork") {
    const at = body.uuid ? chat.log.findIndex((e) => e.t === "user" && e.uuid === body.uuid) : -1;
    if (body.uuid && at < 0) return sendJSON(res, 404, { error: L("Ese mensaje no se puede usar para bifurcar (es de antes de esta función)") });
    const cut = at >= 0 ? chat.log[at].prev : undefined;
    let sessionId = null;
    if (chat.sdkSessionId && !(at >= 0 && !cut)) {
      try { ({ sessionId } = await forkSession(chat.sdkSessionId, { dir: chat.cwd, ...(cut && { upToMessageId: cut }) })); }
      catch (e) { return sendJSON(res, 409, { error: L("No se pudo bifurcar: ") + short(e.message, 200) }); }
    }
    const base = chat.title || L("tarea");
    const copy = createChat({ name: chat.project, path: chat.cwd }, short(L("{t} (bifurcada)", { t: base }), 80), chat.mode, {
      cwd: chat.cwd, ...(chat.repo && { repo: chat.repo }), ...(chat.worktree && { worktree: chat.worktree }), ...(chat.jiraKey && { jiraKey: chat.jiraKey }),
      ...(chat.modelPref && { modelPref: chat.modelPref }), ...(chat.effort && { effort: chat.effort }), ...(typeof chat.chrome === "boolean" && { chrome: chat.chrome }),
      sdkSessionId: sessionId, lastUuid: null, forkOf: chat.id,
    });
    // The fork renumbers every message: the copied ones can't be undone or forked from, and "prev" for the next one is the fork's own last message.
    if (sessionId) copy.lastUuid = (await getSessionMessages(sessionId, { dir: chat.cwd }).catch(() => [])).findLast((m) => m.uuid && !m.parent_tool_use_id && (m.type === "user" || m.type === "assistant"))?.uuid || null;
    copy.log = (at >= 0 ? chat.log.slice(0, at) : chat.log.slice()).map(({ uuid, prev, ...e }) => e);
    copy.asks = (at >= 0 ? chat.asks.slice(0, chat.log.slice(0, at).filter((e) => e.t === "user").length) : chat.asks.slice());
    copy.titleManual = true;
    touch(copy, { t: "system", icon: "git-branch", text: L("Bifurcada de «{t}»", { t: short(base, 60) }) + (at >= 0 ? L(", justo antes de «{m}»", { m: short(chat.log[at].text, 60) }) : "") + L(". Comparte carpeta con la original: los cambios de archivos de una se ven en la otra.") });
    return sendJSON(res, 200, { ok: true, id: copy.id, text: at >= 0 ? chat.log[at].text : "" });
  }
  if (action === "styles") {
    try { return sendJSON(res, 200, await listStyles(chat.cwd)); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 200) }); }
  }
  // … → Ajustes de la tarea. Fast mode and style change live; spend cap and backup model, from the next session.
  if (action === "settings") {
    const rt = runtime.get(chat.id), notes = [];
    if ("fast" in body) {
      const fast = !!body.fast;
      if (rt) { try { await rt.q.applyFlagSettings({ fastMode: fast }); } catch (e) { return sendJSON(res, 409, { error: L("Claude no acepta el modo rápido: ") + short(e.message, 200) }); } }
      if (fast !== !!chat.fast) notes.push(L(fast ? "modo rápido activado" : "modo rápido desactivado"));
      chat.fast = fast;
    }
    if ("outputStyle" in body) {
      const st = String(body.outputStyle || "").slice(0, 80);
      if (rt) { try { await rt.q.applyFlagSettings({ outputStyle: st || null }); } catch (e) { return sendJSON(res, 409, { error: L("Claude no acepta ese estilo: ") + short(e.message, 200) }); } }
      if (st !== (chat.outputStyle || "")) notes.push(L("estilo: {s}", { s: st || L("el de siempre") }));
      chat.outputStyle = st || null;
    }
    let restart = false;
    if ("budgetUsd" in body) {
      const b = Math.max(0, Math.min(1000, Number(body.budgetUsd) || 0));
      if (b !== (chat.budgetUsd || 0)) { notes.push(b ? L("límite de gasto: {b} $ por sesión", { b }) : L("sin límite de gasto")); restart = true; }
      chat.budgetUsd = b || null;
    }
    if ("fallbackModel" in body) {
      const fm = String(body.fallbackModel || "");
      if (fm && !MODEL_RE.test(fm)) return sendJSON(res, 400, { error: L("Modelo no válido") });
      if (fm !== (chat.fallbackModel || "")) { notes.push(fm ? L("modelo de reserva: {m}", { m: modelsCache.data?.find((m) => m.value === fm)?.displayName || fm }) : L("sin modelo de reserva")); restart = true; }
      chat.fallbackModel = fm || null;
    }
    // Spend cap and backup model are session options: an idle session closes so the next message starts with them.
    if (restart && rt && chat.status === "idle") rt.input.close();
    else if (restart && rt) notes.push(L("se aplica cuando termine lo que está haciendo"));
    if (notes.length) touch(chat, { t: "system", icon: "gear", text: L("Ajustes: ") + notes.join(" · ") });
    return sendJSON(res, 200, { ok: true, fast: !!chat.fast, outputStyle: chat.outputStyle || "", budgetUsd: chat.budgetUsd || 0, fallbackModel: chat.fallbackModel || "" });
  }
  if (action === "agent-stop") {
    const a = chat.agents?.[String(body.id || "")];
    const rt = runtime.get(chat.id);
    if (!a || a.status !== "running" || !rt) return sendJSON(res, 409, { error: L("Ese subagente ya no está trabajando") });
    if (!a.taskId) return sendJSON(res, 409, { error: L("Aún no se puede parar: espera unos segundos") });
    try { await rt.q.stopTask(a.taskId); } catch (e) { return sendJSON(res, 409, { error: L("No se pudo parar: ") + short(e.message, 200) }); }
    return sendJSON(res, 200, { ok: true });
  }
  if (action === "model") {
    const model = String(body.model || "");
    if (model && !MODEL_RE.test(model)) return sendJSON(res, 400, { error: L("Modelo no válido") });
    const rt = runtime.get(chat.id);
    if (rt) {
      try { await rt.q.setModel(model || undefined); }
      catch (e) { return sendJSON(res, 409, { error: L("Claude no acepta ese modelo: ") + short(e.message, 200) }); }
    }
    chat.modelPref = model || null;
    chat.autoModel = null; // chosen by hand: the automatic model no longer applies
    offerWaits.get(chat.id)?.(false);
    const name = modelsCache.data?.find((m) => m.value === model)?.displayName || model || L("el de siempre");
    touch(chat, { t: "system", text: L("Modelo: {m}", { m: name }) });
    return sendJSON(res, 200, { ok: true, model: chat.modelPref });
  }
  if (action === "effort") {
    const effort = String(body.effort || "");
    if (effort && !EFFORTS.has(effort)) return sendJSON(res, 400, { error: L("Nivel no válido") });
    const rt = runtime.get(chat.id);
    if (rt) {
      try { await rt.q.applyFlagSettings({ effortLevel: effort || null }); }
      catch (e) { return sendJSON(res, 409, { error: L("Claude no acepta ese nivel: ") + short(e.message, 200) }); }
    }
    chat.effort = effort || null;
    const EFFORT_ES = { low: "bajo", medium: "medio", high: "alto", xhigh: "muy alto", max: "máximo" };
    touch(chat, { t: "system", text: L("Esfuerzo: {e}", { e: effort ? L(EFFORT_ES[effort]) : L("el del modelo") }) });
    return sendJSON(res, 200, { ok: true, effort: chat.effort });
  }
  if (action === "mode") {
    const mode = String(body.mode || "");
    if (!MODES.has(mode)) return sendJSON(res, 400, { error: L("Modo no válido") });
    const rt = runtime.get(chat.id);
    if (rt) {
      try {
        const r = await rt.q.setPermissionMode(mode);
        chat.mode = r?.mode && MODES.has(r.mode) ? r.mode : mode;
      } catch (e) {
        return sendJSON(res, 409, { error: L("Claude no acepta ese modo: ") + short(e.message, 200) });
      }
    } else {
      chat.mode = mode; // applied when the session starts again
    }
    touch(chat, { t: "system", text: L("Modo: {m}", { m: MODE_LABEL[chat.mode] ? L(MODE_LABEL[chat.mode]) : chat.mode }) });
    return sendJSON(res, 200, { ok: true, mode: chat.mode });
  }

  if (action === "term") {
    const t = terms.get(chat.id);
    const what = parts[4];
    if (what === "close") {
      t?.proc.kill("SIGHUP");
      return sendJSON(res, 200, { ok: true });
    }
    if (!t) return sendJSON(res, 409, { error: L("La terminal no está abierta") });
    if (what === "input") {
      const data = String(body.data ?? "");
      if (data.length > 100_000) return sendJSON(res, 413, { error: L("Demasiado texto de golpe") });
      t.proc.stdin.write(data);
      return sendJSON(res, 200, { ok: true });
    }
    if (what === "resize") {
      const rows = Math.trunc(Number(body.rows)), cols = Math.trunc(Number(body.cols));
      if (rows > 0 && rows < 1000 && cols > 0 && cols < 1000) t.proc.stdio[3].write(`${rows} ${cols}\n`);
      return sendJSON(res, 200, { ok: true });
    }
    return sendJSON(res, 404, { error: "not found" });
  }

  // Git from the header, in one of the repos the task works in.
  if (action === "git") return gitAction(res, body, () => repoDir(chat, String(body.repo || "")), chat);
  // The repo picked in the header: GitHub, standards and (at the root of a workspace) what Claude takes by default.
  if (action === "repo") {
    const name = String(body.repo || "");
    try { if (!name || !projectTarget(chat.project, name).target) throw new Error(L("Nombre no válido")); } catch (e) { return sendJSON(res, 400, { error: e.message }); }
    chat.activeRepo = name;
    save(chat);
    broadcast({ type: "chat", chat: summary(chat) });
    return sendJSON(res, 200, { ok: true });
  }

  if (action === "git-init") {
    const g = await chatGit(chat, true);
    if (g.isRepo) return sendJSON(res, 409, { error: L("Ya es un repositorio git") });
    if (!g.canInit) return sendJSON(res, 400, { error: L("Solo creo repositorios en una carpeta de proyecto dentro de {d}", { d: tilde(DEV) }) });
    const r = await git(chat.cwd, "init", "-b", "main");
    if (!r.ok) return sendJSON(res, 500, { error: "git: " + short(r.out, 300) });
    invalidateGit();
    touch(chat, { t: "system", icon: "git-branch", text: L("Repositorio git creado (rama main)") });
    return sendJSON(res, 200, { ok: true, ...(await chatGit(chat, true)) });
  }

  if (action === "rename") {
    chat.title = short(body.title, 80);
    // Typed by the person: automatic titles leave it alone. Clearing it hands it back to them.
    chat.titleManual = !!chat.title;
    touch(chat);
    if (!chat.title) retitle(chat);
    return sendJSON(res, 200, { ok: true });
  }

  if (action === "archive") {
    const rt = runtime.get(chat.id);
    if (rt && chat.status !== "idle") return sendJSON(res, 409, { error: L("Está trabajando. Párala antes de archivarla.") });
    rt?.input.close();
    chat.archived = true;
    touch(chat);
    let kept = [];
    if (chat.worktree?.path && !chat.worktree.removed) {
      try { ({ kept } = await purgeWorktrees({ only: chat.worktree.path, closing: chat.id })); } catch (e) { kept = [{ reason: short(e.message, 160) }]; }
    }
    purgeUploads();
    return sendJSON(res, 200, { ok: true, kept });
  }

  if (action === "unarchive") {
    // Its copy was removed with "Borrar copias": make it again from its branch, at the same place.
    const wt = chat.worktree;
    let note = "";
    if (wt?.removed) {
      if (!fs.existsSync(wt.path)) {
        try {
          // Its branch may have been deleted after the merge: then from the remote's, or from the main one.
          let from = "";
          if (!(await git(wt.repo, "rev-parse", "--verify", "--quiet", `refs/heads/${wt.branch}`)).ok)
            for (const ref of [`origin/${wt.branch}`, "origin/HEAD", "HEAD"]) if ((await git(wt.repo, "rev-parse", "--verify", "--quiet", ref + "^{commit}")).ok) { from = ref; break; }
          await gitLong(wt.repo, "worktree", "add", ...(from ? ["--no-track", "-b", wt.branch, wt.path, from] : [wt.path, wt.branch]));
          if (from) note = L("La rama {b} ya no existía: la copia se ha vuelto a crear desde {r}.", { b: wt.branch, r: from });
          invalidateGit();
        }
        catch (e) { return sendJSON(res, 409, { error: L("No se pudo volver a crear su copia aparte: ") + short(e.message, 200) }); }
      }
      delete wt.removed;
    }
    chat.archived = false;
    // Claude Code deletes old conversations (30 days by default): resuming one that is gone would fail, so it starts afresh.
    const gone = !!chat.sdkSessionId && !runtime.has(chat.id) && !sessionKept(chat.sdkSessionId);
    if (gone) chat.sdkSessionId = null;
    touch(chat, note ? { t: "system", icon: "git-branch", text: note } : undefined);
    if (gone) touch(chat, { t: "system", icon: "alert", text: L("Claude Code ya no guarda esta conversación: aquí la sigues leyendo, pero Claude no la recuerda. Cuéntale lo que necesite en el próximo mensaje.") });
    if (chat.delivery?.prs?.length) await handOver(chat); // Claude must know which of its PRs are merged
    return sendJSON(res, 200, { ok: true, gone });
  }

  if (action === "terminal") {
    if (!chat.sdkSessionId) return sendJSON(res, 409, { error: L("Esta tarea aún no ha empezado") });
    const rt = runtime.get(chat.id);
    if (rt && chat.status !== "idle") return sendJSON(res, 409, { error: L("Está trabajando. Espera a que termine o párala.") });
    rt?.input.close();
    if (!/^[A-Za-z0-9-]+$/.test(chat.sdkSessionId)) return sendJSON(res, 500, { error: "id raro" });
    const cmd = `claude --resume ${chat.sdkSessionId}; exec zsh`;
    let child;
    if (process.platform === "darwin") {
      // A .command file opens in the default terminal app, with no automation permission needed.
      const file = path.join(os.tmpdir(), `claude-panel-${chat.id}.command`);
      fs.writeFileSync(file, `#!/bin/zsh -i\ncd ${JSON.stringify(chat.cwd)} && ${cmd}\n`, { mode: 0o700 });
      child = spawn("open", [file], { detached: true, stdio: "ignore" });
    } else child = spawn("ptyxis", ["--new-window", "-d", chat.cwd, "--", "zsh", "-ic", cmd], { detached: true, stdio: "ignore" });
    child.on("error", (e) => touch(chat, { t: "error", text: L("No pude abrir la terminal: ") + e.message })).unref();
    touch(chat, { t: "system", icon: "terminal", text: L("Abierta en una terminal. Si escribes allí, vuelve aquí después y sigue: el panel retoma la conversación.") });
    return sendJSON(res, 200, { ok: true });
  }

  return sendJSON(res, 404, { error: "not found" });
});

// Scan the projects once before answering, so the first page already has them.
await refreshProjects().catch(() => {});
server.listen(PORT, "127.0.0.1", () => {
  console.log(`Panel en http://127.0.0.1:${PORT}`);
  // On start (at login, nothing is working yet): bring main up to date before anyone opens the page.
  setTimeout(async () => {
    if (update.busy) return;
    update.busy = true;
    try { const r = await runUpdate(); if (r.status === "updated" || r.status === "pending") console.log(`Actualización al arrancar (${r.fromVersion} → ${r.toVersion}):`, r.status); }
    catch (e) { console.log("No se pudo actualizar al arrancar:", short(e.message, 200)); }
    finally { update.busy = false; }
  }, 1500);
  // Files left by tasks archived before archiving deleted them (or while a copy had changes).
  setTimeout(async () => {
    try {
      const r = await purgeWorktrees(), n = purgeUploads();
      if (r.removed.length || r.kept.length || n) console.log(`Archivadas: ${r.removed.length} copias borradas, ${r.kept.length} se quedan, ${n} adjuntos borrados`);
    } catch (e) { console.log("No se pudieron borrar los archivos de las archivadas:", short(e.message, 200)); }
  }, 5000);
});
