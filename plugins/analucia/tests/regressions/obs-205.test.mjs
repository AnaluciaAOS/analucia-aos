// OBS-205: an order closed with a test that went from green to red, and nobody saw it; the "not worse than before" comparison names every test that passed before and fails now.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareTests } from '../../lib/not-worse.mjs';

test('OBS-205: a test that passed before and fails now is worse, even when the order never touched it; a test that failed before is not', () => {
  const before = { 'admin menu has 7 links': 'pass', 'prices load': 'pass', 'old failure': 'fail', 'removed test': 'pass' };
  const now = { 'admin menu has 7 links': 'fail', 'prices load': 'pass', 'old failure': 'fail' };
  const c = compareTests(before, now);
  assert.deepEqual(c.worse, ['admin menu has 7 links']);
  assert.deepEqual(c.alreadyFailing, ['old failure']);
  assert.deepEqual(c.missing, ['removed test'], 'a test that disappeared is named too');
});
