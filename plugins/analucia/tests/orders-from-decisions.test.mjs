// ORD-0050 part 2 (OBS-179, OBS-182, OBS-219, OBS-222, OBS-223): orders and amendments come only from the owner's recorded
// words. A draft is refused without a recorded decision; an idea goes to the backlog; an amendment is written by
// `aos amend` with its budget computed, and a deviation waits for the owner's CONFIRM in FIRMAR; `depends_on` carries
// its reason; a draft of more than six parts says why they ship together.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { listDrafts } from '../lib/drafts.mjs';
import { checkLock, readLock } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { sign } from '../lib/sign.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8', input: '', env });

const WORDS = 'Build the sample page the way the owner described it';
const order = (id, { decision = WORDS, extra = [], body = [] } = {}) => ['---', `id: ${id}`, `title: Title of ${id}`, 'kind: fix', 'created: 2026-11-24', 'budget_max_minutes: 30', 'budget_max_attempts: 3', 'risk: low', 'cost_effect: none', ...(decision ? [`decision: ${decision}`] : []), ...extra, '---', '', ...body, '## Acceptance criteria', '', '- [ ] x', ''].join('\n');
const verifyFile = (id) => `${JSON.stringify({ order: id, checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] })}\n`;
const parts = (n) => Array.from({ length: n }, (_, i) => [`## Part ${i + 1}`, '', 'Work.', '']).flat();

function project() {
  const root = mkdtempSync(join(tmpdir(), 'aos-decisions-'));
  for (const d of ['drafts', 'orders', 'verify', 'evidence', 'amendments']) mkdirSync(join(root, '.analucia', d), { recursive: true });
  writeFileSync(join(root, '.analucia', 'project.json'), '{"wip_limit":1,"locale":"en"}\n');
  writeFileSync(logPath(root), '');
  return root;
}
const draft = (root, id, text) => {
  const d = join(root, '.analucia', 'drafts');
  writeFileSync(join(d, `${id}.md`), text);
  writeFileSync(join(d, `${id}.json`), verifyFile(id));
  writeFileSync(join(d, `${id}.request.md`), '- a point of the request => the draft\n');
};
const record = (root, id, text = WORDS) => appendEvent(root, { type: 'decision.recorded', actor: 'director', subject: null, payload: { text, source: null, orders: [id] } });
const problemsOf = (root) => listDrafts(root)[0].problems.join('\n');

test('a draft is refused without a recorded decision: no line, a line nobody recorded, and accepted once it equals the recorded words', () => {
  const root = project();
  draft(root, 'ORD-0001', order('ORD-0001', { decision: null }));
  assert.match(problemsOf(root), /E_NO_DECISION .*no "decision:" line/);
  assert.match(problemsOf(root), /aos backlog add/);
  draft(root, 'ORD-0001', order('ORD-0001'));
  assert.match(problemsOf(root), /E_NO_DECISION .*equals no decision recorded for it/);
  assert.equal(aos(root, ['drafts']).status, 1);
  record(root, 'ORD-0001', 'Something else the owner said');
  assert.match(problemsOf(root), /E_NO_DECISION/, 'other words do not count');
  record(root, 'ORD-0001');
  assert.equal(listDrafts(root)[0].ok, true, problemsOf(root));
  assert.equal(aos(root, ['drafts']).status, 0);
});

test('an idea that is not a decision goes to aos backlog add, never to an order', () => {
  const root = project();
  const r = aos(root, ['backlog', 'add', 'maybe', 'a', 'dark', 'mode']);
  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(join(root, '.analucia', 'backlog.md'), 'utf8');
  assert.match(text, /- \d{4}-\d{2}-\d{2} maybe a dark mode/);
  assert.equal(readLog(root).events.at(-1).payload.operation, 'backlog.added');
  assert.deepEqual(readdirSync(join(root, '.analucia', 'orders')), [], 'no order was made');
  assert.deepEqual(readdirSync(join(root, '.analucia', 'drafts')), [], 'no draft was made');
  assert.equal(aos(root, ['backlog', 'add']).status, 2);
});

// An order with three parts, queued, one run used: what the tool computes for its amendment.
function queued(root) {
  writeFileSync(join(root, '.analucia', 'orders', 'ORD-0001.md'), order('ORD-0001', { body: parts(3) }));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: 'ORD-0001' });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'ready', to: 'queued' } });
  assert.equal(aos(root, ['run', 'start', 'ORD-0001']).status, 0);
  mkdirSync(join(root, '.analucia', 'evidence', 'ORD-0001'), { recursive: true });
  writeFileSync(join(root, '.analucia', 'evidence', 'ORD-0001', 'report.md'), '# r\n\nPart 1: done\nPart 2: not done\nPart 3: not done\n');
}

