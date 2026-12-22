// Claude Code is brought up to date before it opens: a task's session, or an idle probe that reads the models.
// `claude update` takes a few seconds even when there is nothing new, so it runs at most once every few minutes;
// openings meanwhile, or while it runs, wait for that same check. If it fails (offline, a package-manager install),
// Claude opens as it is. CLAUDE_PANEL_NO_CLAUDE_UPDATE=1 turns it off.
import { execFile } from "node:child_process";
import { commandsCache, setModelsCache, stylesCache } from "./caches.mjs";
import { broadcast } from "./events.mjs";
import { CLAUDE } from "./system.mjs";

export const UPDATE_EVERY_MS = 10 * 60_000;

// `run()` gives what `claude update` printed. `onUpdated(version)` runs when it installed a new version.
export function createUpdater({ run, onUpdated = () => {}, every = UPDATE_EVERY_MS, now = Date.now }) {
  let last = -Infinity, inflight = null;
  return function fresh() {
    if (inflight) return inflight;
    if (now() - last < every) return Promise.resolve();
    inflight = run()
      .then((out) => {
        const m = String(out).match(/successfully updated\b.*?\bto (?:version )?v?(\d[\w.-]*)/i);
        if (m) onUpdated(m[1]);
      }, () => {})
      .finally(() => { last = now(); inflight = null; });
    return inflight;
  };
}

const runUpdate = () => new Promise((resolve, reject) =>
  execFile(CLAUDE, ["update"], { timeout: 120_000, encoding: "utf8", env: process.env }, (err, stdout, stderr) =>
    err ? reject(err) : resolve(`${stdout}\n${stderr}`)));

// A new version may offer other models, /commands or styles: read them again, and tell the page.
function updated(version) {
  setModelsCache({ t: 0, data: null, inflight: null });
  commandsCache.clear();
  stylesCache.clear();
  broadcast({ type: "claudeUpdated", version });
}

const off = !CLAUDE || process.env.CLAUDE_PANEL_NO_CLAUDE_UPDATE === "1";
export const freshClaude = off ? () => Promise.resolve() : createUpdater({ run: runUpdate, onUpdated: updated });
