// Following code from a route's handler into the functions it calls, in the
// same file and in the files it imports from, for code that is not Hono or
// Fastify (lib/app/ evaluates those). It reads tokens, not values: what it
// answers is which code a request may run, and what stands before it.
//
// Not followed: a function kept in a variable that is assigned again, one
// picked from a table by a computed key, and one a class inherits.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Modules } from './app/modules.js';
import { decode } from './isolate.js';
import { tokenize, closing, parts, isName, isPunct } from './js.js';
import { fnAt } from './next.js';
import { jsFiles } from './routes.js';
import { currentScan } from './scope.js';

const JSX = /\.[jt]sx$/;
const OPEN = ['(', '[', '{'];
const CLOSE = [')', ']', '}'];
const NOT_CALLED = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'await', 'super', 'import', 'require', 'constructor']);
const DEEP = 6;
const MANY = 200;

const opens = (t) => t?.type === 'punct' && OPEN.includes(t.value);
const closes = (t) => t?.type === 'punct' && CLOSE.includes(t.value);
const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');

// The last token of the expression that starts at i. A file may be written
// without semicolons, so a new line that cannot go on with it ends it too.
export function expressionEnd(tokens, i, to = tokens.length - 1) {
  let depth = 0;
  for (let j = i; j <= to; j++) {
    const t = tokens[j];
    if (depth === 0 && j > i) {
      if (isPunct(t, ';') || isPunct(t, ',') || closes(t)) return j - 1;
      const p = tokens[j - 1];
      if (t.line > p.line && t.type !== 'punct' && (p.type !== 'punct' || closes(p)) && !isName(t, ['as', 'satisfies', 'instanceof', 'in']) && !isName(p, ['await', 'new', 'return', 'typeof'])) return j - 1;
    }
    if (opens(t)) depth++; else if (closes(t)) depth--;
  }
  return to;
}

function readLinks(ctx) {
  const { tokens } = ctx;
  const imports = new Map();
  const exported = new Map();
  const stars = [];
  const named = (open, close, each) => {
    for (const [a, b] of parts(tokens, open, close)) {
      if (isName(tokens[a], 'type') && b > a) continue;
      if (tokens[a].type !== 'name' || tokens[b].type !== 'name') continue;
      each(tokens[a].value, tokens[b].value);
    }
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isName(t, 'import') && !isPunct(tokens[i + 1], '(') && !dot(tokens[i - 1])) {
      let j = i + 1;
      if (isName(tokens[j], 'type') && !isName(tokens[j + 1], 'from') && !isPunct(tokens[j + 1], ',')) continue;
      const found = [];
      for (; j < tokens.length && !isName(tokens[j], 'from') && tokens[j].type !== 'str' && !isPunct(tokens[j], ';'); j++) {
        if (isPunct(tokens[j], '{')) { const c = closing(tokens, j); if (c < 0) break; named(j, c, (from, to) => found.push([to, from])); j = c; } else if (isPunct(tokens[j], '*') && isName(tokens[j + 1], 'as')) { found.push([tokens[j + 2]?.value, '*']); j += 2; } else if (tokens[j].type === 'name') found.push([tokens[j].value, 'default']);
      }
      if (isName(tokens[j], 'from') && tokens[j + 1]?.type === 'str') for (const [local, name] of found) imports.set(local, { spec: tokens[j + 1].value, name });
    } else if (isName(t, ['require', 'import']) && isPunct(tokens[i + 1], '(') && tokens[i + 2]?.type === 'str' && isPunct(tokens[i + 3], ')')) {
      const spec = tokens[i + 2].value;
      let k = i - 1;
      while (isName(tokens[k], 'await') || isPunct(tokens[k], '(')) k--;
      if (!isPunct(tokens[k], '=')) continue;
      const part = dot(tokens[i + 4]) && tokens[i + 5]?.type === 'name' ? tokens[i + 5].value : null;
      if (tokens[k - 1]?.type === 'name' && isName(tokens[k - 2], ['const', 'let', 'var'])) imports.set(tokens[k - 1].value, { spec, name: part ?? '*', required: true });
      else if (isPunct(tokens[k - 1], '}')) {
        let q = k - 1;
        for (let d = 0; q >= 0; q--) { if (isPunct(tokens[q], '}')) d++; else if (isPunct(tokens[q], '{') && --d === 0) break; }
        if (q >= 0) named(q, k - 1, (from, to) => imports.set(to, { spec, name: from }));
      }
    } else if (isName(t, 'export') && !dot(tokens[i - 1])) {
      if (isPunct(tokens[i + 1], '*')) { const at = isName(tokens[i + 2], 'as') ? i + 4 : i + 2; if (isName(tokens[at], 'from') && tokens[at + 1]?.type === 'str') { if (at === i + 2) stars.push(tokens[at + 1].value); else exported.set(tokens[i + 3].value, { spec: tokens[at + 1].value, name: '*' }); } } else if (isPunct(tokens[i + 1], '{')) {
        const c = closing(tokens, i + 1);
        const spec = c > 0 && isName(tokens[c + 1], 'from') && tokens[c + 2]?.type === 'str' ? tokens[c + 2].value : null;
        if (c > 0) named(i + 1, c, (from, to) => exported.set(to, spec ? { spec, name: from } : { local: from }));
      } else if (isName(tokens[i + 1], 'default')) exported.set('default', { at: i + 2 });
    } else if (isName(t, 'exports') && (isName(tokens[i - 2], 'module') || !dot(tokens[i - 1]))) {
      if (isPunct(tokens[i + 1], '=')) exported.set('default', { at: i + 2, cjs: true });
      else if (dot(tokens[i + 1]) && tokens[i + 2]?.type === 'name' && isPunct(tokens[i + 3], '=')) exported.set(tokens[i + 2].value, { at: i + 4 });
    }
  }
  return { imports, exported, stars };
}

