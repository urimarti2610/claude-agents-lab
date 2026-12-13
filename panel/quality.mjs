// Quality standards: checks a task must pass before Claude may call it done.
//
// Two places, same shape:
// - The repo's `.claude/quality.json` (committed: the whole team shares it, panel or not).
// - The person's own, in the panel's data folder: they apply to every project.
//
// A standard: { id, name, kind: "command" | "manual" | "screens", run?, files?, blocking?, note?, timeout? }
// - command: the panel runs `run` in the task's folder (no shell: split into words, run with execFile).
//   Exit code 0 = met. A repo's commands run only once the person trusts that exact file (see trust).
// - screens: the panel opens the app in Chrome (playwright-core, the Chrome already installed) at each page × width
//   (× light/dark) and saves a screenshot of each one, as evidence for people and for Claude. It fails on a page that
//   doesn't load (HTTP ≥ 400), JavaScript errors and horizontal scroll, each one optional. Fields: url (a local address),
//   pages, viewports, dark, start (a command that serves the app when the url doesn't answer), errors, overflow.
// - manual: a person ticks it ("QA lo ha aprobado"). Never blocks Claude, who can't do it.
// - files: globs; the standard applies only when the task changed a matching file. Empty = any change.
// - blocking (default true): a failing command sends Claude back to work (Stop hook), up to MAX_ATTEMPTS times.
// - note: what Claude should know about it, shown to Claude up front and when it fails.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile, spawn } from "node:child_process";

export const REPO_FILE = path.join(".claude", "quality.json");
export const MAX_ATTEMPTS = 3;
const MAX_STANDARDS = 30;
const OUT_MAX = 4000;
const TIMEOUT_DEFAULT = 600, TIMEOUT_MAX = 3600; // seconds
export const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

const readJSON = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };

