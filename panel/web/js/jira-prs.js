// ---------- DEV (every role but QA): how the PRs of each open ticket are doing, under it in the Jira tab ----------
// The same read as QA's "Listo para probar" (/api/jira/ready, cached 60 s here and on the server): reviews, comments,
// CI and conflicts of each open PR; a merged one is only said. Tickets without PRs show nothing.
// What is already known shows at once; a ticket not read yet shows a skeleton line until the server answers.
async function devPrsAfterJira(list, project, fresh) {
  if (qaRole()) return;
  const rows = [...list.querySelectorAll(".jissue[data-key]")].filter((r) => r.dataset.cat !== "done");
  if (!rows.length) return;
  const seq = (devPrsAfterJira.seq = (devPrsAfterJira.seq || 0) + 1);
  const known = (row) => qaMemGet(qaReadyMem, `${project}|${row.dataset.key}`);
  for (const row of rows) { const r = known(row); if (r) devPrsPaint(row, r); else devPrsSkeleton(row); }
  const keys = rows.map((r) => r.dataset.key).filter((k) => fresh || !qaMemGet(qaReadyMem, `${project}|${k}`));
  for (let n = 0; n < keys.length; n += 60) { // the server takes 60 tickets per request
    try {
      const r = await api(`/api/jira/ready?project=${encodeURIComponent(project)}&keys=${keys.slice(n, n + 60).map(encodeURIComponent).join(",")}${fresh ? "&fresh=1" : ""}`);
      for (const [k, v] of Object.entries(r.items || {})) qaReadyMem.set(`${project}|${k}`, { t: Date.now(), data: v });
    } catch { break; } // no PR line is better than a wrong one: the skeletons go and the list stays as it is
  }
  if (seq !== devPrsAfterJira.seq || !list.isConnected) return;
  for (const row of rows) devPrsPaint(row, known(row));
}
function devPrsSkeleton(row) {
  const box = el("div", "jprs skel"); box.setAttribute("aria-hidden", "true");
  const line = el("div", "jpr"); line.append(el("span", "bar"), el("span", "bar"));
  box.append(line);
  row.querySelector(".jtop").after(box);
}
// One line per PR, all alike: its state and link on the left; on the right, in a fixed order and column, review,
// comments, checks and conflicts as an icon (and a number when there is one). The words are in the tooltip.
function devPrsPaint(row, r) {
  row.querySelector(".jprs")?.remove();
  const prs = (r?.prs || []).filter((p) => p.state === "OPEN" || p.state === "MERGED");
  if (!prs.length) return;
  const box = el("div", "jprs");
  const chip = (kind, icon, label, text = "") => {
    const s = el("span", "gst " + kind); s.title = label; s.setAttribute("role", "img"); s.setAttribute("aria-label", label);
    s.append(oct(icon), document.createTextNode(text)); return s;
  };
  for (const p of prs) {
    const line = el("div", "jpr"), merged = p.state === "MERGED";
    const name = extLink(p.url, `${String(p.repo).split("/").pop()}#${p.number}`); name.title = p.title || p.repo;
    line.append(chip(merged ? "done" : p.draft ? "muted" : "ok", merged ? "git-merge" : p.draft ? "pencil" : "git-pull-request",
      L(merged ? "common.merged" : p.draft ? "common.draft_2" : "common.open")), name);
    // Four slots (review, comments, checks, conflicts), empty when there is nothing, so the columns line up.
    const st = el("span", "jprst"), slot = () => st.appendChild(el("span"));
    const [rev, com, ci, warn] = [slot(), slot(), slot(), slot()];
    if (merged) st.replaceChildren();
    else {
      if (p.review === "APPROVED") rev.append(chip("ok", "check", L("common.approved")));
      else if (p.review === "CHANGES_REQUESTED") rev.append(chip("fail", "file-diff", L("common.changes_requested")));
      else if (p.review === "REVIEW_REQUIRED") rev.append(chip("pend", "eye", L("jira_prs.waiting_review")));
      if (p.comments) com.append(chip("muted", "comment", L(p.comments === 1 ? "jira_prs.1_comment" : "jira_prs.n_comments", { n: p.comments }), String(p.comments)));
      const c = p.ci;
      if (c?.state === "failure") ci.append(chip("fail", "x-circle-fill", [L("common.n_t_failing", { n: c.fail, t: c.total }), ...c.failed].join("\n"), `${c.fail}/${c.total}`));
      else if (c?.state === "pending") ci.append(chip("pend", "clock", L("common.n_running", { n: c.pending }), String(c.pending)));
      else if (c?.state === "success") ci.append(chip("ok", "check-circle-fill", `${c.ok}/${c.total} ok`, `${c.ok}/${c.total}`));
      if (p.conflicts) warn.append(chip("fail", "alert", L("jira_prs.conflicts")));
      else if (p.error) warn.append(chip("muted", "info", L("qa.no_data")));
    }
    line.append(st);
    box.append(line);
  }
  row.querySelector(".jtop").after(box);
  // The Claude task's own line says the same PRs with less: what is here goes from there.
  const seen = new Set(prs.map((p) => p.url)), deliv = row.querySelector(".jdeliv");
  if (deliv) { deliv.querySelectorAll("a").forEach((a) => seen.has(a.href) && a.parentElement.remove()); if (!deliv.children.length) deliv.remove(); }
}
