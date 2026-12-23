// A panel for a test: the real router on a free port, and stand-ins for `claude` and `gh` first in the PATH.
import { DEV, HOME, PORT } from "./home.mjs";
import { after } from "node:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const bin = path.join(HOME, "bin"), here = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(bin);
for (const name of ["claude", "gh", "tailscale"]) {
  fs.copyFileSync(path.join(here, `fake-${name}.cjs`), path.join(bin, name));
  fs.chmodSync(path.join(bin, name), 0o755);
}
process.env.PATH = bin + path.delimiter + process.env.PATH;
export const TAILSCALE = (process.env.FAKE_TAILSCALE = path.join(HOME, "tailscale.json"));
export const CALLS = path.join(HOME, "gh-calls.jsonl");
process.env.FAKE_GH_CALLS = CALLS;
export const ghCalls = () => (fs.existsSync(CALLS) ? fs.readFileSync(CALLS, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

const { handle } = await import("../router.mjs");
const { runtime, flushSaves } = await import("../chats.mjs");
const server = http.createServer(handle);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
export const port = server.address().port; // for a request call() is not enough for
after(async () => {
  for (const rt of runtime.values()) rt.input.close();
  await until(() => !runtime.size).catch(() => {});
  flushSaves();
  server.closeAllConnections();
  server.close();
  setTimeout(() => process.exit(), 300).unref(); // the panel's own long timers
});

export function call(method, url, body, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: server.address().port, method, path: url, headers: { host: `127.0.0.1:${PORT}`, ...(body !== undefined && { "content-type": "application/json" }), ...headers } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
  });
}
export const get = (url, headers) => call("GET", url, undefined, headers);
export const post = (url, body = {}, headers) => call("POST", url, body, headers);

export async function until(check, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (check()) return;
  throw new Error("timed out waiting for " + check);
}

// git(dir, "commit", …) in a repo of the test; repo("name") makes one with a commit.
export const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
export function repo(name) {
  const dir = path.join(DEV, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-qb", "main");
  fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
  git(dir, "add", "."); git(dir, "commit", "-qm", "first");
  return dir;
}
