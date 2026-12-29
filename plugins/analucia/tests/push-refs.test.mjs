// ORD-0086: the push guard judges the commits of every ref git hands to the hook (not always HEAD), and finds the
// runs in the log of the repository's main folder, so a branch in a second working folder (a git worktree) is judged
// by the run that is open there. A broken chain, or no log in the main folder, refuses the push.
// The tests run the product hook (`aos check-push`, with the ref lines on standard input) in temporary repositories.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from '../lib/validate.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const URL_OK = 'https://example@github.com/example/shop.git';
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
for (const k of ['CLAUDE_PROJECT_DIR', 'CLAUDE_CODE_SESSION_ID', 'CLAUDECODE', 'AOS_OWNER_PUSH']) delete env[k];
const ZERO = '0'.repeat(40);
const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', env });
const out = (r) => `${r.stdout}${r.stderr}`;

// The hook of the product, as git runs it: from the working folder, with "<local ref> <local sha> <remote ref> <remote sha>" lines.
const hook = (cwd, lines = []) => spawnSync(process.execPath, [AOS, 'check-push', 'origin', URL_OK], { cwd, encoding: 'utf8', env, input: lines.length ? `${lines.join('\n')}\n` : '' });
const sha = (cwd, ref = 'HEAD') => git(cwd, 'rev-parse', ref).stdout.trim();
const update = (cwd, branch) => `refs/heads/${branch} ${sha(cwd, branch)} refs/heads/${branch} ${ZERO}`;

// A chained log: each line's prev is the sha256 of the previous line's raw bytes.
function logLines(events) {
  const lines = [];
  for (const e of events) lines.push(JSON.stringify({ ...e, prev: lines.length ? sha256Hex(Buffer.from(lines[lines.length - 1])) : null }));
  return `${lines.join('\n')}\n`;
}
const ev = (type, subject, ts) => ({ type, subject, ts, actor: 'system' });
const LOG_PATH = (root) => join(root, '.analucia', 'events.jsonl');
const base = ev('operation.logged', null, '2026-01-01T00:00:00.000+00:00');
const started = (id, ts = '2026-01-02T00:00:00.000+00:00') => ev('run.started', id, ts);
const finished = (id, ts = '2026-01-03T00:00:00.000+00:00') => ev('run.finished', id, ts);

// A main folder on `main` with a clean committed log, and a second working folder (git worktree) on branch `feat`.
// The runs are then written to the log of the main folder only: the second folder has the older committed copy.
function project() {
  const main = mkdtempSync(join(tmpdir(), 'aos-prefs-'));
  mkdirSync(join(main, '.analucia'), { recursive: true });
  writeFileSync(join(main, '.analucia', 'project.json'), JSON.stringify({ github_owner: 'example' }));
  writeFileSync(LOG_PATH(main), logLines([base]));
  git(main, 'init', '-q', '-b', 'main');
  git(main, 'remote', 'add', 'origin', URL_OK);
  git(main, 'config', 'credential.https://github.com.username', 'example');
  writeFileSync(join(main, 'a.txt'), 'one\n');
  git(main, 'add', '-A');
  assert.equal(git(main, 'commit', '-q', '-m', 'base').status, 0);
  git(main, 'update-ref', 'refs/remotes/origin/main', 'HEAD'); // the base is already on the remote
  const wt = join(mkdtempSync(join(tmpdir(), 'aos-prefs-wt-')), 'second');
  assert.equal(git(main, 'worktree', 'add', '-q', '-b', 'feat', wt).status, 0);
  return { main, wt };
}
const setLog = (main, events) => writeFileSync(LOG_PATH(main), logLines(events));
const commit = (cwd, file, text, trailer) => {
  writeFileSync(join(cwd, file), text);
  git(cwd, 'add', '-A');
  assert.equal(git(cwd, 'commit', '-q', '-m', `work${trailer ? `\n\nAnalucia-Order: ${trailer}` : ''}`).status, 0);
};

test('case 1: a branch from main in a second folder, 1 commit with the trailer of an order with an open run in the main folder, passes', () => {
  const { main, wt } = project();
  setLog(main, [base, started('ORD-0001')]);
  commit(wt, 'code.txt', 'x\n', 'ORD-0001');
  const r = hook(wt, [update(wt, 'feat')]);
  assert.equal(r.status, 0, out(r));
  assert.match(r.stdout, /1 commit\(s\)/);
});

test('case 2: the same with no trailer is refused', () => {
  const { main, wt } = project();
  setLog(main, [base, started('ORD-0001')]);
  commit(wt, 'code.txt', 'x\n', null);
  const r = hook(wt, [update(wt, 'feat')]);
  assert.notEqual(r.status, 0);
  assert.match(out(r), /E_NO_ORDER_TRAILER/);
});

