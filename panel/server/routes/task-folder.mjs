// POST /api/chats/:id/<action>, its folder: git, terminal, VS Code, quality, QA result.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findFile } from "../../changes.mjs";
import { runtime, save, summary, touch } from "../chats.mjs";
import { DEV, tilde } from "../config.mjs";
import { qaResult, qaTask } from "../delivery-flow.mjs";
import { askDept, runReview } from "../dept-review.mjs";
import { broadcast } from "../events.mjs";
import { chatGit, gitAction } from "../git-state.mjs";
import { git } from "../git.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { invalidateGit, projectTarget, projects } from "../projects.mjs";
import { qualityAction } from "../quality-actions.mjs";
import { qualityDir, repoDir } from "../quality-state.mjs";
import { vscodeBin } from "../system.mjs";
import { terms } from "../terminal.mjs";
import { short } from "../util.mjs";

export const actions = {
  // A file the chat talks about, opened in VS Code (in the window of the folder or copy it is in).
  async vscode({ res, body, chat }) {
    const raw = String(body.file || "").trim();
    if (!raw || raw.length > 1000 || raw.includes("\0")) return sendJSON(res, 400, { error: L("task.invalid_file") });
    const line = Math.max(0, Math.min(1e7, parseInt(body.line, 10) || 0));
    // Where the task works now, its folder, the other copies it used and, above several repos, each of them.
    const ws = projects().find((p) => p.name === chat.project);
    const dirs = [...new Set([qualityDir(chat), chat.cwd, ...(chat.work?.copies || []), ...(ws?.workspace && chat.cwd === ws.path ? ws.repos.map((r) => r.path) : [])])].filter((d) => fs.existsSync(d));
    const found = await findFile(raw.replace(/^~(?=\/|$)/, os.homedir()), dirs, chat.touched || []), abs = found.abs;
    if (!abs) return sendJSON(res, 404, { error: found.many ? L("task.there_several_f_l", { f: raw, l: found.many.slice(0, 4).map((f) => path.relative(dirs.find((d) => f.startsWith(d + path.sep)), f)).join(", ") + (found.many.length > 4 ? "…" : "") }) : L("task.cant_find_f", { f: raw }) });
    const st = fs.statSync(abs), home = dirs.filter((d) => abs === d || abs.startsWith(d + path.sep)).sort((a, b) => b.length - a.length)[0];
    const bin = vscodeBin();
    if (!bin) return sendJSON(res, 409, { error: L("task.cant_find_vs_code_code") });
    const target = st.isFile() && line ? `${abs}:${line}` : abs;
    const args = home && abs !== home ? [home, "-g", target] : st.isFile() ? ["-g", target] : [abs];
    spawn(bin, args, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
    return sendJSON(res, 200, { ok: true });
  },
  // A QA task's verdict, from its two buttons: the ticket goes where the team document says.
  async "qa-result"({ res, body, chat }) {
    if (!qaTask(chat) || !["ok", "fail"].includes(body.result)) return sendJSON(res, 400, { error: "bad request" });
    try { return sendJSON(res, 200, await qaResult(chat, body.result)); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  // The departments' review of what a ticket's task delivered: again, by hand; and a department's question, sent to Jira.
  async review({ res, chat }) {
    try { return sendJSON(res, 200, { review: await runReview(chat) }); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
  async "review-ask"({ res, body, chat }) {
    try { return sendJSON(res, 200, await askDept(chat, String(body.dept || body.role || "").slice(0, 20), body.text)); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  async quality({ res, parts, body, chat }) {
    if (parts.length !== 5) return;
    try { return sendJSON(res, 200, await qualityAction(chat, parts[4], body)); }
    catch (e) { return sendJSON(res, e.message === "not found" ? 404 : 400, { error: short(e.message, 300) }); }
  },
  async term({ res, parts, body, chat }) {
    const t = terms.get(chat.id);
    const what = parts[4];
    if (what === "close") {
      t?.proc.kill("SIGHUP");
      return sendJSON(res, 200, { ok: true });
    }
    if (!t) return sendJSON(res, 409, { error: L("task.terminal_not_open") });
    if (what === "input") {
      const data = String(body.data ?? "");
      if (data.length > 100_000) return sendJSON(res, 413, { error: L("task.too_much_text_once") });
      t.proc.stdin.write(data);
      return sendJSON(res, 200, { ok: true });
    }
    if (what === "resize") {
      const rows = Math.trunc(Number(body.rows)), cols = Math.trunc(Number(body.cols));
      if (rows > 0 && rows < 1000 && cols > 0 && cols < 1000) t.proc.stdio[3].write(`${rows} ${cols}\n`);
      return sendJSON(res, 200, { ok: true });
    }
    return sendJSON(res, 404, { error: "not found" });
  },
  // Git from the header, in one of the repos the task works in.
  async git({ res, body, chat }) {  return gitAction(res, body, () => repoDir(chat, String(body.repo || "")), chat);
  },
  // The repo picked in the header: GitHub, standards and (at the root of a workspace) what Claude takes by default.
  async repo({ res, body, chat }) {
    const name = String(body.repo || "");
    try { if (!name || !projectTarget(chat.project, name).target) throw new Error(L("common.invalid_name")); } catch (e) { return sendJSON(res, 400, { error: e.message }); }
    chat.activeRepo = name;
    save(chat);
    broadcast({ type: "chat", chat: summary(chat) });
    return sendJSON(res, 200, { ok: true });
  },
  async "git-init"({ res, chat }) {
    const g = await chatGit(chat, true);
    if (g.isRepo) return sendJSON(res, 409, { error: L("task.already_git_repository") });
    if (!g.canInit) return sendJSON(res, 400, { error: L("task.i_only_create_repositories_project", { d: tilde(DEV) }) });
    const r = await git(chat.cwd, "init", "-b", "main");
    if (!r.ok) return sendJSON(res, 500, { error: "git: " + short(r.out, 300) });
    invalidateGit();
    touch(chat, { t: "system", icon: "git-branch", text: L("task.git_repository_created_branch_main") });
    return sendJSON(res, 200, { ok: true, ...(await chatGit(chat, true)) });
  },
  async terminal({ res, chat }) {
    if (!chat.sdkSessionId) return sendJSON(res, 409, { error: L("task.task_not_started_yet") });
    const rt = runtime.get(chat.id);
    if (rt && chat.status !== "idle") return sendJSON(res, 409, { error: L("common.working_wait_finish_stop") });
    rt?.input.close();
    if (!/^[A-Za-z0-9-]+$/.test(chat.sdkSessionId)) return sendJSON(res, 500, { error: "id raro" });
    const cmd = `claude --resume ${chat.sdkSessionId}; exec zsh`;
    let child;
    if (process.platform === "darwin") {
      // A .command file opens in the default terminal app, with no automation permission needed.
      const file = path.join(os.tmpdir(), `claude-panel-${chat.id}.command`);
      fs.writeFileSync(file, `#!/bin/zsh -i\ncd ${JSON.stringify(chat.cwd)} && ${cmd}\n`, { mode: 0o700 });
      child = spawn("open", [file], { detached: true, stdio: "ignore" });
    } else child = spawn("ptyxis", ["--new-window", "-d", chat.cwd, "--", "zsh", "-ic", cmd], { detached: true, stdio: "ignore" });
    child.on("error", (e) => touch(chat, { t: "error", text: L("task.could_not_open_terminal") + e.message })).unref();
    touch(chat, { t: "system", icon: "terminal", text: L("task.opened_terminal_if_write_there") });
    return sendJSON(res, 200, { ok: true });
  },
};
