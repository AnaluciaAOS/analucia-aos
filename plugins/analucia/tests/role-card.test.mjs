// ORD-0068 part 1 (OBS-277, OBS-282, OBS-281): one current director, a card per role, and the launcher line in each card
// and in the start summary.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { catalog } from '../lib/onboarding.mjs';
import { currentDirector, roleCard } from '../lib/session-names.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const baseEnv = { ...process.env };
delete baseEnv.CLAUDE_PROJECT_DIR;
delete baseEnv.CLAUDE_CODE_SESSION_ID;
const run = (root, args, session, input = '') => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8', input, env: session ? { ...baseEnv, CLAUDE_CODE_SESSION_ID: session } : baseEnv });
const hook = (root, name, session, extra = {}) => run(root, ['hook', name], undefined, JSON.stringify({ session_id: session, cwd: root, ...extra }));
const LAUNCHERS = /The owner only double-clicks the launchers; main is published by FIRMAR; never ask the owner to type or paste a command, git included\./;

function project() {
  const root = mkdtempSync(join(tmpdir(), 'aos-role-'));
  mkdirSync(join(root, '.analucia', 'orders'), { recursive: true });
  writeFileSync(join(root, '.analucia', 'project.json'), '{"wip_limit":1,"locale":"en","project_code":"DEMO"}\n');
  writeFileSync(logPath(root), '');
  return root;
}
const start = (root, session) => appendEvent(root, { type: 'session.start', actor: 'system', subject: null, agent: { tool: 'claude-code', session }, payload: { session, order: null, provider: 'claude-code' } }, { now: new Date('2026-12-01T10:00:00Z') });
const declare = (root, session) => run(root, ['role', 'declare', 'director', '--scope', '.analucia/drafts/**'], session);
const context = (r) => (r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext ?? '' : '');

test('the second director is named the first; status names the current one; the replaced one is told once', () => {
  const root = project();
  start(root, 'first');
  const one = declare(root, 'first');
  assert.equal(one.status, 0, one.stderr);
  assert.doesNotMatch(one.stdout, /Declared director before/);
  assert.equal(context(hook(root, 'user-prompt', 'first', { prompt: 'hello' })).includes('replaced'), false, 'the only director is told nothing');
  start(root, 'second');
  const two = declare(root, 'second');
  assert.match(two.stdout, /^Declared director before and not ended: DIRECTOR DEMO, started 2026-12-01 \(session first\)\. .*archived\.$/m);
  assert.equal(currentDirector(readLog(root).events).session, 'second');
  assert.match(run(root, ['status', '--director']).stdout, /^current director: DIRECTOR DEMO \(session second\), declared \d{4}-\d\d-\d\d\.$/m);
  assert.match(context(hook(root, 'user-prompt', 'first', { prompt: 'go on' })), /this session was replaced as director by DIRECTOR DEMO \(session second\)/);
  assert.doesNotMatch(context(hook(root, 'user-prompt', 'first', { prompt: 'and again' })), /replaced as director/, 'told once');
  assert.doesNotMatch(context(hook(root, 'user-prompt', 'second', { prompt: 'x' })), /replaced as director/, 'the current one is not told');
});

test('a director that ended is not named', () => {
  const root = project();
  start(root, 'first');
  declare(root, 'first');
  appendEvent(root, { type: 'session.end', actor: 'system', subject: null, agent: { tool: 'claude-code', session: 'first' }, payload: { session: 'first', order: null, provider: 'claude-code', reason: 'other' } });
  assert.doesNotMatch(declare(root, 'second').stdout, /Declared director before/);
});

test('each role prints its card of 3 to 5 lines with the launcher line', () => {
  const root = project();
  for (const role of ['director', 'executor', 'advisor']) {
    const lines = roleCard(catalog('en'), role, 'aos next');
    assert.ok(lines.length >= 3 && lines.length <= 5, role);
    const r = role === 'director' ? declare(root, `s-${role}`) : run(root, ['role', 'declare', role], `s-${role}`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^Your role, ${role}:`, 'm'));
    assert.match(r.stdout, /^Next step: .* next$/m);
    assert.match(r.stdout, LAUNCHERS);
  }
  assert.deepEqual(readLog(root).events.filter((e) => e.type === 'role.declared').map((e) => e.payload.role), ['director', 'executor'], 'an advisor is not a role of the log');
  assert.match(roleCard(catalog('es'), 'executor', 'x').join('\n'), /El dueño solo hace doble clic en los lanzadores/);
});

test('the declaration made by run start and run take prints the executor card; the start summary carries the launcher line', () => {
  const root = project();
  writeFileSync(join(root, '.analucia', 'orders', 'DEMO-0001.md'), ['---', 'id: DEMO-0001', 'title: T', 'kind: fix', 'created: 2026-12-01', 'budget_max_minutes: 30', 'budget_max_attempts: 3', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: 'DEMO-0001' });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'DEMO-0001', payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'DEMO-0001', payload: { from: 'ready', to: 'queued' } });
  const r = run(root, ['run', 'start', 'DEMO-0001'], 'worker');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Your role, executor:/m);
  assert.match(r.stdout, LAUNCHERS);
  appendEvent(root, { type: 'session.end', actor: 'system', subject: null, agent: { tool: 'claude-code', session: 'worker' }, payload: { session: 'worker', order: null, provider: 'claude-code', reason: 'other' } });
  const take = run(root, ['run', 'take', 'DEMO-0001'], 'next-worker');
  assert.equal(take.status, 0, take.stderr);
  assert.match(take.stdout, /^Your role, executor:/m);
  assert.doesNotMatch(run(root, ['run', 'take', 'DEMO-0001'], 'next-worker').stdout, /Your role/, 'declared once');
  assert.match(hook(root, 'session-start', 'fresh', { source: 'startup' }).stdout, LAUNCHERS);
});
