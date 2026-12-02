// OBS-169: the executor rewrote the report and dropped a line the verify file looks for, so the order had to be reopened; `run finish` refuses `done` while a required line is missing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLog } from '../../lib/log.mjs';
import { finish, project, reportText, REPORT, write } from '../regression-helper.mjs';

test('OBS-169: a report without the required line is refused at finish, nothing is recorded, and the exact line passes', () => {
  const root = project({ run: true });
  write(root, '.analucia/verify/ORD-0001.json', JSON.stringify({ order: 'ORD-0001', report_lines: [{ name: 'the count line', pattern: '^Count: [0-9]+ rows$' }], checks: [] }));
  write(root, REPORT, reportText('done'));
  const before = readLog(root).events.length;
  const r = finish(root, 'done');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_REPORT_LINES/);
  assert.match(r.stderr, /the count line/);
  assert.equal(readLog(root).events.length, before);
  write(root, REPORT, reportText('done').replace('OUTCOME: done', 'Count: 12 rows\nOUTCOME: done'));
  assert.equal(finish(root, 'done').status, 0);
});
