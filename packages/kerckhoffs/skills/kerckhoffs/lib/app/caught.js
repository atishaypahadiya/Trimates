// What the code around an answer says of the error it sends, read from where
// it stands and not from a trace: for a line that no followed route reached,
// and for what a try block can throw at all.

import { settled } from './values.js';
import { HARMLESS, specOf } from './known.js';
import { find } from './judge.js';

const BUILT_IN = /^(?:Error|TypeError|RangeError|SyntaxError|ReferenceError|EvalError|URIError|AggregateError|DOMException|Object)$/;
const LEAVES = new Set(['ReturnStatement', 'ThrowStatement', 'ContinueStatement', 'BreakStatement']);

const bare = (n) => (n && /^(?:TS(?:As|Satisfies|NonNull|TypeAssertion)|Parenthesized)/.test(n.type) ? bare(n.expression) : n);
const kids = (n) => Object.entries(n).flatMap(([k, v]) => (['loc', 'extra', 'typeAnnotation'].includes(k) ? [] : Array.isArray(v) ? v : [v])).filter((v) => typeof v?.type === 'string');
const some = (n, f) => f(n) || kids(n).some((k) => some(k, f));

function pathTo(node, at, path = []) {
  path.push(node);
  const next = kids(node).find((k) => k.start <= at && at < k.end);
  return next ? pathTo(next, at, path) : path;
}
const leaves = (n) => LEAVES.has(n?.type) || n?.type === 'BlockStatement' && LEAVES.has(n.body.at(-1)?.type);

// Classes of the app's own that are given another error's text when made.
export function wrappers(programs, named = NOTHING) {
  const sites = [];
  for (const p of programs) {
    learn(p);
    some(p, (n) => {
      if (n.type === 'NewExpression' && n.callee.type === 'Identifier' && !BUILT_IN.test(n.callee.name) && n.arguments.some((a) => carries(a, NONE_HELD) || some(a, (w) => w.type === 'CallExpression' && w.callee.name === 'String'))) sites.push({ p, n, name: classOf(named, p, n.callee)?.name ?? n.callee.name });
      return false;
    });
  }
  // if (err instanceof BadAddress) throw new Refused(err.message): the text is
  // still the project's, unless BadAddress is given another's itself.
  const out = new Set();
  for (let had = -1; had !== out.size;) { had = out.size; for (const { p, n, name } of sites) if (!out.has(name) && !ofOwn(p, n, out, named)) out.add(name); }
  return out;
}
const NOTHING = () => null;
const NONE_HELD = new Set();
const classOf = (named, program, n) => ((v) => (v?.k === 'cls' ? v : null))(named(program, n));
// What a name at the top of a file stands for, wherever it was brought in from.
export function namedIn(ev) {
  // Reading one file may load another.
  const mods = new Map();
  const modOf = (program) => { if (!mods.has(program)) for (const m of ev.files.values()) if (m.program) mods.set(m.program, m); return mods.get(program); };
  const seen = new Map();
  return (program, at) => {
    const n = bare(at);
    const root = rootOf(n);
    if (root?.type !== 'Identifier') return null;
    const cell = modOf(program)?.env.find(root.name);
    if (!cell) return null;
    if (!seen.has(cell)) seen.set(cell, settled(ev.read(cell)));
    const v = seen.get(cell);
    if (root === n || v?.k === 'x') return v;
    try { return n.object === root && nameIn(n) !== null ? settled(ev.member(v, nameIn(n), null, true)) : null; } catch { return null; }
  };
}
// Whether the caught error a new one is given the text of is the app's own.
function ofOwn(program, n, wraps, named) {
  const names = new Set();
  // const body = await answer.json(): its message is what another service said.
  const asked = (at) => { const c = bare(at?.type === 'AwaitExpression' ? at.argument : at); if (!isCall(c)) return false; const v = named(program, c.callee); return ['json', 'text'].includes(nameIn(bare(c.callee))) || v?.k === 'x' && !HARMLESS.test(specOf(v) ?? ''); };
  let fetched = false;
  for (const a of n.arguments) some(a, (w) => { const m = bare(w); if (m.type === 'MemberExpression' && m.property.name === 'message' && !ofInput(m)) { const on = bare(m.object); const root = rootOf(on); const b = root?.type === 'Identifier' ? bound(root.name, pathTo(program, n.start)) : null; if (b?.how === 'var' && asked(bare(b.init))) fetched = true; names.add(on === root || b?.how === 'catch' ? root?.name : undefined); } else if (m.type === 'Identifier' && ERR.test(m.name)) names.add(m.name); return false; });
  return !fetched && names.size === 1 && !names.has(undefined) && ownError(program, n.start, [...names][0], wraps, [], null, named) === true;
}

// A text of the app's own errors that no library's error has too: 'not
// found' and 'Access denied' are anyone's.
export const itsOwn = (said, texts) => said.length > 9 && / /.test(said) && !/not found|required|invalid|denied|fail|error|unauthori[sz]ed|forbidden|exist|time[ds]? ?out|duplicate|expired|not allowed|unexpected|unknown/i.test(said) && texts.some((t) => t.includes(said));
// What the app writes in the errors it raises.
export function raisedTexts(programs) {
  const out = [];
  for (const p of programs) some(p, (n) => {
    if (n.type === 'NewExpression') for (const a of n.arguments.map(bare)) { if (a.type === 'StringLiteral') out.push(a.value); if (a.type === 'TemplateLiteral') out.push(...a.quasis.map((q) => q.value.cooked ?? '')); }
    return false;
  });
  return out;
}

