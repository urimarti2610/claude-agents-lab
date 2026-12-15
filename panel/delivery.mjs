// What a task hands over when it finishes: the PRs it opened and where its Jira ticket went. Pure: reads the tool calls
// Claude makes (its own and its subagents') and says what is new, so it can be tested without GitHub or Jira.

const PR_URL = "https://github\\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/pull/(\\d+)";
// `gh pr create` as a command (also after cd …&&, in $(…) or with variables in front), not as text someone searches for.
const CREATE_RE = /(?:^|[;&|(\n`])\s*(?:\w+=\S*\s+)*gh\s+pr\s+create\b/g;
const MCP_CREATE_RE = /^mcp__.*create_?pull_?request$/i;
export const MAX_PRS = 20;

/** How many PRs this tool call tries to open (0: it isn't one). */
export const createsPr = (name, input) => (name === "Bash" ? (String(input?.command || "").match(CREATE_RE) || []).length : MCP_CREATE_RE.test(name || "") ? 1 : 0);

// What finishes a task: opening its PR (or taking it out of draft), merging it, or moving its Jira ticket. "" = none.
const step = (words) => new RegExp(`(?:^|[;&|(\\n\`])\\s*(?:\\w+=\\S*\\s+)*${words}`, "m");
const READY_RE = step("gh\\s+pr\\s+ready\\b(?![^;&|\\n]*--undo)"), MERGE_RE = step("gh\\s+pr\\s+merge\\b"), MOVE_RE = step("acli\\s+jira\\s+work-?item\\s+transition\\b");
export function finishes(name, input) {
  if (name === "Bash") {
    const c = String(input?.command || "");
    return MERGE_RE.test(c) ? "merge" : createsPr(name, input) || READY_RE.test(c) ? "pr" : MOVE_RE.test(c) ? "jira" : "";
  }
  if (!/^mcp__/.test(name || "")) return "";
  // A connector that runs other tools by name says which one in its input.
  const said = /execute/i.test(name) ? JSON.stringify(input || {}) : name.replace(/^mcp__.*?__/, "");
  return /merge_?(a_?)?pull_?request/i.test(said) ? "merge" : /create_?(a_?)?pull_?request/i.test(said) ? "pr" : /transition_?(jira_?|an_?)?issue/i.test(said) ? "jira" : "";
}

/** The PRs in the output of such a call: gh prints each one's link alone on its line, also when it already existed. */
export function prsIn(output, max = 1) {
  const text = String(output || ""), out = new Map();
  const take = (re) => { for (const m of text.matchAll(re)) if (out.size < max && !out.has(m[0].trim())) out.set(m[0].trim(), { url: m[0].trim(), repo: m[1], number: Number(m[2]) }); };
  take(new RegExp(`^[ \\t]*${PR_URL}[ \\t]*$`, "gm"));
  if (!out.size) take(new RegExp(PR_URL + "\\b", "g"));
  return [...out.values()];
}

/** Adds PRs to the task's list; true when there was a new one. */
export function addPrs(delivery, prs) {
  const list = (delivery.prs ||= []);
  let added = false;
  for (const p of prs) if (list.length < MAX_PRS && !list.some((x) => x.url === p.url)) { list.push({ ...p, title: p.title || "", state: p.state || "open" }); added = true; }
  return added;
}

/** gh's view of a PR → open, draft, merged or closed. */
export const prState = (v) => (v?.state === "MERGED" ? "merged" : v?.state === "CLOSED" ? "closed" : v?.isDraft ? "draft" : "open");

/** PRs ready for review that the ticket has not been moved for yet: each one moves it once, so a ticket moved back by hand stays. */
export const pendingPrs = (d) => (d?.prs || []).filter((p) => p.state === "open" && !(d.ticket?.acted || []).includes(p.url));

/** A task reopened after its PRs were merged: what Claude must know before touching the old branch. */
export function deliveryBriefing(d) {
  const merged = (d?.prs || []).filter((p) => p.state === "merged");
  if (!merged.length || d.prs.some((p) => p.state === "open" || p.state === "draft")) return "";
  return `# PR anteriores de esta tarea\n\nYa están fusionados: ${merged.slice(-5).map((p) => p.url).join(", ")}. ` +
    "Si hay que cambiar algo más, no sigas en la rama de ese PR: haz `git fetch`, crea una rama nueva desde la rama principal del remoto y abre otro PR.";
}
