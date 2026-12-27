// Scheduled jobs: reading systemd, cron and at, and removing only the person's own.
import { DEV, HOME } from "../testing/home.mjs";
import { get, post } from "../testing/serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { calendarText, cronText, nextCron, parseCrontab, redact } from "../schedules-parse.mjs";
import { onlyHere } from "../phone.mjs";

const L = (k, v) => k.replace("schedules.", "") + (v ? " " + v.t : "");
const at = (...a) => new Date(...a).getTime();

test("cron: when a line runs next", () => {
  const now = at(2026, 11, 27, 10, 15); // a Sunday
  assert.equal(nextCron("*/10 * * * *", now), at(2026, 11, 27, 10, 20));
  assert.equal(nextCron("0 9 * * *", now), at(2026, 11, 28, 9, 0));
  assert.equal(nextCron("30 8 * * mon-fri", now), at(2026, 11, 28, 8, 30));
  assert.equal(nextCron("0 0 * * 7", now), at(2027, 0, 3));
  assert.equal(nextCron("0 0 1 * 2", now), at(2026, 11, 29), "either day");
  assert.equal(nextCron("0 0 29 2 *", now), at(2028, 1, 29));
  assert.equal(nextCron("@monthly", now), at(2027, 0, 1));
  for (const e of ["@reboot", "0 0 31 2 *", "99 * * * *", "x * * * *"]) assert.equal(nextCron(e, now), 0, e);
});

test("cron: the jobs of a file, without its variables and comments", () => {
  const jobs = parseCrontab("MAILTO=me\n# Backup\n0 3 * * * tar c x\n\n# off\n#0 4 * * * no\n\n@daily a=1 b\n");
  assert.deepEqual(jobs.map((j) => [j.line, j.expr, j.cmd, j.desc]), [[2, "0 3 * * *", "tar c x", "Backup"], [7, "@daily", "a=1 b", ""]]);
  assert.equal(parseCrontab("1 * * * * root run it", true)[0].cmd, "run it");
});

test("when it runs, in words, or as written", () => {
  assert.equal(cronText("*/5 * * * *", L), "every 5 min");
  assert.equal(cronText("5 3,15 * * *", L), "every_day_at 03:05, 15:05");
  assert.equal(cronText("0 0 1 */2 *", L), "0 0 1 */2 *");
  assert.equal(calendarText(["{ OnCalendar=*-*-* 03,09:00:00 ; next_elapse=x }"], ["{ OnStartupUSec=10min ; next_elapse=x }"], L).when, "every_day_at 03:00, 09:00");
  assert.equal(calendarText([], ["{ OnUnitActiveUSec=1h ; next_elapse=x }", "{ OnBootUSec=10min ; next_elapse=x }"], L).when, "every 1h");
});

test("no secret reaches the page or Claude", () => {
  for (const s of ["API_KEY=hunter22 run", "run --token hunter22", "Environment=A=hunter22", "curl https://me:hunter22@x.com", "-H 'Authorization: Bearer hunter22'", '{"password": "hunter22"}', "ghp_hunter22hunter22"])
    assert.doesNotMatch(redact(s), /hunter22/, s);
  assert.equal(redact("node --env-file=.env scripts/retry.ts"), "node --env-file=.env scripts/retry.ts");
});

