// ---------- Comments on what is yours: the topbar button, its dialog, and a badge on each ticket and PR ----------
// The Jira tickets you created or have and your open PRs (server/comments-panel.mjs). What someone wrote since you last read it
// here goes first and is marked. From the dialog you read it, answer it (on Jira mentioning who you answer) and resolve review threads.
const cmt = {
  items: [], loaded: false, busy: false, err: "", at: 0,
  view: "new", open: new Set(), threads: new Map(), drafts: new Map(), // the dialog: what it shows, what is unfolded, what is half written
  seen: new Map(), // id -> the last comment already announced, so each one is told once
  fold: new Map(), full: new Set(), // comment id -> unfolded (true) or folded by hand; the long ones read in full
};
const CMT_EVERY = 90_000;
const cmtUnread = (id) => cmt.items.find((x) => x.id === id)?.unread || 0;
const cmtNew = () => cmt.items.filter((x) => x.unread);
// What has new comments first, the rest as it was (a stable sort). `id`: a ticket's or a PR's id here.
const cmtFirst = (list, id = (t) => "jira:" + t.key) => [...list].sort((a, b) => (cmtUnread(id(b)) > 0) - (cmtUnread(id(a)) > 0));
const CMT_VERDICT = { approved: "comments.review_approved", changes: "comments.review_changes", dismissed: "comments.review_dismissed" };
const cmtVerdict = (r) => (CMT_VERDICT[r] ? L(CMT_VERDICT[r]) : "");
const cmtLastText = (l) => l && (l.text || cmtVerdict(l.review));

async function loadComments(fresh) {
  if (cmt.busy) return;
  cmt.busy = true; setBusy($("#cmtRefresh"), $("#cmtList"), true);
  let r;
  try { r = await api("/api/comments" + (fresh ? "?fresh=1" : "")); }
  catch (e) { r = { items: cmt.items, error: e.message }; }
  finally { cmt.busy = false; setBusy($("#cmtRefresh"), $("#cmtList"), false); }
  cmt.err = [r.error, r.jira?.error && L("comments.from_x", { x: "Jira", e: r.jira.error }), r.gh?.error && L("comments.from_x", { x: "GitHub", e: r.gh.error })].filter(Boolean).join(" · ");
  cmt.jiraOff = r.jira && !r.jira.configured;
  cmtTell(r.items || []);
  cmt.items = r.items || []; cmt.loaded = true; cmt.at = Date.now();
  cmtPaint(fresh);
}
// Something new since the last look: a toast with a button to read it, and a system notice when the panel is not in sight.
function cmtTell(items) {
  const news = items.filter((x) => x.unread && x.last && cmt.seen.get(x.id) !== x.last.at);
  for (const x of items) if (x.last) cmt.seen.set(x.id, x.last.at);
  if (!cmt.loaded || !news.length) return; // what was there when the panel opened is in the badge, not announced
  const one = news.length === 1 && news[0], text = one ? L("comments.new_from", { who: one.last.author, ref: one.ref }) : L("comments.new_n", { n: news.length });
  showToast(text, 9000, "info", { label: L("comments.see"), fn: () => cmtOpen(one ? one.id : "") });
  if (document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") {
    const n = new Notification(text, { body: one ? cmtLastText(one.last) : "", tag: "cmt:" + (one ? one.id : "n") });
    n.onclick = () => { window.focus(); cmtOpen(one ? one.id : ""); };
  }
}

