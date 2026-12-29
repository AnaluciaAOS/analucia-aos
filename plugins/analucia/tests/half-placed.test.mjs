// ORD-0067 part 1 (OBS-279, OBS-287): a long placement says what it is doing, runs the suite once for the orders placed
// together, and a cut placement leaves nothing; one left by a killed process is withdrawn after the owner's typed word or
// by the director's command, and neither `run finish` nor FIRMAR is stuck on it. Every test runs on a scratch project.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { nextOrderId, placeDraftsWatched } from '../lib/drafts.mjs';
import { halfPlaced } from '../lib/half-placed.mjs';
import { verify as verifyOrder } from '../lib/lifecycle.mjs';
import { checkLock, hashLF, readLock } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { sign } from '../lib/sign.mjs';
import { replay } from '../lib/state.mjs';
import { autoDecide } from './decision-helper.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args, extra = {}) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { cwd: root, encoding: 'utf8', input: '', env: { ...env, ...extra } });

// The fake suite of the project: two passing tests in TAP, and one line in calls.txt per call.
const SUITE = "require('node:fs').appendFileSync('calls.txt', 'x\\n'); console.log('TAP version 13\\nok 1 - first\\nok 2 - second\\n# tests 2\\n# pass 2\\n# fail 0\\n# cancelled 0\\n# skipped 0');\n";

function project({ tests = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-half-'));
  const a = join(root, '.analucia');
  for (const d of ['drafts', 'orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(root, 'suite.cjs'), SUITE);
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 3, locale: 'en', ...(tests ? { tests: { command: 'node suite.cjs', report: 'tap' } } : {}) })}\n`);
  writeFileSync(logPath(root), '');
  return root;
}
const orderText = (id) => ['---', `id: ${id}`, 'title: A sample order', 'kind: fix', 'created: 2026-11-22', 'budget_max_minutes: 30', 'budget_max_attempts: 2', 'risk: low', 'cost_effect: none', 'decision: the owner asked for it', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n');
const verifyText = (id) => `${JSON.stringify({ order: id, checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] })}\n`;
function draft(root, topic) {
  const d = join(root, '.analucia', 'drafts');
  writeFileSync(join(d, `draft-${topic}.md`), orderText('{id}'));
  writeFileSync(join(d, `draft-${topic}.json`), verifyText('{id}'));
  writeFileSync(join(d, `draft-${topic}.request.md`), '- a point of the request => the draft\n');
  autoDecide(root);
}
// An order file, its verify file and their lock lines, with no event: what a killed placement leaves.
function halfOrder(root, id) {
  const a = join(root, '.analucia');
  writeFileSync(join(a, 'orders', `${id}.md`), orderText(id));
  writeFileSync(join(a, 'verify', `${id}.json`), verifyText(id));
  const lock = existsSync(join(a, 'director.lock')) ? readLock(root) : { written_by: 'director', date: '2026-11-22', normalization: 'LF', files: {} };
  for (const rel of [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`]) lock.files[rel] = hashLF(readFileSync(join(root, rel)));
  writeFileSync(join(a, 'director.lock'), `${JSON.stringify(lock, null, 2)}\n`);
}
function recordedOrder(root, id) {
  halfOrder(root, id);
  appendEvent(root, { type: 'record.created', actor: 'director', subject: id });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'ready', to: 'queued' } });
}
const owner = (answers) => {
  const lines = [];
  return { isTTY: true, push: false, lines, out: (s) => lines.push(s), ask: async (q) => { lines.push(`ASK ${q}`); return answers.shift() ?? ''; } };
};
const has = (root, rel) => existsSync(join(root, '.analucia', rel));
const lockPaths = (root) => Object.keys(readLock(root)?.files ?? {}).sort();
const logText = (root) => readFileSync(logPath(root), 'utf8');
const calls = (root) => (existsSync(join(root, 'calls.txt')) ? readFileSync(join(root, 'calls.txt'), 'utf8').split('\n').filter(Boolean).length : 0);
const done = (root) => rmSync(root, { recursive: true, force: true });

