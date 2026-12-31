// What becomes of a stranger at a guard: its code is walked as it runs for
// somebody who is not signed in, who may send nothing or anything they like.
// Every way through it is walked, one after another. { is: 'out' where each
// turns them away, 'in' where whoever sends nothing is let by, 'unsure' where
// that hangs on something not read or on what they say of themselves, by: what turned them away ('person', 'key',
// 'other') }. Nothing of the project is run.
//
// Words are no proof: a guard that names a token and throws somewhere may still
// let by whoever sends none.

import { parseText } from './parse.js';
import { jsFiles } from './routes.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decode } from './isolate.js';

const RUNS = 300;
const STEPS = 6000;
const DEEP = 10;

const programs = new WeakMap();
const programOf = (ctx) => {
  if (!programs.has(ctx)) { let p = null; try { p = parseText(ctx.file, ctx.text); } catch { p = null; } programs.set(ctx, p); }
  return programs.get(ctx);
};
const FUNCTION = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod|ClassPrivateMethod)$/;
// The function whose parameters or body begin at an offset of the file.
const functionAt = (ctx, offset, end) => {
  let best = null;
  const todo = [programOf(ctx)];
  while (todo.length) {
    const n = todo.pop();
    if (!n || typeof n !== 'object') continue;
    if (Array.isArray(n)) { todo.push(...n); continue; }
    if (typeof n.type !== 'string' || n.start > offset || n.end < end) continue;
    if (FUNCTION.test(n.type) && n.body.start >= offset && (!best || n.start >= best.start)) best = n;
    for (const [k, v] of Object.entries(n)) if (v && typeof v === 'object' && k !== 'loc' && !/omments$/.test(k)) todo.push(v);
  }
  return best;
};

// ['GET', 'HEAD'] or a Set of such, where that is all there is.
const constants = (tokens, [a, b]) => {
  let k = a;
  if (tokens[k]?.value === 'new') { if (tokens[k + 1]?.value !== 'Set') return null; while (k <= b && tokens[k].value !== '(') k++; k++; }
  if (tokens[k]?.value !== '[') return null;
  const out = [];
  for (k++; k <= b && tokens[k].value !== ']'; k++) if (tokens[k].type === 'str') out.push(tokens[k].value); else if (tokens[k].value !== ',') return null;
  return k <= b && out.length ? out : null;
};

class Thrown { constructor(value) { this.value = value; } }
class Returned { constructor(value) { this.value = value; } }
class Cut {}
const LEFT = { break: true };

const is = (v) => ({ k: 'const', v });
const NONE = is(undefined);
const thing = (more = {}) => ({ k: 'thing', ...more });
const unknown = (more = {}) => ({ k: 'unknown', ...more });
// What the request was asked for, whether it was sent or not.
const ofSender = (v) => v?.k === 'sent' || v?.key !== undefined && v.k === 'const';
const fields = (o) => [o].flat().flatMap((v) => (v?.k === 'obj' ? [...v.props.values()].flatMap(fields) : v?.k === 'list' ? v.all.flatMap(fields) : [v]));

const SENT = /^(?:headers?|cookies|query|body|params|rawHeaders)$/;
const PERSON = /^(?:user|auth|account|session|principal|identity|currentUser|authUser|member|customer|userId|uid)$/i;
const SECRET = /secret|api_?-?keys?|shared_?key|password|(?:^|_)(?:token|key)$|(?:Token|Key)$/i;
const VERIFY = /^(?:jwtVerify|verify(?:Async|(?:\w*(?:Token|Jwt|JWT|Session|Bearer|Auth|Cookie))?)|introspect(?:Token)?|authenticate(?:Request|Token)?)$/;
const JWT = /jwt|jose|jsonwebtoken/i;
const SESSION = /^(?:getSession|getServerSession|validateSession\w*|getToken|getUser|getAuth|getCurrentUser)$/;
const DECODE = /^(?:decode\w*|jwtDecode|jwt_decode|decodeJwt|parse|atob|from|toString|decodeURIComponent)$/;
const OTHER = /captcha|turnstile|csrf|xsrf|otp|hook|hmac|signature/i;
const HASH = /^(?:createHash|createHmac|sha\d+\w*|md5|hash\w*)$/i;
const LOOKUP = /^(?:find\w*|get\w*|query\w*|lookup\w*|load\w*|fetch\w*|hget|one|oneOrNone)$/;
const BY_SECRET = /token|session|hash|secret|key|sid|jti/i;
const TEXT = /^(?:trim|split|slice|substring|substr|replace(?:All)?|toLowerCase|toUpperCase|at|pop|shift|normalize|concat|padEnd|padStart|toString|join|map|filter|update|digest)$/;
const HUSH = /^(?:log(?:[A-Z]\w*)?|debug|info|warn|error|verbose|trace|fatal|set\w*Context|setHeader|header|emit|next)$/;

