// Local ports in use, and closing them.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chats } from "./chats.mjs";
import { DEV } from "./config.mjs";
import { L } from "./i18n.mjs";
import { locate } from "./projects.mjs";
import { short } from "./util.mjs";

// What is listening on this machine (TCP), which ~/dev project each one belongs to, and a way to close it.
// A process belongs to the project its working folder is in; a container to the folder of its compose file.

function run(bin, args, timeout = 5000) {
  return new Promise((resolve) => {
    execFile(bin, args, { encoding: "utf8", timeout, maxBuffer: 8 << 20 }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: String(stdout || ""), err: String(stderr || err?.message || "") }));
  });
}
export const splitAddr = (a) => { const i = a.lastIndexOf(":"); return [a.slice(0, i).replace(/^\[|\]$/g, "").replace(/%.*$/, ""), Number(a.slice(i + 1))]; };
// Every TCP socket in LISTEN: [{ addr, port, pid?, name? }]. pid is missing for other users' (root's) processes.
async function listeners() {
  const ss = await run("ss", ["-ltnpH"]);
  if (ss.ok) {
    return ss.out.split("\n").filter(Boolean).map((line) => {
      const cols = line.trim().split(/\s+/);
      const [addr, port] = splitAddr(cols[3] || "");
      const m = line.match(/users:\(\("([^"]*)",pid=(\d+)/);
      return { addr, port, pid: m ? Number(m[2]) : 0, name: m ? m[1] : "" };
    }).filter((l) => l.port > 0);
  }
  // macOS (no ss): lsof, one field per line (p = pid, c = command, n = address).
  const lo = await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-FpcnT"]);
  const out = [];
  let pid = 0, name = "";
  for (const line of lo.out.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    else if (line[0] === "c") name = line.slice(1);
    else if (line[0] === "n") { const [addr, port] = splitAddr(line.slice(1)); if (port > 0) out.push({ addr: addr === "*" ? "0.0.0.0" : addr, port, pid, name }); }
  }
  return out;
}
async function procInfo(pid) {
  let cwd = "", cmd = "";
  try { cwd = fs.readlinkSync(`/proc/${pid}/cwd`); } catch {
    const r = await run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]);
    cwd = (r.out.split("\n").find((l) => l[0] === "n") || "").slice(1);
  }
  try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean).join(" "); } catch {
    cmd = (await run("ps", ["-o", "command=", "-p", String(pid)])).out.trim();
  }
  return { cwd, cmd };
}
// Running containers that publish ports, with podman or docker (whichever answers).
async function containers() {
  for (const bin of ["podman", "docker"]) {
    const r = await run(bin, ["ps", "--format", "json"], 8000);
    if (!r.ok) continue;
    const text = r.out.trim();
    const rows = !text ? [] : text.startsWith("[") ? JSON.parse(text) : text.split("\n").map((l) => JSON.parse(l));
    return rows.map((c) => {
      // podman: Labels object, Ports [{host_port, container_port, range}]; docker: "a=b,c=d" and "0.0.0.0:8080->80/tcp, …".
      const labels = typeof c.Labels === "string" ? Object.fromEntries(c.Labels.split(",").map((kv) => kv.split("=")).filter((kv) => kv.length >= 2).map(([k, ...v]) => [k, v.join("=")])) : c.Labels || {};
      const ports = [];
      if (Array.isArray(c.Ports)) for (const p of c.Ports) for (let i = 0; i < (p.range || 1); i++) ports.push({ host: p.host_port + i, inner: p.container_port + i });
      else for (const m of String(c.Ports || "").matchAll(/:(\d+)->(\d+)\//g)) ports.push({ host: Number(m[1]), inner: Number(m[2]) });
      return {
        bin, id: String(c.Id || c.ID || "").slice(0, 12), name: [].concat(c.Names || [])[0] || "", image: c.Image || "", ports,
        compose: labels["com.docker.compose.project"] || labels["io.podman.compose.project"] || "",
        service: labels["com.docker.compose.service"] || "",
        dir: labels["com.docker.compose.project.working_dir"] || "",
      };
    });
  }
  return [];
}
// The project (and task, if the panel has one there) a folder belongs to.
export function ownerOf(dir) {
  if (!dir) return { project: "", repo: "", worktree: "" };
  const rel = path.relative(DEV, dir);
  const inDev = rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  const wt = dir.match(/\/\.claude\/worktrees\/([^/]+)/)?.[1] || "";
  const task = [...chats.values()].filter((c) => !c.archived && c.cwd && (dir === c.cwd || dir.startsWith(c.cwd + path.sep)))
    .sort((a, b) => b.cwd.length - a.cwd.length || b.updated - a.updated)[0];
  return { ...(inDev ? locate(dir) : { project: "", repo: "" }), worktree: wt, ...(task && { task: { id: task.id, title: task.title } }) };
}
export async function localPorts() {
  const [ls, cs] = await Promise.all([listeners(), containers().catch(() => [])]);
  const byPort = new Map();
  for (const c of cs) for (const p of c.ports) byPort.set(p.host, { c, inner: p.inner });
  const seen = new Map(); // one row per (port, pid): the IPv4 and IPv6 sockets of the same server are one thing
  const infos = new Map();
  for (const l of ls) {
    const key = `${l.port}:${l.pid}`;
    const row = seen.get(key);
    if (row) { if (!row.addrs.includes(l.addr)) row.addrs.push(l.addr); continue; }
    const r = { port: l.port, addrs: [l.addr], pid: l.pid || 0, name: l.name || "", project: "" };
    const ct = byPort.get(l.port);
    if (ct) {
      Object.assign(r, { kind: "container", container: { bin: ct.c.bin, id: ct.c.id, name: ct.c.name, image: ct.c.image, inner: ct.inner, compose: ct.c.compose, service: ct.c.service }, ...ownerOf(ct.c.dir) });
      if (!r.project) r.project = ct.c.compose;
    } else if (l.pid) {
      if (!infos.has(l.pid)) infos.set(l.pid, procInfo(l.pid));
      const { cwd, cmd } = await infos.get(l.pid);
      Object.assign(r, { kind: "process", cwd: cwd.startsWith(os.homedir()) ? "~" + cwd.slice(os.homedir().length) : cwd, cmd: short(cmd, 300), ...ownerOf(cwd) });
      if (l.pid === process.pid) r.self = true;
    } else {
      r.kind = "system"; // another user's process (root, systemd…): nothing to close from here
    }
    seen.set(key, r);
  }
  const rows = [...seen.values()];
  // Ports only this machine can reach vs. open to the network (0.0.0.0, ::, *, or a LAN address).
  for (const r of rows) r.exposed = r.addrs.some((a) => !/^(127\.|::1$|localhost$)/.test(a));
  rows.sort((a, b) => (a.kind === "system") - (b.kind === "system") || (!a.project) - (!b.project) || (a.project || "").localeCompare(b.project || "") || a.port - b.port);
  return { ports: rows, engine: cs[0]?.bin || "" };
}
// Close what listens on a port. Everything is checked again against what is listening right now,
// so the page can only ever stop a process or container that holds a port, never an arbitrary pid.
export async function closePort(body) {
  const port = Number(body.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(L("ports.invalid_port"));
  const { ports } = await localPorts();
  if (body.compose) {
    const ids = ports.filter((p) => p.kind === "container" && p.container.compose && p.container.compose === String(body.compose)).map((p) => p.container);
    if (!ids.length) throw new Error(L("ports.project_no_running_containers_any"));
    // Every container of the compose project, also the ones without ports (a database behind the app).
    const all = (await containers()).filter((c) => c.compose === String(body.compose));
    const r = await run(ids[0].bin, ["stop", ...new Set(all.map((c) => c.id))], 60_000);
    if (!r.ok) throw new Error(short(r.err, 300));
    return { ok: true, stopped: all.length };
  }
  const row = ports.find((p) => p.port === port && (body.container ? p.container?.id === String(body.container) : p.pid === Number(body.pid)));
  if (!row) throw new Error(L("ports.nothing_listening_port_p_any", { p: port }));
  if (row.kind === "container") {
    const r = await run(row.container.bin, ["stop", row.container.id], 60_000);
    if (!r.ok) throw new Error(short(r.err, 300));
    return { ok: true };
  }
  if (row.kind !== "process") throw new Error(L("ports.port_belongs_another_system_user"));
  if (row.self) throw new Error(L("ports.panel_itself_close_preferences_stop"));
  try { process.kill(row.pid, body.force ? "SIGKILL" : "SIGTERM"); }
  catch (e) { throw new Error(e.code === "EPERM" ? L("ports.not_allowed_close_process") : short(e.message, 200)); }
  // Give it a moment to let go of the port; if it still holds it, the page offers to force it.
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (!(await listeners()).some((l) => l.port === port && l.pid === row.pid)) return { ok: true };
  }
  return { ok: false, still: true };
}
