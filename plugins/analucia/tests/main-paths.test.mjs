// ORD-0056 (OBS-229, OBS-243, OBS-262): how a signed order reaches main.
// Part 1: one merge policy, written once (RULES-DETAIL "How a signed order reaches main"); every owner-facing text that names
//         how main is reached says the same two forms; `aos release push` prints "squash".
// Part 2: when FIRMAR cannot bring the signed order to main (push refused, a conflict, an overlap in the log) it prints the
//         pull-request link FIRST, built from the remote; `aos next` says the link is the way.
// Part 3: the audit of OBS-229: an empty Enter at the question to merge leaves the work off main with a line that says so,
//         never a plain OK, and FIRMAR opened again offers the step.
// Scratch repositories with a local bare remote that the repository config presents as a GitHub address.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { nextLine } from '../lib/next.mjs';
import { catalog } from '../lib/onboarding.mjs';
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
const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const ID = 'ORD-0001';
const GITHUB = 'https://example@github.com/example/scratch.git'; // the user of the URL is the account, as in the real projects
const LINK = 'https://github.com/example/scratch/compare/main...work?expand=1';

// A project on main with a bare remote and the push guard of the product, then a branch `work` (pushed) with one delivered
// order. The remote is presented as a GitHub address (`url.<bare>.insteadOf`): git talks to the bare folder, the link is built
// from the address.
function delivered({ workFiles = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-mainpaths-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 2, locale: 'en', github_owner: 'example' })}\n`);
  writeFileSync(logPath(root), '');
  writeFileSync(join(a, 'evidence', 'report.md'), '# r\n\n## Evidencia\n\nx\n\nOUTCOME: done\n');
  writeFileSync(join(a, 'orders', `${ID}.md`), ['---', `id: ${ID}`, 'title: T', 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 2', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  writeFileSync(join(a, 'verify', `${ID}.json`), JSON.stringify({ order: ID, checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] }));
  const files = {};
  for (const rel of [`.analucia/orders/${ID}.md`, `.analucia/verify/${ID}.json`]) files[rel] = hashLF(readFileSync(join(root, rel)));
  writeFileSync(join(a, 'director.lock'), JSON.stringify({ files }));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: ID });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'ready', to: 'queued' } });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  const bare = mkdtempSync(join(tmpdir(), 'aos-mainpaths-bare-'));
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  assert.equal(aos(root, ['install-git-hooks']).status, 0);
  const hook = join(root, '.githooks', 'pre-push');
  writeFileSync(hook, readFileSync(hook, 'utf8').split('"$2"').join(`"${GITHUB}"`), { mode: 0o755 });
  git(root, 'config', '--local', 'credential.https://github.com.username', 'example');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'Director: git hooks');
  git(root, 'push', '-q', '--no-verify', 'origin', 'main'); // set-up only
  // From here the remote reads as GitHub: the link is built from this address, git still reaches the bare folder.
  git(root, 'config', '--local', `url.${bare}.insteadOf`, GITHUB);
  git(root, 'remote', 'set-url', 'origin', GITHUB);
  git(root, 'switch', '-q', '-c', 'work');
  assert.equal(aos(root, ['run', 'start', ID]).status, 0);
  writeFileSync(join(root, 'work.txt'), 'done\n');
  for (const [p, body] of Object.entries(workFiles)) writeFileSync(join(root, p), body);
  git(root, 'add', 'work.txt', ...Object.keys(workFiles));
  const c = git(root, 'commit', '-q', '-m', `work\n\nAnalucia-Order: ${ID}`);
  assert.equal(c.status, 0, c.stderr);
  assert.equal(aos(root, ['run', 'finish', ID, '--outcome', 'done', '--evidence', '.analucia/evidence/report.md']).status, 0);
  const pu = git(root, 'push', '-q', '-u', 'origin', 'work');
  assert.equal(pu.status, 0, pu.stderr);
  return { root, bare };
}

// Another computer moves main on the remote with one file.
function otherComputerPushesToMain(bare, file, body) {
  const other = mkdtempSync(join(tmpdir(), 'aos-mainpaths-other-'));
  git(other, 'clone', '-q', bare, '.');
  git(other, 'config', 'user.name', 'o');
  git(other, 'config', 'user.email', 'o@example.com');
  mkdirSync(join(other, file, '..'), { recursive: true });
  writeFileSync(join(other, file), body);
  git(other, 'add', '-A');
  git(other, 'commit', '-q', '-m', 'other\n\nAnalucia-Order: ORD-0099');
  const p = git(other, 'push', '-q', '--no-verify', 'origin', 'main');
  assert.equal(p.status, 0, p.stderr);
  return rev(other, 'HEAD');
}

const owner = (answers) => {
  const lines = [];
  const prompts = [];
  return { isTTY: true, lines, prompts, out: (s) => lines.push(s), ask: async (q) => { prompts.push(q); return answers.length ? answers.shift() : ''; } };
};
const stateOf = (root, id) => replay(readLog(root).events).orders[id].state;
const COMMAND_FOR_OWNER = /git (push|cherry-pick|merge|rebase)|--force|--no-verify|\bgh pr\b/;

// The link comes first: the line right before the hint is the link, both come before the one line that explains the failure,
// and nothing printed after the question to merge is a command for the owner.
function assertLinkFirst(o, explains) {
  assert.ok(o.prompts.length >= 1, 'the owner was asked to close (and, when the step is offered, to merge)');
  const lines = o.lines;
  const hint = lines.findIndex((l) => l === 'Open this link, press Create pull request, then Merge.');
  assert.ok(hint > 0, lines.join('\n'));
  assert.equal(lines[hint - 1], `Pull request link: ${LINK}`, 'the link is the line right before its hint');
  const why = lines.findIndex((l) => explains.test(l));
  assert.ok(why > hint, `the explanation (${explains}) comes after the link\n${lines.join('\n')}`);
  assert.equal(lines.filter((l) => l.startsWith('Pull request link:')).length, 1, 'the link is printed once');
  assert.doesNotMatch(lines.slice(hint - 1).join('\n'), COMMAND_FOR_OWNER, 'no command for the owner');
}

// ---------------------------------------------------------------- part 1: one policy

test('part 1: the policy is written once and every owner-facing text says the same two forms', () => {
  const detail = read('docs/RULES-DETAIL.md');
  const at = detail.indexOf('\n## How a signed order reaches main\n');
  assert.ok(at > 0, 'RULES-DETAIL has the section "How a signed order reaches main"');
  const rest = detail.slice(at + 1);
  const section = rest.slice(0, rest.indexOf('\n## ', 3) > 0 ? rest.indexOf('\n## ', 3) : rest.length);
  assert.match(section, /its own straight commits/);
  assert.match(section, /one squash commit/);
  assert.match(section, /release-<version>/);
  // the texts that name how main is reached point to the section and say the same two forms or none
  const entry = read('templates/director-entry.md');
  const index = read('docs/INDEX.md');
  const step = index.split('\n').find((l) => l.startsWith('- Step to main'));
  assert.ok(step, 'INDEX has the step to main');
  for (const [name, text] of [['director entry', entry], ['docs INDEX', step]]) {
    assert.match(text, /RULES-DETAIL(\.md`,)? ?(section )?"How a signed order reaches main"/, `${name} points to the section`);
    assert.match(text, /straight commits/, `${name} says the first form`);
    assert.match(text, /one squash commit/, `${name} says the second form`);
  }
  // the owner's questions and lines never offer a third form
  for (const locale of ['en', 'es']) {
    const t = catalog(locale);
    for (const key of ['sign.merge_offer', 'sign.merge_offer_straight', 'sign.confirm_merge', 'sign.merge_skipped']) {
      assert.doesNotMatch(t(key, { branch: 'b', into: 'main', n: 1, ids: 'ORD-0001' }), /squash|force|forz|--no-verify|cherry-pick/i, `${locale} ${key}`);
    }
  }
});

