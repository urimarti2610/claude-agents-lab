// The team's way of working, as Claude skills: one shared document (Confluence page or GitHub Markdown file) with a
// section for everyone and one per role (DEV, QA, EM, PM); each heading inside a section becomes a skill. The panel
// writes them as a local plugin that only its own tasks load, so Claude sees each skill's name and one-line
// description and reads the rest only when it applies (creating a ticket, deciding if something is done…).
import { langOf } from "./i18n/index.mjs";
import fs from "node:fs";
import path from "node:path";

const ROLE_NAMES = [
  ["all", /^(para todos|todos|todo el equipo|equipo|común|comun|general|everyone|all|whole team|team)$/i],
  ["dev", /^(dev|devs|desarrollo|desarrolladores|developers?|development|engineering)$/i],
  ["qa", /^(qa|quality|calidad|testing|tests?)$/i],
  ["em", /^(em|engineering managers?|manager|managers|gestión del equipo)$/i],
  ["pm", /^(pm|product|producto|product managers?|product owners?|po)$/i],
];
export const TEAM_ROLES = ["all", "dev", "qa", "em", "pm"];
const MAX_SKILLS = 60, MAX_BODY = 40_000;

export function roleOf(heading) {
  const t = String(heading).replace(/[*_`:]/g, "").replace(/\s*\(.*\)\s*$/, "").trim();
  return ROLE_NAMES.find(([, re]) => re.test(t))?.[0] || "";
}
export function slug(text) {
  return String(text).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50).replace(/-+$/, "") || "skill";
}
// First sentence of the body: what the skill is about, for its description (what Claude uses to pick it).
function firstSentence(body) {
  const line = body.split("\n").map((l) => l.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "").replace(/[*_`>#]/g, "").trim()).find((l) => l && !/^\|/.test(l)) || "";
  const m = line.match(/^(.{20,220}?[.!?])(\s|$)/);
  const out = (m ? m[1] : line).slice(0, 220).trim().replace(/[:;,]$/, "");
  return out && !/[.!?]$/.test(out) ? out + "." : out;
}

// ---------- "Configuración": what the whole team shares ----------

const CONFIG_RE = /^(team )?(configuraci[oó]n|config|configuration|settings|ajustes)( del equipo| general)?[\s:]*$/i;
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
// The document's lines apart: the configuration section (with the headings inside it) and everything else.
function splitConfig(markdown) {
  const config = [], rest = [];
  let level = 0, fence = false;
  for (const l of String(markdown || "").split("\n")) {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const m = !fence && l.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (m && level && m[1].length <= level) level = 0;
    if (m && !level && CONFIG_RE.test(m[2].replace(/^[^\p{L}\p{N}]+/u, ""))) { level = m[1].length; continue; }
    (level ? config : rest).push(l);
  }
  return { config, rest };
}
const personRole = (text) => String(text).split(/[,/+&]|\by\b|\band\b/).map((x) => roleOf(x)).find((r) => r && r !== "all") || "";
// Links become their text, plus the address when it is an email: the ":" in "mailto:" or in a URL must not split "Name: role".
const unlink = (text) => text.replace(/<mailto:([^\s<>?]+)[^\s<>]*>/gi, "<$1>").replace(/\[([^[\]]*)\]\(([^()\s]*)[^()]*\)/g, (_, t, href) => {
  const email = href.match(/^mailto:([^?]+)/i)?.[1];
  return email && !t.toLowerCase().includes(email.toLowerCase()) ? `${t} <${email}>` : t;
});
/**
 * What the "Configuración" section says: { board: { id, host }, lang, people: [{ name, email, role }], qaPhrases: [text],
 * prTitle: "key" | "", unknown: [line…] }, or null without one. Lines are "Key: value" (a list, loose lines or table rows):
 * the Jira board (its link), the language of what gets published, who has which role ("Ana Pérez: QA", "QA: Ana, Luis",
 * or a Persona | Rol table), the words of a "ready for QA" comment and the rule for PR titles.
 */
export function parseTeamConfig(markdown) {
  const { config } = splitConfig(markdown);
  if (!config.some((l) => l.trim())) return null;
  const out = { board: null, lang: "", people: [], unknown: [], qaPhrases: [], prTitle: "" };
  const person = (text, role) => {
    const email = text.match(/[^\s()<>[\]:|,;]+@[^\s()<>[\]:|,;]+\.[a-z]{2,}/i)?.[0].toLowerCase() || "";
    const name = (email ? text.replace(new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), "") : text).replace(/\(\s*\)|<\s*>/g, "").replace(/[*_`@\\]/g, "").replace(/\s+/g, " ").trim();
    if ((name || email) && out.people.length < 200) out.people.push({ name: name.slice(0, 100), email, role });
  };
  for (const raw of config) {
    if (!raw.trim() || /^#/.test(raw)) continue;
    const row = /^\s*\|/.test(raw), line = raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ x]\]\s+)?/, "").trim();
    const board = line.match(/https:\/\/([a-z0-9.-]+)\/[^\s)>\]|]*\/boards\/(\d{1,12})/i);
    if (board) { out.board ||= { id: board[2], host: board[1].toLowerCase() }; continue; }
    const plain = unlink(line.replace(/\*\*|__|`/g, ""));
    const cells = row ? plain.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim()) : null;
    const at = plain.search(/:(?!\/\/)|\s[—–-]\s/);
    const [key, value] = cells ? [cells[0], cells.slice(1).join(" ")] : at < 0 ? [plain, ""] : [plain.slice(0, at), plain.slice(at).replace(/^\s*[:—–-]\s*/, "")];
    // "Aviso de listo para QA: «listo para QA», «ready for QA»": the words a dev's comment uses to say a ticket can be tested.
    if (/^(aviso de listo para qa|aviso para qa|frases? de listo( para qa)?|listo para qa|ready for qa (comments?|phrases?|notice)|qa notice)\b/.test(fold(key)) && value) {
      for (const x of value.split(/[,;]|\s(?:o|or)\s/)) { const ph = fold(x.replace(/[«»"“”'‘’`]/g, "")); if (ph.length >= 3 && out.qaPhrases.length < 20) out.qaPhrases.push(ph.slice(0, 60)); }
      continue;
    }
    // "Título de las PR: empieza por la clave de Jira": the one rule for PR titles the panel checks.
    if (/^(titulos? de (las? )?(prs?|pull requests?)|prs? titles?|pull request titles?)\b/.test(fold(key)) && value) {
      if (/\b(clave|key|ticket|jira)\b/.test(fold(value))) out.prTitle = "key"; else out.unknown.push(plain.slice(0, 120));
      continue;
    }
    if (/^(idioma|lengua|language)/.test(fold(key))) {
      const v = fold(value);
      out.lang ||= langOf(v);
      if (!out.lang) out.unknown.push(plain.slice(0, 120));
      continue;
    }
    if (cells) { // Persona | Rol, in any order and with an email column if there is one
      const i = cells.findIndex((c) => personRole(c));
      if (i >= 0) person(cells.filter((_, j) => j !== i).join(" "), personRole(cells[i]));
      continue;
    }
    if (!value) continue;
    if (personRole(value)) person(key, personRole(value));
    else if (personRole(key)) for (const p of value.split(/[,;]|\sy\s|\sand\s/)) { if (p.trim()) person(p, personRole(key)); }
    else if (/^(tablero|board|rol)/.test(fold(key))) out.unknown.push(plain.slice(0, 120));
  }
  return out;
}
/** The role the list gives an Atlassian account ({ name, email }): by email, by full name, or by part of it if only one fits. */
export function roleInTeam(people = [], me = {}) {
  const email = String(me.email || "").toLowerCase(), name = fold(me.name);
  const exact = people.find((p) => p.email && p.email === email) || (name && people.find((p) => fold(p.name) === name));
  if (exact) return exact.role;
  const words = new Set(name.split(" ").filter(Boolean));
  const part = words.size ? people.filter((p) => !p.email && p.name && fold(p.name).split(" ").every((w) => words.has(w))) : [];
  return part.length === 1 ? part[0].role : "";
}

/** A whole page of the team's (way of working, definition of done…) as one skill; its section may name a role ("Team › QA"),
 * also further up when the page comes through the team document ("Equipo › DEV › Code review"): the innermost one counts. */
export function pageSkill({ title, markdown, section = "" }) {
  const body = String(markdown || "").replace(/^\s*# [^\n]*\n/, "").replace(/^\s*(Fuente|Source): .*$/m, "").trim();
  const role = section.split("›").reverse().map(roleOf).find(Boolean) || "all";
  return { role, title, name: slug(title), description: firstSentence(body.split("\n").filter((l) => !/^#/.test(l)).join("\n")), body: body.slice(0, MAX_BODY) };
}

// Markdown -> [{ role, title, body }]. Sections whose heading names a role ("Para todos", "DEV", "QA", "EM", "PM"…)
// hold that role's skills: each heading one level below is a skill. Without role headings, every top heading is a
// skill for everyone. The document's own title (its first # heading) and a "Fuente:" line are skipped.
export function parseTeamDoc(markdown, title = "") {
  const lines = splitConfig(markdown).rest;
  const heads = [];
  let fence = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const m = !fence && l.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (m) heads.push({ level: m[1].length, text: m[2].trim(), line: i });
  });
  // The page title the panel adds (# Title, then a Fuente line) is not a section.
  if (heads[0]?.level === 1 && (!title || heads[0].text === title || heads.filter((h) => h.level === 1).length === 1)) heads.shift();
  // A lone top heading with others under it is the document's own title too (a page that repeats its name inside).
  while (heads.length > 1 && heads.filter((h) => h.level === heads[0].level).length === 1 && heads.slice(1).every((h) => h.level > heads[0].level) && !roleOf(heads[0].text)) heads.shift();
  const body = (from, to) => lines.slice(from, to).join("\n").replace(/^\s*(Fuente|Source): .*$/m, "").trim();
  const nextAtOrAbove = (i, level) => { for (let j = i + 1; j < heads.length; j++) if (heads[j].level <= level) return heads[j].line; return lines.length; };
  const out = [];
  const roleHeads = heads.filter((h) => roleOf(h.text));
  const add = (role, h, i) => {
    const text = body(h.line + 1, nextAtOrAbove(i, h.level));
    if (text.length < 3) return;
    out.push({ role, title: h.text.replace(/[*_`]/g, "").trim(), body: text.slice(0, MAX_BODY) });
  };
  if (roleHeads.length) {
    const roleLevel = Math.min(...roleHeads.map((h) => h.level));
    heads.forEach((h, i) => {
      if (h.level !== roleLevel || !roleOf(h.text)) return;
      const role = roleOf(h.text), end = nextAtOrAbove(i, roleLevel);
      const inner = heads.map((x, j) => [x, j]).filter(([x]) => x.line > h.line && x.line < end);
      const skillLevel = Math.min(...inner.map(([x]) => x.level));
      for (const [x, j] of inner) if (x.level === skillLevel) add(role, x, j);
    });
  } else if (heads.length) {
    const top = Math.min(...heads.map((h) => h.level));
    heads.forEach((h, i) => { if (h.level === top) add("all", h, i); });
  }
  // Same name twice: the later one gets its role in the name.
  const seen = new Set();
  return out.slice(0, MAX_SKILLS).map((s) => {
    let name = slug(s.title);
    if (seen.has(name)) name = slug(`${s.title} ${s.role}`);
    seen.add(name);
    return { ...s, name, description: firstSentence(s.body) };
  });
}

// The skills a person gets: everyone's, plus their role's.
export const skillsFor = (skills, role) => skills.filter((s) => s.role === "all" || s.role === role);

/** What an update did to the skills, by title: { added, removed, changed }. */
export function skillChanges(before, after) {
  const was = new Map(before.map((s) => [s.name, s])), now = new Set(after.map((s) => s.name));
  return {
    added: after.filter((s) => !was.has(s.name)).map((s) => s.title),
    removed: before.filter((s) => !now.has(s.name)).map((s) => s.title),
    changed: after.filter((s) => was.has(s.name) && was.get(s.name).body !== s.body).map((s) => s.title),
  };
}

// Writes the plugin folder (built aside, then swapped in): .claude-plugin/plugin.json and skills/<name>/SKILL.md.
export function writePlugin(dir, { team, url, skills }) {
  const name = slug(team) || "equipo";
  const tmp = dir + ".tmp-" + process.pid;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, ".claude-plugin"), { recursive: true });
  fs.writeFileSync(path.join(tmp, ".claude-plugin", "plugin.json"), JSON.stringify({ name, version: "1.0.0", description: `How ${team} works (from ${url})` }, null, 1));
  for (const s of skills) {
    const d = path.join(tmp, "skills", s.name);
    fs.mkdirSync(d, { recursive: true });
    const desc = `${team}: ${s.title}.${s.description ? " " + s.description : ""} Use it whenever this applies to the work at hand.`.replace(/\s+/g, " ").slice(0, 500);
    const fm = `---\nname: ${s.name}\ndescription: ${JSON.stringify(desc)}\n---\n\n`;
    fs.writeFileSync(path.join(d, "SKILL.md"), `${fm}# ${s.title}\n\n${s.body}\n\n---\n${team} · ${url}\n`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(tmp, dir);
  return name;
}

// The markdown to start the team document from.
export const TEMPLATE = `# Nombre del equipo

## Configuración
- Tablero de Jira: https://tu-equipo.atlassian.net/jira/software/projects/ABC/boards/1
- Idioma de comunicaciones: inglés
- Aviso de listo para QA: «listo para QA», «ready for QA»
- Título de las PR: empieza por la clave de Jira

### Roles
Con el nombre o el email de su cuenta de Atlassian.

| Persona | Rol |
| --- | --- |
| Nombre Apellido | DEV |
| otra.persona@empresa.com | QA |

### Objetivos
Los números del equipo. Sin una fila, el panel no marca nada por ella.

| Clave | Valor | Fuente |
| --- | --- | --- |
| stuck_days | 3 | Un ticket en curso sin cambios estos días está parado |
| pr_old_days | 3 | Una PR abierta más días que esto es antigua |
| epic_risk_days | 14 | Una épica que vence en estos días con menos de la mitad hecha está en riesgo |
| ready_sprint | Nombre del sprint del Ready | Dónde espera lo que está listo para un sprint |

## Para todos

### Cómo creamos tickets en Jira
Qué tipo usar, cómo se escribe el título, qué lleva la descripción, criterios de aceptación, etiquetas, épica.

### Definition of Ready
Lo que tiene que tener un ticket para entrar en un sprint. Un punto por línea.

- Criterios de aceptación
- Estimado
- Enlazado a una épica
- Diseño enlazado si es de interfaz

### Definition of Done
Lo que tiene que cumplir un ticket para darlo por terminado. Un punto por línea.

- PR mergeada
- Revisada y aprobada por otra persona
- Verificado en PRE (un comentario en el ticket)
- Tests donde hay lógica
- Sin bugs abiertos

### Change Quality Record
Para los cambios de alto riesgo. Un apartado por línea.

- Resumen del cambio
- Por qué es de alto riesgo
- Validación realizada
- Plan de vuelta atrás

### Etiquetas de bugs
Las etiquetas que lleva cada bug. Una regla por línea.

- Una de quality-impact-*
- Una de quality-root-cause-* antes de cerrarlo
- quality-escape: el bug llegó a producción
- quality-recurrence: ya había pasado antes

### Revisión por departamentos
Quién revisa el PR de una tarea de Jira antes de darlo por bueno. Un departamento por línea: su nombre, su rol entre paréntesis (a quién menciona su pregunta) y qué mira. La primera línea dice cuándo: al abrir el PR, a mano o nunca.

Cuándo: al abrir el PR

- Producto (PM): ¿es lo que pide el ticket, ni más ni menos? ¿Cada valor o texto que cambia tiene un requisito detrás?
- Ingeniería (DEV): ¿el diseño y el refactor son correctos y del tamaño justo? ¿Se rompe algo que usaba el código antiguo?
- QA: ¿se cumple cada criterio de aceptación? ¿Qué casos faltan por probar?

### Flujo de Jira
Los estados, en orden. «Lo mueve» dice quién pasa el ticket a ese estado: Jira (automático), Panel o una persona.

| Estado | Qué significa | Lo mueve | Qué comprobar |
| --- | --- | --- | --- |
| To Do | Está por hacer | EM | Tiene criterios de aceptación |
| In Progress | Se ha empezado | Panel | Tiene persona asignada |
| In Code Review | PR abierto | Jira | CI en verde y PR enlazado |
| Ready for QA | PR mergeado y entorno creado | Jira | El enlace al entorno está en el ticket |
| In QA | QA lo está mirando | QA | |
| Ready for Deployment | QA lo ha comprobado y funciona | QA | |
| Post Deploy Verification | Desplegado, falta comprobarlo en producción | Jira | |
| Done | Verificado en producción | QA | Cumple la Definition of Done |

### Cómo hacemos el triaje
Qué miramos en un ticket nuevo, quién decide la prioridad, qué pasa si le falta información.

## DEV

### Cómo abrimos y revisamos PRs
Ramas, título, descripción, quién revisa, cuándo se hace merge.

## QA

### Cómo probamos un ticket
Qué se prueba, en qué entorno, cómo se reportan los fallos.

- Probar cada criterio de aceptación en el entorno del PR
- Dejar las pruebas (capturas, vídeo) en el ticket
- OK → Ready for Deployment
- Error → To Do

## EM

### Cómo preparamos la daily
Qué se repasa y en qué orden.

## PM

### Cómo escribimos una épica
Objetivo, alcance, métricas, diseño enlazado.
`;
