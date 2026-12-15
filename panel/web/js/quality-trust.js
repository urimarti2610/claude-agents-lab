// The repo's quality commands wait for the person's yes: asked above the message box as soon as the folder or the task is
// open, so they are checked before the task ends and not found unapproved when it does.
const trustLater = new Set(); // "task + repo + hash" the person left for later (the lock in the repo bar stays)
let trustShown = "";
function renderTrust(c, d) {
  const box = $("#trust"), id = (x) => [c.id, x.name, x.untrusted.hash].join("\n");
  const x = c && !c.archived && (d?.repos || []).find((r) => r.untrusted && !trustLater.has(id(r)));
  const key = x ? id(x) : "";
  if (key === trustShown) return; // redrawn every few seconds: leave the buttons alone
  trustShown = key; box.hidden = !x; box.replaceChildren();
  if (!x) return;
  const card = el("div", "qtrust"), ul = el("ul"), row = el("div", "qacts");
  for (const s of x.untrusted.standards) { const li = el("li"); li.append(el("span", null, s.name), el("code", null, s.run)); ul.append(li); }
  const button = (cls, text, fn) => { const b = el("button", "btn sm " + cls, text); b.type = "button"; b.onclick = () => fn(b); row.append(b); };
  button("primary", L("quality.trust_yes"), async (b) => {
    b.disabled = true;
    const body = { repo: x.name, hash: x.untrusted.hash };
    try {
      await (c.pseudo ? api("/api/projects/quality/trust", { ...body, project: c.project }) : api(`/api/chats/${c.id}/quality/trust`, body));
      toast(L("quality.commands_approved"));
    } catch (e) { b.disabled = false; toast(e.message, "error"); }
    refreshRepos(false); // also after an error: the file may have changed, and then it asks about the new one
  });
  button("", L("quality.trust_details"), () => openQuality(x.name));
  button("", L("quality.trust_not_now"), () => { trustLater.add(key); renderRepoBar(); });
  card.append(el("b", null, x.name ? L("quality.trust_ask_repo", { r: x.name }) : L("quality.trust_ask")), el("span", null, L("quality.trust_why")), ul, row);
  box.append(card);
}
