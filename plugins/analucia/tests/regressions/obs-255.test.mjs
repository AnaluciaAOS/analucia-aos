// OBS-255: after PLACE nobody opened the first run of a queued order; the plugin must name that first run (order, run number, brief) with no run open.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planNext, proposalFor } from '../../lib/dispatch.mjs';
import { project } from '../regression-helper.mjs';

test('OBS-255: a queued order with no run open is proposed as run 1 for the owner\'s click', () => {
  const root = project();
  const plan = planNext(root);
  assert.equal(plan.action, 'session');
  const p = proposalFor(root, plan);
  assert.equal(p.order, 'ORD-0001');
  assert.equal(p.run, 1);
  assert.equal(p.name, 'ORD-0001 run 1');
  assert.match(p.brief, /ORD-0001/);
});
