// The values lib/app/evaluate.js computes with. Each is a plain object with
// k, its kind:
//   c     a constant: v is a string, number, boolean, null or undefined
//   tpl   text with holes: parts, each a string or a value
//   arr   items, and open when it may hold more than them
//   obj   props (Map), spread (values spread in that are not known), cls
//   fn    a function of the project: node, env, mod, self
//   nat   a function this reader knows: call(ev, args, node, self)
//   cls   a class of the project
//   p     a promise of v: truthy, and it tells nothing until it is awaited
//   any   one of alts, [{ v, facts }], facts being what holds when it is v
//   x     anything else, described by where it came from: src (the request's
//         input), ext (a package's export), recv and name and args (a call
//         or a member), deps (what it was computed from), err (a caught
//         error), why (what could not be followed)
// A framework's reader adds kinds of its own (app, ctx).

import { noRoom, checkIsLate, CHECKING, NoRoom } from '../room.js';

// Packages that serve sign-in themselves.
export const SIGN_IN = /^(?:better-auth|next-auth|@supabase\/.*|@clerk\/.*|@hono\/auth-js|@auth\/.*|firebase.*|@workos-inc\/.*|@auth0\/.*|auth0|@kinde-oss\/.*|@stytch\/.*|stytch|@openauthjs\/.*)(?:\/.*)?$/;

let next = 1;
// A syntax node's own number: its id field is the name it declares.
const nodes = new WeakMap();
export const nodeId = (n) => { if (!nodes.has(n)) nodes.set(n, next++); return nodes.get(n); };
export const idOf = (v) => (v.k === 'c' ? `c${typeof v.v}:${v.v}` : (v.id ??= next++));

// What was found out of a value or a fact, kept on it: in weak maps, one for
// each question, millions of values were mostly work for the collector. A copy
// ({ ...v }) brings this along from what it was made of, and of tells.
class About { constructor(of) { this.of = of; this.no = 0; this.no2 = 0; this.yes = 0; this.yes2 = 0; this.said = null; this.known = null; this.sought = null; this.found = null; this.near = null; this.clean = 0; this.hot = 0; this.hot2 = 0; this.proof = undefined; this.barren = false; } }
export const about = (v) => { if (v.about?.of !== v) { guard(); v.about = new About(v); if (resting) fresh.push(v.about); } return v.about; };

// Kept on a value by the number of the question that asked, one after another in
// a short list: most values are asked a few of the hundreds there are, and an
// array by those numbers is mostly holes, which a large project has no room for.
const placeOf = (list, n, wide) => {
  if (list) for (let i = 0; i < list.length; i += wide) if (list[i] === n) return i;
  return -1;
};
const kept = (list, n) => { const i = placeOf(list, n, 2); return i < 0 ? undefined : list[i + 1]; };
// What a value holds or reaches can be asked again and is told the same, so past
// this many values with such answers all of them go: on a large project they
// took more room than what they are about. What was said of a value or a fact
// stays, since it may have been written to since it was asked.
const BOOKS = 200_000;
let books = [];
export const forget = () => { for (const b of books) { b.sought = null; b.found = null; b.near = null; } books = []; };
// Once every route is followed, a check that finds no room stops, and what it
// first asked of a value goes with it: the checks after it need the room. Never
// before, since an answer can depend on when it was asked.
let resting = false;
let fresh = [];
export const rest = (on) => { resting = on; fresh = []; };
export const letGo = () => { forget(); for (const a of fresh) if (a.of.about === a) a.of.about = undefined; fresh = []; };
// One value reaches the whole project it came from, so none of an earlier one
// may stay: who scans twice in one process had room for one.
export const startOver = () => { letGo(); afresh(); before = null; for (const clear of clears) clear(); };
const clears = [];
let made = 0;
const guard = () => {
  if (!resting || ++made % 512) return;
  if (checkIsLate()) throw new NoRoom('its time was over');
  if (noRoom(CHECKING, forget)) throw new NoRoom('it ran out of memory');
};
const booked = (a) => {
  guard();
  if (a.sought || a.found || a.near) return;
  if (books.length >= BOOKS) forget();
  books.push(a);
};
// A list is made anew when it grows: push() leaves room for sixteen more, and
// a large project has millions of these that hold one or two.
const keep = (a, name, n, v) => { const list = a[name]; const i = placeOf(list, n, 2); if (i >= 0) list[i + 1] = v; else { if (name !== 'known') booked(a); a[name] = list ? [...list, n, v] : [n, v]; } };
// What was found stands until something is written, so what it held goes when it
// is found again.
const foundIn = (a, n) => { const i = placeOf(a.found, n, 3); return i >= 0 && a.found[i + 1] === moves ? i : -1; };
const find = (a, n, held) => { const list = a.found; const i = placeOf(list, n, 3); if (i < 0) { booked(a); a.found = list ? [...list, n, moves, held] : [n, moves, held]; } else { list[i + 1] = moves; list[i + 2] = held; } };

