// What a Firebase rule lets a caller do: one allow condition, or one
// Realtime Database .read or .write, evaluated for one request [S60][S62].
//
// The request is a probe, not a real one: a caller (anonymous, signed in
// anonymously, or a signed-in user who is not the owner), a method, a path,
// and as much of the documents as the question fixes. What the probe leaves
// open is one of:
//   unknown   a value Kerckhoffs cannot know: another document (get(),
//             exists(), root), the document's own fields beyond the owner's,
//             a claim in the sign-in token. A condition that depends on one
//             is unknown, and on a briefed path that is a gap.
//   attacker  what the caller writes: request.resource.data (and a Storage
//             object's metadata) or newData. The caller chooses it, so each
//             field the condition reads is tried with every value in
//             CANDIDATES, and the condition passes when any choice passes.
//   choice    what the caller writes that is not one field (the size or
//             keys of the new data, its content type): any single test of it
//             is one the caller can pass.
// Logic follows the rules language: an error is a value of its own, false
// && error is false, true || error is true, and an allow whose condition
// ends in an error denies [S60]. Function calls nest at most 20 deep, as
// the rules allow [S60].

export class Unknown { constructor(why) { this.why = why; } }
class Err {}
class Choice {}
export const ERROR = new Err();
export const CHOICE = new Choice();
class Ts { constructor(ms) { this.ms = ms; } }
class Dur { constructor(ms) { this.ms = ms; } }
class PathV { constructor(segs) { this.segs = segs; } }
class Ns { constructor(name) { this.name = name; } }
class Need { constructor(field) { this.field = field; } }

// A map: known entries, and for any other key what fallback says (an
// error, as the rules give for a missing key, unless given).
export class FMap {
  constructor(entries = {}, fallback = null, kind = 'concrete') {
    this.entries = new Map(Object.entries(entries));
    this.fallback = fallback;
    this.kind = kind;
  }
  get(k) {
    if (this.entries.has(k)) return this.entries.get(k);
    return this.fallback ? this.fallback(k) : ERROR;
  }
}

// A Realtime Database snapshot: data, newData or root, at a path relative
// to the probe's node (up: it left the node upwards).
class Snap { constructor(kind, rel = [], up = false) { this.kind = kind; this.rel = rel; this.up = up; } }

export const CALLER = 'kerckhoffs-caller';
export const OWNER = 'kerckhoffs-owner';
const CANDIDATES = [CALLER, OWNER, 'kerckhoffs-other', 0, true, null];
const MAX_FIELDS = 4;
const MAX_DEPTH = 20;
// Steps one decision may take, across every assignment it tries: helpers
// that each call the next twice reach 2^20 calls within the depth limit.
const MAX_STEPS = 100000;
class TooLarge extends Error {}
// Values the rules build are bounded too, since a few steps can double a
// string or a list (let b = a + a): past these sizes the result is unknown,
// and a membership test over two lists is too when it would compare more
// than COMPARE_MAX pairs.
const STRING_MAX = 4096;
const LIST_MAX = 1000;
const COMPARE_MAX = 1000000;
const TOO_LARGE = () => new Unknown('it builds a value too large to evaluate');
const bounded = (v) => ((typeof v === 'string' && v.length > STRING_MAX) || (Array.isArray(v) && v.length > LIST_MAX) ? TOO_LARGE() : v);

const special = (v) => v instanceof Unknown || v === ERROR || v === CHOICE;

function logic(v) {
  if (v === true || v === false || special(v)) return v;
  return ERROR;
}
function and(a, b) {
  if (a === false || b === false) return false;
  if (a instanceof Unknown) return a;
  if (b instanceof Unknown) return b;
  if (a === ERROR || b === ERROR) return ERROR;
  if (a === CHOICE || b === CHOICE) return CHOICE;
  return true;
}
function or(a, b) {
  if (a === true || b === true) return true;
  if (a === CHOICE || b === CHOICE) return CHOICE;
  if (a instanceof Unknown) return a;
  if (b instanceof Unknown) return b;
  if (a === ERROR || b === ERROR) return ERROR;
  return false;
}
const not = (v) => (v === true ? false : v === false ? true : v);
// The first special operand, in the order that decides a result.
const firstSpecial = (...vs) => vs.find((v) => v instanceof Unknown) ?? vs.find((v) => v === ERROR) ?? vs.find((v) => v === CHOICE);

