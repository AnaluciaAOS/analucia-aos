// ORD-0051 part 5: the life of an order after delivery. Scratch repositories with a local bare remote.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { sign } from '../lib/sign.mjs';
import { replay } from '../lib/state.mjs';
import { typedWord } from '../lib/owner-words.mjs';
import { placeAmendment } from '../lib/orders-from-decisions.mjs';
import { decideReview, requestReview, reviewState } from '../lib/review.mjs';
import { lintOrder } from '../lib/order-linter.mjs';
import { alignOutcome } from './outcome-align.mjs';
import { checkPush, isOwnerDirectorPath, trailerProblems } from '../lib/guards.mjs';
import { pluginNews, versionMismatch } from '../lib/update.mjs';
import { catalog } from '../lib/onboarding.mjs';
import { dispatchLines, firstRunLine, firstRunWaits } from '../lib/first-run.mjs';
import { nextLine, nextStep } from '../lib/next.mjs';
import { dispatch } from '../lib/dispatch.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...alignOutcome(root, args), '--root', root], { encoding: 'utf8', input: '', env });
const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
const rev = (cwd, ref) => git(cwd, 'rev-parse', ref).stdout.trim();

const orderFile = (id, extra = '') => ['---', `id: ${id}`, 'title: T', 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 2', '---', '', '## Acceptance criteria', '', '- [ ] x', '', extra].join('\n');
function delivered({ track = true, queuedOnly = false, checks = null, baseFiles = {}, workFiles = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-after-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 2, locale: 'en' })}\n`);
  writeFileSync(logPath(root), '');
  writeFileSync(join(a, 'evidence', 'report.md'), '# r\n\n## Evidencia\n\nx\n\nOUTCOME: done\n');
  const id = 'ORD-0001';
  writeFileSync(join(a, 'orders', `${id}.md`), orderFile(id));
  writeFileSync(join(a, 'verify', `${id}.json`), JSON.stringify({ order: id, checks: checks ?? [{ name: 'c', run: 'exit 0', expect_exit: 0 }] }));
  for (const [p, body] of Object.entries(baseFiles)) { mkdirSync(join(root, p, '..'), { recursive: true }); writeFileSync(join(root, p), body); }
  const files = {};
  for (const rel of [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`]) files[rel] = hashLF(readFileSync(join(root, rel)));
  writeFileSync(join(a, 'director.lock'), JSON.stringify({ files }));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: id });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'ready', to: 'queued' } });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  const bare = mkdtempSync(join(tmpdir(), 'aos-after-bare-'));
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'switch', '-q', '-c', 'work');
  if (queuedOnly) return { root, bare, id };
  assert.equal(aos(root, ['run', 'start', id]).status, 0);
  writeFileSync(join(root, 'work.txt'), 'done\n');
  for (const [p, body] of Object.entries(workFiles)) writeFileSync(join(root, p), body);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', `work\n\nAnalucia-Order: ${id}`);
  assert.equal(aos(root, ['run', 'finish', id, '--outcome', 'done', '--evidence', '.analucia/evidence/report.md']).status, 0);
  if (track) assert.equal(git(root, 'push', '-q', '-u', 'origin', 'work').status, 0);
  return { root, bare, id };
}
const owner = (answers) => {
  const lines = [];
  const prompts = [];
  return { isTTY: true, lines, prompts, out: (s) => lines.push(s), ask: async (q) => { prompts.push(q); return answers.length ? answers.shift() : ''; } };
};
const stateOf = (root, id) => replay(readLog(root).events).orders[id].state;

test('typedWord reads CLOSE, MERGE, PLACE and the Spanish forms in any case with outer spaces, never an Enter', () => {
  for (const w of ['close', 'Close', ' CLOSE ', 'cerrar', 'Cerrar']) assert.equal(typedWord(w, 'close'), true, w);
  for (const w of ['merge', 'Merge', 'unir', ' UNIR ']) assert.equal(typedWord(w, 'merge'), true, w);
  for (const w of ['place', 'Place', 'colocar']) assert.equal(typedWord(w, 'place'), true, w);
  for (const w of ['', '  ', 'yes', 'cerr', 'closed']) assert.equal(typedWord(w, 'close'), false, JSON.stringify(w));
});

