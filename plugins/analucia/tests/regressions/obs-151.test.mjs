// OBS-151: one director session wrote the orders of two projects; a write inside the .analucia/ folder of another project is blocked by the hook, reading stays free.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hook, project } from '../regression-helper.mjs';

test('OBS-151: a Write into the .analucia folder of another project is refused with E_OTHER_PROJECT', () => {
  const mine = project();
  const other = project();
  const w = hook(mine, 's1', 'Write', { file_path: `${other}/.analucia/drafts/draft-x.md`, content: 'x' });
  assert.equal(w.status, 2);
  assert.match(w.stderr, /E_OTHER_PROJECT/);
  assert.equal(hook(mine, 's1', 'Read', { file_path: `${other}/.analucia/project.json` }).status, 0, 'reading is free');
  assert.equal(hook(mine, 's1', 'Write', { file_path: '.analucia/drafts/draft-x.md', content: 'x' }).status, 0, 'its own folder is free');
});