// Whether the error named so is one the app wrote itself where the program
// stands at an offset, or no caught error at all.
// A driver's or a client's: what it says is the database's own text, or whom
// it asked and with what.
const DRIVER = /^(?:pg|postgres|mysql2?|mongodb|mongoose|better-sqlite3|@prisma|drizzle-orm|typeorm|sequelize|knex|kysely|@libsql|@neondatabase|@supabase|@planetscale)(?:[-/]|$)/;
export const CLIENTS = /^(?:axios|openai|@anthropic-ai\/|groq-sdk|ai$|@ai-sdk\/|got$|ky$|ofetch$|@elastic\/|@opensearch-project\/|mongoose$|undici|googleapis|@google|@octokit\/|octokit|twilio|ioredis|redis|@upstash\/|nodemailer|kafkajs|amqplib)/;
const LIBRARY = (spec) => DRIVER.test(spec) || CLIENTS.test(spec) || /^@aws-sdk\//.test(spec);
// A text saying what is unsure of it, where that cannot be told.
export function ownError(program, at, name, wraps, texts = [], thrown = null, named = NOTHING) {
  const path = pathTo(program, at);
  const is = (n) => bare(n)?.type === 'Identifier' && bare(n).name === name;
  const drivers = new Set((program.body ?? []).filter((s) => s.type === 'ImportDeclaration' && LIBRARY(s.source.value)).flatMap((s) => s.specifiers.map((q) => q.local.name)));
  const own = (n) => { const c = bare(n); let root = c; while (root?.object) root = bare(root.object); if (drivers.has(root?.name)) return false; const called = c?.name ?? c?.property?.name; if (!called || /^(?:RangeError|URIError)$/.test(called)) return !!called; if (BUILT_IN.test(called)) return false; const v = named(program, c); if (v?.k === 'x' && LIBRARY(specOf(v) ?? '')) return false; const q = v?.k === 'cls' ? given(thrown, v.name, wraps, v) : given(thrown, called, wraps); if (typeof q === 'string') unsure = q; return q !== true; };
  let unsure = null;
  const text = (n) => { const m = bare(n); return /^(?:Optional)?MemberExpression$/.test(m?.type) && m.property.name === 'message' && is(m.object); };
  // What holds of it where the test came out as `yes`.
  const says = (n, yes) => {
    const t = bare(n);
    if (t?.type === 'UnaryExpression' && t.operator === '!') return says(t.argument, !yes);
    if (t?.type === 'LogicalExpression') return (t.operator === '&&') === yes ? says(t.left, yes) || says(t.right, yes) : says(t.left, yes) && says(t.right, yes);
    if (/^(?:Optional)?CallExpression$/.test(t?.type) && yes && ['includes', 'startsWith'].includes(bare(t.callee).property?.name) && text(bare(t.callee).object)) { const [a] = t.arguments; return a?.type === 'StringLiteral' && itsOwn(a.value, texts); }
    if (t?.type === 'BinaryExpression') return t.operator === 'instanceof' ? yes && is(t.left) && own(t.right) : /^[!=]==?$/.test(t.operator) && (t.operator[0] === '=') === yes && [[t.left, t.right], [t.right, t.left]].some(([a, b]) => text(a) && b.type === 'StringLiteral');
    return false;
  };
  const dev = (n, yes) => { const t = bare(n); if (t?.type === 'UnaryExpression' && t.operator === '!') return dev(t.argument, !yes); if (t?.type === 'LogicalExpression') return (t.operator === '&&') === yes && (dev(t.left, yes) || dev(t.right, yes)); if (t?.type === 'BinaryExpression' && /^[!=]==?$/.test(t.operator)) { const [a, b] = t.left.type === 'StringLiteral' ? [t.right, t.left] : [t.left, t.right]; return b.type === 'StringLiteral' && some(a, (w) => /^(?:NODE|APP)_ENV$/.test(w.name ?? '')) && ((t.operator[0] === '=') === yes ? /^(?:dev|development|test|local)$/i.test(b.value) : /^prod/i.test(b.value)); } return false; };
  for (let i = path.length - 1; i >= 0; i--) {
    const [n, next] = [path[i], path[i + 1]];
    if (['IfStatement', 'ConditionalExpression'].includes(n.type) && next && next !== n.test && (says(n.test, next === n.consequent) || dev(n.test, next === n.consequent))) return unsure ?? true;
    if (n.type === 'LogicalExpression' && next === n.right && (says(n.left, n.operator === '&&') || dev(n.left, n.operator === '&&'))) return unsure ?? true;
    if (Array.isArray(n.body)) for (const s of n.body.slice(0, Math.max(0, n.body.indexOf(next)))) {
      if (s.type === 'IfStatement' && !s.alternate && leaves(s.consequent) && (says(s.test, false) || dev(s.test, false))) return unsure ?? true;
      const d = s.type === 'VariableDeclaration' && s.declarations.find((q) => q.id.name === name && q.init);
      if (d) return !some(d.init, (w) => w.type === 'Identifier' && /^(?:ex?|exc(?:eption)?|(?:err|cause|reason)\w*|\w*(?:Err|Error|Exception|Failure))$/i.test(w.name));
    }
    if (n.type === 'CatchClause' && n.param?.name === name || n.params?.some((p) => p.name === name)) return false;
  }
  return false;
}

