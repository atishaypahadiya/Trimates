// Next.js App Router, read as routes (lib/routes.js):
//   - route handlers: app/**/route.{js,mjs,cjs,ts,mts,cts} (also under src/)
//     exporting GET, POST, PUT, PATCH, DELETE, HEAD or OPTIONS, as a
//     function or a const arrow. The path comes from the folders: (group)
//     and @slot folders leave no segment, [id] is :id, [...slug] and
//     [[...slug]] are :slug*, and a folder starting with _ is private (no
//     route under it). [S66]
//   - middleware.{js,ts} (proxy.{js,ts} from Next.js 16) beside app/ or in
//     src/, with its config.matcher [S65]. It counts as authentication for the
//     route handlers it matches when its function reads a session, token or
//     cookie and refuses without one (a redirect, a 401 or a 403, in the
//     branch that tests it), or exports next-auth's withAuth, or calls
//     Clerk's protect() unconditionally. The matcher is read from the
//     exported config's tokens; an entry with has, missing or regexp is
//     counted as matching nothing (it runs on only some requests); a
//     matcher that is not a constant is ignored by Next.js too [S65].
//   - server actions: each exported async function of a file whose first
//     statement is 'use server', and each function whose body starts with
//     'use server'. An action is a POST anyone can send, so middleware is
//     not counted for it: "verify authentication and authorization inside
//     each one" [S64].
//     Its endpoint is named "server action NAME (FILE)": the URL it is
//     posted to is the page's, with an id Next.js makes up at build time.
//
// The checks read Express's shapes (req.params.id, req.body, req.query.x).
// A Next.js handler's idioms are rewritten into them, token for token, each
// new token keeping the position of the token it replaces, so locations and
// source text stay right:
//   (await params).id, await params, params, ctx.params  -> req.params
//   await request.json(), await request.formData()     -> req.body
//   request.nextUrl.searchParams.get('x'),
//   new URL(request.url).searchParams.get('x'), and a name
//   bound to either (const { searchParams } = ...).get('x') -> req.query.x
// and in a server action, its form or argument:
//   formData.get('x') -> req.body.x, Object.fromEntries(formData) and the
//   argument itself -> req.body, a destructured argument ({ a, b }) ->
//   const { a, b } = req.body; at the top of the body.
// req is the handler's first parameter, or a name made up when it has none.
// Not read: handlers re-exported from another file (export { GET } from),
// a handler made by a wrapper call (export const GET = withAuth(fn)), and
// the Pages Router (pages/api), which lib/route-frameworks.js notes instead.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tokenize, closing, parts, isName, isPunct } from './js.js';

export const NEXT_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const ROUTE_FILE = /(?:^|\/)(?:src\/)?app\/(?:.*\/)?route\.[cm]?[jt]s$/;

