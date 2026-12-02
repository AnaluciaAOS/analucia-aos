// OBS-206: `grep` with accented text gave false failures in Git Bash; `aos validate` refuses a check that greps non-ASCII text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateVerifyText } from '../../lib/validate.mjs';

const verify = (run) => JSON.stringify({ order: 'ORD-0001', checks: [{ name: 'the page says it', run, expect_exit: 0 }] });
const codes = (run) => validateVerifyText(verify(run), 'ORD-0001.json', { grepAscii: true }).map((e) => e.code);

test('OBS-206: a grep over non-ASCII text is refused; the same check in ASCII, or a node comparison, is not', () => {
  assert.ok(codes('grep -iF "descripción" site/index.html').length >= 1);
  assert.ok(codes('cat page.html | egrep "señal"').length >= 1);
  assert.deepEqual(codes('grep -iF "description" site/index.html'), []);
  assert.deepEqual(codes('node -e "process.exit(require(\'fs\').readFileSync(\'a.html\',\'utf8\').includes(\'descripción\')?0:1)"'), []);
});
