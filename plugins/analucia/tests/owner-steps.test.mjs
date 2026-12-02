// ORD-0055 part 1 (OBS-220, OBS-221, OBS-223, OBS-237, OBS-256): the owner's steps, pruned.
//   item 1  the inventory of every step the plugin can ask of the owner, tied to the launchers and the typed words
//   item 2  runs that wait for his click are said first, by one function, in ESTADO, FIRMAR and the start summary
//   item 3  no versioned path in a printed command or in anything printed for the owner; every owner step names a launcher
//   item 4  nobody hands the owner a command: the report, an ask, a review document, the owner's line of `aos next`
//   item 5  one channel per decision: FIRMAR or the card; ESTADO shows only the next step
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { commandFor } from '../lib/cli.mjs';
import { draftProposal } from '../lib/dispatch.mjs';
import { placeDrafts } from '../lib/drafts.mjs';
import { ownerCommandProblem as laneProblem } from '../lib/executor-lane.mjs';
import { dispatchLines, firstRunLine } from '../lib/first-run.mjs';
import { LAUNCHERS, LAUNCHER_NAMES, installLaunchers, launcherFile } from '../lib/launchers.mjs';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { nextLine, nextStep } from '../lib/next.mjs';
import { catalog } from '../lib/onboarding.mjs';
import { askOpen } from '../lib/owner-sheet.mjs';
import { ownerStatusLines, ownerStatusText } from '../lib/owner-status.mjs';
import {
  OWNER_STEPS, askCommandProblem, clickWaitingLine, clickWaitingRuns, commandIn, insteadOf, launcherFor, lineCommandProblem,
  ownerCommandProblem, reviewCommandProblem, sinceText, stepsPerOrder,
} from '../lib/owner-steps.mjs';
import { GO_WORD, STOP_WORDS, TYPED_WORDS } from '../lib/owner-words.mjs';
import { RUNNER, SHIM, SHIM_NAME } from '../lib/runner.mjs';
import { sign } from '../lib/sign.mjs';
import { autoDecide } from './decision-helper.mjs';
import { aos, declare, finish, project, reportText, REPORT, write } from './regression-helper.mjs';

const PLUGIN = fileURLToPath(new URL('../', import.meta.url));
const es = catalog('es');
const VERSION_IN_PATH = /[\\/]\d+\.\d+\.\d+[\\/]/;
const propose = (root, id, run = 1, extra = {}) => appendEvent(root, { type: 'operation.logged', actor: 'system', subject: id, payload: { operation: 'run.proposed', order: id, run, take: false, session: 'sd', ...extra } });
const spanish = (root) => write(root, '.analucia/project.json', '{"wip_limit":2,"locale":"es"}\n');
// A second order, queued, next to the ORD-0001 of the helper.
function secondOrder(root) {
  write(root, '.analucia/orders/ORD-0002.md', ['---', 'id: ORD-0002', 'title: T2', 'kind: fix', 'created: 2026-11-16', 'budget_max_minutes: 30', 'budget_max_attempts: 3', '---', '', '## Acceptance criteria\n\n- [ ] x', ''].join('\n'));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: 'ORD-0002' });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0002', payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0002', payload: { from: 'ready', to: 'queued' } });
}
// What the owner sees first in each of the three places.
const estadoFirst = (root) => ownerStatusText(root, es)[0];
async function firmarFirst(root) {
  const lines = [];
  await sign(root, { isTTY: true, ask: async () => '', out: (s) => lines.push(s), push: false });
  return lines[0];
}
const startFirst = (root) => aos(root, ['hook', 'session-start'], JSON.stringify({ session_id: 'another-session', cwd: root })).stdout.split('\n')[0];
const WAITING = /^Tienes (\d+) corrida\(s\) esperando tu clic: /;

// ---------- item 2: runs that wait for the owner's click ----------

test('item 2: with no run proposed, none of the three places says a run waits', async () => {
  const root = project();
  spanish(root);
  assert.deepEqual(clickWaitingRuns(readLog(root).events), []);
  assert.equal(clickWaitingLine(readLog(root).events, es), null);
  assert.doesNotMatch(estadoFirst(root), WAITING);
  assert.doesNotMatch(await firmarFirst(root), WAITING);
  assert.doesNotMatch(startFirst(root), WAITING);
});

