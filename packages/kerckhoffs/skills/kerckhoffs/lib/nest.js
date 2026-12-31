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
import { callsIn, expressionEnd, follower } from './follow.js';
import { decode } from './isolate.js';
import { closing, isName, isPunct, parts } from './js.js';
import { joined, texts } from './mounts.js';
import { jsFiles } from './routes.js';
import { currentScan } from './scope.js';

const VERBS = { Get: 'GET', Post: 'POST', Put: 'PUT', Patch: 'PATCH', Delete: 'DELETE', Head: 'HEAD', Options: 'OPTIONS', All: 'ALL', Sse: 'GET' };
const FROM_NEST = /^@nestjs\//;
const DEEP = 8;
const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');
const opens = (t) => t?.type === 'punct' && ['(', '[', '{'].includes(t.value);
const idOf = (def) => `${def.ctx.file}:${def.range[0]}`;
const backFrom = (tokens, i) => {
  const chain = [];
  for (let k = i; tokens[k]?.type === 'name'; k -= 2) { chain.unshift(tokens[k].value); if (!dot(tokens[k - 1])) break; }
  return chain;
};
// Whether a name holds whoever is signed in: the request's own user, or one
// that every value behind it traces back to a verified token or session. What
// a header, the body or the address says is whoever the sender claims to be,
// and a value that was not read here may be that, so neither counts.
const REQUEST = /^(?:req|request)$/;
const READS = /^(?:getSession|jwtVerify|verifyAsync|verify(?:Access|Id|Session|Jwt|JWT|Auth|Bearer)?Token|verify(?:Session|Jwt|JWT))$/;
const JWT = /^(?:jwt|jose|jsonwebtoken|jwtService|tokenService|jwtVerifier)$/i;
const sets = (t) => ['=', '??=', '||=', '&&='].some((p) => isPunct(t, p));
const valuesOf = (all, name) => {
  const out = [];
  for (let k = 0; k < all.length; k++) {
    if (isName(all[k], ['const', 'let', 'var'])) {
      const end = opens(all[k + 1]) ? closing(all, k + 1) : k + 1;
      if (!all.slice(k + 1, end + 1).some((t) => isName(t, name))) continue;
      let eq = end + 1;
      while (eq < all.length && !isPunct(all[eq], '=') && !isPunct(all[eq], ';') && all[eq].line === all[end].line) eq++;
      // let user; holds nothing until something is put in it.
      if (isPunct(all[eq], '=')) out.push(all.slice(eq + 1, expressionEnd(all, eq + 1) + 1));
    } else if (isName(all[k], name) && !dot(all[k - 1]) && sets(all[k + 1]) && !isName(all[k - 1], ['const', 'let', 'var'])) out.push(all.slice(k + 2, expressionEnd(all, k + 2) + 1));
  }
  return out;
};
const traced = (all, value) => {
  let v = value;
  while (isName(v[0], 'await') || isPunct(v[0], '(') && closing(v, 0) === v.length - 1) v = isName(v[0], 'await') ? v.slice(1) : v.slice(1, -1);
  const chain = [];
  let k = 0;
  for (; v[k]?.type === 'name'; k += 2) { chain.push(v[k].value); if (!dot(v[k + 1])) break; }
  if (!chain.length) return false;
  if (k >= v.length - 1) return isUser(all, chain) || valuesOf(all, chain[0]).length > 0 && heldBy(all, chain[0]);
  if (!isPunct(v[k + 1], '(')) return false;
  const last = chain.at(-1);
  // What follows the call may take a part of its answer; an ?? or a catch may
  // put something else in its place.
  const end = closing(v, k + 1);
  if (end < 0 || !v.slice(end + 1).every((t, i) => (i % 2 ? t.type === 'name' : dot(t)))) return false;
  if (READS.test(last) || last === 'verify' && JWT.test(chain.at(-2) ?? '')) return true;
  // A lookup, by nothing but what was traced.
  if (end !== v.length - 1) return false;
  const by = v.slice(k + 2, -1);
  if (by.some((t) => isPunct(t, '=>') || isPunct(t, '...') || isName(t, 'function'))) return false;
  const roots = by.flatMap((t, i) => (t.type === 'name' && !dot(by[i - 1]) && !isPunct(by[i + 1], ':') && !isName(t, ['true', 'false', 'null', 'undefined']) ? [i] : []));
  return roots.length > 0 && roots.every((i) => { const c = [by[i].value]; for (let q = i + 1; dot(by[q]); q += 2) c.push(by[q + 1]?.value); return isUser(all, c) || heldBy(all, c[0]); });
};
// Each name is settled once, and one that is still being settled is not held:
// names made from each other would otherwise be followed along every path.
const HELD = new WeakMap();
const heldBy = (all, name) => {
  if (!HELD.has(all)) HELD.set(all, new Map());
  const known = HELD.get(all);
  if (!known.has(name)) {
    known.set(name, false);
    const values = valuesOf(all, name);
    known.set(name, values.length > 0 && values.every((v) => traced(all, v)));
  }
  return known.get(name);
};
// Whether something else may stand where the value of tokens at..end was: an
// ?? or || after it, the other side of a ?:, what a catch or a then gives
// back, or the same for the name that keeps it.
const NOTHING = (all, i) => isName(all[i], ['null', 'undefined', 'false']) && !dot(all[i + 1]);
// token.name, where token = await this.keys.verifyApiToken(bearer): a second way
// in beside the one that was traced, and one that verifies what it is sent.
// request.user and request['user'] are one place: [its key, the token after it],
// for the name or the bracket at i. The key is null where it is worked out.
const placeAt = (all, i) => {
  if (all[i]?.type === 'name' && dot(all[i - 1])) return [all[i].value, i + 1];
  if (!isPunct(all[i], '[') || !(['name', 'str'].includes(all[i - 1]?.type) || isPunct(all[i - 1], ']') || isPunct(all[i - 1], ')') || isPunct(all[i - 1], '?.'))) return null;
  const shut = closing(all, i);
  return shut < 0 ? null : [shut === i + 2 && all[i + 1].type === 'str' ? all[i + 1].value : null, shut + 1, all.slice(i + 1, shut).map((t) => t.value).join(' ')];
};
// What a decorator of the project's own gives @Throttle() was not worked out.
const UNTOLD = { args: [] };
const VERIFIES = /^verify(?:\w*(?:Token|Key|Session))?$/;
const vouched = (all, v) => {
  if (traced(all, v)) return true;
  if (v[0]?.type !== 'name' || !v.every((t, i) => (i % 2 ? dot(t) : t.type === 'name'))) return false;
  const values = valuesOf(all, v[0].value).filter((x) => !(x.length === 1 && NOTHING(x, 0)));
  return values.length > 0 && values.every((x) => {
    const open = x.findIndex((t) => isPunct(t, '('));
    return open > 0 && isName(x[0], 'await') && closing(x, open) === x.length - 1 && VERIFIES.test(x[open - 1].value) && !/csrf|xsrf|captcha|otp|code|hook|hmac|signature/i.test(x.slice(1, open).map((t) => t.value).join(''));
  });
};
const mayBeOther = (all, at, end, seen = new Set()) => {
  let lo = at;
  while (dot(all[lo - 1])) lo -= 2;
  lo--;
  let q = end + 1;
  for (;;) {
    if (isName(all[lo], 'await')) { lo--; continue; }
    if (dot(all[q]) && all[q + 1]?.type === 'name') {
      if (isPunct(all[q + 2], '(')) {
        const shut = closing(all, q + 2);
        if (shut < 0) return true;
        if (!isName(all[q + 1], ['catch', 'then'])) return true;
        const ways = parts(all, q + 2, shut).slice(isName(all[q + 1], 'then') ? 1 : 0);
        // .catch(() => null) and .catch(() => { throw ... }) let nobody by.
        if (ways.some(([a, b]) => { const k = all.findIndex((t, i) => i >= a && i <= b && isPunct(t, '=>')); return k < 0 || !NOTHING(all, k + 1) && !(isPunct(all[k + 1], '{') && !all.slice(k + 2, b).some((t, i, w) => isName(t, 'return') && !NOTHING(w, i + 1))); })) return true;
        if (isName(all[q + 1], 'then')) return true;
        q = shut + 1;
      } else q += 2;
      continue;
    }
    if (isPunct(all[q], '[') || isPunct(all[q], '?.') && isPunct(all[q + 1], '[')) { q = closing(all, isPunct(all[q], '[') ? q : q + 1) + 1; if (!q) return true; continue; }
    if (isPunct(all[q], '!') && !isPunct(all[q + 1], '=')) { q++; continue; }
    // !verify(token) || ... is a condition, and puts nothing in its place.
    // With && beside it, the other condition alone may let somebody by.
    if (isPunct(all[lo], '!')) {
      lo--;
      while (isPunct(all[lo], '(') && isPunct(all[q], ')') && all[lo - 1]?.type !== 'name') { lo--; q++; }
      return isPunct(all[lo], '&&') || isPunct(all[q], '&&');
    }
    if (isPunct(all[lo], '(') && isPunct(all[q], ')') && (all[lo - 1]?.type !== 'name' || isName(all[lo - 1], ['await', 'return']))) { lo--; q++; continue; }
    break;
  }
  if (['??', '||'].some((p) => isPunct(all[q], p))) return !NOTHING(all, q + 1);
  if (isPunct(all[q], ':') && isPunct(all[lo], '?') && !NOTHING(all, q + 1)) return true;
  if (isPunct(all[lo], ':') && !isPunct(all[q], ',') && !isPunct(all[q], '}')) { let k = lo; while (k > 0 && !isPunct(all[k], '?') && !isPunct(all[k], ';')) k--; if (isPunct(all[k], '?') && !NOTHING(all, k + 1)) return true; }
  if (!isPunct(all[lo], '=')) return false;
  // request.user = ..., or request[KEY] = ...: kept on the request, and read
  // again where it is asked for.
  const other = (from) => !vouched(all, all.slice(from, expressionEnd(all, from) + 1));
  if (isPunct(all[lo - 1], ']') || dot(all[lo - 2])) {
    let here = lo - 1;
    if (isPunct(all[here], ']')) while (here > 0 && closing(all, here) !== lo - 1) here--;
    const [key, , said] = placeAt(all, here) ?? [];
    return all.some((t, i) => {
      const at = i !== here && placeAt(all, i);
      if (!at) return false;
      const [k, next, as] = at;
      // Under a key that is worked out, it may be the same place.
      const same = k !== null && key !== null ? k === key : k === null && key === null && as === said;
      if (sets(all[next])) return (same || k === null || key === null) && other(next + 1) && !(k !== null && key === null && !/^(?:user|auth|session|account|principal)$/i.test(k));
      return same && (isPunct(all[next], '??') || isPunct(all[next], '||'));
    });
  }
  // The name that keeps it: const user: User = ..., { user } = ..., user = ...
  let k = lo - 1;
  while (k > 0 && all[k].line >= all[lo].line - 6 && !isName(all[k], ['const', 'let', 'var']) && !isPunct(all[k], ';')) k--;
  const [first] = isName(all[k], ['const', 'let', 'var']) ? [k + 1] : [lo - 1];
  const names = opens(all[first]) ? parts(all, first, closing(all, first)).map(([, b]) => all[b]) : [all[first]];
  if (names.some((n) => n?.type !== 'name')) return true;
  return names.some(({ value: name }) => {
    if (seen.has(name)) return false;
    if (seen.size > 20) return true;
    seen.add(name);
    const values = valuesOf(all, name);
    if (values.length > 1 && values.some((v) => !(v.length === 1 && NOTHING(v, 0)) && !traced(all, v))) return true;
    return all.some((t, i) => isName(t, name) && i !== first && i !== lo - 1 && !dot(all[i - 1]) && !sets(all[i + 1]) && !isPunct(all[i + 1], ':') && mayBeOther(all, i, i, seen));
  });
};
const CLAIMED = ['headers', 'header', 'query', 'body', 'params', 'cookies'];
const isRequest = (all, name) => { const values = valuesOf(all, name); return values.length ? values.every((v) => v.length === 1 && REQUEST.test(v[0].value) || isPunct(v.at(-1), ')') && isPunct(v.at(-2), '(') && isName(v.at(-3), 'getRequest')) : REQUEST.test(name); };
export const isUser = (all, chain) => {
  const at = chain.findIndex((w) => /^(?:user|currentUser)$/i.test(w));
  if (at < 0) return false;
  if (at === 1) return isRequest(all, chain[0]) || heldBy(all, chain[0]);
  if (at > 1) return false;
  // const { user } = req, or of context.switchToHttp().getRequest().
  const values = valuesOf(all, chain[0]);
  const taken = all.some((t, k) => isName(t, ['const', 'let', 'var']) && isPunct(all[k + 1], '{') && parts(all, k + 1, closing(all, k + 1)).some(([a, b]) => a === b && isName(all[a], chain[0])));
  if (taken && values.length === 1 && (values[0].length === 1 && isRequest(all, values[0][0].value) || isPunct(values[0].at(-1), ')') && isPunct(values[0].at(-2), '(') && isName(values[0].at(-3), 'getRequest'))) return true;
  return heldBy(all, chain[0]);
};
const whereOf = (ctx, i) => `${ctx.file}:${ctx.tokens[i].line}`;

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