// { path, project } for a route handler file (project: the directory
// holding app/ or src/app/, '' at the root), or null.
export function routeFileOf(file) {
  const m = file.match(ROUTE_FILE);
  if (!m) return null;
  const head = file.slice(0, m.index);
  const rest = file.slice(m.index).replace(/^\//, '').replace(/^src\//, '').replace(/^app\//, '');
  const segs = rest.split('/').slice(0, -1);
  if (segs.some((s) => s.startsWith('_'))) return null;
  const out = [];
  for (const s of segs) {
    if (/^\(.*\)$/.test(s) || s.startsWith('@')) continue;
    const p = s.replace(/^(?:\(\.{1,3}\))+/, '');
    const opt = p.match(/^\[\[\.\.\.(\w+)\]\]$/);
    const all = p.match(/^\[\.\.\.(\w+)\]$/);
    const one = p.match(/^\[(\w+)\]$/);
    out.push(opt ? `:${opt[1]}*` : all ? `:${all[1]}*` : one ? `:${one[1]}` : p);
  }
  return { path: `/${out.join('/')}`, project: head };
}

const tok = (like, type, value) => ({ ...like, type, value });

// A parameter's plain name, past a type annotation (req: Request), an
// optional mark or a default; null for a pattern.
export function paramName(tokens, [a, b]) {
  if (tokens[a]?.type !== 'name') return null;
  if (a === b || isPunct(tokens[a + 1], ':') || isPunct(tokens[a + 1], '?') || isPunct(tokens[a + 1], '=')) return tokens[a].value;
  return null;
}

// Past a return type annotation at j (: Promise<Response>): the index of
// the body's { or the arrow's =>, or -1.
function pastReturnType(tokens, j) {
  if (!isPunct(tokens[j], ':')) return j;
  let angle = 0;
  for (let k = j + 1; k < tokens.length; k++) {
    const t = tokens[k];
    if (isPunct(t, '<')) angle++;
    else if (isPunct(t, '>')) angle--;
    else if (isPunct(t, '>>')) angle -= 2;
    else if (isPunct(t, '>>>')) angle -= 3;
    else if (isPunct(t, '(') || isPunct(t, '[')) { const c = closing(tokens, k); if (c < 0) return -1; k = c; }
    else if (isPunct(t, '{')) {
      const c = closing(tokens, k);
      if (c < 0) return -1;
      // An object type ({ ok: boolean }) is followed by more of the type or
      // by the body's own {.
      if (angle > 0 || ['{', '=>', '|', '&', '['].some((p) => isPunct(tokens[c + 1], p))) { k = c; continue; }
      return k;
    } else if (isPunct(t, '=>') && angle <= 0) return k;
    else if (isPunct(t, ';')) return -1;
  }
  return -1;
}

// A function at i with a braced body (async? function NAME? <T>? (params)
// : Type? { ... }, or async? (params): Type? => { ... }), TypeScript
// annotations allowed: { params: [open, close], from, to, line, async }
// with from..to the inside of its braces; null otherwise.
export function fnAt(tokens, i) {
  let j = i;
  const async = isName(tokens[j], 'async');
  if (async) j++;
  if (isName(tokens[j], 'function')) { j++; if (tokens[j]?.type === 'name') j++; }
  // <S extends z.ZodType<any, any>, T>
  if (isPunct(tokens[j], '<')) {
    for (let angle = 0; j < tokens.length; j++) {
      if (isPunct(tokens[j], '<')) angle++;
      else if (tokens[j].type === 'punct' && /^>{1,3}$/.test(tokens[j].value)) angle -= tokens[j].value.length;
      if (angle <= 0) break;
    }
    j++;
  }
  if (!isPunct(tokens[j], '(')) return null;
  const pe = closing(tokens, j);
  if (pe < 0) return null;
  let k = pastReturnType(tokens, pe + 1);
  if (k < 0) return null;
  if (isPunct(tokens[k], '=>')) k++;
  if (!isPunct(tokens[k], '{')) return null;
  const be = closing(tokens, k);
  return be < 0 ? null : { params: [j, pe], from: k + 1, to: be - 1, line: tokens[i].line, async };
}

// Top-level exported functions: [{ name, at (the export token), fn }].
function exportedFunctions(tokens) {
  const out = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isPunct(t, '{') || isPunct(t, '(') || isPunct(t, '[')) depth++;
    else if (isPunct(t, '}') || isPunct(t, ')') || isPunct(t, ']')) depth--;
    if (depth !== 0 || !isName(t, 'export')) continue;
    let j = i + 1;
    if (isName(tokens[j], 'default')) j++;
    const a = isName(tokens[j], 'async') ? 1 : 0;
    if (isName(tokens[j + a], 'function') && tokens[j + a + 1]?.type === 'name') {
      const fn = fnAt(tokens, j);
      if (fn) out.push({ name: tokens[j + a + 1].value, at: i, fn });
    } else if (isName(tokens[j], ['const', 'let']) && tokens[j + 1]?.type === 'name') {
      let k = j + 2;
      if (isPunct(tokens[k], ':')) while (k < tokens.length && !isPunct(tokens[k], '=') && !isPunct(tokens[k], ';')) k++;
      if (!isPunct(tokens[k], '=')) continue;
      const fn = fnAt(tokens, k + 1);
      if (fn) out.push({ name: tokens[j + 1].value, at: i, fn });
    }
  }
  return out;
}

