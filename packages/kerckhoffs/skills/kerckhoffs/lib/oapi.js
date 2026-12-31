// express-openapi, read as routes: initialize({ app, apiDoc, paths }) puts
// every module of a folder, or of a list of { path, module }, on the app. The
// address is the app's own mount, the document's base path (basePath, or the
// path of each server) and the module's path, {id} being :id; the methods are
// the operations a module exports, or the ones the function it exports gives
// back. The rules are those of openapi-framework 12 and fs-routes 12.
//
// What asks for a sign-in: a layer in an operation's own list, and the
// document's security where securityHandlers refuses.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { isAside } from './aside.js';
import { within } from './env.js';
import { callsIn, expressionEnd, follower } from './follow.js';
import { decode } from './isolate.js';
import { closing, isName, isPunct, parts } from './js.js';
import { asksWho } from './guards.js';
import { joined, mountsOf, texts } from './mounts.js';
import { authMiddleware, jsFiles } from './routes.js';
import { currentScan } from './scope.js';
import { Stranger } from './stranger.js';

const METHODS = { DELETE: 'DELETE', GET: 'GET', HEAD: 'HEAD', OPTIONS: 'OPTIONS', PATCH: 'PATCH', POST: 'POST', PUT: 'PUT', del: 'DELETE', delete: 'DELETE', get: 'GET', head: 'HEAD', options: 'OPTIONS', patch: 'PATCH', post: 'POST', put: 'PUT' };
const DEEP = 8;
const MANY = 5000;
const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');
const chainAt = (tokens, i, to = tokens.length) => {
  const chain = [];
  let k = i;
  for (; tokens[k]?.type === 'name'; k += 2) { chain.push(tokens[k].value); if (!dot(tokens[k + 1]) || k + 2 > to) break; }
  return { chain, end: k };
};
// What pathsIgnore: /ignored/ leaves off, or null for a pattern that is more
// than plain text: the project's own patterns are not run.
const said = ({ ctx, range: [a, b] }) => {
  const m = a === b && ctx.tokens[a].type === 'regex' ? /^\/(\^?)((?:[\w-]|\\[/.])+)(\$?)\/$/.exec(ctx.tokens[a].value) : null;
  if (!m) return null;
  const text = m[2].replaceAll('\\', '');
  return (path) => (m[1] ? m[3] ? path === text : path.startsWith(text) : m[3] ? path.endsWith(text) : path.includes(text));
};
const asExpress = (path) => path.replace(/\{([^{}]+)\}/g, ':$1');

class Openapi {
  constructor(root) {
    this.root = root;
    this.follow = follower(root);
    this.stranger = new Stranger(this.follow, { keyOf: () => null, baseOf: () => null });
    this.gaps = [];
  }

  at(ctx, i) { return `${ctx.file}:${ctx.tokens[i].line}`; }

  // The code a value is made of, past the names that hold it.
  value(ctx, [a, b], depth = 0) {
    const { tokens } = ctx;
    while (isPunct(tokens[a], '=') || isPunct(tokens[a], ':')) a++;
    if (isPunct(tokens[a], '(') && closing(tokens, a) === b) return this.value(ctx, [a + 1, b - 1], depth);
    const { chain, end } = chainAt(tokens, a, b);
    if (!chain.length || depth > DEEP || end < b && !isName(tokens[end + 1], ['as', 'satisfies'])) return { ctx, range: [a, b] };
    const own = this.follow.at(ctx.file) ?? ctx;
    let def = this.follow.target(own, { chain });
    // namespace Server { export const API_DIR = ... }, beside a class of that name.
    if (!def?.range && chain.length === 2) for (let i = 0; i + 2 < own.tokens.length; i++) if (isName(own.tokens[i], 'namespace') && isName(own.tokens[i + 1], chain[0]) && own.names?.has(chain[1])) def = this.follow.define(own, chain[1]);
    return def?.range && !def.cls && !(def.ctx.file === ctx.file && def.range[0] === a) ? this.value(def.ctx, def.range, depth + 1) : { ctx, range: [a, b] };
  }

