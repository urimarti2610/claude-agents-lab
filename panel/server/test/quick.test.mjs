// The start page's box, through the real server: each message ends up in one place, once, or asks where.
import { DEV } from "../testing/home.mjs";
import { git, post, repo, until } from "../testing/serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { model } = await import("../quick.mjs");
const { chats } = await import("../chats.mjs");
const { refreshProjects } = await import("../projects.mjs");
const playus = repo("playus"); repo("blog"); repo("tienda/api"); repo("tienda/front");
await refreshProjects();

let asked = [], says = () => "";
model.ask = async (prompt) => { asked.push(prompt); return says(prompt); };
let n = 0;
const send = async (text, more) => { asked = []; const r = await post("/api/quick", { id: `message-${++n}`, text, ...more }); return { status: r.status, ...r.json() }; };
const letter = (prompt, name) => prompt.match(new RegExp(`(P\\d+)\\. ${name}`))[1];
const idle = (id) => until(() => chats.get(id).status === "idle");
const users = (id) => chats.get(id).log.filter((e) => e.t === "user").map((e) => e.text);

test("a named project starts a task at once, in a copy of its own", async () => {
  const r = await send("en Playus quiero compartir un vídeo");
  assert.deepEqual([r.status, r.project, r.isNew, asked.length], [200, "playus", true, 0]);
  const c = chats.get(r.chat);
  assert.ok(c.worktree.path.startsWith(playus) && c.worktree.path !== playus);
  assert.equal(git(playus, "status", "--porcelain"), "", "nothing left in the project's folder");
  assert.deepEqual(users(r.chat), ["en Playus quiero compartir un vídeo"], "what the person said, as it was");
  await idle(r.chat);
});

test("what follows goes to the task it follows, even sent right behind it", async () => {
  says = (p) => (p.includes("y que sea azul") ? '{"proyecto":"P1","tarea":"T1","seguro":true}' : "");
  const [a, b] = await Promise.all([send("en blog pon un botón"), send("y que sea azul")]);
  assert.equal(a.project, "blog");
  assert.deepEqual([b.chat, b.isNew], [a.chat, false]);
  await idle(a.chat);
  assert.deepEqual(users(a.chat), ["en blog pon un botón", "y que sea azul"]);
});

test("named, with tasks open there: something new is another task, also when the model doesn't answer", async () => {
  says = () => "";
  const r = await send("en blog quiero un buscador");
  assert.deepEqual([r.project, r.isNew, asked.length], ["blog", true, 1]);
  assert.doesNotMatch(asked[0], /playus/, "only that project's tasks are looked at");
  await idle(r.chat);
});

test("in doubt nothing starts: it asks, and the person's choice is followed", async () => {
  const before = chats.size;
  says = (p) => `{"proyecto":"${letter(p, "tienda")}","seguro":false,"otros":["${letter(p, "playus")}"]}`;
  const r = await send("arregla el título");
  assert.deepEqual(r.options.slice(0, 2), [{ project: "tienda" }, { project: "playus" }]);
  assert.equal(chats.size, before);
  says = () => "";
  assert.equal((await send("arregla el título")).options.length, 3, "no answer from the model: the latest projects");
  // The same message again, now with the project.
  const done = await post("/api/quick", { id: `message-${n}`, text: "arregla el título", project: "playus" });
  assert.equal(done.json().project, "playus");
  await idle(done.json().chat);
});

test("a workspace: in the repo it names, or in its root with no copy", async () => {
  const a = await send("en tienda, el api va lento"), b = await send("cambia los colores", { project: "tienda" });
  assert.equal(path.relative(path.join(DEV, "tienda"), chats.get(a.chat).cwd).split(path.sep)[0], "api");
  assert.equal(chats.get(b.chat).cwd, path.join(DEV, "tienda"));
  assert.equal(chats.get(b.chat).worktree, undefined);
  await idle(a.chat); await idle(b.chat);
});

test("asked twice (the phone lost the connection), it is done once", async () => {
  const before = chats.size, body = { id: "the-same-one", text: "en playus arregla el logo" };
  const [a, b] = await Promise.all([post("/api/quick", body), post("/api/quick", body)]), c = await post("/api/quick", body);
  assert.equal(chats.size, before + 1);
  assert.deepEqual([b.json().chat, c.json().chat], [a.json().chat, a.json().chat]);
  await idle(a.json().chat);
});

test("a follow-up still in the queue can be taken back; one that was read says so by having no uuid", async () => {
  const a = await send("slow", { project: "playus" });
  const b = await send("y algo más", { chat: a.chat });
  assert.ok(b.uuid);
  assert.equal((await post(`/api/chats/${a.chat}/unsend`, { uuid: b.uuid })).json().text, "y algo más");
  // "Deshacer" of a new task: stopped, archived, and its copy gone.
  const dir = chats.get(a.chat).worktree.path;
  await post(`/api/chats/${a.chat}/stop`); await idle(a.chat);
  assert.equal((await post(`/api/chats/${a.chat}/archive`)).status, 200);
  assert.ok(!fs.existsSync(dir));
});

test("what it refuses", async () => {
  assert.equal((await send("  ")).status, 400);
  assert.equal((await send("x", { project: "../etc" })).status, 400);
  assert.equal((await send("x", { chat: "nope" })).status, 404);
  assert.equal((await post("/api/quick", { id: "a b", text: "x" })).status, 400);
});