test('case 3: the trailer of an order with 0 runs is refused', () => {
  const { main, wt } = project();
  setLog(main, [base, started('ORD-0001')]);
  commit(wt, 'code.txt', 'x\n', 'ORD-0002');
  const r = hook(wt, [update(wt, 'feat')]);
  assert.notEqual(r.status, 0);
  assert.match(out(r), /E_NO_ORDER_TRAILER/);
  assert.match(out(r), /no such order has a run\.started/);
});

test('case 4: pushing branch B while standing on A, with 1 secret in B, is refused; the clean branch A passes', () => {
  const { main, wt } = project();
  setLog(main, [base, started('ORD-0001')]);
  commit(wt, 'clean.txt', 'fine\n', 'ORD-0001'); // A = feat, clean
  git(wt, 'checkout', '-q', '-b', 'other');
  commit(wt, 'key.txt', `key = ${'AKIA'}${'IOSFODNN7EXAMPLE'}\n`, 'ORD-0001'); // B = other, 1 secret
  git(wt, 'checkout', '-q', 'feat');
  assert.equal(git(wt, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'feat');
  const bad = hook(wt, [update(wt, 'other')]);
  assert.notEqual(bad.status, 0);
  assert.match(out(bad), /E_SECRET/);
  assert.doesNotMatch(out(bad), /IOSFODNN7EXAMPLE/, 'the value is never printed');
  assert.equal(hook(wt, [update(wt, 'feat')]).status, 0, 'the clean branch you stand on is not blamed for B');
  // A deletion carries no commit; with no refs on standard input (run by hand) HEAD is checked as before.
  assert.equal(hook(wt, [`(delete) ${ZERO} refs/heads/other ${sha(wt, 'other')}`]).status, 0);
  assert.equal(hook(wt).status, 0);
});

test('case 4b: the commits are counted from the remote sha when it is known', () => {
  const { main, wt } = project();
  setLog(main, [base, started('ORD-0001')]);
  commit(wt, 'one.txt', '1\n', 'ORD-0001');
  const first = sha(wt);
  commit(wt, 'two.txt', '2\n', 'ORD-0001');
  const r = hook(wt, [`refs/heads/feat ${sha(wt)} refs/heads/feat ${first}`]);
  assert.equal(r.status, 0, out(r));
  assert.match(r.stdout, /1 commit\(s\)/);
});

test('case 5: 1 commit dated after the run finished, with no other run open, is refused (E_COMMIT_AFTER_FINISH)', () => {
  const { main, wt } = project();
  setLog(main, [base, started('ORD-0001'), finished('ORD-0001')]);
  commit(wt, 'code.txt', 'x\n', 'ORD-0001');
  const r = hook(wt, [update(wt, 'feat')]);
  assert.notEqual(r.status, 0);
  assert.match(out(r), /E_COMMIT_AFTER_FINISH/);
  // A later run of the same order, open in the main folder, makes the same commit pass: the later event wins.
  setLog(main, [base, started('ORD-0001'), finished('ORD-0001'), started('ORD-0001', '2026-01-04T00:00:00.000+00:00')]);
  assert.equal(hook(wt, [update(wt, 'feat')]).status, 0);
});

test('case 6: 1 altered line in the main folder log refuses the push; so does a missing log, and a broken log of the second folder', () => {
  const { main, wt } = project();
  setLog(main, [base, started('ORD-0001'), started('ORD-0002')]);
  commit(wt, 'code.txt', 'x\n', 'ORD-0001');
  assert.equal(hook(wt, [update(wt, 'feat')]).status, 0);
  const good = readFileSync(LOG_PATH(main), 'utf8');
  const altered = good.split('\n');
  altered[1] = altered[1].replace('ORD-0001', 'ORD-0009');
  writeFileSync(LOG_PATH(main), altered.join('\n'));
  const r = hook(wt, [update(wt, 'feat')]);
  assert.notEqual(r.status, 0);
  assert.match(out(r), /E_PUSH_LOG_BROKEN/);
  assert.match(out(r), /the main folder/);
  // No log in the main folder.
  rmSync(LOG_PATH(main));
  const gone = hook(wt, [update(wt, 'feat')]);
  assert.notEqual(gone.status, 0);
  assert.match(out(gone), /E_PUSH_LOG_MISSING/);
  // The log of the second folder is judged too.
  writeFileSync(LOG_PATH(main), good);
  writeFileSync(LOG_PATH(wt), `${readFileSync(LOG_PATH(wt), 'utf8')}not json at all\n`);
  const bad = hook(wt, [update(wt, 'feat')]);
  assert.notEqual(bad.status, 0);
  assert.match(out(bad), /E_PUSH_LOG_BROKEN/);
  assert.match(out(bad), /this folder/);
});
