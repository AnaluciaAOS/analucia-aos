// ORD-0041 part 7 (AMD-0015 §7): FIRMAR offers the step to main. When `aos sign` closed at least one order on a branch
// that is not the default branch and everything it committed is pushed, it shows the branch, the number of commits
// and that it will be a fast-forward, and asks for a typed word. On that word it switches to the default branch,
// merges fast-forward only and pushes, then says where the project stands. If a fast-forward is not possible, or
// anything fails, it changes nothing further and says so in one line. Never a force, never a merge commit, never
// without the typed word, never from an agent. Scratch repositories with a local bare remote.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { sign } from '../lib/sign.mjs';
import { replay } from '../lib/state.mjs';
import { alignOutcome } from './outcome-align.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...alignOutcome(root, args), '--root', root], { encoding: 'utf8', input: '', env });
const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
const rev = (cwd, ref) => git(cwd, 'rev-parse', ref).stdout.trim();
const branch = (cwd) => git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();

// A project on main with a bare remote, then a work branch (pushed) with one delivered order on it.
// `trunk`: the name of the default branch; `hooks`: the push guard installed as the real projects have it
// (`aos install-git-hooks`: a pre-push hook under core.hooksPath that runs the guard).
function delivered({ remote = true, trunk = 'main', hooks = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-merge-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 2, locale: 'en', ...(hooks ? { github_owner: 'example' } : {}) })}\n`);
  writeFileSync(logPath(root), '');
  writeFileSync(join(a, 'evidence', 'report.md'), '# r\n\n## Evidencia\n\nx\n\nOUTCOME: done\n');
  const id = 'ORD-0001';
  writeFileSync(join(a, 'orders', `${id}.md`), ['---', `id: ${id}`, 'title: T', 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 2', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  writeFileSync(join(a, 'verify', `${id}.json`), JSON.stringify({ order: id, checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] }));
  const files = {};
  for (const rel of [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`]) files[rel] = hashLF(readFileSync(join(root, rel)));
  writeFileSync(join(a, 'director.lock'), JSON.stringify({ files }));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: id });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'ready', to: 'queued' } });
  git(root, 'init', '-q', '-b', trunk);
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  let bare = null;
  if (remote) {
    bare = mkdtempSync(join(tmpdir(), 'aos-merge-bare-'));
    git(bare, 'init', '-q', '--bare', '-b', trunk);
    git(root, 'remote', 'add', 'origin', bare);
    git(root, 'push', '-q', '-u', 'origin', trunk);
  }
  if (hooks) {
    assert.equal(aos(root, ['install-git-hooks']).status, 0);
    // The scratch remote is a local folder; the real ones are HTTPS GitHub remotes whose URL user is the account. The
    // hook (the one the tool wrote) is given that URL, so the real guard runs on every push, trailers and account included.
    const hook = join(root, '.githooks', 'pre-push');
    writeFileSync(hook, readFileSync(hook, 'utf8').split('"$2"').join('"https://example@github.com/example/scratch.git"'), { mode: 0o755 });
    git(root, 'config', '--local', 'credential.https://github.com.username', 'example');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'Director: git hooks');
    git(root, 'push', '-q', '--no-verify', 'origin', trunk); // set-up only: the hook is the thing under test afterwards
    assert.equal(git(root, 'config', '--local', 'core.hooksPath').stdout.trim(), '.githooks');
  }
  git(root, 'switch', '-q', '-c', 'work');
  assert.equal(aos(root, ['run', 'start', id]).status, 0);
  writeFileSync(join(root, 'work.txt'), 'done\n');
  git(root, 'add', 'work.txt');
  git(root, 'commit', '-q', '-m', `work\n\nAnalucia-Order: ${id}`);
  assert.equal(aos(root, ['run', 'finish', id, '--outcome', 'done', '--evidence', '.analucia/evidence/report.md']).status, 0);
  if (remote) { const pu = git(root, 'push', '-q', '-u', 'origin', 'work'); assert.equal(pu.status, 0, pu.stderr); }
  return { root, bare, id };
}
const owner = (answers, extra = {}) => {
  const lines = [];
  const prompts = [];
  return { isTTY: true, lines, prompts, out: (s) => lines.push(s), ask: async (q) => { prompts.push(q); return answers.length ? answers.shift() : ''; }, ...extra };
};
const stateOf = (root, id) => replay(readLog(root).events).orders[id].state;

