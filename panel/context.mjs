// Shared project context: a document the whole team reads and edits, linked to a project of the panel (usually a
// workspace). The document comes from a provider chosen by its URL: a Confluence page, or a Markdown file in a GitHub
// repo. The panel downloads it and everything it links to (Confluence pages, Jira epics/issues, GitHub Markdown files,
// Figma files) through their REST APIs and the `gh` CLI — never through an MCP, so no AI tokens — into local Markdown
// files, keeps them up to date by comparing versions, and hands Claude a short map of them.
//
// The document has three optional headings: "Repos", "Enlaces" (Links) and "Contexto" (Context). Links are taken from
// "Enlaces" when it exists, otherwise from the whole document. Only one level deep: linked pages' own links are not followed.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";

const MAX_ITEMS = 40; // linked sources downloaded per project
const MAX_FILE = 300_000; // characters per Markdown file
// Claude gets a short map (paths and titles), never the content: a linked project must not make every request heavier.
// INDEX.md, on disk, adds each file's headings so Claude finds the right section by reading one small file.
const BRIEF_FILES = 30; // files listed in the map
const OUTLINE = 12; // headings per file in INDEX.md
const FRESH_MS = 20_000; // a check younger than this counts as "just checked"
const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;

// ---------- Atlassian Document Format (Confluence pages and Jira descriptions) → Markdown ----------

const esc = (s) => String(s).replace(/[\\|]/g, "\\$&").replace(/\n/g, " ");
function inline(nodes = []) {
  let out = "";
  for (const n of nodes) {
    if (n.type === "text") {
      let t = n.text || "";
      const marks = n.marks || [];
      const code = marks.some((m) => m.type === "code");
      if (code) t = "`" + t + "`";
      else {
        if (marks.some((m) => m.type === "strong")) t = `**${t}**`;
        if (marks.some((m) => m.type === "em")) t = `*${t}*`;
        if (marks.some((m) => m.type === "strike")) t = `~~${t}~~`;
      }
      const link = marks.find((m) => m.type === "link")?.attrs?.href;
      out += link ? `[${t}](${link})` : t;
    } else if (n.type === "hardBreak") out += "\n";
    else if (n.type === "inlineCard" || n.type === "blockCard" || n.type === "embedCard") out += n.attrs?.url ? `<${n.attrs.url}>` : "";
    else if (n.type === "mention") out += n.attrs?.text || "@?";
    // Confluence stores some emoji as escaped surrogate pairs ("\\uD83D\\uDCCA"): turn them back into the character.
    else if (n.type === "emoji") out += String(n.attrs?.text || n.attrs?.shortName || "").replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    else if (n.type === "status") out += `[${n.attrs?.text || ""}]`;
    else if (n.type === "date") out += n.attrs?.timestamp ? new Date(Number(n.attrs.timestamp)).toISOString().slice(0, 10) : "";
    else if (n.type === "placeholder") out += "";
    else if (n.content) out += inline(n.content);
  }
  return out;
}
function block(n, indent = "") {
  const kids = (list, ind = indent) => (list || []).map((c) => block(c, ind)).filter((s) => s !== "").join("\n\n");
  switch (n.type) {
    case "doc": return kids(n.content);
    case "paragraph": return indent + inline(n.content).replace(/\n/g, "\n" + indent);
    case "heading": return "#".repeat(Math.min(6, Math.max(1, n.attrs?.level || 2))) + " " + inline(n.content);
    case "rule": return "---";
    case "blockquote": return kids(n.content).split("\n").map((l) => "> " + l).join("\n");
    case "codeBlock": return "```" + (n.attrs?.language || "") + "\n" + inline(n.content) + "\n```";
    case "bulletList":
    case "orderedList":
    case "taskList":
    case "decisionList":
      return (n.content || []).map((li, i) => {
        const mark = n.type === "orderedList" ? `${(n.attrs?.order || 1) + i}.` : n.type === "taskList" ? (li.attrs?.state === "DONE" ? "- [x]" : "- [ ]") : "-";
        // A list item holds paragraphs and nested lists; task and decision items hold inline content directly.
        const body = li.type === "taskItem" || li.type === "decisionItem" ? inline(li.content) : (li.content || []).map((c) => block(c, "")).join("\n");
        return indent + mark + " " + body.split("\n").join("\n" + indent + "  ");
      }).join("\n");
    case "table": {
      const rows = (n.content || []).map((r) => (r.content || []).map((c) => esc((c.content || []).map((x) => block(x)).join(" ").trim())));
      if (!rows.length) return "";
      const w = Math.max(...rows.map((r) => r.length));
      const pad = (r) => [...r, ...Array(w - r.length).fill("")];
      return ["| " + pad(rows[0]).join(" | ") + " |", "|" + " --- |".repeat(w), ...rows.slice(1).map((r) => "| " + pad(r).join(" | ") + " |")].join("\n");
    }
    case "panel": return kids(n.content).split("\n").map((l) => "> " + l).join("\n");
    case "expand":
    case "nestedExpand": return (n.attrs?.title ? `**${n.attrs.title}**\n\n` : "") + kids(n.content);
    case "mediaSingle":
    case "mediaGroup":
    case "media": return "[imagen]";
    case "blockCard":
    case "embedCard": return n.attrs?.url ? `<${n.attrs.url}>` : "";
    default: return n.content ? kids(n.content) : inline([n]);
  }
}
export function adfToMarkdown(adf) {
  if (!adf || typeof adf !== "object") return "";
  return block(adf).replace(/\n{3,}/g, "\n\n").trim();
}