function eq(a, b) {
  if (a === b) return true;
  if (a instanceof Ts && b instanceof Ts) return a.ms === b.ms;
  if (a instanceof Dur && b instanceof Dur) return a.ms === b.ms;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => eq(x, b[i]));
  if (a instanceof PathV && b instanceof PathV) return eq(a.segs, b.segs);
  if (a instanceof FMap && b instanceof FMap && a.kind === 'concrete' && b.kind === 'concrete') {
    return a.entries.size === b.entries.size && [...a.entries].every(([k, v]) => b.entries.has(k) && eq(v, b.entries.get(k)));
  }
  return false;
}

function compare(op, a, b) {
  const ok = (typeof a === 'number' && typeof b === 'number') || (typeof a === 'string' && typeof b === 'string');
  const x = ok ? a : (a instanceof Ts && b instanceof Ts) || (a instanceof Dur && b instanceof Dur) ? a.ms : null;
  const y = ok ? b : x === null ? null : b.ms;
  if (x === null) return ERROR;
  return op === '<' ? x < y : op === '<=' ? x <= y : op === '>' ? x > y : x >= y;
}

function typeIs(v, type) {
  switch (type) {
    case 'string': return typeof v === 'string';
    case 'int': return Number.isInteger(v);
    case 'float': return typeof v === 'number' && !Number.isInteger(v);
    case 'number': return typeof v === 'number';
    case 'bool': return typeof v === 'boolean';
    case 'list': case 'set': return Array.isArray(v);
    case 'map': return v instanceof FMap;
    case 'timestamp': return v instanceof Ts;
    case 'duration': return v instanceof Dur;
    case 'path': return v instanceof PathV;
    default: return new Unknown(`it tests for the type ${type}`);
  }
}

// RE2 as the rules use it, whole-string; null when JavaScript cannot read
// it. JavaScript's engine backtracks where RE2 does not, so a pattern that
// could take exponential or high polynomial time on a long string (a
// repeated group, a back-reference, more than three repeats of any kind:
// on a string of 256 characters, a{0,200} costs what a* does) is
// not run, nor is any pattern on a string over 256 characters: the rules
// file is input, and a scan must finish. Not running it makes the result
// unknown, never allowed or denied.
const REGEX_INPUT_MAX = 256;
export function riskyRegex(src) {
  const bare = src.replace(/\\./g, 'x').replace(/\[(?:\\.|[^\]])*\]/g, 'x');
  if (/\\[1-9]/.test(src)) return true;
  if (/\)(?:[*+?]|\{[0-9]+,?[0-9]*\})/.test(bare)) return true;
  return (bare.match(/[*+?]|\{[0-9]+(?:,[0-9]*)?\}/g) ?? []).length > 3;
}
function fullRegex(src, flags = '') {
  if (riskyRegex(src)) return null;
  try { return new RegExp(`^(?:${src})$`, flags.replace(/[^imsu]/g, '')); } catch { return null; }
}

const UNITS = { w: 604800000, d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1, ns: 1e-6 };

// ---- Evaluation ----