test('after signing on a branch, the typed word takes it to main: fast-forward only, pushed, no merge commit', async () => {
  const { root, bare, id } = delivered();
  const mainBefore = rev(root, 'main');
  const o = owner(['CLOSE', 'MERGE']);
  const r = await sign(root, o);
  assert.deepEqual(r.signed, [id]);
  assert.equal(r.pushed, true);
  // The offer: the branch, the number of commits, a fast-forward, and a typed word.
  assert.equal(o.prompts.length, 2);
  assert.match(o.prompts[1], /branch work/);
  assert.match(o.prompts[1], /2 commit\(s\)/);
  assert.match(o.prompts[1], /fast-forward/);
  assert.match(o.prompts[1], /Type MERGE/);
  // Done: on main, main is the signed commit, the remote too, and no merge commit anywhere.
  assert.deepEqual(r.merged, { offered: true, done: true, branch: 'work', into: 'main', commits: 2 });
  assert.equal(branch(root), 'work'); // ORD-0051 part 5: main moves by reference; the folder stays where it was
  assert.notEqual(rev(root, 'main'), mainBefore);
  assert.equal(rev(root, 'main'), rev(root, 'work'));
  assert.equal(rev(bare, 'main'), rev(root, 'work'));
  assert.equal(git(root, 'rev-list', '--count', '--merges', 'main').stdout.trim(), '0');
  assert.match(o.lines.join('\n'), /main now holds the signed work \([0-9a-f]{7,}\) and it is sent/);
  assert.equal(stateOf(root, id), 'closed');
});

test('without the typed word nothing moves: the branch, main and the remote stay as they were', async () => {
  for (const typed of ['', 'yes', 'CLOSE']) { // 'merge' in lower case is a word now (ORD-0051 part 5 item 7)
    const { root, bare, id } = delivered();
    const mainBefore = rev(root, 'main');
    const o = owner(['CLOSE', typed]);
    const r = await sign(root, o);
    assert.deepEqual(r.signed, [id], typed);
    // ORD-0056 part 3: a step left (an empty Enter or another word) is now marked `skipped`, so FIRMAR never ends in a plain OK.
    assert.deepEqual(r.merged, { offered: true, done: false, branch: 'work', into: 'main', commits: 2, skipped: true }, typed);
    assert.equal(branch(root), 'work', typed);
    assert.equal(rev(root, 'main'), mainBefore, typed);
    assert.equal(rev(bare, 'main'), mainBefore, typed);
    assert.match(o.lines.join('\n'), /main was not touched/, typed);
  }
});

test('when a fast-forward is not possible it changes nothing and says so in one line; no word is asked', async () => {
  const { root, bare, id } = delivered();
  // main moved on its own: the branch no longer contains it.
  git(root, 'switch', '-q', 'main');
  writeFileSync(join(root, 'work.txt'), 'main wrote the same file\n'); // overlaps the order's file: not brought up to date by itself
  git(root, 'add', 'work.txt');
  git(root, 'commit', '-q', '-m', 'another change on main');
  git(root, 'push', '-q', 'origin', 'main');
  git(root, 'switch', '-q', 'work');
  const mainBefore = rev(root, 'main');
  const o = owner(['CLOSE', 'MERGE']);
  const r = await sign(root, o);
  assert.deepEqual(r.signed, [id]);
  assert.equal(o.prompts.length, 1, 'only the signature was asked');
  assert.equal(r.merged.done, false);
  assert.equal(o.lines.filter((l) => /fast-forward is not possible/.test(l)).length, 1);
  assert.equal(branch(root), 'work');
  assert.equal(rev(root, 'main'), mainBefore);
  assert.equal(rev(bare, 'main'), mainBefore);
  assert.equal(git(root, 'rev-list', '--count', '--merges', '--all').stdout.trim(), '0');
});

