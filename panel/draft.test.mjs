// node --test: a new project's document, written so that the panel reads back exactly what was answered.
import test from "node:test";
import assert from "node:assert/strict";
import { createPages, draftAdf, draftDoc, draftMarkdown } from "./draft.mjs";
import { parseDoc, parseMarkdown } from "./context.mjs";
import { LANGUAGES, translate } from "./i18n/index.mjs";

const SITE = "acme.atlassian.net", wiki = (id) => `https://${SITE}/wiki/spaces/UM/pages/${id}`;
const ANSWERS = {
  name: " Unified  Media ", about: "El reproductor.\n\nPara todos los equipos.", repos: ["acme/um-api", "nope", "acme/um-web"],
  docs: [{ url: wiki(1), title: "Requisitos [v2]", section: "product" }, { url: wiki(2), title: "SDD", section: "tech" }, { url: wiki(3), title: "Plan", section: "qa" }, { url: wiki(4), title: "Notas", section: "zzz" }],
  epics: [{ key: "UM-12", summary: "Player" }, { key: "x\" OR 1", summary: "no" }],
  files: [{ url: "https://www.figma.com/design/A(1)/b", title: "Pantallas" }, { url: "https://drive.google.com/x", title: "" }, { url: "javascript:alert(1)", title: "no" }],
  team: [{ url: wiki(9), title: "Carbon Squad" }],
};

test("both formats read back as the same sections, repos and links, in every language", () => {
  for (const lang of Object.keys(LANGUAGES)) {
    const L = (k, v) => translate(lang, k, v), doc = draftDoc(ANSWERS, { site: SITE, L });
    assert.equal(doc.title, "Unified Media");
    for (const read of [parseDoc(draftAdf(doc)), parseMarkdown(draftMarkdown(doc))]) {
      assert.deepEqual(read.repos, ["acme/um-api", "acme/um-web"]);
      const section = (u) => read.about[u]?.section;
      assert.deepEqual([wiki(9), wiki(1), wiki(2), wiki(3), `https://${SITE}/browse/UM-12`, "https://www.figma.com/design/A(1)/b", wiki(4), "https://drive.google.com/x"].map(section),
        ["team", "product", "technical_design", "qa", "epics", "design", "other_documents", "other_documents"].map((k) => L("draft." + k)));
      assert.equal(read.links.length, 8);
      assert.match(section(wiki(9)), /^(team|equipo)$/i, "its pages become the team's skills");
    }
  }
});

test("only what was answered is written", () => {
  assert.equal(draftMarkdown(draftDoc({ name: "Solo" })), "# Solo\n");
  assert.deepEqual(draftDoc({ name: "x", docs: "no", epics: [null], files: [null], repos: {} }).sections, []);
});

test("the page is created in the chosen space, and a repeated title is explained", async () => {
  const calls = [], cfg = { site: SITE, email: "a@b.c", token: "t" };
  let answer = [200, { id: 77, _links: { webui: "/spaces/UM/pages/77/Unified" } }];
  const pages = createPages({ fetchImpl: async (url, o) => {
    calls.push({ url, body: o.body && JSON.parse(o.body) });
    if (url.endsWith("cursor=2")) return Response.json({ results: [{ id: 2, key: "~a", name: "Ana", type: "personal" }], _links: { next: "https://evil.com/" } });
    if (url.includes("/spaces?")) return Response.json({ results: [{ id: 1, key: "UM", name: "UM", type: "global" }], _links: { next: "/wiki/api/v2/spaces?cursor=2" } });
    return Response.json(answer[1], { status: answer[0] });
  } });
  assert.deepEqual((await pages.spaces(cfg)).map((s) => [s.id, s.personal]), [["1", false], ["2", true]]);
  const doc = draftDoc(ANSWERS, { site: SITE });
  assert.equal((await pages.create(cfg, "1", doc)).url, `https://${SITE}/wiki/spaces/UM/pages/77/Unified`);
  const sent = calls.at(-1).body;
  assert.equal(sent.spaceId, "1"); assert.equal(sent.title, "Unified Media");
  assert.deepEqual(JSON.parse(sent.body.value), draftAdf(doc));
  answer = [400, { errors: [{ title: "A page with this title already exists in this space" }] }];
  await assert.rejects(pages.create(cfg, "1", doc), /Ya hay una página con ese título/);
  answer = [403, {}];
  await assert.rejects(pages.create(cfg, "1", doc), /no puede crear páginas/);
});
