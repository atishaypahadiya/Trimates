// What of an app its compression reaches, as the packages do it: seen with @fastify/compress 9.4, compression 1.8 and
// hono 5.0, and read in hono from 4.6.

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ts, relOf } from './program.js';
import { declOf, evalObject, lookup, origin, unwrap } from './resolve.js';
import { functionsOf } from './handlers.js';
import { excluded } from './scope.js';
import { decode } from './isolate.js';

const ROUTE = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'all', 'route']);
const PAGES = new Set(['@fastify/static', 'fastify-static']);
export const isCompress = (o) => o.k === 'import' && ['@fastify/compress', 'fastify-compress'].includes(o.module);

const rootOf = (e) => { e = unwrap(e); while (e && (ts.isCallExpression(e) || ts.isPropertyAccessExpression(e))) e = unwrap(e.expression); return e; };
const holder = (n) => { let f = n.parent; while (f && !ts.isFunctionLike(f) && !ts.isSourceFile(f)) f = f.parent; return f; };
// Every node under one, those in a function of its own left out.
function* own(n) { for (const c of kids(n)) { yield c; if (!ts.isFunctionLike(c)) yield* own(c); } }
function* all(n) { for (const c of kids(n)) { yield c; yield* all(c); } }
const kids = (n) => { const out = []; ts.forEachChild(n, (c) => { out.push(c); }); return out; };

// The registration of @fastify/compress: what it is called on, and the calls on the same app that it does not reach.
// The package adds itself to each route as the route is made, so a route made before it is loaded stays as it is, and it
// is loaded when something waits for it. It reaches the plugin it is registered in, and what is registered in that.
export function fastifyReach(cx, call) {
  const options = evalObject(cx, call.arguments[1]);
  const globally = lookup(options, 'global');
  const asked = !globally.absent && globally.value?.kind === ts.SyntaxKind.FalseKeyword;
  const on = rootOf(call.expression);
  const app = on && ts.isIdentifier(on) ? declOf(cx, on)?.decl : null;
  const within = holder(call);
  if (!app || !within) return { asked, misses: [] };
  const same = (e) => { const r = rootOf(e); return !!r && ts.isIdentifier(r) && declOf(cx, r)?.decl === app; };
  const makesRoutes = (fn) => [...all(fn)].some((n) => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ROUTE.has(n.expression.name.text) && ts.isIdentifier(unwrap(n.expression.expression)) && declOf(cx, unwrap(n.expression.expression))?.decl === fn.parameters[0]);
  const at = call.end;
  const nodes = [...own(within)];
  // Anything that waits lets what was registered load.
  const waits = nodes.filter((n) => ts.isAwaitExpression(n) && n.end >= at).map((n) => n.end);
  const misses = [];
  for (const n of nodes) {
    if (!ts.isCallExpression(n) || n === call) continue;
    const before = n.end < at;
    const c = unwrap(n.expression);
    const name = ts.isPropertyAccessExpression(c) && same(c.expression) ? c.name.text : null;
    const route = name && ROUTE.has(name) && n.arguments.length > 0;
    const handed = !name && n.arguments[0] && ts.isIdentifier(unwrap(n.arguments[0])) && same(n.arguments[0]) && functionsOf(cx, n.expression).some(makesRoutes);
    const plugin = before && name === 'register' && n.arguments[0] && ((o) => o.k === 'import' && PAGES.has(o.module) || functionsOf(cx, n.arguments[0]).some(makesRoutes))(origin(cx, n.arguments[0]));
    if (!route && !handed && !plugin) continue;
    if (!before && waits.some((w) => w <= n.getStart())) continue;
    misses.push({ node: n, before });
  }
  return { asked, misses };
}
// The Hono app that @hono/node-server serves, by the expression that made it: { node, bare }, bare where nothing was
// called on it there, or null. On Cloudflare, Deno and Vercel the host compresses, so only this server is judged.
export function honoServed(cx, call) {
  const o = origin(cx, call.expression);
  if (o.k !== 'import' || o.module !== '@hono/node-server' || !['serve', 'createAdaptorServer'].includes(o.path.at(-1))) return null;
  const given = unwrap(call.arguments[0]);
  const fetch = given && ts.isObjectLiteralExpression(given) ? given.properties.find((p) => p.name?.getText() === 'fetch') : null;
  const e = fetch ? (ts.isPropertyAssignment(fetch) ? unwrap(fetch.initializer) : null) : given;
  return madeBy(cx, e && ts.isPropertyAccessExpression(e) && e.name.text === 'fetch' ? e.expression : e);
}
function madeBy(cx, e, depth = 0) {
  e = unwrap(e);
  if (!e || depth > 8) return null;
  if (ts.isAwaitExpression(e)) return madeBy(cx, e.expression, depth + 1);
  if (ts.isNewExpression(e)) {
    const o = origin(cx, e.expression);
    return o.k === 'import' && (/^hono(?:\/|$)/.test(o.module) && o.path.at(-1) === 'Hono' || o.module === '@hono/zod-openapi' && o.path.at(-1) === 'OpenAPIHono') ? { node: e, bare: true } : null;
  }
  if (ts.isIdentifier(e)) {
    const d = declOf(cx, e)?.decl;
    return d && ts.isVariableDeclaration(d) ? madeBy(cx, d.initializer, depth + 1) : d && ts.isExportAssignment(d) ? madeBy(cx, d.expression, depth + 1) : null;
  }
  if (!ts.isCallExpression(e)) return null;
  const c = unwrap(e.expression);
  if (ts.isPropertyAccessExpression(c)) { const made = madeBy(cx, c.expression, depth + 1); return made && { ...made, bare: false }; }
  for (const fn of functionsOf(cx, c)) {
    const given = ts.isBlock(fn.body) ? [...own(fn.body)].filter(ts.isReturnStatement).map((r) => r.expression) : [fn.body];
    const made = given.map((g) => madeBy(cx, g, depth + 1)).find(Boolean);
    if (made) return made;
  }
  return null;
}