test('it is not offered on the default branch, when nothing was closed, or when the sign-off was not pushed', async () => {
  // Signing on main itself.
  const onMain = delivered();
  git(onMain.root, 'switch', '-q', 'main');
  git(onMain.root, 'merge', '-q', '--ff-only', 'work');
  const a = owner(['CLOSE', 'MERGE']);
  const ra = await sign(onMain.root, a);
  assert.deepEqual(ra.signed, [onMain.id]);
  assert.equal(a.prompts.length, 1);
  assert.equal(ra.merged, undefined);
  // The owner did not type CLOSE: nothing closed, nothing offered.
  const refused = delivered();
  const b = owner(['no', 'MERGE']);
  await assert.rejects(sign(refused.root, b), (x) => x.code === 'E_NOT_CONFIRMED');
  assert.equal(b.prompts.length, 1);
  assert.equal(branch(refused.root), 'work');
  // The sign-off could not be pushed (no remote): the step is not offered.
  const local = delivered({ remote: false });
  const c = owner(['CLOSE', 'MERGE']);
  const rc = await sign(local.root, c);
  assert.deepEqual(rc.signed, [local.id]);
  assert.equal(rc.pushed, false);
  assert.equal(c.prompts.length, 1);
  assert.equal(branch(local.root), 'work');
  // Never from an agent.
  const agent = delivered();
  const r = aos(agent.root, ['sign']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_OWNER_TTY/);
  assert.equal(branch(agent.root), 'work');
});

test('a loose change in the folder no longer stops the step: main moves by reference and the edit is untouched', async () => {
  const { root, bare, id } = delivered();
  writeFileSync(join(root, 'work.txt'), 'edited and not committed\n');
  const o = owner(['CLOSE', 'MERGE']);
  const r = await sign(root, o);
  assert.deepEqual(r.signed, [id]);
  assert.equal(r.merged.done, true);
  assert.equal(branch(root), 'work');
  assert.equal(rev(bare, 'main'), rev(root, 'work'));
  assert.equal(readFileSync(join(root, 'work.txt'), 'utf8'), 'edited and not committed\n', 'the uncommitted edit is untouched');
});

// ORD-0047 part 10 (OBS-212): in the web project the step to main after signing stayed manual. The step is confirmed in
// scratch projects that mirror the real set-ups: the plain one; the one with the push guard as a pre-push hook under
// core.hooksPath (this repository, and the web project); and the one whose default branch is not called main. In each,
// FIRMAR offers MERGE right after CLOSE, and the merge is a fast-forward pushed through the guard. The count is what the
// report of ORD-0047 states as "Merge after close: offered in N of N set-ups".
const SETUPS = [
  { name: 'plain: main, no hook', opts: {} },
  { name: 'pre-push guard under core.hooksPath', opts: { hooks: true } },
  { name: 'default branch is master, with the guard', opts: { trunk: 'master', hooks: true } },
];
test('merge after close: offered right after CLOSE in every set-up, as a fast-forward pushed through the guard', async () => {
  let offered = 0;
  for (const { name, opts } of SETUPS) {
    const trunk = opts.trunk ?? 'main';
    const { root, bare, id } = delivered(opts);
    const o = owner(['CLOSE', 'MERGE']);
    const r = await sign(root, o);
    assert.deepEqual(r.signed, [id], name);
    // CLOSE is the first prompt and MERGE is the very next one: nothing else is asked in between
    assert.equal(o.prompts.length, 2, `${name}: ${o.lines.join(" | ")} ${JSON.stringify(r)}`);
    assert.match(o.prompts[1], /Type MERGE/, name);
    if (r.merged?.offered) offered += 1;
    assert.equal(r.merged?.done, true, `${name}: ${o.lines.join(' | ')}`);
    assert.equal(r.merged.into, trunk, name);
    assert.equal(branch(root), 'work', name);
    assert.equal(rev(root, trunk), rev(root, 'work'), `${name}: the trunk is the signed commit`);
    assert.equal(rev(bare, trunk), rev(root, 'work'), `${name}: pushed`);
    assert.equal(git(root, 'rev-list', '--count', '--merges', trunk).stdout.trim(), '0', `${name}: no merge commit`);
    assert.match(o.lines.join('\n'), /now holds the signed work/, name);
  }
  assert.equal(offered, SETUPS.length, `Merge after close: offered in ${offered} of ${SETUPS.length} set-ups`);
});

