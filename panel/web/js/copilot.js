// GitHub Copilot's review of the task's PR: ask for it, see where it is, and hand its comments to the task.
// The state is kept per PR so a refresh of the tab doesn't flash; while Copilot works the block checks again every 20 s.
const copilotSt = new Map();
function copilotBlock(project, repo, g, p, target) {
  const box = el("div", "gcop"), key = g.repo + "#" + p.number;
  box.setAttribute("aria-live", "polite");
  let timer = null;
  const askBtn = (again) => {
    const b = el("button", "btn sm"); b.type = "button";
    b.append(oct("eye"), document.createTextNode(L(again ? "copilot.ask_copilot_another_review" : "copilot.ask_copilot_review")));
    b.title = L("copilot.asks_github_copilot_review_pr");
    b.onclick = async () => {
      b.disabled = true; b.lastChild.textContent = L("copilot.requesting");
      try { const st = await api("/api/gh/copilot-review", { project, repo, number: p.number }); copilotSt.set(key, st); toast(L("copilot.copilot_review_requested_n", { n: p.number })); fill(st); }
      catch (e) { toast(e.message, 9000, "error"); b.disabled = false; b.lastChild.textContent = L(again ? "copilot.ask_copilot_another_review" : "copilot.ask_copilot_review"); }
    };
    return b;
  };
  const fill = (st) => {
    clearTimeout(timer);
    if (!box.isConnected && box.parentNode) return;
    const parts = [];
    if (st.state === "requested") parts.push(gst("pend", "clock", L("copilot.copilot_review_requested")));
    else if (st.state === "reviewing") parts.push(gst("pend", "sync", L("copilot.copilot_reviewing")));
    if (st.reviewed) {
      const txt = !st.count ? L("copilot.copilot_left_no_comments") : L(st.count === 1 ? "copilot.copilot_left_1_comment" : "copilot.copilot_left_n_comments", { n: st.count });
      const s = gst(st.count ? "pend" : "ok", st.count ? "comment" : "check", "");
      s.append(st.url ? extLink(st.url, txt) : document.createTextNode(txt));
      if (st.state === "done" || st.count) {
        parts.push(s);
        if (st.stale && st.commit) parts.push(el("span", null, L("copilot.c_earlier_commit", { c: st.commit })));
      }
    }
    if (st.state === "none" || (st.state === "done" && st.stale)) parts.push(askBtn(st.state === "done"));
    if (target?.id && st.reviewed && st.count && st.state === "done") { // with no task, "Address comments" opens one
      const go = el("button", "btn sm"); go.type = "button"; go.append(oct("sparkle-fill"), document.createTextNode(L("common.let_claude_review")));
      go.title = L("copilot.hands_copilots_comments_x_fixes", { x: target.title || L("copilot.task") });
      go.onclick = async () => {
        go.disabled = true;
        try {
          await api("/api/gh/copilot-claude", { project, repo, number: p.number, chat: target.id });
          toast(L("copilot.sent_x", { x: target.title || L("copilot.task") }));
          if (target.id !== current?.id) { openChat(target.id); location.hash = target.id; }
        } catch (e) { toast(e.message, 6000, "error"); }
        go.disabled = false;
      };
      parts.push(go);
    }
    box.replaceChildren(...parts);
    box.hidden = !parts.length;
    if (st.state === "requested" || st.state === "reviewing") timer = setTimeout(() => box.isConnected && load(), 20_000);
  };
  const load = async () => {
    try { const st = await api(`/api/gh/copilot?project=${encodeURIComponent(project)}&repo=${encodeURIComponent(repo)}&number=${p.number}`); copilotSt.set(key, st); fill(st); }
    catch (e) { if (!copilotSt.has(key)) { box.replaceChildren(el("span", null, L("copilot.copilot_e", { e: e.message }))); box.hidden = false; } }
  };
  const had = copilotSt.get(key);
  if (had) fill(had); else box.hidden = true;
  load();
  return box;
}
async function sendToAgent(branch, text) {
  const target = chatForBranch(branch) || current;
  try { await api(`/api/chats/${target.id}/send`, { text }); toast(L("copilot.sent_x", { x: target.title || L("copilot.task") })); if (target.id !== current.id) { openChat(target.id); location.hash = target.id; } }
  catch (e) { toast(e.message, 6000, "error"); }
}
const MERGE_LABEL = { squash: "Squash and merge", merge: "Merge commit", rebase: "Rebase and merge" };
// GitHub's mergeStateStatus: only these can be merged right now (UNSTABLE = a non-required check fails).
const MERGEABLE = new Set(["CLEAN", "HAS_HOOKS", "UNSTABLE"]);
const STATE_NOTE = { DIRTY: L("common.conflicts"), BEHIND: L("copilot.behind_base_branch"), BLOCKED: L("copilot.blocked_repo_rules"), UNSTABLE: L("copilot.check_failing"), DRAFT: L("common.draft"), UNKNOWN: L("copilot.github_still_computing") };

