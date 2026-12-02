// OBS-181: a run closed as "budget exhausted" at 68 of 240 minutes when what ran out was the cap of parts per run; `parts_cap` is its own outcome and never says the time was over.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLog } from '../../lib/log.mjs';
import { replay } from '../../lib/state.mjs';
import { finish, project, reportText, REPORT, write } from '../regression-helper.mjs';

test('OBS-181: parts_cap finishes the run, re-queues the order and is not recorded as over budget', () => {
  const root = project({ run: true });
  write(root, REPORT, reportText('parts_cap', { work: 'not complete' }));
  const r = finish(root, 'parts_cap');
  assert.equal(r.status, 0, r.stderr);
  const { events } = readLog(root);
  const done = events.filter((e) => e.type === 'run.finished').at(-1);
  assert.equal(done.payload.outcome, 'parts_cap');
  assert.equal(done.payload.over_budget, undefined);
  assert.equal(replay(events).orders['ORD-0001'].state, 'queued');
});