class Run {
  constructor(walk, choices, marks) { Object.assign(this, { walk, choices, marks, at: 0, sure: true, by: new Set(), steps: 0, depth: 0, sends: new Map(), kept: new Map(), passed: false, trying: 0, unrun: false, named: false, odd: false, word: false }); }

  // One of n ways on; sure: the stranger picks it, or the code always may.
  choose(n, sure) {
    if (this.at === this.choices.length) this.choices.push({ way: 0, of: n });
    if (!sure) this.sure = false;
    return this.choices[this.at++].way;
  }

  tick() { if (++this.steps > STEPS) throw new Cut(); }

  sent(key) {
    if (!this.sends.has(key)) this.sends.set(key, this.choose(2, true) ? { k: 'sent', key } : { ...NONE, key });
    const v = this.sends.get(key);
    if (v.k === 'sent') this.named = true;
    return v;
  }

  truth(v) {
    if (v.k === 'const') return !!v.v;
    if (this.odd && ['sent', 'bag'].includes(v.k)) this.word = true;
    if (v.k !== 'unknown') return true;
    return (v.truth ??= this.choose(2, false) === 0);
  }

  // Whether two values are the same.
  equal(a, b, loose) {
    if (a === b) return true;
    if (a.k === 'const' && b.k === 'const') return loose ? a.v == b.v : a.v === b.v; // eslint-disable-line eqeqeq
    if (b.k === 'sent' || b.k === 'secret' && a.k !== 'sent') [a, b] = [b, a];
    if (a.k === 'sent') {
      if (b.k === 'secret') { this.by.add('key'); return false; }
      if (b.k === 'const') {
        if (b.v === null || b.v === undefined || b.v === '') return false;
        // What stands in the code, whoever reads it can send.
        if (a.said === undefined) { if (a.not?.has(b.v)) return false; if (this.choose(2, true)) a.said = b.v; else (a.not ??= new Set()).add(b.v); }
        return a.said === b.v;
      }
      return this.choose(2, b.k === 'sent') === 0;
    }
    if (a.k === 'secret' && b.k === 'const' && b.v === undefined) this.by.add('key');
    const nothing = [a, b].find((v) => v.k === 'const' && (v.v === null || v.v === undefined));
    const other = nothing === a ? b : a;
    if (nothing) return other.k === 'unknown' ? !this.truth(other) : false;
    if (a.mark && b.k === 'const' && b.v === true || b.mark && a.k === 'const' && a.v === true) return true;
    return this.choose(2, false) === 0;
  }

  get(on, key) {
    if (on.k === 'const') {
      if (on.v === null || on.v === undefined) throw new Thrown(thing());
      return typeof on.v === 'string' && key === 'length' ? is(on.v.length) : unknown();
    }
    if (on.k === 'req') {
      if (this.kept.has(key)) return this.kept.get(key);
      if (key === 'raw' || key === 'req' || key === 'request') return on;
      if (key === 'signedCookies') return { k: 'server' };
      if (key !== null && SENT.test(key)) return { k: 'bag', key };
      if (key === 'session') return { k: 'server' };
      if (key !== null && PERSON.test(key)) { this.by.add('person'); return NONE; }
      if (key === 'method') { this.marks.method.asked = true; if (this.marks.method.is) return is(this.marks.method.is); }
      if (key !== null && this.walk.sets(key, this.file)) return NONE;
      return this.memo(on, key);
    }
    // What the server keeps for a visitor holds nothing of a person yet.
    if (on.k === 'server') { this.by.add('person'); return this.kept.get(`session.${key}`) ?? NONE; }
    if (on.k === 'bag') return this.sent(`${on.key}.${key ?? '?'}`.toLowerCase());
    if (on.k === 'sent') return key === 'length' ? thing() : this.sent(`${on.key}/${key ?? '?'}`);
    if (on.k === 'secret') return on;
    if (on.k === 'obj') return on.props.get(key) ?? (on.open || key === null ? unknown() : NONE);
    if (on.k === 'list') return typeof key === 'number' ? on.all[key] ?? NONE : key === 'length' ? is(on.all.length) : unknown();
    return this.memo(on, key);
  }

  // What was not read is the same each time it is asked for.
  memo(on, key) {
    on.had ??= new Map();
    const at = key ?? Symbol('any');
    if (!on.had.has(at)) on.had.set(at, typeof key === 'string' && SECRET.test(key) && (on.chain || on.k === 'env') ? { k: 'secret' } : unknown(on.chain && typeof key === 'string' ? { chain: [...on.chain, key], frame: on.frame } : {}));
    return on.had.get(at);
  }