test('item 2: one queued order with a run proposed and no session started: ESTADO, FIRMAR and the start summary open with the same line', async () => {
  const root = project();
  spanish(root);
  propose(root, 'ORD-0001');
  const runs = clickWaitingRuns(readLog(root).events);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].id, 'ORD-0001');
  const line = clickWaitingLine(readLog(root).events, es);
  assert.match(line, /^Tienes 1 corrida\(s\) esperando tu clic: ORD-0001, desde \d\d:\d\d$/);
  assert.equal(estadoFirst(root), line);
  assert.equal(await firmarFirst(root), line);
  assert.equal(startFirst(root), line);
});

test('item 2: two runs wait: both are named, the oldest first; the line goes once each run starts', async () => {
  const root = project();
  spanish(root);
  secondOrder(root);
  propose(root, 'ORD-0002');
  propose(root, 'ORD-0001');
  const line = clickWaitingLine(readLog(root).events, es);
  assert.match(line, /^Tienes 2 corrida\(s\) esperando tu clic: ORD-0002, desde \d\d:\d\d; ORD-0001, desde \d\d:\d\d$/);
  assert.equal(estadoFirst(root), line);
  assert.equal(await firmarFirst(root), line);
  assert.equal(startFirst(root), line);
  assert.equal(aos(root, ['run', 'start', 'ORD-0001']).status, 0);
  const one = clickWaitingLine(readLog(root).events, es);
  assert.match(one, /^Tienes 1 corrida\(s\) esperando tu clic: ORD-0002, desde/);
  assert.equal(estadoFirst(root), one);
  assert.equal(startFirst(root), one);
  write(root, REPORT, reportText('done'));
  assert.equal(finish(root, 'done').status, 0);
  assert.equal(aos(root, ['run', 'start', 'ORD-0002']).status, 0);
  assert.equal(clickWaitingLine(readLog(root).events, es), null, 'gone once the run started');
  assert.doesNotMatch(estadoFirst(root), WAITING);
  assert.doesNotMatch(await firmarFirst(root), WAITING);
  assert.doesNotMatch(startFirst(root), WAITING);
});

test('item 2: a card proposed again for the same run counts once, a card to take an open run is not a queued run, and another day shows its date', () => {
  const root = project();
  propose(root, 'ORD-0001');
  propose(root, 'ORD-0001', 1, { again: true });
  assert.equal(clickWaitingRuns(readLog(root).events).length, 1);
  const other = project({ run: true });
  appendEvent(other, { type: 'operation.logged', actor: 'system', subject: 'ORD-0001', payload: { operation: 'run.proposed', order: 'ORD-0001', run: 1, take: true } });
  assert.deepEqual(clickWaitingRuns(readLog(other).events), []);
  assert.equal(sinceText('2026-11-23T18:26:00', new Date('2026-11-23T20:00:00')), '18:26');
  assert.equal(sinceText('2026-11-23T18:26:00', new Date('2026-11-24T09:49:00')), '2026-11-23 18:26');
});

// ---------- item 3: no versioned path; every owner step names a launcher ----------

test('item 3: the command of an installed copy names no version: the file next to the version folders, or the runner itself', () => {
  const bin = '/home/u/.claude/plugins/cache/analucia-aos/analucia/0.9.0/bin/aos.mjs';
  const asked = [];
  const cmd = commandFor(bin, { ensure: (f) => { asked.push(f); return true; } });
  assert.equal(cmd, `node "/home/u/.claude/plugins/cache/analucia-aos/analucia/${SHIM_NAME}"`);
  assert.deepEqual(asked, [`/home/u/.claude/plugins/cache/analucia-aos/analucia/${SHIM_NAME}`]);
  assert.doesNotMatch(cmd, VERSION_IN_PATH);
  const carried = commandFor(bin, { ensure: () => false });
  assert.equal(carried, `node -e "${RUNNER}" .`, 'where the file cannot be written the command carries the runner');
  assert.doesNotMatch(carried, VERSION_IN_PATH);
  assert.equal(commandFor('/repo/plugins/analucia/bin/aos.mjs'), 'node "/repo/plugins/analucia/bin/aos.mjs"', 'a path with no version is named as it is');
});

