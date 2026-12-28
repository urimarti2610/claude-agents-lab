// Where the claude command is.
import { execFileSync } from "node:child_process";

function claudeBin() {
  try {
    return execFileSync("which", ["claude"], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}
export const CLAUDE = claudeBin();
