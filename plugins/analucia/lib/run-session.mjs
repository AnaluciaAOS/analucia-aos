// ORD-0052 part 1 (OBS-258): one session per run.
//   A run whose session is live is not taken by another one, a card is proposed once per run, and a second session that starts
//   is told, first, that the run already has a session. "Live" is read from the log only: the session did not end and has an
//   event in the last 30 minutes (no heartbeat is invented).
import { RuleError } from './state.mjs';

export const LIVE_MINUTES = 30;

const eventSession = (e) => (typeof e.agent?.session === 'string' && e.agent.session ? e.agent.session : (typeof e.payload?.session === 'string' ? e.payload.session : null));

// True when `session` has not ended and has an event of its own within LIVE_MINUTES before `now`. A session that started
// again after its end (a resume) is live again when that start is recent.
export function sessionLive(events, session, now = new Date()) {
  if (!session) return false;
  let last = null;
  let ended = false;
  for (const e of events) {
    if (eventSession(e) !== session) continue;
    if (e.type === 'session.end') ended = true;
    else ended = false;
    last = e.ts;
  }
  if (!last || ended) return false;
  return now.getTime() - Date.parse(last) <= LIVE_MINUTES * 60000;
}

// The one line: the run already has a session, go on there.
export const hasSessionLine = (id, run, session = null) => `${id} corrida ${run ?? '?'} ya tiene sesión${session ? ` (${session})` : ''}: sigue en esa, no en esta`;

export function refuseIfLiveSession(events, open, id, caller, now) {
  if (!open?.session || open.released || open.session === caller || !sessionLive(events, open.session, now)) return; // ORD-0068 part 3: a run handed off is free
  throw new RuleError('E_RUN_HAS_SESSION', hasSessionLine(id, open.event?.payload?.run, open.session));
}

// ---------- one card per run ----------
const proposals = (events, id, run, take) => events.filter((e) => e.type === 'operation.logged' && e.payload?.operation === 'run.proposed'
  && e.payload.order === id && e.payload.run === run && Boolean(e.payload.take) === Boolean(take));

// The latest proposal of this run (order, number, take), or null.
export const proposedRun = (events, id, run, take = false) => proposals(events, id, run, take).at(-1) ?? null;

const clock = (ts) => {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return Number.isNaN(d.getTime()) ? String(ts) : `${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const cardExistsLine = (id, run, ts) => `ya hay una tarjeta para ${id} corrida ${run}, propuesta a las ${clock(ts)}: no abras otra`;
export const cardAgainLine = (id, run, ts) => `la tarjeta anterior de ${id} corrida ${run} (propuesta a las ${clock(ts)}) queda retirada: el director la retira antes de abrir esta`;

// The line that tells the second session first, or null.
export function secondSessionLine(events, session, runs, now = new Date()) {
  for (const r of runs) {
    if (r.session && !r.released && r.session !== session && sessionLive(events, r.session, now)) return hasSessionLine(r.id, r.run);
  }
  return null;
}
