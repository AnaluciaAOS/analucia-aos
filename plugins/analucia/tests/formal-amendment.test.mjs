// ORD-0083 (OBS-369): a purely formal amendment keeps a delivered order `delivered`, even with its attempts spent; any other
// amendment, or any doubt, sends it back to `queued`. A delivered order is withdrawn only with the owner's words, keeps its
// evidence and records the commit of it. Every test runs on a scratch copy of a project, never on this one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { replay } from '../lib/state.mjs';
import { recordDecision } from './decision-helper.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { cwd: root, encoding: 'utf8', input: '', env });
const WORDS = 'the owner said: keep it delivered, fix only the report shape';
const done = (root) => rmSync(root, { recursive: true, force: true });
const stateOf = (root, id) => replay(readLog(root).events).orders[id];

const ORDER = (id) => ['---', `id: ${id}`, 'title: A sample order', 'kind: build', 'created: 2026-12-19', 'budget_max_minutes: 30', 'budget_max_attempts: 1', 'risk: low', 'cost_effect: none', 'decision: the owner asked for it', '---', '', `# ${id} — sample`, '',
  '## Steps', '', '1. Read the code.', '2. Write the report with `## Evidencia` and `OUTCOME: <outcome>`.', '3. Report goes to `.analucia/evidence/ORD-0001/report.md`.', '',
  '## Out of scope', '', 'The web.', '',
  '## Acceptance criteria', '', '- [ ] it works', ''].join('\n');

// An order delivered with its only attempt spent, its evidence attached with a commit.
function deliveredOrder(root, id) {
  const a = join(root, '.analucia');
  writeFileSync(join(a, 'orders', `${id}.md`), ORDER(id));
  writeFileSync(join(a, 'verify', `${id}.json`), `${JSON.stringify({ order: id, checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] })}\n`);
  const ev = (type, actor, payload) => appendEvent(root, { type, actor, subject: id, payload });
  ev('record.created', 'director');
  for (const [from, to] of [['draft', 'ready'], ['ready', 'queued'], ['queued', 'active']]) ev('order.state_changed', 'director', { from, to });
  ev('run.started', 'executor', { run: 1 });
  ev('evidence.attached', 'executor', { path: `.analucia/evidence/${id}/report.md`, level: 'observed', commit: 'abc1234def' });
  ev('run.finished', 'executor', { run: 1, outcome: 'done' });
  ev('order.state_changed', 'executor', { from: 'active', to: 'delivered' });
}
function project() {
  const root = mkdtempSync(join(tmpdir(), 'aos-formal-'));
  for (const d of ['drafts', 'orders', 'verify', 'evidence', 'amendments']) mkdirSync(join(root, '.analucia', d), { recursive: true });
  writeFileSync(join(root, '.analucia', 'project.json'), `${JSON.stringify({ wip_limit: 3, locale: 'en' })}\n`);
  writeFileSync(logPath(root), '');
  deliveredOrder(root, 'ORD-0001');
  recordDecision(root, WORDS);
  return root;
}
const amendWith = (root, text) => {
  const f = join(root, 'change.md');
  writeFileSync(f, text);
  return aos(root, ['amend', 'ORD-0001', '--text', f, '--decision', WORDS]);
};
const HEADING = '2. Write the report with `## Evidencia` and `OUTCOME: <outcome>`.';

test('a formal amendment (one report heading) keeps the order delivered with its attempts spent, and records formal: true and the lines', () => {
  const root = project();
  const r = amendWith(root, `# Rename a heading of the report\n\n## Formal change\n\n- "${HEADING}" -> "2. Write the report with \`## Evidence\` and \`OUTCOME: <outcome>\`."\n`);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /purely formal/);
  assert.equal(stateOf(root, 'ORD-0001').state, 'delivered', 'it did not go back');
  const ev = readLog(root).events.filter((e) => e.type === 'record.amended').at(-1);
  assert.equal(ev.payload.formal, true);
  assert.equal(ev.payload.lines.length, 1);
  assert.equal(ev.payload.lines[0].line, 18, 'the line number of the order file is recorded');
  assert.equal(readLog(root).events.filter((e) => e.type === 'order.state_changed' && e.payload.to === 'queued').length, 1, 'only the original queueing');
  done(root);
});

