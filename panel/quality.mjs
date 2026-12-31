// Quality standards: checks a task must pass before Claude may call it done.
//
// Two places, same shape:
// - The repo's `.claude/quality.json` (committed: the whole team shares it, panel or not).
// - The person's own, in the panel's data folder: they apply to every project.
//
// A standard: { id, name, kind: "command" | "manual" | "screens", run?, files?, blocking?, note?, timeout? }
// - command: the panel runs `run` in the task's folder (no shell: split into words, run in its own process group).
//   Exit code 0 = met. A repo's commands run only once the person trusts that exact file (see trust).
// - screens: the panel opens the app in Chrome (playwright-core, the Chrome already installed) at each page × width
//   (× light/dark) and saves a screenshot of each one, as evidence for people and for Claude. It fails on a page that
//   doesn't load (HTTP ≥ 400), JavaScript errors and horizontal scroll, each one optional. Fields: url (a local address),
//   pages, viewports, dark, start (a command that serves the app when the url doesn't answer), errors, overflow.
// - design: like screens, but each frame (page × width × light/dark) is compared with its design: a Figma frame
//   (exported through the Figma API with the person's token) or a PNG in the repo. Fails when more than maxDiff % of
//   the pixels differ, and optionally when an AI reviewer, looking at both images, finds a clear difference.
// - manual: a person ticks it ("QA lo ha aprobado"). Never blocks Claude, who can't do it.
// - files: globs; the standard applies only when the task changed a matching file. Empty = any change.
// - blocking (default true): a failing command sends Claude back to work (Stop hook), up to MAX_ATTEMPTS times.
//   All checks run at once (screenshots one after another); the first blocking failure stops the rest.
// - note: what Claude should know about it, shown to Claude up front and when it fails.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";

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
  if (!name) throw new Error(L("quality_report.give_name"));
  const kind = ["manual", "screens", "design"].includes(x.kind) ? x.kind : "command";
  const id = ID_RE.test(x.id || "") ? x.id : slug(name);
  const std = { id, name, kind };
  if (kind === "command") {
    const run = String(x.run || "").trim().slice(0, 300);
    try { splitCommand(run); } catch (e) {
      throw new Error(e.message === "shell" ? L("quality_report.no_pipes_redirections_put_script") : L("quality_report.command_missing"));
    }
    std.run = run;
    const t = Number(x.timeout);
    if (t > 0) std.timeout = Math.min(TIMEOUT_MAX, Math.round(t));
  }
  if (kind === "screens") Object.assign(std, cleanScreens(x, L));
  if (kind === "design") Object.assign(std, cleanDesign(x, L));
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
  try { u = new URL(String(x.url || "").trim()); } catch { throw new Error(L("quality_report.enter_apps_address_e_g")); }
  if (!/^https?:$/.test(u.protocol) || !LOCAL_HOST_RE.test(u.hostname)) throw new Error(L("quality_report.only_addresses_computer_localhost_127"));
  const pages = (Array.isArray(x.pages) ? x.pages : String(x.pages || "").split(/[,\n]/)).map((p) => String(p).trim()).filter(Boolean)
    .map((p) => (p.startsWith("/") ? p : "/" + p)).filter((p) => !/\s/.test(p) && p.length <= 200).slice(0, 12);
  const viewports = [...new Set((Array.isArray(x.viewports) ? x.viewports : String(x.viewports || "").split(/[,\s]+/)).map(Number)
    .filter((n) => Number.isInteger(n) && n >= VIEW_MIN && n <= VIEW_MAX))].sort((a, b) => a - b).slice(0, 5);
  const out = { url: u.origin + (u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "")), pages: pages.length ? pages : ["/"], viewports: viewports.length ? viewports : [375, 1440] };
  if (x.dark === true) out.dark = true;
  const start = String(x.start || "").trim().slice(0, 300);
  if (start) {
    try { splitCommand(start); } catch { throw new Error(L("quality_report.no_pipes_redirections_put_script")); }
    out.start = start;
  }
  if (x.errors === false) out.errors = false;
  if (x.overflow === false) out.overflow = false;
  return out;
}