const isUseServer = (t) => (t?.type === 'str' && t.value === 'use server');

// Whether the file's first statement is 'use server'.
export const usesServer = (tokens) => isUseServer(tokens[0]);

// Functions whose body starts with 'use server': [{ name, at, fn }].
function inlineActions(tokens) {
  const out = [];
  for (let i = 1; i < tokens.length; i++) {
    if (!isUseServer(tokens[i]) || !isPunct(tokens[i - 1], '{')) continue;
    let k = i - 2;
    if (isPunct(tokens[k], '=>')) k--;
    if (!isPunct(tokens[k], ')')) continue;
    let d = 0;
    let p = k;
    for (; p >= 0; p--) { if (isPunct(tokens[p], ')')) d++; else if (isPunct(tokens[p], '(') && --d === 0) break; }
    let s = p - 1;
    let name = null;
    if (tokens[s]?.type === 'name' && isName(tokens[s - 1], 'function')) { name = tokens[s].value; s--; }
    if (isName(tokens[s], 'function')) s--;
    if (isName(tokens[s], 'async')) s--;
    if (!name && isPunct(tokens[s], '=') && tokens[s - 1]?.type === 'name') name = tokens[s - 1].value;
    const fn = fnAt(tokens, s + 1);
    if (fn && name && fn.from === i) out.push({ name, at: s + 1, fn });
  }
  return out;
}

// ---- Rewriting ----

// The tokens with from..to rewritten by rules ([{ match(t, i) -> length,
// make(t, i, n) -> tokens }]), and how much longer the body got.
function rewrite(tokens, from, to, rules) {
  const body = [];
  for (let i = from; i <= to;) {
    let done = false;
    for (const r of rules) {
      const n = r.match(tokens, i);
      if (n > 0 && i + n - 1 <= to) { body.push(...r.make(tokens, i, n)); i += n; done = true; break; }
    }
    if (!done) { body.push(tokens[i]); i++; }
  }
  return { tokens: [...tokens.slice(0, from), ...body, ...tokens.slice(to + 1)], shift: body.length - (to - from + 1) };
}

const reqDot = (like, req, field) => [tok(like, 'name', req), tok(like, 'punct', '.'), tok(like, 'name', field)];
const notMember = (t, i) => !isPunct(t[i - 1], '.') && !isPunct(t[i - 1], '?.');
// The bracket at i opens a group, (await x).y, and not what a call is handed.
const groups = (t, i) => isPunct(t[i], '(') && !['>', ')', ']', '?.'].some((p) => isPunct(t[i - 1], p)) && (t[i - 1]?.type !== 'name' || isName(t[i - 1], ['return', 'await', 'typeof', 'void', 'in', 'of', 'case', 'throw', 'yield', 'else', 'default']));
const plain = (t, i) => notMember(t, i) && !isPunct(t[i + 1], ':');

