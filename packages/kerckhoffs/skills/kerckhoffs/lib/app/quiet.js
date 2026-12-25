// Why a check says nothing of a route. A check's silence is taken for "safe",
// so it has to be earned: each check has a closed list of reasons it may stay
// silent, each of them something the code shows, with the place it rests on.
// What is passed over with none of them is named as not judged.

import { leftOver } from './left.js';
import { settled } from './values.js';

const all = new Map();
export const listed = () => all;

// Where a reason rests: a syntax node, a value, an event, or a fact of either.
export function restsOn(e, depth = 0) {
  if (!e || depth > 7) return null;
  if (e.loc?.filename) return { file: e.loc.filename, line: e.loc.start.line, column: e.loc.start.column + 1, from: e.start, to: e.end };
  if (e.wrote) { const at = restsOn(e.wrote, depth + 1); if (at) return at; }
  if (e.node) { const at = restsOn(e.node, depth + 1); if (at) return at; }
  if (e.file && e.line) return { file: e.file, line: e.line, ...(e.column ? { column: e.column } : {}) };
  for (const v of [e.from, e.by, e.fact, e.v, ...e.eq ?? [], e.recv, ...e.deps ?? [], ...e.args ?? [], ...e.alts ?? [], ...e.ways ?? [], ...e.others ?? [], e.against, e.refused]) { const at = v && typeof v === 'object' && restsOn(settled(v), depth + 1); if (at) return at; }
  if (e.asked) return restsOn(e.asked, depth + 1);
  return e.file ? { file: e.file } : null;
}

// quiet(CHECK, { key: { says, ... } }, past): says is the reason in words. Each
// has one more, so that none is taken on trust:
//   breaks: [...]  how scripts/break-guards.js takes away what it rests on
//   nothing: true  it rests on nothing having been found, so it is given only
//                  where every call of the route was understood (left.js)
//   unbroken: why  there is nothing to take away, and why that is so
// and leaves: the check that judges the route instead, where this one has no say.
// idle: the route neither reads nor changes anything a guard would keep.
// past(r, e, i): which calls of a route the check need not mind. A reason given
// over one of those is kept as excused. asks: calls that only ask count too.
export function quiet(check, reasons, past = () => false, { asks = false } = {}) {
  for (const [key, q] of Object.entries(reasons)) if (!q.breaks?.length && !q.nothing && !q.unbroken) throw new Error(`${check} never shows that ${key} holds: say how it is broken, that it rests on nothing, or why neither can be`);
  all.set(check, reasons);
  return { check, on: (r, unknown) => new Silence(check, reasons, r, unknown, past, asks) };
}

class Silence {
  constructor(check, reasons, r, unknown, past, asks) { Object.assign(this, { check, reasons, r, unknown, past, asks, kept: [], bare: [], now: null, said: false, left: undefined, all: undefined }); }

  // Goes through what the check could report. A turn that ends in no answer,
  // by continue or by falling through, is kept as one with no reason.
  *each(list) {
    for (const it of list) {
      const turn = { done: false };
      this.now = turn;
      try { yield it; } finally { this.now = null; if (!turn.done) this.bare.push(restsOn(it?.e ?? it) ?? { file: this.r.file, line: this.r.line }); }
    }
  }

  settle() { if (this.now) this.now.done = true; this.said = true; }
  hit(e) { this.settle(); return e; }
  unsure(why) { this.settle(); this.unknown(why); }
  // key: one of the check's reasons, evidence: what in the code shows it.
  safe(key, evidence) {
    if (!Object.hasOwn(this.reasons, key)) throw new Error(`${this.check} has no reason to stay silent called ${key}`);
    const at = restsOn(evidence) ?? (this.reasons[key].breaks?.length ? null : { file: this.r.file, line: this.r.line });
    if (!at) return;
    this.settle();
    if (this.reasons[key].nothing && this.rest()) return;
    if (!this.kept.some((k) => k.reason === key && k.at.file === at.file && k.at.line === at.line && k.at.from === at.from)) this.kept.push({ reason: key, at, ...(this.reasons[key].nothing && (this.all === undefined ? (this.all = leftOver(this.r.trace, undefined, this.asks, true)) : this.all) ? { excused: true } : {}) });
  }

  // Says what the route does that no check looked at. True where there was any.
  // Worked out once: a route may write a hundred rows, and it is one answer.
  rest() { const why = this.left === undefined ? (this.left = leftOver(this.r.trace, (e, i) => this.past(this.r, e, i), this.asks)) : this.left; if (why) this.unsure(why); return !!why; }

  // Why nothing can be said of the route where nothing was, or null.
  missing() {
    if (this.bare.length) return `${this.check} passed over ${this.bare[0].file}:${this.bare[0].line} and holds no reason why`;
    return this.said ? null : `${this.check} left it and holds no reason why`;
  }
}

export const keep = (found, check, entry) => { const by = (found.quiet ??= new Map()); if (!by.has(check)) by.set(check, []); by.get(check).push(entry); };
// What a check stayed silent on, and why: for its run data.
export const kept = (found, check) => found.quiet?.get(check) ?? [];