test('FIRMAR closes with "close", pushes with -u on a branch without tracking, and moves main by reference with a loose change in the folder', async () => {
  const { root, bare, id } = delivered({ track: false });
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', '@{u}').status !== 0, true, 'the branch has no upstream before FIRMAR');
  writeFileSync(join(root, 'loose.txt'), 'a loose change nobody committed\n'); // untracked
  const o = owner(['close', 'Merge']);
  const r = await sign(root, o);
  assert.deepEqual(r.signed, [id]);
  assert.equal(r.pushed, true, o.lines.join('\n'));
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', '@{u}').stdout.trim(), 'origin/work', 'tracking created by -u');
  assert.equal(r.merged?.done, true, o.lines.join('\n'));
  assert.equal(rev(root, 'main'), rev(root, 'work'), 'local main moved to the order branch');
  assert.equal(rev(bare, 'main'), rev(root, 'work'), 'main of the remote moved');
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'work', 'the folder stays on the order branch');
  assert.equal(readFileSync(join(root, 'loose.txt'), 'utf8'), 'a loose change nobody committed\n');
});

test('a wrong word says what it did not do and the one next step', async () => {
  const { root, id } = delivered();
  const o = owner(['close', 'no']);
  const r = await sign(root, o);
  assert.deepEqual(r.signed, [id]);
  assert.match(o.lines.join('\n'), /Nothing was merged.*Open FIRMAR again and type MERGE/);
  const d = delivered();
  const o2 = owner(['nope']);
  await assert.rejects(() => sign(d.root, o2), /Open FIRMAR again and type CLOSE/);
});

test('a failed push to main is said in one line with the step that fixes it, and FIRMAR offers the merge again', async () => {
  const { root, bare, id } = delivered();
  // the remote refuses every push to main
  mkdirSync(join(bare, 'hooks'), { recursive: true });
  writeFileSync(join(bare, 'hooks', 'pre-receive'), '#!/bin/sh\nwhile read old new ref; do [ "$ref" = "refs/heads/main" ] && { echo "main is locked" >&2; exit 1; }; done\nexit 0\n', { mode: 0o755 });
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  assert.equal(r.merged?.done, false);
  assert.match(o.lines.join('\n'), /main was NOT updated/);
  assert.match(o.lines.join('\n'), /open FIRMAR again; it offers the merge again/);
  assert.notEqual(rev(root, 'main'), rev(root, 'work'));
  // the next FIRMAR offers the merge again (nothing delivered is left, the signed branch is still ahead of main)
  const o2 = owner([]);
  await sign(root, o2).catch(() => {});
  assert.equal(stateOf(root, id), 'closed');
});

test('an amendment on a delivered order requeues it by itself, recorded', () => {
  const { root, id } = delivered();
  assert.equal(stateOf(root, id), 'delivered');
  placeAmendment(root, 'AMD-0001', '---\nid: AMD-0001\namends: ORD-0001\n---\n\n# x\n', id);
  assert.equal(stateOf(root, id), 'queued');
  const changes = readLog(root).events.filter((e) => e.type === 'order.state_changed' && e.subject === id).map((e) => `${e.payload.from}>${e.payload.to}`);
  assert.deepEqual(changes.slice(-2), ['delivered>active', 'active>queued']);
  assert.equal(replay(readLog(root).events).orders[id].reopens, 1);
});

test('FIRMAR gives a delivered order back with a note of at least 10 letters; a short note gives nothing back', async () => {
  const { root, id } = delivered();
  const short = owner(['giveback', 'too short']);
  await sign(root, short).catch(() => {});
  assert.equal(stateOf(root, id), 'verified'); // the checks passed and nothing was given back
  assert.match(short.lines.join('\n'), /not sent back: the note has fewer than 10 letters/);
  const ok = owner(['devolver', 'the rule of part two is missing its test']);
  await sign(root, ok);
  assert.equal(stateOf(root, id), 'queued');
  const last = readLog(root).events.filter((e) => e.type === 'order.state_changed' && e.subject === id).at(-1);
  assert.match(last.payload.reason, /the rule of part two is missing its test/);
});