// env: { path: Map (wildcards), vars: Map (params, lets), fns: [Map], probe, depth }
function ev(n, env) {
  if (env.budget && ++env.budget.steps > MAX_STEPS) throw new TooLarge();
  switch (n.t) {
    case 'lit': return n.v;
    case 'regex': return { regex: n.src, flags: n.flags };
    case 'list': return n.items.map((x) => ev(x, env));
    case 'map': {
      const m = new FMap();
      for (const [k, v] of n.entries) {
        const key = ev(k, env);
        if (typeof key !== 'string') return special(key) ? key : ERROR;
        m.entries.set(key, ev(v, env));
      }
      return m;
    }
    case 'path': {
      const segs = [];
      for (const p of n.parts) {
        if (typeof p === 'string') { segs.push(p); continue; }
        const v = ev(p, env);
        if (special(v)) return v;
        segs.push(String(v));
      }
      return new PathV(segs);
    }
    case 'id': return lookup(n.name, env);
    case 'member': return member(ev(n.obj, env), n.name, env);
    case 'index': {
      const obj = ev(n.obj, env);
      const idx = ev(n.idx, env);
      if (special(obj)) return obj;
      if (special(idx)) return idx;
      if (Array.isArray(obj)) return Number.isInteger(idx) && idx >= 0 && idx < obj.length ? obj[idx] : ERROR;
      if (obj instanceof FMap && typeof idx === 'string') return obj.get(idx);
      if (obj instanceof PathV && Number.isInteger(idx)) return obj.segs[idx] ?? ERROR;
      return ERROR;
    }
    case 'call': return call(n, env);
    case 'un': {
      const v = ev(n.e, env);
      if (n.op === '!') return not(logic(v));
      if (special(v)) return v;
      return typeof v === 'number' ? -v : ERROR;
    }
    case 'is': {
      const v = ev(n.e, env);
      return special(v) ? v : typeIs(v, n.type);
    }
    case 'cond': {
      const c = logic(ev(n.c, env));
      if (c === true) return ev(n.a, env);
      if (c === false) return ev(n.b, env);
      if (c === CHOICE) return or(logic(ev(n.a, env)), logic(ev(n.b, env)));
      return c;
    }
    case 'bin': return binary(n, env);
    default: return new Unknown('an expression Kerckhoffs does not read');
  }
}

function binary(n, env) {
  if (n.op === '&&') {
    const a = logic(ev(n.l, env));
    if (a === false) return false;
    const b = logic(ev(n.r, env));
    return and(a, b);
  }
  if (n.op === '||') {
    const a = logic(ev(n.l, env));
    if (a === true) return true;
    const b = logic(ev(n.r, env));
    return or(a, b);
  }
  const a = ev(n.l, env);
  const b = ev(n.r, env);
  if (n.op === 'in') {
    if (special(b)) return b;
    if (special(a)) return a;
    if (Array.isArray(b)) return b.some((x) => eq(x, a));
    if (b instanceof FMap) {
      if (b.kind === 'attacker') return CHOICE;
      if (b.entries.has(a)) return true;
      return b.kind === 'concrete' ? false : b.fallback(a) instanceof Unknown ? b.fallback(a) : false;
    }
    return ERROR;
  }
  const s = firstSpecial(a, b);
  if (s) return s;
  switch (n.op) {
    case '==': return eq(a, b);
    case '!=': return !eq(a, b);
    case '<': case '<=': case '>': case '>=': return compare(n.op, a, b);
    case '+':
      if (typeof a === 'number' && typeof b === 'number') return a + b;
      if (typeof a === 'string' && typeof b === 'string') return a.length + b.length > STRING_MAX ? TOO_LARGE() : a + b;
      if (Array.isArray(a) && Array.isArray(b)) return a.length + b.length > LIST_MAX ? TOO_LARGE() : [...a, ...b];
      if (a instanceof Ts && b instanceof Dur) return new Ts(a.ms + b.ms);
      if (a instanceof Dur && b instanceof Ts) return new Ts(a.ms + b.ms);
      if (a instanceof Dur && b instanceof Dur) return new Dur(a.ms + b.ms);
      return ERROR;
    case '-':
      if (typeof a === 'number' && typeof b === 'number') return a - b;
      if (a instanceof Ts && b instanceof Dur) return new Ts(a.ms - b.ms);
      if (a instanceof Ts && b instanceof Ts) return new Dur(a.ms - b.ms);
      return ERROR;
    case '*': return typeof a === 'number' && typeof b === 'number' ? a * b : ERROR;
    case '/': return typeof a === 'number' && typeof b === 'number' && b !== 0 ? a / b : ERROR;
    case '%': return typeof a === 'number' && typeof b === 'number' && b !== 0 ? a % b : ERROR;
    default: return ERROR;
  }
}