// A Figma link → { key, node }: figma.com/design|file|proto/<key>/…?node-id=12-34 (or 12:34).
export function parseFigma(ref) {
  let u;
  try { u = new URL(String(ref || "")); } catch { return null; }
  if (!/^(www\.)?figma\.com$/.test(u.hostname)) return null;
  const key = /^\/(?:design|file|proto|board)\/([A-Za-z0-9]{10,64})/.exec(u.pathname)?.[1];
  const node = (u.searchParams.get("node-id") || "").replace("-", ":");
  return key && /^\d+:\d+$/.test(node) ? { key, node } : null;
}
// A design reference: a Figma frame link, or a PNG inside the repo (no "..").
function cleanRef(ref, L) {
  const r = String(ref || "").trim();
  if (!r) return "";
  if (/^https?:/i.test(r)) {
    if (!parseFigma(r)) throw new Error(L("quality_report.figma_link_doesnt_point_frame"));
    return r.slice(0, 500);
  }
  const rel = path.posix.normalize(r.replace(/\\/g, "/").replace(/^\.\//, ""));
  if (rel.startsWith("../") || path.posix.isAbsolute(rel) || !/\.png$/i.test(rel)) throw new Error(L("quality_report.reference_figma_link_png_inside"));
  return rel.slice(0, 300);
}
function cleanDesign(x, L) {
  const base = cleanScreens({ ...x, pages: "/", viewports: [375] }, L);
  const frames = (Array.isArray(x.frames) ? x.frames : []).slice(0, 12).map((f) => {
    const vp = Number(f?.vp);
    if (!Number.isInteger(vp) || vp < VIEW_MIN || vp > VIEW_MAX) throw new Error(L("quality_report.each_frame_needs_width_between", { a: VIEW_MIN, b: VIEW_MAX }));
    const page = String(f.page || "/").trim();
    return { page: (page.startsWith("/") ? page : "/" + page).slice(0, 200), vp, scheme: f.scheme === "dark" ? "dark" : "light", ref: cleanRef(f.ref, L) };
  }).filter((f) => !/\s/.test(f.page));
  const out = { url: base.url, frames };
  if (base.start) out.start = base.start;
  const max = Number(x.maxDiff);
  out.maxDiff = Number.isFinite(max) && max >= 0 && max <= 100 ? Math.round(max * 10) / 10 : 3;
  if (x.review === false) out.review = false;
  if (x.errors === false) out.errors = false;
  return out;
}

export function cleanList(list, L) {
  if (!Array.isArray(list)) throw new Error(L("quality_report.invalid_list"));
  if (list.length > MAX_STANDARDS) throw new Error(L("quality_report.most_n_standards", { n: MAX_STANDARDS }));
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
// It runs in its own process group so a stop (or the timeout) also ends what it started (npm → vitest, make → …).
// opts, here and in the screenshots: how to start it, for the teams (server/team-pc.mjs): wrap(cmd, args) → [cmd, args], and more env.
export function runCommand(std, cwd, signal, L, { wrap, env } = {}) {
  let cmd, args;
  try { [cmd, ...args] = splitCommand(std.run); } catch { return Promise.resolve({ ok: false, code: null, out: L("quality_report.invalid_command"), ms: 0 }); }
  const t0 = Date.now(), secs = std.timeout || TIMEOUT_DEFAULT;
  if (signal?.aborted) return Promise.resolve({ ok: false, code: null, out: "", ms: 0 });
  return new Promise((resolve) => {
    let why = "", out = "", done = false;
    const keep = (d) => { out += d; if (out.length > 4 << 20) out = out.slice(-(2 << 20)); };
    const child = spawn(...(wrap ? wrap(cmd, args) : [cmd, args]), { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env, CI: "1", FORCE_COLOR: "0", NO_COLOR: "1" } });
    child.stdout.setEncoding("utf8").on("data", keep);
    child.stderr.setEncoding("utf8").on("data", keep);
    const finish = (ok, code) => {
      if (done) return; done = true;
      clearTimeout(timer); signal?.removeEventListener("abort", onAbort);
      const o = tail(out);
      resolve({ ok, code, out: why ? `${why}\n${o}`.trim() : o, ms: Date.now() - t0 });
    };
    // The whole group: what the command left in the background must not outlive the check.
    const kill = () => { try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill("SIGTERM"); } catch {} } };
    const onAbort = () => { why ||= L("quality_report.stopped"); kill(); };
    const timer = setTimeout(() => { why = `timeout ${secs} s`; kill(); }, secs * 1000);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (e) => { why ||= e.code === "ENOENT" ? L("quality_report.not_found_c", { c: cmd }) : e.message; finish(false, null); });
    // Once it exits, whatever it left running in the background goes too (it would hold the output open forever).
    child.on("exit", () => { try { process.kill(-child.pid, "SIGTERM"); } catch {} });
    child.on("close", (code) => finish(code === 0 && !why, code));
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

// Chrome with a temporary folder of its own, deleted when it closes. Chrome tidies up after itself, except when it is
// killed: the panel stopping or updating itself in the middle of a screenshot.
async function openChrome(executablePath) {
  const { chromium } = await import("playwright-core");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "panel-shots-"));
  const clean = () => { process.off("exit", clean); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch {} };
  process.on("exit", clean);
  try {
    const browser = await chromium.launch({ executablePath, headless: true, env: { ...process.env, TMPDIR: tmp } });
    browser.on("disconnected", clean);
    return browser;
  } catch (e) { clean(); throw e; }
}