// Every URL in a piece of ADF: link marks, smart links and bare URLs in text.
function adfLinks(nodes, out = []) {
  for (const n of nodes || []) {
    if (n.type === "text") {
      const href = n.marks?.find((m) => m.type === "link")?.attrs?.href;
      if (href) out.push(href);
      else for (const m of String(n.text || "").matchAll(/https?:\/\/[^\s<>()"']+/g)) out.push(m[0].replace(/[.,;:]+$/, ""));
    } else if (n.attrs?.url) out.push(n.attrs.url);
    if (n.content) adfLinks(n.content, out);
  }
  return out;
}
const plain = (nodes) => inline(nodes).replace(/[*`~]/g, "").trim();

// Splits the document by its headings: repos, links and the free text.
export function parseDoc(adf) {
  const top = adf?.content || [];
  const sections = []; // { name, nodes }
  let cur = { name: "", nodes: [] };
  for (const n of top) {
    if (n.type === "heading") { sections.push(cur); cur = { name: plain(n.content).toLowerCase(), nodes: [] }; }
    else cur.nodes.push(n);
  }
  sections.push(cur);
  const find = (re) => sections.filter((s) => re.test(s.name));
  const linkSecs = find(SEC_LINKS);
  const links = [...new Set(adfLinks(linkSecs.length ? linkSecs.flatMap((s) => s.nodes) : top))];
  const repos = reposIn(find(SEC_REPOS).map((s) => [block({ type: "doc", content: s.nodes }), ...adfLinks(s.nodes)].join("\n")).join("\n"));
  return { links, repos };
}
const SEC_LINKS = /^(enlaces|links|fuentes|sources)\b/, SEC_REPOS = /^(repos|repositorios|repositories)\b/;
// "org/repo" lines and github.com URLs in the text of a "Repos" section.
function reposIn(text) {
  const repos = [];
  for (const m of text.matchAll(/(?:github\.com[/:])?\b([A-Za-z0-9][\w.-]{0,38})\/([\w.-]{1,100}?)(?:\.git)?(?=[\s)>\]|,`*]|$)/gm)) {
    const r = `${m[1]}/${m[2]}`;
    if (!/^(https?|www\.|wiki|browse)/i.test(m[1]) && !repos.includes(r)) repos.push(r);
  }
  return repos;
}

// ---------- Markdown documents (GitHub) ----------

