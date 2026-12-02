// OBS-244: the executor finished with `done` a run whose own report ends with `OUTCOME: needs_decision`; `run finish` must refuse an outcome that is not the report's last line.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLog } from '../../lib/log.mjs';
import { finish, project, reportText, REPORT, write } from '../regression-helper.mjs';

test('OBS-244: --outcome done with a report that ends OUTCOME: needs_decision is refused and nothing is recorded', () => {
  const root = project({ run: true });
  write(root, REPORT, reportText('needs_decision', { work: 'not complete' }));
  const before = readLog(root).events.length;
  const r = finish(root, 'done');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_OUTCOME_MISMATCH/);
  assert.match(r.stderr, /next \(executor\)/);
  assert.equal(readLog(root).events.length, before);
  assert.equal(finish(root, 'needs_decision', ['--reason', 'a control will fail']).status, 0, 'the outcome the report says is accepted');
});
