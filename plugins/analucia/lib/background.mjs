// ORD-0051 part 6 item 6 (OBS-249): a closed run stays closed.
//   First half: the PreToolUse hook records, for a session that has an open run, every task it leaves in the background and every
//   one it stops (operation.logged: `background.open` / `background.stop`); `aos run finish` refuses with E_RUN_BACKGROUND while one
//   is recorded open (`finishBackgroundProblem`).
//   Second half: after the run of a session is finished, the same session answers any wake-up or message with one line, its writes
//   are refused by the hook, and the Stop hook lets the turn end (it has no open run to hold it).
// What the hook can NOT see: it runs before a tool (PreToolUse only), so it never sees the id of a background command (the id is
// returned after the call), nor that a background command or a monitor ended by itself. A stop (TaskStop) closes the oldest open
// task of its kind, and a task that ended by itself stays recorded open until one TaskStop is issued for it (the tool answers that
// there is nothing to stop; the hook has recorded it all the same). A task started by another session is never seen.
import { shellWritesProject } from './executor-lane.mjs';
import { appendEvent, readLog } from './log.mjs';

export const CLOSED_RUN_LINE = 'esta corrida está cerrada: la siguiente se abre desde el director';

const KIND_OF = {
  Monitor: 'monitor',
  ScheduleWakeup: 'wakeup',
  CronCreate: 'cron',
  Workflow: 'workflow',
};
const STOP_KINDS = ['command', 'monitor', 'agent', 'workflow'];

// What a tool call does to the background tasks: { open: kind } | { stop: kind | 'all-of-kind', kinds } | null.
export function backgroundCall(input = {}) {
  const tool = String(input.tool_name ?? '');
  const ti = input.tool_input ?? {};
  if ((tool === 'Bash' || tool === 'PowerShell') && ti.run_in_background === true) return { open: 'command' };
  if (tool === 'Agent' && ti.run_in_background === true) return { open: 'agent' };
  if (tool === 'ScheduleWakeup') return ti.stop === true ? { stop: 'wakeup', all: true } : { open: 'wakeup' };
  if (tool === 'CronDelete') return { stop: 'cron', all: false };
  if (tool === 'TaskStop') return { stop: STOP_KINDS, all: false };
  if (KIND_OF[tool]) return { open: KIND_OF[tool] };
  return null;
}

const ops = (events, session) => events.filter((e) => e.type === 'operation.logged' && e.payload?.session === session
  && (e.payload.operation === 'background.open' || e.payload.operation === 'background.stop'));

// The tasks of `session` recorded open: [{ kind, n }] oldest first.
export function openBackground(events, session) {
  if (!session) return [];
  const open = [];
  for (const e of ops(events, session)) {
    const p = e.payload;
    if (p.operation === 'background.open') open.push({ kind: p.kind, ts: e.ts });
    else {
      const kinds = Array.isArray(p.kinds) ? p.kinds : [p.kind];
      if (p.all) { for (let i = open.length - 1; i >= 0; i--) if (kinds.includes(open[i].kind)) open.splice(i, 1); }
      else {
        const i = open.findIndex((t) => kinds.includes(t.kind));
        if (i !== -1) open.splice(i, 1);
      }
    }
  }
  return open;
}

// The hook records what a tool call does, for a session that has an open run. Never throws: a help, not a gate.
export function recordBackground(root, input, hasOpenRun) {
  try {
    const session = typeof input.session_id === 'string' && input.session_id ? input.session_id : null;
    if (!session || !hasOpenRun) return;
    const call = backgroundCall(input);
    if (!call) return;
    const payload = call.open
      ? { operation: 'background.open', session, kind: call.open }
      : { operation: 'background.stop', session, kind: Array.isArray(call.stop) ? call.stop[0] : call.stop, kinds: Array.isArray(call.stop) ? call.stop : [call.stop], all: call.all };
    appendEvent(root, { type: 'operation.logged', actor: 'system', subject: null, payload });
  } catch { /* the call goes on */ }
}

// The refusal text of `aos run finish`, or null: the tasks the session left in the background.
export function finishBackgroundProblem(events, session) {
  const open = openBackground(events, session);
  if (!open.length) return null;
  const names = open.map((t) => t.kind).join(', ');
  return `${open.length} task(s) of this session are still recorded in the background (${names}). Stop each one (TaskStop for a command, a monitor or an agent; CronDelete for a schedule; ScheduleWakeup with stop for a wake-up) and finish again. Nothing was recorded and no attempt was consumed`;
}

// True when the latest run event of `session` is a run that was finished by it (and not started or taken again after).
export function closedRunSession(events, session) {
  if (!session) return false;
  let closed = false;
  for (const e of events) {
    if (e.agent?.session === session && e.type === 'run.started') closed = false;
    else if (e.agent?.session === session && e.type === 'run.finished') closed = true;
    else if (e.type === 'operation.logged' && e.payload?.operation === 'run.take' && e.payload.session === session) closed = false;
  }
  return closed;
}

export const sessionHasClosedRun = (root, session) => {
  try { return closedRunSession(readLog(root).events, session); } catch { return false; }
};

// ORD-0052 part 2 item 1: true when a shell command commits (`git commit`, with or without options before the subcommand).
// A push of what is already committed, `git status`, `git log` and every read stay allowed.
export function shellCommits(command) {
  for (const seg of String(command ?? '').split(/&&|\|\||[;|\n]/)) {
    const words = seg.trim().split(/\s+/).filter(Boolean);
    const g = words.findIndex((w) => /^(?:.*[\\/])?git(?:\.exe)?$/i.test(w));
    if (g === -1) continue;
    for (let i = g + 1; i < words.length; i++) {
      if (words[i] === '-C' || words[i] === '-c' || words[i] === '--git-dir' || words[i] === '--work-tree') { i += 1; continue; }
      if (words[i].startsWith('-')) continue;
      if (words[i] === 'commit') return true;
      break;
    }
  }
  return false;
}

// The message a hook refuses a write of a closed run with, or null. The file-writing tools are held, and so is a shell command
// that writes a project file (the same function as the executor-lane lock) or commits; a push of what was already committed,
// `git status`, `git log` and reads are not.
const WRITE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
const SHELL_TOOLS = ['Bash', 'PowerShell'];
export function closedRunRefusal(root, input = {}) {
  const session = typeof input.session_id === 'string' ? input.session_id : null;
  const tool = input.tool_name ?? '';
  const isShell = SHELL_TOOLS.includes(tool);
  if (!WRITE_TOOLS.includes(tool) && !isShell) return null;
  if (isShell) {
    const command = input.tool_input?.command;
    if (!shellWritesProject(root, command).length && !shellCommits(command)) return null;
  }
  if (!sessionHasClosedRun(root, session)) return null;
  return `Analucia: blocked ${tool}: E_RUN_CLOSED ${CLOSED_RUN_LINE}.`;
}