  // The part an object literal gives a name, spread objects looked into:
  // { ctx, range }, null where it has none, or undefined where that was not read.
  part(at, name, depth = 0) {
    const { ctx, range: [a] } = at;
    const { tokens } = ctx;
    if (!isPunct(tokens[a], '{')) return undefined;
    let found = null;
    for (const [x, y] of parts(tokens, a, closing(tokens, a))) {
      if (isPunct(tokens[x], '...')) {
        const inner = depth < DEEP ? this.part(this.value(ctx, [x + 1, y]), name, depth + 1) : undefined;
        if (inner !== null) found = inner;
        continue;
      }
      const k = isName(tokens[x], 'async') && x < y ? x + 1 : x;
      if (!(isName(tokens[k], name) || tokens[k].type === 'str' && tokens[k].value === name)) continue;
      found = { ctx, range: isPunct(tokens[k + 1], ':') ? [k + 2, y] : k === y ? [k, y] : [k + 1, y] };
    }
    return found;
  }

  // The elements of a list, constants and lists spread into it followed, or null.
  items(ctx, range, depth = 0) {
    const at = this.value(ctx, range);
    const { tokens } = at.ctx;
    const [a, b] = at.range;
    if (depth > DEEP || !isPunct(tokens[a], '[')) return null;
    const close = closing(tokens, a);
    if (close !== b && !isName(tokens[close + 1], ['as', 'satisfies'])) return null;
    const out = [];
    for (const [x, y] of parts(tokens, a, close)) {
      if (!isPunct(tokens[x], '...')) { out.push({ ctx: at.ctx, range: [x, y] }); continue; }
      const inner = this.items(at.ctx, [x + 1, y], depth + 1);
      if (!inner) return null;
      out.push(...inner);
      if (out.length > MANY) return null;
    }
    return out;
  }

  // { path, module } for each entry of the paths option, folders opened.
  modules(ctx, range, opts) {
    const at = this.value(ctx, range);
    const { tokens } = at.ctx;
    const [a, b] = at.range;
    // routes.map((r) => ({ path: `/${r}`, module: require(`./v1/${r}`) }))
    const made = callsIn(tokens, a, b).filter((c) => ['map', 'flatMap'].includes(c.name));
    if (made.length) {
      const [first, ...rest] = made;
      let open = first.at - 1;
      const list = this.items(at.ctx, [a, open - 1]);
      const [fn] = parts(tokens, ...first.args);
      if (!list || !fn || !isPunct(tokens[fn[0]], '(') && !isPunct(tokens[fn[0] + 1], '=>')) return null;
      const name = isPunct(tokens[fn[0]], '(') ? tokens[fn[0] + 1]?.value : tokens[fn[0]].value;
      let body = isPunct(tokens[fn[0]], '(') ? closing(tokens, fn[0]) + 1 : fn[0] + 1;
      while (body < fn[1] && !isPunct(tokens[body], '=>')) body++;
      for (body++; isPunct(tokens[body], '('); body++);
      if (isPunct(tokens[body], '{') && isName(tokens[body + 1], 'return')) for (body += 2; isPunct(tokens[body], '('); body++);
      if (!isPunct(tokens[body], '{')) return null;
      for (const c of rest) this.gaps.push({ file: at.ctx.file, line: tokens[c.at].line, why: 'what this makes of the list of paths was not read, so a route may answer at another address as well' });
      return list.flatMap((item) => this.entry({ ctx: { ...at.ctx, bind: new Map([[name, { ctx: item.ctx, ranges: [item.range] }]]) }, range: [body, closing(tokens, body)] }) ?? [null]);
    }
    const list = this.items(at.ctx, at.range) ?? [at];
    return list.flatMap((item) => {
      const one = this.value(item.ctx, item.range);
      if (isPunct(one.ctx.tokens[one.range[0]], '{')) return this.entry(one) ?? [null];
      return this.folder(one, opts) ?? [null];
    });
  }

