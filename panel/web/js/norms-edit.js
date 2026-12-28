// ---------- each repo's CLAUDE.md in «Contexto y normas»: read it, and change it right there ----------
// The text comes from GET /api/project-info/instructions (ctx-tab.js keeps it in cxTexts) and goes back with
// POST /api/project-info/save. Its default program and the code editor stay one click away, and Claude can write the first one.
const nmEdits = new Map(); // "project\nrepo" -> its editor, kept through every redraw (what is written, the cursor)
const nmShown = new Set(); // the same keys: shown whole
const nmReading = new Set(); // the same keys: being read
// What changes the card: which ones are being edited or shown, and which texts have arrived.
function nmEditing(project) {
  const keys = new Set([...nmEdits.keys(), ...nmShown].filter((k) => k.startsWith(project + "\n")));
  return [...keys].map((k) => `${k}:${nmEdits.has(k) ? "e" : ""}${nmShown.has(k) ? "o" : ""}${cxTexts.has(k) ? "t" : ""}`);
}
const nmAgain = () => renderPages();

function nmInstructions(project, info) {
  const list = (Array.isArray(info.instructions) ? info.instructions : []).filter((f) => !info.workspace || f.repo || f.exists);
  if (!list.length) return [el("p", "tk-quiet", L("ctx.no_file"))];
  return list.map((f) => nmFile(project, f, list.length > 1));
}
function nmFile(project, f, many) {
  const k = cxKey(project, f.repo || ""), box = el("div", "nm-file"), head = el("div", "nm-filehead"), name = el("div");
  name.append(el("b", null, many ? f.repo || L("ctx.whole_project") : f.file || "CLAUDE.md"),
    el("small", null, f.exists ? [many && (f.file || "CLAUDE.md"), cxLines(f)].filter(Boolean).join(" · ") : L("norms.no_file_yet")));
  const acts = el("div", "nm-acts"), editing = nmEdits.has(k), shown = nmShown.has(k), bad = f.error;
  if (!editing) {
    if (f.exists && !bad) {
      acts.append(nmBtn("show:" + k, shown ? "chevron-down" : "chevron-right", L(shown ? "ctx.fold" : "ctx.read_whole"), () => { shown ? nmShown.delete(k) : nmShown.add(k); if (!cxTexts.has(k)) cxRead(project, f.repo || "").then(nmAgain); nmAgain(); }, "btn sm"));
      acts.lastChild.setAttribute("aria-expanded", String(shown));
    }
    if (!bad || bad === "unreadable") acts.append(nmBtn("edit:" + k, "pencil", L(f.exists ? "norms.edit" : "norms.write"), () => nmStart(project, f.repo || "", f.exists), f.exists ? "btn sm" : "btn sm primary"));
    if (f.exists && bad !== "outside") {
      const open = (inEditor) => async (b) => { b.disabled = true; await openFileSaying("/api/project-info/open", { project, repo: f.repo || "" }, inEditor); b.disabled = false; };
      const ed = editorButton("btn sm", 0, open(true)); ed.dataset.f = "editor:" + k;
      acts.append(nmBtn("code:" + k, "link-external", L("common.open"), open(false)), ed);
    }
    if (!f.exists) acts.append(nmBtn("claude:" + k, "sparkle-fill", L("norms.claude_writes"), async (b) => {
      b.disabled = true;
      if (!(await startIn(project, L("ctx.create_prompt"), { repo: f.repo || "", title: L("ctx.create_title", { p: f.repo || project }) }))) b.disabled = false;
    }));
  }
  head.append(name, acts); box.append(head);
  if (bad) box.append(el("p", "cx-err", cxProblem(f)));
  if (editing) box.append(nmEdits.get(k));
  else if (shown && f.exists && !bad) {
    const r = cxTexts.get(k);
    // Read again when it isn't there (a new read of the project forgets the texts it had).
    if (!r && !nmReading.has(k)) { nmReading.add(k); cxRead(project, f.repo || "").finally(() => { nmReading.delete(k); nmAgain(); }); }
    if (!r) box.append(loading(L("common.loading")));
    else if (r.error || r.said) box.append(el("p", "cx-err", cxProblem(r)));
    else { const t = el("div", "nm-md"); t.append(renderMarkdown(r.text)); box.append(t); }
  } else if (f.rules?.length) { const ul = el("ul", "nm-rules"); ul.append(...f.rules.map((x) => el("li", null, x))); box.append(ul); }
  return box;
}

// The editor: the whole text, saved as it is. Ctrl+Enter saves, Esc leaves it as it was.
async function nmStart(project, repo, exists) {
  const k = cxKey(project, repo);
  if (exists && !cxTexts.has(k)) { await cxRead(project, repo); }
  const r = cxTexts.get(k);
  if (exists && (!r || r.error || r.said)) return toast(r ? cxProblem(r) : L("ctx.file_unreadable", { f: "CLAUDE.md" }), 6000, "error");
  const form = el("form", "nm-editor"), t = el("textarea", "input mono"), bar = el("div", "nm-acts"), save = el("button", "btn sm primary", L("norms.save")), no = el("button", "btn sm", L("common.cancel"));
  save.type = "submit"; no.type = "button";
  t.value = exists ? r.text : L("norms.template"); t.rows = Math.min(28, Math.max(10, t.value.split("\n").length + 2)); t.spellcheck = false; t.dataset.k = "text:" + k;
  t.setAttribute("aria-label", L("norms.editing_x", { x: repo || project }));
  const was = t.value;
  const close = () => { nmEdits.delete(k); nmAgain(); document.querySelector(`[data-k="${CSS.escape("edit:" + k)}"]`)?.focus(); };
  // Something written: the first click asks, the second throws it away.
  no.onclick = () => {
    if (t.value === was || no.dataset.armed) return close();
    no.dataset.armed = "1"; no.textContent = L("norms.discard"); no.classList.add("danger");
    setTimeout(() => { delete no.dataset.armed; no.textContent = L("common.cancel"); no.classList.remove("danger"); }, 4000);
  };
  t.onkeydown = (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); }
    else if (e.key === "Escape" && t.value === was) { e.preventDefault(); e.stopPropagation(); close(); }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    save.disabled = no.disabled = true; save.textContent = L("norms.saving");
    try {
      await api("/api/project-info/save", { project, repo, text: t.value });
      cxTexts.set(k, { text: t.value.trim() ? t.value.replace(/\s*$/, "\n") : "", file: r?.file || "CLAUDE.md" });
      nmEdits.delete(k); nmShown.add(k);
      toast(L("norms.saved", { x: repo || project }), 3000, "success");
      await loadCtxTab(project); nmAgain();
    } catch (err) { toast(err.message, 8000, "error"); save.disabled = no.disabled = false; save.textContent = L("norms.save"); }
  };
  const hint = el("small", null, L("norms.editor_hint"));
  bar.append(save, no, hint); form.append(t, bar);
  nmEdits.set(k, form); nmAgain();
  t.focus(); t.setSelectionRange(0, 0);
}