// Does anything answer at that address? Any HTTP answer counts (a 404 too: the server is up).
async function answers(url, ms = 2500) {
  try { await fetch(url, { signal: AbortSignal.timeout(ms), redirect: "manual" }); return true; } catch { return false; }
}

// Start the app with `start` and wait until the url answers. Returns a stop function, or throws with its output.
async function startApp(std, cwd, signal, L, { wrap, env } = {}) {
  const [cmd, ...args] = splitCommand(std.start);
  let log = "", exited = null;
  const child = spawn(...(wrap ? wrap(cmd, args) : [cmd, args]), { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env, BROWSER: "none", CI: "1", FORCE_COLOR: "0" } });
  const keep = (b) => { log = (log + b).slice(-OUT_MAX); };
  child.stdout.on("data", keep); child.stderr.on("data", keep);
  child.on("error", (e) => { exited = e.code === "ENOENT" ? L("quality_report.not_found_c", { c: cmd }) : e.message; });
  child.on("exit", (code) => { exited ??= L("quality_report.exited_code_c", { c: code }); });
  const stop = () => {
    if (child.exitCode != null || exited) return;
    try { process.kill(-child.pid, "SIGTERM"); } catch {}
    setTimeout(() => { try { process.kill(-child.pid, "SIGKILL"); } catch {} }, 3000).unref();
  };
  const end = Date.now() + START_WAIT * 1000;
  while (Date.now() < end) {
    if (signal?.aborted) { stop(); throw new Error(L("quality_report.cancelled")); }
    if (exited) throw new Error(L("quality_report.s_why_before_u_answered", { s: "`" + std.start + "`", why: exited, u: std.url }) + "\n" + tail(log));
    if (await answers(std.url, 1500)) return stop;
    await new Promise((r) => setTimeout(r, 700));
  }
  stop();
  throw new Error(L("quality_report.u_didnt_answer_within_n", { u: std.url, n: START_WAIT, s: "`" + std.start + "`" }) + "\n" + tail(log));
}
const START_WAIT = 90;

const shotName = (page, vp, scheme) => `${(page.replace(/^\/+|\/+$/g, "").replace(/[^a-zA-Z0-9]+/g, "-") || "home").slice(0, 60)}-${vp}-${scheme}.png`;

// Take the screenshots of one standard into outDir. Resolves { ok, code, out, ms, shots }; never rejects.
export async function runScreens(std, cwd, outDir, signal, L, opts) {
  const t0 = Date.now();
  const res = (ok, out, shots = []) => ({ ok, code: ok ? 0 : null, out: tail(out), ms: Date.now() - t0, shots });
  const chrome = await findChrome();
  if (!chrome) return res(false, L("quality_report.cant_find_chrome_chromium_install"));
  let stopApp = null, browser = null;
  try {
    if (!(await answers(std.url))) {
      if (!std.start) return res(false, L("quality_report.u_isnt_answering_start_app", { u: std.url }));
      stopApp = await startApp(std, cwd, signal, L, opts);
    }
    browser = await openChrome(chrome);
    signal?.addEventListener("abort", () => browser?.close().catch(() => {}));
    fs.mkdirSync(outDir, { recursive: true });
    const shots = [], problems = [];
    for (const scheme of std.dark ? ["light", "dark"] : ["light"]) for (const vp of std.viewports) {
      const ctx = await browser.newContext({ viewport: { width: vp, height: 900 }, colorScheme: scheme, deviceScaleFactor: 1 });
      try {
        for (const pg of std.pages) {
          if (signal?.aborted) throw new Error(L("quality_report.cancelled"));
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
          const where = L(scheme === "dark" ? "quality_report.p_w_px_dark" : "quality_report.p_w_px", { p: pg, w: vp });
          if (shot.failed) problems.push(`${where}: ${L("quality_report.couldnt_open")}: ${shot.failed}`);
          else if (shot.status >= 400) problems.push(`${where}: HTTP ${shot.status}`);
          if (std.errors !== false && errors.length) problems.push(`${where}: ${L("quality_report.n_javascript_error_s", { n: errors.length })}: ${errors.slice(0, 3).join(" | ")}`);
          if (std.overflow !== false && shot.overflow) problems.push(`${where}: ${L("quality_report.page_overflows_sideways_horizontal_scroll")}`);
          shots.push(shot);
        }
      } finally { await ctx.close().catch(() => {}); }
    }
    const n = shots.filter((x) => !x.failed).length;
    return res(!problems.length, (problems.length ? problems.join("\n") + "\n\n" : "") + L("quality_report.n_screenshot_s_t", { n, t: shots.length }), shots);
  } catch (e) {
    return res(false, String(e.message || e));
  } finally {
    await browser?.close().catch(() => {});
    stopApp?.();
  }
}

