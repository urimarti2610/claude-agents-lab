// node --test: the shared project context against fake Confluence, Jira and Figma APIs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adfToMarkdown, parseDoc, classify, createContext } from "./context.mjs";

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
  const s = { pages: { 100: { title: "Unified Media", version: 1, adf: mainDoc() }, 200: { title: "Specs", version: 3, adf: { type: "doc", content: [p(t("Spec v3"))] } } }, figmaVersion: "9", calls: [] };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  s.fetch = async (url, opts) => {
    const u = new URL(url);
    s.calls.push(u.pathname + u.search);
    if (u.hostname === SITE && u.pathname === "/wiki/x/kwEB") return new Response(null, { status: 302, headers: { location: `https://${SITE}/wiki/pages/tinyurl.action?urlIdentifier=kwEB` } });
    if (u.hostname === SITE && u.pathname === "/wiki/pages/tinyurl.action") return new Response(null, { status: 302, headers: { location: "/wiki/spaces/UM/pages/200/Specs" } });
    if (u.hostname === SITE && u.pathname === "/wiki/api/v2/pages") {
      return json({ results: u.searchParams.getAll("id").filter((i) => s.pages[i]).map((i) => ({ id: i, title: s.pages[i].title, version: { number: s.pages[i].version } })) });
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
    if (u.hostname === "api.figma.com") {
      assert.equal(opts.headers["X-Figma-Token"], "figtok");
      return json({ name: "Unified", version: s.figmaVersion, lastModified: "2026-12-02T00:00:00Z", document: { children: [{ name: "Móvil", children: [{ id: "1:2", name: "Home", type: "FRAME" }, { id: "1:3", name: "nota", type: "TEXT" }] }] } });
    }
    throw new Error("unexpected " + url);
  };
  return s;
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-"));
  const apis = fakeApis();
  const ctx = createContext({ dir, atlassian: () => ({ site: SITE, email: "a@b.c", token: "tok" }), figmaToken: () => "figtok", fetchImpl: apis.fetch });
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
  assert.deepEqual(classify("https://www.figma.com/file/ABCDEFGHIJ1234/x", SITE), { kind: "figma", key: "ABCDEFGHIJ1234" });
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
  assert.match(fs.readFileSync(path.join(base, "figma/ABCDEFGHIJ1234.md"), "utf8"), /- Home — https:\/\/www\.figma\.com\/design\/ABCDEFGHIJ1234\/\?node-id=1-2/);
  const st = ctx.status("um");
  assert.equal(st.sources, 4);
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

test("without an Atlassian account, or with a link to another site, nothing is fetched", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-"));
  const ctx = createContext({ dir, atlassian: () => null, figmaToken: () => "", fetchImpl: () => assert.fail("no fetch") });
  await assert.rejects(ctx.sync("um", `https://${SITE}/wiki/spaces/UM/pages/100/x`), /Conecta Jira/);
  const ctx2 = createContext({ dir, atlassian: () => ({ site: SITE, email: "a", token: "b" }), figmaToken: () => "", fetchImpl: () => assert.fail("no fetch") });
  await assert.rejects(ctx2.sync("um2", "https://other.atlassian.net/wiki/spaces/UM/pages/100/x"), /no es una página de Confluence/);
});

test("fresh() does not wait forever for a slow source", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-"));
  const ctx = createContext({ dir, atlassian: () => ({ site: SITE, email: "a", token: "b" }), figmaToken: () => "", fetchImpl: (u, o) => new Promise((_, rej) => o.signal.addEventListener("abort", () => rej(new Error("abort")))) });
  const r = await ctx.fresh("um", `https://${SITE}/wiki/spaces/UM/pages/100/x`, 50);
  assert.equal(r.ok, false);
});
