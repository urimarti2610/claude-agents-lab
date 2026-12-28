// The panel from the person's phone, through their Tailscale network. Off until they turn it on in Preferences → Phone.
//
// The server still listens only on 127.0.0.1: `tailscale serve` runs on this computer and passes the requests on.
// It forwards the Host the client wrote, so Host alone can't tell the two apart (a device could write 127.0.0.1); it always
// adds X-Forwarded-*, though, and removes any Tailscale-User-* the client made up. So a request is
//   local  our own Host, and nobody passed it on
//   phone  the address turned on, passed on by Tailscale, from a device of the same Tailscale account (never Funnel)
// and anything else is refused. A phone also has to be paired: a code from this computer gives it a cookie of its own.
import crypto from "node:crypto";
import { ALLOWED_HOSTS, panelConfig, saveConfig } from "./config.mjs";

const CODE_MS = 5 * 60_000, CODE_TRIES = 5, SEEN_EVERY = 3_600_000;
const COOKIE = "__Host-panel";
// Lax and not Strict: opened from its icon or a link, the browser may count the visit as coming from another site, and a Strict
// cookie stays behind (the phone was asked for a code each time). Other sites still can't use it: a POST needs our Origin.
// 400 days is the most a browser keeps one, so each visit renews it: a phone stays paired until it is removed.
const cookieFor = (token) => `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${400 * 86_400}`;
const tokenOf = (req) => String(req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1) || "";
export const renewed = (req) => cookieFor(tokenOf(req));
const conf = () => ({ on: false, host: "", owner: "", devices: [], ...panelConfig.phone });
const store = (patch) => saveConfig({ phone: { ...conf(), ...patch } });
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

const passedOn = (h) => Object.keys(h).some((k) => k === "forwarded" || k.startsWith("x-forwarded-") || k.startsWith("tailscale-"));
export function callerOf({ headers: h }) {
  if (ALLOWED_HOSTS.has(h.host || "")) return passedOn(h) ? null : "local";
  const c = conf();
  return c.on && c.host && h.host === c.host && h["x-forwarded-for"] && c.owner && h["tailscale-user-login"] === c.owner && !h["tailscale-funnel-request"] ? "phone" : null;
}
// The Origin of a POST has to be the very address it came to.
export const originOk = (from, origin) => !origin || (from === "phone" ? origin === `https://${conf().host}` : ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, "")));

// ---------- pairing ----------
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32, without the ones that look alike
let code = null; // { hash, until, tries }: one at a time, only in memory
const plain = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export function newCode() {
  const text = [...crypto.randomBytes(8)].map((b) => LETTERS[b % 32]).join("");
  code = { hash: sha(text), until: Date.now() + CODE_MS, tries: CODE_TRIES };
  return { code: text.slice(0, 4) + "-" + text.slice(4), until: code.until, url: `https://${conf().host}/pair#${text}` };
}
const nameOf = (ua) => /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "?";
// The right code gives the cookie and is spent; a few wrong ones spend it too.
export function pair(typed, ua = "") {
  if (!code || code.until < Date.now()) { code = null; return null; }
  if (!crypto.timingSafeEqual(Buffer.from(sha(plain(typed))), Buffer.from(code.hash))) { if (--code.tries <= 0) code = null; return null; }
  code = null;
  const token = crypto.randomBytes(32).toString("base64url"), now = Date.now();
  const device = { id: crypto.randomBytes(6).toString("hex"), name: nameOf(String(ua)), hash: sha(token), created: now, seen: now };
  store({ devices: [...conf().devices, device] });
  return { device, cookie: cookieFor(token) };
}
export function deviceOf(req) {
  const token = tokenOf(req);
  if (!token) return null;
  const hash = sha(token), now = Date.now(), all = conf().devices, d = all.find((x) => x.hash === hash);
  if (!d) return null;
  if (now - d.seen > SEEN_EVERY) store({ devices: all.map((x) => (x === d ? { ...x, seen: now } : x)) });
  return d;
}

// ---------- turning it on and off, and forgetting a phone: what it has open is cut at once ----------
const open = new Map(); // device id -> Set<res>
export function track(device, res) {
  if (!open.has(device.id)) open.set(device.id, new Set());
  const set = open.get(device.id);
  set.add(res);
  res.on("close", () => { set.delete(res); if (!set.size && open.get(device.id) === set) open.delete(device.id); });
}
const cut = (id) => { for (const res of open.get(id) || []) res.destroy(); };
export const turnOn = (host, owner) => store({ on: true, host, owner });
export function turnOff() { code = null; store({ on: false }); for (const id of [...open.keys()]) cut(id); }
export function forget(id) {
  const devices = conf().devices.filter((d) => d.id !== id);
  if (devices.length === conf().devices.length) return false;
  store({ devices }); cut(id);
  return true;
}
export const phoneNow = () => {
  const { on, host, owner, devices } = conf();
  return { on, host, owner, devices: devices.map(({ id, name, created, seen }) => ({ id, name, created, seen })) };
};

// ---------- what stays on the computer ----------
// The console, what opens a window there, what stops the panel, and settings that run programs or hold tokens.
// It is not a wall around Claude: from the phone you talk to it and answer its permission requests like at the desk.
const ONLY_HERE = new Set(["GET /api/dirs", "GET /api/editors", ...["open", "editor", "project-info/open", "stop", "restart", "update", "setup/root", "ports/close", "schedules/remove", "projects/delete",
  "tools", "mcp/global", "jira/config", "jira/disconnect", "figma/config", "figma/disconnect", "projects/quality/save", "projects/quality/trust"].map((p) => "POST /api/" + p)]);
export function onlyHere(method, parts) {
  const [, area, , action, what] = parts;
  if (parts[0] !== "api") return false;
  if (area === "phone" || ONLY_HERE.has(`${method} /${parts.join("/")}`)) return true;
  return area === "chats" && (["term", "terminal", "open-file"].includes(action) || (action === "quality" && ["save", "trust"].includes(what)));
}