// ---------- design: compare with Figma or a PNG ----------
// Figma API: frame size, then a PNG export at the scale that makes it as wide as the screenshot.
const FIGMA_API = () => process.env.CLAUDE_PANEL_FIGMA_API || "https://api.figma.com";
const figmaCache = new Map(); // "key node scale" -> { t, buf }
async function figmaGet(token, apiPath, signal, L) {
  const r = await fetch(FIGMA_API() + apiPath, { headers: { "X-Figma-Token": token }, signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]) });
  if (r.status === 403) throw new Error(L("quality_report.figma_doesnt_accept_token_403"));
  if (r.status === 404) throw new Error(L("quality_report.figma_cant_find_file_frame"));
  if (r.status === 429) throw new Error(L("quality_report.figma_rate_limiting_429_wait"));
  if (!r.ok) throw new Error(L("quality_report.figma_answered_s", { s: r.status }));
  return r.json();
}
export async function figmaMe(token, L) { return figmaGet(token, "/v1/me", undefined, L); }
async function figmaFrame(ref, vp, token, signal, L) {
  const { key, node } = parseFigma(ref);
  const nodes = await figmaGet(token, `/v1/files/${key}/nodes?ids=${encodeURIComponent(node)}&depth=1`, signal, L);
  const box = nodes.nodes?.[node]?.document?.absoluteBoundingBox;
  if (!box?.width) throw new Error(L("quality_report.figma_doesnt_return_size_frame", { n: node }));
  const scale = Math.min(4, Math.max(0.01, vp / box.width));
  const ck = `${key} ${node} ${scale.toFixed(4)}`, hit = figmaCache.get(ck);
  if (hit && Date.now() - hit.t < 10 * 60_000) return hit.buf;
  const img = await figmaGet(token, `/v1/images/${key}?ids=${encodeURIComponent(node)}&format=png&scale=${scale.toFixed(4)}`, signal, L);
  const url = img.images?.[node];
  if (!url) throw new Error(img.err || L("quality_report.figma_didnt_export_frame_n", { n: node }));
  const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(L("quality_report.couldnt_download_figma_export_s", { s: r.status }));
  const buf = Buffer.from(await r.arrayBuffer());
  figmaCache.set(ck, { t: Date.now(), buf });
  return buf;
}

// PNG helpers: halve a 2x export, crop, and pad to a size (padding counts as different).
const halve = (img) => {
  const w = img.width >> 1, h = img.height >> 1, out = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
    const at = (dx, dy) => img.data[(((y * 2 + dy) * img.width) + x * 2 + dx) * 4 + c];
    out.data[(y * w + x) * 4 + c] = (at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) >> 2;
  }
  return out;
};
function fit(img, w, h) {
  const out = new PNG({ width: w, height: h });
  for (let i = 0; i < out.data.length; i += 4) out.data.set([255, 0, 255, 255], i); // magenta where one image has nothing
  PNG.bitblt(img, out, 0, 0, Math.min(img.width, w), Math.min(img.height, h), 0, 0);
  return out;
}
const toFlat = (img) => { // transparent areas of an export compare as white, as a page would show them
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3] / 255;
    for (let c = 0; c < 3; c++) img.data[i + c] = Math.round(img.data[i + c] * a + 255 * (1 - a));
    img.data[i + 3] = 255;
  }
  return img;
};