// Words of a command line, with "…" and '…' quoting. Shell syntax is refused: it would not do what it looks like.
export function splitCommand(line) {
  const s = String(line || "").trim();
  if (!s) throw new Error("vacío");
  if (/[|&;<>`$(){}\\\n]/.test(s.replace(/"[^"]*"|'[^']*'/g, ""))) throw new Error("shell");
  const out = [];
  for (const m of s.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

// Validates and normalizes one standard; throws with a short reason (shown to the person).
export function clean(x, L) {
  const name = String(x?.name || "").trim().slice(0, 80);
  if (!name) throw new Error(L("Ponle un nombre"));
  const kind = x.kind === "manual" ? "manual" : x.kind === "screens" ? "screens" : "command";
  const id = ID_RE.test(x.id || "") ? x.id : slug(name);
  const std = { id, name, kind };
  if (kind === "command") {
    const run = String(x.run || "").trim().slice(0, 300);
    try { splitCommand(run); } catch (e) {
      throw new Error(e.message === "shell" ? L("Sin tuberías, redirecciones ni &&: pon un script (p. ej. pnpm run check) y llámalo") : L("Falta el comando"));
    }
    std.run = run;
    const t = Number(x.timeout);
    if (t > 0) std.timeout = Math.min(TIMEOUT_MAX, Math.round(t));
  }
  if (kind === "screens") Object.assign(std, cleanScreens(x, L));
  const files = (Array.isArray(x.files) ? x.files : String(x.files || "").split(/[,\n]/)).map((g) => String(g).trim()).filter(Boolean).slice(0, 20);
  if (files.length) std.files = files.map((g) => g.slice(0, 200));
  if (x.blocking === false || kind === "manual") std.blocking = false;
  const note = String(x.note || "").trim().slice(0, 1500);
  if (note) std.note = note;
  return std;
}
const slug = (s) => (s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "std");

// Screenshots: only of the app running on this machine (no page of the internet, no logged-in site).
export const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|[a-z0-9-]+(\.[a-z0-9-]+)*\.(localhost|test))$/i;
const VIEW_MIN = 240, VIEW_MAX = 3840;
function cleanScreens(x, L) {
  let u;
  try { u = new URL(String(x.url || "").trim()); } catch { throw new Error(L("Pon la dirección de la app, p. ej. http://localhost:5173")); }
  if (!/^https?:$/.test(u.protocol) || !LOCAL_HOST_RE.test(u.hostname)) throw new Error(L("Solo direcciones de tu equipo (localhost, 127.0.0.1, *.localhost, *.test)"));
  const pages = (Array.isArray(x.pages) ? x.pages : String(x.pages || "").split(/[,\n]/)).map((p) => String(p).trim()).filter(Boolean)
    .map((p) => (p.startsWith("/") ? p : "/" + p)).filter((p) => !/\s/.test(p) && p.length <= 200).slice(0, 12);
  const viewports = [...new Set((Array.isArray(x.viewports) ? x.viewports : String(x.viewports || "").split(/[,\s]+/)).map(Number)
    .filter((n) => Number.isInteger(n) && n >= VIEW_MIN && n <= VIEW_MAX))].sort((a, b) => a - b).slice(0, 5);
  const out = { url: u.origin + (u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "")), pages: pages.length ? pages : ["/"], viewports: viewports.length ? viewports : [375, 1440] };
  if (x.dark === true) out.dark = true;
  const start = String(x.start || "").trim().slice(0, 300);
  if (start) {
    try { splitCommand(start); } catch { throw new Error(L("Sin tuberías, redirecciones ni &&: pon un script (p. ej. pnpm run check) y llámalo")); }
    out.start = start;
  }
  if (x.errors === false) out.errors = false;
  if (x.overflow === false) out.overflow = false;
  return out;
}

export function cleanList(list, L) {
  if (!Array.isArray(list)) throw new Error(L("Lista no válida"));
  if (list.length > MAX_STANDARDS) throw new Error(L("Máximo {n} estándares", { n: MAX_STANDARDS }));
  const out = [], seen = new Set();
  for (const x of list) {
    const s = clean(x, L);
    let id = s.id, n = 2;
    while (seen.has(id)) id = `${s.id.slice(0, 36)}-${n++}`;
    seen.add((s.id = id));
    out.push(s);
  }
  return out;
}

// The repo's file as it is on disk: its standards, and a hash to know whether the person trusted these exact commands.
export function readRepo(cwd) {
  const file = path.join(cwd, REPO_FILE);
  let raw = null;
  try { raw = fs.readFileSync(file, "utf8"); } catch { return { file, exists: false, standards: [], hash: null }; }
  let standards = [], error = null;
  try {
    const j = JSON.parse(raw);
    const bad = [];
    standards = (Array.isArray(j) ? j : j.standards || []).slice(0, MAX_STANDARDS).flatMap((x) => { try { return [clean(x, (s) => s)]; } catch (e) { bad.push(`${x?.name || "?"} (${e.message})`); return []; } });
    // Not silently dropped: the person sees which ones the panel ignores and why.
    if (bad.length) error = `ignorados: ${bad.join("; ")}`;
  } catch (e) { error = e.message; }
  return { file, exists: true, standards, error, hash: crypto.createHash("sha256").update(raw).digest("hex") };
}

export function writeRepo(cwd, standards) {
  const file = path.join(cwd, REPO_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = JSON.stringify({ standards }, null, 2) + "\n";
  fs.writeFileSync(file, raw);
  return crypto.createHash("sha256").update(raw).digest("hex");
}

// Glob → RegExp: ** any folders, * within a folder, ? one character. A glob without "/" matches the file name anywhere.
const globCache = new Map();
function globRe(g) {
  let re = globCache.get(g);
  if (re) return re;
  let s = "";
  const src = g.includes("/") ? g.replace(/^\.?\//, "") : "**/" + g;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "*" && src[i + 1] === "*") { s += src[i + 2] === "/" ? "(?:.*/)?" : ".*"; i += src[i + 2] === "/" ? 2 : 1; }
    else if (c === "*") s += "[^/]*";
    else if (c === "?") s += "[^/]";
    else s += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  globCache.set(g, (re = new RegExp("^" + s + "$")));
  return re;
}
export const matches = (std, touched) => !std.files?.length ? touched.length > 0 : touched.some((f) => std.files.some((g) => globRe(g).test(f)));

// Every standard for a folder, keyed by where it comes from ("repo:tests", "me:review").
export function standardsFor(cwd, mine) {
  const repo = readRepo(cwd);
  return {
    repo,
    all: [...repo.standards.map((s) => ({ ...s, key: "repo:" + s.id, scope: "repo" })), ...(mine || []).map((s) => ({ ...s, key: "me:" + s.id, scope: "me" }))],
  };
}

// Run one command standard. Resolves { ok, code, out, ms }; never rejects.
export function runCommand(std, cwd, signal) {
  let cmd, args;
  try { [cmd, ...args] = splitCommand(std.run); } catch { return Promise.resolve({ ok: false, code: null, out: "comando no válido", ms: 0 }); }
  const t0 = Date.now();
  return new Promise((resolve) => {
    execFile(cmd, args, {
      cwd, signal, timeout: (std.timeout || TIMEOUT_DEFAULT) * 1000, maxBuffer: 20 << 20,
      env: { ...process.env, CI: "1", FORCE_COLOR: "0", NO_COLOR: "1" },
    }, (err, stdout, stderr) => {
      const out = tail(String(stdout || "") + (stderr ? "\n" + stderr : ""));
      const code = err ? (typeof err.code === "number" ? err.code : null) : 0;
      const why = !err ? "" : err.killed || err.signal ? `timeout ${std.timeout || TIMEOUT_DEFAULT} s` : err.code === "ENOENT" ? `no existe: ${cmd}` : "";
      resolve({ ok: !err, code, out: why ? `${why}\n${out}`.trim() : out, ms: Date.now() - t0 });
    });
  });
}
const tail = (s) => {
  s = s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim();
  return s.length > OUT_MAX ? "…\n" + s.slice(-OUT_MAX) : s;
};

// ---------- screenshots ----------
// Chrome to drive: CLAUDE_PANEL_CHROME, the installed Google Chrome or Chromium, or Playwright's own download.
export async function findChrome() {
  const list = [process.env.CLAUDE_PANEL_CHROME, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/snap/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"].filter(Boolean);
  for (const f of list) if (fs.existsSync(f)) return f;
  try { const { chromium } = await import("playwright-core"); const f = chromium.executablePath(); if (f && fs.existsSync(f)) return f; } catch {}
  return null;
}

// Does anything answer at that address? Any HTTP answer counts (a 404 too: the server is up).
async function answers(url, ms = 2500) {
  try { await fetch(url, { signal: AbortSignal.timeout(ms), redirect: "manual" }); return true; } catch { return false; }
}

// Start the app with `start` and wait until the url answers. Returns a stop function, or throws with its output.
async function startApp(std, cwd, signal) {
  const [cmd, ...args] = splitCommand(std.start);
  let log = "", exited = null;
  const child = spawn(cmd, args, { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, BROWSER: "none", CI: "1", FORCE_COLOR: "0" } });
  const keep = (b) => { log = (log + b).slice(-OUT_MAX); };
  child.stdout.on("data", keep); child.stderr.on("data", keep);
  child.on("error", (e) => { exited = e.code === "ENOENT" ? `no existe: ${cmd}` : e.message; });
  child.on("exit", (code) => { exited ??= `salió con código ${code}`; });
  const stop = () => {
    if (child.exitCode != null || exited) return;
    try { process.kill(-child.pid, "SIGTERM"); } catch {}
    setTimeout(() => { try { process.kill(-child.pid, "SIGKILL"); } catch {} }, 3000).unref();
  };
  const end = Date.now() + START_WAIT * 1000;
  while (Date.now() < end) {
    if (signal?.aborted) { stop(); throw new Error("cancelado"); }
    if (exited) throw new Error(`\`${std.start}\` ${exited} antes de que respondiera ${std.url}\n${tail(log)}`);
    if (await answers(std.url, 1500)) return stop;
    await new Promise((r) => setTimeout(r, 700));
  }
  stop();
  throw new Error(`${std.url} no respondió en ${START_WAIT} s tras \`${std.start}\`\n${tail(log)}`);
}
const START_WAIT = 90;

