// What GitHub says of every project.
import { sendJSON } from "../http.mjs";
import { securityOverview } from "../security.mjs";
import { signalsNow, signalsReading } from "../signals.mjs";
import { short } from "../util.mjs";

export const get = {
  async "/api/signals"({ res }) { return sendJSON(res, 200, { signals: signalsNow(), reading: signalsReading() }); },
  async "/api/security"({ res }) {
    try { return sendJSON(res, 200, await securityOverview()); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
};