// The lines outside code fences, so a heading or a link inside a code sample does not count.
function proseLines(md) {
  const out = [];
  let fence = null;
  for (const line of String(md).split(/\r?\n/)) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) { if (f && f[0] === fence[0] && f.length >= fence.length) fence = null; continue; }
    if (f) { fence = f; continue; }
    out.push(line);
  }
  return out;
}
const HEADING_RE = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const mdPlain = (s) => String(s).replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`~]/g, "").trim();
// The first "# heading" of a Markdown file, or its file name.
export function markdownTitle(md, fallback = "") {
  for (const line of proseLines(md)) {
    const m = HEADING_RE.exec(line);
    if (m && m[1].length === 1 && mdPlain(m[2])) return mdPlain(m[2]);
  }
  return fallback;
}
// Every URL in Markdown text: [text](url), <url>, [ref]: url and bare URLs; images are left out. Relative links are
// resolved against `base` (the file's own GitHub URL), so "other.md" becomes that repo's blob URL.
function markdownLinks(lines, base) {
  const out = [];
  const add = (raw) => {
    const href = String(raw).trim().replace(/^<|>$/g, "");
    if (!href || href.startsWith("#") || /^(mailto|tel|data|javascript):/i.test(href)) return;
    let u;
    try { u = base ? new URL(href, base) : new URL(href); } catch { return; }
    if (u.protocol === "https:" || u.protocol === "http:") out.push(u.href);
  };
  for (const line of lines) {
    const text = line.replace(/`[^`]*`/g, "");
    const def = /^ {0,3}\[[^\]]+\]:\s*(\S+)/.exec(text);
    if (def) { add(def[1]); continue; }
    let rest = text;
    for (const m of text.matchAll(/(!?)\[[^\]]*\]\(\s*(<[^>]*>|[^\s)]+)(?:\s+"[^"]*")?\s*\)/g)) {
      if (!m[1]) add(m[2]);
      rest = rest.replace(m[0], " ");
    }
    for (const m of rest.matchAll(/<(https?:\/\/[^>\s]+)>/g)) { add(m[1]); rest = rest.replace(m[0], " "); }
    for (const m of rest.matchAll(/https?:\/\/[^\s<>()"'\]]+/g)) add(m[0].replace(/[.,;:]+$/, ""));
  }
  return out;
}
// Same as parseDoc, for a Markdown document: its repos and links, by the same headings.
export function parseMarkdown(md, base) {
  const lines = proseLines(md);
  const sections = [];
  let cur = { name: "", lines: [] };
  for (const line of lines) {
    const m = HEADING_RE.exec(line);
    if (m) { sections.push(cur); cur = { name: mdPlain(m[2]).toLowerCase(), lines: [] }; }
    else cur.lines.push(line);
  }
  sections.push(cur);
  const find = (re) => sections.filter((s) => re.test(s.name));
  const linkSecs = find(SEC_LINKS);
  const links = [...new Set(markdownLinks(linkSecs.length ? linkSecs.flatMap((s) => s.lines) : lines, base))];
  const repoSecs = find(SEC_REPOS);
  const repos = reposIn(repoSecs.map((s) => [...s.lines, ...markdownLinks(s.lines, base)].join("\n")).join("\n"));
  return { links, repos };
}

// ---------- GitHub files ----------

const GH_OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const GH_REPO_NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;
const GH_REF_RE = /^[A-Za-z0-9._/-]{1,100}$/;
const GH_SEGMENT_RE = /^[\p{L}\p{N}._ ()@+,=~'&-]{1,255}$/u;
const MD_FILE_RE = /\.(md|markdown|mdown|mkd)$/i;
// A file in a GitHub repo, from its URL: github.com/{o}/{r}/blob/{ref}/{path} (also /tree/, the usual copy-paste slip,
// and raw.githubusercontent.com/{o}/{r}/{ref}/{path}). A branch with "/" in its name can't be told from the path:
// the first segment is taken as the ref. Everything is validated strictly, as it ends up in a `gh api` argument.
export function githubFile(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:") return null;
  let parts;
  try { parts = u.pathname.split("/").slice(1).map(decodeURIComponent); } catch { return null; }
  let owner, repo, ref, rest;
  if (/^(www\.)?github\.com$/i.test(u.hostname) && /^(blob|tree)$/.test(parts[2] || "")) [owner, repo, , ref, ...rest] = parts;
  else if (u.hostname === "raw.githubusercontent.com") [owner, repo, ref, ...rest] = parts;
  else return null;
  const file = rest.join("/");
  if (!GH_OWNER_RE.test(owner || "") || !GH_REPO_NAME_RE.test(repo || "") || /^\.+$/.test(repo)) return null;
  if (!GH_REF_RE.test(ref || "") || ref.startsWith("-") || ref.includes("..")) return null;
  if (!rest.length || file.length > 400 || file.includes("..") || !rest.every((s) => GH_SEGMENT_RE.test(s) && s !== "." && !s.startsWith("-"))) return null;
  return { owner, repo, ref, path: file };
}
const ghWeb = (f) => `https://github.com/${f.owner}/${f.repo}/blob/${encodeURIComponent(f.ref)}/${f.path.split("/").map(encodeURIComponent).join("/")}`;
const ghKey = (f) => `${f.owner}/${f.repo}@${f.ref}:${f.path}`.toLowerCase();
const ghDir = (f) => f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "";
const ghContents = (f, p) => `repos/${f.owner}/${f.repo}/contents${p ? "/" + p.split("/").map(encodeURIComponent).join("/") : ""}?ref=${encodeURIComponent(f.ref)}`;
// The local name of a linked GitHub file: github/<owner>__<repo>__<path>.md
const ghLocal = (f) => `github/${`${f.owner}__${f.repo}__${f.path.replace(MD_FILE_RE, "")}`.replace(/\//g, "__").replace(/[^\p{L}\p{N}._-]/gu, "_")}.md`;
// `gh api <path>` with the person's own GitHub login (private repos included); no shell.
function ghApiDefault(apiPath) {
  return new Promise((resolve, reject) => {
    execFile("gh", ["api", apiPath], { timeout: 20_000, maxBuffer: 8 << 20, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      if (err) return reject(Object.assign(new Error(String(stderr || err.message).trim().replace(/^gh: /, "").slice(0, 400)), { code: err.code }));
      try { resolve(JSON.parse(stdout || "null")); } catch (e) { reject(e); }
    });
  });
}

// ---------- Which source a link is ----------

// → { kind: "confluence", id } | { kind: "confluence", tiny } | { kind: "jira", key } | { kind: "github", owner, repo, ref, path }
//   | { kind: "figma", key } | { kind: "link" }. Confluence and Jira only on the person's own site (none without Jira).
export function classify(url, site) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (site && u.hostname === site) {
    const page = /^\/wiki\/spaces\/[^/]+\/pages\/(?:edit-v2\/)?(\d{1,20})/.exec(u.pathname)?.[1] || (/^\/wiki\/pages\/viewpage\.action$/.test(u.pathname) && /^\d{1,20}$/.test(u.searchParams.get("pageId") || "") ? u.searchParams.get("pageId") : null);
    if (page) return { kind: "confluence", id: page };
    // A space's front page: /wiki/spaces/KEY/overview?homepageId=123 (what the browser shows when you open a space).
    const home = u.searchParams.get("homepageId");
    if (/^\/wiki\/spaces\/[^/]+\/overview$/.test(u.pathname) && /^\d{1,20}$/.test(home || "")) return { kind: "confluence", id: home };
    const tiny = /^\/wiki\/x\/([A-Za-z0-9_-]{1,20})$/.exec(u.pathname)?.[1];
    if (tiny) return { kind: "confluence", tiny };
    const key = /^\/browse\/([A-Z][A-Z0-9_]{0,19}-\d{1,9})$/.exec(u.pathname)?.[1] || u.searchParams.get("selectedIssue");
    if (key && JIRA_KEY_RE.test(key)) return { kind: "jira", key };
  }
  const gh = githubFile(u.href);
  if (gh && MD_FILE_RE.test(gh.path)) return { kind: "github", ...gh };
  if (/^(www\.)?figma\.com$/.test(u.hostname)) {
    const key = /^\/(?:design|file|proto|board)\/([A-Za-z0-9]{10,64})/.exec(u.pathname)?.[1];
    if (key) return { kind: "figma", key };
  }
  return { kind: "link" };
}

// ---------- The store: one folder per project ----------

export function createContext({ dir, atlassian, figmaToken, L = (s, v) => (v ? s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "") : s), fetchImpl = (...a) => fetch(...a), figmaApi = () => process.env.CLAUDE_PANEL_FIGMA_API || "https://api.figma.com", ghApi = ghApiDefault }) {
  const state = new Map(); // project -> { inflight, checkedAt, error }
  const folder = (project) => path.join(dir, String(project).replace(/[^\w.-]/g, "_") + "-" + crypto.createHash("sha1").update(String(project)).digest("hex").slice(0, 6));
  const readIndex = (project) => { try { return JSON.parse(fs.readFileSync(path.join(folder(project), "index.json"), "utf8")); } catch { return null; } };
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, text.length > MAX_FILE ? text.slice(0, MAX_FILE) + "\n\n" + L("[Cortado: el original es más largo]") : text);
    fs.renameSync(tmp, file);
  };

  async function call(base, apiPath, cfg, opts = {}) {
    const r = await fetchImpl(base + apiPath, {
      method: opts.body ? "POST" : "GET",
      redirect: opts.redirect || "follow",
      headers: {
        Accept: "application/json",
        ...(cfg.token && cfg.email ? { Authorization: "Basic " + Buffer.from(`${cfg.email}:${cfg.token}`).toString("base64") } : {}),
        ...(cfg.figma ? { "X-Figma-Token": cfg.figma } : {}),
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    if (opts.redirect === "manual") return r;
    if (r.status === 401) throw new Error(apiPath.startsWith("/wiki/")
      // Jira accepted this same account when it was connected: a 401 here means no Confluence on the site, or no access to it.
      ? L("Confluence no acepta tu cuenta (401): puede que este sitio no tenga Confluence o que tu usuario no tenga acceso")
      : L("Atlassian rechaza el token: revisa la conexión de Jira (sirve también para Confluence)"));
    if (r.status === 403) throw new Error(cfg.figma ? L("Figma no acepta el token (403)") : L("Tu cuenta no tiene permiso para leerlo (403)"));
    if (r.status === 404) throw new Error(L("No existe o tu cuenta no tiene acceso (404)"));
    if (r.status === 429) throw new Error(L("Demasiadas peticiones (429): se reintentará en la próxima comprobación"));
    if (!r.ok) throw new Error(L("Respondió {s}", { s: r.status }));
    return r.json();
  }
  const site = (cfg) => `https://${cfg.site}`;

  // Short links (/wiki/x/AbC) redirect to the page: read where to, without following it.
  // Confluence answers with a chain (/wiki/x/… → tinyurl.action → the page): follow it by hand, only on the same site.
  async function resolveTiny(cfg, tiny) {
    let next = `/wiki/x/${tiny}`;
    for (let hop = 0; hop < 4; hop++) {
      const r = await call(site(cfg), next, cfg, { redirect: "manual" });
      const loc = r.headers.get("location");
      if (!loc) return null;
      const u = new URL(loc, site(cfg));
      if (u.hostname !== cfg.site) return null;
      const c = classify(u.href, cfg.site);
      if (c?.kind === "confluence" && c.id) return c.id;
      next = u.pathname + u.search;
    }
    return null;
  }
  // Current version of several pages in one request (Confluence v2 accepts up to 250 ids).
  async function versions(cfg, ids) {
    const out = new Map();
    if (!ids.length) return out;
    try {
      const j = await call(site(cfg), `/wiki/api/v2/pages?${ids.map((i) => "id=" + i).join("&")}&limit=250`, cfg);
      for (const p of j.results || []) out.set(String(p.id), p.version?.number ?? null);
    } catch { /* missing ones get fetched one by one below */ }
    return out;
  }
  async function page(cfg, id) {
    const j = await call(site(cfg), `/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`, cfg);
    let adf = null;
    try { adf = JSON.parse(j.body?.atlas_doc_format?.value || "null"); } catch {}
    const web = j._links?.webui ? site(cfg) + "/wiki" + j._links.webui : `${site(cfg)}/wiki/pages/viewpage.action?pageId=${id}`;
    return { id: String(j.id || id), title: j.title || id, version: j.version?.number ?? null, when: j.version?.createdAt || "", adf, url: web };
  }
  const pageMd = (p) => `# ${p.title}\n\n${L("Fuente")}: ${p.url} · ${L("versión {v}", { v: p.version })}${p.when ? " · " + p.when.slice(0, 10) : ""}\n\n${adfToMarkdown(p.adf)}\n`;

  // Jira: the linked issues and their children (an epic's tickets) in a single search.
  async function search(cfg, list) {
    const issues = [];
    let token;
    for (let i = 0; i < 5; i++) {
      const j = await call(site(cfg), "/rest/api/3/search/jql", cfg, { body: { jql: `key in (${list}) OR parent in (${list}) ORDER BY rank ASC`, maxResults: 100, ...(token && { nextPageToken: token }), fields: ["summary", "status", "issuetype", "assignee", "updated", "parent", "description", "priority", "duedate"] } });
      issues.push(...(j.issues || []));
      if (!j.nextPageToken || j.isLast) break;
      token = j.nextPageToken;
    }
    return issues;
  }
  async function jiraIssues(cfg, keys) {
    if (!keys.length) return new Map();
    const out = new Map(keys.map((k) => [k, { issue: null, children: [], error: "" }]));
    let issues;
    // JQL fails as a whole when one key does not exist (or is not visible): then each one on its own.
    try { issues = await search(cfg, keys.join(",")); }
    catch {
      issues = [];
      for (const k of keys) {
        try { issues.push(...await search(cfg, k)); } catch (e) { out.get(k).error = e.message; }
      }
    }
    for (const i of issues) {
      if (out.has(i.key)) out.get(i.key).issue = i;
      const p = i.fields?.parent?.key;
      if (p && out.has(p)) out.get(p).children.push(i);
    }
    return out;
  }
  const jiraSig = ({ issue, children }) => crypto.createHash("sha1").update(JSON.stringify([issue?.fields?.updated, ...children.map((c) => [c.key, c.fields?.updated])])).digest("hex");
  function jiraMd(cfg, { issue, children }) {
    const f = issue.fields || {};
    const meta = [f.issuetype?.name, f.status?.name && L("Estado: {s}", { s: f.status.name }), f.assignee?.displayName && L("Asignada a {p}", { p: f.assignee.displayName }), f.priority?.name && L("Prioridad: {p}", { p: f.priority.name }), f.duedate && L("Vence: {d}", { d: f.duedate })].filter(Boolean).join(" · ");
    const rows = children.map((c) => `| ${c.key} | ${esc(c.fields?.summary || "")} | ${esc(c.fields?.status?.name || "")} | ${esc(c.fields?.assignee?.displayName || "")} |`);
    return `# ${issue.key} · ${f.summary || ""}\n\n${meta}\n${L("Fuente")}: ${site(cfg)}/browse/${issue.key}\n\n` +
      (f.description ? `## ${L("Descripción")}\n\n${adfToMarkdown(f.description)}\n\n` : "") +
      (children.length ? `## ${L("Tickets ({n})", { n: children.length })}\n\n| ${L("Clave")} | ${L("Título")} | ${L("Estado")} | ${L("Asignada")} |\n| --- | --- | --- | --- |\n${rows.join("\n")}\n` : "");
  }

  // Figma: the file's pages and their frames (the design itself does not turn into useful text).
  async function figmaFile(token, key) {
    return call(figmaApi(), `/v1/files/${key}?depth=2`, { figma: token });
  }
  function figmaMd(key, f) {
    const pages = (f.document?.children || []).map((p) => {
      const frames = (p.children || []).filter((c) => /^(FRAME|SECTION|COMPONENT|COMPONENT_SET)$/.test(c.type)).slice(0, 200);
      return `## ${p.name}\n\n` + (frames.length ? frames.map((c) => `- ${c.name} — https://www.figma.com/design/${key}/?node-id=${encodeURIComponent(c.id.replace(":", "-"))}`).join("\n") : L("(sin frames)"));
    });
    return `# ${f.name || key}\n\n${L("Fuente")}: https://www.figma.com/design/${key}/ · ${L("versión {v}", { v: f.version || "?" })}${f.lastModified ? " · " + String(f.lastModified).slice(0, 10) : ""}\n\n${pages.join("\n\n")}\n`;
  }

  // GitHub: Markdown files through `gh api` (the person's login). The version is the blob sha.
  async function ghCall(apiPath) {
    try { return await ghApi(apiPath); }
    catch (e) {
      const m = String(e.message || "");
      if (e.code === "ENOENT") throw new Error(L("Instala GitHub CLI (gh) e inicia sesión para leer ficheros de GitHub"));
      if (/HTTP 404|Not Found/i.test(m)) throw new Error(L("No existe o tu cuenta no tiene acceso (404)"));
      if (/HTTP 401|gh auth login|not logged/i.test(m)) throw new Error(L("GitHub no acepta tu sesión: ejecuta gh auth login"));
      if (/HTTP 403/i.test(m)) throw new Error(L("Tu cuenta no tiene permiso para leerlo (403)"));
      throw new Error(m || L("GitHub no respondió"));
    }
  }
  // The sha of several files with one listing per folder (no contents), to know which ones changed.
  async function ghVersions(files) {
    const out = new Map(), dirs = new Map();
    for (const f of files) { const k = ghKey({ ...f, path: ghDir(f) }); if (!dirs.has(k)) dirs.set(k, f); }
    for (const f of dirs.values()) {
      try {
        const list = await ghCall(ghContents(f, ghDir(f)));
        for (const e of Array.isArray(list) ? list : []) if (e?.type === "file" && e.path && e.sha) out.set(ghKey({ ...f, path: e.path }), e.sha);
      } catch { /* those files get downloaded below */ }
    }
    return out;
  }
  async function ghFile(f) {
    const j = await ghCall(ghContents(f, f.path));
    if (!j || Array.isArray(j) || j.type !== "file") throw new Error(L("Ese enlace de GitHub no es un fichero"));
    if (j.encoding !== "base64" || typeof j.content !== "string") throw new Error(L("El fichero es demasiado grande para leerlo (más de 1 MB)"));
    const text = Buffer.from(j.content, "base64").toString("utf8");
    const name = j.name || f.path.split("/").pop();
    return { ...f, title: markdownTitle(text, name), version: j.sha || null, text, url: ghWeb(f) };
  }
  // The file as it is, with where it comes from under its title.
  const ghMd = (g) => {
    const src = `${L("Fuente")}: ${g.url} · ${L("versión {v}", { v: String(g.version || "?").slice(0, 7) })}`;
    const m = /^(\uFEFF?\s*# [^\n]*)\n/.exec(g.text);
    return (m ? `${m[1].replace(/^\uFEFF?\s*/, "")}\n\n${src}\n${g.text.slice(m[0].length)}` : `# ${g.title}\n\n${src}\n\n${g.text}`).replace(/\s*$/, "\n");
  };

  // The main document's provider, from its URL: a GitHub Markdown file or a Confluence page.
  const providers = {
    github: {
      async read(src) {
        const g = await ghFile(src);
        const parsed = parseMarkdown(g.text, g.url);
        return { title: g.title, version: g.version, url: g.url, markdown: ghMd(g), ...parsed };
      },
    },
    confluence: {
      async read(src, cfg) {
        const p = await page(cfg, src.id);
        return { id: p.id, title: p.title, version: p.version, url: p.url, markdown: pageMd(p), ...parseDoc(p.adf) };
      },
    },
  };
  async function mainSource(url, cfg) {
    const g = githubFile(url);
    if (g) {
      if (!MD_FILE_RE.test(g.path)) throw new Error(L("Ese fichero de GitHub no es Markdown (.md)"));
      return { kind: "github", ...g };
    }
    let host = "";
    try { host = new URL(url).hostname; } catch {}
    if (!cfg) throw new Error(/(^|\.)atlassian\.net$/.test(host) ? L("Conecta Jira primero: Confluence usa la misma cuenta de Atlassian") : L("Ese enlace no es una página de Confluence ni un fichero Markdown de GitHub"));
    const src = classify(url, cfg.site);
    const id = src?.kind === "confluence" ? src.id || await resolveTiny(cfg, src.tiny) : null;
    if (!id) throw new Error(L("Ese enlace no es una página de Confluence de {s} ni un fichero Markdown de GitHub", { s: cfg.site }));
    return { kind: "confluence", id };
  }

  // Checks everything against its source and downloads only what changed. Returns the new index.
  // Confluence pages and Jira issues need the Atlassian (Jira) account; a GitHub document works without it.
  async function syncNow(project, url, force) {
    const cfg = atlassian() || null;
    const base = folder(project);
    let prev = readIndex(project);
    if (force || prev?.source !== url) prev = null;
    const old = new Map((prev?.items || []).map((i) => [i.url, i]));
    const main = await mainSource(url, cfg);
    const mainId = main.kind === "confluence" ? main.id : null;

    // 1. The document itself, and the version of every page and file we already have: one request for Confluence,
    // one per folder for GitHub.
    const knownPages = (prev?.items || []).filter((i) => i.kind === "confluence" && i.id).map((i) => i.id);
    const vers = cfg ? await versions(cfg, [...new Set([...(mainId ? [mainId] : []), ...knownPages])]) : new Map();
    const knownGh = (prev?.items || []).filter((i) => i.kind === "github" && i.owner).map((i) => ({ owner: i.owner, repo: i.repo, ref: i.ref, path: i.path }));
    const ghVers = await ghVersions(main.kind === "github" ? [main, ...knownGh] : knownGh);
    const current = main.kind === "github" ? ghVers.get(ghKey(main)) : vers.get(mainId);
    let doc = prev?.doc;
    if (!doc || current == null || current !== doc.version || !fs.existsSync(path.join(base, "proyecto.md"))) {
      const d = await providers[main.kind].read(main, cfg);
      doc = { kind: main.kind, ...(d.id && { id: d.id }), title: d.title, version: d.version, url: d.url, links: d.links, repos: d.repos };
      write(path.join(base, "proyecto.md"), d.markdown);
    }

  // 2. What it links to.
    const wanted = [];
    for (const link of doc.links) {
      if (wanted.length >= MAX_ITEMS) break;
      const c = classify(link, cfg?.site);
      if (!c) continue;
      if (c.kind === "confluence" && c.tiny) {
        const known = old.get(link);
        const id = known?.id || await resolveTiny(cfg, c.tiny).catch(() => null);
        wanted.push(id ? { kind: "confluence", id, url: link } : { kind: "link", url: link });
      } else wanted.push({ ...c, url: link });
    }
    const seen = new Set();
    const mainKey = main.kind === "github" ? ghKey(main) : null;
    const items = wanted.filter((w) => {
      const k = w.kind + (w.kind === "github" ? ghKey(w) : w.id || w.key || w.url);
      if (seen.has(k) || (w.kind === "confluence" && w.id === mainId) || (w.kind === "github" && ghKey(w) === mainKey)) return false;
      seen.add(k); return true;
    });
    const missing = items.filter((i) => i.kind === "confluence" && !vers.has(i.id)).map((i) => i.id);
    if (cfg) for (const [k, v] of await versions(cfg, missing)) vers.set(k, v);
    for (const [k, v] of await ghVersions(items.filter((i) => i.kind === "github" && !ghVers.has(ghKey(i))))) ghVers.set(k, v);

    const jiraKeys = items.filter((i) => i.kind === "jira").map((i) => i.key);
    let jiraData = new Map(), jiraErr = "";
    try { jiraData = await jiraIssues(cfg, jiraKeys); } catch (e) { jiraErr = e.message; }
    const figma = figmaToken();

    const out = [];
    for (const it of items) {
      const was = old.get(it.url);
      try {
        if (it.kind === "confluence") {
          const file = `confluence/${it.id}.md`;
          if (was?.file === file && was.version != null && vers.get(it.id) === was.version && fs.existsSync(path.join(base, file))) { out.push(was); continue; }
          const p = await page(cfg, it.id);
          write(path.join(base, file), pageMd(p));
          out.push({ kind: "confluence", id: it.id, url: it.url, title: p.title, version: p.version, file });
        } else if (it.kind === "jira") {
          if (jiraErr) throw new Error(jiraErr);
          const d = jiraData.get(it.key);
          if (!d?.issue) throw new Error(d?.error || L("No existe o tu cuenta no tiene acceso (404)"));
          const file = `jira/${it.key}.md`, sig = jiraSig(d);
          if (was?.file !== file || was.version !== sig || !fs.existsSync(path.join(base, file))) write(path.join(base, file), jiraMd(cfg, d));
          out.push({ kind: "jira", key: it.key, url: it.url, title: `${it.key} · ${d.issue.fields?.summary || ""}`, version: sig, file, children: d.children.length });
        } else if (it.kind === "github") {
          const file = ghLocal(it), sha = ghVers.get(ghKey(it));
          if (was?.file === file && was.version != null && sha === was.version && fs.existsSync(path.join(base, file))) { out.push(was); continue; }
          const g = await ghFile(it);
          write(path.join(base, file), ghMd(g));
          out.push({ kind: "github", owner: it.owner, repo: it.repo, ref: it.ref, path: it.path, url: it.url, title: g.title, version: g.version, file });
        } else if (it.kind === "figma") {
          if (!figma) throw new Error(L("Conecta Figma (un token personal) para descargar sus páginas y frames"));
          const f = await figmaFile(figma, it.key);
          const file = `figma/${it.key}.md`;
          if (was?.file !== file || was.version !== f.version || !fs.existsSync(path.join(base, file))) write(path.join(base, file), figmaMd(it.key, f));
          out.push({ kind: "figma", key: it.key, url: it.url, title: f.name || it.key, version: f.version || null, file });
        } else out.push({ kind: "link", url: it.url, title: it.url });
      } catch (e) {
        // Keep the copy we had: stale with a warning is better than nothing.
        out.push({ ...(was || { kind: it.kind, url: it.url, title: it.url }), error: e.message });
      }
    }

    // 3. Files that are no longer linked go away.
    const keep = new Set(["proyecto.md", "index.json", "INDEX.md", ...out.map((i) => i.file).filter(Boolean)]);
    for (const sub of ["confluence", "jira", "github", "figma"]) {
      let names = [];
      try { names = fs.readdirSync(path.join(base, sub)); } catch {}
      for (const n of names) if (!keep.has(`${sub}/${n}`)) fs.rmSync(path.join(base, sub, n), { force: true });
    }
    const index = { source: url, doc, items: out, checkedAt: Date.now() };
    write(path.join(base, "INDEX.md"), indexMd(base, index));
    write(path.join(base, "index.json"), JSON.stringify(index, null, 1));
    return index;
  }

  // The map of the local copy: every file with its size and its headings, to know where to look before reading.
  function indexMd(base, idx) {
    const kind = { confluence: "Confluence", jira: "Jira", github: "GitHub", figma: "Figma" };
    const entry = (file, title, what) => {
      let text = "";
      try { text = fs.readFileSync(path.join(base, file), "utf8"); } catch {}
      const heads = [...text.matchAll(/^(#{2,3}) (.+)$/gm)].slice(0, OUTLINE).map((m) => `${m[1] === "###" ? "    " : "  "}- ${m[2].trim()}`);
      return `- ${file} — ${title} (${what}, ${Math.max(1, Math.round(text.length / 1000))} k)` + (heads.length ? "\n" + heads.join("\n") : "");
    };
    const lines = [entry("proyecto.md", idx.doc.title, L("documento del proyecto")), ...idx.items.filter((i) => i.file).map((i) => entry(i.file, i.title, kind[i.kind] + (i.children ? `, ${i.children} tickets` : "")))];
    const others = idx.items.filter((i) => i.kind === "link").map((i) => `- ${i.url}`);
    return `# ${idx.doc.title}\n\n${L("Fuente")}: ${idx.doc.url}\n` + (idx.doc.repos.length ? `Repos: ${idx.doc.repos.join(", ")}\n` : "") +
      `\n## ${L("Ficheros")}\n\n${lines.join("\n")}\n` + (others.length ? `\n## ${L("Otros enlaces (no descargados)")}\n\n${others.join("\n")}\n` : "");
  }

  // One check at a time per project; callers share the one in flight.
  function sync(project, url, { force = false } = {}) {
    const st = state.get(project) || {};
    // A check of another document (the link just changed) finishes first; then this one.
    if (st.inflight && st.url !== url) return st.inflight.catch(() => {}).then(() => sync(project, url, { force }));
    if (st.inflight) return st.inflight;
    st.url = url;
    st.inflight = syncNow(project, url, force)
      .then((idx) => { st.checkedAt = idx.checkedAt; st.error = ""; return idx; })
      .catch((e) => { st.checkedAt = Date.now(); st.error = e.message; throw e; })
      .finally(() => { st.inflight = null; });
    state.set(project, st);
    return st.inflight;
  }

  // Reads one document as it is now (title, version, Markdown): the team's document, which is not a project context.
  async function readDoc(url) {
    const cfg = atlassian() || null;
    const main = await mainSource(url, cfg);
    const d = await providers[main.kind].read(main, cfg);
    return { title: d.title, url: d.url, version: String(d.version ?? ""), markdown: d.markdown };
  }

  // Reads a document without storing anything: what setting up its workspace would need (title and repos).
  async function preview(url) {
    const cfg = atlassian() || null;
    const main = await mainSource(url, cfg);
    const d = await providers[main.kind].read(main, cfg);
    return { title: d.title, url: d.url, repos: d.repos, links: d.links.length };
  }

  return {
    folder,
    sync,
    preview,
    readDoc,
    // Before a task starts: a check unless one just happened, waiting at most `wait` ms (then the local copy is used).
    async fresh(project, url, wait = 10_000) {
      const st = state.get(project);
      if (!st?.inflight && st?.checkedAt && Date.now() - st.checkedAt < FRESH_MS && !st.error) return { ok: true };
      let timer;
      const late = new Promise((r) => (timer = setTimeout(() => r({ ok: false, error: githubFile(url) ? L("GitHub tarda en responder") : L("Confluence tarda en responder") }), wait)));
      return Promise.race([sync(project, url).then(() => ({ ok: true }), (e) => ({ ok: false, error: e.message })), late]).finally(() => clearTimeout(timer));
    },
    clear(project) {
      state.delete(project);
      fs.rmSync(folder(project), { recursive: true, force: true });
    },
    // What the page shows.
    status(project) {
      const idx = readIndex(project), st = state.get(project) || {};
      return {
        title: idx?.doc?.title || "", checkedAt: idx?.checkedAt || 0, syncing: !!st.inflight, error: st.error || "",
        sources: idx ? 1 + idx.items.filter((i) => i.kind !== "link").length : 0,
        failing: (idx?.items || []).filter((i) => i.error).map((i) => ({ title: i.title, error: i.error })),
        repos: idx?.doc?.repos || [],
      };
    },
    // The local copy as a person sees it: the map first, then the document and every downloaded file; links that are
    // only listed (or that failed) come apart, with their error.
    files(project) {
      const idx = readIndex(project);
      if (!idx) return null;
      const base = folder(project);
      const size = (f) => { try { return fs.statSync(path.join(base, f)).size; } catch { return 0; } };
      const list = [
        { file: "INDEX.md", title: L("Índice"), kind: "index", url: "", size: size("INDEX.md") },
        { file: "proyecto.md", title: idx.doc.title, kind: idx.doc.kind || "confluence", url: idx.doc.url, size: size("proyecto.md") },
        ...idx.items.filter((i) => i.file).map((i) => ({ file: i.file, title: i.title, kind: i.kind, url: i.url, size: size(i.file), ...(i.children && { children: i.children }) })),
      ];
      return {
        title: idx.doc.title, url: idx.doc.url, repos: idx.doc.repos || [], checkedAt: idx.checkedAt, folder: base, files: list,
        others: idx.items.filter((i) => !i.file).map((i) => ({ url: i.url, title: i.title || "", error: i.error || "" })),
      };
    },
    // One file of the local copy, only one that the index lists (never a path from outside).
    read(project, file) {
      const known = this.files(project)?.files.some((f) => f.file === file);
      if (!known) throw new Error(L("Ese fichero no está en el contexto"));
      return fs.readFileSync(path.join(folder(project), file), "utf8");
    },
    // What Claude is told when a task starts: where things are, not what they say (a few hundred tokens at most).
    briefing(project) {
      const idx = readIndex(project);
      const base = folder(project);
      if (!idx || !fs.existsSync(path.join(base, "proyecto.md"))) return "";
      const kind = { confluence: "Confluence", jira: "Jira", github: "GitHub", figma: "Figma" };
      const files = idx.items.filter((i) => i.file);
      const list = files.slice(0, BRIEF_FILES).map((i) => `- ${i.file} — ${i.title} (${kind[i.kind]})${i.error ? " ⚠ copia antigua" : ""}`);
      if (files.length > BRIEF_FILES) list.push(`- … y ${files.length - BRIEF_FILES} más en INDEX.md`);
      return `# Contexto compartido del proyecto\n\n` +
        `Este proyecto tiene un documento compartido por el equipo: «${idx.doc.title}» (${idx.doc.url}). ` +
        `El panel lo descarga con lo que enlaza y lo mantiene al día en ${base} (comprobado al empezar esta sesión). ` +
        `No lo leas entero de entrada: cuando la tarea necesite contexto del proyecto (requisitos, diseño, decisiones, épicas, cómo probar), ` +
        `mira INDEX.md, que lista cada fichero con sus secciones, y lee solo lo que haga falta. ` +
        `Úsalo antes que Confluence, Jira, GitHub o Figma por MCP o por la web; para lo que no esté aquí, ve a la fuente.\n\n` +
        (idx.doc.repos.length ? `Repos del proyecto: ${idx.doc.repos.join(", ")}.\n` : "") +
        `Ficheros: proyecto.md (el documento), INDEX.md (el mapa)${list.length ? ",\n" + list.join("\n") : "."}`;
    },
  };
}
