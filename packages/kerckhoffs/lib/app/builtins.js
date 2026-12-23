// JavaScript's own objects and methods, as far as they carry a value from
// one place to another: what lib/app/evaluate.js needs so that a request's
// field stays that field through String(), trim(), a map() or a Promise.

import { text, keyOf, ofKey, matching, ofEach, con, UNDEF, NULL, x, nat, obj, arr, promise, settled, any, alts, NONE, meetAll, union, truth, isStr, could, quick, LONGEST } from './values.js';
import { Thrown } from './evaluate.js';

// Methods that turn a value into another form of itself, decide nothing and
// reach nothing outside.
export const PURE = new Set(['toString', 'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'normalize', 'slice', 'substring', 'substr', 'split', 'replace', 'replaceAll', 'match', 'matchAll', 'at', 'charAt', 'charCodeAt', 'codePointAt', 'concat', 'padStart', 'padEnd', 'repeat', 'toFixed', 'valueOf', 'startsWith', 'endsWith', 'includes', 'indexOf', 'lastIndexOf', 'search', 'test', 'exec', 'join', 'reverse', 'flat', 'keys', 'values', 'entries', 'has', 'getAll', 'localeCompare', 'toISOString', 'getTime', 'toJSON', 'toLocaleString']);
const CONVERT = new Set(['toString', 'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'normalize', 'valueOf']);

// v in another form: still the request's field.
export const same = (v, name) => (v.k === 'c' ? v : x({ name, conv: true, deps: [v] }));

function matches(re, v) {
  if (!isStr(v) || !quick(re.v, v.v.length)) return null;
  try { return new RegExp(re.v, re.flags.replace(/[gy]/g, '')).test(v.v); } catch { return null; }
}

const derived = (name, deps, more) => x({ name, deps, ...more });
const num = (v) => (v?.k === 'c' && typeof v.v === 'number' ? v.v : null);

function stringMethod(ev, o, k) {
  if (!PURE.has(k)) return null;
  return nat(k, (_, args) => {
    const a = args.map((q) => (q.k === 'c' ? q.v : undefined));
    if (o.k === 'c' && typeof o.v === 'string') {
      const s = o.v;
      const all = args.every((q) => q.k === 'c') && s.length * Math.max(1, ...args.map((q) => String(q.v).length)) <= LONGEST && !(k === 'normalize' && args.length) && !(k.startsWith('replace') && String(args[1]?.v).includes('$'));
      if (all && ['startsWith', 'endsWith', 'includes', 'indexOf', 'lastIndexOf', 'slice', 'substring', 'substr', 'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'charAt', 'at', 'concat', 'toString', 'normalize', 'localeCompare', 'replace', 'replaceAll'].includes(k)) return con(s[k](...a));
      if (all && k === 'split') return arr(s.split(...a).map(con));
      if (all && (k === 'padStart' || k === 'padEnd') && a[0] < 1000) return con(s[k](...a));
      if (k === 'match' && args[0]?.k === 're') { const m = matches(args[0], o); if (m === false) return NULL; }
    }
    // A path parameter holds no slash, so where a path is cut is known.
    if (o.k === 'tpl' && k === 'split' && args.length === 1 && args[0].k === 'c' && args[0].v === '/' && o.parts.every((p) => typeof p === 'string' || p.src?.in === 'param' && !p.pattern && !p.src.valid)) {
      const out = [[]];
      for (const p of o.parts) if (typeof p === 'string') p.split('/').forEach((q, i) => { if (i) out.push([]); if (q) out.at(-1).push(q); }); else out.at(-1).push(p);
      return arr(out.map((p) => (p.length ? text(p) : con(''))));
    }
    // The beginning of a text whose end is open can still be known.
    if (o.k === 'tpl' && k === 'startsWith' && isStr(args[0]) && typeof o.parts[0] === 'string') {
      const [head, want] = [o.parts[0], args[0].v];
      if (head.startsWith(want)) return con(true);
      if (!want.startsWith(head)) return con(false);
    }
    if (CONVERT.has(k)) return same(o, k);
    return x({ name: k, recv: o, args, call: true, pure: true });
  });
}

function arrayMethod(ev, o, k) {
  const known = o.k === 'arr' && !o.open;
  const items = o.k === 'arr' ? o.items : null;
  const each = (e, f, node, more = []) => (known ? items.map((v, i) => e.call(f, [v, con(i), o, ...more], node)) : [once(e, f, node)]);
  const once = (e, f, node) => { let r = UNDEF; e.ways([{ run: () => { r = e.call(f, [e.element(o), x({ name: 'index' }), o], node); return null; } }, { run: null }], 'a loop'); return r; };
  switch (k) {
    case 'map': case 'flatMap': return nat(k, (e, [f], node) => {
      if (!f) return arr([], true);
      const out = each(e, f, node);
      if (k === 'flatMap') return arr(out.flatMap((v) => (v.k === 'arr' ? v.items : [v])), !known || out.some((v) => v.k === 'arr' && v.open));
      return arr(out, !known);
    });
    case 'forEach': return nat(k, (e, [f], node) => { if (f) each(e, f, node); return UNDEF; });
    case 'filter': return nat(k, (e, [f], node) => {
      if (!f) return o;
      if (f.k === 'nat' && f.name === 'Boolean' && known) { const t = items.map(truth); return arr(items.filter((_, i) => t[i] !== false), t.includes(null)); }
      const { facts } = e;
      const held = each(e, f, node).map((v) => e.holds(settled(v)));
      e.facts = facts;
      if (!known) return x({ name: 'filter', deps: [o], conv: true, open: true, holding: held[0].T });
      return arr(items.filter((_, i) => held[i].T), held.some((h) => h.T && h.F));
    });
    case 'some': case 'every': case 'find': case 'findIndex': case 'findLast': return nat(k, (e, [f], node) => {
      if (!f) return x({ name: k, deps: [o] });
      if (!known) { const r = once(e, f, node); const h = e.holds(settled(r)); return k === 'find' || k === 'findLast' ? any([{ v: e.element(o), facts: h.T ?? NONE }, { v: UNDEF, facts: NONE }]) : k === 'findIndex' ? x({ name: k, recv: o, call: true, pure: true, holding: h.T }) : someOf(k, o, e.holds(settled(r)), r); }
      const facts = e.facts;
      const held = each(e, f, node).map((r) => e.holds(settled(r)));
      e.facts = facts;
      if (k === 'some') return held.some((h) => !h.F) ? con(true) : held.every((h) => !h.T) ? con(false) : e.asValue({ T: meetAll(held.filter((h) => h.T).map((h) => h.T)), F: held.reduce((a, h) => union(a, h.F ?? NONE), NONE) });
      if (k === 'every') return held.some((h) => !h.T) ? con(false) : held.every((h) => !h.F) ? con(true) : e.asValue({ T: held.reduce((a, h) => union(a, h.T ?? NONE), NONE), F: NONE });
      const could = held.map((h, i) => ({ h, i })).filter(({ h }) => h.T);
      const sure = could.find(({ h }) => !h.F);
      const list = sure ? could.slice(0, could.indexOf(sure) + 1) : could;
      const val = (i) => (k === 'findIndex' ? con(i) : items[i]);
      return any([...list.map(({ h, i }) => ({ v: val(i), facts: h.T })), ...(sure ? [] : [{ v: k === 'findIndex' ? con(-1) : UNDEF, facts: held.reduce((a, h) => union(a, h.F ?? NONE), NONE) }])]);
    });
    case 'reduce': case 'reduceRight': return nat(k, (e, [f, init], node) => {
      if (!f) return UNDEF;
      if (!known) { const acc = init ?? e.element(o); let r = acc; e.ways([{ run: () => { r = e.call(f, [x({ name: 'total', deps: [acc] }), e.element(o)], node); return null; } }, { run: null }], 'a loop'); return x({ name: 'reduce', deps: [acc, r] }); }
      const list = k === 'reduce' ? items : [...items].reverse();
      let acc = init ?? list[0] ?? UNDEF;
      for (const [i, v] of (init ? list : list.slice(1)).entries()) acc = e.call(f, [acc, v, con(i)], node);
      return acc;
    });
    default: return null;
  }
}

function listMethod(ev, o, k) {
  const { items, open } = o;
  switch (k) {
    case 'push': case 'unshift': return nat(k, (e, args) => { if (o.items.length > 256) { if (!o.open) e.field(o, 'open', true); return x({ name: 'length' }); } e.field(o, 'items', k === 'push' ? [...o.items, ...args] : [...args, ...o.items]); if (args.open || (e.trace === null && e.conds.length)) e.field(o, 'open', true); return x({ name: 'length' }); });
    case 'pop': case 'shift': return nat(k, (e) => { if (o.open || !o.items.length) return o.items.length ? e.element(o) : UNDEF; const v = k === 'pop' ? o.items.at(-1) : o.items[0]; e.field(o, 'items', k === 'pop' ? o.items.slice(0, -1) : o.items.slice(1)); return v; });
    case 'splice': return nat(k, (e) => { e.field(o, 'open', true); return arr(o.items, true); });
    case 'concat': return nat(k, (e, args) => arr([...items, ...args.flatMap((a) => (a.k === 'arr' ? a.items : [a]))], open || args.some((a) => a.k === 'arr' && a.open)));
    case 'slice': return nat(k, (e, [a, b]) => (!open && (!a || num(a) !== null) && (!b || num(b) !== null) ? arr(items.slice(a?.v, b?.v)) : arr(items, true)));
    case 'reverse': case 'toReversed': return nat(k, () => arr([...items].reverse(), open));
    case 'sort': case 'toSorted': return nat(k, (e, [f], node) => {
      const sorted = open ? null : order(e, items, f, node);
      if (!sorted) { if (!e.trace && items.some(builds)) e.lost('a list that builds the app is put in an order chosen at run time', node, { mount: true }); return k === 'sort' ? o : arr(items, open); }
      if (k === 'toSorted') return arr(sorted);
      e.field(o, 'items', sorted);
      return o;
    });
    case 'flat': return nat(k, () => arr(items.flatMap((i) => (i.k === 'arr' ? i.items : [i])), open || items.some((i) => i.k === 'arr' && i.open)));
    case 'join': return nat(k, (e, [s]) => (!open && items.every((i) => i.k === 'c') && items.reduce((t, i) => t + String(i.v).length + (s ? String(s.v).length : 1), 0) <= LONGEST ? con(items.map((i) => i.v).join(s ? s.v : ',')) : x({ name: 'join', deps: [o] })));
    case 'at': return nat(k, (e, [i]) => (!open && num(i) !== null ? items.at(i.v) ?? UNDEF : e.element(o)));
    case 'keys': return nat(k, () => arr(items.map((_, i) => con(i)), open));
    case 'values': return nat(k, () => o);
    case 'entries': return nat(k, () => arr(items.map((v, i) => arr([con(i), v])), open));
    case 'indexOf': case 'includes': return nat(k, (e, [v]) => {
      if (v?.k === 'tpl' && !open && k === 'includes' && items.every((i) => isStr(i) && !could(v, i.v))) return con(false);
      if (v && v.k === 'c' && !open && items.every((i) => i.k === 'c')) return k === 'includes' ? con(items.some((i) => i.v === v.v)) : con(items.findIndex((i) => i.v === v.v));
      return x({ name: k, recv: o, args: v ? [v] : [], call: true, pure: true, among: !open && items.every((i) => i.k === 'c' || i.k === 'x' && !i.src) });
    });
    default: return null;
  }
}

function promiseMethod(ev, o, k) {
  if (k === 'then') return nat(k, (e, [ok, bad], node) => {
    const facts = e.facts;
    if (o.k === 'p' && o.throws) return bad ? promise(e.call(bad, [o.throws], node)) : o;
    const v = e.awaited(o);
    const calls = [...(o.calls ?? []), ...alts(settled(o)).map((a) => ({ type: 'call', v: a.v })).filter((q) => q.v.k === 'x')];
    const r = ok && ok.k !== 'c' ? e.call(ok, [v], node) : v;
    const held = e.facts;
    e.facts = facts;
    const after = settled(r);
    if (bad && bad.k !== 'c') { const mark = e.marks(); const other = settled(e.call(bad, [x({ name: 'error', err: true })], node)); e.ignorePromise(o, mark); e.facts = facts; return { k: 'p', v: any([{ v: after, facts: held }, { v: other, facts }]), calls }; }
    return { k: 'p', v: after, facts: held, calls };
  });
  if (k === 'catch') return nat(k, (e, [bad], node) => {
    const facts = e.facts;
    let other = UNDEF;
    let threw = null;
    const mark = e.marks();
    const err = o.k === 'p' && o.throws ? o.throws : x({ name: 'error', err: true, ...e.at(node) });
    try { if (bad && bad.k !== 'c') other = settled(e.call(bad, [err], node)); } catch (q) { if (!(q instanceof Thrown)) throw q; threw = q.v; }
    e.facts = facts;
    if (o.k === 'p' && o.throws) return threw ? { ...o, throws: threw } : promise(other);
    const v = o.k === 'p' ? settled(o) : o;
    const base = o.k === 'p' && o.facts ? o.facts : facts;
    if (!threw) e.ignorePromise(o, mark);
    return threw ? { k: 'p', v, facts: base } : { k: 'p', v: any([...alts(v).map((a) => ({ v: a.v, facts: union(base, a.facts) })), { v: other, facts }]) };
  });
  if (k === 'finally') return nat(k, (e, [f], node) => { if (f) e.call(f, [], node); return o; });
  return null;
}

const mapOf = (v) => (v?.k === 'map' ? v : null);
function mapMethod(ev, o, k) {
  const { map } = o;
  switch (k) {
    // What a store built at start holds later is not known, except for what
    // it was given and nothing changes.
    case 'get': return nat(k, (e, args) => {
      const key = args[0] && keyOf(args[0]);
      if (!o.open && (isStr(args[0]) || map.has(key) || key?.k === 'fn' || key?.k === 'cls')) return map.get(key) ?? UNDEF;
      return o.open || e.trace ? x({ name: 'get', recv: x({ name: 'Map', store: o }), args, call: true, store: true }) : e.element(arr([...map.values()]));
    });
    case 'has': return nat(k, (e, args) => (isStr(args[0]) && !o.open ? con(map.has(args[0].v)) : !o.open && args[0]?.k === 'tpl' && map.size && ![...map.keys()].some((w) => typeof w !== 'string' || could(args[0], w)) ? con(false) : x({ name: 'has', recv: x({ name: 'Map', store: o }), args, call: true, store: true, among: !o.open })));
    case 'set': case 'add': return nat(k, (e, args) => { if (!e.trace && args[0] && (args[0].k !== 'x' && args[0].k !== 'any' && args[0].k !== 'tpl')) e.put(map, keyOf(args[0]), k === 'add' ? args[0] : args[1] ?? UNDEF); else e.field(o, 'open', true); return o; });
    case 'delete': case 'clear': return nat(k, (e) => { e.field(o, 'open', true); return con(true); });
    case 'keys': return nat(k, () => arr([...map.keys()].map(ofKey), o.open));
    case 'values': return nat(k, () => arr([...map.values()], o.open));
    case 'entries': return nat(k, () => arr([...map].map(([a, b]) => arr([ofKey(a), b])), o.open));
    case 'forEach': return nat(k, (e, [f], node) => { if (f) for (const [a, b] of map) e.call(f, [b, ofKey(a)], node); return UNDEF; });
    case 'size': return o.open ? x({ name: 'size' }) : con(map.size);
    default: return null;
  }
}

// The method k of a value, or null when it has none this reader knows.
// some() over a list not known in full: true only if the test held for one of
// them. every() says nothing when true, since the list may be empty.
const builds = (v) => ['fn', 'app', 'cls'].includes(v.k) || v.k === 'obj' && [...v.props.values()].some((w) => ['fn', 'app', 'cls'].includes(w.k));
// A list in the order its own comparison gives, or null when that is not known.
function order(e, items, f, node) {
  if (items.length > 200) return null;
  if (!f) return items.every(isStr) ? [...items].sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : 0)) : null;
  const out = [];
  for (const v of items) {
    let at = out.length;
    while (at > 0) {
      const c = settled(e.call(f, [out[at - 1], v], node));
      if (c.k !== 'c' || typeof c.v !== 'number') return null;
      if (!(c.v > 0)) break;
      at--;
    }
    out.splice(at, 0, v);
  }
  return out;
}
const someOf = (k, o, held, r) => x({ name: k, deps: [o, r], call: true, pure: true, args: [r], ...(held.T && held.F ? { when: k === 'some' ? { T: held.T, F: union(NONE, held.F.filter(ofEach)) } : { T: union(NONE, held.T.filter(ofEach)), F: NONE } } : {}) });

export function methodOf(ev, o, k) {
  if (k === null) return null;
  switch (o.k) {
    case 'arr': return arrayMethod(ev, o, k) ?? listMethod(ev, o, k);
    case 'p': return promiseMethod(ev, o, k);
    case 'map': return mapMethod(ev, o, k);
    case 'c': case 'tpl': return stringMethod(ev, o, k);
    case 're': return k === 'test' || k === 'exec' ? nat(k, (e, [v]) => { const m = k === 'test' && v ? matches(o, v) ?? matching(v, o) : null; return m === null ? x({ name: k, re: o, recv: o, args: v ? [v] : [], call: true, pure: true }) : con(m); }) : null;
    case 'obj': return k === 'hasOwnProperty' ? nat(k, (e, [a]) => (a?.k === 'c' && !o.spread.length ? con(o.props.has(String(a.v))) : x({ name: k, deps: [o] }))) : k === 'toString' ? nat(k, () => same(o, k)) : null;
    case 'x': {
      const p = promiseMethod(ev, o, k);
      if (p && !(k === 'finally')) return nat(k, (e, args, node) => (args[0]?.k === 'fn' || args[0]?.k === 'nat' ? p.call(e, args, node) : e.unknownCall(x({ name: k, recv: o }), args, node)));
      const a = arrayMethod(ev, o, k);
      // find, filter and the rest are also a database's: only one given a
      // function is an array's.
      if (a) return nat(k, (e, args, node) => (args[0]?.k === 'fn' || args[0]?.k === 'nat' ? a.call(e, args, node) : e.unknownCall(x({ name: k, recv: o }), args, node)));
      if (CONVERT.has(k)) return nat(k, () => same(o, k));
      const input = o.src || o.pure || o.conv;
      if (input && PURE.has(k)) return stringMethod(ev, o, k);
      return null;
    }
    default: return null;
  }
}

const errorOf = (name) => nat(name, (ev, args, node) => obj([['name', con(name)], ['message', args[0] ? same(args[0], 'String') : con('')], ['stack', x({ name: 'stack', stack: true, deps: args.slice(0, 1) })], ['cause', args[1] ? ev.member(args[1], 'cause', node, true) : UNDEF]], { error: name }));

export function globals(ev) {
  const g = new Map();
  const conv = (name, f) => nat(name, (_, [v]) => (!v ? con(f()) : v.k === 'c' ? con(f(v.v)) : same(v, name)));
  g.set('String', { ...conv('String', String), props: new Map([['raw', nat('raw', (e, args) => derived('raw', args))], ['fromCharCode', nat('fromCharCode', (e, args) => derived('fromCharCode', args))]]) });
  g.set('Number', { ...conv('Number', Number), props: new Map([...['parseInt', 'parseFloat'].map((k) => [k, conv(k, Number)]), ...['isInteger', 'isFinite', 'isSafeInteger', 'isNaN'].map((k) => [k, nat(k, (e, [v]) => (v?.k === 'c' ? con(Number[k](v.v)) : x({ name: k, args: v ? [v] : [], call: true, pure: true })))]), ['MAX_SAFE_INTEGER', con(Number.MAX_SAFE_INTEGER)]]) });
  g.set('Boolean', nat('Boolean', (e, [v]) => (v ? e.asValue(e.holds(v)) : con(false))));
  for (const k of ['parseInt', 'parseFloat', 'BigInt']) g.set(k, conv(k, Number));
  g.set('isNaN', nat('isNaN', (e, [v]) => (v?.k === 'c' ? con(Number.isNaN(Number(v.v))) : x({ name: 'isNaN', args: v ? [v] : [], call: true, pure: true }))));
  for (const k of ['encodeURIComponent', 'encodeURI', 'decodeURIComponent', 'decodeURI', 'atob', 'btoa', 'structuredClone', 'escape', 'unescape']) g.set(k, nat(k, (e, [v]) => (v ? (k === 'structuredClone' ? v : x({ name: k, conv: true, encoded: /^encode/.test(k), deps: [v] })) : UNDEF)));
  g.set('Symbol', { ...nat('Symbol', (e, [v]) => x({ name: `Symbol(${v?.v ?? ''})` })), props: new Map() });
  g.set('NaN', con(NaN));
  g.set('Infinity', con(Infinity));

  // import * as routers: its names, in the order a module gives them.
  const keysOf = (v) => (v?.k === 'obj' && !v.spread.length ? [...v.props] : v?.k === 'x' && v.mod && v.name === '*' ? ev.membersOf(v.mod) : null);
  g.set('Object', nat('Object', (e, [v]) => v ?? obj(), { props: new Map([
    ['keys', nat('keys', (e, [v]) => { const p = keysOf(v); return p ? arr(p.map(([k]) => con(k))) : arr([x({ name: 'key', deps: v ? [v] : [], src: v?.src ? { ...v.src, key: true } : undefined })], true); })],
    ['values', nat('values', (e, [v]) => { const p = keysOf(v); return p ? arr(p.map(([, w]) => w)) : arr(v ? [e.element(v)] : [], true); })],
    ['entries', nat('entries', (e, [v]) => { const p = keysOf(v); return p ? arr(p.map(([k, w]) => arr([con(k), w]))) : arr(v ? [arr([x({ name: 'key', deps: [v] }), e.element(v)])] : [], true); })],
    ['assign', nat('assign', (e, [to, ...from], node) => {
      if (!to) return obj();
      if (to.k === 'obj') { const n = obj([...to.props], { spread: to.spread }); for (const f of from) e.spreadInto(n, f); e.field(to, 'props', n.props); e.field(to, 'spread', n.spread); return to; }
      const v = x({ name: 'assign', recv: x({ name: 'Object', glob: true }), args: [to, ...from], call: true, ...e.at(node) });
      e.emit('call', node, { v });
      return to;
    })],
    ['fromEntries', nat('fromEntries', (e, [v]) => {
      const all = v && e.items(v);
      if (all && all.every((i) => i.k === 'arr' && i.items[0]?.k === 'c')) return obj(all.map((i) => [String(i.items[0].v), i.items[1] ?? UNDEF]));
      // A form or a query as an object is still the whole of it.
      return v?.src ? x({ ...v, id: undefined, memo: undefined, props: undefined, name: 'fromEntries' }) : v?.k === 'arr' && v.items[0]?.k === 'arr' ? x({ name: 'fromEntries', deps: [v] }) : x({ name: 'fromEntries', conv: true, deps: v ? [v] : [] });
    })],
    ['create', nat('create', () => obj())],
    ...['freeze', 'seal', 'preventExtensions'].map((k) => [k, nat(k, (e, [v]) => v ?? UNDEF)]),
    ['defineProperty', nat('defineProperty', (e, [o, k, d], node) => { if (o && k && d) e.setMember(o, k, e.member(d, 'value', node, true), node); return o ?? UNDEF; })],
  ]) }));
  g.set('Array', { ...nat('Array', () => arr([], true)), props: new Map([
    ['isArray', nat('isArray', (e, [v]) => (v?.k === 'arr' ? con(true) : v && ['c', 'tpl', 'obj', 'fn'].includes(v.k) ? con(false) : x({ name: 'isArray', args: v ? [v] : [], call: true, pure: true })))],
    ['from', nat('from', (e, [v, f], node) => { const base = !v ? arr([]) : e.items(v) ? arr(e.items(v)) : v.k === 'arr' ? v : v.k === 'obj' ? arr([], true) : arr([e.element(v)], true); return f ? e.call(e.member(base, 'map'), [f], node) : base; })],
    ['of', nat('of', (e, args) => arr([...args]))],
  ]) });
  g.set('JSON', obj([
    ['parse', nat('parse', (e, [v]) => {
      const one = (q) => (isStr(q) ? (() => { try { return e.fromJson(JSON.parse(q.v)); } catch { throw new Thrown(x({ name: 'SyntaxError', err: true })); } })()
        // The body's text, parsed, is the body.
        : q.src ? x({ name: 'JSON.parse', src: { ...q.src, parsed: true }, deps: [] }) : q.json ? q.json : x({ name: 'JSON.parse', conv: true, deps: [q] }));
      return v ? any(alts(v).map((a) => ({ v: one(a.v), facts: a.facts }))) : UNDEF;
    })],
    ['stringify', nat('stringify', (e, [v]) => (v ? x({ name: 'JSON.stringify', conv: true, deps: [v], json: v }) : UNDEF))],
  ]));
  g.set('Math', obj([
    ...['min', 'max'].map((k) => [k, nat(k, (e, args) => (args.every((a) => num(a) !== null) ? con(Math[k](...args.map((a) => a.v))) : x({ name: k, clamp: k, args, call: true, pure: true })))]),
    ...['floor', 'ceil', 'round', 'trunc', 'abs'].map((k) => [k, nat(k, (e, [v]) => (num(v) !== null ? con(Math[k](v.v)) : v ? x({ name: k, conv: k !== 'abs', abs: k === 'abs', deps: [v] }) : UNDEF))]),
    ['random', nat('random', () => x({ name: 'Math.random', random: true }))], ['pow', nat('pow', (e, a) => derived('pow', a))], ['sqrt', nat('sqrt', (e, a) => derived('sqrt', a))],
  ]));
  g.set('Promise', { ...nat('Promise', () => UNDEF), make: (e, [f], node) => {
    const out = [];
    if (f && f.k !== 'c') e.call(f, [nat('resolve', (_, [v]) => { out.push(v ?? UNDEF); return UNDEF; }), nat('reject', () => UNDEF)], node);
    return promise(out.length ? any(out.map((v) => ({ v: settled(v), facts: NONE }))) : x({ name: 'Promise' }));
  }, props: new Map([
    ...['all', 'allSettled', 'race', 'any'].map((k) => [k, nat(k, (e, [v]) => {
      if (!e.trace) e.arrived(v);
      const facts = e.facts;
      const got = v?.k === 'arr' ? arr(v.items.map((i) => { const w = e.awaited(i); return k === 'allSettled' ? obj([['status', x({ name: 'status', deps: [w] })], ['value', w], ['reason', x({ name: 'reason', err: true })]]) : w; }), v.open) : v ?? UNDEF;
      const held = e.facts;
      e.facts = facts;
      return { k: 'p', v: k === 'race' || k === 'any' ? e.element(got) : got, facts: k === 'all' ? held : facts };
    })]),
    ['resolve', nat('resolve', (e, [v]) => promise(v ?? UNDEF))],
    ['reject', nat('reject', (e, [v]) => ({ k: 'p', v: UNDEF, throws: v ?? UNDEF }))],
  ]) });
  const container = (set) => ({ ...nat(set ? 'Set' : 'Map', () => UNDEF), make: (e, [v]) => {
    const o = { k: 'map', map: new Map(), set, open: false };
    const all = v && v.k !== 'c' ? e.items(v) ?? (mapOf(v) ? [...v.map].map(([k, w]) => (set ? w : arr([con(k), w]))) : null) : [];
    if (!all) { o.open = true; o.of = v; return o; }
    for (const i of all) { const [k, w] = set ? [i, i] : [i.items?.[0], i.items?.[1]]; if (k?.k === 'c') o.map.set(k.v, w ?? UNDEF); else o.open = true; }
    return o;
  } });
  g.set('Map', container(false));
  g.set('Set', container(true));
  g.set('WeakMap', container(false));
  g.set('WeakSet', container(true));
  for (const k of ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'EvalError', 'ReferenceError', 'AggregateError']) g.set(k, errorOf(k));
  g.set('RegExp', { ...nat('RegExp', (e, [v, f]) => (isStr(v) ? { k: 're', v: v.v, flags: f?.v ?? '' } : v?.k === 're' ? v : { k: 're', v: '(', flags: '', of: v })) });
  g.set('URL', { ...nat('URL', () => UNDEF), make: (e, args, node) => {
    const v = x({ name: 'URL', url: true, args, call: true, made: true, always: true, ...e.at(node) });
    if (args.every(isStr)) { try { const u = new URL(...args.map((a) => a.v)); v.memo = new Map(['href', 'origin', 'host', 'hostname', 'protocol', 'pathname', 'search', 'port'].map((k) => [k, con(u[k])])); } catch { throw new Thrown(x({ name: 'TypeError', err: true })); } }
    return v;
  } });
  g.set('Date', { ...nat('Date', () => x({ name: 'Date' })), make: (e, args) => x({ name: 'Date', deps: args, always: true, conv: args.length === 1 }), props: new Map([['now', nat('now', () => x({ name: 'Date.now', clock: true }))]]) });
  const env = x({ name: 'process.env', env: true, always: true });
  g.set('process', x({ name: 'process', always: true, memo: new Map([['env', env], ['exit', nat('exit', () => { throw new Thrown(x({ name: 'exit' })); })], ['on', nat('on', () => UNDEF)]]) }));
  g.set('console', x({ name: 'console', always: true, memo: new Map(['log', 'info', 'warn', 'error', 'debug', 'trace', 'table', 'dir', 'time', 'timeEnd', 'group', 'groupEnd'].map((k) => [k, nat(k, () => UNDEF)])) }));
  for (const k of ['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask']) g.set(k, nat(k, (e, [f, ...rest], node) => { if (f && f.k !== 'c') { const facts = e.facts; try { e.call(f, rest.slice(1), node); } catch (q) { if (!(q instanceof Thrown)) throw q; } e.facts = facts; } return x({ name: k }); }));
  for (const k of ['clearTimeout', 'clearInterval']) g.set(k, nat(k, () => UNDEF));
  g.set('globalThis', x({ name: 'globalThis', always: true }));
  return g;
}

