const extOpen = new Set(); // which "MCP y skills" rows show their calls (kept across re-renders)
function renderHeader() {
  const c = current;
  identicon($("#heroAvatar"), c.project);
  $("#heroProject").textContent = c.repo ? `${c.project} / ${c.repo}` : c.project;
  const hj = $("#heroJira"), hk = jiraKeyOf(c); hj.hidden = !hk;
  if (hk) { hj.replaceChildren(oct("issue-opened"), document.createTextNode(hk)); hj.title = L("details.task_works_k", { k: hk }); if (state.jiraSite) hj.href = `https://${state.jiraSite}/browse/${hk}`; else hj.removeAttribute("href"); }
  const gi = $("#gitInit"); gi.hidden = c.isRepo !== false || !c.canInit;
  if (document.activeElement !== $("#title")) $("#title").value = c.title || "";
  fitTitle();
  const arch = !!c.archived;
  $("#stateLabel").className = "state " + (arch ? "archived" : c.status);
  $("#stateLabel").replaceChildren(...(arch ? [oct("archive"), document.createTextNode(L("common.archived"))]
    : [oct(STATUS_ICON[c.status], c.status === "working" ? "spin" : ""), document.createTextNode(statusText(c))]));
  // Archived: read only. The message box gives way to a bar that reactivates (unarchives) it.
  $("#composer").classList.toggle("archived", arch); $("#archBar").hidden = !arch;
  $("#archBtn").hidden = $("#sumBtn").hidden = $("#renameBtn").hidden = arch;
  $("#title").readOnly = arch;
  const act = $("#activity"); act.replaceChildren();
  if (arch) act.append(document.createTextNode(L("details.archived_ago", { ago: ago(c.updated) })));
  else if (c.status === "working") { act.append(oct(TOOL_ICON[c.activityIcon] || "sync"), document.createTextNode(noEmoji(c.activity))); }
  else act.append(document.createTextNode(c.status === "waiting" ? L("details.answer_waiting_below") : c.turns ? L("details.waiting_next_message_ago", { ago: ago(c.updated) }) : L("details.not_started_yet")));
  $("#stopBtn").hidden = arch || c.status === "idle";
  const asks = !arch && c.status === "waiting"; $("#chatBtn").classList.toggle("asks", asks); $("#chatBtn").title = L(asks ? "ticket.talk_waits" : "main.show_session_title"); // shown while the conversation is hidden
  renderAgentsSide();
  renderRepoBar();
  renderQuality(c);
  const m = c.mode || "default";
  if (document.activeElement !== $("#mode")) $("#mode").value = m;
  syncModelUI();
  $("#mode").className = "m-" + m;
  $("#hint").textContent = L(c.status === "idle" ? "common.enter_ctrl_enter_sends_shift" : "details.can_write_while_works_read");
  renderDetails(c);
}
// The Detalles tab. With an open folder and no task yet, c is just { project }: it shows its empty state.
function renderDetails(c) {
  renderTaskPrs(c);
  const ctx = $("#sbContext"); ctx.replaceChildren();
  if (c.context) {
    const pct = c.context.pct;
    const bar = el("div", "bar" + (pct >= 90 ? " crit" : pct >= 75 ? " warn" : "")); const f = el("i"); f.style.width = Math.min(100, pct) + "%"; bar.append(f);
    ctx.append(el("div", "val num", L("details.pct_used", { pct })), bar, el("div", "muted mono", `${ktok(c.context.used)} / ${ktok(c.context.max)} tokens`));
  } else ctx.append(el("div", "muted", L("details.calculated_after_first_answer")));
  // The project's shared context: view it, or add it from an external document right here.
  const doc = c.project && state.sharedDocs?.[c.project];
  if (c.project && state.projects?.some((p) => p.name === c.project)) {
    const box = el("div", "sbdoc");
    if (doc) {
      const b = el("button", "linkbtn"); b.type = "button";
      b.append(oct("file"), document.createTextNode(L("details.view_projects_context")));
      b.onclick = () => openContextView(c.project);
      box.append(el("span", "muted", L("details.shared_document_t", { t: doc.title ? `«${doc.title}»` : doc.url })), b);
      const miss = missingLink(c.project, doc); if (miss) box.append(miss);
    } else {
      const add = el("button", "linkbtn"); add.type = "button";
      add.append(oct("plus"), document.createTextNode(L("common.add_external_document")));
      add.title = L("details.confluence_page_github_md_file");
      add.onclick = () => box.replaceChildren(el("span", "muted", L("details.link_projects_document")), docEditor(c.project, null, (ok) => { renderDetails(c); if (ok) openContextView(c.project); }));
      box.append(el("span", "muted", L("details.project_no_shared_context_yet")), add);
    }
    if (jiraStatus.configured) {
      const f = el("button", "linkbtn"); f.type = "button"; f.append(oct("git-branch"), document.createTextNode(L("details.see_jira_workflow")));
      f.onclick = () => goCamino({ tab: "todo", project: c.project }); // the path, with what each step means
      box.append(f);
    }
    ctx.append(box);
  }
  const dl = $("#sbTokens"); dl.replaceChildren();
  const t = c.tokens || {};
  for (const [k, v] of [["details.input", t.input], ["common.output", t.output], ["details.cache_read", t.cacheRead], ["details.cache_written", t.cacheWrite]]) dl.append(el("dt", null, L(k)), el("dd", "num", ktok(v || 0)));
  dl.append(el("dt", null, L("common.model")), el("dd", null, c.model || "—"));
  // MCP servers and skills of this task: the ones it used first (latest on top), then the ones only loaded.
  const ext = Object.entries(c.ext || {}).sort(([, a], [, b]) => (b.last || 0) - (a.last || 0) || (b.tokens || 0) - (a.tokens || 0));
  const ul = $("#sbExt"); ul.replaceChildren();
  if (!ext.length) ul.append(el("li", "muted", L("details.none_used_yet")));
  // Bar chart: each MCP's tokens in this task's context, scaled to the largest one.
  const maxTok = Math.max(1, ...ext.map(([, x]) => x.tokens || 0));
  const mcpTok = ext.reduce((a, [, x]) => a + (x.tokens || 0), 0);
  for (const [k, x] of ext) {
    const skill = k.startsWith("skill:"), name = k.slice(k.indexOf(":") + 1).replace(/_/g, " ");
    const li = el("li");
    const uses = x.calls ? L(x.calls === 1 ? "common.1_use" : "common.n_uses", { n: x.calls }) + " · " + ago(x.last) : L("details.loaded_not_used");
    li.title = `${L(skill ? "common.skill" : "details.mcp_server")} ${name}: ${uses}` + (x.tokens ? ` · ${x.tokens.toLocaleString()} ${L("details.tokens_context")}` : "");
    li.append(oct(skill ? "gear" : "plug"), el("span", "ename", name), el("span", "num eval", x.tokens ? ktok(x.tokens) + " tok" : ""));
    if (x.tokens) { const bar = el("div", "bar"); const f = el("i"); f.style.width = Math.max(2, (x.tokens / maxTok) * 100) + "%"; bar.append(f); li.append(bar); }
    if (x.recent?.length) {
      // What it looked up: newest first; a click takes you to that call in the conversation.
      const det = el("details", "emeta"); det.open = extOpen.has(k);
      det.ontoggle = () => det.open ? extOpen.add(k) : extOpen.delete(k);
      const sm = el("summary", "muted", uses); det.append(sm);
      const ol = el("ol", "eq");
      for (const r of [...x.recent].reverse()) {
        const b = el("button", "eqi"); b.type = "button";
        b.title = [r.tool, r.arg].filter(Boolean).join("\n");
        b.append(el("span", "muted num", hhmm(r.ts)), el("b", null, r.tool || L("details.arguments")), el("span", "earg", r.arg || "—"));
        if (r.sub) b.append(el("span", "tag", L("details.subagent")));
        b.onclick = () => {
          const row = r.id && document.querySelector(`.tool[data-tid="${CSS.escape(r.id)}"]`);
          if (!row) return toast(L(r.sub ? "details.subagent_did_not_conversation" : "details.call_no_longer_loaded_conversation"), "info");
          row.scrollIntoView({ block: "center", behavior: "smooth" }); row.classList.add("flash"); setTimeout(() => row.classList.remove("flash"), 1500);
        };
        const it = el("li"); it.append(b); ol.append(it);
      }
      det.append(ol); li.append(det);
    } else li.append(el("span", "muted emeta", uses));
    const idle = c.extIdle?.[k];
    if (idle) {
      const box = el("div", "eadv");
      box.append(el("span", null, L("details.not_used_last_n_tasks", { n: idle, p: c.project })));
      const b = el("button", "btn sm"); b.type = "button"; b.textContent = L("details.only_here");
      b.title = L("details.stops_loading_p_s_tasks", { p: c.project });
      b.onclick = async () => {
        b.disabled = true;
        try {
          await api("/api/tools", { project: c.project, kind: "mcp", name: k.slice(4), enabled: false });
          toast(L("common.x_turned_off_p", { x: name, p: c.project }));
          box.replaceChildren(el("span", "muted", L("details.turned_off_stops_loading_next")));
        } catch (e) { b.disabled = false; toast(e.message, 6000, "error"); }
      };
      // Or for the whole account: every project and claude in the terminal.
      const row = el("div", "eacts"); row.append(b, ...mcpGlobalButtons(k.slice(4)));
      box.append(row); li.append(box);
    }
    ul.append(li);
  }
  if (mcpTok && c.context?.used) ul.append(el("li", "muted etot", L("details.mcp_n_tokens_pct_context", { n: ktok(mcpTok), pct: Math.max(1, Math.round((mcpTok / c.context.used) * 100)) })));
}

