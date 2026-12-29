// What the team that works by itself has done in a run, for the page at the end and for Confluence. Pure.
import { clip } from "./server/util.mjs";

const DAY = 86_400_000;
export function report(c, n = c.runs.at(-1)?.n) {
  const run = c.runs.find((r) => r.n === n);
  if (!run) return null;
  const within = (t) => t >= run.started && (!run.ended || t <= run.ended + DAY && !c.runs.some((r) => r.n > n && t >= r.started));
  const item = ({ id, title, jira, pr, summary = "", tested = "", note = "", state, sprint, repo, criteria }) => ({ id, title, jira, pr: pr || null, summary, tested, note, state, sprint, repo, criteria });
  const name = (id) => c.stories.find((s) => s.id === id)?.title || "";
  const done = c.stories.filter((s) => s.state === "done" && within(s.mergedAt)), sprints = c.sprints.filter((s) => s.run === n);
  return {
    n, started: run.started, ended: run.ended || 0, reason: run.reason || "", cost: run.cost || 0, goal: c.goal,
    closed: done.map(item),
    prs: c.stories.filter((s) => s.pr && (done.includes(s) || s.run === n)).map((s) => ({ ...s.pr, title: s.title, state: s.state === "done" ? "merged" : "open" })),
    pages: c.pages.filter((p) => within(p.t)).map(({ url, title, made, t }) => ({ url, title, made, t })),
    pending: c.stories.filter((s) => ["todo", "dev", "checks", "qa", "merge", "backlog"].includes(s.state)).map(item),
    blocked: c.stories.filter((s) => s.state === "blocked").map(item),
    sprints: sprints.map(({ n: k, goal, done: d = 0, total = 0, release, ended }) => ({ n: k, goal, done: d, total, release: release || null, ended: ended || 0 })),
    needs: c.needs.map((x) => x.text),
    decisions: c.decisions.filter((d) => d.run === n).map((d) => ({ ...d, story: name(d.story) })),
  };
}

// ---- Confluence's own format ----
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>');
export function markdownPage(text) {
  const out = []; let list = "", para = [];
  const end = () => { if (para.length) out.push(`<p>${para.join("<br/>")}</p>`); para = []; };
  const close = (next = "") => { if (list && list !== next) { out.push(`</${list}>`); list = ""; } };
  for (const l of String(text || "").split("\n")) {
    const h = l.match(/^(#{1,5})\s+(.*)/), li = l.match(/^\s*(?:([-*])|\d+[.)])\s+(.*)/);
    if (h) { end(); close(); out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`); }
    else if (li) { end(); const k = li[1] ? "ul" : "ol"; close(k); if (!list) out.push(`<${(list = k)}>`); out.push(`<li>${inline(li[2])}</li>`); }
    else if (!l.trim()) { end(); close(); }
    else { close(); para.push(inline(l)); }
  }
  end(); close();
  return out.join("");
}
const link = (url, text) => (/^https:\/\//.test(url || "") ? `<a href="${esc(url)}">${esc(text)}</a>` : esc(text));
const table = (head, rows) => (rows.length ? `<table><tbody><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table>` : "");

// `T`: the texts, already in the language of what the project publishes. `ticket(key)`: its link.
const decisions = (list, T, roles) => (list.length ? `<h2>${esc(T.decisions)}</h2>` + table([T.what, T.who, T.why], list.map((d) => [inline(d.what), esc([roles[d.role], d.story].filter(Boolean).join(" · ")), inline(d.why)])) : "");
export const teamPage = (c, { T, roles, ticket }) => [
  `<p>${esc(T.kept)}</p>`, markdownPage(c.product),
  c.sprints.length ? `<h2>${esc(T.sprints)}</h2>` + table([T.sprint, T.goal, T.stories, T.deploy], c.sprints.map((s) => [String(s.n), inline(s.goal), c.stories.filter((x) => x.sprint === s.n).map((x) => `${ticket(x.jira)} ${esc(x.title)}`.trim()).join("<br/>"), s.release ? `${esc(s.release.ok ? T.yes : T.failed)}: ${inline(clip(s.release.summary, 400))}` : "—"])) : "",
  decisions(c.decisions.map((d) => ({ ...d, story: c.stories.find((s) => s.id === d.story)?.title || "" })), T, roles),
].join("");
export const reportPage = (r, { T, roles, ticket }) => [
  `<h2>${esc(T.closed)}</h2>`, table([T.ticket, T.what, T.tested, "PR"], r.closed.map((s) => [`${ticket(s.jira)} ${esc(s.title)}`.trim(), inline(s.summary), inline(s.tested), s.pr ? link(s.pr.url, "#" + s.pr.number) : ""])) || `<p>${esc(T.none)}</p>`,
  r.blocked.length ? `<h2>${esc(T.blocked)}</h2>` + table([T.ticket, T.why], r.blocked.map((s) => [`${ticket(s.jira)} ${esc(s.title)}`.trim(), inline(s.note)])) : "",
  r.needs.length ? `<h2>${esc(T.needs)}</h2><ul>${r.needs.map((n) => `<li>${inline(n)}</li>`).join("")}</ul>` : "",
  decisions(r.decisions, T, roles),
].join("");
