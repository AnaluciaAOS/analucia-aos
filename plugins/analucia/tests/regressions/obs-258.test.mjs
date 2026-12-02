// OBS-258: two sessions for the same run; a run taken by one session is not started again by another.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aos, finish, project, reportText, REPORT, write } from '../regression-helper.mjs';

test('OBS-258: a second `run start` on an order whose run is open is refused and records nothing', () => {
  const root = project({ run: true });
  const second = aos(root, ['run', 'start', 'ORD-0001']);
  assert.notEqual(second.status, 0);
  assert.match(second.stderr, /E_[A-Z_]+/);
  write(root, REPORT, reportText('done'));
  assert.equal(finish(root, 'done').status, 0, 'the one open run is still the run that finishes');
});