test('a review document of a closed order that an open order names waits for it: one line, no question', () => {
  const { root, id } = delivered();
  const doc = '.analucia/evidence/notes.md';
  writeFileSync(join(root, doc), '# Notes\n\nText.\n\n## Decisiones\n\nNinguna\n');
  requestReview(root, doc, { order: id });
  // close ORD-0001 in the log, open ORD-0002 that names the document in its scope
  appendEvent(root, { type: 'order.state_changed', actor: 'system', subject: id, payload: { from: 'delivered', to: 'verified' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'owner', subject: id, payload: { from: 'verified', to: 'closed' } });
  const two = 'ORD-0002';
  writeFileSync(join(root, '.analucia', 'orders', `${two}.md`), orderFile(two, `Scope: ${doc}\n`));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: two });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: two, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: two, payload: { from: 'ready', to: 'queued' } });
  const d = reviewState(root).find((x) => x.path === doc);
  assert.equal(d.shownIn, two);
  assert.equal(d.waitsFor, two);
});

test('FIRMAR never shows a document of a closed order again', async () => {
  const { root, id } = delivered();
  const doc = '.analucia/evidence/old.md';
  writeFileSync(join(root, doc), '# Old\n\nText.\n\n## Decisiones\n\nNinguna\n');
  requestReview(root, doc, { order: id });
  appendEvent(root, { type: 'order.state_changed', actor: 'system', subject: id, payload: { from: 'delivered', to: 'verified' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'owner', subject: id, payload: { from: 'verified', to: 'closed' } });
  // ORD-0056 part 3: a closed order whose work is not on main yet is offered the step to main when FIRMAR opens; this test is
  // about documents, so the work of the order is already on main here.
  assert.equal(git(root, 'push', '-q', '--no-verify', 'origin', 'work:main').status, 0);
  const o = owner([]);
  await sign(root, o);
  assert.doesNotMatch(o.lines.join('\n'), /old\.md/);
  assert.equal(o.prompts.length, 0);
});

test('no text the owner sees asks for a forced push', () => {
  const dir = fileURLToPath(new URL('../i18n/', import.meta.url));
  const force = /git push[^"\\n]*(--force|--force-with-lease|\s-f\b|\s\+\w)/i;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) assert.doesNotMatch(readFileSync(join(dir, f), 'utf8'), force, f);
  const launch = fileURLToPath(new URL('../lib/launchers.mjs', import.meta.url));
  assert.doesNotMatch(readFileSync(launch, 'utf8'), force);
  const sign = fileURLToPath(new URL('../lib/sign.mjs', import.meta.url));
  assert.doesNotMatch(readFileSync(sign, 'utf8'), /\[[^\]\n]*'push'[^\]\n]*('--force|'-f'|'\+)/);
});

test('a migration or data_op order must rehearse the write and the rollback with counts', () => {
  const order = (kind) => `---\nid: ORD-0001\nkind: ${kind}\n---\n\n## If this fails, do this\n\n| Check | Who | Action |\n|---|---|---|\n| the data | executor | fix the script |\n`;
  const plain = { checks: [{ name: 'the data', run: 'true', expect_exit: 0 }] };
  assert.ok(lintOrder(order('migration'), plain).some((p) => /must rehearse on a scratch copy/.test(p)));
  assert.ok(lintOrder(order('data_op'), plain).some((p) => /must rehearse/.test(p)));
  assert.ok(!lintOrder(order('fix'), plain).some((p) => /must rehearse/.test(p)));
  const good = { checks: [{ name: 'the data', run: 'node scripts/rehearse.mjs --write then --rollback and compare the counts before, after write and after rollback', expect_exit: 0 }] };
  assert.ok(!lintOrder(order('migration'), good).some((p) => /must rehearse/.test(p)));
});

// ORD-0051 part 5 item 2 (OBS-254, AMD-0036): two versions never speak without saying so.
const pluginJson = (v) => `${JSON.stringify({ name: 'analucia', version: v })}\n`;
function withPlugin(root, version) {
  mkdirSync(join(root, 'plugins', 'analucia', '.claude-plugin'), { recursive: true });
  writeFileSync(join(root, 'plugins', 'analucia', '.claude-plugin', 'plugin.json'), pluginJson(version));
}
function fakeInstall(version) {
  const cfg = mkdtempSync(join(tmpdir(), 'aos-cfg-'));
  const dir = join(cfg, 'plugins', 'cache', 'analucia-aos', 'analucia', version);
  mkdirSync(join(dir, 'bin'), { recursive: true });
  mkdirSync(join(dir, '.claude-plugin'), { recursive: true });
  writeFileSync(join(dir, 'bin', 'aos.mjs'), '');
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), pluginJson(version));
  return { env: { ...process.env, CLAUDE_CONFIG_DIR: cfg }, dir };
}

