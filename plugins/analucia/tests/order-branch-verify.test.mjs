// ORD-0064: a delivered order waits on its own branch, and verify checks that branch, whatever the folder had checked
// out. Every test runs on a scratch repository in a temporary directory.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { replay } from '../lib/state.mjs';
import { resolveOrderCommit } from '../lib/verify-refs.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env };
delete env.CLAUDE_PROJECT_DIR;
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { cwd: root, encoding: 'utf8', env });
const git = (root, ...args) => {
  const r = spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

const ID = 'ORD-0001';
const BRANCH = 'ord-0001-work';
const REPORT = `.analucia/evidence/${ID}/report.md`;
const SWITCHED = /ord-0001-work.*ORD-0001/;
const here = (root) => git(root, 'rev-parse', '--abbrev-ref', 'HEAD');
const state = (root) => replay(readLog(root).events).orders[ID].state;
const logText = (root) => readFileSync(logPath(root), 'utf8');
const finish = (root, outcome = 'done') => aos(root, ['run', 'finish', ID, '--outcome', outcome, '--evidence', REPORT]);
const verifyEvidence = (root) => readFileSync(join(root, '.analucia', 'evidence', ID, 'verify-01.txt'), 'utf8');

// A scratch repository: `main` holds the admitted order with its run open (the log committed there is older than the
// one of the order's branch); the order's branch adds the work (work.txt, with the trailer), the report and the log.
function project({ branch = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-branch-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(root, '.gitignore'), '.analucia/views/\n.analucia/events.jsonl.lock*\n');
  writeFileSync(join(root, '.gitattributes'), '.analucia/** text eol=lf\n');
  writeFileSync(join(a, 'project.json'), '{"wip_limit":3}\n');
  writeFileSync(logPath(root), '');
  writeFileSync(join(a, 'orders', `${ID}.md`), ['---', `id: ${ID}`, 'title: Branch fixture', 'kind: build', 'created: 2026-11-08',
    'budget_max_minutes: 60', 'budget_max_attempts: 3', 'risk: low', 'cost_effect: [build]', '---', '', `# ${ID}`, '', '## Acceptance criteria', '', '- [ ] It works.', ''].join('\n'));
  const checks = [{ name: 'the work is in the tree', run: 'test -f work.txt && git cat-file -e {order_commit}:work.txt', expect_exit: 0 }];
  writeFileSync(join(a, 'verify', `${ID}.json`), `${JSON.stringify({ order: ID, checks }, null, 2)}\n`);
  const files = {};
  for (const rel of [`.analucia/orders/${ID}.md`, `.analucia/verify/${ID}.json`]) files[rel] = hashLF(readFileSync(join(root, rel)));
  writeFileSync(join(a, 'director.lock'), `${JSON.stringify({ written_by: 'director', files }, null, 2)}\n`);
  appendEvent(root, { type: 'record.created', actor: 'director', subject: ID, payload: { pins: { plugin: '0.3.0', specs: {} } } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'ready', to: 'queued' } });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.invalid');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  const started = aos(root, ['run', 'start', ID]);
  assert.equal(started.status, 0, started.stdout + started.stderr);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'run started');
  if (branch) git(root, 'switch', '-q', '-c', BRANCH);
  writeFileSync(join(root, 'work.txt'), 'work\n');
  mkdirSync(join(a, 'evidence', ID), { recursive: true });
  writeFileSync(join(root, REPORT), '# report\n\n## Evidencia\n\nnone\n\nWork: complete\nOUTCOME: done\n');
  appendEvent(root, { type: 'operation.logged', actor: 'executor', subject: ID, payload: { operation: 'work' } });
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', `work\n\nAnalucia-Order: ${ID}`);
  return root;
}
const done = (root) => rmSync(root, { recursive: true, force: true });

// Delivered on the order's branch, with the log committed there.
function delivered() {
  const root = project();
  const r = finish(root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'delivered');
  return root;
}

