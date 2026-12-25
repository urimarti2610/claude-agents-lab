// Permission modes, efforts and models a task accepts, and the checks on what the page sends.

// Permission modes offered in the page (same as Shift+Tab in the terminal).
// bypassPermissions is deliberately not offered.
export const MODES = new Set(["default", "acceptEdits", "plan", "auto"]);
export const MODE_LABEL = { default: "common.ask", acceptEdits: "common.accept_edits", plan: "common.plan_only", auto: "modes.auto" };
// What a task was opened for from the right panel ("Que lo arregle Claude" on a PR, a failed run, an alert…):
// keys like "gh:owner/repo#12". The panel finds the task again from that row, archived or not.
const SOURCE_RE = /^[\w.\/#:@-]{1,200}$/;
export const sourcesOf = (body) => {
  const list = [...new Set((Array.isArray(body.sources) ? body.sources : []).map(String).filter((x) => SOURCE_RE.test(x)))].slice(0, 300); // every open alert of a repo: up to 100 of each of the three kinds
  return list.length ? { sources: list } : {};
};
// Model and effort chosen for a task: kept on the chat, used when its session starts, changed live while it runs.
export const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
export const MODEL_RE = /^[\w.\-\[\]]{1,80}$/;
export const modelOf = (body) => ({ ...(MODEL_RE.test(body.model || "") && { modelPref: body.model }), ...(EFFORTS.has(body.effort) && { effort: body.effort }),
  ...(MODEL_RE.test(body.autoModel || "") && body.autoModel !== body.model && { autoModel: body.autoModel, autoAccept: body.autoAccept === true }) });