  entry(at) {
    const path = this.part(at, 'path');
    const module = this.part(at, 'module');
    const said = path ? texts(this.follow, path.ctx, path.range) : null;
    const to = module ? this.module(module.ctx, module.range) : null;
    return said && to ? said.map((p) => ({ path: p, ...to })) : null;
  }

  // What require('./x'), import * as x or x stands for: { def }.
  module(ctx, [a, b]) {
    const { tokens } = ctx;
    if (isName(tokens[a], 'require') && isPunct(tokens[a + 1], '(')) {
      const said = texts(this.follow, ctx, [a + 2, closing(tokens, a + 1) - 1]);
      const to = said?.length === 1 ? this.follow.take(ctx, { spec: said[0], name: '*' }, 0) : null;
      return to?.ctx ? { def: to } : null;
    }
    const { chain, end } = chainAt(tokens, a, b);
    const def = chain.length && end >= b ? this.follow.target(ctx, { chain }) : null;
    return def?.ctx ? { def } : isPunct(tokens[a], '{') ? { def: { ctx, range: [a, b] } } : null;
  }

  // A folder of modules. A path into build output is looked for in what it is
  // built from, since that is what is in the repository.
  folder(at, { file, ignore, glob }) {
    const { ctx, range } = at;
    let said = texts(this.follow, ctx, range);
    let bases = [this.project(file)];
    const call = said ? null : callsIn(ctx.tokens, ...range).find((c) => ['join', 'resolve'].includes(c.name));
    if (call) {
      const args = parts(ctx.tokens, ...call.args);
      const here = ctx.tokens.slice(args[0][0], args[0][1] + 1).some((t) => isName(t, ['__dirname', 'dirname']));
      const rest = args.slice(here ? 1 : 0).map((p) => texts(this.follow, ctx, p)?.[0]);
      if (rest.every((t) => typeof t === 'string')) { said = [rest.join('/')]; if (here) bases = [posix.dirname(ctx.file)]; }
    }
    if (!said) return null;
    const out = [];
    for (const one of said) {
      const tries = bases.flatMap((base) => {
        const dir = posix.normalize(posix.join(base, one));
        const inside = posix.relative(base || '.', dir).split('/');
        return [dir, ...(/^(?:lib|dist|build|out|output)$/.test(inside[0]) ? ['src', '.'].map((s) => posix.normalize(posix.join(base, s, ...inside.slice(1)))) : [])];
      });
      let some = null;
      for (const dir of tries) {
        if (!within(this.root, join(this.root, dir), 'dir')) continue;
        const files = jsFiles(this.root).filter((f) => f.startsWith(`${dir}/`) && !isAside(f));
        some = files.map((f) => ({ f, route: `/${f.slice(dir.length + 1).replace(/(?:index)?\.[cm]?[jt]sx?$/, '')}` })).filter(({ route }) => !ignore?.test(route) && !/\.(?:spec|test)$/.test(route))
          .map(({ f, route }) => ({ path: route, def: { ctx: this.follow.at(f), all: true } })).filter((m) => m.def.ctx);
        if (some.length) break;
      }
      if (!some?.length) return null;
      out.push(...some);
    }
    return out;
  }

  project(file) {
    let dir = dirname(file);
    while (dir !== '.' && !existsSync(join(this.root, dir, 'package.json'))) dir = dirname(dir);
    return dir === '.' ? '' : dir;
  }

