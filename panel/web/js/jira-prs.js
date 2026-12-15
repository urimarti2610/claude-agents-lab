// ---------- DEV (every role but QA): how the PRs of each open ticket are doing, under it in the Jira tab ----------
// The same read as QA's "Listo para probar" (/api/jira/ready, cached 60 s here and on the server): reviews, comments,
// CI and conflicts of each open PR; a merged one is only said. Tickets without PRs show nothing.
async function devPrsAfterJira(list, project, fresh) {
  if (qaRole()) return;
  const rows = [...list.querySelectorAll(".jissue[data-key]")].filter((r) => r.dataset.cat !== "done");
  if (!rows.length) return;
  const seq = (devPrsAfterJira.seq = (devPrsAfterJira.seq || 0) + 1);
  const keys = rows.map((r) => r.dataset.key).filter((k) => fresh || !qaMemGet(qaReadyMem, `${project}|${k}`));
  for (let n = 0; n < keys.length; n += 60) { // the server takes 60 tickets per request
    try {
      const r = await api(`/api/jira/ready?project=${encodeURIComponent(project)}&keys=${keys.slice(n, n + 60).map(encodeURIComponent).join(",")}${fresh ? "&fresh=1" : ""}`);
      for (const [k, v] of Object.entries(r.items || {})) qaReadyMem.set(`${project}|${k}`, { t: Date.now(), data: v });
    } catch { break; } // no PR line is better than a wrong one: the list stays as it is
  }
  if (seq !== devPrsAfterJira.seq || !list.isConnected) return;
  for (const row of rows) devPrsPaint(row, qaMemGet(qaReadyMem, `${project}|${row.dataset.key}`));
}
function devPrsPaint(row, r) {
  row.querySelector(".jprs")?.remove();
  const prs = (r?.prs || []).filter((p) => p.state === "OPEN" || p.state === "MERGED");
  if (!prs.length) return;
  const box = el("div", "jprs");
  for (const p of prs) {
    const line = el("div", "gmeta");
    line.append(extLink(p.url, `${String(p.repo).split("/").pop()}#${p.number}`));
    if (p.state === "MERGED") { line.append(gst("ok", "git-merge", L("common.merged"))); box.append(line); continue; }
    if (p.draft) line.append(gst("muted", "pencil", L("common.draft_2")));
    if (p.review === "APPROVED") line.append(gst("ok", "check", L("common.approved")));
    else if (p.review === "CHANGES_REQUESTED") line.append(gst("fail", "comment", L("common.changes_requested")));
    else if (p.review === "REVIEW_REQUIRED") line.append(gst("pend", "eye", L("jira_prs.waiting_review")));
    if (p.comments) line.append(gst("muted", "comment-discussion", L(p.comments === 1 ? "jira_prs.1_comment" : "jira_prs.n_comments", { n: p.comments })));
    const c = p.ci;
    if (c?.state === "failure") { const s = gst("fail", "x-circle-fill", L("common.n_t_failing", { n: c.fail, t: c.total })); s.title = c.failed.join("\n"); line.append(s); }
    else if (c?.state === "pending") line.append(gst("pend", "clock", L("common.n_running", { n: c.pending })));
    else if (c?.state === "success") line.append(gst("ok", "check-circle-fill", `${c.ok}/${c.total} ok`));
    if (p.conflicts) line.append(gst("fail", "alert", L("jira_prs.conflicts")));
    if (p.error) line.append(gst("muted", "info", L("qa.no_data")));
    box.append(line);
  }
  row.querySelector(".jtop").after(box);
}
