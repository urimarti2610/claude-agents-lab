// ---------- notifications (bottom-right): only four things — Claude asks you something, MCP spend to optimize, errors,
// and a new version of the panel. A task that finished, a vulnerability or a PR to review is a toast or a system notice only.
// Kept in this browser (localStorage), newest first, at most 60. An item: { id, ts, kind, cat, text, read, n, act }
// where act is what its button does: { chat } opens a task, { spend: true } opens Consumo.
const INBOX_MAX = 60;
// Read ones go away after a day; the button hides when nothing is left.
const INBOX_READ_TTL = 86400_000;
const INBOX_CATS = new Set(["ask", "mcp", "error", "system"]);
let inbox = (() => { try { return JSON.parse(localStorage.getItem("panelInbox") || "[]"); } catch { return []; } })()
  .filter((x) => INBOX_CATS.has(x.cat)); // older ones had no cat: "done", vulnerabilities, PRs… go
function inboxPrune() { const now = Date.now(); inbox = inbox.filter((x) => !x.read || now - x.ts < INBOX_READ_TTL); }
function inboxSave() { localStorage.setItem("panelInbox", JSON.stringify(inbox.slice(0, INBOX_MAX))); }
// toastToo: also show it now as a toast (the ones that come from toast() already are).
function inboxAdd(it, toastToo = true) {
  if (!INBOX_CATS.has(it.cat)) return toastToo && showToast(it.text, it.ms || 0, it.kind || "info");
  const open = !$("#inbox").hidden;
  // The same text again within 10 minutes (a reconnect loop, a retry) bumps the one there instead of piling up.
  const same = inbox.find((x) => x.text === it.text && x.kind === it.kind && Date.now() - x.ts < 600_000);
  if (same) { same.ts = Date.now(); same.n = (same.n || 1) + 1; same.read = open; inbox = [same, ...inbox.filter((x) => x !== same)]; }
  else inbox.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ts: Date.now(), kind: it.kind || "info", cat: it.cat, text: it.text, act: it.act || null, read: open });
  inbox = inbox.slice(0, INBOX_MAX); inboxSave(); renderInbox();
  if (toastToo) showToast(it.text, it.ms || 0, it.kind || "info");
}
const sbtn = (label, fn, title) => { const b = el("button", "btn sm", label); b.type = "button"; b.onclick = fn; if (title) b.title = title; return b; };
function inboxAct(x) {
  const out = [];
  if (x.act?.chat) out.push(sbtn(L("notifications.open"), () => { closeInbox(); openChat(x.act.chat); }));
  if (x.act?.mcp) out.push(...mcpGlobalButtons(x.act.mcp));
  if (x.act?.spend) out.push(sbtn(L("notifications.see_spend"), () => { closeInbox(); $("#spendBtn").click(); }));
  if (x.act?.purge) out.push(sbtn(L("notifications.delete_copy"), async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await api("/api/purge-worktrees", x.act.purge); toast(L("notifications.copy_deleted_create_task_again"), "success"); x.act = null; inboxSave(); renderInbox(); }
    catch (err) { b.disabled = false; toast(err.message, "error"); }
  }, L("notifications.deletes_copys_folder_branch_stays")));
  return out;
}

