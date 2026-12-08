// ORD-0043 part 13 (OBS-169): the lines a report must carry come from the verify file. A verify file may carry
// `report_lines`, a list of { name, pattern } (a regular expression of one line). `aos verify` checks each one
// against the report of the order as a check of class form; `aos report template <ID>` prints the skeleton of the
// report with one line per entry; `aos report check <ID>` tries only those lines and the fixed sections on the report
// as it is, and changes no state; `aos run finish --outcome done` refuses while a line is missing (E_REPORT_LINES).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownerCommandProblem } from './executor-lane.mjs';
import { topicDraftId } from './ids.mjs';
import { readLog } from './log.mjs';
import { touchesOf } from './measures.mjs';
import { lastSuiteCall } from './not-worse.mjs';

export const reportRel = (id) => `.analucia/evidence/${id}/report.md`;
const TEMPLATE = fileURLToPath(new URL('../templates/report.md', import.meta.url));

// The fixed sections of every report (templates/report.md): the section of evidence, the line that says whether the
// work is complete, and the outcome on the last line.
export const FIXED_SECTIONS = [
  { name: 'the section "## Evidencia"', test: (lines) => lines.some((l) => /^## Evidencia\s*$/.test(l)) },
  { name: 'the line "Work: complete" or "Work: not complete"', test: (lines) => lines.some((l) => /^Work: (complete|not complete)$/.test(l)) },
  { name: 'the last line "OUTCOME: <outcome>"', test: (lines) => /^OUTCOME: \S+/.test(lines.filter((l) => l.trim()).at(-1) ?? '') },
];

// The `report_lines` of the verify file of an order (placed, or the draft's), or [] when it has none or no file.
export function reportLinesOf(root, id) {
  for (const rel of [`.analucia/verify/${id}.json`, `.analucia/drafts/${id}.json`]) {
    const p = join(root, rel);
    if (!existsSync(p)) continue;
    try {
      const as = topicDraftId(root, id);
      const raw = readFileSync(p, 'utf8');
      const v = JSON.parse(as ? raw.split('{id}').join(as) : raw);
      return Array.isArray(v.report_lines) ? v.report_lines.filter((x) => x && typeof x.name === 'string' && typeof x.pattern === 'string') : [];
    } catch { return []; }
  }
  return [];
}

const linesOf = (text) => String(text).replace(/\r\n/g, '\n').split('\n');
const compiled = (pattern) => {
  try { return new RegExp(pattern); } catch { return null; }
};

// The entries of `entries` that no line of the report matches. A pattern that is not a regular expression matches nothing.
export function missingLines(text, entries) {
  const lines = linesOf(text);
  return entries.filter(({ pattern }) => {
    const re = compiled(pattern);
    return !re || !lines.some((l) => re.test(l));
  });
}
export const missingSections = (text) => FIXED_SECTIONS.filter((s) => !s.test(linesOf(text))).map((s) => s.name);

// ORD-0060 part 1 (OBS-227, OBS-230): what the owner is told is true. A report is refused when a claim it makes is
// contradicted by the log or by the recorded whole-suite call. Each problem: { claim, found, who }.
const TOUCHES_LINE = /^Touches of this order: (\d+) \(target 2\)\s*$/;
const SUITE_LINE = /^Suite total: (\d+) tests in one call, (\d+) passed, (\d+) failed\s*$/;
const OWNER = '(?:el due(?:ñ|n)o|due(?:ñ|n)o|owner)';
const VERB = '(?:aprob(?:ó|o)|acept(?:ó|o)|vio|approved|accepted|saw)';
const ACCEPTED = new RegExp(`(?<![\\p{L}])${OWNER}(?![\\p{L}])[^.\\n]{0,40}?(?<![\\p{L}])${VERB}(?![\\p{L}])`, 'iu');

export function reportClaimProblems(root, id, { text } = {}) {
  if (text === undefined) {
    try { text = readFileSync(join(root, reportRel(id)), 'utf8'); } catch { return []; }
  }
  const lines = linesOf(text);
  let events = null;
  try { events = readLog(root).events; } catch { events = null; }
  const problems = [];
  const touches = lines.map((l) => TOUCHES_LINE.exec(l)).find(Boolean);
  if (touches && events) {
    const t = touchesOf(events, id);
    const said = Number(touches[1]);
    if (!t || t.total !== said) {
      const kinds = t ? `ask ${t.ask}, sign ${t.sign}, run clicks ${t.run_clicks}, corrections ${t.corrections}, ${t.typed ? `typed ${t.typed}, ` : ''}other ${t.other}` : 'no decision is recorded';
      problems.push({ claim: `Touches of this order: ${said}`, found: `the log shows ${t ? t.total : 'no measure'} (${kinds})`, who: 'executor: write the figure the log gives' });
    }
  }
  const suite = lines.map((l) => SUITE_LINE.exec(l)).find(Boolean);
  if (suite) {
    const call = lastSuiteCall(root, id);
    const said = suite.slice(1, 4).map(Number);
    if (!call) problems.push({ claim: suite[0], found: 'no whole-suite call is recorded for this order', who: `executor: run "aos check suite ${id}" in one call, then write its figures` });
    else if (call.ran !== said[0] || call.passed !== said[1] || call.failed !== said[2]) {
      problems.push({ claim: suite[0], found: `the last whole-suite call recorded ${call.ran} tests, ${call.passed} passed, ${call.failed} failed`, who: 'executor: write the figures of the recorded call' });
    }
  }
  if (events && !events.some((e) => e.type === 'review.decision' && e.actor === 'owner' && (e.subject === id || e.payload?.order === id))) {
    const hit = lines.find((l) => ACCEPTED.test(l));
    if (hit) problems.push({ claim: hit.trim(), found: `the log has no review.decision of the owner for ${id}`, who: 'executor: say what the report asks the owner to accept, not that he did' });
  }
  return problems;
}

// aos report check <ID> (and `aos run finish --outcome done`, which names its own evidence file): what the report as
// it is lacks. { path, exists, entries, lines: [missing { name, pattern }], sections: [missing fixed sections], claims }.
export function reportCheck(root, id, { path = reportRel(id) } = {}) {
  const entries = reportLinesOf(root, id);
  const p = join(root, path);
  let text = null;
  try { text = existsSync(p) ? readFileSync(p, 'utf8') : null; } catch { text = null; }
  if (text === null) return { path, exists: false, entries, lines: entries, sections: FIXED_SECTIONS.map((s) => s.name) };
  return { path, exists: true, entries, lines: missingLines(text, entries), sections: missingSections(text), owner_command: ownerCommandProblem(text), claims: reportClaimProblems(root, id, { text }) };
}

// One missing line, as it is printed: its name and the form it must have.
export const missingLine = ({ name, pattern }) => `${name} (a line that matches ${pattern})`;

// aos report template <ID>: the skeleton of the report, with the fixed sections and one line to fill per entry.
export function reportTemplate(root, id) {
  const entries = reportLinesOf(root, id);
  const text = readFileSync(TEMPLATE, 'utf8').replace(/\r\n/g, '\n').split('ORD-NNNN').join(topicDraftId(root, id) ?? id);
  if (!entries.length) return text;
  const block = [
    '## Lines this report must carry',
    '',
    `<From the verify file of ${id} (report_lines). Write each line in its exact form, anywhere in the report; check with: aos report check ${id}>`,
    '',
    ...entries.map((e) => `<${e.name}: a line that matches ${e.pattern}>`),
    '',
    '',
  ].join('\n');
  const at = text.indexOf('## Evidencia');
  return at < 0 ? `${text}\n${block}` : text.slice(0, at) + block + text.slice(at);
}
