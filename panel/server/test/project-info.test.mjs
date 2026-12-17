// The Contexto tab's data: what is read from a project's folders, and what must never be.
import { call } from "../testing/serve.mjs";
import { DEV, HOME } from "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const write = (f, text) => { f = path.join(DEV, f); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const repo = (dir) => { fs.mkdirSync(path.join(DEV, dir), { recursive: true }); execFileSync("git", ["init", "-qb", "main"], { cwd: path.join(DEV, dir) }); };
for (const r of ["shop/web", "shop/api", "shop/mail", "shop/big", "blog"]) repo(r);
write("shop/web/CLAUDE.md", "# Web\n\nIntro\n\n- **Short** sentences\n- See [the guide](https://example.com)\n");
write("shop/web/.claude/skills/new-post/SKILL.md", "---\nname: new-post\n---\n");
write("shop/web/.claude/quality.json", JSON.stringify({ standards: [{ id: "t", name: "Tests", kind: "command", run: "npm test" }] }));
fs.writeFileSync(path.join(HOME, "secret.txt"), "do not read me");
fs.symlinkSync(path.join(HOME, "secret.txt"), path.join(DEV, "shop/api/CLAUDE.md"));
write("shop/mail/AGENTS.md", "Rules for every agent\n");
fs.symlinkSync("AGENTS.md", path.join(DEV, "shop/mail/CLAUDE.md"));
write("shop/big/CLAUDE.md", "x".repeat(300 * 1024));
const { refreshProjects } = await import("../projects.mjs");
const { chats } = await import("../chats.mjs");
const { rulesOf } = await import("../project-info.mjs");
await refreshProjects();
const get = async (url) => { const r = await call("GET", url); return { status: r.status, ...r.json() }; };
const text = (r) => get(`/api/project-info/instructions?project=shop&repo=${r}`);

