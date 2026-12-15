// A new project's document, written from the answers of the page's questions: the sections of links that context.mjs
// reads back (see its header), as Markdown (to look at it, or to keep it in a repo) and as ADF (a Confluence page).
import { sourceL } from "./i18n/index.mjs";
import { JIRA_ISSUE_RE } from "./jira.mjs";

const MAX_LINKS = 50, REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
export const DOC_SECTIONS = ["product", "tech", "qa", "other"];
const line = (s, n = 200) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const array = (v) => (Array.isArray(v) ? v.slice(0, MAX_LINKS) : []);
const isFigma = (url) => /(^|\.)figma\.com$/.test(new URL(url).hostname);

// Only web links: the document is opened by the whole team.
function webUrl(v) {
  try { const u = new URL(String(v ?? "").trim().slice(0, 2000)); return /^https?:$/.test(u.protocol) ? u.href : ""; } catch { return ""; }
}
const links = (v) => array(v).map((x) => ({ url: webUrl(x?.url), title: line(x?.title), section: String(x?.section || "") })).filter((x) => x.url);

/** What the page sends → { title, about, sections: [{ title, items: [{ text, url }] }] }, without the empty sections. */
export function draftDoc(body, { site = "", L = sourceL } = {}) {
  const docs = links(body?.docs), files = links(body?.files);
  const item = (x) => ({ text: x.title || x.url, url: x.url });
  const docsIn = (s) => docs.filter((d) => (DOC_SECTIONS.includes(d.section) ? d.section : "other") === s).map(item);
  const sections = [
    [L("draft.repos"), array(body?.repos).map((r) => line(r)).filter((r) => REPO_RE.test(r)).map((text) => ({ text }))],
    [L("draft.team"), links(body?.team).map(item)],
    [L("draft.product"), docsIn("product")],
    [L("draft.technical_design"), docsIn("tech")],
    [L("draft.qa"), docsIn("qa")],
    [L("draft.epics"), site ? array(body?.epics).filter((e) => JIRA_ISSUE_RE.test(e?.key)).map((e) => ({ text: line(`${e.key} · ${line(e.summary)}`), url: `https://${site}/browse/${e.key}` })) : []],
    [L("draft.design"), files.filter((f) => isFigma(f.url)).map(item)],
    [L("draft.other_documents"), [...docsIn("other"), ...files.filter((f) => !isFigma(f.url)).map(item)]],
  ];
  return { title: line(body?.name, 120), about: String(body?.about ?? "").trim().slice(0, 4000), sections: sections.filter(([, items]) => items.length).map(([title, items]) => ({ title, items })) };
}

const paragraphs = (s) => s.split(/\n\s*\n/).map((p) => line(p, 4000)).filter(Boolean);
export function draftMarkdown({ title, about, sections }) {
  const label = (s) => s.replace(/[\\[\]]/g, "\\$&");
  const item = ({ text, url }) => (!url ? `- ${text}` : text === url ? `- <${url}>` : `- [${label(text)}](<${url}>)`);
  return [`# ${title}`, ...paragraphs(about), ...sections.flatMap((s) => [`## ${s.title}`, s.items.map(item).join("\n")])].join("\n\n") + "\n";
}
export function draftAdf({ about, sections }) {
  const text = (t, href) => ({ type: "text", text: t, ...(href && { marks: [{ type: "link", attrs: { href } }] }) });
  const paragraph = (...content) => ({ type: "paragraph", content });
  return { type: "doc", version: 1, content: [
    ...paragraphs(about).map((p) => paragraph(text(p))),
    ...sections.flatMap((s) => [
      { type: "heading", attrs: { level: 2 }, content: [text(s.title)] },
      { type: "bulletList", content: s.items.map((i) => ({ type: "listItem", content: [paragraph(text(i.text, i.url))] })) },
    ]),
  ] };
}

// ---------- Confluence: where the page can go, and creating it ----------

export function createPages({ L = sourceL, fetchImpl = (...a) => fetch(...a) } = {}) {
  async function call(cfg, apiPath, body) {
    const r = await fetchImpl(`https://${cfg.site}${apiPath}`, {
      method: body ? "POST" : "GET",
      headers: { Accept: "application/json", Authorization: "Basic " + Buffer.from(`${cfg.email}:${cfg.token}`).toString("base64"), ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (r.ok) return r.json();
    if (r.status === 401) throw new Error(L("context.confluence_doesnt_accept_account_401"));
    if (r.status === 403 || r.status === 404) throw new Error(L("draft.cant_create_pages_space"));
    const why = await r.json().then((j) => (j.errors || []).map((e) => e.title || e.detail).filter(Boolean).join(" ") || j.message, () => "");
    if (/already exists|same title/i.test(why)) throw new Error(L("draft.page_title_exists"));
    throw new Error(`Confluence ${r.status}: ${line(why, 200)}`);
  }
  return {
    async spaces(cfg) {
      const out = [];
      let next = "/wiki/api/v2/spaces?status=current&sort=name&limit=250";
      for (let i = 0; i < 4 && next; i++) {
        const j = await call(cfg, next);
        out.push(...(j.results || []).map((s) => ({ id: String(s.id), key: s.key, name: s.name || s.key, personal: s.type === "personal" })));
        next = String(j._links?.next || "");
        if (!next.startsWith("/wiki/api/v2/spaces?")) next = "";
      }
      return out;
    },
    async create(cfg, spaceId, doc) {
      const j = await call(cfg, "/wiki/api/v2/pages", { spaceId, status: "current", title: doc.title, body: { representation: "atlas_doc_format", value: JSON.stringify(draftAdf(doc)) } });
      return { id: String(j.id), url: `https://${cfg.site}/wiki${j._links?.webui || `/pages/viewpage.action?pageId=${j.id}`}` };
    },
  };
}
