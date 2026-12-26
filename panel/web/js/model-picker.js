// ---------- model and effort (per task, below; defaults in Preferences) ----------
// The list comes from Claude Code itself (as in /model). "" = the one Claude Code uses by default.
let MODELS = [], MODEL_DEFAULT = null;
const EFFORT_LABEL = { low: "common.low", medium: "common.medium", high: "common.high", xhigh: "common.very_high", max: "common.max" };
const newModel = () => ({ model: prefs.model || "", effort: prefs.effort || "", autoModel: prefs.autoModel || "", autoAccept: !!prefs.autoAccept });
const modelInfo = (v) => (v ? MODELS.find((m) => m.value === v) : MODEL_DEFAULT) || MODEL_DEFAULT;
function fillModels(sel, value) {
  sel.replaceChildren();
  const pre = sel.closest(".chip") ? "" : L("models.model");
  const def = MODEL_DEFAULT && MODELS.find((m) => m.resolvedModel === MODEL_DEFAULT.resolvedModel);
  const o0 = el("option", null, pre ? pre + L("models.default") + (def ? ` (${def.displayName})` : "") : def ? def.displayName + " · " + L("models.default") : L("common.default_model")); o0.value = ""; sel.append(o0);
  for (const m of MODELS) { const o = el("option", null, pre + m.displayName); o.value = m.value; o.title = m.description || ""; sel.append(o); }
  if (value && !MODELS.some((m) => m.value === value)) { const o = el("option", null, pre + value); o.value = value; sel.append(o); }
  sel.value = value || "";
}
// Preferences → Modelo automático: off, or the model routine tasks switch to.
function fillAuto(sel, value) {
  sel.replaceChildren();
  const off = el("option", null, L("models.off_always_tasks_model")); off.value = ""; sel.append(off);
  for (const m of MODELS) { const o = el("option", null, L("models.m_routine_tasks", { m: m.displayName })); o.value = m.value; o.title = m.description || ""; sel.append(o); }
  if (value && !MODELS.some((m) => m.value === value)) { const o = el("option", null, L("models.m_routine_tasks", { m: value })); o.value = value; sel.append(o); }
  sel.value = value || "";
}
function fillEfforts(sel, model, value) {
  const info = modelInfo(model), levels = info?.supportsEffort ? info.supportedEffortLevels || [] : [];
  sel.replaceChildren();
  const pre = sel.closest(".chip") ? "" : L("models.effort"), cap = (t) => (pre ? t : t.charAt(0).toUpperCase() + t.slice(1));
  const o0 = el("option", null, pre + cap(L("models.normal"))); o0.value = ""; sel.append(o0);
  for (const v of levels) { const o = el("option", null, pre + cap(L(EFFORT_LABEL[v] || v))); o.value = v; sel.append(o); }
  sel.value = levels.includes(value) ? value : "";
  sel.hidden = !levels.length && sel.id === "effort";
}
function syncModelUI() {
  const model = current ? current.modelPref || "" : $("#model").value, effort = current ? current.effort || "" : $("#effort").value;
  if (document.activeElement !== $("#model")) fillModels($("#model"), model);
  if (document.activeElement !== $("#effort")) fillEfforts($("#effort"), model, effort);
  const info = modelInfo(model);
  $("#model").title = info ? `${info.displayName}${info.description ? " · " + info.description : ""}` : L("common.model");
  if (current?.fast) { const o = $("#model").selectedOptions[0]; if (o) o.textContent += " · " + L("models.fast"); }
}
async function loadModels() {
  try { const all = (await api("/api/models")).models || []; MODEL_DEFAULT = all.find((m) => m.value === "default") || null; MODELS = all.filter((m) => m.value !== "default"); }
  catch { MODELS = []; MODEL_DEFAULT = null; }
  if (!current) { fillModels($("#model"), prefs.model); fillEfforts($("#effort"), prefs.model, prefs.effort); } else syncModelUI();
}
loadModels();
$("#model").addEventListener("change", async (e) => {
  const v = e.target.value;
  fillEfforts($("#effort"), v, $("#effort").value);
  if (!current) { folderModelPicked = true; return e.target.blur(); } // empty task: used when it's created (and no automatic model)
  try { const r = await api(`/api/chats/${current.id}/model`, { model: v }); current.modelPref = r.model; toast(L("models.model") + (modelInfo(r.model)?.displayName || L("models.default")), 3000, "info"); }
  catch (err) { toast(err.message, 6000, "error"); }
  e.target.blur(); syncModelUI();
});
$("#effort").addEventListener("change", async (e) => {
  if (!current) return e.target.blur();
  try { const r = await api(`/api/chats/${current.id}/effort`, { effort: e.target.value }); current.effort = r.effort; toast(L("models.effort") + L(EFFORT_LABEL[r.effort] || "models.normal"), 3000, "info"); }
  catch (err) { toast(err.message, 6000, "error"); }
  e.target.blur(); syncModelUI();
});
$("#pModel").addEventListener("change", () => fillEfforts($("#pEffort"), $("#pModel").value, $("#pEffort").value));
// Next option of a select, as Shift+Tab does with the mode.
function cycleSelect(sel) {
  const opts = [...sel.options].filter((o) => !o.disabled);
  const i = opts.findIndex((o) => o.value === sel.value);
  sel.value = opts[(i + 1) % opts.length].value;
  sel.dispatchEvent(new Event("change"));
  readyToType($("#text"));
}

