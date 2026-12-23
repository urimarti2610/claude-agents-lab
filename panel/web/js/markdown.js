// Small, safe markdown (text nodes only): code fences, headings, lists, inline code, bold.
// Inline markdown: `code`, **bold**, [text](url) and bare URLs. Only http(s)/mailto links, opened outside the panel.
const SAFE_URL = /^(https?:\/\/|mailto:)/i;
function linkOrText(href, text) {
  return SAFE_URL.test(href) ? extLink(href, text, "mdlink") : document.createTextNode(text);
}
// File paths in a reply ("panel/server.mjs:554", `index.html`, `~/x/y.md#L12`) open in VS Code.
const FILE_EXT = /\.(?:md|mdx|js|mjs|cjs|ts|mts|cts|tsx|jsx|json|jsonc|html?|css|scss|sass|less|py|pyi|sh|bash|zsh|fish|ya?ml|toml|go|rs|java|kt|kts|swift|rb|php|c|h|cc|cpp|hpp|cs|m|mm|txt|lock|env|sql|vue|svelte|astro|xml|ini|cfg|conf|gradle|ipynb|csv|tsv|svg|webmanifest|dart|lua|r|pl|ex|exs|erl|tf|hcl|proto|graphql|gql|prisma|gitignore|dockerignore|npmrc|nvmrc|editorconfig|log|patch|diff|plist|properties)$/i;
const FILE_NAMES = /^(?:Makefile|Dockerfile|Containerfile|LICENSE|Gemfile|Procfile|Justfile|Rakefile|Brewfile|Vagrantfile)$/;
const FILE_RE = /^((?:~|\.{1,2})?\/?(?:[\w.@+-]+\/)*[\w.@+-]+)(?::(\d+)(?:-\d+)?(?::\d+)?|#L(\d+)(?:-L?\d+)?)?$/;
function fileRef(s) {
  const m = s.match(FILE_RE);
  if (!m) return null;
  const base = m[1].split("/").pop();
  return FILE_EXT.test(base) || FILE_NAMES.test(base) ? { file: m[1], line: +(m[2] || m[3] || 0) } : null;
}
function openInVSCode(file, line) {
  const id = current?.id;
  if (!id) return;
  api(`/api/chats/${id}/vscode`, { file, line }).then(() => toast(L("common.opening_vs_code"), 2500, "info"), (e) => toast(e.message, 6000, "error"));
}
function fileLink(text, ref, asCode) {
  const b = el("button", "fileref" + (asCode ? " incode" : "")); b.type = "button";
  b.title = L("common.open_vs_code") + (ref.line ? " · " + L("common.line_n", { n: ref.line }) : "");
  b.append(asCode ? el("code", null, text) : document.createTextNode(text), oct("link-external", "vsc-ic"));
  b.onclick = (ev) => { ev.stopPropagation(); openInVSCode(ref.file, ref.line); };
  return b;
}
function inline(p, text) {
  // Bare paths need a folder ("src/a.js"); a lone "Node.js" in a sentence is not a file.
  for (const tok of text.split(/(`[^`]+`|\*\*[^*]+\*\*|(?<![\w*])\*(?![\s*])[^*\n]+?(?<!\s)\*(?![\w*])|\[[^\]\n]+\]\([^)\s]+\)|https?:\/\/[^\s<>"'`]+|(?<![\w\/.~-])(?:~|\.{1,2})?\/?(?:[\w.@+-]+\/)+[\w.@+-]+\.[A-Za-z]\w{0,11}(?::\d+(?:-\d+)?(?::\d+)?|#L\d+(?:-L?\d+)?)?)/)) {
    if (!tok) continue;
    let m, ref;
    if (tok.length > 1 && tok.startsWith("`") && tok.endsWith("`")) {
      const code = tok.slice(1, -1);
      p.append((ref = fileRef(code.trim())) ? fileLink(code, ref, true) : el("code", null, code));
    }
    else if (!/^(`|\*\*|\[|https?:)/i.test(tok) && (ref = fileRef(tok))) p.append(fileLink(tok, ref, false));
    else if (tok.length > 3 && tok.startsWith("**") && tok.endsWith("**")) inline(p.appendChild(el("b")), tok.slice(2, -2));
    else if (tok.length > 2 && /^\*[^*]/.test(tok) && /[^*]\*$/.test(tok)) inline(p.appendChild(el("i")), tok.slice(1, -1));
    else if ((m = tok.match(/^\[([^\]\n]+)\]\(([^)\s]+)\)$/))) p.append(linkOrText(m[2], m[1]));
    else if (/^https?:\/\//i.test(tok)) {
      // Punctuation right after a URL ("…/123)." or "…/pull/4,") belongs to the sentence.
      let url = tok;
      const count = (s, c) => s.split(c).length - 1;
      while (/[.,;:!?\]]$/.test(url) || (url.endsWith(")") && count(url, ")") > count(url, "("))) url = url.slice(0, -1);
      p.append(linkOrText(url, url));
      if (url.length < tok.length) p.append(document.createTextNode(tok.slice(url.length)));
    } else p.append(document.createTextNode(tok));
  }
  return p;
}
// Code blocks get Copy; shell ones also "A la consola": typed into this task's console, not run.
const SHELL_LANGS = new Set(["sh", "bash", "zsh", "shell", "console", "shell-session"]);
function codeBlock(code, lang) {
  const box = el("div", "codeblk" + (lang ? "" : " plain"));
  const pre = el("pre"); pre.append(el("code", null, code));
  const bar = el("div", "codebar");
  const copy = el("button", "btn sm", L("common.copy")); copy.type = "button";
  copy.onclick = () => navigator.clipboard.writeText(code).then(() => toast(L("common.copied")), () => toast(L("common.could_not_copy"), "error"));
  // Untagged blocks are usually commands too: short, and not code (no line ending in { } ;).
  // A lone URL or path (file:///…, https://…, ~/a/b.png) is something to open or copy, not to run.
  const lonePath = /^(?:[a-z][\w+.-]*:\/\/|~?\/)\S*$/i.test(code.trim());
  const looksLikeCommand = !lang && !lonePath && code.trim() && code.trim().split("\n").length <= 6 && !/[{};]\s*$/m.test(code);
  if (SHELL_LANGS.has(lang) || looksLikeCommand) {
    // Drop prompt marks ("$ ") that some answers put before each command.
    const cmd = code.split("\n").map((l) => l.replace(/^\s*\$\s+/, "")).join("\n").trim();
    const go = el("button", "btn sm"); go.type = "button"; go.title = L("common.types_into_tasks_console_without");
    go.append(oct("terminal"), document.createTextNode(L("common.console")));
    go.onclick = () => typeInConsole(cmd);
    bar.append(go);
  }
  bar.prepend(el("span", "lang", lang || (SHELL_LANGS.has(lang) || looksLikeCommand ? L("common.command") : lonePath ? (/^[a-z]+:\/\//i.test(code.trim()) ? "url" : L("common.path")) : "")));
  bar.append(copy);
  box.append(bar, pre);
  return box;
}
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
// "| a | b \| c |" -> ["a", "b | c"]
const cells = (row) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
// Fenced code blocks first, line by line (a ``` line opens, the next ``` line of the same length or longer closes),
// so text after a block is never taken for code; the rest goes through the block parser below.
function renderMarkdown(text) {
  const root = el("div", "md"), lines = text.split("\n");
  let buf = [];
  const flush = () => { if (buf.length) mdBlocks(root, buf.join("\n")); buf = []; };
  for (let n = 0; n < lines.length; n++) {
    const m = lines[n].match(/^(\s*)(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/);
    if (!m) { buf.push(lines[n]); continue; }
    flush();
    const ind = m[1].length, close = new RegExp(`^\\s*${m[2][0] === "`" ? "`" : "~"}{${m[2].length},}\\s*$`), code = [];
    for (n++; n < lines.length && !close.test(lines[n]); n++) code.push(lines[n].slice(Math.min(ind, lines[n].search(/\S|$/))));
    root.append(codeBlock(code.join("\n"), m[3].toLowerCase()));
  }
  flush();
  return root;
}
function mdBlocks(root, chunk) {
  let list = null, para = [];
  const flushPara = () => { if (para.length) { root.append(inline(el("p"), para.join("\n"))); para = []; } };
  const lines = chunk.split("\n");
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    // Table: a "| a | b |" row followed by a "|---|:---:|" row.
    if (/^\s*\|.*\|\s*$/.test(line) && TABLE_SEP.test(lines[n + 1] || "")) {
      flushPara(); list = null;
      const aligns = cells(lines[n + 1]).map((c) => (/^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : ""));
      const wrap = el("div", "mdtable"), table = el("table"), thead = el("thead"), tbody = el("tbody");
      const row = (text, tag) => {
        const tr = el("tr");
        cells(text).forEach((c, k) => { const td = inline(el(tag), c); if (aligns[k]) td.style.textAlign = aligns[k]; tr.append(td); });
        return tr;
      };
      thead.append(row(line, "th"));
      n += 2;
      while (n < lines.length && /^\s*\|/.test(lines[n])) tbody.append(row(lines[n++], "td"));
      n--;
      table.append(thead, tbody); wrap.append(table); root.append(wrap);
      continue;
    }
    // Quote: consecutive "> " lines, whose inside is Markdown again (paragraphs, lists, even nested quotes).
    if (/^\s*>/.test(line)) {
      flushPara(); list = null;
      const inner = [];
      while (n < lines.length && /^\s*>/.test(lines[n])) inner.push(lines[n++].replace(/^\s*> ?/, ""));
      n--;
      // A GitHub alert ("> [!WARNING]", also a Jira panel) keeps its colour; the marker itself is not shown.
      const alert = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(inner[0] || "");
      if (alert) inner.shift();
      const bq = el("blockquote", alert ? "md-alert " + alert[1].toLowerCase() : null); bq.append(...renderMarkdown(inner.join("\n")).childNodes); root.append(bq);
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flushPara(); list = null; root.append(el("hr")); continue; }
    const li = line.match(/^\s*(?:[-*]|(\d+)\.)\s+(.*)$/);
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (li) { flushPara(); const tag = li[1] ? "ol" : "ul"; if (!list || list.tagName.toLowerCase() !== tag) { list = el(tag); if (li[1] && li[1] !== "1") list.start = Number(li[1]); root.append(list); } list.append(inline(el("li"), li[2])); continue; }
    list = null;
    if (h) { flushPara(); root.append(inline(el("h" + Math.min(6, h[1].length + 1)), h[2])); continue; } // "#" is h2: a view's own title is the h1/h2 above it
    if (!line.trim()) { flushPara(); continue; }
    para.push(line);
  }
  flushPara();
}


// Every external link (chat, GitHub, Jira…) opens in the default browser through the server;
// if that fails, the normal new window.
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[href]");
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!/^https?:/i.test(a.href) || new URL(a.href).origin === location.origin) return;
  if (ON_PHONE) { a.target = "_blank"; a.rel = "noopener noreferrer"; return; } // here, not on the computer
  e.preventDefault();
  e.stopPropagation();
  api("/api/open", { url: a.href }).catch(() => window.open(a.href, "_blank", "noopener"));
}, true); // capture: runs before any row/button handler can swallow the click
