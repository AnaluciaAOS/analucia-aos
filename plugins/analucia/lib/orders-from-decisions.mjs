// ORD-0050 part 2 (OBS-179, OBS-182, OBS-219, OBS-222, OBS-223): orders and amendments come only from the owner's
// recorded words. Locks, all in one place so `aos drafts`, the placement and `aos amend` use the same functions:
//   1. a draft (or an amendment) is placed only when its `decision:` equals a recorded decision; an idea that is not
//      yet a decision goes to `aos backlog add`;
//   2. an amendment is written by `aos amend`, with its `## Budget` computed by the tool; a `deviation:` waits for the
//      owner's confirmation in FIRMAR;
//   3. `depends_on` carries its reason (`depends_why`);
//   4. a draft of more than six parts says why they ship together (`One deliverable: <why>`).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOCK_REL, hashLF, readLock } from './lock.mjs';
import { formalCheck } from './formal-amendment.mjs';
import { appendEvent, readLog, timestampFor } from './log.mjs';
import { formatId, nextId, parseId } from './ids.mjs';
import { RuleError, replay } from './state.mjs';
import { parseFrontMatter, validateLockText } from './validate.mjs';
import { deniedCommandProblems } from './order-linter.mjs';
import { readProject } from './cost.mjs';
import { refuseForbidden } from './denylist.mjs';

export const BACKLOG_REL = '.analucia/backlog.md';
export const AMENDMENTS_REL = '.analucia/amendments';
export const PARTS_PER_RUN = 4;
export const MAX_PARTS = 6;

const readEvents = (root) => {
  try { return readLog(root).events; } catch { return []; }
};
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// ---------- 1. decisions ----------

// The decision the director recorded for a draft by its topic (`aos decision record --draft <topic>`), whose text is
// `text` when the draft carries a `decision:` line (any text when it does not), or null.
export function draftDecision(events, topic, text) {
  const hit = [...events].reverse().find((e) => e.type === 'operation.logged' && e.payload?.operation === 'draft.decision'
    && e.payload.draft === topic && (!text || e.payload.text === text));
  return hit ? { text: hit.payload.text, source: hit.payload.source } : null;
}

// A decision.recorded of the project's people (the owner's decision, recorded by the director) whose text equals the
// `decision:` line of the draft, for that order ID. An executor's or a system's event never counts.
export function decisionMatches(events, id, text) {
  return Boolean(text) && events.some((e) => e.type === 'decision.recorded' && (e.actor === 'owner' || e.actor === 'director')
    && (e.subject === id || (Array.isArray(e.payload?.orders) && e.payload.orders.includes(id))) && e.payload?.text === text);
}

// [] when `text` (the `decision:` line of a draft or an amendment) equals a decision recorded for it, by its topic
// (a draft with no number yet) or by its ID; else one sentence that says the one thing to do.
export function decisionProblems(events, { text, topic = null, id = null, where }) {
  const how = topic ? `--draft ${topic}` : `--order ${id ?? '<ID>'}`;
  if (!String(text ?? '').trim()) return [`E_NO_DECISION ${where}: no "decision:" line. An order comes only from a decision the owner gave: record it with aos decision record ${how} --text "<his words>" and copy the same text into the "decision:" line; an idea that is not a decision yet goes to: aos backlog add "<idea>"`];
  const ok = topic ? Boolean(draftDecision(events, topic, text)) : decisionMatches(events, id, text);
  if (ok) return [];
  return [`E_NO_DECISION ${where}: its "decision:" line equals no decision recorded for it. Record the owner's words with aos decision record ${how} --text "<the same text as the line>", or correct the line; an idea that is not a decision yet goes to: aos backlog add "<idea>"`];
}

// ---------- idea → backlog ----------

export function addBacklog(root, idea, { now = new Date() } = {}) {
  const text = norm(idea);
  if (!text) throw new RuleError('E_FIELD_TYPE', 'aos backlog add needs the idea as one line of text');
  refuseForbidden(root, readProject(root) ?? {}, [text], 'backlog add'); // ORD-0067 part 4: before anything is written
  const p = join(root, BACKLOG_REL);
  mkdirSync(join(root, '.analucia'), { recursive: true });
  const head = existsSync(p) ? readFileSync(p, 'utf8') : '# Backlog\n\nIdeas that are not decisions yet. Nothing here is an order: an order comes from a decision the owner gave.\n\n';
  writeFileSync(p, `${head}${head.endsWith('\n') ? '' : '\n'}- ${timestampFor(root, now).slice(0, 10)} ${text}\n`);
  appendEvent(root, { type: 'operation.logged', actor: 'director', subject: null, payload: { operation: 'backlog.added', text } }, { now });
  return { path: BACKLOG_REL, text };
}

// ---------- 3 and 4. the text of a draft ----------

const fieldsOf = (text) => { try { return parseFrontMatter(text).fields; } catch { return new Map(); } };