// A question of a value or a fact, answered once: the same facts stand at every
// event of a trace, and a large project asks each of them millions of times.
let answers = 0;
export function once(ask) {
  const n = answers++;
  return (v) => {
    const a = about(v);
    const i = placeOf(a.known, n, 2);
    if (i >= 0) return a.known[i + 1];
    const said = ask(v);
    // Asking may have asked this of the same value, and more besides.
    keep(a, 'known', n, said);
    return said;
  };
}

export const con = (v) => ({ k: 'c', v });
export const UNDEF = con(undefined);
export const NULL = con(null);
export const x = (props) => ({ k: 'x', ...props });
export const nat = (name, call, props) => ({ k: 'nat', name, call, ...props });
// When a thing that can be written to was made, so that a function's own
// things can be told from what it was given.
let clock = 0;
export const now = () => clock;
// A file first read while a request is followed stood there before it came.
let before = null;
export const standing = (at) => { const was = before; before = at; return was; };
export const born = (o) => { ++clock; o.born = before ?? clock; return o; };
export const obj = (entries = [], more) => born({ k: 'obj', props: born(new Map(entries)), spread: [], ...more });
// A list the project builds is kept whole up to here, like a text (LONGEST).
const MOST = 10_000;
export const arr = (items, open = false) => (items.length > MOST ? born({ k: 'arr', items: [x({ name: '...', deps: items.slice(0, 100) })], open: true }) : born({ k: 'arr', items, open }));
// Calls whose answer was waited for. One that was not is a promise, and a
// promise is always there.
export const waited = new WeakSet();
// Those tested before they were waited for.
export const untimely = new WeakSet();
// Calls whose error is caught by code that then goes on, and which events and
// answers the catching code made: { from, to, first, last }.
export const ignored = new WeakMap();
export const promise = (v) => (v.k === 'p' ? v : { k: 'p', v });
export const settled = (v) => (v.k === 'p' ? settled(v.v) : v);
export const isStr = (v) => v?.k === 'c' && typeof v.v === 'string';
export const isTrue = (v) => v?.k === 'c' && v.v === true;

export const ALTS = 12;

// One of several values. Facts are kept per alternative, so a later test of
// the value brings back what was known when it was chosen.
export function any(alts) {
  const out = [];
  const seen = new Map();
  for (const a of alts.flatMap((a) => (a.v.k === 'any' ? a.v.alts.map((b) => ({ v: b.v, facts: union(a.facts, b.facts) })) : [a]))) {
    const id = idOf(a.v);
    const had = seen.get(id);
    if (had) had.facts = meet(had.facts, a.facts);
    else { const c = { v: a.v, facts: a.facts }; seen.set(id, c); out.push(c); }
  }
  // let diff = 0; for (...) diff |= a[i] ^ b[i]: the comparison, whose loop
  // is taken to run.
  if (out.length === 2) { const sum = out.find((a) => a.v.k === 'x' && a.v.op === '|')?.v; let first = sum; while (first?.op === '|') first = first.deps[0]; if (sum && first.v === 0 && out.some((a) => a.v.k === 'c' && a.v.v === 0)) return sum; }
  if (out.length === 1) return out[0].v;
  // Answers are never multiplied by one another, so all of them are kept.
  const rest = out.filter((a) => a.v.k !== 'resp');
  if (rest.length > ALTS) {
    const many = x({ name: 'one of many values', deps: rest.map((a) => a.v), why: null });
    return rest.length === out.length ? many : { k: 'any', alts: [...out.filter((a) => a.v.k === 'resp'), { v: many, facts: meetAll(rest.map((a) => a.facts)) }] };
  }
  return { k: 'any', alts: out };
}
// What stands in a list, or under a key, only where one way was taken: a value
// or nothing, and how many there are is not known.
export const slot = (v, facts = NONE, without = NONE, other = UNDEF) => (v?.slot ? v : ((w) => (w.k === 'any' ? { ...w, slot: true } : w))(any([{ v, facts }, { v: other, facts: without }])));
export const slots = (o) => o.items.some((i) => i.slot);
export const alts = (v) => (v.k === 'any' ? v.alts : [{ v, facts: NONE }]);

// What is known on the path being run: [{ key, ... }], each one of
//   { v, t }        v is truthy (t) or falsy
//   { eq, t }       the two values of eq are equal, or are not
//   { inst, of, t } a value is an instance of a class
//   { is, ... }     something a middleware established (is: 'auth', ...)