const shotName = (page, vp, scheme) => `${(page.replace(/^\/+|\/+$/g, "").replace(/[^a-zA-Z0-9]+/g, "-") || "home").slice(0, 60)}-${vp}-${scheme}.png`;

// Take the screenshots of one standard into outDir. Resolves { ok, code, out, ms, shots }; never rejects.
export async function runScreens(std, cwd, outDir, signal) {
  const t0 = Date.now();
  const res = (ok, out, shots = []) => ({ ok, code: ok ? 0 : null, out: tail(out), ms: Date.now() - t0, shots });
  const chrome = await findChrome();
  if (!chrome) return res(false, "No encuentro Chrome ni Chromium. Instala Google Chrome, o pon su ruta en CLAUDE_PANEL_CHROME.");
  let stopApp = null, browser = null;
  try {
    if (!(await answers(std.url))) {
      if (!std.start) return res(false, `${std.url} no responde. Arranca la app (p. ej. con su script dev) o pon un comando de arranque en el estándar.`);
      stopApp = await startApp(std, cwd, signal);
    }
    const { chromium } = await import("playwright-core");
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    signal?.addEventListener("abort", () => browser?.close().catch(() => {}));
    fs.mkdirSync(outDir, { recursive: true });
    const shots = [], problems = [];
    for (const scheme of std.dark ? ["light", "dark"] : ["light"]) for (const vp of std.viewports) {
      const ctx = await browser.newContext({ viewport: { width: vp, height: 900 }, colorScheme: scheme, deviceScaleFactor: 1 });
      try {
        for (const pg of std.pages) {
          if (signal?.aborted) throw new Error("cancelado");
          const page = await ctx.newPage();
          const errors = [];
          page.on("pageerror", (e) => errors.push(String(e.message || e).split("\n")[0].slice(0, 300)));
          // A missing favicon is noise, not a bug of the change.
          page.on("console", (m) => { if (m.type() === "error" && !/\/favicon\.(ico|png|svg)\b/.test(m.location()?.url || "")) errors.push(m.text().split("\n")[0].slice(0, 300)); });
          const shot = { page: pg, vp, scheme, file: shotName(pg, vp, scheme), status: null, errors, overflow: false };
          try {
            const r = await page.goto(std.url + pg, { waitUntil: "load", timeout: 30_000 });
            shot.status = r?.status() ?? null;
            await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
            await page.evaluate(() => document.fonts?.ready).catch(() => {});
            shot.overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1).catch(() => false);
            await page.screenshot({ path: path.join(outDir, shot.file), fullPage: true, animations: "disabled", timeout: 20_000 });
          } catch (e) {
            shot.failed = String(e.message || e).split("\n")[0].slice(0, 300);
          }
          await page.close().catch(() => {});
          const where = `${pg} a ${vp} px${scheme === "dark" ? " (oscuro)" : ""}`;
          if (shot.failed) problems.push(`${where}: no se pudo abrir: ${shot.failed}`);
          else if (shot.status >= 400) problems.push(`${where}: HTTP ${shot.status}`);
          if (std.errors !== false && errors.length) problems.push(`${where}: ${errors.length} error(es) de JavaScript: ${errors.slice(0, 3).join(" | ")}`);
          if (std.overflow !== false && shot.overflow) problems.push(`${where}: la página se sale de lado (scroll horizontal)`);
          shots.push(shot);
        }
      } finally { await ctx.close().catch(() => {}); }
    }
    const n = shots.filter((x) => !x.failed).length;
    return res(!problems.length, (problems.length ? problems.join("\n") + "\n\n" : "") + `${n} captura(s) de ${shots.length}`, shots);
  } catch (e) {
    return res(false, String(e.message || e));
  } finally {
    await browser?.close().catch(() => {});
    stopApp?.();
  }
}

