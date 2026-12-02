// ORD-0050 part 7 item 5 (OBS-242): a run that waits for the owner. `aos run wait <ID> --for "<the owner's one step>"` marks the
// open run as waiting (recorded as operation.logged; the order stays `active`, no new state). While it waits: the Stop hook
// lets the turn end, saying once what it waits for; ESTADO and FIRMAR show "espera tu paso"; the dispatcher proposes no run
// for it; it does not count for wip_limit. `aos run continue <ID>` ends the wait.
import { appendEvent, readLog } from './log.mjs';
import { RuleError, replay } from './state.mjs';
import { openRuns } from './guards.mjs';

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function runWait(root, id, { step, session = null, now = new Date() } = {}) {
  const text = clean(step);
  if (!text) throw new RuleError('E_FIELD_TYPE', 'aos run wait needs --for "<the owner\'s one step>": say, in one line, what he must do');
  const { events } = readLog(root);
  if (!openRuns(events).some((r) => r.id === id)) throw new RuleError('E_RUN_NOT_OPEN', `${id} has no open run: only a run that is open can wait for the owner (start it with aos run start ${id})`);
  appendEvent(root, { type: 'operation.logged', actor: 'executor', subject: id, payload: { operation: 'run.wait', for: text, session } }, { now });
  return text;
}

export function runContinue(root, id, { session = null, now = new Date() } = {}) {
  const { events } = readLog(root);
  const waiting = replay(events).orders[id]?.waiting;
  if (!waiting) throw new RuleError('E_RUN_NOT_OPEN', `the run of ${id} is not waiting for the owner: there is nothing to continue`);
  appendEvent(root, { type: 'operation.logged', actor: 'executor', subject: id, payload: { operation: 'run.continue', session } }, { now });
  return waiting.for;
}

// [{ id, for }] for every order whose run waits for the owner now.
export const waitingRuns = (events) => {
  const orders = replay(events).orders;
  return Object.keys(orders).filter((id) => orders[id].waiting).map((id) => ({ id, for: orders[id].waiting.for }));
};
