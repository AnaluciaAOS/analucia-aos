// OBS-136: a data file of the owner had two writers and one overwrote the other; the files declared as owner_data in project.json are refused to every write tool of the hook.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hook, project, write } from '../regression-helper.mjs';

test('OBS-136: a Write or Edit on an owner_data file is refused with E_OWNER_DATA; reading it and writing another file are not', () => {
  const root = project();
  write(root, '.analucia/project.json', '{"wip_limit":1,"locale":"en","owner_data":["control/skus.csv"]}\n');
  for (const tool of ['Write', 'Edit']) {
    const r = hook(root, 's1', tool, { file_path: 'control/skus.csv', content: 'x', old_string: 'a', new_string: 'b' });
    assert.equal(r.status, 2, tool);
    assert.match(r.stderr, /E_OWNER_DATA/);
  }
  assert.equal(hook(root, 's1', 'Read', { file_path: 'control/skus.csv' }).status, 0);
  assert.equal(hook(root, 's1', 'Write', { file_path: 'control/other.csv', content: 'x' }).status, 0);
});
