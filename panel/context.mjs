// Shared project context: a document the whole team reads and edits, linked to a project of the panel (usually a
// workspace). The document comes from a provider chosen by its URL: a Confluence page, or a Markdown file in a GitHub
// repo. The panel downloads it and everything it links to (Confluence pages, Jira epics/issues, GitHub Markdown files)
// through their REST APIs and the `gh` CLI — never through an MCP, so no AI tokens — into local Markdown
// files, keeps them up to date by comparing versions, and hands Claude a short map of them.
//
// The document is a set of links under free section titles (Team, Product, QA, Epics…): each link keeps its section and
// its text. Three names are special: "Repos" (org/repo lines), "Enlaces"/"Links", and "Contexto" (free text: its links
// don't count when there is an Enlaces heading). Only one level deep: linked pages' own links are not followed, except
// those of the pages under the Team section (the team document links its skills: a folder, other pages), which bring
// their linked pages, folders and Markdown files one level more. A link to a Confluence folder stands for every page
// inside it, subfolders included. What
// can't be downloaded (Figma, Google Docs, PDFs…) stays listed as a link, for Claude to open if it has a connector for it.
import { sourceL } from "./i18n/index.mjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";

const MAX_ITEMS = 200; // linked sources downloaded per project
const MAX_FILE = 300_000; // characters per Markdown file
// Claude gets a short map (paths and titles), never the content: a linked project must not make every request heavier.
// INDEX.md, on disk, adds each file's headings so Claude finds the right section by reading one small file.
const BRIEF_FILES = 30; // files listed in the map, shared out among the sections
const PARALLEL = 6; // downloads at a time
const DOC_FORMAT = 2; // what is kept about the document: a copy made by an older panel is read again
const OUTLINE = 12; // headings per file in INDEX.md
const FRESH_MS = 20_000; // a check younger than this counts as "just checked"
// The review of the local copy (what may be missing, left over, too short or too long), by size in characters.
const SHORT_FILE = 600; // a page this short is likely a stub, or content Confluence didn't hand over (macros, embeds)
const LONG_FILE = 40_000; // ~10k tokens: reading it whole is expensive, splitting it helps Claude find the part it needs
const LEFTOVER_RE = /(^|[\s\[(|·-])(draft|borrador|wip|old|deprecated|obsolet[oe]|archived|archivad[oa])([\s\])|:.,-]|$)/i;
// What a project's context usually covers, recognised by section names and titles (English and Spanish).
const AREAS = [
  { name: "context.product", re: /\b(product|producto|requirements?|requisitos?|specs?|specification|especificaci[oó]n|brief|prd)\b/i },
  { name: "context.technical_design", re: /\b(sdd|technical|t[eé]cnic[oa]s?|tech|architecture|arquitectura|design doc|rfc|adr|spike)\b/i },
  { name: "common.qa", re: /\b(qa|test(ing|s)?|pruebas?|uat|acceptance)\b/i },
];
const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
// The document's Team section: its pages become the team's skills, and what they link to is downloaded too.
const TEAM_SECTION_RE = /^(the |el )?(team|equipo|squad)\b/i;
const TEAM_FOLLOW = new Set(["confluence", "folder", "github"]);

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
    // A panel keeps its colour as a GitHub alert ("> [!NOTE]"), which the page paints and Claude reads as such.
    case "panel": return [`[!${PANEL_ALERT[n.attrs?.panelType] || "NOTE"}]`, ...kids(n.content).split("\n")].map((l) => "> " + l).join("\n");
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
const PANEL_ALERT = { info: "NOTE", note: "IMPORTANT", success: "TIP", warning: "WARNING", error: "CAUTION" };
export function adfToMarkdown(adf) {
  if (!adf || typeof adf !== "object") return "";
  return block(adf).replace(/\n{3,}/g, "\n\n").trim();
}

