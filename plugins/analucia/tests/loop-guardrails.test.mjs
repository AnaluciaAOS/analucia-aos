// ORD-0051 part 6: guardrails on the loop itself. This file holds, so far, the lock of item 7 (the shell-write lock
// covers the interpreters); the other items of part 6 add their cases here.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CYCLE_CAP, dispatch, planNext } from '../lib/dispatch.mjs';
import { sendBackForRework } from '../lib/lifecycle.mjs';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath } from '../lib/log.mjs';
import { shellWritesProject } from '../lib/executor-lane.mjs';
import { readFileSync } from 'node:fs';
import { alignOutcome } from './outcome-align.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const cliEnv = { ...process.env };
delete cliEnv.CLAUDE_PROJECT_DIR;
delete cliEnv.CLAUDE_CODE_SESSION_ID;
const aosIn = (dir, args) => spawnSync(process.execPath, [AOS, ...alignOutcome(dir, args), '--root', dir], { encoding: 'utf8', input: '', env: cliEnv });

const root = mkdtempSync(join(tmpdir(), 'aos-guard-'));
mkdirSync(join(root, 'lib'), { recursive: true });
writeFileSync(join(root, 'lib', 'a.mjs'), 'x\n');
writeFileSync(join(root, 'notes.md'), 'x\n');
const writes = (cmd) => shellWritesProject(root, cmd).length > 0;

test('after 3 review-and-fix cycles the dispatcher proposes no further run, and says why', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aos-cap-'));
  const a = join(dir, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 2, locale: 'en' })}\n`);
  writeFileSync(logPath(dir), '');
  writeFileSync(join(a, 'evidence', 'report.md'), '# r\n\n## Evidencia\n\nx\n\nOUTCOME: done\n');
  const id = 'ORD-0001';
  writeFileSync(join(a, 'orders', `${id}.md`), ['---', `id: ${id}`, 'title: T', 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 9', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  writeFileSync(join(a, 'verify', `${id}.json`), JSON.stringify({ order: id, checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] }));
  const files = {};
  for (const rel of [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`]) files[rel] = hashLF(readFileSync(join(dir, rel)));
  writeFileSync(join(a, 'director.lock'), JSON.stringify({ files }));
  appendEvent(dir, { type: 'record.created', actor: 'director', subject: id });
  appendEvent(dir, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'draft', to: 'ready' } });
  appendEvent(dir, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'ready', to: 'queued' } });
  for (let cycle = 1; cycle <= CYCLE_CAP; cycle++) {
    assert.equal(planNext(dir).action, 'session', `cycle ${cycle}: a run is proposed`);
    assert.equal(aosIn(dir, ['run', 'start', id]).status, 0);
    assert.equal(aosIn(dir, ['run', 'finish', id, '--outcome', 'done', '--evidence', '.analucia/evidence/report.md']).status, 0);
    sendBackForRework(dir, id, { isTTY: true, note: `the owner found a problem in cycle ${cycle}` });
  }
  const plan = planNext(dir);
  assert.equal(plan.action, 'cap');
  assert.equal(plan.cycles, CYCLE_CAP);
  assert.equal(dispatch(dir).stopped, 'cap');
  const out = aosIn(dir, ['dispatch', '--brief']);
  assert.match(out.stdout, /3 cycles without converging: rethink the order/);
});

test('the three shell writes of ORD-0050 run 2 are refused: cat >>, a python -c replace and sed -i.bak', () => {
  assert.equal(writes("cat >> notes.md <<'EOF'\nmore\nEOF"), true);
  assert.equal(writes(`python -c "import pathlib; p=pathlib.Path('lib/a.mjs'); p.write_text(p.read_text().replace('x','y'))"`), true);
  assert.equal(writes("sed -i.bak 's/x/y/' lib/a.mjs"), true);
});