function readNames(ctx) {
  const { tokens } = ctx;
  const out = new Map();
  let depth = 0;
  const add = (name, def) => { const had = out.get(name); if (!had || had.depth > def.depth) out.set(name, def); };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (opens(t)) { depth++; continue; }
    if (closes(t)) { depth--; continue; }
    if (isName(t, 'function') && !dot(tokens[i - 1])) {
      const n = isPunct(tokens[i + 1], '*') ? i + 2 : i + 1;
      if (tokens[n]?.type !== 'name') continue;
      const fn = fnAt(tokens, i);
      if (fn) add(tokens[n].value, { depth, range: [fn.params[0], fn.to + 1] });
    } else if (isName(t, 'class') && tokens[i + 1]?.type === 'name' && !dot(tokens[i - 1])) {
      let k = i + 2;
      while (k < tokens.length && !isPunct(tokens[k], '{')) k++;
      const c = closing(tokens, k);
      if (c > 0) add(tokens[i + 1].value, { depth, range: [k, c], cls: true });
    } else if (isName(t, ['const', 'let', 'var']) && tokens[i + 1]?.type === 'name') {
      let k = i + 2;
      if (isPunct(tokens[k], ':')) for (let d = 0; k < tokens.length && !(d === 0 && (isPunct(tokens[k], '=') || isPunct(tokens[k], ';'))); k++) { if (opens(tokens[k])) d++; else if (closes(tokens[k])) d--; }
      if (isPunct(tokens[k], '=') && k + 1 < tokens.length) add(tokens[i + 1].value, { depth, range: [k + 1, expressionEnd(tokens, k + 1)] });
    }
  }
  return out;
}