function lookup(name, env) {
  if (env.vars.has(name)) return env.vars.get(name);
  if (env.path.has(name)) return env.path.get(name);
  const p = env.probe;
  if (p.service === 'database') {
    if (name === 'auth') return p.auth;
    if (name === 'now') return p.now;
    if (name === 'root') return new Snap('root', [], true);
    if (name === 'data') return new Snap('data');
    if (name === 'newData') return new Snap('newData');
    return new Unknown(`it uses ${name}, which Kerckhoffs does not know`);
  }
  if (name === 'request') return p.request;
  if (name === 'resource') return p.resource;
  if (['timestamp', 'duration', 'math', 'hashing', 'latlng', 'firestore'].includes(name)) return new Ns(name);
  return new Unknown(`it uses ${name}, which Kerckhoffs does not know`);
}

function member(obj, name, env) {
  if (special(obj)) return obj;
  if (obj === null) return ERROR;
  if (obj instanceof FMap) return obj.get(name);
  if (obj instanceof Ns) return new Ns(`${obj.name}.${name}`);
  if (typeof obj === 'string' && name === 'length' && env.probe.service === 'database') return obj.length;
  return ERROR;
}

function call(n, env) {
  if (n.fn.t === 'id') {
    const name = n.fn.name;
    const fn = findFn(name, env);
    if (fn) return invoke(fn, n.args.map((a) => ev(a, env)), env);
    const args = n.args.map((a) => ev(a, env));
    if (['get', 'exists', 'getAfter', 'existsAfter'].includes(name)) return new Unknown(`it reads another document (${name}())`);
    if (name === 'debug') return args[0];
    const s = firstSpecial(...args);
    if (s) return s;
    if (name === 'string') return String(args[0]);
    if (name === 'int') return Number.isFinite(Number(args[0])) ? Math.trunc(Number(args[0])) : ERROR;
    if (name === 'float') return Number.isFinite(Number(args[0])) ? Number(args[0]) : ERROR;
    if (name === 'path') return typeof args[0] === 'string' ? new PathV(args[0].split('/').filter(Boolean)) : ERROR;
    return new Unknown(`it calls ${name}(), which is not defined in the rules Kerckhoffs read`);
  }
  // A method: obj.name(args), or a namespaced function, timestamp.date().
  const recv = ev(n.fn.obj, env);
  const args = n.args.map((a) => ev(a, env));
  if (recv instanceof Ns) return namespaced(`${recv.name}.${n.fn.name}`, args);
  if (special(recv)) return recv;
  if (recv === null) return ERROR;
  return method(recv, n.fn.name, args, env);
}

function findFn(name, env) {
  for (let i = env.fns.length - 1; i >= 0; i--) if (env.fns[i].has(name)) return env.fns[i].get(name);
  return null;
}

function invoke(fn, args, env) {
  if (env.depth >= MAX_DEPTH) return new Unknown('its function calls nest deeper than the rules allow');
  if (args.length !== fn.params.length) return ERROR;
  const inner = { ...env, vars: new Map(fn.params.map((p, i) => [p, args[i]])), depth: env.depth + 1 };
  for (const l of fn.lets) inner.vars.set(l.name, ev(l.expr, inner));
  return ev(fn.ret, inner);
}

function namespaced(name, args) {
  const s = firstSpecial(...args);
  if (s) return s;
  switch (name) {
    case 'timestamp.date': return args.length === 3 && args.every(Number.isInteger) ? new Ts(Date.UTC(args[0], args[1] - 1, args[2])) : ERROR;
    case 'timestamp.value': return typeof args[0] === 'number' ? new Ts(args[0]) : ERROR;
    case 'duration.value': return typeof args[0] === 'number' && UNITS[args[1]] ? new Dur(args[0] * UNITS[args[1]]) : ERROR;
    case 'duration.time': return args.length === 4 && args.every((x) => typeof x === 'number') ? new Dur(args[0] * 3600000 + args[1] * 60000 + args[2] * 1000 + args[3] / 1e6) : ERROR;
    case 'math.abs': return typeof args[0] === 'number' ? Math.abs(args[0]) : ERROR;
    case 'math.ceil': return typeof args[0] === 'number' ? Math.ceil(args[0]) : ERROR;
    case 'math.floor': return typeof args[0] === 'number' ? Math.floor(args[0]) : ERROR;
    case 'math.round': return typeof args[0] === 'number' ? Math.round(args[0]) : ERROR;
    // Storage rules reading Firestore: another document, as get() is.
    case 'firestore.get': case 'firestore.exists': return new Unknown(`it reads a Firestore document (${name}())`);
    default: return new Unknown(`it calls ${name}()`);
  }
}

