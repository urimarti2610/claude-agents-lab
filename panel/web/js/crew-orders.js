// ---------- telling the team something: the box of its tab ----------
const crWhere = (project) => "crew:" + project;
let crWriting = ""; // the project whose text is in the tab's box

// What you were writing to a team stays with its project, as you write it.
function crKeep(project, text) {
  const key = draftKey(crWhere(project));
  if (text.trim()) localStorage.setItem(key, text); else localStorage.removeItem(key);
  if (project === crWriting && $("#crText").value !== text) $("#crText").value = text;
}
const crKept = (project) => localStorage.getItem(draftKey(crWhere(project))) || "";
function crDraft(project) { if (project !== crWriting) { crWriting = project; $("#crText").value = crKept(project); } }
// It was sent: only that goes away, not what you wrote meanwhile.
function crSent(project, sent, now) { crKeep(project, now.startsWith(sent) ? now.slice(sent.length).trimStart() : now); }
$("#crText").oninput = () => crKeep(crWriting, $("#crText").value);
$("#crTell").onsubmit = async (e) => {
  e.preventDefault();
  const t = $("#crText"), project = crWriting, was = t.value, text = was.trim();
  if (!text) return t.focus();
  if (await crActIn(project, "note", { text })) { crSent(project, was, project === crWriting ? t.value : crKept(project)); toast(L("crew.told"), 3000, "success"); }
};