test('aos amend writes the amendment with its budget computed, lists it in the lock and records it; it needs the owner\'s recorded words', () => {
  const root = project();
  queued(root);
  const change = join(root, 'change.md');
  writeFileSync(change, '# Part 2 asks for nothing the permissions refuse\n\nThe change.\n\n- take out the push to origin\n- list the branches for the owner\n');
  const refused = aos(root, ['amend', 'ORD-0001', '--text', change, '--decision', WORDS]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /E_NO_DECISION/);
  assert.equal(existsSync(join(root, '.analucia', 'amendments', 'AMD-0001.md')), false);
  record(root, 'ORD-0001');
  const r = aos(root, ['amend', 'ORD-0001', '--text', change, '--decision', WORDS]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /AMD-0001 placed/);
  const text = readFileSync(join(root, '.analucia', 'amendments', 'AMD-0001.md'), 'utf8');
  assert.match(text, /^amends: ORD-0001$/m);
  assert.match(text, /^## Budget$/m);
  assert.match(text, /Parts left: 2\./);
  assert.match(text, /Attempts: 1 used of 3, 2 left\./);
  assert.match(text, /Runs needed \(at most 4 parts in one run\): 1\./);
  assert.match(text, /^## Request list$/m);
  assert.match(text, /^- take out the push to origin$/m);
  assert.ok(readLock(root).files['.analucia/amendments/AMD-0001.md']);
  assert.deepEqual(checkLock(root), []);
  const amended = readLog(root).events.filter((e) => e.type === 'record.amended');
  assert.deepEqual(amended.map((e) => [e.subject, e.payload.amendment]), [['ORD-0001', 'AMD-0001']]);
  assert.equal(aos(root, ['verify-log']).status, 0);
});

test('a deviation from the owner\'s words waits in the drafts until he types CONFIRM in FIRMAR', async () => {
  const root = project();
  queued(root);
  record(root, 'ORD-0001');
  const change = join(root, 'change.md');
  writeFileSync(change, '# A different way\n\n- do it another way\n');
  const r = aos(root, ['amend', 'ORD-0001', '--text', change, '--decision', WORDS, '--deviation', 'the owner said x, this does y']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DEVIATES/);
  assert.equal(existsSync(join(root, '.analucia', 'amendments', 'AMD-0001.md')), false, 'not placed');
  assert.ok(existsSync(join(root, '.analucia', 'drafts', 'AMD-0001.amendment.md')));
  assert.match(aos(root, ['drafts']).stdout, /AMD-0001: amends ORD-0001; it deviates .* not placed until he confirms it in FIRMAR/);
  // Anything but CONFIRM leaves it waiting.
  const lines = [];
  await sign(root, { isTTY: true, push: false, out: (s) => lines.push(s), ask: async () => 'yes' });
  assert.match(lines.join('\n'), /DEVIATES from your words: the owner said x, this does y/);
  assert.equal(existsSync(join(root, '.analucia', 'amendments', 'AMD-0001.md')), false);
  // The next amendment does not take the number of the one that waits.
  const second = aos(root, ['amend', 'ORD-0001', '--text', change, '--decision', WORDS, '--deviation', 'also different']);
  assert.match(second.stdout, /AMD-0002/);
  await sign(root, { isTTY: true, push: false, out: (s) => lines.push(s), ask: async (q) => (/CONFIRM/.test(q) ? 'CONFIRM' : '') });
  for (const id of ['AMD-0001', 'AMD-0002']) {
    assert.ok(existsSync(join(root, '.analucia', 'amendments', `${id}.md`)), id);
    assert.ok(readLock(root).files[`.analucia/amendments/${id}.md`], id);
  }
  assert.equal(existsSync(join(root, '.analucia', 'drafts', 'AMD-0001.amendment.md')), false);
  assert.deepEqual(readLog(root).events.filter((e) => e.type === 'record.amended').map((e) => e.payload.amendment), ['AMD-0001', 'AMD-0002']);
  assert.deepEqual(checkLock(root), []);
});

test('depends_on needs depends_why, and the preflight prints each reason', () => {
  const root = project();
  record(root, 'ORD-0002');
  draft(root, 'ORD-0002', order('ORD-0002', { extra: ['depends_on: [ORD-0001]'] }));
  assert.match(problemsOf(root), /E_MISSING_FIELD .*depends_on.*ORD-0001.*no "depends_why:" line/);
  draft(root, 'ORD-0002', order('ORD-0002', { extra: ['depends_on: [ORD-0001]', 'depends_why: the page lives in the folder the first order builds'] }));
  assert.equal(listDrafts(root)[0].ok, true, problemsOf(root));
  const p = aos(root, ['preflight', 'ORD-0002']);
  assert.match(p.stdout, /depends on ORD-0001 because: the page lives in the folder the first order builds/);
});

test('a draft of more than six parts needs the line "One deliverable: <why>"; six parts do not', () => {
  const root = project();
  record(root, 'ORD-0003');
  draft(root, 'ORD-0003', order('ORD-0003', { body: parts(7) }));
  assert.match(problemsOf(root), /E_FIELD_TYPE .*7 parts.*One deliverable: <why these ship together>/);
  draft(root, 'ORD-0003', order('ORD-0003', { body: ['One deliverable: every part is one lock of the same family', '', ...parts(7)] }));
  assert.equal(listDrafts(root)[0].ok, true, problemsOf(root));
  draft(root, 'ORD-0003', order('ORD-0003', { body: parts(6) }));
  assert.equal(listDrafts(root)[0].ok, true, problemsOf(root));
});
