// OBS-146: the Loop adopted a project that already had its own order system (383 files in doc/ordenes) without saying so and created a second numbering; adoption lists the earlier records and their numbering.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectEarlierRecords } from '../../lib/earlier-records.mjs';

test('OBS-146: a folder of numbered earlier orders is detected with its numbering; source code folders are not', () => {
  const files = [162, 163, 164, 165, 166].map((n) => `doc/ordenes/ORDEN_${n}.md`).concat(['src/ordenes/ORDEN_001.js', 'src/app.js', 'README.md']);
  const found = detectEarlierRecords(files);
  assert.equal(found.length, 1);
  assert.equal(found[0].folder, 'doc/ordenes');
  assert.equal(found[0].files, 5);
  assert.deepEqual(found[0].numbering, [{ prefix: 'ORDEN', count: 5, first: '162', last: '166' }]);
  assert.deepEqual(detectEarlierRecords(['src/a.js', 'src/b.js', 'README.md']), []);
});
