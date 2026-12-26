// Workspace repos: up to 3 as pills; more than that, one button with the repo shown that opens a list you can filter.
// The dot marks the repo this task works in.
const REPO_PILLS_MAX = 3;
function renderGhRepos(cur, project, repos) {
  const box = $("#ghRepos"); box.replaceChildren(); box.hidden = repos.length < 2;
  if (box.hidden) return closeRepoMenu();
  // Several repos in play: theirs are always in sight, whatever the workspace has.
  const inPlay = reposOf(cur).map((n) => ghParent(project, n)), here = inPlay[0];
  const pick = (n) => { closeRepoMenu(); if (n !== ghRepoName) ghPickRepo(n); };
  const pills = repos.length <= REPO_PILLS_MAX ? repos : inPlay.length > 1 ? repos.filter((n) => inPlay.includes(n)) : [];
  if (pills.length) {
    for (const n of pills) {
      const b = el("button"); b.type = "button"; b.setAttribute("aria-pressed", String(n === ghRepoName));
      if (inPlay.includes(n)) { b.append(el("span", "here")); b.title = L("common.task_works_repo"); }
      b.append(document.createTextNode(n));
      b.onclick = () => pick(n);
      box.append(b);
    }
    if (pills.length === repos.length) return closeRepoMenu();
  }
  const b = el("button", "repopick"); b.type = "button"; b.id = "repoPick";
  b.setAttribute("aria-haspopup", "dialog"); b.setAttribute("aria-expanded", String(!!repoPop));
  const inPills = pills.includes(ghRepoName); // already shown as a pill: the button is just the way to the rest
  if (!inPills) b.append(oct("repo"), el("span", "name", ghRepoName || "—"));
  if (!inPills && ghRepoName && inPlay.includes(ghRepoName)) b.append(el("span", "here"));
  b.append(el("span", "count", L("common.n_repos", { n: repos.length })), oct("chevron-down"));
  b.title = L("common.switch_repo_n_workspace", { n: repos.length }) + (here && inPlay.includes(ghRepoName) ? " · " + L("common.task_works_repo") : "");
  b.onclick = () => (repoPop ? closeRepoMenu() : openRepoMenu(b, repos, inPlay, pick, ghRepoName));
  box.append(b);
}
let repoPop = null;
function closeRepoMenu() { repoPop?.remove(); repoPop = null; for (const b of document.querySelectorAll("#repoPick, #repoAdd")) b.setAttribute("aria-expanded", "false"); document.removeEventListener("click", repoOutside, true); }
function repoOutside(e) { if (repoPop && !repoPop.contains(e.target) && !e.target.closest("#repoPick, #repoAdd")) closeRepoMenu(); }
// `inPlay`: the repos the task works in, first in the list. `branches` (name -> branch) is shown when known.
function openRepoMenu(anchor, repos, inPlay, pick, now, branches = {}) {
  const pop = el("div", "gitpop repopop"); pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", L("common.workspace_repo"));
  const r = anchor.getBoundingClientRect();
  pop.style.top = r.bottom + 6 + "px"; pop.style.left = Math.max(8, Math.min(r.left, innerWidth - 336)) + "px";
  const filter = el("input", "input"); filter.placeholder = L("github.search_repos"); filter.setAttribute("aria-label", L("github.search_repos"));
  const list = el("div", "glist");
  // The task's repo first, then the rest in order.
  const sorted = [...repos].sort((a, b) => inPlay.includes(b) - inPlay.includes(a) || a.localeCompare(b));
  const fill = () => {
    const q = filter.value.trim().toLowerCase(); list.replaceChildren();
    for (const n of sorted.filter((x) => x.toLowerCase().includes(q))) {
      const x = el("button"); x.type = "button"; x.append(oct(n === now ? "check" : "repo"), el("span", "name", n));
      if (inPlay.includes(n)) x.append(el("small", null, L("github.task")));
      else if (branches[n]) x.append(el("small", "muted rb", branches[n]));
      if (n === now) x.setAttribute("aria-current", "true");
      x.onclick = () => pick(n);
      list.append(x);
    }
    if (!list.childElementCount) list.append(el("div", "gnone", L("github.no_repo_matching_q", { q: filter.value.trim() })));
  };
  filter.oninput = fill;
  pop.addEventListener("keydown", (e) => {
    const items = [...list.querySelectorAll("button")], i = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeRepoMenu(); anchor.focus(); }
    else if (e.key === "Enter" && e.target === filter) { e.preventDefault(); items[0]?.click(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[Math.min(i + 1, items.length - 1)]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); i <= 0 ? filter.focus() : items[i - 1].focus(); }
  });
  fill();
  pop.append(filter, list);
  document.body.append(pop); repoPop = pop;
  anchor.setAttribute("aria-expanded", "true");
  document.addEventListener("click", repoOutside, true);
  readyToType(filter);
}
