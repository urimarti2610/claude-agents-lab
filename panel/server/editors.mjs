// Opening files on the computer: with each file's default program, or with the code editor chosen in Preferences → General.
// The editor is picked from the programs installed here: the .desktop files on Linux, the applications folders on a Mac.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { panelConfig, saveConfig } from "./config.mjs";
import { L, uiLang } from "./i18n.mjs";

const MAC = process.platform === "darwin";
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// ---------- the programs installed ----------
// The [Desktop Entry] group of a .desktop file, as { Key: value }.
export function desktopEntry(text) {
  const out = {};
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("[")) { if (inside) break; inside = line.trim() === "[Desktop Entry]"; continue; }
    const m = inside && line.match(/^([\w-]+(?:\[[^\]]+\])?)\s*=\s*(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}
function linuxApps() {
  const home = os.homedir(), data = process.env.XDG_DATA_HOME || path.join(home, ".local/share");
  const dirs = [data, path.join(data, "flatpak/exports/share"), ...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":"), "/var/lib/flatpak/exports/share", "/var/lib/snapd/desktop"];
  const seen = new Set(), apps = [];
  for (const dir of new Set(dirs.filter(path.isAbsolute).map((d) => path.join(d, "applications")))) {
    let files = [];
    try { files = fs.readdirSync(dir); } catch {}
    for (const id of files) {
      if (!id.endsWith(".desktop") || seen.has(id)) continue;
      let e;
      try { e = desktopEntry(fs.readFileSync(path.join(dir, id), "utf8")); } catch { continue; }
      seen.add(id); // the first folder wins, also to hide a program
      // One that runs in a terminal (vim) would open with no window to show it in.
      if (e.Type !== "Application" || !e.Name || !e.Exec || [e.NoDisplay, e.Hidden, e.Terminal].includes("true")) continue;
      const code = /(^|;)(TextEditor|IDE)(;|$)/.test(e.Categories || "") || /(^|;)text\/(plain|x-[\w+-]*src)(;|$)/.test(e.MimeType || "") && /(^|;)Development(;|$)/.test(e.Categories || "");
      apps.push({ id, name: e[`Name[${uiLang}]`] || e.Name, code, exec: e.Exec });
    }
  }
  return apps;
}
const MAC_EDITORS = /^(Visual Studio Code|VSCodium|Cursor|Windsurf|Zed|Sublime Text|Xcode|TextEdit|TextMate|BBEdit|Nova|CotEditor|MacVim|Emacs|Fleet|Android Studio|IntelliJ IDEA|WebStorm|PyCharm|PhpStorm|GoLand|RubyMine|CLion|Rider|RustRover)\b/;
function macApps() {
  const apps = [], seen = new Set();
  for (const dir of [path.join(os.homedir(), "Applications"), "/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities"]) {
    let files = [];
    try { files = fs.readdirSync(dir); } catch {}
    for (const f of files) {
      if (!f.endsWith(".app") || seen.has(f)) continue;
      seen.add(f);
      const name = f.slice(0, -4);
      apps.push({ id: f, name, code: MAC_EDITORS.test(name), app: path.join(dir, f) });
    }
  }
  return apps;
}
// CLAUDE_PANEL_EDITOR, a command that takes VS Code's arguments, counts as one more program (and as the one chosen, until another is).
const envApp = () => { const bin = process.env.CLAUDE_PANEL_EDITOR; return bin ? { id: "env", name: path.basename(bin), code: true, bin } : null; };
const allApps = () => [envApp(), ...(MAC ? macApps() : linuxApps())].filter(Boolean);
export const programs = () => allApps().map(({ id, name, code }) => ({ id, name, code })).sort((a, b) => a.name.localeCompare(b.name));

// { id, name } of the editor in use, or null.
export function editorNow() {
  if (panelConfig.codeEditor === undefined) { const e = envApp(); return e && { id: e.id, name: e.name }; }
  return panelConfig.codeEditor || null;
}
// Only a program of the list, by its id: a command never comes from the page. "" is none.
export function setEditor(id) {
  const app = id ? allApps().find((a) => a.id === id) : null;
  if (id && !app) return false;
  saveConfig({ codeEditor: app ? { id: app.id, name: app.name } : null });
  return true;
}

