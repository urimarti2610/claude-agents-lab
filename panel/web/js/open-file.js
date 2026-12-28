// Files open with their default program; with a code editor chosen in Preferences → General, a second button opens them there.
// The button is always in the page and shows only while there is an editor, so choosing one doesn't redraw anything.
function openFileSaying(url, body, inEditor) {
  return api(url, { ...body, editor: inEditor }).then(
    () => toast(inEditor ? L("common.opening_in_p", { p: state.codeEditor?.name || "" }) : L("common.opening_file"), 2500, "info"),
    (e) => toast(e.message, 6000, "error"));
}
function openTaskFile(file, line, inEditor) {
  if (current?.id) openFileSaying(`/api/chats/${current.id}/open-file`, { file, line }, inEditor);
}
function editorButton(cls, line, open) {
  const b = el("button", "in-editor " + cls); b.type = "button"; b.dataset.line = line || "";
  b.append(oct("code"));
  b.onclick = (ev) => { ev.stopPropagation(); open(b); };
  nameEditorButton(b);
  return b;
}
function nameEditorButton(b) {
  const text = L("common.open_in_p", { p: state.codeEditor?.name || "" }) + (b.dataset.line ? " · " + L("common.line_n", { n: b.dataset.line }) : "");
  b.title = text; b.setAttribute("aria-label", text);
}
let editorShown = "";
function applyEditor() {
  const name = state.codeEditor?.name || "";
  document.documentElement.classList.toggle("has-editor", !!name);
  if (name === editorShown) return;
  editorShown = name;
  document.querySelectorAll(".in-editor").forEach(nameEditorButton);
}

// ---- Preferences → General ----
let editorsRead = false;
async function fillEditors() {
  const sel = $("#pEditor"), now = state.codeEditor, option = (id, name) => { const o = el("option", null, name); o.value = id; return o; };
  editorsRead = false; sel.disabled = true;
  sel.replaceChildren(option("", L("common.none")), ...(now ? [option(now.id, now.name)] : [])); sel.value = now?.id || "";
  if (ON_PHONE) return; // the programs are the computer's
  let list;
  try { list = (await api("/api/editors")).programs; } catch (e) { toast(e.message, 6000, "error"); return; }
  const group = (key, items) => { const g = el("optgroup"); g.label = L(key); g.append(...items.map((p) => option(p.id, p.name))); return items.length ? [g] : []; };
  sel.replaceChildren(option("", L("common.none")), ...group("preferences.code_editors", list.filter((p) => p.code)), ...group("preferences.other_programs", list.filter((p) => !p.code)));
  // One that is no longer installed stays in sight until another is chosen.
  if (now && !list.some((p) => p.id === now.id)) sel.append(option(now.id, L("preferences.p_not_installed", { p: now.name })));
  sel.value = now?.id || ""; sel.disabled = false; editorsRead = true;
}
async function saveEditor() {
  const id = $("#pEditor").value;
  if (!editorsRead || id === (state.codeEditor?.id || "")) return;
  try { state.codeEditor = (await api("/api/editor", { id })).codeEditor; applyEditor(); }
  catch (e) { toast(e.message, 6000, "error"); }
}
