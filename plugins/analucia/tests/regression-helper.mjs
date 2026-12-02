// ORD-0053: the setup the regression cases share (plugins/analucia/tests/regressions/obs-NNN.test.mjs). It is not a test:
// it only builds a temporary project and calls the plugin the way a person or a hook does. A case asserts on the
// product's own functions and commands, never on a copy of their logic.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendEvent, logPath } from '../lib/log.mjs';

export const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
delete env.CLAUDECODE;

export const aos = (root, args, input = '') => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8', input, env });
export const git = (cwd, args) => spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', env });
export const hook = (root, session, tool, input) => aos(root, ['hook', 'pre-tool-use'], JSON.stringify({ tool_name: tool, tool_input: input, cwd: root, session_id: session }));
export const write = (root, rel, text) => { const p = join(root, rel); mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); };
export const orderText = (id = 'ORD-0001', extra = '') => ['---', `id: ${id}`, 'title: T', 'kind: fix', 'created: 2026-11-16', 'budget_max_minutes: 30', 'budget_max_attempts: 3', '---', '', extra || '## Acceptance criteria\n\n- [ ] x', ''].join('\n');
export const declare = (root, role, session) => appendEvent(root, { type: 'role.declared', actor: role, subject: null, agent: { session }, payload: { role } });

// A temporary project with one order (ORD-0001), queued, or with its run open (`run: true`), or with a git repository
// that has an origin and the order branch pushed (`remote: true`).
export function project({ run = false, remote = false, verify = null, order = orderText() } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-reg-'));
  if (remote) { git(root, ['init', '-q', '-b', 'main']); }
  mkdirSync(join(root, '.analucia', 'evidence', 'ORD-0001'), { recursive: true });
  write(root, '.analucia/project.json', '{"wip_limit":1,"locale":"en"}\n');
  writeFileSync(logPath(root), '');
  write(root, '.analucia/orders/ORD-0001.md', order);
  appendEvent(root, { type: 'record.created', actor: 'director', subject: 'ORD-0001' });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'ready', to: 'queued' } });
  if (run) assert.equal(aos(root, ['run', 'start', 'ORD-0001']).status, 0);
  if (verify) write(root, '.analucia/verify/ORD-0001.json', JSON.stringify(verify)); // after `run start`, which admits an order that has one
  if (remote) {
    const bare = mkdtempSync(join(tmpdir(), 'aos-reg-bare-'));
    git(bare, ['init', '-q', '--bare']);
    write(root, 'doc.md', '# doc\n\n## Decisiones\n\nNinguna\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '-m', 'base']);
    git(root, ['checkout', '-q', '-b', 'ord-0001-x']);
    git(root, ['remote', 'add', 'origin', bare]);
    git(root, ['push', '-q', '--no-verify', '-u', 'origin', 'ord-0001-x']);
  }
  return root;
}

export const REPORT = '.analucia/evidence/ORD-0001/report.md';
export const reportText = (outcome, { owner = 'Todo listo; decide en FIRMAR.', work = 'complete' } = {}) => ['# r', '', '## Para el dueño', '', owner, '', '## Evidencia', '', 'x', '', `Work: ${work}`, `OUTCOME: ${outcome}`, ''].join('\n');
export const finish = (root, outcome = 'done', extra = []) => aos(root, ['run', 'finish', 'ORD-0001', '--outcome', outcome, '--evidence', REPORT, ...extra]);
