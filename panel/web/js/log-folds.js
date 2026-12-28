// Tool outputs folded by default, per kind (saved in this browser). Bash starts folded.
const FOLD_KINDS = [
  ["bash", L("chat.commands_bash"), (n) => n === "Bash" || n === "BashOutput"],
  ["edit", L("chat.file_changes_edit_write"), (n) => /^(Edit|MultiEdit|Write|NotebookEdit)$/.test(n)],
  ["search", L("chat.reads_searches_read_grep_glob"), (n) => /^(Read|Grep|Glob|LS)$/.test(n)],
  ["web", "Web (Fetch, Search)", (n) => /^(WebFetch|WebSearch)$/.test(n)],
  ["mcp", L("chat.connectors_mcp"), (n) => n.startsWith("mcp__")],
  ["agent", L("common.subagents"), (n) => n === "Agent" || n === "Task"],
  ["qual", L("chat.output_failing_standards"), () => false], // Detalles → Calidad, not a tool
];
const foldKinds = new Set(JSON.parse(localStorage.getItem("panelFoldKinds") || '["bash","qual"]'));
// Folded quality output arrived after people had saved their choices: fold it once for them too.
if (!localStorage.getItem("panelFoldQualSeen")) { foldKinds.add("qual"); localStorage.setItem("panelFoldKinds", JSON.stringify([...foldKinds])); localStorage.setItem("panelFoldQualSeen", "1"); }
const qualOutOpen = new Map(); // "chat:standard:state" → open, for quality outputs the person toggled
const foldedByDefault = (name) => !!name && FOLD_KINDS.some(([k, , m]) => foldKinds.has(k) && m(name));
// What you fold or unfold by hand wins over Plegado, also when the row is drawn again (a subagent at work, a result that arrives).
const foldedByHand = new Set(); // entry ids; the ones unfolded by hand are in "expanded"
function foldRow(id, folded) { if (folded) { foldedByHand.add(id); expanded.delete(id); } else { foldedByHand.delete(id); expanded.add(id); } }
const rowFolded = (e, big) => foldedByHand.has(e.id) || ((big || foldedByDefault(e.name)) && !expanded.has(e.id));
function renderFoldOpts() {
  $("#foldOpts").replaceChildren(...FOLD_KINDS.map(([k, label, m]) => {
    const l = el("label"); const cb = el("input"); cb.type = "checkbox"; cb.checked = foldKinds.has(k);
    cb.onchange = () => { cb.checked ? foldKinds.add(k) : foldKinds.delete(k); localStorage.setItem("panelFoldKinds", JSON.stringify([...foldKinds])); if (current) { for (const e of current.log) if (e.name && m(e.name)) { foldedByHand.delete(e.id); expanded.delete(e.id); } renderLog(false); if (k === "qual") renderQuality(current); } };
    l.append(cb, document.createTextNode(label)); return l;
  }));
}
const TOOL_LABEL = { Edit: "Edit", MultiEdit: "Edit", Write: "Write", Read: "Read", Bash: "Bash", Grep: "Grep", Glob: "Glob", WebFetch: "Fetch", WebSearch: "Search", Agent: "Agent", Task: "Agent", TodoWrite: "Todo" };
function diffView(e) {
  const box = el("div", "diff");
  const oldL = e.diff.old ? e.diff.old.split("\n") : [], newL = e.diff.new ? e.diff.new.split("\n") : [];
  const f = el("div", "file"); const counts = el("span");
  counts.append(el("span", "add", "+" + newL.length), document.createTextNode(" "), el("span", "del", "−" + oldL.length));
  f.append(el("span", null, (e.arg || "").replace(/^\/home\/[^/]+/, "~")), counts); box.append(f);
  for (const l of oldL) { const r = el("div", "ln d"); r.append(el("span", null, "−"), el("span", null, l)); box.append(r); }
  for (const l of newL) { const r = el("div", "ln a"); r.append(el("span", null, "+"), el("span", null, l)); box.append(r); }
  return box;
}
const FILE_TOOLS = new Set(["Read", "Edit", "MultiEdit", "Write", "NotebookEdit"]);
