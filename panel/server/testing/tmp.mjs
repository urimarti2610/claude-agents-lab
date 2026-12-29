// A temporary folder for a test. It goes away when the process ends, also in the endings where Node runs no "exit"
// handlers: a test file that fails while loading, and a run stopped with a signal (the panel does it when another check
// fails). Only SIGKILL leaves it behind.
// Only the folders made here are deleted. It leaves the environment alone; home.mjs is the one that changes HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach } from "node:test";

const made = new Set();
const clean = () => { for (const dir of made) try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch {} };

export function tmpDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.add(dir);
  return dir;
}

process.on("exit", clean);
// An error outside any test: node:test throws it again and the process ends with code 7, without "exit". Once the tests
// have started it only fails one of them, and the rest still need their folders.
let started = false;
beforeEach(() => { started = true; });
process.on("uncaughtExceptionMonitor", () => { if (!started) clean(); });
// Clean, and then let the signal do what it would have done. The handler stays until everything is deleted: the test
// runner passes the signal on, and a second one with no handler would end the process halfway.
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, function end() { clean(); process.off(sig, end); process.kill(process.pid, sig); });
// When the runner goes first, a busy test finds nobody reading its results, and that error (EPIPE) would end the process
// without "exit" and before the signal is seen.
for (const out of [process.stdout, process.stderr]) out.on("error", (e) => { if (e.code !== "EPIPE") throw e; process.exit(1); });
