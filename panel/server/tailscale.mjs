// The `tailscale` command: how this computer is in the person's private network, and serving the panel in it.
// `serve` only reaches the devices of that network; the panel never uses `funnel`, which is the public one.
import { execFile } from "node:child_process";
import { PORT } from "./config.mjs";

const TARGET = `http://127.0.0.1:${PORT}`;
const PORTS = [443, 8443, 10000]; // the first one nothing else is served on
const BINS = ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"];

const exec = (bin, args, timeout) => new Promise((resolve) => {
  const p = execFile(bin, args, { timeout, maxBuffer: 8 << 20 }, (err, out, stderr) => resolve({ ok: !err, missing: err?.code === "ENOENT", out: String(out), err: String(stderr) }));
  p.stdin?.end();
});
async function tailscale(args, timeout = 10_000) {
  let r;
  for (const bin of BINS) if (!(r = await exec(bin, args, timeout)).missing) return r;
  return r;
}
const parse = (text) => { try { return JSON.parse(text) || {}; } catch { return null; } };

// What is served on a port: "free", "ours" (this panel and nothing else), or "taken". Public (funnel) is never ours.
export function portUse(serve, dns, port) {
  const all = [serve, ...Object.values(serve.Foreground || {})], at = `${dns}:${port}`;
  if (all.some((s) => s.AllowFunnel?.[at])) return "taken";
  if (!all.some((s) => s.TCP?.[port])) return "free";
  const handlers = serve.Web?.[at]?.Handlers || {};
  return Object.keys(handlers).length === 1 && handlers["/"]?.Proxy === TARGET ? "ours" : "taken";
}
const hostOf = (dns, port) => dns + (port === 443 ? "" : ":" + port);

// state: missing | stopped | https (certificates are off) | ready. host: where the panel is served now, or "".
export async function network() {
  const r = await tailscale(["status", "--json"]);
  if (r.missing) return { state: "missing" };
  const s = parse(r.out);
  if (!s || s.BackendState !== "Running" || !s.Self?.DNSName) return { state: "stopped" };
  const dns = s.Self.DNSName.replace(/\.$/, ""), owner = s.User?.[s.Self.UserID]?.LoginName || "";
  if (!owner) return { state: "stopped" };
  if (!s.CertDomains?.length) return { state: "https", dns, owner };
  const v = await tailscale(["serve", "status", "--json"]), serve = v.ok ? parse(v.out) : null;
  if (!serve) return { state: "stopped" };
  const use = (p) => portUse(serve, dns, p), ours = PORTS.find((p) => use(p) === "ours");
  return { state: "ready", dns, owner, host: ours ? hostOf(dns, ours) : "", port: ours || PORTS.find((p) => use(p) === "free") || 0 };
}

// Both answer "" when done, or why not: "operator" (needs `tailscale set --operator`), "port" (none free) or what it said.
const why = (r) => r.ok ? "" : /access denied|operator|permission denied/i.test(r.err + r.out) ? "operator" : (r.err || r.out).trim().slice(0, 300) || "timeout";
export async function serveOn(net) {
  if (net.host) return "";
  if (!net.port) return "port";
  return why(await tailscale(["serve", "--bg", "--yes", `--https=${net.port}`, TARGET], 30_000));
}
export async function serveOff(net) {
  return net.host ? why(await tailscale(["serve", `--https=${net.port}`, "off"], 30_000)) : "";
}
