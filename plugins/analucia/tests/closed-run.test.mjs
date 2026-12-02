// ORD-0052 part 2 (OBS-249): a closed run takes no new work. After `aos run finish` the session's shell writes and commits are
// refused with E_RUN_CLOSED and the one line; a push of what is already committed and every read stay allowed; `run start` and
// `run take` from the closed session are refused.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath } from '../lib/log.mjs';
import { CLOSED_RUN_LINE, shellCommits } from '../lib/background.mjs';
import { alignOutcome } from './outcome-align.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const cliEnv = { ...process.env };
delete cliEnv.CLAUDE_PROJECT_DIR;
delete cliEnv.CLAUDE_CODE_SESSION_ID;
const aosIn = (dir, args) => spawnSync(process.execPath, [AOS, ...alignOutcome(dir, args), '--root', dir], { encoding: 'utf8', input: '', env: cliEnv });

const SESSION = 'session-of-the-run';
const OTHER = 'another-session';
const agentOf = (s) => JSON.stringify({ tool: 'claude-code', session: s });
const hookIn = (dir, tool, input, session = SESSION, name = 'pre-tool-use') => spawnSync(process.execPath, [AOS, 'hook', name, '--root', dir], { encoding: 'utf8', env: cliEnv, input: JSON.stringify({ tool_name: tool, tool_input: input, session_id: session, cwd: dir, prompt: 'hello' }) });
const LINE = 'esta corrida está cerrada: la siguiente se abre desde el director';

// ORD-0001 queued, one run of SESSION started and finished (parts_cap: the order is queued again).
function closedProject({ finish = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'aos-closed-'));
  const a = join(dir, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 2, locale: 'en' })}\n`);
  writeFileSync(logPath(dir), '');
  writeFileSync(join(a, 'evidence', 'report.md'), '# r\n\n## Evidencia\n\nx\n\nOUTCOME: parts_cap\n');
  const id = 'ORD-0001';
  writeFileSync(join(a, 'orders', `${id}.md`), ['---', `id: ${id}`, 'title: T', 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 9', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  writeFileSync(join(a, 'verify', `${id}.json`), JSON.stringify({ order: id, checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] }));
  const files = {};
  for (const rel of [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`]) files[rel] = hashLF(readFileSync(join(dir, rel)));
  writeFileSync(join(a, 'director.lock'), JSON.stringify({ files }));
  appendEvent(dir, { type: 'record.created', actor: 'director', subject: id });
  appendEvent(dir, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'draft', to: 'ready' } });
  appendEvent(dir, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'ready', to: 'queued' } });
  writeFileSync(join(dir, 'notes.md'), 'x\n');
  assert.equal(aosIn(dir, ['run', 'start', id, '--agent', agentOf(SESSION)]).status, 0);
  if (finish) {
    const done = aosIn(dir, ['run', 'finish', id, '--outcome', 'parts_cap', '--evidence', '.analucia/evidence/report.md', '--agent', agentOf(SESSION)]);
    assert.equal(done.status, 0, done.stderr);
  }
  return { dir, id };
}

test('part 2 item 1: after the run closed, every shell command that writes a project file is refused with the one line', () => {
  const { dir } = closedProject();
  for (const command of [
    'echo more >> notes.md',
    'cat > notes.md <<EOF\nx\nEOF',
    'sed -i s/x/y/ notes.md',
    `node -e "require('fs').writeFileSync('notes.md','y')"`,
    'Set-Content -Path notes.md -Value x',
  ]) {
    for (const tool of ['Bash', 'PowerShell']) {
      const r = hookIn(dir, tool, { command });
      assert.equal(r.status, 2, `${tool}: ${command}`);
      assert.match(r.stderr, new RegExp(`E_RUN_CLOSED ${LINE}`));
    }
  }
  assert.equal(readFileSync(join(dir, 'notes.md'), 'utf8'), 'x\n', 'nothing was written');
});

