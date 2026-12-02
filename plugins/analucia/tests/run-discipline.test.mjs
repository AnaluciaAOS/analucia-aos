// ORD-0057 (OBS-255, OBS-258, OBS-251): run discipline.
//   part 1  the first card has an owner: the dispatch line, the Stop hook of a director session, the start line and the prompt line
//   part 2  never two sessions for one run, the sequence that failed, end to end
//   part 3  a preflight never asks for what the order changes, a path with a leading dot included
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cardMissing, cardMissingLine, dispatchLines } from '../lib/first-run.mjs';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { preflightStateProblems } from '../lib/order-linter.mjs';
import { catalog } from '../lib/onboarding.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (dir, args) => spawnSync(process.execPath, [AOS, ...args, '--root', dir], { encoding: 'utf8', input: '', env });
const hook = (dir, name, input) => spawnSync(process.execPath, [AOS, 'hook', name], { encoding: 'utf8', cwd: dir, env: { ...env, CLAUDE_PROJECT_DIR: dir }, input: JSON.stringify(input) });
const stop = (dir, input) => spawnSync(process.execPath, [AOS, 'check-writeback'], { encoding: 'utf8', cwd: dir, env: { ...env, CLAUDE_PROJECT_DIR: dir }, input: JSON.stringify(input) });
const agent = (session) => ({ tool: 'claude-code', session });
const es = catalog('es');

// A scratch project with `n` orders queued (ORD-0001 first).
function project(n = 1) {
  const dir = mkdtempSync(join(tmpdir(), 'aos-disc-'));
  const a = join(dir, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 1, locale: 'es' })}\n`);
  writeFileSync(logPath(dir), '');
  const files = {};
  for (let i = 1; i <= n; i += 1) {
    const id = `ORD-000${i}`;
    writeFileSync(join(a, 'orders', `${id}.md`), ['---', `id: ${id}`, 'title: T', 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 9', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
    writeFileSync(join(a, 'verify', `${id}.json`), JSON.stringify({ order: id, checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] }));
    for (const rel of [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`]) files[rel] = hashLF(readFileSync(join(dir, rel)));
    appendEvent(dir, { type: 'record.created', actor: 'director', subject: id });
    appendEvent(dir, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'draft', to: 'ready' } });
    appendEvent(dir, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'ready', to: 'queued' } });
  }
  writeFileSync(join(a, 'director.lock'), JSON.stringify({ files }));
  return dir;
}
const declareDirector = (dir, session) => assert.equal(spawnSync(process.execPath, [AOS, 'role', 'declare', 'director', '--scope', '.analucia/drafts/**', '--root', dir], { encoding: 'utf8', input: '', env: { ...env, CLAUDE_CODE_SESSION_ID: session } }).status, 0);
const proposals = (dir) => readLog(dir).events.filter((e) => e.type === 'operation.logged' && e.payload?.operation === 'run.proposed');
const finish = (dir, id, session, outcome) => {
  writeFileSync(join(dir, 'report.md'), `# r\n\nOUTCOME: ${outcome}\n`);
  return aos(dir, ['run', 'finish', id, '--outcome', outcome, '--evidence', 'report.md', '--agent', JSON.stringify(agent(session))]);
};

// ---------- part 1: the first card has an owner ----------

test('part 1 item 1: the dispatch line says who opens the first card, with and without a run open', () => {
  const dir = project();
  const next = { name: 'ORD-0001 run 1', model: 'm', effort: 'e', order: 'ORD-0001', run: 1, take: false };
  // no run open: the director opens it, and the line gives the brief command
  const line = dispatchLines({ did: [], next }, es, dir, { brief: true }).at(-1);
  assert.match(line, /^La tarjeta de la corrida 1 de ORD-0001 la abre el director: .*dispatch --brief$/);
  assert.doesNotMatch(line, /ejecutor que cierra/);
  // the command prints it as well
  const cli = aos(dir, ['dispatch']);
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout.split('\n').find((l) => /^La tarjeta|^Sigue|^El ejecutor/.test(l)) ?? cli.stdout, /^La tarjeta de la corrida 1 de ORD-0001 la abre el director: .*dispatch --brief$/);
  // a run open (another order's): the executor that ends it proposes the next one
  appendEvent(dir, { type: 'order.state_changed', actor: 'executor', subject: 'ORD-0001', payload: { from: 'queued', to: 'active' } });
  appendEvent(dir, { type: 'run.started', actor: 'executor', subject: 'ORD-0001', agent: agent('s1'), payload: { run: 1, budget: { max_minutes: 10, max_attempts: 1 } } });
  const open = dispatchLines({ did: [], next: { ...next, order: 'ORD-0002' } }, es, dir, { brief: true }).at(-1);
  assert.match(open, /El ejecutor que cierra la corrida actual la propone/);
});