test("instructions: each repo's, and which ones have none", async () => {
  const { instructions } = await get("/api/project-info?project=shop"), of = (r) => instructions.find((x) => x.repo === r);
  assert.deepEqual(instructions.map((x) => x.repo), ["", "api", "big", "mail", "web"]);
  assert.deepEqual([of("").exists, of("web").lines, of("web").rules], [false, 6, ["Short sentences", "See the guide"]]);
  assert.match((await text("web")).text, /^# Web/);
  assert.equal((await get("/api/project-info/instructions?project=blog")).text, "");
});

test("a CLAUDE.md that links out of its repo is not read; one that links inside is", async () => {
  const r = await text("api");
  assert.deepEqual([r.text, r.error], ["", "outside"]);
  assert.ok(!JSON.stringify(await get("/api/project-info?project=shop")).includes("do not read me"));
  assert.equal((await call("POST", "/api/project-info/open", { project: "shop", repo: "api" })).status, 404);
  assert.equal((await text("mail")).text, "Rules for every agent\n");
});

test("saved from the page: the file Claude reads, a new one at the root, never one out of the repo", async () => {
  const save = (repo, text) => call("POST", "/api/project-info/save", { project: "shop", repo, text });
  let r = await save("web", "# Web\r\n\n- One rule\n\n\n");
  assert.equal(r.status, 200);
  assert.equal(fs.readFileSync(path.join(DEV, "shop/web/CLAUDE.md"), "utf8"), "# Web\n\n- One rule\n");
  assert.deepEqual(r.json().rules, ["One rule"]);
  assert.equal((await save("", "- Root rule")).status, 200);
  assert.equal(fs.readFileSync(path.join(DEV, "shop/CLAUDE.md"), "utf8"), "- Root rule\n");
  assert.equal((await save("mail", "Rules, changed")).status, 200);
  assert.equal(fs.readFileSync(path.join(DEV, "shop/mail/AGENTS.md"), "utf8"), "Rules, changed\n");
  assert.equal((await save("api", "nope")).status, 409);
  assert.equal(fs.readFileSync(path.join(HOME, "secret.txt"), "utf8"), "do not read me");
  assert.equal((await save("big", "small now")).status, 413);
  assert.equal((await call("POST", "/api/project-info/save", { project: "shop", repo: "../..", text: "x" })).status, 400);
  fs.rmSync(path.join(DEV, "shop/CLAUDE.md"));
  write("shop/web/CLAUDE.md", "# Web\n\nIntro\n\n- **Short** sentences\n- See [the guide](https://example.com)\n");
  write("shop/mail/AGENTS.md", "Rules for every agent\n");
});

test("too big to show: it says so", async () => {
  const r = await text("big");
  assert.deepEqual([r.text, r.error], ["", "big"]);
});

test("only projects and repos the panel knows", async () => {
  for (const [project, repo] of [["shop", ".."], ["shop", "web/../../.."], ["..", ""], ["nope", ""]]) {
    assert.equal((await get(`/api/project-info/instructions?project=${encodeURIComponent(project)}&repo=${encodeURIComponent(repo)}`)).status, 400);
    assert.equal((await call("POST", "/api/project-info/open", { project, repo })).status, 400);
  }
});

test("where it was left: the last task with something asked, archived or not", async () => {
  assert.equal((await get("/api/project-info?project=blog")).last, null);
  const add = (id, updated, over) => chats.set(id, { id, project: "blog", title: id, updated, status: "idle", asks: [{ ts: 1, text: "do " + id }], lastReply: "done " + id, log: [], ...over });
  add("old", 1); add("new", 3, { archived: true }); add("empty", 5, { asks: [] });
  const { last } = await get("/api/project-info?project=blog");
  assert.deepEqual([last.chatId, last.ask, last.summary, last.archived], ["new", "do new", "done new", true]);
  for (const id of ["old", "new", "empty"]) chats.delete(id);
});

test("repos, its own skills and what has to pass", async () => {
  const d = await get("/api/project-info?project=shop");
  assert.deepEqual(d.repos.map((r) => [r.name, r.branch]), [["api", "main"], ["big", "main"], ["mail", "main"], ["web", "main"]]);
  assert.deepEqual(d.skills.map((s) => [s.title, s.from]), [["new-post", "web"]]);
  assert.deepEqual(d.quality, [{ name: "Tests", kind: "command", repo: "web", run: "npm test" }]);
  assert.deepEqual([d.docs, d.docUrl, d.jira], [[], "", { configured: false, linked: null }]);
});

test("for product, nothing of the repos nor of GitHub, but there is a document", async (t) => {
  const { panelConfig } = await import("../config.mjs"), { projectContext } = await import("../project-context.mjs");
  const url = "https://github.com/acme/docs/blob/main/shop.md", kept = projectContext.files;
  panelConfig.sharedDoc = { shop: url };
  projectContext.files = () => ({ files: [{ file: "INDEX.md" }, { file: "a.md", title: "Guide", kind: "github", url }], others: [{ title: "Repo", url: "https://github.com/acme/web" }, { title: "Design", url: "https://example.com/d" }] });
  t.after(async () => { panelConfig.sharedDoc = {}; projectContext.files = kept; await call("POST", "/api/role", { role: "dev" }); });
  assert.equal((await get("/api/project-info?project=shop")).docUrl, url);
  await call("POST", "/api/role", { role: "pm" });
  const d = await get("/api/project-info?project=shop");
  assert.deepEqual([d.repos, d.hasDoc, d.docUrl, d.docs.map((x) => x.title)], [[], true, "", ["Guide", "Design"]]);
  assert.doesNotMatch(JSON.stringify(d), /github/i);
});

test("rulesOf: without a list, its first sentences; never titles, code or comments", () => {
  assert.deepEqual(rulesOf("# T\n<!-- - no -->\n```\n- no\n```\nUse `pnpm`.\n---\nBe brief."), ["Use pnpm.", "Be brief."]);
});
