// ORD-0053 part 2 (AMD-0038): the time limit of one check of a verify file.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkLimitMs, cutLine, durationLines, outputOf, runLimited, slowestTests } from '../lib/check-limit.mjs';
import { findBash } from '../lib/lifecycle.mjs';

const project = (tests) => {
  const root = mkdtempSync(join(tmpdir(), 'aos-limit-'));
  mkdirSync(join(root, '.analucia'), { recursive: true });
  writeFileSync(join(root, '.analucia', 'project.json'), JSON.stringify(tests ? { tests } : {}));
  return root;
};

test('the limit of a check: 60 minutes for one that runs the whole suite, 15 for another', () => {
  const root = project({ command: 'node --test plugins/x/tests/index.js', report: 'tap' });
  assert.equal(checkLimitMs(root, 'node plugins/analucia/bin/aos.mjs check suite ORD-0001'), 60 * 60000);
  assert.equal(checkLimitMs(root, 'node --test plugins/x/tests/index.js'), 60 * 60000);
  assert.equal(checkLimitMs(root, 'node plugins/analucia/bin/aos.mjs check trailer ORD-0001 --from abc'), 15 * 60000);
  assert.equal(checkLimitMs(root, 'node --test plugins/x/tests/regressions'), 15 * 60000);
  assert.equal(checkLimitMs(project(null), 'echo hi'), 15 * 60000);
});

test('a check cut by a small injected limit is said to be cut, and it is not a failure of the check', () => {
  const root = project(null);
  const lim = runLimited(findBash(), root, 'sleep 5', { limitMs: 300 });
  assert.equal(lim.cut, true);
  assert.notEqual(lim.r.status, 0);
  const text = outputOf(lim);
  assert.match(text, /did not end in 0\.01 minutes \(cut by the limit; it did not fail\)/);
  assert.match(text, /next \(director\)/);
  assert.equal(cutLine(15 * 60000).startsWith('did not end in 15 minutes (cut by the limit; it did not fail)'), true);
});

test('a check that ends inside its limit is not reported as cut', () => {
  const lim = runLimited(findBash(), project(null), 'echo done', { limitMs: 20000 });
  assert.equal(lim.cut, false);
  assert.equal(lim.r.status, 0);
  assert.doesNotMatch(outputOf(lim), /cut by the limit/);
});

test('the duration line and the five slowest tests of a TAP stream', () => {
  const tap = [];
  [['a', 5], ['b', 50], ['c', 7], ['d', 900], ['e', 30], ['f', 1], ['g', 400]].forEach(([n, ms], i) => {
    tap.push(`ok ${i + 1} - ${n}`, '  ---', `  duration_ms: ${ms}`, '  ...');
  });
  const slow = slowestTests(tap.join('\n'));
  assert.deepEqual(slow.map((t) => t.name), ['d', 'g', 'b', 'e', 'c']);
  const lines = durationLines(90000, slow);
  assert.equal(lines[0], 'suite: took 90.0 s (1.5 min)');
  assert.equal(lines.length, 6);
  assert.match(lines[1], /slowest 1: 0\.90 s {2}d$/);
});
