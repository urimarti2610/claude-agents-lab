import { DEV, PORT } from "../testing/home.mjs";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const { findRoute, handle, matches, merge, routes } = await import("../router.mjs");
const { createChat } = await import("../new-chat.mjs");
const { chats, flushSaves } = await import("../chats.mjs");
const { refreshProjects } = await import("../projects.mjs");

// The Host the panel expects carries its port; the test listens on a free one.
const server = http.createServer(handle);
before(async () => { fs.mkdirSync(path.join(DEV, "app")); await refreshProjects(); await new Promise((r) => server.listen(0, "127.0.0.1", r)); });
after(() => { flushSaves(); server.closeAllConnections(); server.close(); });

function call(method, url, { body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: server.address().port, method, path: url, headers: { host: `127.0.0.1:${PORT}`, ...(body !== undefined && { "content-type": "application/json" }), ...headers } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
  });
}

test("another Host is refused, also for reads (DNS rebinding)", async () => {
  for (const host of ["evil.com", `evil.com:${PORT}`, "127.0.0.1:1"]) assert.equal((await call("GET", "/api/state", { headers: { host } })).status, 403);
  assert.equal((await call("GET", "/api/state", { headers: { host: `localhost:${PORT}` } })).status, 200);
});

test("a POST needs our Origin (if any) and JSON (cross-site forms)", async () => {
  const body = { role: "qa" };
  assert.equal((await call("POST", "/api/role", { body, headers: { origin: "https://evil.com" } })).status, 403);
  assert.equal((await call("POST", "/api/role", { body, headers: { origin: "null" } })).status, 403);
  assert.equal((await call("POST", "/api/role", { body, headers: { "content-type": "text/plain" } })).status, 403);
  assert.equal((await call("POST", "/api/role", { body: "{no" })).status, 400);
  assert.equal((await call("POST", "/api/role", { body: JSON.stringify("x".repeat(250_000)) })).status, 400);
  assert.equal((await call("POST", "/api/role", { body, headers: { origin: `http://127.0.0.1:${PORT}` } })).status, 200);
});

test("an upload checks the Origin and needs its own header", async () => {
  const headers = { "content-type": "text/plain" };
  assert.equal((await call("POST", "/api/upload", { body: "hi", headers })).status, 403);
  assert.equal((await call("POST", "/api/upload", { body: "hi", headers: { ...headers, "x-filename": "a.txt", origin: "https://evil.com" } })).status, 403);
  const r = await call("POST", "/api/upload", { body: "hi", headers: { ...headers, "x-filename": encodeURIComponent("../../a b.txt") } });
  assert.equal(r.status, 200);
  assert.equal(r.json().name, "a b.txt");
  assert.equal((await call("GET", "/api/file?path=" + encodeURIComponent(r.json().path))).text, "hi");
  assert.equal((await call("GET", "/api/file?path=../chats")).status, 404);
});

test("the page goes out whole, with its CSP", async () => {
  const r = await call("GET", "/");
  assert.match(r.headers["content-security-policy"], /default-src 'self'.*frame-ancestors 'none'/);
  assert.match(r.text, /^<!doctype html>/i);
  assert.match(r.text, /<\/html>\s*$/);
  for (const p of ["/web/js/log.js", "/server.mjs", "/package.json", "/vendor/../server.mjs", "/constructor"]) assert.equal((await call("GET", p)).status, 404, p);
});

test("unknown methods, paths and actions", async () => {
  assert.equal((await call("PUT", "/api/state")).status, 405);
  assert.equal((await call("GET", "/api/nope")).status, 404);
  assert.equal((await call("POST", "/api/nope", { body: {} })).status, 404);
  const chat = createChat({ name: "app", path: path.join(DEV, "app") }, "Hola", "default");
  for (const a of ["nope", "constructor", "__proto__"]) assert.equal((await call("POST", `/api/chats/${chat.id}/${a}`, { body: {} })).status, 404, a);
});

test("a task: read it, rename it, archive it, bring it back", async () => {
  const chat = createChat({ name: "app", path: path.join(DEV, "app") }, "Hola", "default"), at = `/api/chats/${chat.id}`;
  assert.equal((await call("GET", at)).json().title, "Hola");
  assert.equal((await call("POST", at + "/rename", { body: { title: "Otra" } })).status, 200);
  assert.equal(chats.get(chat.id).title, "Otra");
  assert.equal((await call("POST", at + "/archive", { body: {} })).status, 200);
  assert.ok(!(await call("GET", "/api/state")).json().chats.some((c) => c.id === chat.id));
  assert.equal((await call("POST", at + "/unarchive", { body: {} })).status, 200);
  assert.ok((await call("GET", "/api/state")).json().chats.some((c) => c.id === chat.id));
});

test("messages come in the language of the page", async () => {
  const say = async (lang) => (await call("POST", "/api/chats/x/send", { body: {}, headers: { "x-panel-lang": lang } })).json().error;
  assert.equal(await say("en"), "Task not found");
  assert.equal(await say("es"), "Tarea no encontrada");
  assert.equal(await say("xx"), "Tarea no encontrada", "an unknown language changes nothing");
});

test("matches and findRoute: exact paths win, :x is one part, * is the rest", () => {
  const p = (s) => s.split("/").filter(Boolean);
  assert.ok(matches("/api/chats/:id", p("/api/chats/7")));
  assert.ok(!matches("/api/chats/:id", p("/api/chats/7/x")));
  assert.ok(matches("/api/gh/*", p("/api/gh/pr/close")));
  assert.ok(!matches("/api/gh/*", p("/api/jira/x")));
  const t = new Map([["/a/:x", 1], ["/a/b", 2]]);
  assert.equal(findRoute(t, "/a/b", ["a", "b"]), 2);
  assert.equal(findRoute(t, "/a/c", ["a", "c"]), 1);
  assert.equal(findRoute(t, "/z", ["z"]), null);
  assert.throws(() => merge([{ get: { "/a": 1 } }, { get: { "/a": 2 } }], "get"), /Two handlers/);
  assert.ok(routes.get.size > 30 && routes.post.size > 20 && routes.actions.size > 20);
});
