// ORD-0083 part 2 (OBS-369): an amendment that only changes the shape of the report keeps a delivered order `delivered`.
// The order file never changes (director file); the amendment says what lines it changes, as
//   ## Formal change
//   - "<line of the order as it is>" -> "<the same line as it will be>"
// and the tool compares the order before and after. Formal only if scope, acceptance criteria, verify checks (the
// "If this fails" table), the front matter and the evidence paths are byte-equal and every changed line is a report
// line of `## Steps`. Anything else, or any doubt: `formal: false`, and the order goes back to `queued` as before.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const LF = (s) => String(s).replace(/\r\n/g, '\n');
const PAIR_RE = /^\s*[-*]\s+"(.+)"\s*->\s*"(.+)"\s*$/;
const REPORT_RE = /report|informe|## |OUTCOME/i;

// The section each line of the order belongs to ('(front)' for the front matter, '(title)' before the first `## `).
function sectionOf(lines) {
  let head = '(front)';
  let seenOpen = false;
  return lines.map((l, i) => {
    if (l.trim() === '---' && (i === 0 || (seenOpen && head === '(front)'))) {
      const r = '(front)';
      if (i === 0) seenOpen = true; else head = '(title)';
      return r;
    }
    if (/^## /.test(l)) head = l.slice(3).trim().toLowerCase();
    return head;
  });
}
const spans = (s) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((x) => !x.startsWith('#'));
const paths = (s) => [...s.matchAll(/\.analucia\/[^\s`)"']+/g)].map((m) => m[0]);

// Returns { formal, lines, why }. `why` says what made it not formal (empty when it is).
export function formalCheck(root, orderId, body) {
  const no = (why) => ({ formal: false, lines: [], why });
  const rel = `.analucia/orders/${orderId}.md`;
  if (!existsSync(join(root, rel))) return no(`${rel} does not exist`);
  const text = LF(body);
  const m = /^## Formal change\s*$/m.exec(text);
  if (!m) return no('no "## Formal change" section');
  const after = text.slice(m.index + m[0].length);
  const end = /^## /m.exec(after);
  const block = (end ? after.slice(0, end.index) : after).split('\n');
  const outside = [...text.slice(0, m.index).split('\n'), ...(end ? after.slice(end.index).split('\n') : [])];
  if (outside.some((l) => /^\s*[-*]\s+\S/.test(l))) return no('the amendment asks for something besides the formal lines');
  const pairs = block.filter((l) => /^\s*[-*]\s+\S/.test(l)).map((l) => PAIR_RE.exec(l));
  if (!pairs.length || pairs.some((p) => !p)) return no('a formal line is not "- \\"old\\" -> \\"new\\""');
  const order = LF(readFileSync(join(root, rel), 'utf8')).split('\n');
  const sec = sectionOf(order);
  const changed = [];
  const next = [...order];
  for (const [, oldLine, newLine] of pairs) {
    const hits = order.map((l, i) => (l.trim() === oldLine.trim() ? i : -1)).filter((i) => i >= 0);
    if (hits.length !== 1) return no(`the line "${oldLine}" is found ${hits.length} times in the order, not once`);
    const i = hits[0];
    if (sec[i] !== 'steps' || !REPORT_RE.test(order[i])) return no(`the line "${oldLine}" is not a report line of Steps`);
    if (/\[[ xX]\]/.test(oldLine + newLine)) return no('a criterion checkbox is involved');
    if (spans(oldLine).join('\u0000') !== spans(newLine).join('\u0000')) return no(`a command or path in backticks changes in "${oldLine}"`);
    if (paths(oldLine).join('\u0000') !== paths(newLine).join('\u0000')) return no(`an evidence path changes in "${oldLine}"`);
    if (changed.some((c) => c.index === i)) return no(`the line "${oldLine}" is changed twice`);
    next[i] = order[i].replace(oldLine.trim(), newLine.trim());
    changed.push({ index: i, line: i + 1, old: oldLine, new: newLine });
  }
  // Byte comparison of what must not move: everything outside `## Steps` (front matter, scope, criteria, checks table).
  const sa = sectionOf(next);
  const keep = (lines, s) => lines.filter((_, i) => s[i] !== 'steps').join('\n');
  if (keep(order, sec) !== keep(next, sa)) return no('a protected part of the order (front matter, scope, criteria or checks) would change');
  return { formal: true, lines: changed.map((c) => ({ line: c.line, old: c.old, new: c.new })), why: '' };
}
