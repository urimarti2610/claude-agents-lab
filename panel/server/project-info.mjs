// What Claude knows of a project, for the Contexto tab (package C fills it in). Nothing here asks a model.
import { jiraConfig, jiraLinks } from "./jira-core.mjs";

export async function projectInfo(project) {
  return {
    project, last: null, instructions: [], repos: [], docs: [], docUrl: "", skills: [], quality: [],
    jira: { configured: !!jiraConfig(), linked: jiraLinks[project] || null },
  };
}
// The text of a repo's CLAUDE.md ("" when it has none). `repo`: one of the project's, or "" for its folder.
export async function instructionsOf(project, repo) { return { text: "" }; }
