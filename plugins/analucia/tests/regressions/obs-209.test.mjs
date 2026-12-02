// OBS-209: a draft asked the owner to paste a key, against the rule that the owner pastes no secret; the draft check refuses the request in five languages.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { secretAskProblems } from '../../lib/draft-request.mjs';

test('OBS-209: a step that asks the owner to paste or send a secret is refused; a step that names the provider page is not', () => {
  for (const text of ['Paste the API key into the file.', 'Pega la clave de la API en el archivo.', 'Cole a chave no arquivo.', '粘贴密钥到文件。']) {
    const p = secretAskProblems(text, 'draft-x');
    assert.equal(p.length, 1, text);
    assert.match(p[0], /^E_SECRET_PASTED draft-x:1:/);
  }
  assert.deepEqual(secretAskProblems('Sign in on the provider page with your own account.', 'draft-x'), []);
});