// Rules for a route handler. req: the request's name; params: the name the
// route params are bound to, or null; ctx: the context's name, or null.
function handlerRules(req, params, ctx, searchNames) {
  const P = (t, i) => {
    if (params && isName(t[i], params) && plain(t, i)) return 1;
    if (ctx && isName(t[i], ctx) && notMember(t, i) && isPunct(t[i + 1], '.') && isName(t[i + 2], 'params')) return 3;
    return 0;
  };
  const SP = (t, i) => {
    if (isName(t[i], req) && notMember(t, i) && isPunct(t[i + 1], '.') && isName(t[i + 2], 'nextUrl') && isPunct(t[i + 3], '.') && isName(t[i + 4], 'searchParams')) return 5;
    if (isName(t[i], 'new') && isName(t[i + 1], 'URL') && isPunct(t[i + 2], '(') && isName(t[i + 3], req)) {
      const c = closing(t, i + 2);
      if (c > 0 && isPunct(t[c + 1], '.') && isName(t[c + 2], 'searchParams')) return c + 3 - i;
    }
    if (t[i]?.type === 'name' && searchNames.has(t[i].value) && plain(t, i)) return 1;
    return 0;
  };
  const body = (t, i) => isName(t[i], 'await') && isName(t[i + 1], req) && isPunct(t[i + 2], '.') && isName(t[i + 3], ['json', 'formData']) && isPunct(t[i + 4], '(') && isPunct(t[i + 5], ')');
  return [
    { match: (t, i) => { if (!groups(t, i) || !isName(t[i + 1], 'await')) return 0; const n = P(t, i + 2); return n && isPunct(t[i + 2 + n], ')') ? n + 3 : 0; }, make: (t, i) => reqDot(t[i + 2], req, 'params') },
    { match: (t, i) => { if (!isName(t[i], 'await')) return 0; const n = P(t, i + 1); return n ? n + 1 : 0; }, make: (t, i) => reqDot(t[i + 1], req, 'params') },
    { match: P, make: (t, i) => reqDot(t[i], req, 'params') },
    { match: (t, i) => (groups(t, i) && body(t, i + 1) && isPunct(t[i + 7], ')') ? 8 : 0), make: (t, i) => reqDot(t[i + 2], req, 'body') },
    { match: (t, i) => (body(t, i) ? 6 : 0), make: (t, i) => reqDot(t[i + 1], req, 'body') },
    { match: (t, i) => { const n = SP(t, i); return n && isPunct(t[i + n], '.') && isName(t[i + n + 1], 'get') && isPunct(t[i + n + 2], '(') && t[i + n + 3]?.type === 'str' && isPunct(t[i + n + 4], ')') ? n + 5 : 0; },
      make: (t, i, n) => [...reqDot(t[i], req, 'query'), tok(t[i + n - 2], 'punct', '.'), tok(t[i + n - 2], 'name', t[i + n - 2].value)] },
  ];
}

// Names bound to search params in a body: const { searchParams } = new
// URL(req.url) or req.nextUrl; const sp = req.nextUrl.searchParams.
function searchNamesIn(tokens, from, to, req) {
  const names = new Set();
  for (let i = from; i <= to; i++) {
    if (!isName(tokens[i], ['const', 'let'])) continue;
    if (isPunct(tokens[i + 1], '{') && isName(tokens[i + 2], 'searchParams') && isPunct(tokens[i + 3], '}') && isPunct(tokens[i + 4], '=')) names.add('searchParams');
    if (tokens[i + 1]?.type === 'name' && isPunct(tokens[i + 2], '=') && isName(tokens[i + 3], req) && isName(tokens[i + 5], 'nextUrl') && isName(tokens[i + 7], 'searchParams') && !isPunct(tokens[i + 8], '.')) names.add(tokens[i + 1].value);
  }
  return names;
}

// Rules for a server action whose form or argument is named arg.
function actionRules(req, arg) {
  return [
    { match: (t, i) => (isName(t[i], arg) && notMember(t, i) && isPunct(t[i + 1], '.') && isName(t[i + 2], ['get', 'getAll']) && isPunct(t[i + 3], '(') && t[i + 4]?.type === 'str' && isPunct(t[i + 5], ')') ? 6 : 0),
      make: (t, i) => [...reqDot(t[i], req, 'body'), tok(t[i + 4], 'punct', '.'), tok(t[i + 4], 'name', t[i + 4].value)] },
    { match: (t, i) => (isName(t[i], 'Object') && isPunct(t[i + 1], '.') && isName(t[i + 2], 'fromEntries') && isPunct(t[i + 3], '(') && isName(t[i + 4], arg) && isPunct(t[i + 5], ')') ? 6 : 0), make: (t, i) => reqDot(t[i + 4], req, 'body') },
    { match: (t, i) => (isName(t[i], arg) && plain(t, i) ? 1 : 0), make: (t, i) => reqDot(t[i], req, 'body') },
  ];
}

// A name for the request not used in tokens from..to.
const freeName = (tokens, from, to) => (tokens.slice(from, to + 1).some((t) => isName(t, 'req')) ? 'request$' : 'req');

// The form argument of a server action: one named for it, else the last
// (useActionState passes the previous state first).
const FORM_NAME = /^(?:formData|form|fd|data|input|values|payload|body)$/;

