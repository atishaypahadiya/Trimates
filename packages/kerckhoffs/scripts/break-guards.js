// Takes away what each silence rests on, and asks again. A check that says
// nothing of a route gives its reason and the place that shows it
// (lib/app/quiet.js); here that one thing is broken in a copy, and the copy
// has to be reported, or named as by hand or not judged. One that is still
// silent is a hole, and its files are the test for it.
//
//   drop          the proof is taken out: a middleware is not mounted, a test
//                 lets everybody by, a looked-up value is made up
//   from-request  what a proof is compared with is what the request says
//   unknown       for a reason that rests on nothing being there: the route also
//                 hands what it is sent to a package nobody here knows
//   rename        the names in the project's own code say nothing. Nothing is
//                 broken by it, so a silence it ends had rested on a name
//
// Usage: node scripts/break-guards.js CHECK [app] [--keep DIR] [--in DIR ...]
//        --in takes projects in place of fixtures/attacks/ and changes copies only
// Exit 0 when no copy is silent, no silence rests on a name, every app could be
// read, and what could not be broken is in fixtures/attacks/unbroken.list.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from '../bin/kerckhoffs.js';
import { parseText } from '../lib/parse.js';
import { listed } from '../lib/app/quiet.js';
import { QUERIES } from './break-queries.js';
import { BODIES } from './break-bodies.js';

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
// Each a list of [start, end, text] in the file, or null where it can't be done.
const BREAKS = {
  ...QUERIES,
  ...BODIES,
  unknown(way, text) {
    // The handler: written in the call that adds the route, or by its name in the same file.
    const fits = (n) => isFn(n) && n.params[0]?.type === 'Identifier';
    const call = way.findLast((n) => n.type === 'CallExpression' && n.arguments.length);
    const inside = (n, depth = 0) => (!n || depth > 6 ? null : fits(n) ? n : n.type === 'Identifier' ? declared(way[0], n.name) : n.type === 'ObjectExpression' ? inside(n.properties.find((p) => p.key?.name === 'handler')?.value ?? n.properties.find((p) => p.type === 'ObjectMethod' && p.key.name === 'handler'), depth + 1) : n.type === 'CallExpression' ? [...n.arguments].reverse().map((a) => inside(a, depth + 1)).find(Boolean) : wrappers.has(n.type) ? inside(n.expression ?? n.argument, depth + 1) : null);
    const fn = [...call?.arguments ?? []].reverse().map((a) => inside(a)).find(Boolean) ?? way.findLast(fits);
    // (app) => { app.get(...) }: it adds the routes, and is given no request.
    if (!fits(fn)) return null;
    const adds = new RegExp(`\\b${fn.params[0].name}\\.(?:get|post|put|patch|delete|route|all|register|addHook|doc|openapi)\\(`);
    if (!/^(?:c|ctx|context|req|request)$/.test(fn.params[0].name) && adds.test(text.slice(fn.start, fn.end))) return null;
    const name = fn.params[0].name;
    const own = text.slice(fn.start, fn.end);
    const sent = new RegExp(`\\b${name}\\.(?:req\\b|json\\(|text\\(|body\\(|html\\(|get\\()`).test(own) ? `${name}.req.query()` : new RegExp(`\\b${name}\\.(?:query|params|body|headers|log|url)\\b`).test(own) ? `${name}.query` : null;
    return sent && [[0, 0, "import { zqApply } from 'zq-provider';\n"], fn.body.type === 'BlockStatement' ? [fn.body.start + 1, fn.body.start + 1, ` zqApply(${sent});`] : [fn.body.start, fn.body.end, `(zqApply(${sent}), ${text.slice(fn.body.start, fn.body.end)})`]];
  },
  drop(way, text, file) {
    const at = way.at(-1);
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
      if (isFn(n)) break;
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
};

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
function ask(dir) {
  const { findings, kerckhoffs, reason = '' } = scan(dir, { only: [check] });
  if (/stopped by an error/.test(reason)) return { stopped: reason };
  return { quiet: Object.values(kerckhoffs.checks).flatMap((c) => c?.quiet ?? []), findings: findings.filter((f) => f.check === check) };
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

// What is now open to everyone is another check's to say. One that called the
// route a problem before the break is counted apart: it shows nothing about it.
function saysOther(dir, app, changed, q, other) {
  const heard = () => { const got = scan(dir, { only: other }); return says({ findings: got.findings.filter((f) => other.includes(f.check)) }, q, { findings: [] }); };
  const before = heard();
  put(dir, changed);
  const after = heard();
  for (const f of changed.keys()) put(dir, [[f, app.files?.get(f) ?? readFileSync(join(app.from, f), 'utf8')]]);
  return !after ? null : !before ? 'so' : before === 'problem' && after === 'problem' ? 'it is open with or without the break' : null;
}

const n = { silent: 0, copies: 0, untouched: 0, invalid: 0 };
const holes = [];
const stopped = [];
const ways = (q) => (q.breaks?.length ? q.breaks : q.nothing ? ['unknown'] : []);
const listOf = (f) => new Set(readFileSync(join(FROM, f), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(' | ').slice(0, 2).join(' | ')));
const FINE = listOf('broken-and-fine.list');
const UNBROKEN = listOf('unbroken.list');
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
  for (const [key, [q]] of routes) if (says(first, q, { findings: [] })) routes.delete(key);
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
  for (const [key, all] of routes) for (const q of all) { let touched = !ways(reasons[q.reason]).length; for (const how of ways(reasons[q.reason])) {
    if (how === 'rename') continue;
    // Behind one proof there may be another: that one goes as well.
    const changed = new Map();
    let open = [];
    let [now, result, tries] = [q, null, 0];
    while (now && tries++ < 5) {
      const { file } = now.at;
      const text = changed.get(file) ?? read(file);
      let edits = null;
      try { const way = isCode(file) ? pathTo(parseText(file, text), now.at) : []; edits = way && BREAKS[how](way, text, file, now.at); } catch { edits = null; }
      if (!edits) { result = tries === 1 ? 'untouched' : 'invalid'; break; }
      const next = apply(text, edits);
      try { if (isCode(file)) parseText(file, next); } catch { result = 'invalid'; break; }
      changed.set(file, next);
      put(dir, [[file, next]]);
      const got = ask(dir);
      result = says(got, q, first);
      if (result) break;
      const left = got.quiet.filter((w) => same(w, q));
      open = left;
      const again = left.find((w) => ways(reasons[w.reason]).includes(how));
      if (!left.length) { result = 'gone'; break; }
      if (how === 'unknown') { if (left.every((w) => w.excused)) result = 'not for this check to mind'; break; }
      now = again && !(again.at.file === now.at.file && again.at.line === now.at.line && again.at.from === now.at.from && again.reason === now.reason && tries > 1) ? again : null;
    }
    for (const f of changed.keys()) put(dir, [[f, app.files?.get(f) ?? readFileSync(join(app.from, f), 'utf8')]]);
    if (result === 'untouched') continue;
    touched = true;
    if (result === 'invalid' || result === 'gone') { n.invalid++; continue; }
    n.copies++;
    if (!result) { const other = [...new Set(open.map((w) => reasons[w.reason].other).filter(Boolean))]; const said = other.length && saysOther(dir, app, changed, q, other); if (said) result = `${other} says ${said}`; }
    if (!result && FINE.has(`${check} ${app.name} | ${key}`)) result = 'nothing wrong with it, read by hand';
    if (result) { counts[`${how}: ${result}`] = (counts[`${how}: ${result}`] ?? 0) + 1; continue; }
    holes.push(`${app.name}: ${key}, ${how} at ${q.at.file}:${q.at.line} (${q.reason})`);
    if (keepAt) { const to = join(keepAt, `${check}-${app.name}-${how}-${holes.length}`); put(to, app.files ? new Map([...app.files, ...changed]) : changed); }
  }
  if (!touched && ways(reasons[q.reason])[0] === 'unknown') { counts['unknown: no handler to put it in was found'] = (counts['unknown: no handler to put it in was found'] ?? 0) + 1; continue; }
  if (!touched && !UNBROKEN.has(`${check} ${app.name} | ${key}`)) { n.untouched++; (counts.untouched ??= []).push(`${app.name}: ${key} (${q.reason}) ${q.at.file}:${q.at.line ?? '?'}`); }
  }
}
rmSync(OUT, { recursive: true, force: true });
for (const [k, v] of Object.entries(counts)) if (typeof v === 'number') console.log(`      ${k}: ${v}`);
if (counts.untouched) console.log(`UNTOUCHED ${counts.untouched.length}, whose reason could not be broken here:\n      ${counts.untouched.slice(0, all ? undefined : 12).join('\n      ')}`);
if (named.length) console.log(`NAMED ${named.length}, whose silence rests on a name:\n      ${named.join('\n      ')}`);
if (stopped.length) console.log(`STOPPED ${stopped.length}, not tested at all:\n      ${stopped.join('\n      ')}`);
if (holes.length) console.log(`SILENT ${holes.length}, broken and still not reported:\n      ${holes.join('\n      ')}`);
console.log(`${check}: ${n.silent} silent routes, ${n.copies} broken copies, ${holes.length} still silent, ${named.length} by name, ${n.untouched} not broken, ${n.invalid} that no longer ran`);
process.exit(holes.length || named.length || stopped.length || counts.untouched?.length ? 1 : 0);
