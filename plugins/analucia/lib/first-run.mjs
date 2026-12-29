// ORD-0051 part 5 item 3 (OBS-255, AMD-0036): the first run after PLACE has someone who opens it. When an order is placed
// and no run of the project is open, no executor is running that could propose the card of run 1: the director opens it
// when the owner types AVANZA in their session. One function gives the line, for FIRMAR and for `aos next` of a director.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { aosCommand } from './cli.mjs';
import { openRuns, sayOnce } from './guards.mjs';
import { declaredDirector } from './session-names.mjs';
import { lastPreflight } from './lifecycle.mjs';
import { readLog } from './log.mjs';
import { clickWaitingLine } from './owner-steps.mjs';
import { placementPushLine } from './placement-push.mjs';
import { buildQueue } from './queue.mjs';
import { proposedRun } from './run-session.mjs';
import { replay } from './state.mjs';

// True when `id` has never had a run and no run of the project is open.
export const firstRunWaits = (events, id) => !openRuns(events).length && !events.some((e) => e.type === 'run.started' && e.subject === id);

// ORD-0057 part 1 (OBS-255): the order that is next in the queue, queued, with no run open anywhere and no card proposed for
// its next run: { id, run }, or null. It is the one function behind `aos next`, the start summary and the prompt of a director
// session, and the Stop hook that keeps the director's turn from ending on it. Nothing is asked while the project is halted
// or the last preflight of the order failed (the director has another step first).
export function cardMissing(root, events) {
  if (existsSync(join(root, '.analucia', 'HALT')) || openRuns(events).length) return null;
  const queued = buildQueue(root, replay(events).orders).find((q) => q.state === 'queued');
  if (!queued || lastPreflight(root, queued.id)?.result === 'failed') return null;
  const run = events.filter((e) => e.type === 'run.started' && e.subject === queued.id).length + 1;
  return proposedRun(events, queued.id, run) ? null : { id: queued.id, run };
}

// ORD-0057 part 1 item 2: the Stop hook of a director session. The text to refuse with, or null. It refuses once: not when the
// hook says it already continued this turn (`stop_hook_active`), and, where the host sends no such field, not when this session
// heard exactly the same text last. A card proposed (or no queued order) clears it.
export function directorStop(root, input, t, events = readLog(root).events) {
  const session = typeof input?.session_id === 'string' && input.session_id ? input.session_id : null;
  if (!session || input.stop_hook_active === true || !declaredDirector(root, session, events)) return null;
  const text = cardStopText(t, root, events);
  if (!text) return null;
  return typeof input.stop_hook_active === 'boolean' ? text : sayOnce(root, input, text);
}

// The first line of the start summary and of every prompt of a director session, or null.
export function cardMissingLine(t, root, events) {
  const m = cardMissing(root, events);
  return m ? t('card.missing', { id: m.id }) : null;
}

// What the Stop hook says to a director session once: the order and the command that gives the brief.
export function cardStopText(t, root, events) {
  const m = cardMissing(root, events);
  return m ? t('card.stop', { id: m.id, cmd: `${aosCommand()} dispatch --brief` }) : null;
}

// The one line, in the owner's language (t is the catalog function).
export const firstRunLine = (t, id) => t('sign.first_run_director', { id });

// What the dispatcher says in the owner's words (FIRMAR prints its last line). When the order has no run and no run of the
// project is open, the card of run 1 has no executor to propose it: that line is the director's.
// `brief` (what `aos dispatch` prints to the director and the executor): the line gives the brief command, not the owner's word.
export function dispatchLines(r, t, root = null, { brief = false } = {}) {
  const lines = [];
  for (const d of r.did) {
    if (d.verified) lines.push(t('dispatch.verified', { id: d.verified }));
    else if (d.verify_failed) lines.push(t('dispatch.verify_failed', { id: d.verify_failed, code: d.code }));
    else if (d.placed) lines.push(t('dispatch.placed', { ids: d.placed.join(', ') }));
    if (d.push) lines.push(placementPushLine(t, d.push)); // ORD-0071 part 1: where the placement went, or why not
  }
  let firstRun = false;
  let waits = null;
  try {
    const events = root && r.next && !r.next.take ? readLog(root).events : null;
    firstRun = Boolean(events && firstRunWaits(events, r.next.order));
    // ORD-0055 part 1 item 5 (OBS-255): the director proposed the card of run 1 with the draft, so nothing is typed in
    // any session: the owner's click is what waits, and the line says so (the same line as ESTADO).
    if (firstRun && proposedRun(events, r.next.order, r.next.run)) waits = clickWaitingLine(events, t);
  } catch { /* a help */ }
  if (waits) lines.push(waits);
  else if (firstRun) lines.push(brief ? t('card.first_run_brief', { id: r.next.order, cmd: `${aosCommand()} dispatch --brief` }) : firstRunLine(t, r.next.order));
  else if (r.next) lines.push(t(r.next.take ? 'dispatch.next_take' : 'dispatch.next', { name: r.next.name, model: r.next.model, effort: r.next.effort }));
  else lines.push(t(`dispatch.stop.${r.stopped}`, { pid: r.pid ?? '' }));
  return lines;
}