// Every link in a piece of ADF, with its text: link marks, smart links and bare URLs in text.
function adfLinks(nodes, out = []) {
  let prev = null; // a link whose text changes style half way is several text nodes
  for (const n of nodes || []) {
    let cur = null;
    if (n.type === "text") {
      const href = n.marks?.find((m) => m.type === "link")?.attrs?.href;
      if (href && prev?.url === href) { prev.label += n.text || ""; continue; }
      if (href) out.push(cur = { url: href, label: n.text || "" });
      else for (const m of String(n.text || "").matchAll(/https?:\/\/[^\s<>()"']+/g)) out.push({ url: m[0].replace(/[.,;:]+$/, ""), label: "" });
    } else if (n.attrs?.url) out.push({ url: n.attrs.url, label: "" });
    prev = cur;
    if (n.content) adfLinks(n.content, out);
  }
  return out;
}
const plain = (nodes) => inline(nodes).replace(/[*`~]/g, "").trim();

// ---------- The document's sections ----------

// Both kinds of document become the same list of events: { level, name } opens a section (and closes those at its
// level or deeper), { close } only closes, and { links, text } is content of the open one. Real headings are levels
// 1-6; a short line right before a list, or all in bold, works as one too (level 7), and so does a list item that
// only names the list inside it (level 8 and up): teams write "Team" and "QA" in any of those ways.
const PSEUDO = 7, NESTED = 8, MAX_TITLE = 60;
const SPECIAL = [["links", /^(enlaces|links|fuentes|sources)\b/i], ["repos", /^(repos|repositorios|repositories)\b/i], ["context", /^(contexto|context)$/i]];
const special = (name) => SPECIAL.find(([, re]) => re.test(name))?.[0] || "";
const sectionName = (s) => String(s).replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}]+/u, "").replace(/[\s:：]+$/, "").slice(0, 100);
function assemble(events) {
  const heads = events.filter((e) => e.name && e.level < PSEUDO);
  // The document's own title (its only first-level heading, at the start) is not a section.
  const title = heads[0]?.level === 1 && heads.length > 1 && heads.filter((h) => h.level === 1).length === 1 && !special(heads[0].name) ? heads[0] : null;
  const hasLinks = events.some((e) => e.name && special(e.name) === "links");
  let open = [];
  const about = {}, repoText = [];
  for (const e of events) {
    if (e.name || e.close) {
      open = open.filter((o) => o.level < (e.level ?? e.close));
      if (e.name && e !== title) open.push(e);
      continue;
    }
    // The innermost special name says what this content is.
    const kind = open.map((o) => special(o.name)).filter(Boolean).pop() || "";
    if (kind === "repos") { repoText.push(e.text, ...e.links.map((l) => l.url)); continue; }
    // With an Enlaces heading, the introduction and the free text are only text.
    if (hasLinks && (kind === "context" || !open.length)) continue;
    const section = open.filter((o) => !special(o.name)).map((o) => o.name).join(" › ");
    for (const l of e.links) {
      const label = l.label.replace(/\s+/g, " ").trim().slice(0, 200);
      if (!Object.hasOwn(about, l.url)) about[l.url] = { section, label: /^https?:\/\//.test(label) ? "" : label };
    }
  }
  return { links: Object.keys(about), repos: reposIn(repoText.join("\n")), about };
}

const ADF_LIST = /^(bulletList|orderedList|taskList)$/, ADF_WRAP = /^(layoutSection|layoutColumn|bodiedExtension|panel|blockquote)$/;
function adfEvents(nodes, out = [], depth = 0) {
  (nodes || []).forEach((n, i) => {
    if (n.type === "heading") {
      const name = sectionName(plain(n.content));
      if (name) out.push({ level: n.attrs?.level || 2, name });
      const links = adfLinks(n.content);
      if (links.length) out.push({ links, text: "" });
    } else if (ADF_WRAP.test(n.type)) adfEvents(n.content, out, depth);
    else if (n.type === "expand" || n.type === "nestedExpand") {
      const name = sectionName(n.attrs?.title || "");
      if (name) out.push({ level: PSEUDO, name });
      adfEvents(n.content, out, depth);
      if (name) out.push({ close: PSEUDO });
    } else if (ADF_LIST.test(n.type)) {
      for (const item of n.content || []) {
        if (item.type !== "listItem") { out.push({ links: adfLinks([item]), text: block(item) }); continue; }
        const own = (item.content || []).filter((c) => !ADF_LIST.test(c.type)), inner = (item.content || []).filter((c) => ADF_LIST.test(c.type));
        const links = adfLinks(own), name = inner.length && !links.length ? sectionName(plain(own[0]?.content)) : "";
        out.push({ links, text: own.map((c) => block(c)).join("\n") });
        if (name) out.push({ level: NESTED + depth, name });
        adfEvents(inner, out, depth + 1);
        if (name) out.push({ close: NESTED + depth });
      }
    } else {
      const links = adfLinks([n]);
      if (n.type === "paragraph" && !links.length) {
        const texts = (n.content || []).filter((c) => c.type !== "text" || c.text.trim());
        const bold = texts.length > 0 && texts.every((c) => c.type === "text" && c.marks?.some((m) => m.type === "strong"));
        const last = plain(n.content).split("\n").filter((l) => l.trim()).pop() || "", name = sectionName(last);
        if (name && last.length <= MAX_TITLE && (bold || ADF_LIST.test(nodes[i + 1]?.type))) { out.push({ level: PSEUDO, name }); return; }
      }
      out.push({ links, text: block(n) });
    }
  });
  return out;
}
// A Confluence page → { links, repos, about: { url: { section, label } } }.
export const parseDoc = (adf) => assemble(adfEvents(adf?.content));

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
// Every link in Markdown text, with its text: [text](url), <url>, [ref]: url and bare URLs; images are left out. Relative links are
// resolved against `base` (the file's own GitHub URL), so "other.md" becomes that repo's blob URL.
function markdownLinks(lines, base) {
  const out = [];
  const add = (raw, label = "") => {
    const href = String(raw).trim().replace(/^<|>$/g, "");
    if (!href || href.startsWith("#") || /^(mailto|tel|data|javascript):/i.test(href)) return;
    let u;
    try { u = base ? new URL(href, base) : new URL(href); } catch { return; }
    if (u.protocol === "https:" || u.protocol === "http:") out.push({ url: u.href, label: mdPlain(label) });
  };
  for (const line of lines) {
    const text = line.replace(/`[^`]*`/g, "");
    const def = /^ {0,3}\[[^\]]+\]:\s*(\S+)/.exec(text);
    if (def) { add(def[1]); continue; }
    let rest = text;
    for (const m of text.matchAll(/(!?)\[([^\]]*)\]\(\s*(<[^>]*>|[^\s)]+)(?:\s+"[^"]*")?\s*\)/g)) {
      if (!m[1]) add(m[3], m[2]);
      rest = rest.replace(m[0], " ");
    }
    for (const m of rest.matchAll(/<(https?:\/\/[^>\s]+)>/g)) { add(m[1]); rest = rest.replace(m[0], " "); }
    for (const m of rest.matchAll(/https?:\/\/[^\s<>()"'\]]+/g)) add(m[0].replace(/[.,;:]+$/, ""));
  }
  return out;
}
// Same as parseDoc, for a Markdown document.
const MD_ITEM_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const mdIndent = (s) => s.replace(/\t/g, "    ").length;
export function parseMarkdown(md, base) {
  const lines = proseLines(md), events = [];
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const links = markdownLinks([line], base), content = { links, text: line };
    const h = HEADING_RE.exec(line);
    if (h) {
      const name = sectionName(mdPlain(h[2]));
      if (name) events.push({ level: h[1].length, name });
      if (links.length) events.push({ links, text: "" });
      return;
    }
    const next = MD_ITEM_RE.exec(lines.slice(i + 1).find((l) => l.trim()) || ""), item = MD_ITEM_RE.exec(line);
    if (item) {
      const level = NESTED + mdIndent(item[1]), name = sectionName(mdPlain(item[2]));
      events.push({ close: level }, content);
      if (name && !links.length && next && mdIndent(next[1]) > mdIndent(item[1])) events.push({ level, name });
      return;
    }
    const text = line.trim(), name = sectionName(mdPlain(text));
    const title = name && !links.length && text.length <= MAX_TITLE && !/^[|>]/.test(text) && (next || /^(\*\*|__)[^*_]+\1:?$/.test(text));
    events.push(title ? { level: PSEUDO, name } : content);
  });
  return assemble(events);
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

// → { kind: "confluence", id } | { kind: "confluence", tiny } | { kind: "folder", id, space } | { kind: "jira", key } | { kind: "github", owner, repo, ref, path }
//   | { kind: "link" } (anything else, Figma included: listed, never downloaded). Confluence and Jira only on the person's own site (none without Jira).
export function classify(url, site) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (site && u.hostname === site) {
    const page = /^\/wiki\/spaces\/[^/]+\/pages\/(?:edit-v2\/)?(\d{1,20})/.exec(u.pathname)?.[1] || (/^\/wiki\/pages\/viewpage\.action$/.test(u.pathname) && /^\d{1,20}$/.test(u.searchParams.get("pageId") || "") ? u.searchParams.get("pageId") : null);
    if (page) return { kind: "confluence", id: page };
    const dir = /^\/wiki\/spaces\/([^/]+)\/folder\/(\d{1,20})(?:\/|$)/.exec(u.pathname);
    if (dir) return { kind: "folder", id: dir[2], space: dir[1] };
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
  return { kind: "link" };
}

// ---------- The store: one folder per project ----------

export function createContext({ dir, atlassian, L = sourceL, fetchImpl = (...a) => fetch(...a), ghApi = ghApiDefault, onSync = () => {} }) {
  const state = new Map(); // project -> { inflight, checkedAt, error }
  const folder = (project) => path.join(dir, String(project).replace(/[^\w.-]/g, "_") + "-" + crypto.createHash("sha1").update(String(project)).digest("hex").slice(0, 6));
  const readIndex = (project) => { try { return JSON.parse(fs.readFileSync(path.join(folder(project), "index.json"), "utf8")); } catch { return null; } };
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, text.length > MAX_FILE ? text.slice(0, MAX_FILE) + "\n\n" + L("context.cut_original_longer") : text);
    fs.renameSync(tmp, file);
  };

  async function call(base, apiPath, cfg, opts = {}) {
    const r = await fetchImpl(base + apiPath, {
      method: opts.body ? "POST" : "GET",
      redirect: opts.redirect || "follow",
      headers: {
        Accept: "application/json",
        ...(cfg.token && cfg.email ? { Authorization: "Basic " + Buffer.from(`${cfg.email}:${cfg.token}`).toString("base64") } : {}),
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    if (opts.redirect === "manual") return r;
    if (r.status === 401) throw new Error(apiPath.startsWith("/wiki/")
      // Jira accepted this same account when it was connected: a 401 here means no Confluence on the site, or no access to it.
      ? L("context.confluence_doesnt_accept_account_401")
      : L("context.atlassian_rejects_token_check_jira"));
    if (r.status === 403) throw new Error(L("context.account_isnt_allowed_read_403"));
    if (r.status === 404) throw new Error(L("context.doesnt_exist_account_no_access"));
    if (r.status === 429) throw new Error(L("context.too_many_requests_429_retried"));
    if (!r.ok) throw new Error(L("context.answered_s", { s: r.status }));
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
  // A folder: its title and what is inside at any depth (the API goes 10 levels down), with pages to download and the
  // rest (whiteboards, databases…), which have no text to read, as links.
  async function folderItems(cfg, { id, space }) {
    const { title = "" } = await call(site(cfg), `/wiki/api/v2/folders/${id}`, cfg), found = [];
    let next = `/wiki/api/v2/folders/${id}/descendants?limit=250&depth=10`;
    for (let i = 0; i < 4 && next; i++) {
      const j = await call(site(cfg), next, cfg);
      found.push(...(j.results || []).filter((x) => x.type !== "folder" && /^\d{1,20}$/.test(x.id) && (!x.status || x.status === "current")));
      next = String(j._links?.next || "");
      if (!next.startsWith(`/wiki/api/v2/folders/${id}/descendants?`)) next = "";
    }
    return { title, items: found.map((x) => x.type === "page"
      ? { kind: "confluence", id: String(x.id), url: `${site(cfg)}/wiki/pages/viewpage.action?pageId=${x.id}`, title: x.title || "" }
      : { kind: "link", url: `${site(cfg)}/wiki/spaces/${space}/${/^[a-z]+$/.test(x.type) ? x.type : "embed"}/${x.id}`, title: x.title || "" }) };
  }
  const pageMd = (p) => `# ${p.title}\n\n${L("common.font")}: ${p.url} · ${L("context.version_v", { v: p.version })}${p.when ? " · " + p.when.slice(0, 10) : ""}\n\n${adfToMarkdown(p.adf)}\n`;

  // Jira: the linked issues and their children (an epic's tickets) in a single search.
  async function search(cfg, list) {
    const issues = [];
    let token;
    for (let i = 0; i < 20; i++) { // 100 per page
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
  // An epic by its level or type name (company-managed sites rename it), or any issue listed under an Epics section.
  const isEpic = (issue, section = "") => issue.fields?.issuetype?.hierarchyLevel > 0 || /^(epic|épica)$/i.test(issue.fields?.issuetype?.name || "") || /(^|› )(epics?|épicas?|epicas?)\b/iu.test(section);
  const jiraSig = ({ issue, children }) => crypto.createHash("sha1").update(JSON.stringify([issue?.fields?.updated, ...children.map((c) => [c.key, c.fields?.updated])])).digest("hex");
  function jiraMd(cfg, { issue, children }) {
    const f = issue.fields || {};
    const meta = [f.issuetype?.name, f.status?.name && L("context.status_s", { s: f.status.name }), f.assignee?.displayName && L("context.assigned_p", { p: f.assignee.displayName }), f.priority?.name && L("context.priority_p", { p: f.priority.name }), f.duedate && L("context.due_d", { d: f.duedate })].filter(Boolean).join(" · ");
    const rows = children.map((c) => `| ${c.key} | ${esc(c.fields?.summary || "")} | ${esc(c.fields?.status?.name || "")} | ${esc(c.fields?.assignee?.displayName || "")} |`);
    return `# ${issue.key} · ${f.summary || ""}\n\n${meta}\n${L("common.font")}: ${site(cfg)}/browse/${issue.key}\n\n` +
      (f.description ? `## ${L("common.description")}\n\n${adfToMarkdown(f.description)}\n\n` : "") +
      (children.length ? `## ${L("context.tickets_n", { n: children.length })}\n\n| ${L("context.key")} | ${L("common.title")} | ${L("context.status")} | ${L("context.assignee")} |\n| --- | --- | --- | --- |\n${rows.join("\n")}\n` : "");
  }

  // GitHub: Markdown files through `gh api` (the person's login). The version is the blob sha.
  async function ghCall(apiPath) {
    try { return await ghApi(apiPath); }
    catch (e) {
      const m = String(e.message || "");
      if (e.code === "ENOENT") throw new Error(L("context.install_github_cli_gh_sign"));
      if (/HTTP 404|Not Found/i.test(m)) throw new Error(L("context.doesnt_exist_account_no_access"));
      if (/HTTP 401|gh auth login|not logged/i.test(m)) throw new Error(L("context.github_doesnt_accept_session_run"));
      if (/HTTP 403/i.test(m)) throw new Error(L("context.account_isnt_allowed_read_403"));
      throw new Error(m || L("context.github_didnt_answer"));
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
    if (!j || Array.isArray(j) || j.type !== "file") throw new Error(L("context.github_link_isnt_file"));
    if (j.encoding !== "base64" || typeof j.content !== "string") throw new Error(L("context.file_too_big_read_over"));
    const text = Buffer.from(j.content, "base64").toString("utf8");
    const name = j.name || f.path.split("/").pop();
    return { ...f, title: markdownTitle(text, name), version: j.sha || null, text, url: ghWeb(f) };
  }
  // The file as it is, with where it comes from under its title.
  const ghMd = (g) => {
    const src = `${L("common.font")}: ${g.url} · ${L("context.version_v", { v: String(g.version || "?").slice(0, 7) })}`;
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
      if (!MD_FILE_RE.test(g.path)) throw new Error(L("context.github_file_isnt_markdown_md"));
      return { kind: "github", ...g };
    }
    let host = "";
    try { host = new URL(url).hostname; } catch {}
    if (!cfg) throw new Error(/(^|\.)atlassian\.net$/.test(host) ? L("context.connect_jira_first_confluence_uses") : L("context.link_isnt_confluence_page_markdown"));
    const src = classify(url, cfg.site);
    const id = src?.kind === "confluence" ? src.id || await resolveTiny(cfg, src.tiny) : null;
    if (!id) throw new Error(L("context.link_isnt_confluence_page_s", { s: cfg.site }));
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
    if (!doc || doc.format !== DOC_FORMAT || current == null || current !== doc.version || !fs.existsSync(path.join(base, "proyecto.md"))) {
      const d = await providers[main.kind].read(main, cfg);
      doc = { format: DOC_FORMAT, kind: main.kind, ...(d.id && { id: d.id }), title: d.title, version: d.version, url: d.url, links: d.links, repos: d.repos, about: d.about };
      write(path.join(base, "proyecto.md"), d.markdown);
    }

  // 2. What it links to.
    let omitted = 0;
    const seen = new Set(), mainKey = main.kind === "github" ? ghKey(main) : null;
    // Links → the sources to check, each with its section and text. `only` keeps some kinds (the team's pages follow
    // only pages, folders and Markdown files: the rest is already a link inside their skill).
    async function collect(links, about, { prefix = "", only = null, via } = {}) {
      const wanted = [];
      const sectionOf = (link) => [prefix, about[link]?.section].filter(Boolean).join(" › ");
      const room = () => Math.max(0, MAX_ITEMS - seen.size - wanted.length);
      const direct = new Set(links.map((l) => classify(l, cfg?.site)).filter((c) => c?.kind === "confluence" && c.id).map((c) => c.id));
      for (const link of links) {
        const c = classify(link, cfg?.site);
        if (!c || (only && !only.has(c.kind))) continue;
        const extra = { section: sectionOf(link), ...(via && { via }) };
        if (c.kind === "folder") {
          let inside;
          try {
            const f = await folderItems(cfg, c);
            inside = f.items.map((i) => ({ ...i, ...extra, folder: link, label: i.title, section: [extra.section, f.title].filter((x, n, all) => x && (n === 0 || x !== all[0].split(" › ").pop())).join(" › ") }));
          } catch (e) {
            // It can't be listed now: say it, and keep the pages it had.
            inside = [{ kind: "folder", id: c.id, url: link, ...extra, error: e.message }, ...(prev?.items || []).filter((i) => i.folder === link).map((i) => ({ ...i, label: i.title }))];
          }
          // A page the document also links on its own goes where that link is.
          inside = inside.filter((i) => i.kind !== "confluence" || !direct.has(i.id));
          const n = room();
          omitted += Math.max(0, inside.length - n);
          wanted.push(...inside.slice(0, n));
          continue;
        }
        if (!room()) { omitted++; continue; }
        const label = about[link]?.label || "";
        if (c.kind === "confluence" && c.tiny) {
          const known = old.get(link);
          const id = known?.id || await resolveTiny(cfg, c.tiny).catch(() => null);
          if (id) wanted.push({ kind: "confluence", id, url: link, label, ...extra });
          else if (!only || only.has("link")) wanted.push({ kind: "link", url: link, label, ...extra });
        } else wanted.push({ ...c, url: link, label, ...extra });
      }
      // Each source once, where it is first linked; never the document itself.
      return wanted.filter((w) => {
        const k = w.kind + (w.kind === "github" ? ghKey(w) : w.id || w.key || w.url);
        if (seen.has(k) || (w.kind === "confluence" && w.id === mainId) || (w.kind === "github" && ghKey(w) === mainKey)) return false;
        seen.add(k); return true;
      });
    }

    // Downloads what changed, a few at a time, in the document's order, each with its section and (when it has no
    // title of its own) its text there.
    async function fetchAll(items) {
      const missing = items.filter((i) => i.kind === "confluence" && !vers.has(i.id)).map((i) => i.id);
      if (cfg) for (const [k, v] of await versions(cfg, missing)) vers.set(k, v);
      for (const [k, v] of await ghVersions(items.filter((i) => i.kind === "github" && !ghVers.has(ghKey(i))))) ghVers.set(k, v);

      const jiraKeys = items.filter((i) => i.kind === "jira").map((i) => i.key);
      let jiraData = new Map(), jiraErr = "";
      try { jiraData = await jiraIssues(cfg, jiraKeys); } catch (e) { jiraErr = e.message; }

      const one = async (it) => {
        const was = old.get(it.url);
        try {
          if (it.kind === "confluence") {
            const file = `confluence/${it.id}.md`;
            if (was?.file === file && was.version != null && vers.get(it.id) === was.version && fs.existsSync(path.join(base, file))) return was;
            const p = await page(cfg, it.id);
            write(path.join(base, file), pageMd(p));
            return { kind: "confluence", id: it.id, url: it.url, title: p.title, version: p.version, file };
          }
          if (it.kind === "jira") {
            if (jiraErr) throw new Error(jiraErr);
            const d = jiraData.get(it.key);
            if (!d?.issue) throw new Error(d?.error || L("context.doesnt_exist_account_no_access"));
            const file = `jira/${it.key}.md`, sig = jiraSig(d);
            if (was?.file !== file || was.version !== sig || !fs.existsSync(path.join(base, file))) write(path.join(base, file), jiraMd(cfg, d));
            return { kind: "jira", key: it.key, url: it.url, title: `${it.key} · ${d.issue.fields?.summary || ""}`, version: sig, file, children: d.children.length, ...(isEpic(d.issue, it.section) && { epic: true }), ...(d.issue.fields?.status?.statusCategory?.key === "done" && { done: true }) };
          }
          if (it.kind === "github") {
            const file = ghLocal(it), sha = ghVers.get(ghKey(it));
            if (was?.file === file && was.version != null && sha === was.version && fs.existsSync(path.join(base, file))) return was;
            const g = await ghFile(it);
            write(path.join(base, file), ghMd(g));
            return { kind: "github", owner: it.owner, repo: it.repo, ref: it.ref, path: it.path, url: it.url, title: g.title, version: g.version, file };
          }
          if (it.kind === "folder") throw new Error(it.error);
          return { kind: "link", url: it.url };
        } catch (e) {
          // Keep the copy we had: stale with a warning is better than nothing.
          return { ...(was || { kind: it.kind, url: it.url }), error: e.message };
        }
      };
      const out = [];
      for (let i = 0; i < items.length; i += PARALLEL) {
        const some = items.slice(i, i + PARALLEL), got = await Promise.all(some.map(one));
        for (const [n, { error, section: _, folder: __, via: ___, ...r }] of got.entries()) {
          const it = some[n];
          out.push({ ...r, title: (r.file && r.title) || it.label || r.url, ...(it.section && { section: it.section }), ...(it.folder && { folder: it.folder }), ...(it.via && { via: it.via }), ...(error && { error }) });
        }
      }
      return out;
    }

    const out = await fetchAll(await collect(doc.links, doc.about));
    // The team's pages (those under its Team section) bring what they link to, one level more: the team document's
    // folder of skills, its other pages. Each one goes under the team page's section, so it becomes a skill too.
    const teamLinked = [];
    for (const i of out.filter((x) => x.file && !x.folder && (x.kind === "confluence" || x.kind === "github") && TEAM_SECTION_RE.test(x.section || ""))) {
      let text = "";
      try { text = fs.readFileSync(path.join(base, i.file), "utf8"); } catch { continue; }
      // Without its title and source line (the panel's own, not the page's).
      const d = parseMarkdown(text.replace(/^\s*# [^\n]*\n+[^\n]*\n/, ""), i.url);
      teamLinked.push(...await collect(d.links, d.about, { prefix: i.section, only: TEAM_FOLLOW, via: i.url }));
    }
    out.push(...await fetchAll(teamLinked));
    // 3. Files that are no longer linked go away.
    const keep = new Set(["proyecto.md", "index.json", "INDEX.md", ...out.map((i) => i.file).filter(Boolean)]);
    for (const sub of ["confluence", "jira", "github", "figma"]) {
      let names = [];
      try { names = fs.readdirSync(path.join(base, sub)); } catch {}
      for (const n of names) if (!keep.has(`${sub}/${n}`)) fs.rmSync(path.join(base, sub, n), { force: true });
    }
    const index = { source: url, doc, items: out, ...(omitted && { omitted }), checkedAt: Date.now() };
    write(path.join(base, "INDEX.md"), indexMd(base, index));
    write(path.join(base, "index.json"), JSON.stringify(index, null, 1));
    return index;
  }

  // Items grouped by their section of the document, in its order; those without one go first.
  function bySection(items) {
    const m = new Map([["", []]]);
    for (const i of items) { const k = i.section || ""; if (!m.has(k)) m.set(k, []); m.get(k).push(i); }
    return [...m].filter(([, list]) => list.length);
  }
  // The map of the local copy: every file with its size and its headings, to know where to look before reading.
  function indexMd(base, idx) {
    const kind = { confluence: "Confluence", jira: "Jira", github: "GitHub" };
    const entry = (file, title, what) => {
      let text = "";
      try { text = fs.readFileSync(path.join(base, file), "utf8"); } catch {}
      const heads = [...text.matchAll(/^(#{2,3}) (.+)$/gm)].slice(0, OUTLINE).map((m) => `${m[1] === "###" ? "    " : "  "}- ${m[2].trim()}`);
      return `- ${file} — ${title} (${what}, ${Math.max(1, Math.round(text.length / 1000))} k)` + (heads.length ? "\n" + heads.join("\n") : "");
    };
    const groups = bySection(idx.items.filter((i) => i.file)).map(([name, list]) => (name ? `\n### ${name}\n\n` : "") + list.map((i) => entry(i.file, i.title, kind[i.kind] + (i.children ? `, ${i.children} tickets` : ""))).join("\n"));
    const others = idx.items.filter((i) => !i.file).map((i) => `- ${i.title && i.title !== i.url ? `${i.title}: ` : ""}${i.url}${i.section ? ` (${i.section})` : ""}`);
    return `# ${idx.doc.title}\n\n${L("common.font")}: ${idx.doc.url}\n` + (idx.doc.repos.length ? `Repos: ${idx.doc.repos.join(", ")}\n` : "") +
      `\n## ${L("context.files")}\n\n${[entry("proyecto.md", idx.doc.title, L("context.project_document")), ...groups].join("\n")}\n` + (others.length ? `\n## ${L("context.other_links_not_downloaded")}\n\n${others.join("\n")}\n` : "");
  }

  // One check at a time per project; callers share the one in flight.
  function sync(project, url, { force = false } = {}) {
    const st = state.get(project) || {};
    // A check of another document (the link just changed) finishes first; then this one.
    if (st.inflight && st.url !== url) return st.inflight.catch(() => {}).then(() => sync(project, url, { force }));
    if (st.inflight) return st.inflight;
    st.url = url;
    st.inflight = syncNow(project, url, force)
      .then((idx) => { st.checkedAt = idx.checkedAt; st.error = ""; try { onSync(project); } catch (e) { console.error("onSync", e); } return idx; })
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

  // What a link to a Confluence folder would bring: its title and how many pages.
  async function previewFolder(url) {
    const cfg = atlassian() || null, c = classify(url, cfg?.site);
    if (c?.kind !== "folder") throw new Error(L("context.doesnt_exist_account_no_access"));
    const f = await folderItems(cfg, c);
    return { title: f.title, pages: f.items.filter((i) => i.kind === "confluence").length };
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
    previewFolder,
    readDoc,
    // Before a task starts: a check unless one just happened, waiting at most `wait` ms (then the local copy is used).
    async fresh(project, url, wait = 10_000) {
      const st = state.get(project);
      if (!st?.inflight && st?.checkedAt && Date.now() - st.checkedAt < FRESH_MS && !st.error) return { ok: true };
      let timer;
      const late = new Promise((r) => (timer = setTimeout(() => r({ ok: false, error: githubFile(url) ? L("context.github_slow_answer") : L("context.confluence_slow_answer") }), wait)));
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
        repos: idx?.doc?.repos || [], omitted: idx?.omitted || 0,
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
        { file: "INDEX.md", title: L("context.index"), kind: "index", url: "", size: size("INDEX.md") },
        { file: "proyecto.md", title: idx.doc.title, kind: idx.doc.kind || "confluence", url: idx.doc.url, size: size("proyecto.md") },
        ...idx.items.filter((i) => i.file).map((i) => ({ file: i.file, title: i.title, kind: i.kind, url: i.url, size: size(i.file), ...(i.children && { children: i.children }), ...(i.section && { section: i.section }) })),
      ];
      return {
        title: idx.doc.title, url: idx.doc.url, repos: idx.doc.repos || [], checkedAt: idx.checkedAt, folder: base, files: list,
        others: idx.items.filter((i) => !i.file).map((i) => ({ url: i.url, title: i.title || "", error: i.error || "", section: i.section || "" })),
      };
    },
    // The epics the document links, in its order; one that can't be read is among the failing links instead.
    epics(project) {
      return (readIndex(project)?.items || []).filter((i) => i.kind === "jira" && i.epic && i.key && !i.error).map((i) => i.key);
    },
    // The pages under its Team section, from the local copy: the team's document and its other pages.
    teamPages(project) {
      return (readIndex(project)?.items || []).filter((i) => i.file && (i.kind === "confluence" || i.kind === "github") && TEAM_SECTION_RE.test(i.section || "")).flatMap((i) => {
        try { return [{ file: i.file, url: i.url, title: i.title, section: i.section, version: String(i.version ?? ""), markdown: fs.readFileSync(path.join(folder(project), i.file), "utf8") }]; } catch { return []; }
      });
    },
    // One file of the local copy, only one that the index lists (never a path from outside).
    read(project, file) {
      const known = this.files(project)?.files.some((f) => f.file === file);
      if (!known) throw new Error(L("context.file_not_context"));
      return fs.readFileSync(path.join(folder(project), file), "utf8");
    },
    // What Claude is told when a task starts: where things are, not what they say (a few hundred tokens at most).
    // `skip`: files it already has another way (the team's pages, as skills); INDEX.md still lists them.
    briefing(project, skip = []) {
      const idx = readIndex(project);
      const base = folder(project);
      if (!idx || !fs.existsSync(path.join(base, "proyecto.md"))) return "";
      const kind = { confluence: "Confluence", jira: "Jira", github: "GitHub" };
      const files = idx.items.filter((i) => i.file && !skip.includes(i.file));
      // Every section shows up, however many files there are: each gets its share of the lines.
      const groups = bySection(files), share = Math.max(1, Math.floor(BRIEF_FILES / Math.max(1, groups.length)));
      const max = files.length > BRIEF_FILES ? share : BRIEF_FILES;
      const list = groups.slice(0, BRIEF_FILES).flatMap(([name, items]) => [
        ...(name ? [`${name}:`] : []),
        ...items.slice(0, max).map((i) => `- ${i.file} — ${i.title} (${kind[i.kind]})${i.error ? " ⚠ copia antigua" : ""}`),
        ...(items.length > max ? [`- … y ${items.length - max} más en INDEX.md`] : []),
      ]);
      const others = idx.items.filter((i) => !i.file).length;
      return `# Contexto compartido del proyecto\n\n` +
        `Este proyecto tiene un documento compartido por el equipo: «${idx.doc.title}» (${idx.doc.url}). ` +
        `El panel lo descarga con lo que enlaza y lo mantiene al día en ${base} (comprobado al empezar esta sesión). ` +
        `No lo leas entero de entrada: cuando la tarea necesite contexto del proyecto (requisitos, diseño, decisiones, épicas, cómo probar), ` +
        `mira INDEX.md, que lista cada fichero con sus secciones, y lee solo lo que haga falta. ` +
        `Úsalo antes que Confluence, Jira o GitHub por MCP o por la web; para lo que no esté aquí, ve a la fuente.\n\n` +
        (idx.doc.repos.length ? `Repos del proyecto: ${idx.doc.repos.join(", ")}.\n` : "") +
        `Ficheros: proyecto.md (el documento), INDEX.md (el mapa)${list.length ? ",\n" + list.join("\n") : "."}` +
        (others ? `\n\nEl documento tiene otros enlaces que no se descargan (${others}; Figma, Google Docs…): están en INDEX.md, en «${L("context.other_links_not_downloaded")}». Si la tarea necesita uno y tienes un conector para leerlo, ábrelo.` : "");
    },
    // A review of the local copy for the people who keep the document: what may be missing, what may be left over, and
    // what is too short or too long. Only the index and the files on disk: no requests, no AI.
    // `skip` is the briefing's (what Claude gets is measured as it is sent).
    review(project, skip = []) {
      const idx = readIndex(project);
      if (!idx) return null;
      const base = folder(project);
      const text = (f) => { try { return fs.readFileSync(path.join(base, f), "utf8"); } catch { return ""; } };
      const tokens = (chars) => Math.round(chars / 4);
      const files = [{ file: "proyecto.md", title: idx.doc.title }, ...idx.items.filter((i) => i.file)].map((i) => ({ ...i, chars: text(i.file).length }));
      const out = [];
      const add = (kind, level, msg, file) => out.push({ kind, level, text: msg, ...(file && { file }) });

      // Missing: links that can't be read, what is usual in a project and isn't there, what didn't fit.
      for (const i of idx.items.filter((x) => x.error)) add("falta", "warn", L("context.couldnt_download_t_e", { t: i.title, e: i.error }), i.file);
      if (idx.omitted) add("falta", "warn", L("context.n_links_go_past_limit", { n: idx.omitted, m: MAX_ITEMS }));
      const words = [...idx.items.map((i) => `${i.section || ""} ${i.title || ""}`), idx.doc.title].join("\n");
      for (const a of AREAS) if (!a.re.test(words)) add("falta", "warn", L("context.nothing_about_no_section_page", { a: L(a.name) }));
      if (!idx.items.some((i) => i.kind === "jira" && i.epic)) add("falta", "warn", L("context.links_no_jira_epic"));
      if (!(idx.doc.repos || []).length) add("falta", "warn", L("context.doesnt_say_which_repos_project"));
      const listed = idx.items.filter((i) => !i.file && !i.error).length;
      if (listed) add("falta", "info", L("context.n_links_arent_downloaded_figma", { n: listed }));

      // Left over: drafts and old pages, closed epics, the same page twice.
      for (const i of idx.items.filter((x) => x.file && LEFTOVER_RE.test(x.title || ""))) add("sobra", "warn", L("context.t_looks_like_draft_old", { t: i.title }), i.file);
      for (const i of idx.items.filter((x) => x.kind === "jira" && x.done && x.file)) add("sobra", "info", L("context.t_closed_still_needed", { t: i.title }), i.file);
      const byTitle = new Map();
      for (const i of files) { const k = String(i.title || "").trim().toLowerCase(); if (k) byTitle.set(k, [...(byTitle.get(k) || []), i]); }
      for (const [, same] of byTitle) if (same.length > 1) add("sobra", "warn", L("context.there_n_pages_same_title", { t: same[0].title, n: same.length }), same[1].file);

      // Size: pages that say almost nothing, pages too long to read whole, pages cut.
      for (const i of files) {
        if (i.chars > MAX_FILE) add("largo", "warn", L("context.t_cut_goes_past_k", { t: i.title, k: MAX_FILE / 1000 }), i.file);
        else if (i.chars > LONG_FILE) add("largo", "warn", L("context.t_very_long_n_k", { t: i.title, n: Math.round(tokens(i.chars) / 1000) }), i.file);
        else if (i.chars < SHORT_FILE) add("corto", "warn", L("context.t_almost_no_text_may", { t: i.title }), i.file);
      }
      const downloaded = idx.items.filter((i) => i.file).length;
      if (downloaded < 3) add("corto", "warn", L("context.document_links_very_little_n", { n: downloaded }));
      if (downloaded > BRIEF_FILES) add("largo", "info", L("context.links_n_files_map_claude", { n: downloaded, m: BRIEF_FILES }));

      const total = files.reduce((s, i) => s + i.chars, 0);
      const biggest = files.reduce((a, b) => (b.chars > a.chars ? b : a), files[0]);
      return {
        files: files.length, tokens: tokens(total), briefTokens: tokens(this.briefing(project, skip).length), indexTokens: tokens(text("INDEX.md").length),
        biggest: { file: biggest.file, title: biggest.title, tokens: tokens(biggest.chars) },
        issues: out,
      };
    },
  };
}
