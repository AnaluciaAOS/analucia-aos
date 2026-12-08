// Sessions inside an order (AMD-0007 §2, ORD-0023 part B). A session is the work of one agent window.
// The SessionStart hook appends session.start, the SessionEnd hook appends session.end (both actor system), with the
// Claude Code session_id, the order whose run is open at that moment (or null) and the provider name the plugin
// already records in `agent.tool`. The order lifecycle is not touched: sessions are only read back by derive.
import { openRunOf } from './handoff.mjs';
import { appendEvent, readLog } from './log.mjs';
import { declaredRole, sessionName } from './session-names.mjs';
import { replay } from './state.mjs';
import { pluginVersion } from './update.mjs';

export const PROVIDER = 'claude-code';

// Order -> run number, for every run.started without a later run.finished.
const openRuns = (events) => {
  const open = new Map();
  for (const e of events) {
    if (!e.subject) continue;
    if (e.type === 'run.started') open.set(e.subject, e.payload?.run ?? null);
    if (e.type === 'run.finished') open.delete(e.subject);
  }
  return open;
};

// The order whose run is open now, or null.
export const openRunOrder = (events) => [...openRuns(events).keys()].at(-1) ?? null;

function append(root, type, input, extra, now) {
  const session = typeof input.session_id === 'string' && input.session_id ? input.session_id : null;
  if (!session) return null; // not called by Claude Code: nothing to record
  const order = openRunOrder(readLog(root).events);
  const agent = { tool: PROVIDER, session };
  if (typeof input.model === 'string') agent.model = input.model;
  return appendEvent(root, { type, actor: 'system', subject: order, agent, payload: { session, order, provider: PROVIDER, ...extra } }, { now });
}

// ORD-0068 part 3 item 1 (OBS-264, OBS-284): with the start, the version of the plugin the session's hooks run from, in
// one operation.logged. `run start` and `run take` read it.
export function sessionStarted(root, input = {}, { now = new Date(), pluginDir } = {}) {
  const started = append(root, 'session.start', input, { source: typeof input.source === 'string' ? input.source : 'startup' }, now);
  const version = pluginVersion(pluginDir);
  if (started && version) {
    appendEvent(root, { type: 'operation.logged', actor: 'system', subject: null, agent: { tool: PROVIDER, session: input.session_id }, payload: { operation: 'session.version', session: input.session_id, version } }, { now });
  }
  return started;
}
export const sessionEnded = (root, input = {}, { now = new Date() } = {}) => append(root, 'session.end', input, { reason: typeof input.reason === 'string' ? input.reason : 'other' }, now);

export const resumeCommand = (session) => `claude --resume ${session}`;

// One entry per session id, from its last start. A start with no end after it (and no later start of the same
// session, which is a resume) is interrupted. A session that ended while its order's run is still open is shown too.
export function sessionsView(events) {
  const byId = new Map();
  for (const e of events) {
    if (e.type !== 'session.start' && e.type !== 'session.end') continue;
    const p = e.payload ?? {};
    const s = byId.get(p.session) ?? { session: p.session, provider: p.provider, order: null, started: null, source: null, ended: null, reason: null, starts: 0 };
    if (e.type === 'session.start') {
      Object.assign(s, { started: e.ts, source: p.source ?? null, order: p.order ?? s.order, ended: null, reason: null });
      s.starts += 1;
    } else {
      Object.assign(s, { ended: e.ts, reason: p.reason ?? null, order: s.order ?? p.order ?? null });
    }
    byId.set(p.session, s);
  }
  const open = openRuns(events);
  return [...byId.values()].filter((s) => s.started).map((s) => {
    const status = s.ended ? 'ended' : 'interrupted';
    return { ...s, status, run_open: Boolean(s.order && open.has(s.order)), resume: resumeCommand(s.session) };
  }).sort((a, b) => Date.parse(a.started) - Date.parse(b.started) || (a.session < b.session ? -1 : 1));
}

const DAY_MS = 24 * 60 * 60 * 1000;
const lastEventOf = (events, session) => Date.parse(events.filter((e) => e.agent?.session === session || e.payload?.session === session).at(-1)?.ts);

// ORD-0050 part 7 item 4 (OBS-234): the sessions whose order is closed, and the ones that started more than a day ago and
// never ended, each with its name and date. The plugin archives nothing itself.
export function staleSessions(root, events, { now = new Date() } = {}) {
  const orders = replay(events).orders;
  const holding = new Set([...openRuns(events).keys()].map((id) => openRunOf(events, id)?.session).filter(Boolean));
  const out = [];
  for (const s of sessionsView(events)) {
    if (holding.has(s.session)) continue; // ORD-0068 part 2: a session with an open run is never listed
    const closed = s.order && orders[s.order]?.state === 'closed';
    const old = s.status === 'interrupted' && now.getTime() - Date.parse(s.started) > DAY_MS;
    // ORD-0068 part 2 (OBS-278): the session that declared no role and started no run, ended or silent for a day.
    const idle = !declaredRole(root, s.session, events) && !events.some((e) => e.type === 'run.started' && e.agent?.session === s.session)
      && (s.status === 'ended' || now.getTime() - lastEventOf(events, s.session) > DAY_MS);
    const why = closed ? `the order ${s.order} is closed` : idle ? 'never declared a role' : old ? 'started more than a day ago and never ended' : null;
    if (why) out.push({ session: s.session, name: sessionName(root, s.session, events), started: s.started, why });
  }
  return out;
}

export function staleLines(stale) {
  if (!stale.length) return [];
  return [`puedes archivarlas (${stale.length} sesión(es)):`, ...stale.map((s) => `  - ${s.name} — ${s.started.slice(0, 10)} — ${s.why} (${s.session})`)];
}

// The resume.md lines: sessions per order, then what needs attention.
export function sessionLines(sessions) {
  if (!sessions.length) return [];
  const out = ['', `## Sessions (${sessions.length})`, ''];
  const perOrder = new Map();
  for (const s of sessions) {
    const k = s.order ?? 'no order';
    const v = perOrder.get(k) ?? { n: 0, interrupted: 0 };
    v.n += 1;
    if (s.status === 'interrupted') v.interrupted += 1;
    perOrder.set(k, v);
  }
  for (const [k, v] of [...perOrder.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) out.push(`- ${k}: ${v.n} session(s)${v.interrupted ? `, ${v.interrupted} interrupted` : ''}`);
  // ORD-0050 part 7 item 4: the count in one line; the list of what may be archived is `aos sessions --stale`.
  const interrupted = sessions.filter((x) => x.status === 'interrupted').length;
  if (interrupted) out.push(`- ${interrupted} interrupted session(s): "aos sessions --stale" lists the ones you can archive`);
  for (const s of sessions.filter((x) => x.status === 'ended' && x.run_open)) {
    out.push(`- run still open: session ${s.session} ended ${s.ended} (${s.reason}) while the run of ${s.order} was open. Resume it: ${s.resume}, or record the outcome with aos run finish ${s.order}`);
  }
  return out;
}
