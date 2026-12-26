// Automatic model, "ask me first": the switch waits a few seconds for a yes; no answer = same model.
const offerEnds = new Map(); // offer id -> local deadline (the server only says how long it waits)
let offerTick = null;
function renderOffer(box) {
  const o = current.modelOffer;
  if (!o) { clearInterval(offerTick); offerTick = null; return; }
  if (!offerEnds.has(o.id)) offerEnds.set(o.id, Date.now() + o.ms);
  const wrap = el("div", "merge offer");
  const ic = el("div", "icon q"); ic.append(oct("zap")); wrap.append(ic);
  const bx = el("div", "box q");
  const s1 = el("div", "sec"); s1.append(el("h2", null, L("chat.looks_like_routine_work")));
  s1.append(el("div", "muted", L("chat.should_m_do_cheaper_usually", { m: o.name, f: o.from })));
  const s2 = el("div", "sec row");
  const yes = el("button", "btn primary", L("chat.switch_m", { m: o.name })); yes.type = "button";
  const left = el("span", "left"); yes.append(" ", left);
  const no = el("button", "btn", L("chat.stay_m", { m: o.from })); no.type = "button";
  const go = async (accept) => { yes.disabled = no.disabled = true; try { await api(`/api/chats/${current.id}/model-offer`, { id: o.id, accept }); } catch (e) { toast(e.message, "error"); } };
  yes.onclick = () => go(true); no.onclick = () => go(false);
  const bar = el("div", "bar"); const fill = el("i"); bar.append(fill);
  s2.append(yes, no); bx.append(s1, s2, bar); wrap.append(bx); box.append(wrap);
  const tick = () => {
    const ms = Math.max(0, offerEnds.get(o.id) - Date.now());
    left.textContent = `(${Math.ceil(ms / 1000)} s)`; fill.style.width = (100 * ms / o.ms) + "%";
  };
  tick(); clearInterval(offerTick); offerTick = setInterval(tick, 200);
}

function renderPending() {
  renderSuggest(); renderQueue();
  // Every event of the task comes through here: drawn again only when what it asks changes, so an option picked, a
  // half-written answer and the cursor stay while Claude's turn moves on in the background.
  const box = $("#pending"), p = current.pending, o = current.modelOffer;
  const sig = JSON.stringify([current.id, p || null, o?.id || null]);
  if (box.dataset.sig === sig && (box.childElementCount || (!p && !o))) return;
  box.dataset.sig = sig; box.replaceChildren();
  renderOffer(box);
  if (!p) return;
  const isQ = p.kind !== "permission";
  const wrap = el("div", "merge");
  const ic = el("div", "icon" + (isQ ? " q" : "")); ic.append(oct(isQ ? "question" : "shield-check")); wrap.append(ic);
  const bx = el("div", "box" + (isQ ? " q" : ""));
  if (!isQ) {
    const s1 = el("div", "sec"); s1.append(el("h2", null, L("chat.claude_asks_permission")));
    const what = el("div", "muted mono"); what.append(document.createTextNode(noEmoji(p.title))); s1.append(what);
    if (p.detail) s1.append(el("pre", null, p.detail));
    const s2 = el("div", "sec row");
    const yes = el("button", "btn primary", L("chat.allow")); yes.type = "button";
    const always = el("button", "btn", L("chat.allow_dont_ask_again")); always.type = "button";
    const no = el("button", "btn danger", L("chat.deny")); no.type = "button";
    const why = el("input", "input"); why.placeholder = L("chat.optional_why_not_what_should");
    yes.onclick = () => answer({ decision: "allow" });
    always.onclick = () => answer({ decision: "always" });
    no.onclick = () => answer({ decision: "deny", message: why.value });
    s2.append(yes); if (p.canAlways) s2.append(always); s2.append(no, why);
    bx.append(s1, s2);
  } else {
    const s1 = el("div", "sec"); s1.append(el("h2", null, L("chat.claude_asks")));
    const answers = {};
    for (const q of p.questions || []) {
      const qd = el("div", "q"); qd.append(el("b", null, q.question));
      const opts = el("div", "opts"); const chosen = new Set();
      for (const o of q.options || []) {
        const b = el("button", "opt"); b.type = "button"; b.setAttribute("aria-pressed", "false");
        b.append(el("span", null, o.label)); if (o.description) b.append(el("small", null, o.description));
        b.onclick = () => {
          if (q.multiSelect) { chosen.has(o.label) ? chosen.delete(o.label) : chosen.add(o.label); b.setAttribute("aria-pressed", String(chosen.has(o.label))); }
          else { chosen.clear(); chosen.add(o.label); opts.querySelectorAll(".opt").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); }
          answers[q.question] = [...chosen].join(", ");
        };
        opts.append(b);
      }
      const other = el("input", "input other"); other.placeholder = L("chat.another_answer_type");
      other.oninput = () => { if (other.value.trim()) { answers[q.question] = other.value.trim(); chosen.clear(); opts.querySelectorAll(".opt").forEach((x) => x.setAttribute("aria-pressed", "false")); } };
      qd.append(opts, other); s1.append(qd);
    }
    const s2 = el("div", "sec row"); const ok = el("button", "btn primary", L("chat.answer")); ok.type = "button";
    ok.onclick = () => {
      const missing = (p.questions || []).filter((q) => !answers[q.question]);
      if (missing.length) return toast(L("chat.still_answer") + missing[0].question, "warning");
      answer({ answers });
    };
    s2.append(ok); bx.append(s1, s2);
  }
  wrap.append(bx); box.append(wrap);
}

