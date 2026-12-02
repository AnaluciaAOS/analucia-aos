// OBS-260: an order planned with reserve runs (several runs on purpose) was accepted; the linter must say the plan is too big for one order.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MULTI_RUN_SINCE, multiRunProblems } from '../../lib/order-linter.mjs';

test('OBS-260: an order that plans a reserve run is refused by the linter, a one-run order is not', () => {
  const planned = ['---', 'id: ORD-0090', 'created: 2026-11-26', '---', '', '# t', '', 'Run 1 does the code; run 2 ends with the tests; a reserve run is kept.', '', '## Part 1 — a', '', 'x', ''].join('\n');
  const small = ['---', 'id: ORD-0091', 'created: 2026-11-26', '---', '', '# t', '', 'The order closes in one session.', '', '## Part 1 — a', '', 'x', ''].join('\n');
  assert.ok(MULTI_RUN_SINCE <= '2026-11-26');
  assert.ok(multiRunProblems(planned, 'ORD-0090').length >= 1, 'a reserve run is a problem');
  assert.deepEqual(multiRunProblems(small, 'ORD-0091'), []);
});
