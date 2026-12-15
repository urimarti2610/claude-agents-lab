// The page the browser gets: index.html with each "@include web/…" line replaced by that file,
// "@i18n" by the texts of every language and {{keys}} in the markup by their text, as one response.
// The pieces in web/js are one classic script (they share their top-level names), in the order index.html lists them.
//
// `node server/page.mjs 5321` says which file and line is line 5321 of the page, for an error in the browser's console.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fillMarkup, pageScript } from "../i18n/index.mjs";

const PANEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INCLUDE = /^(?:\/\*|<!--|\/\/) @include (web\/[\w/-]+\.(?:css|html|js))(?: \*\/| -->)?\n/gm;

export const includes = (dir = PANEL) => [...fs.readFileSync(path.join(dir, "index.html"), "utf8").matchAll(INCLUDE)].map((m) => m[1]);

export function pageHtml(dir = PANEL) {
  return fs.readFileSync(path.join(dir, "index.html"), "utf8").replace(INCLUDE, (_, file) => { const t = fs.readFileSync(path.join(dir, file), "utf8"); return file.endsWith(".html") ? fillMarkup(t) : t; })
    .replace(/^\/\/ @i18n\n/m, () => pageScript());
}

// Line of the page -> { file, line } in the sources.
export function whereIs(line, dir = PANEL) {
  let at = 1, own = 1;
  for (const text of fs.readFileSync(path.join(dir, "index.html"), "utf8").split("\n")) {
    const file = [...(text + "\n").matchAll(INCLUDE)][0]?.[1];
    const n = file ? fs.readFileSync(path.join(dir, file), "utf8").split("\n").length - 1 : 1;
    if (line < at + n) return file ? { file, line: line - at + 1 } : { file: "index.html", line: own };
    at += n; own++;
  }
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = whereIs(Number(process.argv[2]));
  console.log(r ? `${r.file}:${r.line}` : "No such line");
}
