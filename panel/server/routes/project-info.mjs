// What Claude knows of a project: instructions, repos, documents, skills and checks.
import { spawn } from "node:child_process";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { instructionsFile, instructionsOf, projectInfo } from "../project-info.mjs";
import { projectTarget } from "../projects.mjs";
import { vscodeBin } from "../system.mjs";
import { short } from "../util.mjs";

// Only a project (and a repo) the panel knows: anything else throws before a file is looked at.
const known = (project, repo) => {
  project = String(project || ""); repo = String(repo || "");
  projectTarget(project, repo);
  return [project, repo];
};
const asked = (url) => known(url.searchParams.get("project"), url.searchParams.get("repo"));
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

export const post = {
  // Opens a repo's CLAUDE.md in VS Code. Only the project and the repo come from the page, never a path.
  async "/api/project-info/open"({ res, body }) {
    let f;
    try { f = instructionsFile(...known(body.project, body.repo)); } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    if (!f) return sendJSON(res, 404, { error: L("task.cant_find_f", { f: "CLAUDE.md" }) });
    const bin = vscodeBin();
    if (!bin) return sendJSON(res, 409, { error: L("task.cant_find_vs_code_code") });
    spawn(bin, [f.dir, "-g", f.file], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
    return sendJSON(res, 200, { ok: true });
  },
};
