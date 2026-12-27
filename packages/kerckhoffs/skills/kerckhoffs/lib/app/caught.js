// What the code around an answer says of the error it sends, read from where
// it stands and not from a trace: for a line that no followed route reached,
// and for what a try block can throw at all.

import { settled } from './values.js';
import { HARMLESS, specOf } from './known.js';
import { find } from './judge.js';

const BUILT_IN = /^(?:Error|TypeError|RangeError|SyntaxError|ReferenceError|EvalError|URIError|AggregateError|DOMException|Object)$/;
const LEAVES = new Set(['ReturnStatement', 'ThrowStatement', 'ContinueStatement', 'BreakStatement']);

const bare = (n) => (n && /^(?:TS(?:As|Satisfies|NonNull|TypeAssertion)|Parenthesized)/.test(n.type) ? bare(n.expression) : n);
// Asked of the same code for each error that is looked into: kept by the node.
const KIDS = new WeakMap();
const kids = (n) => {
  let of = KIDS.get(n);
  if (!of) {
    of = [];
    for (const k in n) { const v = n[k]; if (k !== 'loc' && k !== 'extra' && k !== 'typeAnnotation') for (const w of Array.isArray(v) ? v : [v]) if (typeof w?.type === 'string') of.push(w); }
    KIDS.set(n, of);
  }
  return of;
};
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
      else if (isCall(n) && n.arguments.some((a) => carries(a, NONE_HELD))) { const name = madeBy(named, p, bare(n.callee)); if (name) sites.push({ p, n, name }); }
      return false;
    });
  }
  // if (err instanceof BadAddress) throw new Refused(err.message): the text is
  // still the project's, unless BadAddress is given another's itself.
  const out = new Set();
  for (let had = -1; had !== out.size;) { had = out.size; for (const { p, n, name } of sites) if (!out.has(name) && !ofOwn(p, n, out, named)) out.add(name); }
  return out;
}
// Fault.refused(err.message), refused(err.message): the class of what a
// function of the project makes of the text it is given.
function madeBy(named, program, callee) {
  const own = isMember(callee) ? classOf(named, program, callee.object) : null;
  const made = own ? own.node?.body?.body.find((m) => m.static && m.key?.name === nameIn(callee)) : callee.type === 'Identifier' ? named(program, callee)?.node : null;
  if (!made?.params) return null;
  const given = new Set(made.params.map((q) => unwrapped(q)?.name ?? q.left?.name).filter(Boolean));
  let name = null;
  some(made.body, (n) => { if (n.type !== 'NewExpression' || !/^(?:Identifier|ThisExpression)$/.test(n.callee.type) || BUILT_IN.test(n.callee.name ?? '') || !n.arguments.some((a) => some(a, (w) => w.type === 'Identifier' && given.has(w.name)))) return false; name = n.callee.type === 'ThisExpression' || n.callee.name === own?.name ? own?.name : n.callee.name; return true; });
  return name;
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
  const asked = (at) => { const c = bare(at?.type === 'AwaitExpression' ? at.argument : at); if (!isCall(c)) return false; const v = named(program, c.callee); return ['json', 'text'].includes(nameIn(bare(c.callee))) || v?.k === 'x' && !QUIET.test(specOf(v) ?? ''); };
  let fetched = false;
  // err.issues.map((i) => i.message): i is a part of err.
  const whole = (root) => {
    const path = root?.type === 'Identifier' ? pathOf(program, root) : [];
    const b = path.length ? bound(root.name, path) : null;
    const call = b?.how === 'param' && b.param === b.fn.params[0] ? path[b.i - 1] : null;
    return isCall(call) && call.arguments[0] === b.fn && /^(?:map|flatMap)$/.test(nameIn(bare(call.callee)) ?? '') ? rootOf(bare(call.callee).object) : root;
  };
  for (const a of n.arguments) some(a, (w) => { const m = bare(w); if (m.type === 'MemberExpression' && m.property.name === 'message' && !ofInput(m)) { const said = bare(m.object); const from = rootOf(said); const root = whole(from); const on = said === from ? root : said; const b = root?.type === 'Identifier' ? bound(root.name, pathTo(program, n.start)) : null; if (b?.how === 'var' && asked(bare(b.init))) fetched = true; names.add(on === root || b?.how === 'catch' ? root?.name : undefined); } else if (m.type === 'Identifier' && ERR.test(m.name)) names.add(m.name); return false; });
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
export const LIBRARY = (spec) => DRIVER.test(spec) || CLIENTS.test(spec) || /^(?:@aws-sdk\/|aws-sdk(?:\/|$))/.test(spec);
// Why an error may be passed over, and the place in the code that shows it.
export const safe = (reason, evidence = null) => ({ reason, evidence });
// Of several answers, each null (a problem), a doubt or why it is safe, the one that counts.
export const worst = (said) => (said.includes(null) ? null : said.find((q) => typeof q === 'string') ?? said[0]);
export const homeOf = (spec) => spec.split('/').slice(0, spec[0] === '@' ? 2 : 1).join('/');
// Packages whose errors have no name, number or words that an app would choose
// for its own: a database's codes have a form of their own.
const APART = (spec) => DRIVER.test(spec) || SCHEMAS.test(spec) || FOR_ALL.test(spec) || QUIET.test(spec) || HARMLESS.test(spec) || /^(?:node:)?(?:crypto|fs(?:\/promises)?|stream(?:\/promises)?|buffer|zlib|child_process|assert)$|^(?:(?:@node-rs\/)?(?:bcrypt|argon2)|bcryptjs|prom-client|sanitize-html|ipaddr\.js|tsyringe|jose|jsonwebtoken|ms|sanitize-filename|slugify|fetch|AbortSignal|AbortController|Response|Request|Headers|FormData|Blob|caches|a binding)$/.test(spec);
// The first that is asked there and may raise an error with the same name,
// code, number or words as one of the project's. all: no driver is let off.
export const stranger = (specs, all = false) => [...specs].find((s) => !APART(s) || all && DRIVER.test(s)) ?? null;
export const SAME = (spec, what) => `an error of ${homeOf(spec)} may have the same ${what}, and what it says is not known here`;
// Whether something of a package is asked in a try block.
export const askedOf = (thrown, spec) => !!thrown && [...thrown.outside.keys()].some((s) => homeOf(s) === homeOf(spec));
export const ofPackage = (name, spec) => `${name} is a class of ${homeOf(spec)}, and what an error of that says is not known here`;
export const UNSET = 'it is sent only where NODE_ENV is not production, and what NODE_ENV is where this runs could not be told';
// Errors a framework raises for the caller to read.
export const FOR_ALL = /^(?:hono(?!\/client)(?:\/.*)?|@hono\/.*|fastify|@fastify\/.*|http-errors)$/;
// What a schema says of what it was given, which is the caller's own input
// unless the try block has it read something else.
export const SCHEMAS = /^(?:zod(?:\/.*)?|valibot|yup|joi|ajv(?:-.*)?|superstruct|arktype|@sinclair\/typebox(?:\/.*)?)$/;
export function ofSchema(thrown) {
  const read = (thrown?.parsed ?? []).filter((p) => p.name === 'a schema');
  // Where all of it was read and no schema reads a thing, none can fail there.
  if (!read.length && (!thrown || thrown.lost.size || stranger(thrown.outside.keys()))) return 'it is what a schema says, and no schema was seen to read what the caller sent there';
  return read.some((p) => p.from.has('server')) ? 'it is what a schema says of something the server keeps, which names its fields and may have a part of it' : read.some((p) => p.from.has('unknown')) ? 'it is what a schema says of something, and whether that is what the caller sent was not seen' : safe('schema-of-the-callers-input', read[0]?.node ?? null);
}
// A text saying what is unsure of it, where that cannot be told.
export function ownError(program, at, name, wraps, texts = [], thrown = null, named = NOTHING, part = 'message') {
  const path = pathTo(program, at);
  const is = (n) => bare(n)?.type === 'Identifier' && bare(n).name === name;
  const drivers = new Set((program.body ?? []).filter((s) => s.type === 'ImportDeclaration' && LIBRARY(s.source.value)).flatMap((s) => s.specifiers.map((q) => q.local.name)));
  const own = (n) => {
    const c = bare(n);
    const root = rootOf(c);
    if (drivers.has(root?.name)) return false;
    const called = c?.name ?? c?.property?.name;
    if (!called || /^(?:RangeError|URIError)$/.test(called)) return !!called;
    if (BUILT_IN.test(called)) return false;
    const v = named(program, c);
    const spec = v?.k === 'x' ? specOf(v) : null;
    if (spec) {
      if (LIBRARY(spec) || askedOf(thrown, spec)) return false;
      const doubt = FOR_ALL.test(spec) ? safe('class-of-the-framework', c) : SCHEMAS.test(spec) ? ofSchema(thrown) : ofPackage(called, spec);
      if (typeof doubt === 'string') unsure = doubt;
      return doubt !== null;
    }
    const cls = v?.k === 'cls' ? v : null;
    const q = given(thrown, cls?.name ?? called, wraps, cls);
    if (typeof q === 'string') unsure = q;
    if (q === true) return false;
    const words = thrown ? wordsOf(thrown, cls ?? called, part) : safe('own-words', c);
    if (typeof words === 'string') unsure = words; else if (!cls && named !== NOTHING) unsure ??= `where ${called} comes from was not read`;
    return words !== null;
  };
  let unsure = null;
  const text = (n) => { const m = bare(n); return /^(?:Optional)?MemberExpression$/.test(m?.type) && m.property.name === 'message' && is(m.object); };
  // What holds of it where the test came out as `yes`.
  const says = (n, yes) => {
    if (part === 'stack') return false;
    const t = bare(n);
    if (t?.type === 'UnaryExpression' && t.operator === '!') return says(t.argument, !yes);
    if (t?.type === 'LogicalExpression') return (t.operator === '&&') === yes ? says(t.left, yes) || says(t.right, yes) : says(t.left, yes) && says(t.right, yes);
    if (/^(?:Optional)?CallExpression$/.test(t?.type) && yes && ['includes', 'startsWith'].includes(bare(t.callee).property?.name) && text(bare(t.callee).object)) { const [a] = t.arguments; if (a?.type !== 'StringLiteral' || !itsOwn(a.value, texts)) return false; const by = thrown && stranger(thrown.outside.keys()); if (by) unsure ??= SAME(by, 'words'); return true; }
    if (t?.type === 'BinaryExpression') return t.operator === 'instanceof' ? yes && is(t.left) && own(t.right) : /^[!=]==?$/.test(t.operator) && (t.operator[0] === '=') === yes && [[t.left, t.right], [t.right, t.left]].some(([a, b]) => text(a) && b.type === 'StringLiteral');
    return false;
  };
  const dev = (n, yes) => { const t = bare(n); if (t?.type === 'UnaryExpression' && t.operator === '!') return dev(t.argument, !yes); if (t?.type === 'LogicalExpression') return (t.operator === '&&') === yes && (dev(t.left, yes) || dev(t.right, yes)); if (t?.type === 'BinaryExpression' && /^[!=]==?$/.test(t.operator)) { const [a, b] = t.left.type === 'StringLiteral' ? [t.right, t.left] : [t.left, t.right]; return b.type === 'StringLiteral' && some(a, (w) => /^(?:NODE|APP)_ENV$/.test(w.name ?? '')) && ((t.operator[0] === '=') === yes ? /^(?:dev|development|test|local)$/i.test(b.value) : /^prod/i.test(b.value) && !!(unsure ??= UNSET)); } return false; };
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

// Packages known to throw nothing that is worth hiding: a text of their own, or
// none at all. One that is not here is asked for something, and what it says of
// that is not known.
const QUIET = /^(?:pino(?:-.*)?|winston|consola|debug|chalk|dayjs(?:\/.*)?|date-fns(?:\/.*)?|luxon|moment|lodash(?:[-./].*)?|es-toolkit(?:\/.*)?|radash|remeda|ramda|nanoid(?:\/.*)?|uuid|ulidx?|superjson|@paralleldrive\/cuid2|qs|mime(?:-types)?|escape-html|he|validator(?:\/.*)?|clsx|@opentelemetry\/.*|@sentry\/.*|posthog-node|(?:node:)?(?:path|util|url|os|buffer|perf_hooks|async_hooks|timers(?:\/promises)?))$/;
// Of these, the ones whose error quotes what they were given to read.
const READS = [[/^superjson$/, /^(?:parse|deserialize)$/], [/^ms$/, /^/], [/^(?:node:)?url$/, /^(?:URL|parse|fileURLToPath)$/]];
// A schema's error names the fields of what it was given, and some of it.
const SCHEMA = /^(?:zod(?:\/.*)?|valibot|yup|joi)$/;
// What runs a function it is given, or gives back one that does.
const RUNS = /^(?:retry|try\w*|attempt\w*|memo\w*|once|debounce|throttle|parallel|defer|guard|partial\w*|flow\w*|pipe\w*|compose\w*|promisify|callbackify|start(?:Active)?Span\w*|with\w*|wrap\w*|bind|run)$/;
// Methods of texts, lists, dates and numbers, which throw nothing worth hiding.
const PLAIN = new Set(['localeCompare', 'normalize', 'repeat', 'toSorted', 'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'split', 'join', 'slice', 'substring', 'replace', 'replaceAll', 'padStart', 'padEnd', 'match', 'matchAll', 'test', 'startsWith', 'endsWith', 'includes', 'indexOf', 'lastIndexOf', 'charAt', 'charCodeAt', 'codePointAt', 'at', 'map', 'filter', 'reduce', 'forEach', 'some', 'every', 'flat', 'flatMap', 'concat', 'reverse', 'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'keys', 'values', 'entries', 'getTime', 'toISOString', 'toFixed', 'getFullYear', 'getMonth', 'getDate', 'getHours', 'toString']);
const TOTAL = /^(?:Object|Array|Number|String|Boolean|Math|Date|Map|Set|WeakMap|WeakSet|Symbol|console|parseInt|parseFloat|isNaN|isFinite|encodeURIComponent|structuredClone|setTimeout|clearTimeout|setInterval|clearInterval|crypto|TextEncoder|Error|RangeError|Buffer|(?:Big)?(?:Int|Uint|Float)\d+(?:Clamped)?Array|ArrayBuffer|DataView|btoa|performance|queueMicrotask|setImmediate|clearImmediate)$/;
// Their errors quote what they were given to read, and nothing of the server.
const PARSES = /^(?:JSON|RegExp|URL|URLSearchParams|BigInt|decodeURIComponent|decodeURI|atob|TextDecoder)$/;
// Those of them whose error has the text itself.
const QUOTES = /^(?:JSON|RegExp|URL|BigInt)$/;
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
const typesIn = (n) => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(typesIn) : [...(n.type === 'TSTypeReference' ? [n.typeName.name ?? n.typeName.left?.name] : /^TS(?:ImportType|TypeQuery)$/.test(n.type) ? [null] : /^(?:TSExpressionWithTypeArguments|TSInterfaceHeritage|TSClassImplements)$/.test(n.type) ? [n.expression.name ?? null] : []), ...Object.entries(n).flatMap(([k, v]) => (k === 'loc' ? [] : typesIn(v)))]);
const PLAIN_TYPES = /^(?:Promise|PromiseLike|Awaited|Date|Record|Partial|Required|Readonly|Pick|Omit|Exclude|Extract|NonNullable|ReturnType|Parameters|Array|ReadonlyArray|Map|ReadonlyMap|Set|ReadonlySet|Iterable|AsyncIterable|Uint8Array|ArrayBuffer|Buffer|URL|AbortSignal|Error)$/;
// Whether a type leads to a package or a class, whose errors are then known of,
// or to a name that was not found: only a shape that is all read says nothing.
function leadsOn(ev, m, type, depth = 0, seen = new Set()) {
  return typesIn(type).some((name) => {
    if (!name || depth > 6) return true;
    const key = `${m.file}:${name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const said = (m.program.body ?? []).map((s) => s.declaration ?? s).filter((s) => s?.id?.name === name);
    if (said.length) return said.some((s) => !/^TS(?:Interface|TypeAlias|Enum)Declaration$/.test(s.type) || leadsOn(ev, m, [s.extends, s.typeAnnotation, s.body], depth + 1, seen));
    const from = importedFrom(m.program, name);
    if (!from) return !PLAIN_TYPES.test(name);
    const file = ev.modules?.resolve(m.file, from)?.file;
    const to = file && ev.files.get(file);
    const called = m.program.body.flatMap((s) => (s.type === 'ImportDeclaration' ? s.specifiers : [])).find((q) => q.local.name === name)?.imported?.name;
    return !to?.program || !called || leadsOn(ev, to, { type: 'TSTypeReference', typeName: { name: called } }, depth + 1, seen);
  });
}
// The type of one thing in what a parameter is given, or of all of it.
const typeOfPart = (param, key) => { const type = unwrapped(param).typeAnnotation?.typeAnnotation; return (key && type?.type === 'TSTypeLiteral' && type.members.find((q) => q.key?.name === key)?.typeAnnotation) || type; };
// Whether a parameter named as a framework names what a handler is given is
// that: true, false, or null where only its name says so.
function isHttp(ev, m, b) {
  if (b?.how !== 'param') return false;
  const p = unwrapped(b.param);
  if (p.type !== 'Identifier') return null;
  const type = typeName(p);
  return type === null || type === '' ? null : typed(ev, m, type);
}
const FRAMEWORK = /^(?:hono|@hono\/.*|fastify|@fastify\/.*|express|(?:node:)?https?)(?:\/.*)?$/;
function typed(ev, m, name, depth = 0) {
  const from = importedFrom(m.program, name);
  if (from !== null && FRAMEWORK.test(from)) return true;
  if (from !== null) {
    const at = m.file && ev.modules?.resolve(m.file, from);
    if (at?.ext) return false;
    const to = at?.file && ev.files.get(at.file);
    return to?.program && depth < 4 ? typed(ev, to, name, depth + 1) : null;
  }
  const said = (m.program.body ?? []).map((s) => s.declaration ?? s).filter((s) => s?.id?.name === name);
  if (said.some((s) => s.type === 'ClassDeclaration')) return false;
  if (!said.length) return /^(?:Request|Response)$/.test(name) || null;
  // type AppContext = Context<Env>, interface AppRequest extends FastifyRequest
  const of = [];
  const refs = (n) => (n?.type === 'TSTypeReference' ? [n.typeName.name] : ['TSUnionType', 'TSIntersectionType'].includes(n?.type) ? n.types.flatMap(refs) : []);
  for (const s of said) of.push(...(s.extends ?? []).map((q) => q.expression.name), ...refs(s.typeAnnotation));
  const all = depth < 4 ? of.map((q) => (q && q !== name ? typed(ev, m, q, depth + 1) : null)) : [null];
  return all.includes(true) || (all.includes(null) ? null : false);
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
//   news     errors the project makes itself: [{ cls, message, fields, caused }],
//            each with whose the texts in it are
//   guess    what was taken to be harmless and not shown to be, as a doubt
//   parsed   texts read by what quotes them: [{ name, from }], from being any
//            of 'caller', 'server' and 'unknown'
//   lost     calls that name nothing which was found
export function throwsOf(ev, mod, node, wraps = new Set(), named = NOTHING, followed = false) {
  const out = { made: new Set(), kept: false, caused: false, outside: new Map(), reads: false, parsed: [], lost: new Set(), handed: new Set(), astray: new Set(), news: [], guess: new Set(), deep: false, block: node };
  const seen = new Map();
  // What the parameters of a function that was entered were given.
  const given = new Map();
  const calling = new Set();
  const { getters, iterates } = wordsIn(ev);
  // The catch clauses whose try block is read as well.
  const entered = new Set();
  const asks = (spec, method) => { if (!QUIET.test(spec)) out.outside.set(spec, [...out.outside.get(spec) ?? [], method]); };
  // Where a route was followed to the block, what its handler is given is known.
  const outer = pathOf(mod.program, node).filter(isFn);
  const http = (m, b, path) => {
    const is = isHttp(ev, m, b);
    if (is !== null) return is ? { k: 'request' } : null;
    const up = path[b.i - 1];
    const handler = isCall(up) && isMember(bare(up.callee)) && up.arguments.includes(b.fn) && !WALKS.test(nameIn(bare(up.callee)) ?? '');
    return { k: 'request', guess: !(followed && outer.includes(b.fn)) && !handler };
  };
  const got = (b, name) => given.get(b.fn)?.get(name);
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
        if (near.how === 'param') { const v = got(near, n.name); return v !== undefined && (v !== null || !REQUEST.test(n.name)) ? v : REQUEST.test(n.name) ? http(m, near, path) : null; }
        const up = path.slice(0, near.i + 1);
        if (near.how === 'said') return isFn(near.node) ? { k: 'fn', node: near.node, mod: m } : null;
        if (near.how !== 'var' || !near.init) return null;
        // const { req } = c
        if (near.id.type !== 'Identifier') return REQUEST.test(n.name) && ((v) => (v?.k === 'request' ? v : null))(value(near.init, m, up, depth + 1));
        return near.kind === 'const' ? value(near.init, m, up, depth + 1) : null;
      }
      const cell = m.env.find(n.name);
      if (!cell) return { k: 'global', name: n.name };
      return settled(ev.read(cell));
    }
    if (n.type === 'ObjectExpression') return { k: 'written', node: n, mod: m, path };
    if (n.type === 'NewExpression') { const c = next(n.callee); return c?.k === 'cls' ? { k: 'one', cls: c } : c?.k === 'x' && specOf(c) || c?.k === 'global' ? c : null; }
    if (isCall(n)) { const f = next(n.callee); return f?.k === 'x' && (specOf(f) || f.bound) || f?.k === 'global' || f?.k === 'request' && /^(?:status|code|header|type)$/.test(nameIn(bare(n.callee)) ?? '') ? f : null; }
    if (!isMember(n)) return null;
    const o = next(n.object);
    const k = nameIn(n);
    if (!o || k === null) return null;
    if (o.k === 'request') return k === 'env' ? { k: 'x', bound: true } : ANSWERS.has(k) || ASKS.has(k) || ['req', 'res', 'headers', 'raw'].includes(k) ? o : null;
    if (o.k === 'global' || o.k === 'x' && specOf(o)) return o;
    if (o.k === 'x' && o.bound) return o;
    if (o.k === 'written') {
      const q = o.node.properties.findLast((w) => w.type === 'SpreadElement' || !w.computed && (w.key.name ?? w.key.value) === k);
      return q?.type === 'ObjectMethod' ? { k: 'fn', node: q, mod: o.mod, getter: q.kind === 'get' } : q?.type === 'ObjectProperty' ? value(q.value, o.mod, o.path, depth + 1) : null;
    }
    // Asked of the evaluator, a getter would run and be gone.
    if (o.k === 'obj') { const f = o.props.get(k) ?? within2(o.cls, k); if (f?.getter) return f; }
    const cls = o.k === 'one' ? o.cls : null;
    if (cls) { for (let c = cls; c; c = c.sup) { const f = c.methods.get(k); if (f) return f; } return null; }
    if (o.k === 'cls') { for (let c = o; c; c = c.sup) { const f = c.statics.get(k); if (f) return settled(f); } return null; }
    if (!['obj', 'x'].includes(o.k)) return null;
    try { return settled(ev.member(o, k, null, true)); } catch { return null; }
  };
  // Whose a text is: the caller's, the server's own (and there a setting, a
  // secret, a file, or what another service said), not known; a text written in the code is nobody's.
  // Functions that call each other in many ways are gone through once, and past
  // a bound what is left is not known.
  const worked = new WeakMap();
  let asked = 0;
  let short = 0;
  const whose = (at, m, path, ctx, depth = 0) => {
    const n = bare(at);
    if (!n) return fixed();
    if (depth > 10 || asked > 20000) { short++; return only('unknown'); }
    if (!worked.has(ctx)) worked.set(ctx, new Map());
    const had = worked.get(ctx).get(n);
    if (had) return new Set(had);
    asked++;
    const before = short;
    const said = whoseOf(n, m, path, ctx, depth);
    if (short === before) worked.get(ctx).set(n, new Set(said));
    return said;
  };
  const whoseOf = (n, m, path, ctx, depth) => {
    const next = (q) => whose(q, m, path, ctx, depth + 1);
    const all = (list) => new Set(list.flatMap((q) => (q ? [...next(q)] : [])));
    if (/Literal$/.test(n.type) && n.type !== 'TemplateLiteral' || isFn(n)) return fixed();
    if (['AwaitExpression', 'SpreadElement', 'UnaryExpression'].includes(n.type)) return ['typeof', '!', '-', '+'].includes(n.operator) && n.operator !== '+' ? fixed() : next(n.argument);
    if (n.type === 'TemplateLiteral') return all(n.expressions);
    if (n.type === 'BinaryExpression' && !['+'].includes(n.operator)) return fixed();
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
        // A number or one of a few fixed words says nothing.
        if (saysLittle(unwrapped(b.param)?.typeAnnotation?.typeAnnotation)) return fixed();
        const req = REQUEST.test(n.name) ? http(m, b, path) : null;
        if (req) return only(req.guess ? 'unknown' : 'caller');
        // lines.map((line) => JSON.parse(line))
        const call = path[b.i - 1];
        const over = call && isCall(call) && call.arguments.includes(b.fn) && isMember(bare(call.callee)) && WALKS.test(nameIn(bare(call.callee)) ?? '') ? bare(call.callee).object : null;
        return over ? whose(over, m, path.slice(0, b.i), ctx, depth + 1) : only('unknown');
      }
      if (b?.how === 'loop') return b.init ? whose(b.init, m, up, ctx, depth + 1) : fixed();
      if (b?.how === 'var') {
        const set = [];
        some(path[b.i], (w) => {
          if (w.type === 'AssignmentExpression' && (b.kind !== 'const' && names(w.left).includes(n.name) || isMember(w.left) && rootOf(w.left)?.name === n.name)) set.push(w.right);
          if (isCall(w) && isMember(bare(w.callee)) && GATHERS.test(nameIn(bare(w.callee)) ?? '') && rootOf(w.callee)?.name === n.name) set.push(...w.arguments);
          return false;
        });
        if (!b.init && !set.length) return only('unknown');
        return new Set([...b.init ? whose(b.init, m, up, ctx, depth + 1) : [], ...set.flatMap((w) => [...whose(w, m, up, ctx, depth + 1)])]);
      }
      // The text of a caught error is said in made and in lost.
      if (b?.how === 'catch') return fixed();
      if (b) return only('unknown');
      const cell = m.env.find(n.name);
      return cell ? held(settled(ev.read(cell))) : n.name === 'process' ? secret() : only('unknown');
    }
    if (isMember(n)) {
      if (/^(?:length|size|status|statusCode|statusText|ok)$/.test(nameIn(n) ?? '')) return fixed();
      const root = rootOf(n);
      if (root?.type === 'Identifier' && !['message', 'stack'].includes(nameIn(n)) && bound(root.name, path)?.how === 'catch') return only('unknown');
      if (root?.type === 'MetaProperty' || root?.type === 'Identifier' && root.name === 'process' && !bound('process', path)) return secret();
      const o = value(n.object, m, path);
      if (o?.k === 'x' && o.bound) return secret();
      if (o?.k === 'obj' && nameIn(n) !== null) { const f = value(n, m, path); if (f && f.k !== 'fn') return held(f); }
      if (o?.k === 'request') return nameIn(n) === 'env' ? secret() : o.guess ? only('unknown') : isReq(bare(n.object)) || /^(?:req|request|raw)$/.test(nameIn(n) ?? '') || nameIn(bare(n.object)) === 'raw' ? only('caller') : only('unknown');
      return next(n.object);
    }
    if (isCall(n) || n.type === 'NewExpression') {
      const callee = bare(n.callee);
      const f = value(callee, m, path);
      if (f?.k === 'request') return isReq(bare(callee.object)) && !f.guess ? only('caller') : only('unknown');
      // How many, or whether: a number that was a text of the server's is a setting still.
      if (f?.k === 'global') return /^(?:Date|Math)$/.test(f.name) ? fixed() : /^(?:Number|parseInt|parseFloat|BigInt)$/.test(f.name) ? (all(n.arguments).has('server') ? only('unknown') : fixed()) : TOTAL.test(f.name) || PARSES.test(f.name) ? all(n.arguments) : /^(?:fetch|process|require|Bun|Deno)$/.test(f.name) ? secret() : only('unknown');
      if (f?.k === 'x' && f.bound) return only('server');
      if (f?.k === 'x' && specOf(f)) { const spec = specOf(f); return /^(?:node:)?(?:fs(?:\/promises)?|os|child_process|process)$/.test(spec) ? secret() : madeOf(f, callee) ? only('unknown') : FRAMEWORK.test(spec) || SCHEMA.test(spec) || QUIET.test(spec) ? all(n.arguments) : only('server'); }
      if (f?.k === 'fn' && calling.has(f.node)) short++;
      if (f?.k === 'fn' && f.node?.body && f.mod?.program && !calling.has(f.node)) {
        calling.add(f.node);
        try {
          const at2 = pathOf(f.mod.program, f.node);
          const ctx2 = taking(f.node.params, n.arguments, m, path, ctx);
          if (f.node.body.type !== 'BlockStatement') return whose(f.node.body, f.mod, [...at2, f.node.body], ctx2, depth + 1);
          const said = [];
          within(f.node.body, (w) => { if (w.type === 'ReturnStatement' && w.argument) said.push(...whose(w.argument, f.mod, pathOf(f.mod.program, w), ctx2, depth + 1)); });
          return new Set(said);
        } finally { calling.delete(f.node); }
      }
      return isMember(callee) && f?.k !== 'fn' ? all([callee.object, ...n.arguments]) : new Set([...all(n.arguments), 'unknown']);
    }
    return only('unknown');
  };
  // What a value the evaluator worked out holds.
  const held = (v) => {
    if (v.k === 'c' || v.k === 'fn' || v.k === 'cls' || v.k === 'nat') return fixed();
    if (v.k === 'any') return new Set(v.alts.flatMap((a) => [...held(settled(a.v))]));
    // MAX_BYTES = Number(process.env.MAX_BYTES): a number tells no secret.
    if (v.k === 'x' && (/^(?:Number|parseInt|parseFloat)$/.test(v.name ?? '') || ['*', '/', '%'].includes(v.op))) return only('unknown');
    if (find(v, (w) => !!w.env)) return secret();
    if (v.k === 'arr' && !v.open) return new Set(v.items.flatMap((w) => [...held(settled(w))]));
    if (v.k === 'obj' && !v.spread.length) return new Set([...v.props.values()].flatMap((w) => (settled(w) === v ? [] : [...held(settled(w))])));
    return only(v.k === 'x' && specOf(v) && !QUIET.test(specOf(v)) && !SCHEMA.test(specOf(v)) ? 'server' : 'unknown');
  };
  const parses = (name, args, m, path, ctx) => out.parsed.push({ name, from: new Set(args.flatMap((a) => [...whose(a, m, path, ctx)])) });
  const taking = (params, args, m, path, ctx) => {
    const got = { held: new Set(), from: new Map(), vals: new Map() };
    const loose = args.some((a) => a.type === 'SpreadElement') || params.some((p) => some(p, (w) => w.type === 'RestElement'));
    for (const [name, arg] of handed(params, args)) {
      if (carries(arg, ctx.held)) got.held.add(name);
      got.from.set(name, new Set([...got.from.get(name) ?? [], ...whose(arg, m, path, ctx)]));
      if (!loose) got.vals.set(name, value(arg, m, path));
    }
    got.sure = new Set(params.filter((p, i) => !loose && args[i] && (/Literal$|^(?:Array|Object|New|Function|ArrowFunction)Expression$/.test(bare(args[i]).type) && bare(args[i]).type !== 'NullLiteral')));
    return got;
  };
  const enter = (f, taken) => {
    if (!f.node?.body || !f.mod?.program) { out.lost.add('a function whose code was not read'); return; }
    const had = seen.get(f.node);
    const vals = given.get(f.node) ?? new Map();
    let other = false;
    for (const [k, v] of taken.vals ?? []) if (!vals.has(k)) vals.set(k, v); else if (vals.get(k) !== null && !same(vals.get(k), v)) { vals.set(k, null); other = true; }
    given.set(f.node, vals);
    if (had && !other && [...taken.held].every((g) => had.held.has(g)) && [...taken.from].every(([k, w]) => had.from.has(k) && [...w].every((q) => had.from.get(k).has(q)))) return;
    const ctx = { held: new Set([...had?.held ?? [], ...taken.held]), from: new Map(had?.from) };
    for (const [k, w] of taken.from) ctx.from.set(k, new Set([...ctx.from.get(k) ?? [], ...w]));
    seen.set(f.node, { held: new Set(ctx.held), from: ctx.from });
    if (seen.size > 400) { out.lost.add('more than was read'); return; }
    learn(f.mod.program);
    const at = pathOf(f.mod.program, f.node);
    // (text = readFileSync(path)) => ...: what was left out is worked out there.
    for (const p of f.node.params) if (!(p.type === 'AssignmentPattern' && taken.sure?.has(p))) walk(p, f.mod, [...at, p], ctx);
    const known = ctx.held.size;
    walk(f.node.body, f.mod, [...at, f.node.body], ctx);
    // A text kept on one turn of a loop is thrown on another.
    if (ctx.held.size > known) walk(f.node.body, f.mod, [...at, f.node.body], ctx);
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
  // Whose texts an error of the project's own is made of, in its message and in
  // its other fields.
  const written = (cls, args, m, path, ctx, depth = 0) => {
    for (let c = cls; c; c = c.sup) {
      const { ctor } = c;
      if (!ctor) continue;
      if (depth > 5 || !c.mod?.program) return { message: only('unknown'), fields: fixed() };
      const at = pathOf(c.mod.program, ctor.node);
      const ctx2 = taking(ctor.node.params, args, m, path, ctx);
      const out2 = { message: new Set(), fields: new Set() };
      const add = (k, set) => { for (const q of set) out2[k].add(q); };
      const said = (w, q) => whose(q, c.mod, pathOf(c.mod.program, w), ctx2);
      for (const p of ctor.node.params) if (p.type === 'TSParameterProperty') for (const k of names(p)) add('fields', ctx2.from.get(k) ?? []);
      some(ctor.node.body, (w) => {
        if (isCall(w) && w.callee.type === 'Super') { const up = written(c.sup, w.arguments, c.mod, pathOf(c.mod.program, w), ctx2, depth + 1); add('message', up.message); add('fields', up.fields); }
        if (w.type === 'AssignmentExpression' && isMember(w.left) && !['cause', 'stack', 'name'].includes(nameIn(w.left))) add(nameIn(w.left) === 'message' ? 'message' : 'fields', said(w, w.right));
        return false;
      });
      return out2;
    }
    return { message: args[0] ? whose(args[0], m, path, ctx) : fixed(), fields: new Set(args.slice(1).flatMap((a) => (bare(a).type === 'ObjectExpression' ? [] : [...whose(a, m, path, ctx)]))) };
  };
  const isError = (cls) => { for (let c = cls; c; c = c.sup) if (c.base) return c.base.k === 'nat' && BUILT_IN.test(c.base.name ?? '') && c.base.name !== 'Object'; return false; };
  const causes = (args) => args.some((a) => bare(a).type === 'ObjectExpression' ? bare(a).properties.some((q) => q.type === 'SpreadElement' || ['cause', 'originalError'].includes(q.key.name)) : bare(a).type === 'Identifier' && ERR.test(bare(a).name));
  const made = (cls, n, m, path, ctx) => {
    const { message, fields } = written(cls, n.arguments, m, path, ctx);
    out.news.push({ cls, node: n, message, fields, caused: causes(n.arguments) });
  };
  // bad.detail = kept, and Object.assign(new Error(text), { kept }).
  const setOn = (cls, n, key, at, m, path, ctx) => {
    if (['cause', 'originalError', 'stack', 'name'].includes(key)) { if (key === 'cause') out.caused = true; return; }
    const from = whose(at, m, path, ctx);
    out.news.push({ cls, node: n, message: key === 'message' ? from : fixed(), fields: key === 'message' ? fixed() : from, caused: false });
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
      if (isError(f)) made(f, n, m, path, ctx);
      for (let c = f; c; c = c.sup) {
        if (c.ctor) enter(c.ctor, taking(c.ctor.node.params, n.arguments, m, path, ctx));
        for (const { value: q } of c.fields) if (q && !isFn(bare(q)) && c.mod?.program) walk(q, c.mod, pathOf(c.mod.program, q), { held: new Set(), from: new Map() });
        if (c.base && !(c.base.k === 'nat' && BUILT_IN.test(c.base.name ?? ''))) out.lost.add('a class of a package');
      }
      return;
    }
    if (f?.k === 'global') {
      if (f.name === 'Object' && method === 'assign') for (const a of n.arguments.slice(1)) for (const q of bare(a).type === 'ObjectExpression' ? bare(a).properties : [{ value: a }]) setOn(null, n, q.key?.name ?? q.key?.value ?? null, q.value ?? q.argument ?? a, m, path, ctx);
      if (n.type === 'NewExpression' && BUILT_IN.test(f.name) && n.arguments.some((a) => carries(a, ctx.held))) out.lost.add('another text');
      if (BUILT_IN.test(f.name) && f.name !== 'Object') made(null, n, m, path, ctx);
      if (f.name === 'Promise' && /^(?:all|allSettled|any|race|resolve)$/.test(method ?? '')) {
        // Promise.all([asked, begun()]), where asked was begun before the try block.
        const [of] = n.arguments.map(bare);
        const each = of?.type === 'ArrayExpression' ? of.elements.filter(Boolean).map((q) => (q.type === 'SpreadElement' ? q.argument : q)) : of ? [of] : [];
        if (method !== 'allSettled' && !each.every((q) => begun(q) || here(q, path))) out.lost.add('what is waited for');
        return;
      }
      if (QUOTES.test(f.name)) { if (!/^(?:stringify|canParse|createObjectURL|revokeObjectURL|asIntN|asUintN)$/.test(method ?? '')) parses(f.name, n.arguments, m, path, ctx); } else if (PARSES.test(f.name)) { if (n.arguments.some((a) => whose(a, m, path, ctx).has('caller'))) out.reads = true; } else if (!TOTAL.test(f.name)) asks(f.name, method);
      return;
    }
    if (f?.k === 'x' && f.bound) { asks('a binding', method); return; }
    if (f?.k === 'x' && specOf(f)) {
      const spec = specOf(f);
      const as = method ?? callee.name ?? '';
      // new APIError('FORBIDDEN', { message }): a package's class, and the project's words.
      if (n.type === 'NewExpression' && /(?:Error|Exception)$/.test(as) && !LIBRARY(spec)) {
        const words = new Set(n.arguments.flatMap((a) => (bare(a).type === 'ObjectExpression' ? bare(a).properties.map((q) => q.value ?? q.argument) : [a])).flatMap((a) => (a && !isFn(a) ? [...whose(a, m, path, ctx)] : ['unknown'])));
        if (n.arguments.some((a) => carries(a, ctx.held))) out.lost.add('another text');
        out.news.push({ cls: null, of: `${homeOf(spec)} ${as}`, node: n, message: words, fields: words, caused: causes(n.arguments) });
        return;
      }
      if (SCHEMA.test(spec)) {
        if (/^(?:parse|parseAsync|assert)$/.test(as) || /^(?:yup|joi)$/.test(spec) && /^(?:validate(?:Sync|Async)?|cast|attempt)$/.test(as)) out.parsed.push({ name: 'a schema', node: n, from: new Set((spec === 'valibot' ? n.arguments.slice(1) : n.arguments).flatMap((a) => [...whose(a, m, path, ctx)])) });
        // What a refinement of the project's own does runs in there too.
        if (/parse|^assert$/i.test(as)) for (const g of functionsOf(f, n.arguments.map((a) => value(a, m, path)))) enter(g, { held: new Set(), from: new Map() });
        return;
      }
      const made2 = madeOf(f, callee);
      if (made2) { for (const g of made2) if (g?.k === 'fn') enter(g, { held: new Set(), from: new Map() }); else out.lost.add(as); }
      if (READS.some(([of, by]) => of.test(spec) && by.test(as))) { parses(/url$/.test(spec) ? 'URL' : 'JSON', n.arguments, m, path, ctx); return; }
      if (QUIET.test(spec) && RUNS.test(as) && n.arguments.some((a) => !isFn(bare(a)) && !/Literal$|^(?:Array|Object)Expression$/.test(bare(a).type) && !['fn', 'c'].includes(value(a, m, path)?.k))) out.lost.add(as);
      if (FOR_ALL.test(spec) && n.arguments.some((a) => carries(a, ctx.held))) out.lost.add('another text');
      asks(spec, as);
      return;
    }
    if (f?.k === 'request') {
      const on = bare(callee.object);
      // response.json(), of an answer that was fetched and handed on;
      // request.query('SELECT'), which only c.req has as a function.
      const other = isReq(on) ? on.type === 'Identifier' && method === 'query' && importedFrom(m.program, typeName(bound(on.name, path)?.param) ?? '') !== 'hono' && !ofHono(on, m, path) : ['json', 'text', 'body'].includes(method) && !n.arguments.length;
      if (!other && (isReq(on) ? ASKS : ANSWERS).has(method)) { if (f.guess) out.guess.add(`what ${rootOf(callee)?.name ?? 'it'} is, on which ${method}() is called, was not seen`); if (isReq(on) && /^(?:json|text|parseBody|formData)$/.test(method)) out.reads = true; return; }
    }
    if (f?.k === 'nat' && TOTAL.test(f.name ?? '')) return;
    if (method !== null && GATHERS.test(method)) { const root = rootOf(callee.object); if (root?.type === 'Identifier' && n.arguments.some((a) => carries(a, ctx.held))) ctx.held.add(root.name); }
    // redis.keys('*'), await queue.push(job), async () => store.test()
    const [up, by] = [path.at(-2), path.at(-3)];
    const waited = up?.type === 'AwaitExpression' || TWOFOLD.test(method ?? '') && !/Literal$/.test(bare(callee.object)?.type ?? '') && (up?.async && up.body === path.at(-1) || up?.type === 'ReturnStatement' && !!by && path.findLast(isFn)?.async && bound(rootOf(callee)?.name, path)?.how === 'param');
    if (method !== null && PLAIN.has(method) && f?.k !== 'request' && !waited && !(/^(?:keys|values|entries)$/.test(method) && n.arguments.length)) { if (TWOFOLD.test(method) && !isPlain(callee.object, m, path)) out.guess.add(`what ${method}() is called on was not seen`); return; }
    out.lost.add(method ?? callee.name ?? 'a call');
    (fromOutside(callee, path, m) ? out.handed : out.astray).add(method ?? callee.name ?? 'a call');
  };
  // makeService({ sender }), whose methods call sender.send(): what it is
  // stands where the service is made, and may be more than one thing.
  const fromOutside = (callee, path, m) => {
    const root = rootOf(callee);
    let b = root?.name ? bound(root.name, path) : null;
    if (!b || !path.slice(b.i + 1).some(isFn)) return false;
    const under = (pattern, name) => pattern?.type === 'ObjectPattern' ? pattern.properties.find((q) => q.type === 'ObjectProperty' && names(q.value).includes(name))?.key.name : null;
    const after = (at) => { let n = bare(at); while (isMember(n) && bare(n.object) !== root) n = isMember(bare(n.object)) ? bare(n.object) : null; return n ? nameIn(n) : null; };
    let key = b.how === 'param' ? under(unwrapped(b.param), root.name) ?? (isMember(callee) ? after(callee) : null) : null;
    // const { sender, clock } = deps
    if (b.how === 'var' && b.id.type === 'ObjectPattern' && b.init) { key = under(b.id, root.name); b = bare(b.init).type === 'Identifier' ? bound(bare(b.init).name, path.slice(0, b.i + 1)) : null; }
    return b?.how === 'param' && !leadsOn(ev, m, typeOfPart(b.param, key));
  };
  // Whether something is a text, a list or a pattern, and no client of a store.
  const isPlain = (at, m, path, depth = 0) => {
    const n = bare(at);
    if (/Literal$|^ArrayExpression$/.test(n.type)) return true;
    const v = value(n, m, path);
    if (v?.k === 'arr' || v?.k === 'map' || v?.k === 're' || v?.k === 'c' || v?.k === 'tpl' || v?.k === 'global' && TOTAL.test(v.name) || v?.k === 'global' && PARSES.test(v.name)) return true;
    if (isCall(n) && isMember(bare(n.callee)) && PLAIN.has(nameIn(bare(n.callee)))) return true;
    if (n.type === 'Identifier' && depth < 4) {
      const b = bound(n.name, path);
      if (b?.how === 'param') { const t2 = unwrapped(b.param)?.typeAnnotation?.typeAnnotation; if (/^TS(?:String|Array|Tuple|Number)/.test(t2?.type ?? '') || /^(?:Map|Set|Array|ReadonlyArray|RegExp|ReadonlySet|ReadonlyMap)$/.test(t2?.typeName?.name ?? '')) return true; }
      if (b?.how === 'var' && b.init && b.id.type === 'Identifier') return isPlain(b.init, m, path.slice(0, b.i + 1), depth + 1);
      if (b?.how === 'loop') return true;
    }
    if (n.type === 'LogicalExpression') return isPlain(n.left, m, path, depth + 1) || isPlain(n.right, m, path, depth + 1);
    return ![...whose(n, m, path, { held: new Set(), from: new Map() })].some((q) => q !== 'caller');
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
  const here = (at, path) => { const n = bare(at); const b = n.type === 'Identifier' && bound(n.name, path); return b?.how === 'var' && !!b.init && path.indexOf(node) >= 0 && b.i > path.indexOf(node); };
  const begun = (at) => { const n = bare(at); return n.type === 'ConditionalExpression' ? begun(n.consequent) && begun(n.alternate) : n.type === 'LogicalExpression' ? begun(n.left) && begun(n.right) : /Call|New|Import|TaggedTemplate|Literal/.test(n.type); };
  const walk = (n, m, path, ctx) => {
    const go = (q) => q && walk(q, m, [...path, q], ctx);
    if (n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') return;
    if (n.type === 'VariableDeclarator') { if (isFn(bare(n.init))) return; if (n.init && carries(n.init, ctx.held)) for (const k of names(n.id)) ctx.held.add(k); }
    if (n.type === 'AssignmentExpression' && isMember(n.left) && bare(n.left.object).type === 'Identifier') {
      const b = bound(bare(n.left.object).name, path);
      if (b?.how === 'var' && bare(b.init)?.type === 'NewExpression') { const v = value(b.init, m, path); if (v?.k === 'one' ? isError(v.cls) : v?.k === 'global' && BUILT_IN.test(v.name)) setOn(v.cls ?? null, n, nameIn(n.left), n.right, m, path, ctx); }
    }
    // for (const row of rows), where something in the project runs as it is gone through.
    if ((n.type === 'ForOfStatement' || n.type === 'SpreadElement') && iterates && !/Literal$|^ArrayExpression$/.test(bare(n.right ?? n.argument).type)) out.lost.add('what is gone through');
    if (n.type === 'AssignmentExpression' && carries(n.right, ctx.held)) {
      const on = bare(n.left);
      const root = on.type === 'Identifier' ? on : rootOf(on);
      // failed.detail = err.message; and this.last = err, which any of its methods may read.
      if (root?.type === 'Identifier') ctx.held.add(root.name); else if (nameIn(on) !== 'cause') out.guess.add('the text of an error is kept on an object, and what reads it there was not followed');
    }
    if (n.type === 'TryStatement' && n.handler) {
      const said = n.handler.param ? names(n.handler.param) : [];
      // throw e, throw failed(e), return { error: e.message }: it goes on.
      // new Error('...', { cause: e }) says nothing of it but in its cause.
      const goes = (w) => { if (w.type === 'Identifier') return said.includes(w.name); if (w.type === 'ObjectProperty' && w.key.name === 'cause') { if (some(w.value, (q) => q.type === 'Identifier' && said.includes(q.name))) out.caused = true; return false; } return kids(w).some(goes); };
      if (said.length && some(n.handler.body, (w) => LEAVES.has(w.type) && kids(w).filter((q) => goes(q)).length > 0)) { entered.add(n.handler); go(n.block); }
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
    // sent.firings.entry, with no firings: the runtime's error names the field.
    if (n.type === 'MemberExpression' && !n.optional && isMember(bare(n.object)) && rootOf(n)?.type === 'Identifier' && !value(n.object, m, path)) out.deep = true;
    if (isMember(n)) {
      const k = nameIn(n);
      const f = k !== null && getters.has(k) ? value(n, m, path) : null;
      if (f?.getter) enter(f, { held: new Set(), from: new Map() });
      else if (!f && getters.has(k) && !value(n.object, m, path)) out.guess.add(`${k} is worked out by a function where it is read, and whether that is the one read here was not seen`);
    }
    // const { limits } = settings
    if (n.type === 'VariableDeclarator' && n.id.type === 'ObjectPattern' && n.init) for (const q of n.id.properties) if (q.type === 'ObjectProperty' && getters.has(q.key.name)) { const f = value({ type: 'MemberExpression', object: n.init, property: q.key, start: n.init.start, end: n.init.end }, m, path); if (f?.getter) enter(f, { held: new Set(), from: new Map() }); }
    for (const k of kids(n)) go(k);
  };
  learn(mod.program);
  walk(node, mod, pathOf(mod.program, node), { held: new Set(), from: new Map() });
  return out;
}
const same = (a, b) => a === b || !!a && a.k === b?.k && (a.node ?? a.cls ?? a.guess ?? a.name) === (b.node ?? b.cls ?? b.guess ?? b.name) && ['fn', 'one', 'request', 'global', 'written'].includes(a.k);
const secret = () => new Set(['server', 'secret']);
const GATHERS = /^(?:push|unshift|add|set|append|splice)$/;
const saysLittle = (t) => !!t && (['TSNumberKeyword', 'TSBooleanKeyword', 'TSLiteralType', 'TSBigIntKeyword'].includes(t.type) || t.type === 'TSUnionType' && t.types.every(saysLittle));
const within2 = (cls, k) => { for (let c = cls; c; c = c.sup) if (c.methods.has(k)) return c.methods.get(k); return null; };
// memo(load), called by the name it was given: what runs is what memo() was given.
const madeOf = (v, callee) => { if (!v.call || callee.type !== 'Identifier') return null; const by = (v.args ?? []).map((a) => settled(a)).filter((a) => a.k === 'fn' || a.k === 'x' || a.k === 'any'); return by.length ? by : null; };
function functionsOf(v, args) {
  const out = new Set();
  const seen = new Set();
  const go = (w, depth = 0) => {
    if (!w?.k || seen.has(w) || depth > 12) return;
    seen.add(w);
    if (w.k === 'fn') { out.add(w); return; }
    for (const q of [...(w.args ?? []), ...(w.items ?? []), ...(w.k === 'obj' ? w.props.values() : []), ...(w.k === 'any' ? w.alts.map((a) => a.v) : []), ...(w.recv ? [w.recv] : [])]) go(settled(q), depth + 1);
  };
  for (const w of [v, ...args]) go(w);
  return out;
}
// What the files that were read name themselves: properties that are worked out
// as they are read, texts given to what they make (codes, names, kinds), and
// fields that are set on something. An index, made again when more is read.
const INDEX = new WeakMap();
export function wordsIn(ev) {
  const had = INDEX.get(ev);
  if (had?.size === ev.files.size) return had;
  const out = { read: new Set(), getters: new Set(), codes: new Set(), given: new Set(), fields: new Set(), written: false, iterates: false, ...had, size: ev.files.size };
  for (const { program } of ev.files.values()) if (program && !out.read.has(program) && out.read.add(program)) some(program, (n) => {
    const key = n.key?.name ?? n.key?.value;
    if (n.kind === 'get') out.getters.add(key);
    if (n.computed && isMember(n.key) && /^(?:asyncIterator|iterator)$/.test(nameIn(n.key) ?? '')) out.iterates = true;
    if (['ClassProperty', 'ObjectProperty'].includes(n.type)) { out.fields.add(key); if (bare(n.value)?.type === 'StringLiteral') out.codes.add(bare(n.value).value); }
    // What an error is given: { code: 'GONE' } in an answer gives none its code.
    const texts = (at) => some(at, (w) => { if (w.type === 'StringLiteral') out.given.add(w.value); return false; });
    if (n.type === 'ClassProperty' && n.value || n.type === 'AssignmentExpression' && isMember(n.left)) texts(n.value ?? n.right);
    if (n.type === 'AssignmentPattern') texts(n.right);
    if (n.type === 'TSEnumMember' && n.initializer) texts(n.initializer);
    if (n.type === 'ClassDeclaration' && n.id) out.given.add(n.id.name);
    if (n.type === 'ThrowStatement' || n.type === 'NewExpression' && !/^(?:Map|Set|Response)$/.test(n.callee.name ?? '')) texts(n);
    if (isCall(n) && (n.callee.type === 'Identifier' && !/^(?:setCookie|setSignedCookie)$/.test(n.callee.name) || nameIn(bare(n.callee)) === 'assign')) n.arguments.forEach(texts);
    if (n.type === 'Program') for (const s of n.body) for (const d of (s.declaration ?? s).declarations ?? []) if (bare(d.init)?.type === 'ObjectExpression') texts(d.init);
    if (n.type === 'TSParameterProperty') for (const k of names(n)) out.fields.add(k);
    if (n.type === 'TSEnumMember' && n.initializer?.type === 'StringLiteral') out.codes.add(n.initializer.value);
    if (n.type === 'AssignmentPattern' && n.right.type === 'StringLiteral') out.codes.add(n.right.value);
    if (n.type === 'ClassDeclaration' && n.id) out.codes.add(n.id.name);
    if (n.type === 'AssignmentExpression' && isMember(n.left)) { out.fields.add(nameIn(n.left)); if (bare(n.right).type === 'StringLiteral') out.codes.add(bare(n.right).value); if (nameIn(n.left) === 'toJSON' && some(n.left, (w) => w.name === 'Error')) out.written = true; }
    if (n.type === 'NewExpression' && !/^(?:Map|Set)$/.test(n.callee.name ?? '') || isCall(n) && n.callee.type === 'Identifier') for (const a of n.arguments) if (a.type === 'StringLiteral') out.codes.add(a.value);
    // Object.defineProperty(Error.prototype, 'toJSON', ...)
    if (isCall(n) && /^(?:defineProperty|defineProperties|assign)$/.test(nameIn(bare(n.callee)) ?? '') && isMember(n.arguments[0]) && nameIn(n.arguments[0]) === 'prototype' && /Error|Exception/.test(bare(n.arguments[0].object).name ?? '') && some(n, (w) => w.name === 'toJSON' || w.value === 'toJSON')) out.written = true;
    // app.setReplySerializer(fn), reply.serializer(fn): JSON.stringify(payload) and nothing else is what is done without one.
    if (isCall(n) && /^(?:setReplySerializer|serializer)$/.test(nameIn(bare(n.callee)) ?? '') && n.arguments.length && !asEver(n.arguments[0])) out.written = true;
    return false;
  });
  INDEX.set(ev, out);
  return out;
}
const asEver = (f) => { if (!isFn(f) || f.params.length !== 1) return false; const s = f.body.type === 'BlockStatement' ? f.body.body.length === 1 && f.body.body[0].argument : f.body; const c = bare(s || null); return isCall(c) && nameIn(bare(c.callee)) === 'stringify' && bare(c.callee).object.name === 'JSON' && c.arguments.length === 1; };

// What an error the project makes says, of a class or of any: null where a
// setting, a secret or a file of the server, or another service's words, are in it, a text saying what is
// not known of it, or why it is safe. part: 'message', 'json' or 'cause'.
export function wordsOf(thrown, cls, part) {
  let doubt = null;
  let at = null;
  const kin = (c, of) => { if (typeof cls === 'string' && of) return of === cls; for (let at = c; at; at = at.sup) if (cls === undefined || (typeof cls === 'string' ? at.name === cls : at.node === cls.node)) return true; return cls === undefined; };
  for (const n of thrown.news) {
    if (!kin(n.cls, n.of)) continue;
    at ??= n.node;
    const own = part === 'json' ? within2(n.cls, 'toJSON') : null;
    const tells = (k) => !!own?.node && some(own.node.body, (w) => isMember(w) && nameIn(w) === k);
    if (tells('stack') || (part === 'cause' || tells('cause')) && (n.caused || thrown.caused)) return null;
    const from = new Set([...(part === 'message' || own ? n.message : []), ...(part === 'json' || part === 'field' ? n.fields : [])]);
    if (from.has('secret')) return null;
    if (from.has('server')) doubt = 'the text is the project\'s own, and has something in it that came from a store or another service';
    else if (from.has('unknown')) doubt ??= 'the text is the project\'s own, and where a part of it comes from was not seen';
  }
  return doubt ?? safe(part === 'json' ? 'empty-as-json' : 'own-words', at ?? thrown.block);
}
// Every node of a function's body, and none of the functions in it.
function within(n, f) { f(n); for (const k of kids(n)) if (!isFn(k)) within(k, f); }

// Who is told what is sent on something in a file beside the app: 'caller',
// 'other', or null where that was not seen. at is where what it is sent on
// begins, and leak where the caught error stands in what is sent.
const SOCKETS = /^(?:ws|socket\.io|uWebSockets\.js|@fastify\/websocket|hono(?:\/.*)?|@hono\/.*)$/;
const SOCKET = /^(?:WebSocket|WSContext|ServerWebSocket|Socket|ServerResponse|Response|FastifyReply|Reply)$/;
export function toldTo(program, at, leak, named = NOTHING) {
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
  // A queue, a mailer: made by a package, and no connection a caller holds.
  const isClient = () => { const v = named(program, root); return v?.k === 'x' && !!specOf(v) && !SOCKETS.test(specOf(v)); };
  // What a file holds for good is no reply, and a socket is not sent an object.
  if ((!b || b.i === 0) && bare(sent).type === 'ObjectExpression') return 'other';
  if (!b) return isClient() ? 'other' : null;
  if (b.i === 0) return b.how === 'var' && b.init && (bare(b.init).type === 'NewExpression' || isClient()) ? 'other' : null;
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
// Whether a place answers for something that failed: in a catch clause, or in
// what .catch() is given.
export function failing(program, at) {
  const path = pathTo(program, at);
  return path.some((n, i) => n.type === 'CatchClause' || isFn(n) && isCall(path[i - 1]) && nameIn(bare(path[i - 1].callee)) === 'catch');
}
export function tryAt(program, line, column) {
  let found = null;
  some(program, (n) => { if (n.type !== 'TryStatement' || !n.handler || n.handler.loc.start.line !== line || n.handler.loc.start.column + 1 !== column) return false; found = n; return true; });
  return found;
}
// The names errors are caught by, with a type or without.
export function caughtNames(program) {
  const out = new Set();
  const add = (p) => { const q = unwrapped(p); if (q?.type === 'Identifier') out.add(q.name); };
  some(program, (n) => { if (n.type === 'CatchClause') add(n.param); if (isCall(n) && nameIn(bare(n.callee)) === 'catch' && isFn(n.arguments[0])) add(n.arguments[0].params[0]); return false; });
  return out;
}
// Names in a catch clause that stand for a part of its error:
//   const said = err instanceof Error ? err.message : 'Unknown', catch ({ message })
// as [{ name, field, at, from, to }]: what it is, where the error stands in what
// it is made of, and where the name holds.
export function aliasesIn(program) {
  const out = [];
  some(program, (c) => {
    if (c.type !== 'CatchClause' || !c.param) return false;
    const { start: from, end: to } = c.body;
    if (c.param.type === 'ObjectPattern') { for (const q of c.param.properties) if (q.type === 'ObjectProperty') for (const name of names(q.value)) out.push({ name, field: q.key.name, at: from, from, to }); return false; }
    if (c.param.type !== 'Identifier') return false;
    const err = c.param.name;
    const part = (n) => {
      const t = bare(n);
      if (!t || isFn(t) || t.type === 'BinaryExpression' && t.operator !== '+') return null;
      if (isMember(t) && bare(t.object).name === err) return { field: nameIn(t), at: bare(t.object).start };
      if (isCall(t) && t.callee.name === 'String' && bare(t.arguments[0])?.name === err) return { field: 'message', at: bare(t.arguments[0]).start };
      if (t.type === 'ConditionalExpression') return part(t.consequent) ?? part(t.alternate);
      return ['LogicalExpression', 'BinaryExpression'].includes(t.type) ? part(t.left) ?? part(t.right) : t.type === 'TemplateLiteral' ? t.expressions.map(part).find(Boolean) ?? null : null;
    };
    some(c.body, (n) => {
      const [id, init] = n.type === 'VariableDeclarator' ? [n.id, n.init] : n.type === 'AssignmentExpression' ? [n.left, n.right] : [];
      const p = id?.type === 'Identifier' && init ? part(init) : null;
      if (p) out.push({ name: id.name, err, ...p, from: n.start, to });
      return false;
    });
    return false;
  });
  return out;
}
// if (message === 'gone' || message === 'kept') send({ message }): one of the
// texts written there and no other.
export function isListed(program, at, name) {
  const path = pathTo(program, at);
  const one = (n, yes) => {
    const q = bare(n);
    if (q?.type === 'UnaryExpression' && q.operator === '!') return one(q.argument, !yes);
    if (q?.type === 'LogicalExpression') return (q.operator === '&&') === yes ? one(q.left, yes) || one(q.right, yes) : one(q.left, yes) && one(q.right, yes);
    return q?.type === 'BinaryExpression' && /^[!=]==?$/.test(q.operator) && (q.operator[0] === '=') === yes && [[q.left, q.right], [q.right, q.left]].some(([a, b]) => bare(a).name === name && bare(b).type === 'StringLiteral');
  };
  for (let i = path.length - 2; i >= 0 && !isFn(path[i]); i--) {
    const [n, next] = [path[i], path[i + 1]];
    if (['IfStatement', 'ConditionalExpression'].includes(n.type) && (next === n.test ? n.test.type === 'BinaryExpression' : one(n.test, next === n.consequent))) return true;
  }
  return false;
}
// Whether what fails at an offset is kept there: by a catch clause that throws
// nothing on, or by .catch().
export function keptAt(program, at) {
  const path = pathTo(program, at);
  return path.some((n, i) => n.type === 'TryStatement' && !!n.handler && path[i + 1] === n.block && !some(n.handler.body, (w) => w.type === 'ThrowStatement')
    || isCall(n) && nameIn(bare(n.callee)) === 'catch' && path[i + 1] === n.callee && !some(n.arguments[0] ?? n, (w) => w.type === 'ThrowStatement'));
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

// What a function of the project makes of a caught error that an answer hands
// it, and whether a parameter that is only named error is one: why nothing of
// an error is sent, a text saying what was not seen, or null.
export function followedInto(program, at, method, named, programs) {
  const path = pathTo(program, at);
  for (let i = path.length - 2; i >= 0; i--) {
    const [n, inner] = [path[i], path[i + 1]];
    if (isFn(n)) break;
    if (!isCall(n) || !n.arguments.includes(inner)) continue;
    const callee = bare(n.callee);
    if ((isMember(callee) ? callee.property : callee).start === method) break;
    const fn = fnOf(named, program, path.slice(0, i), callee);
    if (fn && !keepsIt(fn, n.arguments, at)) return safe('own-words', fn);
  }
  return onlyNamed(program, path, named, programs);
}
function fnOf(named, program, path, callee) {
  const b = callee.type === 'Identifier' ? bound(callee.name, path) : null;
  if (b) return b.how === 'said' && isFn(b.node) ? b.node : b.how !== 'var' || b.id.type !== 'Identifier' || !b.init ? null : isFn(bare(b.init)) ? bare(b.init) : bare(b.init).type === 'Identifier' && bare(b.init).name !== callee.name ? fnOf(named, program, path.slice(0, b.i + 1), bare(b.init)) : null;
  const v = named(program, callee);
  return v?.k === 'fn' && v.node?.body ? v.node : null;
}
const LOGGER = /^(?:console|log|logger|logging)$|Log(?:ger)?$/;
const LOG_LEVEL = /^(?:log|error|warn|info|debug|trace|fatal)$/;
// Kept, unless all that is done with it is to log it or to test it.
function keepsIt(fn, args, at) {
  const held = new Set(handed(fn.params, args).filter(([, a]) => a.start <= at && at < a.end).map(([n]) => n));
  if (!held.size) return true;
  const has = (n) => !!n && some(n, (w) => w.type === 'Identifier' && (held.has(w.name) || w.name === 'arguments'));
  for (let had = -1; had !== held.size;) { had = held.size; some(fn.body, (n) => { if (n.type === 'VariableDeclarator' && has(n.init)) for (const k of names(n.id)) held.add(k); return false; }); }
  const looks = (n) => !some(n, (w) => /^(?:Assignment|New|Await|Yield)Expression$|^(?:Update|TaggedTemplate)Expression$/.test(w.type) || isCall(w) && has(w) && !(bare(w.callee).name === 'String' || rootOf(w.callee)?.name === 'JSON' || isMember(bare(w.callee)) && has(bare(w.callee).object) && !w.arguments.some((a) => has(a) || isFn(bare(a)))));
  const logs = (n) => { const c = isCall(n) && bare(n.callee); return !!c && isMember(c) && LOG_LEVEL.test(nameIn(c) ?? '') && LOGGER.test(nameIn(bare(c.object)) ?? bare(c.object).name ?? '') && !has(c) && n.arguments.every(looks); };
  const strays = (n) => {
    if (!has(n)) return false;
    if (n.type === 'ExpressionStatement') return !logs(bare(n.expression));
    if (n.type === 'VariableDeclarator') return !!n.init && has(n.init) && !looks(n.init);
    if (n.type === 'IfStatement') return !looks(n.test) || strays(n.consequent) || !!n.alternate && strays(n.alternate);
    if (['BlockStatement', 'VariableDeclaration'].includes(n.type)) return kids(n).some(strays);
    return true;
  };
  return strays(fn.body);
}
const isText = (p) => { const t = unwrapped(p)?.typeAnnotation?.typeAnnotation; return t?.type === 'TSStringKeyword' || t?.type === 'TSUnionType' && t.types.every((q) => /^TS(?:String|Undefined|Null)Keyword$/.test(q.type)); };
const NOT_FOLLOWED = 'it is a text that a function of the project is handed, and what each of its callers hands it could not be followed';
function onlyNamed(program, path, named, programs) {
  const { name } = path.at(-1);
  const b = name ? bound(name, path) : null;
  if (b?.how !== 'param' || !isText(b.param)) return null;
  const place = b.fn.params.indexOf(b.param);
  const all = programs();
  const own = b.fn.id?.name ?? (path[b.i - 1]?.type === 'VariableDeclarator' ? path[b.i - 1].id.name : null);
  let doubt = own ? null : NOT_FOLLOWED;
  // Every name it goes by: const turn = refuse, import { refuse as turn }.
  const known = new Set([own]);
  for (let had = -1; had !== known.size;) {
    had = known.size;
    for (const p of all) some(p, (n) => {
      if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init && known.has(bare(n.init).name)) known.add(n.id.name);
      if (n.type === 'ImportSpecifier' && known.has(n.imported.name)) known.add(n.local.name);
      if (n.type === 'ExportSpecifier' && known.has(n.local.name)) known.add(n.exported.name);
      return false;
    });
  }
  let calls = 0;
  for (const p of all) {
    const aliases = aliasesIn(p);
    const caught = (a) => carries(a, new Set(aliases.filter((q) => q.from <= a.start && a.start < q.to).map((q) => q.name)));
    const called = new Set();
    const leaks = some(p, (n) => {
      if (!isCall(n)) return false;
      const callee = bare(n.callee);
      const at = isMember(callee) ? callee.property : callee;
      if (!known.has(at.name)) return false;
      const fn = fnOf(named, p, pathOf(p, n), callee);
      if (fn) called.add(at);
      if (fn !== b.fn) return false;
      calls++;
      if (n.arguments.slice(0, place + 1).some((q) => q.type === 'SpreadElement')) { doubt = NOT_FOLLOWED; return false; }
      const a = bare(n.arguments[place]);
      if (!a) return false;
      if (caught(a)) return true;
      if (!/^(?:String|Null)Literal$/.test(a.type) && (a.type !== 'TemplateLiteral' || a.expressions.length)) doubt = NOT_FOLLOWED;
      return false;
    });
    if (leaks) return null;
    // Handed on, put in an object or exported whole: who calls it then is not seen.
    const strays = (n) => {
      if (n.type === 'Identifier') return known.has(n.name) && !called.has(n);
      if (n.type === 'ImportDeclaration' || n.type === 'ExportNamedDeclaration' && !n.declaration) return false;
      const skipped = isFn(n) || n.type === 'ClassDeclaration' ? n.id : n.type === 'VariableDeclarator' && n.id.type === 'Identifier' ? n.id : n.type === 'ObjectProperty' && !n.computed ? n.key : null;
      if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init && known.has(bare(n.init).name)) return false;
      return kids(n).some((k) => (k !== skipped || n.type === 'ObjectProperty' && n.shorthand) && strays(k));
    };
    if (strays(p)) doubt = NOT_FOLLOWED;
  }
  return doubt ?? (calls ? safe('own-words', b.fn) : NOT_FOLLOWED);
}
