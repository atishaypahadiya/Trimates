// What the code around an answer says of the error it sends, read from where
// it stands and not from a trace: for a line that no followed route reached,
// and for what a try block can throw at all.

import { settled } from './values.js';
import { HARMLESS, specOf } from './known.js';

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
export function wrappers(programs) {
  const sites = [];
  for (const p of programs) some(p, (n) => {
    if (n.type === 'NewExpression' && n.callee.type === 'Identifier' && !BUILT_IN.test(n.callee.name) && n.arguments.some((a) => some(a, (w) => w.type === 'MemberExpression' && w.property.name === 'message' && !ofInput(w) || w.type === 'CallExpression' && w.callee.name === 'String' || w.type === 'Identifier' && /^(?:e|err|error|cause|ex)$/.test(w.name)))) sites.push({ p, n });
    return false;
  });
  // if (err instanceof BadAddress) throw new Refused(err.message): the text is
  // still the project's, unless BadAddress is given another's itself.
  const out = new Set();
  for (let had = -1; had !== out.size;) { had = out.size; for (const { p, n } of sites) if (!out.has(n.callee.name) && !ofOwn(p, n, out)) out.add(n.callee.name); }
  return out;
}
// Whether the caught error a new one is given the text of is the app's own.
function ofOwn(program, n, wraps) {
  const names = new Set();
  for (const a of n.arguments) some(a, (w) => { const m = bare(w); if (m.type === 'MemberExpression' && m.property.name === 'message') names.add(bare(m.object).name); else if (m.type === 'Identifier' && ERR.test(m.name)) names.add(m.name); return false; });
  return names.size === 1 && !names.has(undefined) && ownError(program, n.start, [...names][0], wraps) === true;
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
// The database driver's: what it says is the database's own text.
const DRIVER = /^(?:pg|postgres|mysql2?|mongodb|mongoose|better-sqlite3|@prisma|drizzle-orm|typeorm|sequelize|knex|kysely|@libsql|@neondatabase|@supabase|@planetscale)(?:[-/]|$)/;
// A text saying what is unsure of it, where that cannot be told.
export function ownError(program, at, name, wraps, texts = [], thrown = null) {
  const path = pathTo(program, at);
  const is = (n) => bare(n)?.type === 'Identifier' && bare(n).name === name;
  const drivers = new Set((program.body ?? []).filter((s) => s.type === 'ImportDeclaration' && DRIVER.test(s.source.value)).flatMap((s) => s.specifiers.map((q) => q.local.name)));
  const own = (n) => { const c = bare(n); let root = c; while (root?.object) root = bare(root.object); if (drivers.has(root?.name)) return false; const called = c?.name ?? c?.property?.name; if (!called || /^(?:RangeError|URIError)$/.test(called)) return !!called; if (BUILT_IN.test(called)) return false; const q = given(thrown, called, wraps); if (typeof q === 'string') unsure = q; return q !== true; };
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
      if (d) return !some(d.init, (w) => w.type === 'Identifier' && /^(?:e|err|error|ex|cause|reason)\w*$/i.test(w.name));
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
// The framework's own part in what a handler is given: ctx.db is not.
const ANSWERS = new Set(['json', 'text', 'html', 'body', 'send', 'code', 'status', 'type', 'header', 'get', 'set', 'redirect']);
const ASKS = new Set(['json', 'text', 'parseBody', 'formData', 'param', 'query', 'queries', 'header', 'valid', 'get']);
const REQUEST = /^(?:c|ctx|context|req|request|res|reply|response)$/;
const isReq = (n) => /^req(?:uest)?$/.test(n.name ?? (isMember(n) ? nameIn(n) : null) ?? '');
const isFn = (n) => /Function|(?:Object|Class|ClassPrivate)Method$/.test(n?.type ?? '');
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const nameIn = (n) => (n.computed ? (n.property.type === 'StringLiteral' ? n.property.value : null) : n.property.name ?? null);
const rootOf = (n) => { let at = bare(n); for (;;) { const up = isMember(at) ? at.object : isCall(at) ? at.callee : at?.type === 'AwaitExpression' ? at.argument : null; if (!up) return at; at = bare(up); } };
const ERR = /^(?:e|err|error|cause|ex)$/;

// A caught error's text among what something is made with; { cause: err } is
// kept with it and is not its text.
// parsed.error.issues[0]?.message: what a schema says of the caller's own input.
const ofInput = (n) => { const at = isMember(n) && nameIn(n) === 'message' ? bare(n.object) : null; return !!at && isMember(at) && at.computed && isMember(bare(at.object)) && /^(?:issues|errors)$/.test(nameIn(bare(at.object)) ?? ''); };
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

// What a name stands for among the functions around a place: a node, 'given'
// for a parameter and the like, or null when only the module has it.
function local(name, path) {
  const binds = (p) => some(p, (w) => w.type === 'Identifier' && w.name === name);
  for (let i = path.length - 1; i > 0; i--) {
    const n = path[i];
    if (n.type === 'CatchClause' && n.param && binds(n.param) || isFn(n) && n.params.some(binds)) return 'given';
    if (!Array.isArray(n.body) || n.type === 'ClassBody') { const d = (n.init ?? n.left)?.type === 'VariableDeclaration' && (n.init ?? n.left).declarations.some((q) => binds(q.id)); if (d) return 'given'; continue; }
    for (const s of n.body) {
      if (['FunctionDeclaration', 'ClassDeclaration'].includes(s.type) && s.id?.name === name) return { node: s, path: path.slice(0, i + 1) };
      const d = s.type === 'VariableDeclaration' && s.declarations.find((q) => binds(q.id));
      if (d) return d.id.type === 'Identifier' && d.init && s.kind === 'const' ? { node: d.init, path: path.slice(0, i + 1) } : 'given';
    }
  }
  return null;
}

// Everything a piece of code can throw, through the project's own functions:
//   made     classes of the project's, given another error's text
//   outside  what is asked for something: { package: [methods] }
//   reads    whether it reads a text of the caller's: JSON.parse, req.json()
//   lost     calls that name nothing which was found
export function throwsOf(ev, mod, node, wraps = new Set()) {
  const out = { made: new Set(), outside: new Map(), reads: false, lost: new Set() };
  const seen = new Map();
  const asks = (spec, method) => { if (!HARMLESS.test(spec)) out.outside.set(spec, [...out.outside.get(spec) ?? [], method]); };
  const value = (at, m, path, depth = 0) => {
    const n = bare(at);
    if (!n || depth > 12) return null;
    const next = (q) => value(q, m, path, depth + 1);
    if (n.type === 'AwaitExpression') return next(n.argument);
    if (isFn(n)) return { k: 'fn', node: n, mod: m };
    if (n.type === 'ThisExpression') { const c = path.findLast((q) => /^Class(?:Declaration|Expression)$/.test(q.type)); const v = c?.id && value(c.id, m, [m.program], depth + 1); return v?.k === 'cls' ? { k: 'one', cls: v } : null; }
    if (n.type === 'Identifier') {
      const near = local(n.name, path);
      if (near === 'given') return REQUEST.test(n.name) ? { k: 'request' } : null;
      if (near) return isFn(near.node) ? { k: 'fn', node: near.node, mod: m } : /^Class/.test(near.node.type) ? null : value(near.node, m, near.path, depth + 1);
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
  const enter = (f, args, held) => {
    if (!f.node?.body || !f.mod?.program) { out.lost.add('a function whose code was not read'); return; }
    const given = new Set(f.node.params.flatMap((p, i) => (args[i] && carries(args[i], held) ? [(p.type === 'TSParameterProperty' ? p.parameter : p.type === 'AssignmentPattern' ? p.left : p).name] : [])));
    const had = seen.get(f.node);
    if (had && [...given].every((g) => had.has(g))) return;
    seen.set(f.node, new Set([...had ?? [], ...given]));
    if (seen.size > 400) { out.lost.add('more than was read'); return; }
    walk(f.node.body, f.mod, [...pathOf(f.mod.program, f.node), f.node.body], given);
  };
  // The text an error of a class is made with, where the class says.
  const texted = (cls, args, held) => {
    for (let c = cls; c; c = c.sup) {
      const { ctor } = c;
      if (!ctor) continue;
      const names = new Set(ctor.node.params.flatMap((p, i) => (args[i] && carries(args[i], held) ? [(p.type === 'TSParameterProperty' ? p.parameter : p.type === 'AssignmentPattern' ? p.left : p).name] : [])));
      return some(ctor.node.body, (w) => isCall(w) && w.callee.type === 'Super' && w.arguments.some((a) => carries(a, names, NONE_NAMED)) || w.type === 'AssignmentExpression' && isMember(w.left) && nameIn(w.left) === 'message' && carries(w.right, names, NONE_NAMED));
    }
    return args.some((a) => carries(a, held));
  };
  const called = (n, m, path, held) => {
    const callee = bare(n.callee);
    if (['Super', 'Import'].includes(callee.type)) return;
    const f = value(callee, m, path);
    const method = isMember(callee) ? nameIn(callee) : null;
    if (f?.k === 'fn') return enter(f, n.arguments, held);
    if (f?.k === 'cls') { if (texted(f, n.arguments, held) && !ofOwn(m.program, n, wraps)) out.made.add(f); for (let c = f; c; c = c.sup) { if (c.ctor) enter(c.ctor, n.arguments, held); if (c.base && !(c.base.k === 'nat' && BUILT_IN.test(c.base.name ?? ''))) out.lost.add('a class of a package'); } return; }
    if (f?.k === 'global') { if (PARSES.test(f.name)) out.reads = true; else if (!TOTAL.test(f.name)) asks(f.name, method); return; }
    if (f?.k === 'x' && f.bound) { asks('a binding', method); return; }
    if (f?.k === 'x' && specOf(f)) { asks(specOf(f), method ?? callee.name); return; }
    if (f?.k === 'request' && (isReq(bare(callee.object)) ? ASKS : ANSWERS).has(method)) { if (isReq(bare(callee.object)) && /^(?:json|text|parseBody|formData)$/.test(method)) out.reads = true; return; }
    if (f?.k === 'nat' && TOTAL.test(f.name ?? '')) return;
    // redis.keys('*'), await queue.push(job)
    if (method !== null && PLAIN.has(method) && f?.k !== 'request' && path.at(-2)?.type !== 'AwaitExpression' && !(/^(?:keys|values|entries)$/.test(method) && n.arguments.length)) return;
    out.lost.add(method ?? callee.name ?? 'a call');
  };
  const walk = (n, m, path, held) => {
    const go = (q) => q && walk(q, m, [...path, q], held);
    if (n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') return;
    if (n.type === 'VariableDeclarator' && isFn(bare(n.init))) return;
    if (n.type === 'TryStatement' && n.handler) {
      const name = n.handler.param?.name;
      // throw e, throw failed(e), return { error: e.message }: it goes on.
      if (n.handler.param && some(n.handler.body, (w) => LEAVES.has(w.type) && some(w, (q) => q.type === 'Identifier' && (name === undefined || q.name === name)))) go(n.block);
      go(n.handler.body);
      go(n.finalizer);
      return;
    }
    if (isCall(n) || n.type === 'NewExpression') {
      called(n, m, path, held);
      for (const a of n.arguments) { const g = bare(a); if (['Identifier', 'MemberExpression'].includes(g.type)) { const f = value(g, m, path); if (f?.k === 'fn') enter(f, [], held); } }
    }
    // const asked = db.query(...); try { await asked }: begun before it.
    if (n.type === 'AwaitExpression' && !/Call|New|Import|TaggedTemplate|Conditional|Logical/.test(bare(n.argument).type) || n.type === 'ForOfStatement' && n.await) out.lost.add('what is waited for');
    // throw new Error(answer.error.message)
    if (n.type === 'ThrowStatement' && bare(n.argument).type === 'NewExpression' && bare(n.argument).arguments.some((a) => carries(a, held))) out.lost.add('another text');
    if (n.type === 'TaggedTemplateExpression') { const f = value(n.tag, m, path); if (f?.k === 'fn') enter(f, [], held); else if (f?.k === 'x' && specOf(f)) asks(specOf(f), 'a tagged text'); else out.lost.add('a tagged text'); }
    for (const k of kids(n)) go(k);
  };
  walk(node, mod, pathOf(mod.program, node), new Set());
  return out;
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
