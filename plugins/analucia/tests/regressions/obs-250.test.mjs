// OBS-250: an order asked an executor to delete a branch on origin (`git push origin --delete`), which the permission profile denies.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deniedCommandProblems } from '../../lib/order-linter.mjs';

test('OBS-250: the order linter refuses a remote branch delete, in either form, and lets a local delete pass', () => {
  assert.equal(deniedCommandProblems(['Run `git push origin --delete ord-0049-x` when done.'], {}, 'ORD-0090').length, 1);
  assert.equal(deniedCommandProblems(['Run `git push origin :ord-0049-x` when done.'], {}, 'ORD-0090').length, 1);
  assert.match(deniedCommandProblems(['`git push origin --delete ord-1`'], {}, 'ORD-0090')[0], /^E_DENIED_COMMAND /);
  assert.deepEqual(deniedCommandProblems(['Run `git branch -d ord-0049-x`.'], {}, 'ORD-0090'), []);
});
