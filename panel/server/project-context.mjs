// The document linked to each project (see ../context.mjs).
import path from "node:path";
import { createContext } from "../context.mjs";
import { DATA, panelConfig } from "./config.mjs";
import { hooks } from "./hooks.mjs";
import { L } from "./i18n.mjs";
import { jiraConfig } from "./jira-core.mjs";

// panelConfig.sharedDoc = { "<project>": "https://<site>/wiki/spaces/…/pages/<id>/…" or "https://github.com/<o>/<r>/blob/<ref>/<file>.md" }.
// Downloaded through the REST APIs with the Jira (Atlassian) credentials above, and GitHub files through
// `gh api` with the person's own login; never through an MCP.
const CONTEXT_DIR = path.join(DATA, "context");
export const projectContext = createContext({ dir: CONTEXT_DIR, atlassian: () => jiraConfig(), L, onSync: (p) => hooks.refreshProjectTeam(p) });
export const sharedDoc = (project) => panelConfig.sharedDoc?.[project] || "";
