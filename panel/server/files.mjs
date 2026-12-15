// Files pasted into messages and files tasks leave behind (screenshots, QA and status folders), and deleting the old ones.
import fs from "node:fs";
import path from "node:path";
import { chats } from "./chats.mjs";
import { ESTADO_DIR, EVIDENCE, IMAGE_TYPES, QA_DIR, UPLOADS } from "./config.mjs";

// A path the panel itself saved in UPLOADS, or null (no path tricks to read other files).
export function uploadPath(p) {
  const abs = path.resolve(UPLOADS, String(p || ""));
  if (!abs.startsWith(UPLOADS + path.sep)) return null;
  try { return fs.statSync(abs).isFile() ? abs : null; } catch { return null; }
}
export function attachmentsOf(list) {
  return (Array.isArray(list) ? list : []).slice(0, 20).map(uploadPath).filter(Boolean).map((p) => {
    const ext = path.extname(p).toLowerCase();
    return { path: p, name: path.basename(p), size: fs.statSync(p).size, image: !!IMAGE_TYPES[ext] };
  });
}
// Upload folders (one per attached file) that no open task mentions. One no task mentions at all (attached but
// never sent) waits a day, in case it is about to be sent.
export function purgeUploads() {
  const dirsOf = (list) => new Set(list.flatMap((c) => c.log || []).flatMap((e) => e.files || []).map((f) => path.dirname(String(f.path || ""))));
  const open = dirsOf([...chats.values()].filter((c) => !c.archived)), any = dirsOf([...chats.values()]);
  purgeEvidence(); // first: it must run even when there is no uploads folder yet
  purgeEstado();
  let n = 0;
  let names = [];
  try { names = fs.readdirSync(UPLOADS); } catch { return 0; }
  for (const name of names) {
    const dir = path.join(UPLOADS, name);
    if (open.has(dir)) continue;
    try {
      if (!any.has(dir) && Date.now() - fs.statSync(dir).mtimeMs < 86400000) continue;
      fs.rmSync(dir, { recursive: true, force: true }); n++;
    } catch {}
  }
  return n;
}
// Screenshots of archived (or gone) tasks.
function purgeEvidence() {
  let names = [];
  try { names = fs.readdirSync(EVIDENCE); } catch {}
  for (const id of names) {
    const c = chats.get(id);
    if (c && !c.archived) continue;
    try { fs.rmSync(path.join(EVIDENCE, id), { recursive: true, force: true }); } catch {}
  }
  // QA folders: kept while their task is open; one no task uses (gathered but never started) waits a day.
  const used = new Map([...chats.values()].filter((c) => c.qa).map((c) => [c.qa, c]));
  try { names = fs.readdirSync(QA_DIR); } catch { names = []; }
  for (const id of names) {
    const c = used.get(id), dir = path.join(QA_DIR, id);
    try {
      if (c ? !c.archived : Date.now() - fs.statSync(dir).mtimeMs < 86400000) continue;
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

// "Estado del proyecto" folders: kept while their task is open; one no task uses (prepared but never started) waits a day.
function purgeEstado() {
  const used = new Map([...chats.values()].filter((c) => c.estado).map((c) => [c.estado, c]));
  let names = [];
  try { names = fs.readdirSync(ESTADO_DIR); } catch { return; }
  for (const id of names) {
    const c = used.get(id), dir = path.join(ESTADO_DIR, id);
    try {
      if (c ? !c.archived : Date.now() - fs.statSync(dir).mtimeMs < 86400000) continue;
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}
