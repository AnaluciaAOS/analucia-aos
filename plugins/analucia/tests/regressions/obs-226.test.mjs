// OBS-226: the executor lost turns editing files through the shell (sed -i, echo/cat/printf redirections, here-docs); the hook refuses them for an executor, and lets Write and a scratch folder pass.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { declare, hook, project, write } from '../regression-helper.mjs';

test('OBS-226: an executor session cannot write a project file with the shell', () => {
  const root = project();
  write(root, 'doc.md', 'a\n');
  declare(root, 'executor', 'sx');
  for (const command of ['sed -i s/a/b/ doc.md', 'echo hi > doc.md', 'printf x >> doc.md', 'cat <<EOF > notes.md\nhello\nEOF']) {
    const r = hook(root, 'sx', 'Bash', { command });
    assert.equal(r.status, 2, command);
    assert.match(r.stderr, /E_EXECUTOR_LANE/, command);
  }
  assert.equal(hook(root, 'sx', 'Bash', { command: 'git status' }).status, 0);
  assert.equal(hook(root, 'sx', 'Write', { file_path: 'doc.md', content: 'b\n' }).status, 0, 'the Write tool is the way');
});