// For a route handler or server action file: { tokens, routes } with tokens
// rewritten and routes [{ kind, method, path, line, call, handler: { from,
// to, line, name, req, res: null } }] indexing into them; null for any
// other file.
export function readNext(file, tokens) {
  const route = routeFileOf(file);
  const found = [];
  if (route) for (const e of exportedFunctions(tokens)) if (NEXT_METHODS.has(e.name)) found.push({ kind: 'route', ...e });
  if (usesServer(tokens)) for (const e of exportedFunctions(tokens)) if (e.fn.async) found.push({ kind: 'action', ...e });
  for (const e of inlineActions(tokens)) if (!found.some((f) => f.fn.from === e.fn.from)) found.push({ kind: 'action', ...e });
  if (!found.length) return route || usesServer(tokens) ? { tokens, routes: [], project: route?.project ?? null } : null;
  // Rewrite from the last body to the first; each rewrite moves the indexes
  // of the routes after it, which are shifted to match.
  found.sort((a, b) => b.fn.from - a.fn.from);
  let toks = tokens;
  const routes = [];
  for (const f of found) {
    const ps = parts(toks, f.fn.params[0], f.fn.params[1]);
    let from = f.fn.from;
    if (isUseServer(toks[from])) from += isPunct(toks[from + 1], ';') ? 2 : 1;
    let to = f.fn.to;
    let shift = 0;
    let req;
    if (f.kind === 'route') {
      req = (ps[0] && paramName(toks, ps[0])) ?? freeName(toks, from, to);
      let params = null;
      let ctx = null;
      if (ps[1]) {
        const [a] = ps[1];
        if (isPunct(toks[a], '{')) {
          const c = closing(toks, a);
          for (let k = a + 1; k < c; k++) {
            if (!isName(toks[k], 'params') || isPunct(toks[k - 1], ':')) continue;
            if (isPunct(toks[k + 1], ':') && toks[k + 2]?.type === 'name' && !isPunct(toks[k + 3], '<')) params = toks[k + 2].value;
            else params = 'params';
            break;
          }
        } else ctx = paramName(toks, ps[1]);
      }
      ({ tokens: toks, shift } = rewrite(toks, from, to, handlerRules(req, params, ctx, searchNamesIn(toks, from, to, req))));
    } else {
      req = freeName(toks, from, to);
      const names = ps.map((p) => paramName(toks, p));
      const named = names.findIndex((n) => FORM_NAME.test(n ?? ''));
      const p = ps[named >= 0 ? named : ps.length - 1];
      if (p && isPunct(toks[p[0]], '{')) {
        const pattern = toks.slice(p[0], closing(toks, p[0]) + 1);
        const like = toks[p[0]];
        const decl = [tok(like, 'name', 'const'), ...pattern, tok(like, 'punct', '='), ...reqDot(like, req, 'body'), tok(like, 'punct', ';')];
        toks = [...toks.slice(0, from), ...decl, ...toks.slice(from)];
        shift = decl.length;
      } else if (p && paramName(toks, p)) ({ tokens: toks, shift } = rewrite(toks, from, to, actionRules(req, paramName(toks, p))));
    }
    to += shift;
    for (const r of routes) { r.call += shift; r.handler.from += shift; r.handler.to += shift; }
    routes.push({
      kind: f.kind,
      method: f.kind === 'route' ? f.name : 'POST',
      path: f.kind === 'route' ? route.path : `server action ${f.name} (${file})`,
      line: toks[f.at].line, call: f.at,
      handler: { from, to, line: f.fn.line, name: f.name, req, res: null },
    });
  }
  routes.sort((a, b) => a.call - b.call);
  return { tokens: toks, routes, project: route?.project ?? null };
}

// ---- Middleware ----

const MW_FILES = ['middleware.ts', 'middleware.js', 'middleware.mjs', 'proxy.ts', 'proxy.js', 'proxy.mjs'];
// Names that hold the caller, or a session or token for one.
const SESSIONISH = /session|token|auth|user|jwt|sid|claims|logged_?in|signed_?in|isAuthenticated|currentUser/i;

