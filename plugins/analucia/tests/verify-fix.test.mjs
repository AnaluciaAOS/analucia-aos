// ORD-0082: a defective check is caught before placement (check file-hash, the hash-pipe warning, the HEAD stand-in of
// `drafts --try`), and a check and an order that cannot move have an authorized, recorded way out (`aos verify-fix`,
// `aos order withdraw`). Every test runs on a scratch copy of a project, never on this one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runCheck } from '../lib/check-library.mjs';
import { listDrafts } from '../lib/drafts.mjs';
import { tryDraft } from '../lib/drafts-try.mjs';
import { checkLock, hashLF, readLock } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { replay } from '../lib/state.mjs';
import { correctionsOf } from '../lib/verify-fix.mjs';
import { autoDecide } from './decision-helper.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args, extra = {}) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { cwd: root, encoding: 'utf8', input: '', env: { ...env, ...extra } });
const git = (root, ...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
const WORDS = 'the owner said: correct the check, keep the control';
const done = (root) => rmSync(root, { recursive: true, force: true });

function project() {
  const root = mkdtempSync(join(tmpdir(), 'aos-vfix-'));
  const a = join(root, '.analucia');
  for (const d of ['drafts', 'orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 3, locale: 'en' })}\n`);
  writeFileSync(logPath(root), '');
  return root;
}
const orderText = (id) => ['---', `id: ${id}`, 'title: A sample order', 'kind: fix', 'created: 2026-12-19', 'budget_max_minutes: 30', 'budget_max_attempts: 2', 'risk: low', 'cost_effect: none', 'decision: the owner asked for it', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n');
const checks = (id) => ({ order: id, checks: [{ name: 'the whole suite passes', run: 'exit 1', expect_exit: 0 }, { name: 'another one', run: 'exit 0', expect_exit: 0 }] });
// An order with its files, their lock lines and its log records, left `queued`.
function queuedOrder(root, id) {
  const a = join(root, '.analucia');
  writeFileSync(join(a, 'orders', `${id}.md`), orderText(id));
  writeFileSync(join(a, 'verify', `${id}.json`), `${JSON.stringify(checks(id), null, 1)}\n`);
  const lock = existsSync(join(a, 'director.lock')) ? readLock(root) : { written_by: 'director', date: '2026-12-19', normalization: 'LF', files: {} };
  for (const rel of [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`]) lock.files[rel] = hashLF(readFileSync(join(root, rel)));
  writeFileSync(join(a, 'director.lock'), `${JSON.stringify(lock, null, 2)}\n`);
  appendEvent(root, { type: 'record.created', actor: 'director', subject: id });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'ready', to: 'queued' } });
}
const stateOf = (root, id) => replay(readLog(root).events).orders[id];
const declareExecutor = (root, session) => appendEvent(root, { type: 'role.declared', actor: 'executor', subject: null, agent: { tool: 'claude-code', session }, payload: { role: 'executor' } });

// ---------- check file-hash ----------

test('check file-hash passes with a * and with CRLF, and fails on a different file', async () => {
  const root = project();
  writeFileSync(join(root, 'f.bin'), 'the same bytes\n');
  const hash = createHash('sha256').update('the same bytes\n').digest('hex');
  writeFileSync(join(root, 'plain.sha'), `${hash}  f.bin\n`);
  writeFileSync(join(root, 'star.sha'), `${hash} *f.bin\n`);
  writeFileSync(join(root, 'crlf.sha'), `${hash} *f.bin\r\n`);
  writeFileSync(join(root, 'upper.sha'), `${hash.toUpperCase()}\r\n`);
  for (const h of ['plain.sha', 'star.sha', 'crlf.sha', 'upper.sha']) {
    const r = await runCheck(root, 'file-hash', ['f.bin', h], {});
    assert.equal(r.ok, true, `${h}: ${r.lines.join(' ')}`);
  }
  writeFileSync(join(root, 'other.bin'), 'other bytes\n');
  const bad = await runCheck(root, 'file-hash', ['other.bin', 'star.sha'], {});
  assert.equal(bad.ok, false);
  assert.match(bad.lines.join('\n'), /file-hash: other\.bin has/);
  assert.equal((await runCheck(root, 'file-hash', ['f.bin', 'missing.sha'], {})).ok, false, 'a missing hash file fails: nothing to check');
  writeFileSync(join(root, 'junk.sha'), 'not a hash *f.bin\n');
  assert.equal((await runCheck(root, 'file-hash', ['f.bin', 'junk.sha'], {})).who, 'director');
  const cli = aos(root, ['check', 'file-hash', 'f.bin', 'star.sha']);
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.equal(aos(root, ['check', 'file-hash', 'other.bin', 'star.sha']).status, 1);
  assert.equal(aos(root, ['check', 'file-hash', 'f.bin']).status, 2);
  done(root);
});

// ---------- aos drafts: the warning; drafts --try: the stand-in ----------

function draftProject(runs) {
  const root = project();
  writeFileSync(join(root, 'f.bin'), 'x\n');
  const d = join(root, '.analucia', 'drafts');
  writeFileSync(join(d, 'draft-hash.md'), orderText('{id}'));
  writeFileSync(join(d, 'draft-hash.json'), `${JSON.stringify({ order: '{id}', checks: runs.map((run, i) => ({ name: `check ${i}`, run, expect_exit: 0 })) }, null, 1)}\n`);
  writeFileSync(join(d, 'draft-hash.request.md'), '- a point of the request => the draft\n');
  autoDecide(root);
  return root;
}

test('aos drafts warns about a hash tool cut with tr, cut, sed or awk, and drafts --try counts it as a fix of the check\'s own text', () => {
  const root = draftProject(['test "$(sha256sum f.bin | cut -d" " -f1)" = abc', 'sha256sum f.bin | awk \'{print $1}\' | grep -q abc', 'sha256sum -c f.sha']);
  const d = listDrafts(root).find((x) => x.id === 'draft-hash');
  const warned = d.warnings.filter((w) => /aos check file-hash/.test(w));
  assert.equal(warned.length, 2, d.warnings.join('\n'));
  const t = tryDraft(root, 'hash');
  assert.equal(t.results.filter((x) => x.status === 'own' && /aos check file-hash/.test(x.why)).length, 2);
  assert.equal(t.ok, false);
  const cli = aos(root, ['drafts']);
  assert.match(cli.stdout, /Warning: .*aos check file-hash/);
  done(root);
});

test('drafts --try runs {order_placed} and {order_commit} with HEAD in their place and says so; a command that cannot run is a FIX; the report still cannot run yet', () => {
  const root = draftProject([
    'git diff --quiet {order_placed} {order_commit} -- f.bin',
    'git diff --quiet {order_placed} {order_commit} -- nothing-here && exit 3',
    'nosuchcommandatall {order_commit}',
    'grep -q x .analucia/evidence/{id}/report.md && git rev-parse {order_commit}',
  ]);
  git(root, 'init', '-q');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', '-A');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'base');
  const t = tryDraft(root, 'hash');
  const by = (n) => t.results.find((x) => x.name === n);
  assert.equal(by('check 0').status, 'pass');
  assert.match(by('check 0').why, /ran with HEAD as a stand-in: pass/);
  assert.equal(by('check 1').status, 'fail');
  assert.match(by('check 1').why, /ran with HEAD as a stand-in: fail/);
  assert.equal(by('check 2').status, 'own', by('check 2').why);
  assert.equal(by('check 3').status, 'cannot', 'a check that needs the order\'s report stays "cannot run yet"');
  done(root);
});

// ---------- aos order withdraw ----------

test('order withdraw retires a queued order with the owner\'s words, and changes neither its runs nor its budget', () => {
  const root = project();
  queuedOrder(root, 'ORD-0001');
  queuedOrder(root, 'ORD-0002');
  const runsBefore = stateOf(root, 'ORD-0001').runs;
  const r = aos(root, ['order', 'withdraw', 'ORD-0001', '--reason', 'superseded by ORD-0002', '--decision', WORDS]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const o = stateOf(root, 'ORD-0001');
  assert.equal(o.state, 'superseded');
  assert.equal(o.superseded_by, 'ORD-0002');
  assert.equal(o.reason, 'superseded by ORD-0002');
  assert.equal(o.runs, runsBefore);
  const ev = readLog(root).events.at(-1);
  assert.equal(ev.payload.decision, WORDS);
  // a blocked order leaves too, "completed by evidence"
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0002', payload: { from: 'queued', to: 'active' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0002', payload: { from: 'active', to: 'blocked', blocked_by: 'waits', reason: 'waits' } });
  queuedOrder(root, 'ORD-0003');
  const b = aos(root, ['order', 'withdraw', 'ORD-0002', '--reason', 'completed by evidence ORD-0003', '--decision', WORDS]);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  assert.equal(stateOf(root, 'ORD-0002').state, 'superseded');
  // a run of a withdrawn order is refused with E_REPLACED
  const start = aos(root, ['run', 'start', 'ORD-0001']);
  assert.equal(start.status, 1);
  assert.match(start.stderr, /E_REPLACED/);
  done(root);
});

test('order withdraw is refused for an executor, without the owner\'s words, without a reason, and for an active or verified order (ORD-0083: a delivered one is withdrawn, see formal-amendment.test.mjs)', () => {
  const root = project();
  for (const id of ['ORD-0001', 'ORD-0002', 'ORD-0003', 'ORD-0004', 'ORD-0009']) queuedOrder(root, id);
  const withdraw = (id, extra = [], session = {}) => aos(root, ['order', 'withdraw', id, '--reason', 'superseded by ORD-0009', ...extra], session);
  declareExecutor(root, 'the-executor');
  const asExecutor = withdraw('ORD-0001', ['--decision', WORDS], { CLAUDE_CODE_SESSION_ID: 'the-executor' });
  assert.equal(asExecutor.status, 1);
  assert.match(asExecutor.stderr, /E_EXECUTOR_LANE/);
  const noWords = withdraw('ORD-0001');
  assert.equal(noWords.status, 1);
  assert.match(noWords.stderr, /E_NO_DECISION/);
  const noReason = aos(root, ['order', 'withdraw', 'ORD-0001', '--reason', 'it is old', '--decision', WORDS]);
  assert.equal(noReason.status, 1);
  assert.match(noReason.stderr, /completed by evidence|superseded by/);
  const noRecord = aos(root, ['order', 'withdraw', 'ORD-0001', '--reason', 'superseded by ORD-0077', '--decision', WORDS]);
  assert.equal(noRecord.status, 1);
  assert.equal(stateOf(root, 'ORD-0001').state, 'queued', 'nothing changed');
  // active
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0002', payload: { from: 'queued', to: 'active' } });
  // delivered
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0003', payload: { from: 'queued', to: 'active' } });
  appendEvent(root, { type: 'run.started', actor: 'executor', subject: 'ORD-0003', payload: { run: 1 } });
  appendEvent(root, { type: 'run.finished', actor: 'executor', subject: 'ORD-0003', payload: { run: 1, outcome: 'done' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0003', payload: { from: 'active', to: 'delivered' } });
  // verified
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0004', payload: { from: 'queued', to: 'active' } });
  appendEvent(root, { type: 'run.started', actor: 'executor', subject: 'ORD-0004', payload: { run: 1 } });
  appendEvent(root, { type: 'run.finished', actor: 'executor', subject: 'ORD-0004', payload: { run: 1, outcome: 'done' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0004', payload: { from: 'active', to: 'delivered' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'system', subject: 'ORD-0004', payload: { from: 'delivered', to: 'verified' } });
  for (const [id, state] of [['ORD-0002', 'active'], ['ORD-0004', 'verified']]) {
    const r = withdraw(id, ['--decision', WORDS]);
    assert.equal(r.status, 1, `${id}: ${r.stdout}`);
    assert.match(r.stderr, new RegExp(`"${state}"`));
    assert.equal(stateOf(root, id).state, state, `${id} did not move`);
  }
  done(root);
});

// ---------- aos verify-fix ----------

test('verify-fix corrects the command of one check, keeps the old text, refreshes the lock and records the old and the new command', () => {
  const root = project();
  queuedOrder(root, 'ORD-0001');
  const before = readFileSync(join(root, '.analucia', 'verify', 'ORD-0001.json'), 'utf8');
  const r = aos(root, ['verify-fix', 'ORD-0001', '--check', 'the whole suite passes', '--run', 'exit 0', '--decision', WORDS]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const file = JSON.parse(readFileSync(join(root, '.analucia', 'verify', 'ORD-0001.json'), 'utf8'));
  assert.deepEqual(file.checks[0], { name: 'the whole suite passes', run: 'exit 0', expect_exit: 0 });
  assert.equal(file.checks[1].run, 'exit 0', 'the other check is untouched');
  assert.equal(file.checks.length, 2, 'no check was deleted');
  const hist = readdirSync(join(root, '.analucia', 'verify', 'ORD-0001.history'));
  assert.equal(hist.length, 1);
  assert.equal(readFileSync(join(root, '.analucia', 'verify', 'ORD-0001.history', hist[0]), 'utf8'), before);
  assert.deepEqual(checkLock(root), [], 'the lock line of the file was refreshed');
  const ev = readLog(root).events.at(-1);
  assert.equal(ev.payload.operation, 'verify.fixed');
  assert.equal(ev.payload.old_run, 'exit 1');
  assert.equal(ev.payload.new_run, 'exit 0');
  assert.equal(ev.payload.decision, WORDS);
  const c = correctionsOf(readLog(root).events, 'ORD-0001');
  assert.equal(c.length, 1);
  assert.equal(c[0].decision, WORDS);
  done(root);
});

test('verify-fix is refused for an executor, without the owner\'s words, and when it would change the expected exit or the name (2 refusals, 0 changes)', () => {
  const root = project();
  queuedOrder(root, 'ORD-0001');
  const path = join(root, '.analucia', 'verify', 'ORD-0001.json');
  const before = readFileSync(path, 'utf8');
  const lockBefore = readFileSync(join(root, '.analucia', 'director.lock'), 'utf8');
  const fix = (extra, session = {}) => aos(root, ['verify-fix', 'ORD-0001', '--check', 'the whole suite passes', '--run', 'exit 0', ...extra], session);
  declareExecutor(root, 'the-executor');
  const asExecutor = fix(['--decision', WORDS], { CLAUDE_CODE_SESSION_ID: 'the-executor' });
  assert.equal(asExecutor.status, 1);
  assert.match(asExecutor.stderr, /E_EXECUTOR_LANE/);
  const noWords = fix([]);
  assert.equal(noWords.status, 1);
  assert.match(noWords.stderr, /E_NO_DECISION/);
  const exit = fix(['--decision', WORDS, '--expect-exit', '1']);
  assert.equal(exit.status, 1);
  assert.match(exit.stderr, /E_VERIFY_FIX.*never changes the expected exit/);
  const rename = fix(['--decision', WORDS, '--new-name', 'the suite passes, mostly']);
  assert.equal(rename.status, 1);
  assert.match(rename.stderr, /E_VERIFY_FIX.*never renames/);
  const inexact = aos(root, ['verify-fix', 'ORD-0001', '--check', 'The whole suite passes', '--run', 'exit 0', '--decision', WORDS]);
  assert.equal(inexact.status, 1);
  assert.match(inexact.stderr, /E_VERIFY_FIX/);
  const unparsed = aos(root, ['verify-fix', 'ORD-0001', '--check', 'the whole suite passes', '--run', 'if [ -f x ; then', '--decision', WORDS]);
  assert.equal(unparsed.status, 1);
  assert.equal(readFileSync(path, 'utf8'), before, 'the verify file did not change');
  assert.equal(readFileSync(join(root, '.analucia', 'director.lock'), 'utf8'), lockBefore, 'the lock did not change');
  assert.equal(existsSync(join(root, '.analucia', 'verify', 'ORD-0001.history')), false, 'no history was written');
  assert.equal(readLog(root).events.filter((e) => e.payload?.operation === 'verify.fixed').length, 0);
  done(root);
});
