// ---------- several PRs at once: direct actions (gh) or a task for Claude ----------
const prSel = new Set(); let prSelFor = null, bulkCtx = null;
// The checkboxes only show after "Bulk actions": the list stays clean until you want several at once.
let prPicking = false;
function setPrPicking(on) {
  prPicking = on; if (!on) prSel.clear();
  for (const [row, p] of ghPrRows.rows) {
    row.classList.toggle("pick", on);
    const cb = row.querySelector(".prsel"); cb.hidden = !on; cb.checked = prSel.has(p.number);
  }
  renderBulk();
}
const bulkBox = el("div", "gbulk"); bulkBox.setAttribute("role", "region"); bulkBox.setAttribute("aria-label", L("github_bulk.actions_selected_prs"));
function bulkButton(label, icon, fn, { danger, confirm } = {}) {
  const b = el("button", "btn sm" + (danger ? " danger" : "")); b.type = "button";
  if (icon) b.append(oct(icon));
  b.append(document.createTextNode(label));
  let armed = false, t;
  b.onclick = () => {
    // Hard to undo (merge, close): first click arms, second runs.
    if (confirm && !armed) {
      armed = true; b.dataset.armed = "1"; b.lastChild.textContent = confirm; clearTimeout(t);
      t = setTimeout(() => { armed = false; delete b.dataset.armed; b.lastChild.textContent = label; }, 5000);
      return;
    }
    clearTimeout(t); armed = false; delete b.dataset.armed; b.lastChild.textContent = label; return fn(b);
  };
  return b;
}
// A tab with nothing to show: icon and one line, centered.
function gempty(icon, text) { const d = el("div", "gempty"); d.append(oct(icon), el("span", null, text)); return d; }
function renderBulk() {
  if (!bulkCtx || ghBusy.get(bulkBox.dataset.lock)?.done === false) return; // at work: drawn again when it ends
  const { g } = bulkCtx;
  const sel = g.prs.filter((p) => prSel.has(p.number));
  bulkBox.replaceChildren();
  bulkBox.classList.toggle("idle", !sel.length);
  if (!prPicking) {
    const go = el("button", "btn sm"); go.type = "button"; go.append(oct("checklist"), document.createTextNode(L("github_bulk.bulk_actions")));
    go.onclick = () => { setPrPicking(true); bulkBox.querySelector("input")?.focus(); };
    bulkBox.append(go);
    return;
  }
  const head = el("div", "gbtns");
  const all = el("input"); all.type = "checkbox"; all.checked = sel.length === g.prs.length; all.indeterminate = sel.length > 0 && sel.length < g.prs.length;
  all.setAttribute("aria-label", L("github_bulk.select_all"));
  all.onchange = () => { all.checked ? g.prs.forEach((p) => prSel.add(p.number)) : prSel.clear(); setPrPicking(true); };
  head.append(all, el("b", null, sel.length ? L(sel.length === 1 ? "github_bulk.n_selected" : "github_bulk.n_selected_2", { n: sel.length }) : L("github_bulk.select_several")));
  const stop = el("button", "linkbtn gstop", L("github_bulk.stop_selecting")); stop.type = "button";
  stop.onclick = () => setPrPicking(false);
  head.append(stop);
  bulkBox.append(head);
  if (!sel.length) return;
  const n = sel.length, list = sel.map((p) => "#" + p.number).join(" ");
  const method = g.methods.includes(prefs.merge) ? prefs.merge : g.methods[0];
  const direct = el("div", "gbtns");
  if (method) direct.append(bulkButton(L("github_bulk.merge"), "git-merge", (b) => bulkDirect("merge", sel, b), { confirm: L("github_bulk.merge_n_m", { n, m: MERGE_LABEL[method].toLowerCase() }) }));
  direct.append(
    bulkButton(L("common.update_branch"), "sync", (b) => bulkDirect("update-branch", sel, b)),
    bulkButton(L("common.close"), "x", (b) => bulkDirect("close", sel, b), { danger: true, confirm: L("github_bulk.close_n_without_merging", { n }) }),
  );
  const claude = el("div", "gbtns");
  claude.append(el("span", "muted", L("github_bulk.claude")),
    bulkButton(L("common.review"), "eye", () => bulkClaude("review", sel)),
    bulkButton(L("github_bulk.merge_sequence"), "sparkle-fill", () => bulkClaude("merge", sel)),
    bulkButton(L("common.fix"), "tools", () => bulkClaude("fix", sel)));
  bulkBox.append(direct, claude, el("div", "jnote", L("github_bulk.list_direct_actions_run_panel", { list })));
}
// One after another, in list order, so a merge can't race the next one.
function bulkDirect(action, sel, btn) {
  const { g, project, repo } = bulkCtx;
  const method = g.methods.includes(prefs.merge) ? prefs.merge : g.methods[0];
  return ghAction(btn, action === "merge" ? L("github.merging") : btn.textContent, async () => {
    const ok = [], bad = [];
    for (const p of sel) {
      toast(`#${p.number}…`, 60_000, "info");
      try {
        const body = { project, repo, number: p.number };
        if (action === "merge") {
          if (p.draft) throw new Error(L("github_bulk.draft"));
          // Behind its base: the server brings it in and leaves it to auto-merge (when the repo allows it).
          if (!MERGEABLE.has(p.state) && !(p.state === "BEHIND" && g.autoMerge)) throw new Error(STATE_NOTE[p.state] || L("github_bulk.github_wont_merge_right_now"));
          const r = await api("/api/gh/merge", { ...body, method, deleteBranch: true, jiraKey: p.jiraKey || "" });
          ok.push(`#${p.number}${r.merged === false ? ` (${L(r.auto ? "github.auto_merge_on" : "common.update_branch")})` : r.jiraStatus ? ` (${r.jiraKey} → ${r.jiraStatus})` : r.jiraNote ? ` (${r.jiraNote})` : ""}`);
        } else {
          await api(`/api/gh/${action}`, body);
          ok.push("#" + p.number);
        }
        prSel.delete(p.number);
      } catch (e) { bad.push(`#${p.number}: ${e.message}`); }
    }
    const verb = L({ merge: "github_bulk.merged", close: "github_bulk.closed", "update-branch": "github_bulk.updated" }[action]);
    toast([ok.length && `${verb}: ${ok.join(", ")}`, bad.length && L("github_bulk.failed_x", { x: bad.join(" · ") })].filter(Boolean).join(" — "), bad.length ? 12_000 : 6000, bad.length ? (ok.length ? "warning" : "error") : "success");
    if (action === "merge") jiraChanged();
  }, sel.map((p) => ghKey(g, "#" + p.number)));
}
// A new task that works through the selected PRs; you follow it in its own chat.
async function bulkClaude(kind, sel) {
  const { g, project, repo } = bulkCtx;
  const method = g.methods.includes(prefs.merge) ? prefs.merge : g.methods[0] || "squash";
  const lines = sel.map((p) => `- #${p.number} "${p.title}" (${p.branch} → ${p.base})${p.draft ? L("github_bulk.draft_2") : ""}` +
    `${p.checks.fail ? L("github_bulk.failing_x", { x: p.checks.failed.join(", ") }) : ""}${STATE_NOTE[p.state] && p.state !== "DRAFT" ? ` [${STATE_NOTE[p.state]}]` : ""}` +
    `${p.jiraKey ? ` [Jira ${p.jiraKey}]` : ""} ${p.url}`).join("\n");
  const nums = sel.map((p) => "#" + p.number).join(", ");
  const T = {
    review: {
      title: L("github_bulk.review_nums", { nums }), worktree: false, mode: "default",
      text: L("github_bulk.review_these_prs_repo_lines", { repo: g.repo, lines }),
    },
    merge: {
      title: L("github_bulk.merge_nums", { nums }), worktree: true, mode: "default",
      text: L("github_bulk.merge_these_prs_repo_one", { repo: g.repo, method, lines }),
    },
    fix: {
      title: L("github_bulk.fix_nums", { nums }), worktree: true, mode: prefs.mode, ...newModel(),
      text: L("github_bulk.these_prs_repo_cannot_merged", { repo: g.repo, lines }),
    },
  }[kind];
  try {
    const { id } = await api("/api/chats", { project, repo: state.projects.find((x) => x.name === project)?.workspace ? repo : "", title: T.title.slice(0, 80), text: T.text, sources: sel.map((p) => ghKey(g, "#" + p.number)), mode: T.mode, worktree: T.worktree });
    toast(L(kind === "merge" ? "github_bulk.task_created_propose_plan_first" : "common.task_created"), 6000);
    prSel.clear();
    await refreshState(); openChat(id); location.hash = id;
  } catch (e) { toast(e.message, 6000, "error"); }
}
