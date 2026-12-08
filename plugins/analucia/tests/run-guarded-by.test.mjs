// ORD-0068 part 3 (OBS-264, OBS-284, OBS-285): a run records what guarded it, and `aos run handoff` releases the run
// and prints the card of the take.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compactNote, sessionStart } from '../lib/guards.mjs';
import { runStart, runTake } from '../lib/lifecycle.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { pluginVersion } from '../lib/update.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const baseEnv = { ...process.env };
delete baseEnv.CLAUDE_PROJECT_DIR;
delete baseEnv.CLAUDE_CODE_SESSION_ID;
const aos = (root, args, session) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8', input: '', env: session ? { ...baseEnv, CLAUDE_CODE_SESSION_ID: session } : baseEnv });
const agent = (session) => ({ tool: 'claude-code', session });
const ID = 'ORD-0001';

// A queued order; `copy` is the version of the repository's own copy of the plugin (null: no copy).
function project(copy = null) {
  const root = mkdtempSync(join(tmpdir(), 'aos-guarded-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), '{"wip_limit":1,"locale":"en"}\n');
  writeFileSync(logPath(root), '');
  writeFileSync(join(a, 'orders', `${ID}.md`), ['---', `id: ${ID}`, 'title: T', 'kind: fix', 'created: 2026-12-01', 'budget_max_minutes: 30', 'budget_max_attempts: 3', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  if (copy) {
    mkdirSync(join(root, 'plugins', 'analucia', '.claude-plugin'), { recursive: true });
    writeFileSync(join(root, 'plugins', 'analucia', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'analucia', version: copy }));
  }
  appendEvent(root, { type: 'record.created', actor: 'director', subject: ID });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'ready', to: 'queued' } });
  return root;
}
const startSession = (root, session) => sessionStart(root, { session_id: session, source: 'startup' });
const runStarted = (root) => readLog(root).events.find((e) => e.type === 'run.started');

test('session start records the version its hooks run from', () => {
  const root = project();
  startSession(root, 'one');
  const e = readLog(root).events.filter((x) => x.payload?.operation === 'session.version');
  assert.equal(e.length, 1);
  assert.deepEqual(e[0].payload, { operation: 'session.version', session: 'one', version: pluginVersion() });
});

test('a hooks version older than the copy warns and is recorded, at run start and at run take', () => {
  const root = project('99.0.0');
  startSession(root, 'one');
  const r = aos(root, ['run', 'start', ID], 'one');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^Note: the locks of this session are those of the older plugin ${pluginVersion()} \\(the copy in this repository is 99\\.0\\.0\\); ACTUALIZAR brings the new ones\\.$`, 'm'));
  assert.deepEqual(runStarted(root).payload.guarded_by, { hooks: pluginVersion(), repo: '99.0.0' });
  assert.equal(aos(root, ['run', 'handoff', ID, '--next', 'x'], 'one').status, 0);
  startSession(root, 'two');
  const take = aos(root, ['run', 'take', ID], 'two');
  assert.match(take.stdout, /older plugin/);
  assert.deepEqual(readLog(root).events.find((e) => e.payload?.operation === 'run.take').payload.guarded_by, { hooks: pluginVersion(), repo: '99.0.0' });
});

test('an equal version says nothing; with no repository copy nothing is said', () => {
  for (const root of [project(pluginVersion()), project()]) {
    startSession(root, 'one');
    const r = aos(root, ['run', 'start', ID], 'one');
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /older plugin|this session is written by/);
    assert.equal('guarded_by' in runStarted(root).payload, false);
  }
});

test('the handoff prints the card of the take once, and records it as proposed', () => {
  const root = project();
  startSession(root, 'one');
  runStart(root, ID, { agent: agent('one') });
  const r = aos(root, ['run', 'handoff', ID, '--next', 'part 2'], 'one');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^name: ORD-0001 run 1\nmodel: \S+\neffort: \S+$/m);
  assert.match(r.stdout, /Your first command: .* run take ORD-0001$/m);
  const recorded = () => readLog(root).events.filter((e) => ['run.handoff', 'run.proposed'].includes(e.payload?.operation));
  assert.deepEqual(recorded().map((e) => e.payload), [
    { operation: 'run.handoff', run: 1, session: 'one' },
    { operation: 'run.proposed', order: ID, run: 1, take: true, session: 'one' },
  ]);
  const again = aos(root, ['run', 'handoff', ID, '--next', 'part 2'], 'one');
  assert.equal(again.status, 0, again.stderr);
  assert.doesNotMatch(again.stdout, /^name: /m);
  assert.match(again.stdout, /ya hay una tarjeta para ORD-0001 corrida 1/);
  assert.equal(recorded().length, 2);
});

test('after the command another session takes the run while the old one is live, and a third is refused', () => {
  const root = project();
  startSession(root, 'one');
  runStart(root, ID, { agent: agent('one') });
  assert.throws(() => runTake(root, ID, { agent: agent('two') }), (x) => x.code === 'E_RUN_HAS_SESSION');
  assert.equal(aos(root, ['run', 'handoff', ID, '--next', 'x'], 'two').status, 1, 'only the owner lets go of a live run');
  assert.equal(aos(root, ['run', 'handoff', ID, '--next', 'x'], 'one').status, 0);
  assert.doesNotMatch(startSession(root, 'two'), /ya tiene sesión/);
  assert.equal(runTake(root, ID, { agent: agent('two') }).taken, true);
  assert.throws(() => runTake(root, ID, { agent: agent('three') }), (x) => x.code === 'E_RUN_HAS_SESSION');
  assert.match(startSession(root, 'three'), /ya tiene sesión/);
});

test("after the PreCompact hook's own handoff the take is refused as before", () => {
  const root = project();
  startSession(root, 'one');
  runStart(root, ID, { agent: agent('one') });
  assert.match(compactNote(root, { session_id: 'one', hook_event_name: 'PreCompact' }), /The handoff was written/);
  assert.throws(() => runTake(root, ID, { agent: agent('two') }), (x) => x.code === 'E_RUN_HAS_SESSION');
});
