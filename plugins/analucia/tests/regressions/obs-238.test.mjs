// OBS-238: an order demanded `git push origin main`, which the permission profile denies, and nothing caught it before the run; the linter crosses the order's commands with the deny list.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deniedCommandProblems } from '../../lib/order-linter.mjs';

test('OBS-238: a push to main in the order text or in a check is refused with the allowed way', () => {
  const inText = deniedCommandProblems(['## Part 1\n\nRun `git push origin main` to publish.'], {}, 'ORD-0090');
  assert.ok(inText.length >= 1);
  assert.match(inText[0], /^E_DENIED_COMMAND ORD-0090: /);
  assert.match(inText[0], /release/);
  const inCheck = deniedCommandProblems(['no commands here'], { checks: [{ name: 'publish', run: 'git push origin main' }] }, 'ORD-0090');
  assert.ok(inCheck.length >= 1);
  assert.deepEqual(deniedCommandProblems(['Run `git push origin ord-0090-x`.'], {}, 'ORD-0090'), [], 'the order branch is allowed');
  assert.deepEqual(deniedCommandProblems(['The executor never runs `git push origin main`.'], {}, 'ORD-0090'), [], 'a line that bans a command is not a command');
});
