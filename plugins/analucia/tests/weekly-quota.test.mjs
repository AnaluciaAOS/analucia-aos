// ORD-0050 part 3 (OBS-216): the weekly quota is a lock on opening runs. The week's use is read from Claude Code's own
// session records of this project; the dispatcher proposes no run at 100% or more, its brief warns from 80% with the
// reset time, and ESTADO shows the use. With no budget in project.json nothing changes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appendEvent, logPath } from '../lib/log.mjs';
import { projectFolderName } from '../lib/session-cost.mjs';
import { quotaState, quotaWarning, tokensSince, weekStart } from '../lib/weekly-quota.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const NOW = new Date(2026, 10, 25, 12, 0); // Wednesday 25 November 2026, local time

const usage = (id, at, input, output = 0, cache = 0) => `${JSON.stringify({ timestamp: at.toISOString(), requestId: `r-${id}`, message: { id: `m-${id}`, model: 'm', usage: { input_tokens: input, output_tokens: output, cache_creation_input_tokens: cache, cache_read_input_tokens: 999999 } } })}\n`;

// A project with one queued order, a weekly budget and one session record; the records folder is the project's own.
function project(budget, files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-quota-'));
  const config = mkdtempSync(join(tmpdir(), 'aos-quota-cfg-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 1, locale: 'en', ...(budget ? { weekly_token_budget: budget, week_starts: 'monday' } : {}) })}\n`);
  writeFileSync(logPath(root), '');
  writeFileSync(join(a, 'orders', 'ORD-0001.md'), ['---', 'id: ORD-0001', 'title: T', 'kind: fix', 'created: 2026-11-16', 'budget_max_minutes: 30', 'budget_max_attempts: 3', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: 'ORD-0001' });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'ready', to: 'queued' } });
  const dir = join(config, 'projects', projectFolderName(root));
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return { root, config, dir };
}
const env = (config) => ({ ...process.env, CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: '' });
const aos = (p, args) => spawnSync(process.execPath, [AOS, ...args, '--root', p.root], { encoding: 'utf8', input: '', env: env(p.config) });
const monday = new Date(2026, 10, 23, 10, 0);
const lastWeek = new Date(2026, 10, 18, 10, 0);

test('the week starts where project.json says, and every 7 days from an anchor date', () => {
  assert.equal(weekStart('monday', NOW).getTime(), new Date(2026, 10, 23).getTime());
  assert.equal(weekStart('monday 09:00', new Date(2026, 10, 23, 8, 0)).getTime(), new Date(2026, 10, 16, 9, 0).getTime(), 'before the hour it is still last week');
  assert.equal(weekStart('wednesday', NOW).getTime(), new Date(2026, 10, 25).getTime());
  assert.equal(weekStart('2026-11-02', NOW).getTime(), new Date(2026, 10, 23).getTime());
  assert.equal(weekStart(undefined, NOW).getTime(), new Date(2026, 10, 23).getTime(), 'the default is monday');
});

test('the tokens of the week: input, output and cache written, each message once, nothing before the week; cache reads are not counted', () => {
  const p = project(1000, { 's1.jsonl': usage(1, monday, 100, 50, 25) + usage(1, monday, 100, 50, 25) + usage(2, lastWeek, 5000) });
  assert.equal(tokensSince(join(p.dir, 's1.jsonl'), new Date(2026, 10, 23).getTime()), 175);
});

test('quotaState: ok below 80%, warn from 80%, over from 100%; unset means no lock; a missing folder is "not known", never a refusal', () => {
  const some = (n) => ({ 's1.jsonl': usage(1, monday, n) });
  assert.equal(quotaState(project(0).root, { now: NOW }).configured, false);
  const ok = quotaState(project(1000, some(500)).root, { now: NOW, env: {} });
  assert.equal(ok.level, 'ok');
  const p = project(1000, some(850));
  const warn = quotaState(p.root, { now: NOW, dir: p.dir });
  assert.deepEqual([warn.level, warn.pct], ['warn', 85]);
  assert.match(quotaWarning(warn), /85% of 1000 tokens.*resets at 2026-11-30 00:00/);
  const q = project(1000, some(1000));
  assert.equal(quotaState(q.root, { now: NOW, dir: q.dir }).level, 'over');
  const none = project(1000);
  const missing = quotaState(none.root, { now: NOW, dir: join(none.dir, 'nowhere') });
  assert.equal(missing.missing, true);
  assert.equal(missing.level, 'ok');
});

test('the dispatcher proposes no run above 100%, and the brief warns above 80% with the reset time', () => {
  const week = () => new Date().getTime();
  const now = new Date();
  const fresh = (n) => ({ 's1.jsonl': usage(1, now, n) });
  const under = project(1000, fresh(100));
  let r = aos(under, ['dispatch', '--brief']);
  assert.match(r.stdout, /ORD-0001 run 1/);
  assert.doesNotMatch(r.stdout, /Weekly quota/);
  const warn = project(1000, fresh(900));
  r = aos(warn, ['dispatch', '--brief']);
  assert.match(r.stdout, /ORD-0001 run 1/);
  assert.match(r.stdout, /Weekly quota: 90% of 1000 tokens used; it resets at /);
  const over = project(1000, fresh(1200));
  r = aos(over, ['dispatch', '--brief']);
  assert.doesNotMatch(r.stdout, /ORD-0001 run 1/);
  assert.match(r.stdout, /weekly quota is used up/);
  assert.ok(week() > 0);
});

test('without a budget the dispatcher is as before; ESTADO shows the week only when a budget is set', () => {
  const plain = project(0, { 's1.jsonl': usage(1, new Date(), 9e9) });
  assert.match(aos(plain, ['dispatch', '--brief']).stdout, /ORD-0001 run 1/);
  assert.doesNotMatch(aos(plain, ['status', '--owner']).stdout, /token budget/);
  const set = project(1000, { 's1.jsonl': usage(1, new Date(), 250) });
  assert.match(aos(set, ['status', '--owner']).stdout, /This week: 25% of the token budget used; it resets at /);
  const unread = project(1000);
  const r = spawnSync(process.execPath, [AOS, 'status', '--owner', '--root', unread.root], { encoding: 'utf8', input: '', env: env(join(unread.config, 'elsewhere')) });
  assert.match(r.stdout, /session records cannot be read/);
});

test('project.json accepts the new keys and refuses a wrong one', () => {
  const p = project(1000);
  assert.equal(aos(p, ['validate']).status, 0);
  writeFileSync(join(p.root, '.analucia', 'project.json'), '{"wip_limit":1,"weekly_token_budget":-5}\n');
  const r = aos(p, ['validate']);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /weekly_token_budget/);
});
