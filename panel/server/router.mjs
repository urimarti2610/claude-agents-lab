// Every request comes in here: the security checks first, then the route that answers it.
//
// A module in routes/ exports tables of handlers: `get` and `post` by path, and `actions` for POST /api/chats/:id/<action>.
// In a path, ":x" is one part and a final "*" is the rest; exact paths win. A handler answers before it returns;
// one that returns without answering is a 404. It gets { req, res, url, parts, origin, from }, plus body (POST), chat and
// action (actions). `parts` is the path split by "/": ["api", "chats", id, "send"].
import { LANGS, L, setUiLang } from "./i18n.mjs";
import { chats } from "./chats.mjs";
import { readBody, sendJSON } from "./http.mjs";
import { callerOf, deviceOf, onlyHere, originOk, renewed, track } from "./phone.mjs";
import { pairPage } from "./phone-page.mjs";
import * as app from "./routes/app.mjs";
import * as camino from "./routes/camino.mjs";
import * as comments from "./routes/comments.mjs";
import * as crew from "./routes/crew.mjs";
import * as draft from "./routes/draft.mjs";
import * as files from "./routes/static.mjs";
import * as github from "./routes/github.mjs";
import * as jira from "./routes/jira.mjs";
import * as phone from "./routes/phone.mjs";
import * as projectInfo from "./routes/project-info.mjs";
import * as signals from "./routes/signals.mjs";
import * as taskFolder from "./routes/task-folder.mjs";
import * as taskSettings from "./routes/task-settings.mjs";
import * as taskTalk from "./routes/task-talk.mjs";
import * as tasks from "./routes/tasks.mjs";
import * as team from "./routes/team.mjs";
import * as tools from "./routes/tools.mjs";

const MODULES = [app, tasks, taskTalk, taskSettings, taskFolder, tools, github, jira, team, draft, signals, projectInfo, camino, comments, crew, phone, files];

// One table out of every module's. The same path twice is a mistake, so it stops the server from starting.
export function merge(modules, kind) {
  const all = new Map();
  for (const m of modules) for (const [path, handler] of Object.entries(m[kind] || {})) {
    if (all.has(path)) throw new Error(`Two handlers for ${kind} ${path}`);
    all.set(path, handler);
  }
  return all;
}

export function matches(pattern, parts) {
  const want = pattern.split("/").filter(Boolean);
  if (want.at(-1) === "*") { want.pop(); if (parts.length < want.length) return false; }
  else if (want.length !== parts.length) return false;
  return want.every((w, i) => w.startsWith(":") || w === parts[i]);
}

const isPattern = (path) => path.includes("/:") || path.endsWith("/*");
export function findRoute(table, pathname, parts) {
  if (table.has(pathname) && !isPattern(pathname)) return table.get(pathname);
  for (const [path, handler] of table) if (isPattern(path) && matches(path, parts)) return handler;
  return null;
}

export const routes = { get: merge(MODULES, "get"), post: merge(MODULES, "post"), actions: merge(MODULES, "actions") };

// A request from the phone (phone.mjs): true if it may go on; if not, it has been answered.
function phoneMay({ req, res, url, parts }) {
  if (req.method === "GET" && files.isAppFile(parts)) return true;
  const device = deviceOf(req);
  if (!device) {
    if (req.method === "POST" && url.pathname === "/api/pair") return true;
    if (req.method !== "GET" || !["/", "/index.html", "/pair"].includes(url.pathname)) return sendJSON(res, 401, { error: L("phone.not_paired") }), false;
    files.sendPage(res, pairPage(req.headers["accept-language"]));
    return false;
  }
  // Opening the panel, or the page that asks for a code finding out that it needn't.
  if (["/", "/index.html", "/pair", "/api/paired"].includes(url.pathname)) res.setHeader("Set-Cookie", renewed(req));
  if (url.pathname === "/pair") { res.writeHead(302, { Location: "/" }).end(); return false; }
  if (onlyHere(req.method, parts)) return sendJSON(res, 403, { error: L("phone.only_on_computer") }), false;
  track(device, res);
  return true;
}

export async function handle(req, res) {
  const from = callerOf(req);
  if (!from) return sendJSON(res, 403, { error: "bad host" });
  if (LANGS.has(req.headers["x-panel-lang"])) setUiLang(req.headers["x-panel-lang"]);
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split("/").filter(Boolean);
  const ctx = { req, res, url, parts, origin: req.headers.origin, from };
  if (from === "phone" && !phoneMay(ctx)) return;

  if (req.method === "GET") {
    await findRoute(routes.get, url.pathname, parts)?.(ctx);
    if (!res.headersSent) sendJSON(res, 404, { error: "not found" });
    return;
  }
  if (req.method !== "POST") return sendJSON(res, 405, { error: "method" });

  // The one POST that isn't JSON: raw bytes, with its own checks.
  if (url.pathname === "/api/upload") return routes.post.get("/api/upload")(ctx);
  if (!originOk(from, ctx.origin) || !(req.headers["content-type"] || "").startsWith("application/json")) return sendJSON(res, 403, { error: "forbidden" });
  try { ctx.body = await readBody(req); } catch { return sendJSON(res, 400, { error: L("panel.invalid_json") }); }

  const route = findRoute(routes.post, url.pathname, parts);
  if (route) await route(ctx);
  if (res.headersSent) return;
  const chat = parts[0] === "api" && parts[1] === "chats" ? chats.get(parts[2]) : null;
  if (!chat) return sendJSON(res, 404, { error: L("common.task_not_found") });
  await routes.actions.get(parts[3])?.({ ...ctx, chat, action: parts[3] });
  if (!res.headersSent) sendJSON(res, 404, { error: "not found" });
}
