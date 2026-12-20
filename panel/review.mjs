// "¿Estarían de acuerdo Producto, Ingeniería y QA?": a review of what a ticket's task delivered, made by a reviewer that did not
// write it (a separate Claude call with the ticket, the PRs' diff, the old code and the project's context), from each
// department's point of view. What it can't settle from the material (a requirement nobody wrote, a value the ticket
// contradicts) becomes a question for that department, which the person sends to Jira with a button (server/dept-review.mjs).
// Pure: the prompt and the parsing, so they can be tested without Claude, GitHub or Jira.

// The departments it looks from, as the panel's roles (team.mjs): who decides what is built, who builds it, who checks it.
export const DEPTS = ["pm", "dev", "qa"];
// Preferences → Tareas: on its own once the PR is open (the default), only when the person asks, or off (no self-review either).
export const REVIEW_MODES = ["auto", "manual", "off"];
export const reviewMode = (v) => (REVIEW_MODES.includes(v) ? v : "auto");
export const VERDICTS = ["ok", "doubt", "no"];
const LOOK = {
  pm: "Producto (PM): ¿es lo que pide el ticket, ni más ni menos? ¿Cada valor, texto o comportamiento que el cambio deja o cambia tiene un requisito que lo respalde (ticket, criterios de aceptación, documentos del proyecto)? Si el código antiguo tenía algo que el ticket contradice o no menciona y se ha mantenido o cambiado, Producto tiene que decidir.",
  dev: "Ingeniería (DEV): ¿el diseño y el refactor son correctos y del tamaño justo? ¿Se rompe algo que usaba el código antiguo? ¿Hay código muerto, duplicado, valores fijos que deberían salir de configuración, riesgos de rendimiento o seguridad?",
  qa: "QA: ¿se cumple cada criterio de aceptación? ¿Cómo se ha probado y qué casos faltan (bordes, errores, datos vacíos, otros tamaños)? ¿Hay tests que cubran lo pedido?",
};
const MAX_DIFF = 60_000, MAX_TICKET = 30_000;
const clip = (s, n) => (s = String(s ?? "")).length > n ? s.slice(0, n) + "\n…(recortado)" : s;
const one = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/**
 * The reviewer's prompt. ticket: the ticket as Markdown (issue, comments, PRs). prs: [{ repo, number, title, body, diff }].
 * contextDir: the project's shared context folder ("" without one), where its requirements are. lang: language name to answer in.
 */
export function reviewPrompt({ key, ticket = "", prs = [], contextDir = "", lang = "español" }) {
  const diffs = prs.map((p) => [`## PR ${p.repo}#${p.number}: ${p.title || ""}`, p.body?.trim() && `### Descripción\n\n${clip(p.body, 6000)}`,
    `### Diff\n\n\`\`\`diff\n${clip(p.diff, Math.floor(MAX_DIFF / Math.max(1, prs.length)))}\n\`\`\``].filter(Boolean).join("\n\n"));
  return [
    `# Ticket ${key}`, "", clip(ticket, MAX_TICKET), "", "# Lo que se ha entregado", "", ...diffs, "", "---", "",
    `Otra persona (un asistente) ha hecho ${key} y ha abierto estos PR. Tú no lo has hecho: revísalo con ojo crítico, como lo harían en una reunión los departamentos del equipo antes de dar el cambio por bueno. Cada uno mira lo suyo:`,
    "", ...DEPTS.map((d) => `- ${LOOK[d]}`), "",
    "Tienes el repositorio en la carpeta de trabajo (la rama del PR): lee el código de alrededor y el que se ha quitado o cambiado, no solo el diff." +
      (contextDir ? ` Los requisitos, decisiones y documentos del proyecto están en ${contextDir} (empieza por INDEX.md): búscalos antes de decir que faltan.` : " El proyecto no tiene documentos compartidos: los requisitos son el ticket y sus comentarios."),
    "Busca sobre todo lo que nadie ha pedido pero el cambio decide igualmente: un número, un límite, un texto o un comportamiento que viene del código antiguo y que el ticket contradice o no menciona. Eso no lo decide Ingeniería: es una duda para Producto.",
    "No inventes problemas para rellenar: si un departamento estaría de acuerdo, dilo. «doubt» es que falta información o una decisión de alguien; «no» es que el cambio está mal para ese departamento.",
    "",
    `Responde SOLO con JSON válido, en ${lang}:`,
    `{"summary": "una o dos frases: ¿se puede dar por bueno?", "depts": [{"role": "pm|dev|qa", "verdict": "ok|doubt|no", "why": "qué has visto, concreto (fichero, valor, criterio)", "ask": "si no es ok: la pregunta o el aviso para ese departamento, listo para publicarlo en el ticket de Jira; vacío si es ok"}]}`,
    "Un elemento por departamento (pm, dev, qa), en ese orden.",
  ].join("\n");
}

/** The reviewer's answer → { summary, depts: [{ role, verdict, why, ask }] }, one per department. Throws when it isn't JSON. */
export function parseReview(text) {
  const s = String(text || ""), j = JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1));
  const got = Array.isArray(j.depts) ? j.depts : [];
  const depts = DEPTS.map((role) => {
    const d = got.find((x) => String(x?.role || "").toLowerCase() === role);
    if (!d) return null;
    const verdict = VERDICTS.includes(d.verdict) ? d.verdict : "doubt";
    return { role, verdict, why: one(d.why, 1000), ask: verdict === "ok" ? "" : one(d.ask, 1200) || one(d.why, 1200) };
  }).filter(Boolean);
  if (!depts.length) throw new Error("no departments");
  return { summary: one(j.summary, 400), depts };
}

/** Who has this role in the team document's people list ({ name, email, role }). */
export const peopleFor = (people = [], role) => people.filter((p) => p?.role === role).slice(0, 5);

/** Signature of what was reviewed: the PRs and how far each went. A new PR, or one that changed state, asks for another review. */
export const reviewFor = (prs = []) => prs.filter((p) => p.state === "open" || p.state === "draft").map((p) => p.url).sort().join(" ");
