// The team's way of working, as Claude skills: one shared document (Confluence page or GitHub Markdown file) with a
// section for everyone and one per role (DEV, QA, EM, PM); each heading inside a section becomes a skill. The panel
// writes them as a local plugin that only its own tasks load, so Claude sees each skill's name and one-line
// description and reads the rest only when it applies (creating a ticket, deciding if something is done…).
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

// Markdown -> [{ role, title, body }]. Sections whose heading names a role ("Para todos", "DEV", "QA", "EM", "PM"…)
// hold that role's skills: each heading one level below is a skill. Without role headings, every top heading is a
// skill for everyone. The document's own title (its first # heading) and a "Fuente:" line are skipped.
export function parseTeamDoc(markdown, title = "") {
  const lines = String(markdown || "").split("\n");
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

## Para todos

### Cómo creamos tickets en Jira
Qué tipo usar, cómo se escribe el título, qué lleva la descripción, criterios de aceptación, etiquetas, épica.

### Definition of Done
Lo que tiene que cumplir algo para darlo por terminado: revisado, probado, documentado, desplegado…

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

## EM

### Cómo preparamos la daily
Qué se repasa y en qué orden.

## PM

### Cómo escribimos una épica
Objetivo, alcance, métricas, diseño enlazado.
`;