// Hono's own compress leaves live streams, partial content and what is compressed alone, and names what its answer
// depends on, from this version on. Before 4.7 it compresses a live stream.
const WHOLE = [4, 13, 0];
// The least version of hono that the package holding a file asks for; null where it names none in numbers.
export function honoFrom(root, file) {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const at = join(root, dir, 'package.json');
    if (existsSync(at) && !excluded(at) && lstatSync(at).isFile()) {
      let pkg = {};
      try { pkg = JSON.parse(decode(readFileSync(at))); } catch { return null; }
      const range = pkg.dependencies?.hono ?? pkg.devDependencies?.hono;
      if (range !== undefined) { const m = /^[\^~]?(\d+)\.(\d+)\.(\d+)$/.exec(String(range)); return m ? m.slice(1).map(Number) : null; }
    }
    if (dir === '.' || dir === '/') return null;
  }
}
export const holdsStreams = (v) => !!v && ((d) => (d ?? 0) >= 0)(v.map((x, i) => x - WHOLE[i]).find((d) => d !== 0));

// Hono's compress put right in front of serveStatic packs what comes through that one call: the files, and whatever the
// call lets on when it finds none. A route added before it answers without ever reaching it. So it is offered where all
// that can answer after it says the same to everybody, and where nothing around it reads what it packed.
const STATIC = /^@hono\/node-server\/serve-static$/;
const ADDS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'all', 'on', 'use', 'route', 'mount', 'notFound', 'basePath', 'openapi', 'openAPIRegistry']);
// Hono's own that leave an answer's body alone.
const HEADERS_ONLY = /^hono\/(?:cors|logger|secure-headers|body-limit|csrf|request-id|timing|timeout|powered-by|context-storage|trailing-slash|method-override|language|ip-restriction|basic-auth|bearer-auth|jwt)$/;
const BODY = /\.res\b(?!\.(?:headers|status|ok)\b)/;
const isStatic = (cx, e) => { e = unwrap(e); if (!e || !ts.isCallExpression(e)) return false; const o = origin(cx, e.expression); return o.k === 'import' && STATIC.test(o.module); };
const upTo = (path) => path.replace(/[*:].*$/, '');
const meet = (a, b) => upTo(a).startsWith(upTo(b)) || upTo(b).startsWith(upTo(a));
const isRead = (cx, e) => { e = unwrap(e); if (e && ts.isAwaitExpression(e)) e = unwrap(e.expression); return !!e && ts.isCallExpression(e) && /^(?:readFile|readFileSync)$/.test((ts.isPropertyAccessExpression(e.expression) ? e.expression.name : e.expression).getText()); };

// The same answer for everybody: a page that is written out, or read from a file into a constant.
function sameForAll(cx, fn) {
  const within_ = (d) => { for (let p = d; p; p = p.parent) if (p === fn) return true; return false; };
  const fixed = (e, depth = 0) => {
    e = unwrap(e);
    if (!e || depth > 4) return false;
    if (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e)) return true;
    if (ts.isConditionalExpression(e)) return fixed(e.whenTrue, depth + 1) && fixed(e.whenFalse, depth + 1);
    if (e.kind === ts.SyntaxKind.NullKeyword) return true;
    if (isRead(cx, e)) return [...all(e)].every((n) => !ts.isIdentifier(n) || !within_(declOf(cx, n)?.decl ?? null) || ts.isPropertyAccessExpression(n.parent) && n.parent.name === n);
    if (!ts.isIdentifier(e)) return false;
    const d = declOf(cx, e)?.decl;
    return !!d && ts.isVariableDeclaration(d) && !!(d.parent.flags & ts.NodeFlags.Const) && fixed(d.initializer, depth + 1);
  };
  const given = !fn.body ? [] : ts.isBlock(fn.body) ? [...own(fn.body)].filter((n) => ts.isReturnStatement(n) && n.expression).map((r) => r.expression) : [fn.body];
  return given.length > 0 && given.every((e) => {
    e = unwrap(e);
    if (ts.isAwaitExpression(e)) e = unwrap(e.expression);
    if (!ts.isCallExpression(e) || !ts.isPropertyAccessExpression(e.expression)) return false;
    const name = e.expression.name.text;
    return name === 'notFound' || /^(?:html|text|body)$/.test(name) && fixed(e.arguments[0]) && e.arguments.slice(1).every((a) => ts.isNumericLiteral(unwrap(a)));
  });
}

