// ORD-0055 part 1 (OBS-220, OBS-221, OBS-223, OBS-237, OBS-256): the owner's steps, in one place.
//   1. the run cards that wait for his click, read from the log by one function (ESTADO, FIRMAR and the start summary
//      of every session open with the same line);
//   2. the lock "nobody hands the owner a command": one function reads the owner section of a report, an ask, the
//      owner sections of a review document and the owner's line of `aos next`; the refusal names the launcher;
//   3. the inventory of every step the plugin can ask of the owner, with how often it happens per order.
import { LAUNCHERS } from './launchers.mjs';
import { RuleError, replay } from './state.mjs';

// ---------- 1. Runs that wait for the owner's click ----------

// [{ id, run, ts }], oldest first: a queued order with a run proposed (a card) and no `run.started` after it.
export function clickWaitingRuns(events) {
  const last = new Map();
  for (const e of events) {
    if (e.type === 'operation.logged' && e.payload?.operation === 'run.proposed' && !e.payload.take) {
      const id = e.payload.order ?? e.subject;
      if (id) last.set(id, e);
    }
    if (e.type === 'run.started' && e.subject) last.delete(e.subject);
  }
  if (!last.size) return [];
  const orders = replay(events).orders;
  return [...last.entries()].filter(([id]) => orders[id]?.state === 'queued')
    .map(([id, e]) => ({ id, run: e.payload.run ?? null, ts: e.ts }))
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}

const two = (n) => String(n).padStart(2, '0');
// "18:26" for today, "2026-11-23 18:26" for another day (local time).
export function sinceText(ts, now = new Date()) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  const day = (x) => `${x.getFullYear()}-${two(x.getMonth() + 1)}-${two(x.getDate())}`;
  const hour = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return day(d) === day(now) ? hour : `${day(d)} ${hour}`;
}

// The one line, in the owner's catalog `t`: "Tienes N corrida(s) esperando tu clic: <ID>, desde <hora>". Null with none.
export function clickWaitingText(t, runs, now = new Date()) {
  if (!runs.length) return null;
  return t('owner.click_waiting', { n: runs.length, list: runs.map((r) => t('owner.click_waiting_item', { id: r.id, time: sinceText(r.ts, now) })).join('; ') });
}
export const clickWaitingLine = (events, t, now = new Date()) => clickWaitingText(t, clickWaitingRuns(events), now);

// ---------- 2. Nobody hands the owner a command ----------

