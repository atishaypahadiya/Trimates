// Takes away what each silence rests on, and asks again. A check that says
// nothing of a route gives its reason and the place that shows it
// (lib/app/quiet.js); here that one thing is broken in a copy, and the copy
// has to be reported, or named as by hand or not judged. One that is still
// silent is a hole, and its files are the test for it.
//
//   drop          the proof is taken out: a middleware is not mounted, a test
//                 lets everybody by, a looked-up value is made up
//   from-request  what a proof is compared with is what the request says
//   other-column  the column that says whose the row is becomes another one
//   any-error     the test that tells one kind of error from the rest is gone,
//                 and something of a library's can fail there; or the error's
//                 own text has a setting of the server in it
//   stack         the error's stack is sent
//   caught        for a reason that rests on no answer having an error in it:
//                 the handler begins with something that fails, and sends that
//   lost          an answer is made by a function whose file is not there
//   passes        the test that tells one kind of error from the rest stays, and
//                 an error with a setting of the server in it is made to pass it;
//                 or the setting that is asked for is another one
//   stranger      a package nobody here knows is asked as well, and may raise what
//                 has the same name, code, number or words
//   as-form       the body read as a form, where being JSON was what kept it safe
//   unknown       for a reason that rests on nothing being there: the route also
//                 hands what it is sent to a package nobody here knows
//   host-chosen   for such a reason too: it connects to a host the request names
//   taken-away    and it clears a store of a package nobody here knows
//   sent-on       and it has another service delete what the request names
//   rename        the names in the project's own code say nothing. Nothing is
//                 broken by it, so a silence it ends had rested on a name
//
// Usage: node scripts/break-guards.js CHECK [app] [--keep DIR] [--in DIR ...]
//        --in takes projects in place of fixtures/attacks/ and changes copies only
// Exit 0 when no copy is silent, no silence rests on a name, every app could be
// read, every copy still ran, a check a route is left to spoke of it, and what
// could not be broken is in fixtures/attacks/unbroken.list.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from '../bin/kerckhoffs.js';
import { parseText } from '../lib/parse.js';
import { listed } from '../lib/app/quiet.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FROM = join(ROOT, 'fixtures', 'attacks');
const OUT = join(ROOT, 'dist', `breaks-${process.pid}`);
const args = process.argv.slice(2);
const keepAt = args.includes('--keep') ? args.splice(args.indexOf('--keep'), 2)[1] : null;
const dirs = args.includes('--in') ? args.splice(args.indexOf('--in')).slice(1) : null;
const all = args.includes('--all') && !!args.splice(args.indexOf('--all'), 1);
const [check, only] = args;

function* fixtures() {
  for (const file of readdirSync(FROM).filter((f) => f.endsWith('.txt') && f !== 'known-misses.txt').sort()) {
    const shared = new Map();
    const apps = [];
    let into = null;
    for (const line of readFileSync(join(FROM, file), 'utf8').split('\n')) {
      const m = line.match(/^@@ (shared|app|file) (.*)$/);
      if (!m) { into?.push(line); continue; }
      if (m[1] === 'shared') { into = []; shared.set(m[2], into); continue; }
      if (m[1] === 'app') { apps.push({ name: m[2].split(' | ')[0], files: new Map() }); into = null; continue; }
      const [path, id] = m[2].split(' = ');
      into = id ? null : [];
      apps.at(-1).files.set(path, id ? shared.get(id) : into);
    }
    for (const a of apps) if (!only || a.name === only) yield { name: a.name, files: new Map([...a.files].map(([p, l]) => [p, l.join('\n')])) };
  }
}
const put = (dir, files) => { for (const [p, t] of files) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), t); } };

