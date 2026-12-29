// ORD-0077 (OBS-379): the suite is not run again when the code, the command and the baseline are the same. The tests run the
// real `aos check suite` and the library functions of the product, in a real git repository; a counter file written by the
// project's own test command (inside .analucia/, which the identity ignores) says how many times the runner was called.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { oneSuite, reusableForCode, testsBaseline } from '../lib/not-worse.mjs';
import { codeIdentity, suiteIdentity } from '../lib/suite-identity.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const ID = 'ORD-0001';
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { cwd: root, encoding: 'utf8' });
const git = (root, ...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
const suite = (ok) => `const fs = require('node:fs');
fs.appendFileSync('.analucia/runs.txt', 'run\\n');
console.log('TAP version 13\\n${ok ? 'ok' : 'not ok'} 1 - the test\\n# tests 1\\n# pass ${ok ? 1 : 0}\\n# fail ${ok ? 0 : 1}\\n# cancelled 0\\n# skipped 0');
process.exit(${ok ? 0 : 1});
`;
const runs = (root) => (existsSync(join(root, '.analucia', 'runs.txt')) ? readFileSync(join(root, '.analucia', 'runs.txt'), 'utf8').split('\n').filter(Boolean).length : 0);
const config = (command) => `${JSON.stringify({ wip_limit: 1, locale: 'en', tests: { command, report: 'tap' } })}\n`;

function project({ ok = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-reuse-'));
  mkdirSync(join(root, '.analucia', 'evidence', ID), { recursive: true });
  writeFileSync(join(root, '.analucia', 'project.json'), config('node suite.cjs'));
  writeFileSync(join(root, 'suite.cjs'), suite(ok));
  writeFileSync(join(root, 'code.txt'), 'one\n');
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'core.autocrlf', 'false');
  git(root, 'add', 'suite.cjs', 'code.txt');
  assert.equal(git(root, 'commit', '-q', '-m', 'code').status, 0);
  return root;
}
const commitAll = (root) => { git(root, 'add', '-A', '--', '.', ':(exclude).analucia'); assert.equal(git(root, 'commit', '-q', '-m', 'change').status, 0); };

test('suiteIdentity: the same code gives the same identity, and it is null with an uncommitted change or an untracked file', () => {
  const root = project();
  const a = suiteIdentity(root, ID);
  assert.ok(a);
  assert.equal(suiteIdentity(root, ID), a);
  writeFileSync(join(root, 'code.txt'), 'two\n');
  assert.equal(suiteIdentity(root, ID), null, 'a tracked file with an uncommitted change');
  commitAll(root);
  assert.ok(suiteIdentity(root, ID));
  assert.notEqual(suiteIdentity(root, ID), a, 'one changed byte changes the identity');
  writeFileSync(join(root, 'new.txt'), 'x');
  assert.equal(suiteIdentity(root, ID), null, 'an untracked file that is not ignored');
  writeFileSync(join(root, '.gitignore'), 'new.txt\n');
  git(root, 'add', '.gitignore');
  git(root, 'commit', '-q', '-m', 'ignore');
  assert.ok(suiteIdentity(root, ID), 'an ignored file does not count');
});

test('same identity: the runner is not called the second time, the result passes and says where it came from', () => {
  const root = project();
  const first = aos(root, ['check', 'suite', ID]);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(runs(root), 1);
  const t0 = Date.now();
  const second = aos(root, ['check', 'suite', ID]);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.match(second.stdout, /suite: reused from \S+ \(same code, command and baseline\), not run again/);
  assert.equal(runs(root), 1, 'the runner was not called again');
  assert.ok(Date.now() - t0 < 20000);
  const fresh = aos(root, ['check', 'suite', ID, '--fresh']);
  assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr);
  assert.equal(runs(root), 2, '--fresh runs');
});

test('a changed byte, a changed command, a changed baseline or an uncommitted change each run the suite', () => {
  const root = project();
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0);
  assert.equal(runs(root), 1);
  writeFileSync(join(root, 'code.txt'), 'one!\n'); // uncommitted
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0);
  assert.equal(runs(root), 2, 'an uncommitted change runs');
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0);
  assert.equal(runs(root), 3, 'and an uncommitted tree is never reused');
  commitAll(root); // one changed byte, committed
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0);
  assert.equal(runs(root), 4, 'a changed byte runs');
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0);
  assert.equal(runs(root), 4, 'then it is reused');
  writeFileSync(join(root, '.analucia', 'project.json'), config('node suite.cjs && echo changed'));
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0);
  assert.equal(runs(root), 5, 'a changed command runs');
  writeFileSync(join(root, '.analucia', 'evidence', ID, 'tests-baseline.json'), JSON.stringify({ order: ID, tests: { 'the test': 'pass' } }));
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0);
  assert.equal(runs(root), 6, 'a changed baseline runs');
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0);
  assert.equal(runs(root), 6, 'and the same baseline is reused, with the same comparison');
  appendFileSync(join(root, '.analucia', 'evidence', ID, 'tests-baseline.json'), '\n');
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0);
  assert.equal(runs(root), 7);
});

test('a failing record is never reused', () => {
  const root = project({ ok: false });
  assert.notEqual(aos(root, ['check', 'suite', ID]).status, 0);
  assert.equal(runs(root), 1);
  const again = aos(root, ['check', 'suite', ID]);
  assert.notEqual(again.status, 0);
  assert.doesNotMatch(again.stdout, /reused from/);
  assert.equal(runs(root), 2, 'the runner is called again');
});

test('the baseline of a placement reuses the newest passing call of the same code and command, and runs otherwise', () => {
  const root = project();
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0); // ORD-0001 records its call with the code identity
  assert.equal(runs(root), 1);
  const code = codeIdentity(root);
  assert.ok(reusableForCode(root, code));
  const place = (id) => {
    mkdirSync(join(root, '.analucia', 'evidence', id), { recursive: true });
    return testsBaseline(root, id, { run: oneSuite(root) });
  };
  const b = place('ORD-0002');
  assert.equal(b.ran, 1);
  assert.equal(runs(root), 1, 'the baseline reused the recorded call: the runner was not called');
  assert.equal(JSON.parse(readFileSync(join(root, '.analucia', 'evidence', 'ORD-0002', 'tests-baseline.json'), 'utf8')).code, code);
  writeFileSync(join(root, 'code.txt'), 'other\n');
  commitAll(root);
  assert.equal(reusableForCode(root, codeIdentity(root)), null, 'other code: nothing to reuse');
  place('ORD-0003');
  assert.equal(runs(root), 2, 'other code: the suite runs');
});
