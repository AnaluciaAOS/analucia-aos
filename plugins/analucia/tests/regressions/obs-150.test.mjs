// OBS-150: `aos validate` showed the owner 7 moving-reference warnings of old signed orders every time; the warnings are judged only for orders that are not closed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closedIn, validateVerifyText } from '../../lib/validate.mjs';

const changed = (subject, to) => ({ type: 'order.state_changed', subject, payload: { to } });

test('OBS-150: an order is "closed in" the log only once its closing transition is recorded', () => {
  const log = [changed('ORD-0001', 'queued'), changed('ORD-0001', 'closed'), changed('ORD-0002', 'active')];
  assert.equal(closedIn(log, 'ORD-0001'), true);
  assert.equal(closedIn(log, 'ORD-0002'), false);
  assert.equal(closedIn(log, 'ORD-0003'), false);
  assert.equal(typeof validateVerifyText, 'function');
});
