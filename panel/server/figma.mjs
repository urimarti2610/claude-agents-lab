// The person's Figma token.
import os from "node:os";
import path from "node:path";
import { readJSON } from "./util.mjs";

// {"token":"figd_…","handle":"…"}; kept out of the repo, chmod 600. Never sent to the page or to Claude.
export const FIGMA_CONFIG = path.join(os.homedir(), ".config/claude-panel/figma.json");
export const figmaConfig = () => { const c = readJSON(FIGMA_CONFIG, null); return c?.token ? c : null; };
