// OBS-166: an executor closed finished work as `blocked`, which left the order without a way to the owner's signature; `run finish` refuses blocked and needs_decision when the report says the work is complete.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLog } from '../../lib/log.mjs';
import { replay } from '../../lib/state.mjs';
import { finish, project, reportText, REPORT, write } from '../regression-helper.mjs';

test('OBS-166: "Work: complete" cannot end as blocked; it ends as done and the order is delivered', () => {
  const root = project({ run: true });
  write(root, REPORT, reportText('blocked', { work: 'complete' }));
  const r = finish(root, 'blocked', ['--reason', 'only the review of the owner is missing']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_WORK_COMPLETE/);
  assert.match(r.stderr, /--outcome done/);
  assert.equal(replay(readLog(root).events).orders['ORD-0001'].state, 'active', 'the run stays open');
  write(root, REPORT, reportText('done', { work: 'complete' }));
  assert.equal(finish(root, 'done').status, 0);
  assert.equal(replay(readLog(root).events).orders['ORD-0001'].state, 'delivered');
});