test('part 1: aos release push prints "squash" and the address the owner opens, to the branch release-<version> only', () => {
  const root = mkdtempSync(join(tmpdir(), 'aos-mainpaths-release-'));
  const bare = mkdtempSync(join(tmpdir(), 'aos-mainpaths-public-'));
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  writeFileSync(join(root, 'a.txt'), '1\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'release commit');
  git(root, 'remote', 'add', 'public', bare);
  const r = aos(root, ['release', 'push', '0.10.0']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /squash/);
  assert.match(r.stdout, /RULES-DETAIL "How a signed order reaches main"/);
  assert.equal(rev(bare, 'refs/heads/release-0.10.0'), rev(root, 'HEAD'));
  assert.notEqual(git(bare, 'rev-parse', '-q', '--verify', 'refs/heads/main').status, 0, 'main of the public repository is untouched');
});

// ---------------------------------------------------------------- part 2: the link comes first

test('part 2: a refused push to main prints the pull-request link first, built from the remote, and no command', async () => {
  const { root, bare } = delivered();
  // the remote refuses every push to main (a protected branch), and accepts the order branch
  const hook = join(bare, 'hooks', 'pre-receive');
  writeFileSync(hook, '#!/bin/sh\nwhile read old new ref; do\n  if [ "$ref" = "refs/heads/main" ]; then echo "refused by the test: main is protected" >&2; exit 1; fi\ndone\nexit 0\n', { mode: 0o755 });
  const before = rev(bare, 'main');
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  assert.deepEqual(r.signed, [ID], o.lines.join('\n'));
  assert.equal(r.merged?.done, false);
  assert.equal(r.merged?.pushFailed, true);
  assertLinkFirst(o, /main was NOT updated/);
  assert.equal(rev(bare, 'main'), before, 'nothing reached main');
  assert.equal(rev(bare, 'work'), rev(root, 'work'), 'the signed branch is on GitHub, so the link has something to open');
  assert.match(catalog('es')('sign.pr_link_hint'), /^Abre este enlace y pulsa Create pull request, luego Merge\.$/);
});

test('part 2: a commit that conflicts prints the link first', async () => {
  const { root, bare } = delivered({ workFiles: { 'shared.txt': 'mine\n' } });
  const otherHead = otherComputerPushesToMain(bare, 'shared.txt', 'theirs\n');
  git(root, 'fetch', '-q', 'origin', 'main');
  assert.equal(git(root, 'merge', '-q', '-s', 'ours', '-m', "Merge branch 'main' into work", 'origin/main').status, 0);
  assert.equal(git(root, 'push', '-q', '--no-verify', 'origin', 'work').status, 0); // set-up: a merge without trailer, already on GitHub
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  assert.deepEqual(r.signed, [ID], o.lines.join('\n'));
  assert.equal(r.merged?.done, false);
  assertLinkFirst(o, /^Nothing went to main: the commit/);
  assert.equal(rev(bare, 'main'), otherHead, 'nothing was pushed to main');
});

test('part 2: two orders that overlap in the log print the link first and name the order to sign first', async () => {
  const { root, bare } = delivered();
  // another order was signed on main: it changed the log (one chain), as the branch does with its own sign-off
  otherComputerPushesToMain(bare, '.analucia/events.jsonl', '{"other":"order"}\n');
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  assert.deepEqual(r.signed, [ID], o.lines.join('\n'));
  assert.equal(r.merged?.done, false);
  assertLinkFirst(o, /both changed the event log/);
  assert.match(o.lines.join('\n'), /The order to sign first is the one already on main: ORD-0099\./);
});

test('part 2: aos next says the link is the way: no dated cherry-pick, no forced push, no --no-verify', async () => {
  const { root } = delivered();
  const o = owner(['close', '']); // closed, and the step to main left for later
  await sign(root, o);
  assert.equal(stateOf(root, ID), 'closed');
  const line = nextLine(root, { explicit: true, locale: 'en' });
  assert.match(line, /^Next \(owner\): the signed work of ORD-0001 is not on main yet\. Open this link, press Create pull request, then Merge: /);
  assert.ok(line.includes(LINK), line);
  assert.match(line, /The link is the way .*no dated cherry-pick, no forced push, no --no-verify\.$/);
  assert.match(nextLine(root, { explicit: true, locale: 'es' }), /Abre este enlace, pulsa Create pull request y luego Merge: /);
});

// ---------------------------------------------------------------- part 3: the audit of OBS-229

test('part 3 (way 1): an empty Enter at the question to merge says in one line that the work is not on main, ends with no plain OK, and FIRMAR opened again offers the step', async () => {
  const { root, bare } = delivered();
  const first = owner(['close', '']);
  const r = await sign(root, first);
  assert.deepEqual(r.signed, [ID], first.lines.join('\n'));
  assert.equal(r.merged?.offered, true);
  assert.equal(r.merged?.done, false);
  assert.equal(r.merged?.skipped, true, 'the result says the step was left');
  const said = first.lines.filter((l) => /NOT on main yet/.test(l));
  assert.equal(said.length, 1, first.lines.join('\n'));
  assert.match(said[0], /Open FIRMAR again and type MERGE; it offers the step again\./);
  assert.equal(r.behind, undefined, 'GitHub equals this computer: that is exactly why the old end was a plain OK');
  assert.notEqual(rev(bare, 'main'), rev(root, 'work'), 'main did not move');
  // the command ends with exit 1, not with OK (the rule of bin/aos.mjs: a merged result that is not done)
  assert.match(readFileSync(AOS, 'utf8'), /if \(r\.merged && !r\.merged\.done\) return 1;/);
  // FIRMAR opened again on that branch: nothing to sign, and the step to main is offered again
  const second = owner(['merge']);
  const r2 = await sign(root, second);
  assert.deepEqual(r2.signed, []);
  assert.match(second.prompts.at(-1), /Type MERGE to switch to main/, second.prompts.join('\n'));
  assert.equal(r2.merged?.done, true, second.lines.join('\n'));
  assert.equal(rev(bare, 'main'), rev(root, 'work'), 'now main holds the signed work');
  assert.equal(rev(root, 'main'), rev(bare, 'main'));
  // a third time there is nothing to offer
  const third = owner([]);
  const r3 = await sign(root, third);
  assert.equal(r3.merged, undefined);
  assert.equal(third.prompts.length, 0);
});

test('part 3 (way 1): the same line in Spanish speaks to the owner in tú', () => {
  const es = catalog('es')('sign.merge_skipped', { into: 'main', branch: 'work' });
  assert.match(es, /todavía NO está en main/);
  assert.match(es, /Abre FIRMAR otra vez y escribe UNIR; te ofrece el paso de nuevo\.$/);
  assert.doesNotMatch(es, /\bsu\b|\busted\b/i);
});

test('part 3 (way 3): a second order that overlaps only in the log is not merged by FIRMAR: it names the order to sign first', async () => {
  const { root, bare } = delivered();
  const otherHead = otherComputerPushesToMain(bare, '.analucia/events.jsonl', '{"other":"order"}\n');
  const o = owner(['close', 'merge']);
  await sign(root, o);
  assert.equal(rev(bare, 'main'), otherHead, 'no automatic merge of the log');
  assert.match(o.lines.join('\n'), /FIRMAR does not merge them by itself\. The order to sign first is the one already on main: ORD-0099\./);
});
