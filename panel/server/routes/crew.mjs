// The team that runs a project by itself: play, pause, tell it something.
import "../crew-tools.mjs"; // the project's other chats get them through hooks.mjs
import { spaces } from "../crew-atlassian.mjs";
import { change, crewReport, crewRoom, crewView, needAgain, needDone, note, pause, play, retry } from "../crew.mjs";
import { sendJSON } from "../http.mjs";
import { short } from "../util.mjs";

const act = (fn) => async ({ res, body }) => {
  const project = String(body.project || "");
  try { await fn(project, body); return sendJSON(res, 200, { crew: crewView(project) }); }
  catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
};
export const get = {
  async "/api/crew"({ res, url }) {
    const project = url.searchParams.get("project") || "";
    return sendJSON(res, 200, { crew: crewView(project), ...(await crewRoom(project)) });
  },
  async "/api/crew/report"({ res, url }) {
    try { return sendJSON(res, 200, { report: await crewReport(url.searchParams.get("project") || "", Number(url.searchParams.get("run")) || 0) }); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
  // Where the team's pages can go, for a project whose document isn't in Confluence.
  async "/api/crew/spaces"({ res }) {
    try { return sendJSON(res, 200, { spaces: await spaces() }); } catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
};
export const post = {
  "/api/crew/play": act(play),
  "/api/crew/pause": act((p) => pause(p)),
  "/api/crew/save": act(change),
  "/api/crew/note": act((p, b) => note(p, String(b.text || ""))),
  "/api/crew/need": act((p, b) => (b.again === true ? needAgain : needDone)(p, String(b.id || ""))),
  "/api/crew/retry": act((p, b) => retry(p, String(b.story || ""))),
};