test('part 1 item 2: the Stop hook of a director session refuses once while a queued order has no card, and a card clears it', () => {
  const dir = project();
  declareDirector(dir, 'dir-1');
  const first = stop(dir, { session_id: 'dir-1', hook_event_name: 'Stop', stop_hook_active: false });
  assert.equal(first.status, 2, first.stdout);
  assert.match(first.stderr, /ORD-0001 está en cola y no tiene tarjeta/);
  assert.match(first.stderr, /dispatch --brief/);
  // the same turn, continued by the hook: the turn ends
  const again = stop(dir, { session_id: 'dir-1', hook_event_name: 'Stop', stop_hook_active: true });
  assert.deepEqual([again.status, again.stderr], [0, '']);
  // a host that sends no such field: the second identical refusal is not repeated either
  const plain = project();
  declareDirector(plain, 'dir-2');
  assert.equal(stop(plain, { session_id: 'dir-2' }).status, 2);
  assert.equal(stop(plain, { session_id: 'dir-2' }).status, 0);
  // not a director: never asked
  assert.equal(stop(dir, { session_id: 'someone', stop_hook_active: false }).status, 0);
  // the card is proposed: nothing stops the turn
  assert.equal(aos(dir, ['dispatch', '--brief', '--agent', JSON.stringify(agent('dir-1'))]).status, 0);
  assert.equal(proposals(dir).length, 1);
  assert.deepEqual([stop(dir, { session_id: 'dir-1', stop_hook_active: false }).status], [0]);
});

test('part 1 item 3: the start summary and every prompt of a director session open with the order that has no card (0, 1 and 2 orders)', () => {
  const none = project(0);
  declareDirector(none, 'dir-1');
  assert.equal(cardMissing(none, readLog(none).events), null);
  assert.doesNotMatch(hook(none, 'session-start', { cwd: none, session_id: 'dir-1', source: 'resume' }).stdout, /no tiene tarjeta/);

  const one = project(1);
  declareDirector(one, 'dir-1');
  const start = hook(one, 'session-start', { cwd: one, session_id: 'dir-1', source: 'resume' }).stdout;
  assert.equal(start.split('\n')[0], 'ORD-0001 está en cola y no tiene tarjeta: ábrela ahora');
  assert.equal(cardMissingLine(es, one, readLog(one).events), 'ORD-0001 está en cola y no tiene tarjeta: ábrela ahora');
  const prompt = JSON.parse(hook(one, 'user-prompt', { cwd: one, session_id: 'dir-1', prompt: 'hola' }).stdout);
  assert.match(prompt.hookSpecificOutput.additionalContext, /^ORD-0001 está en cola y no tiene tarjeta: ábrela ahora/);
  // a session that is not the director's hears nothing of it
  assert.doesNotMatch(hook(one, 'session-start', { cwd: one, session_id: 'other', source: 'startup' }).stdout, /no tiene tarjeta/);
  assert.doesNotMatch(hook(one, 'user-prompt', { cwd: one, session_id: 'other', prompt: 'hola' }).stdout, /no tiene tarjeta/);

  // two orders: the one that is next in the queue is named; the other waits for its turn
  const two = project(2);
  declareDirector(two, 'dir-1');
  const lines = hook(two, 'session-start', { cwd: two, session_id: 'dir-1', source: 'resume' }).stdout.split('\n');
  assert.equal(lines[0], 'ORD-0001 está en cola y no tiene tarjeta: ábrela ahora');
  assert.equal(lines.filter((l) => /no tiene tarjeta/.test(l)).length, 1);

  // after the card is proposed: no line, at the start nor in the prompt
  assert.equal(aos(two, ['dispatch', '--brief']).status, 0);
  assert.equal(cardMissing(two, readLog(two).events), null);
  assert.doesNotMatch(hook(two, 'session-start', { cwd: two, session_id: 'dir-1', source: 'resume' }).stdout, /no tiene tarjeta/);
  assert.doesNotMatch(hook(two, 'user-prompt', { cwd: two, session_id: 'dir-1', prompt: 'hola' }).stdout, /no tiene tarjeta/);
});

