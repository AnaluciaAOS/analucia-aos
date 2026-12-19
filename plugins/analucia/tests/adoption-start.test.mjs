// ORD-0078: the acceptance proof of the adoption path. A folder with no .analucia/ (and a second one with earlier
// commits) goes through init with the answers; .analucia/ARRANQUE_DT.txt has the seven headings, its role line is the
// real `role declare` command of that folder, the diagnosis carries the audit for the second folder, and the lines the
// client reads (the INICIAR window, `aos next`) hold no command. It calls the same functions the product uses.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ARRANQUE_HEADINGS, ARRANQUE_REL, ROLE_PREFIX, arranqueWindow, writeArranque } from '../lib/arranque.mjs';
import { readLog } from '../lib/log.mjs';
import { nextLine } from '../lib/next.mjs';
import { catalog, onboardingStarted, runInit } from '../lib/onboarding.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', AOS_NO_CLIPBOARD: '1' };
delete env.CLAUDE_PROJECT_DIR;
const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
const ANSWERS = { purpose: 'A client project', github_owner: 'example', owner_locale: 'es' };

const newFolder = () => mkdtempSync(join(tmpdir(), 'aos-start-new-'));
function folderWithCommits() {
  const root = mkdtempSync(join(tmpdir(), 'aos-start-old-'));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'README.md'), '# Client project\n');
  for (let i = 1; i <= 2; i++) {
    writeFileSync(join(root, 'src', `f${i}.js`), `export const n = ${i};\n`);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', `work ${i}`);
  }
  return root;
}
// What `aos init` does for the owner who types CONFIRM: the plan, then the TXT (the same functions as bin/aos.mjs).
async function startProject(root) {
  await runInit(root, { provided: ANSWERS, locale: 'es', isTTY: true, ask: async () => 'CONFIRM', onConfirmed: () => onboardingStarted(root) });
  return writeArranque(root).text;
}
const commandOf = (line) => /^(?:node|aos)\b|\baos\.mjs\b|\baos [a-z]/.test(line);
const clientLines = (root) => {
  const t = catalog('es');
  return [...arranqueWindow(t, true).split('\n'), ...arranqueWindow(t, false).split('\n'), nextLine(root, { explicit: true, locale: 'es' })];
};

for (const [name, make, underWay] of [['a folder with no .analucia/', newFolder, false], ['a folder with earlier commits', folderWithCommits, true]]) {
  test(`${name}: init leaves ARRANQUE_DT.txt with the seven headings, a role line that parses and no command for the client`, async () => {
    const root = make();
    assert.equal(existsSync(join(root, '.analucia')), false);
    const text = await startProject(root);
    assert.equal(readFileSync(join(root, ARRANQUE_REL), 'utf8'), text);

    // the seven headings, in order
    const headings = text.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3));
    assert.deepEqual(headings, ARRANQUE_HEADINGS);
    assert.match(text, /initiative/);
    assert.match(text, /at most 3 things/);
    assert.match(text, /never "how can I help"/);

    // the diagnosis: the audit for the project under way, "new project" otherwise
    const diagnosis = text.split('## Diagnosis')[1].split('## State')[0];
    if (underWay) { assert.match(diagnosis, /already under way/); assert.match(diagnosis, /Findings|findings/i); } else assert.match(diagnosis, /New project/);

    // the rules index and the state come from the project
    assert.match(text.split('## Rules')[1], /no order file, no work/i);
    assert.match(text.split('## State')[1], /Director status/);

    // the role line is the real command: run it in this folder
    const line = text.split('\n').find((l) => l.startsWith(ROLE_PREFIX));
    assert.ok(line, 'the role line exists');
    const m = /^node "([^"]+)" (role declare director --scope "[^"]+")$/.exec(line.slice(ROLE_PREFIX.length));
    assert.ok(m, `the role line has the shape of the command: ${line}`);
    assert.equal(m[1], AOS.split('\\').join('/'));
    const args = m[2].match(/"[^"]*"|\S+/g).map((a) => a.replace(/^"|"$/g, ''));
    const r = spawnSync(process.execPath, [m[1], ...args, '--root', root], { encoding: 'utf8', input: '', env });
    assert.equal(r.status, 0, r.stderr);
    const declared = readLog(root).events.filter((e) => e.type === 'role.declared' && e.payload.role === 'director').at(-1);
    assert.deepEqual(declared.payload.scope, ['.analucia/drafts/**']);

    // what the client reads: no command, "tú", and how to give the TXT to the DT
    const lines = clientLines(root);
    for (const l of lines) assert.equal(commandOf(l), false, `no command in: ${l}`);
    assert.match(arranqueWindow(catalog('es'), true), /^Listo\. Pega este texto como primer mensaje en la sesión del DT\./);
    assert.match(nextLine(root, { explicit: true, locale: 'es' }), /Pega el texto de \.analucia\/ARRANQUE_DT\.txt como primer mensaje en la sesión del DT/);
  });
}

test('aos next says the same line until the DT presents his first draft, then it changes', async () => {
  const root = newFolder();
  await startProject(root);
  const before = nextLine(root, { explicit: true, locale: 'es' });
  assert.match(before, /Pega el texto/);
  assert.equal(nextLine(root, { explicit: true, locale: 'es' }), before);
  const drafts = join(root, '.analucia', 'drafts');
  mkdirSync(drafts, { recursive: true });
  writeFileSync(join(drafts, 'draft-primer-tema.md'), '---\nid: {id}\n---\n');
  assert.doesNotMatch(nextLine(root, { explicit: true, locale: 'es' }), /Pega el texto/);
});

test('the TXT is rebuilt from the project: a second write of an unchanged project gives the same text', async () => {
  const root = folderWithCommits();
  const first = await startProject(root);
  assert.equal(writeArranque(root).text, first);
});
