// OBS-218: an executor wrote a new order draft by itself; the hook refuses an executor's write in .analucia/drafts/, and a director's write passes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { declare, hook, project } from '../regression-helper.mjs';

test('OBS-218: the executor role cannot write a draft by any file tool; the director can', () => {
  const root = project();
  declare(root, 'executor', 'sx');
  declare(root, 'director', 'sd');
  for (const tool of ['Write', 'Edit']) {
    const r = hook(root, 'sx', tool, { file_path: '.analucia/drafts/draft-x.md', content: 'x', old_string: 'a', new_string: 'b' });
    assert.equal(r.status, 2, tool);
    assert.match(r.stderr, /E_EXECUTOR_LANE/);
  }
  assert.equal(hook(root, 'sd', 'Write', { file_path: '.analucia/drafts/draft-x.md', content: 'x' }).status, 0);
});
