// Preferences → Phone: turning it on, a code to pair one, and the ones that are. Only for this computer (see phone.mjs).
import qrcode from "qrcode-generator";
import { broadcast } from "../events.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { forget, newCode, pair, phoneNow, turnOff, turnOn } from "../phone.mjs";
import { network, serveOff, serveOn } from "../tailscale.mjs";

// On, but no longer served there (renamed computer, `tailscale serve reset`): it shows as off, to be turned on again.
async function status() {
  const net = await network(), p = phoneNow();
  return { state: net.state, on: p.on && !!net.host && net.host === p.host, address: net.host || "", owner: net.owner || "", devices: p.devices };
}
const reason = (w) => w === "operator" ? L("phone.needs_operator") : w === "port" ? L("phone.no_port") : L("phone.tailscale_said", { e: w });

// The dark squares as one SVG path, a unit each.
function qr(text) {
  const q = qrcode(0, "M");
  q.addData(text); q.make();
  const n = q.getModuleCount();
  let path = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
  return { size: n, path };
}

export const get = {
  // Asked by the page that wants a code (only a paired phone gets this far).
  async "/api/paired"({ res, from }) { if (from === "phone") sendJSON(res, 200, { ok: true }); },
  async "/api/phone"({ res }) { return sendJSON(res, 200, await status()); },
};
export const post = {
  async "/api/phone/on"({ res }) {
    const net = await network();
    if (net.state !== "ready") return sendJSON(res, 409, { error: L("phone.not_ready") });
    const failed = await serveOn(net);
    if (failed) return sendJSON(res, 409, { error: reason(failed), operator: failed === "operator" });
    const now = await network();
    if (!now.host) return sendJSON(res, 409, { error: L("phone.not_ready") });
    turnOn(now.host, now.owner);
    return sendJSON(res, 200, await status());
  },
  // Access is cut first, whatever Tailscale answers.
  async "/api/phone/off"({ res }) {
    turnOff();
    const failed = await serveOff(await network());
    return sendJSON(res, 200, { ...(await status()), ...(failed && { warning: reason(failed) }) });
  },
  async "/api/phone/code"({ res }) {
    if (!(await status()).on) return sendJSON(res, 409, { error: L("phone.not_ready") });
    const c = newCode();
    return sendJSON(res, 200, { code: c.code, until: c.until, qr: qr(c.url) });
  },
  async "/api/phone/forget"({ res, body }) {
    if (!forget(String(body.id || ""))) return sendJSON(res, 404, { error: L("phone.unknown_device") });
    return sendJSON(res, 200, await status());
  },
  // The only one that comes from the phone.
  async "/api/pair"({ req, res, body, from }) {
    if (from !== "phone") return;
    const done = pair(body.code, req.headers["user-agent"]);
    if (!done) return sendJSON(res, 403, { error: L("phone.wrong_code") });
    res.setHeader("Set-Cookie", done.cookie);
    broadcast({ type: "phonePaired", name: done.device.name });
    return sendJSON(res, 200, { ok: true });
  },
};
