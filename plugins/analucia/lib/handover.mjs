// ORD-0050 part 7 items 1 and 2 (OBS-232, OBS-233): handover by the context threshold. The prompt hook reads how full the
// session's context is from what the application already gives the hook: the last usage figures of the transcript
// (no model call, no cost). `project.json` may carry `handover_at` (a percentage, default 70). A director is told once at
// the threshold to hand over; from 15 points above it the PreToolUse hook refuses its write in `.analucia/drafts/`
// until `aos handover` wrote this session's handover. If the figures cannot be read nothing is refused.
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { readProject } from './cost.mjs';
import { readLog } from './log.mjs';
import { declaredDirector } from './session-names.mjs';

export const HANDOVER_REL = '.analucia/views/director-handover.md';
export const DEFAULT_HANDOVER_AT = 70;
export const REFUSE_MARGIN = 15;
export const DEFAULT_WINDOW = 200000;
export const LONG_WINDOW = 1000000;

// The threshold, in percent: project.json `handover_at` when it is a number from 1 to 99, else 70.
export function handoverAt(root) {
  const v = Number(readProject(root)?.handover_at);
  return Number.isFinite(v) && v >= 1 && v <= 99 ? v : DEFAULT_HANDOVER_AT;
}

const tail = (path, bytes = 262144) => {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    return buf.toString('utf8');
  } finally {
    closeSync(fd);
  }
};

// { used, window, pct } from the last usage figures of the transcript the hook names, or null when they cannot be read.
export function contextUsage(root, input = {}) {
  const path = typeof input.transcript_path === 'string' ? input.transcript_path : null;
  if (!path || !existsSync(path)) return null;
  let text;
  try { text = tail(path); } catch { return null; }
  const lines = text.split('\n').filter(Boolean).reverse();
  for (const l of lines) {
    let usage;
    try { usage = JSON.parse(l)?.message?.usage; } catch { continue; }
    if (!usage || typeof usage !== 'object') continue;
    const used = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'].reduce((n, k) => n + (Number(usage[k]) || 0), 0);
    if (!used) continue;
    const configured = Number(readProject(root)?.context_window);
    const window = Number.isFinite(configured) && configured > 0 ? configured : /1m/i.test(String(input.model ?? '')) ? LONG_WINDOW : DEFAULT_WINDOW;
    return { used, window, pct: Math.round((used / window) * 1000) / 10 };
  }
  return null;
}

// 'unknown' (the figures cannot be read), 'ok', 'ask' (at the threshold) or 'refuse' (15 points above it).
export function contextLevel(root, input = {}) {
  const u = contextUsage(root, input);
  const at = handoverAt(root);
  if (!u) return { level: 'unknown', at, pct: null };
  return { level: u.pct >= at + REFUSE_MARGIN ? 'refuse' : u.pct >= at ? 'ask' : 'ok', at, pct: u.pct, used: u.used, window: u.window };
}

const ops = (events, name, session) => events.filter((e) => e.type === 'operation.logged' && e.payload?.operation === name && (session === undefined || e.payload.session === session));
export const handoverWritten = (events, session) => ops(events, 'handover.written', session).length > 0;
export const askedOnce = (events, kind, session) => ops(events, 'handover.asked', session).some((e) => e.payload.kind === kind);

// The handover written and not yet read by a new director session, or null.
export function unreadHandover(events) {
  const w = ops(events, 'handover.written').at(-1);
  if (!w) return null;
  const read = ops(events, 'handover.read').at(-1);
  return read && events.indexOf(read) > events.indexOf(w) ? null : w;
}

// The text of the message a hook says at the threshold.
export const askLine = (kind, pct, at) => (kind === 'director'
  ? `Analucia: this session's context is at ${pct}% (the threshold is ${at}%). Hand over now: write your notes (what is in progress and why, never the conversation) in a file and run "aos handover --notes <file>", then tell the owner in your last line to open a new session and not to continue this one.`
  : `Analucia: this session's context is at ${pct}% (the threshold is ${at}%). Write the handoff now: "aos run handoff <order ID> --next \\"<what comes next>\\"", then end the turn: a new session takes the run.`);

export const refuseLine = (pct, at) => `E_HANDOVER the context of this session is at ${pct}%, more than 15 points above the handover threshold (${at}%): a director's write in .analucia/drafts/ waits until this session's handover exists. Run: aos handover --notes <file> (the file holds what is in progress and why, never the conversation).`;

export const handoverExists = (root) => existsSync(join(root, HANDOVER_REL));
export const readHandover = (root) => readFileSync(join(root, HANDOVER_REL), 'utf8');

// ---------- the refusal (PreToolUse) ----------
const FILE_KEY = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };

// The message to block with, or null: a session declared director, a write in .analucia/drafts/, the context 15 points above
// the threshold and no handover written by this session. Figures that cannot be read refuse nothing.
export function handoverRefusal(root, input = {}, relativeTo = (p) => p) {
  const session = typeof input.session_id === 'string' ? input.session_id : null;
  const key = FILE_KEY[input.tool_name ?? ''];
  if (!session || !key) return null;
  const rel = relativeTo(input.tool_input?.[key]);
  if (!rel || !/^\.analucia\/drafts\//i.test(rel)) return null;
  let events;
  try { events = readLog(root).events; } catch { return null; }
  if (!declaredDirector(root, session, events)) return null;
  const c = contextLevel(root, input);
  if (c.level !== 'refuse' || handoverWritten(events, session)) return null;
  return `Analucia: blocked ${input.tool_name} on ${rel}: ${refuseLine(c.pct, c.at)}`;
}
