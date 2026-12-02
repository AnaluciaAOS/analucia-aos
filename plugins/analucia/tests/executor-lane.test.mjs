// ORD-0050 part 1 (OBS-218, OBS-225, OBS-226, OBS-239, OBS-240, OBS-241, OBS-244): the executor's lane is locked in code.
// The hook refuses an executor's write in the drafts and a shell write of a project file; `aos run finish` refuses, with
// one function, what is not finished: unpushed commits, uncommitted files, a review never requested, a review document
// in the wrong format, an outcome that is not the report's last line, a command for the owner. No refusal costs an attempt.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ownerCommandProblem, shellWritesProject } from '../lib/executor-lane.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { replay } from '../lib/state.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args, input = '') => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8', input, env });
const git = (cwd, args) => spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', env });
const hook = (root, session, tool, input) => aos(root, ['hook', 'pre-tool-use'], JSON.stringify({ tool_name: tool, tool_input: input, cwd: root, session_id: session }));

const REPORT = '.analucia/evidence/ORD-0001/report.md';
const report = (outcome, owner = 'Todo listo; decide en FIRMAR.') => ['# r', '', '## Para el dueño', '', owner, '', '## Evidencia', '', 'x', '', 'Work: complete', `OUTCOME: ${outcome}`, ''].join('\n');
const DOC_OK = '# doc\n\n## Decisiones\n\nNinguna\n';
const DOC_BAD = '# doc\n\nno decisions section\n';

// A repository with an origin, one order with a run open, everything committed and pushed.
function running({ verify = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-lane-'));
  const bare = mkdtempSync(join(tmpdir(), 'aos-lane-bare-'));
  git(bare, ['init', '-q', '--bare']);
  git(root, ['init', '-q', '-b', 'main']);
  const a = join(root, '.analucia');
  for (const d of ['orders', 'evidence/ORD-0001', 'verify', 'drafts']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), '{"wip_limit":1,"locale":"en"}\n');
  writeFileSync(logPath(root), '');
  writeFileSync(join(a, 'orders', 'ORD-0001.md'), ['---', 'id: ORD-0001', 'title: T', 'kind: fix', 'created: 2026-11-16', 'budget_max_minutes: 30', 'budget_max_attempts: 3', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: 'ORD-0001' });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'ready', to: 'queued' } });
  assert.equal(aos(root, ['run', 'start', 'ORD-0001']).status, 0);
  if (verify) writeFileSync(join(a, 'verify', 'ORD-0001.json'), JSON.stringify(verify));
  writeFileSync(join(root, 'doc.md'), DOC_OK);
  writeFileSync(join(root, REPORT), report('done'));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'base']);
  git(root, ['checkout', '-q', '-b', 'ord-0001-x']);
  git(root, ['remote', 'add', 'origin', bare]);
  git(root, ['push', '-q', '--no-verify', '-u', 'origin', 'ord-0001-x']);
  return root;
}
const finish = (root, outcome = 'done') => aos(root, ['run', 'finish', 'ORD-0001', '--outcome', outcome, '--evidence', REPORT]);
const state = (root) => replay(readLog(root).events).orders['ORD-0001'].state;
const open = (root) => readLog(root).events.filter((e) => e.type === 'run.started').length;

const executor = (root, session = 'sx') => appendEvent(root, { type: 'role.declared', actor: 'executor', subject: null, agent: { session }, payload: { role: 'executor' } });
const director = (root, session = 'sd') => appendEvent(root, { type: 'role.declared', actor: 'director', subject: null, agent: { session }, payload: { role: 'director' } });

test('the hook refuses an executor in the drafts and a shell write of a project file; a read-only command and a scratch folder pass', () => {
  const root = running();
  executor(root);
  const w = hook(root, 'sx', 'Write', { file_path: join(root, '.analucia', 'drafts', 'draft-x.md'), content: 'x' });
  assert.equal(w.status, 2);
  assert.match(w.stderr, /E_EXECUTOR_LANE/);
  assert.match(w.stderr, /next \(executor\):/);
  assert.equal(hook(root, 'sx', 'Edit', { file_path: '.analucia/drafts/x.json', old_string: 'a', new_string: 'b' }).status, 2);
  for (const cmd of ['sed -i s/a/b/ doc.md', 'echo hi > doc.md', 'printf x >> doc.md', 'cat <<EOF > notes.md\nhello\nEOF', 'cat a.txt > out.txt; echo done']) {
    const r = hook(root, 'sx', 'Bash', { command: cmd });
    assert.equal(r.status, 2, cmd);
    assert.match(r.stderr, /E_EXECUTOR_LANE/, cmd);
  }
  for (const cmd of ['git status --short', 'cat doc.md', 'echo hi > /tmp/aos-scratch.txt', 'git commit -q -m "$(cat <<\'EOF\'\nmessage\nEOF\n)"', 'node -e "console.log(2>1)"', 'grep -n x doc.md > /dev/null']) {
    assert.equal(hook(root, 'sx', 'Bash', { command: cmd }).status, 0, cmd);
  }
  assert.equal(hook(root, 'sx', 'Write', { file_path: join(root, 'src.txt'), content: 'x' }).status, 0, 'a project file by Write is the way');
});