// ORD-0055 part 1 item 5: one word per decision. On a branch that is not the default one, the word MERGE (UNIR) typed at
// the closing question closes and takes the step to main; the step keeps every check it had, and its question is shown.
test('ORD-0055: MERGE typed at the closing question closes and steps to main in one word; CLOSE alone asks as before', async () => {
  const { root, bare, id } = delivered();
  const o = owner(['unir']);
  const r = await sign(root, o);
  assert.deepEqual(r.signed, [id]);
  assert.equal(o.prompts.length, 1, 'one question, one typed word');
  assert.match(o.prompts[0], /Type CLOSE to sign ORD-0001, or MERGE .*\(main\)/);
  assert.deepEqual(r.merged, { offered: true, done: true, branch: 'work', into: 'main', commits: 2 });
  assert.equal(rev(bare, 'main'), rev(root, 'work'));
  assert.equal(git(root, 'rev-list', '--count', '--merges', 'main').stdout.trim(), '0');
  assert.ok(o.lines.some((l) => /fast-forward/.test(l) && /unir$/.test(l)), 'the question of the step is shown with the word he typed');
  assert.equal(stateOf(root, id), 'closed');
});

test('ORD-0055: on the default branch the closing question offers no MERGE, and MERGE there closes nothing', async () => {
  const { root, id } = delivered({ remote: false });
  git(root, 'switch', '-q', 'main');
  git(root, 'merge', '-q', '--ff-only', 'work');
  const o = owner(['MERGE']);
  await assert.rejects(sign(root, o), (x) => x.code === 'E_NOT_CONFIRMED');
  assert.doesNotMatch(o.prompts[0], /MERGE/);
  assert.notEqual(stateOf(root, id), 'closed');
});

test('ORD-0055: when the step cannot be a fast-forward, MERGE at the closing question still closes and the refusal is the same line', async () => {
  const { root, bare, id } = delivered();
  // main moves on the remote with a change the work branch does not have, on a file both changed
  const other = mkdtempSync(join(tmpdir(), 'aos-merge-other-'));
  git(other, 'clone', '-q', bare, '.');
  git(other, 'config', 'user.name', 't');
  git(other, 'config', 'user.email', 't@example.com');
  writeFileSync(join(other, 'work.txt'), 'other\n');
  git(other, 'add', '-A');
  git(other, 'commit', '-q', '-m', 'other\n\nAnalucia-Order: ORD-0001');
  assert.equal(git(other, 'push', '-q', '--no-verify', 'origin', 'HEAD:main').status, 0);
  const mainBefore = rev(bare, 'main');
  const o = owner(['MERGE']);
  const r = await sign(root, o);
  assert.deepEqual(r.signed, [id]);
  assert.equal(r.merged.done, false);
  assert.equal(rev(bare, 'main'), mainBefore, 'main is not touched');
  assert.match(o.lines.join('\n'), /fast-forward is not possible/);
});
