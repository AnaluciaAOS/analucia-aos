// OBS-240: the executor finished `done` without ever asking for the owner's review of the document the order names; `run finish` must refuse it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { git, finish, project, reportText, REPORT, write } from '../regression-helper.mjs';

test('OBS-240: a review document that was never requested stops `done`, and the run stays open', () => {
  const root = project({ run: true, remote: true, verify: { order: 'ORD-0001', owner_review: ['doc.md'], checks: [] } });
  write(root, REPORT, reportText('done'));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'report']);
  git(root, ['push', '-q', '--no-verify', 'origin', 'ord-0001-x']);
  const r = finish(root, 'done');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_REVIEW_NOT_REQUESTED/);
  assert.match(r.stderr, /doc\.md/);
  assert.match(r.stderr, /aos review request <path> --order ORD-0001/);
});
