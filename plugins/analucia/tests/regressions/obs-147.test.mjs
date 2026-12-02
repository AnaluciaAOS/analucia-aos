// OBS-147: "ORD-0004" meant two different things in two projects; with a project code the records are numbered <CODE>-NNNN and an ID tells its project.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatId, parseId } from '../../lib/ids.mjs';

test('OBS-147: an ID carries its project code, and the plain ID stays valid for the old records', () => {
  assert.equal(formatId('order', 4, { code: 'DEMO' }), 'DEMO-0004');
  assert.equal(formatId('amendment', 3, { code: 'DEMO' }), 'DEMO-AMD-0003');
  assert.equal(formatId('order', 4), 'ORD-0004');
  assert.equal(parseId('DEMO-0004')?.code, 'DEMO');
  assert.equal(parseId('DEMO-AMD-0003')?.kind, 'amendment');
  assert.equal(parseId('ORD-0004')?.kind, 'order');
  assert.equal(parseId('not an id'), null);
});
