// ORD-0051 part 1: the check library, the empty-input rule, who-fixes, changed-tests, the library lock and the linter.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CHECK_NAMES, changedTestsOf, runCheck, whoLine } from '../lib/check-library.mjs';
import { denyMet } from '../lib/permissions.mjs';
import { failureTable, libraryProblems, lintOrder } from '../lib/order-linter.mjs';
import { appendEvent } from '../lib/log.mjs';
import { validateTree } from '../lib/validate.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const aos = (root, ...args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8' });
const gitIn = (root, ...a) => spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
const scratch = () => {
  const root = mkdtempSync(join(tmpdir(), 'aos-lib-'));
  gitIn(root, 'init', '-q', '-b', 'main');
  return root;
};
const put = (root, rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
const commit = (root, msg) => { gitIn(root, 'add', '-A'); gitIn(root, 'commit', '-q', '-m', msg); return gitIn(root, 'rev-parse', 'HEAD').stdout.trim(); };
const run = (root, name, args = [], opts = {}) => runCheck(root, name, args, opts);

test('aos check --list names every check of the library', () => {
  const r = aos('.', 'check', '--list');
  assert.equal(r.status, 0);
  for (const n of ['paths', 'trailer', 'report-line', 'text', 'report-section', 'suite', 'pushed', 'public-main', 'installed-version', 'live', 'smoke', 'lab-cells', 'counts', 'changed-tests']) {
    assert.ok(CHECK_NAMES.includes(n), n);
    assert.match(r.stdout, new RegExp(`^${n}:`, 'm'));
  }
});

test('release push sends the release commit alone to release-<version>, never to main, and prints the address', async () => {
  const { releasePush } = await import('../lib/release-push.mjs');
  const root = scratch();
  const bare = mkdtempSync(join(tmpdir(), 'aos-pub-'));
  gitIn(bare, 'init', '-q', '--bare', '-b', 'main');
  gitIn(root, 'remote', 'add', 'public', bare);
  put(root, 'a.txt', '1');
  const sha = commit(root, 'release commit');
  const r = releasePush(root, '0.10.0');
  assert.equal(r.branch, 'release-0.10.0');
  assert.equal(gitIn(bare, 'rev-parse', 'refs/heads/release-0.10.0').stdout.trim(), sha);
  assert.notEqual(gitIn(bare, 'rev-parse', '-q', '--verify', 'refs/heads/main').status, 0, 'main of the public repository is untouched');
  assert.throws(() => releasePush(root, 'not-a-version'), /usage/);
  assert.match(aos(root, 'release', 'push').stderr, /usage/);
});

test('every failure says who fixes it, on one line', async () => {
  const root = scratch();
  const r = await run(root, 'text', ['has', 'nope.md', 'x']);
  assert.equal(r.ok, false);
  assert.match(whoLine(r), /^who fixes it: (executor|director|owner): \S/);
  const cli = aos(root, 'check', 'report-line', 'nope.md', 'x');
  assert.equal(cli.status, 1);
  assert.match(cli.stdout, /who fixes it: executor: /);
});

test('missing input fails with "nothing to check" for every file-reading check', async () => {
  const root = scratch();
  for (const [name, args, opts] of [['text', ['has', 'a.md', 'x'], {}], ['report-line', ['a.md', 'x'], {}], ['report-section', ['a.md', '## S'], {}], ['counts', ['a.md', 'Total'], {}], ['lab-cells', ['a.md'], { snapshot: 'b.md' }]]) {
    const r = await run(root, name, args, opts);
    assert.equal(r.ok, false, name);
    assert.match(r.lines.join('\n'), /nothing to check/, name);
  }
  put(root, 'f.txt', 'x\n');
  const c1 = commit(root, 'one');
  const none = await run(root, 'paths', ['ORD-0001'], { from: c1, allow: 'x/**', to: c1 });
  assert.equal(none.ok, false);
  assert.match(none.lines.join('\n'), /nothing to check/);
  const noTrailer = await run(root, 'trailer', ['ORD-0001'], { from: c1 });
  assert.equal(noTrailer.ok, false);
  assert.match(noTrailer.lines.join('\n'), /nothing to check/);
});

test('empty input fails and passes only with the flag', async () => {
  const root = scratch();
  put(root, 'empty.md', '');
  put(root, 'sec.md', '# T\n\n## Empty\n\n## Full\nbody\n');
  put(root, 'rep.md', 'a line\n');
  assert.equal((await run(root, 'text', ['has', 'empty.md', ''])).ok, false);
  assert.equal((await run(root, 'text', ['lacks', 'empty.md', 'zzz'])).ok, false);
  assert.equal((await run(root, 'text', ['lacks', 'empty.md', 'zzz'], { 'empty-ok': true })).ok, true);
  assert.equal((await run(root, 'report-section', ['sec.md', '## Empty'])).ok, false);
  assert.equal((await run(root, 'report-section', ['sec.md', '## Empty'], { 'empty-ok': true })).ok, true);
  assert.equal((await run(root, 'report-section', ['sec.md', '## Full'])).ok, true);
  assert.equal((await run(root, 'report-line', ['rep.md', '^absent$'])).ok, false);
  assert.match((await run(root, 'report-line', ['rep.md', '^absent$'])).lines.join(), /nothing to check/);
  assert.equal((await run(root, 'report-line', ['rep.md', '^absent$'], { 'empty-ok': true })).ok, true);
  assert.equal((await run(root, 'report-line', ['rep.md', '^a line$'])).ok, true);
});

test('report-line and text are UTF-8 safe', async () => {
  const root = scratch();
  put(root, 'r.md', 'Acción del año\r\nPart 1: done\r\n');
  assert.equal((await run(root, 'report-line', ['r.md', '^Acción del año$'])).ok, true);
  assert.equal((await run(root, 'text', ['has', 'r.md', 'año'])).ok, true);
});

test('paths: allowed paths pass, the log and director files of other orders are always allowed, others fail', async () => {
  const root = scratch();
  put(root, 'a.txt', '1');
  const base = commit(root, 'base');
  put(root, 'src/x.mjs', '1');
  put(root, '.analucia/events.jsonl', '{}\n');
  put(root, '.analucia/orders/ORD-0002.md', 'o');
  put(root, '.analucia/evidence/ORD-0001/report.md', 'r');
  const to = commit(root, 'work');
  assert.equal((await run(root, 'paths', ['ORD-0001'], { from: base, to, allow: 'src/**' })).ok, true);
  put(root, 'other/y.txt', '1');
  const to2 = commit(root, 'more');
  const bad = await run(root, 'paths', ['ORD-0001'], { from: base, to: to2, allow: 'src/**' });
  assert.equal(bad.ok, false);
  assert.match(bad.lines.join('\n'), /other\/y\.txt/);
  assert.equal(bad.who, 'executor');
});

test('trailer passes with the trailer and fails without', async () => {
  const root = scratch();
  put(root, 'a.txt', '1');
  const base = commit(root, 'base');
  put(root, 'src/x.mjs', '1');
  commit(root, 'work\n\nAnalucia-Order: ORD-0001');
  assert.equal((await run(root, 'trailer', ['ORD-0001'], { from: base })).ok, true);
  put(root, 'src/y.mjs', '1');
  commit(root, 'in between without trailer');
  put(root, 'src/z.mjs', '1');
  commit(root, 'last\n\nAnalucia-Order: ORD-0001');
  assert.equal((await run(root, 'trailer', ['ORD-0001'], { from: base })).ok, false);
});

test('counts: numbers that add up pass, others fail', async () => {
  const root = scratch();
  put(root, 'c.md', 'Total 12 = 5 + 7\n');
  assert.equal((await run(root, 'counts', ['c.md', '^Total'])).ok, true);
  put(root, 'c.md', 'Total 12 = 5 + 6\n');
  assert.equal((await run(root, 'counts', ['c.md', '^Total'])).ok, false);
});

test('lab-cells: only last cells may change', async () => {
  const root = scratch();
  put(root, 'snap.md', '| id | what | state |\n|---|---|---|\n| 1 | a | open |\n');
  put(root, 'lab.md', '| id | what | state |\n|---|---|---|\n| 1 | a | closed |\n');
  assert.equal((await run(root, 'lab-cells', ['lab.md'], { snapshot: 'snap.md' })).ok, true);
  put(root, 'lab.md', '| id | what | state |\n|---|---|---|\n| 1 | b | closed |\n');
  assert.equal((await run(root, 'lab-cells', ['lab.md'], { snapshot: 'snap.md' })).ok, false);
  put(root, 'empty.md', 'no table\n');
  assert.equal((await run(root, 'lab-cells', ['empty.md'], { snapshot: 'empty.md' })).ok, false);
});

test('pushed: the branch carries the order commit', async () => {
  const root = scratch();
  const remote = mkdtempSync(join(tmpdir(), 'aos-lib-remote-'));
  gitIn(remote, 'init', '-q', '--bare', '-b', 'main');
  gitIn(root, 'remote', 'add', 'origin', remote);
  put(root, 'a.txt', '1');
  commit(root, 'work\n\nAnalucia-Order: ORD-0001');
  assert.equal((await run(root, 'pushed', ['ORD-0001'], { branch: 'main' })).ok, false);
  gitIn(root, 'push', '-q', '-u', 'origin', 'main');
  assert.equal((await run(root, 'pushed', ['ORD-0001'], { branch: 'main' })).ok, true);
});

test('public-main: a squash, a merge commit and a rebase of one commit pass; a different tree never', async () => {
  const root = scratch();
  put(root, 'a.txt', '1');
  const previous = commit(root, 'public 1');
  gitIn(root, 'checkout', '-q', '-b', 'release');
  put(root, 'a.txt', '2');
  const release = commit(root, 'release');
  const mk = (how) => {
    gitIn(root, 'checkout', '-q', '-B', `m-${how}`, previous);
    if (how === 'squash') { gitIn(root, 'merge', '--squash', 'release'); gitIn(root, 'commit', '-q', '-m', 'squash'); }
    if (how === 'merge') { put(root, 'side.txt', 's'); commit(root, 'side'); gitIn(root, 'checkout', '-q', '-B', 'm-merge2', previous); gitIn(root, 'merge', '--no-ff', '-q', '-m', 'merge', 'release'); }
    if (how === 'rebase') gitIn(root, 'cherry-pick', release);
    if (how === 'other') { put(root, 'a.txt', '3'); commit(root, 'different'); }
    return gitIn(root, 'rev-parse', 'HEAD').stdout.trim();
  };
  for (const how of ['squash', 'merge', 'rebase']) {
    const main = mk(how);
    const r = await run(root, 'public-main', [], { main, release, previous });
    assert.equal(r.ok, true, `${how}: ${r.lines.join(' ')}`);
  }
  const bad = mk('other');
  const r = await run(root, 'public-main', [], { main: bad, release, previous });
  assert.equal(r.ok, false);
  assert.equal(r.who, 'owner');
  assert.equal((await run(root, 'public-main', [], { main: 'deadbeef', release, previous })).ok, false);
});

test('installed-version: nothing installed fails, a different version fails, the same passes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aos-cfg-'));
  assert.equal((await run('.', 'installed-version', ['0.10.0'], { 'config-dir': dir })).ok, false);
  put(dir, 'plugins/installed_plugins.json', JSON.stringify({ plugins: { 'analucia@analucia-aos': [{ scope: 'user', version: '0.9.0' }] } }));
  const bad = await run('.', 'installed-version', ['0.10.0'], { 'config-dir': dir });
  assert.equal(bad.ok, false);
  assert.equal(bad.who, 'owner');
  assert.equal((await run('.', 'installed-version', ['0.9.0'], { 'config-dir': dir })).ok, true);
});

