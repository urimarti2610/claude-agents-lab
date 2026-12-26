// Files and images: paste them (Ctrl+V), drop them on the box or pick them with the clip. They upload right away
// to the panel's own folder; on send, images reach Claude as images and every file goes by its path.
let attachments = [];
const fileUrl = (p) => "/api/file?path=" + encodeURIComponent(p);
function attChip(a, onRemove) {
  const img = a.image && (a.preview || a.path);
  const c = el(onRemove ? "div" : "a", "att" + (img ? " img" : "") + (a.path ? "" : " busy"));
  c.title = a.name + (a.path ? "" : " · " + L("chat.uploading"));
  if (!onRemove) { c.href = fileUrl(a.path); c.target = "_blank"; c.rel = "noopener"; }
  if (img) { const i = el("img"); i.src = a.preview || fileUrl(a.path); i.alt = a.name; c.append(i); }
  else c.append(oct(a.path ? "file" : "sync", a.path ? "" : "spin"), el("span", null, a.name));
  if (onRemove) {
    const x = el("button", "rm"); x.type = "button"; x.title = L("common.remove"); x.setAttribute("aria-label", L("chat.remove_f", { f: a.name })); x.append(oct("x"));
    x.onclick = onRemove; c.append(x);
  }
  return c;
}
function attList(files) { const d = el("div", "atts"); for (const f of files) d.append(attChip(f)); return d; }
function renderAttach() {
  const box = $("#attach");
  box.replaceChildren(...attachments.map((a) => attChip(a, () => { attachments = attachments.filter((x) => x !== a); renderAttach(); readyToType($("#text")); })));
  box.hidden = !attachments.length;
}
function takeAttachments() { const a = attachments; attachments = []; renderAttach(); return a; }
function putBackAttachments(a) { attachments = [...a, ...attachments]; renderAttach(); }
function addFiles(list) {
  for (const f of list) {
    // A screenshot pasted from the clipboard is always "image.png": give it a name you can tell apart.
    let name = f.name || L("chat.file");
    if (/^image\.(png|jpe?g|gif|webp)$/i.test(name)) name = L("common.screenshot") + "-" + new Date().toTimeString().slice(0, 8).replace(/:/g, "") + name.slice(5);
    const a = { name, image: /^image\/(png|jpeg|gif|webp)$/.test(f.type), preview: null };
    if (a.image) a.preview = URL.createObjectURL(f);
    attachments.push(a); renderAttach();
    fetch("/api/upload", { method: "POST", headers: { "X-Filename": encodeURIComponent(name), "Content-Type": "application/octet-stream", "X-Panel-Lang": LANG }, body: f })
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Error"); a.path = j.path; a.name = j.name; a.image = j.image; if (a.preview) { const u = a.preview; a.preview = null; setTimeout(() => URL.revokeObjectURL(u), 1000); } })
      .catch((e) => { attachments = attachments.filter((x) => x !== a); toast(`${name}: ${e.message}`, 6000, "error"); })
      .finally(renderAttach);
  }
}
$("#attachBtn").onclick = () => $("#attachInput").click();
$("#attachInput").onchange = (e) => { addFiles([...e.target.files]); e.target.value = ""; readyToType($("#text")); };
$("#text").addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files || [])];
  // Text wins when there is any (copying from an office app also carries a picture of it).
  if (!files.length || e.clipboardData.getData("text/plain").trim()) return;
  e.preventDefault(); addFiles(files);
});
{
  const ed = $(".editor"); let depth = 0;
  const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  ed.addEventListener("dragenter", (e) => { if (!isFiles(e)) return; e.preventDefault(); depth++; ed.classList.add("drop"); });
  ed.addEventListener("dragover", (e) => { if (isFiles(e)) e.preventDefault(); });
  ed.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; ed.classList.remove("drop"); } });
  ed.addEventListener("drop", (e) => { if (!isFiles(e)) return; e.preventDefault(); depth = 0; ed.classList.remove("drop"); addFiles([...e.dataTransfer.files]); readyToType($("#text")); });
}
