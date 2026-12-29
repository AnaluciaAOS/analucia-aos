// ORD-0067 part 2 (OBS-283): waiting for the suite costs no context. The brief says to start it in the background and end
// the turn; `aos check suite` writes the whole output to suite.log and prints a short summary; the Stop hook lets a turn
// end while that background command is open.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { briefFor } from '../lib/dispatch.mjs';
import { appendEvent, logPath } from '../lib/log.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args, input = '') => spawnSync(process.execPath, [AOS, ...args, '--root', root], { cwd: root, encoding: 'utf8', input, env });

const ID = 'ORD-0001';
function project(suite) {
  const root = mkdtempSync(join(tmpdir(), 'aos-wait-'));
  mkdirSync(join(root, '.analucia', 'evidence'), { recursive: true });
  writeFileSync(join(root, 'suite.cjs'), suite);
  writeFileSync(join(root, '.analucia', 'project.json'), `${JSON.stringify({ wip_limit: 1, locale: 'en', tests: { command: 'node suite.cjs', report: 'tap' } })}\n`);
  writeFileSync(logPath(root), '');
  return root;
}
const tap = (passing, failing) => `const l = ['TAP version 13'];
for (let i = 1; i <= ${passing}; i++) l.push('ok ' + i + ' - good ' + i, '  ---', '  duration_ms: ' + i, '  ...');
for (let i = 1; i <= ${failing}; i++) l.push('not ok ' + (${passing} + i) + ' - bad ' + i);
l.push('# tests ${passing + failing}', '# pass ${passing}', '# fail ${failing}', '# cancelled 0', '# skipped 0');
console.log(l.join('\\n')); console.error('noise on stderr');\n`;
const done = (root) => rmSync(root, { recursive: true, force: true });

test('the brief says: one background command, end the turn, read the summary when it ends, never poll', () => {
  const root = project(tap(1, 0));
  const brief = briefFor(root, { key: 'next.queued', vars: { id: ID } });
  assert.match(brief, /check suite ORD-0001/);
  assert.match(brief, /start it as one background command, end your turn, and read its summary only when it ends; never poll it, never read the log \(\.analucia\/evidence\/ORD-0001\/suite\.log\) while it runs/);
  done(root);
});

for (const [passing, failing] of [[40, 0], [40, 30]]) {
  test(`check suite writes the whole output to suite.log and prints a short summary (${failing} failing)`, () => {
    const root = project(tap(passing, failing));
    const r = aos(root, ['check', 'suite', ID]);
    assert.equal(r.status, failing ? 1 : 0, r.stdout + r.stderr);
    const log = readFileSync(join(root, '.analucia', 'evidence', ID, 'suite.log'), 'utf8');
    assert.match(log, /ok 40 - good 40/);
    assert.match(log, /noise on stderr/);
    if (failing) assert.match(log, /bad 30/);
    const lines = `${r.stdout}${r.stderr}`.split('\n').filter((l) => l.trim());
    const names = lines.filter((l) => /^ {2}(?:FAILING|WORSE)/.test(l));
    assert.equal(names.length, Math.min(failing, 20));
    assert.ok(lines.length - names.length <= 12, r.stdout);
    assert.doesNotMatch(r.stdout, /noise on stderr|good 1\b/);
    done(root);
  });
}

test('the worse tests are named within the same limit', () => {
  const root = project(tap(0, 25));
  mkdirSync(join(root, '.analucia', 'evidence', ID), { recursive: true });
  const tests = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`bad ${i + 1}`, 'pass']));
  writeFileSync(join(root, '.analucia', 'evidence', ID, 'tests-baseline.json'), JSON.stringify({ tests }));
  const r = aos(root, ['check', 'suite', ID]);
  assert.equal(r.status, 1);
  const lines = r.stdout.split('\n').filter((l) => l.trim());
  const names = lines.filter((l) => /^ {2}WORSE/.test(l));
  assert.equal(names.length, 20);
  assert.ok(lines.length - names.length <= 12, r.stdout);
  assert.match(r.stdout, /and 5 more in \.analucia\/evidence\/ORD-0001\/suite\.log/);
  done(root);
});

// The hold is said once per session (ORD-0050 part 7), so it is looked for after the wait, not before it too.
test('the Stop hook lets a turn end while the suite is open in the background, and holds it once the task is stopped', () => {
  const root = project(tap(1, 0));
  const session = 'the-executor';
  const agent = { tool: 'claude-code', session };
  appendEvent(root, { type: 'record.created', actor: 'director', subject: ID });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'ready', to: 'queued' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'executor', subject: ID, agent, payload: { from: 'queued', to: 'active' } });
  appendEvent(root, { type: 'run.started', actor: 'executor', subject: ID, agent, payload: { run: 1 } });
  const hook = (args, input) => aos(root, args, JSON.stringify({ cwd: root, session_id: session, ...input }));
  const stop = () => hook(['check-writeback'], { hook_event_name: 'Stop' });
  const pre = hook(['hook', 'pre-tool-use'], { tool_name: 'Bash', tool_input: { command: `aos check suite ${ID}`, run_in_background: true } });
  assert.equal(pre.status, 0, pre.stderr);
  const waiting = stop();
  assert.equal(waiting.status, 0, waiting.stderr);
  hook(['hook', 'pre-tool-use'], { tool_name: 'TaskStop', tool_input: {} });
  assert.equal(stop().status, 2, 'once the task is recorded stopped the hold applies again');
  done(root);
});