// A matcher, as Next.js reads it (path-to-regexp), as a RegExp.
export function matcherRegex(m) {
  let out = '';
  for (let i = 0; i < m.length;) {
    if (m[i] === '/' && m[i + 1] === ':') {
      let j = i + 2;
      while (j < m.length && /\w/.test(m[j])) j++;
      let custom = null;
      if (m[j] === '(') {
        let d = 0;
        let k = j;
        for (; k < m.length; k++) { if (m[k] === '\\') { k++; continue; } if (m[k] === '(') d++; else if (m[k] === ')' && --d === 0) break; }
        custom = m.slice(j + 1, k);
        j = k + 1;
      }
      const mod = /[*+?]/.test(m[j] ?? '') ? m[j++] : '';
      const seg = custom ?? '[^/]+';
      out += mod === '*' ? `(?:/${custom ?? '.*'})?` : mod === '+' ? `/${custom ?? '.+'}` : mod === '?' ? `(?:/${seg})?` : `/${seg}`;
      i = j;
    } else if (m[i] === '(') {
      let d = 0;
      let k = i;
      for (; k < m.length; k++) { if (m[k] === '\\') { k++; continue; } if (m[k] === '(') d++; else if (m[k] === ')' && --d === 0) break; }
      out += m.slice(i, k + 1);
      i = k + 1;
    } else if (m[i] === '*') { out += '.*'; i++; }
    else { out += m[i].replace(/[.+?^${}|[\]\\]/g, '\\$&'); i++; }
  }
  return new RegExp(`^${out}/?$`);
}

const literal = (t) => t?.type === 'str' || (t?.type === 'tpl' && !t.holes.length);

// The exported config's matcher, read from tokens (so a comment or another
// object's matcher key is never taken for it): { list, at (token), notes }
// with list the matcher strings, null when there is no matcher, or [] when
// it is not a literal. An entry with has or missing (or regexp) runs the
// middleware only on some requests to the path: it is counted as matching
// nothing, and a note says so.
function matcherOf(tokens, file) {
  for (let i = 0; i < tokens.length; i++) {
    if (!isName(tokens[i], 'export') || !isName(tokens[i + 1], ['const', 'let']) || !isName(tokens[i + 2], 'config')) continue;
    let k = i + 3;
    while (k < tokens.length && !isPunct(tokens[k], '=')) k++;
    if (!isPunct(tokens[k + 1], '{')) return { list: [], at: k, notes: [`${file}: config is not an object literal; its matcher is counted as matching no route`] };
    const end = closing(tokens, k + 1);
    for (const [a, b] of parts(tokens, k + 1, end)) {
      if (!isName(tokens[a], 'matcher') || !isPunct(tokens[a + 1], ':')) continue;
      const v = a + 2;
      if (v === b && literal(tokens[v])) return { list: [tokens[v].value], at: a, notes: [] };
      if (!isPunct(tokens[v], '[') || closing(tokens, v) !== b) return { list: [], at: a, notes: [`${file}: config.matcher is not a literal; counted as matching no route`] };
      const list = [];
      const notes = [];
      for (const [x, y] of parts(tokens, v, b)) {
        if (x === y && literal(tokens[x])) { list.push(tokens[x].value); continue; }
        if (!isPunct(tokens[x], '{')) return { list: [], at: a, notes: [`${file}: config.matcher is not a literal; counted as matching no route`] };
        const keys = parts(tokens, x, y);
        const source = keys.find(([p, q]) => isName(tokens[p], 'source') && q === p + 2 && literal(tokens[p + 2]));
        const conditional = keys.filter(([p]) => !isName(tokens[p], ['source', 'locale'])).map(([p]) => tokens[p].value);
        if (!source) { notes.push(`${file}:${tokens[x].line}: a matcher with no literal source; counted as matching nothing`); continue; }
        if (conditional.length) { notes.push(`${file}:${tokens[x].line}: the matcher ${tokens[source[0] + 2].value} has ${conditional.join(', ')}, so the middleware runs on only some requests to it; counted as matching nothing`); continue; }
        list.push(tokens[source[0] + 2].value);
      }
      return { list, at: a, notes };
    }
    return { list: null, at: -1, notes: [] };
  }
  return { list: null, at: -1, notes: [] };
}

