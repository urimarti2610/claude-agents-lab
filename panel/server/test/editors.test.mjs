// Files open with their default program, or in the code editor chosen from the programs installed.
import { get, post, until } from "../testing/serve.mjs";
import { DEV, HOME } from "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const LINUX = process.platform !== "darwin", skip = !LINUX && "the programs are read from .desktop files";
const APPS = path.join(HOME, "share/applications"), OPENED = path.join(HOME, "opened"), bin = path.join(HOME, "bin");
process.env.XDG_DATA_HOME = path.join(HOME, "share"); process.env.XDG_DATA_DIRS = path.join(HOME, "system");
const program = (name, exit = 0) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nprintf '%s\\n' ${name} "$@" > '${OPENED}.tmp'; mv '${OPENED}.tmp' '${OPENED}'; exit ${exit}\n`, { mode: 0o755 });
const desktop = (dir, id, lines) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, id), `[Desktop Entry]\nType=Application\n${lines}\n[Desktop Action new]\nName=Wrong\nExec=wrong\n`); };
program("xdg-open"); program("open"); program("code"); program("broken", 3);
desktop(APPS, "code.desktop", `Name=My Code\nName[es]=Mi código\nExec="${bin}/code" %F\nCategories=TextEditor;IDE;`);
desktop(APPS, "broken.desktop", `Name=Broken\nExec=${bin}/broken %U\nCategories=TextEditor;`);
desktop(APPS, "photos.desktop", "Name=Photos\nExec=photos %U\nCategories=Graphics;");
desktop(APPS, "vim.desktop", "Name=Vim\nExec=vim %F\nTerminal=true\nCategories=TextEditor;");
desktop(APPS, "gone.desktop", "Name=Gone\nExec=gone\nHidden=true");
desktop(path.join(HOME, "system/applications"), "gone.desktop", "Name=Gone\nExec=gone");

const { createChat } = await import("../new-chat.mjs");
const { saveConfig } = await import("../config.mjs");
const { defaultCommand, desktopCommand, editorArgs, execWords } = await import("../editors.mjs");
const dir = path.join(DEV, "app"), file = path.join(dir, "a b.js");
fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, "x\n"); fs.writeFileSync(path.join(dir, "run.jar"), "");
const chat = createChat({ name: "app", path: dir }, "Hola", "default");
const open = async (body) => {
  fs.rmSync(OPENED, { force: true });
  const r = await post(`/api/chats/${chat.id}/open-file`, body);
  if (r.status !== 200) return r.status;
  await until(() => fs.existsSync(OPENED));
  return fs.readFileSync(OPENED, "utf8").trim().split("\n");
};

test("the list has the programs with a window, code editors marked; what is hidden stays out", { skip }, async () => {
  const { programs } = (await get("/api/editors")).json();
  const mine = programs.filter((p) => ["code", "broken", "photos", "vim", "gone"].includes(p.id.replace(".desktop", "")));
  assert.deepEqual(mine, [{ id: "broken.desktop", name: "Broken", code: true }, { id: "code.desktop", name: "Mi código", code: true }, { id: "photos.desktop", name: "Photos", code: false }]);
});

test("a file opens with its default program; one that would run opens its folder", { skip }, async () => {
  assert.deepEqual(await open({ file: "a b.js", line: 3 }), ["xdg-open", file]);
  assert.deepEqual(await open({ file: "run.jar" }), ["xdg-open", dir]);
  assert.equal(await open({ file: "nope.js" }), 404);
  assert.equal(await open({ file: "a b.js", editor: true }), 409, "no editor chosen yet");
});

test("with an editor chosen, it opens there at its line; the default program is still the default", { skip }, async () => {
  assert.equal((await post("/api/editor", { id: "/bin/sh" })).status, 400, "only one of the list");
  assert.deepEqual((await post("/api/editor", { id: "code.desktop" })).json().codeEditor, { id: "code.desktop", name: "Mi código" });
  assert.deepEqual((await get("/api/state")).json().codeEditor, { id: "code.desktop", name: "Mi código" });
  assert.deepEqual(await open({ file: "a b.js", line: 3, editor: true }), ["code", dir, "-g", file + ":3"]);
  assert.deepEqual(await open({ file: "a b.js" }), ["xdg-open", file]);
  await post("/api/editor", { id: "broken.desktop" });
  assert.equal(await open({ file: "a b.js", editor: true }), 409, "it said it could not");
  fs.rmSync(path.join(APPS, "broken.desktop"));
  assert.match((await post(`/api/chats/${chat.id}/open-file`, { file: "a b.js", editor: true })).json().error, /Broken/);
  assert.equal((await post("/api/editor", { id: "" })).json().codeEditor, null);
});

test("CLAUDE_PANEL_EDITOR is the editor until another is chosen, also none", async () => {
  process.env.CLAUDE_PANEL_EDITOR = path.join(bin, "code");
  assert.equal((await get("/api/state")).json().codeEditor, null, "none was chosen above");
  saveConfig({ codeEditor: undefined });
  assert.deepEqual((await get("/api/state")).json().codeEditor, { id: "env", name: "code" });
  assert.deepEqual(await open({ file: "a b.js", line: 2, editor: true }), ["code", dir, "-g", file + ":2"]);
  delete process.env.CLAUDE_PANEL_EDITOR;
});

test("each program gets the file, and the line, its own way", () => {
  const what = { file: "/p/a b.js", line: 7, folder: "/p" };
  assert.deepEqual(execWords('"/opt/My App/x" --a "say \\"hi\\"" %F'), ["/opt/My App/x", "--a", 'say "hi"', "%F"]);
  assert.deepEqual(desktopCommand("env A=1 /snap/bin/code --x %F", what), ["env", "A=1", "/snap/bin/code", "--x", "/p", "-g", "/p/a b.js:7"]);
  assert.deepEqual(desktopCommand("gnome-text-editor %U %i", what), ["gnome-text-editor", "/p/a b.js"]);
  assert.deepEqual(desktopCommand("plain", what), ["plain", "/p/a b.js"]);
  assert.deepEqual(desktopCommand("flatpak run --command=code com.visualstudio.code @@ %F @@", what), ["flatpak", "run", "--command=code", "com.visualstudio.code", "@@", "/p/a b.js", "@@"]);
  assert.deepEqual(editorArgs(["webstorm.sh"], what), ["--line", "7", "/p/a b.js"]);
  assert.deepEqual(editorArgs(["zed"], what), ["/p/a b.js:7"]);
});

test("on a Mac, what would run is shown in the Finder", () => {
  const tool = path.join(dir, "tool"); fs.writeFileSync(tool, "", { mode: 0o755 });
  fs.symlinkSync(path.join(dir, "run.jar"), path.join(dir, "notes.md"));
  assert.deepEqual(defaultCommand("/p/x.command", "darwin"), ["open", "-R", "/p/x.command"]);
  assert.deepEqual(defaultCommand(tool, "darwin"), ["open", "-R", tool]);
  assert.deepEqual(defaultCommand(path.join(dir, "notes.md"), "darwin").slice(0, 2), ["open", "-R"]);
  assert.deepEqual(defaultCommand(file, "darwin"), ["open", file]);
});
