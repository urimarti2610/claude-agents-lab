// The teams' part of the computer: how big it is, how what they run is kept inside, and that all of them together respect it.
import { HOME } from "../testing/home.mjs";
import { get, git, post, repo, until } from "../testing/serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { endLeftovers, limitTeams, longCpus, mcpToSkip, pc, shareOf, spawnTeamClaude, sweepTeamTmp, teamTmp, tmpOf, wrapFor } = await import("../team-pc.mjs");
const { crewSweep, crewView, plan } = await import("../crew.mjs");
const { chats, runtime } = await import("../chats.mjs");
const { refreshProjects } = await import("../projects.mjs");
const GB = 2 ** 30;

test("its size follows the computer, and there is always room for one", () => {
  assert.deepEqual(["low", "normal", "high"].map((l) => shareOf(l, 16, 29 * GB)).map((s) => [s.claudes, s.cpus]), [[2, 4], [4, 8], [6, 12]]);
  assert.deepEqual(shareOf("low", 2, 4 * GB), { cpus: 1, memory: GB, claudes: 1 });
  assert.equal(shareOf("normal", 32, 8 * GB).claudes, 1, "many cores and little memory: the memory decides");
});

test("what they run goes inside the ceiling the computer has, and as it is without one", () => {
  assert.deepEqual(wrapFor({}, 4, "claude", ["-p"]), ["claude", ["-p"]]);
  assert.deepEqual(wrapFor({ taskset: true }, 4, "claude", ["-p"]), ["taskset", ["-c", "0-3", "claude", "-p"]]);
  const [cmd, args] = wrapFor({ taskset: true, scope: true }, 4, "claude", ["a b; c"], "u1");
  assert.equal(cmd, "systemd-run");
  assert.ok(args.includes("--slice=claudeteams.slice") && args.includes("--unit=u1"));
  assert.deepEqual(args.slice(args.indexOf("--") + 1), ["taskset", "-c", "0-3", "claude", "a b; c"]);
});

test("a whole test suite leaves half of the cores to the others, and its load doesn't keep them waiting", () => {
  assert.deepEqual([12, 5, 1].map(longCpus), [6, 2, 1]);
  const os = process.getBuiltinModule("node:os"), { loadavg, freemem } = os;
  try {
    os.loadavg = () => [1e6, 0, 0]; os.freemem = () => os.totalmem();
    assert.deepEqual([pc.tight(), pc.tight(true)], [true, false]);
    os.freemem = () => 0;
    if (process.platform === "linux") assert.equal(pc.tight(true), true, "without memory nobody starts");
  } finally { Object.assign(os, { loadavg, freemem }); }
});

test("one that is stopped and doesn't settle is closed, with what it left running", async () => {
  const { createChat } = await import("../new-chat.mjs"), { cutOff } = await import("../runtime.mjs"), { stopTask } = await import("../stop-task.mjs"), { send } = await import("../messages.mjs");
  const chat = createChat({ name: "web", path: repo("web2") }, "T", "auto", { crew: { role: "dev", kind: "dev", alone: false, base: "main" } });
  send(chat, "stuck"); await until(() => chat.log.some((e) => e.t === "claude"));
  await stopTask(chat); assert.equal(chat.status, "working");
  await cutOff(chat, 200);
  await until(() => !runtime.has(chat.id)); assert.equal(chat.status, "idle");
});

test("without limits (as here) nothing is asked of the system, and a command runs the same", async () => {
  assert.deepEqual(await limitTeams(), { taskset: false, scope: false });
  await endLeftovers();
  const child = spawnTeamClaude({ command: process.execPath, args: ["-e", "process.stdin.pipe(process.stdout)"], cwd: HOME, env: process.env });
  let out = ""; child.stdout.on("data", (d) => (out += d)); child.stdin.end("hola");
  await new Promise((r) => child.on("close", r));
  assert.equal(out, "hola");
});

test("a team goes without the account's MCP programs, not without the project's nor the remote ones", () => {
  const dir = path.join(HOME, "mcp"); fs.mkdirSync(dir);
  assert.deepEqual(mcpToSkip(dir), []);
  fs.writeFileSync(path.join(HOME, ".claude.json"), JSON.stringify({ mcpServers: { aws: { command: "uvx" }, crm: { type: "http", url: "https://x" }, db: { command: "db" }, ga: { command: "ga" } }, projects: { "/p/web": { mcpServers: { ga: { command: "ga" } } } } }));
  fs.writeFileSync(path.join(dir, ".mcp.json"), JSON.stringify({ mcpServers: { db: { command: "db" } } }));
  assert.deepEqual(mcpToSkip(dir, "/p/web"), [{ serverName: "aws" }]);
});