// `depends_on` without `depends_why`; [] when right.
export function dependsWhyProblems(orderText, where) {
  const f = fieldsOf(orderText);
  const on = f.get('depends_on')?.value;
  if (!Array.isArray(on) || !on.length) return [];
  if (!norm(f.get('depends_why')?.value)) return [`E_MISSING_FIELD ${where}: "depends_on" names ${on.join(', ')} and there is no "depends_why:" line: write one line that says why this order cannot start before them`];
  return [];
}

// What `aos preflight` prints for the dependencies of an order or a draft: [] or one line.
export function dependsLines(orderText) {
  const f = fieldsOf(orderText);
  const on = f.get('depends_on')?.value;
  if (!Array.isArray(on) || !on.length) return [];
  return [`depends on ${on.join(', ')} because: ${norm(f.get('depends_why')?.value) || '(no reason written)'}`];
}

export const partsOf = (orderText) => [...String(orderText).matchAll(/^## Part (\d+)\b/gm)].length;

// A draft of more than six parts needs the line "One deliverable: <why these ship together>".
export function oneDeliverableProblems(orderText, where) {
  const n = partsOf(orderText);
  if (n <= MAX_PARTS || /^One deliverable:\s*\S/m.test(orderText)) return [];
  return [`E_FIELD_TYPE ${where}: the order has ${n} parts (more than ${MAX_PARTS}) and no line "One deliverable: <why these ship together>": write the line, or split it into orders`];
}

// ---------- 2. amendments ----------

const amendmentFiles = (root) => {
  const dir = join(root, '.analucia', 'drafts');
  return existsSync(dir) ? readdirSync(dir).filter((f) => /^[A-Z]{2,5}-(?:[^.]+-)?AMD-\d+\.amendment\.md$|^AMD-\d+\.amendment\.md$/.test(f)).sort() : [];
};

// The amendments that wait for the owner's confirmation (a deviation): [{ id, order, deviation, rel, text }].
export function pendingAmendments(root) {
  return amendmentFiles(root).map((f) => {
    const rel = `.analucia/drafts/${f}`;
    const text = readFileSync(join(root, rel), 'utf8');
    const fm = fieldsOf(text);
    return { id: f.replace(/\.amendment\.md$/, ''), order: fm.get('amends')?.value ?? null, deviation: fm.get('deviation')?.value ?? null, decision: fm.get('decision')?.value ?? null, rel, text };
  });
}

// The budget the tool computes for an order: runs used and left, parts left (from its latest report), runs needed.
export function budgetOf(root, orderId) {
  const events = readEvents(root);
  const order = replay(events).orders[orderId];
  if (!order) throw new RuleError('E_NO_ORDER', `${orderId} is not an order of this project (no record in the event log)`);
  const p = join(root, '.analucia', 'orders', `${orderId}.md`);
  const text = existsSync(p) ? readFileSync(p, 'utf8') : '';
  const attemptsMax = Number(fieldsOf(text).get('budget_max_attempts')?.value) || 0;
  const used = events.filter((e) => e.subject === orderId && e.type === 'run.started').length;
  const total = partsOf(text);
  let left = total;
  const rp = join(root, '.analucia', 'evidence', orderId, 'report.md');
  if (existsSync(rp)) {
    const lines = [...readFileSync(rp, 'utf8').matchAll(/^Part (\d+): (done|not done)\b/gm)];
    if (lines.length) left = new Set(lines.filter((m) => m[2] === 'not done').map((m) => m[1])).size;
  }
  const attemptsLeft = Math.max(0, attemptsMax - used);
  return { partsTotal: total, partsLeft: left, attemptsMax, attemptsUsed: used, attemptsLeft, runsNeeded: Math.ceil(left / PARTS_PER_RUN) };
}

const budgetSection = (b) => [
  '## Budget',
  '',
  `Computed by \`aos amend\`, not written by hand. Parts of the order: ${b.partsTotal}. Parts left: ${b.partsLeft}. Attempts: ${b.attemptsUsed} used of ${b.attemptsMax}, ${b.attemptsLeft} left. Runs needed (at most ${PARTS_PER_RUN} parts in one run): ${b.runsNeeded}.`,
  b.runsNeeded > b.attemptsLeft ? `**The attempts left (${b.attemptsLeft}) do not cover the runs needed (${b.runsNeeded}): the order needs more attempts, or fewer parts.**` : 'The attempts left cover the runs needed.',
  '',
].join('\n');

export function writeLockEntry(root, rel, bytes, now) {
  const p = join(root, LOCK_REL);
  const lock = readLock(root) ?? {};
  const next = { written_by: 'director', normalization: 'LF', ...lock, files: { ...(lock.files ?? {}), [rel]: hashLF(bytes) }, date: timestampFor(root, now).slice(0, 10) };
  const text = `${JSON.stringify(next, null, 2)}\n`;
  const problems = validateLockText(text);
  if (problems.length) throw new RuleError(problems[0].code, `${LOCK_REL} would not validate: ${problems[0].message}`);
  writeFileSync(p, text);
}

// Writes the amendment to its protected path, lists it in the lock and records it. Used by `aos amend` (no deviation)
// and by FIRMAR once the owner confirmed a deviation.
export function placeAmendment(root, id, text, orderId, { now = new Date(), formal = null } = {}) {
  const rel = `${AMENDMENTS_REL}/${id}.md`;
  mkdirSync(join(root, AMENDMENTS_REL), { recursive: true });
  const bytes = Buffer.from(String(text).replace(/\r\n/g, '\n'), 'utf8');
  writeFileSync(join(root, rel), bytes);
  writeLockEntry(root, rel, bytes, now);
  appendEvent(root, { type: 'record.amended', actor: 'director', subject: orderId, payload: { amendment: id, formal: Boolean(formal?.formal), ...(formal?.formal ? { lines: formal.lines } : {}) } }, { now });
  // ORD-0083 part 2: a purely formal amendment of a delivered order leaves it `delivered`; a verified or doubtful one goes back.
  if (formal?.formal && replay(readLog(root).events).orders[orderId]?.state === 'delivered') return rel;
  // ORD-0051 part 5 item 1: an amendment on a delivered or verified order sends it back to `queued` by itself, so the
  // dispatcher proposes the next run: no empty run, no comment at FIRMAR. Two recorded transitions of the existing table.
  const state = replay(readLog(root).events).orders[orderId]?.state;
  if (state === 'delivered' || state === 'verified') {
    const reason = `${id} amends the order after delivery: back to the executor`;
    appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: orderId, payload: { from: state, to: 'active', reason } }, { now });
    appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: orderId, payload: { from: 'active', to: 'queued', reason } }, { now });
  }
  return rel;
}

