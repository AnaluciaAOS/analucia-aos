// OBS-252: an executor wrote project files with `cat >>`, a one-line python/node program and `sed -i.bak`; the shell-write lock must catch all three.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shellWritesProject } from '../../lib/executor-lane.mjs';
import { project } from '../regression-helper.mjs';

test('OBS-252: cat >>, python -c, node -e and sed -i.bak on a project file are refused; a read is not', () => {
  const root = project();
  for (const cmd of [
    'cat >> doc.md <<EOF\nmore\nEOF',
    'python -c "open(\'doc.md\',\'a\').write(\'x\')"',
    'node -e "require(\'fs\').appendFileSync(\'doc.md\',\'x\')"',
    'sed -i.bak s/a/b/ .analucia/project.json',
  ]) assert.ok(shellWritesProject(root, cmd).length >= 1, cmd);
  for (const cmd of ['cat .analucia/project.json', 'python -c "print(open(\'.analucia/project.json\').read())"', 'git status']) assert.deepEqual(shellWritesProject(root, cmd), [], cmd);
});
