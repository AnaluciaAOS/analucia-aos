// ORD-0050 part 7 (OBS-232, OBS-233, OBS-234, OBS-242): sessions are locked in the code. Handover by the context threshold
// (told once; above it the director's draft writes are refused until the handover exists; unreadable figures refuse
// nothing), a new director session starts from it, names come only from what a session declared, old sessions are
// listed for archive, a run that waits for the owner lets the turn end, and the Stop hook never repeats itself.
// (The branch deletion of part 6 has its test at the end of this file.)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { replay } from '../lib/state.mjs';
import { sessionName } from '../lib/session-names.mjs';
import { staleSessions } from '../lib/sessions.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args, input = '', session = null) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8', input, env: { ...env, ...(session ? { CLAUDE_CODE_SESSION_ID: session } : {}) } });
const hook = (root, name, payload) => aos(root, ['hook', name], JSON.stringify(payload));
const git = (cwd, args) => spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8', env });

function project(extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-sessions-'));
  for (const d of ['drafts', 'orders', 'verify', 'evidence', 'views']) mkdirSync(join(root, '.analucia', d), { recursive: true });
  writeFileSync(join(root, '.analucia', 'project.json'), `${JSON.stringify({ wip_limit: 1, locale: 'en', ...extra })}\n`);
  writeFileSync(logPath(root), '');
  return root;
}
const declare = (root, role, session, ts) => appendEvent(root, { type: 'role.declared', actor: role, subject: null, agent: { tool: 'claude-code', session }, payload: { role, ...(role === 'director' ? { scope: ['.analucia/drafts/**'] } : {}) } }, ts ? { now: new Date(ts) } : {});
const transcript = (root, tokens, name = 't.jsonl') => {
  const p = join(root, name);
  writeFileSync(p, `${JSON.stringify({ type: 'user', message: { content: 'hi' } })}\n${JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 10, cache_read_input_tokens: tokens - 10, cache_creation_input_tokens: 0, output_tokens: 5 } } })}\n`);
  return p;
};
const prompt = (root, session, tp) => hook(root, 'user-prompt', { session_id: session, prompt: 'continue', transcript_path: tp, hook_event_name: 'UserPromptSubmit' });
const draftWrite = (root, session, tp) => hook(root, 'pre-tool-use', { session_id: session, tool_name: 'Write', tool_input: { file_path: join(root, '.analucia', 'drafts', 'draft-x.md'), content: 'x' }, transcript_path: tp, cwd: root });
const ctx = (r) => (r.stdout.trim() ? JSON.parse(r.stdout.trim().split('\n').at(-1)).hookSpecificOutput.additionalContext ?? '' : '');

test('the threshold message is said once; above it a director\'s draft write is refused until the handover exists; unreadable figures refuse nothing', () => {
  const root = project(); // handover_at 70 by default, window 200000
  declare(root, 'director', 'sd');
  assert.equal(ctx(prompt(root, 'sd', transcript(root, 100000))), '', '50%: nothing said');
  assert.match(ctx(prompt(root, 'sd', transcript(root, 150000))), /context is at 75%.*aos handover/);
  assert.equal(ctx(prompt(root, 'sd', transcript(root, 152000))), '', 'said once');
  assert.equal(draftWrite(root, 'sd', transcript(root, 150000)).status, 0, '75%: not yet refused (needs 85%)');
  const refused = draftWrite(root, 'sd', transcript(root, 180000));
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /E_HANDOVER.*aos handover --notes/);
  // Unreadable figures: nothing refused, and the director status says the measure is missing.
  assert.equal(draftWrite(root, 'sd', join(root, 'missing.jsonl')).status, 0);
  prompt(root, 'sd', join(root, 'missing.jsonl'));
  assert.match(aos(root, ['status', '--director']).stdout, /measure .* is missing/);
  // The handover lifts it, for this session only.
  const h = aos(root, ['handover'], '', 'sd');
  assert.equal(h.status, 0, h.stderr);
  assert.match(h.stdout, /open a new session/i);
  assert.equal(draftWrite(root, 'sd', transcript(root, 180000)).status, 0);
  declare(root, 'director', 'other');
  assert.equal(draftWrite(root, 'other', transcript(root, 180000)).status, 2, 'another session has its own handover to write');
  // The threshold is the project\'s.
  const low = project({ handover_at: 30 });
  declare(low, 'director', 'sd');
  assert.match(ctx(prompt(low, 'sd', transcript(low, 70000))), /threshold is 30%/);
});

