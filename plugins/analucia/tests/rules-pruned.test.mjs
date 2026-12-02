// ORD-0055 part 2: the rules block pruned by replay.
//   1. every line of core/AGENTS.block.md is classified once (a lock, a library check, a repeat, or needed text), in the one
//      list kept with the locks (lib/rules-locks.mjs);
//   2. a line leaves only after a replay: its case of tests/regressions/ passes with the lock on and FAILS with the lock off
//      (the failure goes through), run on a copy of the plugin whose lock is patched out; the line is gone from the block and
//      its explanation is in RULES-DETAIL;
//   3. a line of the block that names something a lock already refuses stays only through an entry that says why;
//   4. the block did not grow.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { blockTemplate } from '../lib/guards.mjs';
import { LOCK_OFF, NAMES_A_LOCK, REMOVED_LINES, RULE_LINES } from '../lib/rules-locks.mjs';

const PLUGIN = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(join(PLUGIN, rel), 'utf8').replace(/\r\n/g, '\n');
const block = blockTemplate();
const lines = block.split('\n').filter((l) => l.trim());
const BEFORE = { bytes: 7509, lines: 68 }; // the block at the commit named in the verify file (8a15eeb), LF

// One copy of the plugin per run, with the locks named in `off` patched out.
function copyWithout(off = []) {
  const dir = mkdtempSync(join(tmpdir(), 'aos-lockoff-'));
  for (const d of ['bin', 'lib', 'core', 'i18n', 'templates', 'docs', 'hooks', '.claude-plugin']) cpSync(join(PLUGIN, d), join(dir, d), { recursive: true });
  cpSync(join(PLUGIN, 'tests', 'regression-helper.mjs'), join(dir, 'tests', 'regression-helper.mjs'));
  cpSync(join(PLUGIN, 'tests', 'regressions'), join(dir, 'tests', 'regressions'), { recursive: true });
  for (const code of off) {
    for (const [file, find, put] of LOCK_OFF[code]) {
      const text = readFileSync(join(dir, file), 'utf8');
      assert.equal(text.split(find).length - 1, 1, `${code}: the patch text is found once in ${file}`);
      writeFileSync(join(dir, file), text.replace(find, put));
    }
  }
  return dir;
}
// Run by `node --test`, the child would inherit NODE_TEST_CONTEXT and report as a subtest (exit 0 whatever happens).
const childEnv = () => { const e = { ...process.env }; delete e.NODE_TEST_CONTEXT; return e; };
const runCase = (dir, file) => spawnSync(process.execPath, ['--test', join(dir, 'tests', 'regressions', file)], { encoding: 'utf8', env: childEnv() });

test('every line of the block has exactly one entry in the list of the locks', () => {
  for (const l of lines) {
    const hits = RULE_LINES.filter((e) => e.match.test(l));
    assert.equal(hits.length, 1, `${hits.length} entries for: ${l.slice(0, 80)}`);
  }
  for (const e of RULE_LINES) assert.ok(lines.some((l) => e.match.test(l)), `an entry matches no line (a line left without leaving the list): ${e.match}`);
});

test('every line that stays says why: it has no case, the lock refuses only part of it, or it is needed as text', () => {
  for (const e of RULE_LINES) {
    assert.ok(['lock', 'library', 'repeats', 'text'].includes(e.kind), String(e.match));
    assert.ok(typeof e.kept === 'string' && e.kept.length > 8, `${e.match}: the reason it stays`);
    if (e.kind !== 'text') assert.ok(e.lock, `${e.match}: names its lock`);
  }
});

test('a line of the block names no lock that already refuses it, unless the list keeps it with a reason', () => {
  for (const { code, pattern } of NAMES_A_LOCK) {
    for (const l of lines.filter((x) => pattern.test(x))) {
      const entry = RULE_LINES.find((e) => e.match.test(l));
      assert.ok(entry && entry.kind !== 'text' && entry.kept, `the line names ${code} and the list gives no reason to keep it: ${l.slice(0, 80)}`);
    }
  }
});

test('the lines that left are gone from the block, explained in RULES-DETAIL, and each has its case and its lock', () => {
  const detail = read('docs/RULES-DETAIL.md');
  for (const r of REMOVED_LINES) {
    assert.ok(!block.includes(r.text), `still in the block: ${r.text.slice(0, 60)}`);
    assert.ok(!RULE_LINES.some((e) => e.match.test(r.text)), 'a removed line has no entry among the lines that stay');
    assert.ok(['lock', 'library', 'repeats'].includes(r.kind));
    assert.ok(detail.includes(`## ${r.detail}`) || detail.includes(`## ${r.detail} (`), `RULES-DETAIL has the section "${r.detail}"`);
    assert.ok(existsSync(join(PLUGIN, 'tests', 'regressions', r.replay.case)), r.replay.case);
    assert.match(readFileSync(join(PLUGIN, 'tests', 'regressions', r.replay.case), 'utf8').split('\n')[0], new RegExp(`^// ${r.obs}:`), 'the case reproduces the failure it names');
    assert.ok(LOCK_OFF[r.replay.off], `the patch that turns ${r.replay.off} off`);
  }
  assert.ok(detail.includes('E_WORK_COMPLETE') && detail.includes('E_OWNER_DATA'), 'the explanation stays in RULES-DETAIL');
});

test('replay: with the lock on the failure is refused, with it off it goes through (one case per line that left)', () => {
  const on = copyWithout([]);
  for (const r of REMOVED_LINES) {
    const withLock = runCase(on, r.replay.case);
    assert.equal(withLock.status, 0, `${r.obs} lock on: the case passes (the failure is refused)\n${withLock.stdout.slice(-1200)}`);
    const off = copyWithout([r.replay.off]);
    const without = runCase(off, r.replay.case);
    assert.notEqual(without.status, 0, `${r.obs} lock off: the case fails (the failure goes through), so the lock is what stops it`);
  }
});

test('the replay tells the lock from the text: a lock that is not the one of the line leaves the case green', () => {
  // E_OWNER_DATA off does not change what OBS-166 needs: the case of another lock still passes, so a line is never removed on a neighbour's lock.
  const other = copyWithout(['E_OWNER_DATA']);
  assert.equal(runCase(other, 'obs-166.test.mjs').status, 0);
  const other2 = copyWithout(['E_WORK_COMPLETE']);
  assert.equal(runCase(other2, 'obs-136.test.mjs').status, 0);
});

test('the block did not grow: fewer bytes and fewer lines than before this order', () => {
  const bytes = Buffer.byteLength(block, 'utf8');
  assert.ok(bytes < BEFORE.bytes, `${bytes} bytes, before ${BEFORE.bytes}`);
  assert.ok(block.split('\n').length - 1 < BEFORE.lines, 'fewer lines');
  // `stays`: the part of a removed line that no lock refuses (a fact rule) is kept as a line of its own.
  const size = (s) => Buffer.byteLength(`${s}\n`, 'utf8');
  assert.equal(bytes, BEFORE.bytes - REMOVED_LINES.reduce((n, r) => n + size(r.text) - (r.stays ? size(r.stays) : 0), 0), 'the block lost exactly the removed lines');
  for (const r of REMOVED_LINES.filter((x) => x.stays)) assert.ok(block.includes(r.stays), 'the part no lock refuses stays');
});