test('the start summary says in its first line which version writes it when it is not the repository copy', () => {
  const { root } = delivered();
  withPlugin(root, '0.10.0');
  const old = fakeInstall('0.9.0');
  const m = versionMismatch(root, { pluginDir: old.dir });
  assert.deepEqual(m, { running: '0.9.0', repo: '0.10.0' });
  const same = fakeInstall('0.10.0');
  assert.equal(versionMismatch(root, { pluginDir: same.dir }), null);
  const hook = spawnSync(process.execPath, [AOS, 'hook', 'session-start', '--root', root], { encoding: 'utf8', input: '{}', env });
  assert.equal(hook.status, 0);
  // the CLI runs from the repository copy of this checkout, so its running version is the one of the plugin directory
  const first = hook.stdout.split('\n')[0];
  const running = JSON.parse(readFileSync(fileURLToPath(new URL('../.claude-plugin/plugin.json', import.meta.url)), 'utf8')).version;
  if (running !== '0.10.0') assert.match(first, new RegExp(`^Version: this session is written by plugin ${running.replace(/\./g, '\\.')}; the copy in this repository is 0\\.10\\.0\\.$`));
  else assert.doesNotMatch(first, /^Version:/);
});

test('after a CLOSE that brings a higher plugin version to main FIRMAR says what this PC does, and installs nothing', () => {
  const { root } = delivered();
  withPlugin(root, '0.10.0');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', `plugin version\n\nAnalucia-Order: ORD-0001`);
  git(root, 'branch', '-f', 'main', 'HEAD');
  const old = fakeInstall('0.9.0');
  // the public repository does not have it yet
  assert.deepEqual(pluginNews(root, 'main', { env: old.env, pluginDir: old.dir }), { key: 'sign.plugin_pending', have: '0.9.0', new: '0.10.0' });
  // the public repository has it
  const pub = mkdtempSync(join(tmpdir(), 'aos-public-'));
  git(pub, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'public', pub);
  assert.equal(git(root, 'push', '-q', 'public', 'main:main').status, 0);
  assert.deepEqual(pluginNews(root, 'main', { env: old.env, pluginDir: old.dir }), { key: 'sign.plugin_update', have: '0.9.0', new: '0.10.0' });
  // this PC already has it: nothing to say
  const fresh = fakeInstall('0.10.0');
  assert.equal(pluginNews(root, 'main', { env: fresh.env, pluginDir: fresh.dir }), null);
  assert.equal(readdirSync(join(old.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'analucia-aos', 'analucia')).join(), '0.9.0', 'nothing was installed');
});

// ORD-0051 part 1 item 7: `aos verify` lists the changed tests in its evidence; FIRMAR shows the count before the typed CLOSE.
test('aos verify lists the changed tests in its evidence and FIRMAR says how many before CLOSE', async () => {
  const before = ["import test from 'node:test';", "test('keeps x', () => {", '  assert.equal(f(1), 1);', '  assert.equal(f(2), 2);', '});', ''].join('\n');
  const after = before.replace('f(2), 2', 'f(2), 9');
  const { root, id } = delivered({
    checks: [{ name: 'part 1: changed tests named', run: 'exit 0 # aos check changed-tests ORD-0001 --from main', expect_exit: 0 }],
    baseFiles: { 'plugins/x/tests/a.test.mjs': before },
    workFiles: { 'plugins/x/tests/a.test.mjs': after },
  });
  const o = owner(['no']);
  await sign(root, o).catch(() => {});
  const text = o.lines.join('\n');
  assert.match(text, /1 test\(s\) changed their expected result: they are named in the report\./);
  assert.ok(text.indexOf('changed their expected result') < text.indexOf('Type CLOSE') || o.prompts.some((p) => /CLOSE/.test(p)), 'before the question');
  const ev = readdirSync(join(root, '.analucia', 'evidence', id)).filter((f) => /^verify-/.test(f)).sort().at(-1);
  const evidence = readFileSync(join(root, '.analucia', 'evidence', id, ev), 'utf8');
  assert.match(evidence, /changed tests \(1\) from \w+:\n {2}- plugins\/x\/tests\/a\.test\.mjs: "keeps x" \(1 assertion\(s\) removed or changed\)/);
});