test('before the typed word FIRMAR says that placing runs the suite, how long the last call took, and not to close', async () => {
  const root = project();
  draft(root, 'one');
  const o = owner(['']);
  await sign(root, o);
  const at = o.lines.findIndex((l) => /runs the whole test suite/.test(l));
  const asked = o.lines.findIndex((l) => /^ASK .*PLACE/.test(l));
  assert.ok(at >= 0 && at < asked, o.lines.join('\n'));
  assert.match(o.lines[at], /is not known.*Do not close this window/);
  mkdirSync(join(root, '.analucia', 'evidence', 'ORD-0009'), { recursive: true });
  writeFileSync(join(root, '.analucia', 'evidence', 'ORD-0009', 'suite-last.json'), JSON.stringify({ recorded: '2026-11-22T10:00:00Z', ms: 15 * 60000 }));
  const again = owner(['']);
  await sign(root, again);
  assert.ok(again.lines.some((l) => /last recorded suite call took about 15 min\. Do not close/.test(l)), again.lines.join('\n'));
  assert.equal(calls(root), 0, 'nothing ran without the word');
  done(root);
});

test('two orders placed in one PLACE: one suite call, the same baseline in each, a line per order and per baseline', async () => {
  const root = project();
  draft(root, 'one');
  draft(root, 'two');
  const o = owner(['PLACE']);
  const r = await sign(root, o);
  assert.deepEqual(r.placed, ['ORD-0001', 'ORD-0002'], o.lines.join('\n'));
  assert.equal(calls(root), 1);
  const baseline = (id) => JSON.parse(readFileSync(join(root, '.analucia', 'evidence', id, 'tests-baseline.json'), 'utf8')).tests;
  assert.deepEqual(baseline('ORD-0001'), { first: 'pass', second: 'pass' });
  assert.deepEqual(baseline('ORD-0002'), baseline('ORD-0001'));
  const steps = o.lines.filter((l) => /Placing order|Test baseline/.test(l)).map((l) => l.trim());
  assert.deepEqual(steps, [
    'Placing order 1 of 2: ORD-0001', 'Test baseline of ORD-0001: started.', 'Test baseline of ORD-0001: ended.',
    'Placing order 2 of 2: ORD-0002', 'Test baseline of ORD-0002: started.', 'Test baseline of ORD-0002: ended.',
  ]);
  done(root);
});

test('a placement that throws leaves no file and no lock line, and the draft stays', async () => {
  const root = project();
  draft(root, 'one');
  // The evidence folder of the order cannot be made: the admission throws after the files and the lock were written.
  writeFileSync(join(root, '.analucia', 'evidence', 'ORD-0001'), 'in the way\n');
  const before = readdirSync(join(root, '.analucia', 'drafts')).sort();
  const r = await placeDraftsWatched(root);
  assert.deepEqual(r.placed, []);
  assert.equal(r.refused.length, 1);
  assert.equal(has(root, 'orders/ORD-0001.md') || has(root, 'verify/ORD-0001.json') || has(root, 'director.lock'), false);
  assert.deepEqual(readdirSync(join(root, '.analucia', 'drafts')).sort(), before);
  assert.deepEqual(halfPlaced(root), []);
  done(root);
});

test('an interrupted placement undoes the order not yet recorded, files, lock lines and baseline; the recorded one stays', async () => {
  const root = project();
  draft(root, 'one');
  draft(root, 'two');
  // SIGBREAK is emitted in this process only: the listener the placement installs hears it as it hears Ctrl+C.
  const r = await placeDraftsWatched(root, { onStep: (s) => { if (s.kind === 'order' && s.i === 2) process.emit('SIGBREAK'); } });
  assert.equal(r.interrupted, true);
  assert.deepEqual(r.placed, ['ORD-0001']);
  assert.equal(has(root, 'orders/ORD-0002.md') || has(root, 'verify/ORD-0002.json') || has(root, 'evidence/ORD-0002/tests-baseline.json'), false);
  assert.deepEqual(lockPaths(root), ['.analucia/orders/ORD-0001.md', '.analucia/verify/ORD-0001.json']);
  assert.deepEqual(checkLock(root), []);
  assert.ok(has(root, 'drafts/draft-two.md'));
  assert.equal(readLog(root).events.some((e) => e.subject === 'ORD-0002'), false);
  done(root);
});