// A list of them only ever grows from another, and two of them mostly share
// how they began: kept as a chain, joining two costs what differs.
let chains = 0;
class Facts {
  constructor(up, f) { this.n = ++chains; this.up = up; this.f = f; this.length = up ? up.length + 1 : 0; this.keys = null; this.next = null; }
  *[Symbol.iterator]() { const all = []; for (let at = this; at.up; at = at.up) all.push(at.f); for (let i = all.length - 1; i >= 0; i--) yield all[i]; }
  has(key) {
    // Gathered from the last place that was passed, and not from the one that
    // is come to: a list that grows would otherwise have a set at every fact.
    let far = 0;
    let from = this;
    for (let at = this; at.up;) {
      if (at.keys) { if (at.keys.has(key)) return true; at = at.next; from = at; far = 0; continue; }
      if (at.f.key === key) return true;
      if (++far > 40) { from.gather(); at = from; continue; }
      at = at.up;
    }
    return false;
  }
  // The keys from here down to the next place that has its own: a set of all
  // of them at every place would grow with the square of the facts.
  gather() {
    this.keys = new Set();
    let at = this;
    for (; at.up && (at === this || !at.keys); at = at.up) this.keys.add(at.f.key);
    // Pieces of like size are made one, so that few are ever asked.
    while (at.up && at.keys.size <= this.keys.size) { for (const k of at.keys) this.keys.add(k); at = at.next; }
    this.next = at;
  }
  plus(list) { let at = this; for (const f of list) if (!at.has(f.key)) at = new Facts(at, f); return at; }
  // The facts after an earlier list this one grew from, oldest first.
  since(up) { const out = []; for (let at = this; at !== up; at = at.up) out.push(at.f); return out.reverse(); }
  map(f) { return [...this].map(f); }
  filter(f) { return [...this].filter(f); }
  some(f) { for (let at = this; at.up; at = at.up) if (f(at.f)) return true; return false; }
  every(f) { return !this.some((q) => !f(q)); }
  find(f) { for (const q of this) if (f(q)) return q; return undefined; }
  flatMap(f) { return [...this].flatMap(f); }
}
function shared(a, b) {
  while (a !== b) { if (a.length >= b.length && a.up) a = a.up; else if (b.up) b = b.up; else return NONE; }
  return a;
}
export const NONE = new Facts(null, null);
// A fact is told apart by its key, and a loop's is made of the keys of all
// that held in it: in loops within loops it would double with each.
const long = new Map();
const short = (key) => { if (key.length < 400) return key; if (!long.has(key)) long.set(key, `#${long.size}`); return long.get(key); };
export const fact = (f) => ({ ...f, key: f.is ? `${f.is}:${short(`${f.key ?? f.how ?? ''}`)}` : f.eq ? `e${f.eq.map(idOf).sort().join('=')}:${f.t}` : f.inst ? `i${idOf(f.inst)}:${idOf(f.of)}:${f.t}` : `v${idOf(f.v)}:${f.t}` });
// How the app is set up, which no request chooses and the code does not say:
// on is the setting, t which way it was taken to be.
export const setUpAs = (on, t, name = null) => fact({ is: 'setup', key: `${on}:${t}`, on: `${on}`, t, mode: true, setUp: true, why: `what runs before it turns on ${name ? `${name}, which is set` : 'how the app is set up'} where it runs, and whether a check of who is calling runs either way could not be told` });
// What a fact shows, by kind, for the joins that lose the fact itself:
// shows(f) is { key, ... } or null.
const kinds = new Map();
const UNASKED = Symbol('unasked');
// voids: that neither way had anything to show is itself kept.
export const keepEither = (kind, shows, voids = false) => {
  const at = kinds.size;
  const answered = (all, start, f) => (all[start + at] === UNASKED ? (all[start + at] = shows(f)) : all[start + at]);
  kinds.set(kind, Object.assign((f) => {
    const of = f.eq?.find((v) => v.k !== 'c') ?? f.v ?? f.inst ?? f.eq?.[0];
    const a = about(f.is || !of ? f : of);
    // The same thing said of the same value, by a fact made anew: the key, then
    // an answer for each kind. Most values have few facts said of them, and a
    // Map for each, or a list with room to grow, would fill the memory.
    const wide = kinds.size + 1;
    const unasked = () => new Array(wide - 1).fill(UNASKED);
    if (a.said instanceof Map) { if (!a.said.has(f.key)) a.said.set(f.key, unasked()); return answered(a.said.get(f.key), 0, f); }
    let i = placeOf(a.said, f.key, wide);
    if (i < 0 && a.said?.length >= wide * 12) {
      const many = new Map();
      for (let q = 0; q < a.said.length; q += wide) many.set(a.said[q], a.said.slice(q + 1, q + wide));
      a.said = many.set(f.key, unasked());
      return answered(a.said.get(f.key), 0, f);
    }
    if (i < 0) { i = a.said?.length ?? 0; a.said = [...a.said ?? [], f.key, ...unasked()]; }
    const list = a.said;
    const said = answered(list, i + 1, f);
    // Asking may have asked this value of more, and made the list anew.
    if (a.said !== list && Array.isArray(a.said)) a.said[i + 1 + at] = said;
    else if (a.said !== list) a.said.get(f.key)[at] = said;
    return said;
  }, { voids }));
};

