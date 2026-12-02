// OBS-137: the owner could not tell the director from the executor in the session list; every session is named by its role and project, never by its task.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directorName, executorName, sessionName } from '../../lib/session-names.mjs';
import { declare, project } from '../regression-helper.mjs';

test('OBS-137: the name of a session is DIRECTOR <project>, EJECUTOR <project> or "<project> (sin rol)"', () => {
  const root = project();
  declare(root, 'director', 'sd');
  declare(root, 'executor', 'sx');
  assert.match(directorName(root), /^DIRECTOR \S+/);
  assert.match(executorName(root), /^EJECUTOR \S+/);
  assert.equal(sessionName(root, 'sd'), directorName(root));
  assert.equal(sessionName(root, 'sx'), executorName(root));
  assert.match(sessionName(root, 'unknown'), /\(sin rol\)$/);
});
