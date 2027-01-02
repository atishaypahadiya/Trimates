// NestJS, read as routes. A controller answers only where a module that the
// app is made from lists it, so the reading starts at NestFactory.create and
// follows the modules. The address is the app's prefix, the version, the
// controller's path and the method's. Nest prints the same list as it starts
// ("Mapped {/api/users, GET} route"), which is what this is held against.
//
// Who may ask is read from what a guard does, never from its name: one that
// refuses and reads who is calling asks for a sign-in, one that was not read
// is named, and a mark that lets a route past a guard (@Public()) is the one
// that guard looks for.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isAside } from './aside.js';
import { callsIn, follower, underIf } from './follow.js';
import { decode } from './isolate.js';
import { closing, isName, isPunct, parts } from './js.js';
import { joined, texts } from './mounts.js';
import { jsFiles } from './routes.js';
import { currentScan } from './scope.js';
import { Stranger } from './stranger.js';

const VERBS = { Get: 'GET', Post: 'POST', Put: 'PUT', Patch: 'PATCH', Delete: 'DELETE', Head: 'HEAD', Options: 'OPTIONS', All: 'ALL', Sse: 'GET' };
const FROM_NEST = /^@nestjs\//;
const DEEP = 8;
const MANY = 2000;
const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');
const opens = (t) => t?.type === 'punct' && ['(', '[', '{'].includes(t.value);
const idOf = (def) => `${def.ctx.file}:${def.range[0]}`;
const whereOf = (ctx, i) => `${ctx.file}:${ctx.tokens[i].line}`;
// What a decorator of the project's own gives @Throttle() was not worked out.
const UNTOLD = { args: [] };

// The decorators, classes and methods of a file.
function classesOf(follow, ctx) {
  if (ctx.classes) return ctx.classes;
  const { tokens } = ctx;
  const decorator = (i) => {
    const chain = [];
    let k = i + 1;
    for (; tokens[k]?.type === 'name'; k += 2) { chain.push(tokens[k].value); if (!dot(tokens[k + 1])) break; }
    const open = k + 1;
    const close = isPunct(tokens[open], '(') ? closing(tokens, open) : -1;
    return { ctx, at: i, chain, args: close > 0 ? parts(tokens, open, close) : [], end: close > 0 ? close : k };
  };
  const out = [];
  let marks = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isPunct(t, '@') && tokens[i + 1]?.type === 'name') { const d = decorator(i); marks.push(d); i = d.end; continue; }
    if (isName(t, ['export', 'default', 'abstract'])) continue;
    if (!isName(t, 'class') || dot(tokens[i - 1]) || isPunct(tokens[i + 1], ':')) { marks = []; continue; }
    let k = i + 1;
    const name = tokens[k]?.type === 'name' && !isName(tokens[k], ['extends', 'implements']) ? tokens[k].value : null;
    let base = null;
    for (; k < tokens.length && !isPunct(tokens[k], '{'); k++) {
      if (isName(tokens[k], 'extends') && !base) base = k + 1;
      if (isPunct(tokens[k], '(')) { const c = closing(tokens, k); if (c < 0) break; k = c; }
    }
    const end = closing(tokens, k);
    if (end < 0) { marks = []; continue; }
    const methods = [];
    let on = [];
    for (let j = k + 1; j < end; j++) {
      const m = tokens[j];
      if (isPunct(m, '@') && tokens[j + 1]?.type === 'name') { const d = decorator(j); on.push(d); j = d.end; continue; }
      if (isPunct(m, ';')) { on = []; continue; }
      if (m.type === 'name' && (isPunct(tokens[j + 1], '(') || isPunct(tokens[j + 1], '<')) && !isPunct(tokens[j - 1], '=') && !dot(tokens[j - 1])) {
        let p = j + 1;
        while (p < end && !isPunct(tokens[p], '(')) p++;
        const shut = closing(tokens, p);
        if (shut < 0) break;
        let b = shut + 1;
        while (b < end && !isPunct(tokens[b], '{') && !isPunct(tokens[b], ';') && !isPunct(tokens[b], '@')) b++;
        // Past a return type that is itself written in braces.
        while (isPunct(tokens[b], '{') && (isPunct(tokens[closing(tokens, b) + 1], '{') || isPunct(tokens[closing(tokens, b) + 1], '>'))) { b = closing(tokens, b) + 1; while (b < end && !isPunct(tokens[b], '{')) b++; }
        const stop = isPunct(tokens[b], '{') ? closing(tokens, b) : -1;
        if (stop > 0) methods.push({ name: m.value, at: j, marks: on, params: [p, shut], range: [p, stop], body: [b, stop], fixed: isName(tokens[j - 1], ['static', 'async']) && [tokens[j - 1], tokens[j - 2]].some((x) => isName(x, 'static')) });
        on = [];
        j = stop > 0 ? stop : shut;
        continue;
      }
      if (opens(m)) { const c = closing(tokens, j); if (c < 0) break; j = c; }
    }
    out.push({ ctx, name, at: i, base, marks, methods, range: [k, end] });
    marks = [];
  }
  return (ctx.classes = out);
}