// What Claude reads up front (appended to its system prompt) when a project has standards.
export function briefing(all) {
  if (!all.length) return "";
  const lines = all.map((s) => `- ${s.name}${s.kind === "command" ? ` (the panel runs \`${s.run}\`)` : s.kind === "screens" ? ` (the panel screenshots ${s.url}${s.pages.join(", ")} at ${s.viewports.join("/")} px${s.dark ? ", light and dark" : ""}; fails on JS errors${s.overflow === false ? "" : " and horizontal scroll"}; you get the image paths to look at)` : " (a person confirms it)"}` +
    (s.files?.length ? `, only when you change ${s.files.join(", ")}` : "") + (s.note ? `. ${s.note}` : ""));
  return "\n\n# Quality standards of this project\n" +
    "When you finish a task that changed files, the panel checks these. Failing a blocking one sends you back to fix it, so check them yourself before you finish:\n" +
    lines.join("\n");
}

// The message that sends Claude back to work.
export function failReason(failed, attempt) {
  return "Todavía no has terminado: no se cumplen los estándares de calidad del proyecto.\n\n" +
    failed.map(({ std, res }) => (std.kind === "screens"
      ? `✗ ${std.name} (capturas de ${std.url}):\n\`\`\`\n${res.out || "(sin salida)"}\n\`\`\`` + (res.dir && res.shots?.length ? `\nCapturas (míralas con Read): ${res.shots.filter((x) => !x.failed).map((x) => path.join(res.dir, x.file)).join(", ")}` : "")
      : `✗ ${std.name} (\`${std.run}\` salió con código ${res.code ?? "?"}):\n\`\`\`\n${res.out || "(sin salida)"}\n\`\`\``) + (std.note ? `\nNota: ${std.note}` : "")).join("\n\n") +
    `\n\nArréglalo y termina otra vez; el panel lo volverá a comprobar (intento ${attempt} de ${MAX_ATTEMPTS}). ` +
    "Si no se puede cumplir (p. ej. el fallo no tiene que ver con tu cambio), explícalo y para.";
}
