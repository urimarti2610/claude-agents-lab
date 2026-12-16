// The team's path: the Jira statuses of its document in order, the stretch of each role and the tickets in it (package F fills it in).
import { jiraLinks } from "./jira-core.mjs";
import { myRole } from "./teams.mjs";

// By what a status is for (kindOf in ../flow.mjs), never by its name.
export const STRETCH = { dev: ["todo", "progress", "review"], qa: ["ready", "qa"], pm: ["todo", "verify"] }; // the rest see it all
export async function caminoOf(project, { fresh = false } = {}) {
  return { project, linked: jiraLinks[project] || null, doc: { url: "", title: "" }, role: myRole(), states: [], mine: [], tickets: [], error: "" };
}