  put(on, key, v) {
    if (on.k === 'req') this.kept.set(key, v);
    else if (on.k === 'server') this.kept.set(`session.${key}`, v);
    else if (on.k === 'obj') on.props.set(key, v);
    else if (on.had) on.had.set(key, v);
    else on.had = new Map([[key, v]]);
  }

  look(scope, name) {
    for (let s = scope; s; s = s.up) if (s.vars.has(name)) return s.vars.get(name);
    if (name === 'undefined') return NONE;
    if (name === 'process') return { k: 'process' };
    const { frame } = scope;
    const def = frame.ctx.tokens && this.walk.follow.define(frame.ctx, name);
    if (def?.range) {
      const { tokens } = def.ctx;
      const [a, b] = def.range;
      if (a === b && ['str', 'num'].includes(tokens[a].type)) return is(tokens[a].type === 'num' ? Number(tokens[a].value) : tokens[a].value);
      if (a === b && ['true', 'false', 'null'].includes(tokens[a].value)) return is({ true: true, false: false, null: null }[tokens[a].value]);
    }
    const list = def?.range && constants(def.ctx.tokens, def.range);
    if (list) return { k: 'list', all: list.map(is) };
    const known = (this.names ??= new Map());
    const id = `${frame.ctx.file}\0${name}`;
    if (!known.has(id)) known.set(id, SECRET.test(name) && !def?.ext && !def?.cls && !/\(/.test(def?.range ? def.ctx.tokens.slice(def.range[0], def.range[1] + 1).map((t) => t.value).join('') : '') ? { k: 'secret', chain: [name], frame } : unknown({ chain: [name], frame, truth: def ? true : undefined }));
    return known.get(id);
  }

  assign(scope, target, v, declare = false) {
    this.tick();
    switch (target?.type) {
      case 'Identifier': {
        let s = scope;
        if (!declare) while (s && !s.vars.has(target.name)) s = s.up;
        (s ?? scope).vars.set(target.name, v);
        return;
      }
      case 'MemberExpression': this.put(this.eval(scope, target.object), this.key(scope, target), v); return;
      case 'AssignmentPattern': this.assign(scope, target.left, v.k === 'const' && v.v === undefined ? this.eval(scope, target.right) : v, declare); return;
      case 'ObjectPattern':
        if (v.k === 'const' && (v.v === null || v.v === undefined)) throw new Thrown(thing());
        for (const p of target.properties) if (p.type === 'RestElement') this.assign(scope, p.argument, v, declare); else this.assign(scope, p.value, this.get(v, this.key(scope, { property: p.key, computed: p.computed })), declare);
        return;
      case 'ArrayPattern':
        if (v.k === 'const' && (v.v === null || v.v === undefined)) throw new Thrown(thing());
        target.elements.forEach((e, i) => { if (e) this.assign(scope, e.type === 'RestElement' ? e.argument : e, this.get(v, i), declare); });
        return;
      case 'TSParameterProperty': this.assign(scope, target.parameter, v, declare); return;
      case 'RestElement': this.assign(scope, target.argument, unknown(), declare); return;
      default: if (/^TS/.test(target?.type ?? '')) this.assign(scope, target.expression, v, declare); else this.sure = false;
    }
  }

  key(scope, { property, computed }) {
    if (!computed) return property.name ?? property.value ?? property.id?.name ?? null;
    const v = this.eval(scope, property);
    return v.k === 'const' && ['string', 'number'].includes(typeof v.v) ? v.v : null;
  }

  // The names a callee is written with, this among them, or null.
  chain(n) {
    if (n.type === 'Identifier') return [n.name];
    if (n.type === 'ThisExpression') return ['this'];
    if (n.type === 'Super') return ['super'];
    if (/^TS(?:NonNull|As)Expression$/.test(n.type)) return this.chain(n.expression);
    if (!/MemberExpression$/.test(n.type) || n.computed) return null;
    const on = this.chain(n.object);
    return on && n.property.name ? [...on, n.property.name] : null;
  }

  invoke(fn, args, within = fn.scope.frame.within) {
    if (++this.depth > DEEP) throw new Cut();
    const frame = { ctx: fn.scope.frame.ctx, within, cls: fn.scope.frame.cls };
    const scope = { up: fn.scope.vars.size || fn.scope.up ? fn.scope : null, vars: new Map(), frame };
    try {
      fn.node.params.forEach((p, i) => this.assign(scope, p, args[i] ?? NONE, true));
      if (fn.node.body.type !== 'BlockStatement') return this.eval(scope, fn.node.body);
      this.block(scope, fn.node.body.body);
      return NONE;
    } catch (e) {
      if (e instanceof Returned) return e.value;
      throw e;
    } finally { this.depth--; }
  }

  call(scope, n) {
    const { callee } = n;
    const chain = this.chain(callee);
    const name = chain?.at(-1) ?? callee.property?.name ?? null;
    const { frame } = scope;
    const args = () => n.arguments.flatMap((a) => (a.type === 'SpreadElement' ? [this.eval(scope, a.argument)] : [this.eval(scope, a)]));
    if (chain?.[0] === 'super') return this.walk.base(this, frame, name, args());
    // A promise that fails goes to its catch, else to its then.
    if (/MemberExpression$/.test(callee.type) && ['then', 'catch', 'finally'].includes(name)) {
      let v;
      try { v = this.eval(scope, callee.object); } catch (e) {
        if (!(e instanceof Thrown) || name === 'finally' || name === 'then' && !n.arguments[1]) throw e;
        return this.apply(this.eval(scope, n.arguments[name === 'then' ? 1 : 0]), [e.value]);
      }
      return name === 'then' ? this.apply(this.eval(scope, n.arguments[0]), [v]) : v;
    }
    const on = /MemberExpression$/.test(callee.type) ? this.eval(scope, callee.object) : null;
    if (on?.k === 'const' && (on.v === null || on.v === undefined)) { if (n.optional || callee.optional) return NONE; throw new Thrown(thing()); }
    const direct = on ? on.had?.get(name) : chain?.length === 1 ? this.look(scope, chain[0]) : this.eval(scope, callee);
    if (direct && ['fn', 'next'].includes(direct.k)) return this.apply(direct, args());
    if (on?.k === 'execution') {
      if (name === 'getRequest' || name === 'getArgByIndex' && n.arguments[0]?.value === 0) return this.request;
      if (name === 'getType') return is('http');
      return name === 'switchToHttp' ? on : thing();
    }
    if (chain?.some((c) => /reflector/i.test(c)) && /^get/.test(name)) { const key = n.arguments[0] && this.walk.keyOf(frame.ctx, n.arguments[0]); if (key === null || key === undefined) return unknown(); this.marks.seen.add(key); return this.marks.on.has(key) ? unknown({ truth: true, mark: true }) : NONE; }
    if (on?.k === 'req') {
      if (/^is(?:Una|A)uthenticated$/.test(name)) { this.by.add('person'); return is(name === 'isUnauthenticated'); }
      if (['get', 'header'].includes(name)) { const v = args()[0]; return this.sent(`headers.${v?.k === 'const' ? v.v : '?'}`.toLowerCase()); }
    }
    if (on?.k === 'const' && typeof on.v === 'string' && /^to(?:Lower|Upper)Case$|^trim$/.test(name ?? '')) return is(on.v[name]());
    if (on?.k === 'list' && ['includes', 'has'].includes(name) && on.all.every((v) => v.k === 'const')) { const [v] = args(); if (v?.k === 'const') return is(on.all.some((x) => x.v === v.v)); }
    // A pattern the sender's word fits or not: what it takes out of it is their word still.
    if (on && ['exec', 'test'].includes(name) && (on.k === 'pattern' || /(?:re|regexp?|pattern)$|^[A-Z_\d]+$/i.test(chain?.at(-2) ?? '')) || on?.k === 'sent' && name === 'match') {
      const v = name === 'match' ? (args(), on) : args()[0] ?? NONE;
      if (v.k === 'sent' || v.k === 'const' && !v.v) {
        const fits = v.k === 'sent' && this.choose(2, true) === 0;
        return name === 'test' ? is(fits) : fits ? { k: 'sent', key: v.key } : is(null);
      }
    }
    if (on?.k === 'sent' || on?.k === 'secret') { const given = args(); return TEXT.test(name ?? '') ? on : on.k === 'sent' ? (this.memo(on, `${name}(${given.map((g) => g.v)})`).truth ??= this.choose(2, true) === 0, this.memo(on, `${name}(${given.map((g) => g.v)})`)) : this.guess(chain, name, given); }
    if (on?.k === 'const' && typeof on.v === 'string' && TEXT.test(name ?? '')) { args(); return on.v ? unknown({ truth: true }) : is(''); }
    // A function of the project: what it does is walked.
    const from = chain && !(chain.length === 1 && this.local(scope, chain[0]));
    const def = from ? this.walk.follow.target(frame.ctx, { chain }, frame.within) ?? (chain[0] === 'this' && chain.length === 2 ? this.walk.inherited(frame.within, chain[1]) : null) : null;
    if (def?.range && !def.cls) {
      const fn = this.walk.code(def);
      if (fn) return this.invoke(fn, args(), def.within ?? null);
    }
    return this.guess(chain ?? [name], name, args(), def?.ext, n);
  }

  local(scope, name) { for (let s = scope; s; s = s.up) if (s.vars.has(name)) return true; return false; }

  apply(fn, args) {
    if (fn.k === 'fn') return this.invoke(fn, args);
    if (fn.k === 'next') { if (!args[0] || args[0].k === 'const' && !args[0].v) this.passed = true; return NONE; }
    return unknown();
  }

  // Code that is not here, by what such a call is for.
  guess(chain, name, args, ext) {
    const all = chain.filter(Boolean).join('.');
    const given = fields(args);
    const sent = given.some((v) => ofSender(v) || v?.k === 'bag' || v?.k === 'req');
    const back = args.at(-1)?.k === 'fn' ? args.at(-1) : null;
    if (!name) return unknown();
    if (/^(?:console|logger)$|(?:^|\.)(?:logger|log)\./i.test(all) || /^(?:this\.)?logger\./i.test(all) || chain[0] === 'console') return NONE;
    if (name === 'Boolean') return is(this.truth(args[0] ?? NONE));
    if (name === 'String') return args[0] ?? NONE;
    if (/^(?:timingSafeEqual|compare(?:Sync)?|safeCompare)$/.test(name)) { this.by.add('key'); return is(false); }
    if ((HASH.test(name) || name === 'update' && (chain.length < 2 || HASH.test(chain.at(-2)))) && given.some((v) => v?.k === 'sent')) return given.find((v) => v.k === 'sent');
    // A schema that is given nothing says no.
    if (name === 'safeParse' && args[0]?.k === 'const' && (args[0].v === null || args[0].v === undefined)) return { k: 'obj', props: new Map([['success', is(false)], ['data', NONE]]), open: true };
    if (DECODE.test(name) && !SESSION.test(name)) return given.find((v) => v?.k === 'sent') ?? unknown();
    if (OTHER.test(all)) { this.by.add('other'); return is(false); }
    if (VERIFY.test(name)) {
      this.by.add(/key/i.test(all) ? 'key' : 'person');
      if (back) return this.apply(back, [thing(), NONE]);
      // It throws, as such calls do and as the try around it expects, or says
      // that there is nobody. The second is only held against the guard where
      // it then takes the sender's word.
      if (!this.choose(2, true)) throw new Thrown(thing());
      if (name === 'verifyAsync' || name === 'jwtVerify' || JWT.test(`${all} ${ext ?? ''}`) || this.trying) this.odd = true; else this.sure = false;
      return is(null);
    }
    if (sent && !/^next-auth/.test(ext ?? '') && /token|bearer|credential|cookie|header/i.test(name)) return this.sent(`${all}()`);
    if (SESSION.test(name)) { this.by.add('person'); return is(null); }
    if (/^(?:get|getOrThrow)$/.test(name) && /config|env/i.test(all)) return args[0]?.k === 'const' && SECRET.test(String(args[0].v)) ? { k: 'secret' } : unknown();
    if (LOOKUP.test(name) && sent) {
      const by = args.flatMap((v) => (v?.k === 'obj' ? [...v.props.entries()].flatMap(([k, x]) => (x?.k === 'obj' ? [...x.props.entries()] : [[k, x]])) : [])).filter(([, v]) => ofSender(v)).map(([k]) => k);
      const key = [...by, ...given.filter(ofSender).map((v) => v.key), name];
      // Nobody can name a token that was not given to them; an id they can.
      if (by.length ? by.every((k) => BY_SECRET.test(k)) : key.some((k) => BY_SECRET.test(k) || /authorization|cookies/.test(k))) { this.by.add(/key/i.test(key.join()) && !/session|token/i.test(key.join()) ? 'key' : 'person'); return is(null); }
    }
    // It may refuse them, or believe them.
    if (!HUSH.test(name) && (sent || given.some((v) => v?.k === 'execution'))) { this.sure = false; if (this.odd) this.word = true; }
    if (given.some((v) => v?.k === 'fn')) this.unrun = true;
    // Handed next, it goes on where it pleases.
    if (given.some((v) => v?.k === 'next')) { this.sure = false; this.passed = true; }
    if (this.trying && !HUSH.test(name) && this.choose(2, false)) throw new Thrown(thing());
    return unknown();
  }

  eval(scope, n) {
    this.tick();
    if (!n) return NONE;
    switch (n.type) {
      case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': return is(n.value);
      case 'NullLiteral': return is(null);
      case 'RegExpLiteral': return { k: 'pattern' };
      case 'Identifier': return this.look(scope, n.name);
      case 'ThisExpression': return (scope.frame.self ??= thing({ chain: ['this'], frame: scope.frame }));
      case 'AwaitExpression': case 'ParenthesizedExpression': return this.eval(scope, n.argument ?? n.expression);
      case 'TSAsExpression': case 'TSNonNullExpression': case 'TSSatisfiesExpression': case 'TSTypeAssertion': case 'TypeCastExpression': case 'TSInstantiationExpression': return this.eval(scope, n.expression);
      case 'ArrowFunctionExpression': case 'FunctionExpression': return { k: 'fn', node: n, scope };
      case 'NewExpression': { const given = n.arguments.map((a) => this.eval(scope, a.type === 'SpreadElement' ? a.argument : a)); if (given.some((v) => v.k === 'fn')) { this.sure = false; this.unrun = true; return unknown(); } return /^(?:Set|Array)$/.test(n.callee.name ?? '') && given[0]?.k === 'list' ? given[0] : thing(); }
      case 'SequenceExpression': return n.expressions.map((e) => this.eval(scope, e)).at(-1);
      case 'TemplateLiteral': {
        const parts = n.expressions.map((e) => this.eval(scope, e));
        if (!parts.length) return is(n.quasis[0].value.cooked);
        return parts.find((p) => p.k === 'sent') ?? parts.find((p) => p.k === 'secret') ?? (parts.every((p) => p.k === 'const') ? is(n.quasis.map((q, i) => q.value.cooked + (i < parts.length ? String(parts[i].v) : '')).join('')) : unknown({ truth: true }));
      }
      case 'ArrayExpression': return { k: 'list', all: n.elements.map((e) => (e?.type === 'SpreadElement' ? this.eval(scope, e.argument) : this.eval(scope, e))) };
      case 'ObjectExpression': {
        const o = { k: 'obj', props: new Map() };
        for (const p of n.properties) if (p.type === 'SpreadElement') { this.eval(scope, p.argument); o.open = true; } else o.props.set(this.key(scope, { property: p.key, computed: p.computed }), p.type === 'ObjectMethod' ? { k: 'fn', node: p, scope } : this.eval(scope, p.value));
        return o;
      }
      case 'UnaryExpression': {
        const v = this.eval(scope, n.argument);
        if (n.operator === '!') return is(!this.truth(v));
        if (n.operator === 'typeof') return v.k === 'const' ? is(typeof v.v) : v.k === 'sent' ? is('string') : unknown({ truth: true });
        return n.operator === 'void' ? NONE : v.k === 'const' && n.operator === '-' ? is(-v.v) : unknown();
      }
      case 'LogicalExpression': {
        const left = this.eval(scope, n.left);
        if (n.operator === '??') return left.k === 'const' ? (left.v ?? undefined) === undefined ? this.eval(scope, n.right) : left : left.k === 'unknown' && !this.truth(left) ? this.eval(scope, n.right) : left;
        return this.truth(left) === (n.operator === '&&') ? this.eval(scope, n.right) : left;
      }
      case 'ConditionalExpression': return this.eval(scope, this.truth(this.eval(scope, n.test)) ? n.consequent : n.alternate);
      case 'BinaryExpression': {
        const [a, b] = [this.eval(scope, n.left), this.eval(scope, n.right)];
        if (['===', '==', '!==', '!='].includes(n.operator)) return is(this.equal(a, b, n.operator.length === 2) === (n.operator[0] === '='));
        if (n.operator === '+') return [a, b].find((v) => v.k === 'sent') ?? [a, b].find((v) => v.k === 'secret') ?? (a.k === 'const' && b.k === 'const' ? is(a.v + b.v) : unknown());
        // How long or how old what they send is, they choose.
        return [a, b].some((v) => v.k === 'sent') && [a, b].every((v) => ['sent', 'const'].includes(v.k)) ? is(this.choose(2, true) === 0) : unknown();
      }
      case 'AssignmentExpression': {
        if (n.operator === '=') { const v = this.eval(scope, n.right); this.assign(scope, n.left, v); return v; }
        const was = this.eval(scope, n.left);
        if (['??=', '||=', '&&='].includes(n.operator)) {
          if (n.operator === '&&=' ? !this.truth(was) : n.operator === '||=' ? this.truth(was) : !(was.k === 'const' && (was.v === null || was.v === undefined))) return was;
          const v = this.eval(scope, n.right);
          this.assign(scope, n.left, v);
          return v;
        }
        this.eval(scope, n.right);
        const v = unknown();
        this.assign(scope, n.left, v);
        return v;
      }
      case 'MemberExpression': case 'OptionalMemberExpression': {
        const on = this.eval(scope, n.object);
        if (on.k === 'const' && (on.v === null || on.v === undefined) && (n.optional || n.type === 'OptionalMemberExpression')) return NONE;
        if (on.k === 'process') return { k: 'env', chain: null };
        return this.get(on, this.key(scope, n));
      }
      case 'CallExpression': case 'OptionalCallExpression': return this.call(scope, n);
      default: return unknown();
    }
  }

  // Zero rounds or one: how many there are is not known.
  round(scope, n, body) {
    try { if (this.choose(2, false)) body(); } catch (e) { if (e !== LEFT) throw e; }
  }

  block(scope, list) {
    for (const n of list) if (n.type === 'FunctionDeclaration') scope.vars.set(n.id.name, { k: 'fn', node: n, scope });
    for (const n of list) this.exec(scope, n);
  }

  exec(scope, n) {
    this.tick();
    const inner = () => ({ up: scope, vars: new Map(), frame: scope.frame });
    switch (n?.type) {
      case undefined: case 'FunctionDeclaration': case 'EmptyStatement': return;
      case 'BlockStatement': this.block(inner(), n.body); return;
      case 'ExpressionStatement': this.eval(scope, n.expression); return;
      case 'VariableDeclaration': for (const d of n.declarations) this.assign(scope, d.id, d.init ? this.eval(scope, d.init) : NONE, true); return;
      case 'IfStatement': this.exec(inner(), this.truth(this.eval(scope, n.test)) ? n.consequent : n.alternate ?? undefined); return;
      case 'ReturnStatement': {
        if (!n.argument) throw new Returned(NONE);
        // What is handed on and not waited for fails past this function's own catch.
        const tries = this.trying;
        const direct = /CallExpression$/.test(n.argument.type) && tries;
        try { throw new Returned(this.eval(scope, n.argument)); } catch (e) { if (direct && e instanceof Thrown) e.late = true; throw e; }
      }
      case 'ThrowStatement': throw new Thrown(this.eval(scope, n.argument));
      case 'TryStatement': {
        this.trying++;
        let open = true;
        try { this.exec(scope, n.block); } catch (e) {
          this.trying--; open = false;
          if (!(e instanceof Thrown) || e.late || !n.handler) throw e;
          const s = inner();
          if (n.handler.param) this.assign(s, n.handler.param, e.value, true);
          this.block(s, n.handler.body.body);
        } finally {
          if (open) this.trying--;
          if (n.finalizer) this.exec(scope, n.finalizer);
        }
        return;
      }
      case 'ForStatement': { const s = inner(); if (n.init) this.exec(s, n.init.type === 'VariableDeclaration' ? n.init : { type: 'ExpressionStatement', expression: n.init }); this.round(s, n, () => this.exec(s, n.body)); return; }
      case 'ForOfStatement': case 'ForInStatement': {
        const over = this.eval(scope, n.right);
        this.round(scope, n, () => { const s = inner(); const id = n.left.type === 'VariableDeclaration' ? n.left.declarations[0].id : n.left; this.assign(s, id, over.k === 'list' && over.all.length === 1 ? over.all[0] : unknown(), true); this.exec(s, n.body); });
        return;
      }
      case 'WhileStatement': case 'DoWhileStatement': this.round(scope, n, () => this.exec(scope, n.body)); return;
      case 'SwitchStatement': {
        const v = this.eval(scope, n.discriminant);
        let on = n.cases.findIndex((c) => c.test && this.equal(v, this.eval(scope, c.test)));
        if (on < 0) on = n.cases.findIndex((c) => !c.test);
        if (on < 0) return;
        const s = inner();
        try { for (const c of n.cases.slice(on)) this.block(s, c.consequent); } catch (e) { if (e !== LEFT) throw e; }
        return;
      }
      case 'BreakStatement': case 'ContinueStatement': throw LEFT;
      default: if (!/^TS|TypeAlias|Interface/.test(n.type)) this.sure = false;
    }
  }
}

// keyOf(ctx, tokens' range): the name of a mark. baseOf(cls): { is, cls } of the
// class a guard is made from.
export class Stranger {
  constructor(follow, { keyOf, baseOf }) { Object.assign(this, { follow, keyAt: keyOf, baseOf }); }

