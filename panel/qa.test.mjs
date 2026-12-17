// node --test: "Probar (QA)" against a fake Jira (fetch) and a fake `gh`.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createQa, criteriaIn, QA_ID_RE } from "./qa.mjs";
import { translate } from "./i18n/index.mjs";

const SITE = "acme.atlassian.net";
const t = (text) => ({ type: "text", text });
const p = (...c) => ({ type: "paragraph", content: c });
const h = (text) => ({ type: "heading", attrs: { level: 2 }, content: [t(text)] });
const doc = (...c) => ({ type: "doc", version: 1, content: c });

function fakeJira({ devStatus = true, acField = true } = {}) {
  const calls = [];
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push({ method: opts.method || "GET", path: u.pathname + u.search });
    if (u.pathname === "/rest/api/3/issue/UM-7") {
      return json({
        id: "10007", key: "UM-7",
        names: { summary: "Summary", customfield_100: acField ? "Acceptance Criteria" : "Other" },
        fields: {
          summary: "Pausar | reanudar", status: { name: "Ready for QA", statusCategory: { key: "indeterminate" } }, issuetype: { name: "Historia" },
          priority: { name: "Alta" }, assignee: { displayName: "Ana" }, reporter: { displayName: "Bea" }, labels: ["player"],
          parent: { key: "UM-1", fields: { summary: "Reproductor" } },
          description: doc(p(t("El botón pausa el vídeo.")), h("Criterios de aceptación"), { type: "bulletList", content: [{ type: "listItem", content: [p(t("Pausa al pulsar"))] }] }, h("Notas"), p(t("Nada más."))),
          customfield_100: acField ? doc(p(t("Dado un vídeo, al pulsar pausa se detiene."))) : null,
          issuelinks: [{ type: { outward: "blocks", inward: "is blocked by" }, outwardIssue: { key: "UM-8", fields: { summary: "Otra", status: { name: "To Do" } } } }],
          subtasks: [], attachment: [{ filename: "bug.png", size: 10, mimeType: "image/png" }],
        },
      });
    }
    if (u.pathname === "/rest/api/3/issue/UM-7/comment") {
      const at = Number(u.searchParams.get("startAt"));
      const all = [1, 2, 3].map((n) => ({ author: { displayName: `P${n}` }, created: `2026-12-0${n}T10:00:00.000+0000`, body: doc(p(t(`Comentario ${n}`))) }));
      return json({ total: 3, startAt: at, comments: all.slice(at, at + 2) }); // two per page: paging must go on
    }
    if (u.pathname === "/rest/dev-status/latest/issue/summary") {
      return json({ summary: { pullrequest: { overall: { count: devStatus ? 1 : 0 }, byInstanceType: devStatus ? { "oAuth-com.github.integration.production": { count: 1, name: "GitHub" } } : {} } } });
    }
    if (u.pathname === "/rest/dev-status/latest/issue/detail") {
      if (!devStatus || u.searchParams.get("applicationType") !== "oAuth-com.github.integration.production") return json({ detail: [] });
      return json({ detail: [{ pullRequests: [
        { id: "#12", name: "UM-7: pausa", status: "MERGED", url: "https://github.com/acme/um-web/pull/12", source: { branch: "UM-7-pausa" }, destination: { branch: "main" }, repositoryName: "acme/um-web", lastUpdate: "2026-12-10T00:00:00Z", author: { name: "Ana" } },
        { id: "#13", name: "UM-7: arreglo", status: "OPEN", url: "https://github.com/acme/um-web/pull/13", source: { branch: "UM-7-fix" }, destination: { branch: "main" }, repositoryName: "acme/um-web", lastUpdate: "2026-12-11T00:00:00Z" },
      ] }] });
    }
    return json({ errorMessages: ["not found"] }, 404);
  };
  // Same contract as the server's jira(cfg, "GET", path): JSON or an Error.
  const jira = async (apiPath) => {
    const r = await fetchImpl(`https://${SITE}${apiPath}`);
    const j = await r.json();
    if (!r.ok) throw new Error(`Jira ${r.status}: ${(j.errorMessages || []).join(" ")}`);
    return j;
  };
  return { jira, calls };
}

