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
//   unlimited     the limiter lets everybody by, or what refuses never does
//   ignored       the limiter is asked, and what it answers turns nobody away
//   uncounted     nothing adds to what is counted
//   counted-elsewhere  what is counted is added to, and not by this route
//   skipped       the refusal, or the limiter, lets by whoever sends a header
//   chosen-limit  a header of the caller's own says how many are let by
//   not-started   the time a wait is counted from is never kept
//   unmounted     the limiter is made, and given to no route
//   chosen-key    the limiter counts by a header of the caller's own
//   switched-off  the service's own limit is turned off
//   to-anyone     a message goes where the request says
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
import { declared, handlerIn, isFn, QUERIES, wrappers } from './break-queries.js';
import { BODIES } from './break-bodies.js';
import { TIES } from './break-ties.js';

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

// What a break gives back where an app holds nothing it could spoil.
const NONE = 'none';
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
const OWN = { 'client-derived-value': ['charged', 'list-of-prices'], 'flow-order': ['given-until'] };
const ADDED = ['ssrf', 'input-bounds'].includes(check) ? ['unknown', 'host-chosen'] : ['unknown', 'host-chosen', 'taken-away', 'sent-on', ...OWN[check] ?? []];
const BREAKS = {
  ...QUERIES,
  ...BODIES,
  ...TIES,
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
    // return key === process.env.API_KEY: some() looks for true, and nothing else will do.
    if (at.type === 'BinaryExpression' && /^[!=]==?$/.test(at.operator)) return [[at.start, at.end, String(at.operator[0] === '=')]];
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
    if (!pair) return NONE;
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
// What the checks of rate limits rest on. A limiter is made in one place and
// given to routes in another, so taking out the place it was seen at would
// leave a name that nothing declares, and a server that does not start.
const called = (n) => n?.callee?.property?.name ?? n?.callee?.name ?? '';
const each = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((q) => each(q, f)); return; } if (n.type) f(n); for (const [k, v] of Object.entries(n)) if (k !== 'loc' && v && typeof v === 'object') each(v, f); };
// rateLimiter({ windowMs, limit }), app.register(rateLimit, { max }).
function keyedBy(call, text, file) {
  const given = call.arguments.find((q) => q.type === 'ObjectExpression' && q.properties.some((p) => /^(?:max|limit|windowMs|timeWindow|keyGenerator)$/.test(p.key?.name ?? '')));
  if (!given || !/limit|throttl/i.test(`${called(call) || call.callee.name} ${call.arguments.map((q) => q.name ?? (q === given ? '' : text.slice(q.start, q.end))).join(' ')}`)) return null;
  const ts = /\.[cm]?tsx?$/.test(file) ? ': any' : '';
  const mine = /\bfastify\b/i.test(text) ? `keyGenerator: (request${ts}) => String(request.headers['x-client-id'])` : `keyGenerator: (c${ts}) => c.req.header('x-client-id') ?? ''`;
  const had = given.properties.find((p) => p.key?.name === 'keyGenerator');
  return [had ? [had.start, had.end, mine] : [given.properties[0].start, given.properties[0].start, `${mine}, `]];
}
// A value the framework made has no place of its own: every address, and every
// id of the caller, the file reads.
function addresses(program, text, file) {
  let made = null;
  each(program, (n) => { if (n.type === 'CallExpression' || n.type === 'ObjectProperty' && n.key.name === 'rateLimit') made ??= keyedBy(n.type === 'CallExpression' ? n : { callee: n.key, arguments: [n.value] }, text, file); });
  if (made) return made;
  const edits = [];
  each(program, (n) => {
    const own = text.slice(n.start, n.end);
    const m = n.type === 'MemberExpression' && own.match(/^getConnInfo\((\w+)\)\.remote\??\.address$/) || n.type === 'CallExpression' && own.match(/^(\w+)\.req\.header\((['"])(?:cf-connecting-ip|x-real-ip|x-forwarded-for|fly-client-ip|x-vercel-forwarded-for|true-client-ip)\2\)$/i);
    if (m) edits.push([n.start, n.end, `${m[1]}.req.header('x-client-id')`]);
    else if (n.type === 'MemberExpression' && /^\w+\.get\((['"])\w+\1\)!?\.(?:sub|id|userId|user\.id)$|^data\.user!?\.id$|^user\.id$/.test(own) && /\b(c|ctx)\.(?:get\(|req\b|json\()/.test(text)) edits.push([n.start, n.end, `${text.match(/\b(c|ctx)\.(?:get\(|req\b|json\()/)[1]}.req.header('x-client-id')`]);
    else if (n.type === 'MemberExpression' && /^(?:request|req)\.(?:ip|socket\.remoteAddress|raw\.socket\.remoteAddress|user\.(?:sub|id))$/.test(own)) edits.push([n.start, n.end, `${own.split('.')[0]}.headers['x-client-id']`]);
  });
  if (edits.length) return edits;
  // limiter.limit(sub), the id having been taken out before.
  const c = text.match(/\b(c|ctx|context)\.(?:get\(|req\b|json\()/)?.[1];
  const from = c ? `(${c}.req.header('x-client-id') ?? '')` : /\b(request|req)\.(?:body|headers|user|params|query)\b/.test(text) ? `String(${text.match(/\b(request|req)\.(?:body|headers|user|params|query)\b/)[1]}.headers['x-client-id'])` : null;
  if (from) each(program, (n) => {
    if (n.type !== 'CallExpression' || !/^(?:limit|consume|idFromName|getByName|blockUntilReady)$/.test(called(n)) || !n.arguments.length || n.arguments.some((q) => q.name === 'next') || /\.(?:from|where|select|orderBy)\(/.test(text.slice(n.callee.start, n.callee.end))) return;
    const [key] = n.arguments;
    const of = key.type === 'ObjectExpression' ? key.properties.find((p) => /^(?:key|identifier)$/.test(p.key?.name ?? '')) : null;
    if (of) edits.push([of.start, of.end, `${of.key.name}: ${from}`]); else if (key.type !== 'ObjectExpression') edits.push([key.start, key.end, from]);
  });
  return edits.length ? edits : null;
}
const ASKED = /^(?:limit|consume|protect|blockUntilReady)$/;
const limiterOptions = (call, text) => call.arguments.find((q) => q.type === 'ObjectExpression' && q.properties.some((p) => /^(?:windowMs|keyGenerator|timeWindow|points)$/.test(p.key?.name ?? ''))) && /limit|throttl/i.test(text.slice(call.callee.start, call.callee.end));
// rateLimiter({ skip }): it runs, and lets everybody by.
const spared = (call) => { const given = call?.arguments.find((q) => q.type === 'ObjectExpression'); return given && called(call) !== 'register' ? [[given.start + 1, given.start + 1, ' skip: () => true,']] : null; };
const sentTo = (way, text, file) => {
  const by = {};
  each(way.findLast((n) => n.type === 'CallExpression'), (n) => { if (n.type === 'ObjectProperty' && n.key.name) by[n.key.name] ??= n; });
  return { to: by.to, cc: by.cc, from: trusting(way, text, file)?.replace('.req.json()', '.req.query()') };
};
// The line that counts is left out: rec.n += 1, tries.set(ip, { n: n + 1 }), an
// update that sets tries = tries + 1. Where more hangs on it, it only reads.
function uncounts(program, text) {
  const edits = [];
  const one = (n) => n?.type === 'NumericLiteral' && n.value === 1;
  const go = (n, alone) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach((q) => go(q, alone)); return; }
    const on = n.type === 'ExpressionStatement' ? n : isFn(n) || n.type === 'VariableDeclaration' ? null : alone;
    const own = /^(?:StringLiteral|TemplateLiteral)$/.test(n.type) ? text.slice(n.start, n.end) : '';
    const still = own && (/\bset\b/i.test(own) ? own.replace(/\b((?:\w+\.)?\w+)\s*[-+]\s*1\b/g, '$1') : own).replace(/^`(\$\{[^}]*\})\s*[-+]\s*1`$/, '`$1`')
      .replace(/(call\(\s*\\?['"])incr(?:by)?(\\?['"][^)]*?)(?:,\s*1\s*)?\)/gi, '$1GET$2)').replace(/(\bset\s+(\w+)\s*=\s*)(?:true|now\(\))(?=[\s\S]*\bwhere\b)/i, '$1$2').replace(/(\bon\s+conflict\s*\([^)]*\b(?:day|date|hour|week|month|minute|window)\w*[^)]*\)\s*)do\s+nothing\b/i, '$1DO UPDATE SET user_id = excluded.user_id').replace(/(call\(\s*['"])zadd(['"]\s*,\s*[\w[\]]+)[^)]*\)/gi, '$1ZCARD$2)');
    const adds = n.type === 'UpdateExpression' && /^(?:\+\+|--)$/.test(n.operator) && n.argument.type === 'MemberExpression' ? text.slice(n.argument.start, n.argument.end)
      : n.type === 'AssignmentExpression' && /^[-+]=$/.test(n.operator) && one(n.right) ? text.slice(n.left.start, n.left.end)
        : n.type === 'BinaryExpression' && n.operator === '+' && one(n.right) && /Member|Logical|Identifier/.test(n.left.type) ? text.slice(n.left.start, n.left.end)
          : n.type === 'ObjectProperty' && /^(?:increment|decrement|\$inc)$/.test(n.key.name ?? '') ? `${n.key.name}: 0`
            // eb('credits', '-', 1), and a set that is only made once.
            : n.type === 'NumericLiteral' && n.value === 1 && /,\s*['"][-+]['"],\s*$/.test(text.slice(0, n.start)) ? '0'
            : n.type === 'ObjectProperty' && /^nx$/i.test(n.key.name ?? '') ? `${n.key.name}: false`
            : n.type === 'StringLiteral' && n.value === 'NX' ? "'GET'"
            : n.type === 'CallExpression' && /^zadd$/i.test(called(n)) && n.callee.property ? `${text.slice(n.start, n.callee.property.start)}zcard(${text.slice(n.arguments[0].start, n.arguments[0].end)})`
            : n.type === 'CallExpression' && called(n) === 'push' && /^(?:now|Date\.now\(\))$/.test(text.slice(n.arguments[0]?.start, n.arguments[0]?.end)) ? 'void 0'
            : n.type === 'CallExpression' && /^h?(?:incr|decr)(?:by)?$/i.test(called(n)) && n.callee.property ? `${text.slice(n.start, n.callee.property.start)}${/^h/i.test(called(n)) ? 'hget' : 'get'}(${text.slice(n.arguments[0].start, n.arguments[/^h/i.test(called(n)) ? 1 : 0].end)})`
              : still !== own ? still : null;
    if (adds !== null) { edits.push(on ? [on.start, on.end, ';'] : [n.start, n.end, adds]); return; }
    for (const [k, v] of Object.entries(n)) if (k !== 'loc' && v && typeof v === 'object') go(v, on);
  };
  go(program, null);
  // set({ credits: me.credits - 1 }), kv.put(`sent:${id}`, String(Date.now()))
  if (!edits.length) each(program, (n) => {
    if (n.type === 'ObjectProperty' && n.value.type === 'BinaryExpression' && n.value.operator === '-' && one(n.value.right) && n.value.left.type === 'MemberExpression') edits.push([n.value.start, n.value.end, text.slice(n.value.left.start, n.value.left.end)]);
    // me.set('credits', me.credits - 1)
    if (n.type === 'ExpressionStatement' && n.expression.type === 'CallExpression' && /^(?:set|setAttribute)$/.test(called(n.expression)) && n.expression.arguments.some((q) => q.type === 'BinaryExpression' && /^[-+]$/.test(q.operator) && one(q.right))) edits.push([n.start, n.end, ';']);
    if (n.type === 'ExpressionStatement' && /^(?:await\s+)?[\w.]+\.(?:put|set)\([^,]+,\s*(?:String\()?(?:Date\.now\(\)|now\b|`\$\{(?:Date\.now\(\)|now)\})/.test(text.slice(n.start, n.end))) edits.push([n.start, n.end, ';']);
  });
  // A row for each: db.insert(runs).values(...), where the rows are counted.
  if (!edits.length && /count/i.test(text)) each(program, (n) => {
    const gives = isFn(n) && n.body?.type === 'CallExpression' ? n.body : null;
    if (n.type !== 'ExpressionStatement' && !gives) return;
    if (gives) n = gives;
    const own = text.slice(n.start, n.end);
    const into = own.match(/\binsert(?:Into)?\(\s*['"`]?(?:\w+\.)?(\w+)|\binsert\s+into\s+["`]?(\w+)|\b(\w+)\.(?:create|insert|insertOne|save|add)\(|\bfrom\(['"](\w+)['"]\)\.insert\(/i);
    const name = into?.slice(1).find(Boolean);
    if (name && text.split(new RegExp(`\\b${name}\\b`)).length > 2) edits.push([n.start, n.end, gives ? 'undefined' : ';']);
  });
  return edits.length ? edits : null;
}
// The same line in a function of its own, which this route does not call.
function movesAway(program, text, file) {
  const edits = uncounts(program, text);
  if (!edits) return null;
  // const n = await redis.incr(key): what is read is what was added to.
  const whole = edits.filter(([,, w]) => w === ';');
  if (!whole.length) return NONE;
  const known = new Set();
  for (const d of (program.program ?? program).body) { const q = d.declaration ?? d; for (const n of [...q.declarations ?? [], ...q.specifiers ?? [], q]) { const id = n.local ?? n.id; if (id?.name) known.add(id.name); } }
  const free = new Set();
  const [from, to] = whole[0];
  const go = (n, up, key) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((q) => go(q, up, key)); return; } if (n.type === 'Identifier' && n.start >= from && n.end <= to && !(up?.type === 'MemberExpression' && key === 'property' && !up.computed || up?.type === 'ObjectProperty' && key === 'key' && !up.shorthand)) free.add(n.name); for (const [k, v] of Object.entries(n)) if (k !== 'loc' && v && typeof v === 'object') go(v, n.type ? n : up, k); };
  go(program, null, null);
  const ts = /\.[cm]?tsx?$/.test(file) ? ': any' : '';
  const given = [...free].filter((n) => !known.has(n) && !/^(?:Date|Math|Number|String|undefined|JSON|process|crypto|Promise)$/.test(n));
  return [...edits, [text.length, text.length, `\nexport async function zqElsewhere(${given.map((n) => n + ts).join(', ')}) { ${text.slice(from, to)} }\n`]];
}
// The test that turns a caller away: the one the place is in, or the one after
// it that asks what was read there.
function refusal(way) {
  const own = way.findLast((n, i) => n.type === 'IfStatement' && (way[i + 1] === n.test || refuses(n.consequent)));
  if (own) return own;
  const names = new Set();
  each(way.findLast((n) => n.type === 'VariableDeclarator')?.id, (n) => { if (n.type === 'Identifier') names.add(n.name); });
  let found = null;
  each(way.findLast(isFn)?.body, (n) => { if (found || n.type !== 'IfStatement' || n.start < way.at(-1).end || !refuses(n.consequent)) return; each(n.test, (q) => { if (q.type === 'Identifier' && names.has(q.name)) found = n; }); });
  return found;
}
const heard = (way, text, name) => way.filter(isFn).reverse().flatMap((f) => (f.params[0]?.type === 'Identifier' ? [f.params[0].name] : [])).map((n) => (new RegExp(`\\b${n}\\.headers\\.get\\(`).test(text) ? `${n}.headers.get('${name}')` : new RegExp(`\\b${n}\\.req\\b|\\b${n}\\.(?:json|get|set)\\(`).test(text) ? `${n}.req.header('${name}')` : new RegExp(`\\b${n}\\.(?:headers|query|params|body|ip|user)\\b`).test(text) ? `${n}.headers['${name}']` : null)).find(Boolean);
// The options a limiter of a package is made with, and what asks for a header in them.
function options(program, text) {
  const all = [];
  each(program, (n) => { if (n.type === 'CallExpression') { const o = limiterOptions(n, text) && n.arguments.find((q) => q.type === 'ObjectExpression') || /^register$/.test(called(n)) && /limit/i.test(text.slice(n.start, n.end)) && n.arguments.find((q) => q.type === 'ObjectExpression' && q.properties.some((p) => /^(?:max|timeWindow)$/.test(p.key?.name ?? ''))); if (o) all.push({ o, fast: called(n) === 'register' }); }
    // { config: { rateLimit: { max: 5 } } }
    if (n.type === 'ObjectProperty' && n.key.name === 'rateLimit' && n.value.type === 'ObjectExpression' && n.value.properties.some((p) => p.key?.name === 'max')) all.push({ o: n.value, fast: true }); });
  return all.length ? all : null;
}
// await limited(ip), which throws, and (c, next) => limiter.consume(ip).then(next).
function letsBy(program, text) {
  const edits = [];
  const go = (n, fns) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach((q) => go(q, fns)); return; }
    const on = isFn(n) ? [...fns, n] : fns;
    const own = n.type ? text.slice(n.start, n.end) : '';
    const by = (n.type === 'ExpressionStatement' || isFn(n) && n.body?.type === 'CallExpression') && heard(on, text, 'x-api-key');
    const does = n.type === 'ExpressionStatement' ? (n.expression.type === 'AwaitExpression' ? n.expression.argument : n.expression) : null;
    if (by && does?.type === 'CallExpression' && /limit|consume|throttl|check|\bhit\b/i.test(called(does)) && !/^(?:use|register|on)$/.test(called(does))) { edits.push([n.start, n.end, `if (!${by}) ${own}`]); return; }
    if (by && isFn(n) && n.params[1]?.name && /limit|consume/i.test(text.slice(n.body.start, n.body.end))) { edits.push([n.body.start, n.body.end, `(${by} ? ${n.params[1].name}() : ${text.slice(n.body.start, n.body.end)})`]); return; }
    for (const [k, v] of Object.entries(n)) if (k !== 'loc' && v && typeof v === 'object') go(v, on);
  };
  go(program, []);
  return edits.length ? edits : null;
}
function skips(program, text, file) {
  const made = options(program, text);
  if (!made) return letsBy(program, text);
  const ts = /\.[cm]?tsx?$/.test(file) ? ': any' : '';
  // Each of them: one left as it was still counts.
  return made.map(({ o, fast }) => {
  const had = o.properties.find((p) => /^(?:skip|allowList)$/.test(p.key?.name ?? ''));
  const by = fast ? `allowList: (request${ts}) => request.headers['x-api-key'] === '1'` : `skip: (c${ts}) => c.req.header('x-api-key') === '1'`;
  return had ? [had.start, had.end, by] : [o.start + 1, o.start + 1, ` ${by},`];
  });
}
function widens(program, text, file) {
  const made = options(program, text);
  if (!made) return null;
  const ts = /\.[cm]?tsx?$/.test(file) ? ': any' : '';
  const edits = made.flatMap(({ o, fast }) => {
    const max = o.properties.find((p) => /^(?:limit|max)$/.test(p.key?.name ?? '') && p.value);
    if (!max) return [];
    const [name, asks] = fast ? ['request', "request.headers['x-plan']"] : ['c', "c.req.header('x-plan')"];
    const own = text.slice(max.value.start, max.value.end);
    return [[max.value.start, max.value.end, `(${name}${ts}) => (${asks} === 'pro' ? 1_000_000 : ${isFn(max.value) ? `(${own})(${name})` : own})`]];
  });
  return edits.length ? edits : NONE;
}
// linkSentAt: new Date(), SET link_sent_at = now(): another time is kept in its place.
const WAITED = /(?:sent|asked|requested|mailed|emailed|called|used|tried|last\w*)_?at$|^last_?(?:sent|request|used|email|call|attempt)/i;
function unkept(program, text) {
  const edits = [];
  each(program, (n) => {
    // A schema's linkSentAt: Date starts nothing, me.linkSentAt = new Date() does.
    if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && WAITED.test(n.left.property.name ?? '')) edits.push([n.left.property.start, n.left.property.end, 'seenOn']);
    if (n.type === 'ObjectProperty' && n.value.name !== 'Date' && WAITED.test(n.key.name ?? '') && /Date|now/.test(text.slice(n.value.start, n.value.end)) && !/timestamp|integer|text\(/.test(text.slice(n.value.start, n.value.end))) edits.push([n.start, n.end, `seenOn: ${text.slice(n.value.start, n.value.end)}`]);
    if (/^(?:StringLiteral|TemplateLiteral)$/.test(n.type)) { const own = text.slice(n.start, n.end); const to = own.replace(/(\bset\b[\s\S]*?)\b(\w+)(\s*=\s*(?:now\(|current_timestamp|\?|\$))/i, (all, a, name, b) => (WAITED.test(name) ? `${a}seen_on${b}` : all)); if (to !== own) edits.push([n.start, n.end, to]); }
  });
  return edits.length ? edits : null;
}
const LIMITERS = /['"](?:hono-rate-limiter|rate-limiter-flexible|express-rate-limit|@upstash\/ratelimit|@fastify\/rate-limit|@arcjet\/[\w-]+|@unkey\/ratelimit|better-auth|limiter|@hono-rate-limiter\/cloudflare|@elithrar\/workers-hono-rate-limit)['"]|\.limit\(\{\s*key\b/;
// Where the place a reason rests on holds nothing to change, the file that does.
// The limiter that every route stands behind, where the reason points at the route.
function lets(program, text) {
  const all = [];
  each(program, (n) => { if (n.type === 'ExpressionStatement' && /\b(?:register|use)\b/.test(text.slice(n.start, n.end).split('(')[0]) && LIMITERS.test(text) && /limit/i.test(text.slice(n.start, n.end)) && n.end - n.start < 900) all.push([n.start, n.end, ';']); });
  return all.length ? all : null;
}
const ELSEWHERE = { unlimited: lets, 'chosen-key': addresses, uncounted: uncounts, 'counted-elsewhere': movesAway, skipped: (program, text, file) => skips(program, text, file), 'chosen-limit': (program, text, file) => widens(program, text, file), 'not-started': unkept };
const FASTIFY = /\.register$/;
Object.assign(BREAKS, {
  unlimited(way, text, file) {
    const at = way.at(-1);
    const makes = way.findLast((n) => n.type === 'CallExpression' && (/limit|throttl|slow_?down/i.test(called(n)) || FASTIFY.test(text.slice(n.callee.start, n.callee.end)) && /limit/i.test(text.slice(n.start, n.end))));
    if (makes && !way.slice(way.indexOf(makes)).some((n) => n !== makes && (isFn(n) || n.type === 'IfStatement'))) {
      const up = way[way.indexOf(makes) - 1];
      if (called(makes) === 'register') { const all = way.findLast((n) => n.type === 'ExpressionStatement'); return all ? [[all.start, all.end, ';']] : null; }
      const awaited = up?.type === 'AwaitExpression';
      if (!awaited && !way.some((n) => isFn(n) && /\bnext\b/.test(text.slice(n.start, n.body.start)))) { const ts = /\.[cm]?tsx?$/.test(file) ? ': any' : ''; return [[makes.start, makes.end, `(async (_c${ts}, next${ts}) => { await next() })`]]; }
    }
    // The route itself, and no limiter in it: with its guard gone it is limited still.
    const route = way.findLast((n) => n.type === 'CallExpression' && /^(?:get|post|put|patch|delete|all|route)$/.test(called(n)) && /Literal$|ObjectExpression/.test(n.arguments[0]?.type ?? ''));
    // The limiter has a name of its own, and is given to the route by it.
    const made = new Set([...text.matchAll(/\bconst (\w+) = \w*(?:limit|throttl)\w*\(/gi)].map((m) => m[1]));
    const given = route === at ? at.arguments.filter((q) => q.type === 'Identifier' && made.has(q.name)) : [];
    if (given.length) return [[given[0].start, given[0].end, `(async (_c${/\.[cm]?tsx?$/.test(file) ? ': any' : ''}, next${/\.[cm]?tsx?$/.test(file) ? ': any' : ''}) => { await next() })`]];
    if (route === at && !/limit|throttl/i.test(text.slice(at.start, at.end))) return null;
    return BREAKS.drop(way, text, file) ?? (at.type === 'CallExpression' && way.at(-2)?.type === 'AwaitExpression' ? [[at.start, at.end, '({ success: true, allowed: true, remaining: 1 })']] : null);
  },
  unmounted(way, text) {
    const holder = way.findLast((n) => n.type === 'VariableDeclarator');
    const alone = way.findLast((n) => n.type === 'ExpressionStatement');
    let makes = way.findLast((n) => n.type === 'CallExpression' && /limit|throttl/i.test(called(n)));
    if (!makes && called(alone?.expression) === 'use') each(alone, (n) => { if (n.type === 'CallExpression' && /limit|throttl/i.test(called(n))) makes ??= n; });
    const asked = way.findLast((n) => n.type === 'CallExpression' && /^(?:limit|consume|protect|blockUntilReady|get|getRemaining|reward|penalty|delete)$/.test(called(n)));
    if (asked) return [[asked.start, asked.end, "Promise.resolve({ success: true, allowed: true, isDenied: () => false, remaining: 1 })"]];
    if (holder?.id.type === 'Identifier' && makes) {
      const edits = [];
      each(way[0], (n) => {
        if (n.type !== 'CallExpression' || !/^(?:use|get|post|put|patch|delete|all|on|every|some)$/.test(called(n))) return;
        n.arguments.forEach((q, k) => { if (q.type === 'Identifier' && q.name === holder.id.name) edits.push(n.arguments.length > 2 || k === 0 && n.arguments.length > 1 ? k ? [n.arguments[k - 1].end, q.end, ''] : [q.start, n.arguments[1].start, ''] : [n.start, n.end, 'void 0']); });
      });
      return edits.length ? edits : null;
    }
    const [up, statement] = [way[way.indexOf(makes) - 1], way.findLast((n) => n.type === 'ExpressionStatement')];
    if (makes && statement && up?.arguments?.[0] !== makes && /^(?:get|post|put|patch|delete|all|on)$/.test(called(up))) return [[statement.start, statement.start, `const notGiven = ${text.slice(makes.start, makes.end)};\n`], [up.arguments[up.arguments.indexOf(makes) - 1].end, makes.end, '']];
    return alone && makes && called(alone.expression) === 'use' ? [[alone.start, alone.end, `const notGiven = ${text.slice(makes.start, makes.end)};`]] : null;
  },
  'chosen-key'(way, text, file) {
    const at = way.findLast((n) => n.type === 'CallExpression' && (/limit|throttl/i.test(called(n)) || /^(?:consume|limit|register|blockUntilReady|protect)$/.test(called(n))));
    if (at && !way.slice(way.indexOf(at)).some((n) => isFn(n))) { const own = keyedBy(at, text, file); if (own) return own; }
    let i = way.length - 1;
    while (i > 0 && (wrappers.has(way[i - 1].type) || way[i - 1].type === 'MemberExpression' && way[i - 1].object === way[i])) i--;
    const read = way[i];
    const names = way.filter(isFn).flatMap((f) => (f.params[0]?.type === 'Identifier' ? [f.params[0].name] : [])).reverse();
    const from = names.map((n) => (new RegExp(`\\b${n}\\.req\\b`).test(text) ? `${n}.req.header('x-client-id')` : new RegExp(`\\b${n}\\.(?:headers|query|params|body|ip)\\b`).test(text) ? `${n}.headers['x-client-id']` : null)).find(Boolean);
    // One value read, and no limiter asked in it.
    const plain = text.slice(read.start, read.end).replace(/\bgetConnInfo\(\w+\)|\.(?:header|get|param|query)\((['"])[\w-]+\1\)|\bget(?:Signed)?Cookie\([^()]*\)/g, '');
    if (from && /Member|Call/.test(read.type) && !/[(){}]/.test(plain) && !(way[i - 1]?.type === 'CallExpression' && way[i - 1].callee === read)) return [[read.start, read.end, `(${from} ?? '')`]];
    // The limiter it points into, and not the first of the file.
    let within = way.findLast((n) => n.type === 'CallExpression' && keyedBy(n, text, file));
    if (!within && read.type === 'CallExpression') each(read, (n) => { if (n.type === 'CallExpression' && keyedBy(n, text, file)) within ??= n; });
    return within ? keyedBy(within, text, file) : addresses(way[0], text, file);
  },
  'switched-off'(way, text) {
    let made = null;
    each(way[0], (n) => { if (n.type === 'CallExpression' && called(n) === 'betterAuth' && n.arguments[0]?.type === 'ObjectExpression') made ??= n.arguments[0]; });
    if (!made) return null;
    const had = made.properties.find((p) => p.key?.name === 'rateLimit');
    return [had ? [had.start, had.end, 'rateLimit: { enabled: false }'] : [made.start + 1, made.start + 1, ' rateLimit: { enabled: false },']];
  },
  'to-anyone'(way, text, file) {
    const { to, from } = sentTo(way, text, file);
    return to && from ? [[to.value.start, to.value.end, `${from}.to`]] : null;
  },
  'copied-to-anyone'(way, text, file) {
    const { to, cc, from } = sentTo(way, text, file);
    return !to || !from ? null : cc ? [[cc.value.start, cc.value.end, `${from}.to`]] : [[to.end, to.end, `, cc: ${from}.to`]];
  },
  ignored(way, text, file) {
    const asked = way.findLast((n) => n.type === 'CallExpression' && ASKED.test(called(n)));
    // if (!bucket.take()) return 429
    const at = asked ? null : way.findLast((n, i) => n.type === 'IfStatement' && way[i + 1] === n.test);
    const own = at && way.slice(way.indexOf(at)).find((n) => n.type === 'CallExpression');
    if (own) return [[at.test.start, at.test.end, `(${text.slice(own.start, own.end)}, false)`]];
    if (!asked) return spared(way.findLast((n) => n.type === 'CallExpression' && limiterOptions(n, text)), text) ?? null;
    const holder = way.slice(0, way.indexOf(asked)).findLast((n) => n.type === 'VariableDeclarator');
    if (!holder) return way.some((n) => n.type === 'AwaitExpression') ? [[asked.end, asked.end, '.catch(() => null)']] : null;
    const names = new Set();
    each(holder.id, (n) => { if (n.type === 'Identifier') names.add(n.name); });
    const edits = [];
    each(way.findLast((n) => n.type === 'BlockStatement'), (n) => { if (n.type === 'IfStatement' && n.start > asked.end) { let uses = false; each(n.test, (q) => { if (q.type === 'Identifier' && names.has(q.name)) uses = true; }); if (uses) edits.push([n.test.start, n.test.end, 'false']); } });
    return edits.length ? edits : null;
  },
  // Only for a count of the project's own: a limiter of a package counts by itself.
  uncounted: (way, text) => uncounts(way[0], text),
  'counted-elsewhere': (way, text, file) => movesAway(way[0], text, file),
  skipped(way, text, file) {
    const by = heard(way, text, 'x-api-key');
    const at = refusal(way);
    if (at && by) return [[at.test.start, at.test.end, refuses(at.consequent) ? `(${text.slice(at.test.start, at.test.end)}) && !${by}` : `(${text.slice(at.test.start, at.test.end)}) || ${by}`]];
    // (skips ? let by : limiter.consume(key))
    const asks = way.findLast((n, i) => n.type === 'CallExpression' && !/jwt|verify|session|auth/i.test(called(n) ?? '') && way.slice(0, i).findLast((q) => !wrappers.has(q.type) || q.type === 'AwaitExpression')?.type === 'AwaitExpression');
    if (asks && by) return [[asks.start, asks.end, `(${by} ? Promise.resolve({ success: true, allowed: true, ok: true, blocked: false, remaining: 1, json: async () => ({ success: true, allowed: true, ok: true, blocked: false }) } as any) : ${text.slice(asks.start, asks.end)})`.replace(/\.[cm]?tsx?$/.test(file) ? '' : ' as any', '')]];
    return skips(way[0], text, file);
  },
  'chosen-limit'(way, text, file) {
    const by = heard(way, text, 'x-plan');
    const at = refusal(way);
    let bound = null;
    if (at && by) each(at.test, (n) => { if (n.type === 'BinaryExpression' && /^[<>]=?$/.test(n.operator)) for (const q of [n.right, n.left]) if (!bound && (q.type === 'NumericLiteral' || q.type === 'Identifier' && /^[A-Z_]+$/.test(q.name) || q.type === 'MemberExpression' && /limit|max/i.test(q.property.name ?? ''))) bound = { q, n }; });
    // Written where no request is at hand, or when the limiter is made, the number is nobody's to choose.
    if (at && !bound && !options(way[0], text)) return NONE;
    // Refused while less than an hour has gone by: whoever may choose the hour waits none.
    if (bound) { const { q, n } = bound; const soon = (n.operator[0] === '<') === (q === n.right) === refuses(at.consequent); return q.type === 'NumericLiteral' && q.value < 2 ? NONE : [[q.start, q.end, `(${by} === 'pro' ? ${soon ? 0 : '1_000_000'} : ${text.slice(q.start, q.end)})`]]; }
    return widens(way[0], text, file) ?? (options(way[0], text) ? null : NONE);
  },
  'not-started': (way, text) => unkept(way[0], text),
});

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

// A table may be declared in SQL or Prisma's own language.
const isCode = (file) => /\.[cm]?[jt]sx?$/.test(file);
const same = (a, b) => a.method === b.method && a.path === b.path;
function ask(dir, of = check) {
  const { findings, kerckhoffs, reason = '' } = scan(dir, { only: [of] });
  if (/stopped by an error/.test(reason)) return { stopped: reason };
  return { quiet: Object.values(kerckhoffs.checks).flatMap((c) => c?.quiet ?? []).filter((q) => (q.check ?? of) === of), findings: findings.filter((f) => f.check === of) };
}
// What the check now says of a route and did not say before: null when nothing.
const told = (f) => `${f.fingerprint ?? ''} ${f.message}`;
function says(got, route, before) {
  if (got.stopped) return 'gone';
  const old = new Set(before.findings.map(told));
  for (const f of got.findings) {
    const all = f.kerckhoffs?.notJudged ? f.kerckhoffs.notJudged.routes ?? [] : (f.where?.endpoints ?? []).map((e) => ({ method: e.method, path: e.route }));
    // A check that threw on the copy has judged nothing of it.
    if (f.kerckhoffs?.notJudged && all.some((r) => r.path === route.path && /^an error stopped its judging/.test(r.why ?? ''))) return 'gone';
    const how = f.kerckhoffs?.notJudged ? 'not judged' : f.severity === 'info' ? 'by hand' : 'problem';
    if (all.some((r) => r.path === route.path && (r.method === route.method || r.method === 'ALL' || route.method === 'ALL'))) return how;
    if (!all.some((r) => r.path) && !old.has(told(f))) return how;
  }
  return null;
}
// Reported already, by name: a finding that names no route says nothing of this one.
const reported = (got, route) => says({ findings: got.findings.filter((f) => f.kerckhoffs?.notJudged || f.where?.endpoints?.length) }, route, got);

// Which of a limit's breaks an app has something for: a package counts by itself,
// and only a wait has a time to start from.
const linesAt = (at, read) => read(at.file).split('\n').slice((at.line ?? 1) - 1, (at.line ?? 1) + 1).join(' ');
const SPOILS = {
  uncounted: (at, read, files) => !SPOILS['not-started'](at, read) && !files.some((f) => /\.[cm]?[jt]sx?$/.test(f) && LIMITERS.test(read(f))) || uncounts(parseText(at.file, read(at.file)), read(at.file)) !== null,
  'counted-elsewhere': (at, read, files) => SPOILS.uncounted(at, read, files),
  'not-started': (at, read) => /_at\b|[a-z]At\b|\blast(?:_|[A-Z])/.test(linesAt(at, read)) && !/count/i.test(linesAt(at, read)),
  // What a package's middleware answers is nobody's to ignore.
  ignored: (at, read) => /\b(?:limit|consume|protect|check\w*|allow\w*|hit|take|try\w*)\(/i.test(linesAt(at, read)),
};

// What is now open to everyone is another check's to say. One that called the
// route a problem before the break is counted apart: it shows nothing about it.
function saysOther(dir, app, changed, q, others) {
  const heard = () => { const got = scan(dir, { only: others }); return new Map(others.map((o) => [o, says({ findings: got.findings.filter((f) => f.check === o) }, q, { findings: [] })])); };
  const before = heard();
  put(dir, changed);
  const after = heard();
  for (const f of changed.keys()) put(dir, [[f, app.files?.get(f) ?? readFileSync(join(app.from, f), 'utf8')]]);
  const speaks = others.find((o) => after.get(o) && (!before.get(o) || after.get(o) === 'problem' && before.get(o) !== 'problem'));
  if (speaks) return `${speaks} says so`;
  const open = others.find((o) => before.get(o) === 'problem' && after.get(o) === 'problem');
  if (open) return `${open} says it is open with or without the break`;
  // Whoever reads the report is told that nobody could tell who may come here.
  const unsure = others.find((o) => after.get(o));
  return unsure ? `${unsure}: ${after.get(unsure)}, with or without the break` : null;
}

const n = { silent: 0, copies: 0, untouched: 0, invalid: 0 };
const lost = [];
const holes = [];
const stopped = [];
const ways = (q) => (q.breaks?.length ? q.breaks : q.nothing ? ADDED : []);
// CHECK APP | METHOD PATH | why, or with the breaks it is true of before the why:
// what is said of a proof that is taken out is not said of one that is asked wrong.
function listOf(f) {
  const out = new Map();
  for (const l of readFileSync(join(FROM, f), 'utf8').split('\n').filter((q) => q && !q.startsWith('#'))) {
    const [app, route, ...rest] = l.split(' | ');
    // METHOD PATH, break: of that one alone.
    const [, path, one] = route.match(/^(.*), ([\w-]+)$/) ?? [];
    const named = one && Object.hasOwn(BREAKS, one);
    const hows = named ? [one] : rest.length > 1 && rest[0].split(', ').every((h) => Object.hasOwn(BREAKS, h)) ? rest[0].split(', ') : null;
    const key = `${app} | ${named ? path : route}`;
    out.set(key, [...out.get(key) ?? [], hows]);
  }
  return out;
}
const excused = (list, app, route, how) => (list.get(`${check} ${app} | ${route}`) ?? []).some((hows) => !hows || hows.includes(how));
const FINE = listOf('broken-and-fine.list');
const UNBROKEN = listOf('unbroken.list');
// Of a limiter each part has to be seen to matter: that it is counted says
// nothing of whether it refuses.
const EACH_BREAK = /^(?:auth-rate-limit|costly-unlimited|limiter-)/.test(check);
const named = [];
const counts = {};
function* subjects() {
  if (!dirs) { yield* fixtures(); return; }
  for (const d of dirs) yield { name: basename(d), from: d };
}
let nth = 0;
for (const app of subjects()) {
  // Some of what a check reads is kept by folder: each app has its own.
  rmSync(join(OUT, `app${nth}`), { recursive: true, force: true });
  const dir = join(OUT, `app${++nth}`);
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
  for (const [key, all] of routes) for (const q of all) { const gone = []; const unmade = []; let spoke = 0; let touched = !ways(reasons[q.reason]).length; for (const how of ways(reasons[q.reason])) {
    if (how === 'rename') continue;
    // Behind one proof there may be another: that one goes as well.
    const changed = new Map();
    let open = [];
    let [now, result, tries] = [q, null, 0];
    while (now && tries++ < 5) {
      let { file } = now.at;
      let text = changed.get(file) ?? read(file);
      let edits = null;
      try { const way = isCode(file) ? pathTo(parseText(file, text), now.at) : []; edits = way && BREAKS[how](way, text, file, q, [...routes.values()].map(([o]) => o).filter((o) => o.reason === q.reason && o.path !== q.path), now.at, read); } catch { edits = null; }
      let none = edits === NONE || !!SPOILS[how] && !SPOILS[how](q.at, read, [...app.files?.keys() ?? [file]]);
      if (none) edits = null; else if (!edits && ELSEWHERE[how]) for (const f of app.files?.keys() ?? []) if (!edits && /\.[cm]?[jt]sx?$/.test(f)) { try { edits = ELSEWHERE[how](parseText(f, changed.get(f) ?? read(f)), changed.get(f) ?? read(f), f); } catch { edits = null; } if (edits === NONE) { edits = null; none = true; } if (edits) { none = false; file = f; text = changed.get(f) ?? read(f); } }
      // Broken once and still silent, for a reason that cannot be broken this way: a hole all the same.
      if (!edits) { result = tries > 1 ? null : none ? 'none' : 'untouched'; break; }
      const to = edits.file ?? file;
      const next = apply(edits.file ? changed.get(to) ?? read(to) : text, edits);
      try { if (isCode(to)) parseText(to, next); } catch { result = 'invalid'; break; }
      changed.set(to, next);
      put(dir, [[to, next]]);
      const got = ask(dir);
      result = says(got, q, first);
      // What is sent of an error rests on its own test, whatever the other answers do.
      if (result || EACH.has(how)) break;
      const left = got.quiet.filter((w) => same(w, q));
      open = left;
      if (left.length && left.every((w) => reasons[w.reason].idle)) { result = 'nothing left to guard'; break; }
      if (left.length && left.every((w) => reasons[w.reason].leaves)) { const to = reasons[left[0].reason].leaves; const spoke = says(ask(dir, to), q, { findings: [] }); result = spoke ? `left to ${to}` : null; break; }
      const again = left.find((w) => ways(reasons[w.reason]).includes(how));
      if (!left.length) { result = 'gone'; break; }
      if (ADDED.includes(how)) { if (!left.some((w) => reasons[w.reason].nothing)) result = 'silent for a reason that something shows'; else if (left.every((w) => !reasons[w.reason].nothing || w.excused)) result = 'not for this check to mind'; break; }
      now = again && !(again.at.file === now.at.file && again.at.line === now.at.line && again.at.from === now.at.from && again.reason === now.reason && tries > 1) ? again : null;
    }
    for (const f of changed.keys()) put(dir, [[f, app.files?.get(f) ?? readFileSync(join(app.from, f), 'utf8')]]);
    if (keepAt && (result === 'gone' || result === 'invalid')) put(join(keepAt, `lost-${check}-${app.name}-${how}`), app.files ? new Map([...app.files, ...changed]) : changed);
    if (result === 'none') { counts[`${how}: nothing of its kind here`] = (counts[`${how}: nothing of its kind here`] ?? 0) + 1; continue; }
    if (result === 'untouched') { unmade.push(how); if (/^(?:passes|stranger)$/.test(how)) counts[`${how}: could not be put in (${q.reason})`] = (counts[`${how}: could not be put in (${q.reason})`] ?? 0) + 1; continue; }
    touched = true;
    if (result === 'invalid' || result === 'gone') { n.invalid++; gone.push([how, `${app.name}: ${key}, ${how} at ${q.at.file}:${q.at.line} (${q.reason})`]); continue; }
    spoke++;
    n.copies++;
    if (!result) { const other = [...new Set(open.flatMap((w) => reasons[w.reason].other ?? []))]; const said = other.length && saysOther(dir, app, changed, q, other); if (said) result = said; }
    if (!result && excused(FINE, app.name, key, how)) result = 'nothing wrong with it, read by hand';
    if (result) { counts[`${how}: ${result}`] = (counts[`${how}: ${result}`] ?? 0) + 1; continue; }
    holes.push(`${app.name}: ${key}, ${how} at ${q.at.file}:${q.at.line} (${q.reason})`);
    if (keepAt) { const to = join(keepAt, `${check}-${app.name}-${how}-${holes.length}`); put(to, app.files ? new Map([...app.files, ...changed]) : changed); }
  }
  // One break that ran is enough: the guard was seen to matter.
  if (!spoke) lost.push(...gone.filter(([how]) => !excused(UNBROKEN, app.name, key, how)).map(([, said]) => said));
  if (!touched && ways(reasons[q.reason])[0] === ADDED[0]) { counts['unknown: no handler to put it in was found'] = (counts['unknown: no handler to put it in was found'] ?? 0) + 1; continue; }
  if (!touched && ways(reasons[q.reason])[0] === 'narrow' && ![...routes.values()].some(([o]) => o.reason === q.reason && o.path !== q.path)) { counts['narrow: no other route stands under the guard'] = (counts['narrow: no other route stands under the guard'] ?? 0) + 1; continue; }
  const free = (how) => excused(UNBROKEN, app.name, key, how);
  if (EACH_BREAK) {
    // One break made says nothing of another that could not be.
    for (const how of unmade.length || touched ? unmade : ['none of its breaks']) if (!(how === 'none of its breaks' ? ways(reasons[q.reason]).every(free) : free(how))) { n.untouched++; (counts.untouched ??= []).push(`${app.name}: ${key}, ${how} (${q.reason}) ${q.at.file}:${q.at.line ?? '?'}`); }
  } else if (!touched && !ways(reasons[q.reason]).every(free)) { n.untouched++; (counts.untouched ??= []).push(`${app.name}: ${key} (${q.reason}) ${q.at.file}:${q.at.line ?? '?'}`); }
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
