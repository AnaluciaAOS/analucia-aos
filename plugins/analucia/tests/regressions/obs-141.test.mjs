// OBS-141: an order spent attempts on missing requirements (a control file, a tool), not on work; a failing preflight stops `run start` before any run is recorded.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLog } from '../../lib/log.mjs';
import { replay } from '../../lib/state.mjs';
import { aos, project, write } from '../regression-helper.mjs';

test('OBS-141: a preflight that fails starts nothing and consumes no attempt; once it passes the run starts', () => {
  const root = project();
  write(root, '.analucia/verify/ORD-0001.json', JSON.stringify({ order: 'ORD-0001', preflight: [{ name: 'the control file is there', run: 'test -s control/skus.csv', expect_exit: 0 }], checks: [{ name: 'it runs', run: 'true', expect_exit: 0 }] }));
  const r = aos(root, ['run', 'start', 'ORD-0001']);
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stderr, /E_FIELD_TYPE/, 'the refusal is the preflight, not the file');
  const { events } = readLog(root);
  assert.equal(events.filter((e) => e.type === 'run.started').length, 0, 'no run was recorded');
  assert.equal(replay(events).orders['ORD-0001'].state, 'queued');
  write(root, 'control/skus.csv', 'sku\nA1\n');
  const ok = aos(root, ['run', 'start', 'ORD-0001']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(replay(readLog(root).events).orders['ORD-0001'].state, 'active');
});