function fakeGh() {
  const calls = [];
  const gh = async (args) => {
    calls.push(args);
    if (args[0] === "pr" && args[1] === "view") {
      const n = Number(args[2].split("/").pop());
      return JSON.stringify({ number: n, title: n === 12 ? "UM-7: pausa" : "UM-7: arreglo", state: n === 12 ? "MERGED" : "OPEN", url: args[2], headRefName: n === 12 ? "UM-7-pausa" : "UM-7-fix",
        baseRefName: "main", isDraft: false, mergedAt: n === 12 ? "2026-12-10T00:00:00Z" : null, additions: 10, deletions: 2, changedFiles: 2,
        files: [{ path: "src/player.ts", additions: 8, deletions: 2 }, { path: "e2e/player.spec.ts", additions: 2, deletions: 0 }], body: "Cambia el reproductor." });
    }
    if (args[0] === "pr" && args[1] === "list") {
      return JSON.stringify([
        { number: 40, title: "Pausa (UM-7)", state: "OPEN", url: "https://github.com/acme/um-api/pull/40", headRefName: "feat/pausa", baseRefName: "main", author: { login: "ana" }, updatedAt: "2026-12-12T00:00:00Z", body: "" },
        { number: 41, title: "Otra cosa", state: "MERGED", url: "https://github.com/acme/um-api/pull/41", headRefName: "x", baseRefName: "main", author: { login: "bo" }, updatedAt: "2026-12-12T00:00:00Z", body: "UM-70" },
      ]);
    }
    throw new Error("unexpected gh " + args.join(" "));
  };
  return { gh, calls };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "qa-test-"));

