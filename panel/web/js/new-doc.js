// Write a new project's document: one question per step, then the page is created in Confluence (or copied as Markdown)
// and goes on to what already sets a project up from its document (mount.js), or is linked to the project it is for.
let nd = null; // the answers: kept if the window closes by accident, dropped with Cancel or once created
const ND_SECTIONS = [["product", "newdoc.product"], ["tech", "newdoc.technical_design"], ["qa", "common.qa"], ["other", "newdoc.other"]];
const ND_REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const ndRepos = () => [...new Set(nd.repos.split(/[\s,]+/).map((r) => r.replace(/^https:\/\/github\.com\//i, "").replace(/(\.git)?\/?$/, "")).filter(Boolean))];
const ndDraft = () => ({ name: nd.name, about: nd.about, repos: ndRepos(), epics: [...nd.epics.values()], ...Object.fromEntries(["docs", "files", "team"].map((k) => [k, nd[k].filter((r) => r.url.trim()).map(({ url, title, section }) => ({ url, title, section }))])) });
function ndError(text) { const o = $("#ndOut"); o.hidden = !text; o.textContent = text || ""; }

function openNewDoc(project = "") {
  if (!nd || nd.project !== project) nd = { project, step: 0, name: project, about: "", repos: "", docs: [], files: [], team: [], epics: new Map(), jiraKey: "", space: "", opts: null, optsError: "" };
  $("#newDocDlg").showModal();
  ndRender(); ndOptions();
}
async function ndOptions() {
  const mine = nd, first = !mine.opts;
  try { mine.opts = await api("/api/draft/options"); mine.optsError = ""; } catch (e) { mine.optsError = e.message; }
  if (nd !== mine) return;
  if (first && mine.opts) {
    if (mine.project && !mine.repos) mine.repos = mine.opts.repos.filter((r) => r.project === mine.project).map((r) => r.repo).join("\n");
    if (mine.opts.teams.length === 1 && !mine.team.length) mine.team = [{ ...mine.opts.teams[0], state: "ok" }];
  }
  // What is on screen waits for these choices; a text being typed keeps its place.
  const at = document.activeElement?.dataset.nd; ndRender(); if (at) $("#ndBody").querySelector(`[data-nd="${at}"]`)?.focus();
}

const ndField = (label, input, hint) => { const f = el("label", "field", label); if (hint) f.append(" ", el("small", null, hint)); f.append(input); return f; };
function ndInput(key, tag = "input") {
  const i = el(tag, "input"); i.value = nd[key]; i.dataset.nd = key; i.autocomplete = "off"; i.oninput = () => { nd[key] = i.value; };
  return i;
}
const ndBtn = (icon, label, fn) => { const b = el("button", "btn sm"); b.type = "button"; b.append(oct(icon), document.createTextNode(label)); b.onclick = fn; return b; };
// Without Jira the panel can't list epics or create pages: say it, with the way out.
function ndNoJira(text) {
  return [el("p", null, text), ndBtn("plug", L("common.connect_jira"), () => { $("#newDocDlg").close(); $("#prefsDlg").close(); $("#jiraBtn").click(); })];
}

// Rows of links. `read`: the panel looks up the title of each; otherwise you name it. `sections`: what each one is about.
function ndLinks(list, { read = false, sections = false, label }) {
  const box = el("div", "ndrows");
  const draw = (focus) => {
    if (!list.length) list.push({ url: "", title: "", section: "product" });
    box.replaceChildren(...list.map((r) => {
      const row = el("div", "ndrow"), url = el("input", "input"), note = el("small"), x = el("button", "iconbtn sm");
      const say = () => { note.className = r.state || ""; note.textContent = r.state === "busy" ? L("newdoc.reading") : r.state === "err" ? r.error : read ? r.title + (r.pages != null ? ` · ${L(r.pages === 1 ? "newdoc.folder_1_page" : "newdoc.folder_n_pages", { n: r.pages })}` : "") : ""; };
      url.type = "url"; url.value = r.url; url.placeholder = "https://…"; url.setAttribute("aria-label", label);
      url.oninput = () => { r.url = url.value; r.state = ""; if (read) { r.title = ""; r.pages = null; } say(); };
      url.onchange = async () => {
        const asked = r.url = url.value.trim(); if (!asked) return;
        if (!read) { r.state = /^https?:\/\/\S+$/i.test(asked) ? "" : "err"; r.error = L("newdoc.not_a_link"); return say(); }
        r.state = "busy"; say();
        let got; try { got = { state: "ok", ...(await api("/api/draft/link", { url: asked })) }; } catch (e) { got = { state: "err", error: e.message }; }
        if (r.url === asked) { r.state = got.state; r.error = got.error; r.title = got.title || ""; r.pages = got.pages; say(); }
      };
      row.append(url);
      if (!read) {
        const name = el("input", "input ndname"); name.value = r.title; name.placeholder = L("newdoc.name"); name.setAttribute("aria-label", L("newdoc.name")); name.oninput = () => { r.title = name.value; };
        row.append(name);
      }
      if (sections) {
        const s = el("select", "input"); s.setAttribute("aria-label", L("newdoc.what_about")); s.append(...ND_SECTIONS.map(([v, t]) => new Option(L(t), v))); s.value = r.section || "product"; s.onchange = () => { r.section = s.value; };
        row.append(s);
      }
      x.type = "button"; x.title = L("common.remove"); x.setAttribute("aria-label", L("common.remove")); x.append(oct("x")); x.onclick = () => { list.splice(list.indexOf(r), 1); draw(); };
      row.append(x, note); say();
      return row;
    }));
    if (focus) box.lastElementChild.querySelector("input").focus();
  };
  draw();
  return [box, ndBtn("plus", L("newdoc.add_another"), () => { list.push({ url: "", title: "", section: "product" }); draw(true); })];
}

const ND_STEPS = [
  () => {
    const about = ndInput("about", "textarea"), repos = ndInput("repos", "textarea"), mine = (nd.opts?.repos || []).map((r) => r.repo);
    repos.classList.add("mono"); repos.placeholder = "org/repo"; repos.spellcheck = false;
    const out = [el("h3", null, L("newdoc.what_project")), ndField(L("newdoc.name"), ndInput("name")), ndField(L("common.description_optional"), about, L("newdoc.one_two_sentences")), ndField(L("newdoc.repos_optional"), repos, L("newdoc.one_per_line"))];
    if (mine.length) {
      const sel = el("select", "input"); sel.setAttribute("aria-label", L("newdoc.add_one_mine")); sel.append(new Option(L("newdoc.add_one_mine"), ""), ...mine.map((r) => new Option(r, r)));
      sel.onchange = () => { if (sel.value && !ndRepos().includes(sel.value)) repos.value = nd.repos = [...ndRepos(), sel.value].join("\n"); sel.value = ""; };
      out.push(sel);
    }
    return out;
  },
  () => [el("h3", null, L("newdoc.any_confluence_documents")), el("p", null, L("newdoc.paste_links_requirements")), ...ndLinks(nd.docs, { read: true, sections: true, label: L("newdoc.document_link") })],
  () => {
    const out = [el("h3", null, L("newdoc.any_jira_epics"))];
    if (nd.opts && !nd.opts.configured) return [...out, ...ndNoJira(L("newdoc.connect_jira_pick_epics"))];
    const sel = el("select", "input"), box = el("div", "ndepics"), picked = el("div", "ndpick");
    const drawPicked = () => picked.replaceChildren(...[...nd.epics.values()].map((e) => {
      const b = el("button", "btn sm"); b.type = "button"; b.title = `${L("common.remove")}: ${e.summary}`; b.append(document.createTextNode(e.key), oct("x"));
      b.onclick = () => { nd.epics.delete(e.key); drawPicked(); const c = box.querySelector(`[value="${e.key}"]`); if (c) c.checked = false; }; return b;
    }));
    const load = async () => {
      const key = nd.jiraKey = sel.value; box.hidden = !key; if (!key) return;
      box.replaceChildren(loading(L("common.loading")));
      let rows;
      try {
        const { epics } = await api("/api/draft/epics?key=" + encodeURIComponent(key));
        rows = epics.map((e) => {
          const l = el("label"), c = el("input"); c.type = "checkbox"; c.value = e.key; c.checked = nd.epics.has(e.key);
          c.onchange = () => { if (c.checked) nd.epics.set(e.key, e); else nd.epics.delete(e.key); drawPicked(); };
          l.append(c, el("span", null, `${e.key} · ${e.summary}`)); return l;
        });
        if (!rows.length) rows = [el("div", "jnote", L("newdoc.no_open_epics"))];
      } catch (e) { rows = [el("div", "jnote", e.message)]; }
      if (sel.value === key) box.replaceChildren(...rows);
    };
    sel.append(new Option(L("newdoc.pick_jira_project"), ""), ...(nd.opts?.jiraProjects || []).map((p) => new Option(`${p.name} (${p.key})`, p.key)));
    sel.value = nd.jiraKey; sel.onchange = load; load(); drawPicked();
    out.push(el("p", null, L("newdoc.epics_several_projects")), ndField(L("newdoc.jira_project"), sel), box, picked);
    if (nd.opts?.jiraError) out.push(el("p", null, nd.opts.jiraError));
    return out;
  },
  () => [el("h3", null, L("newdoc.any_other_files")), el("p", null, L("newdoc.drive_dropbox_figma_listed")), ...ndLinks(nd.files, { label: L("newdoc.file_link") })],
  () => {
    const out = [el("h3", null, L("newdoc.is_there_team_document")), el("p", null, L("newdoc.ceremonies_workflow_dod_skills"))];
    const rest = (nd.opts?.teams || []).filter((t) => !nd.team.some((r) => r.url === t.url));
    if (rest.length) {
      const pick = el("div", "ndpick");
      pick.append(...rest.map((t) => ndBtn("plus", t.title, () => { nd.team = [...nd.team.filter((r) => r.url.trim()), { ...t, state: "ok" }]; ndRender(); })));
      out.push(el("p", null, L("newdoc.ones_already_use")), pick);
    }
    out.push(...ndLinks(nd.team, { read: true, label: L("newdoc.team_document_link") }), el("p", null, L("newdoc.no_team_document_template")),
      ndBtn("copy", L("preferences.copy_template"), () => $("#pTeamCopy").click()));
    return out;
  },
  () => {
    const pre = el("pre", null, L("common.loading")), out = [el("h3", null, L("newdoc.this_is_document")), pre];
    const copy = ndBtn("copy", L("newdoc.copy_markdown"), () => navigator.clipboard.writeText(pre.textContent).then(() => toast(L("common.copied")), () => toast(L("common.could_not_copy"), "error"))); copy.disabled = true;
    api("/api/draft/preview", ndDraft()).then((r) => { pre.textContent = r.markdown; copy.disabled = false; }, (e) => { pre.textContent = ""; ndError(e.message); });
    const spaces = nd.opts?.spaces || [];
    if (nd.opts && !nd.opts.configured) out.push(...ndNoJira(L("newdoc.connect_jira_create_page")));
    else if (nd.opts?.spacesError) out.push(el("p", null, nd.opts.spacesError));
    else {
      const sel = el("select", "input"); sel.append(new Option(L("newdoc.pick_space"), ""), ...spaces.map((s) => new Option(s.personal ? L("newdoc.s_personal", { s: s.name }) : s.name, s.id)));
      sel.value = nd.space; sel.onchange = () => { nd.space = sel.value; ndButtons(); };
      out.push(ndField(L("newdoc.confluence_space"), sel, L("newdoc.whoever_sees_space")));
    }
    out.push(el("p", null, L("newdoc.or_save_repo")), copy);
    return out;
  },
];
const ndLast = () => nd.step === ND_STEPS.length - 1;
function ndButtons() {
  $("#ndBack").hidden = nd.step === 0;
  $("#ndNext").textContent = L(ndLast() ? "newdoc.create_page" : "common.next");
  $("#ndNext").disabled = ndLast() && !nd.space;
}
function ndRender() {
  [...$("#ndSteps").children].forEach((li, i) => { li.className = i < nd.step ? "ok" : ""; if (i === nd.step) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current"); });
  ndError(nd.optsError); ndButtons();
  $("#ndBody").replaceChildren(...ND_STEPS[nd.step]());
}
function ndGo(step) { nd.step = step; ndRender(); $("#ndBody").querySelector("input, select, textarea")?.focus(); }
// What stops this step: a missing name, a repo or a link that isn't one. A page that can't be read only warns.
function ndProblem() {
  if (nd.step === 0) {
    if (!nd.name.trim()) return L("newdoc.give_name");
    const bad = ndRepos().find((r) => !ND_REPO.test(r)); if (bad) return L("newdoc.r_not_repo", { r: bad });
  }
  const bad = [null, nd.docs, null, nd.files, nd.team][nd.step]?.find((r) => r.url.trim() && !/^https?:\/\/\S+$/i.test(r.url.trim()));
  return bad ? L("newdoc.u_not_link", { u: bad.url.trim() }) : "";
}
$("#ndBack").onclick = () => ndGo(nd.step - 1);
$("#ndCancel").onclick = () => { nd = null; $("#newDocDlg").close(); };
$("#ndForm").addEventListener("submit", (e) => { e.preventDefault(); if (!$("#ndNext").disabled && !ndLast()) $("#ndNext").click(); });
$("#ndNext").onclick = async () => {
  if (!ndLast()) { const bad = ndProblem(); if (bad) return ndError(bad); return ndGo(nd.step + 1); }
  const mine = nd, buttons = [$("#ndNext"), $("#ndBack"), $("#ndCancel")];
  buttons.forEach((b) => { b.disabled = true; }); $("#ndNext").textContent = L("newdoc.creating"); ndError("");
  let page;
  try { page = await api("/api/draft/create", { ...ndDraft(), space: mine.space }); } catch (e) { ndError(e.message); }
  buttons.forEach((b) => { b.disabled = false; }); if (nd === mine) ndButtons();
  if (!page) return;
  nd = null; $("#newDocDlg").close(); toast(L("newdoc.page_created"), 4000, "success");
  // For a project you already have, the page is linked to it; otherwise, on to setting up its folder.
  if (mine.project && await linkProjDoc(mine.project, page.url)) { if ($("#prefsDlg").open) renderPrefProjects(); openContextView(mine.project); }
  else openMount(page.url);
};
$("#pNewDoc").onclick = () => openNewDoc();
$("#mNewDoc").onclick = () => { $("#mountDlg").close(); openNewDoc(); };
$("#ndBody").addEventListener("input", () => ndError("")); // what it complained about is being fixed