test('part 1 item 4: the limit is written in RULES-DETAIL, and FIRMAR says it in the same line', () => {
  const plugin = fileURLToPath(new URL('..', import.meta.url));
  assert.match(readFileSync(join(plugin, 'docs', 'RULES-DETAIL.md'), 'utf8'), /with no director session open nothing opens the card/);
  for (const locale of ['en', 'es']) assert.match(catalog(locale)('sign.first_run_director', { id: 'ORD-0001' }), /ORD-0001[\s\S]*(?:nothing opens it|nada la abre)/);
});

// ---------- part 2: never two sessions for one run ----------

test('part 2: the card of the executor that ends a run is the only one; a second session on the same run is refused', () => {
  const dir = project();
  // the first session runs and ends its run with a retry left; the executor proposes the card of run 2
  assert.equal(aos(dir, ['run', 'start', 'ORD-0001', '--agent', JSON.stringify(agent('s1'))]).status, 0);
  const done = finish(dir, 'ORD-0001', 's1', 'failed');
  assert.equal(done.status, 0, done.stderr + done.stdout);
  const card = aos(dir, ['dispatch', '--brief', '--agent', JSON.stringify(agent('s1'))]);
  assert.equal(card.status, 0, card.stderr);
  assert.match(card.stdout, /^name: ORD-0001 run 2\n/);
  // the director asks for the same run: the answer is the line, and nothing is recorded
  const asked = aos(dir, ['dispatch', '--brief', '--agent', JSON.stringify(agent('director'))]);
  assert.equal(asked.status, 0);
  assert.match(asked.stdout, /^ya hay una tarjeta para ORD-0001 corrida 2, propuesta a las \d\d:\d\d: no abras otra\n$/);
  assert.equal(proposals(dir).length, 1);
  // the owner clicks: the second session starts run 2 and is live; a third one that takes it is refused
  assert.equal(aos(dir, ['run', 'start', 'ORD-0001', '--agent', JSON.stringify(agent('s2'))]).status, 0);
  appendEvent(dir, { type: 'session.start', actor: 'system', subject: null, agent: agent('s2'), payload: { session: 's2', order: null, provider: 'claude-code' } });
  const taken = aos(dir, ['run', 'take', 'ORD-0001', '--agent', JSON.stringify(agent('s3'))]);
  assert.equal(taken.status, 1);
  assert.match(taken.stderr, /E_RUN_HAS_SESSION ORD-0001 corrida 2 ya tiene sesión \(s2\): sigue en esa, no en esta/);
  assert.equal(readLog(dir).events.filter((e) => e.payload?.operation === 'run.take').length, 0);
});

// ---------- part 3: a preflight never asks for what the order changes ----------

const ORDER = (line) => ['---', 'id: ORD-0001', '---', '', '## Part 1 — Backup', '', line, '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n');
const verify = (run) => ({ preflight: [{ name: 'the backup is there', run, expect_exit: 0 }] });

test('part 3: a path with a leading dot that a part creates is caught in a preflight check (OBS-251)', () => {
  const order = ORDER('1. The part creates `.analucia/events_backup.jsonl` and `.analucia/` stays as it is.');
  const found = preflightStateProblems(order, verify('test -s .analucia/events_backup.jsonl'), 'ORD-0001');
  assert.equal(found.length, 1);
  assert.match(found[0], /E_ORDER_LINT ORD-0001: the preflight check "the backup is there" looks at \.analucia\/events_backup\.jsonl, which Part 1 changes/);
  // a check that accepts both states is not caught; a path with no dot in front still is; a sign in front is still no path
  assert.deepEqual(preflightStateProblems(order, verify('test -s .analucia/events_backup.jsonl || true'), 'ORD-0001'), []);
  assert.equal(preflightStateProblems(ORDER('The part creates `plugins/x/new.mjs`.'), verify('test -s plugins/x/new.mjs'), 'ORD-0001').length, 1);
  assert.deepEqual(preflightStateProblems(ORDER('The part creates `--flag.json` as a note.'), verify('test -s --flag.json'), 'ORD-0001'), []);
  // a path the part does not change is left alone
  assert.deepEqual(preflightStateProblems(order, verify('test -s .analucia/project.json'), 'ORD-0001'), []);
});
