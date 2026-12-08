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
// ORD-0071 part 3 (OBS-283): the one exception is `aos check suite`, which says its own end. The hook marks a background command
// that is that call and nothing else (`suite: <order>`); the suite process records its begin and its end for the session
// (`background.suite_begin` / `background.suite_end`). The marked task is ended once every suite call begun after it has ended.
// The next TaskStop that could have been for it closes only it, never another task.
import { randomUUID } from 'node:crypto';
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

// The order of a shell command that is one `aos check suite <order>` call and nothing else, or null: its end is then the end of
// the task. A `cd` before it and redirections after it are allowed; a pipe or a second command is not.
const WORD = `(?:"[^"\\n]*"|'[^'\\n]*'|[^\\s;&|<>"']+)`;
const AOS_PATH = `(?:"[^"\\n]*aos(?:\\.mjs|\\.cjs)?"|'[^'\\n]*aos(?:\\.mjs|\\.cjs)?'|[^\\s;&|<>"']*aos(?:\\.mjs|\\.cjs)?)`;
const SUITE_ONLY = new RegExp(`^\\s*(?:cd\\s+${WORD}\\s*(?:&&|;)\\s*)?(?:node\\s+)?${AOS_PATH}\\s+check\\s+suite\\s+([A-Z][A-Z0-9]*-\\d{4})(?:\\s+--root\\s+${WORD})?(?:\\s+(?:2>&1|[12]?>{1,2}\\s*${WORD}))*\\s*$`);
export const suiteOrderOf = (command) => SUITE_ONLY.exec(String(command ?? ''))?.[1] ?? null;

// What a tool call does to the background tasks: { open: kind, suite? } | { stop: kind | 'all-of-kind', kinds } | null.
export function backgroundCall(input = {}) {
  const tool = String(input.tool_name ?? '');
  const ti = input.tool_input ?? {};
  if ((tool === 'Bash' || tool === 'PowerShell') && ti.run_in_background === true) {
    const suite = suiteOrderOf(ti.command);
    return { open: 'command', ...(suite ? { suite } : {}) };
  }
  if (tool === 'Agent' && ti.run_in_background === true) return { open: 'agent' };
  if (tool === 'ScheduleWakeup') return ti.stop === true ? { stop: 'wakeup', all: true } : { open: 'wakeup' };
  if (tool === 'CronDelete') return { stop: 'cron', all: false };
  if (tool === 'TaskStop') return { stop: STOP_KINDS, all: false };
  if (KIND_OF[tool]) return { open: KIND_OF[tool] };
  return null;
}

const OPERATIONS = ['background.open', 'background.stop', 'background.suite_begin', 'background.suite_end'];
const ops = (events, session) => events.filter((e) => e.type === 'operation.logged' && e.payload?.session === session
  && OPERATIONS.includes(e.payload.operation));

// The tasks of `session` recorded open: [{ kind, ts, suite? }] oldest first.
export function openBackground(events, session) {
  if (!session) return [];
  const open = [];
  const ended = []; // suite tasks that ended by themselves and no TaskStop has answered yet
  for (const e of ops(events, session)) {
    const p = e.payload;
    if (p.operation === 'background.open') open.push({ kind: p.kind, ts: e.ts, ...(p.suite ? { suite: p.suite, begun: new Set(), finished: 0 } : {}) });
    else if (p.operation === 'background.suite_begin') {
      for (const t of open) if (t.suite === p.order) t.begun.add(p.run);
    } else if (p.operation === 'background.suite_end') {
      for (const t of open) if (t.suite === p.order && t.begun.delete(p.run)) t.finished += 1;
      // Released, oldest first, one task for each finished call, and none while a call begun after it still runs.
      let calls = Math.max(0, ...open.filter((t) => t.suite === p.order).map((t) => t.finished));
      const running = open.some((t) => t.suite === p.order && t.begun.size);
      for (let i = 0; !running && calls > 0 && i < open.length;) {
        if (open[i].suite !== p.order) { i += 1; continue; }
        ended.push(...open.splice(i, 1));
        calls -= 1;
      }
    } else {
      const kinds = Array.isArray(p.kinds) ? p.kinds : [p.kind];
      if (p.all) { for (let i = open.length - 1; i >= 0; i--) if (kinds.includes(open[i].kind)) open.splice(i, 1); }
      else {
        const done = ended.findIndex((t) => kinds.includes(t.kind));
        const i = done === -1 ? open.findIndex((t) => kinds.includes(t.kind)) : -1;
        if (done !== -1) ended.splice(done, 1);
        else if (i !== -1) open.splice(i, 1);
      }
    }
  }
  return open.map(({ kind, ts, suite }) => ({ kind, ts, ...(suite ? { suite } : {}) }));
}

// Called by `aos check suite` around the call: records its begin and returns the function that records its end. It writes only
// when this session has a marked suite task of the order recorded open. Never throws: a suite never fails for this.
export function watchSuite(root, order, session = process.env.CLAUDE_CODE_SESSION_ID) {
  const nothing = () => {};
  try {
    if (!session || !openBackground(readLog(root).events, session).some((t) => t.suite === order)) return nothing;
    const run = randomUUID();
    const record = (operation) => appendEvent(root, { type: 'operation.logged', actor: 'system', subject: null, payload: { operation, session, order, run } });
    record('background.suite_begin');
    return () => { try { record('background.suite_end'); } catch { /* the task stays recorded open */ } };
  } catch { return nothing; }
}

// The hook records what a tool call does, for a session that has an open run. Never throws: a help, not a gate.
export function recordBackground(root, input, hasOpenRun) {
  try {
    const session = typeof input.session_id === 'string' && input.session_id ? input.session_id : null;
    if (!session || !hasOpenRun) return;
    const call = backgroundCall(input);
    if (!call) return;
    const payload = call.open
      ? { operation: 'background.open', session, kind: call.open, ...(call.suite ? { suite: call.suite } : {}) }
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