// Compare each frame. opts: { figmaToken, review(refPath, shotPath, frame) → { ok, issues } | null, L }.
// Resolves { ok, code, out, ms, shots } like runScreens; a shot also has ref, diff, pct and review.
export async function runDesign(std, cwd, outDir, signal, opts = {}) {
  const t0 = Date.now(), { L } = opts;
  const res = (ok, out, shots = []) => ({ ok, code: ok ? 0 : null, out: tail(out), ms: Date.now() - t0, shots });
  if (!std.frames?.length) return { ...res(false, L("quality_report.standard_no_frames_yet_edit")), setup: true };
  if (std.frames.some((f) => parseFigma(f.ref)) && !opts.figmaToken) return { ...res(false, L("quality_report.connect_figma_personal_token_compare")), setup: true, figma: true };
  const chrome = await findChrome();
  if (!chrome) return res(false, L("quality_report.cant_find_chrome_chromium_install"));
  let stopApp = null, browser = null;
  try {
    if (!(await answers(std.url))) {
      if (!std.start) return res(false, L("quality_report.u_isnt_answering_start_app", { u: std.url }));
      stopApp = await startApp(std, cwd, signal, L, opts);
    }
    browser = await openChrome(chrome);
    signal?.addEventListener("abort", () => browser?.close().catch(() => {}));
    fs.mkdirSync(outDir, { recursive: true });
    const shots = [], problems = [];
    for (const [i, f] of std.frames.entries()) {
      if (signal?.aborted) throw new Error(L("quality_report.cancelled"));
      const where = L(f.scheme === "dark" ? "quality_report.p_w_px_dark" : "quality_report.p_w_px", { p: f.page, w: f.vp });
      const shot = { page: f.page, vp: f.vp, scheme: f.scheme, file: `frame${i}-app.png`, ref: `frame${i}-design.png`, diff: `frame${i}-diff.png`, status: null, errors: [], overflow: false, source: parseFigma(f.ref) ? "figma" : "png" };
      shots.push(shot);
      // 1. The design, as wide as the page will be.
      let ref;
      try {
        if (!f.ref) throw new Error(L("quality_report.reference_missing"));
        const buf = shot.source === "figma" ? await figmaFrame(f.ref, f.vp, opts.figmaToken, signal, L) : fs.readFileSync(path.join(cwd, f.ref));
        ref = toFlat(PNG.sync.read(buf));
        if (shot.source === "png" && ref.width === f.vp * 2) ref = halve(ref);
        if (Math.abs(ref.width - f.vp) > 2) throw new Error(L("quality_report.reference_r_px_wide_frame", { r: ref.width, w: f.vp }));
        fs.writeFileSync(path.join(outDir, shot.ref), PNG.sync.write(ref));
      } catch (e) {
        shot.failed = `${L("quality_report.reference")}: ${String(e.message || e).split("\n")[0].slice(0, 300)}`; shot.ref = null; shot.diff = null;
        problems.push(`${where}: ${shot.failed}`);
        continue;
      }
      // 2. The page at that width, as tall as the design.
      const ctx = await browser.newContext({ viewport: { width: f.vp, height: Math.min(Math.max(ref.height, 200), 4000) }, colorScheme: f.scheme, deviceScaleFactor: 1 });
      let app;
      try {
        const page = await ctx.newPage();
        page.on("pageerror", (e) => shot.errors.push(String(e.message || e).split("\n")[0].slice(0, 300)));
        page.on("console", (m) => { if (m.type() === "error" && !/\/favicon\.(ico|png|svg)\b/.test(m.location()?.url || "")) shot.errors.push(m.text().split("\n")[0].slice(0, 300)); });
        const r = await page.goto(std.url + f.page, { waitUntil: "load", timeout: 30_000 });
        shot.status = r?.status() ?? null;
        await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
        await page.evaluate(() => document.fonts?.ready).catch(() => {});
        app = toFlat(PNG.sync.read(await page.screenshot({ fullPage: true, animations: "disabled", timeout: 20_000 })));
        fs.writeFileSync(path.join(outDir, shot.file), PNG.sync.write(app));
      } catch (e) {
        shot.failed = String(e.message || e).split("\n")[0].slice(0, 300); shot.file = null; shot.diff = null;
        problems.push(`${where}: ${L("quality_report.couldnt_open")}: ${shot.failed}`);
        continue;
      } finally { await ctx.close().catch(() => {}); }
      if (shot.status >= 400) problems.push(`${where}: HTTP ${shot.status}`);
      if (std.errors !== false && shot.errors.length) problems.push(`${where}: ${L("quality_report.n_javascript_error_s", { n: shot.errors.length })}: ${shot.errors.slice(0, 3).join(" | ")}`);
      // 3. Pixels: over the larger of both; what only one of them has counts as different.
      const w = Math.max(ref.width, app.width), h = Math.max(ref.height, app.height);
      const a = fit(ref, w, h), b = fit(app, w, h), d = new PNG({ width: w, height: h });
      const n = pixelmatch(a.data, b.data, d.data, w, h, { threshold: 0.12, includeAA: false, alpha: 0.25, diffColor: [255, 0, 64], diffColorAlt: [0, 160, 255] });
      fs.writeFileSync(path.join(outDir, shot.diff), PNG.sync.write(d));
      shot.pct = Math.round((n / (w * h)) * 1000) / 10;
      shot.size = { design: [ref.width, ref.height], app: [app.width, app.height] };
      if (shot.pct > std.maxDiff) problems.push(`${where}: ` + L("quality_report.p_pixels_differ_design_max", { p: shot.pct, m: std.maxDiff }) + (ref.height !== app.height ? "; " + L("quality_report.height_design_d_px_page", { d: ref.height, a: app.height }) : ""));
      // 4. Someone who looks: an AI reviewer lists the differences a person would notice.
      if (std.review !== false && opts.review) {
        try {
          shot.review = await opts.review(path.join(outDir, shot.ref), path.join(outDir, shot.file), f);
          const bad = (shot.review?.issues || []).filter((x) => x.severity === "alta");
          if (bad.length) problems.push(`${where}: ${L("common.reviewer_sees_clear_differences")}:\n` + bad.map((x) => `  - ${x.what}${x.where ? ` (${x.where})` : ""}`).join("\n"));
        } catch (e) { shot.review = { error: String(e.message || e).slice(0, 200) }; }
      }
    }
    const done = shots.filter((x) => x.pct != null);
    return res(!problems.length, (problems.length ? problems.join("\n") + "\n\n" : "") +
      done.map((x) => L(x.scheme === "dark" ? "quality_report.p_w_px_dark_pct" : "quality_report.p_w_px_pct_different", { p: x.page, w: x.vp, pct: x.pct }) + (x.review?.issues?.length ? ", " + L("quality_report.n_reviewer_note_s", { n: x.review.issues.length }) : "")).join("\n"), shots);
  } catch (e) {
    return res(false, String(e.message || e));
  } finally {
    await browser?.close().catch(() => {});
    stopApp?.();
  }
}
// The images a reviewer sees: at most the top 2400 px of each (the API shrinks big images anyway).
export function reviewImage(file) {
  const img = PNG.sync.read(fs.readFileSync(file));
  if (img.height <= 2400) return fs.readFileSync(file).toString("base64");
  return PNG.sync.write(fit(img, img.width, 2400)).toString("base64");
}

