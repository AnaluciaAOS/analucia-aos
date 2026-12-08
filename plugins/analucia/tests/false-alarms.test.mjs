// ORD-0067 parts 3 to 6 (OBS-280, OBS-274, OBS-272, OBS-268, OBS-266): no false stop for the next free ID, a quoted URL or
// a commit of records only; a forbidden name never reaches the log; .cmd files keep CRLF.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { listDrafts } from '../lib/drafts.mjs';
import { afterTree } from '../lib/drafts-try.mjs';
import { trailerProblems } from '../lib/guards.mjs';
import { logPath } from '../lib/log.mjs';
import { plannedChanges } from '../lib/order-linter.mjs';
import { wrongProjectNote } from '../lib/wrong-project.mjs';
import { autoDecide } from './decision-helper.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { cwd: root, encoding: 'utf8', input: '', env });
const git = (root, ...args) => {
  const r = spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

function project(extra = {}) {
  const root = join(mkdtempSync(join(tmpdir(), 'aos-alarms-')), 'project');
  const a = join(root, '.analucia');
  for (const d of ['drafts', 'orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 1, locale: 'en', ...extra })}\n`);
  writeFileSync(logPath(root), '');
  return root;
}
const done = (root) => rmSync(dirname(root), { recursive: true, force: true });
function topicDraft(root, topic) {
  const d = join(root, '.analucia', 'drafts');
  writeFileSync(join(d, `draft-${topic}.md`), ['---', 'id: {id}', `title: ${topic}`, 'kind: fix', 'created: 2026-11-22', 'budget_max_minutes: 30', 'budget_max_attempts: 2', 'risk: low', 'cost_effect: none', 'decision: the owner asked for it', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  writeFileSync(join(d, `draft-${topic}.json`), `${JSON.stringify({ order: '{id}', checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] })}\n`);
  writeFileSync(join(d, `draft-${topic}.request.md`), '- a point => the draft\n');
  autoDecide(root);
}

// ---------- part 3 ----------

test('part 3: the next free ID and the ones the ready drafts would get pass; a far one is flagged; Project: still wins', () => {
  const root = project();
  writeFileSync(join(root, '.analucia', 'orders', 'ORD-0004.md'), 'x\n');
  const cfg = { configDir: join(root, 'no-config') };
  assert.equal(wrongProjectNote(root, 'Run ORD-0005.', cfg), null, 'the next free ID');
  assert.equal(wrongProjectNote(root, 'Run ORD-0041.', cfg).case, 2);
  assert.equal(wrongProjectNote(root, 'Run ORD-0006.', cfg).case, 2, 'no draft would get it');
  topicDraft(root, 'alpha');
  topicDraft(root, 'beta');
  assert.deepEqual(listDrafts(root).map((d) => d.would_get), ['ORD-0005', 'ORD-0006'], JSON.stringify(listDrafts(root).map((d) => d.problems)));
  assert.equal(wrongProjectNote(root, 'The drafts will be ORD-0005 and ORD-0006.', cfg), null);
  assert.equal(wrongProjectNote(root, 'Run ORD-0007.', cfg).case, 2);
  assert.equal(wrongProjectNote(root, 'Project: elsewhere\nRun ORD-0005.', cfg).case, 3);
  done(root);
});

// ---------- part 4 ----------

const WORD = 'zebracorn';
function guarded() {
  const root = project({ release_denylist: 'denylist.txt' });
  writeFileSync(join(root, 'denylist.txt'), `# names\nfirstname\n${WORD}\n`);
  return root;
}
const commands = [
  ['decision record', '--draft', 'alpha', '--text', `ship it for ${WORD}`],
  ['decision record', '--order', 'ORD-0001', '--text', `ship it for ${WORD}`],
  ['backlog add', `an idea about ${WORD}`],
].map(([cmd, ...rest]) => [...cmd.split(' '), ...rest]);

test('part 4: a forbidden name is refused before anything is appended or written, naming the rule and never the word', () => {
  const root = guarded();
  for (const args of commands) {
    const r = aos(root, args);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /E_DENYLIST_FILE .*rule 2/);
    assert.doesNotMatch(r.stdout + r.stderr, new RegExp(WORD, 'i'));
    assert.equal(readFileSync(logPath(root), 'utf8'), '', 'the log is unchanged');
    assert.equal(existsSync(join(root, '.analucia', 'backlog.md')), false);
  }
  assert.equal(aos(root, ['backlog', 'add', 'a clean idea']).status, 0);
  done(root);
});

test('part 4: a list that project.json names and cannot be read refuses too', () => {
  const root = project({ release_denylist: 'missing.txt' });
  for (const args of commands) {
    const r = aos(root, args);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /E_DENYLIST_FILE .*release_denylist/);
  }
  assert.equal(readFileSync(logPath(root), 'utf8'), '');
  done(root);
});

// ---------- part 5 ----------

test('part 5: launchers install adds the .cmd line once and keeps every other line', () => {
  const root = project();
  writeFileSync(join(root, '.gitattributes'), '*.jsonl text eol=lf\n*.png binary');
  for (let i = 0; i < 2; i++) {
    const r = aos(root, ['launchers', 'install']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
  assert.equal(readFileSync(join(root, '.gitattributes'), 'utf8'), '*.jsonl text eol=lf\n*.png binary\n*.cmd text eol=crlf\n');
  assert.match(readFileSync(fileURLToPath(new URL('../../../.gitattributes', import.meta.url)), 'utf8'), /^\*\.cmd text eol=crlf\r?$/m);
  done(root);
});

test('part 5: a commit of views, drafts or the backlog needs no trailer; project.json still does', () => {
  const root = project();
  git(root, 'init', '-q', '-b', 'main');
  const commit = (files, message) => {
    for (const f of files) {
      mkdirSync(dirname(join(root, f)), { recursive: true });
      writeFileSync(join(root, f), `${message}\n`);
    }
    git(root, 'add', '-f', '--', ...files);
    git(root, 'commit', '-q', '-m', message);
    return git(root, 'rev-parse', 'HEAD');
  };
  const records = commit(['.analucia/views/queue.md', '.analucia/drafts/draft-a.md', '.analucia/backlog.md'], 'records only');
  assert.deepEqual(trailerProblems(root, [records]).trailers, []);
  assert.equal(aos(root, ['trailer', 'check', 'ORD-0001', '--from', records]).status === 2, false);
  for (const file of ['.analucia/project.json', '.analucia/DIRECTOR.md', '.analucia/backlog.md.bak']) {
    const sha = commit([file], `change of ${file}`);
    assert.equal(trailerProblems(root, [sha]).trailers.length, 1, file);
  }
  done(root);
});

// ---------- part 6 ----------

const order = (line) => ['# Order', '', '## Part 1 — do it', '', line, ''].join('\n');

test('part 6: only a relative path inside the project is planned; a quoted URL creates nothing', () => {
  const text = order('Add `src/new.js` and write the page `https://example.com/a/b.html`, `"https://example.com/x.json"`, `file://host/x.md`, `/etc/hosts.conf`, `C:/temp/x.txt`, `C:\\temp\\y.txt`, `../outside.md` and `a/../../z.md`.');
  assert.deepEqual(plannedChanges(text), { remove: [], create: ['src/new.js'] });
});

test('part 6: a scratch tree that fails while it is built is removed', () => {
  const root = project();
  writeFileSync(join(root, 'plain.txt'), 'a file\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', 'plain.txt');
  git(root, 'commit', '-q', '-m', 'base');
  const scratch = () => readdirSync(dirname(root)).filter((n) => n.startsWith('.aos-after-'));
  assert.throws(() => afterTree(root, { remove: [], create: ['plain.txt/inside.md'] }));
  assert.deepEqual(scratch(), []);
  done(root);
});
