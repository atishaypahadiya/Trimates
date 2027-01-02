// The one way for a check to keep a report back. Its silence is taken for
// "safe", so only a proof earns it: the code was followed, what it does
// decides, and the file and line it rests on are kept. A word, a name, a path
// or a call whose answer was not read is a sign: the report stands, for a
// person to look at.

import { byHand } from './by-hand.js';
import { add } from './said.js';

// Every report kept back in this run, for the run's data: { check, file, line, route, says, at }.
let ledger = [];
export const takeProved = () => ledger.splice(0);

const place = (at) => (at?.file && at?.line ? `${at.file}:${at.line}` : null);

export class Quiet {
  // about: the report that this decides on, { check, file, line, route }.
  constructor(about = null) { this.about = about; this.seen = null; }

  // True where the report may be kept back. A proof that cannot say where it
  // rests is only a sign.
  proof(found, says, at = found?.at) {
    if (!found) return false;
    if (!place(at)) return this.sign(found, says);
    ledger.push({ ...this.about, says, at: place(at) });
    return true;
  }

  // Never true: the first sign seen becomes the reason to check by hand.
  sign(found, says, at = found?.at) {
    if (found) this.seen ??= `${says}${place(at) ? ` (${place(at)})` : ''}`;
    return false;
  }

  // For an answer that knows which of the two it is: { proof, at, says }, or null.
  weigh(answer) {
    if (!answer) return false;
    return answer.proof ? this.proof(answer, answer.says) : this.sign(answer, answer.says);
  }

  tell(f) { return f && this.seen ? byHand(f, this.seen) : f; }
}

// The same for a check with one question to ask: whether a proof was given.
export const proved = (about, says, at) => new Quiet(about).proof({ at }, says);

// What a sign alone speaks for: a person's to look at, and with the others of
// its check that have the same reason, one report.
export function aside(f, why) {
  byHand(f, why);
  f.kerckhoffs.aside = true;
  return f;
}

export function together(findings) {
  const by = new Map();
  for (const f of findings) {
    if (!f.kerckhoffs?.aside) continue;
    delete f.kerckhoffs.aside;
    const key = `${f.check}|${f.kerckhoffs.byHand.why}`;
    by.set(key, [...(by.get(key) ?? []), f]);
  }
  const gone = new Set();
  for (const [first, ...more] of by.values()) {
    if (!more.length) continue;
    const places = more.flatMap((f) => f.where.locations ?? []);
    const shown = places.slice(0, 8).map((l) => (l.line ? `${l.file}:${l.line}` : l.file));
    add(first, ` The same is so at ${places.length} more ${places.length === 1 ? 'place' : 'places'}: ${shown.join(', ')}${places.length > shown.length ? ' and others, each named with this report' : ''}.`, 'others');
    first.where = { ...first.where, locations: [...first.where.locations, ...places] };
    if (more.some((f) => f.where.endpoints)) first.where.endpoints = [first, ...more].flatMap((f) => f.where.endpoints ?? []);
    for (const f of more) gone.add(f);
  }
  return findings.filter((f) => !gone.has(f));
}