// ---- what shows it everywhere ----
// A ticket or a PR only carries a badge and goes first in its list: when which ones have news changes, the lists are drawn again
// (also the ones drawn before the comments arrived).
let cmtSig = { jira: "", pr: "" };
function cmtReorder() {
  const sig = (kind) => cmtNew().filter((x) => x.kind === kind).map((x) => x.id).sort().join();
  const jira = sig("jira"), pr = sig("pr");
  if (jira !== cmtSig.jira) {
    if (pageNow.name === "camino") renderCamino();
  }
  if (pr !== cmtSig.pr && ghOnScreen() && document.querySelector("#ghBody .gpr")) refreshGh();
  cmtSig = { jira, pr };
}
// `list`: also redraw the dialog's list (not while you are writing in it: only its counters change then).
function cmtPaint(list = true) {
  const n = cmtNew().length, b = $("#cmtBtn"), c = $("#cntCmt");
  c.hidden = !n; c.textContent = n > 99 ? "99+" : String(n);
  b.classList.toggle("on", !!n);
  const label = n ? L(n === 1 ? "comments.btn_1" : "comments.btn_n", { n }) : L("comments.btn_none");
  b.title = label; b.setAttribute("aria-label", label);
  document.querySelectorAll("[data-cmt]").forEach(cmtBadgeFill);
  cmtReorder();
  if ($("#cmtDlg").open) { const writing = $("#cmtList").contains(document.activeElement) && document.activeElement.matches("textarea"); if (list && !writing) cmtRenderList(); else cmtCounts(); }
}
// A small count of new comments beside a ticket or a PR. `still`: only says it (inside a row that is a button itself).
function cmtBadge(id, still) {
  const b = el(still ? "span" : "button", "cmt-badge"); b.dataset.cmt = id;
  if (!still) { b.type = "button"; b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); cmtOpen(id); }; }
  cmtBadgeFill(b);
  return b;
}
function cmtBadgeFill(b) {
  const n = cmtUnread(b.dataset.cmt), label = L(n === 1 ? "comments.n_new_1" : "comments.n_new", { n });
  b.hidden = !n; b.replaceChildren(oct("comment-discussion"), document.createTextNode(String(n)));
  b.title = label; b.setAttribute("aria-label", label);
}
// ---- the dialog ----
function cmtOpen(id) {
  if (id) { cmt.open.add(id); if (!cmtUnread(id)) cmt.view = "all"; }
  if (!$("#cmtDlg").open) $("#cmtDlg").showModal();
  cmtRenderList();
  const art = id && $(`#cmtList [data-id="${CSS.escape(id)}"]`);
  if (art) { art.scrollIntoView({ block: "start" }); art.querySelector(".cmt-head").focus({ preventScroll: true }); }
  if (!cmt.loaded || Date.now() - cmt.at > 30_000) loadComments();
}
function cmtCounts() {
  const n = cmtNew().length;
  $("#cmtNewN").textContent = String(n); $("#cmtNewN").classList.toggle("alert", !!n);
  document.querySelectorAll("#cmtDlg [data-cv]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cv === cmt.view)));
}
function cmtRenderList() {
  cmtCounts();
  const box = $("#cmtList"), shown = cmt.view === "new" ? cmt.items.filter((x) => x.unread || cmt.open.has(x.id)) : cmt.items;
  const notes = [cmt.err && el("div", "jnote cmt-err", cmt.err), cmt.jiraOff && el("div", "jnote", L("comments.jira_off"))].filter(Boolean);
  if (!cmt.loaded) return box.replaceChildren(loading(L("common.loading")));
  if (!shown.length) {
    const p = el("div", "ptempty", L(cmt.view === "new" ? "comments.nothing_new" : "comments.nothing"));
    if (cmt.view === "new" && cmt.items.length) { const b = el("button", "linkbtn", L("comments.see_everything")); b.type = "button"; b.onclick = () => { cmt.view = "all"; cmtRenderList(); }; p.append(" ", b); }
    return box.replaceChildren(...notes, p);
  }
  box.replaceChildren(...notes, ...shown.map(cmtItem));
}
document.querySelectorAll("#cmtDlg [data-cv]").forEach((b) => { b.onclick = () => { cmt.view = b.dataset.cv; cmtRenderList(); }; });
$("#cmtRefresh").onclick = () => { cmt.threads.clear(); loadComments(true); };
$("#cmtBtn").onclick = () => cmtOpen("");
$("#cmtDlg").addEventListener("close", () => { cmt.open.clear(); });

function cmtItem(x) {
  const art = el("article", "cmt-item" + (x.unread ? " unread" : "")), on = cmt.open.has(x.id); art.dataset.id = x.id;
  const head = el("button", "cmt-head"); head.type = "button"; head.setAttribute("aria-expanded", String(on));
  const l1 = el("span", "cmt-l1"), text = el("span", "cmt-htext");
  l1.append(el("span", "cmt-ref", x.ref), ...[x.project && el("span", "cmt-proj", x.project), x.status && el("span", "cmt-stat", x.status), x.draft && el("span", "cmt-stat", L("common.draft_2"))].filter(Boolean));
  const last = el("span", "cmt-last", x.last ? `${x.last.author} · ${ago(x.last.at)}: ${cmtLastText(x.last)}` : L("comments.no_comments"));
  text.append(l1, el("span", "cmt-title", x.title), last);
  const side = x.unread ? el("span", "cmt-pill", L(x.unread === 1 ? "comments.n_new_1" : "comments.n_new", { n: x.unread })) : el("span", "counter num", String(x.count));
  if (!x.unread) side.title = L("comments.n_comments", { n: x.count });
  head.append(oct("chevron-right", "cmt-chev"), x.kind === "jira" ? jiraTypeIcon(x.type) : oct("git-pull-request"), text, side);
  head.onclick = () => {
    if (cmt.open.has(x.id)) { cmt.open.delete(x.id); art.querySelector(".cmt-body")?.remove(); head.setAttribute("aria-expanded", "false"); return; }
    cmt.open.add(x.id); head.setAttribute("aria-expanded", "true");
    const body = el("div", "cmt-body"); art.append(body); cmtFill(body, x);
  };
  art.append(head);
  if (on) { const body = el("div", "cmt-body"); art.append(body); cmtFill(body, x); }
  return art;
}
// Reads the conversation (what was there is shown meanwhile), then counts it as read: the "New" marks stay while it is open.
async function cmtFill(body, x, fresh) {
  const had = cmt.threads.get(x.id);
  if (had && !fresh) cmtDraw(body, x, had); else if (!had) body.replaceChildren(loading(L("common.loading")));
  try {
    const t = await api("/api/comments/thread?id=" + encodeURIComponent(x.id));
    if (had && !fresh && !t.unread) t.keep = had; // the marks you saw the first time
    cmt.threads.set(x.id, t);
    if (body.isConnected) cmtDraw(body, x, t);
    body.onThread?.(t); // whoever shows it elsewhere (a ticket's PR) updates its counts
    if (x.unread) {
      await api("/api/comments/read", { id: x.id });
      x.unread = 0; body.closest(".cmt-item")?.classList.remove("unread");
      const pill = body.closest(".cmt-item")?.querySelector(".cmt-pill"); if (pill) pill.replaceWith(el("span", "counter num", String(x.count)));
      cmtPaint(false); body.onThread?.(t);
    }
  } catch (e) { if (!had) body.replaceChildren(el("div", "jnote", e.message)); else toast(e.message, "error"); }
}
function cmtDraw(body, x, t) {
  const keep = body.contains(document.activeElement) && document.activeElement.dataset.k;
  const fresh = new Set([...(t.keep ? [t.keep] : []), t].flatMap((v) => [...(v.entries || []), ...(v.talk || []), ...(v.threads || []).flatMap((h) => h.entries)]).filter((e) => e.fresh).map((e) => e.id));
  const redo = () => cmtFill(body, x, true);
  const acts = el("div", "cmt-acts");
  acts.append(extLink(t.url, "", "btn sm"));
  acts.lastChild.append(oct("link-external"), document.createTextNode(L(x.kind === "jira" ? "comments.open_jira" : "comments.open_github")));
  const others = [...(t.entries || []), ...(t.talk || []), ...(t.threads || []).flatMap((h) => h.entries)].filter((e) => !e.mine).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (others.length) {
    const un = el("button", "btn sm", L("comments.mark_unread")); un.type = "button";
    un.onclick = async () => {
      un.disabled = true;
      try { await api("/api/comments/read", { id: x.id, from: others.at(-1).at }); toast(L("comments.marked_unread"), 2500, "info"); cmt.threads.delete(x.id); await loadComments(); }
      catch (e) { un.disabled = false; toast(e.message, "error"); }
    };
    acts.append(un);
  }
  const out = [];
  if (x.kind === "jira") {
    const reply = cmtComposer(x, "", redo, true);
    out.push(...(t.entries.length ? t.entries.map((e) => cmtEntry(e, fresh, !e.mine && e.authorId && (() => reply.mention({ id: e.authorId, name: e.author })))) : [el("p", "cmt-none", L("comments.no_comments"))]), reply);
  } else {
    out.push(el("h3", "cmt-h", L("comments.conversation")), ...(t.talk.length ? t.talk.map((e) => cmtEntry(e, fresh)) : [el("p", "cmt-none", L("comments.no_comments"))]), cmtComposer(x, "", redo));
    const open = t.threads.filter((h) => !h.resolved), done = t.threads.filter((h) => h.resolved);
    if (t.threads.length) out.push(el("h3", "cmt-h", L("comments.review_threads")), ...open.map((h) => cmtThread(x, h, fresh, redo)));
    if (done.length) {
      const d = el("details", "cmt-done"), s = el("summary", null, L(done.length === 1 ? "comments.resolved_1" : "comments.resolved_n", { n: done.length }));
      d.open = done.some((h) => h.entries.some((e) => fresh.has(e.id))); d.append(s, ...done.map((h) => cmtThread(x, h, fresh, redo))); out.push(d);
    }
  }
  body.replaceChildren(...out, acts);
  if (keep) body.querySelector(`[data-k="${CSS.escape(keep)}"]`)?.focus();
}
function isGithubUrl(u) {
  try { return new URL(u).hostname === "github.com"; } catch { return false; }
}
// A comment: the new ones open, the rest folded to one line (who, when and how it starts). A long one shows its start and "Leer
// más". "Marcar como leído" folds a new one when you are done with it. What you fold or unfold stays so while the panel is open.
const CMT_LONG = 700;
function cmtEntry(e, fresh, answer) {
  const isNew = fresh.has(e.id) && cmt.fold.get(e.id) !== false, open = cmt.fold.get(e.id) ?? isNew;
  const d = el("div", "cmt-c" + (isNew ? " fresh" : "") + (e.mine ? " mine" : "") + (open ? "" : " shut")), h = el("div", "cmt-ch");
  const redraw = (v) => { cmt.fold.set(e.id, v); const n = cmtEntry(e, fresh, answer); d.replaceWith(n); n.querySelector(".cmt-fold").focus(); };
  const fold = el("button", "iconbtn sm cmt-fold"); fold.type = "button"; fold.append(oct("chevron-right"));
  fold.setAttribute("aria-expanded", String(open)); fold.title = L(open ? "comments.fold" : "comments.unfold"); fold.setAttribute("aria-label", fold.title);
  fold.onclick = () => redraw(!open);
  h.onclick = (ev) => { if (!ev.target.closest("a, button")) redraw(!open); };
  const t = new Date(e.at), when = el("time", null, `${t.toLocaleDateString(LANG, { day: "numeric", month: "short", ...(t.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) })} · ${ago(e.at)}`); when.dateTime = e.at; when.title = new Date(e.at).toLocaleString(LANG);
  h.append(fold, el("b", null, e.mine ? L("comments.you") : e.author), when);
  if (e.edited) h.append(el("span", "cmt-ed", L("comments.edited")));
  if (e.review) h.append(el("span", "cmt-rv " + e.review, cmtVerdict(e.review)));
  if (isNew) h.append(el("span", "cmt-newtag", L("comments.new_tag")));
  if (e.url) { const a = extLink(e.url, "", "cmt-link"); a.append(oct("link-external")); a.title = L(isGithubUrl(e.url) ? "comments.open_github" : "comments.open_jira"); a.setAttribute("aria-label", a.title); h.append(a); }
  const right = el("span", "cmt-ans");
  if (isNew) { const r = el("button", "linkbtn", L("comments.mark_read")); r.type = "button"; r.onclick = () => redraw(false); right.append(r); }
  if (answer) { const b = el("button", "linkbtn", L("comments.answer")); b.type = "button"; b.title = L("comments.answer_x", { x: e.author }); b.onclick = answer; right.append(b); }
  if (right.firstChild) h.append(right);
  d.append(h);
  if (!e.body.trim()) return d;
  if (!open) { d.append(el("div", "cmt-peek", cmtPlain(e.body))); return d; }
  const md = cmtBody(e.body), long = e.body.length > CMT_LONG || e.body.split("\n").length > 14;
  d.append(md);
  if (long) {
    const all = cmt.full.has(e.id), more = el("button", "linkbtn cmt-more", L(all ? "comments.read_less" : "comments.read_more")); more.type = "button";
    md.classList.toggle("cmt-clamp", !all); more.setAttribute("aria-expanded", String(all));
    more.onclick = () => { if (cmt.full.has(e.id)) cmt.full.delete(e.id); else cmt.full.add(e.id); const n = cmtEntry(e, fresh, answer); d.replaceWith(n); n.querySelector(".cmt-more").focus(); };
    d.append(more);
  }
  return d;
}
// GitHub comments bring some HTML (Copilot's review, PR templates): HTML comments go, <details> folds as on GitHub, the usual
// inline tags become Markdown or plain text. Everything is still built from text nodes by renderMarkdown.
const GH_TAGS = /<\/?(?:sub|sup|p|div|span|em|i|ins|del|kbd|small|center|picture|source|h[1-6]|hr|summary|details)\b[^>]*>/gi;
// Repeated until nothing changes, so removing one piece can't leave another behind ("<!<!---->--", "<<p>iframe").
function noHtmlComments(s) {
  for (let p; p !== s;) { p = s; s = s.replace(/<!--[\s\S]*?-->/g, ""); }
  return s;
}
function ghTags(s) {
  for (let p; p !== s;) {
    p = s;
    s = noHtmlComments(s).replace(/<br\s*\/?>/gi, "\n").replace(/<\/?(?:strong|b)>/gi, "**").replace(/<\/?code>/gi, "`");
    s = s.replace(/<a\s[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)");
    s = s.replace(/<img\b[^>]*?(?:alt="([^"]*)")?[^>]*>/gi, "$1");
    s = noGhTags(s);
  }
  return s;
}
function noGhTags(s) {
  for (let p; p !== s;) { p = s; s = s.replace(GH_TAGS, ""); }
  return s;
}
function cmtBody(text) {
  const root = el("div", "md");
  for (const part of noHtmlComments(text).split(/(<details\b[^>]*>[\s\S]*?<\/details>)/i)) {
    const m = part.match(/^<details\b[^>]*>\s*(?:<summary\b[^>]*>([\s\S]*?)<\/summary>)?([\s\S]*)<\/details>$/i);
    if (!m) { if (part.trim()) root.append(...renderMarkdown(ghTags(part)).childNodes); continue; }
    const d = el("details", "cmt-det"), s = el("summary", null, ghTags(m[1] || "").replace(/\*\*|`/g, "").trim() || L("comments.details"));
    d.append(s, ...renderMarkdown(ghTags(m[2])).childNodes);
    root.append(d);
  }
  return root;
}
const cmtPlain = (text) => ghTags(text).replace(/```[\s\S]*?```/g, " … ").replace(/[#>*`|]|\[([^\]]*)\]\([^)]*\)/g, (m, t) => t ?? " ").replace(/\s+/g, " ").trim();
function cmtThread(x, h, fresh, redo) {
  const d = el("div", "cmt-th" + (h.resolved ? " resolved" : "")), top = el("div", "cmt-thh");
  top.append(oct("file"), el("code", null, h.path + (h.line ? ":" + h.line : "")));
  if (h.outdated) top.append(el("span", "cmt-stat", L("comments.outdated")));
  if (h.resolved) top.append(el("span", "cmt-stat ok", L("comments.resolved")));
  d.append(top, ...h.entries.map((e) => cmtEntry(e, fresh)));
  const acts = el("div", "cmt-acts"), k = x.id + "|" + h.id;
  if (h.canReply) {
    const r = el("button", "btn sm", L("comments.reply")); r.type = "button";
    const show = () => { r.remove(); const c = cmtComposer(x, h.id, redo); acts.before(c); c.querySelector("textarea").focus(); };
    r.onclick = show; acts.append(r);
    if (cmt.drafts.get(k)) queueMicrotask(show); // half written before a redraw
  }
  const can = h.resolved ? h.canUnresolve : h.canResolve;
  if (can) {
    const b = el("button", "btn sm", L(h.resolved ? "comments.unresolve" : "comments.resolve")); b.type = "button";
    b.prepend(oct(h.resolved ? "history" : "check"));
    b.onclick = async () => {
      b.disabled = true;
      try { await api("/api/comments/resolve", { id: x.id, thread: h.id, resolve: !h.resolved }); await redo(); loadComments(true); }
      catch (e) { b.disabled = false; toast(e.message, "error"); }
    };
    acts.append(b);
  }
  if (acts.firstChild) d.append(acts);
  return d;
}
// The box to answer: in the conversation (thread "") or in a review thread. On Jira it can name who it answers.
function cmtComposer(x, thread, redo, canMention) {
  const k = x.id + "|" + thread, f = el("div", "cmt-reply"), ta = el("textarea", "input"), to = el("div", "cmt-to");
  ta.rows = 3; ta.dataset.k = "ta:" + k; ta.value = cmt.drafts.get(k)?.text || ""; ta.placeholder = L("comments.reply_placeholder");
  ta.setAttribute("aria-label", L("comments.reply_in_x", { x: x.ref }));
  let who = cmt.drafts.get(k)?.who || null;
  const keep = () => { if (ta.value || who) cmt.drafts.set(k, { text: ta.value, who }); else cmt.drafts.delete(k); };
  const showWho = () => {
    to.hidden = !who; if (!who) return to.replaceChildren();
    const x2 = el("button", "iconbtn sm"); x2.type = "button"; x2.append(oct("x")); x2.title = L("comments.no_mention"); x2.setAttribute("aria-label", x2.title);
    x2.onclick = () => { who = null; keep(); showWho(); ta.focus(); };
    to.replaceChildren(el("span", null, L("comments.reply_to_x", { x: "@" + who.name })), x2);
  };
  showWho();
  const send = el("button", "btn sm primary", L("comments.reply")); send.type = "button"; send.dataset.k = "send:" + k;
  const go = async () => {
    if (!ta.value.trim()) { toast(L("comments.empty"), "warning"); ta.focus(); return; }
    send.disabled = ta.disabled = true;
    try {
      await api("/api/comments/reply", { id: x.id, text: ta.value, thread, ...(canMention && who && { mention: who }) });
      cmt.drafts.delete(k); toast(L("comments.sent"), 2500, "success");
      await redo(); loadComments(true);
    } catch (e) { toast(e.message, "error"); send.disabled = ta.disabled = false; }
  };
  send.onclick = go;
  ta.oninput = keep;
  ta.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); } };
  const row = el("div", "cmt-send"); row.append(el("span", "cmt-hint", L("comments.send_hint")));
  // Claude proposes the reply (or improves what is written) with the ticket or PR, its comments and the panel's tasks; you review it.
  const ask = el("button", "btn sm", L("comments.propose")); ask.type = "button"; ask.title = L(x.kind === "jira" ? "comments.propose_title" : "comments.propose_title_pr"); ask.prepend(oct("sparkle-fill"));
  ask.onclick = async () => {
    ask.disabled = send.disabled = ta.disabled = true; ask.lastChild.textContent = L("comments.proposing");
    try {
      const r = await api("/api/comments/propose", { id: x.id, to: who?.name || "", draft: ta.value, thread });
      ta.value = r.text; keep();
    } catch (e) { toast(e.message, "error"); }
    ask.disabled = send.disabled = ta.disabled = false; ask.lastChild.textContent = L("comments.propose"); ta.focus();
  };
  row.append(ask);
  row.append(send);
  f.append(to, ta, row);
  f.mention = (m) => { who = m; keep(); showWho(); ta.focus(); };
  return f;
}

// Read now, every minute and a half while the panel is in sight, and when you come back to it.
setInterval(() => { if (document.visibilityState === "visible") loadComments(); }, CMT_EVERY);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - cmt.at > 30_000) loadComments(); });
loadComments();
