// node --test: the shared project context against fake Confluence and Jira APIs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { adfToMarkdown, parseDoc, parseMarkdown, markdownTitle, githubFile, classify, createContext } from "./context.mjs";

const SITE = "acme.atlassian.net";
const t = (text, marks) => ({ type: "text", text, ...(marks && { marks }) });
const p = (...c) => ({ type: "paragraph", content: c });
const h = (text) => ({ type: "heading", attrs: { level: 2 }, content: [t(text)] });
const li = (...c) => ({ type: "listItem", content: [p(...c)] });
const link = (href) => t(href, [{ type: "link", attrs: { href } }]);

const mainDoc = (extra = []) => ({
  type: "doc", content: [
    p(t("Proyecto "), t("Unified Media", [{ type: "strong" }])),
    h("Repos"),
    { type: "bulletList", content: [li(t("acme/um-api")), li(link("https://github.com/acme/um-web"))] },
    h("Enlaces"),
    { type: "bulletList", content: [
      li(link(`https://${SITE}/wiki/spaces/UM/pages/200/Specs`)),
      li({ type: "inlineCard", attrs: { url: `https://${SITE}/browse/UM-12` } }),
      li(link("https://www.figma.com/design/ABCDEFGHIJ1234/Unified?node-id=1-2")),
      li(link("https://example.com/otra")),
      ...extra,
    ] },
    h("Contexto"),
    p(t("Solo funciona con el flag X.")),
  ],
});

function fakeApis() {
  const s = { pages: { 100: { title: "Unified Media", version: 1, adf: mainDoc() }, 200: { title: "Specs", version: 3, adf: { type: "doc", content: [p(t("Spec v3"))] } } }, calls: [] };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  s.fetch = async (url, opts) => {
    const u = new URL(url);
    s.calls.push(u.pathname + u.search);
    if (u.hostname === SITE && u.pathname === "/wiki/x/kwEB") return new Response(null, { status: 302, headers: { location: `https://${SITE}/wiki/pages/tinyurl.action?urlIdentifier=kwEB` } });
    if (u.hostname === SITE && u.pathname === "/wiki/pages/tinyurl.action") return new Response(null, { status: 302, headers: { location: "/wiki/spaces/UM/pages/200/Specs" } });
    if (u.hostname === SITE && u.pathname === "/wiki/api/v2/pages") {
      return json({ results: u.searchParams.getAll("id").filter((i) => s.pages[i]).map((i) => ({ id: i, title: s.pages[i].title, version: { number: s.pages[i].version } })) });
    }
    const dir = /^\/wiki\/api\/v2\/folders\/(\d+)(\/descendants)?$/.exec(u.pathname);
    if (u.hostname === SITE && dir) {
      const f = s.folders?.[dir[1]];
      if (!f) return json({}, 404);
      if (!dir[2]) return json({ id: dir[1], title: f.title });
      const at = Number(u.searchParams.get("cursor") || 0);
      return json({ results: f.items.slice(at, at + 2), _links: at + 2 < f.items.length ? { next: `${u.pathname}?limit=250&depth=10&cursor=${at + 2}` } : {} });
    }
    const pg = /^\/wiki\/api\/v2\/pages\/(\d+)$/.exec(u.pathname)?.[1];
    if (u.hostname === SITE && pg) {
      const x = s.pages[pg];
      if (!x) return json({}, 404);
      return json({ id: pg, title: x.title, version: { number: x.version, createdAt: "2026-12-01T00:00:00Z" }, body: { atlas_doc_format: { value: JSON.stringify(x.adf) } }, _links: { webui: `/spaces/UM/pages/${pg}` } });
    }
    if (u.hostname === SITE && u.pathname === "/rest/api/3/search/jql") {
      const body = JSON.parse(opts.body);
      if (/NOPE-1/.test(body.jql) && /,/.test(body.jql.split(" OR ")[0])) return json({ errorMessages: ["does not exist"] }, 400);
      if (/NOPE-1/.test(body.jql)) return json({ errorMessages: ["does not exist"] }, 400);
      return json({ isLast: true, issues: [
        { key: "UM-12", fields: { summary: "Player", status: { name: "En curso" }, issuetype: { name: "Épica" }, updated: "a", description: { type: "doc", content: [p(t("Épica del reproductor"))] } } },
        { key: "UM-13", fields: { summary: "Play | pause", status: { name: "Hecho" }, assignee: { displayName: "Ana" }, parent: { key: "UM-12" }, updated: "b" } },
      ] });
    }
    throw new Error("unexpected " + url);
  };
  return s;
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-"));
  const apis = fakeApis();
  const ctx = createContext({ dir, atlassian: () => ({ site: SITE, email: "a@b.c", token: "tok" }), fetchImpl: apis.fetch });
  return { dir, apis, ctx, url: `https://${SITE}/wiki/spaces/UM/pages/100/Unified+Media` };
}

