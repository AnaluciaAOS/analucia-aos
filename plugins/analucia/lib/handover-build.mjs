// ORD-0050 part 7 item 1: `aos handover [--notes <file>]` writes .analucia/views/director-handover.md. First the state, taken
// from the tool and not from memory (the base commit and git position, the queue and the active order, each draft and
// whether it is ready, the runs waiting for the owner's click, what the owner must do next), then the director's own
// notes (what is in progress and why, never the conversation), then the files a new director session reads and nothing else.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { directorStatusLines } from './director-status.mjs';
import { planNext, proposalFor } from './dispatch.mjs';
import { listDrafts } from './drafts.mjs';
import { HANDOVER_REL } from './handover.mjs';
import { appendEvent, readLog, timestampFor } from './log.mjs';
import { nextLine } from './next.mjs';
import { RuleError, replay } from './state.mjs';

export function handoverText(root, { notes = '', now = new Date() } = {}) {
  const { events } = readLog(root);
  const orders = replay(events).orders;
  const lines = [`# Director handover — ${timestampFor(root, now)}`, '', 'Written by `aos handover`. The state below was read from the tool at that moment; the notes are the outgoing director\'s own.', '', '## State (from the tool)', ''];
  lines.push(...directorStatusLines(root).map((l) => `- ${l}`));
  const active = Object.keys(orders).filter((id) => orders[id].state === 'active');
  lines.push(`- active order: ${active.length ? active.join(', ') : 'none'}`);
  const queued = Object.keys(orders).filter((id) => orders[id].state === 'queued');
  lines.push(`- queued: ${queued.length ? queued.join(', ') : 'none'}`);
  lines.push('', '### Drafts', '');
  let drafts = [];
  try { drafts = listDrafts(root); } catch { /* the folder cannot be read: none to list */ }
  if (!drafts.length) lines.push('- none');
  for (const d of drafts) lines.push(`- ${d.id}: ${d.ok ? 'ready for the owner to place' : `NOT ready (${d.problems.length} problem(s); run aos drafts)`}`);
  lines.push('', '### Runs waiting for the owner\'s click or step', '');
  let any = false;
  try {
    const plan = planNext(root);
    if (plan.action === 'session') { const p = proposalFor(root, plan); lines.push(`- ${p.name} (${p.model}, ${p.effort}): the owner clicks the new-session card`); any = true; }
  } catch { /* nothing proposed */ }
  for (const id of Object.keys(orders).filter((x) => orders[x].waiting)) { lines.push(`- ${id}: waits for the owner's step: ${orders[id].waiting.for}`); any = true; }
  if (!any) lines.push('- none');
  lines.push('', '### What the owner must do next', '', `- ${nextLine(root, { explicit: true })}`);
  lines.push('', '## Notes of the outgoing director', '', notes.trim() || '(none written)', '');
  lines.push('## Read to start, and nothing else', '', `- ${HANDOVER_REL} (this file)`, '- .analucia/DIRECTOR.md', '- .analucia/views/resume.md');
  for (const d of drafts) lines.push(`- ${d.order ?? d.id}`);
  for (const id of active) lines.push(`- .analucia/orders/${id}.md`);
  lines.push('', 'The conversation is never moved into the new session. Open a new session for the director; do not continue the one that wrote this.', '');
  return lines.join('\n');
}

// Writes the file and records `handover.written` for the session.
export function writeHandover(root, { notesFile = null, session = null, now = new Date() } = {}) {
  let notes = '';
  if (notesFile) {
    if (!existsSync(notesFile)) throw new RuleError('E_FILE_MISSING', `the notes file ${notesFile} does not exist: write what is in progress and why, never the conversation`);
    notes = readFileSync(notesFile, 'utf8');
  }
  const path = join(root, HANDOVER_REL);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, handoverText(root, { notes, now }));
  appendEvent(root, { type: 'operation.logged', actor: 'director', subject: null, payload: { operation: 'handover.written', session, path: HANDOVER_REL } }, { now });
  return HANDOVER_REL;
}