  keyOf(ctx, node) {
    const at = ctx.tokens.findIndex((t) => t.start >= node.start);
    let end = at;
    while (ctx.tokens[end + 1] && ctx.tokens[end + 1].end <= node.end) end++;
    return at < 0 ? null : this.keyAt(ctx, [at, end]);
  }

  // Whether what is asked of the request is a mark that this file alone sets on
  // it: before it does, there is none.
  sets(key, file) {
    const root = this.follow.root;
    if (!root || !file || !/^\w+$/.test(key)) return false;
    this.marked ??= new Map();
    const id = `${file}\0${key}`;
    if (!this.marked.has(id)) {
      const set = new RegExp(`\\b(?:req|request)(?:\\s+as\\s+\\w+\\))?\\s*\\.\\s*${key}\\s*=(?!=)`);
      const any = new RegExp(`(?:\\.\\s*|\\[\\s*['"\`])${key}(?:['"\`]\\s*\\])?\\s*(?:\\?\\?|\\|\\|)?=(?!=)|(?:assign|defineProperty|decorateRequest)\\s*\\([^;]*\\b${key}\\b`);
      const elsewhere = (f) => { try { const t = decode(readFileSync(join(root, f))); return t.includes(key) && any.test(t); } catch { return true; } };
      this.marked.set(id, set.test(this.follow.at(file)?.text ?? '') && !jsFiles(root).some((f) => f !== file && elsewhere(f)));
    }
    return this.marked.get(id);
  }