// ---- changed-tests ----
const T = (body) => body.join('\n');
const base = T([
  "test('keeps x', () => {", '  assert.equal(f(1), 1);', '  assert.equal(f(2), 2);', '});',
  "test('keeps y', () => {", '  assert.equal(g(), 3);', '});',
  "test('old name', () => {", '  assert.equal(h(), 4);', '});',
  "test('to skip', () => {", '  assert.ok(true);', '});',
]);
test('changedTestsOf lists removed assertions, renamed and skipped tests, and not added assertions or fixtures', () => {
  const now = T([
    "test('keeps x', () => {", '  assert.equal(f(1), 1);', '});',
    "test('keeps y', () => {", '  assert.equal(g(), 3);', '  assert.equal(g(), 3);', '});',
    "test('new name', () => {", '  assert.equal(h(), 4);', '});',
    "test.skip('to skip', () => {", '  assert.ok(true);', '});',
  ]);
  const got = Object.fromEntries(changedTestsOf(base, now).map((c) => [c.test, c.why]));
  assert.match(got['keeps x'], /assertion/);
  assert.equal(got['keeps y'], undefined);
  assert.match(got['old name'], /renamed to "new name"/);
  assert.equal(got['to skip'], 'skipped');
  assert.deepEqual(changedTestsOf(base, base), []);
  assert.deepEqual(changedTestsOf(base, `${base}\n// a new fixture value\n`), []);
  assert.equal(changedTestsOf(base, T(["test('keeps y', () => {", '  assert.equal(g(), 3);', '});'])).filter((c) => c.why === 'removed').length, 3);
  assert.match(changedTestsOf(base, base.replace('f(2), 2', 'f(2), 9'))[0].why, /changed/);
});

