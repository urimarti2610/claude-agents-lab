// The team that goes fast, through the real server: a story goes in before it is tested, and what fails comes back as a bug.
import { HOME } from "../testing/home.mjs";
import { git, post, repo } from "../testing/serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { crewSweep, crewView, pause, plan } = await import("../crew.mjs");
const { newCrew } = await import("../../crew.mjs");
const { board } = await import("../../crew-prompts.mjs");
const { stopSuite, suiteDue, suiteLook } = await import("../crew-suite.mjs");
const { chats } = await import("../chats.mjs");
const { refreshProjects } = await import("../projects.mjs");
const dir = repo("web"), remote = path.join(HOME, "github.com/acme/web.git"), runs = path.join(HOME, "runs");
fs.mkdirSync(remote, { recursive: true });
git(remote, "init", "-q", "--bare"); git(dir, "remote", "add", "origin", remote);
// The suite does what this file says, one line per run: "ok", "bad" or "slow".
const SAYS = path.join(HOME, "says");
fs.writeFileSync(path.join(dir, "all.sh"), `#!/bin/sh\necho run >> "${runs}"\nsay=$(sed -n "$(wc -l < "${runs}" | tr -d ' ')p" "${SAYS}")\necho "the suite says $say"\n[ "$say" = slow ] && sleep 30\n[ "$say" = bad ] && exit 1\nexit 0\n`, { mode: 0o755 });
git(dir, "add", "."); git(dir, "commit", "-qm", "suite"); git(dir, "push", "-q", "origin", "main");
await refreshProjects();
const says = (...list) => { fs.rmSync(runs, { force: true }); fs.writeFileSync(SAYS, list.join("\n") + "\n"); };
const ran = () => (fs.existsSync(runs) ? fs.readFileSync(runs, "utf8").trim().split("\n").length : 0);
const story = (id, more) => ({ id, title: "T" + id, repo: "", state: "done", after: [], criteria: [], detail: "", sprint: 1, ...more });
const team = () => Object.assign(newCrew("web", { goal: "x", tests: "./all.sh" }), { on: true, sprints: [{ n: 1, started: 1 }], stories: [story("H1"), story("H2")] });

test("it passes: what had come in is tested, all in one go, on a copy of the main branch", async () => {
  says("ok"); const c = team(); for (const s of c.stories) suiteDue(c, s);
  await suiteLook(c, () => {});
  assert.deepEqual([ran(), c.due[""], c.suite[""].ok, c.suite[""].sha, c.testing], [1, [], true, git(dir, "rev-parse", "HEAD"), null]);
  assert.equal(git(dir, "status", "--porcelain"), "", "the person's folder is not touched");
  assert.equal(suiteLook(c, () => {}), null, "nothing new: not again");
  assert.match(board(c), /Batería entera: pasó/);
});

test("it fails twice: one bug, with what came in and what it said, and no second one while that is open", async () => {
  says("bad", "bad", "bad", "bad"); const c = team(); suiteDue(c, c.stories[0]);
  let made = []; await suiteLook(c, (x) => (made = made.concat(x)));
  assert.equal(ran(), 2); assert.equal(made.length, 1);
  const bug = c.stories[0];
  assert.deepEqual([bug.bug, bug.state, bug.sprint], [true, "todo", 1]);
  assert.match(bug.detail, /TH1/); assert.match(bug.detail, /the suite says bad/);
  suiteDue(c, c.stories.find((s) => s.id === "H2")); await suiteLook(c, () => {});
  assert.equal(c.stories.filter((s) => s.bug).length, 1);
});

test("it fails and then passes on the same code: no bug, and it says that some test is unstable", async () => {
  says("bad", "ok"); const c = team(); suiteDue(c, c.stories[0]);
  await suiteLook(c, () => {});
  assert.deepEqual([c.suite[""].ok, c.suite[""].flaky, c.stories.length], [true, true, 2]);
  assert.match(board(c), /inestable/);
});

test("one at a time in the computer; cut by a pause, it is still to be done", async () => {
  says("slow"); const c = team(), other = team(); suiteDue(c, c.stories[0]); suiteDue(other, other.stories[0]);
  const going = suiteLook(c, () => {});
  assert.equal(suiteLook(other, () => {}), null);
  while (!ran()) await new Promise((r) => setTimeout(r, 20));
  stopSuite("web"); await going;
  assert.deepEqual([c.due[""], c.suite, c.testing], [["H1"], undefined, null]);
});

test("from Play to the end: it goes in, then it is tested, and the bug found is fixed before it ends", async () => {
  says("ok", "ok", "ok");
  plan.usage = async () => ({ available: true, fiveHour: { pct: 1, resetsAt: new Date(Date.now() + 3_600_000).toISOString() }, sevenDay: { pct: 1, resetsAt: new Date(Date.now() + 86_400_000).toISOString() } });
  const answer = (r) => ({ act: "said", say: "ok\n```json\n" + JSON.stringify(r) + "\n```" }), ACTS = process.env.FAKE_CLAUDE_ACTS = path.join(HOME, "acts.json");
  let tested = 0;
  const acts = () => fs.writeFileSync(ACTS, JSON.stringify({
    "Define el producto*": answer({ product: "# Web", stories: [{ title: "Portada", criteria: ["se ve"] }] }), "Planifica el sprint*": answer({ goal: "g", stories: ["H1"], tests: "./all.sh" }), "Repasa el backlog*": answer({ stories: [] }),
    "Haz esta historia*": answer({ ok: true, pr: "https://github.com/acme/web/pull/7", summary: "hecho" }),
    "Prueba lo que ha entrado*": tested ? answer({ results: [{ story: "H2", ok: true, summary: "bien" }], bugs: [] }) : answer({ results: [{ story: "H1", ok: false, summary: "falla" }], bugs: [{ title: "No carga" }] }),
  }));
  acts(); process.env.FAKE_GH_PR = JSON.stringify({ state: "OPEN", baseRefName: "main", headRefOid: "s1", mergeable: "MERGEABLE", statusCheckRollup: [{ conclusion: "SUCCESS" }] });
  const real = Date.now; let ahead = 0; Date.now = () => real() + (ahead += 400);
  try {
    assert.equal((await post("/api/crew/play", { project: "web", goal: "Una web", devs: 1, until: "sprints", sprintsMax: 1 })).status, 200);
    for (const end = performance.now() + 60_000; crewView("web").on; await new Promise((r) => setTimeout(r, 30))) {
      if (performance.now() > end) throw new Error("stuck: " + JSON.stringify(crewView("web")));
      await crewSweep(); if (!tested && crewView("web").stories.some((s) => s.bug)) { tested = 1; acts(); }
    }
  } finally { Date.now = real; if (crewView("web")?.on) await pause("web"); }
  const c = crewView("web");
  assert.equal(c.reason, "sprints");
  assert.deepEqual(c.stories.map((s) => [s.title, s.state, !!s.bug, s.untested]), [["No carga", "done", true, false], ["Portada", "done", false, false]]);
  assert.equal(c.suite[""].ok, true); assert.equal(c.sprints[0].total, 2);
  assert.ok(![...chats.values()].some((x) => x.crew?.kind === "qa"), "nobody waited for QA");
});
