// ORD-0061 part 1: the permission profile really in force (`.claude/settings.json`, `.claude/settings.local.json`) is read by
// the order linter and by `aos run start`, which warn before the first command of a run. Nothing is ever written to a settings file.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { listDrafts } from '../lib/drafts.mjs';
import { runStart } from '../lib/lifecycle.mjs';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { deniedCommandProblems } from '../lib/order-linter.mjs';
import { effectiveRules } from '../lib/permissions.mjs';

const ID = 'ORD-0002';
const orderText = (cmd) => [
  '---', `id: ${ID}`, 'title: T', 'kind: fix', 'created: 2026-12-01', 'budget_max_minutes: 30', 'budget_max_attempts: 2', 'risk: low', 'cost_effect: none', '---', '',
  `# ${ID}`, '', '## Part 1 — The work', '', `1. Run \`${cmd}\`.`, '', '## Acceptance criteria', '', '- [ ] x', '',
].join('\n');
const verifyText = `${JSON.stringify({ order: ID, checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] })}\n`;

function scratch(settings = {}, local = null) {
  const root = mkdtempSync(join(tmpdir(), 'aos-profile-'));
  const a = join(root, '.analucia');
  for (const d of ['drafts', 'evidence', 'orders', 'verify']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 1, locale: 'en' })}\n`);
  writeFileSync(logPath(root), '');
  if (settings) {
    mkdirSync(join(root, '.claude'), { recursive: true });
    if (Object.keys(settings).length) writeFileSync(join(root, '.claude', 'settings.json'), `${JSON.stringify({ permissions: settings })}\n`);
    if (local) writeFileSync(join(root, '.claude', 'settings.local.json'), `${JSON.stringify({ permissions: local })}\n`);
  }
  return root;
}
function queued(root, cmd) {
  const o = orderText(cmd);
  writeFileSync(join(root, '.analucia', 'orders', `${ID}.md`), o);
  writeFileSync(join(root, '.analucia', 'verify', `${ID}.json`), verifyText);
  const files = { [`.analucia/orders/${ID}.md`]: hashLF(Buffer.from(o)), [`.analucia/verify/${ID}.json`]: hashLF(Buffer.from(verifyText)) };
  writeFileSync(join(root, '.analucia', 'director.lock'), `${JSON.stringify({ files })}\n`);
  appendEvent(root, { type: 'record.created', actor: 'director', subject: ID });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'ready', to: 'queued' } });
}
const problems = (root, cmd) => deniedCommandProblems([orderText(cmd)], JSON.parse(verifyText), 'order', { root });
const snapshot = (root) => (readdirSync(join(root, '.claude'), { recursive: true }).map((f) => `${f}:${(() => { try { return readFileSync(join(root, '.claude', f), 'utf8'); } catch { return ''; } })()}`).join('|'));

test('a deny rule for a branch deletion on origin refuses the order that asks for it, and warns at the start', () => {
  const root = scratch({ deny: ['Bash(git push origin --delete *)'] });
  const p = problems(root, 'git push origin --delete ord-0002-x');
  assert.ok(p.some((x) => x.startsWith('E_DENIED_COMMAND') && x.includes('git push origin --delete *') && x.includes('denies')), JSON.stringify(p));
  queued(root, 'git push origin --delete ord-0002-x');
  const r = runStart(root, ID);
  assert.deepEqual(r.profile.map((h) => [h.command, h.rule, h.kind, h.part]), [['git push origin --delete ord-0002-x', 'git push origin --delete *', 'deny', 'Part 1']]);
  const logged = readLog(root).events.filter((e) => e.type === 'operation.logged' && e.payload?.operation === 'profile.preflight');
  assert.equal(logged.length, 1);
  assert.equal(logged[0].payload.warned[0].part, 'Part 1');
});

test('an order draft is refused by aos drafts for a command the profile in force denies', () => {
  const root = scratch({ deny: ['Bash(npm publish*)'] });
  writeFileSync(join(root, '.analucia', 'drafts', `${ID}.md`), orderText('npm publish --access public'));
  writeFileSync(join(root, '.analucia', 'drafts', `${ID}.json`), verifyText);
  const [draft] = listDrafts(root);
  const p = draft.problems.find((x) => x.startsWith('E_DENIED_COMMAND'));
  assert.ok(p, JSON.stringify(draft.problems));
  assert.match(p, /npm publish\*/);
});

test('an ask rule is refused at drafting and warned as a question at the start', () => {
  const root = scratch({ ask: ['PowerShell(git tag *)'] });
  const p = problems(root, 'git tag v1');
  assert.ok(p.some((x) => x.includes('asks about') && x.includes('git tag *')), JSON.stringify(p));
  queued(root, 'git tag v1');
  const r = runStart(root, ID);
  assert.deepEqual(r.profile.map((h) => [h.rule, h.kind]), [['git tag *', 'ask']]);
});

test('a command no rule meets passes', () => {
  const root = scratch({ deny: ['Bash(npm publish*)'], ask: ['Bash(git tag *)'] });
  assert.deepEqual(problems(root, 'node --test tests'), []);
  queued(root, 'node --test tests');
  const r = runStart(root, ID);
  assert.deepEqual(r.profile, []);
  assert.equal(readLog(root).events.filter((e) => e.payload?.operation === 'profile.preflight').length, 0);
});

test('the local settings file is read as well', () => {
  const root = scratch({}, { deny: ['Bash(docker push *)'] });
  assert.deepEqual(effectiveRules(root), { deny: ['docker push *'], ask: [] });
  assert.ok(problems(root, 'docker push img').some((x) => x.includes('docker push *')));
});

test('no settings file: no rules, and nothing is written', () => {
  const root = scratch(null);
  assert.deepEqual(effectiveRules(root), { deny: [], ask: [] });
  assert.deepEqual(problems(root, 'docker push img'), []);
  queued(root, 'docker push img');
  assert.deepEqual(runStart(root, ID).profile, []);
  assert.throws(() => readdirSync(join(root, '.claude')), /ENOENT/, 'no .claude folder was created');
});

test('an unreadable settings file gives no rules, and reading never changes a settings file', () => {
  const root = scratch({ deny: ['Bash(docker push *)'] }, null);
  writeFileSync(join(root, '.claude', 'settings.local.json'), '{ not json');
  const before = snapshot(root);
  assert.deepEqual(effectiveRules(root), { deny: ['docker push *'], ask: [] });
  problems(root, 'docker push img');
  queued(root, 'docker push img');
  runStart(root, ID);
  assert.equal(snapshot(root), before);
});
