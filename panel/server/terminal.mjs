// The web terminal: a real shell in the task's folder.
import { spawn } from "node:child_process";
import path from "node:path";
import { HERE } from "./config.mjs";

// The pty comes from ptybridge.py (Python's pty module), so no native Node module is needed.
export const terms = new Map(); // chat id -> { proc, backlog: string[], size, clients: Set<res> }
const TERM_BACKLOG = 400_000; // bytes of output replayed to a page that reconnects

export function termOpen(chat) {
  let t = terms.get(chat.id);
  if (t) return t;
  const proc = spawn("python3", ["-I", path.join(HERE, "ptybridge.py")], {
    cwd: chat.cwd,
    env: { ...process.env, SHELL: process.env.SHELL || "/bin/zsh" },
    stdio: ["pipe", "pipe", "ignore", "pipe"],
  });
  t = { proc, backlog: [], size: 0, clients: new Set() };
  terms.set(chat.id, t);
  const push = (text) => {
    t.backlog.push(text);
    t.size += text.length;
    while (t.size > TERM_BACKLOG && t.backlog.length > 1) t.size -= t.backlog.shift().length;
    const frame = `data: ${JSON.stringify({ d: text })}\n\n`;
    for (const res of t.clients) res.write(frame);
  };
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", push);
  proc.on("exit", () => {
    for (const res of t.clients) res.write(`data: ${JSON.stringify({ exit: true })}\n\n`);
    terms.delete(chat.id);
  });
  for (const s of [proc.stdin, proc.stdio[3]]) s.on("error", () => {});
  return t;
}
