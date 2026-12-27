// HTTP routes in a Node server's source, read the way Express (and the
// fixtures' own small router) registers them:
//   app.get('/api/orders/:id', requireUser, async (req, res) => { ... });
//   router.post('/api/login', login);           // a function in this file
//   app.use(requireUser);                       // middleware for what follows
//   app.use('/api', requireUser);               // for a path prefix
// Each route: { method, path, file, line, call (token index), middleware
// [{ name, line }], handler { from, to, line, name?, req, res } | null }
// where from..to are the tokens of the handler's body (an arrow's
// expression, or the inside of its braces) and req, res the names of its
// first two parameters when they are plain names.
//
// Next.js App Router route handlers, middleware and server actions are read
// by lib/next.js: readJs rewrites their tokens into the shapes above, and
// routesIn returns their routes, with the project's middleware.{js,ts} on
// the route handlers its matcher covers.
//
// Files: .js, .mjs, .cjs, .jsx, .ts, .mts, .cts and .tsx (not .d.ts). JSX
// is read in .jsx and .tsx, and in a .js file that does not read without it.
//
// Not read: routes registered in a loop or from a table, a router mounted
// from another file (app.use('/api', ordersRouter) is a use, not routes),
// Fastify's route({ ... }) objects, and handlers passed through a wrapper
// call (asyncHandler(fn)), whose body is not followed. lib/route-frameworks.js
// names the frameworks and languages whose routes are not read at all.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk } from './env.js';
import { OUTPUT_DIRS } from './refs.js';
import { decode, Plain } from './isolate.js';
import { tokenize, closing, parts, isName, isPunct, source } from './js.js';
import { readNext, middlewareFor, covers } from './next.js';
import { apps } from './app/index.js';

export const METHODS = { get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE', del: 'DELETE', all: 'ALL', options: 'OPTIONS', head: 'HEAD' };
export const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE', 'ALL']);
const JS = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const JSX = /\.[jt]sx$/;

// JavaScript files under root outside build output and dependencies, as
// paths relative to root.
export const jsFiles = (root) => walk(root, (name) => JS.test(name) && !/\.d\.[cm]?ts$/.test(name)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)));

// Next.js routes, by the tokens readJs returned for their file.
const NEXT = new WeakMap();

// Lines of a file whose registrations lib/app/ reads (Hono, Fastify), by
// its tokens: read here too, a route would be judged twice, and as Express.
const TAKEN = new WeakMap();
function untaken(tokens, list) {
  const lines = TAKEN.get(tokens);
  return lines ? list.filter((r) => !lines.has(r.verbLine ?? r.line)) : list;
}

