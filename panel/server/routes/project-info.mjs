// What Claude knows of a project: instructions, repos, documents, skills and checks.
import { sendJSON } from "../http.mjs";
import { instructionsOf, projectInfo } from "../project-info.mjs";
import { projectTarget } from "../projects.mjs";
import { short } from "../util.mjs";

// Only a project (and a repo) the panel knows: anything else throws before a file is looked at.
const asked = (url) => {
  const project = String(url.searchParams.get("project") || ""), repo = String(url.searchParams.get("repo") || "");
  projectTarget(project, repo);
  return [project, repo];
};
export const get = {
  async "/api/project-info"({ res, url }) {
    try { return sendJSON(res, 200, await projectInfo(asked(url)[0])); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
  async "/api/project-info/instructions"({ res, url }) {
    try { return sendJSON(res, 200, await instructionsOf(...asked(url))); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
};