// What Claude reads up front (appended to its system prompt) when a project has standards.
// others: the standards of the rest of a workspace's repos, [{ name, standards }]. From its root (`short` false) they are
// spelled out, each under its repo; from inside one repo, a line saying they exist is enough.
export function briefing(all, others = [], short = false) {
  if (!all.length && !others.length) return "";
  const line = (s) => `- ${s.name}${s.kind === "command" ? ` (the panel runs \`${s.run}\`)` : s.kind === "screens" ? ` (the panel screenshots ${s.url}${s.pages.join(", ")} at ${s.viewports.join("/")} px${s.dark ? ", light and dark" : ""}; fails on JS errors${s.overflow === false ? "" : " and horizontal scroll"}; you get the image paths to look at)`
    : s.kind === "design" ? ` (the panel screenshots ${s.frames.map((f) => `${s.url}${f.page} at ${f.vp} px${f.scheme === "dark" ? " dark" : ""}`).join(", ") || "frames still to add"} and compares each with its design${s.frames.some((f) => parseFigma(f.ref)) ? " in Figma" : ""}: fails above ${s.maxDiff} % different pixels${s.review === false ? "" : " or when a reviewer sees clear differences"}; you get the design, screenshot and diff image paths. Match spacing, sizes, colors and type exactly)` : " (a person confirms it)"}` +
    (s.files?.length ? `, only when you change ${s.files.join(", ")}` : "") + (s.note ? `. ${s.note}` : "");
  const lines = all.map(line);
  if (others.length && short) lines.push(`${all.length ? "\n" : ""}If you also change these other repos of the workspace, the standards in their .claude/quality.json apply there: ${others.map((r) => r.name).join(", ")}.`);
  else for (const r of others) lines.push(`\nWhen you change files in ${r.name}/ (file patterns are relative to it):`, ...r.standards.map(line));
  return "\n\n# Quality standards of this project\n" +
    "When you finish a task that changed files, the panel checks these. Failing a blocking one sends you back to fix it, so check them yourself before you finish:\n" +
    lines.join("\n");
}

// The message that sends Claude back to work.
export function failReason(failed, attempt, L, stopped = []) {
  return L("quality_report.youre_not_done_yet_projects") + "\n\n" +
    failed.map(({ std, res }) => (std.kind === "design"
      ? `✗ ${std.repo ? std.repo + ": " : ""}${std.name} (${L("common.compared_design")}):\n\`\`\`\n${res.out || L("quality_report.no_output")}\n\`\`\`` + (res.dir && res.shots?.length ? "\n" + L("common.images_look_read_differences_one") + "\n" + res.shots.filter((x) => x.file && x.ref).map((x) => `- ${x.page} ${x.vp} px: ` + L("common.design_d_page_p_differences", { d: path.join(res.dir, x.ref), p: path.join(res.dir, x.file), x: path.join(res.dir, x.diff) })).join("\n") : "")
      : std.kind === "screens"
      ? `✗ ${std.repo ? std.repo + ": " : ""}${std.name} (${L("common.screenshots_u", { u: std.url })}):\n\`\`\`\n${res.out || L("quality_report.no_output")}\n\`\`\`` + (res.dir && res.shots?.length ? "\n" + L("common.screenshots_look_read") + " " + res.shots.filter((x) => !x.failed).map((x) => path.join(res.dir, x.file)).join(", ") : "")
      : `✗ ${std.repo ? std.repo + ": " : ""}${std.name} (${L("quality_report.r_exited_code_c", { r: "`" + std.run + "`", c: res.code ?? "?" })}):\n\`\`\`\n${res.out || L("quality_report.no_output")}\n\`\`\``) + (std.note ? `\n${L("common.note")} ${std.note}` : "")).join("\n\n") +
    (stopped.length ? "\n\n" + L("quality_report.not_checked_yet_stopped_when", { x: stopped[0].stoppedBy, l: stopped.map((i) => (i.repo ? `${i.repo}: ` : "") + i.name).join(", ") }) : "") +
    "\n\n" + L("quality_report.fix_finish_again_panel_check", { a: attempt, m: MAX_ATTEMPTS });
}