test('part 1: run finish from main switches to the order\'s branch, says so in one line and delivers there', () => {
  const root = project();
  git(root, 'switch', '-q', 'main');
  const r = finish(root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(here(root), BRANCH);
  assert.equal(r.stdout.split('\n').filter((l) => SWITCHED.test(l) && l.includes('main')).length, 1, r.stdout);
  assert.equal(state(root), 'delivered');
  assert.ok(logText(root).includes('"operation":"work"'), 'the log of the branch is the one that goes on');
  done(root);
});

test('part 1: events written while main was checked out come along; the longer log is kept', () => {
  const root = project();
  const onBranch = logText(root);
  git(root, 'switch', '-q', 'main');
  writeFileSync(logPath(root), onBranch);
  appendEvent(root, { type: 'operation.logged', actor: 'executor', subject: ID, payload: { operation: 'later' } });
  const longer = logText(root);
  const r = finish(root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(logText(root).startsWith(longer), 'no event was lost');
  done(root);
});

test('part 1: loose changes refuse with E_RUN_BRANCH, naming both branches and the step, and record nothing', () => {
  const root = project();
  git(root, 'switch', '-q', 'main');
  writeFileSync(join(root, 'loose.txt'), 'mine\n');
  const before = logText(root);
  const r = finish(root);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E_RUN_BRANCH the branch expected is ord-0001-work .* checked out is main: 1 loose change\(s\): loose\.txt\. Step: /);
  assert.equal(here(root), 'main');
  assert.equal(logText(root), before);
  assert.equal(readFileSync(join(root, 'loose.txt'), 'utf8'), 'mine\n');
  done(root);
});

test('part 1: a branch that lacks the order\'s last commit refuses with E_RUN_BRANCH', () => {
  const root = project();
  git(root, 'switch', '-q', 'main');
  writeFileSync(join(root, 'stray.txt'), 'stray\n');
  git(root, 'add', 'stray.txt');
  git(root, 'commit', '-q', '-m', `stray\n\nAnalucia-Order: ${ID}`);
  const r = finish(root);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E_RUN_BRANCH .*lacks the commit [0-9a-f]{7} of the order/);
  assert.equal(here(root), 'main');
  done(root);
});

test('part 1: parts_cap does not switch', () => {
  const root = project();
  git(root, 'switch', '-q', 'main');
  mkdirSync(join(root, '.analucia', 'evidence', ID), { recursive: true });
  writeFileSync(join(root, REPORT), '# report\n\nWork: not complete\nOUTCOME: parts_cap\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'report on main');
  const r = finish(root, 'parts_cap');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(here(root), 'main');
  assert.doesNotMatch(r.stdout, /ord-0001-work/);
  done(root);
});

test('part 2: verify from main finds the order\'s commit, checks that tree and leaves the folder on the branch', () => {
  const root = delivered();
  const tip = git(root, 'rev-parse', 'HEAD');
  const work = git(root, 'log', '-n', '1', '--format=%H', `--grep=^Analucia-Order: ${ID}$`);
  git(root, 'switch', '-q', 'main');
  assert.equal(existsSync(join(root, 'work.txt')), false, 'main does not hold the work');
  assert.equal(resolveOrderCommit(root, ID), work, 'the commit is found from main');
  // The log on main is older; the verification needs the delivered one, which the branch holds.
  const r = aos(root, ['verify', ID]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(here(root), BRANCH);
  assert.equal(r.stdout.split('\n').filter((l) => SWITCHED.test(l) && l.includes('main')).length, 1, r.stdout);
  assert.equal(state(root), 'verified');
  const evidence = verifyEvidence(root);
  assert.ok(evidence.includes(`verified: branch ${BRANCH}, commit ${tip}`), evidence);
  assert.ok(evidence.includes(`{order_commit} = ${work}`), evidence);
  done(root);
});

test('part 2: loose changes refuse with E_VERIFY_BRANCH and the step; no other tree is verified', () => {
  const root = delivered();
  git(root, 'switch', '-q', 'main');
  writeFileSync(join(root, '.gitignore'), 'changed\n');
  const r = aos(root, ['verify', ID]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E_VERIFY_BRANCH the branch expected is ord-0001-work .* checked out is main: .*Step: /);
  assert.match(r.stderr, /next \(director\): .*E_VERIFY_BRANCH\.md/);
  assert.equal(here(root), 'main');
  assert.equal(existsSync(join(root, '.analucia', 'evidence', ID, 'verify-01.txt')), false);
  done(root);
});

test('part 2: with no local branch the remote one of the same name is checked out and verified', () => {
  const root = delivered();
  const tip = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', '-q', 'main');
  git(root, 'remote', 'add', 'origin', root);
  git(root, 'fetch', '-q', 'origin');
  git(root, 'branch', '-q', '-D', BRANCH);
  const r = aos(root, ['verify', ID]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(here(root), BRANCH);
  assert.ok(verifyEvidence(root).includes(`verified: branch ${BRANCH}, commit ${tip}`));
  done(root);
});

test('part 3: finished and verified on the order\'s own branch: nothing switches, no extra line', () => {
  const root = project();
  const f = finish(root);
  assert.equal(f.status, 0, f.stdout + f.stderr);
  assert.doesNotMatch(f.stdout, /ord-0001-work/);
  assert.equal(here(root), BRANCH);
  const r = aos(root, ['verify', ID]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /ord-0001-work/);
  assert.equal(here(root), BRANCH);
  done(root);
});

test('part 3: an order done on main, with no branch of its own, is finished and verified there', () => {
  const root = project({ branch: false });
  const f = finish(root);
  assert.equal(f.status, 0, f.stdout + f.stderr);
  const r = aos(root, ['verify', ID]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(here(root), 'main');
  assert.doesNotMatch(f.stdout + r.stdout, /switched|pasé de/);
  assert.ok(verifyEvidence(root).includes('verified: branch main, commit '));
  done(root);
});