// The calls written in tokens a..b: { at, chain, args: [open, close] }.
export function callsIn(tokens, a, b) {
  const out = [];
  for (let i = a; i <= b; i++) {
    if (tokens[i].type !== 'name' || NOT_CALLED.has(tokens[i].value)) continue;
    let p = i + 1;
    if (isPunct(tokens[p], '?.')) p++;
    if (isPunct(tokens[p], '<')) { const q = p; while (p < b && p < q + 30 && !isPunct(tokens[p], '>') && !isPunct(tokens[p], ';')) p++; if (!isPunct(tokens[p], '>')) continue; p++; }
    if (!isPunct(tokens[p], '(')) continue;
    if (isName(tokens[i - 1], 'function')) continue;
    const close = closing(tokens, p);
    if (close < 0) continue;
    const chain = [tokens[i].value];
    let k = i;
    while (dot(tokens[k - 1]) && (tokens[k - 2]?.type === 'name' || isPunct(tokens[k - 2], ')') || isPunct(tokens[k - 2], ']'))) { if (tokens[k - 2].type !== 'name') { chain.unshift(null); break; } chain.unshift(tokens[k - 2].value); k -= 2; }
    out.push({ at: i, start: k, chain, name: tokens[i].value, args: [p, close] });
  }
  return out;
}

// Whether the call at token i stands under an if, an else, an && or a ?:, up
// to the function it is written in: it may never run.
export function underIf(tokens, i) {
  const word = (k) => {
    if (isName(tokens[k], 'else') || ['&&', '||', '??', '?'].some((p) => isPunct(tokens[k], p))) return true;
    if (!isPunct(tokens[k], ')')) return false;
    let open = k;
    for (let d = 0; open >= 0; open--) { if (isPunct(tokens[open], ')')) d++; else if (isPunct(tokens[open], '(') && --d === 0) break; }
    return isName(tokens[open - 1], ['if', 'while', 'switch']);
  };
  let k = i;
  while (dot(tokens[k - 1]) && tokens[k - 2]?.type === 'name') k -= 2;
  while (isName(tokens[k - 1], ['await', 'void'])) k--;
  if (word(k - 1)) return true;
  for (let d = 0, q = k - 1; q > 0; q--) {
    if (isPunct(tokens[q], '}')) d++;
    else if (isPunct(tokens[q], '{') && d-- === 0) { if (word(q - 1)) return true; if (isPunct(tokens[q - 1], '=>') || isPunct(tokens[q - 1], ')')) return false; d = 0; }
  }
  return false;
}

class Follow {
  constructor(root) {
    this.root = root;
    this.files = new Map();
    this.importedBy = null;
    this.mounted = null;
  }

  get modules() { return this.resolver ??= new Modules(this.root); }

  own(file, text, tokens) { return { file, text, tokens, had: new Map() }; }

  at(file) {
    if (!this.files.has(file)) {
      let ctx = null;
      try {
        const text = decode(readFileSync(join(this.root, file)));
        let tokens;
        try { tokens = tokenize(text, { jsx: JSX.test(file) }); } catch { tokens = tokenize(text, { jsx: true }); }
        ctx = this.own(file, text, tokens);
      } catch { ctx = null; }
      this.files.set(file, ctx);
    }
    return this.files.get(file);
  }

  // What a name stands for in a file: { ctx, range } of the code it is made
  // of, { ctx, all: true } for a whole module, { ext, name } for a package's,
  // or null where that could not be read.
  define(ctx, name, depth = 0) {
    if (depth > DEEP) return null;
    ctx.names ??= readNames(ctx);
    ctx.links ??= readLinks(ctx);
    const from = ctx.links.imports.get(name);
    const here = ctx.names.get(name);
    // const users = require('./users') is both a name here and an import.
    if (here && !(from && (here.depth > 0 || from.required))) {
      const { tokens } = ctx;
      const [a, b] = here.range;
      if (a === b && tokens[a].type === 'name' && tokens[a].value !== name) return this.define(ctx, tokens[a].value, depth + 1) ?? { ctx, name, ...here };
      return { ctx, name, ...here };
    }
    return from ? this.take(ctx, from, depth) : null;
  }

