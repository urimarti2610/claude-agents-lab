// What the new pages ask the server: the shape each one counts on, and the "Yo solo" role.
import { call } from "../testing/serve.mjs";
import { DEV } from "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

fs.mkdirSync(path.join(DEV, "shop/web/.git"), { recursive: true });
const { refreshProjects } = await import("../projects.mjs");
const { skillsFor } = await import("../../team.mjs");
await refreshProjects();
const get = async (url) => { const r = await call("GET", url); return { status: r.status, ...r.json() }; };

test("signals, project information and path answer with every field the page reads", async () => {
  assert.deepEqual((await get("/api/signals")).signals, {});
  const info = await get("/api/project-info?project=shop");
  for (const k of ["last", "instructions", "repos", "docs", "docUrl", "skills", "quality", "jira"]) assert.ok(k in info, k);
  assert.equal(typeof (await get("/api/project-info/instructions?project=shop&repo=web")).text, "string");
  const way = await get("/api/camino?project=shop");
  for (const k of ["linked", "doc", "role", "states", "mine", "tickets", "error"]) assert.ok(k in way, k);
});

test("only for projects and repos the panel knows", async () => {
  for (const url of ["/api/project-info?project=../etc", "/api/project-info/instructions?project=shop&repo=../..", "/api/project-info/instructions?project=nope", "/api/camino?project="])
    assert.equal((await get(url)).status, 400, url);
});

test("on your own: a role to pick, with the skills for everyone and no team role's", async () => {
  assert.equal((await call("POST", "/api/role", { role: "solo" })).json().role, "solo");
  assert.equal((await get("/api/state")).role, "solo");
  assert.deepEqual((await get("/api/state")).jiraLinks, {});
  assert.deepEqual(skillsFor([{ role: "all" }, { role: "dev" }, { role: "pm" }], "solo"), [{ role: "all" }]);
  assert.equal((await call("POST", "/api/role", { role: "boss" })).status, 400);
});