test("gathers the issue, comments and PRs from Jira's development panel into files", async () => {
  const dir = tmp();
  const j = fakeJira(), g = fakeGh();
  const qa = createQa({ dir, site: SITE, jira: j.jira, gh: g.gh });
  const r = await qa.gather("UM-7", { repos: ["acme/um-web"] });

  assert.match(r.id, QA_ID_RE);
  assert.equal(r.folder, path.join(dir, r.id));
  assert.deepEqual(r.files.sort(), ["INDEX.md", "comments.md", "issue.md", "prs.md"]);
  assert.ok(fs.statSync(path.join(r.folder, "evidence")).isDirectory());
  assert.equal(qa.folderOf(r.id), r.folder);
  assert.equal(qa.folderOf("../etc"), null);
  assert.equal(qa.folderOf("UM-7-00000000"), null);

  const issue = fs.readFileSync(path.join(r.folder, "issue.md"), "utf8");
  assert.match(issue, /^# UM-7 — Pausar \| reanudar/);
  assert.match(issue, /\| Estado \| Ready for QA \|/);
  assert.match(issue, /Campo «Acceptance Criteria»/);
  assert.match(issue, /al pulsar pausa se detiene/);
  assert.match(issue, /blocks: UM-8 — Otra/);
  assert.match(issue, /bug\.png/);

  const comments = fs.readFileSync(path.join(r.folder, "comments.md"), "utf8");
  assert.match(comments, /3 comentario\(s\)/);
  assert.ok(comments.indexOf("Comentario 1") < comments.indexOf("Comentario 3"));

  const prs = fs.readFileSync(path.join(r.folder, "prs.md"), "utf8");
  assert.match(prs, /panel de desarrollo de Jira/);
  assert.match(prs, /\[acme\/um-web#13\]\(https:\/\/github.com\/acme\/um-web\/pull\/13\) \| OPEN \| `UM-7-fix` → `main`/);
  assert.match(prs, /\[acme\/um-web#12\].*MERGED/);
  assert.ok(prs.indexOf("#13]") < prs.indexOf("#12]"), "open PRs first");
  assert.match(prs, /- e2e\/player\.spec\.ts/);
  assert.match(prs, /fusionado 2026-12-10/);
  assert.deepEqual(r.prs.map((x) => [x.number, x.state, x.branch]), [[13, "OPEN", "UM-7-fix"], [12, "MERGED", "UM-7-pausa"]]);

  const index = fs.readFileSync(path.join(r.folder, "INDEX.md"), "utf8");
  for (const f of ["issue.md", "comments.md", "prs.md", "evidence/"]) assert.ok(index.includes(f), f);
  assert.match(index, /Claude in Chrome/);
  assert.match(index, /Playwright/);
  assert.match(index, /Pregunta a la persona antes de ejecutar nada que escriba en entornos compartidos/);

  // Only reads: every Jira call is a GET; gh only lists and views.
  assert.ok(j.calls.every((c) => c.method === "GET"));
  assert.ok(g.calls.every((a) => a[0] === "pr" && ["view", "list"].includes(a[1])));
  // Jira had them: no GitHub search.
  assert.ok(!g.calls.some((a) => a[1] === "list"));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("read gives the issue, comments and PRs as one text, writing nothing", async () => {
  const dir = tmp();
  const qa = createQa({ dir, site: SITE, jira: fakeJira().jira, gh: fakeGh().gh });
  const r = await qa.read("UM-7");
  assert.match(r.md, /^# UM-7 — Pausar \| reanudar/);
  assert.ok(r.md.indexOf("Comentario 1") < r.md.indexOf("Comentario 3"));
  assert.match(r.md, /\[acme\/um-web#13\]/);
  assert.deepEqual(r.prs.map((x) => x.number), [13, 12]);
  assert.deepEqual(fs.readdirSync(dir), []);
  await assert.rejects(qa.read("um-7"), /no válida/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the first message is short and only points at the files", async () => {
  const dir = tmp();
  const qa = createQa({ dir, site: SITE, jira: fakeJira().jira, gh: fakeGh().gh });
  const r = await qa.gather("UM-7");
  const expected = `Prueba UM-7 como QA: "Pausar | reanudar". El material está en ${r.folder}: empieza por INDEX.md (incidencia, criterios, comentarios y PRs). ` +
    "1) Lista los casos de prueba manuales. 2) Pruébalos en el navegador con Claude in Chrome si la app arranca en local. " +
    "3) Lanza los e2e de Playwright relacionados, si los hay. 4) Acaba con un informe: pasa / falla / no se puede probar, con las rutas de las evidencias. " +
    "Pregúntame antes de ejecutar nada que escriba en entornos compartidos.";
  assert.equal(r.text, expected);
  assert.ok(r.text.length - r.folder.length < 600, `message too long: ${r.text.length}`);
  assert.ok(!r.text.includes("Comentario 1") && !r.text.includes("al pulsar pausa"), "no issue content inline");
  // The server passes its L: the same message in the language of the page.
  const english = createQa({ dir, site: SITE, jira: fakeJira().jira, gh: fakeGh().gh, L: (key, vars) => translate("en", key, vars) });
  assert.match((await english.gather("UM-7")).text, /^QA-test UM-7/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("falls back to gh search when Jira has no PRs, and keeps only PRs that name the key", async () => {
  const dir = tmp();
  const g = fakeGh();
  const qa = createQa({ dir, site: SITE, jira: fakeJira({ devStatus: false, acField: false }).jira, gh: g.gh });
  const r = await qa.gather("UM-7", { repos: ["acme/um-api", "bad repo; rm -rf"] });
  const list = g.calls.filter((a) => a[1] === "list");
  assert.equal(list.length, 1, "invalid repo names are skipped");
  assert.deepEqual(list[0].slice(0, 10), ["pr", "list", "--repo", "acme/um-api", "--state", "all", "--limit", "20", "--search", '"UM-7"']);
  assert.deepEqual(r.prs.map((x) => x.number), [40]); // #41 says UM-70, not UM-7
  const prs = fs.readFileSync(path.join(r.folder, "prs.md"), "utf8");
  assert.match(prs, /`gh pr list --search "UM-7"`/);
  // No acceptance criteria field: the description's section is used.
  const issue = fs.readFileSync(path.join(r.folder, "issue.md"), "utf8");
  assert.match(issue, /Sacados de la descripción/);
  assert.match(issue, /## Criterios de aceptación\n\n_\(Sacados de la descripción.\)_\n\n- Pausa al pulsar\n/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("no PRs anywhere and an invalid key", async () => {
  const dir = tmp();
  const qa = createQa({ dir, site: SITE, jira: fakeJira({ devStatus: false }).jira, gh: async () => "[]" });
  const r = await qa.gather("UM-7", { repos: [] });
  assert.equal(r.prs.length, 0);
  assert.match(fs.readFileSync(path.join(r.folder, "prs.md"), "utf8"), /No he encontrado PRs enlazados/);
  await assert.rejects(qa.gather("um-7"), /no válida/);
  await assert.rejects(qa.gather("UM-7/../x"), /no válida/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("acceptance criteria are found under a heading, a bold label or an inline \"Hecho cuando\"", () => {
  assert.equal(criteriaIn("Intro\n\n## Criterios de aceptación\n\n- A\n- B\n\n## Notas\n\nx"), "- A\n- B");
  assert.equal(criteriaIn("Intro\n\n**Acceptance criteria**\n\n- A\n\n# Other\n\nx"), "- A");
  assert.equal(criteriaIn("Intro\n\n**Hecho cuando**: acaba en menos de 15 min.\n\nOtra cosa."), "acaba en menos de 15 min.");
  assert.equal(criteriaIn("Done when: it works\nand is fast\n\nMore"), "it works\nand is fast");
  assert.equal(criteriaIn("Nada que ver.\n\nSin criterios."), "");
});

test("e2e tasks: same files, their own steps, a short message with the Playwright config and the testing skills", async () => {
  const dir = tmp();
  const qa = createQa({ dir, site: SITE, jira: fakeJira().jira, gh: fakeGh().gh });
  const pw = [{ repo: "web", config: "e2e/playwright.config.ts" }, { repo: "x", config: "../../etc/passwd" }];
  for (const mode of ["e2e-write", "e2e-run"]) {
    const r = await qa.gather("UM-7", { mode, playwright: pw, skills: ["webapp-testing", "bad skill; rm"] });
    assert.equal(r.mode, mode);
    assert.equal(qa.modeOf(r.id), mode);
    const index = fs.readFileSync(path.join(r.folder, "INDEX.md"), "utf8");
    assert.match(index, /## Playwright/);
    assert.match(index, /- web: `e2e\/playwright\.config\.ts`/);
    assert.ok(!index.includes("passwd"), "paths that leave the repo are dropped");
    assert.match(index, /\/webapp-testing/);
    assert.match(index, mode === "e2e-write" ? /Escribe un spec para este ticket/ : /Lanza primero los specs/);
    assert.match(r.text, mode === "e2e-write" ? /^Escribe el test e2e de Playwright de UM-7/ : /^Ejecuta los e2e de Playwright para UM-7/);
    assert.ok(r.text.includes(r.folder) && r.text.endsWith("Skills de pruebas que puedes usar: /webapp-testing."));
    assert.ok(!r.text.includes("bad skill"));
    assert.ok(r.text.length - r.folder.length < 600, `message too long: ${r.text.length}`);
    assert.ok(!r.text.includes("al pulsar pausa"), "no issue content inline");
  }
  // "Probar (QA)" stays as it was, plus the skills when there are some.
  const q = await qa.gather("UM-7", { skills: ["webapp-testing"] });
  assert.equal(qa.modeOf(q.id), "qa");
  assert.match(q.text, /^Prueba UM-7 como QA/);
  assert.match(q.text, /Skills de pruebas que puedes usar: \/webapp-testing\.$/);
  await assert.rejects(qa.gather("UM-7", { mode: "rm -rf" }), /no válido/);
  assert.equal(qa.modeOf("../x"), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("with the team's way of testing: its words in INDEX.md, and the message says it comes first", async () => {
  const team = { title: "Cómo probamos", body: "- probar A\n- OK → Ready for Deployment", steps: ["probar A"], ok: "Ready for Deployment", fail: "" };
  const qa = createQa({ dir: tmp(), site: SITE, jira: fakeJira().jira, gh: fakeGh().gh });
  const r = await qa.gather("UM-7", { repos: ["acme/um-web"], team }), index = fs.readFileSync(path.join(r.folder, "INDEX.md"), "utf8");
  assert.match(index, /## Cómo prueba el equipo: Cómo probamos/); assert.match(index, /OK → Ready for Deployment/); assert.match(index, /No muevas el ticket/);
  assert.match(r.text, /cómo prueba el equipo/);
  const plain = await qa.gather("UM-7", { repos: ["acme/um-web"] });
  assert.doesNotMatch(plain.text + fs.readFileSync(path.join(plain.folder, "INDEX.md"), "utf8"), /prueba el equipo/);
});