// Whether tokens a..b refuse the request: a redirect, or a response with
// status 401 or 403 (NextResponse.json(..., { status: 401 }), new
// Response(..., { status: 403 })).
function refusesIn(tokens, a, b) {
  for (let i = a; i <= b; i++) {
    if (isName(tokens[i], 'redirect') && isPunct(tokens[i + 1], '(')) return true;
    if (isName(tokens[i], 'rewrite') && isPunct(tokens[i + 1], '(')) return true;
    if (isName(tokens[i], 'status') && isPunct(tokens[i + 1], ':') && /^40[13]$/.test(tokens[i + 2]?.value ?? '')) return true;
    if (isName(tokens[i], 'new') && isName(tokens[i + 1], ['Response', 'NextResponse']) && isPunct(tokens[i + 2], '(')) {
      const c = closing(tokens, i + 2);
      if (c > 0 && tokens.slice(i + 3, c).some((t) => t.type === 'num' && /^40[13]$/.test(t.value))) return true;
    }
  }
  return false;
}

// Whether a condition's tokens hold a session value: a name like
// session, token or user, or a cookie read by such a name.
function holdsSession(cond) {
  return cond.some((t, k) => (t.type === 'name' && SESSIONISH.test(t.value) && !isPunct(cond[k - 1], '.'))
    || (isName(t, 'get') && isPunct(cond[k - 1], '.') && isName(cond[k - 2], 'cookies') && cond[k + 2]?.type === 'str' && SESSIONISH.test(cond[k + 2].value)));
}

// The statement after an if's condition at i: its last token.
function statementEnd(tokens, i) {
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

// Whether a middleware body (from..to) refuses a request with no session:
//   if (!session) return NextResponse.redirect(...)   (a negated session
//     value, the refusal in that branch), or
//   if (session) return NextResponse.next(); return NextResponse.redirect(...)
//     (a positive test letting the request through, and an unconditional
//     refusal after it, at the body's top level).
function refusesWithoutSession(tokens, from, to) {
  let depth = 0;
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if (t.type === 'punct' && ['(', '[', '{'].includes(t.value)) depth++;
    else if (t.type === 'punct' && [')', ']', '}'].includes(t.value)) depth--;
    if (!isName(t, 'if') || !isPunct(tokens[i + 1], '(')) continue;
    const ce = closing(tokens, i + 1);
    if (ce < 0) continue;
    const cond = tokens.slice(i + 2, ce);
    if (!holdsSession(cond)) continue;
    const se = statementEnd(tokens, ce + 1);
    const negated = cond.some((x, k) => isPunct(x, '!') && (holdsSession(cond.slice(k + 1, k + 8))));
    if (negated && refusesIn(tokens, ce + 1, se)) return true;
    // Positive test, through, then a top-level refusal.
    if (!negated && depth === 0 && tokens.slice(ce + 1, se + 1).some((x, k, all) => isName(x, 'next') && isPunct(all[k + 1], '('))) {
      let d = 0;
      for (let j = se + 1; j <= to; j++) {
        const u = tokens[j];
        if (u.type === 'punct' && ['(', '[', '{'].includes(u.value)) d++;
        else if (u.type === 'punct' && [')', ']', '}'].includes(u.value)) d--;
        if (d === 0 && isName(u, 'return') && refusesIn(tokens, j, statementEnd(tokens, j + 1))) return true;
        if (d === 0 && isName(u, 'if')) break;
      }
    }
  }
  return false;
}

