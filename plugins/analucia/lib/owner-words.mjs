// ORD-0043 part 15 (OBS-172) and AMD-0019 section 2: the STOP of the owner wins. A prompt that is only STOP, ALTO,
// DETENER or PARA (any case, with or without punctuation or spaces around it: "para.", "¡Alto!") halts the project,
// through the same function as `aos halt`. A prompt that starts with one of those words and says more ("para qué
// sirve…") is an ordinary prompt: no halt, no record, no context. AVANZA follows the same rule: only the word alone is
// recorded and the session is told to run `aos next`. The record is operation.logged with the word, the session and the
// time of the event; never the rest of the prompt.
import { renderCommands } from './cli.mjs';
import { isHalted, openRuns, writeHalt } from './guards.mjs';
import { appendEvent, readLog } from './log.mjs';
import { sessionName } from './session-names.mjs';

export const STOP_WORDS = ['STOP', 'ALTO', 'DETENER', 'PARA'];
export const GO_WORD = 'AVANZA';

// null, or { word, exact: true, kind }: the whole prompt is one of the owner's words; punctuation, symbols and spaces
// around it do not count. A longer prompt gives null.
export function ownerWord(prompt) {
  if (typeof prompt !== 'string') return null;
  const word = prompt.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toUpperCase();
  const kind = STOP_WORDS.includes(word) ? 'stop' : word === GO_WORD ? 'go' : null;
  return kind ? { word, exact: true, kind } : null;
}

// ORD-0051 part 5 item 7 (OBS-253): the words the owner types at FIRMAR (CLOSE, MERGE, PLACE, CONFIRM, GIVEBACK and
// their Spanish forms) are read by this one function: case and outer spaces are ignored. It is still a typed word, never
// an Enter: an empty answer is no word.
export const TYPED_WORDS = { close: ['CLOSE', 'CERRAR'], merge: ['MERGE', 'UNIR'], place: ['PLACE', 'COLOCAR'], confirm: ['CONFIRM', 'CONFIRMAR'], giveback: ['GIVEBACK', 'DEVOLVER'] };
export const typedWord = (answer, kind) => {
  const a = String(answer ?? '').trim().toUpperCase();
  return a !== '' && (TYPED_WORDS[kind] ?? []).includes(a);
};

// ORD-0069 part 1 (OBS-227): a message the owner types in the session that holds the open run of an order is one touch
// of that order. The record names the session and the order, never the text.
export const TYPED_OP = 'owner.typed';

// One tagged block at the start: "<name …>…</name>". The application sends its notifications and events this way.
const TAGGED = /^<([A-Za-z][\w:.-]*)(?:\s[^>]*)?>[\s\S]*?<\/\1(?:\s[^>]*)?>/;

// False for what the application sends by itself: a system notification, or a prompt that is only tagged blocks. A
// paste of the owner (<pasted_content>) is his own message.
export function typedByOwner(prompt) {
  let rest = typeof prompt === 'string' ? prompt.trim() : '';
  if (rest.startsWith('[SYSTEM NOTIFICATION')) return false;
  while (rest) {
    const block = TAGGED.exec(rest);
    if (!block || block[1] === 'pasted_content') return true;
    rest = rest.slice(block[0].length).trim();
  }
  return false;
}

// Records the touch. The first prompt of a run (the card, already a run click) arrives before the session starts or takes
// the run, so the session holds none yet; a word of the owner is already recorded as owner.word. Returns the order or null.
export function recordTyped(root, input) {
  const session = typeof input.session_id === 'string' && input.session_id ? input.session_id : null;
  if (!session || ownerWord(input.prompt) || !typedByOwner(input.prompt)) return null;
  const held = openRuns(readLog(root).events).find((r) => r.session === session && !r.released);
  if (!held) return null;
  appendEvent(root, { type: 'operation.logged', actor: 'owner', subject: held.id, payload: { operation: TYPED_OP, session } });
  return held.id;
}

// Acts on the word and returns the one line of context for the session. Never throws: a log that cannot be written
// does not stop the stop.
export function handleOwnerWord(root, input, found, t) {
  const session = typeof input.session_id === 'string' && input.session_id ? input.session_id : null;
  let halted = false;
  const wasHalted = isHalted(root);
  if (found.kind === 'stop') {
    try { halted = writeHalt(root, { reason: `the owner said ${found.word} in the session ${sessionName(root, session)}` }); } catch { halted = isHalted(root); }
  }
  try {
    appendEvent(root, { type: 'operation.logged', actor: 'owner', subject: null, payload: { operation: 'owner.word', word: found.word, session, halted } });
  } catch { /* the word is obeyed even when it cannot be recorded */ }
  const key = found.kind === 'stop' ? 'owner_word.halted' : (wasHalted || isHalted(root) ? 'owner_word.still_halted' : 'owner_word.go');
  return renderCommands(t(key, { word: found.word }));
}
