// OBS-175: the run budget counted the hours the computer slept (a 6-hour jump of the clock); active minutes leave out any gap longer than 15 minutes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeMinutesOf } from '../../lib/measures.mjs';

const at = (iso, type, subject = 'ORD-0001') => ({ ts: iso, type, subject });

test('OBS-175: a gap of six hours inside a run is not counted as work', () => {
  const events = [
    at('2026-11-16T23:45:00.000Z', 'run.started'),
    at('2026-11-16T23:55:00.000Z', 'operation.logged'),
    at('2026-11-17T06:05:00.000Z', 'operation.logged'), // the computer slept
    at('2026-11-17T06:15:00.000Z', 'run.finished'),
  ];
  assert.equal(activeMinutesOf(events, 'ORD-0001'), 20, '10 minutes before the sleep and 10 after, nothing in between');
});
