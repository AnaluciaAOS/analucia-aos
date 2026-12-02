// OBS-200: the suite failed a test once, passed it the second time and nobody knew which test; a test that failed in any pass is named and an unsteady one that is not accepted fails the run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge, parseFlaky } from '../../lib/flaky.mjs';

test('OBS-200: the test that failed in the first pass is named although the second pass is clean', () => {
  const first = { 'a steady test': 'pass', 'the unsteady test': 'fail' };
  const second = { 'a steady test': 'pass', 'the unsteady test': 'pass' };
  const j = judge([first, second]);
  assert.deepEqual(j.failed_once, ['the unsteady test']);
  assert.deepEqual(j.unsteady, ['the unsteady test']);
  assert.equal(j.ok, false, 'not accepted: the run fails');
  const { accepted, noReason } = parseFlaky('the unsteady test | depends on the clock of the machine\n');
  assert.equal(judge([first, second], { accepted, noReason }).ok, true);
  const bare = parseFlaky('the unsteady test\n');
  assert.equal(judge([first, second], bare).ok, false, 'a name without a reason is not accepted');
  assert.equal(judge([{ x: 'fail' }, { x: 'fail' }], { accepted }).ok, false, 'a test that fails in every pass fails');
});