// ORD-0051 part 5 item 5 (OBS-239, AMD-0036): the up-to-date step. Two orders that overlap only in the log do not merge by themselves.
async function otherComputerPushesToMain(bare, file, content, trailerId) {
  const other = mkdtempSync(join(tmpdir(), 'aos-after-other-'));
  git(other, 'clone', '-q', bare, '.');
  git(other, 'config', 'user.name', 'o');
  git(other, 'config', 'user.email', 'o@example.com');
  mkdirSync(join(other, file, '..'), { recursive: true });
  writeFileSync(join(other, file), content);
  git(other, 'add', '-A');
  git(other, 'commit', '-q', '-m', `other order${trailerId ? `\n\nAnalucia-Order: ${trailerId}` : ''}`);
  assert.equal(git(other, 'push', '-q', 'origin', 'main').status, 0);
  return other;
}

test('two orders that overlap only in the log: FIRMAR does not merge by itself, says so in one line with the order to sign first, and changes nothing', async () => {
  const { root, bare } = delivered();
  const log = readFileSync(join(root, '.analucia', 'events.jsonl'), 'utf8');
  await otherComputerPushesToMain(bare, '.analucia/events.jsonl', `${log}{"another":"order"}\n`, 'ORD-0099');
  const main = rev(root, 'main');
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  assert.equal(r.merged?.done, false);
  const text = o.lines.join('\n');
  assert.match(text, /both changed the event log \(one chain\), so FIRMAR does not merge them by itself\. The order to sign first is the one already on main: ORD-0099\. Nothing was changed/);
  assert.equal(rev(root, 'main'), main, 'main was not touched');
  assert.equal(o.prompts.some((p) => /Type MERGE/.test(p)), false, 'no merge was offered');
});

test('a commit of a closed order goes through the push guard end to end, and the same commit is refused while its order is not closed', async () => {
  const { root, id } = delivered();
  writeFileSync(join(root, '.analucia', 'project.json'), `${JSON.stringify({ wip_limit: 2, locale: 'en', github_owner: 'owner' })}\n`);
  git(root, 'config', 'credential.https://github.com.username', 'owner');
  const url = 'https://owner@github.com/owner/repo.git';
  const later = (name) => {
    writeFileSync(join(root, name), 'x\n');
    git(root, 'add', name);
    assert.equal(spawnSync('git', ['-C', root, 'commit', '-q', '-m', `after the run\n\nAnalucia-Order: ${id}`], { encoding: 'utf8', env: { ...env, GIT_COMMITTER_DATE: new Date(Date.now() + 3600e3).toISOString() } }).status, 0);
  };
  later('before.txt');
  assert.throws(() => checkPush(root, { url, env: {} }), (x) => x.code === 'E_COMMIT_AFTER_FINISH', 'not closed: the late commit is refused');
  git(root, 'reset', '-q', '--soft', 'HEAD~1');
  git(root, 'rm', '-q', '-f', 'before.txt');
  const r = await sign(root, owner(['close', 'no']));
  assert.deepEqual(r.signed, [id]);
  later('after.txt');
  const ok = checkPush(root, { url, env: {} });
  assert.equal(ok.commits >= 1, true, 'closed: the guard lets the commit through');
});

