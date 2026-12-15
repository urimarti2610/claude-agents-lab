// Money spent per day, and the history read from Claude Code's files.
import os from "node:os";
import path from "node:path";
import { createUsage } from "../usage.mjs";
import { DATA, DEV, SPEND_FILE } from "./config.mjs";
import { readJSON, today, writeJSON } from "./util.mjs";

// Where the credits went, read from Claude Code's own history (usage.mjs).
export const history = createUsage({ projectsDir: path.join(os.homedir(), ".claude/projects"), cacheFile: path.join(DATA, "usage-cache.json"), dev: () => DEV });

export const spend = readJSON(SPEND_FILE, {});
export function addSpend(usd) {
  if (!(usd > 0)) return;
  spend[today()] = (spend[today()] || 0) + usd;
  writeJSON(SPEND_FILE, spend);
}
