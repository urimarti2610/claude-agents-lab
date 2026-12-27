// Reading what systemd and cron say about a scheduled job. No side effects.

// `systemctl show` of several units: blocks of Key=value split by a blank line. A key can come several times.
export function showBlocks(out) {
  return out.split(/\n\s*\n/).filter((b) => b.trim()).map((b) => {
    const o = {};
    for (const line of b.split("\n")) { const i = line.indexOf("="); if (i > 0 && line.slice(i + 1)) (o[line.slice(0, i)] ||= []).push(line.slice(i + 1)); }
    return o;
  });
}

// ---------- secrets ----------
export function redact(s) {
  return String(s || "")
    .replace(/^(\s*Environment\s*=\s*).*$/gim, "$1***")
    .replace(/(:\/\/[^\s/:@]*:)[^\s/@]+@/g, "$1***@")
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, "$1 ***")
    .replace(/\b(gh[pousr]_|github_pat_|sk-|sk_live_|sk_test_|xox[a-z]-|AKIA|AIza|eyJ|ATATT)[\w.-]{8,}/g, "***")
    .replace(/([\w-]*(?:passw(?:or)?d|token|secret|api[_-]?key|credential)[\w-]*["']?\s*(?:[=:]\s*|\s+(?=\S*\d)))("[^"\n]*"|'[^'\n]*'|[^\s"'&;,)]+)/gi, "$1***");
}

// ---------- cron ----------
const NAMES = { "@hourly": "0 * * * *", "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@weekly": "0 0 * * 0", "@monthly": "0 0 1 * *", "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *" };
// The jobs of a crontab: [{ line, text, expr, cmd, desc }]. desc is the comment right above. In /etc the user goes before the command.
export function parseCrontab(text, withUser = false) {
  const jobs = [];
  let note = [];
  text.split("\n").forEach((line, i) => {
    const t = line.trim();
    if (t.startsWith("#")) { note.push(t.replace(/^#+\s*/, "")); return; }
    const m = !/^[\w"']+\s*=/.test(t) && t.match(/^(@\w+|(?:[\w*,/~-]+\s+){4}[\w*,/~-]+)\s+(.+)$/);
    if (m) {
      const cmd = withUser ? m[2].replace(/^\S+\s+/, "") : m[2];
      jobs.push({ line: i, text: line, expr: m[1].replace(/\s+/g, " "), cmd, desc: note.join(" ").slice(0, 200) });
    }
    note = [];
  });
  return jobs;
}
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" "), DAYS = "sun mon tue wed thu fri sat".split(" ");
// One field ("*/5", "1-5", "mon,wed") as the set of its values; null when it is not understood.
function field(f, min, max, names) {
  const out = new Set(), num = (x) => { const i = names?.indexOf(x.toLowerCase()) ?? -1; return i >= 0 ? i + min : /^\d+$/.test(x) ? Number(x) : NaN; };
  for (const part of f.split(",")) {
    const [range, step = "1"] = part.split("/"), [a, b] = range.split("-");
    const from = range === "*" ? min : num(a), to = range === "*" || (b === undefined && part.includes("/")) ? max : b === undefined ? from : num(b);
    if (!(from >= min && to <= max && from <= to && Number(step) > 0)) return null;
    for (let v = from; v <= to; v += Number(step)) out.add(v);
  }
  return out;
}
// When a cron line runs next (ms), or 0 when that can't be told (@reboot, a date that never comes).
export function nextCron(expr, now = Date.now()) {
  const f = (NAMES[expr] || expr).split(" ");
  if (f.length !== 5) return 0;
  const min = field(f[0], 0, 59), hour = field(f[1], 0, 23), dom = field(f[2], 1, 31), mon = field(f[3], 1, 12, MONTHS), dow = field(f[4], 0, 7, DAYS);
  if (!min || !hour || !dom || !mon || !dow) return 0;
  if (dow.has(7)) dow.add(0);
  const start = new Date(now), y = start.getFullYear(), m = start.getMonth(), d = start.getDate();
  // Eight years: a 29 February can be that far.
  for (let i = 0; i < 366 * 8; i++) {
    const day = new Date(y, m, d + i);
    // With both days given, cron runs on either.
    const byDom = dom.has(day.getDate()), byDow = dow.has(day.getDay());
    if (!mon.has(day.getMonth() + 1) || !(f[2][0] === "*" || f[4][0] === "*" ? byDom && byDow : byDom || byDow)) continue;
    for (const h of [...hour].sort((a, b) => a - b)) for (const mi of [...min].sort((a, b) => a - b)) {
      const t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, mi).getTime();
      if (t > now) return t;
    }
  }
  return 0;
}

// ---------- in words ----------
const two = (n) => String(n).padStart(2, "0");
const daily = (hours, min, L) => L("schedules.every_day_at", { t: hours.split(",").map((h) => `${two(h)}:${two(min)}`).join(", ") });
// The common ones; anything else as it is written, which is exact.
export function cronText(expr, L) {
  if (expr === "@reboot") return L("schedules.at_boot");
  const e = NAMES[expr] || expr, f = e.split(" ");
  let m;
  if ((m = e.match(/^(?:\*|\*\/(\d+)) \* \* \* \*$/))) return L("schedules.every", { t: `${m[1] || 1} min` });
  if (/^\d+ \* \* \* \*$/.test(e)) return L("schedules.hourly");
  if (/^\d+ [\d,]+ \* \* \*$/.test(e)) return daily(f[1], f[0], L);
  return expr;
}
// A timer's rules: { when, raw }. "10 min after booting" only counts when it is the only one.
export function calendarText(calendar = [], monotonic = [], L) {
  const value = (x) => x.match(/^\{ (\w+)=(.*?) ; next_elapse=/)?.slice(1) || ["", x];
  const cal = calendar.map((x) => value(x)[1]), mono = monotonic.map(value);
  const words = cal.map((c) => {
    const m = c.match(/^\*-\*-\* ([\d,]+):(\d+):00$/);
    if (m) return daily(m[1], m[2], L);
    return /^\*-\*-\* \*:\d+:00$/.test(c) ? L("schedules.hourly") : c;
  });
  for (const [k, v] of mono) if (/^OnUnit(Active|Inactive)/.test(k)) words.push(L("schedules.every", { t: v }));
  if (!words.length && mono.length) words.push(L("schedules.after_boot", { t: mono[0][1] }));
  return { when: words.join(" · "), raw: [...cal, ...mono.map(([k, v]) => `${k.replace("USec", "Sec")}=${v}`)].join(" · ") };
}
