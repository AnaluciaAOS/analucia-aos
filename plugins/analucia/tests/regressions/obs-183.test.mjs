// OBS-183: the Stop hook made a session close a run 9 times in a row (and, before OBS-132, a run that was not its own); the owner session hears it once, any other session never.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkWriteback } from '../../lib/guards.mjs';
import { appendEvent } from '../../lib/log.mjs';
import { project } from '../regression-helper.mjs';

function openedBy(session) {
  const root = project();
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0001', agent: { session }, payload: { from: 'queued', to: 'active' } });
  appendEvent(root, { type: 'run.started', actor: 'executor', subject: 'ORD-0001', agent: { session }, payload: { run: 1 } });
  return root;
}

test('OBS-183: the session that owns the open run is told once; the same warning is not repeated', () => {
  const root = openedBy('sx');
  const first = checkWriteback(root, { session_id: 'sx' });
  assert.match(first, /run 1 of ORD-0001 is still open/);
  for (let i = 0; i < 3; i++) assert.equal(checkWriteback(root, { session_id: 'sx' }), null, `try ${i + 2}`);
});
