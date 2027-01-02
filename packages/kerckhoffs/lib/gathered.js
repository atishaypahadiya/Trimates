// The same fault many times over is one report, with every place it is in: a
// reader who has judged the first has judged them all. Each place keeps its own
// words and its own fix, under same.

import { add, sameParts, spoken } from './said.js';

const TOLD = 8;

const spot = (f) => { const l = f.where.locations[0]; return l.line ? `${l.file}:${l.line}` : l.file; };
const nameOf = (f) => (f.kerckhoffs.advisory ? `${f.kerckhoffs.advisory.package} ${f.kerckhoffs.advisory.version}` : null);
// What is said of a secret is hidden by the place its report starts at, and a route is proved or fixed on its own.
const SECRET = /^(?:secret-in-(?:repo|history|bundle)|secret-public-prefix|google-api-key|live-key-in-tests)$/;
const alone = (f) => SECRET.test(f.check) || f.kerckhoffs.secret || f.kerckhoffs.basis || f.where.endpoints || f.detection.includes('live');
const RANK = ['critical', 'high', 'moderate', 'medium', 'low'];
const worst = (a, b) => RANK.indexOf(a.kerckhoffs.advisory?.severity) - RANK.indexOf(b.kerckhoffs.advisory?.severity);
const placeOf = (l) => `${l.file}:${l.line}`;

// Several advisories of one pin are one place. Another pin has advisories and a
// fixed version of its own.
function pins(first, more) {
  const at = (f) => `${nameOf(f)} (${spot(f)})`;
  const count = (n) => `${n} ${n === 1 ? 'advisory' : 'advisories'}`;
  const here = more.filter((f) => at(f) === at(first)).map((f) => f.kerckhoffs.advisory.ghsa);
  const others = new Map();
  for (const f of more) if (at(f) !== at(first)) others.set(at(f), [...(others.get(at(f)) ?? []), f]);
  const list = (all) => `${all.slice(0, TOLD).join(', ')}${all.length > TOLD ? ` and ${all.length - TOLD} more, each named with this report` : ''}`;
  const told = [...others].map(([name, all]) => `${name} with ${count(all.length)}${all[0].kerckhoffs.advisory.clearIn ? `, none of which covers ${all[0].kerckhoffs.advisory.clearIn}` : ''}`);
  return `${here.length ? ` The table has ${here.length} more ${here.length === 1 ? 'advisory' : 'advisories'} for the same pin: ${list(here)}.` : ''}${told.length ? ` The table also covers ${told.slice(0, TOLD).join('; ')}${told.length > TOLD ? `; and ${told.length - TOLD} more pins, each named with this report` : ''}.` : ''}`;
}

// One check may find several faults: a token whose expiry is ignored, and one
// that is never verified. Two reports are of one fault where most of what they
// say is in the same words, as names and places are few among them. Advice can be
// long and the same for two faults, so what was seen, which comes first, counts by itself.
const ALIKE = 0.6;
const SEEN_ALIKE = 0.5;
const seenIn = (message) => message.split(/(?<=[a-z)])[.:] (?=[A-Z])/)[0];
const wordsOf = (message) => new Set(message.replace(/\S*[/\d_`]\S*/g, ' ').toLowerCase().match(/[a-z']{2,}/g) ?? []);
const close = (a, b, least) => { const both = [...a].filter((w) => b.has(w)).length; return both >= least * (a.size + b.size - both); };
function alike(all) {
  const out = [];
  for (const f of all) {
    const words = wordsOf(f.message);
    const seen = wordsOf(seenIn(f.message));
    const one = out.find((g) => nameOf(f) || close(g.words, words, ALIKE) && close(g.seen, seen, SEEN_ALIKE));
    if (one) one.all.push(f); else out.push({ words, seen, all: [f] });
  }
  return out.map((g) => g.all);
}

export function gathered(findings) {
  const by = new Map();
  for (const f of findings) {
    if (f.severity === 'info' && !nameOf(f) || !f.where.locations?.length || alone(f)) continue;
    const key = `${f.check}|${f.severity}|${f.rules.join()}|${f.kerckhoffs.byHand?.why ?? ''}`;
    by.set(key, [...(by.get(key) ?? []), f]);
  }
  const instead = new Map();
  for (const all of [...by.values()].flatMap(alike)) {
    if (all.length < 2) continue;
    const [first, ...more] = [...all].sort(worst);
    const told = more.slice(0, TOLD).map(spot).join(', ');
    const whole = add(sameParts(first, {
      ...first,
      where: { ...first.where, locations: nameOf(first) ? [...new Map([first, ...more].map((f) => [placeOf(f.where.locations[0]), f.where.locations[0]])).values()] : [...first.where.locations, ...more.map((f) => f.where.locations[0])] },
      kerckhoffs: { ...first.kerckhoffs, same: more.map((f) => ({ fingerprint: f.fingerprint, message: f.message, ...(spoken(f) ? { says: spoken(f) } : {}), locations: f.where.locations, ...(f.kerckhoffs.fix ? { fix: f.kerckhoffs.fix } : {}) })) },
    }), nameOf(first) ? pins(first, more) : ` The same is so at ${more.length} more ${more.length === 1 ? 'place' : 'places'}: ${told}${more.length > TOLD ? ' and others, each named with this report' : ''}.`, 'others');
    for (const f of all) instead.set(f, f === first ? whole : null);
  }
  return findings.flatMap((f) => (instead.has(f) ? instead.get(f) ?? [] : [f]));
}
