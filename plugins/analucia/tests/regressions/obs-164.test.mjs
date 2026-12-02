// OBS-164: the plugin's own hook blocked /compact because a run was open; compacting never ends or blocks a run: the note says so and the handoff is written.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compactNote } from '../../lib/guards.mjs';
import { appendEvent } from '../../lib/log.mjs';
import { project } from '../regression-helper.mjs';

test('OBS-164: with a run open in the session, compacting gets a note (not a block) and the handoff exists afterwards', () => {
  const root = project();
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0001', agent: { session: 'sx' }, payload: { from: 'queued', to: 'active' } });
  appendEvent(root, { type: 'run.started', actor: 'executor', subject: 'ORD-0001', agent: { session: 'sx' }, payload: { run: 1 } });
  const note = compactNote(root, { session_id: 'sx' });
  assert.match(note, /run 1 of ORD-0001 is open in this session; compacting does not end it/);
  assert.match(note, /aos run finish ORD-0001/);
  assert.doesNotMatch(note, /blocked/i);
  assert.match(note, /The handoff was written: /);
});
