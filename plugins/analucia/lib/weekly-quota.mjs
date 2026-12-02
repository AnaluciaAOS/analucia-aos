// ORD-0050 part 3 (OBS-216): the weekly quota is a lock on opening runs. `project.json` may carry
//   weekly_token_budget  a positive number of tokens for one week (input + output + cache written: the tokens that
//                        count against a quota; cache reads are not counted),
//   week_starts          when the week begins: a day ("monday"), a day and a time ("monday 09:00"), or the date of one
//                        week's start ("2026-11-23" or "2026-11-23T09:00"), and the weeks follow every 7 days (default: monday 00:00).
// The use of the week is read from Claude Code's own session records of THIS project's folder, as ORD-0047 part 17 does:
// only the usage fields and the time of each record, never a text. The dispatcher proposes no run that would start at
// 100% or more of the budget; its brief warns from 80% with the time of the reset; ESTADO shows the use.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readProject } from './cost.mjs';
import { recordsDir } from './session-cost.mjs';

export const WARN_AT = 0.8;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEK_MS = 7 * 24 * 3600 * 1000;

// The start of the week that holds `now`, as a Date, from the text of `week_starts` (local time).
export function weekStart(spec, now = new Date()) {
  const text = String(spec ?? 'monday').trim().toLowerCase();
  const anchor = /^(\d{4})-(\d{2})-(\d{2})(?:[t ](\d{1,2}):(\d{2}))?$/.exec(text);
  if (anchor) {
    const a = new Date(Number(anchor[1]), Number(anchor[2]) - 1, Number(anchor[3]), Number(anchor[4] ?? 0), Number(anchor[5] ?? 0));
    const n = Math.floor((now.getTime() - a.getTime()) / WEEK_MS);
    return new Date(a.getTime() + n * WEEK_MS);
  }
  const m = /^([a-z]+)(?:\s+(\d{1,2}):(\d{2}))?$/.exec(text);
  const day = m ? DAYS.findIndex((d) => d.startsWith(m[1]) && m[1].length >= 3) : -1;
  const d = day === -1 ? 1 : day;
  const hh = m && m[2] ? Number(m[2]) : 0;
  const mm = m && m[3] ? Number(m[3]) : 0;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm);
  start.setDate(start.getDate() - ((start.getDay() - d + 7) % 7));
  if (start.getTime() > now.getTime()) start.setDate(start.getDate() - 7);
  return start;
}

// The tokens of one session record since `since` (a number of ms): input + output + cache written, each message once.
export function tokensSince(file, since) {
  let total = 0;
  const seen = new Set();
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    if (!raw.includes('"usage"')) continue;
    let o;
    try { o = JSON.parse(raw); } catch { continue; }
    const u = o?.message?.usage;
    if (!u || typeof u !== 'object') continue;
    const at = Date.parse(o.timestamp ?? '');
    if (Number.isFinite(at) && at < since) continue;
    const key = `${o.message.id ?? ''}|${o.requestId ?? ''}`;
    if (key !== '|') { if (seen.has(key)) continue; seen.add(key); }
    for (const k of ['input_tokens', 'output_tokens', 'cache_creation_input_tokens']) if (typeof u[k] === 'number' && Number.isFinite(u[k])) total += u[k];
  }
  return total;
}

// { configured, budget, used, pct, level: ok|warn|over, since, resets, missing } for the project's current week.
// `missing` is true when a budget is set and the records of the project cannot be read (nothing is refused then).
export function quotaState(root, { now = new Date(), env = process.env, dir = recordsDir(root, env) } = {}) {
  const project = readProject(root) ?? {};
  const budget = project.weekly_token_budget;
  if (typeof budget !== 'number' || !Number.isFinite(budget) || budget <= 0) return { configured: false };
  const since = weekStart(project.week_starts, now);
  const resets = new Date(since.getTime() + WEEK_MS);
  if (!existsSync(dir)) return { configured: true, budget, used: null, pct: null, level: 'ok', since, resets, missing: true };
  let used = 0;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue;
    const p = join(dir, f);
    try {
      if (statSync(p).mtimeMs < since.getTime()) continue; // untouched this week: it holds nothing of it
      used += tokensSince(p, since.getTime());
    } catch { /* an unreadable record counts for nothing */ }
  }
  const pct = Math.round((used / budget) * 1000) / 10;
  const level = used >= budget ? 'over' : used >= budget * WARN_AT ? 'warn' : 'ok';
  return { configured: true, budget, used, pct, level, since, resets, missing: false };
}

const when = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
export const resetText = (q) => when(q.resets);

// The one line of the brief when the week is above 80% (null otherwise).
export function quotaWarning(q) {
  if (!q.configured || q.missing || q.level === 'ok') return null;
  return `Weekly quota: ${q.pct}% of ${q.budget} tokens used; it resets at ${resetText(q)}. Stop at the end of the part you are on and commit it.`;
}