// The name what a call gives is kept by, or null.
const nameOf = (tokens, x) => { let k = x.start - 1; while (isName(tokens[k], 'await') || isPunct(tokens[k], '(')) k--; if (!isPunct(tokens[k], '=')) return null; for (k--; k > 0 && !isName(tokens[k - 1], ['const', 'let', 'var']) && !isPunct(tokens[k], ';') && !isPunct(tokens[k], '{'); k--); return tokens[k]?.type === 'name' ? tokens[k].value : null; };

class Nest {
  constructor(root) {
    this.root = root;
    this.follow = follower(root);
    this.guards = new Map();
    this.stranger = new Stranger(this.follow, { keyOf: (ctx, range) => this.keyOf(ctx, range), baseOf: (cls) => { const of = this.classAt(cls); return of?.base ? { ...this.guard(of.ctx, [of.base, of.range[0] - 1]), cls: this.follow.target(of.ctx, { chain: this.nameAt(of.ctx, of.base) })?.cls ? this.follow.target(of.ctx, { chain: this.nameAt(of.ctx, of.base) }) : null } : null; } });
    this.gaps = [];
  }

  texts(ctx, range) { return texts(this.follow, ctx, range); }

  // The class a name stands for, with its decorators and methods.
  classAt(def) { return def?.cls ? classesOf(this.follow, def.ctx).find((c) => c.range[0] === def.range[0]) ?? null : null; }

  nameAt(ctx, i) {
    const chain = [];
    for (let k = i; ctx.tokens[k]?.type === 'name'; k += 2) { chain.push(ctx.tokens[k].value); if (!dot(ctx.tokens[k + 1])) break; }
    return chain;
  }

  // The decorators a class or a method carries, the project's own taken
  // apart into the ones they put together: [{ name, ctx, args }].
  marks(list, depth = 0, within = null) {
    const out = [];
    for (const d of list) {
      const left = within ?? { n: MANY };
      if (left.n-- <= 0) { if (!left.said) this.gaps.push({ file: d.ctx.file, line: d.ctx.tokens[d.at].line, why: 'the decorators there were too many to read' }); left.said = true; break; }
      const def = d.chain.length ? this.follow.target(d.ctx, d) : null;
      if (def?.ext) { if (FROM_NEST.test(def.ext)) out.push({ name: def.name === '*' ? d.chain.at(-1) : def.name, ctx: d.ctx, args: d.args, at: d.at }); continue; }
      if (!def?.range || def.cls || depth > DEEP) continue;
      // const Roles = Reflector.createDecorator(): the decorator is its own key.
      const { tokens } = def.ctx;
      if (isName(tokens[def.range[0]], 'Reflector') && isName(tokens[def.range[0] + 2], 'createDecorator')) { out.push({ name: 'SetMetadata', key: idOf(def), ctx: d.ctx, args: d.args, at: d.at }); continue; }
      const inner = [];
      // What this call gives the names the project's decorator takes.
      const home = { ...def.ctx, bind: new Map() };
      if (isPunct(tokens[def.range[0]], '(')) parts(tokens, def.range[0], closing(tokens, def.range[0])).forEach(([a], k) => {
        const rest = isPunct(tokens[a], '...');
        home.bind.set(tokens[rest ? a + 1 : a].value, { ctx: d.ctx, ranges: rest ? d.args.slice(k) : d.args.slice(k, k + 1) });
      });
      for (const c of callsIn(tokens, ...def.range)) {
        // SetMetadata(...) here, and not a call on what another gives back.
        if (c.chain[0] === null) continue;
        const to = this.follow.target(def.ctx, c);
        if (to?.ext ? FROM_NEST.test(to.ext) : to?.range && !to.cls && idOf(to) !== idOf(def)) inner.push({ ctx: home, chain: c.chain, args: parts(tokens, ...c.args), at: c.at });
      }
      out.push(...this.marks(inner, depth + 1, left));
    }
    return out;
  }

  keyOf(ctx, range) {
    const said = this.texts(ctx, range);
    if (said) return `text:${said[0]}`;
    const def = this.follow.target(ctx, { chain: this.nameAt(ctx, range[0]) });
    return def?.range ? idOf(def) : null;
  }

  // The keys that SetMetadata leaves on a route.
  keys(marks) {
    return new Set(marks.filter((m) => m.name === 'SetMetadata').map((m) => {
      if (m.key) return m.key;
      const last = m.args[1];
      if (last && last[0] === last[1] && isName(m.ctx.tokens[last[0]], 'false')) return null;
      return m.args[0] ? this.keyOf(m.ctx, m.args[0]) : null;
    }).filter(Boolean));
  }

