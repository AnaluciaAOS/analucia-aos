// OBS-152: the prompt of an order of the web project was pasted into the Loop's executor (same ORD number in both repositories); a prompt that names a record this project does not have is flagged.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { wrongProjectNote } from '../../lib/wrong-project.mjs';
import { project } from '../regression-helper.mjs';

test('OBS-152: ORD-0001 exists here and is not flagged; ORD-0077 does not and is; a prompt for another named project is', () => {
  const root = project();
  const configDir = mkdtempSync(join(tmpdir(), 'aos-reg-cfg-'));
  assert.equal(wrongProjectNote(root, 'Run ORD-0001 now.', { configDir }), null);
  const missing = wrongProjectNote(root, 'Run ORD-0077 now.', { configDir });
  assert.equal(missing?.case, 2);
  assert.equal(missing.vars.id, 'ORD-0077');
  const named = wrongProjectNote(root, 'Project: some-other-shop\nRun ORD-0001.', { configDir });
  assert.equal(named?.case, 3);
});
