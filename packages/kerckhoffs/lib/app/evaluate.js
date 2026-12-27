// Runs a project's modules far enough to know what they build, and then a
// request through what they built, with values it cannot know left open
// (lib/app/values.js). It reads; nothing of the project is executed.
//
// A branch whose condition is not known is run both ways. Each way keeps
// what its condition says (facts), and after it only what holds both ways is
// kept, so "the caller was checked before this write" is read off the facts
// at the write. A way that returns or throws drops out: what follows an
// if (!user) return holds a user.
//
// What it cannot follow is a value with why, and lost() records it: the
// caller must not read silence as safety.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFile } from '../parse.js';
import { describe } from '../isolate.js';
import { projectOf } from '../refs.js';
import { setUpAs, standing, touched, afresh, seeks, untimely, holdsAny, reaches, chain, slot, slots, inOrder, ignored, ofKey, ofEach, con, UNDEF, NULL, x, nat, obj, arr, promise, settled, any, alts, NONE, fact, first, union, meet, meetAll, truth, text, isStr, idOf, within, now, born, could, nodeId, shape, SIGN_IN, waited, ALTS } from './values.js';
import { asJson, globals, methodOf } from './builtins.js';
import { hold, maybeFact, specOf, WORKS_OUT } from './known.js';
import { byDefault } from './switched.js';

// One route, and a whole scan: a route past either is not judged, and named.
const STEPS = 150000;
const ALL = 5000000;
// Set by a test runner alone.
const RUNNER = /^(?:is_?)?(?:VITEST|JEST|JEST_WORKER_ID)$/i;
const byRunner = (v) => v?.k === 'x' && RUNNER.test(v.name ?? '') && (!!v.recv?.env || v.recv?.name === 'process.env' || v.recv?.name === 'env');
const MODE = /^(?:NODE_ENV|APP_ENV|ENV|ENVIRONMENT|VERCEL_ENV|DEPLOY_ENV)$/;
const DEPTH = 60;
const LOOP = 2000;
// What one loop of a request may take before the rest of it is one more pass.
const ROUNDS = 2000;

// A throw in the code being read, or a path that ends the program.
const returnsIn = (n) => !!n && typeof n === 'object' && (Array.isArray(n) ? n.some(returnsIn) : n.type === 'ReturnStatement' || !/Function|ObjectMethod|ClassBody/.test(n.type ?? '') && Object.entries(n).some(([k, w]) => k !== 'loc' && w && typeof w === 'object' && returnsIn(w)));
// What was written to each place, in turn: [[place, Map { key: [write] }]].
const byPlace = (writes) => {
  const out = new Map();
  for (const w of writes) { if (!out.has(w.at)) out.set(w.at, new Map()); const at = out.get(w.at); if (!at.has(w.key)) at.set(w.key, []); if (!at.get(w.key).some((q) => q.v === w.v)) at.get(w.key).push(w); }
  return out;
};
// A fact in words: what a second round says of a row it read anew.
const said = (f) => (f.is ? f.key : `${(f.eq ?? [f.v ?? f.inst]).map((v) => shape(v)).sort().join('=')}:${f.t}`);
// findUnique({ select: { price: true } }), whose row has a price.
const picks = (v, k) => v.k === 'x' && chain(v).some((l) => (l.args ?? []).some((a) => { const o = a.k === 'obj' && settled(a.props.get('select') ?? UNDEF); return !!o && o.k === 'obj' && settled(o.props.get(k) ?? UNDEF).v === true; }));

const CHECKS_TOKEN = /^(?:jsonwebtoken|jose|fast-jwt|hono\/(?:utils\/)?jwt(?:\/.*)?)$/;
// Services.one, limits[name]: what a class or a table holds, by its name.
const heldAs = (n) => (n.computed ? `[${n.object?.name ?? n.object?.property?.name}]` : n.property?.name ?? `#${n.property?.id?.name}`);
const tests = new WeakMap();
// What a function asks for before it goes on, by the same names.
function testedIn(f) {
  if (!f) return new Set();
  if (!tests.has(f)) {
    const out = new Set();
    tests.set(f, out);
    const open = [[f, false]];
    while (open.length) {
      const [n, asked] = open.pop();
      if (asked && /^(?:Optional)?MemberExpression$/.test(n.type)) out.add(heldAs(n));
      for (const [k, c] of Object.entries(n)) if (k !== 'loc' && c && typeof c === 'object') for (const q of Array.isArray(c) ? c : [c]) if (q?.type) open.push([q, asked || k === 'test']);
    }
  }
  return tests.get(f);
}

export class Thrown { constructor(v) { this.v = v; } }
// The reading was stopped: too much to follow.
// What a wrapper is asked with, and what it calls for the answer.
const WRAPS = /^(?:memoize\w*|p-?memoize|pMemoize|cache|debounce|throttle|wrap|DataLoader|CircuitBreaker|unstable_cache)$/i;
const GETS = /^(?:fetchMethod|getFreshValue|loader|load|fn|run|execute|resolver|batchLoadFn)$/;
const ASKED = /^(?:fire|load|loadMany|fetch|forceFetch|get|getOrSet|run|execute|exec|call|request)$/;
export class Spent { constructor(why) { this.why = why; } }

const wrapped = { TSAsExpression: 1, TSSatisfiesExpression: 1, TSNonNullExpression: 1, TSTypeAssertion: 1, TSInstantiationExpression: 1, TypeCastExpression: 1, ParenthesizedExpression: 1 };
export const bare = (n) => { while (n && wrapped[n.type]) n = n.expression; return n; };

// 'userId' in session: null when the value may have more than is seen of it.
const OF_RESPONSE = /^(?:status|ok|headers|body|json|text|blob|clone|arrayBuffer|formData|bytes|url|type|redirected|statusText|bodyUsed)$/;
const hasKey = (v, key) => (v.k === 'obj' ? v.props.has(key) || (v.spread.length || v.foreign || v.cls ? null : false) : v.k === 'resp' ? OF_RESPONSE.test(key) : null);
// What gives back a session, or null, as a promise already waited for.
const SESSIONS = /^(?:getSession|auth|getServerSession)$/;
// What picks an object's fields or puts two together: which are left is not known.
const REMAKES = /^(?:merge|omit|pick|defaults|assign|extend|set|update|unset|mapKeys|mapValues|invert)/;
const PIPES = /^(?:remeda|ramda|lodash(?:[-./].*)?|es-toolkit(?:\/.*)?|@mobily\/ts-belt|fp-ts\/(?:lib\/)?function)$/;
const isZero = (v) => v?.k === 'c' && v.v === 0;
const propsOf = (o) => Object.assign(new Map(), { of: o });
// problems.length === 0, problems being the items that failed a test: what
// that says of each item, and of the list.
const leftOver = (v) => {
  const list = v?.k === 'x' && v.name === 'length' ? v.recv ?? v.deps?.[0] : null;
  // Each is there only where something was wrong, and none of them is.
  if (list?.k === 'arr' && !list.open && list.items.length && list.items.every((i) => i.slot)) return [...list.items.flatMap((i) => i.alts.filter((a) => a.v === UNDEF)).reduce((all, a) => union(all, a.facts), NONE)];
  if (!list?.without) return null;
  const held = [...list.without];
  return [...held.filter(ofEach), fact({ is: 'each', how: `each:${idOf(list.list)}:${held.map((f) => f.key).join()}`, list: list.list, held })];
};
// Servers of tools, or of a schema, that run what they were given at start.
const SERVES = /^(?:@modelcontextprotocol\/|@hono\/mcp|mcp-handler|fastmcp|graphql-yoga|@apollo\/server|@hono\/graphql-server|graphql(?:\/|$)|@graphql-tools\/|@as-integrations\/)/;
const functionsIn = (v, depth = 0) => { const s = settled(v); return s?.k === 'fn' ? [s] : depth > 5 ? [] : s?.k === 'obj' ? [...s.props.values()].flatMap((w) => functionsIn(w, depth + 1)) : s?.k === 'arr' ? s.items.flatMap((w) => functionsIn(w, depth + 1)) : []; };
const fromCaller = reaches((v) => !!v.src);
const hasSource = reaches((v) => !!v.src);
const nameless = seeks((w) => w.ofAll);
// A field's name; a symbol is one by itself.
const nameOf = (key) => (key.k === 'c' ? String(key.v) : key.symbol ?? null);
let scopes = 0;
// A variable whose block has ended, and that nothing made there can name: what
// was written to it need not be carried out of every branch it stood in.
const gone = (at) => !!at.lives && at.lives.over && !at.lives.held;
// Stands for them where something was written, or one was made: that it was is
// still asked.
const NOWHERE = { born: Infinity, v: undefined };
class Env {
  constructor(parent) { this.n = ++scopes; this.vars = born(new Map()); this.parent = parent; this.held = false; this.over = false; }
  // Named by a function or a class made in it, which may run when it is over.
  hold() { for (let e = this; e && !e.held; e = e.parent) e.held = true; }
  find(name) { for (let e = this; e; e = e.parent) { const c = e.vars.get(name); if (c) return c; } return null; }
}

// A condition the running code stands in. How it was reached is a text of every
// call on the way: asked only of what adds a route or a middleware, which few
// branches of a request do.
class Cond {
  constructor(ev, more) { Object.assign(this, more); this.ev = ev; this.stack = ev.trace ? [...ev.stack] : null; this.said = ev.trace ? undefined : ev.way()?.key ?? null; }
  get way() { return this.said === undefined ? (this.said = this.ev.way(this.stack)?.key ?? null) : this.said; }
}