// How a command starts, inside a fenced block or a code span.
const COMMAND_START = /^(?:\$\s*)?(?:aos|git|node|npm|npx|pnpm|yarn|bash|sh|zsh|powershell|pwsh|cmd|cd|python|py|claude|gh|curl)\b/i;
// A plain line that starts like a command: the program and what only a command carries after it (so that a sentence
// that begins with "Git", "node" or "cd" is not taken for one).
const BARE_COMMAND = /^(?:\$\s+\S|aos\s+[a-z]|node\s+(?:-e\b|["']?\S*\.(?:mjs|cjs|js)\b)|git\s+(?:add|branch|checkout|clone|commit|config|fetch|init|log|merge|pull|push|rebase|remote|reset|stash|status|switch|tag)\b|npm\s+(?:ci|i|install|run|start|test)\b|(?:npx|pnpm|yarn)\s+[a-z@]|claude\s+(?:plugin\b|--resume\b|-r\b|-p\b)|gh\s+[a-z]+\s+[a-z]|curl\s+\S|cd\s+(?:["'.~/\\]|\S+[/\\])|(?:bash|sh|zsh|powershell|pwsh|python|py)\s+\S+\.\w+)/;
const unmarked = (l) => l.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, '').replace(/^>\s*/, '');

// The first command these lines hand over, or null: a line of a fenced block, a code span, or a plain line that starts
// like a command.
export function commandIn(lines) {
  let fenced = false;
  for (const l of lines) {
    if (/^\s*```/.test(l)) { fenced = !fenced; continue; }
    if (fenced) {
      if (l.trim() && COMMAND_START.test(l.trim())) return l.trim();
      continue;
    }
    for (const m of l.matchAll(/`([^`\n]+)`/g)) {
      const c = m[1].trim();
      if (COMMAND_START.test(c) || /\baos\s+[a-z]/.test(c) || /\bnode\s+\S+\.mjs\b/.test(c)) return c;
    }
    const bare = unmarked(l);
    if (BARE_COMMAND.test(bare)) return bare;
    // a command quoted inside a sentence by the path of the CLI
    const quoted = /\bnode\s+"[^"]+\.(?:mjs|cjs)"(?:\s+[\w-]+)*/.exec(l);
    if (quoted) return quoted[0];
  }
  return null;
}
const linesOf = (text) => String(text ?? '').replace(/\r\n/g, '\n').split('\n');

// The body of the sections of `text` whose heading matches `heading` (a "## " heading up to the next one).
function sections(text, heading) {
  const lines = linesOf(text);
  const out = [];
  let inside = false;
  for (const l of lines) {
    if (/^## /.test(l)) { inside = heading.test(l); continue; }
    if (inside) out.push(l);
  }
  return out;
}
const OWNER_SECTION = /^## Para el due(?:ñ|n)o\s*$/;
const REVIEW_SECTIONS = /^## (?:Para el due(?:ñ|n)o|Decisiones)\s*$/;

// What each kind of text for the owner must not carry: the command found, or null.
export const ownerCommandProblem = (text) => commandIn(sections(text, OWNER_SECTION)); // a report: its owner section
export const reviewCommandProblem = (text) => commandIn(sections(text, REVIEW_SECTIONS)); // a review document
export const askCommandProblem = (text) => commandIn(linesOf(text)); // an ask: all of it is for the owner
export const lineCommandProblem = (line) => commandIn(linesOf(line)); // one printed line (`aos next`, a warning)

// The launcher that does what `command` does, or null when no launcher runs it.
export function launcherFor(command) {
  const c = ` ${String(command).replace(/["'`]/g, ' ').replace(/\s+/g, ' ')} `;
  const hit = [...LAUNCHERS].sort((a, b) => b.args.length - a.args.length)
    .find((l) => new RegExp(`\\baos(?:\\.mjs|\\.cjs)? ${l.args.join(' ')} `).test(c));
  return hit ? hit.name : null;
}
// The sentence that names what to write instead of the command.
export function insteadOf(command) {
  const name = launcherFor(command);
  return name ? `name the launcher ${name} instead (the owner double-clicks it)`
    : 'no launcher runs it: say what the owner decides in FIRMAR or which card he clicks, never a command';
}
// Throws E_OWNER_COMMAND when `command` is not null. `where` says which text holds it.
export function refuseOwnerCommand(command, where) {
  if (!command) return;
  throw new RuleError('E_OWNER_COMMAND', `${where} asks the owner to run a command (${JSON.stringify(command)}); his steps are launchers, clicks and words, never a command: ${insteadOf(command)}`);
}

// ---------- 3. The inventory ----------

// Every step the plugin can ask of the owner. `channel`: launcher (a double click), word (typed in the window of a
// launcher), card (the click that opens a run), chat (a message in a session), command (pasted in a terminal).
// `per_order`: how often in one order with one run and no document to review, before and after ORD-0055, for a
// low-risk and a high-risk order (0 = only when its condition happens; null after = the plugin no longer asks it).
const row = (id, channel, what, low, high, when = '') => ({ id, channel, what, per_order: { low: { before: low[0], after: low[1] }, high: { before: high[0], after: high[1] } }, when });
export const OWNER_STEPS = [
  row('ask', 'chat', 'tell the director what he needs (the decision that is recorded)', [1, 1], [1, 1]),
  row('FIRMAR.place', 'launcher', 'open FIRMAR to place a draft', [0, 0], [1, 1], 'a low or medium risk draft whose decision is recorded is placed by the dispatcher'),
  row('word.place', 'word', 'type COLOCAR (PLACE)', [0, 0], [1, 1], 'a high-risk draft'),
  row('word.confirm', 'word', 'type CONFIRMAR (CONFIRM)', [0, 0], [0, 0], 'an amendment that deviates from his words'),
  row('word.go', 'chat', 'type AVANZA in the director session so that the card of run 1 is opened', [1, 0], [1, 0], 'before: after every placement with no run open; after: only when the director proposed no card with the draft'),
  row('card', 'card', 'click the card of a run', [1, 1], [1, 1], 'once per run'),
  row('FIRMAR.sign', 'launcher', 'open FIRMAR to sign', [1, 1], [1, 1]),
  row('word.close', 'word', 'type CERRAR (CLOSE)', [1, 0], [1, 0], 'after: only to close without stepping to the main branch'),
  row('word.merge', 'word', 'type UNIR (MERGE)', [1, 1], [1, 1], 'after: typed at the closing question it closes and steps to the main branch in one word'),
  row('word.giveback', 'word', 'type DEVOLVER (GIVEBACK) and a note', [0, 0], [0, 0], 'to send an order back'),
  row('word.review', 'word', 'type APROBAR, COMENTAR, RECHAZAR or ABRIR for a document', [0, 0], [0, 0], 'once per document the order asks him to review'),
  row('word.waive', 'word', 'type WAIVE and a reason', [0, 0], [0, 0], 'a failed check of form he chooses to waive'),
  row('word.stop', 'chat', 'send STOP, ALTO, DETENER or PARA', [0, 0], [0, 0], 'to halt the project'),
  row('INICIAR', 'launcher', 'start Analucia in a folder', [0, 0], [0, 0], 'once per project'),
  row('DETENER', 'launcher', 'halt every agent', [0, 0], [0, 0], 'to halt the project'),
  row('REANUDAR', 'launcher', 'let the agents work again', [0, 0], [0, 0], 'after a halt'),
  row('IMPORTAR', 'launcher', 'drop the filled owner sheet', [0, 0], [0, 0], 'when asks wait for his answer'),
  row('REPARAR', 'launcher', 'repair the log', [0, 0], [0, 0], 'a log broken only in unsaved session lines'),
  row('ACTUALIZAR', 'launcher', 'update the plugin', [0, 0], [0, 0], 'when a newer version is published'),
  row('ESTADO', 'launcher', 'see what runs and what waits for him', [0, 0], [0, 0], 'whenever he wants to look'),
  row('PERMISOS', 'launcher', 'see and apply the permission files', [0, 0], [0, 0], 'once per project, and when the profile changes'),
  row('command.paste', 'command', 'paste a command of the plugin in his own terminal', [0, null], [0, null], 'before: whenever a launcher was missing, at every update warning and for the owner sheet; after: never, every step names a launcher'),
];

// The owner steps of one order: the sum of the inventory for that risk ('low' or 'high'), before or after.
export function stepsPerOrder(risk, when) {
  return OWNER_STEPS.reduce((n, s) => n + (s.per_order[risk][when] ?? 0), 0);
}
