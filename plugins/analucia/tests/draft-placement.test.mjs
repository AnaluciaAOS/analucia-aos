// ORD-0050 part 2 items 5 and 6 (OBS-190, OBS-235, OBS-236): a high-risk draft goes all the way by the tool: it comes with
// its rollback plan, and the owner's typed word copies it, locks it, admits the order and records the decision, all or
// nothing; no placement script exists. Every command that takes an order ID takes a draft by its topic, in memory:
// no numbered copy, the preflight evidence kept apart and moved to the order when it is placed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { listDrafts } from '../lib/drafts.mjs';
import { checkLock, readLock } from '../lib/lock.mjs';
import { logPath, readLog } from '../lib/log.mjs';
import { sign } from '../lib/sign.mjs';
import { replay } from '../lib/state.mjs';
import { autoDecide } from './decision-helper.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8', input: '', env });

const order = (risk = 'high') => ['---', 'id: {id}', 'title: Migrate the sample data', 'kind: fix', 'created: 2026-11-24', 'budget_max_minutes: 30', 'budget_max_attempts: 2', `risk: ${risk}`, ...(risk === 'high' ? ['rollback: .analucia/rollback/{id}.md'] : []), 'cost_effect: none', 'decision: Migrate the sample data the way the owner asked', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n');
const verify = (pre = 'exit 0') => `${JSON.stringify({ order: '{id}', preflight: [{ name: 'the start condition', run: pre, expect_exit: 0 }], checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }], report_lines: [{ name: 'the id', pattern: '^Order: {id}$' }] })}\n`;
const PLAN = '# Rollback of {id}\n\nUndo: restore the copy of the data kept before the migration.\nCheck: the row count equals the one before.\n';

function project() {
  const root = mkdtempSync(join(tmpdir(), 'aos-placement-'));
  for (const d of ['drafts', 'orders', 'verify', 'evidence']) mkdirSync(join(root, '.analucia', d), { recursive: true });
  writeFileSync(join(root, '.analucia', 'project.json'), '{"wip_limit":1,"locale":"en"}\n');
  writeFileSync(logPath(root), '');
  return root;
}
const draft = (root, { risk = 'high', plan = true, pre } = {}) => {
  const d = join(root, '.analucia', 'drafts');
  writeFileSync(join(d, 'draft-migrate.md'), order(risk));
  writeFileSync(join(d, 'draft-migrate.json'), verify(pre));
  writeFileSync(join(d, 'draft-migrate.request.md'), '- migrate the data => the whole order\n');
  if (plan) writeFileSync(join(d, 'draft-migrate.rollback.md'), PLAN);
  autoDecide(root);
};
const owner = (answers) => {
  const lines = [];
  return { isTTY: true, push: false, lines, out: (s) => lines.push(s), ask: async () => answers.shift() ?? '' };
};

test('a high-risk draft without its rollback plan is refused, naming the file to write; with it, it is ready', () => {
  const root = project();
  draft(root, { plan: false });
  const d = listDrafts(root)[0];
  assert.equal(d.ok, false);
  assert.match(d.problems.join('\n'), /E_NO_ROLLBACK .*write \.analucia\/drafts\/draft-migrate\.rollback\.md/);
  draft(root);
  assert.equal(listDrafts(root)[0].ok, true, listDrafts(root)[0].problems.join('; '));
  assert.equal(listDrafts(root)[0].risk, 'high');
  // The order must name the plan it will have.
  writeFileSync(join(root, '.analucia', 'drafts', 'draft-migrate.md'), order('high').replace('rollback: .analucia/rollback/{id}.md', 'rollback: .analucia/rollback/other.md'));
  assert.match(listDrafts(root)[0].problems.join('\n'), /E_NO_ROLLBACK .*"rollback" must be \.analucia\/rollback\/ORD-0001\.md/);
});

test('the owner\'s typed word places a high-risk draft: order, verify file and rollback plan copied, all three in the lock, admitted, decision recorded; FIRMAR shows the risk and the plan first', async () => {
  const root = project();
  draft(root);
  const o = owner(['PLACE']);
  const res = await sign(root, o);
  assert.deepEqual(res.placed, ['ORD-0001']);
  const shown = o.lines.join('\n');
  assert.match(shown, /risk: high\. Its rollback plan \.analucia\/drafts\/draft-migrate\.rollback\.md/);
  assert.match(shown, /Undo: restore the copy of the data/);
  for (const f of ['orders/ORD-0001.md', 'verify/ORD-0001.json', 'rollback/ORD-0001.md']) assert.ok(existsSync(join(root, '.analucia', f)), f);
  assert.match(readFileSync(join(root, '.analucia', 'rollback', 'ORD-0001.md'), 'utf8'), /^# Rollback of ORD-0001$/m);
  assert.deepEqual(Object.keys(readLock(root).files).sort(), ['.analucia/orders/ORD-0001.md', '.analucia/rollback/ORD-0001.md', '.analucia/verify/ORD-0001.json']);
  assert.deepEqual(checkLock(root), []);
  assert.equal(replay(readLog(root).events).orders['ORD-0001'].state, 'queued');
  assert.ok(readLog(root).events.some((e) => e.type === 'decision.recorded' && e.subject === 'ORD-0001' && e.payload.draft === 'migrate'), 'the decision recorded for the topic is linked to the ID');
  assert.deepEqual(readdirSync(join(root, '.analucia', 'drafts')), [], 'the draft, its request and its plan left the folder');
  // The high-risk run may start: its plan is named, there and locked.
  const run = aos(root, ['run', 'start', 'ORD-0001']);
  assert.equal(run.status, 0, run.stderr);
});

test('a placement that fails half-way leaves nothing: the copies and the lock entries are taken back and the draft stays', async () => {
  const root = project();
  draft(root, { pre: 'exit 1' });
  const o = owner(['PLACE']);
  const res = await sign(root, o);
  assert.deepEqual(res.placed, []);
  assert.match(o.lines.join('\n'), /E_PREFLIGHT_FAILED/);
  for (const f of ['orders/ORD-0001.md', 'verify/ORD-0001.json', 'rollback/ORD-0001.md']) assert.equal(existsSync(join(root, '.analucia', f)), false, f);
  assert.equal(readLock(root)?.files?.['.analucia/rollback/ORD-0001.md'], undefined);
  assert.ok(existsSync(join(root, '.analucia', 'drafts', 'draft-migrate.rollback.md')), 'the draft and its plan stay');
  assert.deepEqual(readLog(root).events.filter((e) => e.type === 'record.created'), []);
});

test('the preflight of a draft by topic passes and fails as the numbered one does, with no numbered copy; its evidence moves to the order when it is placed', async () => {
  const root = project();
  draft(root, { risk: 'medium', pre: 'test -f tool.txt' });
  const bad = aos(root, ['preflight', 'draft-migrate']);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^FAIL the start condition/m);
  writeFileSync(join(root, 'tool.txt'), 'x\n');
  const good = aos(root, ['preflight', 'draft-migrate']);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /preflight/);
  const names = readdirSync(join(root, '.analucia', 'drafts'));
  assert.deepEqual(names.filter((n) => /^ORD-/.test(n)), [], 'no numbered copy in the drafts folder');
  assert.deepEqual(readdirSync(join(root, '.analucia', 'drafts', '.preflight', 'migrate')).sort(), ['preflight-01.txt', 'preflight-02.txt']);
  assert.match(readFileSync(join(root, '.analucia', 'drafts', '.preflight', 'migrate', 'preflight-02.txt'), 'utf8'), /# aos preflight draft-migrate/);
  assert.deepEqual(readdirSync(join(root, '.analucia', 'evidence')), [], 'nothing under the order yet');
  // The other commands read the draft with the ID it would get now.
  assert.match(aos(root, ['report', 'template', 'draft-migrate']).stdout, /ORD-0001/);
  assert.equal(aos(root, ['drafts', '--try', 'migrate', '--no-run']).status, 0);
  const res = await sign(root, owner(['PLACE']));
  assert.deepEqual(res.placed, ['ORD-0001']);
  const evidence = readdirSync(join(root, '.analucia', 'evidence', 'ORD-0001'));
  assert.ok(evidence.includes('preflight-draft-01.txt') && evidence.includes('preflight-draft-02.txt'), evidence.join(','));
  assert.equal(existsSync(join(root, '.analucia', 'drafts', '.preflight', 'migrate')), false, 'the draft\'s evidence folder is gone');
});

test('a numbered verify file with no order file next to it is refused, naming it', () => {
  const root = project();
  writeFileSync(join(root, '.analucia', 'drafts', 'ORD-0007.json'), verify());
  const d = listDrafts(root).find((x) => x.id === 'ORD-0007');
  assert.equal(d.ok, false);
  assert.match(d.problems.join('\n'), /E_LOOSE_FILE \.analucia\/drafts\/ORD-0007\.json: a numbered verify file with no order file next to it/);
});

test('no placement script is named in the director entrypoint', () => {
  const entry = readFileSync(fileURLToPath(new URL('../templates/director-entry.md', import.meta.url)), 'utf8');
  assert.doesNotMatch(entry, /place-order|placement script/i);
});
