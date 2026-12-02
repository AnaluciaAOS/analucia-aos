// OBS-237: an order waited all night in the queue with its run card unclicked and nothing told the owner; the owner's status names the next run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownerStatusLines } from '../../lib/owner-status.mjs';
import { project } from '../regression-helper.mjs';

test('OBS-237: with an order queued and no run open, ESTADO says which run waits to be opened', () => {
  const root = project();
  const lines = ownerStatusLines(root);
  assert.ok(lines.some((l) => l.key === 'ostatus.idle'), 'no run is open');
  const next = lines.find((l) => l.key === 'ostatus.next');
  assert.ok(next, 'a line names the next step');
  assert.equal(next.vars.id, 'ORD-0001');
});