function method(recv, name, args, env) {
  if (recv instanceof Snap) return snapshot(recv, name, args, env);
  if (recv instanceof FMap) {
    if (recv.kind === 'attacker') return name === 'get' && typeof args[0] === 'string' ? recv.get(args[0]) : CHOICE;
    if (recv.kind === 'unknown') return name === 'get' && typeof args[0] === 'string' ? recv.get(args[0]) : new Unknown(`it calls ${name}() on data Kerckhoffs cannot know`);
    if (name === 'keys') return [...recv.entries.keys()];
    if (name === 'values') return [...recv.entries.values()];
    if (name === 'size') return recv.entries.size;
    if (name === 'get') return recv.entries.has(args[0]) ? recv.entries.get(args[0]) : args[1];
    return new Unknown(`it calls ${name}() on a map`);
  }
  const s = firstSpecial(...args);
  if (s) return s;
  if (typeof recv === 'string') {
    switch (name) {
      case 'size': return recv.length;
      case 'lower': case 'toLowerCase': return recv.toLowerCase();
      case 'upper': case 'toUpperCase': return recv.toUpperCase();
      case 'trim': return recv.trim();
      case 'split': return typeof args[0] === 'string' ? bounded(recv.split(args[0])) : ERROR;
      case 'contains': return typeof args[0] === 'string' ? recv.includes(args[0]) : ERROR;
      case 'beginsWith': return typeof args[0] === 'string' ? recv.startsWith(args[0]) : ERROR;
      case 'endsWith': return typeof args[0] === 'string' ? recv.endsWith(args[0]) : ERROR;
      case 'matches': {
        const re = typeof args[0] === 'string' ? fullRegex(args[0]) : args[0]?.regex !== undefined ? fullRegex(args[0].regex, args[0].flags) : null;
        if (recv.length > REGEX_INPUT_MAX) return new Unknown('it matches a regular expression against a long string');
        return re ? re.test(recv) : new Unknown('it uses a regular expression Kerckhoffs cannot read or does not run');
      }
      default: return new Unknown(`it calls ${name}() on a string`);
    }
  }
  if (Array.isArray(recv)) {
    const list = Array.isArray(args[0]) ? args[0] : null;
    if (list && recv.length * list.length > COMPARE_MAX) return new Unknown('it compares lists too large to evaluate');
    switch (name) {
      case 'size': return recv.length;
      case 'hasAny': return list ? list.some((x) => recv.some((y) => eq(x, y))) : ERROR;
      case 'hasAll': return list ? list.every((x) => recv.some((y) => eq(x, y))) : ERROR;
      case 'hasOnly': return list ? recv.every((x) => list.some((y) => eq(x, y))) : ERROR;
      case 'toSet': return recv;
      case 'join': {
        if (!recv.every((x) => typeof x === 'string') || (args[0] !== undefined && typeof args[0] !== 'string')) return ERROR;
        const sep = args[0] ?? '';
        if (recv.reduce((t, x) => t + x.length, 0) + sep.length * recv.length > STRING_MAX) return TOO_LARGE();
        return recv.join(sep);
      }
      default: return new Unknown(`it calls ${name}() on a list`);
    }
  }
  if (recv instanceof Ts) {
    const d = new Date(recv.ms);
    switch (name) {
      case 'toMillis': return recv.ms;
      case 'year': return d.getUTCFullYear();
      case 'month': return d.getUTCMonth() + 1;
      case 'day': return d.getUTCDate();
      default: return new Unknown(`it calls ${name}() on a time`);
    }
  }
  if (recv instanceof Dur && name === 'seconds') return Math.trunc(recv.ms / 1000);
  return new Unknown(`it calls ${name}()`);
}

