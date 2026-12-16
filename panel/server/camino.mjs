// The team's path: the Jira statuses of its document in order, the stretch of each role and the tickets in it.
import { kindOf, stateIndex, stateOf } from "../flow.mjs";
import { chats } from "./chats.mjs";
import { panelConfig } from "./config.mjs";
import { checkSummary, openPrs } from "./gh.mjs";
import { projectRepos } from "./github.mjs";
import { jiraApi, jiraCache, jiraCached, jiraConfig, jiraLinks } from "./jira-core.mjs";
import { ticketOf } from "./new-chat.mjs";
import { statusApi } from "./status-panel.mjs";
import { boardFor, docEpics, myRole, projectTeams, team, teamFlow } from "./teams.mjs";
import { short } from "./util.mjs";

// By what a status is for (kindOf in ../flow.mjs), never by its name. DEV's and QA's are a stretch: a status of the team's
// own between its ends is theirs too. Product's is its two ends of the path. The rest see it all.
export const STRETCH = { dev: ["todo", "progress", "review"], qa: ["ready", "qa"], pm: ["todo", "verify"] };
const CATEGORY_KIND = { new: "todo", indeterminate: "progress", done: "done" }, GH_WAIT = 3000;

export function stretchOf(role, states) {
  const kinds = STRETCH[role];
  if (!kinds) return states.map((s) => s.name);
  const at = states.flatMap((s, i) => (kinds.includes(s.kind) ? [i] : []));
  return (role === "pm" ? at.map((i) => states[i]) : at.length ? states.slice(at[0], at.at(-1) + 1) : []).map((s) => s.name);
}

// Where the steps come from: "document"; or Jira's own statuses because there is no team document ("none"), it has no
// workflow ("missing") or that one is of another Jira project ("other").
async function statesOf(cfg, key, project, board) {
  const flow = teamFlow(project), on = flow && cfg && key ? await jiraApi.flowFor(cfg, key) : null;
  const step = (s) => ({ name: s.name, kind: s.kind || "", meaning: s.meaning || "", who: s.who || "", by: s.by || "", checks: s.checks || [] });
  if (on || (flow && !key)) return { flow: "document", states: (on || flow).states.map(step), extra: on?.extra || [] };
  const why = flow ? "other" : projectTeams.get(project) || panelConfig.teamDoc ? "missing" : "none";
  if (!cfg || !key) return { flow: why, states: [], extra: [] };
  const all = await jiraApi.statuses(cfg, key), order = await jiraApi.order(cfg, key, [boardFor(project)?.id, board].filter(Boolean));
  return { flow: why, extra: [], states: [...new Set(order)].map((name) => step({ name, kind: kindOf(name) || CATEGORY_KIND[all.find((s) => s.name === name)?.category] })) };
}

// The task here that works on each ticket: the last one used.
function tasksByTicket(project) {
  const out = new Map();
  for (const c of [...chats.values()].filter((x) => x.project === project && !x.archived).sort((a, b) => b.updated - a.updated)) {
    const key = ticketOf(c);
    if (key && !out.has(key)) out.set(key, c);
  }
  return out;
}
// The open PR of each ticket, by its key in the branch or the title. GitHub slow or down never holds the path: next time.
async function prsByTicket(project) {
  const out = new Map(), repos = await projectRepos(project);
  await Promise.all(repos.map(async (repo) => {
    for (const p of await openPrs(repo).catch(() => [])) for (const key of new Set(`${p.headRefName} ${p.title}`.match(/\b[A-Z][A-Z0-9_]{0,19}-\d{1,9}(?!\w)/g) || [])) {
      const c = checkSummary(p.statusCheckRollup || []);
      if (!out.has(key)) out.set(key, { repo, number: p.number, title: p.title, url: p.url, draft: !!p.isDraft, checks: c.fail ? "fail" : c.pending ? "pending" : c.total ? "ok" : "", review: p.reviewDecision || "" });
    }
  }));
  return out;
}
const within = (p, wait, none) => { let t; return Promise.race([p.catch(() => none), new Promise((r) => { t = setTimeout(r, wait, none); })]).finally(() => clearTimeout(t)); };

export async function caminoOf(project, { fresh = false } = {}) {
  const role = myRole(), product = role === "pm", cfg = jiraConfig(), key = (cfg && jiraLinks[project]) || null, own = projectTeams.get(project);
  const url = own?.url || panelConfig.teamDoc || "", github = /^https:\/\/([\w-]+\.)*github\.com(\/|$)/i.test(url);
  const out = { project, configured: !!cfg, linked: key, doc: { url: product && github ? "" : url, title: own ? own.title : team?.url === url ? team.title : "" }, role,
    flow: "none", states: [], mine: [], extra: [], sprint: null, tickets: [], more: false, error: "" };
  if (fresh) jiraCache.clear();
  try {
    const me = key ? (await jiraCached(cfg, "/rest/api/3/myself", 3_600_000)).accountId : "";
    const prs = key && !product ? within(prsByTicket(project), GH_WAIT, new Map()) : new Map();
    const way = key ? await statusApi.way(cfg, key, docEpics(project), { me, ready: product }) : null;
    Object.assign(out, await statesOf(cfg, key, project, way?.board));
    if (way) {
      const tasks = tasksByTicket(project), pr = await prs, flow = { states: out.states };
      // Each ticket with the document's own name of its status; one the path doesn't have keeps Jira's, after the rest.
      const at = (t) => { const i = stateIndex(flow, t.status); return i < 0 ? Infinity : i; };
      out.tickets = way.tickets.map((t) => {
        const s = stateOf(flow, t.status), chat = tasks.get(t.key), done = chat?.delivery?.prs?.at(-1);
        return { ...t, status: s?.name || t.status, kind: s?.kind || "", chatId: chat?.id || null,
          ...(!product && { pr: pr.get(t.key) || (done ? { repo: done.repo, number: done.number, title: done.title || "", url: done.url, draft: false, checks: "", review: "", state: done.state || "" } : null) }) };
      }).sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
      out.extra = [...new Set(out.tickets.filter((t) => at(t) === Infinity).map((t) => t.status))];
      out.sprint = way.sprint; out.more = way.more;
    }
  } catch (e) {
    out.error = short(e.message, 300);
    if (!out.states.length) out.states = (teamFlow(project)?.states || []).map(({ name, kind, meaning, who, by, checks }) => ({ name, kind, meaning, who, by, checks }));
  }
  out.mine = stretchOf(role, out.states);
  return out;
}
