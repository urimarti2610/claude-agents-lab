// Writing a new project's document from a few questions: what there is to choose from, a look at it, and creating the page.
import { JIRA_KEY_RE } from "../../jira.mjs";
import { createPages, draftDoc, draftMarkdown } from "../../draft.mjs";
import { classify } from "../../context.mjs";
import { localRepos } from "../github.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { jiraCached, jiraConfig } from "../jira-core.mjs";
import { projectContext } from "../project-context.mjs";
import { globalTeam, projectTeams } from "../teams.mjs";
import { short } from "../util.mjs";

const pages = createPages({ L });
const part = (promise) => promise.then((data) => ({ data }), (e) => ({ data: [], error: short(e.message, 300) }));

export const get = {
  // The choices: your repos, the team documents you already use, the Jira projects and the Confluence spaces.
  async "/api/draft/options"({ res }) {
    const cfg = jiraConfig();
    const [repos, jira, spaces] = await Promise.all([
      part(localRepos()),
      cfg ? part(jiraCached(cfg, "/rest/api/3/project/search?maxResults=100&orderBy=name", 300_000).then((j) => (j.values || []).map((p) => ({ key: p.key, name: p.name })))) : { data: [] },
      cfg ? part(pages.spaces(cfg)) : { data: [] },
    ]);
    const teams = new Map([globalTeam(), ...projectTeams.values()].filter((t) => t?.url && (t === globalTeam() || t.config)).map((t) => [t.url, { url: t.url, title: t.title || t.url }]));
    return sendJSON(res, 200, {
      configured: !!cfg, repos: repos.data.map(([project, , r]) => ({ project, repo: r.repo })), teams: [...teams.values()],
      jiraProjects: jira.data, jiraError: jira.error || "", spaces: spaces.data, spacesError: spaces.error || "",
    });
  },
  async "/api/draft/epics"({ res, url }) {
    const key = url.searchParams.get("key") || "", cfg = jiraConfig();
    if (!cfg) return sendJSON(res, 400, { error: L("draft.connect_jira_first") });
    if (!JIRA_KEY_RE.test(key)) return sendJSON(res, 400, { error: "key" });
    try {
      const r = await jiraCached(cfg, "/rest/api/3/search/jql", 60_000, { jql: `project = "${key}" AND issuetype = Epic AND statusCategory != Done ORDER BY rank ASC`, maxResults: 100, fields: ["summary"] });
      return sendJSON(res, 200, { epics: (r.issues || []).map((i) => ({ key: i.key, summary: i.fields?.summary || "" })) });
    } catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
};

export const post = {
  // One pasted link: its title when the panel can read it. Other sites' links are fine too, they are just listed.
  async "/api/draft/link"({ res, body }) {
    const link = String(body.url || "").trim();
    const kind = link.length <= 2000 ? classify(link, jiraConfig()?.site)?.kind : null;
    if (!kind) return sendJSON(res, 400, { error: L("draft.not_a_link") });
    if (!["confluence", "folder", "github"].includes(kind)) return sendJSON(res, 200, { kind, title: "" });
    try {
      if (kind === "folder") return sendJSON(res, 200, { kind, ...(await projectContext.previewFolder(link)) });
      return sendJSON(res, 200, { kind, title: (await projectContext.readDoc(link)).title });
    } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
  async "/api/draft/preview"({ res, body }) {
    const doc = draftDoc(body, { site: jiraConfig()?.site, L });
    if (!doc.title) return sendJSON(res, 400, { error: L("draft.project_needs_name") });
    return sendJSON(res, 200, { markdown: draftMarkdown(doc) });
  },
  async "/api/draft/create"({ res, body }) {
    const cfg = jiraConfig(), space = String(body.space || "");
    if (!cfg) return sendJSON(res, 400, { error: L("draft.connect_jira_first") });
    if (!/^\d{1,20}$/.test(space)) return sendJSON(res, 400, { error: L("draft.pick_space") });
    const doc = draftDoc(body, { site: cfg.site, L });
    if (!doc.title) return sendJSON(res, 400, { error: L("draft.project_needs_name") });
    try { return sendJSON(res, 200, await pages.create(cfg, space, doc)); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
};