test('a non-formal amendment goes back to queued: a criterion, the scope, a check, the evidence list, a command, an unknown line, an ambiguous one', () => {
  const cases = {
    'a criterion': '## Formal change\n\n- "- [ ] it works" -> "- [ ] it works mostly"\n',
    'the scope': '## Formal change\n\n- "The web." -> "The web and the app."\n',
    'a check or evidence path': `## Formal change\n\n- "3. Report goes to \`.analucia/evidence/ORD-0001/report.md\`." -> "3. Report goes to \`.analucia/evidence/ORD-0001/other.md\`."\n`,
    'a command in backticks': `## Formal change\n\n- "${HEADING}" -> "2. Write the report with \`## Evidencia\` and \`OUTCOME: finished\`."\n`,
    'a line that is not in the order': '## Formal change\n\n- "No such line report" -> "Another report"\n',
    'an ordinary request next to the formal line': `## Formal change\n\n- "${HEADING}" -> "2. Write the report with \`## Evidence\` and \`OUTCOME: <outcome>\`."\n\n## Also\n\n- add a new check\n`,
    'no formal section (ambiguous)': '# Tidy up the report\n\n- the report is shorter\n',
    'a line outside Steps': '## Formal change\n\n- "The web." -> "The web, report only."\n',
  };
  for (const [name, text] of Object.entries(cases)) {
    const root = project();
    const r = amendWith(root, `# x\n\n${text}`);
    assert.equal(r.status, 0, `${name}: ${r.stdout}${r.stderr}`);
    assert.doesNotMatch(r.stdout, /purely formal/, name);
    assert.equal(stateOf(root, 'ORD-0001').state, 'queued', `${name}: back to queued`);
    assert.equal(readLog(root).events.filter((e) => e.type === 'record.amended').at(-1).payload.formal, false, name);
    done(root);
  }
});

test('a formal amendment of a verified order still goes back to queued', () => {
  const root = project();
  appendEvent(root, { type: 'order.state_changed', actor: 'system', subject: 'ORD-0001', payload: { from: 'delivered', to: 'verified' } });
  const r = amendWith(root, `# x\n\n## Formal change\n\n- "${HEADING}" -> "2. Write the report with \`## Evidence\` and \`OUTCOME: <outcome>\`."\n`);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(stateOf(root, 'ORD-0001').state, 'queued');
  done(root);
});

test('a delivered order is withdrawn with the owner\'s words: evidence kept, commit recorded; never verified or closed', () => {
  const root = project();
  appendEvent(root, { type: 'record.created', actor: 'director', subject: 'ORD-0002' });
  const w = (extra = []) => aos(root, ['order', 'withdraw', 'ORD-0001', '--reason', 'superseded by ORD-0002', ...extra]);
  const noWords = w();
  assert.equal(noWords.status, 1);
  assert.match(noWords.stderr, /E_NO_DECISION/);
  assert.equal(stateOf(root, 'ORD-0001').state, 'delivered', 'nothing changed without words');
  mkdirSync(join(root, '.analucia', 'evidence', 'ORD-0001'), { recursive: true });
  writeFileSync(join(root, '.analucia', 'evidence', 'ORD-0001', 'report.md'), 'kept\n');
  const ok = w(['--decision', WORDS]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const o = stateOf(root, 'ORD-0001');
  assert.equal(o.state, 'superseded');
  const ev = readLog(root).events.filter((e) => e.type === 'order.state_changed' && e.payload.to === 'superseded').at(-1);
  assert.equal(ev.payload.from, 'delivered');
  assert.equal(ev.payload.evidence_commit, 'abc1234def');
  assert.equal(ev.payload.evidence_kept, true);
  assert.equal(ev.payload.decision, WORDS);
  assert.ok(existsSync(join(root, '.analucia', 'evidence', 'ORD-0001', 'report.md')), 'the evidence stays');
  assert.equal(readFileSync(join(root, '.analucia', 'evidence', 'ORD-0001', 'report.md'), 'utf8'), 'kept\n');
  assert.ok(!readLog(root).events.some((e) => e.subject === 'ORD-0001' && ['verified', 'closed'].includes(e.payload?.to)), 'never verified or closed');
  done(root);
});

test('a verified order is not withdrawn, even with the owner\'s words', () => {
  const root = project();
  appendEvent(root, { type: 'record.created', actor: 'director', subject: 'ORD-0002' });
  appendEvent(root, { type: 'order.state_changed', actor: 'system', subject: 'ORD-0001', payload: { from: 'delivered', to: 'verified' } });
  const r = aos(root, ['order', 'withdraw', 'ORD-0001', '--reason', 'superseded by ORD-0002', '--decision', WORDS]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /"verified"/);
  assert.equal(stateOf(root, 'ORD-0001').state, 'verified');
  done(root);
});