// Joining two branches asks for the same pair once for every variable, one
// after the other: the last answers are enough, and hold no old trace for long.
const pairs = (f) => {
  const SIZE = 4096;
  const kept = new Array(SIZE).fill(null);
  clears.push(() => kept.fill(null));
  return (a, b) => {
    const at = (a.n * 31 + b.n) % SIZE;
    const had = kept[at];
    if (had && had.a === a && had.b === b) return had.r;
    const r = f(a, b);
    kept[at] = { a, b, r };
    return r;
  };
};
// Nothing a chain gained is in what it grew from, so only the other's gain is
// asked whether it has it.
const both = pairs((a, b) => {
  const up = shared(a, b);
  if (up === a) return b;
  if (up === b) return a;
  const had = new Set(a.since(up).map((f) => f.key));
  let at = a;
  for (const f of b.since(up)) if (!had.has(f.key)) at = new Facts(at, f);
  return at;
});
const other = (f, g) => (f.is === 'setup' ? g.is === 'setup' && g.on === f.on && g.t !== f.t : !f.is && f.key !== g.key && f.key.replace(/:(?:true|false)$/, '') === g.key.replace(/:(?:true|false)$/, ''));
const common = pairs((a, b) => {
  const up = shared(a, b);
  if (up === a || up === b) return up;
  const [mine, theirs] = [a.since(up), b.since(up)];
  const had = new Set(theirs.map((f) => f.key));
  let both = up;
  for (const f of mine) if (had.has(f.key)) both = new Facts(both, f);
  // A token or a signature: known either way, though by neither alone.
  for (const [kind, shows] of kinds) {
    // Every one is asked, needed or not: an answer is kept, and what is asked
    // later may have been written to.
    const [p, q] = [mine, theirs].map((l) => ((all) => all.find((s) => !s.weak) ?? all[0])(l.map((f) => shows(f)).filter(Boolean)));
    const none = !!p?.empty && !!q?.empty;
    // Two settings that have nothing to do with each other are no one switch.
    if (p?.weak && q?.weak && !mine.some((f) => theirs.some((g) => other(f, g)))) continue;
    if (p && q && (!none || shows.voids) && !both.some((f) => { const s = shows(f); return s && !s.empty && !s.weak; })) both = both.plus([fact({ is: kind, how: 'either', key: [p, q].map((w) => w.key).join('/'), ways: [p, q], ...(none ? { empty: true } : {}) })]);
  }
  return both;
});
const listed = (a) => (a instanceof Facts ? a : NONE.plus(a));
export function union(a, b) {
  if (a === b || !b.length) return a;
  if (!(b instanceof Facts)) return listed(a).plus(b);
  return a.length ? both(listed(a), b) : b;
}
export function meet(a, b) {
  if (a === b || !a.length) return a;
  if (!b.length) return b;
  return common(listed(a), listed(b));
}
export const meetAll = (lists) => (lists.length ? lists.reduce(meet) : NONE);

// true, false, or null when it could be either.
export function truth(v) {
  switch (v.k) {
    case 'c': return !!v.v;
    case 'tpl': return v.parts.some((p) => typeof p === 'string' && p) ? true : null;
    case 'any': { const all = v.alts.map((a) => truth(a.v)); return all.every((t) => t === true) ? true : all.every((t) => t === false) ? false : null; }
    case 'x': return v.always ?? null;
    default: return true;
  }
}

// Text: constants joined, holes kept.
export function text(parts) {
  const out = [];
  const add = (p) => { if (typeof p === 'string') { if (typeof out.at(-1) === 'string') out[out.length - 1] += p; else out.push(p); } else out.push(p); };
  for (const p of parts) {
    if (typeof p === 'string') add(p);
    else if (p.k === 'c') add(String(p.v));
    else if (p.k === 'tpl') p.parts.forEach(add);
    else add(p);
  }
  if (out.reduce((n, p) => n + (typeof p === 'string' ? p.length : 0), 0) > LONGEST) return x({ name: 'a very long text', deps: out.filter((p) => typeof p !== 'string') });
  const whole = out.every((p) => typeof p === 'string') ? con(out.join('')) : { k: 'tpl', parts: out };
  // A path cut up and put together again is still as the caller wrote it.
  return parts.some((p) => p.coded) ? { ...whole, coded: true } : whole;
}
// Whether a text with holes could be this one.
// The properties of an object in the order JavaScript gives them: names that
// are whole numbers first, lowest first.
export function inOrder(props) {
  const list = [...props];
  const whole = ([k]) => /^(?:0|[1-9]\d{0,9})$/.test(k);
  return list.some(whole) ? [...list.filter(whole).sort(([a], [b]) => a - b), ...list.filter((p) => !whole(p))] : list;
}

export function could(v, s) {
  if (v.k !== 'tpl') return true;
  // Every place each part could end, not a regular expression: a text with
  // many holes would make one try every way to share it out.
  let ends = new Set([0]);
  for (const p of v.parts) {
    const next = new Set();
    if (typeof p === 'string') { for (const at of ends) if (s.startsWith(p, at)) next.add(at + p.length); }
    else if (p.src?.in === 'param') { let open = false; for (let i = 0; i < s.length; i++) { open = (open || ends.has(i)) && s[i] !== '/'; if (open) next.add(i + 1); } }
    else if (ends.size) for (let i = Math.min(...ends); i <= s.length; i++) next.add(i);
    ends = next;
  }
  return ends.has(s.length);
}
// The key a Map or a Set keeps a value under, and back: a function or a class
// is its own.
export const keyOf = (v) => (v.k === 'c' ? v.v : v.is ?? v);
export const ofKey = (k) => (k !== null && typeof k === 'object' ? k : con(k));

