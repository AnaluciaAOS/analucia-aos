// OBS-249: a session kept waking up after its run was closed, because background tasks stayed open; `run finish` refuses while one is open and a closed run takes no new work.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishBackgroundProblem } from '../../lib/background.mjs';
import { appendEvent, readLog } from '../../lib/log.mjs';
import { declare, finish, hook, project, reportText, REPORT, write } from '../regression-helper.mjs';

const bg = (root, session, operation, kind) => appendEvent(root, { type: 'operation.logged', actor: 'system', subject: null, payload: { operation, session, kind } });

test('OBS-249: an open background task stops the finish; once stopped the run closes and its session writes no file', () => {
  const root = project({ run: true });
  bg(root, 's1', 'background.open', 'monitor');
  const events = readLog(root).events;
  assert.match(finishBackgroundProblem(events, 's1'), /still recorded in the background \(monitor\)/);
  assert.equal(finishBackgroundProblem(events, 's2'), null, 'another session is not held');
  bg(root, 's1', 'background.stop', 'monitor');
  assert.equal(finishBackgroundProblem(readLog(root).events, 's1'), null);
  // The run closes under session s1; that session then writes nothing.
  declare(root, 'executor', 's1');
  write(root, REPORT, reportText('done'));
  const r = finish(root, 'done', []);
  assert.equal(r.status, 0, r.stderr);
  appendEvent(root, { type: 'run.finished', actor: 'executor', subject: 'ORD-0001', agent: { session: 's1' }, payload: { run: 9, outcome: 'done' } });
  const w = hook(root, 's1', 'Write', { file_path: 'notes.md', content: 'x' });
  assert.equal(w.status, 2);
  assert.match(w.stderr, /E_RUN_CLOSED/);
});
