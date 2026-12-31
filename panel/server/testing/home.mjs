// Import this first in a test of a server module: it points HOME, the projects folder and the port to throwaway ones,
// so the test never sees (or touches) the person's real tasks. Then load the modules with `await import(...)`.
import fs from "node:fs";
import path from "node:path";
import { tmpDir } from "./tmp.mjs";

export const HOME = tmpDir("panel-test-");
export const DEV = path.join(HOME, "dev");
export const PORT = 47770;
fs.mkdirSync(DEV);
for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|GH_|GITHUB_|GIT_|INVOCATION_ID|XDG_\w+_HOME$)/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME, CLAUDE_PANEL_DEV: DEV, CLAUDE_PANEL_NO_CLAUDE_UPDATE: "1", CLAUDE_PANEL_NO_LIMITS: "1", CLAUDE_PANEL_PORT: String(PORT), GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" });
