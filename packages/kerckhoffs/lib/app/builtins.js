// JavaScript's own objects and methods, as far as they carry a value from
// one place to another: what lib/app/evaluate.js needs so that a request's
// field stays that field through String(), trim(), a map() or a Promise.

import { chain, reaches, born, waited, slot, fact, first, idOf, inOrder, text, keyOf, ofKey, matching, ofEach, con, UNDEF, NULL, x, nat, obj, arr, promise, settled, any, alts, NONE, meetAll, union, truth, isStr, could, quick, LONGEST } from './values.js';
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
  return nat(k, (e, args, at) => {
    const r = stringCall(e, o, k, args);
    if (e.fw?.sample) e.fw.compares(o, args);
    if (!o.coded) return r;
    // What holds of a path as it was sent holds of it only as it was sent.
    if (r.k === 'c' && r.v === true || ['indexOf', 'lastIndexOf', 'search'].includes(k) && r.k === 'c' && r.v >= 0 || k === 'match' && r.always) { e.encoded(at); return x({ name: k, recv: o, args, call: true, pure: true }); }
    return r.k === 'c' && typeof r.v === 'string' || r.k === 'tpl' ? { ...r, coded: true } : r.k === 'arr' ? { ...r, items: r.items.map((i) => (i.k === 'c' || i.k === 'tpl' ? { ...i, coded: true } : i)) } : r;
  });
}
function stringCall(e, o, k, args) {
    const a = args.map((q) => (q.k === 'c' ? q.v : undefined));
    if (o.k === 'c' && typeof o.v === 'string') {
      const s = o.v;
      const all = args.every((q) => q.k === 'c') && s.length * Math.max(1, ...args.map((q) => String(q.v).length)) <= LONGEST && !(k === 'normalize' && args.length) && !(k.startsWith('replace') && String(args[1]?.v).includes('$'));
      if (all && ['startsWith', 'endsWith', 'includes', 'indexOf', 'lastIndexOf', 'slice', 'substring', 'substr', 'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'charAt', 'at', 'concat', 'toString', 'normalize', 'localeCompare', 'replace', 'replaceAll'].includes(k)) return con(s[k](...a));
      if (k.startsWith('replace') && args[0]?.k === 're' && isStr(args[1]) && !args[1].v.includes('$') && quick(args[0].v, s.length) && (s.length + 1) * (args[1].v.length + 1) <= LONGEST) { try { return con(s[k](new RegExp(args[0].v, args[0].flags), args[1].v)); } catch { return null; } }
      if (all && k === 'split') return arr(s.split(...a).map(con));
      if (k === 'search' && args[0]?.k === 're' && quick(args[0].v, s.length)) { try { return con(s.search(new RegExp(args[0].v, args[0].flags))); } catch { return null; } }
      if (all && (k === 'padStart' || k === 'padEnd') && a[0] < 1000) return con(s[k](...a));
      if (k === 'match' && args[0]?.k === 're') { const m = matches(args[0], o); if (m === false) return NULL; }
    }
    // A path parameter holds no slash, so where a path is cut is known.
    if (o.k === 'tpl' && k === 'replace' && typeof o.parts[0] === 'string' && args[0]?.k === 're' && isStr(args[1]) && !args[1].v.includes('$')) {
      const [first, ...rest] = o.parts;
      const re = args[0];
      // Only one tied to the start, that is through before the first hole.
      if (/^\^[^|($]*$/.test(re.v) && quick(re.v, first.length)) { try { const m = first.match(new RegExp(re.v, re.flags.replace(/[gy]/g, ''))); if (m && m[0].length < first.length) return text([args[1].v + first.slice(m[0].length), ...rest]); } catch { return null; } }
    }
    if (o.k === 'tpl' && k === 'split' && args.length >= 1 && args.every((q) => q.k === 'c') && args[0].v === '/' && o.parts.every((p) => typeof p === 'string' || p.src?.in === 'param' && !p.pattern && !p.src.valid)) {
      const out = [[]];
      for (const p of o.parts) if (typeof p === 'string') p.split('/').forEach((q, i) => { if (i) out.push([]); if (q) out.at(-1).push(q); }); else out.at(-1).push(p);
      return arr(out.map((p) => (p.length ? text(p) : con(''))).slice(0, a[1]));
    }
    // request.url.split('?')[0]
    if (o.k === 'tpl' && o.parts.at(-1)?.search && (k === 'split' && args.length && a[0] === '?' || ['slice', 'substring'].includes(k) && a[0] === 0 && args[1]?.name === 'indexOf')) { const path = text(o.parts.slice(0, -1)); return k === 'split' ? arr([path], true) : path; }
    if (o.k === 'tpl') { const known = openText(o, k, args, a); if (known) return known; }
    // The beginning of a text whose end is open can still be known.
    if (o.k === 'tpl' && k === 'startsWith' && args.length === 1 && isStr(args[0]) && typeof o.parts[0] === 'string') {
      const [head, want] = [o.parts[0], args[0].v];
      if (head.startsWith(want)) return con(true);
      if (!want.startsWith(head)) return con(false);
      // After the whole path only a query can follow, or the slash a router may ignore.
      if (o.parts.length === 2 && o.parts[1]?.search && /^\/?[^/?#;%]/.test(want.slice(head.length))) return con(false);
    }
    if (CONVERT.has(k)) return same(o, k);
    return x({ name: k, recv: o, args, call: true, pure: true });
}
// What is known of a text whose parts are not all known: /api/posts/ and an id.
function openText(o, k, args, a) {
  const head = typeof o.parts[0] === 'string' ? o.parts[0] : '';
  if ((k === 'toLowerCase' || k === 'toUpperCase') && o.parts.every((p) => typeof p === 'string' || p.src?.in === 'param')) return text(o.parts.map((p) => (typeof p === 'string' ? p[k]() : p)));
  if (['slice', 'substring'].includes(k) && args.every((q) => num(q) !== null && q.v >= 0)) {
    if (a.length === 2 && a[1] <= head.length) return con(head[k](...a));
    if (a.length === 1 && a[0] <= head.length) return text([head.slice(a[0]), ...o.parts.slice(1)].filter((p) => p !== ''));
  }
  if (k === 'startsWith' && args.length === 2 && isStr(args[0]) && num(args[1]) !== null && a[1] >= 0 && a[1] <= head.length) return stringCall(null, text([head.slice(a[1]), ...o.parts.slice(1)].filter((p) => p !== '')), k, [args[0]]);
  if (k === 'indexOf' && args.length === 2 && isStr(args[0]) && args[0].v && num(args[1]) !== null && head.includes(args[0].v, a[1])) return con(head.indexOf(...a));
  if (k === 'endsWith' && args.length === 1 && isStr(args[0])) {
    const last = o.parts.at(-1);
    if (typeof last === 'string') { if (last.endsWith(args[0].v)) return con(true); if (!args[0].v.endsWith(last)) return con(false); }
    // A path parameter holds no slash: /exports/:id does not end in /health
    // unless that is the whole of its last part.
    if (o.parts.every((p) => typeof p === 'string' || p.src?.in === 'param')) { const cut = args[0].v.lastIndexOf('/'); const before = o.parts.slice(0, -1); if (cut >= 0 && typeof last !== 'string' && typeof before.at(-1) === 'string' && before.at(-1).endsWith('/') && !before.at(-1).endsWith(args[0].v.slice(0, cut + 1)) && (before.length === 1 || !args[0].v.slice(0, cut + 1).endsWith(before.at(-1)))) return con(false); }
  }
  if (k === 'replace' && args.length === 2 && isStr(args[0]) && args[0].v && isStr(args[1]) && !args[1].v.includes('$') && head.includes(args[0].v)) return text([head.replace(...a), ...o.parts.slice(1)].filter((p) => p !== ''));
  if (['indexOf', 'includes'].includes(k) && args.length === 1 && isStr(args[0]) && args[0].v) {
    if (head.includes(args[0].v)) return con(head[k](args[0].v));
    if (k === 'includes' && o.parts.some((p) => typeof p === 'string' && p.includes(args[0].v))) return con(true);
  }
  if (k === 'match' && args[0]?.k === 're') { const m = matching(o, args[0]); if (m !== null && m !== undefined) return m ? x({ name: 'match', recv: o, args, call: true, pure: true, always: true }) : NULL; }
  return null;
}

const LOOKS = /^(?:map|flatMap|forEach|filter|some|every|find|findLast)$/;
// lines.forEach((line) => { if (bad(line)) throw ... }): none of them is.
function eachHeld(e, list, one, before, kept) {
  if (!e.trace || !kept || one.k !== 'x') return;
  const held = [...kept].filter((q) => !before.has(q.key));
  if (held.length) e.facts = union(e.facts, [...held.filter(ofEach), fact({ is: 'each', how: `each:${idOf(list)}:${held.map((q) => q.key).join()}`, list, held })]);
}
function arrayMethod(ev, o, k) {
  const known = o.k === 'arr' && !o.open && !(LOOKS.test(k) && ev.awaits(o));
  const items = o.k === 'arr' ? o.items : null;
  // keys.some(async (key) => ...): a promise, which is always true.
  const told = (r) => (r?.k === 'p' ? con(true) : settled(r));
  const loose = (e, i, h) => (items[i]?.slot ? { T: h.T, F: h.F ?? NONE } : h);
  const each = (e, f, node, more = []) => (known ? items.map((v, i) => e.call(f, [v, con(i), o, ...more], node)) : [once(e, f, node)]);
  const once = (e, f, node, heard = null) => { let r = UNDEF; const one = e.element(o); e.ways([{ run: () => { r = e.call(f, [one, x({ name: 'index' }), o], node); heard?.(one, e.facts); return null; } }, { run: null }], 'a loop'); return r; };
  // lines.map((line) => priced(line)), which throws on a bad one: as with
  // forEach. An async one only turns its promise down, which may go unheard.
  const mapped = (e, f, node) => { const before = e.facts; let end = null; const r = once(e, f, node, (one, kept) => { end = [one, kept]; }); if (end && r.k !== 'p') eachHeld(e, o, end[0], before, end[1]); return [r]; };
  switch (k) {
    case 'map': case 'flatMap': return nat(k, (e, [f], node) => {
      if (!f) return arr([], true);
      const out = known ? each(e, f, node) : mapped(e, f, node);
      if (k === 'flatMap') return arr(out.flatMap((v) => (v.k === 'arr' ? v.items : [v])), !known || out.some((v) => v.k === 'arr' && v.open));
      return known ? arr(out) : { ...arr(out, true), from: o.from ?? o };
    });
    case 'forEach': return nat(k, (e, [f], node) => {
      if (!f) return UNDEF;
      if (known) { for (const r of each(e, f, node)) e.drop(r); return UNDEF; }
      const before = e.facts;
      let kept = null;
      const one = e.element(o);
      e.ways([{ run: () => { e.drop(e.call(f, [one, x({ name: 'index' }), o], node)); kept = e.facts; return null; } }, { run: null }], 'a loop');
      eachHeld(e, o, one, before, kept);
      return UNDEF;
    });
    case 'filter': return nat(k, (e, [f], node) => {
      if (!f) return o;
      if (f.k === 'nat' && f.name === 'Boolean' && known) { const t = items.map(truth); return arr(items.filter((_, i) => t[i] !== false), t.includes(null)); }
      const { facts } = e;
      const held = each(e, f, node).map((v, i) => (known ? loose(e, i, e.holds(told(v))) : e.holds(told(v))));
      e.facts = facts;
      if (!known) return x({ name: 'filter', deps: [o], conv: true, open: true, list: o, holding: held[0].T, without: held[0].F });
      if (!e.trace) items.forEach((v, i) => { if (!held[i].T) e.turnedOff(v); });
      return arr(items.filter((_, i) => held[i].T), held.some((h) => h.T && h.F));
    });
    case 'some': case 'every': case 'find': case 'findIndex': case 'findLast': return nat(k, (e, [f], node) => {
      if (!f) return x({ name: k, deps: [o] });
      // What is asked of one element decides nothing until some() or every() says so.
      const asked = e.trace?.weighed.length;
      if (!known) { const r = once(e, f, node); const h = e.holds(told(r)); if (e.trace && (k === 'some' || k === 'every')) e.trace.weighed.length = asked; if (r?.k === 'p' && (k === 'some' || k === 'every')) return x({ name: k, deps: [o] }); return k === 'find' || k === 'findLast' ? any([{ v: ((q) => (e.trace && q.k === 'x' && q.src && !q.always ? x({ ...q, id: undefined, memo: undefined, always: true }) : q))(e.element(o)), facts: h.T ?? NONE }, { v: UNDEF, facts: h.F && e.trace ? [fact({ is: 'each', how: `each:${idOf(o)}:${[...h.F].map((q) => q.key).join()}`, list: o, held: [...h.F] }), ...[...h.F].filter(ofEach)] : NONE }]) : k === 'findIndex' ? x({ name: k, recv: o, call: true, pure: true, holding: h.T }) : someOf(k, o.from ?? o, h, r); }
      const facts = e.facts;
      const held = each(e, f, node).map((r, i) => (items[i].slot && k === 'every' ? { ...e.holds(told(r)), T: NONE } : loose(e, i, e.holds(told(r)))));
      e.facts = facts;
      if (k === 'some') return held.some((h) => !h.F) ? con(true) : held.every((h) => !h.T) ? con(false) : e.asValue({ T: meetAll(held.filter((h) => h.T).map((h) => h.T)), F: held.reduce((a, h) => union(a, h.F ?? NONE), NONE) });
      if (k === 'every') return held.some((h) => !h.T) ? con(false) : held.every((h) => !h.F) ? con(true) : e.asValue({ T: held.reduce((a, h) => union(a, h.T ?? NONE), NONE), F: meetAll(held.filter((h) => h.F).map((h) => h.F)) });
      const could = held.map((h, i) => ({ h, i })).filter(({ h }) => h.T);
      if (k === 'findLast') could.reverse();
      const sure = could.find(({ h }) => !h.F);
      const list = sure ? could.slice(0, could.indexOf(sure) + 1) : could;
      const val = (i) => (k === 'findIndex' ? con(i) : items[i]);
      return any([...list.map(({ h, i }) => ({ v: val(i), facts: h.T })), ...(sure ? [] : [{ v: k === 'findIndex' ? con(-1) : UNDEF, facts: held.reduce((a, h) => union(a, h.F ?? NONE), NONE) }])]);
    });
    case 'reduce': case 'reduceRight': return nat(k, (e, [f, init], node) => {
      if (!f) return UNDEF;
      if (!known) { const acc = init ?? e.element(o); let r = acc; e.ways([{ run: () => { r = e.call(f, [acc.k === 'obj' ? acc : x({ name: 'total', deps: [acc] }), e.element(o)], node); return null; } }, { run: null }], 'a loop'); return settled(r).k === 'obj' ? r : x({ name: 'reduce', deps: [acc, r] }); }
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
    case 'push': case 'unshift': return nat(k, (e, args, at) => { e.shares(o, k, args[0], at); if (e.trace && o.born < e.trace.at) { (o.given ??= []).push(...args.slice(0, 8)); if (args.length > 8) e.cutAt(at, o.partly = 'of what is put in a list at once only the first eight are followed'); } if (e.trace) for (const a of args) if (a.k === 'obj') (e.trace.pushed ??= new Map()).set(a, e.facts); if (o.items.length > 256) { if (!o.open) e.field(o, 'open', true); return x({ name: 'length' }); } e.field(o, 'items', k === 'push' ? [...o.items, ...args] : [...args, ...o.items]); if (args.open || (e.trace === null && e.conds.length)) e.field(o, 'open', true); return x({ name: 'length' }); });
    case 'pop': case 'shift': return nat(k, (e) => { if (o.open || !o.items.length) return o.items.length ? e.element(o) : UNDEF; const v = k === 'pop' ? o.items.at(-1) : o.items[0]; e.field(o, 'items', k === 'pop' ? o.items.slice(0, -1) : o.items.slice(1)); return v; });
    case 'splice': return nat(k, (e, [at, n, ...more], node) => {
      const from = num(at);
      if (o.open || from === null || n && num(n) === null) { e.taken(o.items, node); if (!e.trace && o.items.some(builds)) e.lost('a list that builds the app is cut where this reader cannot tell', node, { mount: true }); e.field(o, 'open', true); return arr(o.items, true); }
      e.taken(o.items, node);
      const left = [...o.items];
      const out = left.splice(from, n ? n.v : left.length, ...more);
      e.field(o, 'items', left);
      return arr(out);
    });
    case 'concat': return nat(k, (e, args) => arr([...items, ...args.flatMap((a) => (a.k === 'arr' ? a.items : [a]))], open || args.some((a) => a.k === 'arr' && a.open)));
    case 'slice': return nat(k, (e, [a, b]) => (!open && (!a || num(a) !== null) && (!b || num(b) !== null) ? arr(items.slice(a?.v, b?.v)) : arr(items, true)));
    case 'reverse': return nat(k, (e) => { e.field(o, 'items', [...o.items].reverse()); return o; });
    case 'toReversed': return nat(k, () => arr([...items].reverse(), open));
    case 'sort': case 'toSorted': return nat(k, (e, [f], node) => {
      const sorted = open ? null : order(e, items, f, node);
      if (!sorted) { if (!e.trace && items.some(builds)) e.lost('a list that builds the app is put in an order chosen at run time', node, { mount: true }); return k === 'sort' ? o : arr(items, open); }
      if (k === 'toSorted') return arr(sorted);
      e.field(o, 'items', sorted);
      return o;
    });
    case 'flat': return nat(k, (e, [deep]) => {
      let any = open;
      const down = (list, d) => list.flatMap((i) => { if (i.k !== 'arr' || d < 1) return [i]; any ||= i.open; return down(i.items, d - 1); });
      const all = down(items, Math.min(num(deep) ?? (deep ? 20 : 1), 20));
      return arr(all, any);
    });
    case 'join': return nat(k, (e, [s]) => (!open && items.every((i) => i.k === 'c') && items.reduce((t, i) => t + String(i.v).length + (s ? String(s.v).length : 1), 0) <= LONGEST ? { ...con(items.map((i) => i.v).join(s ? s.v : ',')), ...(items.some((i) => i.coded) ? { coded: true } : {}) } : x({ name: 'join', deps: [o] })));
    case 'at': return nat(k, (e, [i]) => (!open && num(i) !== null ? items.at(i.v) ?? UNDEF : e.element(o)));
    case 'keys': return nat(k, () => arr(items.map((_, i) => con(i)), open));
    case 'values': return nat(k, () => o);
    case 'entries': return nat(k, () => arr(items.map((v, i) => arr([con(i), v])), open));
    case 'indexOf': case 'includes': return nat(k, (e, [v]) => {
      if (e.fw?.sample) e.fw.compares(v, items);
      if (!open && !items.length) return con(k === 'includes' ? false : -1);
      if (v?.k === 'tpl' && !open && k === 'includes' && items.every((i) => isStr(i) && !could(v, i.v))) return con(false);
      const one = (i) => i === v || i.k === 'fn' && i.node === v.node && i.env === v.env;
      if (v?.k === 'fn' && !open && items.every((i) => i.k === 'fn')) return k === 'includes' ? con(items.some(one)) : con(items.findIndex(one));
      if (v?.coded && items.some((i) => i.k === 'c' && i.v === v.v) && e.encoded(null)) return x({ name: k, recv: o, args: [v], call: true, pure: true });
      if (v && v.k === 'c' && !open && items.every((i) => i.k === 'c')) return k === 'includes' ? con(items.some((i) => i.v === v.v)) : con(items.findIndex((i) => i.v === v.v));
      return x({ name: k, recv: o, args: v ? [v] : [], call: true, pure: true, among: !open && items.every((i) => i.k === 'c' || i.k === 'x' && !i.src) });
    });
    default: return null;
  }
}

function promiseMethod(ev, o, k) {
  if (!ev.trace && ['then', 'catch', 'finally'].includes(k)) return nat(k, (e, args, node) => {
    let r = UNDEF;
    const late = e.afterwards(() => { r = settledBy(o, k).call(e, args, node); }, o.late ? [o.late] : []);
    return r?.k === 'p' ? { ...r, ...(late ? { late } : {}) } : r;
  });
  return settledBy(o, k);
}
function settledBy(o, k) {
  if (k === 'then') return nat(k, (e, [ok, bad], node) => {
    if (ok && ok.k !== 'c' && o.k === 'x') waited.add(o);
    const facts = e.facts;
    if (o.k === 'p' && o.throws) return bad ? promise(e.call(bad, [o.throws], node)) : o;
    const v = e.awaited(o);
    const calls = [...(o.calls ?? []), ...alts(settled(o)).map((a) => ({ type: 'call', v: a.v })).filter((q) => q.v.k === 'x')];
    const from = e.trace?.events.length;
    const was = e.trace?.raised?.length ?? 0;
    // What the callback throws belongs to the promise it makes, as what came before does.
    const span = () => (e.trace ? { span: [o.span?.[0] ?? from, e.trace.events.length, o.span?.[2] ?? was, e.trace.raised?.length ?? 0] } : {});
    const start = e.trail.length;
    const r = ok && ok.k !== 'c' ? e.call(ok, [v], node) : v;
    if (e.trace && o.k === 'x') e.trace.then.push({ of: o, from, to: e.trace.events.length });
    // .then((doc) => assertOwner(doc)), which is async: what it holds, and throws.
    const held = r?.k === 'p' && r.facts ? union(e.facts, r.facts) : e.facts;
    e.facts = facts;
    if (r?.k === 'p' && r.throws && !(bad && bad.k !== 'c')) return { ...r, ...span() };
    const after = settled(r);
    // One of the two is called: what the first did, the second does not find.
    const undone = () => { const writes = e.written(start); e.undo(start); return () => { const mine = e.written(start); e.join(start, [{ writes, facts }, { writes: mine, facts }]); }; };
    if (bad && bad.k !== 'c') { const mark = e.marks(); const both = e.trace ? undone() : () => {}; let other = null; try { other = settled(e.call(bad, [x({ name: 'error', err: true, always: true })], node)); } catch (q) { if (!(q instanceof Thrown)) throw q; e.rejects(q.v, node); } both(); if (!other) { e.facts = facts; return { k: 'p', v: after, facts: held, calls, ...span() }; } e.ignorePromise(o, mark); e.facts = facts; return { k: 'p', v: any([{ v: after, facts: held }, { v: other, facts: o.k === 'x' ? union(facts, [fact({ is: 'refused', how: `refused:${idOf(o)}`, by: o })]) : facts }]), calls, ...span() }; }
    return { k: 'p', v: after, facts: held, calls, ...span(), ...(e.trace && e.trail.length > start ? { did: { start, end: e.trail.length, undone } } : {}) };
  });
  if (k === 'catch') return nat(k, (e, [bad], node) => {
    const facts = e.facts;
    let other = UNDEF;
    let threw = null;
    const mark = e.marks();
    const from = e.trace?.events.length;
    const was = e.trace?.raised?.length ?? 0;
    const span = () => (e.trace ? { span: [o.span?.[0] ?? from, e.trace.events.length, o.span?.[2] ?? was, e.trace.raised?.length ?? 0] } : {});
    const err = o.k === 'p' && o.throws ? o.throws : x({ name: 'error', err: true, always: true, ...e.at(node) });
    const both = o.did && e.trace && e.trail.length === o.did.end ? o.did.undone() : null;
    try { if (bad && bad.k !== 'c') other = settled(e.call(bad, [err], node)); both?.(); } catch (q) { if (!(q instanceof Thrown)) throw q; threw = q.v; }
    e.facts = facts;
    if (o.k === 'p' && o.throws) return threw ? { ...o, throws: threw } : promise(other);
    const v = o.k === 'p' ? settled(o) : o;
    const base = o.k === 'p' && o.facts ? o.facts : facts;
    if (!threw) e.ignorePromise(o, mark); else e.rejects(threw, node);
    return threw ? { k: 'p', v, facts: base, ...span() } : { k: 'p', ...span(), v: any([...alts(v).map((a) => ({ v: a.v, facts: union(base, a.facts) })), { v: other, facts }]) };
  });
  if (k === 'finally') return nat(k, (e, [f], node) => { if (f) e.call(f, [], node); return o; });
  return null;
}

// Each key and value of a Map: those written, those put there at run time,
// and those of the list it was made from.
function held(e, o) {
  const from = o.of ? e.element(o.of) : e.awaits(o) ? any(o.given.map((v) => ({ v, facts: NONE }))) : null;
  const pair = (p) => (p.k === 'arr' && !o.set ? [p.items[0] ?? UNDEF, p.items[1] ?? UNDEF] : [p, p]);
  return [...[...o.map].map(([a, b]) => [ofKey(a), b]), ...(o.pairs ?? []).map((p) => p.items), ...(from ? [o.set ? [from, from] : pair(from)] : [])];
}
const mapOf = (v) => (v?.k === 'map' ? v : null);
function mapMethod(ev, o, k) {
  const { map } = o;
  switch (k) {
    // What a store built at start holds later is not known, except for what
    // it was given and nothing changes.
    case 'get': return nat(k, (e, args) => {
      const key = args[0] && keyOf(args[0]);
      if (!o.open && (isStr(args[0]) || map.has(key) || SELF.has(key?.k))) return map.get(key) ?? UNDEF;
      // One of the handlers kept there, or none.
      if (!o.open && map.size && map.size <= 32 && [...map.values()].every((v) => v.k === 'fn')) return any([...[...map.values()].map((v) => ({ v, facts: NONE })), { v: UNDEF, facts: NONE }]);
      // new Map(rows.map((r) => [r.id, r])).get(id): one with that id, or none.
      const pair = e.trace && o.of?.k === 'arr' && o.of.items.length === 1 ? settled(o.of.items[0]) : null;
      if (pair?.k === 'arr' && pair.items.length === 2 && !map.size && !o.filled && args[0]) return any([{ v: pair.items[1], facts: [fact({ eq: [pair.items[0], args[0]], t: true })] }, { v: UNDEF, facts: NONE }]);
      // One made for this request, and filled in from it.
      if (e.trace && o.fresh) return any([...held(e, o).map(([, v]) => ({ v, facts: NONE })), { v: UNDEF, facts: NONE }]);
      return o.open || e.trace ? x({ name: 'get', recv: x({ name: 'Map', store: o }), args, call: true, store: true }) : e.element(arr([...map.values()]));
    });
    case 'has': return nat(k, (e, args) => (e.fw?.sample && e.fw.compares(args[0], [...map.keys()].map(con)), args[0]?.coded && map.has(args[0].v) && e.encoded(null) ? x({ name: 'has', recv: x({ name: 'Map', store: o, keys: held(e, o).map(([q]) => q).filter((q) => q?.k === 'x') }), args, call: true, store: true, among: !o.open }) : args[0] && !o.open && (isStr(args[0]) || SELF.has(args[0].k)) ? con(map.has(keyOf(args[0]))) : !o.open && args[0]?.k === 'tpl' && map.size && ![...map.keys()].some((w) => typeof w !== 'string' || could(args[0], w)) ? con(false) : x({ name: 'has', recv: x({ name: 'Map', store: o, keys: held(e, o).map(([q]) => q).filter((q) => q?.k === 'x') }), args, call: true, store: true, among: !o.open })));
    // One the whole server shares is filled for those that follow as well.
    case 'set': case 'add': return nat(k, (e, args, node) => { o.filled = true; e.shares(o, k, k === 'set' ? args[1] : args[0], node); if (e.trace && !o.fresh && args[0]) (o.given ??= []).push(k === 'add' ? args[0] : arr([args[0], args[1] ?? UNDEF])); if (!e.trace && args[0] && (args[0].k !== 'x' && args[0].k !== 'any' && args[0].k !== 'tpl')) e.put(map, keyOf(args[0]), k === 'add' ? args[0] : args[1] ?? UNDEF); else { if (o.fresh && args[0]) e.field(o, 'pairs', [...(o.pairs ?? []), arr([args[0], k === 'add' ? args[0] : args[1] ?? UNDEF])]); if (e.trace && !o.fresh && o.born < e.trace.at) o.open = true; else e.field(o, 'open', true); } return o; });
    case 'delete': case 'clear': return nat(k, (e, [key], node) => {
      e.shares(o, k, key, node);
      if (o.of) { if (o.fresh && k === 'delete') e.field(o, 'pairs', held(e, o).map(([a, b]) => arr([a, b]))); e.field(o, 'of', undefined); }
      if (k === 'clear' && o.pairs) e.field(o, 'pairs', undefined);
      if (e.trace || k === 'delete' && !map.has(keyOf(key ?? UNDEF)) && [...map.values()].some(builds) && key?.k !== 'c') { if (!e.trace) e.lost('a table that builds the app is changed where this reader cannot tell', node, { mount: true }); (e.trace && !o.fresh && o.born < e.trace.at ? o.open = true : e.field(o, 'open', true)); return con(true); }
      for (const at of k === 'clear' ? [...map.keys()] : [keyOf(key ?? UNDEF)]) if (map.has(at)) { e.taken([map.get(at)], node); e.cut(map, at); }
      return con(true);
    });
    case 'keys': return nat(k, (e) => arr(held(e, o).map(([a]) => a), o.open));
    case 'values': return nat(k, (e) => arr(held(e, o).map(([, b]) => b), o.open));
    case 'entries': return nat(k, (e) => arr(held(e, o).map(([a, b]) => arr([a, b])), o.open));
    case 'forEach': return nat(k, (e, [f], node) => { const run = () => { if (f) for (const [a, b] of held(e, o)) e.call(f, [b, a], node); return null; }; if (e.awaits(o)) e.ways([{ run }, { run: null }], 'a loop'); else run(); return UNDEF; });
    case 'size': return o.open ? x({ name: 'size', ...(o.of && { unique: o.of }) }) : con(map.size);
    default: return null;
  }
}

// The method k of a value, or null when it has none this reader knows.
// some() over a list not known in full: true only if the test held for one of
// them. every() says nothing when true, since the list may be empty.
// Things that are a key by being themselves.
const SELF = new Set(['fn', 'nat', 'cls', 'app', 'obj', 'map']);
function cloned(ev, v, seen = new Map()) {
  if (v.k !== 'obj' && v.k !== 'arr') return v;
  if (seen.has(v)) return seen.get(v);
  ev.tick(null);
  const to = v.k === 'obj' ? obj([], { spread: [...v.spread] }) : arr([], v.open);
  seen.set(v, to);
  if (v.k === 'obj') for (const [k, w] of v.props) to.props.set(k, cloned(ev, settled(w), seen)); else to.items = v.items.map((w) => cloned(ev, settled(w), seen));
  return to;
}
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
// What every() and some() say of each element, with the list it is said of.
const ofAll = (o, held) => (held ? [fact({ is: 'each', how: `each:${idOf(o)}:${held.map((f) => f.key).join()}`, list: o, held: [...held] })] : []);
// addresses.some(isPublic): the one that is spoken to may be another.
const lookedUp = reaches((w) => !!w.call && /^(?:lookup|resolve(?:4|6|Any)?)$/.test(w.name ?? '') && /^(?:node:)?dns(?:\/promises)?$/.test(chain(w)[0].v.ext?.spec ?? ''));
const someOf = (k, o, held, r) => x({ name: k, deps: [o, r], call: true, pure: true, args: [r], ...(held.T && held.F ? { when: k === 'some' ? { T: union(NONE, lookedUp(o) ? [] : held.T.filter((f) => !(o.src || o.items?.some((i) => i.src)) || ofEach(f) === false)), F: union(NONE, [...held.F.filter(ofEach), ...ofAll(o, held.F)]) } : { T: union(NONE, [...held.T.filter(ofEach), ...ofAll(o, held.T)]), F: NONE } } : {}) });

export function methodOf(ev, o, k) {
  if (k === null) return null;
  switch (o.k) {
    // map.keys().next().value: the first there is, or none.
    case 'arr': if (k === 'next') return nat(k, (e) => { const v = o.items.length || o.open ? e.element(o) : UNDEF; return obj([['value', o.open && v !== UNDEF ? any([{ v, facts: NONE }, { v: UNDEF, facts: NONE }]) : v], ['done', x({ name: 'done', pure: true })]]); });
      return arrayMethod(ev, o, k) ?? listMethod(ev, o, k);
    case 'p': return promiseMethod(ev, o, k);
    case 'map': return mapMethod(ev, o, k);
    case 'c': case 'tpl': return stringMethod(ev, o, k);
    case 're': return k === 'test' || k === 'exec' ? nat(k, (e, [v], node) => { if (e.trace && /[gy]/.test(o.flags ?? '') && k === 'test' && !(o.born > e.trace.at)) return x({ name: 'resumed', deps: v ? [v] : [], call: true }); if (e.fw?.sample) e.fw.compares(v, [o]); const m = k === 'test' && v ? matches(o, v) ?? matching(v, o) : null; return m === null || m === undefined || m && v.coded && e.encoded(node) ? x({ name: k, re: o, recv: o, args: v ? [v] : [], call: true, pure: true }) : con(m); }) : null;
    case 'obj': return k === 'hasOwnProperty' ? nat(k, (e, [a]) => (a?.k === 'c' && !o.spread.length ? con(o.props.has(String(a.v))) : x({ name: k, deps: [o] }))) : k === 'toString' ? nat(k, () => same(o, k)) : null;
    case 'x': {
      const p = promiseMethod(ev, o, k);
      if (p && !(k === 'finally')) return nat(k, (e, args, node) => (args[0]?.k === 'fn' || args[0]?.k === 'nat' ? p.call(e, args, node) : e.unknownCall(x({ name: k, recv: o }), args, node)));
      const a = arrayMethod(ev, o, k);
      // find, filter and the rest are also a database's: only one given a
      // function is an array's.
      // prisma.filter.deleteMany(): a table may be named as an array's method.
      if (a) return nat(k, (e, args, node) => (args[0]?.k === 'fn' || args[0]?.k === 'nat' ? a.call(e, args, node) : e.unknownCall(x({ name: k, recv: o }), args, node)), { held: x({ name: k, recv: o }) });
      if (CONVERT.has(k)) return nat(k, () => same(o, k));
      if (o.src && ['sort', 'toSorted', 'reverse', 'toReversed'].includes(k)) return nat(k, () => o);
      const input = o.src || o.pure || o.conv;
      if (input && PURE.has(k)) return stringMethod(ev, o, k);
      return null;
    }
    default: return null;
  }
}

// What an object says of itself when it is sent: its own toJSON().
export function asJson(e, v, node) {
  const o = settled(v);
  const own = o.k === 'obj' && (o.props.get('toJSON') ?? (o.cls && e.method(o.cls, 'toJSON', o)));
  return own && own.k === 'fn' ? settled(e.call(own, [], node, o)) : v;
}
const find1 = (v, w) => !!first(v, (q) => q === w);

const ofBytes = (q) => q.k === 'x' && q.name === 'from' && q.recv?.name === 'Buffer' && q.args?.length > 0 && (!q.args[1] || isStr(q.args[1]) && /^utf-?8$/i.test(q.args[1].v));
const errorOf = (name) => nat(name, (ev, args, node) => obj([['name', con(name)], ['message', args[0] ? same(args[0], 'String') : con('')], ['stack', x({ name: 'stack', stack: true, deps: args.slice(0, 1) })], ['cause', args[1] ? ev.member(args[1], 'cause', node, true) : UNDEF]], { error: name }));

// problems.quantity = '...', on one way: what holds where it is there, and where not.
const sides = (w) => { const none = w.k === 'any' ? w.alts.filter((a) => a.v === UNDEF) : []; return none.length ? [meetAll(w.alts.filter((a) => a.v !== UNDEF).map((a) => a.facts)), meetAll(none.map((a) => a.facts))] : []; };
export function globals(ev) {
  const g = new Map();
  const conv = (name, f) => nat(name, (_, [v]) => (!v ? con(f()) : v.k === 'c' ? con(f(v.v)) : v.k === 'any' && v.alts.some((a) => a.v.k === 'c') ? any(v.alts.map((a) => ({ v: a.v.k === 'c' ? con(f(a.v.v)) : same(a.v, name), facts: a.facts }))) : same(v, name)));
  g.set('String', { ...conv('String', String), props: new Map([['raw', nat('raw', (e, args) => derived('raw', args))], ['fromCharCode', nat('fromCharCode', (e, args) => derived('fromCharCode', args))]]) });
  g.set('Number', { ...conv('Number', Number), props: new Map([...['parseInt', 'parseFloat'].map((k) => [k, conv(k, k === 'parseInt' ? (v) => parseInt(v, 10) : parseFloat)]), ...['isInteger', 'isFinite', 'isSafeInteger', 'isNaN'].map((k) => [k, nat(k, (e, [v]) => (v?.k === 'c' ? con(Number[k](v.v)) : x({ name: k, args: v ? [v] : [], call: true, pure: true })))]), ['MAX_SAFE_INTEGER', con(Number.MAX_SAFE_INTEGER)]]) });
  g.set('Boolean', nat('Boolean', (e, [v]) => (v ? e.asValue(e.holds(v)) : con(false))));
  g.set('parseInt', conv('parseInt', (v) => parseInt(v, 10)));
  g.set('parseFloat', conv('parseFloat', parseFloat));
  g.set('BigInt', conv('BigInt', Number));
  g.set('isNaN', nat('isNaN', (e, [v]) => (v?.k === 'c' ? con(Number.isNaN(Number(v.v))) : x({ name: 'isNaN', args: v ? [v] : [], call: true, pure: true }))));
  const CODED = { encodeURIComponent, encodeURI, decodeURIComponent, decodeURI };
  // decodeURIComponent('%') throws, and is left as something not known. The
  // router's own reading is of the path whole: cut first and decoded after, it
  // is not that.
  const coded = (k, v) => { if (!CODED[k] || !isStr(v) || v.v.length > LONGEST) return null; try { return { ...con(CODED[k](v.v)), ...(v.coded && !(v.asSent && k.startsWith('decode')) ? { coded: true } : {}) }; } catch { return null; } };
  for (const k of ['encodeURIComponent', 'encodeURI', 'decodeURIComponent', 'decodeURI', 'atob', 'btoa', 'structuredClone', 'escape', 'unescape']) g.set(k, nat(k, (e, [v]) => (v ? (k === 'structuredClone' ? cloned(e, settled(v)) : coded(k, settled(v)) ?? x({ name: k, conv: true, encoded: /^encode/.test(k), deps: [v] })) : UNDEF)));
  g.set('Symbol', { ...nat('Symbol', (e, [v]) => { const s = x({ name: `Symbol(${v?.v ?? ''})`, always: true }); s.symbol = `@@${idOf(s)}`; return s; }), props: new Map([['for', nat('for', (e, [v]) => x({ name: `Symbol(${v?.v ?? ''})`, always: true, symbol: `@@for ${v?.v}` }))]]) });
  g.set('NaN', con(NaN));
  g.set('Infinity', con(Infinity));

  // import * as routers: its names, in the order a module gives them.
  const keysOf = (v) => (v?.k === 'obj' && !v.spread.length ? inOrder(v.props) : v?.k === 'x' && v.mod && v.name === '*' ? ev.membersOf(v.mod) : null);
  g.set('Object', nat('Object', (e, [v]) => v ?? obj(), { props: new Map([
    ['keys', nat('keys', (e, [v]) => { const p = keysOf(v); return p ? arr(p.map(([k, w]) => (w.slot ? slot(con(k), ...sides(w)) : con(k)))) : arr([x({ name: 'key', deps: v ? [v] : [], src: v?.src ? { ...v.src, key: true } : undefined })], true); })],
    ['values', nat('values', (e, [v]) => { const p = keysOf(v); return p ? arr(p.map(([, w]) => w)) : arr(v ? [e.element(v)] : [], true); })],
    ['entries', nat('entries', (e, [v]) => { const p = keysOf(v); return p ? arr(p.map(([k, w]) => (w.slot ? slot(arr([con(k), w])) : arr([con(k), w])))) : arr(v ? [arr([x({ name: 'key', deps: [v] }), e.element(v)])] : [], true); })],
    ['assign', nat('assign', (e, [to, ...from], node) => {
      if (!to) return obj();
      if (to.k === 'obj') { const n = obj([...to.props], { spread: to.spread }); for (const f of from) e.spreadInto(n, f); e.field(to, 'props', n.props); e.field(to, 'spread', n.spread); return to; }
      if (['fn', 'nat', 'cls'].includes(to.k)) { for (const f of from.map(settled)) if (f.k === 'obj') for (const [k, w] of f.props) e.setMember(to, con(k), w, node); return to; }
      const v = x({ name: 'assign', recv: x({ name: 'Object', glob: true }), args: [to, ...from], call: true, ...e.at(node) });
      e.emit('call', node, { v });
      return to;
    })],
    ['hasOwn', nat('hasOwn', (e, [o, k]) => (o && k ? e.isIn(k, settled(o)) : UNDEF))],
    ['groupBy', nat('groupBy', (e, [v, f], node) => { if (!v) return obj(); const one = e.element(v); if (f) e.call(f, [one, x({ name: 'index' })], node); return x({ name: 'groupBy', deps: [v], each: arr([one], true) }); })],
    ['fromEntries', nat('fromEntries', (e, [given]) => {
      const v = given?.k === 'map' && !e.items(given) ? arr(held(e, given).map(([a, b]) => arr([a, b])), true) : given;
      const all = v && e.items(v);
      if (all && all.every((i) => i.k === 'arr' && i.items[0]?.k === 'c')) return obj(all.map((i) => [String(i.items[0].v), i.items[1] ?? UNDEF]));
      // Keys picked from a written list, whichever of them were sent.
      if (v?.k === 'arr' && v.items.length && v.items.every((i) => i.k === 'arr' && alts(settled(i.items[0] ?? UNDEF)).every((a) => isStr(a.v)))) return obj(v.items.flatMap((i) => alts(settled(i.items[0])).map((a) => [a.v.v, i.items[1] ?? UNDEF])));
      // A form or a query as an object is still the whole of it.
      // Object.entries(body), put together again: all of the body still.
      const of = v?.k === 'arr' && v.items.map((i) => i.k === 'arr' && i.items[0]?.name === 'key' && i.items[0].deps?.[0]?.src && find1(i.items[1], i.items[0].deps[0]) ? i.items[0].deps[0] : null);
      if (of && of.length === 1 && of[0]) return x({ ...of[0], id: undefined, memo: undefined, props: undefined, name: 'fromEntries' });
      if (e.trace && v?.k === 'arr' && v.items.length && v.items.every((i) => i.k === 'arr' && i.items.length > 1)) return x({ name: 'fromEntries', deps: [v], each: any(v.items.map((i) => ({ v: i.items[1], facts: NONE }))) });
      return v?.src ? x({ ...v, id: undefined, memo: undefined, props: undefined, name: 'fromEntries' }) : v?.k === 'arr' && v.items[0]?.k === 'arr' ? x({ name: 'fromEntries', deps: [v] }) : x({ name: 'fromEntries', conv: true, deps: v ? [v] : [] });
    })],
    ['create', nat('create', (e, [p]) => obj([], p?.k === 'obj' ? { proto: p } : {}))],
    ...['freeze', 'seal', 'preventExtensions'].map((k) => [k, nat(k, (e, [v]) => v ?? UNDEF)]),
    ['defineProperty', nat('defineProperty', (e, [o, k, d], node) => { if (o && k && d) { const get = settled(e.member(d, 'get', node, true)); e.setMember(o, k, get.k === 'fn' ? { ...get, getter: true } : e.member(d, 'value', node, true), node); } return o ?? UNDEF; })],
  ]) }));
  g.set('Array', { ...nat('Array', () => arr([], true)), props: new Map([
    ['isArray', nat('isArray', (e, [v]) => (v?.k === 'arr' ? con(true) : v && ['c', 'tpl', 'obj', 'fn'].includes(v.k) ? con(false) : x({ name: 'isArray', args: v ? [v] : [], call: true, pure: true })))],
    ['fromAsync', nat('fromAsync', (e, [v, f], node) => { const list = e.awaited(v ?? UNDEF); const base = e.items(list) ? arr(e.items(list)) : list.k === 'arr' ? list : arr([e.element(list)], true); return promise(f ? e.awaited(e.call(e.member(e.globals.get('Promise'), 'all'), [e.call(e.member(base, 'map'), [f], node)], node)) : base); })],
    ['from', nat('from', (e, [v, f], node) => { const times = e.trace && v?.k === 'obj' && settled(v.props.get('length') ?? UNDEF); if (times?.k === 'x') e.trace.counts = [...(e.trace.counts ?? []), { index: e.trace.events.length, v: times, facts: e.facts, node }]; const base = !v ? arr([]) : e.items(v) ? arr(e.items(v)) : v.k === 'arr' ? v : v.k === 'obj' ? arr([], true) : arr([e.element(v)], true); return f ? e.call(e.member(base, 'map'), [f], node) : base; })],
    ['of', nat('of', (e, args) => arr([...args]))],
  ]) });
  g.set('JSON', obj([
    ['parse', nat('parse', (e, [v]) => {
      const one = (q) => (isStr(q) ? (() => { try { return e.fromJson(JSON.parse(q.v)); } catch { throw new Thrown(x({ name: 'SyntaxError', err: true })); } })()
        // Read piece by piece, it is all of it.
        : q.k === 'tpl' && q.parts.length && q.parts.every((p) => p === '' || p.src?.in === 'body' && p.src.path.length === 1 && p.src.path[0] === '[]') ? x({ name: 'JSON.parse', src: { in: 'body', path: [], parsed: true }, deps: [] })
        // The body's text, parsed, is the body.
        : q.conv && q.deps?.length === 1 && (q.deps[0].src || ofBytes(q.deps[0]) || q.deps[0].conv && q.deps[0].name === 'from') && !q.encoded ? one(q.deps[0])
        // Buffer.from(text).toString()
        : ofBytes(q) ? one(settled(q.args[0]))
        : q.src ? x({ name: 'JSON.parse', src: { ...q.src, parsed: true, ...(q.src.path.length ? {} : { json: undefined }) }, deps: [] }) : q.json ? q.json : x({ name: 'JSON.parse', conv: true, deps: [q] }));
      if (!v) return UNDEF;
      // JSON.parse(text ?? ''): the empty one throws, and the others go on.
      const good = [];
      let bad = null;
      for (const a of alts(v)) { try { good.push({ v: one(a.v), facts: a.facts }); } catch (t) { if (!(t instanceof Thrown)) throw t; bad = t; } }
      if (bad && !good.length) throw bad;
      return any(good);
    })],
    ['stringify', nat('stringify', (e, [given], node) => ((v) => (v ? x({ name: 'JSON.stringify', conv: true, deps: [v], json: v }) : UNDEF))(given && asJson(e, given, node)))],
  ]));
  g.set('Math', obj([
    ...['min', 'max'].map((k) => [k, nat(k, (e, args, node) => (args.every((a) => num(a) !== null) ? con(Math[k](...args.map((a) => a.v))) : x({ name: k, clamp: k, args, call: true, pure: true, wrote: node })))]),
    ...['floor', 'ceil', 'round', 'trunc', 'abs'].map((k) => [k, nat(k, (e, [v]) => (num(v) !== null ? con(Math[k](v.v)) : v ? x({ name: k, conv: k !== 'abs', abs: k === 'abs', deps: [v] }) : UNDEF))]),
    ['random', nat('random', () => x({ name: 'Math.random' }))], ['pow', nat('pow', (e, a) => derived('pow', a))], ['sqrt', nat('sqrt', (e, a) => derived('sqrt', a))],
  ]));
  g.set('Promise', { ...nat('Promise', () => UNDEF), make: (e, [f], node) => {
    const out = [];
    const bad = [];
    const { facts } = e;
    const from = e.trace?.events.length;
    const was = e.trace?.raised?.length ?? 0;
    if (f && f.k !== 'c') e.call(f, [
      nat('resolve', (_, [v]) => { const p = v?.k === 'p' ? v : null; out.push({ v: settled(v ?? UNDEF), facts: p?.facts ? union(_.facts, p.facts) : _.facts }); return UNDEF; }),
      nat('reject', (_, [v], at) => { bad.push(v ?? UNDEF); _.rejects(v ?? UNDEF, at ?? node); return UNDEF; }),
    ], node);
    e.facts = facts;
    const span = e.trace ? { span: [from, e.trace.events.length, was, e.trace.raised?.length ?? 0] } : {};
    if (!out.length) return bad.length ? { k: 'p', v: UNDEF, throws: bad[0], ...span } : promise(x({ name: 'Promise' }));
    return { k: 'p', v: any(out), facts: meetAll(out.map((o) => o.facts)), ...span };
  }, props: new Map([
    ...['all', 'allSettled', 'race', 'any'].map((k) => [k, nat(k, (e, [v]) => {
      const facts = e.facts;
      // race([work(), refuseAfter(ms)]): the one that is refused loses, or is
      // refused itself, and what the other did was done either way.
      const lost = [];
      const ways = [];
      const waits = (i) => { if (k === 'all') return e.awaited(i); const was = e.facts; try { if (k === 'allSettled') return e.awaited(i); e.facts = facts; const w = e.awaited(i); ways.push({ v: w, facts: e.facts }); e.facts = was; return w; } catch (q) { if (!(q instanceof Thrown)) throw q; e.facts = was; if (k === 'allSettled') return UNDEF; lost.push(q); return null; } };
      const came = v?.k === 'arr' ? v.items.map(waits) : [];
      if (lost.length && lost.length === came.length) throw lost[0];
      const got = v?.k === 'arr' ? arr(came.filter(Boolean).map((w) => { return k === 'allSettled' ? obj([['status', x({ name: 'status', deps: [w] })], ['value', w], ['reason', x({ name: 'reason', err: true })]]) : w; }), v.open) : v ?? UNDEF;
      if (v?.from) got.from = v.from;
      const held = e.facts;
      e.facts = facts;
      const after = e.trace || v?.k !== 'arr' ? [] : v.items.flatMap((i) => (i.k === 'p' && i.late ? [i.late] : []));
      return { k: 'p', v: ways.length ? any(ways) : k === 'race' || k === 'any' ? e.element(got) : got, facts: k === 'all' ? held : ways.length === 1 ? ways[0].facts : facts, ...(after.length ? { late: { done: false, after } } : {}) };
    })]),
    ['resolve', nat('resolve', (e, [v]) => promise(v ?? UNDEF))],
    ['reject', nat('reject', (e, [v]) => ({ k: 'p', v: UNDEF, throws: v ?? UNDEF }))],
  ]) });
  // new Proxy({}, { get: (_, key) => getDb()[key] }): what it reads from.
  g.set('Proxy', { ...nat('Proxy', () => UNDEF), make: (e, [to, handler], node) => {
    const get = handler && settled(e.member(handler, 'get', node, true));
    if (get?.k !== 'fn' || settled(to ?? UNDEF).k === 'obj' && settled(to).props.size) return to ?? UNDEF;
    const key = x({ name: 'property' });
    return x({ name: 'Proxy', always: true, through: () => { const all = alts(settled(e.call(get, [to, key, to], node))).map((a) => a.v); for (const v of all) for (let at = v; at?.k === 'x' || at?.k === 'nat'; at = at.recv) { if (at.pick === key || at.args?.includes(key)) return at.pick === key ? at.recv : settled(at.args[0]); } return null; } });
  } });
  const container = (set) => ({ ...nat(set ? 'Set' : 'Map', () => UNDEF), make: (e, [v]) => {
    const o = born({ k: 'map', map: new Map(), set, open: false, ...(e.trace ? { fresh: true } : {}) });
    const all = v && v.k !== 'c' ? e.items(v) ?? (mapOf(v) ? [...v.map].map(([k, w]) => (set ? w : arr([con(k), w]))) : null) : [];
    if (!set && v?.headers) return v;
    if (!all) { o.open = true; o.of = v; return o; }
    for (const i of all) { const [k, w] = set ? [i, i] : [i.items?.[0], i.items?.[1]]; if (k && (k.k === 'c' || !e.trace && SELF.has(k.k))) o.map.set(keyOf(k), w ?? UNDEF); else { o.open = true; if (e.trace && k) (o.pairs ??= []).push(arr([k, w ?? UNDEF])); } }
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
  g.get('URL').props = new Map([
    ['parse', nat('parse', (e, args, node) => any([{ v: g.get('URL').make(e, args, node), facts: NONE }, { v: NULL, facts: NONE }]))],
    ['canParse', nat('canParse', (e, args) => x({ name: 'canParse', args, call: true, pure: true }))],
  ]);
  g.set('TextDecoder', { ...nat('TextDecoder', () => UNDEF), make: () => obj([['decode', nat('decode', (e, [v]) => v ?? con(''))]]) });
  g.set('Date', { ...nat('Date', () => x({ name: 'Date' })), make: (e, args) => x({ name: 'Date', deps: args, always: true, conv: args.length === 1 }), props: new Map([['now', nat('now', () => x({ name: 'Date.now', clock: true }))]]) });
  const env = x({ name: 'process.env', env: true, always: true });
  g.set('process', x({ name: 'process', always: true, memo: new Map([['env', env], ['exit', nat('exit', () => { throw new Thrown(x({ name: 'exit' })); })], ['on', nat('on', () => UNDEF)], ['nextTick', nat('nextTick', (e, args, node) => g.get('setImmediate').call(e, args, node))]]) }));
  g.set('console', x({ name: 'console', always: true, memo: new Map(['log', 'info', 'warn', 'error', 'debug', 'trace', 'table', 'dir', 'time', 'timeEnd', 'group', 'groupEnd'].map((k) => [k, nat(k, () => UNDEF)])) }));
  // What a timer does may be done by the time the rest runs, or may not.
  const soon = (k) => nat(k, (e, [f, ...rest], node) => { if (f && f.k !== 'c') { const facts = e.facts; const start = e.trail.length; e.afterwards(() => { try { e.call(f, k === 'setTimeout' || k === 'setInterval' ? rest.slice(1) : rest, node); } catch (q) { if (!(q instanceof Thrown)) throw q; } }); if (e.trace && e.trail.length > start) { const writes = e.written(start); e.undo(start); e.join(start, [{ writes, facts }, { writes: e.written(start), facts }]); } e.facts = facts; } return x({ name: k }); });
  for (const k of ['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask']) g.set(k, soon(k));
  for (const k of ['clearTimeout', 'clearInterval']) g.set(k, nat(k, () => UNDEF));
  g.set('globalThis', x({ name: 'globalThis', always: true }));
  return g;
}

