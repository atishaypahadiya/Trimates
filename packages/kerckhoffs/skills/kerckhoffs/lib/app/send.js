// What a live probe (checks/live.js) may send to a route that was followed:
// a request goes out only when the code shows that it changes nothing and
// costs nothing. Every request a probe makes names something that is not
// there, so an effect that waits for it to be found never comes.

import { costs } from '../../checks/rate-limits.js';
import { authAt, dataOp, filters, find, found, limiterCalls, operations, ownWrites } from './judge.js';
import { segments } from './paths.js';

export const MISSING_ID = 'kerckhoffs-probe-0';
// Ids nothing has, for a parameter that takes only numbers or UUIDs.
export const MISSING = [MISSING_ID, '2147483646', '00000000-0000-4000-8000-000000000000', 'kerckhoffsprobe0'];

// The paths to ask for, each with ids that are not there, or [] when a
// parameter's pattern takes none of them.
export function absent(path) {
  if (path.includes('\x01')) return [];
  const parts = segments(path);
  if (parts.some((p) => p.any || p.odd !== undefined || p.prefix)) return [];
  const takes = (p, id) => { try { return p.re === null || new RegExp(`^(?:${p.re})$`).test(id); } catch { return false; } };
  return [...new Set(MISSING.map((id) => (parts.every((p) => !p.param || takes(p, id)) ? `/${parts.map((p) => (p.param ? id : p.lit)).join('/')}` : null)).filter(Boolean))];
}

const ACCOUNT = /mail|user|login|account|name|identifier/i;
const NAMES = {
  id: (w) => w.src?.in === 'param',
  // Its path names an id that is not there as well.
  json: (w) => w.src?.in === 'param',
  account: (w) => w.src?.in === 'body' && ACCOUNT.test(w.src.path.at(-1) ?? ''),
};
const MAKES = /^(?:insert|create|add|put|save|set|upsert|merge|replace|push|xadd)/i;
const isRow = (v, named) => find(v, (w) => { const op = !!w.call && dataOp(w); return !!op && !op.write && filters(op).some((g) => find(g, named, () => false)); }, () => false);
const isNothing = (v) => v.k === 'c' && (v.v === null || v.v === undefined);
const holdsRow = (f, named) => { const n = found(f); return n ? isRow(n, named) : f.eq ? !f.t && f.eq.some(isNothing) && f.eq.some((v) => isRow(v, named)) : f.t && !!f.v && isRow(f.v, named); };

// JSON that does not parse stops a handler at c.req.json(), unless what it
// throws is caught and something else put in its place.
const parsed = (w) => w.src?.in === 'body' && (w.src.parsed || w.src.header);
const strictly = (v) => !!find(v, parsed, () => false) && !find(v, (w) => w.k === 'any' && w.alts.some((a) => find(a.v, parsed, () => false)), () => false);

// Why a request is not sent to a route, or null. what: 'id' for one with ids
// that are not there, 'account' for a sign-in as nobody, 'json' for a body
// that does not parse, 'read' for an ordinary GET.
export function unsafe(trace, what, { signedIn = false } = {}) {
  const effects = [
    ...ownWrites(trace).map(({ e, op }) => ({ e, op, does: 'writes' })),
    ...operations(trace).filter(({ op }) => !op).flatMap(({ e }) => { const c = costs(e.v); return c ? [{ e, does: c.what }] : []; }),
  ];
  for (const { e, op, does } of effects) {
    if (!signedIn && authAt(trace, e.facts).ok) continue;
    const named = NAMES[what];
    if (named && op && !MAKES.test(op.verb) && filters(op).some((v) => find(v, named, () => false))) continue;
    if (named && [...e.facts].some((f) => holdsRow(f, named))) continue;
    if (what === 'json' && (strictly(e.v) || [...e.facts].some((f) => (f.eq ?? [f.v]).some((v) => v && strictly(v))))) continue;
    return `it ${does} at ${e.file}:${e.line}, whatever the request names`;
  }
  const why = trace.spent || trace.opaque;
  return why && what !== 'read' ? `what it does could not be followed (${why})` : null;
}

export const limitsIn = (trace) => limiterCalls(trace).length + trace.events.filter((e) => [...e.facts].some((f) => f.is === 'limit')).length;