// ORD-0051 part 5 item 4 (AMD-0036): an approval given before the last commit of the open order on that file does not count.
test('an approval given before the last commit of the open order on the file does not count, even when the bytes came back; a status-only commit does not void it', () => {
  const { root, id } = delivered({ queuedOnly: true });
  git(root, 'switch', '-q', '-c', `${id.toLowerCase()}-doc`);
  const at = (hoursFromNow) => ({ ...env, GIT_COMMITTER_DATE: new Date(Date.now() + hoursFromNow * 3600e3).toISOString(), GIT_AUTHOR_DATE: new Date(Date.now() + hoursFromNow * 3600e3).toISOString() });
  const commit = (hours, msg) => { git(root, 'add', '-A'); assert.equal(spawnSync('git', ['-C', root, 'commit', '-q', '-m', `${msg}\n\nAnalucia-Order: ${id}`], { encoding: 'utf8', env: at(hours) }).status, 0); };
  const doc = (body, status = 'open') => `# Doc\n\n${body}\n\n## Decisiones\n\nNinguna\n\n## Estado\n\n${status}\n`;
  const status = (p) => reviewState(root).find((d) => d.path === p).status;
  // two documents, committed an hour ago; the owner approves both now
  for (const p of ['a.md', 'b.md']) writeFileSync(join(root, p), doc('first'));
  commit(-1, 'documents');
  for (const p of ['a.md', 'b.md']) { requestReview(root, p, { order: id }); decideReview(root, p, { decision: 'approve' }); assert.equal(status(p), 'approve', p); }
  // a.md changes and comes back to the same bytes, in commits dated after the approval
  writeFileSync(join(root, 'a.md'), doc('second'));
  commit(1, 'change');
  writeFileSync(join(root, 'a.md'), doc('first'));
  commit(2, 'back');
  assert.equal(status('a.md'), 'waiting', 'the approval predates the last commit on the file');
  // ORD-0051 part 6 item 4: FIRMAR can say which commits came after the approval
  assert.deepEqual(reviewState(root).find((d) => d.path === 'a.md').voidedBy.map((c) => c.subject), ['change', 'back']);
  // b.md changes only its ## Estado, in a commit dated after the approval
  writeFileSync(join(root, 'b.md'), doc('first', 'in review'));
  commit(3, 'status');
  assert.equal(status('b.md'), 'approve', 'a status-only change keeps the approval');
});

// ORD-0051 part 5 item 3 (OBS-255, AMD-0036): the first run after PLACE has someone who opens it.
test('with no run open, the first run of a placed order is opened by the director: FIRMAR and `aos next` say it with one function', () => {
  const { root, id } = delivered({ queuedOnly: true });
  const t = catalog('en');
  const line = firstRunLine(t, id);
  assert.match(line, new RegExp(`The card of run 1 of ${id} is opened by the director: type AVANZA in their session`));
  const events = readLog(root).events;
  assert.equal(firstRunWaits(events, id), true);
  // FIRMAR: the dispatcher's last line becomes that line, not "the executor that ends the current run proposes it"
  const lines = dispatchLines(dispatch(root), t, root);
  assert.equal(lines.at(-1), line);
  assert.doesNotMatch(lines.join('\n'), /executor that ends the current run/);
  // `aos next` of a director session says it first, with the same text
  appendEvent(root, { type: 'role.declared', actor: 'director', subject: null, agent: { session: 'dir-1' }, payload: { role: 'director' } });
  assert.equal(nextStep(root, { explicit: true, session: 'dir-1' }).key, 'next.first_run_card');
  assert.equal(nextLine(root, { explicit: true, session: 'dir-1' }), `Next (director): ${line}`);
  // another session still gets the executor's step
  assert.equal(nextStep(root, { explicit: true, session: 'ex-1' }).key, 'next.queued');
  // once a run has started, the line is gone
  assert.equal(aos(root, ['run', 'start', id]).status, 0);
  assert.equal(firstRunWaits(readLog(root).events, id), false);
});

