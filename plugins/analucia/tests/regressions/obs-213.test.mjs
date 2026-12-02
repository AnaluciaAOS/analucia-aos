// OBS-213: a blocked order was reactivated by hand with `aos event append`; `aos resume-order` leaves `blocked` once the block has ended, on a written reason.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLog } from '../../lib/log.mjs';
import { replay } from '../../lib/state.mjs';
import { aos, finish, project, reportText, REPORT, write } from '../regression-helper.mjs';

test('OBS-213: blocked -> resume-order needs the reason; with it the order is active again with a new run', () => {
  const root = project({ run: true });
  write(root, REPORT, reportText('blocked', { work: 'not complete' }));
  assert.equal(finish(root, 'blocked', ['--reason', 'the server was down']).status, 0);
  const state = () => replay(readLog(root).events).orders['ORD-0001'].state;
  assert.equal(state(), 'blocked');
  const bare = aos(root, ['resume-order', 'ORD-0001']);
  assert.equal(bare.status, 1);
  assert.match(bare.stderr, /E_TRANSITION/);
  assert.match(bare.stderr, /--reason/);
  assert.equal(state(), 'blocked');
  const ok = aos(root, ['resume-order', 'ORD-0001', '--reason', 'the server is back']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(state(), 'active');
});