// aos amend <ID> --text <file> --decision "<the owner's words>" [--deviation "<what differs>"] [--title "<t>"].
// The text file holds the change; its list lines ("- ...") become the request list. Returns { id, rel, pending, budget }.
export function amend(root, orderId, { textFile, decision, deviation = null, title = null, now = new Date() } = {}) {
  if (!textFile || !existsSync(textFile)) throw new RuleError('E_FILE_MISSING', 'aos amend needs --text <file>: the change, written once, in a file');
  const bad = decisionProblems(readEvents(root), { text: decision, id: orderId, where: 'aos amend --decision' });
  if (bad.length) throw new RuleError('E_NO_DECISION', bad[0].replace(/^E_NO_DECISION /, ''));
  const budget = budgetOf(root, orderId);
  const body = readFileSync(textFile, 'utf8').replace(/\r\n/g, '\n').trim();
  // ORD-0051 part 1 item 6c: the amendment may not require a command the permission profile denies.
  const denied = deniedCommandProblems([body], null, `amendment of ${orderId}`, { root });
  if (denied.length) throw new RuleError('E_DENIED_COMMAND', denied[0].replace(/^E_DENIED_COMMAND /, ''));
  const code = parseId(orderId)?.code ?? null;
  const taken = [...new Set([...amendmentFiles(root).map((f) => f.replace(/\.amendment\.md$/, ''))])].map((x) => parseId(x)?.number ?? 0);
  const free = parseId(nextId(root, 'amendment')).number;
  const id = formatId('amendment', Math.max(free, ...taken.map((n) => n + 1)), { code });
  const requests = body.split('\n').filter((l) => /^\s*[-*]\s+\S/.test(l)).map((l) => l.trim());
  const heading = title ?? (/^#\s+(.+)$/m.exec(body)?.[1] ?? `${orderId} amended`);
  const text = [
    '---', `id: ${id}`, `title: ${norm(heading)}`, `amends: ${orderId}`, `created: ${timestampFor(root, now).slice(0, 10)}`, 'author_role: director',
    `decision: ${norm(decision)}`, ...(deviation ? [`deviation: ${norm(deviation)}`] : []), '---', '',
    `# ${id} — ${norm(heading)}`, '', body.replace(/^#\s+.+\n+/, ''), '',
    budgetSection(budget),
    '## Request list', '', ...(requests.length ? requests : ['- (the text file has no list line)']), '',
  ].join('\n');
  if (deviation) {
    mkdirSync(join(root, '.analucia', 'drafts'), { recursive: true });
    const rel = `.analucia/drafts/${id}.amendment.md`;
    writeFileSync(join(root, rel), text);
    return { id, rel, pending: true, budget };
  }
  const formal = formalCheck(root, orderId, body);
  return { id, rel: placeAmendment(root, id, text, orderId, { now, formal }), pending: false, budget, formal: formal.formal };
}

// FIRMAR, after the owner's typed confirmation: places the pending amendment. Removes the waiting copy.
export function confirmAmendment(root, pending, { now = new Date() } = {}) {
  const rel = placeAmendment(root, pending.id, pending.text, pending.order, { now });
  rmSync(join(root, pending.rel), { force: true });
  return rel;
}
