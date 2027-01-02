// The same fault many times over is one report, with every place it is in: a
// reader who has judged the first has judged them all. Each place keeps its own
// words and its own fix, under same.

const TOLD = 8;

const spot = (f) => { const l = f.where.locations[0]; return l.line ? `${l.file}:${l.line}` : l.file; };
const nameOf = (f) => (f.erlang.table && f.erlang.index ? `${f.erlang.table}.${f.erlang.index.join(', ')}` : f.erlang.policy ? `${f.erlang.policy} on ${f.erlang.table}` : null);
const placed = (f) => (nameOf(f) ? `${nameOf(f)} (${spot(f)})` : spot(f));

// One check may find several faults: a token whose expiry is ignored, and one
// that is never verified. Two reports are of one fault where most of what they
// say is in the same words, as names and places are few among them.
const ALIKE = 0.6;
const wordsOf = (f) => new Set(f.message.replace(/\S*[/\d_`]\S*/g, ' ').toLowerCase().match(/[a-z']{2,}/g) ?? []);
const close = (a, b) => { const both = [...a].filter((w) => b.has(w)).length; return both >= ALIKE * (a.size + b.size - both); };
function alike(all) {
  const out = [];
  for (const f of all) {
    const words = wordsOf(f);
    const one = out.find((g) => close(g.words, words));
    if (one) one.all.push(f); else out.push({ words, all: [f] });
  }
  return out.map((g) => g.all);
}

export function gathered(findings) {
  const by = new Map();
  for (const f of findings) {
    if (f.severity === 'info' || !f.where.locations?.length) continue;
    const key = `${f.check}|${f.severity}|${f.rules.join()}`;
    by.set(key, [...(by.get(key) ?? []), f]);
  }
  const instead = new Map();
  for (const all of [...by.values()].flatMap(alike)) {
    if (all.length < 2) continue;
    const [first, ...more] = all;
    const told = more.slice(0, TOLD).map(placed).join(', ');
    const others = ` The same is so at ${more.length} more ${more.length === 1 ? 'place' : 'places'}: ${told}${more.length > TOLD ? ' and others, each named with this report' : ''}.`;
    const whole = {
      ...first,
      message: `${first.message}${others}`,
      where: { ...first.where, locations: [...first.where.locations, ...more.map((f) => f.where.locations[0])], ...(all.some((f) => f.where.endpoints) ? { endpoints: all.flatMap((f) => f.where.endpoints ?? []) } : {}) },
      erlang: { ...first.erlang, says: { plain: first.message, others }, same: more.map((f) => ({ fingerprint: f.fingerprint, message: f.message, locations: f.where.locations, ...(f.where.endpoints ? { endpoints: f.where.endpoints } : {}), ...(f.erlang.fix ? { fix: f.erlang.fix } : {}) })) },
    };
    for (const f of all) instead.set(f, f === first ? whole : null);
  }
  return findings.flatMap((f) => (instead.has(f) ? instead.get(f) ?? [] : [f]));
}
