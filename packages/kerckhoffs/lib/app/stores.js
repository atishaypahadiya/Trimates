// What a running server keeps in memory: const users = [], a Map of sessions,
// let ready = false. Reading the modules shows how each one starts, and a
// request can meet it after any number of others. So whatever a function of
// the project changes is not known from here on.
import { any, con, NONE, settled, x } from './values.js';

const ADDS = /^(?:push|unshift|splice|pop|shift|set|add|delete|clear|fill)$/;
const isFn = (n) => /Function|^(?:Object|Class|ClassPrivate)Method$/.test(n.type);
const plain = (n) => { while (n && /^(?:TS(?:As|Satisfies|NonNull|Instantiation)Expression|TSTypeAssertion|ParenthesizedExpression)$/.test(n.type)) n = n.expression; return n; };

// sessions.byId[id] = ...: { root: 'sessions', path: ['byId'], key: null }.
function placeOf(node) {
  const keys = [];
  let n = plain(node);
  while (n && /^(?:Optional)?MemberExpression$/.test(n.type)) {
    keys.unshift(n.computed ? (/^(?:String|Numeric)Literal$/.test(n.property.type) ? String(n.property.value) : null) : n.property.name ?? n.property.id?.name ?? null);
    n = plain(n.object);
  }
  const root = n?.type === 'Identifier' ? n.name : n?.type === 'ThisExpression' ? 'this' : null;
  return root ? { root, keys } : null;
}

// Every write a function makes to something named outside of it, as
// { root, path, key }: key null is any of them, undefined the name itself.
function writesOf(program) {
  const out = [];
  const write = (node, whole) => {
    const at = placeOf(node);
    if (!at) return;
    if (whole) out.push({ root: at.root, path: at.keys, key: null, at: node.start });
    else out.push({ root: at.root, path: at.keys.slice(0, -1), key: at.keys.length ? at.keys.at(-1) : undefined, at: node.start });
  };
  // db ??= connect(), if (!db) db = connect(): made once, and the same after.
  const once = (n, tests) => { const at = placeOf(n.left); return /^(?:\?\?|\|\|)=$/.test(n.operator) || !!at && !at.keys.length && tests.some((t) => t.has(at.root)); };
  const namesIn = (n, into = new Set()) => { if (n?.type === 'Identifier') into.add(n.name); else if (n && typeof n === 'object') for (const [k, c] of Object.entries(n)) if (k !== 'loc') { if (Array.isArray(c)) c.forEach((q) => namesIn(q, into)); else if (c?.type) namesIn(c, into); } return into; };
  const open = [{ n: program, inside: false, tests: [] }];
  while (open.length) {
    let { n, inside, tests } = open.pop();
    if (isFn(n)) { if (n.kind === 'constructor') continue; inside = true; tests = []; }
    if (inside) {
      if (n.type === 'AssignmentExpression' && !once(n, tests)) write(n.left, false);
      else if (n.type === 'UpdateExpression' || n.type === 'UnaryExpression' && n.operator === 'delete') write(n.argument, false);
      else if (/^(?:Optional)?CallExpression$/.test(n.type)) { const c = plain(n.callee); if (/^(?:Optional)?MemberExpression$/.test(c?.type ?? '') && !c.computed && ADDS.test(c.property.name ?? '')) write(c.object, true); }
    }
    const more = n.type === 'IfStatement' && inside ? [...tests, namesIn(n.test)] : tests;
    for (const [k, c] of Object.entries(n)) {
      if (k === 'loc' || !c || typeof c !== 'object') continue;
      for (const q of Array.isArray(c) ? c : [c]) if (q?.type) open.push({ n: q, inside, tests: k === 'consequent' ? more : tests });
    }
  }
  return out;
}

const within = (cls, w) => w.at >= cls.start && w.at < cls.end;
const later = (name) => x({ name, changes: true });
// Lists of handlers and apps are what a start fills, through functions too.
const holdsCode = (v) => ['fn', 'app', 'cls'].includes(v?.k) || v?.k === 'obj' && [...v.props.values()].some((w) => ['fn', 'app', 'cls'].includes(settled(w).k));

function change(v, key) {
  const o = settled(v);
  if (o.k === 'arr') { if (!o.items.some(holdsCode)) o.open = true; return; }
  if (o.k === 'map') { if (![...o.map.values()].some(holdsCode)) o.open = true; return; }
  if (o.k !== 'obj' || o.foreign || key === undefined) return;
  if (key === null) { if (!holdsCode(o)) o.spread.push(x({ name: '[later]', deps: [], computed: true, changes: true })); return; }
  const had = o.props.get(key);
  if (!had || had.k === 'c') o.props.set(key, had ? any([{ v: had, facts: NONE }, { v: later(key), facts: NONE }]) : later(key));
}
const inside = (v, path) => { let o = settled(v); for (const k of path) { o = o?.k === 'obj' && k !== null ? settled(o.props.get(k) ?? con(undefined)) : null; if (!o) return null; } return o; };

// let currentUser = null, kept from one caller's request to the next.
export function remembered(cells) {
  for (const c of cells) if (!c.loose) { c.loose = true; c.v = any([{ v: c.v ?? con(undefined), facts: NONE }, { v: later('[kept from an earlier request]'), facts: NONE }]); }
}

// Marks, once the modules have run, everything of theirs a request may find
// changed.
export function loosen(ev) {
  const writes = new Map();
  const of = (mod) => { if (!writes.has(mod)) writes.set(mod, mod?.program ? writesOf(mod.program) : []); return writes.get(mod); };
  const seen = new Set();
  const envs = new Set();
  const scope = (env, mod) => {
    if (!env?.vars || envs.has(env)) return;
    envs.add(env);
    for (const cell of env.vars.values()) if (!cell.imp) cell.top = true;
    for (const w of of(mod)) {
      const cell = w.root !== 'this' && env.vars.get(w.root);
      if (!cell) continue;
      if (w.key === undefined) { if (!cell.imp && ['boolean', 'number', 'string'].includes(typeof cell.v?.v) && cell.v.k === 'c') cell.v = any([{ v: cell.v, facts: NONE }, { v: later(w.root), facts: NONE }]); continue; }
      const at = inside(ev.read(cell), w.path);
      if (at) change(at, w.key);
    }
    for (const cell of env.vars.values()) if (!cell.imp && cell.v) reach(cell.v);
    if (env.parent) scope(env.parent, mod);
  };
  const reach = (value) => {
    const open = [value];
    while (open.length) {
      const v = settled(open.pop());
      if (!v || seen.has(v)) continue;
      seen.add(v);
      if (v.k === 'fn') scope(v.env, v.mod);
      else if (v.k === 'arr') open.push(...v.items);
      else if (v.k === 'any') open.push(...v.alts.map((a) => a.v));
      else if (v.k === 'map') open.push(...v.map.values());
      else if (v.k === 'obj') {
        for (let c = v.cls; c; c = c.sup) for (const w of of(c.mod)) if (w.root === 'this' && within(c.node, w)) { const at = inside(v, w.path); if (at && w.key !== undefined) change(at, w.key); }
        open.push(...v.props.values());
      }
    }
  };
  for (const mod of ev.files.values()) if (mod.program) scope(mod.env, mod);
}