// Stand-ins that keep what they are told in HOME: the real ones would touch the person's own.
delete process.env.XDG_CONFIG_HOME;
const units = path.join(HOME, ".config/systemd/user"), tab = path.join(HOME, "crontab"), log = path.join(HOME, "systemctl.log");
const fake = (name, js) => { const f = path.join(HOME, "bin", name); fs.writeFileSync(f, `#!${process.execPath}\nconst fs = require("node:fs"), a = process.argv.slice(2);\n${js}`); fs.chmodSync(f, 0o755); };
const timers = { user: ["mine", "shared", "vendor"], system: ["root"] };
fake("systemctl", `fs.appendFileSync(${JSON.stringify(log)}, a.join(" ") + "\\n");
const user = a[0] === "--user"; if (user) a.shift();
const units = ${JSON.stringify(units)}, names = ${JSON.stringify(timers)}[user ? "user" : "system"].filter((n) => !["mine", "shared"].includes(n) || fs.existsSync(units + "/" + n + ".timer"));
if (a[0] === "list-timers") console.log(JSON.stringify(names.map((n) => ({ next: 1798366448282952, last: null, unit: n + ".timer", activates: n + ".service" }))));
if (a[0] === "show") console.log(a.slice(a.indexOf("--") + 1).map((u) => { const [n, k] = u.split("."), dir = ["mine", "shared"].includes(n) ? units : "/usr/lib/systemd/user";
  return ["Id=" + u, "Description=" + n, "FragmentPath=" + dir + "/" + u, ...(k === "timer" ? ["TimersMonotonic={ OnUnitActiveUSec=1h ; next_elapse=x }"]
    : ["ExecStart={ path=/bin/x ; argv[]=/bin/x run.sh ; ignore_errors=no ; status=0 }", "WorkingDirectory=${DEV}/web", "Result=exit-code", "TriggeredBy=" + u.replace("service", "timer"), ...(n === "shared" ? ["WantedBy=default.target"] : [])])].join("\\n"); }).join("\\n\\n"));`);
fake("crontab", `const f = ${JSON.stringify(tab)}; if (a[0] === "-l") { if (!fs.existsSync(f)) process.exit(1); process.stdout.write(fs.readFileSync(f)); } else fs.writeFileSync(f, fs.readFileSync(0));`);
fake("atq", "");
const list = async () => (await get("/api/schedules")).json().schedules;
const remove = (id) => post("/api/schedules/remove", { id });

test("a timer: where it comes from, and removing it takes its service only when nothing else uses it", async () => {
  fs.mkdirSync(units, { recursive: true }); fs.mkdirSync(path.join(DEV, "web"));
  for (const n of ["mine", "shared"]) for (const k of ["timer", "service"]) fs.writeFileSync(path.join(units, `${n}.${k}`), n + k);
  const rows = await list(), mine = rows.find((r) => r.name === "mine");
  assert.deepEqual([mine.own, mine.project, mine.failed, mine.cmd, mine._], [true, "web", true, "/bin/x run.sh", undefined]);
  assert.deepEqual(rows.filter((r) => r.source === "systemd" && !r.own).map((r) => r.id).sort(), ["system:root.timer", "user:vendor.timer"]);

  for (const id of ["user:vendor.timer", "system:root.timer", "user:other.timer", "", undefined]) assert.equal((await remove(id)).status, 409, id);
  assert.doesNotMatch(fs.readFileSync(log, "utf8"), /disable|stop/);

  const r = await remove("user:mine.timer");
  assert.equal(r.status, 200, r.text);
  assert.match(fs.readFileSync(log, "utf8"), /^--user disable --now -- mine\.timer$/m);
  assert.equal((await remove("user:shared.timer")).status, 200);
  assert.deepEqual(fs.readdirSync(units), ["shared.service"]);
  assert.equal(fs.readFileSync(path.join(r.json().copy.replace("~", HOME), "mine.service"), "utf8"), "mineservice", "a copy is kept");
});

test("cron: takes out one line and leaves the rest as it was", async () => {
  fs.writeFileSync(tab, "A=1\n# one\n0 1 * * * one\n\n# both\n0 2 * * * two\n0 2 * * * two\n0 3 * * * three\n");
  const cron = async () => (await list()).filter((r) => r.id.startsWith("cron:"));
  const id = async (n) => (await cron()).find((r) => r.name === n).id;
  assert.equal((await cron()).length, 4);
  assert.equal((await remove(await id("one"))).status, 200);
  assert.equal(fs.readFileSync(tab, "utf8"), "A=1\n\n# both\n0 2 * * * two\n0 2 * * * two\n0 3 * * * three\n");
  assert.equal((await remove(await id("two"))).status, 200);
  assert.equal(fs.readFileSync(tab, "utf8"), "A=1\n\n# both\n0 2 * * * two\n0 3 * * * three\n", "one of the two, and the comment they share stays");
});

test("a phone can look but not remove", () => {
  assert.ok(onlyHere("POST", ["api", "schedules", "remove"]));
  assert.ok(!onlyHere("GET", ["api", "schedules"]));
});