test('an executor with a run open is asked once for the handoff at the threshold', () => {
  const root = project();
  writeFileSync(join(root, '.analucia', 'orders', 'ORD-0001.md'), ['---', 'id: ORD-0001', 'title: T', 'kind: fix', 'created: 2026-11-24', 'budget_max_minutes: 30', 'budget_max_attempts: 3', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  for (const [type, payload] of [['record.created', undefined], ['order.state_changed', { from: 'draft', to: 'ready' }], ['order.state_changed', { from: 'ready', to: 'queued' }]]) appendEvent(root, { type, actor: 'director', subject: 'ORD-0001', ...(payload ? { payload } : {}) });
  assert.equal(aos(root, ['run', 'start', 'ORD-0001'], '', 'sx').status, 0);
  assert.match(ctx(prompt(root, 'sx', transcript(root, 150000))), /aos run handoff/);
  assert.equal(ctx(prompt(root, 'sx', transcript(root, 160000))), '');
});

test('the handover is built from the state, and a new director session prints it once and records that it read it', () => {
  const root = project();
  declare(root, 'director', 'old');
  writeFileSync(join(root, 'notes.md'), 'The banner order waits for the owner\'s words about the colour.\n');
  assert.equal(aos(root, ['handover', '--notes', 'notes.md'], '', 'old').status, 0);
  const text = readFileSync(join(root, '.analucia', 'views', 'director-handover.md'), 'utf8');
  for (const h of ['## State (from the tool)', '### Drafts', '### What the owner must do next', '## Notes of the outgoing director', '## Read to start, and nothing else']) assert.ok(text.includes(h), h);
  assert.match(text, /banner order waits/);
  assert.match(text, /Open a new session for the director/);
  const d = aos(root, ['role', 'declare', 'director', '--scope', '.analucia/drafts/**'], '', 'new');
  assert.equal(d.status, 0, d.stderr);
  assert.match(d.stdout, /banner order waits/);
  assert.equal(readLog(root).events.filter((e) => e.payload?.operation === 'handover.read').length, 1);
  const again = aos(root, ['role', 'declare', 'director', '--scope', '.analucia/drafts/**'], '', 'newer');
  assert.doesNotMatch(again.stdout, /banner order waits/, 'read once');
});

test('names come only from what a session declared: no default executor, a run name flat, a resumed director keeps its name', () => {
  const root = project();
  const start = (s, source = 'startup') => hook(root, 'session-start', { session_id: s, source, cwd: root });
  start('a');
  assert.deepEqual(readLog(root).events.filter((e) => e.type === 'role.declared'), [], 'the start hook declares nothing');
  const base = root.split(/[\\/]/).at(-1);
  assert.equal(sessionName(root, 'a'), `${base} (sin rol)`);
  const titled = hook(root, 'session-name', { session_id: 'a', hook_event_name: 'SessionStart', session_title: '' });
  assert.match(titled.stdout, new RegExp(`${base} \\(sin rol\\)`));
  declare(root, 'executor', 'a');
  assert.equal(sessionName(root, 'a'), `EJECUTOR ${base}`);
  declare(root, 'director', 'd');
  start('d', 'resume');
  assert.equal(sessionName(root, 'd'), `DIRECTOR ${base}`);
  assert.equal(readLog(root).events.filter((e) => e.type === 'role.declared' && e.agent?.session === 'd').length, 1, 'a resume declares nothing');
  // A run is a session of its own, named flat; `aos run start` is its declaration.
  writeFileSync(join(root, '.analucia', 'orders', 'ORD-0001.md'), ['---', 'id: ORD-0001', 'title: T', 'kind: fix', 'created: 2026-11-24', 'budget_max_minutes: 30', 'budget_max_attempts: 3', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  for (const [type, payload] of [['record.created', undefined], ['order.state_changed', { from: 'draft', to: 'ready' }], ['order.state_changed', { from: 'ready', to: 'queued' }]]) appendEvent(root, { type, actor: 'director', subject: 'ORD-0001', ...(payload ? { payload } : {}) });
  assert.equal(aos(root, ['run', 'start', 'ORD-0001'], '', 'r1').status, 0);
  assert.equal(sessionName(root, 'r1'), 'ORD-0001 run 1');
  assert.equal(replay(readLog(root).events).orders['ORD-0001'].runs, 1);
  assert.ok(readLog(root).events.some((e) => e.type === 'role.declared' && e.agent?.session === 'r1' && e.payload.role === 'executor'));
});

test('aos sessions --stale lists, in one block, the sessions of a closed order and the old ones that never ended; the resume shows only their count', () => {
  const root = project();
  const at = (iso) => ({ now: new Date(iso) });
  appendEvent(root, { type: 'session.start', actor: 'system', subject: null, agent: { tool: 'claude-code', session: 'old' }, payload: { session: 'old', order: null, provider: 'claude-code', source: 'startup' } }, at('2026-11-10T10:00:00-05:00'));
  appendEvent(root, { type: 'session.start', actor: 'system', subject: null, agent: { tool: 'claude-code', session: 'fresh' }, payload: { session: 'fresh', order: null, provider: 'claude-code', source: 'startup' } });
  const stale = staleSessions(root, readLog(root).events, { now: new Date() });
  assert.deepEqual(stale.map((s) => s.session), ['old']);
  const r = aos(root, ['sessions', '--stale']);
  assert.match(r.stdout, /puedes archivarlas \(1 sesión/);
  assert.match(r.stdout, /2026-11-10/);
  assert.equal(aos(root, ['sessions']).status, 2);
  const start = hook(root, 'session-start', { session_id: 'z', source: 'startup', cwd: root });
  assert.match(start.stdout, /\d+ interrupted session\(s\): "aos sessions --stale"/);
  assert.doesNotMatch(start.stdout, /interrupted: session old/);
});

test('ORD-0068 part 2: a session that declared no role and started no run is listed when it ended or is silent for a day; one with an open run never is', () => {
  const root = project();
  const ev = (type, session, iso) => appendEvent(root, { type, actor: 'system', subject: null, agent: { tool: 'claude-code', session }, payload: { session, order: null, provider: 'claude-code' } }, iso ? { now: new Date(iso) } : {});
  ev('session.start', 'gone');
  ev('session.end', 'gone');
  ev('session.start', 'silent', '2026-11-10T10:00:00-05:00');
  ev('session.start', 'recent');
  ev('session.start', 'holder', '2026-11-10T10:00:00-05:00');
  appendEvent(root, { type: 'run.started', actor: 'executor', subject: 'ORD-0009', agent: { tool: 'claude-code', session: 'holder' }, payload: { run: 1 } }, { now: new Date('2026-11-10T10:05:00-05:00') });
  ev('session.start', 'roled');
  declare(root, 'executor', 'roled');
  ev('session.end', 'roled');
  const stale = staleSessions(root, readLog(root).events);
  assert.deepEqual(stale.map((s) => [s.session, s.why]).sort(), [['gone', 'never declared a role'], ['silent', 'never declared a role']]);
});

test('a run that waits for the owner: the turn may end, ESTADO shows it, the dispatcher proposes nothing, wip_limit ignores it, and it continues', () => {
  const root = project();
  const order = (id) => writeFileSync(join(root, '.analucia', 'orders', `${id}.md`), ['---', `id: ${id}`, 'title: T', 'kind: fix', 'created: 2026-11-24', 'budget_max_minutes: 30', 'budget_max_attempts: 3', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  for (const id of ['ORD-0001', 'ORD-0002']) {
    order(id);
    for (const [type, payload] of [['record.created', undefined], ['order.state_changed', { from: 'draft', to: 'ready' }], ['order.state_changed', { from: 'ready', to: 'queued' }]]) appendEvent(root, { type, actor: 'director', subject: id, ...(payload ? { payload } : {}) });
  }
  assert.equal(aos(root, ['run', 'start', 'ORD-0001'], '', 'sx').status, 0);
  const stop = () => hook(root, 'check-writeback', { session_id: 'sx', hook_event_name: 'Stop', cwd: root });
  // Without the wait, the stop is refused, once; the same message again lets the turn end (never the same twice in a row).
  assert.equal(aos(root, ['check-writeback'], JSON.stringify({ session_id: 'sx', cwd: root })).status, 2);
  assert.equal(aos(root, ['check-writeback'], JSON.stringify({ session_id: 'sx', cwd: root })).status, 0, 'the same message twice: the second time the turn ends');
  assert.equal(aos(root, ['run', 'wait', 'ORD-0001'], '', 'sx').status, 2, 'usage: --for is needed');
  assert.equal(aos(root, ['run', 'wait', 'ORD-0002', '--for', 'x'], '', 'sx').status, 1, 'no open run');
  const w = aos(root, ['run', 'wait', 'ORD-0001', '--for', 'sign in to the hosting page'], '', 'sx');
  assert.equal(w.status, 0, w.stderr);
  const o = replay(readLog(root).events).orders['ORD-0001'];
  assert.equal(o.state, 'active', 'the order stays active');
  const end = aos(root, ['check-writeback'], JSON.stringify({ session_id: 'sx', cwd: root }));
  assert.equal(end.status, 0);
  assert.match(end.stdout, /waits for the owner: sign in to the hosting page/);
  assert.doesNotMatch(end.stdout + end.stderr, /run finish/, 'never asks to finish the run');
  assert.equal(aos(root, ['check-writeback'], JSON.stringify({ session_id: 'sx', cwd: root })).stdout.trim(), '', 'said once');
  assert.match(aos(root, ['status', '--owner']).stdout, /ORD-0001 waits for your step: sign in to the hosting page/);
  // The dispatcher proposes no run for it, and a second order may become active though wip_limit is 1.
  const d = aos(root, ['dispatch', '--brief']);
  assert.doesNotMatch(d.stdout, /ORD-0001 run/);
  assert.equal(aos(root, ['run', 'start', 'ORD-0002'], '', 'sy').status, 0, 'a waiting run does not count for wip_limit');
  const c = aos(root, ['run', 'continue', 'ORD-0001'], '', 'sx');
  assert.equal(c.status, 0, c.stderr);
  assert.equal(replay(readLog(root).events).orders['ORD-0001'].waiting, null);
  assert.equal(aos(root, ['run', 'continue', 'ORD-0001'], '', 'sx').status, 1, 'nothing to continue');
  void stop;
});

// Part 6, item 3 (OBS-234): after FIRMAR closed an order and its merge is on main and pushed, FIRMAR deletes that order's branch.
test('FIRMAR deletes the branch of a closed order once its merge is on main and pushed, and never one whose commits are not all on main', async () => {
  const { deleteOrderBranch } = await import('../lib/branches.mjs');
  const root = mkdtempSync(join(tmpdir(), 'aos-branches-'));
  const bare = mkdtempSync(join(tmpdir(), 'aos-branches-bare-'));
  git(bare, ['init', '-q', '--bare']);
  git(root, ['init', '-q', '-b', 'main']);
  writeFileSync(join(root, 'a.txt'), 'a\n');
  git(root, ['add', '-A']); git(root, ['commit', '-q', '-m', 'base']);
  git(root, ['remote', 'add', 'origin', bare]);
  git(root, ['push', '-q', '--no-verify', '-u', 'origin', 'main']);
  git(root, ['checkout', '-q', '-b', 'ord-0001-x']);
  writeFileSync(join(root, 'b.txt'), 'b\n');
  git(root, ['add', '-A']); git(root, ['commit', '-q', '-m', 'work']);
  git(root, ['push', '-q', '--no-verify', '-u', 'origin', 'ord-0001-x']);
  git(root, ['checkout', '-q', '-b', 'ord-0002-y']);
  writeFileSync(join(root, 'c.txt'), 'c\n');
  git(root, ['add', '-A']); git(root, ['commit', '-q', '-m', 'unmerged work']);
  git(root, ['checkout', '-q', 'main']);
  git(root, ['merge', '-q', '--ff-only', 'ord-0001-x']);
  git(root, ['push', '-q', '--no-verify', 'origin', 'main']);
  const lines = [];
  const done = deleteOrderBranch(root, 'ORD-0001', { out: (s) => lines.push(s) });
  assert.equal(done.deleted, 'ord-0001-x');
  assert.equal(git(root, ['branch', '--list', 'ord-0001-x']).stdout.trim(), '');
  assert.equal(git(bare, ['branch', '--list', 'ord-0001-x']).stdout.trim(), '', 'deleted on origin too');
  assert.match(lines.join('\n'), /deleted the branch ord-0001-x/);
  const kept = deleteOrderBranch(root, 'ORD-0002', { out: (s) => lines.push(s) });
  assert.equal(kept.deleted, null);
  assert.match(lines.join('\n'), /ord-0002-y .*not all on main/);
  assert.notEqual(git(root, ['branch', '--list', 'ord-0002-y']).stdout.trim(), '');
  assert.ok(existsSync(join(root, 'a.txt')));
});