// ---------- the command to run ----------
// "Exec" of a .desktop file as an argument array, each word with the quotes and escapes of the Desktop Entry spec undone.
export function execWords(exec) {
  const words = [];
  for (const m of exec.replace(/\\\\/g, "\\").matchAll(/(?:"((?:[^"\\]|\\.)*)"|(\S+))/g)) words.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : m[2]);
  return words;
}
const VSCODE = /^(code|code-insiders|code-oss|codium|vscodium|cursor|windsurf)$/i;
const JETBRAINS = /^(idea|webstorm|pycharm|phpstorm|goland|rubymine|clion|rider|rustrover|studio)(64)?(\.sh)?$/i;
const COLON = /^(zed|zeditor|zedit|subl|sublime_text)$/i;
// What an editor is given for a file: the line, when we know how it takes one, and for VS Code and its kin the folder too,
// so the file opens in the window of its project.
export function editorArgs(names, { file, line = 0, folder = "" }) {
  const is = (re) => names.some((n) => re.test(path.basename(n)));
  if (is(VSCODE)) return [...(folder && folder !== file ? [folder] : []), ...(isDir(file) ? [file] : ["-g", line ? `${file}:${line}` : file])];
  if (line && is(JETBRAINS)) return ["--line", String(line), file];
  if (line && is(COLON)) return [`${file}:${line}`];
  return [file];
}
export function desktopCommand(exec, what) {
  const words = execWords(exec), out = [];
  // Flatpak passes on what is between @@ as files, so nothing else can go there.
  const args = words.some((w) => /^@@u?$/.test(w)) ? [what.file] : editorArgs(words, what);
  let put = false;
  for (const w of words) {
    if (/^%[fFuU]$/.test(w)) { if (!put) out.push(...args); put = true; }
    else if (!/^%[a-zA-Z]$/.test(w)) out.push(w.replace(/%%/g, "%"));
  }
  return put ? out : [...out, ...args];
}
function macCommand(app, what) {
  const bin = path.join(app, "Contents/Resources/app/bin");
  let cli;
  try { cli = fs.readdirSync(bin).find((f) => VSCODE.test(f)); } catch {}
  return cli ? [path.join(bin, cli), ...editorArgs([cli], what)] : ["open", "-a", app, what.file];
}
// Files their default program would run instead of show: a click on a name in a chat must not start one. Their folder opens.
const RUNS = /\.(app|command|tool|terminal|workflow|action|scpt|scptd|applescript|jar|exe|msi|bat|cmd|com|ps1|vbs|appimage|run|desktop|pkg|mpkg|dmg|deb|rpm|flatpakref|flatpakrepo|inetloc|fileloc|webloc|url)$/i;
export function defaultCommand(file, platform = process.platform) {
  const mac = platform === "darwin";
  let real = file;
  try { real = fs.realpathSync(file); } catch {} // a link with a harmless name
  let runs = RUNS.test(file) || RUNS.test(real);
  // On a Mac, an executable with no extension runs in the Terminal.
  if (mac && !runs && !path.extname(real)) try { const st = fs.statSync(file); runs = st.isFile() && !!(st.mode & 0o111); } catch {}
  if (runs) return mac ? ["open", "-R", file] : ["xdg-open", path.dirname(file)];
  return [mac ? "open" : "xdg-open", file];
}

// Starts it and waits a moment, only to know if it could not: a program that stays open is fine.
const start = ([bin, ...args]) => new Promise((resolve, reject) => {
  const p = spawn(bin, args, { detached: true, stdio: "ignore" }), t = setTimeout(resolve, 1500);
  p.on("error", (e) => { clearTimeout(t); reject(e); });
  p.on("exit", (code) => { clearTimeout(t); if (code) reject(new Error(`${path.basename(bin)}: ${code}`)); else resolve(); });
  p.unref();
});
// Opens { file, line, folder } with its default program, or in the chosen editor. Throws what to tell the person.
export async function openFile(what, inEditor) {
  if (!inEditor) {
    try { return await start(defaultCommand(what.file)); }
    catch { throw new Error(L("task.no_default_program", { f: path.basename(what.file) })); }
  }
  const now = editorNow();
  if (!now) throw new Error(L("task.no_editor_chosen"));
  const app = allApps().find((a) => a.id === now.id);
  if (!app) throw new Error(L("task.editor_gone", { p: now.name }));
  try { await start(app.bin ? [app.bin, ...editorArgs(["code"], what)] : app.app ? macCommand(app.app, what) : desktopCommand(app.exec, what)); }
  catch { throw new Error(L("task.editor_failed", { p: now.name })); }
}
