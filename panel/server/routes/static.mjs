// The page, its icons and libraries, files and the event stream.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chats } from "../chats.mjs";
import { EVIDENCE, HERE, IMAGE_TYPES, UPLOADS, UPLOAD_MAX } from "../config.mjs";
import { clients } from "../events.mjs";
import { attachmentsOf, uploadPath } from "../files.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { pageHtml } from "../page.mjs";
import { originOk } from "../phone.mjs";
import { BOOT_HTML, update } from "../update.mjs";

const APP_FILES = { "manifest.webmanifest": "application/manifest+json", "icon.svg": "image/svg+xml", "icon-192.png": "image/png", "icon-512.png": "image/png" };

// The page's icons and manifest: the only files a phone gets before it is paired.
export const isAppFile = (parts) => parts.length === 1 && Object.hasOwn(APP_FILES, parts[0]);
export function sendPage(res, html) {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  });
  res.end(html);
}

export const get = {
  async "/"({ res }) {
    return sendPage(res, update.pending ? BOOT_HTML : pageHtml());
  },
  async "/:file"({ res, parts }) {
    if (!isAppFile(parts)) return;
    res.writeHead(200, { "Content-Type": APP_FILES[parts[0]], "Cache-Control": "max-age=3600" });
    return res.end(fs.readFileSync(path.join(HERE, parts[0])));
  },
  async "/vendor/*"({ res, parts }) {
    const files = {
      "xterm.js": ["@xterm/xterm/lib/xterm.js", "text/javascript"],
      "xterm.css": ["@xterm/xterm/css/xterm.css", "text/css"],
      "addon-fit.js": ["@xterm/addon-fit/lib/addon-fit.js", "text/javascript"],
    };
    const f = files[parts[1]];
    if (!f || parts.length !== 2) return sendJSON(res, 404, { error: "not found" });
    res.writeHead(200, { "Content-Type": f[1] + "; charset=utf-8", "Cache-Control": "max-age=3600" });
    return res.end(fs.readFileSync(path.join(HERE, "node_modules", f[0])));
  },
  // A screenshot of a quality check: only files the panel itself wrote, by strict names.
  async "/api/chats/:id/evidence/:check/:file"({ res, parts }) {
    const chat = chats.get(parts[2]);
    if (!chat || !/^[a-z0-9]+-[a-z0-9-]{1,40}$/.test(parts[4]) || !/^[a-zA-Z0-9-]{1,80}\.png$/.test(parts[5])) return sendJSON(res, 404, { error: "not found" });
    const file = path.join(EVIDENCE, chat.id, parts[4], parts[5]);
    let st;
    try { st = fs.statSync(file); } catch { return sendJSON(res, 404, { error: L("files.screenshot_no_longer_exists") }); }
    res.writeHead(200, { "Content-Type": "image/png", "Content-Length": st.size, "Cache-Control": "private, max-age=86400, immutable", "X-Content-Type-Options": "nosniff" });
    fs.createReadStream(file).pipe(res);
    return;
  },
  // A pasted file, to show it in the conversation. Only files the panel saved itself.
  async "/api/file"({ res, url }) {
    const p = uploadPath(url.searchParams.get("path"));
    if (!p) return sendJSON(res, 404, { error: "not found" });
    const type = IMAGE_TYPES[path.extname(p).toLowerCase()];
    res.writeHead(200, {
      "Content-Type": type || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=86400",
      ...(!type && { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(p))}` }),
    });
    return fs.createReadStream(p).pipe(res);
  },
  async "/api/events"({ req, res }) {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(": hi\n\n");
    clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      clients.delete(res);
    });
    return;
  },
};

export const post = {
  // Pasted or dropped file: raw bytes, name in X-Filename (a custom header, so other sites can't post here).
  async "/api/upload"({ req, res, origin, from }) {
    if (!originOk(from, origin) || !req.headers["x-filename"]) return sendJSON(res, 403, { error: "forbidden" });
    let name = "";
    try { name = decodeURIComponent(String(req.headers["x-filename"])); } catch {}
    name = path.basename(name).replace(/[^\p{L}\p{N}._ -]+/gu, "_").replace(/^[.\s]+/, "").slice(-120) || "archivo";
    if (Number(req.headers["content-length"]) > UPLOAD_MAX) return sendJSON(res, 413, { error: L("files.file_over_mb_mb", { mb: UPLOAD_MAX >> 20 }) });
    const dir = path.join(UPLOADS, `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(4).toString("hex")}`);
    const file = path.join(dir, name);
    try {
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > UPLOAD_MAX) return sendJSON(res, 413, { error: L("files.file_over_mb_mb", { mb: UPLOAD_MAX >> 20 }) });
        chunks.push(c);
      }
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, Buffer.concat(chunks));
    } catch {
      return sendJSON(res, 500, { error: L("files.couldnt_save_file") });
    }
    return sendJSON(res, 200, attachmentsOf([file])[0]);
  },
};
get["/index.html"] = get["/"];
