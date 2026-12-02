// OBS-134: `aos validate` printed nothing when it passed and the owner could not tell; it ends with one clear OK line, and a failure with an error.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aos, project, write } from '../regression-helper.mjs';

test('OBS-134: validate on a good project prints one OK line; on a broken order it exits non-zero and names the file', () => {
  const root = project();
  const ok = aos(root, ['validate']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /\bOK\b/);
  write(root, '.analucia/orders/ORD-0001.md', '---\nid: ORD-0001\n---\nno title, no budget\n');
  const bad = aos(root, ['validate']);
  assert.notEqual(bad.status, 0);
  assert.match(`${bad.stdout}${bad.stderr}`, /ORD-0001\.md/);
});