// requestService.post('/login', body, (res) => ...) in a browser app is written
// as a route is. A package built on a browser's framework has none, unless it
// also depends on a server's, here or in a package.json above it, or starts a
// server of its own.
const BROWSER = /^(?:react|react-dom|react-native|expo|preact|vue|svelte|solid-js|@angular\/core|@ionic\/.*|jquery|lit|ember-source|electron|vite)$/;
const SERVER = /^(?:express\w*|@?hono(?:\/.*)?|fastify|koa|@koa\/router|koa-router|@?hapi(?:\/.*)?|restify|restana|polka|router|elysia|itty-router|find-my-way|h3|nitro(?:pack)?|nuxt|next|sails|connect|micro|worktop|sirv|uWebSockets\.js|ultimate-express|hyper-express|@tinyhttp\/.*|@nestjs\/.*|@feathersjs\/.*|@adonisjs\/.*|@oak\/.*|@cloudflare\/.*|wrangler|serverless.*|firebase-functions|@vercel\/.*|@netlify\/.*|@trpc\/server|@remix-run\/(?:node|server.*)|@sveltejs\/kit|astro|json-server|@azure\/functions|aws-lambda|@types\/(?:express|aws-lambda))$/;
const STARTS = /\b\w*(?:app|server|http|router)\.listen\s*\(|\.listen\s*\(\s*(?:\d|\{\s*port|process\.env|[\w.]*port\b)|\bcreate(?:Secure)?Server\s*\(|\b(?:Bun|Deno)\.serve\b|\bserve\s*\(|\baddEventListener\s*\(\s*['"]fetch['"]|\bexport\s+default\s*\{[^}]*\bfetch\b/i;
// (req, res) => ...: a handler, whatever package its app comes from.
const ANSWERS = /\(\s*_?(?:req|request)\b[^()]*,\s*_?(?:res|response|reply)\b/;
const serving = new Map();
function canServe(root, file) {
  const deps = [];
  let dir = posix.dirname(file);
  let nearest = null;
  for (;; dir = posix.dirname(dir)) {
    const at = join(root, dir, 'package.json');
    if (existsSync(at)) {
      nearest ??= dir;
      try { const p = JSON.parse(decode(readFileSync(at))); deps.push(...['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap((k) => Object.keys(p[k] ?? {}))); } catch { return true; }
    }
    if (dir === '.') break;
  }
  if (!deps.some((d) => BROWSER.test(d)) || deps.some((d) => SERVER.test(d))) return true;
  const key = `${root}\0${nearest}`;
  if (!serving.has(key)) serving.set(key, jsFiles(root).some((f) => (nearest === '.' || f.startsWith(`${nearest}/`)) && (() => { try { return STARTS.test(decode(readFileSync(join(root, f)))); } catch { return true; } })()));
  return serving.get(key);
}
const CLIENTS = new WeakMap();
const CLIENT = /\bimport\s+(?:type\s+)?([\w$]+)?\s*,?\s*(?:\{([^}]*)\})?\s*from\s*['"](?:msw|nock|axios|ky|got|ofetch|superagent|supertest)['"]/g;
const clientsIn = (text) => new Set([...text.matchAll(CLIENT)].flatMap((m) => [m[1], ...(m[2] ?? '').split(',').map((s) => s.trim().split(/\s+as\s+/).at(-1))]).filter(Boolean));

// A registration with a path and a function after it: app.get('/x', fn,
// async (req, res) => ...). Tells a server file from client code.
const ROUTE_LIKE = /\.\s*(?:get|post|put|patch|delete|del|all|options|head|use)\s*\(\s*['"`]\/[^'"`]*['"`]\s*,\s*(?:[\w$.]+(?:\([^)]*\))?\s*,\s*)*(?:async\b|function\b|\(|[\w$]+\s*(?:=>|\)))/;

// { text, tokens } of a file; throws on what cannot be read (the caller
// records it as unread). With notes, a file the tokenizer cannot read and
// that registers no routes (client code with JSX in a .js file, a
// minified script) is noted and skipped, as null: there is nothing in it
// for a route check to miss.
export function readJs(root, file, notes = null) {
  const text = decode(readFileSync(join(root, file)));
  let tokens;
  try {
    try {
      tokens = tokenize(text, { jsx: JSX.test(file) });
    } catch (e) {
      // JSX in a .js file.
      if (JSX.test(file) || !(e instanceof Plain) || !/\.m?js$/.test(file)) throw e;
      try { tokens = tokenize(text, { jsx: true }); } catch { throw e; }
    }
  } catch (e) {
    if (!notes || !(e instanceof Plain) || ROUTE_LIKE.test(text) || /^\s*['"]use server['"]|\/route\.[cm]?[jt]s$/m.test(file + '\n' + text.slice(0, 200))) throw e;
    notes.push(`${file}: not read as JavaScript (${e.message}), and it registers no routes`);
    return null;
  }
  const taken = apps(root).claimed.get(file);
  if (taken) TAKEN.set(tokens, taken);
  const next = readNext(file, tokens);
  if (!next) { CLIENTS.set(tokens, clientsIn(text)); if (ROUTE_LIKE.test(text) && !ANSWERS.test(text) && !canServe(root, file)) { CLIENTS.set(tokens, null); notes?.push(`${file}: its post('/path', ...) calls were read as a browser app's requests and not as routes: no package.json above it names a server's framework, and nothing in it starts a server`); } return { text, tokens }; }
  const mw = next.project === null ? null : middlewareFor(root, next.project);
  if (mw?.note && notes && !notes.includes(mw.note)) notes.push(mw.note);
  const routes = next.routes.map((r) => ({
    ...r, file,
    // Middleware runs before a route handler it matches; a server action is
    // posted to a page, and the action itself must check the caller.
    middleware: r.kind === 'route' && mw && covers(mw, r.path) ? [
      { name: mw.auth ? 'authMiddleware' : 'middleware', line: mw.line, text: mw.file, file: mw.file },
      ...(mw.sameOrigin ? [{ name: 'sameOrigin', line: mw.line, text: mw.file, file: mw.file }] : []),
    ] : [],
    // Authenticating middleware whose matcher leaves this route out: where
    // the fix often is.
    ...(r.kind === 'route' && mw?.auth && mw.matcherLine && !covers(mw, r.path) ? { uncovered: { file: mw.file, line: mw.matcherLine } } : {}),
  }));
  NEXT.set(next.tokens, routes);
  return { text, tokens: next.tokens };
}

// A function starting at token i (async? function name?(...) {...}, or an
// arrow: async? (params) => body | name => body): { params [from, to],
// from, to, line } with from..to its body, or null.
export function functionAt(tokens, i) {
  let j = i;
  if (isName(tokens[j], 'async')) j++;
  if (isName(tokens[j], 'function')) {
    j++;
    if (isPunct(tokens[j], '*')) j++;
    if (tokens[j]?.type === 'name') j++;
    if (!isPunct(tokens[j], '(')) return null;
    const pe = closing(tokens, j);
    if (pe < 0 || !isPunct(tokens[pe + 1], '{')) return null;
    const be = closing(tokens, pe + 1);
    return be < 0 ? null : { params: [j, pe], from: pe + 2, to: be - 1, line: tokens[i].line, end: be };
  }
  let pe;
  let params;
  if (isPunct(tokens[j], '(')) { pe = closing(tokens, j); if (pe < 0) return null; params = [j, pe]; }
  else if (tokens[j]?.type === 'name') { pe = j; params = [j - 1, j + 1]; }
  else return null;
  if (!isPunct(tokens[pe + 1], '=>')) return null;
  if (isPunct(tokens[pe + 2], '{')) {
    const be = closing(tokens, pe + 2);
    return be < 0 ? null : { params, from: pe + 3, to: be - 1, line: tokens[i].line, end: be };
  }
  // An expression body runs to the end of the enclosing argument; the
  // caller trims it to its part.
  return { params, from: pe + 2, to: null, line: tokens[i].line, end: null };
}

// The names of a function's first two parameters when they are plain names.
function paramNames(tokens, params) {
  const [a, b] = params;
  if (!isPunct(tokens[a], '(')) return [tokens[a + 1]?.value ?? null, null];
  const ps = parts(tokens, a, b).map(([x, y]) => (x === y && tokens[x].type === 'name' ? tokens[x].value : null));
  return [ps[0] ?? null, ps[1] ?? null];
}

// Where a function with this name is declared in the file: function NAME(,
// or const|let|var NAME = (async) function / arrow.
export function declared(tokens, name) {
  for (let i = 0; i < tokens.length; i++) {
    if (isName(tokens[i], 'function') && isName(tokens[i + 1], name)) return functionAt(tokens, isName(tokens[i - 1], 'async') ? i - 1 : i);
    if (isName(tokens[i], ['const', 'let', 'var']) && isName(tokens[i + 1], name) && isPunct(tokens[i + 2], '=')) {
      const f = functionAt(tokens, i + 3);
      if (!f) continue;
      if (f.to === null) {
        // An arrow with an expression body: to the end of the statement.
        let k = f.from;
        let depth = 0;
        for (; k < tokens.length; k++) {
          const t = tokens[k];
          if (t.type === 'punct' && ['(', '[', '{'].includes(t.value)) depth++;
          else if (t.type === 'punct' && [')', ']', '}'].includes(t.value)) { if (depth === 0) break; depth--; }
          else if (depth === 0 && t.type === 'punct' && t.value === ';') break;
        }
        f.to = k - 1;
      }
      return f;
    }
  }
  return null;
}

// The name a middleware or handler argument is known by: a plain name, the
// callee of a call (limiter(...) or rateLimit({...})), or a dotted name's
// last part.
function argName(tokens, a, b) {
  if (a === b && tokens[a].type === 'name') return tokens[a].value;
  let j = a;
  while (j < b && (isPunct(tokens[j + 1], '.') || isPunct(tokens[j + 1], '?.'))) j += 2;
  if (tokens[j]?.type === 'name' && (j === b || isPunct(tokens[j + 1], '('))) return tokens[j].value;
  return null;
}

// Routes and uses in one file.
export function routesIn(file, text, tokens) {
  if (NEXT.has(tokens)) return { routes: NEXT.get(tokens), uses: [] };
  const routes = [];
  const uses = [];
  const clients = CLIENTS.get(tokens);
  if (clients === null) return { routes, uses };
  for (let i = 0; i + 3 < tokens.length; i++) {
    if (tokens[i].type !== 'name' || !isPunct(tokens[i + 1], '.') || tokens[i + 2].type !== 'name' || !isPunct(tokens[i + 3], '(')) continue;
    if (clients?.has(tokens[i].value) && !isPunct(tokens[i - 1], '.')) continue;
    const verb = tokens[i + 2].value;
    const close = closing(tokens, i + 3);
    if (close < 0) continue;
    const args = parts(tokens, i + 3, close);
    if (verb === 'use') {
      if (!args.length) continue;
      const first = args[0];
      const path = first[0] === first[1] && tokens[first[0]].type === 'str' ? tokens[first[0]].value : null;
      const rest = path === null ? args : args.slice(1);
      uses.push({ path, names: rest.map(([a, b]) => argName(tokens, a, b)).filter(Boolean), call: i, line: tokens[i].line, file, verbLine: tokens[i + 2].line });
      continue;
    }
    const method = METHODS[verb];
    if (!method || args.length < 2) continue;
    const [pa, pb] = args[0];
    if (pa !== pb || !['str', 'tpl'].includes(tokens[pa].type) || (tokens[pa].type === 'tpl' && tokens[pa].holes.length)) continue;
    const path = tokens[pa].value;
    if (!path.startsWith('/') && path !== '*') continue;
    const middleware = args.slice(1, -1).map(([a, b]) => ({ name: argName(tokens, a, b), line: tokens[a].line, text: source(text, tokens, a, b) }));
    const [ha, hb] = args[args.length - 1];
    let handler = null;
    const inline = functionAt(tokens, ha);
    if (inline) {
      if (inline.to === null) inline.to = hb;
      const [req, res] = paramNames(tokens, inline.params);
      handler = { from: inline.from, to: inline.to, line: inline.line, name: null, req, res };
    } else if (ha === hb && tokens[ha].type === 'name') {
      const f = declared(tokens, tokens[ha].value);
      if (f) {
        const [req, res] = paramNames(tokens, f.params);
        handler = { from: f.from, to: f.to, line: f.line, name: tokens[ha].value, req, res };
      }
    }
    routes.push({ method, path, file, line: tokens[i].line, call: i, middleware, handler, ...(TAKEN.has(tokens) ? { verbLine: tokens[i + 2].line } : {}) });
  }
  return { routes: untaken(tokens, routes), uses: untaken(tokens, uses) };
}

// Middleware names that say authentication: requireUser, requireAuth,
// authenticate, ensureLoggedIn, withSession, isAdmin, verifyToken, ...
export const AUTH_NAME = /^(?:require|ensure|check|verify|with|assert|is|must|only)?_?(?:auth|authenticated|authenticate|session|login|loggedin|signedin|user|admin|role|jwt|token|staff)/i;
export const authMiddleware = (name) => !!name && (AUTH_NAME.test(name) || /auth/i.test(name)) && !/limit|cors|helmet|json|static|log/i.test(name);

// The middleware that runs before route r: its own, and every app.use
// before it in the file whose path is a prefix of the route's.
export function middlewareOf(r, uses) {
  const global = uses.filter((u) => u.file === r.file && u.call < r.call && (u.path === null || r.path === u.path || r.path.startsWith(u.path.endsWith('/') ? u.path : `${u.path}/`)));
  return [...global.flatMap((u) => u.names.map((name) => ({ name, line: u.line, global: true }))), ...r.middleware];
}

// Names that hold the signed-in caller once a request is authenticated.
export const CALLER = /^(?:session|user|currentUser|caller|viewer|me|account|claims|auth|principal|identity)$/i;

// A call that returns the caller or refuses: requireUser(req),
// await requireSession(req), assertAuth(...), getUserOrThrow(...).
export const REFUSING = /^(?:require|ensure|assert|must)(?:User|Auth|Session|Login|SignedIn|LoggedIn|Admin|Role|Staff|Caller)|OrThrow$|^authenticate$/;

// Within body tokens from..to, the index after which the caller is known to
// be authenticated, by the first such statement at the body's top level:
//   if (!session) return ...;   if (!user) { res...; return; }
//   if (!session) throw ...;     const user = await requireUser(req);
// or -1 when there is none. Statements inside nested blocks do not count:
// a check inside an if (session) { ... } protects only that block.
// A try block at the top level is the exception, since a handler often wraps
// its whole body in one: its statements count as top level when the guard
// leaves the function whichever way it goes. A guard that returns always
// does. One that throws, or a refusing call, does when every try around it
// either has no catch or has a catch that itself returns or throws at its
// top level; a catch that only logs would let a write after the try run.
export function guardAt(tokens, from, to) {
  let depth = 0;
  // The open brackets, innermost last: for each, whether it is a try block
  // that counts as top level, and whether its catch leaves.
  const open = [];
  const level = () => open.filter((b) => !b.transparent).length;
  const throwsOut = () => open.every((b) => !b.transparent || b.catchLeaves);
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if (t.type === 'punct' && ['(', '[', '{'].includes(t.value)) {
      const transparent = t.value === '{' && isName(tokens[i - 1], 'try') && level() === 0;
      open.push({ transparent, catchLeaves: transparent ? catchLeaves(tokens, i) : false });
      depth++;
    } else if (t.type === 'punct' && [')', ']', '}'].includes(t.value)) { open.pop(); depth--; }
    if (t.type !== 'name') continue;
    const top = level() === 0;
    if (top && t.value === 'if' && isPunct(tokens[i + 1], '(')) {
      const ce = closing(tokens, i + 1);
      if (ce < 0) continue;
      if (negatesCaller(tokens, i + 2, ce - 1) && refuses(tokens, ce + 1) && (depth === 0 || returns(tokens, ce + 1) || throwsOut())) return endOfStatement(tokens, ce + 1);
    }
    if (REFUSING.test(t.value) && isPunct(tokens[i + 1], '(')) {
      // Counts at the top level, or as the value of a top-level declaration
      // (depth is 0 there too: the call's own bracket is not yet open).
      if (top && (depth === 0 || throwsOut())) return closing(tokens, i + 1);
    }
  }
  return -1;
}

// Whether the try block opening at i is followed by a catch whose body
// returns or throws in a statement of its own at its top level, or by no catch at all (try ...
// finally: a throw still leaves the function).
function catchLeaves(tokens, i) {
  const close = closing(tokens, i);
  if (close < 0) return false;
  let j = close + 1;
  if (!isName(tokens[j], 'catch')) return isName(tokens[j], 'finally');
  j++;
  if (isPunct(tokens[j], '(')) j = closing(tokens, j) + 1;
  if (!isPunct(tokens[j], '{')) return false;
  const end = closing(tokens, j);
  let d = 0;
  for (let k = j + 1; k < end; k++) {
    const x = tokens[k];
    if (x.type === 'punct' && ['(', '[', '{'].includes(x.value)) d++;
    else if (x.type === 'punct' && [')', ']', '}'].includes(x.value)) d--;
    // A statement of its own: after ; { or }, not the body of a braceless
    // if (e.x) return or an else.
    else if (d === 0 && isName(x, ['return', 'throw']) && (k === j + 1 || isPunct(tokens[k - 1], ';') || isPunct(tokens[k - 1], '}'))) return true;
  }
  return false;
}

// Whether the statement after an if's condition, at i, returns: return,
// directly or inside its braces.
function returns(tokens, i) {
  if (isName(tokens[i], 'return')) return true;
  if (!isPunct(tokens[i], '{')) return false;
  const e = closing(tokens, i);
  for (let j = i + 1; j < e; j++) if (isName(tokens[j], 'return')) return true;
  return false;
}

// Whether the condition from..to says the caller is missing: !session,
// !req.user, !user?.id, session == null, !claims.sub.
function negatesCaller(tokens, from, to) {
  for (let i = from; i <= to; i++) {
    if (!isPunct(tokens[i], '!')) continue;
    let j = i + 1;
    while (tokens[j]?.type === 'name' && (isPunct(tokens[j + 1], '.') || isPunct(tokens[j + 1], '?.'))) { if (CALLER.test(tokens[j].value) || tokens[j].value === 'req') break; j += 2; }
    if (tokens[j]?.type === 'name' && (CALLER.test(tokens[j].value) || (tokens[j].value === 'req' && /^(user|session|auth)$/.test(tokens[j + 2]?.value ?? '')))) return true;
  }
  for (let i = from; i <= to; i++) {
    if (tokens[i].type === 'name' && CALLER.test(tokens[i].value) && isPunct(tokens[i + 1], '==') || (tokens[i].type === 'name' && CALLER.test(tokens[i].value) && isPunct(tokens[i + 1], '===') && isName(tokens[i + 2], ['null', 'undefined']))) return true;
  }
  return false;
}

// Whether the statement after an if's condition, at i, leaves: return or
// throw, directly or inside its braces.
function refuses(tokens, i) {
  if (isName(tokens[i], ['return', 'throw'])) return true;
  if (!isPunct(tokens[i], '{')) return false;
  const e = closing(tokens, i);
  for (let j = i + 1; j < e; j++) if (isName(tokens[j], ['return', 'throw'])) return true;
  return false;
}

function endOfStatement(tokens, i) {
  if (isPunct(tokens[i], '{')) return closing(tokens, i);
  let depth = 0;
  for (let j = i; j < tokens.length; j++) {
    const t = tokens[j];
    if (t.type === 'punct' && ['(', '[', '{'].includes(t.value)) depth++;
    else if (t.type === 'punct' && [')', ']', '}'].includes(t.value)) { if (depth === 0) return j - 1; depth--; }
    else if (depth === 0 && isPunct(t, ';')) return j;
  }
  return tokens.length - 1;
}

// Whether a condition's tokens test the caller positively: session,
// req.user && ..., not !session.
const testsCaller = (cond) => cond.some((x, k) => x.type === 'name' && CALLER.test(x.value) && !isPunct(cond[k - 1], '!') && !isPunct(cond[k - 1], '.'))
  || cond.some((x, k) => isName(x, 'req') && isPunct(cond[k + 1], '.') && /^(user|session|auth)$/.test(cond[k + 2]?.value ?? '') && !isPunct(cond[k - 1], '!'));

// Whether index w in a handler body is inside an if (caller) { ... } block,
// or is the single statement of a braceless if (caller) stmt;: a positive
// test of the caller (if (session), if (req.user && ...)).
export function insideCallerIf(tokens, from, w) {
  for (let i = from; i < w; i++) {
    if (!isName(tokens[i], 'if') || !isPunct(tokens[i + 1], '(')) continue;
    const ce = closing(tokens, i + 1);
    if (ce < 0 || ce >= w || isPunct(tokens[ce + 1], '{')) continue;
    if (endOfStatement(tokens, ce + 1) >= w && testsCaller(tokens.slice(i + 2, ce))) return true;
  }
  const stack = [];
  for (let i = from; i < w; i++) {
    const t = tokens[i];
    if (isPunct(t, '{')) stack.push(i);
    else if (isPunct(t, '}')) stack.pop();
  }
  for (const open of stack) {
    // The block's if: ... if ( cond ) {
    if (!isPunct(tokens[open - 1], ')')) continue;
    let depth = 0;
    let j = open - 1;
    for (; j >= from; j--) {
      if (isPunct(tokens[j], ')')) depth++;
      else if (isPunct(tokens[j], '(') && --depth === 0) break;
    }
    if (!isName(tokens[j - 1], 'if')) continue;
    if (testsCaller(tokens.slice(j + 1, open - 1))) return true;
  }
  return false;
}

// Whether a route is authenticated before body index w: by middleware, by a
// guard at the handler's top level before w, or inside an if (caller) block.
export function authenticatedAt(r, uses, tokens, w) {
  if (middlewareOf(r, uses).some((m) => authMiddleware(m.name))) return true;
  if (!r.handler) return true; // not read: never judged
  const g = guardAt(tokens, r.handler.from, r.handler.to);
  if (g >= 0 && g < w) return true;
  return insideCallerIf(tokens, r.handler.from, w);
}
