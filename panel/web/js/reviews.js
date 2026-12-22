// ---------- Review requests (topbar button, in a dialog): PRs in any repo, not only the open task's ----------
let revShowHidden = false;
// Hide a review request until the PR changes (the server keeps it), or show it again.
async function hideReview(x, hide, btn) {
  btn.disabled = true;
  try { await api("/api/reviews/hide", { url: x.url, updated: x.updated, hide }); await loadReviews(); }
  catch (e) { btn.disabled = false; toast(e.message, 6000, "error"); }
}
async function loadReviews() {
  let r;
  try { r = await api("/api/reviews"); } catch (e) { r = { reviews: [], error: e.message }; }
  const all = r.reviews, list = all.filter((x) => !x.hidden), hidden = all.filter((x) => x.hidden);
  const cnt = $("#cntRev"); cnt.textContent = list.length; cnt.hidden = !list.length;
  paintNotices();
  $("#revBtn").title = list.length ? L(list.length > 1 ? "common.n_prs_need_review" : "common.pr_needs_review", { n: list.length }) : L("common.prs_where_review_requested_any");
  if (!hidden.length) revShowHidden = false;
  const tail = [];
  if (hidden.length) {
    const t = el("button", "btn sm"); t.type = "button";
    t.textContent = L(revShowHidden ? "reviews.hide_hidden_ones" : "reviews.show_hidden_n", { n: hidden.length });
    t.onclick = () => { revShowHidden = !revShowHidden; loadReviews(); };
    const b = el("div", "gbtns"); b.append(t); tail.push(b);
  }
  const shown = revShowHidden ? [...list, ...hidden] : list;
  if (!shown.length) { $("#revList").replaceChildren(el("div", "ptempty", r.error || L(hidden.length ? "reviews.no_review_requests_left_view" : "reviews.nobody_asked_review")), ...tail); return; }
  $("#revList").replaceChildren(...shown.map((x) => {
    const row = el("div", "gpr");
    const top = el("div", "gtop"); top.append(oct("eye"), extLink(x.url, `${x.repo}#${x.number}`), el("span", null, `${x.author || ""} · ${ago(x.updated)}`));
    row.append(top, el("div", "gtitle", x.title));
    const hb = el("button", "btn sm"); hb.type = "button";
    if (x.hidden) {
      row.classList.add("revhidden");
      hb.append(oct("eye"), document.createTextNode(L("reviews.show_again")));
      hb.onclick = () => hideReview(x, false, hb);
    } else {
      hb.append(oct("x"), document.createTextNode(L("common.hide")));
      hb.title = L("reviews.wont_show_alert_again_until");
      hb.onclick = () => hideReview(x, true, hb);
    }
    // Claude can only review it in a local copy of the repo: a project here that holds it.
    if (x.project) {
      const key = `gh:${x.repo}:review#${x.number}`;
      const revTask = linkedTask(x.project, bySource(key));
      if (revTask) row.append(ownerButton(revTask, "#" + x.number, "#" + x.number));
      if (!(revTask && !revTask.archived)) {
        const b = el("div", "gbtns");
        const rev = el("button", "btn sm"); rev.type = "button"; rev.append(oct("sparkle-fill"), document.createTextNode(L("common.let_claude_review")));
        rev.title = L("reviews.opens_new_task_reads_pr");
        rev.onclick = () => {
          $("#revDlg").close();
          ghFixTask(x.project, x.localRepo, rev, L("reviews.review_pr_n_t", { n: x.number, t: x.title }),
            L("reviews.ive_been_asked_review_pr", { n: x.number, repo: x.repo, url: x.url }), [key]);
        };
        b.append(rev, hb); row.append(b);
        return row;
      }
    }
    const b = el("div", "gbtns"); b.append(hb); row.append(b);
    return row;
  }), ...tail);
}
$("#revBtn").onclick = () => { $("#revDlg").showModal(); loadReviews(); };
loadReviews();
