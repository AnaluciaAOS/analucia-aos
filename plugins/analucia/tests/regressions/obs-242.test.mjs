// OBS-242: the Stop hook blocked the end of the turn 9 times while the run waited for the owner (and the same warning repeated); a run that waits is not held, and one warning is said once.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkWriteback, waitingStopNote } from '../../lib/guards.mjs';
import { appendEvent } from '../../lib/log.mjs';
import { runWait } from '../../lib/run-wait.mjs';
import { project } from '../regression-helper.mjs';

test('OBS-242: with the run waiting for the owner the turn may end, once; a run that does not wait is told only once', () => {
  const root = project();
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0001', agent: { session: 'sx' }, payload: { from: 'queued', to: 'active' } });
  appendEvent(root, { type: 'run.started', actor: 'executor', subject: 'ORD-0001', agent: { session: 'sx' }, payload: { run: 1 } });
  assert.ok(checkWriteback(root, { session_id: 'sx' }), 'a run that does not wait is told to finish, once');
  assert.equal(checkWriteback(root, { session_id: 'sx' }), null, 'the same words are not said twice');
  runWait(root, 'ORD-0001', { step: 'merge the pull request', session: 'sx' });
  assert.equal(checkWriteback(root, { session_id: 'sx' }), null, 'waiting for the owner lets the turn end');
  const note = waitingStopNote(root, { session_id: 'sx' });
  assert.match(note, /the run of ORD-0001 waits for the owner: merge the pull request/);
  assert.equal(waitingStopNote(root, { session_id: 'sx' }), null, 'said once');
});