test("its temporary files go with the task", async () => {
  const a = { id: "aaaaaaaa-1", archived: false }, b = { id: "bbbbbbbb-1", archived: true };
  for (const c of [a, b]) { fs.writeFileSync(path.join(teamTmp(c), "f"), "x"); chats.set(c.id, c); }
  try { await sweepTeamTmp(); } finally { chats.delete(a.id); chats.delete(b.id); }
  assert.deepEqual([fs.existsSync(tmpOf(a)), fs.existsSync(tmpOf(b))], [true, false]);
});

test("Preferences → Tareas: the level is checked and kept", async () => {
  assert.equal((await post("/api/teams-pc", { level: "all" })).status, 400);
  assert.equal((await post("/api/teams-pc", { level: "low" })).status, 200);
  const s = (await get("/api/state")).json();
  assert.equal(s.teamsPc, "low"); assert.ok(s.teamsPcAt.high.claudes >= s.teamsPcAt.low.claudes);
});

test("stopped while its Claude closes: what had just been sent doesn't start it, and is read with the next message", async () => {
  const { createChat } = await import("../new-chat.mjs"), { letGo } = await import("../runtime.mjs"), { stopTask } = await import("../stop-task.mjs"), { send } = await import("../messages.mjs");
  const chat = createChat({ name: "web", path: repo("web") }, "T", "auto", { crew: { role: "dev", kind: "dev", alone: false, base: "main" } }), said = (x) => chat.log.some((e) => e.t === "claude" && e.text.includes(x));
  send(chat, "one"); await until(() => chat.status === "idle" && said("echo: one"));
  letGo(chat); send(chat, "slow"); await stopTask(chat);
  await until(() => !runtime.has(chat.id));
  assert.equal(chat.status, "idle"); assert.ok(!said("working"), "it didn't start");
  fs.writeFileSync(process.env.FAKE_CLAUDE_ACTS = path.join(HOME, "acts.json"), JSON.stringify({ slow: { act: "read late" } }));
  send(chat, "two"); await until(() => said("echo: two"));
  assert.ok(said("echo: read late"));
  letGo(chat); await until(() => !runtime.has(chat.id));
});

test("all the teams together keep to the places there are, and each gets its turn", async () => {
  for (const name of ["uno", "dos", "tres"]) {
    const dir = repo(name), remote = path.join(HOME, `github.com/acme/${name}.git`);
    fs.mkdirSync(remote, { recursive: true });
    git(remote, "init", "-q", "--bare"); git(dir, "remote", "add", "origin", remote); git(dir, "push", "-q", "origin", "main");
  }
  await refreshProjects();
  plan.usage = async () => ({ available: true, fiveHour: { pct: 1, resetsAt: new Date(Date.now() + 3_600_000).toISOString() }, sevenDay: { pct: 1, resetsAt: new Date(Date.now() + 86_400_000).toISOString() } });
  let tight = false;
  pc.share = () => ({ claudes: 2, cpus: 2, memory: GB }); pc.tight = () => tight;
  process.env.FAKE_CLAUDE_ACTS = path.join(HOME, "acts.json");
  fs.writeFileSync(process.env.FAKE_CLAUDE_ACTS, JSON.stringify({ "Define el producto*": { act: "slow" } }));
  const names = ["uno", "dos", "tres"], busy = () => names.filter((n) => crewView(n)?.on && crewView(n).jobs.some((j) => !j.halted)), sweep = async (check) => { for (const end = Date.now() + 15_000; ; await new Promise((r) => setTimeout(r, 20))) { await crewSweep(); if (check()) return; if (Date.now() > end) throw new Error("timed out waiting for " + check); } };
  for (const project of names) assert.equal((await post("/api/crew/play", { project, goal: "x" })).status, 200);
  await sweep(() => busy().length === 2 && names.some((n) => crewView(n).wait));
  const last = names.find((n) => !busy().includes(n));
  assert.deepEqual(crewView(last).wait, { why: "pc", until: 0 });
  assert.equal((await get("/api/state")).json().crews[last].state, "queued");
  for (let i = 0; i < 3; i++) await crewSweep();
  assert.equal(busy().length, 2, "never one more");
  // One stops: its Claude closes at once, and the one waiting takes its place... once the computer has room.
  const [first] = busy(), chat = crewView(first).jobs[0].chat;
  tight = true;
  await post("/api/crew/pause", { project: first });
  await until(() => !runtime.has(chat));
  await crewSweep();
  assert.equal(busy().length, 1, "little left in the computer: nothing new while another works");
  tight = false;
  await sweep(() => busy().includes(last));
  assert.equal(crewView(last).wait, null);
  for (const project of names) await post("/api/crew/pause", { project });
  await until(() => !runtime.size);
});