function renderChat(scroll) { renderHeader(); renderLog(scroll); renderAsks(); renderPending(); }

// First message in an open folder's empty task: now the task exists (in its own copy if others work there).
async function startFromFolder(project, text) {
  const t = $("#text"), btn = $("#sendBtn");
  const p = state.projects.find((x) => x.name === project);
  const worktree = !!p?.branch && wantWorktree(state.chats.some((c) => c.project === project));
  const att = takeAttachments();
  t.value = ""; autosize(); histMark(); btn.disabled = true; localStorage.removeItem(draftKey("project:" + project));
  try {
    const { id } = await api("/api/chats", { project, text, files: att.map((a) => a.path), mode: $("#mode").value, model: $("#model").value, effort: $("#effort").value, worktree, ...(p?.workspace && { activeRepo: repoInView({ project }) }),
      ...(!folderModelPicked && { autoModel: prefs.autoModel || "", autoAccept: !!prefs.autoAccept }) });
    await refreshState(); openChat(id);
  } catch (e) { toast(e.message, 6000, "error"); localStorage.setItem(draftKey("project:" + project), text); if (projView === project && !current) { t.value = text; autosize(); histMark(); putBackAttachments(att); } }
  finally { btn.disabled = false; }
}
async function answer(body) {
  try { await api(`/api/chats/${current.id}/answer`, { pendingId: current.pending.id, ...body }); } catch (e) { toast(e.message, "error"); }
}
async function sendText() {
  const t = $("#text"); const text = t.value.trim();
  if (attachments.some((a) => !a.path)) return toast(L("chat.wait_files_finish_uploading"), 3000, "info");
  const has = text || attachments.length;
  if (has && !current && projView) return startFromFolder(projView, text);
  if (!has || !current) return;
  const id = current.id;
  const att = takeAttachments();
  t.value = ""; autosize(); histMark(); localStorage.removeItem(draftKey(id));
  if (TOUCH) t.blur(); // the keyboard goes, to read the answer
  try { await api(`/api/chats/${id}/send`, { text, files: att.map((a) => a.path) }); }
  catch (e) { toast(e.message, "error"); localStorage.setItem(draftKey(id), text); if (current?.id === id) { t.value = text; autosize(); histMark(); putBackAttachments(att); } }
}

