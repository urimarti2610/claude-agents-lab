// Paths, limits and the panel's own settings file (port, projects folder, what is saved in Preferences).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeJSON } from "./util.mjs";

export const PORT = Number(process.env.CLAUDE_PANEL_PORT || 4777);
// The projects folder: every folder directly inside it is a project. Chosen in the page (setup wizard,
// New task, Preferences) and kept in CONFIG; CLAUDE_PANEL_DEV fixes it and the page can't change it.
const CONFIG = path.join(os.homedir(), ".config/claude-panel/config.json");
export const expandHome = (p) => String(p || "").replace(/^~(?=\/|$)/, os.homedir());
export const ROOT_FROM_ENV = !!process.env.CLAUDE_PANEL_DEV;
export let panelConfig = (() => { try { return JSON.parse(fs.readFileSync(CONFIG, "utf8")) || {}; } catch { return {}; } })();
export let DEV = path.resolve(expandHome(process.env.CLAUDE_PANEL_DEV || panelConfig.root || path.join(os.homedir(), "dev")));
// ~/dev rather than /home/me/dev, for what the page shows.
export const tilde = (p) => p === os.homedir() ? "~" : p.startsWith(os.homedir() + path.sep) ? "~" + p.slice(os.homedir().length) : p;
export const DATA = path.join(os.homedir(), ".local/share/claude-panel");
// Files and images pasted or dropped into the message box. Outside every repo, so they never end up in a commit.
export const UPLOADS = path.join(DATA, "uploads");
// Screenshots taken by the quality standards: one folder per task, one per check inside (the last few).
export const EVIDENCE = path.join(DATA, "evidence");
// It has to exist when a session starts: Claude gets it as an extra folder it may read without asking.
fs.mkdirSync(EVIDENCE, { recursive: true });
// "Probar (QA)" from the Jira tab: one folder per QA task with the issue, its comments and its PRs as Markdown (qa.mjs).
export const QA_DIR = path.join(DATA, "qa");
export const TRIAGE_DIR = path.join(DATA, "triage");
// "Estado del proyecto" → a Claude action (report, daily, retro…): one folder per task with the data the panel gathered (status.mjs).
export const ESTADO_DIR = path.join(DATA, "estado");
export const UPLOAD_MAX = 30 * 1024 * 1024;
// Images Claude can see as images (the API takes these four, up to ~5 MB each); any other file goes by its path.
export const IMAGE_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
export const IMAGE_MAX = 5 * 1024 * 1024;
export const CHATS = path.join(DATA, "chats");
export const SPEND_FILE = path.join(DATA, "spend.json");
export const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."); // panel/
export const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
export const IDLE_CLOSE_MS = 30 * 60 * 1000; // free the Claude process after 30 min idle

export function saveConfig(patch) {
  panelConfig = { ...panelConfig, ...patch };
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true, mode: 0o700 });
  writeJSON(CONFIG, panelConfig);
}
export const setDEV = (v) => (DEV = v);
