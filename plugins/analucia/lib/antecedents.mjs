// aos antecedents (ORD-0085): for a request, the earlier records of this project (orders, amendments, evidence) with
// path, state, relation and reason, and one recommendation. It reads only: no file and no event is written.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseId, projectCode } from './ids.mjs';
import { readLog } from './log.mjs';
import { replay } from './state.mjs';

export const MAX_WORD_ENTRIES = 8;
const REF_RE = /\b[A-Z]{2,5}-(?:(?:AMD|ASK)-)?\d{4}(?:\.[A-Z])?\b/g;
const STOP = new Set(['para', 'with', 'from', 'that', 'this', 'with', 'las', 'los', 'una', 'uno', 'del', 'por', 'the', 'and', 'for', 'una', 'que', 'con', 'aos', 'order', 'orden']);
const LIVE = new Set(['queued', 'active', 'blocked', 'delivered', 'verified', 'paused']);

const rel = (...p) => p.join('/');
const listDir = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const readText = (path) => { try { return readFileSync(path, 'utf8'); } catch { return null; } };
const front = (text, key) => {
  const m = text && new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(text.split(/^---\s*$/m)[1] ?? '');
  return m ? m[1].trim() : null;
};
const idsIn = (s) => (s ?? '').match(REF_RE) ?? [];

// Everything the project knows, read once: { code, state|null, orders: Map id -> record, amendments: [...] }.
function load(root) {
  const code = projectCode(root);
  let state = null;
  try { state = replay(readLog(root).events); } catch { /* no readable log: states stay unknown */ }
  const orders = new Map();
  const ordersDir = join(root, '.analucia', 'orders');
  for (const f of listDir(ordersDir).filter((n) => n.endsWith('.md'))) {
    const id = f.slice(0, -3);
    if (!parseId(id)) continue;
    const text = readText(join(ordersDir, f));
    orders.set(id, { id, path: rel('.analucia', 'orders', f), text, title: front(text, 'title') ?? '', continues: idsIn(front(text, 'continues')), readable: text !== null && front(text, 'id') === id });
  }
  for (const id of Object.keys(state?.orders ?? {})) {
    if (!orders.has(id) && parseId(id)) orders.set(id, { id, path: '.analucia/events.jsonl', text: '', title: '', continues: [], readable: true });
  }
  const amendments = [];
  const amdDir = join(root, '.analucia', 'amendments');
  for (const f of listDir(amdDir).filter((n) => n.endsWith('.md'))) {
    const text = readText(join(amdDir, f));
    amendments.push({ id: f.slice(0, -3), path: rel('.analucia', 'amendments', f), amends: idsIn(front(text, 'amends')), title: front(text, 'title') ?? '', readable: text !== null });
  }
  return { code, state, orders, amendments };
}

const stateOf = (ctx, id) => ctx.state?.orders?.[id]?.state ?? null;
const sameNumber = (a, b) => a.kind === b.kind && a.number === b.number;
// A reference of another project: it carries a code that is not this project's. The old forms (ORD-) are this one's.
const isForeign = (ctx, p) => p.code !== null && p.code !== ctx.code;