test('changed-tests check: fails until the report names every listed test, and fails on an empty section', async () => {
  const root = scratch();
  put(root, 'plugins/p/tests/a.test.mjs', base);
  put(root, 'plugins/p/tests/fixtures/data.json', '{}');
  const from = commit(root, 'base');
  put(root, 'plugins/p/tests/fixtures/data.json', '{"a":1}');
  commit(root, 'fixture only\n\nAnalucia-Order: ORD-0001');
  assert.equal((await run(root, 'changed-tests', ['ORD-0001'], { from })).ok, true);
  put(root, 'plugins/p/tests/a.test.mjs', base.replace("test('old name'", "test('new name'").replace('  assert.equal(f(2), 2);\n', ''));
  commit(root, 'edit tests\n\nAnalucia-Order: ORD-0001');
  const r1 = await run(root, 'changed-tests', ['ORD-0001'], { from });
  assert.equal(r1.ok, false);
  assert.match(r1.lines.join('\n'), /"keeps x"/);
  assert.match(r1.lines.join('\n'), /"old name"/);
  put(root, '.analucia/evidence/ORD-0001/report.md', '# R\n\n## Tests whose expected result changed\n\n## Evidencia\n');
  const r2 = await run(root, 'changed-tests', ['ORD-0001'], { from });
  assert.equal(r2.ok, false);
  assert.match(r2.lines.join('\n'), /empty/);
  put(root, '.analucia/evidence/ORD-0001/report.md', '# R\n\n## Tests whose expected result changed\n- keeps x: the second case duplicated the first, so the old expectation was wrong\n\n## Evidencia\n');
  assert.equal((await run(root, 'changed-tests', ['ORD-0001'], { from })).ok, false);
  put(root, '.analucia/evidence/ORD-0001/report.md', '# R\n\n## Tests whose expected result changed\n- keeps x: the second case duplicated the first, so the old expectation was wrong\n- old name: it was renamed to say what it checks, nothing else changed\n\n## Evidencia\n');
  assert.equal((await run(root, 'changed-tests', ['ORD-0001'], { from })).ok, true);
});