// The texts a pattern anchored at its start can match, when it names them:
// ^/(health|login)$ is two. { s, open, end } for each, open where anything
// may follow. Null when it holds something else, or they are too many.
export function language(re) {
  let i = 1;
  // One text after another. After an end ($) nothing can follow.
  const then = (a, b) => {
    const out = [];
    for (const p of a) for (const q of p.open ? [{ s: '' }] : b) {
      if (p.end && q.s) continue;
      out.push({ s: p.s + q.s, open: !p.end && (p.open || q.open), end: p.end || q.end });
      if (out.length > 200) return null;
    }
    return out;
  };
  const row = () => {
    let out = [{ s: '' }];
    while (out && i < re.length && re[i] !== '|' && re[i] !== ')') {
      let part;
      if (re[i] === '(') {
        if (re[i + 1] === '?' && re[i + 2] !== ':') return null;
        i += re[i + 1] === '?' ? 3 : 1;
        part = [];
        for (;;) {
          const one = row();
          if (!one) return null;
          part.push(...one);
          if (re[i] !== '|') break;
          i++;
        }
        if (re[i] !== ')') return null;
        i++;
      } else if (re[i] === '\\') { part = [/[A-Za-z0-9]/.test(re[i + 1] ?? 'a') ? { s: '', open: true } : { s: re[i + 1] }]; i += 2; }
      else if (re[i] === '$') { part = [{ s: '', end: true }]; i++; }
      else if (re[i] === '.') { part = [{ s: '', open: true }]; i++; }
      else if (re[i] === '[') { const set = re.slice(i).match(/^\[(?:\\.|[^\]\\])*\]/)?.[0]; if (!set) return null; part = [{ s: '', open: true }]; i += set.length; }
      else if (/[*+?{^]/.test(re[i])) return null;
      else { part = [{ s: re[i] }]; i++; }
      if (re[i] === '?') { part = [{ s: '' }, ...part]; i++; } else if (/[*+{]/.test(re[i] ?? '')) { part = [{ s: '', open: true }]; i += re[i] === '{' ? Math.max(1, re.slice(i).indexOf('}') + 1) : 1; if (re[i] === '?') i++; }
      out = then(out, part);
    }
    return out;
  };
  if (re[0] !== '^') return null;
  // A | outside every group begins a pattern with no anchor of its own.
  const whole = row();
  return whole && i === re.length ? whole.map((p) => ({ s: p.s, open: !!p.open || !p.end })) : null;
}
// A mark no pattern of a project's holds, in place of a whole segment: what
// [^/]+ takes it for, it takes any other segment for too. Nothing else in the
// pattern may take it, for one character says nothing of the rest.
const SEGMENT = '\uE000';
function holdsForAny(v, re, flags) {
  const own = re.replaceAll('[^/]+', SEGMENT).replaceAll('[^\\/]+', SEGMENT);
  if (!own.includes(SEGMENT) || re.includes(SEGMENT) || !quick(re, 1) || /\[\^|\\[WSDPpBbkux]|\(\?[=!<]|\{|\uE000[?*+]/.test(own) || own.replace(/\\./g, '').includes('.')) return false;
  try { return new RegExp(own.replaceAll(SEGMENT, `(?:${SEGMENT}|[^/${SEGMENT}]+)`), flags.replace(/[gy]/g, '')).test(v.parts.map((p) => (typeof p === 'string' ? p : SEGMENT)).join('')); } catch { return false; }
}
// Whether a text with holes can be one a pattern matches, where that can be
// told: false or null.
export function matching(v, { v: re, flags = '' }) {
  if (v.k !== 'tpl' || typeof v.parts[0] !== 'string' || /[^giuyd]/.test(flags)) return null;
  const as = flags.includes('i') ? (s) => s.toLowerCase() : (s) => s;
  const at = { ...v, parts: v.parts.map((p) => (typeof p === 'string' ? as(p) : p)) };
  const [head] = at.parts;
  // /^\/api\//: a beginning, and this text has it.
  const start = re.match(/^\^((?:\\[/.-]|[\w/-])+)(\(\?:\\?\/\|\$\)|\(\\?\/\|\$\))?$/);
  if (start && head.startsWith(as(start[1].replace(/\\/g, '')) + (start[2] ? '/' : ''))) return true;
  if (v.segments && holdsForAny(v, re, flags)) return true;
  const list = language(re);
  if (!list) return null;
  return list.some((p) => (p.open ? as(p.s).startsWith(head) || head.startsWith(as(p.s)) : could(at, as(p.s)))) ? null : false;
}

// Whether a pattern of the project's can be run on a text of this length
// without taking long: no group repeated and nothing referring back, and the
// tries it could need within a budget. One that cannot is never run.
export function quick(re, length = 0) {
  if (re.length >= 300 || length > 300 || /\)[*+{]|\\[1-9k]|\(\?</.test(re)) return false;
  const bare = re.replace(/\\./g, '_').replace(/\[[^\]]*\]/g, '_');
  const count = (q) => (bare.match(q) ?? []).length;
  const groups = count(/\(/g);
  // How often it could try again, at worst: every start, every length of
  // each open repeat, every optional part, every alternative of each group.
  const starts = bare[0] === '^' && !groups ? 1 : length + 1;
  return starts * (length + 1) ** count(/[*+]|\{\d*,/g) * 2 ** count(/\?/g) * (count(/\|/g) + 1) ** Math.max(1, groups) <= 20_000_000;
}
// A text the project builds is kept whole up to here; one that keeps
// doubling would fill the memory.
export const LONGEST = 100_000;
export const shape = (v) => (isStr(v) ? v.v : v?.k === 'tpl' ? v.parts.map((p) => (typeof p === 'string' ? p : '${}')).join('') : null);

// Every value a value is made of, itself included, each once; stop(v) true
// keeps the walk from going inside v.
// reaches(f)(v): whether something v is made of is f, at any depth, not
// looking inside what stop names. A walk that finds nothing answers for
// every value it passed, so values that share their parts share the work.
let asked = 0;
let questions = 0;
// When a value was last without answers: what a question found nothing in before
// it began again is void, and goes with the rest that value was asked.
let clean = 1;
const answersOf = (v, since) => { const a = about(v); if (a.clean < since) { a.clean = clean; a.no = a.no2 = 0; } return a; };
// Counts the writes to what an answer was found through: it stands until one.
let moves = 1;
// What was written to is looked into again by itself: mostly it holds as little
// as before, and what it is a part of need not be.
let era = 1;
let edits = [];
// How many of them some question has looked into.
let heeded = 0;
// Between two statements of a module, what reaches() found stands: nothing is
// followed yet, and it all goes once when the routes are begun.
let voided = clean;
export const afresh = (building = false) => { era++; moves++; edits = []; heeded = 0; if (!building) voided = ++clean; };
export const touched = (at) => {
  if (at.stood) moves++;
  if (at.looked === era && (edits.at(-1) !== at || heeded === edits.length)) { edits.push(at); if (edits.length > 5000) afresh(); }
};
const stands = (at, n, held) => { find(about(at), n, held); at.stood = true; if (at.props) at.props.stood = true; };
const OFTEN = 8;
export function reaches(f, stop = null) {
  // about() has room for so many; one made for a single record, past them,
  // keeps its own.
  if (asked >= 62) return reachesHere(f, stop);
  const n = questions++;
  const bit = 1 << (asked % 31);
  const [no, yes, hot] = asked++ < 31 ? ['no', 'yes', 'hot'] : ['no2', 'yes2', 'hot2'];
  let of = era;
  let done = 0;
  let since = clean;
  // One question that begins again voids what every other one kept of the same
  // values. One that does so often keeps its own under a number, as seeks() does.
  let again = 0;
  let mine = 0;
  const none = (v) => (mine ? kept(about(v).sought, n) === mine : !!(answersOf(v, since)[no] & bit));
  const setNone = (v) => { if (mine) keep(about(v), 'sought', n, mine); else answersOf(v, since)[no] |= bit; };
  const unset = (v) => { if (mine) keep(about(v), 'sought', n, 0); else answersOf(v, since)[no] &= ~bit; };
  const renew = () => { if (mine || ++again > OFTEN) mine++; else since = ++clean; };
  const look = (v) => {
    if (none(v)) return false;
    const a = about(v);
    if (a[yes] & bit || foundIn(a, n) >= 0) return true;
    const asked = mine || since;
    let warm = null;
    const seen = new Set();
    const open = [v];
    const from = [null];
    while (open.length) {
      const at = open.pop();
      const up = from.pop();
      if (!at || typeof at !== 'object' || seen.has(at)) continue;
      const b = about(at);
      if (none(at)) { if (up) at.part = true; continue; }
      const own = !!(b[yes] & bit) || foundIn(b, n) < 0 && !!f(at);
      if (own) b[yes] |= bit;
      if (own || foundIn(b, n) >= 0) { for (let way = up; way; way = way.up) stands(way.at, n); return true; }
      seen.add(at);
      if (b[hot] & bit) (warm ??= []).push(at);
      if (stop?.(at)) continue;
      inside(at, open);
      const way = { at, up };
      while (from.length < open.length) from.push(way);
    }
    const over = warm && holders(warm, seen, stop);
    if (asked === (mine || since)) for (const w of seen) { if (!over?.has(w)) setNone(w); w.looked = era; if (w !== v) w.part = true; if (w.props) { w.props.looked = era; w.props.owner = w; } }
    return false;
  };
  return (v) => {
    // A field that holds true, or a word, where a value was looked for.
    if (!v || typeof v !== 'object') return false;
    if (of !== era) { of = era; done = 0; if (since < voided) { since = voided; if (mine) mine++; } }
    for (; done < edits.length; done++) {
      const at = edits[done];
      const whole = at.k ? at : at.owner;
      if (whole && about(whole)[hot] & bit) continue;
      const parts = [];
      if (at.props) { at.props.looked = era; at.props.owner = at; }
      if (at instanceof Map) parts.push(...at.values()); else if (at.k && none(at) && !stop?.(at)) inside(at, parts);
      const found = at.k && none(at) && f(at) || parts.some((w) => w && typeof w === 'object' && look(w));
      if (!found && of === era) continue;
      // Where nothing that was asked holds it, only what was said of itself is void.
      if (of === era && whole && !whole.part) { unset(whole); continue; }
      if (whole) about(whole)[hot] |= bit;
      renew();
      of = era;
      done = edits.length;
      break;
    }
    heeded = edits.length;
    return look(v);
  };
}
// Those of seen that hold one of these, at any depth. What is written to again
// and again, a table that every request changes, keeps no answer, and nor does
// what holds it: each write would void all the others.
function holders(these, seen, stop) {
  const up = new Map();
  for (const w of seen) {
    if (stop?.(w)) continue;
    const parts = [];
    inside(w, parts);
    for (const p of parts) if (seen.has(p)) { if (!up.has(p)) up.set(p, []); up.get(p).push(w); }
  }
  const out = new Set(these);
  for (const w of out) for (const h of up.get(w) ?? []) out.add(h);
  return out;
}
function reachesHere(f, stop) {
  const clean = new Set();
  const holding = new Set();
  return (v) => {
    if (!v || typeof v !== 'object' || clean.has(v)) return false;
    const seen = new Set();
    const open = [v];
    while (open.length) {
      const at = open.pop();
      if (!at || typeof at !== 'object' || seen.has(at) || clean.has(at)) continue;
      if (holding.has(at) || f(at)) { holding.add(v); return true; }
      seen.add(at);
      if (!stop?.(at)) inside(at, open);
    }
    for (const w of seen) clean.add(w);
    return false;
  };
}
// Whether a value holds anything of the request, a proof or a secret of the
// caller, or a caught error: most do not, and need no other question.
export const holdsAny = reaches((v) => v.src || v.cred || v.verified || v.session || v.err || v.k === 'ctx' || v.k === 'hreq');

// Of what a pass over a list shows, the part that may be said of every
// element: how large it is. "None failed" is true of an empty list too, so
// a signature or a role looked for this way proves nothing.
// What holds of a value where it was sent at all: if (n && n > 9) return.
export const unfold = (facts) => [...facts].flatMap((f) => (f.is === 'there' ? [f, f.held] : [f]));
export const ofEach = (f) => (!!f.v?.op && /^[<>]=?$/.test(f.v.op)) || (!!f.v?.args && ['includes', 'has'].includes(f.v.name));

// How often a walk gave up on a value too large for it, for whoever asks to say
// so: none of the walks below can tell its caller.
export const cut = { times: 0 };
const LARGE = 4000;
export function* within(v, stop = null) {
  if (!v) return;
  const seen = new Set();
  const open = [v];
  while (open.length) {
    if (seen.size > LARGE) { cut.times++; return; }
    const at = open.pop();
    if (!at || seen.has(at)) continue;
    seen.add(at);
    yield at;
    if (stop?.(at)) continue;
    const from = open.length;
    inside(at, open);
    for (let i = from, j = open.length - 1; i < j; i++, j--) { const t = open[i]; open[i] = open[j]; open[j] = t; }
  }
}
// The first value within() would give that f holds of. Asked millions of
// times in a large project, where a generator costs more than the walk.
export function first(v, f, stop = null) {
  if (!v) return null;
  const seen = new Set();
  const open = [v];
  while (open.length) {
    if (seen.size > LARGE) { cut.times++; return null; }
    const at = open.pop();
    if (!at || seen.has(at)) continue;
    seen.add(at);
    if (f(at)) return at;
    if (stop?.(at)) continue;
    const from = open.length;
    inside(at, open);
    for (let i = from, j = open.length - 1; i < j; i++, j--) { const t = open[i]; open[i] = open[j]; open[j] = t; }
  }
  return null;
}
// first(v, f, stop) for many questions asked of one value: from the third on,
// what the walk comes to is kept in its order, until any of it is written to.
const ROOM = 2e6;
export function walked(stop) {
  const n = questions++;
  let walks = [];
  let held = 0;
  clears.push(() => { walks = []; held = 0; });
  const walk = (v) => {
    const all = [];
    const before = cut.times;
    first(v, (w) => { all.push(w); w.stood = true; if (w.props) w.props.stood = true; return false; }, stop);
    const over = cut.times > before;
    cut.times = before;
    if (held > ROOM) { for (const a of walks) if (a.near) keep(a, 'near', n, undefined); walks = []; held = 0; }
    held += all.length;
    const a = about(v);
    walks.push(a);
    const had = { at: moves, n: 3, all, over };
    keep(a, 'near', n, had);
    return had;
  };
  return (v, f) => {
    if (!v) return null;
    const a = about(v);
    let had = kept(a.near, n);
    if (!had || had.at !== moves) { had = { at: moves, n: 0, all: null, over: false }; keep(a, 'near', n, had); }
    if (!had.all) { if (++had.n < 3) return first(v, f, stop); had = walk(v); }
    for (const w of had.all) if (f(w)) return w;
    if (had.over) cut.times++;
    return null;
  };
}
// first(v, f, stop) for one question asked of many values that share their
// parts: what was found to hold none of it is not looked into again, until
// something looked into is written to.
// whether: only that there is one is asked, and not which comes first.
export function seeks(f, stop = () => false, whether = false) {
  const n = questions++;
  // What it says of values is kept under a number, and void once it has another.
  let mine = 1;
  let of = era;
  let done = 0;
  const renew = () => { of = era; done = edits.length; mine++; };
  const none = (v) => kept(about(v).sought, n) === mine;
  const held = (v) => { const a = about(v); const i = foundIn(a, n); return i < 0 ? null : a.found[i + 2]; };
  const look = (v) => {
    if (!v || none(v)) return null;
    const had = whether && held(v);
    if (had) return had;
    const asked = mine;
    const seen = new Set();
    const open = [v];
    // Where each came from: a place in the way of values gone into so far.
    const from = [null];
    let way = null;
    let hit = null;
    while (open.length && !hit) {
      const at = open.pop();
      const up = from.pop();
      if (!at || seen.has(at) || none(at)) continue;
      seen.add(at);
      way = { at, up };
      if (f(at)) { hit = at; break; }
      if (stop(at)) continue;
      const start = open.length;
      inside(at, open);
      if (whether) for (let i = start; i < open.length && !hit; i++) if (open[i]) hit = held(open[i]);
      for (let i = start, j = open.length - 1; i < j; i++, j--) { const t = open[i]; open[i] = open[j]; open[j] = t; }
      while (from.length < open.length) from.push(way);
    }
    if (hit) {
      for (; whether && way; way = way.up) stands(way.at, n, hit);
    } else if (asked === mine) for (const w of seen) { keep(w.about, 'sought', n, mine); w.looked = era; if (w.props) w.props.looked = era; }
    return hit;
  };
  // first() gives up in a value too large, and so does this: a hit is only that
  // of v once first() comes to it too.
  const near = (v) => {
    const a = about(v);
    const had = kept(a.near, n);
    if (had?.at === moves) { if (had.over) cut.times++; return had.hit; }
    const before = cut.times;
    const hit = first(v, f, stop);
    const over = cut.times > before;
    // Given up on, it may be come to once what stands before it is less.
    if (whether && !hit) first(v, (w) => { w.stood = true; if (w.props) w.props.stood = true; return false; }, stop);
    if (whether) keep(a, 'near', n, { at: moves, hit, over });
    return hit;
  };
  return (v) => {
    if (of !== era) renew();
    for (; done < edits.length; done++) {
      const at = edits[done];
      const parts = [];
      // Object.assign() gives it other properties, which nothing looked into.
      if (at.props) at.props.looked = era;
      if (at instanceof Map) parts.push(...at.values()); else if (at.k && none(at) && !stop(at)) inside(at, parts);
      // A question this one asks may have begun afresh: what was written is lost.
      if (at.k && none(at) && f(at) || parts.some((w) => look(w)) || of !== era) { renew(); break; }
    }
    heeded = edits.length;
    return look(v) && near(v);
  };
}
// What f notes of everything v holds, kept until any of it is written to.
export function gathered(f, stop = null) {
  const n = questions++;
  return (v) => {
    const a = about(v);
    const at = foundIn(a, n);
    if (at >= 0) return a.found[at + 2];
    const out = [];
    first(v, (w) => { w.stood = true; if (w.props) w.props.stood = true; f(w, out); return false; }, stop);
    find(a, n, out);
    return out;
  };
}
// drizzle(pool, { schema }): every table of the project hangs from the client,
// and so from every query. They say nothing of a request, and thousands of
// parts to look through made a large project's scan slow and its values "too
// large".
function outsideSchema(args, out) {
  for (const a of args ?? []) {
    if (a?.k !== 'obj' || !a.props.has('schema') && !a.props.has('relations')) { out.push(a); continue; }
    for (const [name, p] of a.props) if (name !== 'schema' && name !== 'relations') out.push(p);
    out.push(...a.spread);
  }
}
function inside(v, out) {
  switch (v.k) {
    case 'tpl': for (const p of v.parts) if (typeof p !== 'string') out.push(p); break;
    case 'arr': out.push(...v.items); break;
    case 'obj': out.push(...v.props.values(), ...v.spread); break;
    case 'p': out.push(v.v); break;
    case 'any': for (const a of v.alts) out.push(a.v); break;
    case 'resp': if (v.body) out.push(v.body); break;
    case 'x':
      if (v.recv) out.push(v.recv);
      if (v.call && v.name === 'drizzle') outsideSchema(v.args, out); else if (v.args) out.push(...v.args);
      if (v.deps) out.push(...v.deps);
      if (v.props) out.push(...v.props.values());
      break;
    default:
  }
}

// The names a call or member is reached by, root first: db.insert(t).values(b)
// is [{ name: 'db' }, { name: 'insert', args }, { name: 'values', args }].
export function chain(v) {
  const out = [];
  for (let at = v; at; at = at.recv) {
    if (at.k !== 'x') { out.push({ name: at.name ?? null, v: at }); break; }
    out.push({ name: at.name ?? null, args: at.args ?? null, v: at });
  }
  return out.reverse();
}
export const root = (v) => { let at = v; while (at?.k === 'x' && at.recv) at = at.recv; return at; };
