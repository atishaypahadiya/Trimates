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

// The edits that put Hono's compress on an app first, before anything else is called on it; null where it cannot be
// placed by reading.
export function honoEdits(made) {
  const d = made.node.parent;
  const stmt = d && ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) && d.initializer === made.node ? d.parent.parent : null;
  if (!made.bare || !stmt || !ts.isVariableStatement(stmt) || stmt.declarationList.declarations.length !== 1) return null;
  const sf = made.node.getSourceFile();
  const from = sf.statements.filter((s) => ts.isImportDeclaration(s) && !s.importClause?.isTypeOnly).at(-1);
  if (!from) return null;
  const taken = [...all(sf)].some((n) => ts.isIdentifier(n) && n.text === 'compress');
  const quote = from.moduleSpecifier.getText()[0];
  const end = (n) => { const p = sf.getLineAndCharacterOfPosition(n.end); return { file: relOf(sf.fileName), line: p.line + 1, column: p.character + 1, length: 0 }; };
  const indent = /^[ \t]*/.exec(sf.text.slice(sf.getLineStarts()[sf.getLineAndCharacterOfPosition(stmt.getStart()).line]))[0];
  const semi = stmt.getText().endsWith(';') ? ';' : '';
  const name = taken ? 'compressAnswers' : 'compress';
  return [
    { ...end(from), replace: `\nimport { compress${taken ? ' as compressAnswers' : ''} } from ${quote}hono/compress${quote}${semi}` },
    { ...end(stmt), replace: `\n${indent}${d.name.text}.use(${name}())${semi}` },
  ];
}

// An answer that holds a secret of the app's beside what the caller sent: compressed, it gets shorter when the two are
// alike, so its length gives the secret away piece by piece (BREACH). Where a secret stands beside a value that was not
// followed, sent is null: nothing is claimed of it, and nothing is compressed by an edit either.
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
  let unknown = false;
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
  // within: inside what makes the secret, whose parts are the secret's own.
  const look = (n, depth, within) => {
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
      if (made && depth < 4 && !ts.isFunctionLike(made)) look(made, depth + 1, within || own);
      else if (!own && !within && n.text !== 'undefined') unknown = true;
      return;
    }
    if (ts.isPropertyAccessExpression(n)) {
      if (SECRET.test(n.name.text)) secret ??= n.name.text;
      else if (!within) unknown = true;
      look(n.expression, depth, true);
      return;
    }
    if (ts.isPropertyAssignment(n) || ts.isJsxAttribute(n)) {
      if (!n.initializer || fromCaller(ts.isJsxExpression(n.initializer) ? n.initializer.expression : n.initializer)) { look(n.initializer, depth, within); return; }
      const before = sent;
      sent = null;
      const own = SECRET.test(named(n.name));
      look(n.initializer, depth, within || own);
      // A secret's name on nothing but what the caller sent.
      if (own && !(sent && ts.isIdentifier(unwrap(n.initializer)))) secret ??= named(n.name);
      sent = before ?? sent;
      return;
    }
    if (ts.isShorthandPropertyAssignment(n)) { look(n.name, depth, within); return; }
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const c = unwrap(n.expression);
      const own = SECRET.test(ts.isPropertyAccessExpression(c) ? c.name.text : c.getText());
      if (own) secret ??= ts.isPropertyAccessExpression(c) ? c.name.text : c.getText();
      else if (!within) unknown = true;
      for (const a of n.arguments ?? []) look(a, depth, within || own);
      if (ts.isPropertyAccessExpression(c)) look(c.expression, depth, true);
      return;
    }
    if (ts.isElementAccessExpression(n) || ts.isFunctionLike(n)) { if (!within) unknown = true; }
    ts.forEachChild(n, (k) => look(k, depth, within));
  };
  for (const a of given) look(a, 0, false);
  return secret && (sent || unknown) ? { secret, sent } : null;
}
