// Where the claude and VS Code commands are.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function claudeBin() {
  try {
    return execFileSync("which", ["claude"], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}
export const CLAUDE = claudeBin();
// VS Code's `code` command: CLAUDE_PANEL_EDITOR, then PATH, then where installers usually put it
// (a panel started from the desktop may not have ~/.local/bin in its PATH).
export function vscodeBin() {
  const env = process.env.CLAUDE_PANEL_EDITOR;
  if (env) return env;
  const dirs = [...(process.env.PATH || "").split(path.delimiter), path.join(os.homedir(), ".local/bin"), "/usr/local/bin", "/usr/bin", "/opt/homebrew/bin", "/snap/bin",
    "/Applications/Visual Studio Code.app/Contents/Resources/app/bin"];
  for (const d of dirs) {
    const f = d && path.join(d, "code");
    try { if (f && fs.statSync(f).isFile()) return f; } catch {}
  }
  return null;
}
