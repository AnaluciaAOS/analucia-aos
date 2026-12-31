// ORD-0088: a tests command may print several TAP runs one after the other; every run must be complete.
// The product functions (parseTap, parseTapSummary, cutReason) are called on the output of real runs of `node --test`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cutReason, parseTap, parseTapSummary } from '../lib/not-worse.mjs';

const dir = mkdtempSync(join(tmpdir(), 'aos-runs-'));
// A real `node --test` run of a file with `names` tests; `extra` is extra code in the first test.
function realRun(name, names, extra = '') {
  const file = join(dir, `${name}.test.mjs`);
  writeFileSync(file, `import { test } from 'node:test';\n${names.map((n, i) => `test(${JSON.stringify(n)}, () => {${i === 0 ? extra : ''}});`).join('\n')}\n`);
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } }); // a run inside a run must print its own TAP
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
}
// What the check does with a command's output.
const judge = (out) => cutReason(parseTapSummary(out), Object.keys(parseTap(out)).length);
// The same run cut before its closing summary.
const cutOf = (out) => out.slice(0, out.indexOf('# tests'));

test('two complete runs pass and their figures are added', () => {
  const a = realRun('a1', ['one', 'two', 'three']);
  const b = realRun('b1', ['four', 'five']);
  assert.equal(judge(a + b), null);
  const s = parseTapSummary(a + b);
  assert.equal(s.tests, 5);
  assert.equal(s.pass, 5);
  assert.equal(s.fail, 0);
});

test('the second of two runs cut fails as cut', () => {
  const a = realRun('a2', ['one', 'two']);
  const b = realRun('b2', ['three', 'four']);
  assert.match(judge(a + cutOf(b)), /closing summary says 2 test\(s\), 4 were recorded/);
});

test('the first of two runs cut fails as cut', () => {
  const a = realRun('a3', ['one', 'two']);
  const b = realRun('b3', ['three', 'four']);
  assert.match(judge(cutOf(a) + b), /closing summary says 2 test\(s\), 4 were recorded/);
});

test('one run behaves as before', () => {
  const a = realRun('a4', ['one', 'two']);
  assert.equal(judge(a), null);
  assert.equal(parseTapSummary(a).tests, 2);
  assert.match(judge(cutOf(a)), /no closing summary/);
});

test('a printed "# tests 5" inside a test changes nothing', () => {
  const a = realRun('a5', ['one', 'two'], "console.log('# tests 5');");
  assert.equal(parseTapSummary(a).tests, 2);
  assert.equal(judge(a), null);
  // an isolated line is not a block even when nothing else was printed
  assert.equal(parseTapSummary('ok 1 - x\n# tests 5\n'), null);
});

test('duplicate names across runs are both counted', () => {
  const a = realRun('a6', ['same', 'other']);
  const b = realRun('b6', ['same']);
  assert.equal(Object.keys(parseTap(a + b)).length, 3);
  assert.equal(judge(a + b), null);
});
