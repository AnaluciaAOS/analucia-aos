// OBS-172: the agents kept following their own plan while the owner asked to stop; a prompt that is only a stop word (any case, with punctuation) is the owner's STOP, a longer prompt is not.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownerWord } from '../../lib/owner-words.mjs';

test('OBS-172: STOP, ALTO, DETENER and PARA alone are the owner\'s word; the same word inside a sentence is not', () => {
  for (const p of ['STOP', 'stop', 'Alto', '¡Alto!', 'para.', '  DETENER  ']) assert.equal(ownerWord(p)?.kind, 'stop', p);
  for (const p of ['para qué sirve esto', 'please stop the run after part 2', 'alto riesgo', '']) assert.equal(ownerWord(p), null, p);
  assert.equal(ownerWord('AVANZA')?.kind, 'go');
});
