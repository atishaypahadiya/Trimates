// The addresses a router's routes answer on: app.use('/auth', auth) in one
// file puts what auth.post('/signup', ...) says in another at /auth/signup.
// A route whose router was not seen to be mounted has no address anybody
// could ask, and says why instead of naming half of one.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isAside } from './aside.js';
import { callsIn, follower } from './follow.js';
import { parse, walk } from './env.js';
import { decode } from './isolate.js';
import { closing, isName, isPunct, parts } from './js.js';
import { isRouterValue, madeBy } from './registers.js';
import { authMiddleware, jsFiles } from './routes.js';
import { currentScan } from './scope.js';
import { Stranger } from './stranger.js';

const DEEP = 8;
const MOST = 60;
const MUCH = 20_000;
const WORK = 2000;
const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');
export const joined = (a, b) => (`${a}/${b}`.replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1') || '/');

// The texts a value can be, or null where that was not read, which it is not
// either where they are more than MOST or take more than WORK steps to find:
// the project that is read writes them, and lists of lists grow without end.
let work = 0;
export function texts(follow, ctx, [a, b], depth = 0) {
  if (depth === 0) work = 0;
  if (depth > DEEP || ++work > WORK) return null;
  const out = textsAt(follow, ctx, [a, b], depth);
  return out && out.length <= MOST ? out : null;
}

function textsAt(follow, ctx, [a, b], depth) {
  const { tokens } = ctx;
  let plus = -1;
  let or = -1;
  for (let k = a, d = 0; k <= b; k++) {
    const t = tokens[k];
    if (t.type === 'punct' && ['(', '[', '{'].includes(t.value)) d++; else if (t.type === 'punct' && [')', ']', '}'].includes(t.value)) d--;
    else if (!d && (isPunct(t, '||') || isPunct(t, '??'))) or = k; else if (!d && isPunct(t, '+')) plus = k; else if (!d && isName(t, 'as') && k > a) return texts(follow, ctx, [a, k - 1], depth);
  }
  const both = (x, y) => (x && y && x.length * y.length <= MOST ? x.flatMap((p) => y.map((q) => p + q)) : null);
  // process.env.BASE || '/api': what it is where nobody set it.
  if (or > a) return texts(follow, ctx, [a, or - 1], depth + 1) ?? texts(follow, ctx, [or + 1, b], depth + 1);
  if (plus > a) return both(texts(follow, ctx, [a, plus - 1], depth + 1), texts(follow, ctx, [plus + 1, b], depth + 1));
  const t = tokens[a];
  if (a === b && t.type === 'str') return [t.value];
  if (a === b && t.type === 'tpl') {
    const said = t.value.split('${}');
    let out = [said[0]];
    for (let k = 0; k < t.holes.length; k++) {
      const hole = { ...ctx, tokens: t.holes[k], names: (follow.define(ctx, ''), ctx.names), links: ctx.links };
      out = both(both(out, t.holes[k].length ? texts(follow, hole, [0, t.holes[k].length - 1], depth + 1) : null), [said[k + 1] ?? '']);
    }
    return out;
  }
  if (isPunct(t, '[') && closing(tokens, a) === b) {
    const all = parts(tokens, a, b).map((p) => texts(follow, ctx, p, depth + 1));
    return all.length && all.every(Boolean) ? all.flat() : null;
  }
  const chain = [];
  let k = a;
  for (; tokens[k]?.type === 'name' && k <= b; k += 2) { chain.push(tokens[k].value); if (!dot(tokens[k + 1])) break; }
  if (!chain.length || k !== b) return null;
  if (chain[0] === 'process' && chain[1] === 'env' && chain.length === 3) { const set = settingsOf(follow.root).get(chain[2]); return set ? [set] : null; }
  const given = chain.length === 1 ? ctx.bind?.get(chain[0]) : null;
  if (given) return given.ranges[0] ? texts(follow, given.ctx, given.ranges[0], depth + 1) : null;
  // A template's own tokens are not the file's: a name in it is looked up there.
  const at = follow.at(ctx.file);
  const def = at && follow.target(at, { chain });
  return def?.range && !def.cls ? texts(follow, def.ctx, def.range, depth + 1) : null;
}

// What the project's own example says a setting is; its .env is one person's.
const EXAMPLE = /^\.?env[\w.-]*(?:example|sample|template|dist|defaults?)$/i;
const settings = new Map();
function settingsOf(root) {
  if (settings.has(root)) return settings.get(root);
  const out = new Map();
  for (const file of walk(root, (n) => EXAMPLE.test(n))) {
    try { for (const e of parse(decode(readFileSync(join(root, file)), true))) if (/^\/[\w./-]*$/.test(e.value) && !out.has(e.name)) out.set(e.name, e.value); } catch { /* the secret checks say what of it was not read */ }
  }
  settings.set(root, out);
  queueMicrotask(() => settings.delete(root));
  return out;
}

class Mounts {
  constructor(root) {
    this.root = root;
    this.follow = follower(root);
    this.kept = new Map();
  }

  // const router = require('express').Router() is an import and a value here:
  // the value is what is asked for.
  named(ctx, name) {
    const def = this.follow.define(ctx, name);
    const here = def?.ext ? ctx.names.get(name) : null;
    const own = here ? { ctx, name, ...here } : null;
    return own && madeBy(own) ? own : def;
  }

  whole(ctx) {
    const def = this.follow.exported(ctx, 'default');
    const at = def?.ext ? ctx.links.exported.get('default')?.at : undefined;
    return at !== undefined && ctx.tokens[at]?.type === 'name' ? this.named(ctx, ctx.tokens[at].value) : def;
  }

  // What an argument of use() brings in: { ctx, name } for a router in a
  // variable, { ctx, within } for one made inside a function or a class, or
  // null for what is no router.
  brought(ctx, [a, b]) {
    const { tokens } = ctx;
    let def;
    if (isName(tokens[a], 'require') && isPunct(tokens[a + 1], '(') && tokens[a + 2]?.type === 'str') {
      def = this.follow.take(ctx, { spec: tokens[a + 2].value, name: '*' }, 0);
      let k = a + 4;
      if (def?.all && !dot(tokens[k])) def = this.whole(def.ctx);
      for (; dot(tokens[k]) && tokens[k + 1]?.type === 'name' && k < b; k += 2) def = this.follow.member(def, tokens[k + 1].value);
      if (k <= b && !isPunct(tokens[k], '(')) return null;
    } else {
      const fresh = isName(tokens[a], 'new');
      const chain = [];
      let k = fresh ? a + 1 : a;
      for (; tokens[k]?.type === 'name' && k <= b; k += 2) { chain.push(tokens[k].value); if (!dot(tokens[k + 1])) break; }
      if (!chain.length) return null;
      if (fresh) {
        def = this.follow.target(ctx, { chain });
        if (!def?.cls) return null;
        const end = isPunct(tokens[k + 1], '(') ? closing(tokens, k + 1) : k;
        return dot(tokens[end + 1]) ? { ctx: def.ctx, within: def.range } : null;
      }
      if (k < b && !isPunct(tokens[k + 1], '(')) return null;
      def = chain.length === 1 ? this.named(ctx, chain[0]) : this.follow.target(ctx, { chain });
      // const users = new UserRoutes(); app.use('/users', users.router)
      if (!def && chain.length > 1) {
        const made = this.follow.define(ctx, chain[0]);
        const cls = made?.range && isName(made.ctx.tokens[made.range[0]], 'new') ? this.follow.define(made.ctx, made.ctx.tokens[made.range[0] + 1]?.value) : null;
        if (cls?.cls) return { ctx: cls.ctx, within: cls.range };
      }
    }
    if (def?.within?.cls && madeBy(def)) return { ctx: def.ctx, within: def.within.range };
    if (def?.all) def = this.whole(def.ctx);
    if (!def?.range) return null;
    const kind = madeBy(def);
    if (kind === 'router' || kind === 'app') return def.name && def.name !== 'default' ? { ctx: def.ctx, name: def.name } : { ctx: def.ctx, within: def.range };
    if (kind) return null;
    if (def.cls) return { ctx: def.ctx, within: def.range };
    // A function that makes a router and gives it back.
    return callsIn(def.ctx.tokens, ...def.range).some((c) => isRouterValue(c.name)) ? { ctx: def.ctx, within: def.range } : null;
  }

  // Every use() of the project that brings a router in.
  get all() {
    if (this.found) return this.found;
    this.found = [];
    for (const file of jsFiles(this.root)) {
      if (isAside(file)) continue;
      let text;
      try { text = decode(readFileSync(join(this.root, file))); } catch { continue; }
      if (!/\.use\s*\(/.test(text)) continue;
      const ctx = this.follow.at(file);
      if (!ctx) continue;
      const { tokens } = ctx;
      const uses = callsIn(tokens, 0, tokens.length - 1).filter((c) => c.name === 'use' && c.chain.length > 1 && c.chain[0] !== null).map((c) => {
        const args = parts(tokens, ...c.args);
        const first = args[0] ? texts(this.follow, ctx, args[0]) : null;
        const brings = args.map((p, k) => (k === 0 && first ? null : this.brought(ctx, p)));
        // A path that was not read is no router and stands before one.
        const lost = !first && !brings[0] && args.length > 1 && !this.runs(ctx, args[0]);
        return { at: c.at, on: c.chain.slice(0, -1).join('.'), paths: first ?? [''], lost, args, brings, first: first || lost ? 1 : 0 };
      });
      uses.forEach((u, n) => u.brings.forEach((to, k) => {
        if (!to) return;
        const under = (q) => q.paths.some((p) => u.paths.every((x) => p === '' || p === '/' || x === p || x.startsWith(p.endsWith('/') ? p : `${p}/`)));
        const before = [...uses.slice(0, n).filter((q) => q.on === u.on && !q.lost && under(q)), { ...u, args: u.args.slice(0, k), brings: u.brings.slice(0, k) }];
        const asks = before.some((q) => q.args.some((p, j) => j >= q.first && !q.brings[j] && this.asksThere(ctx, p)));
        this.found.push({ ctx, at: u.at, on: u.on, paths: u.lost ? null : u.paths, to, asks });
      }));
    }
    return this.found;
  }

  names(ctx, [a, b]) {
    const out = [];
    for (let k = a; k <= b && ctx.tokens[k].type === 'name'; k += 2) { out.push(ctx.tokens[k].value); if (!dot(ctx.tokens[k + 1])) break; }
    return out;
  }

  // Whether an argument is written as something that runs, not as a path.
  runs(ctx, [a, b]) {
    const { tokens } = ctx;
    if (isPunct(tokens[a], '(') || isName(tokens[a], ['async', 'function']) || isPunct(tokens[a + 1], '=>') || isPunct(tokens[b], ')')) return true;
    const def = a === b && tokens[a].type === 'name' ? this.follow.define(ctx, tokens[a].value) : null;
    return !!def && (!!def.ext || !!def.range && !['str', 'tpl'].includes(def.ctx.tokens[def.range[0]].type));
  }

  // Whether what is put in front of a router asks for a sign-in: by its name,
  // where its code does not say that it lets a stranger by.
  asksThere(ctx, p) {
    if (!this.names(ctx, p).some(authMiddleware)) return false;
    const { tokens } = ctx;
    const chain = [];
    for (let k = p[0]; tokens[k]?.type === 'name' && k <= p[1]; k += 2) { chain.push(tokens[k].value); if (!isPunct(tokens[k + 1], '.')) break; }
    if (/^(?:optional|maybe)|optional$/i.test(chain.at(-1) ?? '')) return false;
    const def = chain.length && p[1] === p[0] + 2 * (chain.length - 1) ? this.follow.target(ctx, { chain }) : null;
    this.stranger ??= new Stranger(this.follow, { keyOf: () => null, baseOf: () => null });
    return !def?.range || def.cls || this.stranger.middleware(def).is !== 'in';
  }

  // [{ path, asks }] for what is put on the router a name holds at token i,
  // or { why }.
  of(file, on, i, depth = 0, way = new Set()) {
    if (!depth) this.left = MUCH;
    if (this.left-- <= 0) return { why: 'it is mounted in more ways than were followed' };
    const ctx = this.follow.at(file);
    const id = `${file}:${on}:${i}`;
    if (!ctx || depth > DEEP || way.has(id)) return { why: 'the routers it stands in were not followed to an app' };
    way = new Set([...way, id]);
    const held = on.split('.').at(-1);
    const own = on.includes('.') ? null : this.named(ctx, on);
    if (own?.range && own.ctx.file !== file && madeBy(own) && own.name) return this.of(own.ctx.file, own.name, own.range[0], depth + 1, way);
    const mine = this.all.filter((m) => m.to.ctx.file === file && (m.to.name ? m.to.name === held : m.to.within[0] <= i && i <= m.to.within[1] && !this.given(ctx, on, i)));
    if (mine.length) {
      const out = [];
      const done = new Set();
      let why = null;
      for (const m of mine) {
        if (!m.paths) { why = `the path it is mounted on at ${m.ctx.file}:${m.ctx.tokens[m.at].line} was not read`; continue; }
        const same = `${m.ctx.file}:${m.on}:${m.paths}:${m.asks}`;
        if (done.has(same) && !this.given(m.ctx, m.on, m.at)) continue;
        done.add(same);
        const up = this.of(m.ctx.file, m.on, m.at, depth + 1, way);
        if (up.why) { why = up.why; continue; }
        for (const u of up) for (const p of m.paths) out.push({ path: joined(u.path, p), asks: u.asks || m.asks });
      }
      const each = [...new Map(out.map((o) => [`${o.path} ${o.asks}`, o])).values()];
      if (each.length > MOST) return { why: `it is mounted at more than ${MOST} addresses` };
      return each.length ? each : { why };
    }
    const made = own ? madeBy(own) : null;
    if (made === 'router') return { why: 'nothing in the project was seen to mount its router' };
    const param = own ? null : this.given(ctx, on, i);
    if (param) {
      const from = this.callers(ctx, param);
      const all = from.map((c) => this.of(c.file, c.on, c.at, depth + 1, way)).filter((x) => !x.why).flat();
      const each = [...new Map(all.map((o) => [`${o.path} ${o.asks}`, o])).values()];
      if (each.length > MOST) return { why: `it is mounted at more than ${MOST} addresses` };
      if (each.length) return each;
    }
    return [{ path: '', asks: false }];
  }

  // The function around token i that a name is a parameter of: { from, index }.
  given(ctx, name, i) {
    const { tokens } = ctx;
    if (name.includes('.')) return null;
    for (let k = i; k >= 0; k--) {
      if (!isPunct(tokens[k], '(')) continue;
      const end = closing(tokens, k);
      if (end < 0) continue;
      let body = end + 1;
      if (isPunct(tokens[body], ':')) while (body < tokens.length && !isPunct(tokens[body], '{') && !isPunct(tokens[body], '=>') && !isPunct(tokens[body], ';')) body++;
      if (isPunct(tokens[body], '=>')) body++;
      if (!isPunct(tokens[body], '{')) continue;
      const close = closing(tokens, body);
      if (close < i || body > i) continue;
      const index = parts(tokens, k, end).findIndex(([a]) => isName(tokens[a], name));
      if (index >= 0) return { from: k, to: close, index };
    }
    return null;
  }

  // Where that function is called, and with which name in the place of the parameter.
  callers(ctx, { from, to, index }) {
    const out = [];
    const word = ctx.file.split('/').at(-1).replace(/\.\w+$/, '');
    for (const file of jsFiles(this.root)) {
      if (isAside(file)) continue;
      const at = this.follow.at(file);
      if (!at || file !== ctx.file && !at.text.includes(word === 'index' ? ctx.file.split('/').at(-2) ?? word : word)) continue;
      for (const c of callsIn(at.tokens, 0, at.tokens.length - 1)) {
        const arg = parts(at.tokens, ...c.args)[index];
        if (!arg || arg[0] !== arg[1] || at.tokens[arg[0]].type !== 'name') continue;
        const def = this.follow.target(at, c);
        if (def?.range && def.ctx.file === ctx.file && def.range[0] <= from && from <= def.range[1] && to <= def.range[1] + 1) out.push({ file, on: at.tokens[arg[0]].value, at: c.at });
      }
    }
    return out;
  }

  places(file, on, i) {
    const key = `${file}:${on}:${i}`;
    if (!this.kept.has(key)) this.kept.set(key, this.of(file, on, i));
    return this.kept.get(key);
  }
}

const kept = new WeakMap();
export function mountsOf(root) {
  const scan = currentScan();
  if (!scan) return new Mounts(root);
  if (!kept.has(scan)) kept.set(scan, new Mounts(root));
  return kept.get(scan).root === root ? kept.get(scan) : new Mounts(root);
}