// { file, line, auth, sameOrigin, matchers: [RegExp] | null (every path),
// matcherLine, note }. sameOrigin: it refuses a request whose Sec-Fetch-Site
// or Origin it tests (a forgery check). auth: the middleware refuses a request with no session, or is
// next-auth's withAuth, or calls Clerk's protect() unconditionally.
export function readMiddleware(file, text) {
  let tokens;
  try { tokens = tokenize(text); } catch { return { file, line: 1, auth: false, matchers: [], matcherLine: null, note: `${file}: not read as JavaScript; counted as authenticating nothing` }; }
  const fns = exportedFunctions(tokens);
  const fn = fns.find((e) => ['middleware', 'proxy'].includes(e.name)) ?? fns.find((e) => tokens[e.at + 1]?.value === 'default');
  const notes = [];
  // export default withAuth(...) / export { default } from 'next-auth/middleware'
  const nextAuth = tokens.some((t, i) => isName(t, 'export') && isName(tokens[i + 1], 'default') && isName(tokens[i + 2], 'withAuth'))
    || tokens.some((t, i) => isName(t, 'export') && isPunct(tokens[i + 1], '{') && isName(tokens[i + 2], 'default') && isPunct(tokens[i + 3], '}') && isName(tokens[i + 4], 'from') && tokens[i + 5]?.value === 'next-auth/middleware');
  // clerkMiddleware(async (auth) => { await auth.protect(); }): only when
  // protect() is not inside an if (then it protects what the condition
  // picks, which is not read).
  let clerk = false;
  const cm = tokens.findIndex((t, i) => isName(t, 'clerkMiddleware') && isPunct(tokens[i + 1], '('));
  if (cm >= 0) {
    const close = closing(tokens, cm + 1);
    const f = fnAt(tokens, cm + 2);
    if (f && close > 0) {
      let d = 0;
      for (let i = f.from; i <= f.to; i++) {
        const t = tokens[i];
        if (t.type === 'punct' && ['(', '[', '{'].includes(t.value)) d++;
        else if (t.type === 'punct' && [')', ']', '}'].includes(t.value)) d--;
        if (isName(t, 'if')) break;
        if (d === 0 && isName(t, 'protect') && isPunct(tokens[i - 1], '.')) { clerk = true; break; }
      }
      if (!clerk) notes.push(`${file}: clerkMiddleware calls protect() only under a condition, which is not read; counted as authenticating nothing`);
    }
  }
  const auth = nextAuth || clerk || (fn ? refusesWithoutSession(tokens, fn.fn.from, fn.fn.to) : false);
  // A forgery check: a refusal in a branch that tests Sec-Fetch-Site or
  // Origin.
  let sameOrigin = false;
  if (fn) for (let i = fn.fn.from; i <= fn.fn.to && !sameOrigin; i++) {
    if (!isName(tokens[i], 'if') || !isPunct(tokens[i + 1], '(')) continue;
    const ce = closing(tokens, i + 1);
    if (ce < 0) continue;
    if (tokens.slice(i + 2, ce).some((t) => t.type === 'str' && /^(?:sec-fetch-site|origin)$/i.test(t.value)) && refusesIn(tokens, ce + 1, statementEnd(tokens, ce + 1))) sameOrigin = true;
  }
  const m = matcherOf(tokens, file);
  notes.push(...m.notes);
  let matchers = null;
  if (m.list) {
    try { matchers = m.list.map(matcherRegex); } catch { matchers = []; notes.push(`${file}: a matcher that cannot be read; counted as matching no route`); }
  }
  return { file, line: fn ? tokens[fn.at].line : 1, auth, sameOrigin, matchers, matcherLine: m.at >= 0 ? tokens[m.at].line : null, note: notes.join('; ') || null };
}

// The middleware of the Next.js project in `project` (a directory under
// root, '' for root itself), or null.
export function middlewareFor(root, project) {
  for (const dir of [project, project ? `${project}/src` : 'src']) {
    for (const name of MW_FILES) {
      const file = dir ? `${dir}/${name}` : name;
      if (existsSync(join(root, file))) return readMiddleware(file, readFileSync(join(root, file), 'utf8'));
    }
  }
  return null;
}

// Whether a middleware runs for a route template (each :param filled in).
export function covers(mw, path) {
  if (!mw) return false;
  if (mw.matchers === null) return true;
  const concrete = path.replace(/:(\w+)\*/g, 'x/y').replace(/:\w+/g, 'x');
  return mw.matchers.some((re) => re.test(concrete));
}