  // What a guard asks for: { is: 'caller', 'key' for a key that is shared, 'other'
  // where it turns no stranger away for being one, or 'unknown', at: the
  // same for the marks a route carries, name }.
  guard(ctx, range, depth = 0) {
    const { tokens } = ctx;
    const given = ctx.bind?.get(tokens[range[0]].value);
    if (given?.ranges[0] && range[0] === range[1]) return this.guard(given.ctx, given.ranges[0], depth + 1);
    let [a] = range;
    if (isName(tokens[a], 'new')) a++;
    const chain = this.nameAt(ctx, a);
    const name = chain.join('.') || 'a guard written in place';
    const def = chain.length ? this.follow.target(ctx, { chain }) : null;
    const plain = { name };
    if (def?.ext === '@nestjs/passport') return { ...plain, is: range[1] > a && tokens.slice(a, range[1] + 1).some((t) => t.type === 'str' && ['anonymous', 'local'].includes(t.value)) ? 'other' : 'caller' };
    if (def?.ext === '@nestjs/throttler') return { ...plain, is: 'other', limit: 'sure' };
    if (!def?.range || depth > DEEP) return { ...plain, is: 'unknown' };
    const id = idOf(def);
    if (this.guards.has(id)) return { ...this.guards.get(id), name };
    this.guards.set(id, { ...plain, is: 'unknown' });
    const got = { ...plain, ...this.readGuard(def, depth) };
    this.guards.set(id, got);
    return got;
  }

  // ...guards, where the decorator was given a list of them.
  each(ctx, range) {
    const given = isPunct(ctx.tokens[range[0]], '...') ? ctx.bind?.get(ctx.tokens[range[0] + 1].value) : null;
    return given ? given.ranges.map((r) => ({ ctx: given.ctx, range: r })) : [{ ctx, range }];
  }

  readGuard(def, depth) {
    const cls = this.classAt(def);
    if (!cls) {
      // const JwtGuard = AuthGuard('jwt'), or a function that makes a guard.
      const inside = classesOf(this.follow, def.ctx).find((c) => c.range[0] > def.range[0] && c.range[1] <= def.range[1]);
      if (inside) return this.readGuard({ ctx: def.ctx, range: inside.range, cls: true }, depth + 1);
      return this.nameAt(def.ctx, def.range[0]).length ? this.guard(def.ctx, def.range, depth + 1) : { is: 'unknown' };
    }
    const { ctx } = cls;
    const base = cls.base ? this.guard(ctx, [cls.base, cls.range[0] - 1], depth + 1) : null;
    const said = this.follow.reach(ctx, cls.range, def).bodies.some((b) => b.ctx.tokens.slice(b.range[0], b.range[1] + 1).some((t) => ['name', 'str', 'num'].includes(t.type) && /TOO_MANY|TooMany|429|rate_?limit|throttl/i.test(t.value)));
    // What a stranger meets there, for the marks a route carries.
    const met = new Map();
    let seen = new Set();
    let asked = false;
    const at = (keys, method = null) => {
      const on = [...seen].filter((k) => keys.has(k)).sort();
      const as = asked && method !== 'ALL' ? method : null;
      const id = [as, ...on].join('\0');
      if (!met.has(id)) {
        const got = this.stranger.guard(cls, new Set(on), as);
        met.set(id, got);
        // A mark that is only looked for once another one was found.
        const more = [...got.seen].some((k) => !seen.has(k)) || got.method.asked && !asked;
        asked ||= got.method.asked;
        seen = new Set([...seen, ...got.seen]);
        if (more) return at(keys, method);
      }
      const { is, by } = met.get(id);
      return { is: is === 'in' || is === 'unsure' && said && !by.size ? 'other' : is === 'unsure' ? 'unknown' : by.has('person') ? 'caller' : by.has('key') ? 'key' : 'unknown', stands: is !== 'in' || !seen.size };
    };
    return { is: at(new Set()).is, at, limit: base?.limit && (cls.methods.length ? 'maybe' : base.limit) || (said ? 'maybe' : undefined) };
  }

  // The part an object literal gives a name, as a range, or null.
  part(ctx, [a], name) {
    const { tokens } = ctx;
    if (!isPunct(tokens[a], '{')) return null;
    for (const [x, y] of parts(tokens, a, closing(tokens, a))) {
      if ((isName(tokens[x], name) || tokens[x].type === 'str' && tokens[x].value === name)) return isPunct(tokens[x + 1], ':') ? [x + 2, y] : [x, y];
    }
    return null;
  }

  // VERSION_NEUTRAL is a route with no version in its address.
  versions(ctx, range) {
    const { tokens } = ctx;
    if (isPunct(tokens[range[0]], '[')) {
      const all = parts(tokens, range[0], closing(tokens, range[0])).map((p) => this.versions(ctx, p));
      return all.every(Boolean) ? all.flat() : null;
    }
    if (isName(tokens[range[0]], 'VERSION_NEUTRAL') && range[0] === range[1]) return [''];
    return this.texts(ctx, range);
  }

