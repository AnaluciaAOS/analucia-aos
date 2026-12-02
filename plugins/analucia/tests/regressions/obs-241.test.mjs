// OBS-241: a review note ended with a sentence instead of the line `Ninguna` under `## Decisiones`; the owner met the refusal at the signature, not the executor at finish.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decisionsProblem } from '../../lib/review.mjs';
import { finish, git, project, reportText, REPORT, write } from '../regression-helper.mjs';

test('OBS-241: the decisions section is checked by the same function when the run finishes', () => {
  assert.equal(decisionsProblem('# doc\n\n## Decisiones\n\nNinguna\n'), null);
  assert.ok(decisionsProblem('# doc\n\n## Decisiones\n\nNo hay nada que decidir.\n'), 'a sentence is not the line Ninguna');
  assert.ok(decisionsProblem('# doc\n'), 'no section at all');
  const root = project({ run: true, remote: true, verify: { order: 'ORD-0001', owner_review: ['doc.md'], checks: [] } });
  write(root, 'doc.md', '# doc\n\n## Decisiones\n\nNo hay nada que decidir.\n');
  write(root, REPORT, reportText('done'));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'doc and report']);
  git(root, ['push', '-q', '--no-verify', 'origin', 'ord-0001-x']);
  const r = finish(root, 'done');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_REVIEW_DECISIONS/);
});