// Realtime Database snapshots: what the probe fixes of data and newData.
function snapshot(s, name, args, env) {
  const p = env.probe;
  const arg = args[0];
  if (special(arg)) return arg;
  switch (name) {
    case 'child': return typeof arg === 'string' ? new Snap(s.kind, [...s.rel, ...arg.split('/').filter(Boolean)], s.up) : ERROR;
    case 'parent': return new Snap(s.kind, s.rel.slice(0, -1), s.up || !s.rel.length);
    case 'val': {
      if (s.kind === 'root' || s.up) return new Unknown('it reads data at another path');
      if (s.kind === 'data') {
        if (s.rel.length === 1) return p.data.get(s.rel[0]);
        return p.data.kind === 'attacker' ? CHOICE : new Unknown(`it depends on the stored data (data${s.rel.map((x) => `.child('${x}')`).join('')})`);
      }
      return s.rel.length === 1 ? p.newData.get(s.rel[0]) : CHOICE;
    }
    case 'exists':
      if (s.kind === 'root' || s.up) return new Unknown('it reads data at another path');
      if (s.kind === 'data') return s.rel.length ? new Unknown('it depends on the stored data') : p.dataExists;
      return CHOICE;
    default:
      if (s.kind === 'newData' && !s.up) return CHOICE;
      return new Unknown(s.kind === 'data' && !s.up ? 'it depends on the stored data' : 'it reads data at another path');
  }
}

// ---- Probes ----

// The sign-in a caller has: null for anonymous; for an anonymous sign-in, a
// token whose provider is anonymous; for anyone else, a token whose claims
// are unknown.
function authOf(caller, service) {
  if (caller === 'anonymous') return null;
  const token = caller === 'anonymous-sign-in'
    ? new FMap({ firebase: new FMap({ sign_in_provider: 'anonymous', identities: new FMap() }), sub: CALLER, uid: CALLER, provider_id: 'anonymous' })
    : new FMap({}, (k) => new Unknown(`it trusts the sign-in token's ${k} claim, which Kerckhoffs cannot know`), 'unknown');
  return new FMap(service === 'database' ? { uid: CALLER, token, provider: caller === 'anonymous-sign-in' ? 'anonymous' : new Unknown('it trusts the sign-in provider') } : { uid: CALLER, token });
}

// What the caller writes: chosen field by field (fixed fields excepted).
function attackerMap(assign, fixed, prefix = '') {
  return new FMap({}, (k) => {
    const key = `${prefix}${k}`;
    if (fixed.has(key)) return fixed.get(key);
    if (assign.has(key)) return assign.get(key);
    if (assign.size >= MAX_FIELDS) return CHOICE;
    throw new Need(key);
  }, 'attacker');
}

function knownMap(known, what) {
  return new FMap(Object.fromEntries(known), (k) => new Unknown(`it depends on the ${what}'s own ${k} field`), 'unknown');
}

