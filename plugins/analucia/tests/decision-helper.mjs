// ORD-0050 part 2: a draft is placed only when its `decision:` line equals a decision recorded for it (by its topic or
// its ID). A test that places drafts writes the line in its orders and calls `autoDecide(root)` after writing them: the
// owner's words are recorded the way the director records them (aos decision record), once per draft.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { appendEvent, readLog } from '../lib/log.mjs';

export const DECISION = 'the owner asked for it';

const lineOf = (text) => /^decision:[ \t]*(.+?)[ \t]*$/m.exec(text.replace(/\r\n/g, '\n'))?.[1] ?? null;

// For a fixture that never asserts on the log: the same words recorded once for the IDs a fixture may give a draft.
const CODES = ['ORD', 'DEMO', 'ACME', 'TST'];
export const fixtureIds = CODES.flatMap((c) => Array.from({ length: 9 }, (_, i) => `${c}-${String(i + 1).padStart(4, '0')}`));
export const recordDecision = (root, text = DECISION) => appendEvent(root, { type: 'decision.recorded', actor: 'director', subject: null, payload: { text, source: null, orders: fixtureIds } });

// Records, for every draft in .analucia/drafts that carries a `decision:` line and has none recorded, the decision.
export function autoDecide(root, now) {
  const dir = join(root, '.analucia', 'drafts');
  if (!existsSync(dir)) return 0;
  const events = readLog(root).events;
  let n = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.md') && !x.endsWith('.request.md') && !x.endsWith('.rollback.md'))) {
    const id = f.replace(/\.md$/, '');
    const text = lineOf(readFileSync(join(dir, f), 'utf8'));
    if (!text) continue;
    const topic = id.startsWith('draft-') ? id.slice('draft-'.length) : null;
    const done = topic
      ? events.some((e) => e.type === 'operation.logged' && e.payload?.operation === 'draft.decision' && e.payload.draft === topic && e.payload.text === text)
      : events.some((e) => e.type === 'decision.recorded' && e.payload?.orders?.includes(id) && e.payload.text === text);
    if (done) continue;
    appendEvent(root, topic
      ? { type: 'operation.logged', actor: 'director', subject: null, payload: { operation: 'draft.decision', draft: topic, text, source: null } }
      : { type: 'decision.recorded', actor: 'director', subject: null, payload: { text, source: null, orders: [id] } }, now ? { now } : {});
    n++;
  }
  return n;
}