  code(def) {
    const { tokens } = def.ctx;
    const [a, b] = def.range;
    const node = programOf(def.ctx) && tokens[a] ? functionAt(def.ctx, tokens[a].start, tokens[Math.min(b, tokens.length - 1)].start) : null;
    return node && { k: 'fn', node, scope: { up: null, vars: new Map(), frame: { ctx: def.ctx, within: def.within ?? null, cls: def.owner ?? def.within ?? null } } };
  }

  method(cls, name) { return cls && this.follow.member(cls, name); }

  // A method that a class has from one it is made from.
  inherited(cls, name) {
    for (let of = cls && this.baseOf(cls), n = 0; of?.cls && n < DEEP; of = this.baseOf(of.cls), n++) {
      const own = this.method(of.cls, name);
      if (own) return { ...own, within: cls, owner: of.cls };
    }
    return null;
  }

  // super.canActivate(context), and what passport's own does with an answer.
  base(run, frame, name, args) {
    const base = frame.cls && this.baseOf(frame.cls);
    if (!base) return unknown();
    const own = base.cls && this.method(base.cls, name);
    if (own) { const fn = this.code(own); if (fn) return run.invoke({ ...fn, scope: { ...fn.scope, frame: { ...fn.scope.frame, cls: base.cls } } }, args, frame.within); }
    if (base.cls) return this.base(run, { ...frame, cls: base.cls }, name, args);
    if (name === 'handleRequest') { if (args[1] && run.truth(args[1])) return args[1]; run.by.add('person'); throw new Thrown(thing()); }
    if (name !== 'canActivate') return unknown();
    if (base.is === 'other') return is(true);
    if (base.is !== 'caller') return unknown();
    const handle = this.method(frame.within, 'handleRequest');
    const fn = handle && this.code(handle);
    run.by.add('person');
    if (!fn) throw new Thrown(thing());
    run.invoke({ ...fn, scope: { ...fn.scope, frame: { ...fn.scope.frame, cls: frame.within } } }, [is(null), is(false), thing(), run.context, NONE], frame.within);
    return is(true);
  }

