// OBS-239: the executor left a change unsaved after finishing the run, and the owner's merge failed on it; `run finish` must refuse a file left uncommitted.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { git, finish, project, reportText, REPORT, write } from '../regression-helper.mjs';

test('OBS-239: an uncommitted file stops `run finish`; committed and pushed, it finishes', () => {
  const root = project({ run: true, remote: true });
  write(root, REPORT, reportText('done'));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'report']);
  git(root, ['push', '-q', '--no-verify', 'origin', 'ord-0001-x']);
  write(root, 'notes.md', '## Decisiones\n\nNinguna\n');
  const r = finish(root, 'done');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_RUN_UNCOMMITTED/);
  assert.match(r.stderr, /notes\.md/);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'notes']);
  git(root, ['push', '-q', '--no-verify', 'origin', 'ord-0001-x']);
  assert.equal(finish(root, 'done').status, 0);
});
