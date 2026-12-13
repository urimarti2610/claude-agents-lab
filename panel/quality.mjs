// Quality standards: checks a task must pass before Claude may call it done.
//
// Two places, same shape:
// - The repo's `.claude/quality.json` (committed: the whole team shares it, panel or not).
// - The person's own, in the panel's data folder: they apply to every project.
//
// A standard: { id, name, kind: "command" | "manual", run?, files?, blocking?, note?, timeout? }
// - command: the panel runs `run` in the task's folder (no shell: split into words, run with execFile).
//   Exit code 0 = met. A repo's commands run only once the person trusts that exact file (see trust).
// - manual: a person ticks it ("QA lo ha aprobado"). Never blocks Claude, who can't do it.
// - files: globs; the standard applies only when the task changed a matching file. Empty = any change.
// - blocking (default true): a failing command sends Claude back to work (Stop hook), up to MAX_ATTEMPTS times.
// - note: what Claude should know about it, shown to Claude up front and when it fails.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";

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
  const kind = x.kind === "manual" ? "manual" : "command";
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
  const files = (Array.isArray(x.files) ? x.files : String(x.files || "").split(/[,\n]/)).map((g) => String(g).trim()).filter(Boolean).slice(0, 20);
  if (files.length) std.files = files.map((g) => g.slice(0, 200));
  if (x.blocking === false || kind === "manual") std.blocking = false;
  const note = String(x.note || "").trim().slice(0, 1500);
  if (note) std.note = note;
  return std;
}
const slug = (s) => (s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "std");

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

// What Claude reads up front (appended to its system prompt) when a project has standards.
export function briefing(all) {
  if (!all.length) return "";
  const lines = all.map((s) => `- ${s.name}${s.kind === "command" ? ` (the panel runs \`${s.run}\`)` : " (a person confirms it)"}` +
    (s.files?.length ? `, only when you change ${s.files.join(", ")}` : "") + (s.note ? `. ${s.note}` : ""));
  return "\n\n# Quality standards of this project\n" +
    "When you finish a task that changed files, the panel checks these. Failing a blocking one sends you back to fix it, so check them yourself before you finish:\n" +
    lines.join("\n");
}

// The message that sends Claude back to work.
export function failReason(failed, attempt) {
  return "Todavía no has terminado: no se cumplen los estándares de calidad del proyecto.\n\n" +
    failed.map(({ std, res }) => `✗ ${std.name} (\`${std.run}\` salió con código ${res.code ?? "?"}):\n\`\`\`\n${res.out || "(sin salida)"}\n\`\`\`` + (std.note ? `\nNota: ${std.note}` : "")).join("\n\n") +
    `\n\nArréglalo y termina otra vez; el panel lo volverá a comprobar (intento ${attempt} de ${MAX_ATTEMPTS}). ` +
    "Si no se puede cumplir (p. ej. el fallo no tiene que ver con tu cambio), explícalo y para.";
}