test('item 3: run from an installed copy (a path with a version), no printed command and nothing for the owner names that version, and the printed command works', () => {
  const cfg = mkdtempSync(join(tmpdir(), 'aos-cfg-'));
  const base = join(cfg, 'plugins', 'cache', 'analucia-aos', 'analucia');
  const copy = join(base, '9.9.9');
  mkdirSync(copy, { recursive: true });
  for (const d of ['bin', 'lib', 'core', 'i18n', 'templates', 'docs', 'hooks', '.claude-plugin']) cpSync(join(PLUGIN, d), join(copy, d), { recursive: true });
  const env = { ...process.env, CLAUDE_CONFIG_DIR: cfg, GIT_TERMINAL_PROMPT: '0' };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CLAUDE_CODE_SESSION_ID', 'CLAUDECODE']) delete env[k];
  const installed = (root, args, input = '') => spawnSync(process.execPath, [join(copy, 'bin', 'aos.mjs'), ...args, '--root', root], { encoding: 'utf8', input, env });
  const root = project();
  spanish(root);
  const printed = [];
  const say = (r) => { printed.push(r.stdout, r.stderr); return r; };
  const next = say(installed(root, ['next']));
  assert.match(next.stdout, /run start ORD-0001/, 'the executor is given a command');
  say(installed(root, ['status', '--owner']));
  say(installed(root, ['hook', 'session-start'], JSON.stringify({ session_id: 's1', cwd: root })));
  say(installed(root, ['run', 'finish', 'ORD-0001', '--outcome', 'done', '--evidence', REPORT])); // refused: an error with its next line
  say(installed(root, ['report', 'check', 'ORD-0001']));
  say(installed(root, ['drafts']));
  say(installed(root, ['dispatch', '--brief']));
  say(installed(root, ['agents-md', 'sync']));
  printed.push(readFileSync(join(root, 'AGENTS.md'), 'utf8').split('\n').filter((l) => /\bnode\b/.test(l)).join('\n'));
  const all = printed.join('\n');
  assert.match(all, /node "/, 'commands were printed');
  for (const l of all.split('\n').filter((x) => /\bnode\s+(?:"|-e)/.test(x))) assert.doesNotMatch(l, /\d+\.\d+\.\d+[\\/]bin/, `a printed command names a version: ${l}`);
  const forOwner = [installed(root, ['status', '--owner']).stdout, installed(project({ run: false }), ['next']).stdout].join('\n');
  assert.doesNotMatch(installed(root, ['status', '--owner']).stdout, VERSION_IN_PATH, 'ESTADO names no versioned path');
  assert.ok(forOwner.length > 0);
  // The command as printed runs, and runs this copy.
  const shim = join(base, SHIM_NAME);
  assert.equal(readFileSync(shim, 'utf8'), SHIM);
  assert.ok(next.stdout.includes(`node "${shim.split('\\').join('/')}" run start ORD-0001`), next.stdout);
  const again = spawnSync(process.execPath, [shim, 'next', '--root', root], { encoding: 'utf8', env });
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout, next.stdout);
  // A newer version next to it is the one the same command runs from then on.
  cpSync(copy, join(base, '9.10.0'), { recursive: true });
  writeFileSync(join(base, '9.10.0', 'bin', 'aos.mjs'), "process.stdout.write('newer\\n');\n");
  assert.equal(spawnSync(process.execPath, [shim, 'next'], { encoding: 'utf8', env }).stdout, 'newer\n');
});

// The owner's line of `aos next` in three states, with and without the launchers in the folder.
function ownerStates() {
  const signing = project({ run: true });
  write(signing, REPORT, reportText('done'));
  assert.equal(finish(signing, 'done').status, 0);
  const halted = project();
  write(halted, '.analucia/HALT', JSON.stringify({ reason: 'the owner said STOP' }));
  const idle = project({ run: true });
  write(idle, REPORT, reportText('done'));
  assert.equal(finish(idle, 'done').status, 0);
  return [['sign', signing, 'FIRMAR'], ['halt', halted, 'REANUDAR']];
}

test('items 3 and 4: every owner step of `aos next` names a launcher and holds no command, with the launcher installed or not', () => {
  for (const [name, root, launcher] of ownerStates()) {
    for (const installed of [false, true]) {
      if (installed) installLaunchers(root, { only: LAUNCHER_NAMES });
      const step = nextStep(root, { explicit: true });
      assert.equal(step.who, 'owner', name);
      for (const locale of ['es', 'en', 'pt', 'hi', 'zh-Hans']) {
        const line = nextLine(root, { explicit: true, locale });
        assert.ok(line.includes(launcherFile(launcher)), `${name} ${locale} ${installed}: the line names ${launcherFile(launcher)}: ${line}`);
        assert.equal(lineCommandProblem(line), null, `${name} ${locale}: ${line}`);
        assert.doesNotMatch(line, /\bnode\b|aos\.mjs|aos\.cjs/, `${name} ${locale}: ${line}`);
      }
    }
  }
});

test('item 3: the texts the owner reads carry no command and no place for one, in the five languages', () => {
  const OWNER_KEYS = /^(?:ostatus\.|owner\.|dispatch\.|next\.(?:click|click_missing|click_drop|drop_missing|sign|asks|halt|init|broken_repairable|nothing)$|update\.warning$|session\.not_initialised$|sign\.(?:blocked|first_run_director|plugin_update|confirm|confirm_merge)$)/;
  for (const locale of ['en', 'es', 'pt', 'hi', 'zh-Hans']) {
    const strings = JSON.parse(readFileSync(join(PLUGIN, 'i18n', `${locale}.json`), 'utf8')).strings;
    const keys = Object.keys(strings).filter((k) => OWNER_KEYS.test(k));
    assert.ok(keys.length >= 40, `${locale}: ${keys.length} owner texts`);
    for (const k of keys) {
      assert.doesNotMatch(strings[k], /\{cmd\}|\{export\}|\{cmds\}/, `${locale} ${k} has a place for a command`);
      assert.doesNotMatch(strings[k], /\baos [a-z]|\bnode\b|\.mjs\b/, `${locale} ${k} names a command`);
    }
    assert.ok(!('next.type' in strings) && !('next.type_import' in strings), `${locale}: no "run this in your own terminal" step is left`);
    assert.match(strings['update.warning'], /ACTUALIZAR/);
  }
  // No placement script is left anywhere in the plugin.
  const texts = ['lib', 'bin', 'core', 'templates', 'docs'].flatMap((d) => readdirSync(join(PLUGIN, d), { recursive: true }).filter((f) => /\.(mjs|md|json)$/.test(String(f))).map((f) => readFileSync(join(PLUGIN, d, String(f)), 'utf8')));
  assert.ok(texts.length > 100);
  assert.ok(!texts.some((t) => /place-order/.test(t)), 'no placement script is named');
});

// ---------- item 4: nobody hands the owner a command ----------

test('item 4: what counts as a command, and what does not', () => {
  const yes = ['aos sign', '$ git push origin main', 'node "C:/x/bin/aos.mjs" sign', 'git push origin main', 'npm run build', '- aos review request doc.md --order ORD-0001', '1. node -e "x"', 'Corre `aos sign` cuando puedas', 'Pulsa aquí: node "C:/Users/x/.claude/plugins/cache/m/analucia/0.9.0/bin/aos.mjs" sign', 'cd plugins/analucia', 'claude --resume abc'];
  for (const l of yes) assert.ok(commandIn([l]), `a command: ${l}`);
  assert.ok(commandIn(['```', 'git status', '```']));
  const no = ['Todo listo; decide en FIRMAR.', 'Git guarda el historial y node lo corre.', 'Haz doble clic en FIRMAR.cmd, en la carpeta del proyecto', 'El nodo principal no cambia.', 'cd es un directorio', 'Pulsa ESTADO para ver qué sigue', 'sh', 'La palabra `cerrar` va en FIRMAR'];
  for (const l of no) assert.equal(commandIn([l]), null, `not a command: ${l}`);
});

test('item 4: the refusal names the launcher that does what the command does', () => {
  const cases = { 'aos sign': 'FIRMAR', 'node "C:/x/analucia/0.9.0/bin/aos.mjs" sign --project web': 'FIRMAR', 'aos status --owner': 'ESTADO', 'aos halt --reason x': 'DETENER', 'aos resume': 'REANUDAR', 'aos ceo import hoja.xlsx': 'IMPORTAR', 'aos update': 'ACTUALIZAR', 'aos permissions apply': 'PERMISOS', 'aos init': 'INICIAR', 'aos repair-log': 'REPARAR' };
  for (const [command, name] of Object.entries(cases)) {
    assert.equal(launcherFor(command), name, command);
    assert.match(insteadOf(command), new RegExp(`name the launcher ${name} instead`));
  }
  for (const l of LAUNCHERS) assert.equal(launcherFor(`aos ${l.args.join(' ')}`), l.name, 'every launcher is found by its own command');
  for (const command of ['aos resume-order ORD-0001', 'git push origin main', 'aos review request doc.md']) {
    assert.equal(launcherFor(command), null, command);
    assert.match(insteadOf(command), /no launcher runs it/);
  }
});

test('item 4: one function reads the report, the ask and the review document; each reads the part that is for the owner', () => {
  assert.equal(laneProblem, ownerCommandProblem, 'the lock of `run finish` is this function');
  const report = (owner) => ['# r', '', '## Para el dueño', '', owner, '', '## Evidencia', '', '```', 'git log --oneline', '```', '', 'OUTCOME: done', ''].join('\n');
  assert.equal(ownerCommandProblem(report('Todo listo; decide en FIRMAR.')), null, 'commands in the evidence are normal');
  assert.equal(ownerCommandProblem(report('aos sign')), 'aos sign', 'a line that starts like a command');
  assert.equal(ownerCommandProblem(report('Corre `git push` y luego firma.')), 'git push');
  const doc = (decisions, owner = '') => ['# Plan', '', 'Se probó con `aos validate`.', '', ...(owner ? ['## Para el dueño', '', owner, ''] : []), '## Decisiones', '', decisions, ''].join('\n');
  assert.equal(reviewCommandProblem(doc('Ninguna')), null, 'a command in the body of the document is not for the owner');
  assert.equal(reviewCommandProblem(doc('1. ¿Publicamos? Si sí, corre `aos sign`.')), 'aos sign');
  assert.equal(reviewCommandProblem(doc('Ninguna', 'node "C:/x/aos.mjs" review request plan.md')), 'node "C:/x/aos.mjs" review request plan.md');
  assert.equal(askCommandProblem('¿Rotamos la clave? Decide en la hoja.'), null);
  assert.equal(askCommandProblem('Para aprobar corre:\n\n    aos sign\n'), 'aos sign');
});

test('item 4: `aos run finish`, `aos review request` and `aos ask open` refuse a command for the owner and name the launcher; nothing is recorded', () => {
  // the report
  const root = project({ run: true });
  write(root, REPORT, reportText('done', { owner: 'Para firmar corre `aos sign`.' }));
  const before = readLog(root).events.length;
  const r = finish(root, 'done');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E_OWNER_COMMAND/);
  assert.match(r.stderr, /name the launcher FIRMAR instead/);
  assert.equal(readLog(root).events.length, before);
  // a review document
  write(root, 'plan.md', '# Plan\n\n## Para el dueño\n\naos sign\n\n## Decisiones\n\nNinguna\n');
  const rv = aos(root, ['review', 'request', 'plan.md', '--order', 'ORD-0001']);
  assert.equal(rv.status, 1, rv.stdout);
  assert.match(rv.stderr, /E_OWNER_COMMAND/);
  assert.match(rv.stderr, /plan\.md/);
  assert.match(rv.stderr, /name the launcher FIRMAR instead/);
  assert.equal(readLog(root).events.length, before);
  write(root, 'plan.md', '# Plan\n\n## Para el dueño\n\nDecide en FIRMAR.\n\n## Decisiones\n\nNinguna\n');
  assert.equal(aos(root, ['review', 'request', 'plan.md', '--order', 'ORD-0001']).status, 0);
  // an ask
  const askText = (body) => ['---', 'id: ASK-0001', 'title: Question', 'kind: decide', 'created: 2026-10-21', 'recommendation: approve, the tests pass', '---', '', body, ''].join('\n');
  const lockAsk = (body) => {
    write(root, '.analucia/asks/ASK-0001.md', askText(body));
    write(root, '.analucia/director.lock', JSON.stringify({ files: { '.analucia/asks/ASK-0001.md': hashLF(readFileSync(join(root, '.analucia/asks/ASK-0001.md'))) } }));
  };
  lockAsk('To approve, run this:\n\naos sign\n');
  const n = readLog(root).events.length;
  assert.throws(() => askOpen(root, 'ASK-0001'), (x) => x.code === 'E_OWNER_COMMAND' && /name the launcher FIRMAR instead/.test(x.message) && /ASK-0001\.md/.test(x.message));
  assert.equal(readLog(root).events.length, n);
  lockAsk('Do we ship this week? Decide in the owner sheet.');
  assert.equal(askOpen(root, 'ASK-0001').kind, 'decide');
});

// ---------- item 5: one channel per decision; ESTADO shows only the next step ----------

const STEP_KEYS = ['owner.click_waiting', 'ostatus.waits_you', 'ostatus.run_waits', 'ostatus.next', 'ostatus.next_none'];
const stepsOf = (root) => ownerStatusLines(root).map((l) => l.key).filter((k) => STEP_KEYS.includes(k));

test('item 5: ESTADO shows one next step, never two: the click, the signature, the step a run waits for, or what an agent does', () => {
  const queued = project();
  assert.deepEqual(stepsOf(queued), ['ostatus.next'], 'nothing is his: what the agent does next');
  propose(queued, 'ORD-0001');
  assert.deepEqual(stepsOf(queued), ['owner.click_waiting'], 'his click is the one step');
  assert.equal(ownerStatusLines(queued)[0].key, 'owner.click_waiting', 'and it is said first');

  const delivered = project({ run: true });
  secondOrder(delivered);
  write(delivered, REPORT, reportText('done'));
  assert.equal(finish(delivered, 'done').status, 0);
  assert.deepEqual(stepsOf(delivered), ['ostatus.waits_you'], 'the signature, and not also the next run of an agent');
  const you = ownerStatusLines(delivered).find((l) => l.key === 'ostatus.waits_you');
  assert.equal(you.vars.button, 'FIRMAR');
  assert.ok(!('more' in you.vars), 'one step, not a count of the others');

  const waiting = project({ run: true });
  assert.equal(aos(waiting, ['run', 'wait', 'ORD-0001', '--for', 'activa el pago en el banco']).status, 0);
  assert.deepEqual(stepsOf(waiting), ['ostatus.run_waits']);

  const nothing = project({ run: true });
  assert.deepEqual(stepsOf(nothing), [], 'a run is open and nothing is his: no step line');
  assert.ok(ownerStatusLines(nothing).some((l) => l.key === 'ostatus.waits_none'));
});

// A project with a draft named by topic that is ready to be placed.
function draftProject(topic, risk = 'low') {
  const root = mkdtempSync(join(tmpdir(), 'aos-owner-steps-'));
  const a = join(root, '.analucia');
  for (const d of ['drafts', 'evidence', 'orders', 'verify']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), '{"wip_limit":1,"locale":"es"}\n');
  writeFileSync(logPath(root), '');
  const order = ['---', 'id: {id}', `title: Title of ${topic}`, 'kind: fix', 'created: 2026-11-22', 'budget_max_minutes: 30', 'budget_max_attempts: 3', `risk: ${risk}`, 'cost_effect: none', 'decision: the owner asked for it', '---', '', 'Evidence goes to .analucia/evidence/{id}/report.md on branch ord-{id}.', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n');
  writeFileSync(join(a, 'drafts', `draft-${topic}.md`), order);
  writeFileSync(join(a, 'drafts', `draft-${topic}.json`), `${JSON.stringify({ order: '{id}', checks: [{ name: 'the check', run: 'exit 0', expect_exit: 0 }] }, null, 2)}\n`);
  writeFileSync(join(a, 'drafts', `draft-${topic}.request.md`), '- a point of the request => the draft\n');
  autoDecide(root);
  return root;
}

test('item 5: the card of run 1 is proposed with the draft, so after PLACE nothing is typed in a session: the click is what waits', () => {
  const root = draftProject('banner');
  assert.equal(draftProposal(root, 'no-such-topic'), null);
  assert.equal(aos(root, ['dispatch', '--brief', '--draft', 'no-such-topic']).status, 1);
  const p = draftProposal(root, 'banner');
  assert.equal(p.order, 'ORD-0001');
  assert.equal(p.name, 'ORD-0001 run 1');
  const card = aos(root, ['dispatch', '--brief', '--draft', 'banner']);
  assert.equal(card.status, 0, card.stderr);
  assert.match(card.stdout, /^name: ORD-0001 run 1$/m);
  assert.match(card.stdout, /run start ORD-0001/);
  assert.match(card.stdout, /is still a draft when this card is proposed/);
  const logged = readLog(root).events.filter((e) => e.payload?.operation === 'run.proposed');
  assert.equal(logged.length, 1);
  assert.equal(logged[0].payload.draft, 'draft-banner');
  // one card per run: asked again, it is not given twice
  assert.match(aos(root, ['dispatch', '--brief', '--draft', 'banner']).stdout, /ya hay una tarjeta para ORD-0001 corrida 1/);
  assert.equal(readLog(root).events.filter((e) => e.payload?.operation === 'run.proposed').length, 1);
  // not placed yet: no order is queued, so nothing waits for a click, and a click now starts nothing
  assert.deepEqual(clickWaitingRuns(readLog(root).events), []);
  assert.notEqual(aos(root, ['run', 'start', 'ORD-0001']).status, 0, 'a click before PLACE starts nothing');
  // the owner places it (PLACE in FIRMAR): the click is what waits, said by the dispatcher line and by `aos next`
  assert.deepEqual(placeDrafts(root, { ids: ['draft-banner'] }).placed, ['ORD-0001']);
  const line = clickWaitingLine(readLog(root).events, es);
  assert.match(line, /^Tienes 1 corrida\(s\) esperando tu clic: ORD-0001, desde/);
  const next = { name: 'ORD-0001 run 1', model: 'm', effort: 'e', order: 'ORD-0001', run: 1, take: false };
  assert.equal(dispatchLines({ did: [], next }, es, root).at(-1), line, 'FIRMAR ends with the click that waits, not with AVANZA');
  declare(root, 'director', 'sd');
  assert.notEqual(nextStep(root, { explicit: true, session: 'sd' }).key, 'next.first_run_card', 'the director is not told to open a card that exists');
  assert.equal(aos(root, ['run', 'start', 'ORD-0001']).status, 0);
  assert.equal(clickWaitingLine(readLog(root).events, es), null);
});

test('item 5: with no card proposed, the first run after PLACE is still named as before (AVANZA in the director session)', () => {
  const root = project();
  const next = { name: 'ORD-0001 run 1', model: 'm', effort: 'e', order: 'ORD-0001', run: 1, take: false };
  assert.equal(dispatchLines({ did: [], next }, es, root).at(-1), firstRunLine(es, 'ORD-0001'));
  declare(root, 'director', 'sd');
  assert.equal(nextStep(root, { explicit: true, session: 'sd' }).key, 'next.first_run_card');
});

test('item 5: the director entrypoint hands over through FIRMAR or the card, and gives the owner no command', () => {
  const entry = readFileSync(join(PLUGIN, 'templates', 'director-entry.md'), 'utf8');
  const step6 = entry.split('\n').find((l) => l.startsWith('6. '));
  assert.match(step6, /through one channel, never with a command for the owner/);
  assert.match(step6, /\*\*FIRMAR\*\*/);
  assert.match(step6, /new-session card/);
  assert.match(step6, /--brief --draft <topic>/);
  assert.doesNotMatch(step6, /`aos sign`/, 'the owner is not shown a command to type');
});

// ---------- item 1: the inventory ----------

test('item 1: the inventory names every launcher, every typed word and both chat words, each once', () => {
  const ids = OWNER_STEPS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, 'no step twice');
  for (const name of LAUNCHER_NAMES) assert.ok(ids.some((id) => id === name || id.startsWith(`${name}.`)), `the launcher ${name}`);
  for (const kind of Object.keys(TYPED_WORDS)) assert.ok(ids.includes(`word.${kind}`), `the typed word ${kind}`);
  assert.ok(ids.includes('word.stop') && STOP_WORDS.length === 4);
  assert.ok(ids.includes('word.go') && GO_WORD === 'AVANZA');
  for (const s of OWNER_STEPS) {
    assert.ok(['launcher', 'word', 'card', 'chat', 'command'].includes(s.channel), s.id);
    assert.ok(s.what.length > 10, s.id);
  }
});

test('item 1: owner steps per order went down, for a low-risk and for a high-risk order, and no step was added', () => {
  assert.equal(stepsPerOrder('low', 'before'), 6);
  assert.equal(stepsPerOrder('low', 'after'), 4);
  assert.equal(stepsPerOrder('high', 'before'), 8);
  assert.equal(stepsPerOrder('high', 'after'), 6);
  for (const s of OWNER_STEPS) {
    for (const risk of ['low', 'high']) assert.ok((s.per_order[risk].after ?? 0) <= s.per_order[risk].before, `${s.id} (${risk}) is not asked more often than before`);
  }
  // A command to paste is no longer a step the plugin asks for.
  const paste = OWNER_STEPS.filter((s) => s.channel === 'command');
  assert.equal(paste.length, 1);
  assert.equal(paste[0].per_order.low.after, null);
  assert.equal(paste[0].per_order.high.after, null);
  assert.ok(existsSync(join(PLUGIN, 'lib', 'owner-steps.mjs')));
});
