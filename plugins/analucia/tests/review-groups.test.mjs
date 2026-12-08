// ORD-0069 part 3 (OBS-271): a document for the owner keeps defects, limits by design and what was not checked apart.
// The template has the three sections; FIRMAR shows them, in order, before the question; a document without them is
// shown and requested as before, with a warning.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { catalog } from '../lib/onboarding.mjs';
import { REVIEW_GROUPS, reviewDocuments, reviewGroups } from '../lib/review.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const PLUGIN = fileURLToPath(new URL('..', import.meta.url));
const env = { ...process.env };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8', input: '', env });

function project() {
  const root = mkdtempSync(join(tmpdir(), 'aos-groups-'));
  mkdirSync(join(root, '.analucia'), { recursive: true });
  writeFileSync(join(root, '.analucia', 'project.json'), '{"wip_limit":1,"locale":"es"}\n');
  writeFileSync(logPath(root), '');
  appendEvent(root, { type: 'record.created', actor: 'director', subject: 'ORD-0001' });
  return root;
}
const doc = (root, rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); return rel; };
const request = (root, rel) => aos(root, ['review', 'request', rel, '--order', 'ORD-0001']);
const BODY = '# Precios\n\nEl precio nuevo es 22.\n\n';
const END = '## Decisiones\n\nNinguna\n';
const GROUPS = '## Defectos\n\n- El total sale mal\n  con descuento.\n- Falta la fecha.\n\n## Límites por diseño\n\nNinguno\n\n## No verificado\n\n- El envío por correo.\n\n';
async function firmar(root) {
  const lines = [];
  await reviewDocuments(root, { t: catalog('es'), order: 'ORD-0001', announce: false, ask: async (q) => { lines.push(`? ${q}`); return ''; }, out: (s) => lines.push(s) });
  return lines;
}

test('the template has the three sections, before the status one, each with its line of guidance', () => {
  const template = readFileSync(join(PLUGIN, 'templates', 'owner-review-doc.md'), 'utf8').replace(/\r\n/g, '\n');
  const at = [...REVIEW_GROUPS.map((g) => g.heading), '## Estado'].map((h) => template.indexOf(`\n${h}\n`));
  assert.ok(at.every((i) => i > 0), 'all there');
  assert.deepEqual(at, [...at].sort((a, b) => a - b), 'in this order');
  for (const g of reviewGroups(template)) {
    assert.equal(g.items.length, 1, g.heading);
    assert.match(g.items[0], /Ninguno/);
  }
});

test('FIRMAR shows the three groups, in order and one line per item, before the question', async () => {
  const root = project();
  assert.equal(request(root, doc(root, 'docs/a.md', `${BODY}${GROUPS}${END}`)).stdout.includes('warning'), false);
  const lines = await firmar(root);
  const from = lines.indexOf('  Defectos:');
  assert.deepEqual(lines.slice(from, from + 7), [
    '  Defectos:',
    '    - El total sale mal con descuento.',
    '    - Falta la fecha.',
    '  Límites por diseño:',
    '    - Ninguno',
    '  No verificado:',
    '    - El envío por correo.',
  ]);
  assert.ok(lines.findIndex((l) => l.startsWith('? ')) >= from + 7, 'the question comes after');
});

test('a document without the groups is shown and requested as before, with a warning', async () => {
  const root = project();
  const r = request(root, doc(root, 'docs/old.md', `${BODY}${END}`));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /warning: docs\/old\.md has no section "## Defectos", "## Límites por diseño", "## No verificado"/);
  assert.equal(readLog(root).events.filter((e) => e.type === 'review.requested').length, 1);
  const lines = await firmar(root);
  assert.equal(lines.some((l) => /Defectos|Límites|No verificado/.test(l)), false);
  assert.ok(lines.some((l) => l.startsWith('? ')));
});

test('a blank section is said to be empty, and a picture is not warned about', async () => {
  const root = project();
  request(root, doc(root, 'docs/blank.md', `${BODY}## Defectos\n\n${END}`));
  const lines = await firmar(root);
  assert.equal(lines[lines.indexOf('  Defectos:') + 1], '    - (la sección está vacía)');
  const picture = request(root, doc(root, 'docs/mock.png', 'not really a picture'));
  assert.equal(picture.status, 0);
  assert.equal(picture.stdout.includes('warning'), false);
});