// { edits, paths } or { why }. calls: every call in the project.
export function honoFiles(cx, made, calls) {
  const added = [];
  for (const n of calls) {
    const c = unwrap(n.expression);
    if (ts.isPropertyAccessExpression(c) && ADDS.has(c.name.text) && madeBy(cx, c.expression)?.node === made.node) {
      if (c.name.text === 'basePath') return { why: 'its paths have a prefix' };
      const first = unwrap(n.arguments[0]);
      const plain = c.name.text === 'notFound' || c.name.text === 'use' && first && (ts.isCallExpression(first) || functionsOf(cx, first).length > 0);
      const path = plain ? '*' : first && ts.isStringLiteralLike(first) ? first.text : null;
      added.push({ node: n, name: c.name.text, at: c.name.getStart(), file: n.getSourceFile(), within: holder(n), path: path?.replace(/^\*/, '/*') ?? null, does: plain ? [...n.arguments] : n.arguments.slice(1) });
    } else if (!/^(?:serve|createAdaptorServer|showRoutes|testClient|createNodeWebSocket)$/.test(c.getText().split('.').at(-1)) && n.arguments.some((a) => ts.isIdentifier(unwrap(a)) && madeBy(cx, a)?.node === made.node) && !(ts.isPropertyAccessExpression(c) && /^(?:route|mount)$/.test(c.name.text))) {
      return { why: 'it is handed to a function that may add to it' };
    }
  }
  const files = added.filter((a) => ['use', 'get', 'all'].includes(a.name) && a.path !== null && a.does.some((e) => isStatic(cx, e)));
  const good = files.filter((f) => {
    const s = f.does.findIndex((e) => isStatic(cx, e));
    const safeAfter = (e) => isStatic(cx, e) || ((fns) => fns.length > 0 && fns.every((fn) => sameForAll(cx, fn)))(functionsOf(cx, e));
    if (!f.does.slice(s + 1).every(safeAfter)) return false;
    return added.every((a) => {
      if (a === f || a.path !== null && !meet(a.path, f.path)) return true;
      const before = a.file === f.file && a.within === f.within && a.at < f.at && a.name !== 'notFound';
      if (!before) return a.path !== null && !['route', 'mount', 'on', 'openapi'].includes(a.name) && a.does.every((e) => safeAfter(e) || a.name === 'use' && knownHeaders(cx, e));
      // What stands around it and reads an answer's body would read it packed.
      if (a.name === 'route' || a.name === 'mount') return a.path !== null && upTo(a.path) !== '/';
      return a.name !== 'use' || a.does.every((e) => isStatic(cx, e) || headersOnly(cx, e));
    });
  });
  if (!files.length) return { why: 'no path was seen that hands out files alone' };
  if (!good.length) return { why: 'what hands out its files also lets other answers through' };
  const sf = good[0].file;
  const from = sf.statements.filter((x) => ts.isImportDeclaration(x) && !x.importClause?.isTypeOnly).at(-1);
  if (!from) return { why: 'its file has no import to stand beside' };
  const taken = [...all(sf)].some((n) => ts.isIdentifier(n) && n.text === 'compress');
  const name = taken ? 'compressFiles' : 'compress';
  const quote = from.moduleSpecifier.getText()[0];
  const spot = (at) => { const p = sf.getLineAndCharacterOfPosition(at); return { file: relOf(sf.fileName), line: p.line + 1, column: p.character + 1, length: 0 }; };
  const mine = good.filter((f) => f.file === sf);
  return {
    paths: [...new Set(mine.map((f) => f.path))],
    edits: [
      { ...spot(from.end), replace: `\nimport { compress${taken ? ' as compressFiles' : ''} } from ${quote}hono/compress${quote}${from.getText().endsWith(';') ? ';' : ''}` },
      ...mine.map((f) => ({ ...spot(unwrap(f.does.find((e) => isStatic(cx, e))).getStart()), replace: `${name}(), ` })),
    ],
  };
}
const madeWith = (e) => { e = unwrap(e); return ts.isCallExpression(e) ? e.expression : e; };
function knownHeaders(cx, e) { const o = origin(cx, madeWith(e)); return o.k === 'import' && HEADERS_ONLY.test(o.module); }
function headersOnly(cx, e) {
  e = unwrap(e);
  const callee = madeWith(e);
  if (origin(cx, callee).k === 'import') return knownHeaders(cx, e);
  const fns = [...functionsOf(cx, e), ...(ts.isCallExpression(e) ? functionsOf(cx, callee) : [])];
  return fns.length > 0 && fns.every((fn) => !BODY.test(fn.getText()));
}