// ---- the library lock and the linter ----
const v = (checks, extra = {}) => ({ order: 'ORD-0001', checks, ...extra });
test('the lock refuses a raw grep, a hand-written path list and a non-ASCII grep, and says which library check to use', () => {
  const raw = libraryProblems(v([{ name: 'a', run: "grep -q 'x' report.md | head -1", expect_exit: 0 }]));
  assert.equal(raw.length, 1);
  assert.match(raw[0], /aos check report-line/);
  assert.equal(libraryProblems(v([{ name: 'b', run: "grep -q 'acción' r.md", expect_exit: 0 }])).length, 1);
  assert.equal(libraryProblems(v([{ name: 'c', run: 'test "$(git diff --name-only a b)" = "x"', expect_exit: 0 }])).length, 0);
  for (const ok of ['node --test plugins/analucia/tests', 'node bin/aos.mjs check text has r.md x', 'node bin/aos.mjs validate', 'git merge-base --is-ancestor a b', 'test -s f && echo ok']) {
    assert.deepEqual(libraryProblems(v([{ name: 'ok', run: ok, expect_exit: 0 }])), [], ok);
  }
  assert.equal(libraryProblems(v([{ name: 'x', run: 'curl https://example.com', expect_exit: 0 }])).length, 1);
});

test('a build order needs suite and changed-tests', () => {
  const none = libraryProblems(v([{ name: 'a', run: 'true', expect_exit: 0 }]), { kind: 'build' });
  assert.equal(none.length, 2);
  const both = libraryProblems(v([{ name: 'a', run: 'node bin/aos.mjs check suite ORD-0001', expect_exit: 0 }, { name: 'b', run: 'node bin/aos.mjs check changed-tests ORD-0001 --from abc', expect_exit: 0 }]), { kind: 'build' });
  assert.deepEqual(both, []);
  assert.deepEqual(libraryProblems(v([{ name: 'a', run: 'true', expect_exit: 0 }]), { kind: 'research' }), []);
});

