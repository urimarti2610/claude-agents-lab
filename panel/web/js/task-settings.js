// ---------- task settings: fast mode, response style, spend cap, backup model ----------
$("#setBtn").onclick = async () => {
  $("#moreMenu").open = false;
  if (!current) return;
  const c = current, info = modelInfo(c.modelPref || "");
  $("#tsFast").checked = !!c.fast;
  const fastOk = info?.supportsFastMode !== false;
  $("#tsFast").disabled = !fastOk && !c.fast;
  $("#tsFastNote").textContent = fastOk ? L("task_settings.faster_answers_same_model_higher") : L("task_settings.m_no_fast_mode", { m: info?.displayName || L("task_settings.model") });
  $("#tsBudget").value = c.budgetUsd || "";
  $("#tsBudgetNote").textContent = L("task_settings.if_session_spends_more_claude") + (c.costUsd ? " " + L("task_settings.task_spent_x", { x: c.costUsd.toFixed(2) }) : "");
  const fb = $("#tsFallback"); fb.replaceChildren();
  const none = el("option", null, L("common.none")); none.value = ""; fb.append(none);
  for (const m of MODELS) { const o = el("option", null, m.displayName); o.value = m.value; fb.append(o); }
  fb.value = c.fallbackModel || "";
  const st = $("#tsStyle"); st.replaceChildren(el("option", null, L("common.loading")));
  $("#taskSetDlg").showModal();
  try {
    const r = await api(`/api/chats/${c.id}/styles`, {});
    st.replaceChildren();
    const d = el("option", null, L("task_settings.usual") + (r.current ? ` (${r.current})` : "")); d.value = ""; st.append(d);
    for (const name of r.styles.filter((x) => x !== "default")) { const o = el("option", null, name); o.value = name; st.append(o); }
    st.value = c.outputStyle || "";
  } catch { st.replaceChildren(); const d = el("option", null, L("task_settings.usual")); d.value = ""; st.append(d); }
};
$("#tsSave").onclick = async (ev) => {
  ev.preventDefault();
  const c = current; if (!c) return;
  try {
    const r = await api(`/api/chats/${c.id}/settings`, { fast: $("#tsFast").checked, outputStyle: $("#tsStyle").value, budgetUsd: Number($("#tsBudget").value) || 0, fallbackModel: $("#tsFallback").value });
    Object.assign(c, { fast: r.fast, outputStyle: r.outputStyle || null, budgetUsd: r.budgetUsd || null, fallbackModel: r.fallbackModel || null });
    $("#taskSetDlg").close(); toast(L("task_settings.settings_saved"), 3000, "success"); syncModelUI();
  } catch (err) { toast(err.message, 6000, "error"); }
};