// Methods of texts, lists, dates and numbers, which throw nothing worth hiding.
const PLAIN = new Set(['trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'split', 'join', 'slice', 'substring', 'replace', 'replaceAll', 'padStart', 'padEnd', 'match', 'matchAll', 'test', 'startsWith', 'endsWith', 'includes', 'indexOf', 'lastIndexOf', 'charAt', 'charCodeAt', 'codePointAt', 'at', 'map', 'filter', 'reduce', 'forEach', 'some', 'every', 'flat', 'flatMap', 'concat', 'reverse', 'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'keys', 'values', 'entries', 'getTime', 'toISOString', 'toFixed', 'getFullYear', 'getMonth', 'getDate', 'getHours', 'toString']);
const TOTAL = /^(?:Object|Array|Number|String|Boolean|Math|Date|Map|Set|WeakMap|WeakSet|Symbol|console|parseInt|parseFloat|isNaN|isFinite|encodeURIComponent|structuredClone|setTimeout|clearTimeout|setInterval|clearInterval|crypto|RegExp|TextEncoder|Error|RangeError)$/;
// Their errors quote what they were given to read, and nothing of the server.
const PARSES = /^(?:JSON|URL|URLSearchParams|BigInt|decodeURIComponent|decodeURI|atob|TextDecoder)$/;
// Those of them whose error has the text itself.
const QUOTES = /^(?:JSON|URL|BigInt)$/;
// The framework's own part in what a handler is given: ctx.db is not.
const ANSWERS = new Set(['json', 'text', 'html', 'body', 'send', 'code', 'status', 'type', 'header', 'get', 'set', 'redirect']);
const ASKS = new Set(['json', 'text', 'parseBody', 'formData', 'param', 'query', 'queries', 'header', 'valid', 'get']);
const REQUEST = /^(?:c|ctx|context|req|request|res|reply|response)$/;
const isReq = (n) => /^req(?:uest)?$/.test(n.name ?? (isMember(n) ? nameIn(n) : null) ?? '');
const isFn = (n) => /Function|(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '');
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const nameIn = (n) => (!isMember(n) ? null : n.computed ? (n.property.type === 'StringLiteral' ? n.property.value : null) : n.property.name ?? null);
const rootOf = (n) => { let at = bare(n); for (;;) { const up = isMember(at) ? at.object : isCall(at) ? at.callee : at?.type === 'AwaitExpression' ? at.argument : null; if (!up) return at; at = bare(up); } };
const ERR = /^(?:e|err|error|cause|ex)$/;

// A caught error's text among what something is made with; { cause: err } is
// kept with it and is not its text.
// parsed.error.issues[0]?.message: what a schema says of the caller's own input.
const ofInput = (n) => { const at = isMember(n) && nameIn(n) === 'message' ? bare(n.object) : null; if (!at || !isMember(at) || !at.computed || !isMember(bare(at.object))) return false; const list = bare(at.object); return nameIn(list) === 'issues' || nameIn(list) === 'errors' && FITTED.has(list); };
// Every .errors that is a schema's: parsed.error.errors of a safeParse(), or
// validate.errors of what Ajv compiled. A failed connection has .errors too, and
// so has an answer of GraphQL.
const FITTED = new WeakSet();
const learnt = new WeakSet();
function learn(program) {
  if (learnt.has(program)) return;
  learnt.add(program);
  some(program, (n) => {
    if (!isMember(n) || nameIn(n) !== 'errors') return false;
    const root = rootOf(n.object);
    if (root?.type !== 'Identifier') return false;
    const b = bound(root.name, pathOf(program, n), 0);
    if (b?.how === 'var' && b.init && some(b.init, (w) => isCall(w) && /^(?:safeParse(?:Async)?|compile)$/.test(isMember(bare(w.callee)) ? nameIn(bare(w.callee)) ?? '' : ''))) FITTED.add(n);
    return false;
  });
}
const carries = (n, held, named = ERR) => {
  const t = bare(n);
  const has = (k) => carries(k, held, named);
  if (!t || isFn(t)) return false;
  if (ofInput(t)) return false;
  if (isMember(t)) return named === ERR && ['message', 'stack'].includes(nameIn(t)) || has(t.object) && !/^(?:code|name|status|statusCode|length)$/.test(nameIn(t) ?? '');
  if (t.type === 'Identifier') return named.test(t.name) || held.has(t.name);
  if (t.type === 'ObjectProperty') return !['cause', 'originalError'].includes(t.key.name) && has(t.value);
  if (t.type === 'BinaryExpression' && t.operator === 'instanceof') return false;
  if (t.type === 'ConditionalExpression') return has(t.consequent) || has(t.alternate);
  return kids(t).some(has);
};
// In a class's constructor, only what it was given: constructor(error: string).
const NONE_NAMED = /^$/;

// The path from a program down to one of its nodes.
function pathOf(program, node) { const path = pathTo(program, node.start); const i = path.indexOf(node); return i < 0 ? [...path, node] : path.slice(0, i + 1); }