class Nest {
  constructor(root) {
    this.root = root;
    this.follow = follower(root);
    this.guards = new Map();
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
  marks(list, depth = 0) {
    const out = [];
    for (const d of list) {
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
      out.push(...this.marks(inner, depth + 1));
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
  // where it turns no stranger away for being one, or 'unknown', opened: keys
  // that let a route past it, asked: keys it does nothing without, name }.
  guard(ctx, range, depth = 0) {
    const { tokens } = ctx;
    const given = ctx.bind?.get(tokens[range[0]].value);
    if (given?.ranges[0] && range[0] === range[1]) return this.guard(given.ctx, given.ranges[0], depth + 1);
    let [a] = range;
    if (isName(tokens[a], 'new')) a++;
    const chain = this.nameAt(ctx, a);
    const name = chain.join('.') || 'a guard written in place';
    const def = chain.length ? this.follow.target(ctx, { chain }) : null;
    const plain = { name, opened: [], asked: [] };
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
    const can = cls.methods.find((m) => m.name === 'canActivate');
    const handle = cls.methods.find((m) => m.name === 'handleRequest');
    const words = (from) => from.flatMap((b) => b.ctx.tokens.slice(b.range[0], b.range[1] + 1).flatMap((t) => (['name', 'str', 'num'].includes(t.type) ? [String(t.value)] : t.type === 'tpl' ? [t.value, ...t.holes.flat().map((h) => h.value)] : [])));
    const throws = (range) => ctx.tokens.slice(range[0], range[1] + 1).some((t) => isName(t, 'throw'));
    if (base && handle && !throws(handle.range)) return { is: 'other' };
    if (!can) return base ? { is: base.is, opened: base.opened, asked: base.asked, limit: base.limit && cls.methods.length ? 'maybe' : base.limit } : { is: 'unknown' };
    const bodies = this.follow.reach(ctx, can.range, def).bodies;
    const said = words(bodies).filter((w) => typeof w === 'string');
    const own = ctx.tokens.slice(can.body[0], can.body[1] + 1);
    // It only ever says yes: a guard that reads who is calling, if anyone is.
    const returns = own.map((t, k) => (isName(t, 'return') ? own[k + 1] : null)).filter(Boolean);
    const always = !own.some((t) => isName(t, 'throw')) && returns.every((t) => isName(t, 'true')) && !bodies.some((b) => b.ctx.tokens.slice(b.range[0], b.range[1] + 1).some((t) => isName(t, 'throw')));
    const marks = this.marksRead(ctx, can.body);
    const onSuper = own.some((t, k) => isName(t, 'super') && isName(own[k + 2], 'canActivate'));
    const refuses = bodies.some((b) => b.ctx.tokens.slice(b.range[0], b.range[1] + 1).some((t) => isName(t, 'throw'))) || !always;
    // Who is calling: a session or a signed token, or no user and a refusal. The
    // secret a token is verified with is no sign of a shared key, and what a
    // helper is called (getToken, checkUser) is no sign of either.
    const pieces = bodies.map((b) => b.ctx.tokens.slice(b.range[0], b.range[1] + 1));
    const SECRET = /secret|api_?-?key|shared_?key|(?:^|_)token$/i;
    const shared = pieces.some((all) => all.some((t, k) => isName(t, 'timingSafeEqual') || t.type === 'punct' && ['===', '!==', '==', '!='].includes(t.value) && [this.nameAt({ tokens: all }, k + 1), backFrom(all, k - 1)].some((c) => c.length > 1 && (c.includes('env') || c[0] === 'this') && SECRET.test(c.at(-1)))));
    // req.session, or a call on something that keeps sessions or reads tokens:
    // the word in a header's name, or in a name of our own, says nothing.
    const session = pieces.some((all) => all.some((t, k) => {
      if (t.type !== 'name') return false;
      if (/^session$/i.test(t.value) && dot(all[k - 1])) return isRequest(all, all[k - 2]?.value);
      let q = k;
      while (dot(all[q + 1]) && all[q + 2]?.type === 'name') q += 2;
      return isPunct(all[q + 1], '(') && (/jwt|session/i.test(t.value) || /^(?:isAuthenticated|authenticate|passport)$/i.test(t.value));
    }));
    // auth.verify(req.cookies.sid): the cookie or the token itself is verified.
    const verified = pieces.some((all) => all.some((t, k) => isName(t, 'verify') && isPunct(all[k + 1], '(') && !/csrf|xsrf|captcha|otp|code|key|secret|signature|hmac|hook/i.test(all[k - 2]?.value ?? '') && all.slice(k + 2, closing(all, k + 1)).some((x, i, w) => isName(x, ['cookies', 'authorization']) && dot(w[i - 1]))));
    const person = session || !shared && (verified || said.some((w) => /^verify(?:Async|(?:Id|Access|User|Session|Auth)?Token)$/.test(w)))
      || pieces.some((all) => all.some((t, k) => isPunct(t, '!') && isUser(all, this.nameAt({ tokens: all }, k + 1))));
    // Asks for proof of something else than who it is: a person at a screen, a form of our own.
    const other = said.some((w) => /captcha|turnstile|csrf|xsrf/i.test(w));
    const sent = said.some((w) => /^(?:authorization|bearer|headers?|x-[\w-]+)$/i.test(w));
    const key = said.some((w) => /secret|api_?-?key|shared_?key|_token$|token$|timingSafeEqual/i.test(w));
    const limits = said.some((w) => /TOO_MANY|TooMany|429|rate_?limit|throttl/i.test(w));
    const replaced = pieces.some((all) => all.some((t, k) => t.type === 'name' && (READS.test(t.value) || t.value === 'verify') && isPunct(all[k + 1], '(') && mayBeOther(all, k, closing(all, k + 1))));
    const by = replaced ? null : this.letsNobodyBy(ctx, can.body);
    const is = onSuper && base ? base.is : !refuses || by === true ? 'other' : by === null ? 'unknown' : shared && !session ? 'key' : other ? 'unknown' : person ? 'caller' : sent && key ? 'key' : limits ? 'other' : 'unknown';
    return { is, opened: [...marks.opened, ...(onSuper && base ? base.opened : [])], asked: marks.asked, limit: onSuper && base?.limit || (limits ? 'maybe' : undefined) };
  }

  // const token = req.cookies.token; if (!token) return true: whoever sends
  // nothing goes by, and only a wrong token is refused. null where what is
  // missing was not read, so it could be that.
  letsNobodyBy(ctx, [a, b]) {
    const { tokens } = ctx;
    const SENT = /^(?:cookies?|headers?|authorization|session|signedCookies|query|body|user)$/;
    // What each name here is made from: { from, to, whole: it is the request }.
    const made = new Map();
    for (let i = a; i < b; i++) {
      if (!isName(tokens[i], ['const', 'let', 'var'])) continue;
      const end = opens(tokens[i + 1]) ? closing(tokens, i + 1) : i + 1;
      let eq = end + 1;
      while (eq < b && !isPunct(tokens[eq], '=') && !isPunct(tokens[eq], ';')) eq++;
      if (!isPunct(tokens[eq], '=')) continue;
      let to = eq;
      for (let d = 0; to < b && !(d === 0 && isPunct(tokens[to], ';')); to++) { if (opens(tokens[to])) d++; else if (tokens[to].type === 'punct' && [')', ']', '}'].includes(tokens[to].value)) d--; }
      // context.switchToHttp().getRequest() itself, and nothing taken out of it.
      const said = tokens.slice(eq + 1, to).filter((t) => t.type === 'name').map((t) => t.value);
      const last = said.indexOf('getRequest');
      const whole = end === i + 1 && last > 0 && !isPunct(tokens[to - 1], ']') && isPunct(tokens[to - 1], ')') && said[0] !== 'await' && said.slice(0, last).every((w) => w === 'switchToHttp' || w === said[0]) && !tokens.slice(eq + 1, to).some((t, k, all) => isPunct(t, '(') && isName(all[k + 1], said[0]));
      for (let k = i + 1; k <= end; k++) if (tokens[k].type === 'name') made.set(tokens[k].value, { from: eq, to, whole });
    }
    const sent = (from, to, depth = 0) => tokens.slice(from, to).some((t, k, all) => {
      if (t.type !== 'name') return false;
      if (dot(all[k - 1])) return SENT.test(t.value) || t.value === 'getRequest';
      const m = made.get(t.value);
      return !!m && (m.whole || depth < DEEP && m.from !== from && sent(m.from, m.to, depth + 1));
    });
    let unsure = false;
    for (let i = a; i < b; i++) {
      if (!isName(tokens[i], 'if') || !isPunct(tokens[i + 1], '(')) continue;
      const shut = closing(tokens, i + 1);
      const k = isPunct(tokens[shut + 1], '{') ? shut + 2 : shut + 1;
      if (!isName(tokens[k], 'return') || !isName(tokens[k + 1], 'true')) continue;
      // A mark on the route, which marksRead() follows.
      const cond = tokens.slice(i + 2, shut);
      const from = (name) => { const m = made.get(name); return m ? tokens.slice(m.from, m.to) : []; };
      if ([...cond, ...cond.flatMap((t) => (t.type === 'name' ? from(t.value) : []))].some((t) => t.type === 'name' && /reflector/i.test(t.value))) continue;
      const chain = this.nameAt(ctx, i + 2 + (isPunct(cond[0], '!') ? 1 : 0));
      const alone = cond.length === 2 * chain.length - 1 + (isPunct(cond[0], '!') ? 1 : 0);
      if (isPunct(cond[0], '!') && alone && chain.length === 1 && made.get(chain[0])?.whole) continue;
      const missing = cond.some((t, k) => isPunct(t, '!') || t.type === 'punct' && ['==', '==='].includes(t.value) && (isName(cond[k + 1], ['null', 'undefined']) || cond[k + 1]?.type === 'str' && cond[k + 1].value === '' || cond[k + 1]?.type === 'num' && String(cond[k + 1].value) === '0'));
      if (missing && sent(i + 2, shut)) return true;
      // if (session) return true: the one it was looking for is there.
      if (!missing && alone && (isUser(tokens.slice(a, b), chain) || from(chain[0]).some((t) => t.type === 'name' && /^(?:getSession|verify(?:Async|\w*Token))$/.test(t.value)))) continue;
      unsure = true;
    }
    return unsure ? null : false;
  }

  // The marks a guard looks for on a route: if (isPublic) return true lets
  // it past, if (!roles) return true leaves every route without one alone.
  marksRead(ctx, [a, b]) {
    const { tokens } = ctx;
    const opened = [];
    const asked = [];
    const yes = (i) => { let k = i; if (isPunct(tokens[k], '{')) k++; return isName(tokens[k], 'return') && isName(tokens[k + 1], 'true'); };
    for (const c of callsIn(tokens, a, b)) {
      if (!/^get(?:AllAndOverride|AllAndMerge|All)?$/.test(c.name) || !c.chain.some((n) => /reflector/i.test(n ?? ''))) continue;
      const [first] = parts(tokens, ...c.args);
      const key = first ? this.keyOf(ctx, first) : null;
      if (!key) continue;
      let start = c.start;
      if (isName(tokens[start - 1], 'await')) start--;
      // if (this.reflector.get(KEY, ...)) return true
      if (isPunct(tokens[start - 1], '(') && isName(tokens[start - 2], 'if')) { if (yes(closing(tokens, start - 1) + 1)) opened.push(key); continue; }
      if (isPunct(tokens[start - 1], '!') && isPunct(tokens[start - 2], '(') && isName(tokens[start - 3], 'if')) { if (yes(closing(tokens, start - 2) + 1)) asked.push(key); continue; }
      if (!isPunct(tokens[start - 1], '=')) continue;
      let n = start - 2;
      if (tokens[n]?.type !== 'name') continue;
      while (n > a && !isName(tokens[n - 1], ['const', 'let', 'var']) && n > start - 12) n--;
      const held = tokens[n].value;
      for (let k = c.args[1]; k < b; k++) {
        if (!isName(tokens[k], 'if') || !isPunct(tokens[k + 1], '(')) continue;
        const shut = closing(tokens, k + 1);
        if (!yes(shut + 1)) continue;
        for (let q = k + 2; q < shut; q++) if (isName(tokens[q], held) && !dot(tokens[q - 1])) { (isPunct(tokens[q - 1], '!') && !isPunct(tokens[q - 2], '!') ? asked : opened).push(key); break; }
      }
    }
    return { opened, asked };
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
      for (const m of cls.methods) if (m.fixed) ranges.push(m.body); else if (m.name === 'configure') out.middleware.push({ ctx, range: m.body });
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
            out.guards.push(use ? this.guard(ctx, use) : { name: `the guard given at ${whereOf(ctx, k)}`, is: 'unknown', opened: [], asked: [] });
          }
          if (isName(ctx.tokens[k], 'RouterModule') && isName(ctx.tokens[k + 2], ['register', 'forRoutes']) && isPunct(ctx.tokens[k + 3], '(')) this.placed(ctx, k + 4, '', out.paths);
        }
      }
    }
    return out;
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
        const setup = [{ ctx, range: [0, tokens.length - 1] }];
        const direct = this.moduleAt(ctx, first);
        if (direct) { out.push({ file, module: direct, setup }); continue; }
        // createApp(module, configure): the module is what each caller gives.
        const from = this.callers(ctx, c.at, first);
        for (const f of from) out.push({ file: f.ctx.file, module: f.module, setup: [...setup, { ctx: f.ctx, range: [0, f.ctx.tokens.length - 1] }] });
        if (!from.length) this.gaps.push({ file, line: tokens[c.at].line, why: 'the module this app is made from was not found' });
      }
    }
    return out;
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
    const out = { prefix: [''], exclude: [], uri: null, guards: [], why: null };
    const seen = new Set();
    for (const s of app.setup) for (const { ctx, range } of this.follow.reach(s.ctx, s.range).bodies) {
      const { tokens } = ctx;
      for (const c of callsIn(tokens, ...range)) {
        const id = whereOf(ctx, c.at) + tokens[c.at].column;
        if (!['setGlobalPrefix', 'enableVersioning', 'useGlobalGuards'].includes(c.name) || seen.has(id)) continue;
        seen.add(id);
        const args = parts(tokens, ...c.args);
        if (c.name === 'useGlobalGuards') out.guards.push(...args.map((a) => this.guard(ctx, a)));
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
        const asks = parts(tokens, ...c.args).some((p) => {
          const cls = this.classAt(this.follow.target(ctx, { chain: this.nameAt(ctx, p[0]) }));
          const use = cls?.methods.find((m) => m.name === 'use');
          if (!use) return false;
          const bodies = this.follow.reach(cls.ctx, use.range, { ctx: cls.ctx, range: cls.range, cls: true }).bodies.map((b) => b.ctx.tokens.slice(b.range[0], b.range[1] + 1)).flat();
          return bodies.some((t) => isName(t, 'throw') || t.type === 'num' && ['401', '403'].includes(String(t.value))) && bodies.some((t) => ['name', 'str'].includes(t.type) && /^(?:authorization|cookies?|session|getSession|verifyAsync)$|jwt/i.test(t.value));
        });
        if (!asks) continue;
        const rule = { not: [], on: [], classes: [], unread: null };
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
    for (const app of this.apps()) {
      const tree = this.tree(app.module);
      const set = this.settings(app);
      const before = this.middleware(tree.middleware);
      for (const [id, { cls, module }] of tree.controllers) {
        const marks = this.marks(cls.marks);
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
            const why = !bases ? `the path of its controller at ${whereOf(cls.ctx, cls.at)} was not read` : !paths ? 'its path was not read' : set.why ?? (set.uri && (version === null || version === undefined && set.uri.first === null && set.uri.said) ? 'its version was not read' : under === null ? 'the path its module is put on was not read' : null);
            if (why) { const path = joined('', joined(bases?.[0] ?? '', paths?.[0] ?? '')); lost.set(`${file}:${line}:${row.method}`, { ...row, path, signedIn: false, own: 0, why }); continue; }
            const versions = set.uri ? (version ?? set.uri.first ?? ['']).map((v) => (v === '' ? '' : `${set.uri.lead}${v}`)) : [''];
            const guards = [...set.guards, ...tree.guards, ...[...marks, ...on].filter((x) => x.name === 'UseGuards').flatMap((x) => x.args.flatMap((a) => this.each(x.ctx, a)).map((g) => this.guard(g.ctx, g.range)))];
            const keys = this.keys([...marks, ...on]);
            const stands = guards.filter((g) => !g.opened.some((k) => keys.has(k)) && (!g.asked.length || g.asked.some((k) => keys.has(k))));
            for (const b of bases) for (const p of paths) for (const v of versions) {
              const plain = joined('', joined(under, joined(b, p)));
              const out = set.exclude.some((x) => (!x.method || x.method === 'ALL' || x.method === row.method) && matches(x.path, plain));
              for (const lead of set.prefix) {
                const path = joined('', joined(out ? '' : lead, joined(v, plain)));
                const behind = before.filter((r) => !r.not.some((x) => (!x.method || x.method === 'ALL' || x.method === row.method) && [plain, path].some((q) => matches(x.path, q))) && (r.classes.includes(id) || r.on.some((x) => (!x.method || x.method === 'ALL' || x.method === row.method) && [plain, path].some((q) => matches(x.path, q)))));
                const signedIn = behind.some((r) => !r.unread) || stands.some((g) => g.is === 'caller');
                const limit = !on.concat(marks).some((x) => x.name === 'SkipThrottle') && stands.some((g) => g.limit === 'sure') ? 'sure' : stands.some((g) => g.limit) ? 'maybe' : null;
                const asksAdmin = [...m.marks, ...cls.marks].some((d) => d.args.some(([x, y]) => d.ctx.tokens.slice(x, y + 1).some((t) => ['name', 'str'].includes(t.type) && /admin|staff/i.test(t.value))) && !d.chain.some((w) => /^(?:Controller|Api|Get|Post|Put|Patch|Delete)/.test(w)));
                const ofNest = /^(?:Controller|Api|Get|Post|Put|Patch|Delete|All|Head|Options|Http|Header|Version|Render|Redirect|Sse|Use(?:Pipes|Interceptors|Filters))/;
                const words = [...m.marks, ...cls.marks].filter((d) => !ofNest.test(d.chain.at(-1))).flatMap((d) => (d.chain.at(-1) === 'UseGuards' ? d.args.flatMap(([x, y]) => d.ctx.tokens.slice(x, y + 1).filter((t) => t.type === 'name').map((t) => t.value)) : [d.chain.at(-1)]))
                  .filter((w) => !stands.some((g) => g.is === 'caller' && g.name === w));
                const unsure = signedIn ? [] : [...stands.filter((g) => g.is === 'unknown').map((g) => g.name), ...behind.map((r) => r.unread)];
                routes.set(`${file}:${line}:${row.method} ${path}`, { ...row, path, signedIn, own: stands.length, ...(unsure.length ? { unsure } : {}), ...(limit ? { limit } : {}), ...(asksAdmin ? { admin: true } : {}), ...(limit === 'sure' ? { throttle: [[on, m.marks], [marks, cls.marks]].map(([l, own]) => { const of = l.filter((d) => d.name === 'Throttle'); return of.length > own.filter((d) => d.chain.at(-1) === 'Throttle').length ? [UNTOLD] : of; }).find((l) => l.length) ?? null } : {}), ...(words.length ? { marks: words } : {}), ...(signedIn ? {} : stands.some((g) => g.is === 'key') ? { behind: 'key' } : unsure.length ? { behind: 'unread' } : {}) });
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
