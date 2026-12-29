// The demo panel's stand-in for Jira: a fetch that answers about JIRA (demo-data.mjs). Moving a ticket lasts as long as the panel.
import { JIRA, STATES } from "./demo-data.mjs";

export const SITE = "demo-panel.atlassian.net";
const DAY = 86_400_000, iso = (days) => new Date(Date.now() - days * DAY).toISOString();
const category = (name) => ({ key: name === "To Do" ? "new" : name === "Done" ? "done" : "indeterminate" });
const status = (name) => ({ id: String(STATES.indexOf(name) + 1), name, statusCategory: category(name) });
const TYPES = [["1", "Task"], ["2", "Story"], ["3", "Bug"]].map(([id, name]) => ({ id, name, subtask: false, hierarchyLevel: 0 }));
// What Jira's development panel knows: the PRs of CAF-28 and CAF-30.
const PULLS = Object.fromEntries([["28", 18, "cafe-emails", "Dos direcciones en el correo del pedido"], ["30", 41, "cafe-web", "Filtro de cafés por tueste"]].map(([id, n, repo, name]) => [id, { id: "#" + n, name, status: "OPEN", url: `https://github.com/acme/${repo}/pull/${n}`, repositoryName: "acme/" + repo }]));
const all = () => Object.values(JIRA).flatMap((p) => p.tickets);
const board = (key) => ({ id: key === "CAF" ? 1 : 2, name: JIRA[key].name, type: JIRA[key].sprint ? "scrum" : "kanban", location: { projectKey: key } });
const issue = (t) => ({
  id: t.key.replace(/\D/g, ""), key: t.key, fields: {
    summary: t.summary, status: status(t.status), issuetype: { name: t.type, hierarchyLevel: t.type === "Epic" ? 1 : 0 }, priority: { name: "Medium" },
    assignee: t.who ? { displayName: t.who, accountId: t.who } : null, parent: t.epic ? { key: t.epic } : undefined, labels: [], issuelinks: [], attachment: [],
    created: iso(20), updated: iso(Math.min(t.days, 1)), statuscategorychangedate: iso(t.days), customfield_1: t.flagged ? [{ value: "Impediment" }] : null, customfield_2: 3,
    description: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "Criterios de aceptación: se puede hacer desde el móvil y desde el ordenador." }] }] },
  },
  changelog: { histories: [{ created: iso(t.days), items: [{ field: "status", toString: t.status }] }] },
});
// Enough JQL for the searches the panel makes.
function search(jql) {
  let list = all();
  const only = (re, fn) => { const m = jql.match(re); if (m) list = list.filter((t) => fn(t, m)); };
  const keys = (s) => s.match(/[A-Z]+-\d+/g) || [];
  if (/\bkey in \(/.test(jql) && / OR parent in/.test(jql)) { const k = keys(jql); list = list.filter((t) => k.includes(t.key) || k.includes(t.epic)); }
  else { only(/\bkey in \(([^)]*)\)/, (t, m) => keys(m[1]).includes(t.key)); only(/\bparent (?:in \(([^)]*)\)|= "?([A-Z]+-\d+))/, (t, m) => keys(m[1] || m[2]).includes(t.epic)); }
  only(/\bproject = "?([A-Z]+)/, (t, m) => t.key.startsWith(m[1] + "-"));
  only(/\bsprint (?:= (\d+)|in \(([\d, ]+)\))/, (t) => t.key.startsWith("CAF-") && t.type !== "Epic");
  if (/issuetype = Epic/.test(jql)) list = list.filter((t) => t.type === "Epic");
  if (/statusCategory != Done/.test(jql)) list = list.filter((t) => t.status !== "Done");
  if (/statusCategory = Done/.test(jql)) list = list.filter((t) => t.status === "Done");
  if (/flagged is not EMPTY/.test(jql)) list = list.filter((t) => t.flagged);
  if (/assignee = currentUser/.test(jql)) list = list.filter((t) => t.who === "Marta");
  only(/(?:summary|text) ~ "([^"*]+)/, (t, m) => t.summary.toLowerCase().includes(m[1].toLowerCase()));
  return { issues: list.map(issue), isLast: true };
}
function answer(method, url, body) {
  const p = url.pathname, find = (re) => p.match(re)?.[1];
  const key = find(/\/issue\/([A-Z]+-\d+)/), t = key && all().find((x) => x.key === key), project = url.searchParams.get("projectKeyOrId") || find(/\/(?:project|createmeta)\/([A-Z]+)/);
  if (p === "/wiki/api/v2/spaces") return { results: [{ id: "7", key: "CAF", name: "Café" }, { id: "8", key: "ENG", name: "Ingeniería" }] };
  if (p.endsWith("/myself")) return { displayName: "Marta", accountId: "Marta", emailAddress: "marta@example.com" };
  if (p.endsWith("/search/jql")) return search(body.jql);
  if (p.endsWith("/field")) return [{ id: "customfield_1", name: "Flagged", clauseNames: ["Flagged"] }, { id: "customfield_2", name: "Story point estimate", schema: { custom: "com.pyxis.greenhopper.jira:jsw-story-points" } }];
  if (p.endsWith("/priority")) return [{ id: "2", name: "High" }, { id: "3", name: "Medium" }];
  if (p.endsWith("/project/search")) return { values: Object.entries(JIRA).map(([k, v]) => ({ key: k, name: v.name })) };
  if (/\/createmeta\//.test(p)) return { issueTypes: TYPES };
  if (project && p.endsWith("/statuses")) return [{ statuses: STATES.map(status) }];
  if (key && p.endsWith("/transitions")) {
    if (method === "POST") { t.status = STATES[Number(body.transition.id) - 1]; t.days = 0; return {}; }
    return { transitions: STATES.filter((s) => s !== t.status).map((s) => ({ id: status(s).id, name: s, to: status(s) })) };
  }
  if (key && p.endsWith("/assignee")) { t.who = body.accountId || ""; return {}; }
  if (key && p.endsWith("/comment")) return { comments: [], total: 0 };
  if (key && t) return method === "PUT" ? {} : { ...issue(t), names: {} };
  if (method === "POST" && p.endsWith("/issue")) {
    const k = body.fields.project.key, n = Math.max(...JIRA[k].tickets.map((x) => Number(x.key.split("-")[1]))) + 1;
    JIRA[k].tickets.push({ key: `${k}-${n}`, summary: body.fields.summary, status: "To Do", who: "Marta", type: TYPES.find((x) => x.id === body.fields.issuetype.id)?.name || "Task", epic: body.fields.parent?.key || "", days: 0 });
    return { key: `${k}-${n}` };
  }
  if (/\/rest\/agile\/1\.0\/board$/.test(p)) return { values: (JIRA[project] ? [project] : Object.keys(JIRA)).map(board) };
  const id = find(/\/board\/(\d+)/), of = id === "1" ? "CAF" : "ENG";
  if (id && p.endsWith("/configuration")) return { columnConfig: { columns: STATES.map((s) => ({ name: s, statuses: [{ id: status(s).id }] })) } };
  if (id && p.endsWith("/sprint")) return { values: JIRA[of].sprint ? [{ ...JIRA[of].sprint, state: "active", startDate: iso(6), activatedDate: iso(6), endDate: iso(-8) }] : [] };
  if (id && p.endsWith("/epic")) return { values: JIRA[of].tickets.filter((x) => x.type === "Epic").map((x) => ({ key: x.key, name: x.summary })) };
  if (id && /\/(backlog|issue)$/.test(p)) return { issues: JIRA[of].tickets.filter((x) => x.status === "To Do").map(issue), total: 2 };
  if (id) return board(of);
  if (p.startsWith("/rest/dev-status/")) {
    const pr = PULLS[url.searchParams.get("issueId")];
    if (p.endsWith("/summary")) return { summary: { pullrequest: { overall: { count: pr ? 1 : 0 }, byInstanceType: pr ? { GitHub: { count: 1 } } : {} } } };
    return { detail: pr ? [{ pullRequests: [pr] }] : [] };
  }
  return null;
}
export async function demoFetch(input, init = {}) {
  const url = new URL(String(input?.url || input));
  if (url.hostname !== SITE) throw new Error("The demo panel has no network");
  const data = answer(init.method || "GET", url, init.body ? JSON.parse(init.body) : null);
  return new Response(JSON.stringify(data ?? { errorMessages: ["The demo doesn't answer " + url.pathname] }), { status: data ? 200 : 404, headers: { "content-type": "application/json" } });
}