  ways(file, start, on = new Set(), method = null) {
    const out = { is: 'out', by: new Set(), seen: new Set(), method: { is: method, asked: false } };
    const choices = [];
    for (let n = 0; ; n++) {
      if (n === RUNS) return { ...out, is: out.is === 'in' ? 'in' : 'unsure' };
      const run = new Run(this, choices, { on, seen: out.seen, method: out.method });
      run.request = { k: 'req' };
      run.file = file;
      run.context = { k: 'execution' };
      let by;
      try { by = start(run); } catch (e) {
        if (e instanceof Thrown) by = run.passed;
        else if (e instanceof Cut || e instanceof RangeError) { by = true; run.sure = false; } else throw e;
      }
      if (by && !(run.odd && !run.word)) { if (run.sure && !run.named && !run.odd) out.is = 'in'; else if (out.is === 'out') out.is = 'unsure'; }
      for (const w of run.by) out.by.add(w);
      while (choices.length > run.at || choices.length && choices.at(-1).way === choices.at(-1).of - 1) choices.pop();
      if (!choices.length) return out;
      choices.at(-1).way++;
    }
  }

  guard({ ctx, range }, on, method) {
    const cls = { ctx, range, cls: true };
    const own = this.method(cls, 'canActivate');
    // One it is given by the class it is made from stands in that one's file.
    const frame = { ctx: own?.ctx ?? ctx, within: cls, cls: own?.within ?? cls };
    return this.ways(ctx.file, (run) => {
      const fn = own && this.code(own);
      const v = own ? (fn ? run.invoke({ ...fn, scope: { ...fn.scope, frame } }, [run.context], cls) : (run.sure = false, unknown())) : this.base(run, frame, 'canActivate', [run.context]);
      return run.truth(v);
    }, on, method);
  }

  // A middleware lets by whoever it calls next() for.
  middleware(def) {
    const fn = this.code(def);
    if (!fn) return { is: 'unsure', by: new Set() };
    return this.ways(def.ctx.file, (run) => { run.invoke(fn, [run.request, thing({ res: true }), { k: 'next' }], def.within ?? null); if (!run.passed && run.unrun) run.sure = false; return run.passed || run.unrun; });
  }

  // A function that is given the request and says true, or refuses.
  handler(def) {
    const fn = this.code(def);
    if (!fn) return { is: 'unsure', by: new Set() };
    return this.ways(def.ctx.file, (run) => run.truth(run.invoke(fn, [run.request, unknown(), unknown()], def.within ?? null)));
  }
}