  // Every class named in tokens a..b, constants followed.
  named(ctx, [a, b], seen, depth = 0) {
    const out = [];
    if (depth > DEEP) return out;
    const all = [];
    const flat = (list, from, to) => { for (let k = from; k <= to; k++) if (list[k].type === 'name' && !dot(list[k - 1]) && !(isPunct(list[k + 1], ':') && !isPunct(list[k - 1], '?'))) all.push(list[k].value); };
    flat(ctx.tokens, a, b);
    for (const name of new Set(all)) {
      const def = this.follow.define(ctx, name);
      if (!def?.range || seen.has(idOf(def))) continue;
      seen.add(idOf(def));
      const cls = this.classAt(def);
      if (cls) out.push(cls); else if (!(def.ctx === ctx && def.range[0] <= a && b <= def.range[1])) out.push(...this.named(def.ctx, def.range, seen, depth + 1));
    }
    return out;
  }

  isMarked(cls, name) { return this.marks(cls.marks).find((m) => m.name === name) ?? null; }

  // What the app made from a module serves: its controllers, the guards and
  // middleware that stand before all of it, and the paths modules are put on.
  tree(start) {
    const out = { controllers: new Map(), guards: [], middleware: [], paths: new Map(), modules: new Set() };
    const queue = [start];
    while (queue.length) {
      const cls = queue.shift();
      const id = `${cls.ctx.file}:${cls.range[0]}`;
      if (out.modules.has(id)) continue;
      out.modules.add(id);
      const { ctx } = cls;
      const ranges = [];
      const module = this.isMarked(cls, 'Module');
      if (module?.args[0]) ranges.push(module.args[0]);
      for (const m of cls.methods) if (m.fixed) { if (this.calledOn(cls, m)) ranges.push(m.body); } else if (m.name === 'configure') out.middleware.push({ ctx, range: m.body });
      for (const range of ranges) {
        for (const c of this.named(ctx, range, new Set())) {
          if (this.isMarked(c, 'Module')) queue.push(c);
          else if (this.isMarked(c, 'Controller')) out.controllers.set(`${c.ctx.file}:${c.range[0]}`, { cls: c, module: id });
        }
        for (let k = range[0]; k <= range[1]; k++) {
          if (isName(ctx.tokens[k], 'APP_GUARD') && isName(ctx.tokens[k - 2], 'provide')) {
            let q = k;
            for (let d = 0; q > range[0]; q--) { if (isPunct(ctx.tokens[q], '}')) d++; else if (isPunct(ctx.tokens[q], '{') && d-- === 0) break; }
            const use = this.part(ctx, [q], 'useClass') ?? this.part(ctx, [q], 'useExisting') ?? this.part(ctx, [q], 'useValue');
            out.guards.push(use ? this.guard(ctx, use) : { name: `the guard given at ${whereOf(ctx, k)}`, is: 'unknown' });
          }
          if (isName(ctx.tokens[k], 'RouterModule') && isName(ctx.tokens[k + 2], ['register', 'forRoutes']) && isPunct(ctx.tokens[k + 3], '(')) this.placed(ctx, k + 4, '', out.paths);
        }
      }
    }
    return out;
  }

  // A static method that nothing calls lists nothing: static forTest() {...}.
  calledOn({ name }, m) {
    const asked = (this.asked ??= new Map());
    const key = `${name}.${m.name}`;
    if (!asked.has(key)) asked.set(key, !name || jsFiles(this.root).some((file) => {
      const { tokens } = (!isAside(file) && this.follow.at(file)) || { tokens: [] };
      return tokens.some((t, i) => isName(t, m.name) && dot(tokens[i - 1]) && isName(tokens[i - 2], [name, 'this', 'super']));
    }));
    return asked.get(key);
  }

  // RouterModule.register([{ path, module, children }]).
  placed(ctx, i, above, out) {
    const { tokens } = ctx;
    if (!isPunct(tokens[i], '[')) return;
    for (const p of parts(tokens, i, closing(tokens, i))) {
      const path = this.part(ctx, p, 'path');
      const said = path ? this.texts(ctx, path)?.[0] ?? null : '';
      const here = said === null || above === null ? null : joined(above, said);
      const module = this.part(ctx, p, 'module') ?? (p[0] === p[1] ? p : null);
      const cls = module ? this.classAt(this.follow.target(ctx, { chain: this.nameAt(ctx, module[0]) })) : null;
      if (cls) out.set(`${cls.ctx.file}:${cls.range[0]}`, here);
      const children = this.part(ctx, p, 'children');
      if (children) this.placed(ctx, children[0], here, out);
    }
  }

