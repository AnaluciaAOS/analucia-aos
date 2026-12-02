// ORD-0059: `changed-tests` sees data lists (OBS-259) and a registered background wait lets the Stop hook pass (OBS-263).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changedTestsOf } from '../lib/check-library.mjs';
import { checkWriteback } from '../lib/guards.mjs';
import { appendEvent } from '../lib/log.mjs';
import { hook, project } from './regression-helper.mjs';

const T = (lines) => lines.join('\n');
const withList = (values) => T([
  "const NOT_PLACED = ['place', 'colocar'];",
  '',
  "test('uses a list', () => {",
  `  const accepted = [${values}];`,
  '  assert.ok(accepted.length > 0);',
  '});',
  "test('other test', () => {",
  '  assert.equal(1, 1);',
  '});',
]);

// ---- part 1 ----
test('part 1: a value removed from a list inside a test is reported', () => {
  const got = changedTestsOf(withList("'a', 'b', 'c'"), withList("'a', 'b'"), 'x.test.mjs');
  assert.deepEqual(got.map((c) => c.test), ['uses a list']);
  assert.match(got[0].why, /data line/);
});

test('part 1: a value removed from a module-level list is reported under the data name', () => {
  const now = withList("'a', 'b', 'c'").replace("['place', 'colocar']", "['place']");
  const got = changedTestsOf(withList("'a', 'b', 'c'"), now, 'plugins/p/tests/x.test.mjs');
  assert.deepEqual(got.map((c) => c.test), ["(data of plugins/p/tests/x.test.mjs) const NOT_PLACED = ['place', 'colocar'];"]);
});

test('part 1: an added line is not reported', () => {
  const now = withList("'a', 'b', 'c'").replace("  assert.ok(accepted.length > 0);", "  const more = [1];\n  assert.ok(accepted.length > 0);");
  assert.deepEqual(changedTestsOf(withList("'a', 'b', 'c'"), `${now}\nconst ADDED = ['x'];\n`, 'x.test.mjs'), []);
});

test('part 1: a changed comment and blank lines are not reported', () => {
  const old = `// the first note\n${withList("'a'")}`;
  const now = `// another note\n\n${withList("'a'").replace("  const accepted", '  // explained\n  const accepted')}`;
  assert.deepEqual(changedTestsOf(old, now, 'x.test.mjs'), []);
});

test('part 1: the earlier cases (assertion removed, renamed, skipped) are still reported', () => {
  const old = T(["test('keeps x', () => {", '  assert.equal(f(1), 1);', '  assert.equal(f(2), 2);', '});', "test('old name', () => {", '  assert.equal(h(), 4);', '});', "test('to skip', () => {", '  assert.ok(true);', '});']);
  const now = T(["test('keeps x', () => {", '  assert.equal(f(1), 1);', '});', "test('new name', () => {", '  assert.equal(h(), 4);', '});', "test.skip('to skip', () => {", '  assert.ok(true);', '});']);
  const got = Object.fromEntries(changedTestsOf(old, now, 'x.test.mjs').map((c) => [c.test, c.why]));
  assert.match(got['keeps x'], /assertion/);
  assert.match(got['old name'], /renamed to "new name"/);
  assert.equal(got['to skip'], 'skipped');
});

// ---- part 2 ----
const open = (root, session) => {
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0001', agent: { session }, payload: { from: 'queued', to: 'active' } });
  appendEvent(root, { type: 'run.started', actor: 'executor', subject: 'ORD-0001', agent: { session }, payload: { run: 1 } });
};

test('part 2: with a background command recorded open the Stop hook is silent, twice; after it is stopped it holds once', () => {
  const root = project();
  open(root, 'sx');
  assert.equal(hook(root, 'sx', 'Bash', { command: 'node --test', run_in_background: true }).status, 0);
  assert.equal(checkWriteback(root, { session_id: 'sx' }), null, 'a registered wait lets the turn end');
  assert.equal(checkWriteback(root, { session_id: 'sx' }), null, 'and again');
  assert.equal(hook(root, 'sx', 'TaskStop', { task_id: 'b1' }).status, 0);
  assert.ok(checkWriteback(root, { session_id: 'sx' }), 'the task is stopped: the run is held again, once');
  assert.equal(checkWriteback(root, { session_id: 'sx' }), null, 'then the turn may end');
});

test('part 2: with no background task recorded the run is held as before, once; with no run nothing is said', () => {
  const root = project();
  open(root, 'sx');
  assert.ok(checkWriteback(root, { session_id: 'sx' }));
  assert.equal(checkWriteback(root, { session_id: 'sx' }), null);
  const none = project();
  assert.equal(checkWriteback(none, { session_id: 'sx' }), null, 'no run: nothing');
});
