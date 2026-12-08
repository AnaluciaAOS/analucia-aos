// ORD-0046 part 6: three measures per order, from the log and the dispatcher's records. Nothing is estimated.
//   human touches  — the owner's moments from his decision to the signature (target 2)
//   active minutes — time inside the runs, a gap without activity longer than 15 minutes not counted (OBS-175)
//   cost by model  — what the command line reported for the sessions the dispatcher opened, summed per order and model
import { TYPED_OP } from './owner-words.mjs';
import { decisionOf } from './status.mjs';

export const TOUCH_TARGET = 2;
export const IDLE_GAP_MS = 15 * 60000;

const SIGN_OPS = new Set(['drafts_placed']);
const OK_OUTCOMES = new Set(['done', 'parts_cap']);

// ORD-0052 part 3 (OBS-248): the owner's real touches on one order, by kind. A touch is one moment of the owner:
//   ask, sign   — his events in the log; the events with the same timestamp are one command he ran
//                 (ask: the request and the asks he answers; sign: PLACE, the signature, CLOSE)
//   other       — any other moment of his (a review word, a merge, a launcher the log records)
//   run_clicks  — each run of the order started from a card: one `run.started` is one click
//   corrections — each amendment placed after a run that ended in something other than done or parts_cap
//   typed       — ORD-0069 part 1 (OBS-227): each message he typed in the session that held the order's run, one each
// What the log cannot see (a message to the director, a step on a web page) is not guessed and not counted.
// Null when the order has no recorded decision. Counts to the signature, or to now while the order is open.
// { total, ask, sign, run_clicks, corrections, typed, other }
export function touchesOf(events, id) {
  const d = decisionOf(events, id);
  if (!d) return null;
  const closed = events.findIndex((e, i) => i >= d.index && e.subject === id && e.type === 'order.state_changed' && e.payload?.to === 'closed');
  const window = events.slice(d.index, (closed === -1 ? events.length - 1 : closed) + 1);
  const moments = new Map(); // ts -> kind (sign wins over ask, ask over other)
  const rank = { other: 0, ask: 1, sign: 2 };
  let typed = 0;
  for (const e of window) {
    if (e.actor !== 'owner') continue;
    if (e.type === 'operation.logged' && e.payload?.operation === TYPED_OP) {
      if (e.subject === id) typed += 1;
      continue;
    }
    // An event that names another order is that order's touch; one that names none (a launcher) is counted.
    if (e.subject && e.subject !== id && !e.type.startsWith('ask.') && !(Array.isArray(e.payload?.orders) && e.payload.orders.includes(id))) continue;
    if (!e.subject && Array.isArray(e.payload?.orders) && !e.payload.orders.includes(id)) continue;
    const kind = e.type === 'owner.signed' || (e.type === 'operation.logged' && SIGN_OPS.has(e.payload?.operation)) || (e.type === 'order.state_changed' && e.payload?.to === 'closed') ? 'sign'
      : e.type === 'decision.recorded' || e.type.startsWith('ask.') ? 'ask' : 'other';
    if (!moments.has(e.ts) || rank[kind] > rank[moments.get(e.ts)]) moments.set(e.ts, kind);
  }
  const t = { total: 0, ask: 0, sign: 0, run_clicks: 0, corrections: 0, typed, other: 0 };
  for (const kind of moments.values()) t[kind] += 1;
  let lastOutcome = null;
  for (const e of window) {
    if (e.subject !== id) continue;
    if (e.type === 'run.started') t.run_clicks += 1;
    if (e.type === 'run.finished') lastOutcome = e.payload?.outcome ?? null;
    if (e.type === 'record.amended' && lastOutcome !== null && !OK_OUTCOMES.has(lastOutcome)) t.corrections += 1;
  }
  t.total = t.ask + t.sign + t.run_clicks + t.corrections + t.typed + t.other;
  return t;
}

// The variables of the line "<ID>: N toques (meta 2): pedir X, firmar Y, clics de corrida Z, correcciones W, mensajes
// escritos V", the same for ESTADO and `aos status --metric`.
export function touchKindVars(id, t) {
  return { id, n: t.total, target: TOUCH_TARGET, ask: t.ask, sign: t.sign, clicks: t.run_clicks, corrections: t.corrections, typed: t.typed, other: t.other };
}

// The orders ESTADO lists: each open one, and the last three closed ones (by the order of their closing in the log).
export function touchOrdersOf(events, orders) {
  const open = Object.keys(orders).filter((id) => !['closed', 'rejected', 'superseded', 'cancelled'].includes(orders[id].state)).sort();
  const closedIds = [];
  for (const e of events) if (e.type === 'order.state_changed' && e.payload?.to === 'closed' && e.subject && !closedIds.includes(e.subject)) closedIds.push(e.subject);
  return [...closedIds.slice(-3), ...open].filter((id, i, a) => a.indexOf(id) === i && touchesOf(events, id));
}

// Inside a run the clock moves from one event of the log to the next; a gap longer than `gapMs` is not counted.
// An open run counts up to its last event.
export function activeMinutesOf(events, id, { gapMs = IDLE_GAP_MS } = {}) {
  let ms = 0;
  let last = null;
  for (const e of events) {
    const t = Date.parse(e.ts);
    if (last !== null) {
      if (t - last <= gapMs) ms += t - last;
      last = t;
    }
    if (e.subject === id && e.type === 'run.started') last = t;
    if (e.subject === id && e.type === 'run.finished') last = null;
  }
  return Math.round((ms / 60000) * 10) / 10;
}

// { <model>: usd }, or null ("not known") when no run of the order was opened by the dispatcher: a run opened by a
// person carries no cost figure.
export function costByModelOf(events, id) {
  const rows = events.filter((e) => e.type === 'operation.logged' && e.subject === id && e.payload?.operation === 'dispatch.session' && typeof e.payload.cost_usd === 'number');
  if (!rows.length) return null;
  const by = {};
  for (const e of rows) by[e.payload.model] = Math.round(((by[e.payload.model] ?? 0) + e.payload.cost_usd) * 10000) / 10000;
  return by;
}