const asksAgain = new WeakMap();
function setsWhatItAsks(s) {
  if (!s.test) return false;
  if (asksAgain.has(s)) return asksAgain.get(s);
  const names = (n, out, only) => {
    if (!n || typeof n !== 'object') return out;
    if (Array.isArray(n)) { for (const q of n) names(q, out, only); return out; }
    if (only) { if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier') out.add(n.left.name); } else if (n.type === 'Identifier') out.add(n.name);
    for (const k in n) if (k !== 'loc' && k !== 'type') names(n[k], out, only);
    return out;
  };
  const asked = names(s.test, new Set(), false);
  const set = names([s.body, s.update], new Set(), true);
  const does = [...asked].some((k) => set.has(k));
  asksAgain.set(s, does);
  return does;
}

export class Evaluator {
  // framework: { construct, call, member, set, ... }: see lib/app/hono.js.
  constructor(root, modules, framework) {
    this.root = root;
    this.modules = modules;
    this.fw = framework;
    this.tries = 0;
    this.files = new Map();
    this.moving = new Map();
    this.forIts = new Set();
    this.caught = 0;
    this.supers = [];
    this.tests = 0;
    this.changed = new WeakSet();
    this.globals = globals(this);
    // A part of Math or JSON that is not modelled is unknown, not missing.
    for (const [name, v] of this.globals) if (v.k === 'obj') v.foreign ??= { name };
    this.facts = NONE;
    this.trail = [];
    // Names what the trail says was made. Nothing is kept in it.
    this.births = Object.assign(new Map(), { born: Infinity });
    this.conds = [];
    this.stack = [];
    this.frames = [];
    // How many branches, loops and tries the running code stands in.
    this.nest = 0;
    // Loops that were followed for one round only, in words.
    // What was read in part: a place, and in words what is not known for it.
    this.short = new Set();
    this.steps = 0;
    this.total = 0;
    // Where many routes run what all of them share, and it is too much, the
    // rest get less, so that the small ones among them are still reached.
    this.outrun = 0;
    this.building = 0;
    this.trace = null;
    this.ran = new Set();
    // Of the building: how often it did something with an app, and the
    // functions that took most of what a statement may take and did not.
    this.apps = 0;
    this.endless = new Set();
    this.unparsed = new Map();
    this.later = [];
    this.calls = new Map();
    this.builtAt = 0;
    this.dirty = false;
    // How often anything asked which request it is in.
    this.asks = 0;
  }

  cut(map, key) { touched(map); this.changed.add(map); this.trail.push({ map, key, had: map.has(key), old: map.get(key) }); map.delete(key); }
  put(map, key, v) { touched(map); this.attempt(map, key, v); this.changed.add(map); if (this.trace && !map.asked && !(map.born > this.trace.at)) this.dirty = true; this.trail.push({ map, key, had: map.has(key), old: map.get(key) }); map.set(key, v); }
  // try { user = decode(token); await verify(token) }: written, and then thrown.
  attempt(at, key, v) { if (this.attempts && !this.joining && v?.k && this.trace) this.attempts.push({ at, key, v, facts: this.facts, events: this.trace.events.length, raised: this.trace.raised?.length ?? 0 }); }
  field(o, key, v) { touched(o); this.attempt(o, key, v); this.changed.add(o); if (this.trace && !(o.born > this.trace.at)) this.dirty = true; this.trail.push({ o, key, old: o[key] }); o[key] = v; }
  // Made on this way: a way that left before never had it.
  begun(at) { if (this.trace || this.conds.length) { this.trail.push({ map: this.births, key: at }); } return at; }
  undo(mark) {
    while (this.trail.length > mark) {
      const t = this.trail.pop();
      if (t.map === this.births) continue;
      touched(t.o ?? t.map);
      if (t.o) t.o[t.key] = t.old;
      else if (t.had) t.map.set(t.key, t.old);
      else t.map.delete(t.key);
    }
  }
  // Takes back what was written from one mark to another, and keeps what came after.
  lift(from, to) {
    for (let i = to - 1; i >= from; i--) {
      const t = this.trail[i];
      if (t.map === this.births) continue;
      const later = this.trail.slice(to).find((w) => (t.o ? w.o === t.o : w.map === t.map) && w.key === t.key);
      if (later) { later.old = t.old; later.had = t.had; continue; }
      touched(t.o ?? t.map);
      if (t.o) t.o[t.key] = t.old;
      else if (t.had) t.map.set(t.key, t.old);
      else t.map.delete(t.key);
    }
    this.trail.splice(from, to - from);
  }
  // What was written since mark: [{ map | o, key, v }], the last of each.
  written(mark) {
    const out = new Map();
    for (let i = mark; i < this.trail.length; i++) {
      const t = this.trail[i];
      const made = t.map === this.births;
      const over = gone(made ? t.key : t.o ?? t.map);
      const at = over && !made ? NOWHERE : t.o ?? t.map;
      if (!out.has(at)) out.set(at, new Map());
      if (made) out.get(at).set(over ? NOWHERE : t.key, { t, v: true });
      else if (over) out.get(at).set('v', { t, v: undefined });
      else out.get(at).set(t.key, { t, v: t.o ? t.o[t.key] : t.map.get(t.key) });
    }
    return out;
  }
  // One way alone, and the state is still what it left: what join() would do
  // by undoing it all and writing it again.
  tidy(mark) {
    const { trail } = this;
    const twice = new Set();
    let to = mark;
    let [wrote, made] = [false, false];
    for (let i = mark; i < trail.length; i++) {
      const t = trail[i];
      if (t.o === NOWHERE || t.o && gone(t.o)) { wrote = true; continue; }
      if (t.map === this.births && (t.key === NOWHERE || gone(t.key))) { made = true; continue; }
      if (this.trace && t.key === 'items' && t.o?.k === 'arr') twice.add(t.o);
      trail[to++] = t;
    }
    trail.length = to;
    if (wrote) trail.push({ o: NOWHERE, key: 'v', old: undefined });
    if (made) this.begun(NOWHERE);
    this.joining = true;
    for (const o of twice) { const items = [...new Set(o.items)]; if (items.length < o.items.length) this.field(o, 'items', items); }
    this.joining = false;
  }
  now(at, key) { return at instanceof Map ? at.get(key) : at[key]; }
  // Leaves the state that holds if any of ways happened: [{ writes, facts }].
  join(mark, every) {
    this.undo(mark);
    const ways = this.trace ? byDefault(every) : every;
    this.facts = meetAll(ways.map((w) => w.facts));
    const all = new Map();
    const born = ways.map((w) => w.writes.get(this.births));
    for (const w of ways) for (let [at, m] of w.writes) { if (gone(at)) at = NOWHERE; if (!all.has(at)) all.set(at, new Set()); for (const k of m.keys()) all.get(at).add(at === NOWHERE ? 'v' : k); }
    for (const at of new Set([...all.get(this.births) ?? []].map((q) => (gone(q) ? NOWHERE : q)))) this.begun(at);
    all.delete(this.births);
    for (const [at, keys] of all) for (const key of keys) {
      const had = born.some((b) => b?.has(at)) ? ways.filter((_, i) => born[i]?.has(at)) : ways;
      const vals = had.map((w) => { const hit = w.writes.get(at)?.get(key); return { v: hit ? hit.v : this.now(at, key) ?? this.unset(at, key), facts: w.facts }; });
      const v = this.trace && key === 'items' && at.k === 'arr' ? this.grown(vals) : this.either(vals);
      // Put in and taken out again, whichever way was gone.
      if (v === undefined && at instanceof Map) { if (at.has(key)) this.cut(at, key); continue; }
      this.joining = true;
      if (at instanceof Map) this.put(at, key, v); else this.field(at, key, v);
      this.joining = false;
    }
  }
  // if (!body.quantity) body.quantity = 1: on the other way it is still what
  // was sent.
  unset(at, key) { return this.trace && at.of?.k === 'x' && at instanceof Map && key !== '[]' ? this.member(at.of, key) : undefined; }
  // if (bad) errors.push('...'): there on one way, and not on the other.
  grown(vals) {
    const all = [...new Set(vals.flatMap((b) => b.v))];
    return all.map((i) => { const on = vals.filter((b) => b.v.includes(i)); return on.length === vals.length ? i : slot(i, meetAll(on.map((b) => b.facts)), meetAll(vals.filter((b) => !on.includes(b)).map((b) => b.facts))); });
  }
  either(vals) {
    const [a] = vals;
    if (vals.every((b) => b.v === a.v)) return a.v;
    // Lists only grow: what either way added is kept, once.
    if (vals.some((b) => Array.isArray(b.v))) return [...new Set(vals.flatMap((b) => b.v ?? []))];
    // A list or a Map that one way added to in a manner not known stays open.
    if (vals.some((b) => b.v === true)) return true;
    if (vals.some((b) => b.v !== undefined && b.v !== null && !b.v?.k)) return vals.at(-1).v;
    const v = any(vals.map((b) => ({ v: b.v?.k ? b.v : UNDEF, facts: b.facts })));
    return this.trace && v.k === 'any' && vals.some((b) => !b.v?.k) ? { ...v, slot: true } : v;
  }

  raise(v, s) {
    if (this.trace) for (const { v: o } of alts(settled(v))) { if (o.k === 'obj') { o.flung = new Map(o.props); o.flungAt ??= this.trace.events.length; } (this.trace.raised ??= []).push({ index: this.trace.events.length, node: s, v: o, cls: o.cls ?? null, message: o.k === 'obj' ? settled(this.member(o, 'message', s, true)) : null, said: ((q) => (q === o ? null : q))(asJson(this, o, s)), held: o.k === 'obj' ? [...o.props] : [], facts: this.facts }); }
  }
  // reject(err): thrown where the promise is waited for.
  rejects(v, node) {
    if (!this.trace) return;
    this.raise(v, node);
    if (!this.tries) { const w = settled(v); this.emit('throw', node, { v: w, ...(w.file ? { file: w.file, line: w.line, column: w.column } : {}) }); }
  }

  // Runs the ways that are possible: [{ facts, run, label }]. Returns each
  // one's result; a way that leaves (a completion, or a throw) does not count
  // in the state that follows.
  ways(list, label = null, sigs = []) {
    const mark = this.trail.length;
    const facts = this.facts;
    const done = [];
    const test = label ? ++this.tests : 0;
    const thrown = [];
    const depth = this.conds.length;
    const { nest } = this;
    const within = this.frames.length;
    let stays = false;
    try {
      for (const [i, w] of list.entries()) {
        this.nest = nest + 1;
        this.conds.length = depth;
        if (label) this.conds.push(new Cond(this, { text: label, file: this.file, i, n: list.length, test, sig: sigs[i] }));
        this.facts = w.facts ? union(facts, w.facts) : facts;
        w.enter?.();
        let r;
        let threw = false;
        try { r = w.run ? w.run() : null; } catch (e) {
          if (!(e instanceof Thrown)) throw e;
          threw = true;
          this.frames.length = within;
          // What was put into it on this way is undone below.
          if (e.v?.k === 'obj' && e.v.cls) e.v = { ...e.v, props: new Map(e.v.props) };
          thrown.push(e);
        }
        const left = threw || !!r?.done;
        // The last way, and the only one that goes on.
        stays = !left && i === list.length - 1 && !thrown.length && done.every((d) => d.left);
        done.push({ r, threw, v: threw ? thrown.at(-1).v : null, facts: this.facts, writes: left || stays ? null : this.written(mark), left });
        if (!stays) this.undo(mark);
      }
    } finally { this.conds.length = depth; this.nest = nest; }
    const on = done.filter((d) => !d.left);
    this.facts = facts;
    // if (limited) throw ...: a refusal on one way only, which nothing else
    // here will report, whether the others go on or have answered.
    if (this.trace && !this.tries && !done.every((d) => d.threw)) for (const d of done) if (d.threw) { const v = settled(d.v); this.emit('throw', null, { v, facts: d.facts, ...(v.file ? { file: v.file, line: v.line, column: v.column } : {}) }); this.trace.thrown?.(v, d.facts); }
    if (stays) { this.facts = on[0].facts; this.tidy(mark); } else if (on.length) this.join(mark, on);
    else if (done.every((d) => d.threw)) throw thrown[0];
    // What follows runs only when the way that left was not taken.
    if (label && on.length && done.some((d) => d.r?.done && d.r.done !== 'throw')) { const i = done.findIndex((d) => !d.left); this.conds.push(new Cond(this, { text: label, file: this.file, i, n: list.length, test, sig: sigs[i] })); }
    return done;
  }

  tick(node) {
    if (++this.total > ALL && this.trace) throw new Spent('the project is too large to follow every route, and this one was past the limit');
    if (!this.trace) this.building++;
    // Many statements that each take long to run are cut shorter and shorter.
    const most = this.trace ? (this.outrun < 8 ? STEPS : STEPS / 5) : this.building < ALL / 4 ? STEPS : this.building < ALL / 2 ? STEPS / 10 : STEPS / 100;
    if (++this.steps > most) { if (this.trace) this.outrun++; throw new Spent(`too much to follow from line ${node?.loc?.start.line ?? '?'}`); }
  }
  get file() { return this.stack.at(-1)?.mod.file ?? null; }
  at(node) { return { file: node?.file ?? this.file, line: node?.loc?.start.line ?? 1, column: (node?.loc?.start.column ?? 0) + 1 }; }
  // What v holds now. An event outlives the trace, and every write is undone
  // when that ends, so an object filled in step by step would read as empty.
  // Each value is copied once however often it is held: lists that hold each
  // other would otherwise multiply.
  still(v, seen, depth = 0) {
    if (!v || depth > 6 || !(['any', 'obj', 'arr'].includes(v.k) || v.k === 'x' && v.made && this.changed.has(v))) return v;
    if (!seen.has(v)) { this.tick(null); seen.set(v, this.copied(v, seen, depth)); }
    return seen.get(v);
  }
  copied(v, seen, depth) {
    // A form, as it was filled in when it was sent.
    if (v.k === 'x') return { ...v, args: [...v.args ?? []] };
    if (v.k === 'any') { const alts = v.alts.map((a) => ({ ...a, v: this.still(a.v, seen, depth + 1) })); return alts.some((a, i) => a.v !== v.alts[i].v) ? { ...v, alts } : v; }
    if (v.k === 'obj') {
      const props = new Map([...v.props].map(([k, w]) => [k, this.still(w, seen, depth + 1)]));
      const spread = v.spread.map((w) => this.still(w, seen, depth + 1));
      return this.changed.has(v) || this.changed.has(v.props) || [...props].some(([k, w]) => w !== v.props.get(k)) || spread.some((w, i) => w !== v.spread[i]) ? { ...v, props, spread } : v;
    }
    if (v.k === 'arr' && v.items.length <= 256) {
      const items = v.items.map((w) => this.still(w, seen, depth + 1));
      return this.changed.has(v) || items.some((w, i) => w !== v.items[i]) ? { ...v, items } : v;
    }
    return v;
  }
  // The path that what is running was mounted on: '*' for every request.
  onPath() { const s = this.trace.step; return (s?.at ? s.at.gate?.path : s?.e?.path) ?? null; }
  emit(type, node, data) {
    if (!this.trace) return;
    const { v } = data;
    const seen = new Map();
    if (v) touched(v);
    if (type === 'call' && v.args) v.args = v.args.map((a) => this.still(a, seen));
    if (v?.k === 'resp' && v.body) v.body = this.still(v.body, seen);
    this.trace.events.push({ type, index: this.trace.events.length, ...this.at(node), node, facts: this.facts, own: this.trace.own, mine: this.trace.mine, on: this.onPath(), ...(this.caught ? { caught: true, tried: this.triedIn } : {}), ...data });
  }
  // What a request says, put in or taken out of something the whole server shares.
  shares(o, name, v, node) { if (this.trace && v && !o.fresh && o.born < this.trace.at) this.emit('kept', node, { v: x({ name, args: [v] }) }); }
  // Something that could not be followed, where silence would mislead.
  lost(why, node, more) {
    const l = { why, ...this.at(node), ...more };
    if (this.trace) this.trace.lost.push({ ...l, facts: this.facts, own: this.trace.own });
    else this.fw.lost?.(l, this);
    return x({ name: null, why });
  }

  load(file) {
    if (this.files.has(file)) return this.files.get(file);
    const mod = { file, exports: new Map(), stars: [], env: new Env(null), program: null, done: false };
    this.files.set(file, mod);
    if (file.endsWith('.json')) { mod.done = true; mod.exports.set('default', this.fromJson(this.modules.read(file, JSON.parse))); return mod; }
    let read;
    try { read = parseFile(this.root, file); } catch (e) { mod.unparsed = describe(e); this.unparsed.set(file, mod.unparsed); mod.done = true; return mod; }
    Object.assign(mod, read);
    const { trace, facts, conds, stack, frames, steps } = this;
    const was = standing(trace ? trace.at - 0.5 : null);
    Object.assign(this, { trace: null, facts: NONE, conds: [], stack: [{ mod, node: read.program }], frames: [{ returns: [], mark: this.trail.length }], steps: 0 });
    const cjs = { k: 'obj', props: new Map([['exports', obj()], ['parent', con(null)]]), spread: [] };
    mod.cjs = cjs;
    mod.env.vars.set('module', { v: cjs });
    mod.env.vars.set('exports', { v: cjs.props.get('exports') });
    try {
      this.hoist(read.program.body, mod.env, mod);
      for (const s of read.program.body) {
        // One statement that cannot be run does not lose the rest.
        try { this.exec(s, mod.env); } catch (e) {
          // Each statement has a budget of its own: a long one leaves the
          // exports below it to be read.
          if (e instanceof Spent) { const whole = this.total > ALL; this.fw.lost?.({ why: whole ? `${e.why}, and nothing below it is read` : e.why, ...this.at(s), spent: true }, this); if (whole) break; this.steps = 0; continue; }
          if (!(e instanceof Thrown)) this.fw.lost?.({ why: `an error stopped its reading (${describe(e)})`, ...this.at(s), spent: true }, this);
        }
      }
    } finally {
      // Loading is not part of the path that caused it: nothing undoes it.
      this.trail.splice(this.frames[0].mark);
      afresh(true);
      standing(was);
      Object.assign(this, { trace, facts, conds, stack, frames, steps });
      mod.done = true;
    }
    return mod;
  }

  fromJson(j) {
    if (Array.isArray(j)) return arr(j.map((v) => this.fromJson(v)));
    if (j && typeof j === 'object') return obj(Object.entries(j).map(([k, v]) => [k, this.fromJson(v)]));
    return con(j);
  }

  // The value a module exports under a name.
  exported(mod, name, seen = new Set()) {
    if (seen.has(mod)) return null;
    seen.add(mod);
    const e = mod.exports.get(name);
    if (e) return e.k ? e : e.cell ? this.read(e.cell) : this.imported(e.from, e.spec, e.name, e.node);
    if (name === '*') return x({ name: '*', mod });
    for (const s of mod.stars) {
      const r = this.modules.resolve(mod.file, s);
      if (r.file) { const v = this.exported(this.load(r.file), name, seen); if (v) return v; } else if (r.ext && name !== 'default') return this.fw.external?.(r.ext, [name], this) ?? x({ ext: { spec: r.ext, path: [name] }, name });
    }
    const ex = mod.cjs?.props.get('exports');
    if (ex && (ex.k !== 'obj' || ex.props.size)) {
      if (name === 'default') return ex.k === 'obj' && ex.props.get('__esModule') ? ex.props.get('default') ?? UNDEF : ex;
      const v = this.member(ex, name);
      if (v !== UNDEF) return v;
    }
    return null;
  }

  // The names a module exports, and their values: [[name, value]].
  membersOf(mod, seen = new Set()) {
    if (seen.has(mod)) return [];
    seen.add(mod);
    const out = new Map();
    for (const s of mod.stars) { const r = this.modules.resolve(mod.file, s); if (!r.file) return null; const more = this.membersOf(this.load(r.file), seen); if (!more) return null; for (const [k, v] of more) if (k !== 'default') out.set(k, v); }
    for (const k of mod.exports.keys()) out.set(k, this.exported(mod, k) ?? UNDEF);
    return [...out].sort(([a], [b]) => (a < b ? -1 : 1));
  }

  // What importing name from spec, in file, gives.
  imported(file, spec, name, node) {
    const r = this.modules.resolve(file, spec);
    if (r.ext) return this.fw.external(r.ext, name === '*' ? [] : [name], this) ?? x({ ext: { spec: r.ext, path: name === '*' ? [] : [name] }, name: name === 'default' || name === '*' ? r.ext : name });
    // import mail from './mail.html': a bundler gives its text, and text does nothing.
    if (/\.(?:html?|css|scss|less|txt|md|svg|sql|graphql|gql|csv|xml|ya?ml|hbs|mustache|liquid)(?:\?\w+)?$/i.test(spec)) return x({ name });
    if (r.missing) return x({ name, why: `${spec}, imported by ${file}, is not in the repository`, missing: true });
    const mod = this.load(r.file);
    if (mod.unparsed) return x({ name, why: `${r.file} could not be read: ${mod.unparsed}`, missing: true });
    if (name === '*') return x({ name: '*', mod });
    const v = this.exported(mod, name);
    if (v) return v;
    return mod.done ? x({ name, why: `${r.file} exports no ${name} that could be found`, missing: true }) : x({ name, why: `${r.file} and ${file} import each other`, missing: true, cycle: true });
  }

  hoist(body, env, mod) {
    for (const s of body) {
      const d = s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration' ? s.declaration : s;
      if (d?.type === 'FunctionDeclaration' && d.id) env.vars.set(d.id.name, { v: this.fn(d, env, mod) });
      if (s.type === 'ImportDeclaration') this.importDecl(s, env, mod);
      else if (s.type === 'ExportAllDeclaration' && s.exportKind !== 'type') { mod.stars.push(s.source.value); this.inTurn(s, mod); }
      else if (s.type === 'ExportNamedDeclaration' && s.exportKind !== 'type') { this.exportNames(s, env, mod); if (s.source) this.inTurn(s, mod); }
      else if (s.type === 'ExportDefaultDeclaration' && d?.type === 'FunctionDeclaration') mod.exports.set('default', { cell: d.id ? env.vars.get(d.id.name) : { v: this.fn(d, env, mod) } });
    }
  }

  importDecl(s, env, mod) {
    if (s.importKind === 'type' || s.importKind === 'typeof') return;
    for (const i of s.specifiers) {
      if (i.importKind === 'type') continue;
      const name = i.type === 'ImportDefaultSpecifier' ? 'default' : i.type === 'ImportNamespaceSpecifier' ? '*' : i.imported.name ?? i.imported.value;
      env.vars.set(i.local.name, { imp: { from: mod.file, spec: s.source.value, name, node: s } });
    }
    this.inTurn(s, mod);
  }

  // Modules run in the order they are imported, whenever what they give is
  // used: the order routes and middleware are added in depends on it.
  inTurn(s, mod) {
    const r = this.modules.resolve(mod.file, s.source.value);
    if (!r.file || r.file.endsWith('.json')) return;
    // import './modules': loaded for what it does, and so is all it loads.
    const does = s.type === 'ImportDeclaration' && !s.specifiers.length || this.forIts.has(mod.file);
    if (does) this.forIts.add(r.file);
    if (does || this.builds?.has(r.file)) this.load(r.file);
  }

  exportNames(s, env, mod) {
    for (const e of s.specifiers ?? []) {
      if (e.exportKind === 'type') continue;
      if (e.type === 'ExportNamespaceSpecifier') { mod.exports.set(e.exported.name, { from: mod.file, spec: s.source.value, name: '*', node: s }); continue; }
      const out = e.exported.name ?? e.exported.value;
      const local = e.local.name ?? e.local.value;
      if (s.source) mod.exports.set(out, { from: mod.file, spec: s.source.value, name: local, node: s });
      // The name may be declared further down.
      else mod.exports.set(out, { cell: { late: () => env.vars.get(local) } });
    }
  }

  // export let pool: what is imported is the variable, not what it held when
  // it was first read.
  moves({ from, spec, name }) {
    const { file } = this.modules.resolve(from, spec);
    const text = file && this.files.get(file)?.text;
    if (!text) return false;
    const key = `${file}\0${name}`;
    if (!this.moving.has(key)) this.moving.set(key, new RegExp(`\\b(?:let|var)\\s+${name.replace(/[$*]/g, '\\$&')}\\b`).test(text));
    return this.moving.get(key);
  }

  read(cell) {
    const c = cell.late ? cell.late() : cell;
    if (!c) return UNDEF;
    if (c.imp) {
      const v = this.imported(c.imp.from, c.imp.spec, c.imp.name, c.imp.node);
      if (!v.cycle && !this.moves(c.imp)) { c.v = v; delete c.imp; }
      return v;
    }
    return c.v ?? UNDEF;
  }

  block(body, env) {
    for (const [i, s] of body.entries()) {
      const r = this.exec(s, env);
      if (!r) continue;
      // if (READ_ONLY) return: what is written below it is never added.
      if (!this.trace) for (const rest of body.slice(i + 1)) if (rest.type === 'ExpressionStatement') this.notRun(rest, env);
      return r;
    }
    return null;
  }

  exec(s, env) {
    this.tick(s);
    switch (s.type) {
      case 'ExpressionStatement': {
        const n = bare(s.expression);
        const v = this.expr(n.type === 'UnaryExpression' && n.operator === 'void' ? n.argument : n, env);
        if (/^(?:Optional)?CallExpression$/.test(bare(n.type === 'UnaryExpression' ? n.argument : n).type)) this.drop(v);
        return null;
      }
      case 'VariableDeclaration': this.declare(s, env); return null;
      case 'FunctionDeclaration': if (!env.vars.has(s.id.name)) env.vars.set(s.id.name, { v: this.fn(s, env) }); return null;
      case 'ClassDeclaration': this.bindName(env, s.id.name, this.klass(s, env)); return null;
      case 'ReturnStatement': {
        const v = s.argument ? this.expr(s.argument, env) : UNDEF;
        this.leave('returns', v);
        return { done: 'return' };
      }
      case 'ThrowStatement': { const v = this.expr(s.argument, env); this.raise(v, s); throw new Thrown(v); }
      case 'BlockStatement': { const e = new Env(env); this.hoist(s.body, e, this.stack.at(-1).mod); const r = this.block(s.body, e); e.over = true; return r; }
      case 'IfStatement': {
        const t = this.test(s.test, env);
        const label = this.label(s.test);
        const list = [];
        // if (features.assistant) app.route('/ai', assistant), where it is false.
        if (!this.trace && !t.T) this.notRun(s.consequent, env);
        if (t.T) list.push({ facts: t.T, enter: t.onT, run: () => this.exec(s.consequent, env) });
        if (t.F) list.push({ facts: t.F, enter: t.onF, run: s.alternate ? () => this.exec(s.alternate, env) : null });
        // feature(app, FLAG_A) and feature(app, FLAG_B) ask on the same line.
        const done = this.ways(list, list.length > 1 ? label : null, this.trace ? [] : list.map((w) => [...w.facts].map((q) => q.key).join('|')));
        const out = done.find((d) => d.r?.done)?.r;
        return done.some((d) => !d.left) ? null : { done: out?.done ?? 'throw', ...(out?.label ? { label: out.label } : {}) };
      }
      case 'ForOfStatement': case 'ForInStatement': return this.forEach(s, env);
      case 'ForStatement': case 'WhileStatement': case 'DoWhileStatement': return this.loop(s, env);
      case 'SwitchStatement': return this.switchOn(s, env);
      case 'TryStatement': return this.tryIt(s, env);
      case 'BreakStatement': case 'ContinueStatement': {
        const kind = s.type === 'BreakStatement' ? 'break' : 'continue';
        this.leave(kind === 'break' ? 'breaks' : 'continues', null, s.label?.name);
        return { done: kind, ...(s.label ? { label: s.label.name } : {}) };
      }
      case 'LabeledStatement': {
        if (/^(?:For|While|DoWhile)/.test(s.body.type)) { const r = this.exec({ ...s.body, label: s.label.name }, env); return r?.label === s.label.name ? null : r; }
        const f = this.loopFrame({ label: s.label.name, block: true });
        const start = this.trail.length;
        const r = this.exec(s.body, env);
        return this.endLoop(f, start, r?.label === s.label.name && !f.breaks?.length ? null : r);
      }
      case 'ExportNamedDeclaration': {
        const d = s.declaration;
        if (!d && s.specifiers?.some((e) => (e.exported?.name ?? e.exported?.value) === 'default')) { const { mod } = this.stack.at(-1); const v = this.exported(mod, 'default'); if (v) this.fw.exports?.(v, mod, this); }
        if (!d) return null;
        this.exec(d, env);
        const mod = this.stack.at(-1).mod;
        for (const n of this.namesOf(d)) mod.exports.set(n, { cell: { late: () => env.vars.get(n) } });
        return null;
      }
      case 'ExportDefaultDeclaration': {
        const d = s.declaration;
        if (d.type === 'FunctionDeclaration' || d.type === 'TSDeclareFunction' || d.type === 'TSInterfaceDeclaration') return null;
        const mod = this.stack.at(-1).mod;
        const v = d.type === 'ClassDeclaration' ? this.klass(d, env) : this.expr(d, env);
        if (d.type === 'ClassDeclaration' && d.id) this.bindName(env, d.id.name, v);
        mod.exports.set('default', v);
        this.fw.exports?.(v, mod, this);
        return null;
      }
      case 'TSExportAssignment': this.stack.at(-1).mod.exports.set('default', this.expr(s.expression, env)); return null;
      case 'TSEnumDeclaration': this.bindName(env, s.id.name, this.enumOf(s, env)); return null;
      case 'TSModuleDeclaration': {
        if (s.declare || s.body?.type !== 'TSModuleBlock') return null;
        const e = new Env(env);
        this.hoist(s.body.body, e, { exports: new Map(), stars: [], file: this.file });
        const o = obj();
        for (const b of s.body.body) { this.exec(b.type === 'ExportNamedDeclaration' && b.declaration ? b.declaration : b, e); if (b.type === 'ExportNamedDeclaration' && b.declaration) for (const n of this.namesOf(b.declaration)) o.props.set(n, this.read(e.vars.get(n) ?? { v: UNDEF })); }
        this.bindName(env, s.id.name, o);
        return null;
      }
      case 'TSImportEqualsDeclaration': this.bindName(env, s.id.name, s.moduleReference.type === 'TSExternalModuleReference' ? this.require(s.moduleReference.expression.value, s) : UNDEF); return null;
      default: return null;
    }
  }

  namesOf(d) {
    if (d.id?.name) return [d.id.name];
    const out = [];
    const pat = (n) => {
      if (!n) return;
      if (n.type === 'Identifier') out.push(n.name);
      else if (n.type === 'ObjectPattern') n.properties.forEach((p) => pat(p.value ?? p.argument));
      else if (n.type === 'ArrayPattern') n.elements.forEach(pat);
      else pat(n.left ?? n.argument ?? n.parameter);
    };
    for (const v of d.declarations ?? []) pat(v.id);
    return out;
  }

  cutAt(node, words) { const { file, line } = this.at(node); this.short.add(`${file}:${line}\0${words}`); if (this.trace) { this.trace.cut ??= words; this.trace.cuts = (this.trace.cuts ?? 0) + 1; } }

  // A condition in words, for a reason: its source, kept short.
  label(node) {
    const mod = this.stack.at(-1)?.mod;
    const t = mod?.text?.slice(node.start, node.end).replace(/\s+/g, ' ') ?? '';
    return `line ${node.loc.start.line} (${t.length > 60 ? `${t.slice(0, 57)}...` : t})`;
  }

  leave(kind, v, label = null) {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i];
      if (kind !== 'returns' && !f.loop) { if (f.fn) return; continue; }
      if (kind === 'returns' && f.loop) continue;
      if (label ? f.label !== label : f.block) continue;
      if (kind === 'continues' && f.isSwitch) continue;
      (f[kind] ??= []).push({ v, facts: this.facts, writes: f.nest === this.nest ? null : this.written(f.mark) });
      return;
    }
  }

  // An app that is only named where nothing runs is served to nobody.
  notRun(node, env) {
    if (node.type === 'Identifier') { const c = env.find(node.name); if (c) this.turnedOff(this.read(c)); return; }
    if (node.type === 'CallExpression') (this.skipped ??= new Set()).add(node);
    for (const [k, v] of Object.entries(node)) if (k !== 'loc') for (const w of Array.isArray(v) ? v : [v]) if (typeof w?.type === 'string') this.notRun(w, env);
  }
  turnedOff(v) { for (const w of within(v)) if (w.k === 'app' && w.core) w.core.off = true; }
  // check(url), not waited for: what it throws stops nothing here.
  drop(p) {
    // list.map(async () => ...), and nothing done with what it gives.
    if (p?.k === 'arr' && this.trace) for (const q of p.items) if (q.k === 'p') this.drop(q);
    if (!this.trace || p?.k !== 'p' || !p.span || p.used) return;
    this.fw.unwaited?.(p, this);
    const [from, to, was, until] = p.span;
    for (const e of this.trace.events.slice(from, to)) if (e.type === 'throw') e.adrift = true;
    for (const r of (this.trace.raised ?? []).slice(was, until)) r.lost ??= to;
  }

  declare(s, env) {
    for (const d of s.declarations) {
      if (s.kind === 'var' && !d.init && d.id.type === 'Identifier' && env.vars.has(d.id.name)) continue;
      const v = d.init ? this.expr(d.init, env, d.id.type === 'Identifier' ? d.id.name : null) : UNDEF;
      if (this.trace && v.k === 'p' && v.span) (this.trace.named ??= []).push(v);
      this.bind(d.id, v, env);
    }
  }

  bindName(env, name, v) {
    const c = born({ v: UNDEF, lives: env });
    if (env.vars.has(name) && !env.vars.get(name).imp) { this.field(env.vars.get(name), 'v', v); return; }
    env.vars.set(name, c);
    this.begun(c);
    this.field(c, 'v', v);
  }

  // Binds a pattern's names to the parts of a value; into: assign instead of
  // declaring.
  bind(p, v, env, assign = false) {
    switch (p?.type) {
      case 'Identifier': if (assign) this.assign(p, v, env); else this.bindName(env, p.name, v); return;
      case 'AssignmentPattern': {
        const t = v.k === 'c' && v.v === undefined ? this.expr(p.right, env) : v.k === 'any' && v.alts.some((a) => a.v.k === 'c' && a.v.v === undefined) ? any([...v.alts.filter((a) => a.v.k !== 'c' || a.v.v !== undefined), { v: this.expr(p.right, env), facts: NONE }]) : v.k === 'x' && !v.ext ? any([{ v, facts: NONE }, { v: this.expr(p.right, env), facts: NONE }]) : v;
        this.bind(p.left, t, env, assign);
        return;
      }
      case 'ObjectPattern': {
        const taken = [];
        const from = settled(v) === v ? v : UNDEF;
        for (const q of p.properties) {
          if (q.type === 'RestElement') { this.bind(q.argument, this.rest(from, taken), env, assign); continue; }
          const key = q.computed ? this.expr(q.key, env) : con(q.key.name ?? String(q.key.value));
          taken.push(key.k === 'c' ? String(key.v) : null);
          this.bind(q.value, this.member(from, key, q), env, assign);
        }
        return;
      }
      case 'ArrayPattern': p.elements.forEach((e, i) => {
        if (!e) return;
        if (e.type === 'RestElement') this.bind(e.argument, v.k === 'arr' ? arr(v.items.slice(i), v.open) : v.src ? x({ ...v, id: undefined, memo: undefined, props: undefined, name: '...' }) : x({ name: '...', deps: [v] }), env, assign);
        else this.bind(e, this.member(v, con(i), e), env, assign);
      }); return;
      case 'RestElement': this.bind(p.argument, v, env, assign); return;
      case 'TSParameterProperty': this.bind(p.parameter, v, env); return;
      default: if (assign && p) this.assign(p, v, env);
    }
  }

  // An object less some of its keys: const { a, ...rest } = v.
  rest(v, taken) {
    if (v.k === 'obj') return obj([...v.props].filter(([k]) => !taken.includes(k)), { spread: v.spread });
    if (v.k === 'any') return any(v.alts.map((a) => ({ v: this.rest(a.v, taken), facts: a.facts })));
    if (v.k === 'x' && v.src) return x({ ...v, id: undefined, props: undefined, src: { ...v.src, omit: [...(v.src.omit ?? []), ...taken] } });
    return x({ name: '...rest', deps: [v] });
  }

  // What a function or a loop said of its own ways ends with it, and what its
  // caller stands on stays: counted, one of the caller's went with those that
  // ways() had taken back already. A loop that was thrown out of is still here.
  close(f) {
    this.frames.length = this.frames.lastIndexOf(f);
    this.conds.length = Math.min(this.conds.length, f.conds);
  }

  loopFrame(extra) { const f = { since: now(), loop: true, mark: this.trail.length, conds: this.conds.length, ...extra }; this.nest++; this.frames.push(f); return f; }

  // One pass of a loop body, in a scope of its own; break leaves with its
  // state kept, continue ends the pass.
  pass(f, body, env) {
    f.mark = this.trail.length;
    f.continues = [];
    const got = this.exec(body, env);
    const r = got?.label && got.label === f.label ? (got.done === 'continue' ? null : { done: 'break' }) : got;
    if (!f.continues.length) return r;
    const ways = f.continues.map((c) => ({ writes: c.writes, facts: c.facts }));
    if (!got) ways.push({ writes: this.written(f.mark), facts: this.facts });
    this.join(f.mark, ways);
    return null;
  }

  endLoop(f, start, r) {
    this.nest--;
    this.close(f);
    // break outer; continue outer: it leaves this loop too.
    if (!f.breaks?.length) return r?.done === 'return' || r?.done === 'throw' || r?.label ? r : null;
    const ways = f.breaks.map((b) => ({ writes: b.writes, facts: b.facts }));
    if (!r) ways.push({ writes: this.written(start), facts: this.facts });
    this.join(start, ways);
    return null;
  }

  // A body that runs an unknown number of times: once, or not at all.
  perhaps(f, run, label) {
    const start = this.trail.length;
    this.ways([{ run }, { run: null }], label);
    return this.endLoop(f, start, null);
  }

  forEach(s, env) {
    const over = this.expr(s.right, env);
    const v = s.await ? settled(over) : over;
    const items = s.type === 'ForInStatement' ? (v.k === 'obj' && !v.spread.length ? inOrder(v.props).map(([k]) => con(k)) : null) : this.items(v);
    const f = this.loopFrame({ label: s.label });
    const start = this.trail.length;
    const one = (item) => {
      if (s.await) item = this.awaited(item);
      const e = new Env(env);
      if (s.left.type === 'VariableDeclaration') this.bind(s.left.declarations[0].id, item, e); else this.bind(s.left, item, e, true);
      const r = this.pass(f, s.body, e);
      e.over = true;
      return r;
    };
    if (items && items.length <= LOOP) {
      let r = null;
      for (const item of items) { this.tick(s); r = one(item); if (r) break; }
      if (r?.done === 'break' && f.breaks?.length) { this.join(start, f.breaks.map((b) => ({ writes: b.writes, facts: b.facts }))); f.breaks = null; r = null; }
      return this.endLoop(f, start, r);
    }
    // What each pass leaves true of its element is true of them all, unless
    // the loop can stop before the last.
    const before = this.facts;
    const each = s.type === 'ForInStatement' ? x({ name: 'key', deps: [v] }) : this.element(v);
    let kept = null;
    // The bytes of a digest are never none.
    const run = (g, why) => { if (!/^(?:Uint8Array|Buffer|digest)$/.test(v.name ?? '') || !first(v, (w) => w.name === 'digest' && w.call)) return this.perhaps(f, g, why); g(); return this.endLoop(f, start, null); };
    const r = run(() => { let q = one(each); if (!q && !f.breaks?.length) { kept = this.facts; q = this.again(f, start, before, () => one(each), (k) => { kept = k; }, s); } return q?.done === 'return' ? q : null; }, `${this.label(s.right)}, a loop`);
    if (kept && !f.breaks?.length && (each.k === 'x' || each.pair)) { const held = [...kept].filter((q) => !before.has(q.key)); this.facts = union(this.facts, [...held.filter(ofEach), ...(held.length && this.trace ? [fact({ is: 'each', how: `each:${idOf(v)}:${held.map((q) => q.key).join()}`, list: v, held })] : [])]); }
    return r;
  }

  // target = step.next; checked = true: what one round leaves to the next. A
  // second is followed, once, where it finds something the first did not.
  again(f, start, before, run, keep, s) {
    if (!this.trace || this.round) return null;
    const left = [...this.written(start)].some(([at, keys]) => at.born <= f.since && [...keys].some(([key, { t, v }]) => key === 'v' && v?.k && v !== t.old && (v.k === 'c' ? typeof v.v === 'boolean' : !!first(v, (w) => !!w.src))));
    if (!left) return null;
    if (this.steps > STEPS / 3) { this.cutAt(s, 'a loop was followed for one round only (a route it stands on is long to follow), so what one round leaves to the next may not be known'); return null; }
    const once = this.facts;
    this.facts = before;
    this.round = true;
    let r;
    try { r = run(); } finally { this.round = false; }
    if (r) return r;
    const told = new Set([...this.facts].map(said));
    this.facts = before.length ? union(before, [...once].filter((q) => told.has(said(q)))) : NONE.plus([...once].filter((q) => told.has(said(q))));
    keep(this.facts);
    return null;
  }

  // const hooks = [], which another request fills: what that one put there.
  // A route read before that was seen is read again.
  awaits(v) {
    if (!this.trace || !(v.born < this.trace.at) || v.k !== 'arr' && v.k !== 'map' || v.fresh || (v.k === 'arr' ? v.items.length : v.map.size || v.of || v.pairs)) return false;
    (this.trace.emptied ??= new Set()).add(v);
    (this.trace.waits ??= []).push([v, v.given?.length ?? 0]);
    return !!v.given?.length;
  }

  // The members of an iterable, when all are known.
  items(v) {
    if (v.k === 'arr' && !v.open) return this.awaits(v) ? null : v.items;
    if (v.k === 'c' && typeof v.v === 'string') return [...v.v].map(con);
    if (v.k === 'map' && !v.open && !this.awaits(v)) return [...v.map].map(([k, w]) => (v.set ? ofKey(k) : arr([ofKey(k), w])));
    return null;
  }
  // Any one of them.
  element(v) {
    if (this.awaits(v)) return any(v.given.map((w) => ({ v: v.set && w.k === 'arr' ? w.items[0] : w, facts: NONE })));
    if (v.k === 'arr') { const all = v.items.map((i) => (i.spreadOf ? this.element(i.spreadOf) : i)); return all.length ? any(all.map((i) => ({ v: i, facts: NONE }))) : v.open ? x({ name: '[]', deps: [v] }) : UNDEF; }
    if (v.k === 'x' && v.each) return v.each;
    // for (const [name, value] of request.headers)
    const all = v.headers ? this.fw.input(v.cred, 'header') : v.src?.in === 'header' && !v.src.path.length ? v : null;
    if (all) return Object.assign(arr([x({ name: 'header name', ofAll: all }), this.member(all, con('*'))]), { pair: true });
    // for (const [i, line] of body.lines.entries())
    if (v.name === 'entries' && v.recv?.src?.in === 'body' && v.recv.src.path.length) return Object.assign(arr([x({ name: 'index' }), this.element(v.recv)]), { pair: true });
    if (v.k === 'map') { const all = [...(v.pairs ?? []).map((p) => (v.set ? p.items[0] : p)), ...[...v.map].map(([k, w]) => (v.set ? ofKey(k) : arr([ofKey(k), w]))), ...(v.of ? [this.element(v.of)] : [])]; return all.length ? any(all.map((i) => ({ v: i, facts: NONE }))) : x({ name: '[]', deps: v.of ? [v.of] : [] }); }
    if (v.k === 'any') {
      // for (const k of got.cookies), where one way of got has none: only that
      // way throws, and the others go on.
      const some = v.alts.filter((a) => !(a.v.k === 'c' && (a.v.v === null || a.v.v === undefined)));
      return any((some.length ? some : v.alts).map((a) => ({ v: this.element(a.v), facts: a.facts })));
    }
    if (v.list?.k) return any([{ v: this.element(v.list), facts: v.holding ?? NONE }]);
    // body.contacts.slice(0, 500), gone through: a list and not a text.
    if (v.name === 'slice' && v.pure && v.recv?.src) return this.element(v.recv);
    return this.member(v, con('[]'));
  }

  uncount(mark) {
    for (const [at, keys] of this.written(mark)) for (const [key, { v }] of keys) if (v?.k === 'c' && typeof v.v === 'number') { const w = x({ name: 'count', counted: true }); if (at instanceof Map) this.put(at, key, w); else this.field(at, key, w); }
  }

  loop(s, env) {
    let e = new Env(env);
    if (s.init) { if (s.init.type === 'VariableDeclaration') this.declare(s.init, e); else this.expr(s.init, e); }
    const f = this.loopFrame({ label: s.label });
    const start = this.trail.length;
    const from = this.steps;
    const long = (n) => n >= LOOP || this.trace && n > 2 && this.steps - from > ROUNDS;
    const forever = !s.test || /Literal$/.test(s.test.type);
    for (let n = 0; ; n++) {
      const had = this.trail.length;
      this.tick(s);
      const t = s.test && !(s.type === 'DoWhileStatement' && n === 0) ? this.test(s.test, e) : { T: NONE, F: null };
      if (!t.T) return this.endLoop(f, start, null);
      if (t.F || long(n) || (!s.test && n > 0)) {
        if (n >= LOOP && !this.trace) this.lost('a loop that builds the app goes round too often to follow', s);
        // Cut short: what it counts is somewhere past what was seen.
        const cut = !t.F && long(n);
        if (cut) this.uncount(start);
        const over = this.trace && n === 0 && this.goesOver(s, e);
        if (this.trace && over?.times) this.trace.counts = [...(this.trace.counts ?? []), { index: this.trace.events.length, v: over.times, facts: this.facts, node: s }];
        const before = this.facts;
        let kept = null;
        const done = this.perhaps(f, () => { this.facts = union(this.facts, t.T); t.onT?.(); let r = this.pass(f, s.body, e); if (!r && !f.breaks?.length) { kept = this.facts; r = this.again(f, start, union(before, t.T), () => this.pass(f, s.body, e), (k) => { kept = k; }, s); } if (s.update && !r) this.expr(s.update, e); return r?.done === 'return' ? r : null; }, this.label(s.test ?? s));
        if (cut) this.uncount(start);
        if (over?.list && kept && !f.breaks?.length) { const held = [...kept].filter((q) => !before.has(q.key) && !t.T.has?.(q.key)); if (held.length) this.facts = union(this.facts, [...held.filter(ofEach), fact({ is: 'each', how: `each:${idOf(over.list)}:${held.map((q) => q.key).join()}`, list: over.list, held })]); }
        // while (at instanceof Error) at = at.cause: what ended it was asked of the last one, not of the first.
        if (t.F && !over && !f.breaks?.length && !setsWhatItAsks(s)) this.facts = union(this.facts, t.F);
        return done;
      }
      const r = this.pass(f, s.body, e);
      if (r?.done === 'break' && f.breaks?.length) { this.join(start, f.breaks.map((b) => ({ writes: b.writes, facts: b.facts }))); f.breaks = null; return this.endLoop(f, start, null); }
      if (r) return this.endLoop(f, start, r);
      // A function made in one pass keeps that pass's let.
      if (s.init?.kind === 'let') { const next = new Env(env); for (const [k, c] of e.vars) next.vars.set(k, { ...c, lives: next }); e = next; }
      if (s.update) this.expr(s.update, e);
      // while (true) with a break in a branch: one pass says what it does.
      if (!s.update && t.T && n >= 1 && (forever || this.trail.length === had) && truth(this.expr(s.test ?? { type: 'BooleanLiteral', value: true }, e)) === true) return this.endLoop(f, start, null);
    }
  }

  // for (let i = 0; i < rooms.length; i++): the list it goes through, with i
  // any place in it; or for (...; i < quantity; ...), how often it goes round.
  goesOver(s, env) {
    const n = s.test && bare(s.test);
    if (s.type !== 'ForStatement' || n.type !== 'BinaryExpression' || !/^<=?$/.test(n.operator) || n.left.type !== 'Identifier' || !isZero(env.vars.get(n.left.name)?.v)) return null;
    const upto = settled(this.expr(n.right, env));
    if (n.operator === '<' && upto.name === 'length' && upto.recv?.k === 'x' && upto.recv.src) { env.vars.get(n.left.name).v = x({ name: 'index' }); return { list: upto.recv }; }
    return upto.k === 'x' ? { times: upto } : null;
  }

  switchOn(s, env) {
    const v = this.expr(s.discriminant, env);
    const e = new Env(env);
    const f = this.loopFrame({ isSwitch: true });
    const start = this.trail.length;
    const eqs = s.cases.map((c) => (c.test ? this.equal(v, this.expr(c.test, e)) : null));
    const run = (from) => () => { for (let i = from; i < s.cases.length; i++) { const r = this.block(s.cases[i].consequent, e); if (r) return r; } return null; };
    const hit = eqs.findIndex((q) => q && q.T && !q.F);
    const none = (upto) => eqs.slice(0, upto).filter((q) => q?.F).flatMap((q) => [...q.F]);
    const list = [];
    s.cases.forEach((c, i) => { if (eqs[i] ? eqs[i].T && (hit < 0 || i <= hit) : hit < 0) list.push({ facts: eqs[i] ? [...eqs[i].T, ...none(i)] : none(eqs.length), run: run(i) }); });
    if (hit < 0 && !s.cases.some((c) => !c.test)) list.push({ facts: none(eqs.length), run: null });
    const done = this.ways(list, list.length > 1 ? this.label(s.discriminant) : null);
    const left = done.every((d) => d.left) && !f.breaks?.length;
    const r = left ? { done: done.find((d) => d.r?.done)?.r.done ?? 'throw' } : null;
    if (f.breaks?.length) {
      const ways = f.breaks.map((b) => ({ writes: b.writes, facts: b.facts }));
      if (done.some((d) => !d.left)) ways.push({ writes: this.written(start), facts: this.facts });
      this.join(start, ways);
      f.breaks = null;
    }
    this.endLoop(f, start, null);
    return r;
  }

  tryIt(s, env) {
    const { nest } = this;
    this.nest++;
    try { return this.tried(s, env); } finally { this.nest = nest; }
  }
  tried(s, env) {
    // finally { return doc }: whatever was thrown goes no further.
    if (this.trace && s.finalizer && returnsIn(s.finalizer)) {
      const none = { type: 'BlockStatement', body: [], directives: [], loc: s.finalizer.loc, start: s.finalizer.start, end: s.finalizer.start };
      const block = s.handler ? { ...none, body: [{ ...s, finalizer: null }] } : s.block;
      const r = this.tryIt({ ...s, block, handler: { type: 'CatchClause', param: null, body: none, loc: none.loc }, finalizer: null }, env);
      return this.exec(s.finalizer, env) ?? r;
    }
    const left = s.finalizer ? this.frames.flatMap((f) => ['returns', 'breaks', 'continues'].map((k) => [f, k, f[k]?.length ?? 0])) : [];
    // What finally changes, it changes after the block's return.
    const final = (r) => {
      if (!s.finalizer) return r;
      const mark = this.trail.length;
      const out = this.exec(s.finalizer, env);
      const after = this.written(mark);
      for (const [f, k, n] of left) for (const q of (f[k] ?? []).slice(n)) for (const [at, keys] of after) { if (!q.writes.has(at)) q.writes.set(at, new Map()); for (const [key, w] of keys) q.writes.get(at).set(key, w); }
      return out ?? r;
    };
    // finally { await next(); } goes on whatever the block threw.
    if (!s.handler && this.trace && s.finalizer && /\bnext\s*\(/.test(this.stack.at(-1).mod.text?.slice(s.finalizer.start, s.finalizer.end) ?? '')) {
      let r = null;
      this.ways([{ run: () => { r = this.exec(s.block, env); return this.exec(s.finalizer, env) ?? r; } }, { run: () => { this.exec(s.finalizer, env); throw new Thrown(x({ name: 'error', err: true })); } }]);
      return null;
    }
    if (!s.handler) { let r; try { r = this.exec(s.block, env); } catch (e) { if (e instanceof Thrown) final(null); throw e; } return final(r); }
    let raised = null;
    let raisedBy = 0;
    let halfway = [];
    const before = this.trace?.raised?.length ?? 0;
    const start = now();
    const guarded = () => {
      const outer = this.attempts;
      this.attempts = [];
      this.tries++;
      try { return this.exec(s.block, env); } catch (e) { if (e instanceof Thrown) raised = e.v; throw e; } finally {
        this.tries--;
        if (this.trace) halfway = this.attempts.filter((w) => !(w.at.born > start) && (w.events < this.trace.events.length || w.raised < (this.trace.raised?.length ?? 0)));
        outer?.push(...this.attempts);
        this.attempts = outer;
      }
    };
    // While an app is being built the block is what happens; a request can
    // meet either way.
    if (!this.trace) { const within = this.frames.length; try { return final(guarded()); } catch (e) { if (!(e instanceof Thrown)) throw e; this.frames.length = within; } }
    let caught = null;
    const list = [{ run: guarded }, { run: () => {
      caught = this.marks();
      raisedBy = this.trace?.raised?.length ?? 0;
      const e = new Env(env);
      for (const [at, keys] of byPlace(halfway)) for (const [key, all] of keys) {
        const was = this.now(at, key);
        if (all.length > 8 || all.every((w) => w.v === was)) continue;
        const v = any([{ v: was?.k ? was : UNDEF, facts: NONE }, ...all.map(({ v, facts }) => ({ v, facts }))]);
        if (at instanceof Map) this.put(at, key, v); else this.field(at, key, v);
      }
      // try { await request.jwtVerify() }: nothing else in there can throw.
      const refused = from !== undefined && !this.trace.events.slice(from).some((q) => q.type === 'call') && this.trace.unverified?.some((n) => n >= from);
      const err = x({ name: 'error', err: true, always: true, ...(refused ? { status: 401, told: true } : {}), ...this.at(s.handler) });
      // What the block throws itself, each with what was known where it did;
      // one that a try inside it caught goes no further.
      const own = (this.trace?.raised ?? []).slice(before).filter((r) => !r.over && r.v.k === 'obj');
      // Undone with the rest of the block: what its constructor gave it.
      for (const r of own) { r.over = true; for (const [key, v] of r.held) if (this.now(r.v.props, key) === undefined) this.put(r.v.props, key, v); }
      const known = own.length && own.length < ALTS ? own.map((r) => ({ v: r.v, facts: r.facts })) : raised ? [{ v: raised, facts: NONE }] : [];
      if (s.handler.param) this.bind(s.handler.param, known.length ? any([...known, { v: err, facts: NONE }]) : err, e);
      // try { await limiter.consume(ip) } catch { ok = false }
      const asked = (this.trace?.events.slice(from) ?? []).filter((q) => q.type === 'call' && /consume|limit|take|check/i.test(q.v.name ?? '') && waited.has(q.v) && !ignored.has(q.v));
      if (asked.length) this.facts = union(this.facts, asked.map((q) => fact({ is: 'refused', how: `refused:${idOf(q.v)}`, by: q.v })));
      const was = this.triedIn;
      this.caught++;
      this.triedIn = s.block;
      try { return this.exec(s.handler.body, e); } finally { this.caught--; this.triedIn = was; }
    } }];
    const from = this.trace?.events.length;
    const done = this.ways(this.trace ? list : list.slice(1));
    // A limiter that refuses by throwing refuses nothing when what it throws
    // is caught and the handler goes on.
    if (this.trace && done.length > 1 && !done[1].left) {
      this.ignore(this.trace.events.slice(from, caught[0]), caught);
      for (const r of (this.trace.raised ?? []).slice(before, raisedBy)) r.lost ??= this.trace.events.length;
    }
    return final(done.some((d) => !d.left) ? null : { done: done.find((d) => d.r?.done)?.r.done ?? 'throw' });
  }

  // The calls among some events, or a promise's own, whose errors go no
  // further than code that began at a mark and has now ended.
  ignore(events, [from, first]) {
    const at = { from, to: this.trace.events.length, first, last: this.trace.made ?? 0 };
    for (const e of events) if (e.type === 'call') ignored.set(e.v, at);
  }
  ignorePromise(p, mark) {
    if (!this.trace || !p) return;
    this.ignore([...alts(settled(p)).map((a) => ({ type: 'call', v: a.v })).filter((e) => e.v.k === 'x'), ...(p.calls ?? [])], mark);
  }
  marks() { return [this.trace?.events.length ?? 0, this.trace?.made ?? 0]; }

  // Conditions: what holds when it is true (T) and when it is not (F),
  // null for a side that cannot be ----

  // Whether what ships a project says that NODE_ENV is production there. Only
  // the last stage of a Dockerfile runs, with what the stages it is made from set.
  inProduction() {
    const dir = projectOf(this.root, this.stack.at(-1)?.mod?.file ?? '.') ?? '.';
    this.shipped ??= new Map();
    if (!this.shipped.has(dir)) {
      const read = (f) => { try { return readFileSync(join(this.root, dir, f), 'utf8'); } catch { return ''; } };
      const stages = read('Dockerfile').replace(/\\\r?\n/g, ' ').split(/^(?=\s*FROM\s)/im).filter((s) => /^\s*FROM\s/i.test(s)).map((text) => { const [, base, name] = text.match(/^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i) ?? []; return { base: base?.toLowerCase(), name: name?.toLowerCase(), says: [...text.matchAll(/^\s*ENV\s+(?:.*?\s)?NODE_ENV[\s=]+["']?(\w+)/gim)].at(-1)?.[1] ?? null }; });
      let at = stages.length - 1;
      while (at >= 0 && !stages[at].says) at = stages.findLastIndex((s, i) => i < at && !!s.name && s.name === stages[at].base);
      this.shipped.set(dir, at >= 0 && stages[at].says === 'production' || /"start"\s*:\s*"(?:cross-env\s+)?NODE_ENV=production\b/.test(read('package.json')) || /^\s*NODE_ENV\s*=\s*["']production["']/m.test(read('fly.toml')));
    }
    return this.shipped.get(dir);
  }

  test(node, env) {
    const n = bare(node);
    if (n.type === 'UnaryExpression' && n.operator === '!') { const t = this.test(n.argument, env); return { T: t.F, F: t.T, onT: t.onF, onF: t.onT }; }
    if (n.type === 'LogicalExpression' && n.operator !== '??') {
      const and = n.operator === '&&';
      const a = this.test(n.left, env);
      const on = and ? a.T : a.F;
      const off = and ? a.F : a.T;
      if (!on) return a;
      const mark = this.trail.length;
      const facts = this.facts;
      this.facts = union(facts, on);
      (and ? a.onT : a.onF)?.();
      const narrowed = this.trail.length;
      let b;
      try { b = this.test(n.right, env); } catch (e) { if (!(e instanceof Thrown) || !off) throw e; this.undo(mark); this.facts = facts; return and ? { T: null, F: off } : { T: off, F: null }; }
      this.facts = facts;
      // Only while the right side was read did the left one hold.
      this.lift(mark, narrowed);
      const bon = and ? b.T : b.F;
      const boff = and ? b.F : b.T;
      const both = bon && union(on, bon);
      let other = off && boff ? meet(union(facts, off), union(facts, union(on, boff))) : off ?? (boff && union(on, boff));
      // Sent and found good, or not sent: never that somebody was let in.
      if (this.trace && off && boff) {
        // Asked of nothing else: with if (strict && url && bad(url)), a request that is not strict was never looked at.
        const asked = [...on].map((f) => (f.v && f.t ? f.v : f.eq && !f.t && f.eq.find((v) => v.k === 'c' && (v.v === null || v.v === undefined || v.v === '')) ? f.eq.find((v) => v.k !== 'c') : null));
        const [sent] = asked;
        if (sent && ['body', 'query', 'param'].includes(sent.src?.in) && asked.every((v) => v === sent)) other = union(other, [...boff].filter((f) => (f.eq ?? [f.v]).some((v) => v && first(v, (w) => w === sent))).map((f) => fact({ is: 'there', how: `there:${f.key}`, held: f })));
      }
      const enter = () => { (and ? a.onT : a.onF)?.(); (and ? b.onT : b.onF)?.(); };
      // e instanceof A || e instanceof B: one of those the two leave, whichever.
      const [p, q] = [a.pickT, b.pickT];
      const pickT = !and && p && q && p.cell === q.cell ? { cell: p.cell, can: [...p.can, ...q.can.filter((w) => !p.can.some((u) => u.v === w.v && u.facts === w.facts))] } : null;
      return and ? { T: both, F: other, onT: enter } : { T: other, F: both, onF: enter, ...(pickT ? { pickT, onT: () => this.field(pickT.cell, 'v', any(pickT.can)) } : {}) };
    }
    if (n.type === 'BinaryExpression') {
      if (['===', '!==', '==', '!='].includes(n.operator)) {
        const t = this.equal(this.expr(n.left, env), this.expr(n.right, env), [n.left, n.right], env, n.operator.length === 3);
        // Where it was asked, for whoever rests on it (quiet.js).
        for (const f of [...t.T ?? [], ...t.F ?? []]) if (f.eq) f.asked ??= n;
        return n.operator[0] === '!' ? { T: t.F, F: t.T, onT: t.onF, onF: t.onT } : t;
      }
      if (n.operator === 'instanceof') {
        const v = this.expr(n.left, env);
        const of = this.expr(n.right, env);
        const known = this.madeOf(v, of);
        // An error of the project's own class was thrown by code that was read,
        // so an error from elsewhere is none of them.
        const ours = of.k === 'cls' && v.k === 'any' && v.alts.some((a) => a.v.cls && this.isA(a.v.cls, of));
        if (v.k === 'any') return this.sorted(v, (w) => (ours && w.err && w.k === 'x' ? false : this.madeOf(w, of)), (w, t) => fact({ inst: w, of, t }), n.left, env);
        const [is, not] = [true, false].map((t) => fact({ inst: v, of, t }));
        // Asked before, and answered: what a value was made of does not change.
        return { T: known === false || this.facts.has(not.key) ? null : [is], F: known || this.facts.has(is.key) ? null : [not] };
      }
      if (n.operator === 'in') {
        const key = this.expr(n.left, env);
        const v = this.expr(n.right, env);
        return v.k === 'any' && isStr(key) ? this.keyed(key, v, n, env) : this.holds(this.isIn(key, v), n, env);
      }
      const t = this.holds(this.expr(n, env), n, env);
      for (const f of [...t.T ?? [], ...t.F ?? []]) if (f.v) f.asked ??= n;
      return t;
    }
    const t = this.holds(this.expr(n, env), n, env);
    for (const f of [...t.T ?? [], ...t.F ?? []]) f.asked ??= n;
    return t;
  }

  keyed(key, v, n, env) { return this.sorted(v, (w) => hasKey(w, key.v), (w, t) => fact({ v: this.isIn(key, w), t }), n.right, env); }

  isIn(a, b) {
    const known = a.k === 'c' ? hasKey(b, String(a.v)) : a.k === 'tpl' && b.k === 'obj' && !b.spread.length && ![...b.props.keys()].some((k) => could(a, k)) ? false : null;
    return known === null ? x({ name: 'in', op: 'in', deps: [a, b] }) : con(known);
  }

  // Whether a value was made of a class; null when that is not known.
  madeOf(v, of) {
    if (v.cls && of.k === 'cls') return this.isA(v.cls, of);
    if (v.k === 'c') return false;
    if (of.glob && of.name === 'Response') return v.k === 'resp' ? true : v.k === 'obj' && !v.foreign && !v.cls || v.k === 'arr' ? false : null;
    return null;
  }

  // The two sides of asking what kind of value one of several is: each side
  // has the ways that can be of its kind, and what was known on them.
  sorted(v, kind, asked, at, env) {
    const side = (want) => {
      const can = v.alts.filter((a) => { const t = kind(a.v); return t === null || t === want; });
      if (!can.length || this.facts.has(asked(v, !want).key)) return null;
      const facts = meetAll(can.map((a) => union(a.facts, kind(a.v) === null ? [asked(a.v, want)] : NONE)));
      const n = bare(at);
      const cell = n.type === 'Identifier' ? env.find(n.name) : null;
      return { facts: can.length === v.alts.length ? union(facts, [asked(v, want)]) : facts, on: cell && !cell.imp && can.length < v.alts.length ? () => this.field(cell, 'v', any(can)) : null,
        pick: cell && !cell.imp ? { cell, can: can.map((a) => (kind(a.v) === null ? { v: a.v, facts: union(a.facts, [asked(a.v, want)]) } : a)) } : null };
    };
    const [T, F] = [side(true), side(false)];
    return { T: T && T.facts, F: F && F.facts, onT: T?.on, onF: F?.on, pickT: T?.pick };
  }

  isA(cls, of) { for (let c = cls; c; c = c.sup) if (c === of || c.node === of.node) return true; return false; }

  // Where a tested value is kept, as a way to put there what is left of it:
  // a variable, a field of an object, or what c.set() left for c.get().
  keptAt(n, v, env) {
    if (!n) return null;
    if (n.type === 'Identifier') { const cell = env.find(n.name); return cell && !cell.imp ? (w) => this.field(cell, 'v', w) : null; }
    const held = (q) => { const o = bare(q); const cell = o?.type === 'Identifier' ? env.find(o.name) : null; return cell?.v ? settled(cell.v) : null; };
    const get = n.type === 'CallExpression' ? bare(n.callee) : null;
    const [from, key] = get?.type === 'MemberExpression' && get.property.name === 'get' && /^String/.test(n.arguments[0]?.type) ? [held(get.object), n.arguments[0].value]
      : n.type === 'MemberExpression' && !n.computed ? [bare(n.object).property?.name === 'var' ? held(bare(n.object).object) : held(n.object), n.property.name] : [];
    const at = from?.k === 'ctx' ? from.vars : from?.k === 'freq' ? from.c.vars : from?.k === 'obj' ? from.props : null;
    return at?.get(key) === v ? (w) => this.put(at, key, w) : null;
  }

  // The two sides of a value being truthy.
  holds(v, node = null, env = null) {
    if (v.k === 'any') {
      // What a long isPrivate(address) looked at is in none of the facts that
      // hold after it: kept for the refusal that comes next.
      if (this.trace && this.trace.weighed.length < 2000) this.trace.weighed.push({ v, index: this.trace.events.length, next: this.trace.raised?.length ?? 0 });
      const side = (want) => {
        const can = v.alts.filter((a) => { const t = truth(a.v); return t === null || t === want; });
        if (!can.length) return null;
        let facts = meetAll(can.map((a) => union(a.facts, truth(a.v) === null ? this.implied(a.v, want) : NONE)));
        // (path ?? '/').startsWith('/'): the way that is written in the code
        // holds by itself, and the test is still what was asked of the other.
        // Worked out as the app starts: AUTH_ENABLED, true or false, and nothing says of what.
        if (this.trace && v.alts.every((a) => a.v.k === 'c' && !a.facts.length)) facts = union(facts, [setUpAs(idOf(v), want)]);
        if (can.some((a) => a.v.k === 'c') && can.some((a) => a.v.k !== 'c')) facts = union(facts, [fact({ v, t: want })]);
        const n = node && bare(node);
        const to = n?.type === 'AssignmentExpression' ? bare(n.left) : n;
        const less = env && can.length < v.alts.length ? this.keptAt(to, v, env) : null;
        return { facts, on: less && (() => less(any(can))) };
      };
      const T = side(true);
      const F = side(false);
      return { T: T && T.facts, F: F && F.facts, onT: T?.on, onF: F?.on };
    }
    const t = truth(v);
    if (t !== null) return t ? { T: NONE, F: null } : { T: null, F: NONE };
    if (this.trace && byRunner(v)) return { T: null, F: NONE };
    // Asked before, and nothing it was read from can change on the way.
    if (this.trace && v.k === 'x' && v.id) for (const known of [true, false]) if (this.facts.has?.(`v${v.id}:${known}`)) return known ? { T: NONE, F: null } : { T: null, F: NONE };
    // if (isPrivate(c.req.path)): asked of the path alone, in a way this
    // reader does not know.
    if (this.trace && v.k === 'x' && v.call && v.recv?.k === 'x' && v.recv.path) return this.ofPath(v);
    if (this.trace && v.k === 'x' && v.call && !v.when && !v.pure && !v.src && this.fw.pathname && !this.fw.knows?.(v) && (v.args ?? []).length && v.args.every((a) => settled(a).k === 'c' || settled(a).path || settled(a).k === 'arr' && settled(a).items.every((i) => i.k === 'c') || settled(a).k === 'obj' && [...settled(a).props.values()].some((w) => w.path)) && v.args.some((a) => settled(a).path || settled(a).k === 'obj')) return this.ofPath(v);
    return { T: this.implied(v, true), F: this.implied(v, false) };
  }
  ofPath(v) {
    const maybe = [fact({ is: 'maybe', how: `path:${idOf(v)}`, mode: true, why: `whether ${v.name ?? 'a test'}()${v.line ? ` at ${v.file}:${v.line}` : ''} holds for this path could not be told` })];
    return { T: [fact({ v, t: true }), ...maybe], F: [fact({ v, t: false }), ...maybe] };
  }

  // new URL(c.req.url).pathname keeps what the caller wrote, and the router
  // decodes it: /%61dmin reaches /admin, and does not start with it.
  encoded(node = null) { if (this.trace) this.trace.coded ??= this.at(node ?? this.stack.at(-1)?.node); return true; }

  // What was put there on a way that what holds now rules out.
  prune(map) {
    const opposite = (f) => f.key.replace(/:(true|false)$/, (_, t) => `:${t === 'false'}`);
    for (const [k, v] of [...map]) {
      if (v?.k !== 'any') continue;
      const left = v.alts.filter((a) => ![...a.facts].some((f) => (f.v || f.eq) && this.facts.has?.(opposite(f))));
      if (left.length && left.length < v.alts.length) this.put(map, k, any(left));
    }
  }

  // const { error, value } = schema.validate(body): past a test of the error,
  // the value is the one that passed.
  passedOnly(v) {
    if (v?.k !== 'any' || !v.alts.some((a) => a.facts.some((f) => f.handed))) return v;
    const left = v.alts.filter((a) => !a.facts.some((f) => f.handed && this.facts.has?.(f.key.replace(/:(true|false)$/, (_, t) => `:${t === 'false'}`))));
    return left.length && left.length < v.alts.length ? any(left) : v;
  }

  // What a value being truthy or falsy says. A comparison kept as a value
  // says what the comparison does.
  implied(v, t) {
    if (v.when) return (t ? v.when.T : v.when.F) ?? NONE;
    if (v.call && !waited.has(v)) untimely.add(v);
    const none = t ? null : v.op === '>' && isZero(v.deps[1]) ? leftOver(v.deps[0]) : leftOver(v);
    return [fact({ v, t }), ...(none ?? [])];
  }
  equal(a, b, nodes = null, env = null, strict = false) {
    const r = this.same(a, b, nodes, env, strict);
    const none = r.T && (isZero(b) ? leftOver(a) : isZero(a) ? leftOver(b) : null);
    return none ? { ...r, T: union(r.T, none) } : r;
  }

  same(a, b, nodes, env, strict) {
    if (this.fw?.sample) { this.fw.compares(a, [b]); this.fw.compares(b, [a]); }
    if (a.k === 'c' && b.k === 'c') { if (a.v === b.v && (a.coded || b.coded)) { this.encoded(); return { T: NONE, F: NONE }; } return (strict ? a.v === b.v : a.v == b.v) ? { T: NONE, F: null } : { T: null, F: NONE }; }
    if (a.k === 'tpl' && isStr(b) && !could(a, b.v) || b.k === 'tpl' && isStr(a) && !could(b, a.v)) return { T: null, F: NONE };
    if (b.k === 'any' || a.k === 'any') {
      const [u, o, un] = a.k === 'any' ? [a, b, nodes?.[0]] : [b, a, nodes?.[1]];
      // token && look(token), found to equal 1: not the token that was empty.
      const each = u.alts.map((q) => { const t = this.equal(q.v, o, null, null, strict); return { q, t: t.T && o.k === 'c' && o.v && q.v.falsy ? { T: null, F: t.F ?? NONE } : t }; });
      const side = (k) => {
        const can = each.filter((e) => e.t[k]);
        if (!can.length) return null;
        const cell = un && bare(un).type === 'Identifier' ? env?.find(bare(un).name) : null;
        return { facts: meetAll(can.map((e) => union(e.q.facts, e.t[k]))), on: cell && !cell.imp && can.length < u.alts.length ? () => this.field(cell, 'v', any(can.map((e) => e.q))) : null };
      };
      const T = side('T');
      // The whole of it is the other, whichever it was.
      if (T && this.trace && (o.k === 'x' || u.alts.some((q) => q.v.recv?.err))) T.facts = union(T.facts, [fact({ eq: [u, o], t: true })]);
      const F = side('F');
      return { T: T && T.facts, F: F && F.facts, onT: T?.on, onF: F?.on };
    }
    const c = a.k === 'c' ? a : b.k === 'c' ? b : null;
    const o = c === a ? b : a;
    if (c && this.trace && o.k === 'x' && o.path) return this.ofPath(x({ name: 'equal', deps: [o, c], pure: true }));
    // What a request meets is the app in production: a way open only to a
    // developer's own machine is no way in.
    // 'prod' is not what it ships with, however alike the two look.
    if (c && o.name === 'NODE_ENV' && /^prod(?:uction)?$/i.test(c.v) && o.recv && this.inProduction()) return c.v === 'production' ? { T: [fact({ eq: [o, c], t: true })], F: null } : { T: null, F: NONE };
    if (c && c.v && this.trace && byRunner(o)) return { T: null, F: NONE };
    if (c && this.trace && MODE.test(o.name ?? '') && (o.recv?.env || o.recv?.name === 'process.env')) {
      // Only a mode that nobody set, or staging, is not 'production' and not a
      // developer's either: what is let by there is said, not passed over.
      if (/^prod(?:uction)?$/i.test(c.v)) return { T: [fact({ eq: [o, c], t: true })], F: [fact({ is: 'maybe', how: `mode:${idOf(o)}`, mode: true, why: `it is let by unless ${o.name} is ${JSON.stringify(c.v)}, and what ${o.name} is where it runs could not be told` })] };
      if (/^(?:dev(?:elopment)?|local|test(?:ing)?|ci)$/i.test(c.v)) return { T: null, F: [fact({ eq: [o, c], t: false })] };
    }
    if (c) {
      if (o.typeOf) {
        const t = o.typeOf;
        if (c.v === 'undefined') return { T: [fact({ v: t, t: false })], F: [fact({ v: t, t: true })] };
        const is = { fn: 'function', nat: 'function', cls: 'function', obj: 'object', arr: 'object', tpl: 'string' }[t.k];
        if (is) return is === c.v ? { T: NONE, F: null } : { T: null, F: NONE };
        return { T: [fact({ v: t, t: true }), fact({ eq: [o, c], t: true })], F: [fact({ eq: [o, c], t: false })] };
      }
      // `=== null` says nothing of a look-up that finds undefined.
      if (strict && this.trace && (c.v === null || c.v === undefined) && o.k === 'x' && this.fw.finds?.(o, c.v) === false) return { T: [fact({ eq: [o, c], t: true })], F: [fact({ eq: [o, c], t: false })] };
      if (c.v === null || c.v === undefined || c.v === false) { const t = this.holds(o); return c.v === false && o.k === 'x' && !o.when ? { T: t.F && union(t.F, [fact({ eq: [o, c], t: true })]), F: t.T } : { T: t.F, F: t.T }; }
      if (c.v === true) return this.holds(o);
      if (['obj', 'arr', 'fn', 'nat', 'cls', 'resp'].includes(o.k)) return { T: null, F: NONE };
      return { T: [fact({ eq: [o, c], t: true }), ...(c.v ? [fact({ v: o, t: true })] : [])], F: [fact({ eq: [o, c], t: false })] };
    }
    if (idOf(a) === idOf(b)) return { T: NONE, F: null };
    // session?.userId === c.req.query('userId'): with neither, both are
    // undefined, and equal.
    const maybeNone = nodes?.map((n, i) => [bare(n), i ? b : a, i ? a : b]).some(([n, p, q]) => n.type === 'OptionalMemberExpression' && q.src && !q.src.valid && !this.known(p.recv));
    if (maybeNone) return { T: [{ ...fact({ eq: [a, b], t: true }), key: `e?${[a, b].map(idOf).sort().join('=')}`, loose: true }], F: [fact({ eq: [a, b], t: false })] };
    return { T: [fact({ eq: [a, b], t: true })], F: [fact({ eq: [a, b], t: false })] };
  }

  // Whether something was found to be there: a value, or what it was read from.
  known(v) { for (let at = v; at; at = at.recv) if (at.always && (at === v || !at.made) || this.facts.some((f) => f.v === at && f.t)) return true; return !v; }


  // As for a value used at once: an alternative's facts are not needed.
  expr(node, env, name = null) {
    this.tick(node);
    const n = bare(node);
    switch (n.type) {
      case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': return con(n.value);
      case 'NullLiteral': return NULL;
      case 'BigIntLiteral': return con(Number(n.value));
      case 'RegExpLiteral': return born({ k: 're', v: n.pattern, flags: n.flags });
      case 'TemplateLiteral': return text(n.quasis.flatMap((q, i) => [q.value.cooked ?? q.value.raw, ...(n.expressions[i] ? [this.expr(n.expressions[i], env)] : [])]));
      case 'Identifier': return this.passedOnly(this.name(n.name, env));
      case 'ThisExpression': return this.name('this', env);
      case 'Super': return this.name('super', env);
      case 'ArrowFunctionExpression': case 'FunctionExpression': return this.fn(n, env, null, name);
      case 'ClassExpression': return this.klass(n, env);
      case 'ObjectExpression': return this.object(n, env);
      case 'ArrayExpression': return this.list(n.elements, env);
      case 'AwaitExpression': {
        const v = this.expr(n.argument, env);
        if (!this.trace) { this.arrived(v); if (this.frames.at(-1).fn) (this.frames.at(-1).late ??= { done: false }); }
        return this.awaited(v);
      }
      case 'YieldExpression': {
        const v = n.argument ? this.expr(n.argument, env) : UNDEF;
        const made = this.frames.findLast((f) => f.fn);
        if (made?.fn.node.generator) (made.yields ??= []).push(n.delegate ? this.element(settled(v)) : settled(v));
        return x({ name: 'yield' });
      }
      case 'SequenceExpression': return n.expressions.map((e) => this.expr(e, env)).at(-1);
      case 'UnaryExpression': return this.unary(n, env);
      case 'UpdateExpression': {
        const v = this.expr(n.argument, env);
        this.assign(n.argument, v.k === 'c' && typeof v.v === 'number' ? con(v.v + (n.operator === '++' ? 1 : -1)) : x({ name: n.operator, op: n.operator[0], deps: [v, con(1)] }), env);
        return v;
      }
      case 'BinaryExpression': return this.binary(n, env);
      case 'LogicalExpression': return this.logical(n, env);
      case 'ConditionalExpression': return this.choice(this.test(n.test, env), () => this.expr(n.consequent, env, name), () => this.expr(n.alternate, env, name), n.test);
      case 'AssignmentExpression': return this.assignment(n, env);
      case 'MemberExpression': case 'OptionalMemberExpression': return this.passedOnly(this.reach(n, env).v);
      case 'CallExpression': case 'OptionalCallExpression': return this.callNode(n, env);
      case 'NewExpression': return this.construct(this.expr(n.callee, env), this.args(n.arguments, env), n);
      case 'TaggedTemplateExpression': {
        const tag = this.expr(n.tag, env);
        const body = this.expr(n.quasi, env);
        if (tag.k === 'fn') return this.call(tag, [Object.assign(arr(n.quasi.quasis.map((q) => con(q.value.cooked))), { props: new Map([['raw', arr(n.quasi.quasis.map((q) => con(q.value.raw)))]]) }), ...n.quasi.expressions.map((e) => this.expr(e, env))], n);
        const v = x({ name: tag.name ?? null, recv: tag.recv, ext: tag.ext, args: [body], tagged: true, call: true, ...this.at(n) });
        this.emit('call', n, { v });
        return v;
      }
      case 'ImportExpression': return this.dynamic(this.expr(n.source, env), n);
      case 'Import': return nat('import', (ev, [a], at) => ev.dynamic(a ?? UNDEF, at));
      case 'MetaProperty': return x({ name: 'import.meta' });
      case 'JSXElement': case 'JSXFragment': return x({ name: 'JSX', jsx: true, deps: this.jsx(n, env) });
      case 'SpreadElement': return this.expr(n.argument, env);
      default: return x({ name: null, deps: [] });
    }
  }

  dynamic(a, node) { return isStr(a) ? promise(this.imported(this.file, a.v, '*', node)) : promise(this.lost('a module is imported by a name computed at run time', node)); }
  require(spec, node) {
    const r = this.modules.resolve(this.file, spec);
    if (!r.file) return this.imported(this.file, spec, '*', node);
    const mod = this.load(r.file);
    return mod.cjs && (mod.cjs.props.get('exports').k !== 'obj' || mod.cjs.props.get('exports').props.size) ? mod.cjs.props.get('exports') : this.imported(this.file, spec, '*', node);
  }

  jsx(n, env) {
    const out = [];
    const props = [];
    const spread = [];
    for (const a of n.openingElement?.attributes ?? []) {
      const e = a.argument ?? a.value?.expression;
      const v = e && e.type !== 'JSXEmptyExpression' ? this.expr(e, env) : null;
      if (v) out.push(v);
      if (a.argument) spread.push(v); else if (a.name?.type === 'JSXIdentifier') props.push([a.name.name, v ?? (a.value ? con(a.value.value ?? '') : con(true))]);
    }
    for (const c of n.children ?? []) {
      if (c.type === 'JSXElement' || c.type === 'JSXFragment') out.push(...this.jsx(c, env));
      else if (c.expression && c.expression.type !== 'JSXEmptyExpression') out.push(this.expr(c.expression, env));
    }
    // <Preview url={url} />, drawn on the server: the component runs.
    const tag = this.trace && n.openingElement?.name;
    const names = !tag ? [] : tag.type === 'JSXMemberExpression' ? [tag.object.name, tag.property.name] : /^[A-Z]/.test(tag.name ?? '') ? [tag.name] : [];
    if (names[0] && env.find(names[0])) {
      const f = settled(names.slice(1).reduce((o, k) => this.member(o, k, n), this.name(names[0], env)));
      if (f.k === 'fn' && !this.stack.some((s) => s.node === f.node)) out.push(this.awaited(this.call(f, [{ ...obj([...props, ['children', x({ name: 'children', jsx: true, deps: [...out] })]]), spread: spread.filter(Boolean) }], n)));
    }
    return out;
  }

  name(name, env) {
    if (name === 'undefined') return UNDEF;
    const c = env.find(name);
    if (c) { const v = this.read(c); if (v?.span) v.used = true; return v; }
    if (name === 'require') return nat('require', (ev, [a], at) => (isStr(a) ? ev.require(a.v, at) : ev.lost('a module is loaded by a name computed at run time', at)));
    const g = this.globals.get(name);
    if (g) return g;
    if (!this.unnamed) this.unnamed = new Map();
    if (!this.unnamed.has(name)) this.unnamed.set(name, x({ name, glob: true }));
    return this.unnamed.get(name);
  }

  fn(node, env, mod = null, name = null) {
    env.hold();
    // function (this: FastifyInstance, request, reply): a type, and no argument.
    if (node.params?.[0]?.name === 'this') node.params = node.params.slice(1);
    return { k: 'fn', node, env, mod: mod ?? this.stack.at(-1).mod, name: node.id?.name ?? name, file: (mod ?? this.stack.at(-1).mod).file };
  }

  object(n, env) {
    const o = obj();
    o.wrote = n;
    this.begun(o.props);
    for (const p of n.properties) {
      if (p.type === 'SpreadElement') { this.spreadInto(o, this.expr(p.argument, env)); continue; }
      const key = p.computed ? this.expr(p.key, env) : con(p.key.name ?? String(p.key.value));
      const v = p.type === 'ObjectMethod' ? { ...this.fn(p, env, null, p.key.name), self: o, method: true, getter: p.kind === 'get' } : this.expr(p.value, env, p.key.name ?? null);
      // Sequelize: { [Op.or]: [...] }
      if (key.k === 'x' && specOf(key) === 'sequelize' && key.recv?.name === 'Op') { o.props.set(`$${key.name}`, v); continue; }
      if (key.k === 'c') { if (p.kind !== 'set') o.props.set(String(key.v), v); } else o.spread = [...o.spread, x({ name: '[computed key]', deps: [key, v], computed: true, facts: this.facts })];
    }
    return o;
  }

  spreadInto(o, v) {
    const s = settled(v);
    if (s !== v) return;
    if (v.k === 'obj') { for (const w of v.spread) this.covered(o, w); for (const [k, w] of v.props) o.props.set(k, w); o.spread = [...o.spread, ...v.spread]; } else if (v.k === 'c') return;
    else if (v.k === 'any') {
      const objs = v.alts.filter((a) => a.v.k !== 'c');
      const nothing = v.alts.filter((a) => a.v.k === 'c');
      if (objs.length === 1 && this.trace && nothing.length && objs[0].v.k === 'obj' && !objs[0].v.spread.length) for (const [k, w] of objs[0].v.props) o.props.set(k, slot(w, objs[0].facts, meetAll(nothing.map((a) => a.facts)), o.props.get(k)));
      else if (objs.length === 1) this.spreadInto(o, objs[0].v); else o.spread = [...o.spread, v];
    } else { this.covered(o, v); o.spread = [...o.spread, v]; }
  }
  // { price: row.price, ...body }: the request's own price, where it sends one.
  covered(o, v) {
    if (!this.trace || v.k !== 'x' || !['body', 'query'].includes(v.src?.in) || v.computed) return;
    for (const [k, was] of o.props) {
      if ((v.src.omit ?? []).includes(k)) continue;
      const now = this.member(v, con(k), null, true);
      if (now.k !== 'c' && now.schema?.type !== 'dropped') o.props.set(k, any([{ v: now, facts: [fact({ v: now, t: true })] }, { v: was, facts: NONE }]));
    }
  }

  list(els, env) {
    const items = [];
    let open = false;
    for (const e of els) {
      if (!e) { items.push(UNDEF); continue; }
      if (e.type !== 'SpreadElement') { items.push(this.expr(e, env)); continue; }
      const v = this.expr(e.argument, env);
      const all = this.items(v);
      if (all) items.push(...all); else if (this.trace && v.k === 'any' && v.alts.every((a) => this.items(a.v))) items.push(...this.grown(v.alts.map((a) => ({ v: this.items(a.v), facts: a.facts })))); else { items.push({ ...x({ name: '...', deps: [v], spreadOf: v }) }); open = true; }
    }
    return arr(items, open);
  }

  args(nodes, env) { const a = this.list(nodes, env); const out = a.items; if (a.open) out.open = true; return out; }

  // setup() without await goes on after the rest of the module has run: what
  // it adds after its own first await comes last, unless it is waited for.
  lateness() { return this.trace ? [] : [...this.frames.flatMap((f) => (f.late ? [f.late] : [])), ...this.later].filter((t) => !t.done); }
  // What was waited for has run by now, after everything added until here.
  arrived(v) {
    const came = [];
    const mark = (t) => { if (t && !t.done) { t.done = true; came.push(t); } for (const q of t?.after ?? []) mark(q); };
    const each = (w) => { if (w?.k === 'p') mark(w.late); if (w?.k === 'arr') w.items.forEach(each); };
    each(v);
    if (came.length) this.fw.arrived?.(came, this);
  }
  // A callback that runs once the rest of the module has: app.use() in one
  // comes after the routes written below it.
  afterwards(run, after = []) {
    const late = { done: false, after };
    if (this.trace) { run(); return undefined; }
    this.later.push(late);
    try { run(); } finally { this.later.pop(); }
    return late;
  }
  awaited(v) {
    for (const a of alts(settled(v))) if (a.v.k === 'app') this.fw.waited?.(a.v, this);
    if (v.k === 'any') {
      for (const a of v.alts) if (a.v.k === 'x') waited.add(a.v);
      if (!v.alts.some((a) => a.v.k === 'p')) return v;
      const out = [];
      for (const a of v.alts) { if (a.v.throws) continue; const w = settled(a.v); out.push(...alts(w).map((b) => ({ v: b.v, facts: union(union(a.facts, a.v.k === 'p' && a.v.facts || NONE), b.facts) }))); }
      if (!out.length) throw new Thrown(v.alts.find((a) => a.v.throws).v.throws);
      return any(out);
    }
    if (v.k !== 'p') { if (v.k === 'x') { waited.add(v); if (this.trace && this.fw.throwsEmpty?.(v)) this.facts = union(this.facts, [fact({ is: 'came', how: `came:${idOf(v)}`, by: v })]); } return v; }
    if (v.span) v.used = true;
    if (v.throws) throw new Thrown(v.throws);
    const w = settled(v);
    for (const a of alts(w)) if (a.v.k === 'x') waited.add(a.v);
    // Waiting is what makes a check inside an async function count.
    if (w.k === 'any') this.facts = union(this.facts, meetAll(w.alts.map((a) => a.facts)));
    if (v.facts) this.facts = union(this.facts, v.facts);
    return w;
  }

  unary(n, env) {
    if (n.operator === 'typeof') { const v = this.expr(n.argument, env); const kind = (w) => (w.k === 'c' ? con(w.v === null ? 'object' : typeof w.v) : x({ name: 'typeof', typeOf: w, deps: [w] })); return v.k === 'any' ? any(v.alts.map((a) => ({ v: kind(a.v), facts: a.facts }))) : kind(v); }
    if (n.operator === '!') return this.asValue(this.test(n, env));
    const v = this.expr(n.argument, env);
    if (n.operator === 'void') return UNDEF;
    if (n.operator === 'delete') { const t = bare(n.argument); if (t.type === 'MemberExpression') this.without(settled(this.expr(t.object, env)), t.computed ? this.expr(t.property, env) : con(t.property.name), n); if (this.trace && t.type === 'MemberExpression') this.emit('drop', n, { on: settled(this.expr(t.object, env)), key: t.computed ? this.expr(t.property, env) : con(t.property.name) }); return con(true); }
    if (v.k === 'c' && typeof v.v !== 'undefined') return con(n.operator === '-' ? -v.v : n.operator === '+' ? +v.v : ~v.v);
    return x({ name: n.operator, conv: true, deps: [v] });
  }

  // A condition used as a value.
  asValue(t) {
    if (!t.T || !t.F) return con(!!t.T);
    return x({ name: 'condition', when: { T: t.T, F: t.F }, deps: [...t.T, ...t.F].flatMap((f) => f.eq ?? [f.v ?? f.inst]).filter(Boolean) });
  }

  binary(n, env) {
    if (['===', '!==', '==', '!=', 'instanceof'].includes(n.operator)) {
      return this.asValue(this.test(n, env));
    }
    const a = this.expr(n.left, env);
    const b = this.expr(n.right, env);
    // RANK[role] < 2: each rank keeps what was known of whoever has it.
    if (['<', '>', '<=', '>='].includes(n.operator) && b.k === 'c' && a.k === 'any' && (!a.picked || a.alts.some((w) => w.facts !== NONE && [...w.facts].length)) && a.alts.every((w) => w.v.k === 'c')) return any(a.alts.map((w) => ({ v: con({ '<': w.v.v < b.v, '>': w.v.v > b.v, '<=': w.v.v <= b.v, '>=': w.v.v >= b.v }[n.operator]), facts: w.facts })));
    if (n.operator === '+') {
      if (a.k === 'c' && b.k === 'c' && typeof a.v !== 'string' && typeof b.v !== 'string') return con(a.v + b.v);
      if ([a, b].some((v) => isStr(v) || v.k === 'tpl')) return text([a, b]);
      return x({ name: '+', op: '+', deps: [a, b] });
    }
    if (a.k === 'c' && b.k === 'c') {
      const [p, q] = [a.v, b.v];
      switch (n.operator) {
        case '-': return con(p - q); case '*': return con(p * q); case '/': return con(p / q); case '%': return con(p % q); case '**': return con(p ** q);
        case '<': return con(p < q); case '>': return con(p > q); case '<=': return con(p <= q); case '>=': return con(p >= q);
        case '|': return con(p | q); case '&': return con(p & q); case '^': return con(p ^ q); case '<<': return con(p << q); case '>>': return con(p >> q); case '>>>': return con(p >>> q);
        default:
      }
    }
    if (n.operator === 'in') return b.k === 'any' && isStr(a) ? this.asValue(this.keyed(a, b, n, env)) : this.isIn(a, b);
    return x({ name: n.operator, op: n.operator, deps: [a, b] });
  }

  // kept.db ?? new PrismaClient(), where kept is globalThis: what a reload in
  // development left there is the same thing, made by this line the time before. Of a
  // class that was not found (a client generated into a folder git ignores),
  // the name it is kept under says more than what is made: that one is left.
  madeBefore(n, env) {
    const l = bare(n.left);
    if (this.trace || bare(n.right).type !== 'NewExpression' || !/^(?:Optional)?MemberExpression$/.test(l.type) || l.computed || bare(l.object).type !== 'Identifier') return false;
    const o = this.expr(l.object, env);
    const v = this.expr(l, env);
    return !!this.expr(bare(n.right).callee, env).ext && o.k === 'x' && !o.recv && !o.src && /^global(?:This)?$/.test(o.name ?? '') && v.k === 'x' && v.name === l.property.name && !v.call && !v.src;
  }

  logical(n, env) {
    if (n.operator !== '&&' && this.madeBefore(n, env)) return this.expr(n.right, env);
    if (n.operator === '??') {
      const a = this.expr(n.left, env);
      const nullish = (v) => v.k === 'c' && (v.v === null || v.v === undefined);
      if (nullish(a)) return this.expr(n.right, env);
      if (a.k !== 'x' && a.k !== 'any') return a;
      const kept = alts(a).filter((q) => !nullish(q.v));
      if (a.k === 'any' && kept.length === a.alts.length && kept.every((q) => q.v.k !== 'x')) return a;
      if (a.always) return a;
      const there = (q) => (q.v.k === 'x' && !q.v.always ? union(q.facts, this.implied(q.v, true)) : q.facts);
      // a ?? b ?? c: c is read only where neither of the others was there.
      const missing = alts(a).filter((q) => nullish(q.v) || q.v.k === 'x' && !q.v.always).map((q) => (nullish(q.v) ? q.facts : union(q.facts, this.implied(q.v, false))));
      const F = missing.length ? meetAll(missing) : NONE;
      return this.choice({ T: a.k === 'x' ? this.implied(a, true) : meetAll(kept.map(there)), F }, () => any(kept.map((q) => ({ v: q.v, facts: a.k === 'any' ? there(q) : q.facts }))), () => this.expr(n.right, env), n.left);
    }
    const and = n.operator === '&&';
    let left;
    const l = bare(n.left);
    // A test keeps only whether its left side holds, and a || b || c is one of
    // the values: the same choices in an order where each is a value.
    if (!and && l.type === 'LogicalExpression' && l.operator !== '??') {
      const rest = { ...n, left: l.right };
      if (l.operator === '||') return this.logical({ ...n, left: l.left, right: rest }, env);
      if (!['UnaryExpression', 'BinaryExpression', 'BooleanLiteral'].includes(bare(l.right).type)) return this.expr({ ...n, type: 'ConditionalExpression', test: l.left, consequent: rest, alternate: n.right }, env);
    }
    const t = (() => { left = null; if (['UnaryExpression', 'LogicalExpression', 'BinaryExpression'].includes(l.type) && l.operator !== '??' && l.operator !== '+') return this.test(l, env); left = this.expr(l, env); return this.holds(left, l, env); })();
    const keep = (want) => () => {
      if (!left) return con(want);
      if (left.k !== 'any') return truth(left) === null && !want && left.k === 'x' ? (left.when ? con(false) : x({ name: left.name, deps: [left], always: false, falsy: true })) : left;
      return any(left.alts.filter((a) => { const h = truth(a.v); return h === null || h === want; }));
    };
    const right = () => this.expr(n.right, env);
    return and ? this.choice(t, right, keep(false), n.left) : this.choice(t, keep(true), right, n.left);
  }

  // The value of one of two expressions, each evaluated where it would be.
  choice(t, yes, no, node) {
    if (!t.F) { t.onT?.(); this.facts = union(this.facts, t.T); return yes(); }
    if (!t.T) { t.onF?.(); this.facts = union(this.facts, t.F); return no(); }
    const done = this.ways([{ facts: t.T, enter: t.onT, run: () => ({ v: yes() }) }, { facts: t.F, enter: t.onF, run: () => ({ v: no() }) }], node ? this.label(node) : null);
    return any(done.filter((d) => !d.threw).map((d) => ({ v: d.r.v, facts: d.facts })));
  }

  assignment(n, env) {
    if (n.operator === '=') {
      const v = this.expr(n.right, env, n.left.type === 'Identifier' ? n.left.name : null);
      if (n.left.type === 'ObjectPattern' || n.left.type === 'ArrayPattern') this.bind(n.left, v, env, true); else this.assign(n.left, v, env);
      return v;
    }
    if (['&&=', '||=', '??='].includes(n.operator)) {
      const v = this.logical({ operator: n.operator.slice(0, -1), left: n.left, right: n.right, loc: n.loc }, env);
      this.assign(n.left, v, env, true);
      return v;
    }
    const v = this.binary({ operator: n.operator.slice(0, -1), left: n.left, right: n.right }, env);
    this.assign(n.left, v, env);
    return v;
  }

  assign(target, v, env, asked = false) {
    const t = bare(target);
    if (t.type === 'Identifier') {
      const c = env.find(t.name);
      if (c) { if (c.imp) delete c.imp; if (this.trace && c.top && fromCaller(v)) this.trace.kept.add(c); this.field(c, 'v', v); } else this.put(this.globals, t.name, v);
      return;
    }
    if (t.type !== 'MemberExpression' && t.type !== 'OptionalMemberExpression') return;
    const o = settled(this.expr(t.object, env));
    const key = t.computed ? this.expr(t.property, env) : con(t.property.name ?? `#${t.property.id?.name}`);
    for (const a of alts(o)) this.setMember(a.v, key, v, t);
    if (this.trace && alts(o).every((a) => (a.v.born ?? 0) <= this.trace.at) && (asked || testedIn(this.stack.at(-1)?.node).has(heldAs(t)))) this.builtOnce(v);
  }

  // if (!Services.one) Services.one = new Services(): the next request is given
  // the same one, with what this one left in it.
  builtOnce(v) {
    if (!alts(settled(v)).every((a) => { const w = settled(a.v); return w.k === 'map' || w.k === 'obj' && !!w.cls; }) || holdsAny(v)) return;
    for (const w of within(v)) if (w.fresh) { w.fresh = false; touched(w); }
  }

  // Something taken out of a list or a table that may hold what builds the
  // app: known only where it is taken out whatever happens.
  taken(items, node) { if (!this.trace && this.conds.length && items.some((v) => ['fn', 'app', 'cls'].includes(v?.k))) this.lost('a list that builds the app is shortened only sometimes', node, { mount: true }); }
  without(o, key, node) {
    if (o.k !== 'obj' || key.k !== 'c' || !o.props.has(String(key.v))) return;
    this.taken([o.props.get(String(key.v))], node);
    // Taken out on one way of several: the others still have it.
    if (this.trace) this.put(o.props, String(key.v), UNDEF); else this.cut(o.props, String(key.v));
  }

  setMember(o, key, v, node) {
    const k = nameOf(key);
    if (this.fw.set?.(o, k, v, this, node)) return;
    if (o.k === 'obj' && o.cls && k !== null) for (let c = o.cls; c; c = c.sup) { const set = c.setters?.get(k); if (set) { this.call({ ...set, self: o }, [v], node, o); return; } }
    if (o.k === 'obj') { this.shares(o, k ?? 'set', v, node); if (k !== null) this.put(o.props, k, v); else o.filled = true, this.field(o, 'spread', [...o.spread, nameless(key)?.ofAll ?? x({ name: '[computed key]', deps: [key, v], computed: true, facts: this.facts })]); return; }
    if (o.k === 'arr') {
      // A table filled in a loop: what is in it matters, not where.
      if (o.items.length > 256) { if (!o.open) this.field(o, 'open', true); return; }
      const items = [...o.items];
      if (k === 'length' && v.k === 'c' && v.v < items.length) { if (!this.trace) this.taken(items.slice(v.v), node); this.field(o, 'items', items.slice(0, v.v)); return; }
      if (k !== null && /^\d+$/.test(k) && Number(k) <= 256) { items[Number(k)] = v; this.field(o, 'items', Array.from(items, (i) => i ?? UNDEF)); } else if (k !== 'length') { this.field(o, 'items', [...items, v]); this.field(o, 'open', true); }
      return;
    }
    if (k === null && o.k === 'x' && (o.made || this.trace && !o.src && !o.cred && !o.store && !o.env && !o.stream)) {
      if (!o.props) { touched(o); o.props = propsOf(o); }
      this.put(o.props, '[]', v);
      if (this.trace && !o.made) this.emit('field', node, { on: o, v, by: key });
      return;
    }
    if (o.url && isStr(v) && /^(?:host|hostname|href)$/.test(k ?? '')) this.field(o, 'sets', [...o.sets ?? [], v]);
    if (k !== null && ['x', 'fn', 'nat', 'cls', 'app', 'ctx'].includes(o.k)) { if (!o.props) { touched(o); o.props = propsOf(o); } this.put(o.props, k, v); this.emit(o.src ? 'set' : 'field', node, { on: o, key: k, v }); }
  }

  // A member expression: its value, and the object it was read from.
  reach(n, env) {
    const o = this.expr(n.object, env);
    const key = n.computed ? this.expr(n.property, env) : con(n.property.name ?? `#${n.property.id?.name}`);
    return { v: this.member(o, key, n, n.optional || n.object.type.startsWith('Optional')), o };
  }

  member(o, key, node = null, optional = false) {
    if (typeof key === 'string') key = con(key);
    // session!.user.id: with no session it throws, and nothing after it runs.
    if (this.trace && !optional && o.k === 'x' && o.call && SESSIONS.test(o.name ?? '') && waited.has(o) && /^(?:user|session)$/.test(key.v ?? '') && /^(?:better-auth|next-auth|@auth\/|@hono\/auth-js)/.test(specOf(o) ?? '')) this.facts = union(this.facts, [fact({ v: o, t: true })]);
    const k = nameOf(key);
    if (o.lazy && o.props.has(k)) return o.lazy(this, k, node);
    if (k === null && key.k === 'any' && o.k === 'obj' && !o.spread.length && key.alts.length <= 16 && key.alts.some((a) => a.v.k === 'c')) return { ...any(key.alts.map((a) => ({ v: this.member(o, a.v, node, optional), facts: a.facts }))), picked: key };
    if (o.k === 'x' && o.each) return any([{ v: o.each, facts: NONE }, { v: UNDEF, facts: NONE }]);
    if (o.k === 'any') {
      const out = [];
      for (const a of o.alts) { try { out.push({ v: this.member(a.v, key, node, optional), facts: a.facts }); } catch (e) { if (!(e instanceof Thrown)) throw e; } }
      if (!out.length) throw new Thrown(x({ name: 'TypeError', err: true }));
      // request.user.id, null until a token was found good: past it, one was.
      if (this.trace && !optional && out.length < o.alts.length) this.facts = union(this.facts, meetAll(out.map((a) => a.facts)));
      const each = any(out);
      // PLANS[plan].price goes by the plan as well.
      return o.picked && each.k === 'any' ? { ...each, picked: o.picked } : each;
    }
    if (o.k === 'c' && (o.v === null || o.v === undefined)) { if (optional || !this.trace) return UNDEF; throw new Thrown(x({ name: 'TypeError', err: true, ...this.at(node) })); }
    if (o.through) { const to = o.through(); if (to) return this.member(to, key, node, optional); }
    const own = this.fw.member?.(o, k, this, node, key);
    if (own) this.apps++;
    if (own) return own;
    const set = k !== null && o.k !== 'obj' ? o.props?.get(k) : null;
    if (set) return set;
    switch (o.k) {
      case 'obj': {
        if (k !== null && o.props.has(k)) { const v = o.props.get(k); return v.getter ? this.call(v.method ? { ...v, self: undefined } : v, [], node, o) : v.method && v.self !== o ? { ...v, self: o, is: v.is ?? v } : v; }
        if (k === 'constructor' && o.cls) return o.cls;
        if (k !== null && o.cls) { const m = this.method(o.cls, k, o); if (m) return m.getter ? this.call(m, [], node, o) : m; }
        if (k === null) {
          // const hits = {}, made at start and filled in by requests: a Map by
          // another name.
          if (this.trace && !o.props.size && o.born < this.trace.at && !(o.spread.length && o.spread.some((s) => !s.computed))) return x({ name: 'get', recv: x({ name: 'Map', store: o }), args: [key], call: true, store: true });
          if (!o.props.size && !o.spread.length) return UNDEF;
          const v = any([...o.props.values(), ...o.spread.map((s) => x({ name: null, deps: [s, key] }))].map((v) => ({ v, facts: NONE })));
          // By what it was picked, for a table of ranks: not a part of the value.
          // MAY_BECOME[order.status]: one of the lists written there.
          if (v.k === 'any' && !o.spread.length && v.alts.every((a) => a.v.k === 'arr' && a.v.items.every(isStr))) return any([{ v: { ...arr(v.alts.flatMap((a) => a.v.items), true), picked: key }, facts: NONE }, { v: UNDEF, facts: NONE }]);
          return v.k === 'any' ? { ...v, picked: key } : v;
        }
        const m = methodOf(this, o, k) ?? (o.inner && methodOf(this, o.inner, k));
        if (m) return m;
        if (o.proto && k !== null) { const v = settled(o.proto.props?.get(k) ?? UNDEF); if (v !== UNDEF) return v.getter ? this.call(v, [], node, o) : v.k === 'fn' ? { ...v, self: undefined } : v; }
        if (o.foreign && k !== null) { const v = k === 'env' ? x({ name: 'env', env: true, always: true }) : x({ name: k, recv: x({ name: o.foreign.name ?? 'base', always: true }) }); o.props.set(k, v); return v; }
        // The last that has it is the one that counts.
        const sure = o.spread.findLastIndex((s) => !s.computed && k !== null && picks(s, k));
        if (o.spread.length) return any(o.spread.slice(Math.max(sure, 0)).map((s) => ({ v: s.computed ? x({ name: k, deps: s.deps }) : this.member(s, key, node, true), facts: NONE })));
        return UNDEF;
      }
      case 'arr': {
        if (k === 'length') return o.open || slots(o) && !o.items.some((i) => !i.slot) ? x({ name: 'length', deps: [o] }) : slots(o) ? x({ name: 'length', deps: [o], always: true }) : con(o.items.length);
        if (k !== null && /^\d+$/.test(k)) return o.items[Number(k)] ?? (o.open ? this.element(o) : UNDEF);
        if (k === null || k === '[]') return this.element(o);
        return methodOf(this, o, k) ?? (k in Array.prototype ? x({ name: k, recv: o }) : UNDEF);
      }
      case 'c': case 'tpl':
        if (k === 'length') return o.k === 'c' && typeof o.v === 'string' ? con(o.v.length) : x({ name: 'length', length: true, deps: [o] });
        if (o.k === 'c' && typeof o.v === 'string' && k !== null && /^\d+$/.test(k)) return con(o.v[Number(k)]);
        return methodOf(this, o, k) ?? x({ name: k, recv: o });
      case 'p': return methodOf(this, o, k) ?? UNDEF;
      case 'cls': {
        for (let c = o; c; c = c.sup) if (c.statics?.has(k)) { const v = c.statics.get(k); return v.k !== 'fn' ? v : v.getter ? this.call({ ...v, getter: false, self: o }, [], node, o) : { ...v, self: o, is: v.is ?? v }; }
        // class User extends Model: what the base brings is the package's.
        for (let c = o; c; c = c.sup) if (c.base?.ext && k !== null && k !== 'name') return this.put(o.statics, k, x({ name: k, recv: x({ ...c.base, id: undefined, memo: undefined, name: o.name ?? c.base.name }) })) ?? o.statics.get(k);
        return UNDEF;
      }
      case 'fn': case 'nat': {
        if (k === 'call' || k === 'apply' || k === 'bind') return nat(k, (ev, a, at) => (k === 'bind' ? o.k === 'fn' && a.length < 2 ? { ...o, id: undefined, memo: undefined, self: o.self ?? settled(a[0] ?? UNDEF) } : nat(o.name, (e2, more, at2) => e2.call(o, [...a.slice(1), ...more], at2, a[0]), { bound: { f: o, given: a.length - 1 } }) : ev.call(o, k === 'call' ? a.slice(1) : a[1]?.k === 'arr' ? a[1].items : [], at, a[0])));
        if (k === 'name') return con(o.name ?? '');
        // require.main === module: so where this file is the one started.
        if (o.name === 'require' && k === 'main') return x({ name: 'main', always: true });
        // Object.getOwnPropertyNames and its like, which are not modelled.
        if (o.held && k !== null) return this.member(o.held, k, node);
        if (o.k === 'nat' && this.trace && k !== null) return x({ name: k, recv: x({ name: o.name, always: true }) });
        return UNDEF;
      }
      case 'x': return this.ofUnknown(o, k, key, node);
      default: return methodOf(this, o, k) ?? x({ name: k, recv: o });
    }
  }

  // A member of a value known only by where it came from. The same member
  // read twice is the same value, so a test of one holds for the other.
  ofUnknown(o, k, key, node) {
    if (o.mod) return this.exported(o.mod, k ?? '') ?? (o.mod.done ? UNDEF : x({ name: k, why: `${o.mod.file} was not loaded yet`, missing: true }));
    if (k === null) {
      // body[key]: some field of it, which one the request may choose.
      return x({ name: '[]', recv: o, deps: [key], src: o.src ? { ...o.src, path: [...o.src.path, '*'], omit: undefined } : undefined, schema: undefined, pick: key });
    }
    if (o.memo?.has(k)) return o.memo.get(k);
    // data.fields.total.value: a part of a form is an object around what was sent.
    if (o.src?.parts && k === 'value' && o.src.path.length) return o;
    // A row that a write gives back holds what was just written.
    const wrote = this.trace && !o.src && (o.call || /^(?:\d+|\[\]|rows)$/.test(o.name ?? '')) ? chain(o).findLast((l) => l.args?.length && /^(?:values|create|insert|insertOne|save|upsert|set)$/.test(l.name ?? '')) : null;
    const row = wrote && settled(wrote.args[0]);
    const kept = row?.k === 'obj' ? (row.props.get('data')?.k === 'obj' ? row.props.get('data') : row).props.get(k) : null;
    if (kept && hasSource(kept)) { const v = x({ name: k, recv: o, deps: [settled(kept)] }); (o.memo ??= new Map()).set(k, v); return v; }
    if (o.name === 'globalThis' && o.always && !o.recv) return this.name(k, new Env(null));
    const m = methodOf(this, o, k);
    if (m) return m;
    let v;
    if (o.ext) v = this.fw.external(o.ext.spec, [...o.ext.path, k], this) ?? x({ ext: { spec: o.ext.spec, path: [...o.ext.path, k] }, name: k, recv: o });
    else if (o.src && k !== 'length') v = x({ name: k, recv: o, src: { ...o.src, path: [...o.src.path, k], omit: undefined, ...(o.src.omit?.includes(k) ? { dropped: true } : {}) }, schema: o.schema && this.fw.schemaField ? this.fw.schemaField(o.schema, k, this) : undefined, ...this.at(node) });
    else v = x({ name: k, recv: o, ...(o.why ? { why: o.why, missing: o.missing } : {}), ...(k === 'length' ? { length: true } : {}), ...(o.err ? { err: true, leak: k } : {}) });
    (o.memo ??= new Map()).set(k, v);
    return v;
  }

  method(cls, k, self) {
    for (let c = cls; c; c = c.sup) {
      const m = c.methods?.get(k);
      if (m) return { ...m, self };
    }
    return null;
  }

  callNode(n, env) {
    const c = bare(n.callee);
    if (c.type === 'Super') {
      const self = this.name('this', env);
      const sup = this.name('super', env);
      const after = this.supers.pop();
      if (sup.k === 'cls') this.init(self, sup, this.args(n.arguments, env), n);
      else this.inherit(self, sup, this.args(n.arguments, env), n);
      after?.();
      return UNDEF;
    }
    let self = null;
    let f;
    if (c.type === 'MemberExpression' || c.type === 'OptionalMemberExpression') {
      if (bare(c.object).type === 'Super') { const sup = this.name('super', env); self = this.name('this', env); f = (sup.k === 'cls' ? this.method(sup, c.property.name, self) : null) || this.fw.member?.(self, c.property.name, this, c, null, true) || this.member(self, c.property.name, c); } else { const r = this.reach(c, env); f = r.v; self = r.o; }
    } else f = this.expr(c, env);
    if (f.k === 'c' && (n.optional || n.type === 'OptionalCallExpression')) return UNDEF;
    return this.call(f, this.args(n.arguments, env), n, self);
  }

  call(f, args, node, self = null) {
    this.tick(node);
    switch (f.k) {
      case 'fn': return this.enter(f, args, node, self);
      case 'nat': return f.call(this, args, node, self) ?? UNDEF;
      case 'any': {
        const can = f.alts.filter((a) => a.v.k !== 'c');
        if (!can.length) throw new Thrown(x({ name: 'TypeError', err: true }));
        const done = this.ways(can.map((a) => ({ facts: a.facts, run: () => ({ v: this.call(a.v, args, node, self) }) })));
        return any(done.filter((d) => !d.threw).map((d) => ({ v: d.r.v, facts: d.facts })));
      }
      case 'c':
        // Nothing is there to call: the app is broken, or this reader missed
        // what is.
        if (this.trace) { const at = this.at(node); this.trace.blind ??= at; throw new Thrown(x({ name: 'TypeError', err: true, ...at })); }
        return this.lost('something that is not a function is called', node);
      default: {
        const own = this.fw.call?.(f, args, this, node, self);
        if (own) this.apps++;
        if (own) return own;
        // const query = pool.query.bind(pool); query(sql)
        if (f.k === 'x' && f.call && f.name === 'bind' && f.recv?.k === 'x') return this.call(f.recv, [...(f.args ?? []).slice(1), ...args], node);
        return this.unknownCall(f, args, node);
      }
    }
  }

  // A call whose code is not in the project, or was not found. It may run
  // the functions it is given.
  // verify(token, 'loom-and-shuttle'): where a token is held against a text that
  // stands in the code. A public key may.
  signedWith(key, node) {
    const q = settled(key ?? UNDEF);
    const text = isStr(q) ? q : q.k === 'x' && q.name === 'encode' && isStr(q.args?.[0]) ? q.args[0] : q.k === 'x' && q.name === 'from' && q.recv?.name === 'Buffer' && isStr(q.args?.[0]) ? q.args[0] : null;
    if (!text?.v || /-----BEGIN (?:PUBLIC|RSA PUBLIC|EC PUBLIC|CERTIFICATE)/.test(text.v)) return;
    const at = this.at(node);
    if (at.file) (this.signs ??= new Map()).set(`${at.file}:${at.line}`, at);
  }
  unknownCall(f, args, node) {
    // clamp(n, 1, 10) is Math.min(Math.max(n, 1), 10).
    const works = WORKS_OUT.test(f.ext?.spec ?? '') && !REMAKES.test(f.name?.split(/[/.]/).at(-1) ?? '');
    if (works && /(?:^|\/|\.)clamp$/.test(f.name ?? '') && args.length === 3) return x({ name: 'min', clamp: 'min', args: [x({ name: 'max', clamp: 'max', args: args.slice(0, 2), call: true, pure: true }), args[2]], call: true, pure: true });
    if (args.length === 2 && args[1].k === 'fn' && /^@epic-web\/remember$/.test(f.ext?.spec ?? '')) return this.call(args[1], [], node);
    // prisma.$extends({ model: { order: { markPaid } } }).order.markPaid(id)
    const more = f.recv?.recv?.name === '$extends' && settled(f.recv.recv.args?.[0] ?? UNDEF);
    const added = more?.k === 'obj' && [f.recv.name, '$allModels'].map((m) => settled(settled(more.props.get('model') ?? UNDEF).props?.get(m) ?? UNDEF).props?.get(f.name)).find((g) => g?.k === 'fn');
    if (added) return this.call(added, args, node, f.recv);
    const piped = PIPES.test(f.ext?.spec ?? '') && this.piped(f, args, node);
    if (piped) return piped;
    if (works && args.length && (this.trace || args[0].k === 'fn')) { const w = this.worked(f.name?.split(/[/.]/).at(-1), args, node); if (w) return w; }
    // Bytes unpacked from what was sent are what was sent.
    const unpacked = f.name === 'from' && f.recv?.name === 'Buffer' && isStr(args[1]) && /^(?:base64(?:url)?|hex)$/i.test(args[1].v) && args[0];
    if (unpacked) return x({ name: 'from', recv: f.recv, args, deps: [args[0]], call: true, conv: true, pure: true, ...this.at(node) });
    if (CHECKS_TOKEN.test(f.ext?.spec ?? '') && /^(?:verify|jwtVerify)$/.test(f.name ?? '')) this.signedWith(args[1], node);
    // const move = db.transaction((id) => ...); move(id), move.immediate(id)
    const held = f.atOnce ?? (/^(?:default|deferred|immediate|exclusive)$/.test(f.name ?? '') ? f.recv?.atOnce : null);
    if (held && this.trace && !this.stack.some((s) => s.node === held.g.node)) return this.transacted(held.v, held.g, held.f, args);
    const v = x({ name: f.name ?? null, recv: f.recv, ext: f.ext, args, call: true, deps: f.deps, glob: f.glob, ...(works ? { pure: true, worked: true } : {}), ...(f.missing ? { why: f.why, missing: true } : {}), ...this.at(node), of: f });
    this.emit('call', node, { v });
    if (f.missing && this.trace) this.lost(f.why, node, { given: args });
    // return guard(c, next), whose code is not here: it may refuse, and where
    // it does not the request goes on.
    const on = this.trace && args.find((a) => a.goesOn);
    if (on) { hold(this, maybeFact(`${f.name ?? 'what it is handed to'}${f.ext?.spec ? ` of ${f.ext.spec}` : ''} (${v.file}:${v.line}) runs before it and is not known`, { spec: f.ext?.spec, name: f.name })); this.call(on, [], node); return UNDEF; }
    // What a sign-in library is configured with runs when it decides, not here.
    const fns = SIGN_IN.test(f.ext?.spec ?? '') && !/firestore|database/.test(f.ext.spec) ? [] : args.flatMap((a) => (a.k === 'obj' ? [...a.props.values()] : [a])).filter((a) => a.k === 'fn');
    // What a server of tools or of a schema is given when it is made runs when
    // a request is passed to it.
    if (SERVES.test(f.ext?.spec ?? '')) {
      if (!this.trace) { v.runs = args.flatMap((a) => functionsIn(a)); if (f.recv?.k === 'x') (f.recv.runs ??= []).push(...v.runs); }
      else for (const g of new Set([...chain(v).slice(0, -1).map((l) => l.v), ...args].flatMap((a) => [...within(a)]).flatMap((w) => w.runs ?? []))) if (!this.stack.some((s) => s.node === g.node)) this.ways([{ run: () => { this.enter(g, g.node.params.map((p, i) => (i < 2 ? this.fw.asked(p.name) : x({ name: p.name ?? 'argument', param: i }))), g.node); return null; } }, { run: null }]);
    }
    if (f.name === 'transaction' && args.length === 1 && args[0].k === 'fn' && /^(?:better-sqlite3|bun:sqlite)$/.test(specOf(v) ?? '')) { v.atOnce = { v, g: args[0], f }; return v; }
    const results = [];
    // memoize(load), new DataLoader(load), new Breaker(call): what it was
    // given where the module starts runs when a request asks it.
    if (!this.trace || WRAPS.test(f.name ?? '')) { const held = WRAPS.test(f.name ?? '') || (f.ext && !SIGN_IN.test(f.ext.spec)) ? args.flatMap((a, i) => (a.k === 'fn' && i === 0 ? [a] : a.k === 'obj' ? [...a.props].filter(([k]) => GETS.test(k)).map(([, w]) => w) : [])).filter((a) => a.k === 'fn') : []; if (held.length) v.wraps = held; }
    if (this.trace) {
      const by = f.wraps ?? (f.recv?.wraps && ASKED.test(f.name ?? '') ? f.recv.wraps : null);
      for (const g of by ?? []) if (!this.stack.some((s) => s.node === g.node)) this.ways([{ run: () => { results.push(settled(this.awaited(this.enter(g, /^load(?:Many)?$/.test(f.name ?? '') ? [arr(args, true)] : g.node.params.map((p, i) => args[i] ?? x({ name: p.name ?? 'argument', param: i })), g.node)))); return null; } }, { run: null }], 'what a wrapper was given');
    }
    // tx.rollback() throws, for transaction() to undo what was done.
    if (this.trace && f.name === 'rollback' && !args.length && f.recv?.inside) throw new Thrown(x({ name: 'TransactionRollbackError', err: true, ...this.at(node) }));
    if (this.trace && fns.length === 1 && (/^\$?transaction$/.test(f.name ?? '') || f.name === 'execute' && f.recv?.name === 'transaction' || f.name === 'startSpan' && /sentry/.test(specOf(v) ?? '')) && !/sqlite/.test(specOf(v) ?? '')) return this.transacted(v, fns[0], f);
    for (const g of fns) {
      // db.query(sql, values, (err, result) => ...): what was asked for comes there.
      const told = this.trace && g === args.at(-1) && g.node.params.length > 1 && /^(?:query|execute|get|all|exec|find\w*)$/.test(f.name ?? '') && /^_?e(?:rr(?:or)?)?$/i.test(g.node.params[0].name ?? '');
      if (told) { this.ways([{ run: () => { this.enter(g, [x({ name: 'error', err: true }), v], g.node); return null; } }, { run: null }], 'a callback'); continue; }
      this.ways([{ facts: [fact({ is: 'within', how: `within:${idOf(v)}`, call: v })], run: () => { results.push(settled(this.enter(g, g.node.params.map((p, i) => works && i === 0 && args[0] !== g ? this.element(args[0]) : x({ name: p.name ?? 'argument', ...(/^err(?:or)?$/i.test(p.name ?? '') || i === 0 && (f.name === 'on' && isStr(args[0]) && args[0].v === 'error' || g.node.params.length > 1 && g === args.at(-1) && /^(?:e|er|ex|failure)$/.test(p.name ?? '')) ? { err: true } : {}), param: i, recv: undefined, ...(f.name === 'onConflict' ? { from: f } : {}), deps: [f.recv ?? v, ...(i === 0 && /map|each|filter|all|queue|batch|parallel|limit/i.test(`${f.name ?? ''} ${f.ext?.spec ?? ''}`) ? args.filter((a) => a.k === 'arr' || a.k === 'x' && first(a, (w) => w.src)) : [])], from: f, ...(f.err && i === 0 ? { err: true } : {}) })), node))); return null; } }, { run: null }], 'a callback');
    }
    if (results.length) touched(v);
    if (results.length) v.deps = [...(v.deps ?? []), ...results];
    return this.fw.readOut?.(v) ?? v;
  }

  // transaction(async (tx) => ...): run once and waited for, so what holds at
  // its end holds after it, and what it throws is thrown.
  // With sent, the function that better-sqlite3 made of it is being called.
  transacted(v, g, f, sent = null) {
    const before = this.facts;
    const drizzle = /^drizzle/.test(specOf(v) ?? '');
    const inside = fact({ is: 'within', how: `within:${idOf(v)}`, call: v });
    const given = sent ?? g.node.params.map((p, i) => x({ name: p.name ?? 'argument', param: i, deps: [f.recv].filter(Boolean), from: f, ...(drizzle && i === 0 ? { inside: true } : {}) }));
    this.facts = union(before, [inside]);
    let r;
    try { r = this.enter(g, given, g.node); } catch (e) { if (!(e instanceof Thrown) || sent) throw e; this.facts = before; return { k: 'p', v: UNDEF, throws: e.v }; }
    const out = settled(r);
    touched(v);
    v.deps = [...(v.deps ?? []), out];
    const held = union(this.facts, r?.k === 'p' && r.facts || NONE);
    if (sent) { this.facts = union(before, [...this.facts].filter((q) => q.key !== inside.key)); return out; }
    this.facts = before;
    return r?.k === 'p' && r.throws ? r : { k: 'p', v, facts: held.filter ? union(before, [...held].filter((q) => q.key !== inside.key)) : held };
  }

  // pipe(body, omit(['id']), (b) => ({ ...b })): one after the other, and
  // flow() the same with its value still to come.
  piped(f, args, node) {
    const name = f.name?.split(/[/.]/).at(-1);
    const each = (fns) => (v) => fns.reduce((got, g) => {
      if (g.k === 'fn' || g.k === 'nat') return settled(this.awaited(this.call(g, [got], node)));
      return g.k === 'x' && g.call && g.of ? settled(this.call(g.of, [got, ...g.args ?? []], node)) : x({ name: 'pipe', deps: [got, g] });
    }, v);
    const all = args.flatMap((a) => (a.k === 'arr' ? a.items : [a]));
    if (/^(?:flow|createPipe|compose|flowRight)$/.test(name) || name === 'pipe' && /ramda/.test(f.ext.spec)) { const run = each(/^(?:compose|flowRight)$/.test(name) ? all.toReversed() : all); return nat(name, (_, [v]) => run(v ?? UNDEF)); }
    if (name === 'pipe' && args.length > 1) return each(args.slice(1))(settled(args[0]));
    // pipe(urls, map((url) => fetch(url)))
    if (/^(?:map|forEach|filter|flatMap)$/.test(name) && args.length === 2 && args[1].k === 'fn' && ['x', 'arr'].includes(args[0].k)) { const r = this.call(args[1], [this.element(args[0]), x({ name: 'index' })], node); return arr([name === 'map' || name === 'flatMap' ? r : this.element(args[0])], true); }
    return name === 'take' && args.length === 2 && args[0].k !== 'c' ? args[0] : null;
  }

  // What a package like lodash gives back that still holds the items of the
  // list it was given.
  worked(name, [list, f], node) {
    if (/^(?:once|memoize)$/.test(name ?? '') && list.k === 'fn') return list;
    if (list.k !== 'arr' && !list.src) return null;
    if (/^(?:sortBy|orderBy|uniq|uniqBy|shuffle|reverse|cloneDeep|clone|castArray)$/.test(name ?? '')) return list;
    if (/^(?:first|head|last|maxBy|minBy|sample)$/.test(name ?? '')) return any([{ v: this.element(list), facts: NONE }, { v: UNDEF, facts: NONE }]);
    if (name === 'chunk') return arr([list], true);
    if (name === 'keyBy' || name === 'indexBy') return x({ name, deps: [list], each: this.element(list) });
    if (name === 'groupBy') return x({ name, deps: [list], each: arr([this.element(list)], true) });
    return null;
  }

  // How the running code was reached from the top of a module, as text: two
  // modules that call createApp() the same way are given the same app. Null
  // when an argument has no text.
  way(stack = this.stack) {
    if (stack.length < 2 || stack.some((s, i) => i && (!s.args || s.args.open))) return null;
    const list = [];
    for (const s of stack.slice(1)) {
      const g = [];
      for (const a of s.args) { const k = this.givenKey(a); if (k === null) return null; g.push(k); }
      list.push(`${nodeId(s.node)}(${g.join(';')})`);
    }
    return { from: stack[0].mod.file, key: list.join('>') };
  }

  // What a call is given, as text: the same text is the same call. Null for
  // what can change between two calls, or is made anew for each request.
  givenKey(v, depth = 0) {
    switch (v.k) {
      case 'c': return `${typeof v.v}:${v.v}`;
      case 'x': return v.props ? null : `x${idOf(v)}`;
      case 'nat': case 'cls': return `f${idOf(v)}`;
      case 'fn': return v.env.parent && v.env.vars.born > this.builtAt ? null : `f${nodeId(v.node)}@${v.env.n}`;
      case 'tpl': { const p = v.parts.map((q) => (typeof q === 'string' ? JSON.stringify(q) : this.givenKey(q, depth + 1))); return p.includes(null) ? null : `t(${p.join('+')})`; }
      case 'arr': { if (depth > 3 || v.items.length > 20) return null; const p = v.items.map((q) => this.givenKey(q, depth + 1)); return p.includes(null) ? null : `[${p.join(',')}${v.open ? ',...' : ''}]`; }
      case 'obj': {
        if (depth > 3 || v.cls || v.cred || v.props.size > 20 || v.spread.length) return null;
        const p = [...v.props].map(([k, q]) => { const g = this.givenKey(q, depth + 1); return g === null ? null : `${k}=${g}`; });
        return p.includes(null) ? null : `{${p.join(',')}}`;
      }
      case 'any': { const p = v.alts.map((a) => (a.facts.length ? null : this.givenKey(a.v, depth + 1))); return p.includes(null) ? null : `(${p.join('|')})`; }
      default: return null;
    }
  }

  // What a helper filled in is undone when the request that called it ends:
  // the next one is given a copy, and a function or a Map, which cannot be
  // copied, is made again.
  settledCopy(v) { const seen = new Map(); return v.k === 'p' ? { ...v, v: this.still(v.v, seen) } : this.still(v, seen); }
  keeps(v, depth = 0) {
    if (!v?.k || depth > 6) return depth <= 6;
    switch (v.k) {
      case 'fn': case 'map': return false;
      case 'p': return this.keeps(v.v, depth + 1);
      case 'any': return v.alts.every((a) => this.keeps(a.v, depth + 1));
      case 'arr': return v.items.every((i) => this.keeps(i, depth + 1));
      case 'obj': return [...v.props.values(), ...v.spread].every((w) => this.keeps(w, depth + 1));
      default: return true;
    }
  }

  // The same helper given the same things does the same: what it did the
  // first time is kept, when it wrote to nothing but what it made itself.
  enter(f, args, node, self = null) {
    const top = f.env.vars.born <= this.builtAt && !f.self && (!self || self.k !== 'obj' && self.k !== 'app');
    if (!this.trace || !top || this.dirty) return this.run(f, args, node, self);
    const given = args.map((a) => this.givenKey(a));
    if (given.includes(null)) return this.run(f, args, node, self);
    const key = `${nodeId(f.node)}@${f.env.n}(${given.join(';')}${args.open ? ';...' : ''})${this.stack.length > DEPTH - 20 ? this.stack.length : ''}`;
    const had = this.calls.get(key);
    const facts = this.facts;
    const { events, lost } = this.trace;
    // A list another route has put something in since: what was kept is of before.
    if (had && had.waits.every(([l, n]) => (l.given?.length ?? 0) === n)) {
      for (const w of had.waits) { (this.trace.emptied ??= new Set()).add(w[0]); (this.trace.waits ??= []).push(w); }
      for (const e of had.events) events.push({ ...e.e, own: this.trace.own, mine: this.trace.mine, on: this.onPath(), facts: facts.plus(e.more) });
      for (const l of had.lost) lost.push({ ...l.e, own: this.trace.own, facts: facts.plus(l.more) });
      this.facts = facts.plus(had.more);
      if (had.threw) throw new Thrown(had.threw);
      return had.p ? { ...had.v, facts: facts.plus(had.p) } : had.v;
    }
    const [mark, nEvents, nLost, at] = [this.trail.length, events.length, lost.length, now()];
    let v = null;
    let threw = null;
    // Knowing nothing of the caller's way here, or the next caller would be
    // given what this one had proved.
    this.facts = NONE;
    const { dirty: wasDirty, asks } = this;
    const { cuts, waits } = this.trace;
    const nWaits = waits?.length ?? 0;
    const full = () => {
      for (let i = nEvents; i < events.length; i++) events[i] = { ...events[i], facts: facts.plus(events[i].facts) };
      for (let i = nLost; i < lost.length; i++) lost[i] = { ...lost[i], facts: facts.plus(lost[i].facts) };
      this.facts = facts.plus(this.facts);
    };
    try { v = this.run(f, args, node, self); } catch (e) { if (!(e instanceof Thrown)) { full(); throw e; } threw = e; }
    if (!wasDirty && this.dirty) this.settleIn(mark, at, !threw && args.every((a) => a.k === 'c'));
    const own = this.trail.slice(mark).every((t) => (t.o ?? t.map).born > at);
    // What was read in part here may be read whole for the next route.
    if (own && !this.dirty && this.asks === asks && this.trace.cuts === cuts && events.length - nEvents < 200 && (!v || v.k !== 'p' || !v.throws) && (this.trail.slice(mark).every((t) => t.map === this.births) || !v || this.keeps(v))) this.calls.set(key, { waits: this.trace.waits?.slice(nWaits) ?? [], v: v && this.settledCopy(v), threw: threw?.v ?? null, p: v?.k === 'p' && v.facts ? [...v.facts] : null, more: [...this.facts], events: events.slice(nEvents).map((e) => ({ e, more: [...e.facts] })), lost: lost.slice(nLost).map((e) => ({ e, more: [...e.facts] })) });
    full();
    if (v?.k === 'p' && v.facts) v = { ...v, facts: facts.plus(v.facts) };
    if (threw) throw threw;
    return v;
  }

  // if (!db) db = drizzle(new Pool(...)); return db: made once, by whichever
  // request comes first, and the same for all that follow.
  settleIn(mark, at, alone) {
    const late = this.trail.slice(mark).filter((t) => !((t.o ?? t.map).born > at));
    const first = late.filter((t, i) => late.findIndex((q) => (q.o ?? q.map) === (t.o ?? t.map) && q.key === t.key) === i);
    // A Map it keeps what it read in is one that requests fill.
    const once = (t) => { if (t.key === 'open' && t.o?.k === 'map') return true; const v = this.now(t.o ?? t.map, t.key); return t.key === 'v' && !!t.o && v?.k !== 'c' && !holdsAny(v) && !(t.old?.k === 'c' && t.old.v) && !holdsAny(t.old); };
    if (!first.length) { this.dirty = false; return; }
    if (!alone || !first.every(once)) return;
    // Whether the pool made at start is there is not told by what made it: it
    // is, and another just like it says nothing new.
    for (const t of first) {
      if (t.old?.k && !alts(t.old).some(({ v }) => v.k === 'c')) t.o[t.key] = t.old;
      else for (const w of within(this.now(t.o, t.key)?.k ? t.o[t.key] : null)) if (w.fresh) { w.fresh = false; touched(w); }
    }
    this.trail = [...this.trail.slice(0, mark), ...this.trail.slice(mark).filter((t) => !late.includes(t))];
    this.dirty = false;
  }

  // A function of the project, run with these arguments.
  run(f, args, node, self = null) {
    // One that is given other functions, or is on another step of a list, is
    // not the same again: compose(), withSpan('a', () => withSpan('b', ...)).
    const again = this.stack.filter((s) => s.node === f.node);
    const other = (s) => s.env !== f.env || args.some((a, i) => a !== s.args?.[i] && (a.k === 'fn' && a.node !== s.args?.[i]?.node || a.k === 'c' && typeof a.v === 'number' && a.v !== s.args?.[i]?.v));
    const deep = again.length;
    // app.use(log) four times over: each is a step nearer the route, and never the same again.
    const next = args.find((a) => a.k === 'nat' && a.name === 'next');
    const onward = !!this.trace && !!next && !again.some((s) => s.args?.includes(next));
    if (this.stack.length > DEPTH && onward) this.trace.blind ??= { ...this.at(node), why: 'more functions run one inside another than are followed' };
    if (this.stack.length > DEPTH || !onward && deep > (this.trace ? 2 : 24) && (deep > 12 || again.filter((s) => !other(s)).length > 2 || !this.trace)) {
      if (!this.trace && [...args, f.self].some((a) => a?.k === 'app')) this.lost(`${f.name ?? 'a function'}() adds to the app and calls itself too many times to follow`, node, { mount: true });
      // What a function does the third time round, it did the first.
      return x({ name: f.name, args, call: true, again: true, ...this.at(node) });
    }
    const env = new Env(f.env);
    const n = f.node;
    if (!this.trace && this.endless.has(n) && ![...args, self, f.self].some((a) => a?.k === 'app')) return x({ name: f.name, args, call: true, ...this.at(node) });
    const [taken, touching, under] = [this.steps, this.apps, this.conds];
    const began = this.trace?.events.length;
    const were = this.trace?.raised?.length ?? 0;
    const from = this.trail.length;
    const span = () => (this.trace ? { from, span: [began, this.trace.events.length, were, this.trace.raised?.length ?? 0] } : {});
    this.ran.add(n);
    this.stack.push({ mod: f.mod, node: n, args, env: f.env });
    const { nest } = this;
    const frame = { fn: f, returns: [], mark: this.trail.length, conds: this.conds.length, nest };
    this.frames.push(frame);
    const facts = this.facts;
    let thrown = null;
    let lost = false;
    try {
      if (n.type !== 'ArrowFunctionExpression') {
        env.vars.set('this', { v: f.self ?? self ?? UNDEF });
        env.vars.set('arguments', { v: arr([...args], !!args.open) });
        if (f.home) env.vars.set('super', { v: f.home });
      } else if (f.self) env.vars.set('this', { v: f.self });
      n.params.forEach((p, i) => {
        if (p.type === 'RestElement') { this.bind(p.argument, arr(args.slice(i), !!args.open), env); return; }
        const spread = args.findIndex((a) => a.spreadOf);
        this.bind(p, args[i] && spread !== i ? args[i] : args.open && spread >= 0 && i >= spread ? x({ name: p.name ?? 'argument', deps: [args[spread]] }) : args[i] ?? UNDEF, env);
      });
      if (n.body.type !== 'BlockStatement') { const v = this.expr(n.body, env); frame.returns.push({ v, facts: this.facts, writes: null }); } else {
        this.hoist(n.body.body, env, f.mod);
        const r = this.block(n.body.body, env);
        if (!r) frame.returns.push({ v: UNDEF, facts: this.facts, writes: null });
      }
    } catch (e) {
      // createApp() { const rules = compileAll(); app.use(guard); ... }: what
      // took so long made no app and added nothing to one, so what it gives
      // back is not known, and the app below it is still read.
      const beside = e instanceof Spent && !this.trace && this.total <= ALL && this.apps === touching && !this.appFiles?.has(f.mod.file) && this.steps - taken > STEPS / 2 && ![...args, self, f.self].some((a) => a?.k === 'app');
      if (!beside && !(e instanceof Thrown)) throw e;
      if (beside) lost = true; else thrown = e;
    } finally {
      this.nest = nest;
      this.stack.pop();
      this.close(frame);
    }
    if (lost) {
      this.endless.add(n);
      this.undo(frame.mark);
      Object.assign(this, { facts, conds: under.slice(0, frame.conds), steps: taken });
      return x({ name: f.name, args, call: true, ...this.at(node) });
    }
    env.over = true;
    // return Promise.reject(e) is a throw, and what a returned promise proved
    // holds for the caller that awaits this one.
    const outs = n.async ? frame.returns.filter((o) => !(o.v?.k === 'p' && o.v.throws)).map((o) => (o.v?.k === 'p' && o.v.facts ? { ...o, facts: union(o.facts, o.v.facts) } : o)) : frame.returns;
    if (n.generator && this.trace) {
      if (outs.length) this.leaving(frame.mark, outs); else this.undo(frame.mark);
      this.facts = facts;
      return arr([...new Set(frame.yields ?? [])], true);
    }
    if (!outs.length) {
      thrown ??= frame.returns.length ? new Thrown(frame.returns[0].v.throws) : null;
      this.undo(frame.mark);
      this.facts = facts;
      if (n.async) return { k: 'p', v: UNDEF, throws: thrown?.v ?? UNDEF, ...span() };
      if (n.generator) return x({ name: f.name, args, call: true });
      throw thrown ?? new Thrown(UNDEF);
    }
    this.leaving(frame.mark, outs);
    // return token ? verify(token) : null: a promise on one way only.
    const opened = (a) => (a.v.k === 'p' && !a.v.throws ? alts(settled(a.v)).map((b) => ({ v: b.v, facts: union(union(a.facts, a.v.facts ?? NONE), b.facts) })) : [a]);
    const settledOuts = n.async ? outs.flatMap((o) => alts(settled(o.v)).flatMap(opened).map((a) => ({ v: a.v, facts: union(o.facts, a.facts) }))) : outs.map((o) => ({ v: o.v, facts: o.facts }));
    const v = any(settledOuts);
    if (n.generator) return arr([v], true);
    if (!n.async) return v;
    // An async function's checks hold once it is awaited, not before.
    const held = this.facts;
    this.facts = facts;
    return { k: 'p', v, facts: held, ...(this.trace ? { calls: this.trace.events.slice(began).filter((e) => e.type === 'call'), ...span() } : {}), ...(frame.late ? { late: frame.late } : {}) };
  }

  // The state after a function: with no writes noted, a way out is the last
  // thing that was run, in no branch, and what it left still stands.
  leaving(mark, outs) {
    if (outs.length === 1 && !outs[0].writes) { this.facts = outs[0].facts; this.tidy(mark); return; }
    this.join(mark, outs.map((o) => ({ writes: o.writes ?? this.written(mark), facts: o.facts })));
  }

  klass(n, env) {
    env.hold();
    const sup = n.superClass ? this.expr(n.superClass, env) : null;
    const mod = this.stack.at(-1).mod;
    const cls = { k: 'cls', node: n, env, mod, name: n.id?.name ?? null, sup: sup?.k === 'cls' ? sup : null, base: sup && sup.k !== 'cls' ? sup : null, methods: new Map(), setters: new Map(), statics: new Map(), fields: [], ctor: null };
    const scope = new Env(env);
    if (n.id) scope.vars.set(n.id.name, { v: cls });
    cls.scope = scope;
    for (const m of n.body.body) {
      const key = m.key && !m.computed ? m.key.name ?? m.key.value ?? `#${m.key.id?.name}` : null;
      if (m.type === 'ClassMethod' || m.type === 'ClassPrivateMethod') {
        const f = { ...this.fn(m, scope, mod, key), home: sup, getter: m.kind === 'get' };
        if (m.kind === 'constructor') cls.ctor = f; else if (m.kind === 'set') { if (!m.static) cls.setters.set(String(key), f); } else if (m.kind !== 'set') (m.static ? cls.statics : cls.methods).set(String(key), f);
      } else if (/^Class(?:Private|Accessor)?Property$/.test(m.type) && !m.declare) {
        if (m.static) { cls.statics.set(String(key), m.value ? this.expr(m.value, scope) : UNDEF); } else cls.fields.push({ key: String(key), value: m.value });
      } else if (m.type === 'StaticBlock') { scope.vars.set('this', { v: cls }); this.block(m.body, scope); }
    }
    this.decorate(cls, n, scope);
    return cls;
  }

  // What the project's own decorators do with a class and its methods. A
  // decorator is given (class, name) as TypeScript's older kind is, or
  // (method, context) as the standard says; its own parameters tell which.
  decorate(cls, n, env) {
    const run = (list, target, name) => {
      for (const d of [...list ?? []].reverse()) {
        const f = settled(this.expr(d.expression, env));
        if (f.k !== 'fn') continue;
        const second = f.node.params[1];
        const standard = second && (second.type === 'ObjectPattern' || /^(?:c|ctx|context)$/i.test(second.name ?? '') || /DecoratorContext/.test(f.mod?.text?.slice(second.start, second.end) ?? ''));
        const init = nat('addInitializer', (e, [g]) => { if (g) (cls.inits ??= []).push(g); return UNDEF; });
        const value = name === null ? cls : cls.methods.get(name) ?? cls.statics.get(name) ?? UNDEF;
        this.call(f, standard ? [value, obj([['name', con(name ?? cls.name)], ['kind', con(name === null ? 'class' : 'method')], ['addInitializer', init]])] : name === null ? [cls] : [target, con(name), obj([['value', value]])], d);
      }
    };
    const proto = obj([['constructor', cls]]);
    for (const m of n.body.body) if (m.decorators?.length && m.key && !m.computed) run(m.decorators, m.static ? cls : proto, String(m.key.name ?? m.key.value));
    run(n.decorators, cls, null);
  }

  construct(f, args, node) {
    if (f.k === 'any') return any(f.alts.filter((a) => a.v.k !== 'c').map((a) => ({ v: this.construct(a.v, args, node), facts: a.facts })));
    const own = this.fw.construct?.(f, args, this, node);
    if (own) this.apps++;
    if (own) return own;
    if (f.k === 'nat') return f.make ? f.make(this, args, node) : f.call(this, args, node, null) ?? UNDEF;
    if (f.k === 'fn') { const self = obj(); const r = this.enter(f, args, node, self); return r.k === 'c' ? self : r; }
    if (f.k !== 'cls') { const v = this.unknownCall(f, args, node); v.made = true; v.always = true; touched(v); if (this.trace) v.fresh = true; else this.fw.built?.(v, node, this); return v; }
    let base = f;
    while (base.sup) base = base.sup;
    // A container makes one with arguments that are not known.
    if (!this.trace) for (let c = f; c; c = c.sup) c.made ||= !args.some((a) => a?.injected);
    const self = (base.base && this.fw.construct?.(base.base, args, this, node)) || Object.assign(obj(), base.base ? { foreign: base.base } : {});
    self.cls = f;
    if (self.props) this.begun(self.props);
    const was = this.inside;
    if (/^DurableObject$|^Agent$|^McpAgent$/.test(base.base?.name ?? '')) this.inside = f.name ?? base.base.name;
    try { this.init(self, f, args, node); } finally { this.inside = was; }
    return self;
  }

  // class NotFound extends Error: the message it was made with.
  inherit(self, base, args, node) {
    const made = base.k === 'nat' && self.k === 'obj' ? base.call(this, args, node, null) : null;
    if (base.k === 'nat' && /^(?:Map|Set|WeakMap)$/.test(base.name ?? '') && self.k === 'obj') { const inner = base.make?.(this, args, node); if (inner?.k === 'map') this.field(self, 'inner', inner); }
    if (made?.k === 'obj' && made.error) for (const [k, v] of made.props) if (k !== 'name') this.put(self.props, k, v);
  }

  init(self, cls, args, node) {
    const scope = new Env(cls.scope);
    scope.vars.set('this', { v: self });
    const fields = () => {
      this.stack.push({ mod: cls.mod, node: cls.node });
      try { for (const p of cls.fields) this.setMember(self.k === 'obj' ? { ...self, cls: null } : self, con(p.key), p.value ? this.expr(p.value, scope) : UNDEF, node); } finally { this.stack.pop(); }
    };
    if (!cls.ctor) { if (cls.sup) this.init(self, cls.sup, args, node); else if (cls.base) this.inherit(self, cls.base, args, node); fields(); return; }
    const own = () => {
      fields();
      cls.ctor.node.params.forEach((p, i) => { if (p.type === 'TSParameterProperty') this.setMember(self, con(p.parameter.name ?? p.parameter.left?.name), args[i] ?? (p.parameter.right ? this.expr(p.parameter.right, cls.scope) : UNDEF), node); });
    };
    // A subclass has its fields only once super() is done.
    const depth = this.supers.length;
    if (cls.sup || cls.base) this.supers.push(own); else own();
    try { this.enter({ ...cls.ctor, home: cls.sup ?? cls.base ?? undefined }, args, node, self); } finally { this.supers.length = depth; }
  }

  enumOf(s, env) {
    const o = obj();
    let n = 0;
    for (const m of s.body?.members ?? s.members ?? []) {
      const v = m.initializer ? this.expr(m.initializer, env) : con(n);
      if (v.k === 'c' && typeof v.v === 'number') n = v.v + 1;
      o.props.set(m.id.name ?? m.id.value, v.k === 'c' ? { ...v, member: m.id.name ?? m.id.value } : v);
    }
    return o;
  }

  // Whether a value came, in any part, from something for which f holds.
  has(v, f, stop) { for (const w of within(v, stop)) if (f(w)) return true; return false; }
}

