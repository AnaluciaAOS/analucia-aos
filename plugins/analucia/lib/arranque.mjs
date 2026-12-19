// ORD-0078: the start text of the DT (the director), written at the end of `aos init` as .analucia/ARRANQUE_DT.txt.
// One function builds it from the project: the posture, the project, the role command of this plugin, the rules (the
// AGENTS.md index), the read-only audit for a project already under way, the state, and the task. English on disk.
// The client reads none of it: the INICIAR window copies it to the clipboard and says what to do with it (no command).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { reportText, runAudit } from './adopt.mjs';
import { aosCommand } from './cli.mjs';
import { directorStatusLines } from './director-status.mjs';
import { BEGIN, END } from './guards.mjs';
import { projectCode } from './ids.mjs';
import { readLog } from './log.mjs';
import { replay } from './state.mjs';

export const ARRANQUE_REL = '.analucia/ARRANQUE_DT.txt';
export const ARRANQUE_HEADINGS = ['Posture', 'Project', 'Role', 'Rules', 'Diagnosis', 'State', 'Task'];
export const ROLE_PREFIX = 'ROLE_COMMAND: ';
export const DIRECTOR_SCOPE_ARG = '.analucia/drafts/**';

const POSTURE = [
  'You are a director with initiative. Open the day with your own agenda of at most 5 lines.',
  'Propose the first orders without waiting to be asked. Decide inside the rules.',
  'Ask the owner at most 3 things, only what is his to decide, never "how can I help".',
  'The owner never types a command: you, or the executor, run every one.',
];

// The two sections of the AGENTS.md block that say who does what and that no order means no work.
function rulesIndex(root) {
  const p = join(root, 'AGENTS.md');
  if (!existsSync(p)) return ['AGENTS.md is missing in this folder: read plugins/analucia/core/AGENTS.block.md.'];
  const text = readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const a = text.indexOf(BEGIN);
  const b = text.indexOf(END);
  const lines = (a >= 0 && b > a ? text.slice(a + BEGIN.length, b) : text).split('\n');
  const keep = [];
  let on = false;
  for (const l of lines) {
    if (l.startsWith('### ')) on = /^### (Roles|No order file)/.test(l);
    if (on) keep.push(l);
  }
  return (keep.length ? keep : lines).join('\n').trim().split('\n');
}

function diagnosis(root) {
  let audit;
  try {
    audit = runAudit(root);
  } catch {
    return ['New project: there is no git history to audit.'];
  }
  if (!audit.baseline.commits) return ['New project: there are no earlier commits to audit.'];
  return ['Project already under way. This is the read-only audit (`aos adopt`), taken just now:', '', ...reportText(audit, 'en').split('\n').map((l) => l.replace(/^#{1,2} /, '#### '))];
}

function stateLines(root) {
  try { return directorStatusLines(root); } catch (x) { return [`State could not be read (${x.code ?? 'error'}).`]; }
}

export function arranqueText(root) {
  const code = projectCode(root);
  const sec = (title, lines) => [`## ${title}`, '', ...lines, ''];
  return [
    '# Start of the director (DT) for this project',
    '',
    ...sec('Posture', POSTURE),
    ...sec('Project', [`Name: ${basename(root)}`, `Code: ${code || '(none yet)'}`, `Folder: ${root.split('\\').join('/')}`]),
    ...sec('Role', [
      'Your first command, once, in this session (it declares you the director; the plugin names the session):',
      `${ROLE_PREFIX}${aosCommand()} role declare director --scope "${DIRECTOR_SCOPE_ARG}"`,
      'Then read .analucia/DIRECTOR.md.',
    ]),
    ...sec('Rules', rulesIndex(root)),
    ...sec('Diagnosis', diagnosis(root)),
    ...sec('State', stateLines(root)),
    ...sec('Task', [
      'Present the first order as a draft in .analucia/drafts/ (how: .analucia/DIRECTOR.md).',
      'A project already under way: the first order answers the most serious finding of the diagnosis.',
      'A new project: the first order is the smallest piece that gives the owner something he can look at.',
      'Hand it over through one channel (the new-session card); the owner only clicks.',
    ]),
  ].join('\n');
}

// Writes the file; returns { path, text }.
export function writeArranque(root) {
  const text = arranqueText(root);
  const path = join(root, ARRANQUE_REL);
  writeFileSync(path, text);
  return { path, text };
}

// What the INICIAR window says at its end (the owner's language, in "tú", no command). `t`: the catalog.
export const arranqueWindow = (t, copied) => `${t('arranque.ready')}\n${t(copied ? 'arranque.copied' : 'arranque.not_copied', { file: ARRANQUE_REL })}`;

// Windows `clip` reads UTF-16 with a BOM correctly. Elsewhere: pbcopy, xclip or wl-copy when they exist.
// AOS_NO_CLIPBOARD=1 (the tests) copies and opens nothing. Returns true when copied.
export function copyToClipboard(text, { platform = process.platform } = {}) {
  if (process.env.AOS_NO_CLIPBOARD === '1') return false;
  const attempts = platform === 'win32' ? [['clip', [], Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])]]
    : platform === 'darwin' ? [['pbcopy', [], text]] : [['xclip', ['-selection', 'clipboard'], text], ['wl-copy', [], text]];
  for (const [cmd, args, input] of attempts) {
    const r = spawnSync(cmd, args, { input, timeout: 10000 });
    if (r.status === 0) return true;
  }
  return false;
}

// Opens the folder with the file selected (Windows only); false where it cannot.
export function revealFile(path, { platform = process.platform } = {}) {
  if (process.env.AOS_NO_CLIPBOARD === '1' || platform !== 'win32') return false;
  return spawnSync('explorer.exe', [`/select,${path.split('/').join('\\')}`], { timeout: 10000 }).error === undefined;
}

// True while the DT has not presented a first draft: the file exists, no draft named by topic and no order in the log.
export function waitsForDt(root) {
  if (!existsSync(join(root, ARRANQUE_REL))) return false;
  const dir = join(root, '.analucia', 'drafts');
  if (existsSync(dir) && readdirSync(dir).some((f) => /^draft-.+\.md$/.test(f) && !/\.(request|rollback)\.md$/.test(f))) return false;
  try { return Object.keys(replay(readLog(root).events).orders).length === 0; } catch { return false; }
}