  // The base paths a document gives, or null where that was not read.
  bases(ctx, range, file) {
    const at = this.value(ctx, range);
    const { tokens } = at.ctx;
    const [a, b] = at.range;
    if (isPunct(tokens[a], '{')) {
      const servers = this.part(at, 'servers');
      const base = this.part(at, 'basePath');
      const three = this.part(at, 'openapi');
      if (three === undefined || base === undefined && !three) return null;
      if (!three) return base ? texts(this.follow, base.ctx, base.range) : [''];
      if (servers === undefined) return null;
      const list = servers ? this.items(servers.ctx, servers.range) : [];
      if (!list) return null;
      const out = list.map((s) => { const url = this.part(this.value(s.ctx, s.range), 'url'); return url ? texts(this.follow, url.ctx, url.range)?.map(pathOf) ?? null : null; });
      return out.every(Boolean) ? (out.length ? [...new Set(out.flat())] : servers ? [] : ['']) : null;
    }
    // A document kept in a file of its own, and changed here or not at all.
    const from = this.follow.reach(at.ctx, at.range).bodies;
    if (from.some((x) => x.ctx.tokens.slice(x.range[0], x.range[1] + 1).some((t, k, all) => isName(t, ['servers', 'basePath']) && dot(all[k - 1]) && isPunct(all[k + 1], '=')))) return null;
    const names = tokens.slice(a, b + 1).filter((t) => t.type === 'str' && /\.(?:ya?ml|json)$/.test(t.value));
    if (names.length !== 1) return null;
    let text;
    const kept = join(this.root, this.project(file), names[0].value);
    if (!within(this.root, kept)) return null;
    try { text = decode(readFileSync(kept)); } catch { return null; }
    if (/\.json$/.test(names[0].value)) {
      try { const doc = JSON.parse(text); return doc.openapi ? (doc.servers ?? [{ url: '' }]).map((s) => pathOf(s.url)) : [doc.basePath ?? '']; } catch { return null; }
    }
    const said = text.match(/^basePath:\s*(['"]?)([^\s'"#]*)\1\s*(?:#.*)?$/m);
    if (said) return [said[2]];
    if (!/^openapi:/m.test(text) || !/^servers:/m.test(text)) return [''];
    const block = text.slice(text.search(/^servers:/m)).split(/\n(?=[^\s#-])/)[0];
    const urls = [...block.matchAll(/^\s*(?:-\s*)?url:\s*(['"]?)([^\s'"#]+)\1/gm)].map((m) => pathOf(m[2]));
    return urls.length ? [...new Set(urls)] : null;
  }

  // The operations of a module: [{ method, ctx, at, range, doc }].
  operations(def, depth = 0) {
    let whole = def;
    if (def.all) whole = this.follow.exported(def.ctx, 'default') ?? def;
    const out = new Map();
    const add = (name, ctx, at, range) => { if (Object.hasOwn(METHODS, name) && !out.has(METHODS[name])) out.set(METHODS[name], { method: METHODS[name], ctx, at, range }); };
    if (whole.all) {
      const { ctx } = whole;
      const { tokens } = ctx;
      for (let i = 0; i < tokens.length; i++) {
        if (isName(tokens[i], 'export') && isName(tokens[i + 1], ['const', 'let', 'var', 'function', 'async'])) {
          const k = tokens.findIndex((t, q) => q > i && isName(t, 'function')) === i + 2 ? i + 3 : i + 2;
          const got = this.follow.exported(ctx, tokens[k].value);
          if (got?.range) add(tokens[k].value, got.ctx, k, got.range);
        } else if (isName(tokens[i], 'export') && isPunct(tokens[i + 1], '{')) {
          for (const [, y] of parts(tokens, i + 1, closing(tokens, i + 1))) { const got = this.follow.exported(ctx, tokens[y].value); if (got?.range && Object.hasOwn(METHODS, tokens[y].value)) add(tokens[y].value, got.ctx, got.range[0], got.range); }
        } else if (isName(tokens[i], 'exports') && dot(tokens[i + 1]) && isPunct(tokens[i + 3], '=')) add(tokens[i + 2].value, ctx, i + 2, [i + 4, expressionEnd(tokens, i + 4)]);
      }
      return [...out.values()];
    }
    const { ctx, range: [a, b] } = whole;
    const { tokens } = ctx;
    // export default rankingRoute({ ... }): what that function gives back.
    const call = depth < DEEP ? chainAt(tokens, a, b) : { chain: [] };
    if (call.chain.length && !isName(tokens[a], ['function', 'async']) && isPunct(tokens[call.end + 1], '(') && closing(tokens, call.end + 1) === b) {
      const made = this.follow.target(ctx, call);
      return made?.range ? this.operations(made, depth + 1) : [];
    }
    const from = (at) => {
      if (!isPunct(at.ctx.tokens[at.range[0]], '{')) return;
      for (const [x, y] of parts(at.ctx.tokens, at.range[0], closing(at.ctx.tokens, at.range[0]))) {
        const t = at.ctx.tokens;
        const k = isName(t[x], 'async') && x < y ? x + 1 : x;
        if (t[k].type !== 'name' && t[k].type !== 'str') continue;
        add(t[k].value, at.ctx, k, isPunct(t[k + 1], ':') ? [k + 2, y] : k === y ? [k, y] : [k + 1, y]);
      }
    };
    if (isPunct(tokens[a], '{')) { from(whole); return [...out.values()]; }
    // A function that gives them back: return { GET }, or return operations.
    let deep = 0;
    let body = isPunct(tokens[a], '(') ? closing(tokens, a) + 1 : a;
    while (body < b && !isPunct(tokens[body], '{') && !isPunct(tokens[body], '=>')) body++;
    if (isPunct(tokens[body], '=>') && isPunct(tokens[body + 1], '(')) { from({ ctx, range: [body + 2, b - 1] }); return [...out.values()]; }
    if (isPunct(tokens[body], '=>')) body++;
    // (options) => () => { ... }
    if (depth < DEEP && isPunct(tokens[body], '(') && isPunct(tokens[closing(tokens, body) + 1], '=>')) return this.operations({ ctx, range: [body, b] }, depth + 1);
    for (let i = body; i <= b; i++) {
      if (isPunct(tokens[i], '{')) deep++; else if (isPunct(tokens[i], '}')) deep--;
      if (deep !== 1 || !isName(tokens[i], 'return')) continue;
      if (depth < DEEP && (isName(tokens[i + 1], 'function') || isPunct(tokens[i + 1], '('))) { const p = tokens.findIndex((t, q) => q > i && isPunct(t, '(')); const end = expressionEnd(tokens, i + 1, b); for (const op of this.operations({ ctx, range: [p, end] }, depth + 1)) out.set(op.method, op); continue; }
      if (isPunct(tokens[i + 1], '{')) { from({ ctx, range: [i + 1, closing(tokens, i + 1)] }); continue; }
      const held = tokens[i + 1]?.value;
      for (let k = body; k < b; k++) {
        if (isName(tokens[k], held) && isName(tokens[k - 1], ['const', 'let', 'var'])) { let q = k + 1; while (q < b && !isPunct(tokens[q], '=') && !isPunct(tokens[q], ';')) q++; if (isPunct(tokens[q + 1], '{')) from({ ctx, range: [q + 1, closing(tokens, q + 1)] }); }
        if (isName(tokens[k], held) && dot(tokens[k + 1]) && isPunct(tokens[k + 3], '=')) add(tokens[k + 2].value, ctx, k + 2, [k + 4, expressionEnd(tokens, k + 4)]);
      }
    }
    return [...out.values()];
  }

  // An operation's layers and its handler, each { ctx, range }.
  steps(op) {
    const local = this.local(op.ctx, op.range);
    const list = isPunct(local.ctx.tokens[local.range[0]], '[') ? this.items(local.ctx, local.range) : [local];
    if (!list?.length) return { layers: [], handler: null };
    return { layers: list.slice(0, -1), handler: this.local(list.at(-1).ctx, list.at(-1).range) };
  }

  // A name may be a function written beside it, inside the module's own.
  local(ctx, range) {
    let [a] = range;
    while (isPunct(ctx.tokens[a], '=') || isPunct(ctx.tokens[a], ':')) a++;
    // const GET: Operation = [...]
    return this.value(ctx, [a, range[1]]);
  }

  // The security an operation's document asks for, or the whole document's:
  // a list of scheme names of which any one will do, [] for none.
  schemes(at) {
    if (at === null) return [];
    const list = at ? this.items(at.ctx, at.range) : null;
    if (!list) return null;
    const out = list.map((s) => { const v = this.value(s.ctx, s.range); const t = v.ctx.tokens; return isPunct(t[v.range[0]], '{') ? parts(t, v.range[0], closing(t, v.range[0])).map(([x]) => t[x].value) : null; });
    return out.every(Boolean) ? out : null;
  }

  // Whether a scheme's handler turns a stranger away.
  refuses(handlers, name) {
    const at = handlers ? this.part(handlers, name) : null;
    if (!at) return false;
    const v = this.value(at.ctx, at.range);
    const met = this.stranger.handler(v);
    if (met.is !== 'unsure') return met.is === 'out';
    const { bodies } = this.follow.reach(v.ctx, v.range);
    const all = bodies.map((b) => b.ctx.tokens.slice(b.range[0], b.range[1] + 1));
    // .catch(() => true), or a try that ends in return true: it lets by.
    const soft = all.some((ts) => ts.some((t, k) => isName(t, 'catch') && ts.slice(k, k + 12).some((x) => isName(x, 'true'))));
    return !soft && all.some((ts) => ts.some((t, k) => isName(t, 'throw') || isName(t, 'false') && isName(ts[k - 1], 'return')));
  }

  // What a layer in front of a handler does with a stranger: 'caller' where it
  // was read to turn one away, 'unread' where it is about who is calling and
  // that was not read, or null.
  asks({ ctx, range }) {
    const layer = this.follow.layer(ctx, range);
    const v = this.value(ctx, range);
    const all = [ctx.tokens.slice(range[0], range[1] + 1), v.ctx.tokens.slice(v.range[0], v.range[1] + 1), ...layer.bodies.map((b) => b.ctx.tokens.slice(b.range[0], b.range[1] + 1))];
    const met = this.stranger.middleware(v);
    if (met.is === 'out' && met.by.has('person')) return 'caller';
    if (met.is === 'in') return met.by.has('person') ? 'unread' : null;
    // { required: false }: whoever has no session goes on.
    const soft = all.some((ts) => ts.some((t, k) => isName(t, ['required', 'credentialsRequired']) && isPunct(ts[k + 1], ':') && isName(ts[k + 2], 'false') || isName(t, 'optional') && isPunct(ts[k + 1], ':') && isName(ts[k + 2], 'true')));
    const refuses = asksWho(layer);
    if (refuses && !soft) return 'caller';
    return refuses || soft || authMiddleware(chainAt(ctx.tokens, range[0], range[1]).chain.at(-1)) ? 'unread' : null;
  }

  docOf(op) {
    // GET.apiDoc = {...}, or operations.GET.apiDoc, in the module's own file.
    const { tokens } = op.ctx;
    const name = tokens[op.at]?.value;
    for (let i = 0; i + 3 < tokens.length; i++) if (isName(tokens[i], name) && dot(tokens[i + 1]) && isName(tokens[i + 2], 'apiDoc') && isPunct(tokens[i + 3], '=')) return { ctx: op.ctx, range: [i + 4, expressionEnd(tokens, i + 4)] };
    return null;
  }

  get all() {
    if (this.found) return this.found;
    const routes = [];
    const lost = [];
    for (const file of jsFiles(this.root)) {
      if (isAside(file)) continue;
      let text;
      try { text = decode(readFileSync(join(this.root, file))); } catch { continue; }
      if (!/express-openapi/.test(text) || !/\binitialize\s*\(/.test(text)) continue;
      const ctx = this.follow.at(file);
      if (!ctx) continue;
      const { tokens } = ctx;
      for (const c of callsIn(tokens, 0, tokens.length - 1)) {
        if (c.name !== 'initialize' || this.follow.target(ctx, c)?.ext !== 'express-openapi') continue;
        const [first] = parts(tokens, ...c.args);
        const opts = first ? this.value(ctx, first) : null;
        const paths = opts ? this.part(opts, 'paths') : null;
        const app = opts ? this.part(opts, 'app') : null;
        const gap = (why) => this.gaps.push({ file, line: tokens[c.at].line, why });
        if (!paths || !app) { gap('the paths or the app given to initialize() were not read'); continue; }
        const mods = this.modules(paths.ctx, paths.range, { file });
        if (!mods) { gap('the list of paths was not read'); continue; }
        const ignore = this.part(opts, 'pathsIgnore');
        const off = ignore ? said(ignore) : null;
        if (ignore && !off) gap('which paths it leaves off was not read');
        if (mods.includes(null)) gap(`${mods.filter((m) => !m).length} entries of the list of paths were not read`);
        const doc = this.part(opts, 'apiDoc');
        const bases = doc ? this.bases(doc.ctx, doc.range, file) : null;
        const { chain } = chainAt(app.ctx.tokens, ...app.range);
        const up = mountsOf(this.root).places(file, chain.join('.'), c.at);
        const handlers = this.part(opts, 'securityHandlers');
        const given = handlers ? this.value(handlers.ctx, handlers.range) : null;
        const root = doc && given ? this.part(this.value(doc.ctx, doc.range), 'security') : null;
        const uses = callsIn(tokens, 0, c.at - 1).filter((u) => u.name === 'use' && u.chain.slice(0, -1).join('.') === chain.join('.'));
        const why = up.why ?? (!bases ? `the base path of its document at ${this.at(ctx, c.at)} was not read` : null);
        for (const m of mods.filter((m) => m && !off?.(m.path))) for (const op of this.operations(m.def)) {
          const { layers, handler } = this.steps(op);
          const row = { method: op.method, file: op.ctx.file, line: op.ctx.tokens[op.at].line, op, layers, handler, home: { ctx, uses, file } };
          const path = joined('', asExpress(m.path));
          if (why) { lost.push({ ...row, path, signedIn: false, own: layers.length, why }); continue; }
          const own = given ? this.docOf(op) : null;
          const asked = given ? (own ? this.part(this.value(own.ctx, own.range), 'security') : null) : null;
          const schemes = given ? this.schemes(asked === null ? root : asked) : [];
          const shut = !!schemes?.length && schemes.every((s) => s.some((n) => this.refuses(given, n)));
          const said = layers.map((l) => this.asks(l));
          const signed = shut || said.includes('caller');
          for (const u of up) for (const base of bases) routes.push({ ...row, path: joined('', joined(u.path, joined(asExpress(base), path))), signedIn: signed || !!u.asks, own: layers.length + (shut ? 1 : 0), ...(!signed && !u.asks && (schemes === null || said.includes('unread')) ? { behind: 'unread' } : {}) });
        }
      }
    }
    return (this.found = { routes, lost, gaps: this.gaps });
  }
}

// The path of a server's address, whose host may hold variables.
const pathOf = (url) => { try { return decodeURI(new URL(url.replace(/^[^:/?#]*:\/\/[^/?#]*/, 'http://localhost'), 'http://localhost').pathname).replace(/\/$/, ''); } catch { return ''; } };

const kept = new WeakMap();
export function openapiOf(root) {
  const scan = currentScan();
  if (!scan) return new Openapi(root).all;
  if (!kept.has(scan)) kept.set(scan, new Openapi(root));
  return kept.get(scan).root === root ? kept.get(scan).all : new Openapi(root).all;
}