test('a half-placed order is left alone without the word and taken back after CONFIRM, nothing deleted', async () => {
  const root = project({ tests: false });
  halfOrder(root, 'ORD-0001');
  mkdirSync(join(root, '.analucia', 'evidence', 'ORD-0001'), { recursive: true });
  writeFileSync(join(root, '.analucia', 'evidence', 'ORD-0001', 'preflight-01.txt'), 'evidence\n');
  assert.deepEqual(halfPlaced(root), ['ORD-0001']);
  const lock = readFileSync(join(root, '.analucia', 'director.lock'), 'utf8');
  const log = logText(root);
  const no = owner(['yes']);
  await sign(root, no);
  assert.ok(no.lines.some((l) => /ORD-0001: its placement was cut/.test(l)), no.lines.join('\n'));
  assert.equal(readFileSync(join(root, '.analucia', 'director.lock'), 'utf8'), lock);
  assert.equal(logText(root), log);
  assert.ok(has(root, 'orders/ORD-0001.md'));
  await sign(root, owner(['CONFIRM']));
  assert.equal(has(root, 'orders/ORD-0001.md') || has(root, 'verify/ORD-0001.json'), false);
  assert.ok(has(root, 'views/half-placed/ORD-0001/orders/ORD-0001.md'));
  assert.ok(has(root, 'views/half-placed/ORD-0001/verify/ORD-0001.json'));
  assert.ok(has(root, 'evidence/ORD-0001/preflight-01.txt'), 'its evidence stays');
  assert.deepEqual(lockPaths(root), []);
  const said = readLog(root).events.filter((e) => e.type === 'operation.logged' && e.payload?.operation === 'placement.withdrawn');
  assert.deepEqual(said.map((e) => e.subject), ['ORD-0001']);
  assert.equal(nextOrderId(root), 'ORD-0002', 'its number is not given again');
  done(root);
});