test('a director session, or one with no role, is not held by the lane', () => {
  const root = running();
  director(root);
  assert.equal(hook(root, 'sd', 'Write', { file_path: join(root, '.analucia', 'drafts', 'draft-x.md'), content: 'x' }).status, 0);
  assert.equal(hook(root, 'sd', 'Bash', { command: 'echo hi > doc.md' }).status, 0);
  assert.equal(hook(root, 'nobody', 'Bash', { command: 'echo hi > doc.md' }).status, 0);
});

test('shellWritesProject judges the target, not the words', () => {
  const root = running();
  assert.deepEqual(shellWritesProject(root, 'echo a > /tmp/x'), []);
  assert.deepEqual(shellWritesProject(root, 'cat doc.md'), []);
  assert.equal(shellWritesProject(root, 'echo a > doc.md').length, 1);
});

test('run finish: commits not pushed are refused with done, and pass once pushed; no attempt is consumed', () => {
  const root = running();
  writeFileSync(join(root, 'a.txt'), 'a');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'part']);
  const r = finish(root);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E_RUN_UNPUSHED/);
  assert.equal(state(root), 'active');
  assert.equal(open(root), 1);
});

test('run finish: a file left uncommitted is refused, tracked or new; the log apart', () => {
  const root = running();
  writeFileSync(join(root, 'new.txt'), 'n');
  let r = finish(root);
  assert.match(r.stderr, /E_RUN_UNCOMMITTED/);
  assert.match(r.stderr, /new\.txt/);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'n']);
  git(root, ['push', '-q', '--no-verify']);
  writeFileSync(join(root, 'doc.md'), `${DOC_OK}\nchanged`);
  r = finish(root);
  assert.match(r.stderr, /E_RUN_UNCOMMITTED/);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'c']);
  git(root, ['push', '-q', '--no-verify']);
  assert.equal(state(root), 'active');
  r = finish(root);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(state(root), 'delivered');
});

test('run finish: an outcome that is not the last line of the report is refused, in both directions', () => {
  const root = running();
  let r = finish(root, 'failed');
  assert.match(r.stderr, /E_OUTCOME_MISMATCH/);
  writeFileSync(join(root, REPORT), report('blocked'));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'r']);
  git(root, ['push', '-q', '--no-verify']);
  r = finish(root, 'done');
  assert.match(r.stderr, /E_OUTCOME_MISMATCH/);
  assert.equal(state(root), 'active');
  assert.equal(open(root), 1, 'no run was started or consumed');
});

test('run finish: a command for the owner in "## Para el dueño" is refused, also by report check; words and clicks pass', () => {
  assert.equal(ownerCommandProblem(report('done')), null);
  assert.equal(ownerCommandProblem(report('done', 'Haz clic en FIRMAR y decide.')), null);
  assert.equal(ownerCommandProblem(report('done', 'Corre `aos sign` en tu terminal.')), 'aos sign');
  assert.equal(ownerCommandProblem(report('done', '```\ngit push origin x\n```')), 'git push origin x');
  assert.equal(ownerCommandProblem('## Evidencia\n\n`aos verify ORD-0001` passed\n'), null, 'only the owner section is read');
  const root = running();
  writeFileSync(join(root, REPORT), report('done', 'Corre `node plugins/analucia/bin/aos.mjs sign`.'));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'r']);
  git(root, ['push', '-q', '--no-verify']);
  const c = aos(root, ['report', 'check', 'ORD-0001']);
  assert.equal(c.status, 1);
  assert.match(c.stdout, /E_OWNER_COMMAND/);
  const r = finish(root);
  assert.match(r.stderr, /E_OWNER_COMMAND/);
  assert.equal(state(root), 'active');
  writeFileSync(join(root, REPORT), report('done'));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'r2']);
  git(root, ['push', '-q', '--no-verify']);
  assert.equal(finish(root).status, 0);
});

test('run finish: a document for the owner never requested is refused with done; a bad format is refused at once', () => {
  const root = running({ verify: { order: 'ORD-0001', checks: [], owner_review: ['doc.md'] } });
  let r = finish(root);
  assert.match(r.stderr, /E_REVIEW_NOT_REQUESTED/);
  assert.match(r.stderr, /review request <path> --order ORD-0001[^]*doc\.md|doc\.md[^]*review request <path> --order ORD-0001/);
  // any other outcome is not held by the missing request
  writeFileSync(join(root, 'doc.md'), DOC_BAD);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'bad']);
  git(root, ['push', '-q', '--no-verify']);
  r = finish(root);
  assert.match(r.stderr, /E_REVIEW_DECISIONS/, 'the format fails here, so the owner never meets it at the signature');
  writeFileSync(join(root, 'doc.md'), DOC_OK);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'ok']);
  git(root, ['push', '-q', '--no-verify']);
  assert.equal(aos(root, ['review', 'request', 'doc.md', '--order', 'ORD-0001']).status, 0);
  git(root, ['push', '-q', '--no-verify']);
  assert.equal(state(root), 'active');
  r = finish(root);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(state(root), 'delivered');
  assert.equal(open(root), 1, 'one run, no attempt was consumed by the refusals');
});

test('the rules block did not grow: the line after run finish lost its sentence', () => {
  const block = readFileSync(fileURLToPath(new URL('../core/AGENTS.block.md', import.meta.url)), 'utf8');
  assert.ok(!block.includes('you commit nothing'));
  assert.ok(Buffer.byteLength(block) <= 7743 && block.split('\n').length <= 69);
});