// probe: { service, path: [segments], vars: Map, method, caller, now (ms),
//   existing: Map of the stored document's known fields, ANY when the
//   question is whether any stored document lets the caller through (its
//   fields are then tried like the caller's own), or null when the method
//   creates it; fixed: Map of fields the caller's new data must have }
export const ANY = 'any';
const storedMap = (probe, assign, fixed, what) => (probe.existing === ANY ? attackerMap(assign, fixed, 'stored.') : knownMap(probe.existing, what));
function envOf(probe, assign, fns) {
  const writes = ['create', 'update', 'write'].includes(probe.method);
  const fixed = probe.fixed ?? new Map();
  const auth = authOf(probe.caller, probe.service);
  if (probe.service === 'database') {
    const p = {
      service: 'database', auth, now: probe.now,
      data: probe.existing === null ? knownMap(new Map(), 'stored data') : storedMap(probe, assign, fixed, 'stored data'), dataExists: probe.existing !== null,
      newData: attackerMap(assign, fixed),
    };
    return { path: probe.vars, vars: new Map(), fns, probe: p, depth: 0 };
  }
  const name = new PathV(probe.path);
  let incoming = null;
  if (writes) {
    incoming = probe.service === 'storage'
      ? new FMap({ name: probe.path.slice(3).join('/'), bucket: probe.path[1], metadata: attackerMap(assign, fixed, 'metadata.') }, () => CHOICE)
      : new FMap({ data: attackerMap(assign, fixed), id: probe.path.at(-1), __name__: name });
  }
  let resource = null;
  if (probe.existing) {
    resource = probe.service === 'storage'
      ? new FMap({ name: probe.path.slice(3).join('/'), bucket: probe.path[1], metadata: storedMap(probe, assign, fixed, 'object metadata') }, (k) => (probe.existing === ANY ? CHOICE : new Unknown(`it depends on the stored object's ${k}`)), probe.existing === ANY ? 'attacker' : 'unknown')
      : new FMap({ data: storedMap(probe, assign, fixed, 'document'), id: probe.path.at(-1), __name__: name });
  }
  const request = new FMap({
    auth, time: new Ts(probe.now), method: probe.method, path: name, resource: incoming,
    query: new FMap({}, () => new Unknown('it depends on the query'), 'unknown'),
  });
  return { path: probe.vars, vars: new Map(), fns, probe: { service: probe.service, request, resource }, depth: 0 };
}

// Whether a condition (null: no condition, so it grants) lets the probe's
// caller through: { verdict: 'allow' | 'deny' | 'unknown', why? }. fns is
// the scope chain of functions visible where the condition is written.
export function decide(cond, probe, fns = []) {
  if (cond === null) return { verdict: 'allow' };
  const budget = { steps: 0 };
  const go = (assign) => {
    try {
      const v = logic(ev(cond, { ...envOf(probe, assign, fns), budget }));
      if (v === true || v === CHOICE) return { verdict: 'allow' };
      if (v instanceof Unknown) return { verdict: 'unknown', why: v.why };
      return { verdict: 'deny' };
    } catch (e) {
      if (!(e instanceof Need)) throw e;
      let unknown = null;
      for (const c of CANDIDATES) {
        const r = go(new Map(assign).set(e.field, c));
        if (r.verdict === 'allow') return r;
        if (r.verdict === 'unknown') unknown ??= r;
      }
      return unknown ?? { verdict: 'deny' };
    }
  };
  try { return go(new Map()); } catch (e) {
    if (e instanceof TooLarge) return { verdict: 'unknown', why: 'it takes too many steps to evaluate' };
    throw e;
  }
}

// The test-mode date a condition compares the request time with, as
// YYYY-MM-DD, or null: request.time < timestamp.date(y, m, d) (Firestore
// and Storage) or now < <milliseconds> (Realtime Database), either way round.
export function testModeDate(cond) {
  let found = null;
  const isNow = (n) => (n.t === 'member' && n.name === 'time' && n.obj.t === 'id' && n.obj.name === 'request') || (n.t === 'id' && n.name === 'now');
  const dateOf = (n) => {
    if (n.t === 'lit' && typeof n.v === 'number') return n.v;
    if (n.t === 'call' && n.fn.t === 'member' && n.fn.name === 'date' && n.fn.obj.t === 'id' && n.fn.obj.name === 'timestamp' && n.args.length === 3 && n.args.every((a) => a.t === 'lit' && Number.isInteger(a.v))) return Date.UTC(n.args[0].v, n.args[1].v - 1, n.args[2].v);
    return null;
  };
  const visit = (n) => {
    if (!n || typeof n !== 'object' || found) return;
    if (n.t === 'bin' && ['<', '<='].includes(n.op) && isNow(n.l) && dateOf(n.r) !== null) found = dateOf(n.r);
    else if (n.t === 'bin' && ['>', '>='].includes(n.op) && isNow(n.r) && dateOf(n.l) !== null) found = dateOf(n.l);
    for (const v of Object.values(n)) if (v && typeof v === 'object') (Array.isArray(v) ? v.forEach(visit) : visit(v));
  };
  visit(cond);
  return found === null ? null : new Date(found).toISOString().slice(0, 10);
}