  take(ctx, { spec, name }, depth) {
    const to = this.modules.resolve(ctx.file, spec);
    if (to.ext) return { ext: to.ext, name };
    const next = to.file && this.at(to.file);
    if (!next) return null;
    return name === '*' ? { ctx: next, all: true } : this.exported(next, name, depth + 1);
  }

  exported(ctx, name, depth = 0) {
    if (depth > DEEP) return null;
    ctx.names ??= readNames(ctx);
    ctx.links ??= readLinks(ctx);
    const e = ctx.links.exported.get(name);
    if (e?.spec) return this.take(ctx, e, depth);
    if (e?.local) return this.define(ctx, e.local, depth + 1);
    if (e) {
      const { tokens } = ctx;
      const end = expressionEnd(tokens, e.at);
      if (end === e.at && tokens[e.at].type === 'name') return this.define(ctx, tokens[e.at].value, depth + 1);
      const fn = fnAt(tokens, e.at);
      return { ctx, name, range: fn ? [fn.params[0], fn.to + 1] : [e.at, end] };
    }
    if (ctx.names.has(name)) return this.define(ctx, name, depth + 1);
    const whole = ctx.links.exported.get('default');
    if (whole?.cjs) { const got = this.member(this.exported(ctx, 'default', depth + 1), name, depth + 1); if (got) return got; }
    for (const spec of ctx.links.stars) { const got = this.take(ctx, { spec, name }, depth); if (got && !got.ext) return got; }
    return null;
  }

  // def.key: a module's export, an object's property or a class's method.
  member(def, key, depth = 0) {
    if (!def || depth > DEEP) return null;
    if (def.ext) return { ext: def.ext, name: key };
    if (def.all) return this.exported(def.ctx, key, depth + 1);
    const { ctx, range: [a, b] } = def;
    const { tokens } = ctx;
    if (def.cls) {
      for (let i = a + 1; i < b; i++) {
        if (isName(tokens[i], key) && !dot(tokens[i - 1]) && (isPunct(tokens[i + 1], '(') || isPunct(tokens[i + 1], '=') || isPunct(tokens[i + 1], '<') || isPunct(tokens[i + 1], ':'))) {
          const fn = fnAt(tokens, isPunct(tokens[i + 1], '=') ? i + 2 : i + 1);
          if (fn) return { ctx, name: key, range: [fn.params[0], fn.to + 1], within: def };
          return { ctx, name: key, range: [i + 1, expressionEnd(tokens, i + 1)], within: def };
        }
        if (opens(tokens[i])) { const c = closing(tokens, i); if (c < 0) return null; i = c; }
      }
      return null;
    }
    if (isName(tokens[a], 'new') && tokens[a + 1]?.type === 'name') return this.member(this.define(ctx, tokens[a + 1].value, depth + 1), key, depth + 1);
    if (!isPunct(tokens[a], '{')) return null;
    const close = closing(tokens, a);
    for (const [x, y] of parts(tokens, a, close)) {
      let k = x;
      if (isName(tokens[k], 'async') && k < y) k++;
      if (!(isName(tokens[k], key) || tokens[k].type === 'str' && tokens[k].value === key)) continue;
      if (k === y) return this.define(ctx, key, depth + 1);
      if (isPunct(tokens[k + 1], ':')) return k + 2 === y && tokens[y].type === 'name' ? this.define(ctx, tokens[y].value, depth + 1) : { ctx, name: key, range: [k + 2, y] };
      return { ctx, name: key, range: [k + 1, y] };
    }
    return null;
  }

