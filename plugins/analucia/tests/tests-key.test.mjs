// ORD-0068 part 4 (OBS-269): the setup (init, adopt) proposes the project's "tests" key or says it is missing, writes
// nothing without CONFIRM, and a build draft whose checks run the tests is warned when the key is missing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { adopt } from '../lib/adopt.mjs';
import { listDrafts } from '../lib/drafts.mjs';
import { logPath } from '../lib/log.mjs';
import { proposeTests } from '../lib/not-worse.mjs';
import { runInit } from '../lib/onboarding.mjs';

const ES = fileURLToPath(new URL('./fixtures/onboarding/answers-es.json', import.meta.url));
const answers = () => JSON.parse(readFileSync(ES, 'utf8')).answers;
const put = (root, rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
function project(files = {}, config = '{"wip_limit":1,"locale":"en"}\n') {
  const root = mkdtempSync(join(tmpdir(), 'aos-testskey-'));
  spawnSync('git', ['-C', root, 'init', '-q', '-b', 'main']);
  put(root, '.analucia/project.json', config);
  writeFileSync(logPath(root), '');
  for (const [rel, text] of Object.entries(files)) put(root, rel, text);
  return root;
}
const config = (root) => JSON.parse(readFileSync(join(root, '.analucia', 'project.json'), 'utf8'));
const init = async (root, answer, extra = {}) => {
  const out = [];
  let error = null;
  try { await runInit(root, { provided: answers(), locale: 'es', isTTY: true, ask: async () => answer, out: (s) => out.push(s), ...extra }); } catch (x) { error = x; }
  return { text: out.join('\n'), error };
};
const adopted = (root) => { const out = []; adopt(root, { out: (s) => out.push(s), locale: 'en' }); return out.join('\n'); };

const CASES = [
  ['a test script of package.json', { 'package.json': '{"scripts":{"test":"jest"}}' }, { command: 'npm test', report: 'tap' }],
  ['a test script that runs node --test', { 'package.json': '{"scripts":{"test":"node --test tests/"}}' }, { command: 'node --test --test-reporter=tap tests/', report: 'tap' }],
  ['node --test files', { 'tests/a.test.mjs': "import { test } from 'node:test';\ntest('a', () => {});\n" }, { command: 'node --test --test-reporter=tap', report: 'tap' }],
];

for (const [name, files, want] of CASES) {
  test(`proposed for ${name}, by init and by adopt; written only after CONFIRM`, async () => {
    const root = project(files);
    assert.deepEqual(proposeTests(root), want);
    const before = readFileSync(join(root, '.analucia', 'project.json'), 'utf8');
    assert.ok(adopted(root).includes(`tests key proposed for .analucia/project.json: "tests": {"command": "${want.command}", "report": "tap"}`));
    const no = await init(root, 'no');
    assert.equal(no.error?.code, 'E_NOT_CONFIRMED');
    assert.ok(no.text.includes(`propuesta de clave tests: "tests": {"command": "${want.command}"`), no.text);
    assert.equal(readFileSync(join(root, '.analucia', 'project.json'), 'utf8'), before, 'nothing written without CONFIRM');
    assert.equal((await init(root, 'CONFIRM')).error, null);
    assert.deepEqual(config(root).tests, want);
  });
}

test('said missing when no runner is recognised, and no key is written', async () => {
  const root = project({ 'package.json': '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}', 'tests/a.test.js': "describe('x', () => {});\n" });
  assert.equal(proposeTests(root), null);
  assert.match(adopted(root), /the "tests" key is missing in \.analucia\/project\.json/);
  const r = await init(root, 'CONFIRM');
  assert.match(r.text, /falta la clave "tests"/);
  assert.equal('tests' in config(root), false);
});

test('a project with the key hears nothing', async () => {
  const root = project({ 'package.json': '{"scripts":{"test":"jest"}}' }, '{"wip_limit":1,"locale":"en","tests":{"command":"x","report":"tap"}}\n');
  assert.doesNotMatch(adopted(root), /"tests" key|tests key/);
  const r = await init(root, 'CONFIRM');
  assert.doesNotMatch(r.text, /clave tests|clave "tests"/);
  assert.deepEqual(config(root).tests, { command: 'x', report: 'tap' });
});

test('a build draft whose verify file runs the tests is warned when the key is missing, and only then', () => {
  const draft = (kind, run) => ({
    '.analucia/drafts/draft-x.md': ['---', 'id: {id}', 'title: T', `kind: ${kind}`, 'created: 2026-12-03', '---', ''].join('\n'),
    '.analucia/drafts/draft-x.json': JSON.stringify({ order: '{id}', checks: [{ name: 'c', run, expect_exit: 0 }] }),
  });
  const warned = (root) => listDrafts(root)[0].warnings.some((w) => /has no "tests" key: add "tests" with its two fields, "command" and "report"/.test(w));
  for (const run of ['node plugins/analucia/bin/aos.mjs check suite {id}', 'aos tests compare {id}']) assert.equal(warned(project(draft('build', run))), true, run);
  assert.equal(warned(project(draft('build', 'node --test tests/a.test.mjs'))), false, 'a plain test file is not the tests key');
  assert.equal(warned(project(draft('fix', 'aos check suite {id}'))), false, 'only a build');
  assert.equal(warned(project(draft('build', 'aos check suite {id}'), '{"wip_limit":1,"locale":"en","tests":{"command":"x","report":"tap"}}\n')), false, 'with the key');
});