// ORD-0051 part 5 item 1 (OBS-257, AMD-0036): FIRMAR never says OK while GitHub is behind.
const refusing = (bare, only) => {
  mkdirSync(join(bare, 'hooks'), { recursive: true });
  const body = only
    ? `#!/bin/sh\nwhile read old new ref; do [ "$ref" = "refs/heads/${only}" ] && { echo "${only} is locked" >&2; exit 1; }; done\nexit 0\n`
    : '#!/bin/sh\necho "the remote is closed" >&2\nexit 1\n';
  writeFileSync(join(bare, 'hooks', 'pre-receive'), body, { mode: 0o755 });
};
const accepting = (bare) => writeFileSync(join(bare, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

test('FIRMAR ends in ERROR when GitHub is behind, offers no CLOSE, and the next FIRMAR retries the upload first', async () => {
  const { root, bare, id } = delivered();
  // a commit made after the push that GitHub has not got yet, and a remote that refuses it
  writeFileSync(join(root, 'late.txt'), 'late\n');
  git(root, 'add', 'late.txt');
  git(root, 'commit', '-q', '-m', `late\n\nAnalucia-Order: ${id}`);
  refusing(bare);
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  assert.ok(r.behind.length >= 1, 'GitHub lacks the branch');
  assert.match(o.lines.join('\n'), /ERROR: GitHub lacks work that is on this computer \(branch: work\).*Open FIRMAR again: it retries the upload/);
  assert.equal(o.prompts.length, 0, `no PLACE and no CLOSE is offered while GitHub is behind: ${o.lines.join(' | ')}`);
  assert.doesNotMatch(o.lines.join('\n'), /--no-verify/);
  assert.equal(stateOf(root, id), 'delivered');
  accepting(bare);
  const o2 = owner(['close', 'merge']);
  const r2 = await sign(root, o2);
  assert.deepEqual(r2.signed, [id], o2.lines.join('\n'));
  assert.equal(r2.behind, undefined, 'the retry brought GitHub up to date');
  assert.equal(rev(bare, 'work'), rev(root, 'work'));
});

test('a push FIRMAR made that GitHub refused ends the window in ERROR, never OK', async () => {
  const { root, bare } = delivered();
  refusing(bare, 'main');
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  assert.deepEqual(r.behind.map((b) => b.branch), ['main']);
  assert.match(o.lines.join('\n'), /ERROR: GitHub lacks work.*\(branch: main\)/);
  const cmd = spawnSync(process.execPath, [AOS, 'sign', '--root', root], { encoding: 'utf8', input: '', env });
  assert.notEqual(cmd.status, 0, 'never exit 0 with GitHub behind');
  assert.doesNotMatch(cmd.stdout, /^OK:/m);
});

test('every commit FIRMAR creates (placement, sign-off, up-to-date merge) goes through the push guard', async () => {
  const { root, bare, id } = delivered();
  // another computer moved main with a file this order does not touch
  const other = mkdtempSync(join(tmpdir(), 'aos-after-other-'));
  git(other, 'clone', '-q', bare, '.');
  git(other, 'config', 'user.name', 'o');
  git(other, 'config', 'user.email', 'o@example.com');
  writeFileSync(join(other, 'other.txt'), 'x\n');
  git(other, 'add', '-A');
  git(other, 'commit', '-q', '-m', 'other');
  assert.equal(git(other, 'push', '-q', 'origin', 'main').status, 0);
  const before = rev(root, 'HEAD');
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  assert.deepEqual(r.signed, [id], o.lines.join('\n'));
  assert.equal(r.merged?.done, true, o.lines.join('\n'));
  // the commits FIRMAR made: everything after the start except what came from the other computer (already on GitHub)
  const commits = git(root, 'rev-list', '--reverse', `${before}..HEAD`, `^${rev(other, 'HEAD')}`).stdout.split('\n').filter(Boolean);
  const merges = commits.filter((c) => git(root, 'rev-list', '--parents', '-n', '1', c).stdout.trim().split(' ').length > 2);
  assert.equal(merges.length, 1, 'main was brought up to date with a merge commit');
  assert.match(git(root, 'log', '-1', '--format=%B', merges[0]).stdout, new RegExp(`^Analucia-Order: ${id}$`, 'm'));
  assert.deepEqual(trailerProblems(root, commits, { started: new Set([id]) }).trailers, [], 'the guard finds no code commit without its trailer');
  // the placement commit touches only these paths: log, lock, orders, verify, rollback
  for (const p of ['.analucia/events.jsonl', '.analucia/director.lock', '.analucia/orders/ORD-0002.md', '.analucia/verify/ORD-0002.json', '.analucia/rollback/ORD-0002.md']) assert.equal(isOwnerDirectorPath(p), true, p);
});
