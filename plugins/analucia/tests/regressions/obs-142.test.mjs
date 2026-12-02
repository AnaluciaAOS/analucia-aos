// OBS-142: the executor kept working after `run finish` and pushed one more commit; a session whose run is finished cannot commit or write a project file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendEvent } from '../../lib/log.mjs';
import { declare, hook, project } from '../regression-helper.mjs';

test('OBS-142: after the run of its session is finished, git commit and a file write are refused with E_RUN_CLOSED; a read and git status are not', () => {
  const root = project();
  declare(root, 'executor', 'sx');
  appendEvent(root, { type: 'run.started', actor: 'executor', subject: 'ORD-0001', agent: { session: 'sx' }, payload: { run: 1 } });
  assert.equal(hook(root, 'sx', 'Bash', { command: 'git commit -m more' }).status, 0, 'while the run is open, committing is the work');
  appendEvent(root, { type: 'run.finished', actor: 'executor', subject: 'ORD-0001', agent: { session: 'sx' }, payload: { run: 1, outcome: 'done' } });
  for (const [tool, input] of [['Bash', { command: 'git commit -m more' }], ['Write', { file_path: 'notes.md', content: 'x' }]]) {
    const r = hook(root, 'sx', tool, input);
    assert.equal(r.status, 2, tool);
    assert.match(r.stderr, /E_RUN_CLOSED/);
  }
  assert.equal(hook(root, 'sx', 'Bash', { command: 'git status' }).status, 0);
  assert.equal(hook(root, 'sx', 'Read', { file_path: '.analucia/project.json' }).status, 0);
});
