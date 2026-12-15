// The language of what a task publishes (PRs, tickets).
import { langName, tr, uiLang } from "./i18n.mjs";
import { publishLang } from "./teams.mjs";

export const pubLang = (chat) => publishLang(chat.project) || uiLang;
export const pubL = (chat) => (es, vars) => tr(pubLang(chat), es, vars);
// What Claude is told, only when the project has its own publishing language.
export function langBriefing(chat) {
  const lang = publishLang(chat.project);
  if (!lang) return "";
  const name = langName(lang);
  return `# Idioma de publicación\n\nEn este proyecto, todo lo que se publica fuera de esta conversación va en ${name}, aunque la persona te hable en otro idioma: ` +
    `títulos y descripciones de PR, comentarios en GitHub (PR, issues, revisiones), comentarios en Jira, mensajes de commit y los comentarios que escribas en el código ` +
    `(los que añadas o cambies; no traduzcas los que ya existen si no te lo piden). ` +
    `Con la persona sigue hablando en su idioma.`;
}
