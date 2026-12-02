// ORD-0053: the index of the regression cases. The folder holds between 1 and 40 case files, each named obs-NNN.test.mjs and
// starting with the line `// OBS-NNN: <the failure it reproduces>`. (index.js is the loader of the folder, not a case.)
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('./', import.meta.url));
const files = readdirSync(dir).filter((n) => n.endsWith('.test.mjs') && n !== 'index.test.mjs');

test('the folder has between 1 and 40 case files', () => {
  assert.ok(files.length >= 1, 'at least one case');
  assert.ok(files.length <= 40, `at most 40 cases, found ${files.length}`);
});

test('every case file is named obs-NNN.test.mjs and starts with its own `// OBS-NNN:` line', () => {
  for (const f of files) {
    const m = /^obs-(\d{3})\.test\.mjs$/.exec(f);
    assert.ok(m, `${f}: the name is obs-NNN.test.mjs`);
    const first = readFileSync(`${dir}${f}`, 'utf8').replace(/\r\n/g, '\n').split('\n')[0];
    assert.match(first, new RegExp(`^// OBS-${m[1]}: \\S`), `${f}: the first line is "// OBS-${m[1]}: <the failure it reproduces>"`);
  }
});

test('the folder holds nothing else but its loader', () => {
  const others = readdirSync(dir).filter((n) => !n.endsWith('.test.mjs'));
  assert.deepEqual(others, ['index.js']);
});