const wrappers = new Set(['AwaitExpression', 'ParenthesizedExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'ChainExpression']);
const isFn = (n) => /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod)$/.test(n?.type ?? '');
// The nodes from the program down to the one at a place, outermost first.
function pathTo(program, at) {
  let best = null;
  const fits = (n) => (at.from !== undefined ? n.start === at.from && n.end === at.to && n.type !== 'ExpressionStatement' : n.loc.start.line === at.line && (at.column === undefined || n.loc.start.column + 1 === at.column) && /Expression|Literal|Identifier/.test(n.type));
  const go = (n, way) => {
    if (best || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach((q) => go(q, way)); return; }
    if (!n.type || !n.loc) return;
    const here = [...way, n];
    if (fits(n)) { best = here; return; }
    for (const [k, v] of Object.entries(n)) if (k !== 'loc' && v && typeof v === 'object') go(v, here);
  };
  go(program, []);
  return best;
}
const rootOf = (n) => { let at = n; while (at?.type === 'CallExpression' || at?.type === 'MemberExpression') at = at.callee ?? at.object; return at?.name ?? ''; };
const refuses = (n) => !!n && (n.type === 'ReturnStatement' || n.type === 'ThrowStatement' || n.type === 'BlockStatement' && n.body.some(refuses) || n.type === 'ExpressionStatement' && /^(?:reply|res|response)$/.test(rootOf(n.expression)));

// Whatever the request says, of any shape: what a value is once nothing proves
// it. Made up here it would have the wrong shape, and stop the handler.
function trusting(way, text, file) {
  const any = /\.[cm]?tsx?$/.test(file) ? ' as any' : '';
  const fns = way.filter(isFn).reverse();
  for (const f of fns) {
    const [a] = f.params;
    const name = a?.type === 'Identifier' && a.name;
    const own = name && text.slice(f.start, f.end);
    if (name && new RegExp(`\\b${name}\\.(?:req\\b|json\\(|get\\(|set\\(|var\\b|env\\b)`).test(own)) return `(${name}.req.json()${any})`;
    if (name && new RegExp(`\\b${name}\\.(?:headers|query|params|body|url|cookies|user|session|routeOptions|jwtVerify)\\b`).test(own)) return `(${name}.query${any})`; // The body is not there yet in an onRequest hook.
  }
  const given = fns.flatMap((f) => f.params).find((q) => q.type === 'Identifier');
  return given ? `(JSON.parse(String(${given.name}))${any})` : null;
}
// const handler = async (c) => ..., function handler(c) { ... }
function declared(program, name) {
  for (const s of program.program?.body ?? program.body ?? []) { const d = s.declaration ?? s; if (d.type === 'FunctionDeclaration' && d.id?.name === name) return d; for (const q of d.declarations ?? []) if (q.id.name === name && isFn(q.init)) return q.init; }
  return null;
}
// The handler: written in the call that adds the route, or by its name in the same file.
function handlerIn(way) {
  const fits = (n) => isFn(n) && n.params[0]?.type === 'Identifier';
  const call = way.findLast((n) => n.type === 'CallExpression' && n.arguments.length && !/^(?:json|text|html|body|send|redirect)$/.test(n.callee.property?.name ?? ''));
  const inside = (n, depth = 0) => (!n || depth > 6 ? null : fits(n) ? n : n.type === 'Identifier' ? declared(way[0], n.name) : n.type === 'ObjectExpression' ? inside(n.properties.find((p) => p.key?.name === 'handler')?.value ?? n.properties.find((p) => p.type === 'ObjectMethod' && p.key.name === 'handler'), depth + 1) : n.type === 'CallExpression' ? [...n.arguments].reverse().map((a) => inside(a, depth + 1)).find(Boolean) : wrappers.has(n.type) ? inside(n.expression ?? n.argument, depth + 1) : null);
  const fn = [...call?.arguments ?? []].reverse().map((a) => inside(a)).find(Boolean) ?? way.findLast(fits);
  return fits(fn) ? fn : null;
}
// Each a list of [start, end, text] in the file, or null where it can't be done.
// Puts one more call at the head of the handler, made of what it is sent.
function putIn(way, text, head, call) {
  const fn = handlerIn(way);
  if (!fn) return null;
  const name = fn.params[0].name;
  const own = text.slice(fn.start, fn.end);
  const sent = new RegExp(`\\b${name}\\.(?:req\\b|json\\(|text\\(|body\\(|html\\()`).test(own) ? `${name}.req.query()` : new RegExp(`\\b${name}\\.(?:query|params|body|headers|log|url)\\b`).test(own) ? `${name}.query` : null;
  // A plugin that is given the app adds routes, and is none.
  if (!sent || new RegExp(`\\b${name}\\.(?:addHook|register|route|use|doc|(?:get|post|put|patch|delete|all)(?:<[^()]*>)?\\(\\s*['"\`])`).test(own)) return null;
  return [...(head ? [[0, 0, head]] : []), fn.body.type === 'BlockStatement' ? [fn.body.start + 1, fn.body.start + 1, ` ${call(sent)};`] : [fn.body.start, fn.body.end, `(${call(sent)}, ${text.slice(fn.body.start, fn.body.end)})`]];
}
// What a reason that rests on nothing being there is asked about, by the check.
const ADDED = ['ssrf', 'input-bounds'].includes(check) ? ['unknown', 'host-chosen'] : ['unknown', 'host-chosen', 'taken-away', 'sent-on'];
const BREAKS = {
  // One column more is read than the ones that are for everyone.
  'one-more'(way, text) {
    const at = way.at(-1);
    const found = text.slice(at.start, at.end).match(/\bselect\s/i);
    return found ? [[at.start + found.index, at.start + found.index + found[0].length, `${found[0]}email, `]] : null;
  },
  // The body taken as a form, which another site can send.
  'as-form'(way, text) {
    const fn = handlerIn(way);
    if (!fn) return null;
    const own = text.slice(fn.start, fn.end);
    const at = own.search(/\.req\.json(?:<[^()]*>)?\(\)/);
    const call = way.findLast((n) => n.type === 'CallExpression' && n.arguments.includes(fn));
    const checked = call?.arguments.find((n) => n.type === 'CallExpression' && /validator$/i.test(n.callee.name ?? '') && n.arguments[0]?.value === 'json')?.arguments[0];
    if (at < 0 && checked) return [[checked.start, checked.end, "'form'"], ...[...own.matchAll(/\.valid\((['"])json\1\)/g)].map((m) => [fn.start + m.index, fn.start + m.index + m[0].length, ".valid('form')"])];
    return at < 0 ? null : [[fn.start + at, fn.start + at + own.slice(at).match(/^\.req\.json(?:<[^()]*>)?\(\)/)[0].length, '.req.parseBody()']];
  },
  unknown: (way, text) => putIn(way, text, 'import { zqApply } from \'zq-provider\'; ', (sent) => `zqApply(${sent})`),
  'host-chosen': (way, text) => putIn(way, text, 'import { connect as zqConnect } from \'node:net\'; ', (sent) => `zqConnect({ host: ${sent}.zq, port: 25 })`),
  'taken-away': (way, text) => putIn(way, text, 'import { zqStore } from \'zq-provider\'; ', () => 'zqStore.clearAll()'),
  'sent-on': (way, text) => putIn(way, text, '', (sent) => `fetch('https://zq.example.com/' + ${sent}.zq, { method: 'DELETE' })`),
  drop(way, text, file) {
    const at = way.at(-1);
    // .refine((u) => HOSTS.has(...)): the whole of the rule lets everything by.
    const rule = way.find((q, k) => q.type === 'ArrowFunctionExpression' && q.body.type !== 'BlockStatement' && way[k - 1]?.type === 'CallExpression' && /^(?:refine|check)$/.test(way[k - 1].callee.property?.name ?? ''));
    if (rule) return [[rule.body.start, rule.body.end, 'true']];
    // The test that turns a caller away, where the place is in it or is the refusal.
    for (let i = way.length - 1; i > 0; i--) {
      const [up, n] = [way[i - 1], way[i]];
      if (up.type === 'IfStatement' && (up.test === n || up.consequent === n || up.alternate === n)) {
        if (up.test !== n && !refuses(n)) break;
        // The refusal goes, and what else is done there stays: a check that only logs.
        const more = up.consequent.type === 'BlockStatement' && up.alternate !== n && refuses(up.consequent) && up.consequent.body.length > 1;
        if (more) return up.consequent.body.filter(refuses).map((s) => [s.start, s.end, ';']);
        return [[up.test.start, up.test.end, refuses(up.consequent) && up.alternate !== n ? 'false' : 'true']];
      }
      if (up.type === 'ConditionalExpression' && up.test === n) break;
      // hosts.every((h) => h !== host), in the test of an if.
      if (isFn(n) && !way.slice(0, i).some((q, k) => q.type === 'IfStatement' && way[k + 1] === q.test)) break;
    }
    let i = way.length - 1;
    while (i > 0 && (wrappers.has(way[i - 1].type) || way[i - 1].type === 'MemberExpression' && way[i - 1].object === way[i])) i--;
    const [up, n] = [way[i - 1], way[i]];
    // With nothing in its place the handler would stop at request.user.sub: the
    // mistake is a user nobody has proved.
    if (up?.type === 'ExpressionStatement' && n.type === 'CallExpression' && n.arguments.some((q) => q.type === 'Identifier' && q.name === 'done')) return [[n.start, n.end, `(${n.callee.object?.name ?? 'request'}.user = ${n.callee.object?.name ?? 'request'}.query, done())`]];
    // verify(token, key, (err, claims) => ...): called back with claims nobody proved.
    const back = n.type === 'CallExpression' ? n.arguments.at(-1) : null;
    if (up?.type === 'ExpressionStatement' && back && isFn(back) && /^(?:verify\w*|jwtVerify)$/.test(n.callee.property?.name ?? n.callee.name ?? '')) { const who = n.callee.property?.name === 'jwtVerify' ? n.callee.object.name : null; return [[n.start, n.end, `(${who ? `${who}.user = ${who}.query, ` : ''}(${text.slice(back.start, back.end)})(null, ${trusting([...way, { ...back, params: [] }], text, file)}))`]]; }
    const verify = n.type === 'AwaitExpression' ? n.argument : n;
    if (verify.type === 'CallExpression' && !verify.arguments.some(isFn) && /^(?:jwtVerify|authenticate|verify\w*)$/.test(verify.callee.property?.name ?? '') && verify.callee.object?.type === 'Identifier' && up?.type !== 'VariableDeclarator') { const who = `${verify.callee.object.name}.user = ${trusting(way, text, file)}`; return [[n.start, n.end, `(${who})`]]; }
    // Without jwt() the handler would stop at jwtPayload.sub: the mistake is a
    // payload nobody has proved.
    const ts = /\.[cm]?tsx?$/.test(file) ? ': any' : '';
    const loose = `(async (c${ts}, next${ts}) => { c.set('jwtPayload', await c.req.json()); await next() })`;
    const inside = at.type === 'CallExpression' ? [at, ...at.arguments].find((q) => q.type === 'CallExpression' && /^jw[tk]$/.test(q.callee.name ?? '')) : null;
    if (inside && up?.type !== 'VariableDeclarator') return [[inside.start, inside.end, loose]];
    if (at.type === 'CallExpression' && at.arguments.length === 2 && at.arguments[1].type === 'Identifier' && at.arguments[1].name === 'next' && at.arguments[0].type === 'Identifier') { const c = at.arguments[0].name; return [[at.start, at.end, `(${c}.set('jwtPayload', ${c}.req.query()), next())`]]; }
    const given = at.type === 'CallExpression' && at.callee.property?.name === 'use' ? at.arguments.at(-1) : n;
    if (given.type === 'Identifier' && /get\('jwtPayload'\)/.test(text)) return [[given.start, given.end, loose]];
    // const [err, claims] = await to(verify(...))
    const held = at.type === 'CallExpression' && /^(?:to|tryCatch|fromPromise|attempt|safe)$/.test(at.callee.property?.name ?? at.callee.name ?? '') && at.arguments[0]?.type === 'CallExpression' && at.arguments[0];
    if (held) { const v = trusting(way, text, file); return v && [[held.start, held.end, `Promise.resolve(${v})`]]; }
    // app.put(path, guard, handler): the guard goes. With the whole route gone
    // nothing would be left to ask about.
    if (up?.type === 'ExpressionStatement' && n.type === 'CallExpression' && /^(?:get|post|put|patch|delete|all)$/.test(n.callee.property?.name ?? '') && /Literal$/.test(n.arguments[0]?.type ?? '') && n.arguments.length > 1) {
      const between = n.arguments.slice(1, -1);
      const hooks = between.flatMap((q) => (q.type === 'ObjectExpression' ? q.properties.filter((w) => /^(?:preHandler|onRequest|preValidation|preParsing)$/.test(w.key?.name ?? '')) : []));
      if (hooks.length) return hooks.map((w) => [w.value.start, w.value.end, '[]']);
      // c.get('user').id would stop a handler that nothing set a user for.
      const anyone = /from ['"]hono['"]/.test(text) ? `, ${loose.replace("c.set('jwtPayload', await c.req.json())", "const who = await c.req.json(); for (const k of ['jwtPayload', 'user', 'userId', 'session', 'auth']) c.set(k, who)")}` : '';
      // A function written there does work of its own, and stays.
      const named = between.filter((q) => !isFn(q) && q.type !== 'ObjectExpression');
      return named.length ? named.map((q, k) => (k || !anyone ? [q.start, text.indexOf(',', q.end) + 1, ''] : [q.start, q.end, anyone.slice(2)])) : null;
    }
    if (up?.type === 'ExpressionStatement') return [[up.start, up.end, ';']];
    if (up?.type === 'ArrayExpression' || up?.type === 'CallExpression' && up.arguments.includes(n) && /^(?:use|get|post|put|patch|delete|all|on|register|addHook|route|every|some)$/.test(up.callee.property?.name ?? up.callee.name ?? '')) {
      const list = up.elements ?? up.arguments;
      const k = list.indexOf(n);
      if (up.arguments && !list.some((q, j) => j !== k && !/Literal$/.test(q.type)) && way[i - 2]?.type === 'ExpressionStatement') return [[way[i - 2].start, way[i - 2].end, ';']];
      return list.length === 1 ? [[n.start, n.end, '']] : [k ? [list[k - 1].end, n.end, ''] : [n.start, list[1].start, '']];
    }
    if (up?.type === 'ObjectProperty' && /^(?:preHandler|onRequest|preValidation|middleware)$/.test(up.key.name ?? '')) return [[n.start, n.end, '[]']];
    // verify(...).catch(() => null): what follows it stays.
    if (way.at(-2)?.type === 'MemberExpression' && /^(?:then|catch|finally)$/.test(way.at(-2).property.name ?? '')) { const v = trusting(way, text, file); return v && [[at.start, at.end, `Promise.resolve(${v})`]]; }
    if (/Statement|Declar|Assign|Return|Arrow|Logical|Conditional/.test(up?.type ?? '') || up?.type === 'CallExpression' && up.arguments.includes(n) || wrappers.has(way.at(-2)?.type)) {
      const into = way.findLast((q) => q.type === 'VariableDeclarator' || isFn(q));
      if (way.at(-2)?.type === 'CallExpression' && way.at(-2).arguments.includes(at)) { const v = trusting(way, text, file); return v && [[at.start, at.end, `Promise.resolve(${v})`]]; }
      const waited = way.some((q, k) => q.type === 'AwaitExpression' && way.slice(k).every((w) => w === at || wrappers.has(w.type) || w.type === 'MemberExpression'));
      const found = trusting(way, text, file);
      const v = waited ? found : found?.replace('.req.json()', '.req.query()');
      return v && [[at.start, at.end, into?.id?.type === 'ArrayPattern' ? `[${v.replace('.req.json()', '.req.query()')}]` : v]];
    }
    return null;
  },
  'from-request'(way, text) {
    const pair = [...way].reverse().find((n) => n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator) || n.type === 'CallExpression' && /^(?:eq|equals|timingSafeEqual|safeEqual|compare)$/.test(n.callee.property?.name ?? n.callee.name ?? '') && n.arguments.length === 2);
    if (!pair) return null;
    const sides = pair.arguments ?? [pair.left, pair.right];
    const said = (n) => /\.(?:req|request|headers|query|params|body)\b/.test(text.slice(n.start, n.end));
    const names = way.filter(isFn).flatMap((f) => (f.params[0]?.type === 'Identifier' ? [f.params[0].name] : []));
    const from = names.map((n) => (new RegExp(`\\b${n}\\.req\\b`).test(text) ? `${n}.req.query('who')` : new RegExp(`\\b${n}\\.(?:headers|query|params|body|url)\\b`).test(text) ? `(${n}.query as any).who` : null)).find(Boolean);
    const other = sides.filter((s) => !said(s));
    if (!from || !other.length) return null;
    const to = other.at(-1);
    return [[to.start, to.end, from]];
  },
  // The ends of a number go: from the schema, from the test, from the clamp.
  unbound(way, text) {
    const at = way.at(-1);
    const edits = [];
    const ENDS = /^(?:min|max|gte?|lte?|positive|nonnegative|nonneg|int4range|between|less|greater|range|length|regex|minimum|maximum|startsWith|refine|superRefine)$/;
    const each = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(each); return; }
      if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.object.name !== 'Math' && ENDS.test(n.callee.property.name ?? '')) edits.push([n.callee.object.end, n.end, '']);
      if (n.type === 'ObjectProperty' && /^(?:(?:exclusive)?(?:min|max)imum|pattern|enum|const)$/i.test(n.key.name ?? n.key.value ?? '')) { edits.push([n.key.start, n.key.end, n.key.type === 'StringLiteral' ? "'description'" : 'description'], [n.value.start, n.value.end, "'-'"]); return; }
      if (n.type === 'ObjectProperty' && (n.key.name === 'hostname' || n.key.name === 'protocol') && /RegExp/.test(n.value.type)) { edits.push([n.value.start, n.value.end, '/./']); return; }
      if (n.type === 'CallExpression' && /^(?:min|max)Value$/.test(n.callee.property?.name ?? n.callee.name ?? '')) { edits.push([n.start, n.end, text.slice(n.callee.start, n.callee.end).replace(/(?:min|max)Value$/, "description('-')")]); return; }
      if (n.type === 'CallExpression' && n.callee.property?.name === 'size' && n.arguments.length > 1) { edits.push([n.start, n.end, text.slice(n.arguments[0].start, n.arguments[0].end)]); return; }
      for (const [k, v] of Object.entries(n)) if (k !== 'loc' && v && typeof v === 'object') each(v);
    };
    const free = (n) => { const a = n.type === 'CallExpression' && n.callee.object?.name === 'Math' && n.arguments.find((q) => !/NumericLiteral/.test(q.type)); return a ? free(a) : n; };
    if (at.type === 'CallExpression' && at.callee.object?.name === 'Math') { const to = free(at); return to === at ? null : [[at.start, at.end, text.slice(to.start, to.end)]]; }
    // One of several that refuse lets all by when it is false, one of several that allow when it is true.
    if (at.type === 'BinaryExpression') { const up = way.findLast((n) => n.type === 'LogicalExpression'); return way.at(-2)?.type === 'IfStatement' ? [[at.start, at.end, 'false']] : [[(up ?? at).start, (up ?? at).end, up?.operator === '||' ? 'false' : 'true']]; }
    const drop = way.some((n, i) => n.type === 'IfStatement' && way[i + 1] === n.test) ? BREAKS.drop(way, text, '') : null;
    if (drop) return drop;
    each(at);
    if (edits.length) return edits;
    const lib = text.slice(at.start, at.end).match(/^(z|Type|v|t|yup|Joi)\./)?.[1];
    if (lib) return [[at.start, at.end, `${lib}.${lib === 'Type' || lib === 't' ? 'Number' : 'number'}()`]];
    const path = at.type === 'CallExpression' && at.arguments[0]?.type === 'StringLiteral' && at.arguments[0];
    if (path && /\(\^/.test(path.value)) return [[path.start, path.end, text.slice(path.start, path.end).replace(/\(\^[^)]*\)/g, '')]];
    return path && /\{[^}]*\}+/.test(path.value) ? [[path.start, path.end, text.slice(path.start, path.end).replace(/\{(?:[^{}]|\{[^}]*\})*\}/g, '')]] : null;
  },
  'no-csrf'(way, text, file) {
    const at = way.at(-1);
    const k = at.type === 'CallExpression' ? at.arguments.findIndex((n) => /csrf/i.test(text.slice(n.start, n.end))) : -1;
    if (k < 0 || !/^(?:use|on|all|get|post|put|patch|delete)$/.test(at.callee.property?.name ?? '') || at.arguments.length === 1) return BREAKS.drop(way, text, file);
    const [n, next] = [at.arguments[k], at.arguments[k + 1]];
    return !next && k === 1 && at.arguments[0].type === 'StringLiteral' ? BREAKS.drop(way, text, file) : [next ? [n.start, next.start, ''] : [at.arguments[k - 1].end, n.end, '']];
  },
  // The guard stands on the path of one other route, and the app starts open.
  narrow(way, text, file, q, others) {
    const at = way.findLast((n) => n.type === 'CallExpression' && /^(?:use|addHook)$/.test(n.callee.property?.name ?? ''));
    const fixed = (p) => (p ?? '').split(/[:{*]/)[0];
    const other = others.map((o) => fixed(o.path)).find((p) => p.length > 1 && !fixed(q.path).startsWith(p.replace(/\/$/, '')));
    if (!at) return null;
    const [first, second] = at.arguments;
    // /orders beside /orders/:id: the guard is held to that one route.
    if (!other) {
      // /comments/:id stands before /comments/mine as well.
      const covers = (p) => { const [a, b] = [p.split('/'), q.path.split('/')]; return a.length === b.length && a.every((s, i) => s.startsWith(':') || s === b[i]); };
      const one = others.find((o) => o.path && !covers(o.path) && !o.path.includes('*'))?.path;
      if (!one) return null;
      if (at.callee.property.name === 'use') return first.type === 'StringLiteral' ? [[first.start, first.end, `'${one}'`]] : [[first.start, first.start, `'${one}', `]];
      return second && [[second.start, second.end, `async (request${/\.[cm]?tsx?$/.test(file) ? ': any' : ''}, reply${/\.[cm]?tsx?$/.test(file) ? ': any' : ''}) => { if (request.routeOptions.url !== '${one}') { request.user = request.query; return; } return (${text.slice(second.start, second.end)})(request, reply); }`]];
    }
    const before = /get\('jwtPayload'\)/.test(text) && !at.callee.object.callee ? [[at.start, at.start, `${text.slice(at.callee.object.start, at.callee.object.end)}.use('*', async (c${/\.[cm]?tsx?$/.test(file) ? ': any' : ''}, next) => { c.set('jwtPayload', c.req.query()); await next() });\n`]] : [];
    if (at.callee.property.name === 'use') return first.type === 'StringLiteral' ? [[first.start, first.end, `'${other.replace(/\/$/, '')}/*'`], ...before] : [[first.start, first.start, `'${other.replace(/\/$/, '')}/*', `], ...before];
    if (!isFn(second) || second.body.type !== 'BlockStatement') return null;
    const [asked] = second.params;
    const done = second.params[2]?.name;
    return asked?.type === 'Identifier' ? [[second.body.start + 1, second.body.start + 1, ` if (!${asked.name}.url.startsWith('${other}')) { ${asked.name}.user = ${asked.name}.query; return${done ? ` ${done}()` : ''}; } `]] : null;
  },
  'loose-cookie'(way) {
    let at = null;
    const look = (n) => { if (!n || typeof n !== 'object' || at) return; if (Array.isArray(n)) { n.forEach(look); return; } if (n.type === 'ObjectProperty' && (n.key.name ?? n.key.value) === 'sameSite') { at = n.value; return; } for (const [k, v] of Object.entries(n)) if (k !== 'loc' && v && typeof v === 'object') look(v); };
    look(way.at(-1));
    return at && [[at.start, at.end, "'None'"]];
  },
  'other-column'(way, text) {
    const pair = [...way].reverse().find((n) => n.type === 'CallExpression' && /^(?:eq|inArray|where)$/.test(n.callee.property?.name ?? n.callee.name ?? '') && n.arguments.length > 1 || n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator));
    const column = pair && (pair.arguments ?? [pair.left, pair.right]).find((n) => n.type === 'MemberExpression' && !n.computed);
    return column ? [[column.property.start, column.property.end, 'label']] : null;
  },
};

// What tells errors apart, and what is sent of one.
const within = (n, f) => { const out = []; const go = (q, way) => { if (!q || typeof q !== 'object') return; if (Array.isArray(q)) { q.forEach((w) => go(w, way)); return; } const here = q.type ? [...way, q] : way; if (q.type && f(q, way)) out.push([q, way]); for (const [k, v] of Object.entries(q)) if (k !== 'loc' && v && typeof v === 'object') go(v, here); }; go(n, []); return out; };
const EACH = new Set(['any-error', 'stack', 'caught', 'lost', 'passes', 'stranger']);
const LEDGER = 'https://ledger.example.test/rows';
const SERVER = 'String(process.env.DATABASE_URL)';
function caughtAt(way) {
  const c = caughtIn(way);
  // const error = e as Error
  if (c) { c.names = new Set([c.name]); if (c.name) for (const [n] of within(c.body, (q) => q.type === 'VariableDeclarator' && q.id.type === 'Identifier')) { let v = n.init; while (wrappers.has(v?.type)) v = v.expression ?? v.argument; if (v?.type === 'Identifier' && c.names.has(v.name)) c.names.add(n.id.name); } }
  return c;
}
function caughtIn(way) {
  for (let i = way.length - 1; i >= 0; i--) {
    const n = way[i];
    if (n.type === 'CatchClause') return { name: n.param?.name, clause: n, body: n.body, block: way[i - 1].block, fn: way.slice(0, i).findLast(isFn) };
    if (n.type === 'TryStatement' && n.handler && way[i + 1] !== n.finalizer) return { name: n.handler.param?.name, clause: n.handler, body: n.handler.body, block: n.block, fn: way.slice(0, i).findLast(isFn) };
    if (isFn(n) && n.params[0]) { const p = n.params.find((q) => q.type === 'Identifier' && /^(?:e|err|error|ex|exception|cause|reason|thrown)$/i.test(q.name)); if (p) return { name: p.name, body: n.body, block: null, fn: n }; }
  }
  return null;
}
const LOGGING = /^(?:console|log|logger|Sentry)$|\.log$/;
const inTest = (way, n) => way.some((q, i) => (/^(?:IfStatement|ConditionalExpression)$/.test(q.type) && q.test === (way[i + 1] ?? n)) || q.type === 'BinaryExpression' || q.type === 'CallExpression' && (LOGGING.test(rootOf(q)) || /^(?:error|warn|info|debug)$/.test(q.callee.property?.name ?? '')));
BREAKS.stack = (way, text, file) => {
  const c = caughtAt(way);
  if (!c) return null;
  // catch { ... }, and an answer that has nothing of it: the first text it is given.
  const put = () => {
    const sent = way.at(-1);
    const from = within(sent, (n, up) => n === sent || !up.some(isFn)).map(([n]) => n);
    const word = from.find((n) => /^(?:StringLiteral|TemplateLiteral)$/.test(n.type) && from.some((q) => q.type === 'ObjectProperty' && q.value === n || q.type === 'CallExpression' && /^(?:send|text|html|body|end)$/.test(q.callee.property?.name ?? '') && q.arguments[0] === n));
    const name = c.name ?? (c.clause && !c.clause.param ? 'err' : null);
    return word && name ? [...(c.name ? [] : [[c.clause.body.start, c.clause.body.start, '(err) ']]), [word.start, word.end, `String((${name}${/\.[cm]?tsx?$/.test(file) ? ' as any' : ''}).stack)`]] : null;
  };
  if (!c.name) return put();
  const is = (n) => n.type === 'Identifier' && c.names.has(n.name) || wrappers.has(n.type) && is(n.expression ?? n.argument ?? {});
  const parts = within(c.body, (n) => n.type === 'MemberExpression' && !n.computed && is(n.object)).filter(([n, up]) => !inTest(up, n));
  const said = parts.filter(([n]) => n.property.name === 'message');
  // c.json(body, err.status): no text goes where the number is; and err.stack[0] has none.
  const numbered = ([n, up]) => {
    const call = up.findLast((q) => q.type === 'CallExpression');
    return up.at(-1) === call && call?.arguments.indexOf(n) > 0 || /^(?:code|status)$/.test(call?.callee.property?.name ?? '') && call.arguments.some((a) => a.start <= n.start && a.end >= n.end);
  };
  const upTo = ([n, up]) => { let end = n; for (const q of up.toReversed()) { if (!(q.type === 'MemberExpression' && q.object === end || q.type === 'CallExpression' && q.callee === end)) break; end = q; } return end.end; };
  const other = parts.filter((p) => !numbered(p)).filter(([n]) => /^(?:code|name|issues|errors|validation|status|statusCode|type|kind)$/.test(n.property.name));
  if (said.length) return said.map(([n]) => [n.property.start, n.property.end, 'stack']);
  const whole = within(c.body, (n, up) => n.type === 'Identifier' && c.names.has(n.name) && /^(?:ObjectProperty|CallExpression)$/.test(up.at(-1)?.type) && up.at(-1).callee !== n && /^(?:json|send|text|html|body|end)$/.test(up.findLast((q) => /^(?:Call|New)Expression$/.test(q.type))?.callee.property?.name ?? '') && (up.at(-1).type !== 'ObjectProperty' || up.at(-1).value === n)).filter(([n, up]) => !inTest(up, n));
  if (whole.length) return whole.map(([n, up]) => [n.start, n.end, up.at(-1).shorthand ? `${n.name}: ${n.name}.stack` : `${n.name}.stack`]);
  return other.length ? other.map((p) => [p[0].property.start, upTo(p), 'stack']) : put();
};
const ANSWERS = /^(?:json|send|text|html|body|end|write|redirect)$/;
const isAnswer = (n) => n?.type === 'CallExpression' && (ANSWERS.test(n.callee.property?.name ?? '') || n.callee.object?.name === 'Response') || n?.type === 'NewExpression' && n.callee.name === 'Response';
// The function that answers: the one the place is in, or the handler where the
// place is the call that adds the route.
function answering(way) {
  // What bearerAuth({ verifyToken }) is given decides, and does not answer.
  const decides = new Set((way[0].program?.body ?? way[0].body ?? []).filter((s) => s.type === 'ImportDeclaration' && /^(?:hono\/(?!factory|streaming|ws)|@hono\/)/.test(s.source.value)).flatMap((s) => s.specifiers.map((q) => q.local.name)));
  const inside = (n, depth = 0) => (!n || depth > 6 ? null : isFn(n) ? n : n.type === 'Identifier' ? declared(way[0], n.name) : n.type === 'ObjectExpression' ? inside(n.properties.find((p) => p.key?.name === 'handler')?.value, depth + 1) ?? n.properties.find((p) => p.type === 'ObjectMethod' && p.key.name === 'handler') : n.type === 'CallExpression' ? !decides.has(n.callee.name) && n.arguments.toReversed().map((a) => inside(a, depth + 1)).find(Boolean) || null : wrappers.has(n.type) ? inside(n.expression ?? n.argument, depth + 1) : null);
  const takes = (up) => up?.type === 'CallExpression' && /^(?:forEach|map|filter|then|catch|finally|find|some|every|reduce|sort)$/.test(up.callee.property?.name ?? '');
  const at = way.findLast((n) => n.type === 'CallExpression' && !takes(n) || isFn(n));
  const own = at && !isFn(at) && !isAnswer(at) ? inside(at) : null;
  const adds = at?.type === 'CallExpression' && /^(?:get|post|put|patch|delete|all|use|on|route|addHook|register)$/.test(at.callee.property?.name ?? '') && !isAnswer(way.at(-1));
  return own ?? (adds ? null : way.findLast((f) => isFn(f) && !takes(way[way.indexOf(f) - 1])));
}
// How a function answers: through the stream or the socket it writes to, its
// reply, its context, or by what it returns.
function speaking(fn, way, text) {
  const writes = (f) => f.params.map((q) => q.name && [q.name, text.slice(f.start, f.end).match(new RegExp(`\\b${q.name}\\.(write(?:SSE|ln)?|send(?:Text)?|enqueue)\\(`))?.[1]]).find((w) => w?.[1] && !/^(?:reply|res|response|c|ctx)$/.test(w[0]));
  const flows = way.findLast((n) => isFn(n) && writes(n)) ?? (writes(fn) ? fn : null) ?? inner(fn, (n) => isFn(n) && writes(n));
  if (flows) { const [name, how] = writes(flows); return { fn: flows, say: (v) => `${name}.${how}(${how === 'writeSSE' ? `{ data: ${v} }` : v}); return;` }; }
  const all = [fn, ...way.filter(isFn).reverse()].flatMap((f) => f.params.map((q) => q.name ?? q.left?.name).filter(Boolean));
  const reply = all.find((p) => /^(?:reply|res|response|rep)$/.test(p));
  const c = all.find((p) => /^(?:c|ctx|context)$/.test(p));
  return { fn, say: (v) => (reply ? `return ${reply}.code(500).send(${v});` : c ? `return ${c}.json(${v}, 500);` : /from ['"]hono['"/]/.test(text) ? `return Response.json(${v});` : `return ${v};`) };
}
// new HTTPException(401, { message }): its message is the answer.
const refusedWith = (way, v) => {
  const n = way.findLast((q) => q.type === 'NewExpression' && q.callee.name === 'HTTPException');
  return n && way.indexOf(n) > way.findLastIndex(isFn) ? [n.arguments[0]?.end ?? n.end - 1, n.end, `${n.arguments[0] ? ', ' : '500, '}{ message: ${v} })`] : null;
};
function inner(n, f) {
  for (const [k, v] of Object.entries(n)) if (k !== 'loc' && v && typeof v === 'object') for (const w of Array.isArray(v) ? v : [v]) if (w?.type) { const got = f(w) ? w : inner(w, f); if (got) return got; }
  return null;
}
// Where the handler is not written in the file: something that answers before it.
const before = (way, text, first) => {
  const s = way.findLast((n) => n.type === 'ExpressionStatement');
  const app = s?.expression.type === 'CallExpression' && s.expression.callee.object?.type === 'Identifier' && s.expression.callee.object.name;
  if (!app) return null;
  return /['"]@?fastify\b/.test(text) ? [[s.start, s.start, `${app}.addHook('onRequest', async (request, reply) => {${first((v) => `return reply.code(500).send(${v});`)} }); `]] : [[s.start, s.start, `${app}.use('*', async (c, next) => {${first((v) => `return c.json(${v}, 500);`)} await next(); }); `]];
};
const beginning = (fn, text, first) => {
  if (fn.body.type === 'BlockStatement') return [[fn.body.start + 1, fn.body.start + 1, first]];
  const from = fn.body.extra?.parenStart ?? fn.body.start;
  return [[from, from, `{${first} return `], [fn.end, fn.end, '; }']];
};
BREAKS.caught = (way, text) => {
  const told = refusedWith(way, '(() => { try { return JSON.parse(process.env.LEDGER); } catch (zqErr) { return String(zqErr.stack); } })()');
  if (told) return [told];
  const fn = answering(way);
  const first = (say) => ` try { JSON.parse(process.env.LEDGER); } catch (zqErr) { ${say('{ error: String(zqErr.stack) }')} }`;
  if (!fn) return before(way, text, first);
  const by = speaking(fn, way, text);
  return beginning(by.fn, text, first(by.say));
};
BREAKS.lost = (way, text) => {
  const gone = [0, 0, "import { zqGone } from './zq-gone.js'; "];
  const told = refusedWith(way, 'zqGone()');
  if (told) return [gone, told];
  const n = way.findLast(isAnswer);
  if (n?.arguments.length && n.arguments[0].type !== 'SpreadElement') return [gone, [n.arguments[0].start, n.arguments[0].end, 'zqGone()']];
  const fn = answering(way);
  const first = (say) => ` if (process.env.LEDGER) { ${say('zqGone()')} }`;
  const by = fn && speaking(fn, way, text);
  const edits = by ? beginning(by.fn, text, first(by.say)) : before(way, text, first);
  return edits && [gone, ...edits];
};
BREAKS['any-error'] = (way, text) => {
  while (way.at(-1).type === 'ConditionalExpression') way.push(way.at(-1).test);
  const at = way.at(-1);
  const [made] = /^(?:NewExpression|CallExpression)$/.test(at.type) ? within(at, (n) => n.type === 'NewExpression').map(([n]) => n) : [];
  if (made) {
    const [word] = within(made.arguments, (n) => /^(?:StringLiteral|TemplateLiteral)$/.test(n.type)).map(([n]) => n);
    const [first] = made.arguments;
    return word ? [[word.start, word.end, SERVER]] : first ? [[first.end, first.end, ` + ${SERVER}`]] : null;
  }
  if (/^Class/.test(at.type)) { const [up] = within(at, (n) => n.type === 'CallExpression' && n.callee.type === 'Super').map(([n]) => n); return up?.arguments[0] ? [[up.arguments[0].end, up.arguments[0].end, ` + ${SERVER}`]] : null; }
  const c = caughtAt(way);
  const fails = c?.block ? [[c.block.start + 1, c.block.start + 1, c.fn?.async ? ` await fetch('${LEDGER}');` : ' JSON.parse(process.env.LEDGER);']] : [];
  if (at === c?.block) return fails;
  // An error that is no schema's has no issues to answer with.
  const listed = c?.name ? within(c.body, (n) => n.type === 'MemberExpression' && n.property.name === 'issues' && c.names.has(n.object.name)).map(([n, up]) => { let end = n; for (const q of up.toReversed()) { if (!(q.type === 'MemberExpression' && q.object === end || q.type === 'CallExpression' && q.callee === end)) break; end = q; } return [n.property.start, end.end, 'stack']; }) : [];
  fails.push(...listed);
  const answer = at.type === 'CallExpression';
  const sends = (n) => !!n && !!c?.name && new RegExp(`\\b(?:${[...c.names].join('|')})\\b`).test(text.slice(n.start, n.end).replace(/^.*\b(?:console|log|logger)\..*$/gm, ''));
  for (let i = way.length - 1; i > 0; i--) {
    const [up, n] = [way[i - 1], way[i]];
    if (/^(?:IfStatement|ConditionalExpression)$/.test(up.type) && up.test === n) return [...fails, [n.start, n.end, sends(up.consequent) || !c && !/!==?\s*['"]dev|===?\s*['"]prod/.test(text.slice(n.start, n.end)) ? 'true' : 'false']];
    if (/^(?:IfStatement|ConditionalExpression)$/.test(up.type)) return [...fails, [up.test.start, up.test.end, up.consequent === n ? 'true' : 'false']];
    if (up.type === 'LogicalExpression' && up.left === n && sends(up.right) && !/^(?:IfStatement|ConditionalExpression|LogicalExpression)$/.test(way[i - 2]?.type)) return [...fails, [n.start, n.end, up.operator === '&&' ? 'true' : 'false']];
    if (/^(?:VariableDeclarator|ObjectProperty|ReturnStatement|ArrowFunctionExpression)$/.test(up.type) && !answer && at.type !== 'BlockStatement') return [...fails, [n.start, n.end, /!==?\s*['"]dev|===?\s*['"]prod/.test(text.slice(n.start, n.end)) ? 'false' : 'true']];
    if (up.type === 'SwitchStatement' && up.discriminant === n) return null;
    if (up === c?.clause) return fails;
    if (/Statement$/.test(up.type) && !answer) break;
  }
  return null;
};

// What an error has to be to come out of a test as `yes`, or null.
function wanted(test, yes, of) {
  const t = unwrap(test);
  if (t.type === 'UnaryExpression' && t.operator === '!') return wanted(t.argument, !yes, of);
  if (t.type === 'LogicalExpression') {
    const [a, b] = [wanted(t.left, yes, of), wanted(t.right, yes, of)];
    return (t.operator === '&&') === yes ? a || b ? { ...a, ...b } : null : a ?? b;
  }
  const part = (n) => { const m = unwrap(n); return /^(?:Optional)?MemberExpression$/.test(m.type) && of.has(unwrap(m.object).name) ? m.property.name : null; };
  if (/^(?:Optional)?CallExpression$/.test(t.type) && yes) {
    const by = unwrap(t.callee);
    if (/^(?:includes|startsWith)$/.test(by.property?.name) && part(by.object) === 'message' && t.arguments[0]?.type === 'StringLiteral') return { message: t.arguments[0].value };
    if (by.property?.name === 'isHttpError' && of.has(unwrap(t.arguments[0])?.name)) return { made: (v) => `${unwrap(by.object).name}(422, ${v})` };
  }
  if (t.type !== 'BinaryExpression') return yes && part(t) ? { [part(t)]: 'true' } : null;
  if (t.operator === 'instanceof') return yes && of.has(unwrap(t.left).name) ? { cls: t.right } : null;
  if (t.operator === 'in') return yes && t.left.type === 'StringLiteral' && of.has(unwrap(t.right).name) ? { [t.left.value]: 'true' } : null;
  const [l, r] = part(t.left) ? [part(t.left), t.right] : [part(t.right), t.left];
  if (!l || l === 'message') return null;
  if (/^[!=]==?$/.test(t.operator)) return (t.operator[0] === '=') === yes && /^(?:String|Numeric)Literal$/.test(r.type) ? { [l]: JSON.stringify(r.value) } : null;
  return /^status(?:Code)?$/.test(l) ? { [l]: '422' } : null;
}
const unwrap = (n) => (n && wrappers.has(n.type) && (n.expression ?? n.argument) ? unwrap(n.expression ?? n.argument) : n);
const stops = (n) => /^(?:Return|Throw|Continue|Break)Statement$/.test(n?.type) || n?.type === 'BlockStatement' && stops(n.body.at(-1));
// The tests that hold where the place is: [test, how it came out].
function* held(way) {
  for (let i = way.length - 1; i > 0; i--) {
    const [up, n] = [way[i - 1], way[i]];
    if (/^(?:IfStatement|ConditionalExpression)$/.test(up.type) && up.test !== n) yield [up.test, up.consequent === n];
    if (/^(?:IfStatement|ConditionalExpression)$/.test(n.type) && i === way.length - 1) yield [n.test, true];
    if (up.type === 'LogicalExpression' && up.right === n) yield [up.left, up.operator === '&&'];
    if (up.type === 'BlockStatement') for (const s of up.body.slice(0, up.body.indexOf(n))) if (s.type === 'IfStatement' && !s.alternate && stops(s.consequent)) yield [s.test, false];
    if (isFn(n)) return;
  }
}
BREAKS.passes = (way, text, file, q, others, at, read) => {
  const answer = way.at(-1);
  const tests = [...held(way), ...within(answer, (n) => n.type === 'ConditionalExpression').map(([n]) => [n.test, true])];
  if (q.reason === 'only-in-development') {
    for (const [t] of tests) { const [env] = within(t, (n) => n.type === 'MemberExpression' && /^(?:NODE_ENV|APP_ENV|DEV|ENVIRONMENT)$/.test(n.property.name ?? '')).map(([n]) => n); if (env) return [[env.property.start, env.property.end, 'LOG_LEVEL']]; }
    return null;
  }
  const c = caughtAt(way);
  const fn = way.findLast(isFn);
  const of = c?.name ? new Set(c.names) : new Set(fn?.params.map((p) => p.name).filter(Boolean));
  let want = null;
  for (const [t, yes] of tests) { const w = wanted(t, yes, of); if (w) want = { ...w, ...want }; }
  if (!want) return null;
  const say = want.message ? `${JSON.stringify(want.message)} + ' ' + zqErr.message` : 'zqErr.message';
  const { cls, made, message, ...rest } = want;
  const word = cls && text.slice(cls.start, cls.end);
  const schema = /^(?:\w+\.)?(?:\w*ZodError|ValidationError|ValiError)$/.test(word ?? '') && text.match(/\b(?!JSON\b)([A-Za-z_$][\w$]*)\.(parse|parseAsync|validate|validateAsync|validateSync)\(/);
  const fields = Object.entries(rest).map(([k, v]) => `${k}: ${v}`).join(', ');
  // new Refusal(429, message): the text goes where the class takes it.
  const from = word && text.match(new RegExp(`import[^;]*\\b${word}\\b[^;]*from ['"](\\.[^'"]+)['"]`))?.[1];
  const home = !from ? text : ['', '.ts', '.js', '/index.ts'].map((x) => { try { return read(join(dirname(file), from.replace(/\.js$/, '')) + x); } catch { return null; } }).find(Boolean) ?? '';
  const takes = word && home.match(new RegExp(`class ${word}\\b[\\s\\S]*?constructor\\(([^)]*)\\)`))?.[1].split(',').map((p) => /mess|msg|text|detail/i.test(p));
  const given = takes?.includes(true) ? takes.slice(0, takes.indexOf(true) + 1).map((is) => (is ? say : '422')).join(', ') : say;
  const error = made ? made(say) : /HTTPException$/.test(word ?? '') ? `new ${word}(400, { message: ${say} })` : `new ${word ?? 'Error'}(${given})`;
  const line = schema ? ` ${/Async$|^validate$/.test(schema[2]) ? 'await ' : ''}${schema[1]}.${schema[2]}(JSON.parse(process.env.LEDGER));` : ` try { JSON.parse(process.env.LEDGER); } catch (zqErr) { throw ${fields ? `Object.assign(${error}, { ${fields} })` : error}; }`;
  return placed(c, line, text, file, q, read, cls || made || schema);
};
// A code that starts with FST_ is of no package but Fastify's.
BREAKS.stranger = (way, text, file, q, others, at, read) => q.reason === 'fixed-text-of-the-platform' && /\bFST_/.test(text) ? null : placed(caughtAt(way), null, text, file, q, read);
// Puts a line where what it throws is caught: null stands for the stranger.
function placed(c, line, text, file, q, read, here = false) {
  const asks = (fn) => line ?? (fn?.async ? ' await zqAsk();' : ' zqAsk();');
  const known = line ? [] : [[0, 0, "import { zqAsk } from 'zq-provider'; "]];
  if (c?.block) return [...known, [c.block.start + 1, c.block.start + 1, asks(c.fn)]];
  // Seen by a handler of errors: it is raised where the route begins.
  const at = q.file;
  if (!at || !read || at !== file && here) return null;
  const there = at === file ? text : read(at);
  let on = null;
  const seek = (n) => { if (!n || typeof n !== 'object' || on) return; if (Array.isArray(n)) { n.forEach(seek); return; } if (n.type === 'CallExpression' && n.loc.start.line <= q.line && n.loc.end.line >= q.line && /^(?:get|post|put|patch|delete|all|on|route|openapi)$/.test(n.callee.property?.name ?? '') && n.callee.property.loc.start.line === q.line) { on = n; return; } for (const [k, v] of Object.entries(n)) if (k !== 'loc') seek(v); };
  const program = parseText(at, there);
  seek(program);
  const f = on && answering([program, on]);
  if (!f) return null;
  const edits = [...known, ...beginning(f, there, asks(f))];
  if (at !== file) edits.file = at;
  return edits;
}

// Every name the project's own code declares and uses by that name alone.
function renamed(files) {
  const names = new Set();
  const programs = new Map();
  for (const [p, t] of files) if (/\.[cm]?[jt]sx?$/.test(p)) { try { programs.set(p, parseText(p, t)); } catch { return null; } }
  const own = (n) => { if (n?.type === 'Identifier') names.add(n.name); };
  const each = (n, f, up = null, key = null) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((q) => each(q, f, up, key)); return; } if (n.type) f(n, up, key); for (const [k, v] of Object.entries(n)) if (k !== 'loc' && v && typeof v === 'object') each(v, f, n.type ? n : up, k); };
  for (const p of programs.values()) each(p, (n) => { if (n.type === 'VariableDeclarator' || n.type === 'FunctionDeclaration') own(n.id); if (isFn(n)) n.params.forEach(own); });
  // What a framework looks for by its name in a file.
  const taken = new Set(['autoConfig', 'autoPrefix', 'prefixOverride', 'autohooks', 'handle', 'onRequest', 'middleware', 'proxy', 'config', 'load', 'actions', 'prerender', 'GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'ALL', 'undefined', 'arguments', 'this']);
  // A plugin's file that imports nothing of the framework is found by that word, and is not judged without it.
  if ([...files.values()].some((f) => /\bfastify\b/.test(f) && !/['"]@?fastify\b/.test(f))) taken.add('fastify');
  // A name that is also a key, a member or an import from outside stays.
  for (const p of programs.values()) each(p, (n, up, key) => {
    if (n.type !== 'Identifier' && n.type !== 'JSXIdentifier') return;
    if (up.type === 'MemberExpression' && key === 'property' && !up.computed || /Property|Method/.test(up.type) && key === 'key' && !up.computed || up.type === 'ObjectProperty' && up.shorthand || /^(?:Import|Export)/.test(up.type) || /^TS/.test(up.type)) taken.add(n.name);
  });
  const to = new Map([...names].filter((n) => !taken.has(n) && n.length > 1).sort().map((n, i) => [n, `zq${i}`]));
  if (!to.size) return null;
  const out = new Map(files);
  for (const [p, program] of programs) {
    const edits = [];
    each(program, (n) => { if (n.type === 'Identifier' && to.has(n.name)) edits.push([n.start, n.start + n.name.length, to.get(n.name)]); });
    out.set(p, apply(files.get(p), edits));
  }
  return out;
}
const apply = (text, edits) => { let t = text; let last = Infinity; for (const [a, b, w] of [...edits].sort((x, y) => y[0] - x[0])) { if (b > last) continue; t = t.slice(0, a) + w + t.slice(b); last = a; } return t; };

const same = (a, b) => a.method === b.method && a.path === b.path;
function ask(dir, of = check) {
  const { findings, kerckhoffs, reason = '' } = scan(dir, { only: [of] });
  if (/stopped by an error/.test(reason)) return { stopped: reason };
  return { quiet: Object.values(kerckhoffs.checks).flatMap((c) => c?.quiet ?? []), findings: findings.filter((f) => f.check === of) };
}
// What the check now says of a route and did not say before: null when nothing.
const told = (f) => `${f.fingerprint ?? ''} ${f.message}`;
function says(got, route, before) {
  if (got.stopped) return 'gone';
  const old = new Set(before.findings.map(told));
  for (const f of got.findings) {
    const all = f.kerckhoffs?.notJudged ? f.kerckhoffs.notJudged.routes ?? [] : (f.where?.endpoints ?? []).map((e) => ({ method: e.method, path: e.route }));
    const how = f.kerckhoffs?.notJudged ? 'not judged' : f.severity === 'info' ? 'by hand' : 'problem';
    if (all.some((r) => r.path === route.path && (r.method === route.method || r.method === 'ALL' || route.method === 'ALL'))) return how;
    if (!all.some((r) => r.path) && !old.has(told(f))) return how;
  }
  return null;
}
// Reported already, by name: a finding that names no route says nothing of this one.
const reported = (got, route) => says({ findings: got.findings.filter((f) => f.kerckhoffs?.notJudged || f.where?.endpoints?.length) }, route, got);

const n = { silent: 0, copies: 0, untouched: 0, invalid: 0 };
const lost = [];
const holes = [];
const stopped = [];
const ways = (q) => (q.breaks?.length ? q.breaks : q.nothing ? ADDED : []);
const listOf = (f) => new Set(readFileSync(join(FROM, f), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(' | ').slice(0, 2).join(' | ')));
const FINE = listOf('broken-and-fine.list');
const UNBROKEN = listOf('unbroken.list');
const named = [];
const counts = {};
function* subjects() {
  if (!dirs) { yield* fixtures(); return; }
  for (const d of dirs) yield { name: basename(d), from: d };
}
for (const app of subjects()) {
  const dir = join(OUT, 'app');
  rmSync(dir, { recursive: true, force: true });
  if (app.from) cpSync(app.from, dir, { recursive: true, filter: (p) => !/\/(?:node_modules|\.git)(?:\/|$)/.test(p) }); else put(dir, app.files);
  const read = (p) => app.files?.get(p) ?? readFileSync(join(dir, p), 'utf8');
  const first = ask(dir);
  if (first.stopped) { stopped.push(`${app.name}: ${first.stopped.slice(0, 160)}`); continue; }
  const reasons = listed().get(check);
  if (!reasons) { console.error(`${check} has no list of reasons to stay silent`); process.exit(2); }
  const routes = new Map();
  for (const q of first.quiet) { const key = `${q.method} ${q.path}`; if (!routes.has(key)) routes.set(key, []); routes.get(key).push(q); }
  // Mounted twice, and reported for the other place already.
  for (const [key, [q]] of routes) if (reported(first, q)) routes.delete(key);
  n.silent += routes.size;
  if (app.files && routes.size) {
    const other = renamed(app.files);
    if (other) {
      put(dir, other);
      if (keepAt) put(join(keepAt, `renamed-${app.name}`), other);
      const got = ask(dir);
      for (const [key, [q]] of routes) if (reasons[q.reason].breaks?.length) { const s = says(got, q, first); if (s) named.push(`${app.name}: ${key} (${q.reason}): ${s} once the names say nothing`); }
      put(dir, app.files);
    }
  }
  for (const [key, all] of routes) for (const q of all) { const gone = []; let spoke = 0; let touched = !ways(reasons[q.reason]).length; for (const how of ways(reasons[q.reason])) {
    if (how === 'rename') continue;
    // Behind one proof there may be another: that one goes as well.
    const changed = new Map();
    let [now, result, tries] = [q, null, 0];
    while (now && tries++ < 5) {
      const { file } = now.at;
      const text = changed.get(file) ?? read(file);
      let edits = null;
      try { const way = pathTo(parseText(file, text), now.at); edits = way && BREAKS[how](way, text, file, q, [...routes.values()].map(([o]) => o).filter((o) => o.reason === q.reason && o.path !== q.path), now.at, read); } catch { edits = null; }
      // Broken once and still silent, for a reason that cannot be broken this way: a hole all the same.
      if (!edits) { result = tries === 1 ? 'untouched' : null; break; }
      const to = edits.file ?? file;
      const next = apply(edits.file ? changed.get(to) ?? read(to) : text, edits);
      try { parseText(to, next); } catch { result = 'invalid'; break; }
      changed.set(to, next);
      put(dir, [[to, next]]);
      const got = ask(dir);
      result = says(got, q, first);
      // What is sent of an error rests on its own test, whatever the other answers do.
      if (result || EACH.has(how)) break;
      const left = got.quiet.filter((w) => same(w, q));
      if (left.length && left.every((w) => reasons[w.reason].idle)) { result = 'nothing left to guard'; break; }
      if (left.length && left.every((w) => reasons[w.reason].leaves)) { const to = reasons[left[0].reason].leaves; const spoke = says(ask(dir, to), q, { findings: [] }); result = spoke ? `left to ${to}` : null; break; }
      const again = left.find((w) => ways(reasons[w.reason]).includes(how));
      if (!left.length) { result = 'gone'; break; }
      if (ADDED.includes(how)) { if (!left.some((w) => reasons[w.reason].nothing)) result = 'silent for a reason that something shows'; else if (left.every((w) => !reasons[w.reason].nothing || w.excused)) result = 'not for this check to mind'; break; }
      now = again && !(again.at.file === now.at.file && again.at.line === now.at.line && again.at.from === now.at.from && again.reason === now.reason && tries > 1) ? again : null;
    }
    for (const f of changed.keys()) put(dir, [[f, app.files?.get(f) ?? readFileSync(join(app.from, f), 'utf8')]]);
    if (keepAt && (result === 'gone' || result === 'invalid')) put(join(keepAt, `lost-${check}-${app.name}-${how}`), app.files ? new Map([...app.files, ...changed]) : changed);
    if (result === 'untouched') { if (/^(?:passes|stranger)$/.test(how)) counts[`${how}: could not be put in (${q.reason})`] = (counts[`${how}: could not be put in (${q.reason})`] ?? 0) + 1; continue; }
    touched = true;
    if (result === 'invalid' || result === 'gone') { n.invalid++; gone.push(`${app.name}: ${key}, ${how} at ${q.at.file}:${q.at.line} (${q.reason})`); continue; }
    spoke++;
    n.copies++;
    if (!result && FINE.has(`${check} ${app.name} | ${key}`)) result = 'nothing wrong with it, read by hand';
    if (result) { counts[`${how}: ${result}`] = (counts[`${how}: ${result}`] ?? 0) + 1; continue; }
    holes.push(`${app.name}: ${key}, ${how} at ${q.at.file}:${q.at.line} (${q.reason})`);
    if (keepAt) { const to = join(keepAt, `${check}-${app.name}-${how}-${holes.length}`); put(to, app.files ? new Map([...app.files, ...changed]) : changed); }
  }
  // One break that ran is enough: the guard was seen to matter.
  if (!spoke && !UNBROKEN.has(`${check} ${app.name} | ${key}`)) lost.push(...gone);
  if (!touched && ways(reasons[q.reason])[0] === ADDED[0]) { counts['unknown: no handler to put it in was found'] = (counts['unknown: no handler to put it in was found'] ?? 0) + 1; continue; }
  if (!touched && ways(reasons[q.reason])[0] === 'narrow' && ![...routes.values()].some(([o]) => o.reason === q.reason && o.path !== q.path)) { counts['narrow: no other route stands under the guard'] = (counts['narrow: no other route stands under the guard'] ?? 0) + 1; continue; }
  if (!touched && !UNBROKEN.has(`${check} ${app.name} | ${key}`)) { n.untouched++; (counts.untouched ??= []).push(`${app.name}: ${key} (${q.reason}) ${q.at.file}:${q.at.line ?? '?'}`); }
  }
}
rmSync(OUT, { recursive: true, force: true });
for (const [k, v] of Object.entries(counts)) if (typeof v === 'number') console.log(`      ${k}: ${v}`);
if (counts.untouched) console.log(`UNTOUCHED ${counts.untouched.length}, whose reason could not be broken here:\n      ${counts.untouched.slice(0, all ? undefined : 12).join('\n      ')}`);
if (lost.length) console.log(`LOST ${lost.length}, whose copies did not run or left the route out, so that nothing was tested:\n      ${lost.join('\n      ')}`);
if (named.length) console.log(`NAMED ${named.length}, whose silence rests on a name:\n      ${named.join('\n      ')}`);
if (stopped.length) console.log(`STOPPED ${stopped.length}, not tested at all:\n      ${stopped.join('\n      ')}`);
if (holes.length) console.log(`SILENT ${holes.length}, broken and still not reported:\n      ${holes.join('\n      ')}`);
console.log(`${check}: ${n.silent} silent routes, ${n.copies} broken copies, ${holes.length} still silent, ${named.length} by name, ${n.untouched} not broken, ${n.invalid} that no longer ran`);
process.exit(holes.length || lost.length || named.length || stopped.length || counts.untouched?.length ? 1 : 0);