export function antecedents(root, request) {
  const ctx = load(root);
  const entries = [];
  const seen = new Set();
  const add = (path, state, relation, reason, key = `${path}|${relation}`) => {
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ path, state: state ?? 'unknown', relation, reason });
  };
  const addOrder = (o, relation, reason) => add(o.path, stateOf(ctx, o.id), relation, reason, `${o.id}|${relation}`);
  const evidenceOf = (o) => {
    const dir = join(root, '.analucia', 'evidence', o.id);
    for (const f of listDir(dir).sort()) add(rel('.analucia', 'evidence', o.id, f), stateOf(ctx, o.id), 'evidence', `evidence file of ${o.id}`);
  };
  const related = (o) => {
    for (const a of ctx.amendments.filter((x) => x.amends.includes(o.id))) add(a.path, ctx.state ? 'recorded' : 'unknown', 'amends', `${a.id} amends ${o.id}`);
    for (const c of o.continues) {
      const t = ctx.orders.get(c);
      if (t) addOrder(t, 'continues', `${o.id} continues ${c}`);
    }
    for (const x of ctx.orders.values()) if (x.continues.includes(o.id)) addOrder(x, 'continued_by', `${x.id} continues ${o.id}`);
    const succ = ctx.state?.orders?.[o.id]?.superseded_by;
    if (succ) {
      const t = ctx.orders.get(succ);
      if (t) addOrder(t, 'superseded_by', `${o.id} was superseded by ${succ}`);
    }
    evidenceOf(o);
  };

  const refs = [...new Set(idsIn(String(request ?? '')))];
  let primary = null; // what decides the recommendation: the first reference
  let problem = null;
  let foreignAny = false;
  for (const ref of refs) {
    const p = parseId(ref);
    if (!p) continue;
    let outcome;
    if (isForeign(ctx, p)) {
      foreignAny = true;
      outcome = { reason: 'foreign_reference' };
    } else if (p.kind === 'amendment') {
      const a = ctx.amendments.find((x) => { const q = parseId(x.id); return q && sameNumber(p, q) && (q.code === null || q.code === ctx.code); });
      if (!a) outcome = { reason: 'reference_not_found' };
      else {
        add(a.path, ctx.state ? 'recorded' : 'unknown', 'exact', `request names ${ref}`);
        for (const id of a.amends) { const o = ctx.orders.get(id); if (o) addOrder(o, 'amends', `${a.id} amends ${id}`); }
        const first = a.amends.map((id) => ctx.orders.get(id)).find(Boolean);
        outcome = first ? { order: first } : { reason: 'reference_not_found' };
      }
    } else if (p.kind === 'order') {
      const same = [...ctx.orders.values()].filter((o) => { const q = parseId(o.id); return q && sameNumber(p, q) && (q.code === null || q.code === ctx.code) && !isForeign(ctx, q); });
      const exact = same.filter((o) => (p.phase ? o.id === ref || parseId(o.id).phase === p.phase : parseId(o.id).phase === null));
      const phases = p.phase ? [] : same.filter((o) => parseId(o.id).phase !== null);
      if (exact.length === 1) {
        const o = exact[0];
        addOrder(o, 'exact', `request names ${ref}`);
        for (const ph of phases) addOrder(ph, 'phase', `phase of ${o.id}`);
        related(o);
        outcome = { order: o };
      } else if (exact.length > 1 || (!exact.length && phases.length)) {
        const all = exact.length ? exact : phases;
        for (const o of all) { addOrder(o, exact.length ? 'exact' : 'phase', `answers ${ref}`); related(o); }
        outcome = { reason: 'ambiguous_reference' };
      } else outcome = { reason: 'reference_not_found' };
    } else outcome = { reason: 'reference_not_found' };
    primary ??= outcome;
  }

  // Words: titles that share at least two words (one when the request has only one) with the request.
  if (!foreignAny) {
    const text = String(request ?? '').replace(REF_RE, ' ').toLowerCase();
    const words = [...new Set(text.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !STOP.has(w)))];
    if (words.length) {
      const need = Math.min(2, words.length);
      const scored = [...ctx.orders.values()].map((o) => {
        const hay = o.title.toLowerCase();
        return { o, hits: words.filter((w) => hay.includes(w)) };
      }).filter((s) => s.hits.length >= need && !seen.has(`${s.o.id}|exact`) && !seen.has(`${s.o.id}|phase`))
        .sort((a, b) => b.hits.length - a.hits.length || (a.o.id < b.o.id ? -1 : 1)).slice(0, MAX_WORD_ENTRIES);
      for (const s of scored) addOrder(s.o, 'words', `shares words: ${s.hits.join(', ')}`);
    }
  }

  return { request: String(request ?? ''), recommendation: recommend(ctx, primary), entries };
}

function recommend(ctx, primary) {
  if (!primary) return { action: 'review', reason: 'no_match' };
  if (primary.reason) return { action: 'review', reason: primary.reason };
  const o = primary.order;
  if (!o.readable) return { action: 'review', reason: 'unreadable_record' };
  const s = stateOf(ctx, o.id);
  if (!s) return { action: 'review', reason: 'missing_state' };
  if (s === 'closed') return { action: 'linked_order', reason: `${o.id} is closed: a new order with continues: ${o.id}` };
  if (s === 'superseded') {
    const succ = ctx.state.orders[o.id].superseded_by;
    return { action: 'use_successor', reason: succ ? `${o.id} was superseded by ${succ}` : `${o.id} was superseded` };
  }
  if (LIVE.has(s)) return { action: 'amendment', reason: `${o.id} is ${s}` };
  return { action: 'review', reason: 'state_not_covered' };
}

export function formatAntecedents(result) {
  const lines = [`antecedents of ${JSON.stringify(result.request)} (${result.entries.length})`];
  for (const e of result.entries) lines.push(`  ${e.path}  [${e.state}]  ${e.relation}: ${e.reason}`);
  lines.push(`recommendation: ${result.recommendation.action} — ${result.recommendation.reason}`);
  return lines.join('\n');
}
