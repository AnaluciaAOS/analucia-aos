// ORD-0046 part 2 (owner's adjustment 1): `aos status --owner` and the launcher ESTADO. In at most six plain lines:
// which order runs now, in which part and run it is, and whether it waits for something of the owner (and the button
// that does it). With nothing running it says what comes next. It reads the state and changes nothing.
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openRuns } from './guards.mjs';
import { readLog } from './log.mjs';
import { TOUCH_TARGET, activeMinutesOf, touchKindVars, touchOrdersOf, touchesOf } from './measures.mjs';
import { clickWaitingRuns, clickWaitingText } from './owner-steps.mjs';
import { waitingFor } from './waiting.mjs';
import { replay } from './state.mjs';
import { quotaState, resetText } from './weekly-quota.mjs';
import { waitingRuns } from './run-wait.mjs';
import { staleSessions } from './sessions.mjs';

// The button that answers each thing the owner can wait for.
export const OWNER_BUTTON = { sign: 'FIRMAR', review: 'FIRMAR', place: 'FIRMAR', answer: 'IMPORTAR' };

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// The name the owner knows the project by: its code, else its folder.
export function projectName(root) {
  try {
    const code = JSON.parse(read(join(root, '.analucia', 'project.json'))).project_code;
    if (typeof code === 'string' && code) return code;
  } catch { /* no project file: the folder name */ }
  return basename(resolve(root));
}

const titleOf = (root, id) => {
  const m = /^title:\s*(.+)$/m.exec(read(join(root, '.analucia', 'orders', `${id}.md`)));
  const s = (m?.[1] ?? '').trim();
  return s.length > 60 ? `${s.slice(0, 57).trimEnd()}...` : s;
};

// { total, last } parts of an order: the headings "## Part N" of the order, and the highest part N that the report
// ("Part N: done") or a commit subject ("<ID> part N") already names. last = 0 when nothing names a part.
export function partsOf(root, id) {
  const total = (read(join(root, '.analucia', 'orders', `${id}.md`)).match(/^## Part \d+\b/gm) ?? []).length;
  let last = 0;
  for (const m of read(join(root, '.analucia', 'evidence', id, 'report.md')).matchAll(/^Part (\d+): done\b/gm)) last = Math.max(last, Number(m[1]));
  const g = spawnSync('git', ['-C', root, 'log', '--format=%s', `--grep=${id} part `], { encoding: 'utf8' });
  if (g.status === 0) for (const m of g.stdout.matchAll(new RegExp(`${id} part (\\d+)`, 'gi'))) last = Math.max(last, Number(m[1]));
  return { total, last };
}

// The lines of ESTADO as [{ key, vars }] in the catalog's keys; the caller adds the closing OK line.
export function ownerStatusLines(root, { now = new Date() } = {}) {
  const lines = [{ key: 'ostatus.title', vars: { project: projectName(root) } }];
  if (existsSync(join(root, '.analucia', 'HALT'))) {
    lines.push({ key: 'ostatus.halted', vars: {} });
    return lines;
  }
  const { events } = readLog(root);
  // ORD-0055 part 1 item 2 (OBS-237): the runs that wait for his click are said first, before the title.
  const clicks = clickWaitingRuns(events);
  if (clicks.length) lines.unshift({ key: 'owner.click_waiting', vars: { runs: clicks, now } });
  const orders = replay(events).orders;
  const open = openRuns(events);
  const w = waitingFor(root, events);
  if (open.length) {
    const { id, run } = open[0];
    const budget = events.filter((e) => e.subject === id && e.type === 'run.started').at(-1)?.payload?.budget ?? {};
    lines.push({ key: 'ostatus.running', vars: { id, title: titleOf(root, id), run: run ?? '?', of: budget.max_attempts ?? '?' } });
    const p = partsOf(root, id);
    if (p.total) lines.push({ key: p.last >= p.total ? 'ostatus.part_all' : 'ostatus.part', vars: { part: Math.min(p.last + 1, p.total), total: p.total } });
    else lines.push({ key: 'ostatus.part_unknown', vars: {} });
    // ORD-0046 part 6: how many times the owner has acted on this order since his decision (target 2).
    const touches = touchesOf(events, id);
    // ORD-0047 part 17: the active minutes ride on the same line, so ESTADO stays within its lines.
    if (touches !== null) lines.push({ key: 'ostatus.touches', vars: { n: touches.total, target: TOUCH_TARGET, minutes: activeMinutesOf(events, id) } });
  } else {
    lines.push({ key: 'ostatus.idle', vars: {} });
  }
  // ORD-0052 part 3 (OBS-248): the real touches by kind, per open order and the last three closed ones.
  for (const id of touchOrdersOf(events, orders)) lines.push({ key: 'ostatus.touches_order', vars: touchKindVars(id, touchesOf(events, id)) });
  // ORD-0055 part 1 item 5 (OBS-220, OBS-223): ESTADO shows only the next step, one. In this order: the click of a
  // run that waits (the line above the title), what waits for him in FIRMAR (or the sheet), the one step a run waits
  // for (OBS-242), and only then what an agent does next.
  const stepWaits = waitingRuns(events)[0];
  if (clicks.length) {
    // the first line already is his next step
  } else if (w.owner.length) {
    const first = w.owner[0];
    lines.push({ key: 'ostatus.waits_you', vars: { act: first.act, id: first.id, button: OWNER_BUTTON[first.act] ?? 'FIRMAR' } });
  } else if (stepWaits) {
    lines.push({ key: 'ostatus.run_waits', vars: { id: stepWaits.id, step: stepWaits.for } });
  } else {
    lines.push({ key: 'ostatus.waits_none', vars: {} });
    if (!open.length) {
      const next = [...w.executor, ...w.director][0];
      lines.push(next ? { key: 'ostatus.next', vars: { act: next.act, id: next.id } } : { key: 'ostatus.next_none', vars: {} });
    }
  }
  // ORD-0050 part 7 item 4: the old sessions he can archive, in one block.
  try {
    const stale = staleSessions(root, events, { now });
    if (stale.length) lines.push({ key: 'ostatus.stale_title', vars: { n: stale.length } }, ...stale.slice(0, 3).map((s) => ({ key: 'ostatus.stale_item', vars: { name: s.name, date: s.started.slice(0, 10) } })));
  } catch { /* the block is a help */ }
  // ORD-0050 part 3 (OBS-216): the week's use, only when the project sets a weekly budget.
  try {
    const q = quotaState(root, { now });
    if (q.configured) lines.push(q.missing ? { key: 'ostatus.quota_missing', vars: {} } : { key: 'ostatus.quota', vars: { pct: q.pct, reset: resetText(q) } });
  } catch { /* the line is a help */ }
  return lines;
}

// The text, in the owner's catalog `t`. The act of a line is spelled with the words of status.wait.<act>.
export function ownerStatusText(root, t) {
  return ownerStatusLines(root).map(({ key, vars }) => {
    if (key === 'owner.click_waiting') return clickWaitingText(t, vars.runs, vars.now);
    const v = { ...vars };
    if (v.act) v.act = t(`status.wait.${v.act}`);
    return t(key, v);
  });
}
