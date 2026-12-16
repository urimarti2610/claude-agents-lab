// What GitHub says of every project.
import { sendJSON } from "../http.mjs";
import { signalsNow, signalsReading } from "../signals.mjs";

export const get = {
  async "/api/signals"({ res }) { return sendJSON(res, 200, { signals: signalsNow(), reading: signalsReading() }); },
};
