// ORD-0084 (OBS-380): a cut test run never counts as passed. The tests run the real `aos check suite` in a real git repository
// whose project test command prints what a runner prints: its tests and, when it was not cut, the closing summary.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cutReason, parseTapSummary, reusableSuiteCall } from '../lib/not-worse.mjs';
import { suiteIdentity } from '../lib/suite-identity.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const ID = 'ORD-0001';
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { cwd: root, encoding: 'utf8' });
const git = (root, ...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
const config = `${JSON.stringify({ wip_limit: 1, locale: 'en', tests: { command: 'node suite.cjs', report: 'tap' } })}\n`;
// The runner: prints `tests` tests; `cut` stops before the closing summary; `summaryOf` lies about the count in it.
const runner = ({ tests = 10, cut = false, summaryOf = null } = {}) => `const n = ${tests};
const out = ['TAP version 13'];
for (let i = 1; i <= n; i++) out.push('ok ' + i + ' - test ' + i);
out.push('1..' + n);
${cut ? '' : `out.push('# tests ${summaryOf ?? tests}', '# suites 0', '# pass ${summaryOf ?? tests}', '# fail 0', '# cancelled 0', '# skipped 0', '# todo 0');`}
console.log(out.join('\\n'));
`;
function project(opts) {
  const root = mkdtempSync(join(tmpdir(), 'aos-cut-'));
  mkdirSync(join(root, '.analucia', 'evidence', ID), { recursive: true });
  writeFileSync(join(root, '.analucia', 'project.json'), config);
  writeFileSync(join(root, 'suite.cjs'), runner(opts));
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'core.autocrlf', 'false');
  git(root, 'add', 'suite.cjs');
  assert.equal(git(root, 'commit', '-q', '-m', 'code').status, 0);
  return root;
}
const call = (root) => JSON.parse(readFileSync(join(root, '.analucia', 'evidence', ID, 'suite-last.json'), 'utf8'));
const baseline = (root, names) => writeFileSync(join(root, '.analucia', 'evidence', ID, 'tests-baseline.json'), JSON.stringify({ order: ID, tests: Object.fromEntries(names.map((n) => [n, 'pass'])) }));
const names = (n) => Array.from({ length: n }, (_, i) => `test ${i + 1}`);

test('the closing summary is read, and a count that differs from the tests recorded is a cut run', () => {
  assert.deepEqual(parseTapSummary('ok 1 - a\n# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n'), { tests: 2, pass: 2, fail: 0, cancelled: 0, skipped: 0 });
  assert.equal(parseTapSummary('ok 1 - a\n'), null);
  assert.match(cutReason(null, 861), /no closing summary/);
  assert.match(cutReason({ tests: 1000 }, 861), /says 1000 test\(s\), 861 were recorded/);
  assert.equal(cutReason({ tests: 861 }, 861), null);
});

test('a cut log (no closing summary) fails with "the run was cut", records nothing reusable and is not reused', () => {
  const root = project({ tests: 861, cut: true });
  const r = aos(root, ['check', 'suite', ID]);
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stdout + r.stderr, /the run was cut: the runner printed no closing summary/);
  assert.match(r.stdout, /ran 861, passed 861, failed 0, skipped 0, absent from the baseline 0/);
  const rec = call(root);
  assert.equal(rec.complete, false);
  assert.ok(!rec.tests && !rec.identity, 'a cut record carries neither tests nor identity');
  assert.equal(reusableSuiteCall(root, ID, suiteIdentity(root, ID)), null);
  // the runner now ends: the next call runs again (it is not served from the cut record) and passes
  writeFileSync(join(root, 'suite.cjs'), runner({ tests: 861 }));
  git(root, 'add', 'suite.cjs');
  git(root, 'commit', '-q', '-m', 'whole');
  const again = aos(root, ['check', 'suite', ID]);
  assert.equal(again.status, 0, again.stdout);
  assert.doesNotMatch(again.stdout, /reused from/);
  assert.equal(call(root).complete, true);
});

test('a closing summary whose count differs from the tests recorded is a cut run (861 of 1000)', () => {
  const root = project({ tests: 861, summaryOf: 1000 });
  const r = aos(root, ['check', 'suite', ID]);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /the closing summary says 1000 test\(s\), 861 were recorded/);
});

test('a record that does not say it is complete (older than this rule) is not reused', () => {
  const root = project({ tests: 3 });
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0);
  const file = join(root, '.analucia', 'evidence', ID, 'suite-last.json');
  const rec = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(reusableSuiteCall(root, ID, rec.identity), 'a complete record is reused');
  delete rec.complete;
  writeFileSync(file, JSON.stringify(rec));
  assert.equal(reusableSuiteCall(root, ID, rec.identity), null, 'a record without "complete" is never reused');
  const r = aos(root, ['check', 'suite', ID]);
  assert.equal(r.status, 0);
  assert.doesNotMatch(r.stdout, /reused from/);
});

test('a test of the baseline that did not run is WORSE, listed by name; the five figures are always printed', () => {
  const root = project({ tests: 8 });
  baseline(root, names(10));
  const r = aos(root, ['check', 'suite', ID]);
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /ran 8, passed 8, failed 0, skipped 0, absent from the baseline 2/);
  assert.match(r.stdout, /WORSE: in the baseline, did not run: test 9/);
  assert.match(r.stdout, /WORSE: in the baseline, did not run: test 10/);
});

test('a test the order removed and its report names is not WORSE; one it does not name still is', () => {
  const root = project({ tests: 8 });
  baseline(root, names(10));
  writeFileSync(join(root, '.analucia', 'evidence', ID, 'report.md'), '## Evidencia\nREMOVED: test 9\n');
  const one = aos(root, ['check', 'suite', ID]);
  assert.notEqual(one.status, 0);
  assert.doesNotMatch(one.stdout, /did not run: test 9/);
  assert.match(one.stdout, /did not run: test 10/);
  writeFileSync(join(root, '.analucia', 'evidence', ID, 'report.md'), '## Evidencia\nREMOVED: test 9\nREMOVED: test 10\n');
  const both = aos(root, ['check', 'suite', ID, '--fresh']);
  assert.equal(both.status, 0, both.stdout);
  assert.match(both.stdout, /absent from the baseline 2/, 'the figure still counts them');
});

test('a reused whole record still prints the five figures and still compares with the baseline', () => {
  const root = project({ tests: 10 });
  baseline(root, names(10));
  assert.equal(aos(root, ['check', 'suite', ID]).status, 0);
  const second = aos(root, ['check', 'suite', ID]);
  assert.equal(second.status, 0);
  assert.match(second.stdout, /reused from/);
  assert.match(second.stdout, /ran 10, passed 10, failed 0, skipped 0, absent from the baseline 0/);
  assert.ok(existsSync(join(root, '.analucia', 'evidence', ID, 'suite.log')));
});
