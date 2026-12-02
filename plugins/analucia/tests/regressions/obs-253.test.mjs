// OBS-253: FIRMAR rejected the typed word `merge` in lower case, so main was not advanced; every word is read in any case, in both languages.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TYPED_WORDS, typedWord } from '../../lib/owner-words.mjs';

test('OBS-253: the owner types a word in any case and it counts; an empty answer is no word', () => {
  for (const [kind, [english, spanish]] of Object.entries(TYPED_WORDS)) {
    for (const w of [english, english.toLowerCase(), ` ${english.toLowerCase()} `, spanish, spanish.toLowerCase()]) assert.equal(typedWord(w, kind), true, `${kind}: "${w}"`);
  }
  assert.equal(typedWord('merge', 'merge'), true);
  assert.equal(typedWord('', 'merge'), false);
  assert.equal(typedWord('\n', 'merge'), false);
  assert.equal(typedWord('merge', 'close'), false, 'a word is only for its own question');
});
