// OBS-143: a run left a temporary database copy of real data behind; `run finish --outcome done` refuses while a recorded copy remains and accepts once it is deleted.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { scratchAdd } from '../../lib/scratch.mjs';
import { finish, project, reportText, REPORT, write } from '../regression-helper.mjs';

test('OBS-143: a recorded copy of data that is still there stops `done`; deleted, the run finishes', () => {
  const root = project({ run: true });
  const copy = mkdtempSync(join(tmpdir(), 'aos-reg-copy-'));
  scratchAdd(root, 'ORD-0001', { path: copy });
  write(root, REPORT, reportText('done'));
  const r = finish(root, 'done');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_SCRATCH_REMAINS/);
  assert.ok(existsSync(copy), 'the refusal deleted nothing');
  rmSync(copy, { recursive: true, force: true });
  assert.equal(finish(root, 'done').status, 0);
});