  // What a class is handed and keeps: constructor(private readonly users:
  // UsersService), or a field written with its class.
  held(within, name) {
    const { ctx, range: [a, b] } = within;
    const { tokens } = ctx;
    for (let i = a + 1; i < b; i++) {
      const inside = isName(tokens[i], 'constructor') && isPunct(tokens[i + 1], '(') ? closing(tokens, i + 1) : 0;
      for (let k = inside ? i + 2 : i; k < (inside || i + 1); k++) {
        if (!isName(tokens[k], name) || dot(tokens[k - 1]) || !isPunct(tokens[k + 1], ':') || tokens[k + 2]?.type !== 'name') continue;
        if (inside && !isName(tokens[k - 1], ['private', 'public', 'protected', 'readonly'])) continue;
        const def = this.define(ctx, tokens[k + 2].value);
        return def?.cls || def?.ext ? def : null;
      }
      if (inside) { i = inside; continue; }
      if (opens(tokens[i])) { const c = closing(tokens, i); if (c < 0) return null; i = c; }
    }
    return null;
  }

  // The class around token i of a file.
  classAround(ctx, i) {
    ctx.names ??= readNames(ctx);
    let best = null;
    for (const d of ctx.names.values()) if (d.cls && d.range[0] < i && i < d.range[1] && (!best || d.range[0] > best.range[0])) best = d;
    return best && { ctx, ...best };
  }

  // What a call runs, as define() says it.
  target(ctx, { chain }, within = null) {
    if (chain[0] === null) return null;
    if (chain[0] === 'this') {
      if (!within || chain.length < 2) return null;
      if (chain.length === 2) return this.member(within, chain[1]);
      let on = this.held(within, chain[1]);
      for (const key of chain.slice(2)) on = this.member(on, key);
      return on;
    }
    let def = this.define(ctx, chain[0]);
    for (const key of chain.slice(1)) def = this.member(def, key);
    // const guard = require('./guard'), where that file is module.exports = fn.
    return def?.all ? this.exported(def.ctx, 'default') ?? def : def;
  }

  // Every piece of code that tokens a..b may run: { bodies, packages, lost }.
  // packages are the calls into a dependency, lost the calls of a plain name
  // whose code was not found.
  reach(ctx, [a, b], within = null) {
    const key = `${a}:${b}`;
    if (ctx.had.has(key)) return ctx.had.get(key);
    const out = { bodies: [{ ctx, range: [a, b] }], packages: [], lost: [], cut: false };
    const seen = new Set([`${ctx.file}:${a}`]);
    const queue = [{ ctx, range: [a, b], within: within ?? this.classAround(ctx, a), depth: 0 }];
    while (queue.length) {
      const at = queue.shift();
      for (const c of callsIn(at.ctx.tokens, at.range[0], at.range[1])) {
        const def = this.target(at.ctx, c, at.within);
        if (!def) { if (c.chain.length === 1) out.lost.push({ ...c, ctx: at.ctx }); continue; }
        if (def.ext) { out.packages.push({ ...c, ctx: at.ctx, spec: def.ext, given: def.name }); continue; }
        if (def.all) continue;
        const id = `${def.ctx.file}:${def.range[0]}`;
        if (seen.has(id)) continue;
        if (at.depth >= DEEP || seen.size > MANY) { out.cut = true; continue; }
        seen.add(id);
        out.bodies.push({ ctx: def.ctx, range: def.range });
        queue.push({ ctx: def.ctx, range: def.range, within: def.within ?? null, depth: at.depth + 1 });
      }
    }
    ctx.had.set(key, out);
    return out;
  }

