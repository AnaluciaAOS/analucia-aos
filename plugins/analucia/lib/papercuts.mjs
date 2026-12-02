// ORD-0051 part 6 item 5 (owner, 2026-11-24): `aos papercut add` appends one entry to the papercuts file: the date, the
// role of the session, the order and four fields (what was tried, what was expected, what happened, the likely fix).
// The file is written only through the command, only by appending, and never read into a prompt.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { RuleError } from './state.mjs';

export const DEFAULT_REL = '.analucia/papercuts.md';
export const FIELDS = ['tried', 'expected', 'happened', 'fix'];

// The file: the key `papercuts` of project.json; else PAPERCUTS.md in the folder of the release_denylist file; else
// .analucia/papercuts.md.
export function papercutsPath(root) {
  let p = {};
  try { p = JSON.parse(readFileSync(join(root, '.analucia', 'project.json'), 'utf8')); } catch { /* the default */ }
  if (typeof p.papercuts === 'string' && p.papercuts) return resolve(root, p.papercuts);
  if (typeof p.release_denylist === 'string' && p.release_denylist) return join(dirname(resolve(root, p.release_denylist)), 'PAPERCUTS.md');
  return join(root, DEFAULT_REL);
}

// How many entries a session added (each `aos papercut add` records one operation.logged, never its content), and all of an order.
export const papercutEvents = (events) => events.filter((e) => e.type === 'operation.logged' && e.payload?.operation === 'papercut.added');
export const papercutsAdded = (events, session) => (session ? papercutEvents(events).filter((e) => e.payload.session === session).length : 0);
export const papercutsOfOrder = (events, order) => papercutEvents(events).filter((e) => e.payload.order === order).length;

// The ready-made command printed after a refusal: what was tried and what happened are filled in; expected and fix are the session's.
export function papercutCommand(firstLine, code) {
  const m = /^aos ([^:"]+): /.exec(firstLine);
  return { head: 'aos papercut add', tail: ` --tried "${m ? `aos ${m[1].trim()}` : 'a tool call the hook refused'}" --expected "…" --happened "${code}" --fix "…"` };
}

// The role the session declared last, or "unknown".
function roleOf(root, session) {
  if (!session) return 'unknown';
  try {
    const events = readFileSync(join(root, '.analucia', 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return events.filter((e) => e.type === 'role.declared' && e.agent?.session === session).at(-1)?.payload?.role ?? 'unknown';
  } catch { return 'unknown'; }
}

export function addPapercut(root, fields, { order = null, session = process.env.CLAUDE_CODE_SESSION_ID ?? null, now = new Date() } = {}) {
  const missing = FIELDS.filter((f) => typeof fields[f] !== 'string' || !fields[f].trim());
  if (missing.length) throw new RuleError('E_MISSING_FIELD', `usage: aos papercut add --tried "…" --expected "…" --happened "…" --fix "…" [--order <ID>] (missing: ${missing.map((m) => `--${m}`).join(', ')})`);
  const file = papercutsPath(root);
  mkdirSync(dirname(file), { recursive: true });
  const one = (s) => String(s).replace(/\s+/g, ' ').trim();
  const entry = [
    `## ${now.toISOString().slice(0, 10)} — ${roleOf(root, session)} — ${order ?? 'no order'}`,
    '',
    `- Tried: ${one(fields.tried)}`,
    `- Expected: ${one(fields.expected)}`,
    `- Happened: ${one(fields.happened)}`,
    `- Likely fix: ${one(fields.fix)}`,
    '',
    '',
  ].join('\n');
  const head = existsSync(file) ? '' : '# Papercuts\n\nOne entry per small snag, appended by `aos papercut add`. Never edited by hand.\n\n';
  appendFileSync(file, head + entry);
  return { file, entry };
}