  // The apps of the project: { file, module, setup: the code that sets one up }.
  apps() {
    const out = [];
    for (const file of jsFiles(this.root)) {
      if (isAside(file)) continue;
      let text;
      try { text = decode(readFileSync(join(this.root, file))); } catch { continue; }
      if (!/NestFactory\s*\.\s*create\b/.test(text)) continue;
      const ctx = this.follow.at(file);
      if (!ctx) continue;
      const { tokens } = ctx;
      for (const c of callsIn(tokens, 0, tokens.length - 1)) {
        if (c.name !== 'create' || c.chain.at(-2) !== 'NestFactory') continue;
        const [first] = parts(tokens, ...c.args);
        if (!first) continue;
        const setup = this.setsUp(ctx, c, tokens);
        if (this.onlyRead(c, tokens)) continue;
        const listens = /\.\s*listen\s*\(/.test(text);
        const direct = this.moduleAt(ctx, first);
        if (direct) { out.push({ file, module: direct, setup, listens }); continue; }
        // createApp(module, configure): the module is what each caller gives.
        const from = this.callers(ctx, c.at, first);
        for (const f of from) out.push({ file: f.ctx.file, module: f.module, setup: [...setup, { ctx: f.ctx, range: [0, f.ctx.tokens.length - 1] }], listens: listens || /\.\s*listen\s*\(/.test(f.ctx.text) });
        if (!from.length) this.gaps.push({ file, line: tokens[c.at].line, why: 'the module this app is made from was not found' });
      }
    }
    return out;
  }

  // An app made for its settings and closed again before another one is made
  // serves nobody.
  onlyRead(c, tokens) {
    const name = nameOf(tokens, c);
    const calls = callsIn(tokens, 0, tokens.length - 1);
    if (!name || calls.filter((x) => x.name === 'create' && x.chain.at(-2) === 'NestFactory').length < 2 || calls.filter((x) => nameOf(tokens, x) === name).length > 1) return false;
    const on = calls.filter((x) => x.chain[0] === name).map((x) => x.name);
    const given = calls.some((x) => parts(tokens, ...x.args).some(([p, q]) => p === q && isName(tokens[p], name)));
    return on.includes('close') && !given && on.every((x) => ['get', 'resolve', 'select', 'close'].includes(x));
  }

  // The code that sets up the app made at a call: the whole file, or where it
  // makes several, the calls on this one or that are given it.
  setsUp(ctx, c, tokens) {
    const calls = callsIn(tokens, 0, tokens.length - 1);
    const made = calls.filter((x) => x.name === 'create' && x.chain.at(-2) === 'NestFactory');
    const name = nameOf(tokens, c);
    if (made.length < 2 || !name) return [{ ctx, range: [0, tokens.length - 1] }];
    // Two functions may each make one and call it app.
    this.follow.define(ctx, '');
    const [around] = [...ctx.names.values()].filter((d) => d.range[0] < c.at && c.at < d.range[1]).sort((x, y) => y.range[0] - x.range[0]);
    const [a, b] = made.filter((x) => nameOf(tokens, x) === name).length > 1 && around ? around.range : [0, tokens.length - 1];
    return calls.filter((x) => a <= x.at && x.at <= b && (x.chain[0] === name || parts(tokens, ...x.args).some(([p, q]) => p === q && isName(tokens[p], name)))).map((x) => ({ ctx, range: [x.start, x.args[1]] }));
  }

  moduleAt(ctx, range) {
    const cls = this.named(ctx, range, new Set()).find((c) => this.isMarked(c, 'Module'));
    return cls ?? null;
  }

  callers(ctx, at, [a]) {
    ctx.names ?? this.follow.define(ctx, '');
    const { tokens } = ctx;
    const name = tokens[a].value;
    const around = [...ctx.names].filter(([, d]) => d.range[0] < at && at < d.range[1]).sort((x, y) => y[1].range[0] - x[1].range[0]);
    const out = [];
    for (const [fn, def] of around) {
      const index = isPunct(tokens[def.range[0]], '(') ? parts(tokens, def.range[0], closing(tokens, def.range[0])).findIndex(([x]) => isName(tokens[x], name)) : -1;
      if (index < 0) continue;
      for (const file of jsFiles(this.root)) {
        if (isAside(file)) continue;
        const other = this.follow.at(file);
        if (!other?.text.includes(fn)) continue;
        for (const c of callsIn(other.tokens, 0, other.tokens.length - 1)) {
          if (c.name !== fn) continue;
          const to = this.follow.target(other, c);
          const arg = parts(other.tokens, ...c.args)[index];
          const module = to?.range && idOf(to) === idOf({ ctx, range: def.range }) && arg ? this.moduleAt(other, arg) : null;
          if (module) out.push({ ctx: other, module });
        }
      }
      break;
    }
    return out;
  }

  // Prefix, versions and guards that the code around NestFactory.create sets.
  settings(app) {
    const out = { prefix: [''], exclude: [], uri: null, versions: false, guards: [], why: null };
    const seen = new Set();
    for (const s of app.setup.flatMap((x) => [x, ...this.listed(x)])) for (const { ctx, range } of this.follow.reach(s.ctx, s.range).bodies) {
      const { tokens } = ctx;
      for (const c of callsIn(tokens, ...range)) {
        const id = whereOf(ctx, c.at) + tokens[c.at].column;
        if (!['setGlobalPrefix', 'enableVersioning', 'useGlobalGuards', 'use'].includes(c.name) || seen.has(id)) continue;
        seen.add(id);
        const args = parts(tokens, ...c.args);
        // One set only in some cases is not said to stand there.
        const set = (g) => out.guards.push(underIf(tokens, c.at) && g.is !== 'other' ? { name: `${g.name}, set under a condition`, is: 'unknown' } : g);
        if (c.name === 'useGlobalGuards') args.map((a) => this.guard(ctx, a)).forEach(set);
        else if (c.name === 'use') { for (const a of args) { const met = this.layer(ctx, a); if (met) set({ name: this.nameAt(ctx, a[0]).join('.'), is: met.is === 'out' ? 'caller' : 'unknown' }); else if (tokens[a[0]].type === 'str') break; } }
        else if (c.name === 'setGlobalPrefix') {
          out.prefix = args[0] ? this.texts(ctx, args[0]) : [''];
          if (!out.prefix) out.why = `the prefix set at ${whereOf(ctx, c.at)} was not read`;
          const list = args[1] ? this.part(ctx, args[1], 'exclude') : null;
          if (list && isPunct(tokens[list[0]], '[')) for (const p of parts(tokens, list[0], closing(tokens, list[0]))) {
            const own = this.part(ctx, p, 'path');
            const method = this.part(ctx, p, 'method');
            const said = this.texts(ctx, own ?? p);
            if (!said) this.gaps.push({ file: ctx.file, line: tokens[p[0]].line, why: 'a path that the prefix is left off was not read, so one route may be listed with a prefix it does not have' });
            for (const t of said ?? []) out.exclude.push({ path: t, method: method ? tokens[method[1]].value : null });
          }
        } else {
          out.versions = true;
          const type = args[0] ? this.part(ctx, args[0], 'type') : null;
          if (type && !isName(tokens[type[1]], 'URI')) continue;
          const lead = args[0] ? this.part(ctx, args[0], 'prefix') : null;
          const first = args[0] ? this.part(ctx, args[0], 'defaultVersion') : null;
          out.uri = { lead: lead ? (isName(tokens[lead[0]], 'false') ? '' : this.texts(ctx, lead)?.[0] ?? 'v') : 'v', first: first ? this.versions(ctx, first) : null, said: !!first };
        }
      }
    }
    return out;
  }

  // for (const set of SETTINGS) await set(app): each function of the list.
  listed({ ctx, range }) {
    const { tokens } = ctx;
    const out = [];
    for (let i = range[0]; i <= range[1]; i++) {
      if (!isName(tokens[i], 'for') || !isPunct(tokens[i + 1], '(') || !isName(tokens[i + 4], 'of') || tokens[i + 3]?.type !== 'name') continue;
      const shut = closing(tokens, i + 1);
      if (shut < 0 || !callsIn(tokens, shut + 1, Math.min(range[1], shut + 12)).some((c) => c.chain.length === 1 && c.name === tokens[i + 3].value)) continue;
      const list = this.follow.target(ctx, { chain: this.nameAt(ctx, i + 5) });
      if (!list?.range || list.cls) continue;
      const own = list.ctx.tokens;
      let [a] = list.range;
      while (a < list.range[1] && !isPunct(own[a], '[')) a++;
      if (!isPunct(own[a], '[')) continue;
      for (const [x, y] of parts(own, a, closing(own, a))) {
        const def = x === y ? this.follow.target(list.ctx, { chain: [own[x].value] }) : { ctx: list.ctx, range: [x, y] };
        if (def?.range && !def.cls) out.push({ ctx: def.ctx, range: def.range });
      }
    }
    return out;
  }

  // Whether versions are turned on in the project where the app was not seen to be given them.
  get turnsOn() {
    this.versioned ??= jsFiles(this.root).some((file) => !isAside(file) && !/\.(?:spec|test|e2e-spec)\./.test(file) && /\.\s*enableVersioning\s*\(/.test(this.follow.at(file)?.text ?? ''));
    return this.versioned;
  }

  // What a middleware does with a stranger where it is about who is calling,
  // or null.
  layer(ctx, [a]) {
    const def = this.follow.target(ctx, { chain: this.nameAt(ctx, isName(ctx.tokens[a], 'new') ? a + 1 : a) });
    const use = def?.cls ? this.follow.member(def, 'use') : def?.range ? def : null;
    const met = use && this.stranger.middleware(use);
    return met && met.is !== 'in' && met.by.has('person') ? met : null;
  }

  // The decorators of a class and of those it extends, which Nest reads through
  // to: a guard on the base class stands before the routes of both.
  heads(cls, depth = 0) {
    const base = cls.base && depth < DEEP ? this.classAt(this.follow.target(cls.ctx, { chain: this.nameAt(cls.ctx, cls.base) })) : null;
    return [...cls.marks, ...(base ? this.heads(base, depth + 1).filter((d) => !['Controller', 'Module', 'Injectable'].includes(d.chain.at(-1))) : [])];
  }

  // The routes a controller's class writes, its base classes' with them.
  methods(cls, depth = 0) {
    const out = cls.methods.map((m) => ({ cls, m }));
    if (cls.base && depth < DEEP) {
      const base = this.classAt(this.follow.target(cls.ctx, { chain: this.nameAt(cls.ctx, cls.base) }));
      if (base) out.push(...this.methods(base, depth + 1).filter((b) => !cls.methods.some((m) => m.name === b.m.name)));
    }
    return out;
  }

  // Which routes a module's middleware stands before, where it asks who is
  // calling: consumer.apply(M).exclude(...).forRoutes(...).
  middleware(list) {
    const out = [];
    for (const { ctx, range } of list) {
      const { tokens } = ctx;
      for (const c of callsIn(tokens, ...range)) {
        if (c.name !== 'apply') continue;
        const met = parts(tokens, ...c.args).map((p) => this.layer(ctx, p)).filter(Boolean);
        if (!met.length) continue;
        const rule = { not: [], on: [], classes: [], unread: met.some((x) => x.is === 'out') && !underIf(tokens, c.at) ? null : `the middleware at ${whereOf(ctx, c.at)}` };
        for (let end = c.args[1]; dot(tokens[end + 1]) && isPunct(tokens[end + 3], '(');) {
          const verb = tokens[end + 2].value;
          const open = end + 3;
          end = closing(tokens, open);
          if (end < 0) break;
          for (const p of parts(tokens, open, end)) {
            const own = this.part(ctx, p, 'path');
            const method = this.part(ctx, p, 'method');
            const cls = own ? null : this.classAt(this.follow.target(ctx, { chain: this.nameAt(ctx, p[0]) }));
            if (cls && verb === 'forRoutes') { rule.classes.push(`${cls.ctx.file}:${cls.range[0]}`); continue; }
            const said = this.texts(ctx, own ?? p);
            // What it leaves out was not read, so no route is said to be behind it.
            if (!said && verb === 'exclude') rule.unread = `the middleware at ${whereOf(ctx, c.at)}`;
            for (const t of said ?? []) (verb === 'exclude' ? rule.not : rule.on).push({ path: t, method: method ? tokens[method[1]].value : null });
          }
        }
        out.push(rule);
      }
    }
    return out;
  }

  // { routes: [{ method, path, file, line, signedIn, own, unsure, cls, m }],
  // lost: the same with why, gaps: the apps not read }
  get all() {
    if (this.found) return this.found;
    const routes = new Map();
    const lost = new Map();
    const heard = new Set();
    for (const app of this.apps()) {
      const tree = this.tree(app.module);
      const set = this.settings(app);
      const before = this.middleware(tree.middleware);
      for (const [id, { cls, module }] of tree.controllers) {
        const heads = this.heads(cls);
        const marks = this.marks(heads);
        const own = marks.find((m) => m.name === 'Controller');
        const opts = own.args[0] && isPunct(own.ctx.tokens[own.args[0][0]], '{') ? own.args[0] : null;
        const at = opts ? this.part(own.ctx, opts, 'path') : own.args[0];
        const bases = at ? this.texts(own.ctx, at) : [''];
        const mark = marks.find((m) => m.name === 'Version');
        const ver = opts ? this.part(own.ctx, opts, 'version') : null;
        const clsVersion = ver ? this.versions(own.ctx, ver) : mark?.args[0] ? this.versions(mark.ctx, mark.args[0]) : undefined;
        const under = tree.paths.has(module) ? tree.paths.get(module) : '';
        for (const { cls: from, m } of this.methods(cls)) {
          const on = this.marks(m.marks);
          const versionMark = on.find((x) => x.name === 'Version');
          const version = versionMark?.args[0] ? this.versions(versionMark.ctx, versionMark.args[0]) : clsVersion;
          for (const verb of on.filter((x) => VERBS[x.name])) {
            const paths = verb.args[0] ? this.texts(verb.ctx, verb.args[0]) : [''];
            const { file } = from.ctx;
            const line = from.ctx.tokens[m.marks[0]?.at ?? m.at].line;
            const row = { method: VERBS[verb.name], file, line, cls: from, m };
            const why = !bases ? `the path of its controller at ${whereOf(cls.ctx, cls.at)} was not read` : !paths ? 'its path was not read' : set.why ?? (set.uri && (version === null || version === undefined && set.uri.first === null && set.uri.said) ? 'its version was not read' : version && !set.versions && this.turnsOn ? 'it has a version, and where the app turns versions on was not found' : under === null ? 'the path its module is put on was not read' : null);
            if (why) { const path = joined('', joined(bases?.[0] ?? '', paths?.[0] ?? '')); lost.set(`${file}:${line}:${row.method}`, { ...row, path, signedIn: false, own: 0, why }); continue; }
            const versions = set.uri ? (version ?? set.uri.first ?? ['']).map((v) => (v === '' ? '' : `${set.uri.lead}${v}`)) : [''];
            const guards = [...set.guards, ...tree.guards, ...[...marks, ...on].filter((x) => x.name === 'UseGuards').flatMap((x) => x.args.flatMap((a) => this.each(x.ctx, a)).map((g) => this.guard(g.ctx, g.range)))];
            const keys = this.keys([...marks, ...on]);
            const stands = guards.map((g) => (g.at ? { ...g, ...g.at(keys, row.method) } : g)).filter((g) => g.stands !== false);
            for (const b of bases) for (const p of paths) for (const v of versions) {
              const plain = joined('', joined(under, joined(b, p)));
              const out = set.exclude.some((x) => (!x.method || x.method === 'ALL' || x.method === row.method) && matches(x.path, plain));
              for (const lead of set.prefix) {
                const path = joined('', joined(out ? '' : lead, joined(v, plain)));
                const behind = before.filter((r) => !r.not.some((x) => (!x.method || x.method === 'ALL' || x.method === row.method) && [plain, path].some((q) => matches(x.path, q))) && (r.classes.includes(id) || r.on.some((x) => (!x.method || x.method === 'ALL' || x.method === row.method) && [plain, path].some((q) => matches(x.path, q)))));
                const signedIn = behind.some((r) => !r.unread) || stands.some((g) => g.is === 'caller');
                const limit = !on.concat(marks).some((x) => x.name === 'SkipThrottle') && stands.some((g) => g.limit === 'sure') ? 'sure' : stands.some((g) => g.limit) ? 'maybe' : null;
                const asksAdmin = [...m.marks, ...heads].some((d) => d.args.some(([x, y]) => d.ctx.tokens.slice(x, y + 1).some((t) => ['name', 'str'].includes(t.type) && /admin|staff/i.test(t.value))) && !d.chain.some((w) => /^(?:Controller|Api|Get|Post|Put|Patch|Delete)/.test(w)));
                const ofNest = /^(?:Controller|Api|Get|Post|Put|Patch|Delete|All|Head|Options|Http|Header|Version|Render|Redirect|Sse|Use(?:Pipes|Interceptors|Filters))/;
                const words = [...m.marks, ...heads].filter((d) => !ofNest.test(d.chain.at(-1))).flatMap((d) => (d.chain.at(-1) === 'UseGuards' ? d.args.flatMap(([x, y]) => d.ctx.tokens.slice(x, y + 1).filter((t) => t.type === 'name').map((t) => t.value)) : [d.chain.at(-1)]))
                  .filter((w) => !stands.some((g) => g.is === 'caller' && g.name === w));
                const unsure = signedIn ? [] : [...stands.filter((g) => g.is === 'unknown').map((g) => g.name), ...behind.map((r) => r.unread)];
                const got = { ...row, path, signedIn, own: stands.length, stands: stands.map(({ name, is, limit: most }) => ({ name, is, ...(most ? { limit: most } : {}) })), ...(unsure.length ? { unsure } : {}), ...(limit ? { limit } : {}), ...(asksAdmin ? { admin: true } : {}), ...(limit === 'sure' ? { throttle: [[on, m.marks], [marks, heads]].map(([l, own]) => { const of = l.filter((d) => d.name === 'Throttle'); return of.length > own.filter((d) => d.chain.at(-1) === 'Throttle').length ? [UNTOLD] : of; }).find((l) => l.length) ?? null } : {}), ...(words.length ? { marks: words } : {}), ...(signedIn ? {} : stands.some((g) => g.is === 'key') ? { behind: 'key' } : unsure.length ? { behind: 'unread' } : {}) };
                // Two apps may serve it at one address: the door that is less shut
                // counts, of those that listen where any does.
                const key = `${file}:${line}:${row.method} ${path}`;
                const was = routes.get(key);
                const open = (r) => (r.signedIn ? 3 : r.behind === 'key' ? 2 : r.behind ? 1 : 0);
                if (!was || app.listens && !heard.has(key) || app.listens === heard.has(key) && open(got) < open(was)) routes.set(key, got);
                if (app.listens) heard.add(key);
              }
            }
          }
        }
      }
    }
    return (this.found = { routes: [...routes.values()], lost: [...lost.values()], gaps: this.gaps });
  }
}

// Whether a path as Nest writes one in a rule ('health', '/a/(.*)', '*',
// '{*any}', 'users/:id') takes in an address.
// Position by position and not as a regular expression: the rule is whatever
// the scanned project wrote, and many wildcards in one would never end.
export function matches(rule, path) {
  const steps = joined('', rule).split(/(\{?\/?\*\w*\}?|\(\.\*\)|:\w+)/).flatMap((p, i) => (i % 2 ? [p.startsWith(':') ? 'part' : 'rest'] : [...p].map((c) => ({ c }))));
  let at = new Set([0]);
  for (const step of steps) {
    const next = new Set();
    if (step === 'rest') { for (let k = Math.min(...at); k <= path.length; k++) next.add(k); } else if (step === 'part') {
      for (const a of at) for (let k = a; k < path.length && path[k] !== '/' && !next.has(k + 1); k++) next.add(k + 1);
    } else for (const a of at) if (path[a] === step.c) next.add(a + 1);
    if (!next.size) return false;
    at = next;
  }
  return at.has(path.length);
}

const kept = new WeakMap();
export function nestOf(root) {
  const scan = currentScan();
  if (!scan) return new Nest(root).all;
  if (!kept.has(scan)) kept.set(scan, new Nest(root));
  return kept.get(scan).root === root ? kept.get(scan).all : new Nest(root).all;
}