test('a papercut is appended with its four fields and nothing else in the file changes; the file is in one of three places', () => {
  const fields = { tried: 'to run a check', expected: 'a pass', happened: 'a raw grep refused', fix: 'name the library check in the refusal' };
  const mk = (project) => {
    const d = mkdtempSync(join(tmpdir(), 'aos-pc-'));
    mkdirSync(join(d, '.analucia'), { recursive: true });
    writeFileSync(join(d, '.analucia', 'project.json'), `${JSON.stringify(project)}\n`);
    return d;
  };
  const add = (d, extra = []) => aosIn(d, ['papercut', 'add', '--tried', fields.tried, '--expected', fields.expected, '--happened', fields.happened, '--fix', fields.fix, ...extra]);
  // 1. the default place
  const d1 = mk({});
  assert.equal(add(d1, ['--order', 'ORD-0051']).status, 0);
  const f1 = join(d1, '.analucia', 'papercuts.md');
  const first = readFileSync(f1, 'utf8');
  assert.match(first, /ORD-0051/);
  for (const v of Object.values(fields)) assert.ok(first.includes(v), v);
  assert.equal(add(d1).status, 0);
  const second = readFileSync(f1, 'utf8');
  assert.ok(second.startsWith(first), 'only appended: the earlier text is untouched');
  assert.equal((second.match(/^## /gm) ?? []).length, 2);
  // 2. the folder of the release_denylist file
  const d2 = mk({ release_denylist: '../lab-x/denylist.txt' });
  assert.equal(add(d2).status, 0);
  assert.ok(readFileSync(join(d2, '..', 'lab-x', 'PAPERCUTS.md'), 'utf8').includes(fields.happened));
  // 3. the key `papercuts`
  const d3 = mk({ papercuts: 'notes/cuts.md', release_denylist: '../lab-y/denylist.txt' });
  assert.equal(add(d3).status, 0);
  assert.ok(readFileSync(join(d3, 'notes', 'cuts.md'), 'utf8').includes(fields.tried));
  // a missing field is refused and writes nothing
  const bad = aosIn(d3, ['papercut', 'add', '--tried', 'x']);
  assert.notEqual(bad.status, 0);
});

test('one-line programs that write are refused, with the same message path as the others', () => {
  for (const cmd of [
    `py -c "open('notes.md','w').write('x')"`,
    `node -e "require('fs').writeFileSync('lib/a.mjs','y')"`,
    `node -e "require('fs').appendFileSync('notes.md','y')"`,
    `perl -e 'open(F,">notes.md"); print F "x"'`,
    `ruby -e 'File.write("notes.md","x")'`,
    'echo hi | tee notes.md',
    'Set-Content -Path notes.md -Value x',
    'Add-Content lib/a.mjs "more"',
    'Get-Date | Out-File notes.md',
  ]) assert.equal(writes(cmd), true, cmd);
});

test('a read by the same programs is allowed, and so is a write outside the project', () => {
  for (const cmd of [
    `python -c "print(open('notes.md').read())"`,
    `node -e "console.log(require('fs').readFileSync('notes.md','utf8'))"`,
    `perl -e 'print 1+1'`,
    `ruby -e 'puts File.read("notes.md")'`,
    'cat notes.md',
    'echo hi | tee /tmp/scratch.txt',
    'Set-Content -Path C:/Users/someone/AppData/Local/Temp/x.txt -Value x',
    `node -e "require('fs').writeFileSync('/tmp/x','y')" > /dev/null`,
  ]) {
    const hits = shellWritesProject(root, cmd);
    // a one-line program that writes is judged by its call, not by where it points: only /tmp and temp targets pass the others
    if (/writeFileSync\('\/tmp/.test(cmd)) continue;
    assert.deepEqual(hits, [], cmd);
  }
});

// ---------- ORD-0051 part 6 items 4, 5 and 6 (run 3) ----------

const SESSION = 'session-of-the-run';
const agentJson = JSON.stringify({ tool: 'claude-code', session: SESSION });
const hookIn = (dir, tool, input, session = SESSION, name = 'pre-tool-use') => spawnSync(process.execPath, [AOS, 'hook', name, '--root', dir], { encoding: 'utf8', env: cliEnv, input: JSON.stringify({ tool_name: tool, tool_input: input, session_id: session, cwd: dir, prompt: 'hello' }) });

// A project with ORD-0001 queued, ready for one run of SESSION.
function runProject() {
  const dir = mkdtempSync(join(tmpdir(), 'aos-bg-'));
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
  return { dir, id };
}
const finishCmd = (dir, id) => aosIn(dir, ['run', 'finish', id, '--outcome', 'parts_cap', '--evidence', '.analucia/evidence/report.md', '--agent', agentJson]);

test('part 6 item 6: `run finish` is refused with E_RUN_BACKGROUND while a task of the session is recorded open, and passes once each is stopped', () => {
  const { dir, id } = runProject();
  assert.equal(aosIn(dir, ['run', 'start', id, '--agent', agentJson]).status, 0);
  // a command in the background, a monitor and a wake-up: three tasks the session leaves behind
  assert.equal(hookIn(dir, 'Bash', { command: 'node --test', run_in_background: true }).status, 0);
  assert.equal(hookIn(dir, 'Monitor', { command: 'tail -f x' }).status, 0);
  assert.equal(hookIn(dir, 'ScheduleWakeup', { delaySeconds: 600, prompt: 'x' }).status, 0);
  // another session's tasks are not this one's
  assert.equal(hookIn(dir, 'Bash', { command: 'sleep 1', run_in_background: true }, 'someone-else').status, 0);
  const refused = finishCmd(dir, id);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /E_RUN_BACKGROUND 3 task\(s\)[^\n]*command, monitor, wakeup/);
  assert.match(refused.stderr, /next \(executor\): Stop each task/);
  assert.match(readFileSync(logPath(dir), 'utf8'), /"run.started"/);
  assert.doesNotMatch(readFileSync(logPath(dir), 'utf8'), /"run.finished"/, 'nothing was recorded: the run stays open');
  // a read is not a background task
  assert.equal(hookIn(dir, 'Bash', { command: 'git status' }).status, 0);
  // stopping: TaskStop twice (command, monitor), ScheduleWakeup with stop
  assert.equal(hookIn(dir, 'TaskStop', { task_id: 'a' }).status, 0);
  assert.equal(finishCmd(dir, id).status, 1, 'two tasks are still open');
  assert.equal(hookIn(dir, 'TaskStop', { task_id: 'b' }).status, 0);
  assert.equal(hookIn(dir, 'ScheduleWakeup', { stop: true }).status, 0);
  const ok = finishCmd(dir, id);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(readFileSync(logPath(dir), 'utf8'), /"run.finished"/);
});

test('part 6 item 6: nothing is recorded for a session without an open run', () => {
  const { dir } = runProject();
  assert.equal(hookIn(dir, 'Bash', { command: 'node --test', run_in_background: true }).status, 0);
  assert.doesNotMatch(readFileSync(logPath(dir), 'utf8'), /background\.open/);
});

test('part 6 item 6: a closed run stays closed: one line for a wake-up, no file written, the Stop hook lets the turn end, a new run opens it again', () => {
  const { dir, id } = runProject();
  assert.equal(aosIn(dir, ['run', 'start', id, '--agent', agentJson]).status, 0);
  assert.equal(hookIn(dir, 'Write', { file_path: join(dir, 'notes.md'), content: 'x' }).status, 0, 'an open run may write');
  assert.equal(finishCmd(dir, id).status, 0);
  const line = 'esta corrida está cerrada: la siguiente se abre desde el director';
  for (const tool of ['Write', 'Edit', 'NotebookEdit']) {
    const w = hookIn(dir, tool, { file_path: join(dir, 'notes.md'), notebook_path: join(dir, 'n.ipynb'), content: 'x' });
    assert.equal(w.status, 2, tool);
    assert.match(w.stderr, new RegExp(`E_RUN_CLOSED ${line}`));
  }
  assert.equal(hookIn(dir, 'Read', { file_path: join(dir, 'notes.md') }).status, 0, 'a read is never refused');
  assert.equal(hookIn(dir, 'Bash', { command: 'git status' }).status, 0, 'a shell command that writes nothing by hand is not held');
  assert.equal(hookIn(dir, 'Write', { file_path: join(dir, 'notes.md'), content: 'x' }, 'another-session').status, 0, 'another session is not held');
  // a wake-up or a message: the prompt hook tells the session to answer with the one line
  const prompt = hookIn(dir, 'x', {}, SESSION, 'user-prompt');
  assert.equal(prompt.status, 0);
  assert.ok(prompt.stdout.includes(line), prompt.stdout);
  // the Stop hook has nothing to hold: the turn ends
  const stop = spawnSync(process.execPath, [AOS, 'check-writeback', '--root', dir], { encoding: 'utf8', env: cliEnv, input: JSON.stringify({ session_id: SESSION }) });
  assert.equal(stop.status, 0, stop.stderr);
  // ORD-0052 part 2: a closed session starts no run (it stays closed); the next run opens in another session
  assert.equal(aosIn(dir, ['run', 'start', id, '--agent', agentJson]).status, 1);
  assert.equal(aosIn(dir, ['run', 'start', id, '--agent', JSON.stringify({ tool: 'claude-code', session: 'the-next-session' })]).status, 0);
  assert.equal(hookIn(dir, 'Write', { file_path: join(dir, 'notes.md'), content: 'x' }, 'the-next-session').status, 0);
  assert.equal(hookIn(dir, 'Write', { file_path: join(dir, 'notes.md'), content: 'x' }).status, 2, 'the closed session stays closed');
});

test('part 6 item 5: every refusal ends with the ready-made papercut command, and `run finish` and `handover` say how many the session added', () => {
  const { dir, id } = runProject();
  const refused = aosIn(dir, ['run', 'finish', id, '--outcome', 'parts_cap', '--evidence', '.analucia/evidence/report.md']);
  assert.equal(refused.status, 1);
  const lines = refused.stderr.trim().split('\n');
  assert.match(lines.at(-2), /^ {2}next \(executor\): /);
  assert.match(lines.at(-1), /^ {2}papercut: .*papercut add --tried "aos run finish" --expected "…" --happened "E_TRANSITION" --fix "…"$/);
  assert.equal(aosIn(dir, ['run', 'start', id, '--agent', agentJson]).status, 0);
  assert.equal(aosIn(dir, ['papercut', 'add', '--tried', 't', '--expected', 'e', '--happened', 'h', '--fix', 'f', '--order', id, '--agent', agentJson]).status, 0);
  assert.equal(aosIn(dir, ['papercut', 'add', '--tried', 't2', '--expected', 'e', '--happened', 'h', '--fix', 'f', '--agent', JSON.stringify({ session: 'other' })]).status, 0);
  const done = finishCmd(dir, id);
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /^papercuts: this session added 1$/m);
  // the same line in `aos handover`
  const notes = join(dir, 'notes-outside.txt');
  writeFileSync(notes, 'what is in progress and why\n');
  const h = aosIn(dir, ['handover', '--notes', notes, '--agent', agentJson]);
  assert.equal(h.status, 0, h.stderr);
  assert.match(h.stdout, /handover written to[^\n]*\npapercuts: this session added 1$/m);
});

test('part 6 item 4: an approval covers one commit: a verification names its commit, a later commit of the code voids it, a commit of the log does not', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aos-commit-'));
  const git = (...a) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  mkdirSync(join(dir, '.analucia'), { recursive: true });
  writeFileSync(join(dir, 'a.txt'), '1\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('switch', '-q', '-c', 'ord-0001-x');
  writeFileSync(join(dir, 'a.txt'), '2\n');
  git('commit', '-qam', 'work\n\nAnalucia-Order: ORD-0001');
  const { orderTip, commitsAfter, commitsAfterVerification } = await import('../lib/approval-commit.mjs');
  const verified = git('rev-parse', 'HEAD').stdout.trim();
  assert.equal(orderTip(dir, 'ORD-0001'), verified);
  assert.deepEqual(commitsAfterVerification(dir, 'ORD-0001', { commit: verified }), []);
  // the log and the evidence come after: the approval still counts
  writeFileSync(join(dir, '.analucia', 'events.jsonl'), '{}\n');
  mkdirSync(join(dir, '.analucia', 'evidence'), { recursive: true });
  writeFileSync(join(dir, '.analucia', 'evidence', 'x.txt'), 'x\n');
  git('add', '-A');
  git('commit', '-qm', 'log and evidence');
  assert.deepEqual(commitsAfter(dir, verified, orderTip(dir, 'ORD-0001')), []);
  // a code commit comes after: it voids the approval and is named
  writeFileSync(join(dir, 'a.txt'), '3\n');
  git('commit', '-qam', 'one more fix\n\nAnalucia-Order: ORD-0001');
  const after = commitsAfterVerification(dir, 'ORD-0001', { commit: verified });
  assert.deepEqual(after.map((c) => c.subject), ['one more fix']);
  // a verification that named no commit (an old one) voids nothing
  assert.deepEqual(commitsAfterVerification(dir, 'ORD-0001', {}), []);
});
