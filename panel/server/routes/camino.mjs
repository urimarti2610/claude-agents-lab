// The team's path of a project.
import { caminoOf } from "../camino.mjs";
import { sendJSON } from "../http.mjs";
import { projectTarget } from "../projects.mjs";
import { short } from "../util.mjs";

export const get = {
  async "/api/camino"({ res, url }) {
    const project = String(url.searchParams.get("project") || "");
    try { projectTarget(project, ""); return sendJSON(res, 200, await caminoOf(project, { fresh: url.searchParams.has("fresh") })); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
};