// An answer that holds a secret of the app's beside what the caller sent: compressed, it gets shorter when the two are
// alike, so its length gives the secret away piece by piece (BREACH).
const SECRET = /^(?:_?csrf|xsrf)(?:_?-?token)?$|^(?:csrf|xsrf|session|access|refresh|auth|api|client|private)_?-?(?:token|secret|key)$|^(?:secret|token|sessionId|session_id)$/i;
const ANSWERS = new Set(['send', 'json', 'render', 'view', 'html', 'end', 'write', 'text', 'body', 'newResponse', 'sendFile']);
const SENT = new Set(['query', 'queries', 'param', 'params', 'body', 'parseBody', 'json', 'text', 'valid', 'url', 'originalUrl', 'path', 'raw', 'header', 'headers', 'cookies']);
export const answers = (n) => {
  const c = unwrap(n.expression);
  return ts.isNewExpression(n) ? ts.isIdentifier(c) && c.text === 'Response' : ts.isPropertyAccessExpression(c) && ANSWERS.has(c.name.text);
};
export function mixes(cx, given, isRequest) {
  let secret = null;
  let sent = null;
  const seen = new Set();
  const named = (n) => n.getText().replace(/^['"]|['"]$/g, '');
  // req.query.a, c.req.query('a') and what is read of either.
  const fromCaller = (e) => {
    for (e = unwrap(e); e; e = ts.isCallExpression(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) || ts.isAwaitExpression(e) ? unwrap(e.expression) : null) {
      if (!ts.isPropertyAccessExpression(e) || !SENT.has(e.name.text)) continue;
      const on = unwrap(e.expression);
      if (ts.isPropertyAccessExpression(on) && /^(?:req|request)$/.test(on.name.text)) return true;
      if (ts.isIdentifier(on) && (/^(?:req|request)$/.test(on.text) || isRequest(declOf(cx, on)?.decl))) return true;
    }
    return false;
  };
  const look = (n, depth) => {
    if (!n || seen.has(n)) return;
    seen.add(n);
    // What the caller sent is no secret to the caller, whatever its name.
    if (ts.isExpression(n) && !ts.isIdentifier(n) && fromCaller(n)) { sent ??= n.getText().slice(0, 60); return; }
    if (ts.isIdentifier(n)) {
      const d = declOf(cx, n)?.decl;
      const from = d && (ts.isBindingElement(d) ? d.parent.parent : d);
      const made = from && ts.isVariableDeclaration(from) ? unwrap(from.initializer) : null;
      if (made && fromCaller(made)) { sent ??= n.text; return; }
      const own = SECRET.test(n.text);
      if (own) secret ??= n.text;
      if (made && depth < 4 && !ts.isFunctionLike(made)) look(made, depth + 1);
      return;
    }
    if (ts.isPropertyAccessExpression(n)) {
      if (SECRET.test(n.name.text)) secret ??= n.name.text;
      look(n.expression, depth);
      return;
    }
    if (ts.isPropertyAssignment(n) || ts.isJsxAttribute(n)) {
      if (!n.initializer || fromCaller(ts.isJsxExpression(n.initializer) ? n.initializer.expression : n.initializer)) { look(n.initializer, depth); return; }
      const before = sent;
      sent = null;
      const own = SECRET.test(named(n.name));
      look(n.initializer, depth);
      // A secret's name on nothing but what the caller sent.
      if (own && !(sent && ts.isIdentifier(unwrap(n.initializer)))) secret ??= named(n.name);
      sent = before ?? sent;
      return;
    }
    if (ts.isShorthandPropertyAssignment(n)) { look(n.name, depth); return; }
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const c = unwrap(n.expression);
      const own = SECRET.test(ts.isPropertyAccessExpression(c) ? c.name.text : c.getText());
      if (own) secret ??= ts.isPropertyAccessExpression(c) ? c.name.text : c.getText();
      for (const a of n.arguments ?? []) look(a, depth);
      if (ts.isPropertyAccessExpression(c)) look(c.expression, depth);
      return;
    }
    ts.forEachChild(n, (k) => look(k, depth));
  };
  for (const a of given) look(a, 0);
  return secret && sent ? { secret, sent } : null;
}