// Where the code around a place gives a name what it stands for, or null when
// only the module has it (a `top` of 0 looks there too):
//   { how: 'param', param, fn, i }   the function's place in the path is i
//   { how: 'catch', clause, i }, { how: 'loop', init, i }
//   { how: 'var', id, init, kind, i }, { how: 'said', node, i }
function bound(name, path, top = 1) {
  const binds = (p) => names(p).includes(name);
  for (let i = path.length - 1; i >= top; i--) {
    const n = path[i];
    if (n.type === 'CatchClause' && n.param && binds(n.param)) return { how: 'catch', clause: n, i };
    if (isFn(n)) { const param = n.params.find(binds); if (param) return { how: 'param', param, fn: n, i }; }
    const head = n.init ?? n.left;
    if (head?.type === 'VariableDeclaration') { const d = head.declarations.find((q) => binds(q.id)); if (d) return { how: 'loop', init: n.right ?? null, i }; }
    const list = n.type === 'SwitchCase' ? n.consequent : n.type === 'ClassBody' ? null : n.body;
    if (!Array.isArray(list)) continue;
    for (const one of list) {
      const s = one.type === 'ExportNamedDeclaration' && one.declaration ? one.declaration : one;
      if (['FunctionDeclaration', 'ClassDeclaration'].includes(s.type) && s.id?.name === name) return { how: 'said', node: s, i };
      const d = s.type === 'VariableDeclaration' && s.declarations.find((q) => binds(q.id));
      if (d) return { how: 'var', id: d.id, init: d.init, kind: s.kind, i };
    }
  }
  return null;
}
const unwrapped = (p) => (p?.type === 'TSParameterProperty' ? unwrapped(p.parameter) : p?.type === 'AssignmentPattern' ? unwrapped(p.left) : p);
// The names a pattern gives a value to.
function names(p) {
  const q = unwrapped(p);
  if (q?.type === 'Identifier') return [q.name];
  if (q?.type === 'RestElement') return names(q.argument);
  if (q?.type === 'ObjectPattern') return q.properties.flatMap((w) => names(w.type === 'ObjectProperty' ? w.value : w));
  return q?.type === 'ArrayPattern' ? q.elements.flatMap((w) => (w ? names(w) : [])) : [];
}
// [name, what it is given] of a function's parameters for the arguments of a call.
function handed(params, args) {
  const spread = args.findIndex((a) => a.type === 'SpreadElement');
  const one = (param, arg) => {
    const p = unwrapped(param);
    const a = bare(arg);
    if (p?.type !== 'ObjectPattern' || a?.type !== 'ObjectExpression' || !a.properties.every((q) => q.type === 'ObjectProperty' && !q.computed)) return names(p).map((n) => [n, arg]);
    const key = (q) => q.key.name ?? q.key.value;
    const taken = new Set(p.properties.map((q) => q.key && key(q)));
    return p.properties.flatMap((q) => (q.type === 'ObjectProperty' ? a.properties.filter((w) => key(w) === key(q)).flatMap((w) => one(q.value, w.value)) : a.properties.filter((w) => !taken.has(key(w))).flatMap((w) => one(q, w.value))));
  };
  return params.flatMap((p, i) => {
    if (unwrapped(p).type === 'RestElement') return args.slice(i).flatMap((a) => one(p, a.argument ?? a));
    const a = spread >= 0 && i >= spread ? args[spread].argument : args[i];
    return a ? one(p, a) : [];
  });
}
// The name of a parameter's type, and the package it is imported from: a
// Request may be the one of a database's client.
const typeName = (p) => { const t = unwrapped(p)?.typeAnnotation?.typeAnnotation; return t ? (t.type === 'TSTypeReference' ? t.typeName.name ?? '.' : '') : null; };
const importedFrom = (program, name) => (program.body ?? []).find((s) => s.type === 'ImportDeclaration' && s.specifiers.some((q) => q.local.name === name))?.source.value ?? null;
// Whether a parameter named as a framework names what a handler is given is that.
function isHttp(program, b) {
  if (b?.how !== 'param') return false;
  const p = unwrapped(b.param);
  if (p.type !== 'Identifier') return true;
  const type = typeName(p);
  if (type === null || type === '') return true;
  const from = importedFrom(program, type);
  return /Context|Request|Reply|Response|^any$|^unknown$/.test(type) && (from === null || /^[.@~#]|hono|fastify|express|http/.test(from));
}

const WALKS = /^(?:map|filter|reduce|forEach|some|every|flatMap|sort|then|catch|finally)$/;
// Names that a list has, and a client of something far away too.
const TWOFOLD = /^(?:test|match|push|pop|shift|keys|values|entries)$/;
const fixed = () => new Set();
const only = (w) => new Set([w]);

// Everything a piece of code can throw, through the project's own functions.
// Whatever can throw and is not followed is in lost: what is in none of these
// is taken to throw nothing worth hiding.
//   made     classes of the project's, given another error's text
//   kept     whether one is given it in a field of its own, which JSON has too
//   outside  what is asked for something: { package: [methods] }
//   reads    whether it reads a text of the caller's: JSON.parse, req.json()
//   parsed   texts read by what quotes them: [{ name, from }], from being any
//            of 'caller', 'server' and 'unknown'
//   lost     calls that name nothing which was found
export function throwsOf(ev, mod, node, wraps = new Set(), named = NOTHING) {
  const out = { made: new Set(), kept: false, outside: new Map(), reads: false, parsed: [], lost: new Set() };
  const seen = new Map();
  // The catch clauses whose try block is read as well.
  const entered = new Set();
  const asks = (spec, method) => { if (!HARMLESS.test(spec)) out.outside.set(spec, [...out.outside.get(spec) ?? [], method]); };
  const value = (at, m, path, depth = 0) => {
    const n = bare(at);
    if (!n || depth > 12) return null;
    const next = (q) => value(q, m, path, depth + 1);
    if (n.type === 'AwaitExpression') return next(n.argument);
    if (isFn(n)) return { k: 'fn', node: n, mod: m };
    if (n.type === 'ThisExpression') { const c = path.findLast((q) => /^Class(?:Declaration|Expression)$/.test(q.type)); const v = c?.id && value(c.id, m, [m.program], depth + 1); return v?.k === 'cls' ? { k: 'one', cls: v } : null; }
    if (n.type === 'Identifier') {
      const near = bound(n.name, path);
      if (near) {
        if (near.how === 'param') return REQUEST.test(n.name) && isHttp(m.program, near) ? { k: 'request' } : null;
        const up = path.slice(0, near.i + 1);
        if (near.how === 'said') return isFn(near.node) ? { k: 'fn', node: near.node, mod: m } : null;
        if (near.how !== 'var' || !near.init) return null;
        // const { req } = c
        if (near.id.type !== 'Identifier') return REQUEST.test(n.name) && value(near.init, m, up, depth + 1)?.k === 'request' ? { k: 'request' } : null;
        return near.kind === 'const' ? value(near.init, m, up, depth + 1) : null;
      }
      const cell = m.env.find(n.name);
      if (!cell) return { k: 'global', name: n.name };
      return settled(ev.read(cell));
    }
    if (n.type === 'NewExpression') { const c = next(n.callee); return c?.k === 'cls' ? { k: 'one', cls: c } : c?.k === 'x' && specOf(c) || c?.k === 'global' ? c : null; }
    if (isCall(n)) { const f = next(n.callee); return f?.k === 'x' && (specOf(f) || f.bound) || f?.k === 'global' || f?.k === 'request' && /^(?:status|code|header|type)$/.test(nameIn(bare(n.callee)) ?? '') ? f : null; }
    if (!isMember(n)) return null;
    const o = next(n.object);
    const k = nameIn(n);
    if (!o || k === null) return null;
    if (o.k === 'request') return k === 'env' ? { k: 'x', bound: true } : ANSWERS.has(k) || ASKS.has(k) || ['req', 'res', 'headers', 'raw'].includes(k) ? o : null;
    if (o.k === 'global' || o.k === 'x' && specOf(o)) return o;
    if (o.k === 'x' && o.bound) return o;
    const cls = o.k === 'one' ? o.cls : null;
    if (cls) { for (let c = cls; c; c = c.sup) { const f = c.methods.get(k); if (f) return f; } return null; }
    if (o.k === 'cls') { for (let c = o; c; c = c.sup) { const f = c.statics.get(k); if (f) return settled(f); } return null; }
    if (!['obj', 'x'].includes(o.k)) return null;
    try { return settled(ev.member(o, k, null, true)); } catch { return null; }
  };
  // Whose a text is: the caller's, the server's own, not known; a text written
  // in the code is nobody's.
  const whose = (at, m, path, ctx, depth = 0) => {
    const n = bare(at);
    if (!n) return fixed();
    if (depth > 10) return only('unknown');
    const next = (q) => whose(q, m, path, ctx, depth + 1);
    const all = (list) => new Set(list.flatMap((q) => (q ? [...next(q)] : [])));
    if (/Literal$/.test(n.type) && n.type !== 'TemplateLiteral' || isFn(n)) return fixed();
    if (['AwaitExpression', 'SpreadElement', 'UnaryExpression'].includes(n.type)) return n.operator === 'typeof' ? fixed() : next(n.argument);
    if (n.type === 'TemplateLiteral') return all(n.expressions);
    if (['BinaryExpression', 'LogicalExpression'].includes(n.type)) return all([n.left, n.right]);
    if (n.type === 'ConditionalExpression') return all([n.consequent, n.alternate]);
    if (n.type === 'ArrayExpression') return all(n.elements);
    if (n.type === 'ObjectExpression') return all(n.properties.map((q) => q.value ?? q.argument));
    if (n.type === 'Identifier') {
      if (/^(?:undefined|NaN|Infinity)$/.test(n.name)) return fixed();
      const b = bound(n.name, path);
      const up = b && path.slice(0, b.i + 1);
      if (b?.how === 'param') {
        if (ctx.from.has(n.name)) return ctx.from.get(n.name);
        if (REQUEST.test(n.name) && isHttp(m.program, b)) return only('caller');
        // lines.map((line) => JSON.parse(line))
        const call = path[b.i - 1];
        const over = call && isCall(call) && call.arguments.includes(b.fn) && isMember(bare(call.callee)) && WALKS.test(nameIn(bare(call.callee)) ?? '') ? bare(call.callee).object : null;
        return over ? whose(over, m, path.slice(0, b.i), ctx, depth + 1) : only('unknown');
      }
      if (b?.how === 'loop') return b.init ? whose(b.init, m, up, ctx, depth + 1) : fixed();
      if (b?.how === 'var') {
        const set = [];
        if (b.kind !== 'const') some(path[b.i], (w) => { if (w.type === 'AssignmentExpression' && names(w.left).includes(n.name)) set.push(w.right); return false; });
        if (!b.init && !set.length) return only('unknown');
        return new Set([...b.init ? whose(b.init, m, up, ctx, depth + 1) : [], ...set.flatMap((w) => [...whose(w, m, up, ctx, depth + 1)])]);
      }
      if (b) return only('unknown');
      const cell = m.env.find(n.name);
      if (!cell) return only(n.name === 'process' ? 'server' : 'unknown');
      const v = settled(ev.read(cell));
      if (v.k === 'c') return fixed();
      if (find(v, (w) => !!w.env)) return only('server');
      return only(v.k === 'x' && specOf(v) && !HARMLESS.test(specOf(v)) ? 'server' : 'unknown');
    }
    if (isMember(n)) {
      const root = rootOf(n);
      if (root?.type === 'MetaProperty' || root?.type === 'Identifier' && root.name === 'process' && !bound('process', path)) return only('server');
      const o = value(n.object, m, path);
      if (o?.k === 'x' && o.bound) return only('server');
      if (o?.k === 'request') return nameIn(n) === 'env' ? only('server') : isReq(bare(n.object)) || /^(?:req|request|raw)$/.test(nameIn(n) ?? '') || nameIn(bare(n.object)) === 'raw' ? only('caller') : only('unknown');
      return next(n.object);
    }
    if (isCall(n) || n.type === 'NewExpression') {
      const callee = bare(n.callee);
      const f = value(callee, m, path);
      if (f?.k === 'request') return isReq(bare(callee.object)) ? only('caller') : only('unknown');
      if (f?.k === 'global') return TOTAL.test(f.name) || PARSES.test(f.name) || f.name === 'Buffer' ? all(n.arguments) : only(/^(?:fetch|process|require|Bun|Deno)$/.test(f.name) ? 'server' : 'unknown');
      if (f?.k === 'x' && f.bound) return only('server');
      if (f?.k === 'x' && specOf(f)) return /^(?:hono(?:\/|$)|@hono\/|@fastify\/)/.test(specOf(f)) || HARMLESS.test(specOf(f)) ? all(n.arguments) : only('server');
      return isMember(callee) && f?.k !== 'fn' ? all([callee.object, ...n.arguments]) : new Set([...all(n.arguments), 'unknown']);
    }
    return only('unknown');
  };
  const parses = (name, args, m, path, ctx) => out.parsed.push({ name, from: new Set(args.flatMap((a) => [...whose(a, m, path, ctx)])) });
  const taking = (params, args, m, path, ctx) => {
    const got = { held: new Set(), from: new Map() };
    for (const [name, arg] of handed(params, args)) {
      if (carries(arg, ctx.held)) got.held.add(name);
      got.from.set(name, new Set([...got.from.get(name) ?? [], ...whose(arg, m, path, ctx)]));
    }
    return got;
  };
  const enter = (f, given) => {
    if (!f.node?.body || !f.mod?.program) { out.lost.add('a function whose code was not read'); return; }
    const had = seen.get(f.node);
    if (had && [...given.held].every((g) => had.held.has(g)) && [...given.from].every(([k, w]) => had.from.has(k) && [...w].every((q) => had.from.get(k).has(q)))) return;
    const ctx = { held: new Set([...had?.held ?? [], ...given.held]), from: new Map(had?.from) };
    for (const [k, w] of given.from) ctx.from.set(k, new Set([...ctx.from.get(k) ?? [], ...w]));
    seen.set(f.node, { held: new Set(ctx.held), from: ctx.from });
    if (seen.size > 400) { out.lost.add('more than was read'); return; }
    learn(f.mod.program);
    walk(f.node.body, f.mod, [...pathOf(f.mod.program, f.node), f.node.body], ctx);
  };
  // What an error of a class is given another's text in, where the class says:
  // its message, or a field of its own.
  const texted = (cls, args, held) => {
    for (let c = cls; c; c = c.sup) {
      const { ctor } = c;
      if (!ctor) continue;
      const got = new Set(handed(ctor.node.params, args).filter(([, a]) => carries(a, held)).map(([n]) => n));
      const has = (n) => carries(n, got, NONE_NAMED);
      some(ctor.node.body, (w) => { if (w.type === 'VariableDeclarator' && w.init && has(w.init)) for (const n of names(w.id)) got.add(n); return false; });
      const set = (w) => w.type === 'AssignmentExpression' && isMember(w.left) && has(w.right);
      return {
        message: some(ctor.node.body, (w) => isCall(w) && w.callee.type === 'Super' && w.arguments.some(has) || set(w) && nameIn(w.left) === 'message'),
        field: ctor.node.params.some((p) => p.type === 'TSParameterProperty' && names(p).some((n) => got.has(n))) || some(ctor.node.body, (w) => set(w) && !['message', 'cause', 'stack'].includes(nameIn(w.left))),
      };
    }
    return { message: args.some((a) => carries(a, held)), field: false };
  };
  const called = (n, m, path, ctx) => {
    const callee = bare(n.callee);
    if (callee.type === 'Super') return;
    // Node says which file it looked for, and from where.
    if (callee.type === 'Import') { out.lost.add('import()'); return; }
    const f = value(callee, m, path);
    const method = isMember(callee) ? nameIn(callee) : null;
    if (f?.k === 'fn') return enter(f, taking(f.node?.params ?? [], n.arguments, m, path, ctx));
    if (f?.k === 'cls') {
      const told = texted(f, n.arguments, ctx.held);
      if ((told.message || told.field) && !ofOwn(m.program, n, wraps, named)) { if (told.message) out.made.add(f); if (told.field) out.kept = true; }
      for (let c = f; c; c = c.sup) {
        if (c.ctor) enter(c.ctor, taking(c.ctor.node.params, n.arguments, m, path, ctx));
        for (const { value: q } of c.fields) if (q && !isFn(bare(q)) && c.mod?.program) walk(q, c.mod, pathOf(c.mod.program, q), { held: new Set(), from: new Map() });
        if (c.base && !(c.base.k === 'nat' && BUILT_IN.test(c.base.name ?? ''))) out.lost.add('a class of a package');
      }
      return;
    }
    if (f?.k === 'global') {
      if (n.type === 'NewExpression' && BUILT_IN.test(f.name) && n.arguments.some((a) => carries(a, ctx.held))) out.lost.add('another text');
      if (QUOTES.test(f.name)) { if (!/^(?:stringify|canParse|createObjectURL|revokeObjectURL|asIntN|asUintN)$/.test(method ?? '')) parses(f.name, n.arguments, m, path, ctx); } else if (PARSES.test(f.name)) { if (n.arguments.some((a) => whose(a, m, path, ctx).has('caller'))) out.reads = true; } else if (!TOTAL.test(f.name)) asks(f.name, method);
      // A pattern of the caller's own says nothing new to them.
      if (f.name === 'RegExp' && n.arguments[0] && whose(n.arguments[0], m, path, ctx).has('server')) out.parsed.push({ name: 'RegExp', from: only('server') });
      return;
    }
    if (f?.k === 'x' && f.bound) { asks('a binding', method); return; }
    if (f?.k === 'x' && specOf(f)) {
      if (/^(?:node:)?url$/.test(specOf(f)) && n.type === 'NewExpression') parses('URL', n.arguments, m, path, ctx);
      else if (specOf(f) === 'superjson' && (method ?? callee.name) === 'parse') parses('JSON', n.arguments, m, path, ctx);
      asks(specOf(f), method ?? callee.name);
      return;
    }
    if (f?.k === 'request') {
      const on = bare(callee.object);
      // response.json(), of an answer that was fetched and handed on;
      // request.query('SELECT'), which only c.req has as a function.
      const other = isReq(on) ? on.type === 'Identifier' && method === 'query' && importedFrom(m.program, typeName(bound(on.name, path)?.param) ?? '') !== 'hono' && !ofHono(on, m, path) : ['json', 'text', 'body'].includes(method) && !n.arguments.length;
      if (!other && (isReq(on) ? ASKS : ANSWERS).has(method)) { if (isReq(on) && /^(?:json|text|parseBody|formData)$/.test(method)) out.reads = true; return; }
    }
    if (f?.k === 'nat' && TOTAL.test(f.name ?? '')) return;
    // redis.keys('*'), await queue.push(job), async () => store.test()
    const [up, by] = [path.at(-2), path.at(-3)];
    const waited = up?.type === 'AwaitExpression' || TWOFOLD.test(method ?? '') && !/Literal$/.test(bare(callee.object)?.type ?? '') && (up?.async && up.body === path.at(-1) || up?.type === 'ReturnStatement' && !!by && path.findLast(isFn)?.async && bound(rootOf(callee)?.name, path)?.how === 'param');
    if (method !== null && PLAIN.has(method) && f?.k !== 'request' && !waited && !(/^(?:keys|values|entries)$/.test(method) && n.arguments.length)) return;
    out.lost.add(method ?? callee.name ?? 'a call');
  };
  // const { req } = c, const req = c.req
  const ofHono = (n, m, path) => { const b = bound(n.name, path); return b?.how === 'var' && value(n, m, path)?.k === 'request'; };
  // Functions handed on by name are taken to be called.
  const passed = (n, m, path, ctx) => {
    const callee = bare(n.callee);
    const over = isMember(callee) && WALKS.test(nameIn(callee) ?? '') ? callee.object : null;
    for (const a of n.arguments) {
      const g = bare(a);
      if (g.type !== 'Identifier' && !isMember(g)) continue;
      const f = value(g, m, path);
      if (f?.k === 'fn') enter(f, over ? taking(f.node?.params ?? [], [over], m, path, ctx) : { held: new Set(), from: new Map((f.node?.params ?? []).flatMap(names).map((k) => [k, only('unknown')])) });
      else if (!over || a !== n.arguments[0] || f?.k === 'cls' || f?.k === 'nat') continue;
      else if (f?.k === 'global') { if (QUOTES.test(f.name)) parses(f.name, [over], m, path, ctx); else if (!TOTAL.test(f.name) && !PARSES.test(f.name)) asks(f.name, null); } else if (f?.k === 'x' && (f.bound || specOf(f))) asks(f.bound ? 'a binding' : specOf(f), g.name ?? nameIn(g)); else out.lost.add('a function handed on');
    }
  };
  // throw failed: anything but a new error may be one that was caught elsewhere.
  const thrown = (at, m, path, ctx, depth = 0) => {
    const n = bare(at);
    const next = (q) => thrown(q, m, path, ctx, depth + 1);
    if (depth > 6) { out.lost.add('what is thrown'); return; }
    if (n.type === 'NewExpression') return;
    if (n.type === 'AwaitExpression') return next(n.argument);
    if (n.type === 'ConditionalExpression') { next(n.consequent); next(n.alternate); return; }
    if (n.type === 'LogicalExpression') { next(n.left); next(n.right); return; }
    if (n.type === 'Identifier') {
      const b = bound(n.name, path);
      if (b?.how === 'catch' && entered.has(b.clause)) return;
      // open().catch((error) => { throw error }): open() is read as well.
      if (b?.how === 'param') { const call = path[b.i - 1]; if (call && isCall(call) && isMember(bare(call.callee)) && nameIn(bare(call.callee)) === 'catch' && call.arguments[0] === b.fn) return; }
      if (b?.how === 'var' && b.kind === 'const' && b.init && b.id.type === 'Identifier') { thrown(b.init, m, path.slice(0, b.i + 1), ctx, depth + 1); return; }
      out.lost.add('what is thrown');
      return;
    }
    if (isCall(n)) {
      const f = value(n.callee, m, path);
      if (f?.k === 'fn' && f.node?.body && f.mod?.program) {
        const at2 = pathOf(f.mod.program, f.node);
        const got = taking(f.node.params, n.arguments, m, path, ctx);
        if (f.node.body.type !== 'BlockStatement') thrown(f.node.body, f.mod, [...at2, f.node.body], got, depth + 1);
        else within(f.node.body, (w) => { if (w.type === 'ReturnStatement' && w.argument) thrown(w.argument, f.mod, pathOf(f.mod.program, w), got, depth + 1); });
        return;
      }
      if (f?.k === 'global' && f.name === 'Object' && nameIn(bare(n.callee)) === 'assign' && n.arguments.length) { next(n.arguments[0]); if (n.arguments.slice(1).some((a) => carries(a, ctx.held))) out.lost.add('another text'); return; }
      if (n.arguments.some((a) => carries(a, ctx.held))) out.lost.add('another text');
      return;
    }
    if (/Literal$/.test(n.type) || n.type === 'ObjectExpression') { if (carries(n, ctx.held)) out.lost.add('another text'); return; }
    out.lost.add('what is thrown');
  };
  // Whether what is waited for is begun there: const asked = db.query(...);
  // try { await asked } has begun before it.
  const begun = (at) => { const n = bare(at); return n.type === 'ConditionalExpression' ? begun(n.consequent) && begun(n.alternate) : n.type === 'LogicalExpression' ? begun(n.left) && begun(n.right) : /Call|New|Import|TaggedTemplate|Literal/.test(n.type); };
  const walk = (n, m, path, ctx) => {
    const go = (q) => q && walk(q, m, [...path, q], ctx);
    if (n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') return;
    if (n.type === 'VariableDeclarator') { if (isFn(bare(n.init))) return; if (n.init && carries(n.init, ctx.held)) for (const k of names(n.id)) ctx.held.add(k); }
    if (n.type === 'AssignmentExpression' && bare(n.left).type === 'Identifier' && carries(n.right, ctx.held)) ctx.held.add(bare(n.left).name);
    if (n.type === 'TryStatement' && n.handler) {
      const said = n.handler.param ? names(n.handler.param) : [];
      // throw e, throw failed(e), return { error: e.message }: it goes on.
      if (said.length && some(n.handler.body, (w) => LEAVES.has(w.type) && some(w, (q) => q.type === 'Identifier' && said.includes(q.name)))) { entered.add(n.handler); go(n.block); }
      for (const k of said) ctx.held.add(k);
      walk(n.handler.body, m, [...path, n.handler, n.handler.body], ctx);
      go(n.finalizer);
      return;
    }
    if (isCall(n) || n.type === 'NewExpression') { called(n, m, path, ctx); passed(n, m, path, ctx); }
    if (n.type === 'ImportExpression') out.lost.add('import()');
    if (n.type === 'AwaitExpression' && !begun(n.argument) || n.type === 'ForOfStatement' && n.await) out.lost.add('what is waited for');
    if (n.type === 'ThrowStatement') thrown(n.argument, m, path, ctx);
    if (n.type === 'TaggedTemplateExpression') { const f = value(n.tag, m, path); if (f?.k === 'fn') enter(f, taking(f.node?.params ?? [], [n.quasi, ...n.quasi.expressions], m, path, ctx)); else if (f?.k === 'x' && specOf(f)) asks(specOf(f), 'a tagged text'); else if (!(f?.k === 'global' && TOTAL.test(f.name))) out.lost.add('a tagged text'); }
    // <Boats />: what draws it runs as the page is made.
    if (n.type === 'JSXOpeningElement' && n.name.type === 'JSXIdentifier' && /^[A-Z]/.test(n.name.name)) { const f = value({ type: 'Identifier', name: n.name.name }, m, path); if (f?.k === 'fn') enter(f, { held: new Set(), from: new Map() }); else if (f?.k === 'x' && specOf(f)) asks(specOf(f), n.name.name); else out.lost.add('a part of a page'); }
    if (isMember(n) && ['ThisExpression', 'Identifier'].includes(bare(n.object).type) && value(n.object, m, path)?.k === 'one') { const f = value(n, m, path); if (f?.getter) enter(f, { held: new Set(), from: new Map() }); }
    for (const k of kids(n)) go(k);
  };
  learn(mod.program);
  walk(node, mod, pathOf(mod.program, node), { held: new Set(), from: new Map() });
  return out;
}
// Every node of a function's body, and none of the functions in it.
function within(n, f) { f(n); for (const k of kids(n)) if (!isFn(k)) within(k, f); }

// Who is told what is sent on something in a file beside the app: 'caller',
// 'other', or null where that was not seen. at is where what it is sent on
// begins, and leak where the caught error stands in what is sent.
const SOCKET = /^(?:WebSocket|WSContext|ServerWebSocket|Socket|ServerResponse|Response|FastifyReply|Reply)$/;
export function toldTo(program, at, leak) {
  const path = pathTo(program, at);
  const i = path.findIndex((n) => isMember(n) && n.start === at && ['send', 'end'].includes(nameIn(n)) && isCall(path[path.indexOf(n) - 1]));
  const n = i < 0 ? null : path[i];
  if (!n) return null;
  const call = path[i - 1];
  // socket.send(text, (error) => failed(error)): that is told to nobody.
  const sent = call.arguments[0];
  if (!sent || leak < sent.start || leak >= sent.end || pathTo(sent, leak).some(isFn)) return 'other';
  // span.end({ error }): what an answer ends with is a text.
  if (nameIn(n) === 'end' && bare(sent).type === 'ObjectExpression') return 'other';
  const root = rootOf(n.object);
  if (root?.type !== 'Identifier') return null;
  const b = bound(root.name, path.slice(0, i), 0);
  if (!b) return 'other';
  if (b.i === 0) return b.how === 'var' && b.kind !== 'const' && !b.init ? null : 'other';
  if (b.how === 'loop') return b.init && some(b.init, (w) => isMember(w) && nameIn(w) === 'clients') ? 'caller' : null;
  if (b.how === 'var') return bare(b.init)?.type === 'NewExpression' ? 'other' : null;
  if (b.how !== 'param' || bare(n.object) !== root) return null;
  if (SOCKET.test(typeName(b.param) ?? '')) return 'caller';
  const place = b.fn.params.indexOf(b.param);
  const own = b.fn.id?.name ?? (path[b.i - 1]?.type === 'VariableDeclarator' ? path[b.i - 1].id.name : null);
  const serves = (c) => {
    if (!isCall(c)) return false;
    const mine = (a) => a === b.fn || !!own && a.type === 'Identifier' && a.name === own;
    const [first] = c.arguments;
    const callee = bare(c.callee);
    if (isMember(callee) && ['on', 'once', 'addListener'].includes(nameIn(callee))) return c.arguments.slice(1).some(mine) && (first.value === 'connection' && place === 0 || first.value === 'request' && place === 1);
    return (callee.name ?? nameIn(callee)) === 'createServer' && place === 1 && c.arguments.some(mine);
  };
  return some(program, serves) ? 'caller' : null;
}

// The try statement whose catch clause begins at a line and column.
export function tryAt(program, line, column) {
  let found = null;
  some(program, (n) => { if (n.type !== 'TryStatement' || !n.handler || n.handler.loc.start.line !== line || n.handler.loc.start.column + 1 !== column) return false; found = n; return true; });
  return found;
}
// The try whose catch clause names what is said at an offset, if one does.
export function tryAround(program, at, name) {
  const path = pathTo(program, at);
  for (let i = path.length - 1; i > 0; i--) {
    if (path[i].type === 'CatchClause' && path[i].param?.name === name) return path[i - 1];
    if (path[i].params?.some((p) => p.name === name)) return null;
  }
  return null;
}

// Whether an error of a class, caught after what was read, may have been given
// another's text: true, null, or a text saying why that is not known.
export function given(thrown, name, wraps, cls = null) {
  if (!thrown) return wraps.has(name) || null;
  for (const c of thrown.made) for (let at = c; at; at = at.sup) if (cls ? at.node === cls.node : at.name === name) return true;
  return thrown.lost.size && wraps.has(name) ? `some ${name} in this project repeats a library's text, and whether one of those reaches this answer was not seen` : null;
}

// Whether what is named at an offset stands by itself as a value of the JSON
// that the method named at another sends: in { error } it does; in a text, a sum, another call or a
// spread, what is sent of it is something else.
export function alone(program, at, method) {
  const path = pathTo(program, at);
  for (let i = path.length - 2; i >= 0; i--) {
    const [n, inner] = [path[i], path[i + 1]];
    if (isCall(n)) return n.arguments[0] === inner && isMember(bare(n.callee)) && bare(n.callee).property.start === method;
    if (bare(n) !== n || ['ObjectExpression', 'ArrayExpression'].includes(n.type) || n.type === 'ObjectProperty' && (n.value === inner || n.shorthand) || n.type === 'ConditionalExpression' && n.test !== inner) continue;
    return false;
  }
  return false;
}