// ---------- the report on the PR ----------
// One comment per PR, found again by this marker and edited after each check.
export const PR_MARKER = "<!-- claude-panel-quality -->";
// The evidence images a report shows: [item, file] for each image of the last check.
export const reportFiles = (items) => items.flatMap((it) => (it.shots || []).flatMap((x) => [x.ref, x.file, x.diff].filter(Boolean).map((f) => [it, f])));
const PR_ICON = { pass: "✅", fail: "❌", todo: "⏳", queued: "⏳", running: "⏳", skip: "⏭️", untrusted: "🔒", setup: "⚙️", stopped: "⏹️" };
const cell = (s) => String(s ?? "").replace(/[\\|]/g, "\\$&").replace(/\r?\n/g, " ").slice(0, 300);
const fence = (s) => { const t = String(s || "").slice(-3000); const n = Math.max(3, ...[...t.matchAll(/`+/g)].map((m) => m[0].length + 1)); return "`".repeat(n) + "\n" + t + "\n" + "`".repeat(n); };
const secs = (ms) => (ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${Math.round(ms / 100) / 10} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
// img(it, file) -> the image's URL, or null when it couldn't be uploaded.
export function prReport(items, { img, sha, prSha, dirty, when, L }) {
  const counted = items.filter((i) => i.state !== "skip");
  const pass = counted.filter((i) => i.state === "pass").length, fail = counted.filter((i) => i.state === "fail").length;
  const head = fail ? `❌ ${L(fail === 1 ? "quality_report.quality_standards_1_failing" : "quality_report.quality_standards_n_failing", { n: fail })}`
    : pass === counted.length ? `✅ ${L("quality_report.quality_standards_p_n_met", { p: pass, n: counted.length })}`
    : `⏳ ${L("quality_report.quality_standards_p_n_met", { p: pass, n: counted.length })}`;
  const where = [L("quality_report.checked_sha", { sha: "`" + sha + "`" }) + (dirty ? " " + L("common.uncommitted_changes") : ""),
    prSha && !prSha.startsWith(sha) ? "⚠️ " + L("quality_report.pr_sha_may_not_include", { sha: "`" + prSha.slice(0, 7) + "`" }) : null,
    when, L("quality_report.claude_panel")].filter(Boolean).join(" · ");
  const out = [PR_MARKER, `### ${head}`, `<sub>${where}</sub>`, "", `| | ${L("quality_report.standard")} | ${L("quality_report.result")} | ${L("quality_report.time")} |`, "|:-:|---|---|--:|"];
  for (const it of items) {
    const pcts = (it.shots || []).map((x) => x.pct).filter((x) => x != null);
    const res = it.state === "skip" ? L("quality_report.skipped_task")
      : it.state === "stopped" ? L("quality_report.not_checked_x_failed_first", { x: it.stoppedBy || "?" })
      : it.state === "untrusted" ? L("quality_report.repo_commands_not_approved")
      : it.state === "setup" ? L("quality_report.needs_setting_up")
      : it.kind === "manual" ? (it.state === "pass" ? L("quality_report.confirmed_person") : L("quality_report.waiting_person_confirm"))
      : it.kind === "design" ? (pcts.length ? L("quality_report.up_p_off_max_m", { p: Math.max(...pcts), m: it.maxDiff }) : "")
      : it.kind === "screens" ? L("common.n_screenshots", { n: (it.shots || []).length })
      : ["`" + cell(it.run) + "`", it.code != null && it.state === "fail" && L("common.exit_code_c", { c: it.code })].filter(Boolean).join(" · ");
    out.push(`| ${PR_ICON[it.state] || "⏳"} | **${cell(it.name)}**${it.blocking === false && it.kind !== "manual" ? " <sub>(" + L("common.only_warns") + ")</sub>" : ""} | ${cell(res)} | ${it.ms != null && /^(pass|fail)$/.test(it.state) ? secs(it.ms) : ""} |`);
  }
  for (const it of items) {
    if (it.state === "fail" && it.out) out.push("", `<details><summary>❌ ${cell(it.name)}: ${L("quality_report.output")}</summary>`, "", fence(it.out), "", "</details>");
  }
  const pic = (it, f, alt) => { const u = f && img(it, f); return u ? `<a href="${u}"><img src="${u}" width="240" alt="${cell(alt).replace(/"/g, "&quot;")}"></a>` : "—"; };
  const label = (x) => `${x.page} · ${x.vp} px${x.scheme === "dark" ? " · " + L("common.dark") : ""}`;
  const shown = items.filter((i) => i.shots?.length && (i.kind === "design" || i.kind === "screens"));
  if (shown.length) out.push("", "---");
  for (const it of shown) {
    out.push("", `#### ${PR_ICON[it.state] || ""} ${cell(it.name)}`, "");
    if (it.kind === "design") {
      out.push(`| | ${L("common.design")} | ${L("common.page")} | ${L("common.differences")} |`, "|---|---|---|---|");
      for (const x of it.shots) {
        const bad = x.failed || (x.pct != null && x.pct > it.maxDiff) || x.review?.issues?.some((r) => r.severity === "alta");
        const issues = (x.review?.issues || []).filter((r) => r.severity === "alta").slice(0, 4).map((r) => `• ${cell(r.where)}: ${cell(r.what)}`);
        out.push(`| ${bad ? "❌" : "✅"} ${cell(label(x))}${x.pct != null ? `<br>**${x.pct} %**` : ""}${issues.length ? "<br><sub>" + issues.join("<br>") + "</sub>" : ""} | ${pic(it, x.ref, L("common.design"))} | ${pic(it, x.file, L("common.page"))} | ${pic(it, x.diff, L("common.differences"))} |`);
      }
    } else {
      const shots = it.shots, cols = Math.min(4, shots.length);
      out.push("| " + shots.slice(0, cols).map(() => "").join(" | ") + " |", "|" + "---|".repeat(cols));
      for (let i = 0; i < shots.length; i += cols) {
        const row = shots.slice(i, i + cols);
        out.push("| " + row.map((x) => `${pic(it, x.file, label(x))}<br>${x.failed || x.errors?.length || x.overflow ? "❌" : "✅"} ${cell(label(x))}`).join(" | ") + " |");
      }
    }
  }
  const foot = `\n\n<sub>🤖 ${L("quality_report.footer")}</sub>`;
  let s = out.join("\n");
  if (s.length > 60_000) s = s.slice(0, 60_000) + "\n\n…";
  return s + foot;
}