test('the director withdraws one, its files present or already missing; a record or an executor session is refused', () => {
  const root = project({ tests: false });
  recordedOrder(root, 'ORD-0001');
  halfOrder(root, 'ORD-0002');
  halfOrder(root, 'ORD-0003');
  rmSync(join(root, '.analucia', 'orders', 'ORD-0003.md'));
  rmSync(join(root, '.analucia', 'verify', 'ORD-0003.json'));
  // The lock refusal for a missing file names the order and the way to withdraw it.
  assert.throws(() => verifyOrder(root, 'ORD-0001'), (x) => x.code === 'E_DIRECTOR_FILE_CHANGED' && /ORD-0003 is half placed.*placement withdraw ORD-0003/.test(x.message));
  const session = { CLAUDE_CODE_SESSION_ID: 'the-executor' };
  appendEvent(root, { type: 'role.declared', actor: 'executor', subject: null, agent: { tool: 'claude-code', session: 'the-executor' }, payload: { role: 'executor' } });
  const refused = aos(root, ['placement', 'withdraw', 'ORD-0002', '--reason', 'cut'], session);
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /E_EXECUTOR_LANE/);
  assert.ok(has(root, 'orders/ORD-0002.md'));
  const recorded = aos(root, ['placement', 'withdraw', 'ORD-0001', '--reason', 'cut']);
  assert.equal(recorded.status, 1);
  assert.match(recorded.stderr, /E_RECORD_EXISTS/);
  assert.ok(has(root, 'orders/ORD-0001.md'));
  for (const id of ['ORD-0002', 'ORD-0003']) {
    const r = aos(root, ['placement', 'withdraw', id, '--reason', 'the window was closed']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
  assert.deepEqual(halfPlaced(root), []);
  assert.deepEqual(checkLock(root), []);
  assert.ok(has(root, 'views/half-placed/ORD-0002/orders/ORD-0002.md'));
  assert.equal(nextOrderId(root), 'ORD-0004');
  done(root);
});

test('an order with a record in the log is never offered by FIRMAR', async () => {
  const root = project({ tests: false });
  recordedOrder(root, 'ORD-0001');
  const o = owner(['CONFIRM']);
  await sign(root, o);
  assert.equal(o.lines.some((l) => /placement was cut|CONFIRM/.test(l)), false, o.lines.join('\n'));
  assert.ok(has(root, 'orders/ORD-0001.md'));
  done(root);
});

// ---------- the branch switch and run finish ----------

const ID = 'ORD-0001';
const BRANCH = 'ord-0001-work';
const REPORT = `.analucia/evidence/${ID}/report.md`;
const git = (root, ...args) => {
  const r = spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const finish = (root) => aos(root, ['run', 'finish', ID, '--outcome', 'done', '--evidence', REPORT]);

// `main` holds the order with its run open; the order's branch adds the work, the report and (with `lockDiffers`) one
// more locked file, so the two branches carry different locks.
function running({ lockDiffers = false } = {}) {
  const root = project({ tests: false });
  writeFileSync(join(root, '.gitignore'), '.analucia/views/\n.analucia/events.jsonl.lock*\n');
  writeFileSync(join(root, '.gitattributes'), '* text eol=lf\n');
  recordedOrder(root, ID);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.invalid');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  const started = aos(root, ['run', 'start', ID]);
  assert.equal(started.status, 0, started.stdout + started.stderr);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'run started');
  git(root, 'switch', '-q', '-c', BRANCH);
  mkdirSync(join(root, '.analucia', 'evidence', ID), { recursive: true });
  writeFileSync(join(root, 'work.txt'), 'work\n');
  writeFileSync(join(root, REPORT), '# report\n\n## Evidencia\n\nnone\n\nWork: complete\nOUTCOME: done\n');
  if (lockDiffers) {
    writeFileSync(join(root, '.analucia', 'extra.md'), 'extra\n');
    const lock = readLock(root);
    lock.files['.analucia/extra.md'] = hashLF(readFileSync(join(root, '.analucia', 'extra.md')));
    writeFileSync(join(root, '.analucia', 'director.lock'), `${JSON.stringify(lock, null, 2)}\n`);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', `work\n\nAnalucia-Order: ${ID}`);
  return root;
}

for (const lockDiffers of [false, true]) {
  test(`run finish from another branch passes with half-placed files${lockDiffers ? ' and different locks' : ''}, leaving them; any other loose file is still refused`, () => {
    const root = running({ lockDiffers });
    git(root, 'switch', '-q', 'main');
    halfOrder(root, 'ORD-0002');
    writeFileSync(join(root, 'loose.txt'), 'loose\n');
    const refused = finish(root);
    assert.equal(refused.status, 1, refused.stdout);
    assert.match(refused.stderr, /E_RUN_BRANCH .*1 loose change\(s\): loose\.txt/);
    rmSync(join(root, 'loose.txt'));
    const r = finish(root);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), BRANCH);
    assert.equal(replay(readLog(root).events).orders[ID].state, 'delivered');
    assert.ok(has(root, 'orders/ORD-0002.md') && has(root, 'verify/ORD-0002.json'), 'left where they are');
    assert.ok(readLock(root).files['.analucia/orders/ORD-0002.md'], 'its lock lines too');
    assert.equal(Boolean(readLock(root).files['.analucia/extra.md']), lockDiffers, 'on the lock of the order\'s branch');
    assert.deepEqual(checkLock(root), []);
    done(root);
  });
}

test('run finish on the order\'s own branch still refuses a loose file next to half-placed ones', () => {
  const root = running();
  halfOrder(root, 'ORD-0002');
  writeFileSync(join(root, 'loose.txt'), 'loose\n');
  const refused = finish(root);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /E_RUN_UNCOMMITTED 1 file\(s\) are left uncommitted: loose\.txt/);
  rmSync(join(root, 'loose.txt'));
  assert.equal(finish(root).status, 0);
  done(root);
});
