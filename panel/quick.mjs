// Quick messages: said on the start page with no project chosen, often dictated on a phone. Which project (or which open
// task) each one is for. Only the reading is here; making the task is in server/quick.mjs.

// Without accents, capitals or signs: "Escoge-tu-Aventura" and "escoge tu aventura" are the same.
const words = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// The project a message names outright: "en playus…", "proyecto playus…", or its name first. Said any other way
// ("arregla la web" with a project called "web"), it could be just a word, so it doesn't count.
export function namedProject(text, projects) {
  const said = ` ${words(text)} `, found = [];
  for (const p of projects) {
    const name = words(p.name);
    if (!name) continue;
    for (const cue of ["en", "in", "proyecto", "project"]) if (said.includes(` ${cue} ${name} `)) { found.push({ p, name }); break; }
    if (!found.some((f) => f.p === p) && said.startsWith(` ${name} `)) found.push({ p, name });
  }
  // "playus web" also says "playus": the longer one is meant. Two different ones: not clear.
  const left = found.filter((f) => !found.some((o) => o !== f && o.name.length > f.name.length && ` ${o.name} `.includes(` ${f.name} `)));
  return left.length === 1 ? left[0].p : null;
}
// The repo of a workspace a message names, by its whole name.
export const namedRepo = (text, repos) => {
  const said = ` ${words(text)} `, hit = repos.filter((r) => words(r.name) && said.includes(` ${words(r.name)} `));
  return hit.length === 1 ? hit[0].name : "";
};

const line = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
// projects: [{ name, about, repos: [name] }]; tasks: [{ id, project, title, last }]
export function routePrompt(text, projects, tasks) {
  return [
    "Proyectos:",
    ...projects.map((p, i) => `P${i + 1}. ${p.name}${p.about ? `: ${line(p.about, 160)}` : ""}${p.repos?.length > 1 ? ` (repos: ${p.repos.join(", ")})` : ""}`),
    "", tasks.length ? "Tareas abiertas, la más reciente primero:" : "No hay tareas abiertas.",
    ...tasks.map((t, i) => `T${i + 1}. [${t.project}] ${line(t.title, 80)}${t.last ? `. Último mensaje: ${line(t.last, 160)}` : ""}`),
    "", "Mensaje de la persona (puede estar dictado y traer palabras mal transcritas, también en los nombres):",
    `<mensaje>\n${String(text).slice(0, 3000)}\n</mensaje>`, "",
    "¿Para qué proyecto es? ¿Pide algo nuevo o sigue una de las tareas abiertas (la corrige, la completa o responde)?",
    'Responde solo con este JSON: {"proyecto": "P1" o null, "repo": "nombre" o "", "tarea": "T1" o null, "seguro": true o false, "otros": ["P2"]}',
    "tarea: solo si el mensaje sigue claramente esa tarea; algo nuevo del mismo proyecto es null.",
    "seguro: false si dudas entre varios proyectos o el mensaje no da ninguna pista. otros: los siguientes más probables, 2 como mucho.",
  ].join("\n");
}
// What the model said, checked against what it was given: { project, repo, task, sure, others }, or null if it can't be read.
export function readRoute(out, projects, tasks) {
  let j;
  try { j = JSON.parse(String(out).match(/\{[\s\S]*\}/)[0]); } catch { return null; }
  const at = (list, letter, v) => { const m = String(v ?? "").match(/^([PT])(\d+)$/); return (m?.[1] === letter && list[m[2] - 1]) || null; };
  const task = at(tasks, "T", j.tarea), project = (task && projects.find((p) => p.name === task.project)) || at(projects, "P", j.proyecto);
  const others = (Array.isArray(j.otros) ? j.otros : []).map((v) => at(projects, "P", v)).filter((p) => p && p !== project);
  return { project, task, repo: project?.repos?.includes(j.repo) ? j.repo : "", sure: j.seguro === true && !!project, others: [...new Set(others)] };
}

// What Claude is told in a task that a quick message started.
export const quickBriefing = (chat) => (!chat.quick ? "" : [
  "# Mensaje rápido",
  "Esta tarea empezó con un mensaje rápido, muchas veces dictado desde el móvil: puede traer palabras mal transcritas y la persona no está delante del ordenador.",
  "- Empieza diciendo en una línea qué has entendido. Si no se entiende qué pide, o caben dos cosas muy distintas, pregúntalo con AskUserQuestion antes de tocar código. Lo demás, decídelo tú y dilo al final.",
  "- Si solo pregunta algo, contéstalo sin cambiar nada.",
  "- Si pide un cambio, llévalo hasta el final: parte de la rama principal remota al día (git fetch), haz el cambio, pasa los tests y abre un PR. No lo mergees: eso lo decide la persona. Si el repo no tiene remoto en GitHub, deja el commit en su rama y dilo.",
  ...(chat.worktree ? [] : ["- Aquí no hay una copia aparte: otras tareas pueden estar trabajando en estas carpetas. Antes de cambiar un repo, crea un git worktree de ese repo con su propia rama y trabaja en él."]),
  "- Respuestas cortas, que se lean bien en un móvil.",
].join("\n"));