test("ADF becomes readable Markdown", () => {
  const md = adfToMarkdown({ type: "doc", content: [
    h("Título"), p(t("hola "), t("negrita", [{ type: "strong" }]), t(" y "), t("código", [{ type: "code" }])),
    { type: "orderedList", content: [li(t("uno")), li(t("dos"))] },
    { type: "taskList", content: [{ type: "taskItem", attrs: { state: "DONE" }, content: [t("hecho")] }] },
    { type: "table", content: [{ type: "tableRow", content: [{ type: "tableHeader", content: [p(t("a|b"))] }, { type: "tableHeader", content: [p(t("c"))] }] }, { type: "tableRow", content: [{ type: "tableCell", content: [p(t("1"))] }, { type: "tableCell", content: [p(t("C:\\\\"))] }] }] },
    { type: "codeBlock", attrs: { language: "js" }, content: [t("x()")] },
    { type: "heading", attrs: { level: 2 }, content: [{ type: "emoji", attrs: { shortName: ":bar_chart:", text: "\\uD83D\\uDCCA" } }, t(" Métricas")] },
  ] });
  assert.match(md, /^## Título/);
  assert.match(md, /hola \*\*negrita\*\* y `código`/);
  assert.match(md, /1\. uno\n2\. dos/);
  assert.match(md, /- \[x\] hecho/);
  assert.match(md, /\| a\\\|b \| c \|\n\| --- \| --- \|\n\| 1 \| C:\\\\\\\\ \|/);
  assert.match(md, /```js\nx\(\)\n```/);
  assert.match(md, /## 📊 Métricas/);
});

test("a Jira panel keeps its colour as a GitHub alert", () => {
  const panel = (panelType) => ({ type: "panel", attrs: { panelType }, content: [p(t("ojo"))] });
  assert.equal(adfToMarkdown({ type: "doc", content: [panel("warning")] }), "> [!WARNING]\n> ojo");
  assert.equal(adfToMarkdown({ type: "doc", content: [panel("custom")] }), "> [!NOTE]\n> ojo");
});

test("the document gives its repos and links", () => {
  const d = parseDoc(mainDoc());
  assert.deepEqual(d.repos, ["acme/um-api", "acme/um-web"]);
  assert.equal(d.links.length, 4);
  // No "Enlaces" heading: every link in the document counts.
  assert.deepEqual(parseDoc({ type: "doc", content: [p(link("https://example.com/a"))] }).links, ["https://example.com/a"]);
});

test("links are recognised only on the person's own Atlassian site", () => {
  assert.deepEqual(classify(`https://${SITE}/wiki/spaces/UM/pages/123/T`, SITE), { kind: "confluence", id: "123" });
  assert.deepEqual(classify(`https://${SITE}/wiki/pages/viewpage.action?pageId=55`, SITE), { kind: "confluence", id: "55" });
  assert.deepEqual(classify(`https://${SITE}/wiki/x/AbC`, SITE), { kind: "confluence", tiny: "AbC" });
  assert.deepEqual(classify(`https://${SITE}/wiki/spaces/~7120/overview?homepageId=229469`, SITE), { kind: "confluence", id: "229469" });
  assert.deepEqual(classify(`https://${SITE}/browse/UM-1`, SITE), { kind: "jira", key: "UM-1" });
  assert.deepEqual(classify("https://evil.example/wiki/spaces/UM/pages/123/T", SITE), { kind: "link" });
  assert.deepEqual(classify("https://www.figma.com/file/ABCDEFGHIJ1234/x", SITE), { kind: "link" });
  assert.equal(classify("javascript:alert(1)", SITE), null);
});

test("sync downloads everything, then only what changed", async () => {
  const { dir, apis, ctx, url } = setup();
  await ctx.sync("um", url);
  const base = ctx.folder("um");
  assert.ok(base.startsWith(dir));
  assert.match(fs.readFileSync(path.join(base, "proyecto.md"), "utf8"), /Solo funciona con el flag X/);
  assert.match(fs.readFileSync(path.join(base, "confluence/200.md"), "utf8"), /Spec v3/);
  const epic = fs.readFileSync(path.join(base, "jira/UM-12.md"), "utf8");
  assert.match(epic, /Épica del reproductor/);
  assert.match(epic, /\| UM-13 \| Play \\\| pause \| Hecho \| Ana \|/);
  assert.ok(!fs.existsSync(path.join(base, "figma")), "Figma is only a link");
  const st = ctx.status("um");
  assert.equal(st.sources, 3);
  assert.deepEqual(st.repos, ["acme/um-api", "acme/um-web"]);

  // Nothing changed: no page bodies are downloaded again.
  apis.calls.length = 0;
  await ctx.sync("um", url);
  assert.equal(apis.calls.filter((c) => /\/pages\/\d+\?/.test(c)).length, 0);

  // A linked page changes: only that one is downloaded.
  apis.pages[200] = { ...apis.pages[200], version: 4, adf: { type: "doc", content: [p(t("Spec v4"))] } };
  apis.calls.length = 0;
  await ctx.sync("um", url);
  assert.deepEqual(apis.calls.filter((c) => /\/pages\/\d+\?/.test(c)), ["/wiki/api/v2/pages/200?body-format=atlas_doc_format"]);
  assert.match(fs.readFileSync(path.join(base, "confluence/200.md"), "utf8"), /Spec v4/);

  // The link goes away from the document: its file goes too.
  apis.pages[100] = { ...apis.pages[100], version: 2, adf: { type: "doc", content: [h("Enlaces"), p(link(`https://${SITE}/browse/UM-12`))] } };
  await ctx.sync("um", url);
  assert.ok(!fs.existsSync(path.join(base, "confluence/200.md")));
  assert.ok(fs.existsSync(path.join(base, "jira/UM-12.md")));

  ctx.clear("um");
  assert.ok(!fs.existsSync(base));
  assert.equal(ctx.status("um").sources, 0);
});

test("short links are followed through Confluence's redirects", async () => {
  const { apis, ctx } = setup();
  apis.pages[300] = { title: "Main", version: 1, adf: { type: "doc", content: [h("Enlaces"), p(link(`https://${SITE}/wiki/x/kwEB`))] } };
  await ctx.sync("um", `https://${SITE}/wiki/spaces/UM/pages/300/Main`);
  assert.match(fs.readFileSync(path.join(ctx.folder("um"), "confluence/200.md"), "utf8"), /Spec v3/);
});

test("a folder brings every page inside it, and follows what is added and removed", async () => {
  const { apis, ctx, url } = setup(), folder = `https://${SITE}/wiki/spaces/UM/folder/500?atlOrigin=x`;
  const page = (id) => ({ id, type: "page", status: "current", title: "t" + id });
  assert.deepEqual(classify(folder, SITE), { kind: "folder", id: "500", space: "UM" });
  apis.folders = { 500: { title: "Specs 2026", items: [{ id: "501", type: "folder", title: "Sub" }, page("400"), page("401"), { id: "502", type: "whiteboard", title: "Pizarra" }, page("200")] } };
  for (const i of [400, 401, 402]) apis.pages[i] = { title: "Página " + i, version: 1, adf: { type: "doc", content: [p(t("texto " + i))] } };
  apis.pages[100].adf = { type: "doc", content: [h("Producto"), p(link(folder)), h("QA"), p(link(`https://${SITE}/wiki/spaces/UM/pages/200/Specs`))] };
  const files = () => Object.fromEntries(ctx.files("um").files.map((f) => [f.file, f.section]));
  await ctx.sync("um", url);
  assert.equal(files()["confluence/400.md"], "Producto › Specs 2026");
  assert.equal(files()["confluence/401.md"], "Producto › Specs 2026");
  assert.equal(files()["confluence/200.md"], "QA", "linked on its own too: it stays in that section");
  assert.deepEqual(ctx.files("um").others.map((o) => [o.title, o.url, o.error]), [["Pizarra", `https://${SITE}/wiki/spaces/UM/whiteboard/502`, ""]]);
  assert.deepEqual(await ctx.previewFolder(folder), { title: "Specs 2026", pages: 3 });

  // The document is the same; the folder has one page more and one less. Only the new one is downloaded.
  apis.folders[500].items = [page("400"), page("402")];
  apis.calls.length = 0;
  await ctx.sync("um", url);
  assert.ok(files()["confluence/402.md"] && !("confluence/401.md" in files()));
  assert.deepEqual(apis.calls.filter((c) => /\/pages\/\d+\?/.test(c)), ["/wiki/api/v2/pages/402?body-format=atlas_doc_format"]);

  // It can't be listed: the error shows and its pages stay, also the next time.
  delete apis.folders[500];
  for (let i = 0; i < 2; i++) {
    await ctx.sync("um", url);
    assert.equal(ctx.status("um").failing.length, 1);
    assert.equal(files()["confluence/402.md"], "Producto › Specs 2026");
  }
});

test("a source that fails keeps its old copy and the rest still sync", async () => {
  const { apis, ctx, url } = setup();
  apis.pages[100].adf = mainDoc([li(link(`https://${SITE}/browse/NOPE-1`)), li(link(`https://${SITE}/wiki/spaces/UM/pages/999/Gone`))]);
  await ctx.sync("um", url);
  const st = ctx.status("um");
  assert.deepEqual(st.failing.map((f) => f.title).sort(), [`https://${SITE}/browse/NOPE-1`, `https://${SITE}/wiki/spaces/UM/pages/999/Gone`]);
  assert.ok(fs.existsSync(path.join(ctx.folder("um"), "jira/UM-12.md")));
});

test("the briefing is a short map, never the content; INDEX.md has the outline", async () => {
  const { ctx, url, apis } = setup();
  assert.equal(ctx.briefing("um"), "");
  // A long document must not make the instructions longer.
  apis.pages[100].adf = { ...mainDoc(), content: [...mainDoc().content, h("Detalles"), p(t("x".repeat(50_000)))] };
  await ctx.sync("um", url);
  const b = ctx.briefing("um");
  assert.match(b, /# Contexto compartido del proyecto/);
  assert.match(b, /Repos del proyecto: acme\/um-api, acme\/um-web/);
  assert.match(b, /- jira\/UM-12\.md — UM-12 · Player \(Jira\)/);
  assert.match(b, /INDEX\.md/);
  assert.doesNotMatch(b, /Solo funciona con el flag X/);
  assert.ok(b.length < 2500, `briefing has ${b.length} characters`);
  const index = fs.readFileSync(path.join(ctx.folder("um"), "INDEX.md"), "utf8");
  assert.match(index, /- proyecto\.md — Unified Media \(documento del proyecto, \d+ k\)\n  - Repos\n  - Enlaces\n  - Contexto\n  - Detalles/);
  assert.match(index, /- jira\/UM-12\.md — UM-12 · Player \(Jira, 1 tickets, 1 k\)\n  - Descripción\n  - Tickets \(1\)/);
  assert.match(index, /https:\/\/example\.com\/otra/);
});

test("the local copy can be listed and read, only through the files the index lists", async () => {
  const { ctx, url } = setup();
  assert.equal(ctx.files("um"), null);
  await ctx.sync("um", url);
  const d = ctx.files("um");
  assert.equal(d.title, "Unified Media");
  assert.deepEqual(d.files.slice(0, 2).map((f) => f.file), ["INDEX.md", "proyecto.md"]);
  assert.ok(d.files.some((f) => f.file === "jira/UM-12.md" && f.kind === "jira" && f.children === 1 && f.size > 0));
  assert.ok(d.others.some((o) => o.url === "https://example.com/otra"));
  assert.match(ctx.read("um", "jira/UM-12.md"), /UM-12/);
  for (const bad of ["../index.json", "index.json", "/etc/passwd", "jira/../../x", ""]) assert.throws(() => ctx.read("um", bad), /no está en el contexto/);
});

test("without an Atlassian account, or with a link to another site, nothing is fetched", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-"));
  const ctx = createContext({ dir, atlassian: () => null, fetchImpl: () => assert.fail("no fetch") });
  await assert.rejects(ctx.sync("um", `https://${SITE}/wiki/spaces/UM/pages/100/x`), /Conecta Jira/);
  const ctx2 = createContext({ dir, atlassian: () => ({ site: SITE, email: "a", token: "b" }), fetchImpl: () => assert.fail("no fetch") });
  await assert.rejects(ctx2.sync("um2", "https://other.atlassian.net/wiki/spaces/UM/pages/100/x"), /no es una página de Confluence/);
});

test("fresh() does not wait forever for a slow source", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-"));
  const ctx = createContext({ dir, atlassian: () => ({ site: SITE, email: "a", token: "b" }), fetchImpl: (u, o) => new Promise((_, rej) => o.signal.addEventListener("abort", () => rej(new Error("abort")))) });
  const r = await ctx.fresh("um", `https://${SITE}/wiki/spaces/UM/pages/100/x`, 50);
  assert.equal(r.ok, false);
});

// ---------- GitHub: a Markdown file as the document, through a fake `gh api` ----------

const GH_DOC = `# Unified Media

Intro con un [enlace suelto](https://example.com/suelto).

## Repos

- acme/um-api
- https://github.com/acme/um-web

## Enlaces

- [Guía](guia.md) y [README](../README.md#instalar)
- <https://github.com/acme/specs/blob/main/api/v1.md>
- [Captura](shot.png) ![logo](logo.png)
- [Sí misma](https://github.com/acme/team-docs/blob/main/docs/unified-media.md)
- https://${SITE}/browse/UM-12
- https://www.figma.com/design/ABCDEFGHIJ1234/Unified

\`\`\`
## No es un título
https://example.com/en-codigo
\`\`\`

## Contexto

Solo funciona con el flag Y.
`;

function fakeGh(files) {
  // files: { "owner/repo@ref:path": text }; the sha is the text's hash, as GitHub's blob sha changes with the content.
  const g = { files, calls: [] };
  const sha = (t) => crypto.createHash("sha1").update(t).digest("hex");
  g.api = async (apiPath) => {
    g.calls.push(apiPath);
    const m = /^repos\/([^/]+)\/([^/]+)\/contents(?:\/([^?]*))?\?ref=(.+)$/.exec(apiPath);
    if (!m) throw new Error("unexpected " + apiPath);
    const [, o, r, enc = "", ref] = m;
    const p = enc.split("/").map(decodeURIComponent).join("/");
    const prefix = `${o}/${r}@${decodeURIComponent(ref)}:`;
    const text = g.files[prefix + p];
    if (text != null) return { type: "file", name: p.split("/").pop(), path: p, sha: sha(text), encoding: "base64", content: Buffer.from(text).toString("base64") };
    const inDir = Object.keys(g.files).filter((k) => k.startsWith(prefix + (p ? p + "/" : ""))).map((k) => k.slice(prefix.length)).filter((k) => !k.slice(p ? p.length + 1 : 0).includes("/"));
    if (!inDir.length) throw new Error("Not Found (HTTP 404)");
    return inDir.map((k) => ({ type: "file", name: k.split("/").pop(), path: k, sha: sha(g.files[prefix + k]) }));
  };
  return g;
}
const GH_URL = "https://github.com/acme/team-docs/blob/main/docs/unified-media.md";
const ghFiles = () => ({
  "acme/team-docs@main:docs/unified-media.md": GH_DOC,
  "acme/team-docs@main:docs/guia.md": "# Guía de estilo\n\n## Colores\n\nAzul.\n",
  "acme/team-docs@main:README.md": "Sin título aquí.\n",
  "acme/specs@main:api/v1.md": "# API v1\n\n## Endpoints\n",
});

test("GitHub URLs: blob (and tree/raw slips) only, validated strictly", () => {
  assert.deepEqual(githubFile(GH_URL), { owner: "acme", repo: "team-docs", ref: "main", path: "docs/unified-media.md" });
  assert.deepEqual(githubFile("https://github.com/acme/team-docs/tree/main/a%20b/gu%C3%ADa.md"), { owner: "acme", repo: "team-docs", ref: "main", path: "a b/guía.md" });
  assert.deepEqual(githubFile("https://raw.githubusercontent.com/acme/team-docs/v1.2/README.md"), { owner: "acme", repo: "team-docs", ref: "v1.2", path: "README.md" });
  for (const bad of [
    "https://github.com/acme/team-docs/blob/main/../secret.md",
    "https://github.com/acme/team-docs/blob/main/docs/a%2F..%2Fb.md",
    "https://github.com/acme/team-docs/blob/main/docs/a..b.md",
    "https://github.com/acme/team-docs/blob/ma..in/x.md",
    "https://github.com/acme/team-docs/blob/-main/x.md",
    "https://github.com/acme/team-docs/blob/main/-x.md",
    "https://github.com/-acme/team-docs/blob/main/x.md",
    "https://github.com/acme/../blob/main/x.md",
    "https://github.com/acme/team-docs/blob/main/a%3Fb.md",
    "https://github.com/acme/team-docs/blob/main",
    "https://github.com/acme/team-docs",
    "http://github.com/acme/team-docs/blob/main/x.md",
    "https://evil.com/acme/team-docs/blob/main/x.md",
  ]) assert.equal(githubFile(bad), null, bad);
  // The URL parser already resolves dot segments: what is left stays inside the repo.
  assert.deepEqual(githubFile("https://github.com/acme/team-docs/blob/main/docs/%2E%2E/x.md"), { owner: "acme", repo: "team-docs", ref: "main", path: "x.md" });
  assert.deepEqual(classify(GH_URL, SITE), { kind: "github", owner: "acme", repo: "team-docs", ref: "main", path: "docs/unified-media.md" });
  assert.deepEqual(classify("https://github.com/acme/team-docs/blob/main/logo.png", SITE), { kind: "link" });
  assert.deepEqual(classify(`https://${SITE}/browse/UM-1`, undefined), { kind: "link" });
});

test("a Markdown document gives its title, repos and links", () => {
  assert.equal(markdownTitle(GH_DOC, "x.md"), "Unified Media");
  assert.equal(markdownTitle("Nada\n```\n# no\n```\n## Dos", "README.md"), "README.md");
  const d = parseMarkdown(GH_DOC, GH_URL);
  assert.deepEqual(d.repos, ["acme/um-api", "acme/um-web"]);
  assert.deepEqual(d.links, [
    "https://github.com/acme/team-docs/blob/main/docs/guia.md",
    "https://github.com/acme/team-docs/blob/main/README.md#instalar",
    "https://github.com/acme/specs/blob/main/api/v1.md",
    "https://github.com/acme/team-docs/blob/main/docs/shot.png",
    GH_URL,
    `https://${SITE}/browse/UM-12`,
    "https://www.figma.com/design/ABCDEFGHIJ1234/Unified",
  ]);
  // No "Enlaces" heading: every link outside code counts.
  assert.deepEqual(parseMarkdown("# T\n\nVer [a](https://example.com/a).\n\n    \n`https://example.com/code`\n", GH_URL).links, ["https://example.com/a"]);
});

test("a GitHub document works without Jira; linked GitHub files are downloaded; only changed shas again", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-"));
  const gh = fakeGh(ghFiles());
  const ctx = createContext({ dir, atlassian: () => null, fetchImpl: () => assert.fail("no fetch without Jira or Figma"), ghApi: gh.api });
  const idx = await ctx.sync("um", GH_URL);
  const base = ctx.folder("um");
  assert.equal(idx.doc.title, "Unified Media");
  assert.equal(idx.doc.kind, "github");
  assert.equal(idx.doc.version.length, 40);
  const doc = fs.readFileSync(path.join(base, "proyecto.md"), "utf8");
  assert.match(doc, /^# Unified Media\n\nFuente: https:\/\/github\.com\/acme\/team-docs\/blob\/main\/docs\/unified-media\.md · versión [0-9a-f]{7}\n/);
  assert.match(doc, /Solo funciona con el flag Y/);
  assert.match(fs.readFileSync(path.join(base, "github/acme__team-docs__docs__guia.md"), "utf8"), /^# Guía de estilo\n\nFuente: .*\n\n## Colores/);
  assert.match(fs.readFileSync(path.join(base, "github/acme__team-docs__README.md"), "utf8"), /^# README\.md\n\nFuente: /);
  assert.match(fs.readFileSync(path.join(base, "github/acme__specs__api__v1.md"), "utf8"), /## Endpoints/);
  // Jira and Confluence links without a Jira account are listed, not downloaded.
  const st = ctx.status("um");
  assert.equal(st.error, "");
  assert.deepEqual(st.failing, []);
  assert.equal(st.sources, 4);
  assert.deepEqual(st.repos, ["acme/um-api", "acme/um-web"]);
  const index = fs.readFileSync(path.join(base, "INDEX.md"), "utf8");
  assert.match(index, /- github\/acme__team-docs__docs__guia\.md — Guía de estilo \(GitHub, 1 k\)\n  - Colores/);
  assert.ok(index.includes(`- https://${SITE}/browse/UM-12`), index);
  assert.ok(!idx.items.some((i) => i.url === GH_URL), "the document does not link itself");
  const b = ctx.briefing("um");
  assert.match(b, /«Unified Media» \(https:\/\/github\.com\/acme\/team-docs\/blob\/main\/docs\/unified-media\.md\)/);
  assert.match(b, /- github\/acme__specs__api__v1\.md — API v1 \(GitHub\)/);
  assert.doesNotMatch(b, /flag Y/);

  // Nothing changed: one folder listing each, no file is downloaded again.
  gh.calls.length = 0;
  await ctx.sync("um", GH_URL);
  assert.deepEqual(gh.calls.sort(), ["repos/acme/specs/contents/api?ref=main", "repos/acme/team-docs/contents/docs?ref=main", "repos/acme/team-docs/contents?ref=main"]);

  // A linked file changes: only that one is downloaded.
  gh.files["acme/team-docs@main:docs/guia.md"] = "# Guía de estilo\n\n## Colores\n\nVerde.\n";
  gh.calls.length = 0;
  await ctx.sync("um", GH_URL);
  assert.deepEqual(gh.calls.filter((c) => /\.md\?/.test(c)), ["repos/acme/team-docs/contents/docs/guia.md?ref=main"]);
  assert.match(fs.readFileSync(path.join(base, "github/acme__team-docs__docs__guia.md"), "utf8"), /Verde/);

  // The document changes and drops a link: it is read again and that file goes away.
  gh.files["acme/team-docs@main:docs/unified-media.md"] = "# Unified Media 2\n\n## Enlaces\n\n- [Guía](guia.md)\n";
  gh.calls.length = 0;
  const idx2 = await ctx.sync("um", GH_URL);
  assert.equal(idx2.doc.title, "Unified Media 2");
  assert.ok(gh.calls.includes("repos/acme/team-docs/contents/docs/unified-media.md?ref=main"));
  assert.ok(!fs.existsSync(path.join(base, "github/acme__specs__api__v1.md")));
  assert.ok(fs.existsSync(path.join(base, "github/acme__team-docs__docs__guia.md")));
});

test("a GitHub document that can't be read, or isn't Markdown, is said right away", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-"));
  const gh = fakeGh(ghFiles());
  const ctx = createContext({ dir, atlassian: () => null, fetchImpl: () => assert.fail("no fetch"), ghApi: gh.api });
  await assert.rejects(ctx.sync("um", "https://github.com/acme/team-docs/blob/main/docs/nope.md"), /No existe o tu cuenta no tiene acceso \(404\)/);
  await assert.rejects(ctx.sync("um", "https://github.com/acme/team-docs/blob/main/docs/app.js"), /no es Markdown/);
  await assert.rejects(ctx.sync("um", "https://example.com/doc"), /ni un fichero Markdown de GitHub/);
  const noGh = createContext({ dir, atlassian: () => null, ghApi: () => Promise.reject(Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" })) });
  await assert.rejects(noGh.sync("um", GH_URL), /Instala GitHub CLI/);
  assert.equal(gh.calls.some((c) => c.includes("..")), false);
});

test("preview reads a GitHub document without Jira and stores nothing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-"));
  const gh = fakeGh(ghFiles());
  const ctx = createContext({ dir, atlassian: () => null, ghApi: gh.api });
  assert.deepEqual(await ctx.preview(GH_URL), { title: "Unified Media", url: GH_URL, repos: ["acme/um-api", "acme/um-web"], links: 7 });
  assert.equal(fs.readdirSync(dir).length, 0);
});

test("a Confluence document downloads the GitHub files it links to", async () => {
  const apis = fakeApis(), url = `https://${SITE}/wiki/spaces/UM/pages/100/Unified+Media`;
  const gh = fakeGh(ghFiles());
  const ctx2 = createContext({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "ctx-")), atlassian: () => ({ site: SITE, email: "a@b.c", token: "tok" }), fetchImpl: apis.fetch, ghApi: gh.api });
  apis.pages[100].adf = mainDoc([li(link("https://github.com/acme/specs/blob/main/api/v1.md"))]);
  await ctx2.sync("um", url);
  assert.match(fs.readFileSync(path.join(ctx2.folder("um"), "github/acme__specs__api__v1.md"), "utf8"), /# API v1/);
  assert.equal(ctx2.status("um").sources, 4);
});

// ---------- The document as a set of links under free sections ----------

const wiki = (id) => `https://${SITE}/wiki/spaces/UM/pages/${id}/x`;
const a = (text, href) => t(text, [{ type: "link", attrs: { href } }]);
const ul = (...items) => ({ type: "bulletList", content: items });
const EXPECTED = {
  [wiki(201)]: { section: "Team", label: "Definition of done" },
  [wiki(202)]: { section: "Release Plans", label: "Rollback runbook" },
  "https://docs.google.com/document/d/abc": { section: "QA", label: "General UAT" },
  [`https://${SITE}/browse/UM-12`]: { section: "Epics", label: "" },
};
const groups = [["Team", a("Definition of done", wiki(201))], ["Release Plans", a("Rollback runbook", wiki(202))], ["QA", a("General UAT", "https://docs.google.com/document/d/abc")], ["Epics", { type: "inlineCard", attrs: { url: `https://${SITE}/browse/UM-12` } }]];
const heading = (level, text) => ({ type: "heading", attrs: { level }, content: [t(text)] });
const repoList = ul(li(t("acme/um-api")), li(a("acme/um-web", "https://github.com/acme/um-web")));

test("sections of a Confluence page: headings at any level, plain or bold titles, nested lists, expands and columns", () => {
  const shapes = {
    "same level as Links": [heading(2, "Repos:"), repoList, heading(2, "Links"), ...groups.flatMap(([n, l]) => [heading(2, n), ul(li(l))])],
    "under Links": [heading(2, "Repos"), repoList, heading(2, "🔗 Links"), ...groups.flatMap(([n, l]) => [heading(3, n), ul(li(l))])],
    "plain lines": [p(t("Repos:")), repoList, p(t("Links")), ...groups.flatMap(([n, l]) => [p(t(n)), ul(li(l))])],
    "bold lines": [p(t("Repos", [{ type: "strong" }])), repoList, ...groups.flatMap(([n, l]) => [p(t(n, [{ type: "strong" }]), t(":", [{ type: "strong" }])), p(l)])],
    "nested lists": [heading(2, "Repos"), repoList, heading(2, "Links"), ul(...groups.map(([n, l]) => ({ type: "listItem", content: [p(t(n)), ul(li(l))] })))],
    "expands in columns": [{ type: "layoutSection", content: [{ type: "layoutColumn", content: [heading(2, "Repos"), repoList, heading(2, "Links")] }, { type: "layoutColumn", content: groups.map(([n, l]) => ({ type: "expand", attrs: { title: n }, content: [ul(li(l))] })) }] }],
  };
  for (const [name, content] of Object.entries(shapes)) {
    const d = parseDoc({ type: "doc", content });
    assert.deepEqual(d.about, EXPECTED, name);
    assert.deepEqual(d.links, Object.keys(EXPECTED), name);
    assert.deepEqual(d.repos, ["acme/um-api", "acme/um-web"], name);
  }
});

test("sections of a Markdown document, in the same shapes", () => {
  const links = { Team: `[Definition of done](${wiki(201)})`, "Release Plans": `[Rollback runbook](${wiki(202)})`, QA: "[General UAT](https://docs.google.com/document/d/abc)", Epics: `https://${SITE}/browse/UM-12` };
  const each = (f) => Object.entries(links).map(([n, l]) => f(n, l)).join("\n");
  const repos = "\n- acme/um-api\n- [acme/um-web](https://github.com/acme/um-web)\n\n";
  const shapes = {
    "same level as Links": `# Doc\n\n## Repos${repos}## Links\n${each((n, l) => `## ${n}\n- ${l}\n`)}`,
    "under Links": `# Doc\n\n## Repos${repos}## Links\n${each((n, l) => `### ${n}\n- ${l}\n`)}`,
    "plain lines": `Repos:${repos}Links\n${each((n, l) => `${n}\n- ${l}\n`)}`,
    "bold lines": `**Repos**${repos}${each((n, l) => `**${n}:**\n\n${l}\n`)}`,
    "nested lists": `## Repos${repos}## Links\n${each((n, l) => `- ${n}\n  - ${l}`)}`,
  };
  for (const [name, md] of Object.entries(shapes)) {
    const d = parseMarkdown(md, GH_URL);
    assert.deepEqual(d.about, EXPECTED, name);
    assert.deepEqual(d.repos, ["acme/um-api", "acme/um-web"], name);
  }
  // Nested sections keep their path, and Contexto stays free text.
  const d = parseMarkdown(`## Links\n## QA\n### Migration\n- [Plan](${wiki(1)})\n## Contexto\nVer [esto](${wiki(2)}).\n`, GH_URL);
  assert.deepEqual(d.about, { [wiki(1)]: { section: "QA › Migration", label: "Plan" } });
});

test("the map and INDEX.md go by section, external links keep their name, and a big document stays a short map", async () => {
  const { ctx, url, apis } = setup();
  const many = Array.from({ length: 120 }, (_, i) => 1000 + i);
  for (const i of many) apis.pages[i] = { title: `Spec ${i}`, version: 1, adf: { type: "doc", content: [p(t("x"))] } };
  apis.pages[201] = { title: "DoD", version: 1, adf: { type: "doc", content: [p(t("x"))] } };
  apis.pages[100].adf = { type: "doc", content: [heading(2, "Links"), heading(2, "Product"), ul(...many.map((i) => li(link(wiki(i))))), heading(2, "Team"), ul(li(a("Definition of done", wiki(201)))), heading(2, "QA"), ul(li(a("General UAT", "https://docs.google.com/document/d/abc")))] };
  await ctx.sync("um", url);
  assert.equal(ctx.status("um").sources, 122);
  assert.equal(ctx.status("um").omitted, 0);
  const index = fs.readFileSync(path.join(ctx.folder("um"), "INDEX.md"), "utf8");
  assert.match(index, /### Product\n\n- confluence\/1000\.md — Spec 1000/);
  assert.match(index, /### Team\n\n- confluence\/201\.md — DoD/);
  assert.match(index, /- General UAT: https:\/\/docs\.google\.com\/document\/d\/abc \(QA\)/);
  const b = ctx.briefing("um");
  assert.match(b, /Product:\n- confluence\/1000\.md/);
  assert.match(b, /- … y 105 más en INDEX\.md\nTeam:\n- confluence\/201\.md — DoD/);
  assert.match(b, /otros enlaces que no se descargan \(1;/);
  assert.ok(b.length < 3000, `briefing has ${b.length} characters`);
  assert.equal(ctx.files("um").files.find((f) => f.file === "confluence/201.md").section, "Team");
  // The Team pages, for the team's skills; what Claude gets that way is left out of the map.
  assert.deepEqual(ctx.teamPages("um").map((p) => [p.file, p.title, p.section, p.version]), [["confluence/201.md", "DoD", "Team", "1"]]);
  assert.doesNotMatch(ctx.briefing("um", ["confluence/201.md"]), /DoD|Team:/);
  assert.deepEqual(ctx.files("um").others, [{ url: "https://docs.google.com/document/d/abc", title: "General UAT", error: "", section: "QA" }]);
});

test("links past the limit are counted, and a copy made by an older panel reads the document again", async () => {
  const { ctx, url, apis } = setup();
  apis.pages[100].adf = { type: "doc", content: [heading(2, "QA"), ul(...Array.from({ length: 205 }, (_, i) => li(link(`https://example.com/${i}`))))] };
  await ctx.sync("um", url);
  assert.equal(ctx.status("um").omitted, 5);
  const file = path.join(ctx.folder("um"), "index.json"), idx = JSON.parse(fs.readFileSync(file, "utf8"));
  delete idx.doc.format; delete idx.doc.about; idx.doc.links = [];
  fs.writeFileSync(file, JSON.stringify(idx));
  assert.equal((await ctx.sync("um", url)).items.length, 200);
});

test("the document's epics: by type, by section, never one that can't be read", async () => {
  const { ctx, url, apis } = setup();
  assert.deepEqual(ctx.epics("um"), []);
  const browse = (k) => li(link(`https://${SITE}/browse/${k}`));
  // UM-12 is an epic by its type; UM-13 is a plain ticket, so it counts only under Epics.
  apis.pages[100].adf = { type: "doc", content: [heading(2, "QA"), ul(browse("UM-13"), browse("UM-12"), browse("NOPE-1"))] };
  await ctx.sync("um", url);
  assert.deepEqual(ctx.epics("um"), ["UM-12"]);
  apis.pages[100] = { ...apis.pages[100], version: 2, adf: { type: "doc", content: [heading(2, "Épicas"), ul(browse("UM-13"), browse("UM-12"))] } };
  await ctx.sync("um", url);
  assert.deepEqual(ctx.epics("um"), ["UM-13", "UM-12"]);
});

test("the review says what is missing, left over, too short or too long, and what Claude gets", async () => {
  const { ctx, url, apis } = setup();
  assert.equal(ctx.review("um"), null);
  // The default document: one short spec, one epic, repos; no QA, no technical design; Figma only listed.
  await ctx.sync("um", url);
  let r = ctx.review("um");
  const has = (kind, re) => r.issues.some((i) => i.kind === kind && re.test(i.text));
  assert.ok(has("falta", /nada de técnico/) && has("falta", /nada de QA/));
  assert.ok(!has("falta", /nada de producto/), "Specs counts as product");
  assert.ok(!has("falta", /épica/) && !has("falta", /repos/));
  assert.ok(has("falta", /2 enlaces no se descargan/));
  assert.ok(has("corto", /«Specs» casi no tiene texto/) && r.issues.find((i) => /«Specs»/.test(i.text)).file === "confluence/200.md");
  assert.ok(has("corto", /enlaza muy poco \(2/));
  assert.ok(r.briefTokens > 0 && r.briefTokens === Math.round(ctx.briefing("um").length / 4));
  assert.ok(r.tokens > 0 && r.files === 3);

  // A long draft page, a closed epic and a page that can't be read.
  apis.pages[200] = { title: "Specs (draft)", version: 4, adf: { type: "doc", content: [p(t("y".repeat(45_000)))] } };
  apis.pages[100].adf = mainDoc([li(link(`https://${SITE}/wiki/spaces/UM/pages/999/Gone`))]);
  const fetch0 = apis.fetch;
  apis.fetch = async (u, o) => {
    const res = await fetch0(u, o);
    if (!String(u).includes("/search/jql")) return res;
    const j = await res.json();
    for (const i of j.issues) if (i.key === "UM-12") i.fields.status.statusCategory = { key: "done" };
    return new Response(JSON.stringify(j), { headers: { "content-type": "application/json" } });
  };
  const ctx2 = createContext({ dir: path.dirname(ctx.folder("um")), atlassian: () => ({ site: SITE, email: "a@b.c", token: "tok" }), fetchImpl: apis.fetch });
  await ctx2.sync("um", url, { force: true });
  r = ctx2.review("um");
  assert.ok(has("falta", /No se pudo descargar/));
  assert.ok(has("sobra", /«Specs \(draft\)» parece un borrador/));
  assert.ok(has("sobra", /UM-12 · Player está cerrada/));
  assert.ok(has("largo", /«Specs \(draft\)» es muy larga \(~\d+ k tokens\)/));
  assert.equal(r.biggest.file, "confluence/200.md");
});

test("the team's pages bring what they link to, one level more: the team document's folder of skills and its pages", async () => {
  const { ctx, url, apis } = setup(), folder = `https://${SITE}/wiki/spaces/UM/folder/600`;
  const page = (id) => ({ id, type: "page", status: "current", title: "Skill " + id });
  apis.folders = { 600: { title: "Skills", items: [page("602"), page("603")] } };
  for (const i of [301, 304, 602, 603]) apis.pages[i] = { title: "Página " + i, version: 1, adf: { type: "doc", content: [p(t("texto " + i))] } };
  // Page 304 links further: that is not followed (one level more, no more).
  apis.pages[304].adf = { type: "doc", content: [p(link(wiki(305)))] };
  apis.pages[300] = { title: "Carbon Squad", version: 1, adf: { type: "doc", content: [
    heading(2, "Skills"), p(a("Carpeta de skills", folder)),
    heading(2, "DEV"), ul(li(a("Code review", wiki(301))), li(a("Specs", wiki(200)))),
    heading(2, "Configuración"), ul(li(link(`https://${SITE}/browse/UM-12`)), li(link("https://docs.google.com/document/d/abc"))),
    heading(2, "Otros"), ul(li(a("Rollback", wiki(304))), li(a("El proyecto", wiki(100)))),
  ] } };
  apis.folders[600].items.push(page("301"));
  apis.pages[100].adf = { type: "doc", content: [heading(2, "Equipo"), ul(li(a("Equipo", wiki(300)))), heading(2, "QA"), ul(li(a("Specs", wiki(200))))] };
  await ctx.sync("um", url);
  const sections = Object.fromEntries(ctx.files("um").files.map((f) => [f.file, f.section || ""]));
  assert.deepEqual(sections, {
    "INDEX.md": "", "proyecto.md": "", "confluence/300.md": "Equipo", "confluence/200.md": "QA",
    // The folder's pages, except one the team page links on its own, which goes where that link is.
    "confluence/602.md": "Equipo › Skills", "confluence/603.md": "Equipo › Skills",
    "confluence/301.md": "Equipo › DEV", "confluence/304.md": "Equipo › Otros",
  });
  // Jira and other links in the team page stay links inside its skill: they are not listed apart.
  assert.deepEqual(ctx.files("um").others, []);
  assert.ok(!apis.calls.some((c) => c.includes("/pages/305")));
  assert.deepEqual(ctx.teamPages("um").map((x) => x.file).sort(), ["confluence/300.md", "confluence/301.md", "confluence/304.md", "confluence/602.md", "confluence/603.md"]);
  // A second check downloads nothing again, and unlinking the folder from the team page removes its pages.
  const before = apis.calls.length;
  await ctx.sync("um", url);
  assert.ok(!apis.calls.slice(before).some((c) => /\/pages\/\d+\?body/.test(c)));
  apis.pages[300] = { ...apis.pages[300], version: 2, adf: { type: "doc", content: [heading(2, "DEV"), ul(li(a("Code review", wiki(301))))] } };
  await ctx.sync("um", url);
  assert.deepEqual(ctx.teamPages("um").map((x) => x.file).sort(), ["confluence/300.md", "confluence/301.md"]);
  assert.ok(!fs.existsSync(path.join(ctx.folder("um"), "confluence/602.md")));
});