test('part 2 item 1: after the run closed, every `git commit` is refused, with or without options before the subcommand', () => {
  const { dir } = closedProject();
  for (const command of ['git commit -m "x"', 'git commit -am x', 'git -C . commit -m x', 'git add . && git commit -m x', 'git -c user.name=a commit -m x']) {
    const r = hookIn(dir, 'Bash', { command });
    assert.equal(r.status, 2, command);
    assert.match(r.stderr, new RegExp(`E_RUN_CLOSED ${LINE}`), command);
  }
});

test('part 2 item 1: a push of what is already committed, git status, git log and reads stay allowed', () => {
  const { dir } = closedProject();
  for (const command of ['git push origin main', 'git push -u origin ord-0052-x', 'git status', 'git log --oneline -5', 'git diff', 'git log --grep commit', 'cat notes.md', 'ls -la', 'node --test tests/x.test.mjs', 'echo hi']) {
    assert.equal(hookIn(dir, 'Bash', { command }).status, 0, command);
  }
  assert.equal(hookIn(dir, 'Read', { file_path: join(dir, 'notes.md') }).status, 0);
  assert.equal(hookIn(dir, 'Grep', { pattern: 'x' }).status, 0);
});

test('part 2 item 1: another session, and the same session before it closed, are not held', () => {
  const { dir } = closedProject();
  assert.equal(hookIn(dir, 'Bash', { command: 'git commit -m x' }, OTHER).status, 0, 'another session');
  const open = closedProject({ finish: false });
  assert.equal(hookIn(open.dir, 'Bash', { command: 'git commit -m x' }).status, 0, 'the run is still open');
  assert.doesNotMatch(hookIn(open.dir, 'Bash', { command: 'git status' }).stderr, /E_RUN_CLOSED/, 'the run is still open');
});

test('part 2 item 1: the commit reader sees a commit and nothing else', () => {
  for (const c of ['git commit', 'git  commit -m "a; b"', 'git.exe commit', 'git -C C:/p commit -m x', 'git add -A; git commit']) assert.equal(shellCommits(c), true, c);
  for (const c of ['git status', 'git log --grep=commit', 'git push', 'git show HEAD', 'echo commit', 'git config alias.ci commit', 'git diff --stat']) assert.equal(shellCommits(c), false, c);
});

test('part 2 item 2: `run start` and `run take` from the closed session are refused with E_RUN_CLOSED and the one line', () => {
  const { dir, id } = closedProject();
  const start = aosIn(dir, ['run', 'start', id, '--agent', agentOf(SESSION)]);
  assert.equal(start.status, 1);
  assert.match(start.stderr, new RegExp(`E_RUN_CLOSED ${LINE}`));
  // the next run opens in its own session; the closed one then tries to take it
  assert.equal(aosIn(dir, ['run', 'start', id, '--agent', agentOf(OTHER)]).status, 0);
  const take = aosIn(dir, ['run', 'take', id, '--agent', agentOf(SESSION)]);
  assert.equal(take.status, 1);
  assert.match(take.stderr, new RegExp(`E_RUN_CLOSED ${LINE}`));
  assert.equal(CLOSED_RUN_LINE, LINE);
});

test('part 2 item 3 (OBS-249 regression): a wake-up after the run closed is answered with the one line and nothing is written', () => {
  const { dir } = closedProject();
  const wake = hookIn(dir, 'x', {}, SESSION, 'user-prompt');
  assert.equal(wake.status, 0);
  assert.ok(wake.stdout.includes(LINE), wake.stdout);
  // the model, woken, tries to write a report, a note and a commit: each one is refused
  assert.equal(hookIn(dir, 'Write', { file_path: join(dir, 'woke-up.md'), content: 'x' }).status, 2);
  assert.equal(hookIn(dir, 'Bash', { command: 'echo woke > woke-up.md' }).status, 2);
  assert.equal(hookIn(dir, 'Bash', { command: 'git commit -m "after the close"' }).status, 2);
  assert.equal(existsSync(join(dir, 'woke-up.md')), false, 'nothing was written');
});