  // The same for a middleware as it is written on a route: a name, a call
  // that makes one, a list of them, or a list spread out.
  layer(ctx, [a, b], depth = 0) {
    const { tokens } = ctx;
    if (isPunct(tokens[a], '...')) a++;
    if (isPunct(tokens[a], '[') && depth < DEEP) return parts(tokens, a, closing(tokens, a)).map((p) => this.layer(ctx, p, depth + 1)).reduce((x, y) => ({ bodies: [...x.bodies, ...y.bodies], packages: [...x.packages, ...y.packages], lost: [...x.lost, ...y.lost], cut: x.cut || y.cut }), { bodies: [], packages: [], lost: [], cut: false });
    const chain = [];
    let k = a;
    while (tokens[k]?.type === 'name' && k <= b) { chain.push(tokens[k].value); if (!dot(tokens[k + 1])) break; k += 2; }
    if (chain.length && k === b) {
      const def = this.target(ctx, { chain });
      if (!def) return { bodies: [], packages: [], lost: [{ chain, name: chain.at(-1), ctx, at: a, args: null }], cut: false };
      if (def.ext) return { bodies: [], packages: [{ chain, name: chain.at(-1), ctx, at: a, args: null, spec: def.ext, given: def.name }], lost: [], cut: false };
      if (def.all) return { bodies: [], packages: [], lost: [], cut: false };
      return depth < DEEP && isPunct(def.ctx.tokens[def.range[0]], '[') ? this.layer(def.ctx, def.range, depth + 1) : this.reach(def.ctx, def.range, def.within ?? null);
    }
    return this.reach(ctx, [a, b]);
  }

  // Whether anything in the repository imports a file. A module of server
  // actions that nothing imports is never built, so nobody can call them.
  imported(file) {
    if (!this.importedBy) {
      this.importedBy = new Set();
      for (const f of jsFiles(this.root)) {
        let text;
        try { text = decode(readFileSync(join(this.root, f))); } catch { continue; }
        for (const m of text.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*(['"`])([^'"`\n]+)\1/g)) { const to = this.modules.resolve(f, m[2]); if (to.file && to.file !== f) this.importedBy.add(to.file); }
      }
    }
    return this.importedBy.has(file);
  }

  // The places a router written in one file is mounted by another, each with
  // the middleware that runs before it there: [{ ctx, layers }].
  mounts(file) {
    if (!this.mounted) {
      this.mounted = new Map();
      for (const f of jsFiles(this.root)) {
        let text;
        try { text = decode(readFileSync(join(this.root, f))); } catch { continue; }
        if (!/\.use\s*\(/.test(text)) continue;
        const ctx = this.at(f);
        if (!ctx) continue;
        const { tokens } = ctx;
        const uses = callsIn(tokens, 0, tokens.length - 1).filter((c) => c.name === 'use' && c.chain.length === 2).map((c) => {
          const args = parts(tokens, ...c.args);
          const first = args[0] && args[0][0] === args[0][1] && tokens[args[0][0]].type === 'str' ? tokens[args[0][0]].value : null;
          return { on: c.chain[0], path: first, args: first === null ? args : args.slice(1) };
        });
        uses.forEach((u, n) => u.args.forEach(([a, b], k) => {
          const def = a === b && tokens[a].type === 'name' ? this.define(ctx, tokens[a].value) : null;
          const to = def?.ctx?.file;
          if (!to || to === f) return;
          const under = (p) => p === null || p === '/' || p === u.path || !!u.path?.startsWith(p.endsWith('/') ? p : `${p}/`);
          const layers = [...uses.slice(0, n).filter((q) => q.on === u.on && under(q.path)).flatMap((q) => q.args), ...u.args.slice(0, k)];
          if (!this.mounted.has(to)) this.mounted.set(to, []);
          this.mounted.get(to).push({ ctx, layers });
        }));
      }
    }
    return this.mounted.get(file) ?? [];
  }

  // Whether every way into a file's router goes through a layer that is said
  // to hold by test(layer, ctx, range).
  outside(file, test, depth = 0) {
    const all = this.mounts(file);
    return all.length > 0 && depth < DEEP && all.every(({ ctx, layers }) => layers.some((range) => test(this.layer(ctx, range), ctx, range)) || this.outside(ctx.file, test, depth + 1));
  }
}

const kept = new WeakMap();
// One reader for a whole scan, so that a file is read once for every check.
export function follower(root) {
  const scan = currentScan();
  if (!scan) return new Follow(root);
  if (!kept.has(scan)) kept.set(scan, new Follow(root));
  return kept.get(scan).root === root ? kept.get(scan) : new Follow(root);
}