const ORDER = `---\nid: ORD-0001\n---\n\n# T\n\n## Part 1 — A\n\n1. Move \`src/old/\` to \`src/new/\`.\n\n## Part 2 — B\n\n1. Do it.\n\n## If this fails, do this\n\n| Check | Who | Action |\n|---|---|---|\n| part 1: a | executor | fix the test it names |\n| part 2: b | director | amend the scope |\n\n## Business rules\n\n- none\n`;
const goodV = v([{ name: 'part 1: a', run: 'true', expect_exit: 0 }, { name: 'part 2: b', run: 'true', expect_exit: 0 }]);
test('the linter accepts a complete order', () => {
  assert.deepEqual(lintOrder(ORDER, goodV), []);
  assert.equal(failureTable(ORDER).length, 2);
});
test('the linter refuses a part without its check', () => {
  const p = lintOrder(ORDER, v([{ name: 'part 1: a', run: 'true', expect_exit: 0 }, { name: 'the suite', run: 'true', expect_exit: 0 }]));
  assert.ok(p.some((x) => /Part 2 has no check of its own/.test(x)), p.join('\n'));
});
test('the linter refuses a missing table, a missing row and a row that only says retry', () => {
  assert.ok(lintOrder(ORDER.replace('## If this fails, do this', '## Other'), goodV).some((x) => /no table/.test(x)));
  assert.ok(lintOrder(ORDER.replace('| part 2: b | director | amend the scope |\n', ''), goodV).some((x) => /no row for the check "part 2: b"/.test(x)));
  for (const lazy of ['run again', 'Try again', 'retry', 'Re-run the check']) {
    assert.ok(lintOrder(ORDER.replace('amend the scope', lazy), goodV).some((x) => /only says to retry/.test(x)), lazy);
  }
  assert.ok(lintOrder(ORDER.replace('| director |', '| nobody |'), goodV).some((x) => /executor, director or owner/.test(x)));
});
test('the linter refuses a required command the deny list refuses, with the allowed way', () => {
  const cases = [['git push origin main', /release branch/], ['git reset --hard HEAD', /git reset -q/], ['rm -rf build', /leave the folder/]];
  for (const [cmd, way] of cases) {
    const p = lintOrder(`${ORDER}\nRun \`${cmd}\` first.\n`, goodV);
    assert.ok(p.some((x) => x.includes('E_DENIED_COMMAND') && x.includes(cmd) && way.test(x)), `${cmd}: ${p.join('\n')}`);
  }
  assert.ok(lintOrder(ORDER, v([{ name: 'part 1: a', run: 'git push origin HEAD:main', expect_exit: 0 }, { name: 'part 2: b', run: 'true', expect_exit: 0 }])).some((x) => /E_DENIED_COMMAND/.test(x)));
  assert.ok(lintOrder(`${ORDER}\nRun \`git push origin :ord-0001-x\` after.\n`, goodV).some((x) => /FIRMAR does it when the order is closed/.test(x)));
  // a line that bans the command is not a command to run
  assert.deepEqual(lintOrder(`${ORDER}\nAn executor never runs \`git push origin main\`.\n`, goodV), []);
  assert.deepEqual(denyMet('git push -u origin ord-0001-x'), []);
  assert.ok(denyMet('git push origin main').length > 0);
});
test('aos validate holds the library lock for an order placed and not yet admitted, not for an admitted one or an earlier one', () => {
  const placed = (created, { admit = false } = {}) => {
    const root = scratch();
    put(root, '.analucia/project.json', `${JSON.stringify({ wip_limit: 1, locale: 'en' })}\n`);
    put(root, '.analucia/events.jsonl', '');
    put(root, '.analucia/orders/ORD-0001.md', ORDER.replace('id: ORD-0001', `id: ORD-0001\ncreated: ${created}`));
    put(root, '.analucia/verify/ORD-0001.json', JSON.stringify(v([{ name: 'part 1: a', run: "grep -q 'x' report.md | head -1", expect_exit: 0 }, { name: 'part 2: b', run: 'true', expect_exit: 0 }])));
    appendEvent(root, { type: 'record.created', actor: 'director', subject: 'ORD-0001' });
    appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'draft', to: 'ready' } });
    if (admit) appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'ready', to: 'queued' } });
    return validateTree(root).filter((e) => /^E_NOT_LIBRARY_CHECK|^E_ORDER_LINT/.test(e.code));
  };
  const mine = placed('2026-11-26');
  assert.ok(mine.some((e) => e.code === 'E_NOT_LIBRARY_CHECK' && /aos check report-line/.test(e.message)), JSON.stringify(mine));
  assert.deepEqual(placed('2026-11-26', { admit: true }), [], 'an admitted order is not judged again');
  assert.deepEqual(placed('2026-11-20'), [], 'an order written before 2026-11-25 is history');
});
test('the linter refuses a preflight check on a path a part moves, and accepts one that takes both states', () => {
  const pre = (run) => v(goodV.checks, { preflight: [{ name: 'the old folder is there', run, expect_exit: 0 }] });
  const bad = lintOrder(ORDER, pre('test -d src/old'));
  assert.ok(bad.some((x) => /E_ORDER_LINT/.test(x) && /Part 1/.test(x) && /the old folder is there/.test(x)), bad.join('\n'));
  assert.deepEqual(lintOrder(ORDER, pre('test -d src/old || test -d src/new')), []);
  assert.deepEqual(lintOrder(ORDER, pre('test -d docs')), []);
});
