// Request handlers, and the code a request can reach from them. Checks that
// judge what a request costs (n-plus-one, per-row-writes) report only code a
// handler reaches (research/first-check.md, decision 5).
//
// Found in the source, with no configuration:
//   Express    app.get('/path', ...fns) and the other verbs, router.route(...)
//              .get(fn), on express() or express.Router(); a router mounted
//              with app.use('/prefix', router) has the prefix added.
//   Fastify    app.get('/path', [opts,] fn), app.route({ method, url,
//              handler }), on fastify() or on the instance a plugin
//              receives, with the prefix it is registered under.
//   Hono       app.get('/path', ...fns), app.on(...), app.openapi(route, fn),
//              on new Hono() or an app a function returns, chained or not,
//              with the prefix of app.route('/prefix', sub) and basePath.
//   middleware app.use(fn) of Express and Hono, addHook and a route's own
//              preHandler and the like in Fastify: they run on requests, so
//              what they do costs every one of them.
//   Workers    the fetch of a module's default export, Bun.serve and
//              Deno.serve; no method or route.
//   node:http  http.createServer(fn) and https.createServer(opts, fn); no
//              method or route.
//   Next.js    the GET, POST, ... exports of app/**/route.{js,ts}, with the
//              route from the folders; the default export of pages/api/**,
//              with no method.
// A project adds others, or names those Erlang cannot see, in
// erlang.config.json (the brief):
//   { "handlers": [{ "file": "src/worker.js", "function": "handle",
//                    "method": "POST", "route": "/jobs" }] }
//
// Reachability: a handler's function, every function it calls or passes on
// that resolves to a declaration in the project, and so on, up to
// MAX_REACH calls deep. Code inside a reachable function is reachable.

import { ts, relOf } from './program.js';
import { unwrap, declOf, origin, isLib, nameOf } from './resolve.js';
import { perFile } from './isolate.js';
import { unreadPackages } from './left-out.js';

const VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'all']);
const NEXT_VERBS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const CHAINS = new Set([...VERBS, 'use', 'on', 'route', 'mount', 'basePath', 'onError', 'notFound', 'openapi']);
const AUTH_LIB = /^(?:better-auth|@better-auth|next-auth|@auth)(?:\/|$)/;
// Fastify's calls that give the same app back.
const SAME_APP = new Set([...VERBS, 'route', 'register', 'after', 'addHook', 'decorate', 'decorateRequest', 'decorateReply', 'addSchema', 'addContentTypeParser', 'setErrorHandler', 'setNotFoundHandler', 'setValidatorCompiler', 'setSerializerCompiler', 'withTypeProvider']);
const APP_TYPE = { Hono: 'hono', OpenAPIHono: 'hono', FastifyInstance: 'fastify' };
const HOOKS = ['onRequest', 'preParsing', 'preValidation', 'preHandler', 'preSerialization', 'onSend'];
const PLUGIN_PARAM = /^(app|fastify|server|instance|router|api)$/;
const MAX_REACH = 8;

const isFunction = (n) => !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n));

// The function an expression names: inline, declared, or a variable holding one.
export function functionOf(cx, e) {
  e = unwrap(e);
  if (!e) return null;
  if (isFunction(e)) return e;
  if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) return null;
  const r = declOf(cx, ts.isIdentifier(e) ? e : e.name);
  const d = r?.decl;
  if (!d) return null;
  if (isFunction(d)) return d;
  if ((ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d) || ts.isPropertyDeclaration(d)) && d.initializer && isFunction(unwrap(d.initializer))) return unwrap(d.initializer);
  return null;
}

// The functions an argument hands over: itself, what a wrapper is given
// (asyncHandler(fn)), a method bound to its object, each of a list.
export function functionsOf(cx, e, depth = 0) {
  e = unwrap(e);
  if (!e || depth > 3) return [];
  const fn = functionOf(cx, e);
  if (fn) return [fn];
  if (ts.isArrayLiteralExpression(e)) return e.elements.flatMap((x) => functionsOf(cx, x, depth + 1));
  if (ts.isSpreadElement(e)) return functionsOf(cx, e.expression, depth + 1);
  if (ts.isIdentifier(e)) { const d = declOf(cx, e)?.decl; return d && ts.isVariableDeclaration(d) && d.initializer ? functionsOf(cx, d.initializer, depth + 1) : []; }
  if (!ts.isCallExpression(e)) return [];
  const callee = unwrap(e.expression);
  if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'bind') return functionsOf(cx, callee.expression, depth + 1);
  return e.arguments.flatMap((a) => functionsOf(cx, a, depth + 1));
}
// The expressions a function returns itself, not in a function inside it.
function returned(fn) {
  if (!fn?.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const out = [];
  const visit = (n) => { if (ts.isFunctionLike(n)) return; if (ts.isReturnStatement(n) && n.expression) out.push(n.expression); ts.forEachChild(n, visit); };
  ts.forEachChild(fn.body, visit);
  return out;
}

// handlers: [{ fn, framework, endpoint?, label, file }]; reach(node) gives
// the handlers whose requests run the code at node; requestParam(decl)
// whether a parameter is a handler's request, requestPart(decl, name) whether
// that property of it came with the request; notes for brief entries that
// name nothing.
export function findHandlers(cx, rels, gaps, brief = []) {
  const calls = [];
  const imports = new Set();
  for (const rel of rels) {
    perFile(gaps, rel, () => {
      const visit = (n) => {
        if (ts.isCallExpression(n)) calls.push(n);
        if (ts.isImportDeclaration(n) && ts.isStringLiteralLike(n.moduleSpecifier)) imports.add(n.moduleSpecifier.text);
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'require' && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) imports.add(n.arguments[0].text);
        ts.forEachChild(n, visit);
      };
      visit(cx.sourceFile(rel));
      unreadPackages(cx.sourceFile(rel));
    });
  }
  const handlers = [];
  // What answers a route and is no function of the app's own.
  const answering = [];
  const add = (fn, framework, method, route, how) => {
    if (!fn || handlers.some((h) => h.fn === fn && h.method === method && h.route === route)) return;
    const endpoint = method && route ? { method, route } : undefined;
    handlers.push({ fn, framework, endpoint, label: endpoint ? `${method} ${route}` : how, file: relOf(fn.getSourceFile().fileName) });
  };

  // What kind of app an expression is: { kind, prefix } or null.
  const appOf = (e, depth = 0) => {
    e = unwrap(e);
    if (!e || depth > 4) return null;
    if (ts.isCallExpression(e)) {
      const o = origin(cx, e.expression);
      if (isLib(o, 'express') || isLib(o, 'express', 'Router') || (o.k === 'import' && o.module === 'express' && o.path.join('.') === 'Router')) return { kind: 'express', prefix: '' };
      if (isLib(o, 'fastify') || (o.k === 'import' && o.module === 'fastify' && ['fastify', 'Fastify'].includes(o.path.join('.')))) return { kind: 'fastify', prefix: '' };
      const callee = unwrap(e.expression);
      if (ts.isPropertyAccessExpression(callee) && CHAINS.has(callee.name.text)) {
        const app = appOf(callee.expression, depth);
        const path = callee.name.text === 'basePath' ? unwrap(e.arguments[0]) : null;
        if (app?.kind === 'hono') return path && ts.isStringLiteralLike(path) ? { ...app, prefix: app.prefix + path.text.replace(/\/$/, '') } : app;
      }
      if (ts.isPropertyAccessExpression(callee) && SAME_APP.has(callee.name.text)) { const app = appOf(callee.expression, depth); if (app?.kind === 'fastify') return app; }
      for (const r of returned(functionOf(cx, callee))) { const app = appOf(r, depth + 1); if (app) return app; }
      return null;
    }
    if (ts.isNewExpression(e)) {
      const o = origin(cx, e.expression);
      return o.k === 'import' && (/^hono(?:\/|$)/.test(o.module) && o.path.at(-1) === 'Hono' || o.module === '@hono/zod-openapi' && o.path.at(-1) === 'OpenAPIHono') ? { kind: 'hono', prefix: '' } : null;
    }
    if (!ts.isIdentifier(e)) return null;
    const d = declOf(cx, e)?.decl;
    if (!d) return null;
    if (ts.isVariableDeclaration(d) && d.initializer) {
      const app = appOf(d.initializer, depth + 1);
      return app?.kind === 'express' ? { ...app, prefix: mountPrefix(d) } : app?.kind === 'hono' ? { ...app, prefix: routePrefix(d, depth) + app.prefix } : app;
    }
    if (ts.isParameter(d) && d.type && ts.isTypeReferenceNode(d.type)) {
      const kind = APP_TYPE[d.type.typeName.getText()];
      if (kind === 'hono') return { kind, prefix: '' };
    }
    if (ts.isParameter(d) && isFunction(d.parent) && d.parent.parameters[0] === d) {
      const reg = registration(d.parent, depth);
      if (reg) return reg;
      if (d.type && ts.isTypeReferenceNode(d.type) && APP_TYPE[d.type.typeName.getText()] === 'fastify') return { kind: 'fastify', prefix: '' };
      if (ts.isIdentifier(d.name) && PLUGIN_PARAM.test(d.name.text)) {
        if (imports.has('fastify')) return { kind: 'fastify', prefix: '' };
        if (imports.has('express')) return { kind: 'express', prefix: '' };
      }
    }
    return null;
  };
  // A Fastify plugin: fn passed to app.register(fn, { prefix }).
  const registration = (fn, depth) => {
    for (const c of calls) {
      const callee = unwrap(c.expression);
      if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'register' || functionOf(cx, c.arguments[0]) !== fn) continue;
      const parent = appOf(callee.expression, depth + 1);
      if (parent?.kind !== 'fastify') continue;
      return { kind: 'fastify', prefix: parent.prefix + literalProp(c.arguments[1], 'prefix') };
    }
    return null;
  };
  // An Express router mounted with app.use('/prefix', router).
  const mountPrefix = (decl) => {
    const sym = cx.checker.getSymbolAtLocation(decl.name);
    for (const c of calls) {
      const callee = unwrap(c.expression);
      if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'use' || c.arguments.length < 2) continue;
      const path = unwrap(c.arguments[0]);
      if (!ts.isStringLiteralLike(path)) continue;
      for (const a of c.arguments.slice(1).map(unwrap)) {
        if (!ts.isIdentifier(a)) continue;
        const target = cx.checker.getSymbolAtLocation(a);
        const s = target && target.flags & ts.SymbolFlags.Alias ? cx.checker.getAliasedSymbol(target) : target;
        if (s === sym) return path.text.replace(/\/$/, '');
      }
    }
    return '';
  };
  // The declaration an app's chain of calls starts, as in
  // export const users = new Hono().get(...).
  const declaredBy = (e) => {
    let n = e;
    while (n.parent && (ts.isPropertyAccessExpression(n.parent) || ts.isCallExpression(n.parent) && n.parent.expression === n || ts.isParenthesizedExpression(n.parent) || ts.isAsExpression(n.parent))) n = n.parent;
    return n.parent && (ts.isVariableDeclaration(n.parent) || ts.isExportAssignment(n.parent)) ? n.parent : null;
  };
  // A Hono app mounted with parent.route('/prefix', app).
  const routePrefix = (decl, depth) => {
    const sym = decl.name && ts.isIdentifier(decl.name) ? cx.checker.getSymbolAtLocation(decl.name) : decl.symbol;
    for (const c of calls) {
      const callee = unwrap(c.expression);
      if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'route' || c.arguments.length !== 2) continue;
      const [path, sub] = c.arguments.map(unwrap);
      if (!ts.isStringLiteralLike(path) || !ts.isIdentifier(sub)) continue;
      const target = cx.checker.getSymbolAtLocation(sub);
      if ((target && target.flags & ts.SymbolFlags.Alias ? cx.checker.getAliasedSymbol(target) : target) !== sym) continue;
      const parent = depth < 4 ? appOf(callee.expression, depth + 1) : null;
      return (parent?.prefix ?? '') + path.text.replace(/\/$/, '');
    }
    return '';
  };
  const literalProp = (obj, key) => {
    obj = unwrap(obj);
    if (!obj || !ts.isObjectLiteralExpression(obj)) return '';
    for (const p of obj.properties) if (ts.isPropertyAssignment(p) && nameOf(p.name) === key && ts.isStringLiteralLike(unwrap(p.initializer))) return unwrap(p.initializer).text.replace(/\/$/, '');
    return '';
  };
  // A path as text: written out, or put together from constants. A part that
  // is not known stands as a parameter of its name.
  const pathOf = (e, depth = 0) => {
    e = unwrap(e);
    if (!e || depth > 4) return null;
    if (ts.isStringLiteralLike(e)) return e.text;
    const part = (x) => pathOf(x, depth + 1) ?? `:${x.getText().replace(/\W+/g, '_')}`;
    if (ts.isTemplateExpression(e)) { const t = e.head.text + e.templateSpans.map((s) => part(s.expression) + s.literal.text).join(''); return t.startsWith(':') ? `/${t}` : t; }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) { const t = part(e.left) + part(e.right); return t.startsWith(':') ? `/${t}` : t; }
    const d = ts.isIdentifier(e) ? declOf(cx, e)?.decl : null;
    return d && ts.isVariableDeclaration(d) && d.parent.flags & ts.NodeFlags.Const && d.initializer ? pathOf(d.initializer, depth + 1) : null;
  };
  const routedApp = (recv) => {
    const app = appOf(recv);
    const decl = app?.kind === 'hono' && !ts.isIdentifier(unwrap(recv)) ? declaredBy(recv) : null;
    return decl ? { ...app, prefix: routePrefix(decl, 0) + app.prefix } : app;
  };
  const join = (prefix, path) => (`${prefix}${path === '/' && prefix ? '' : path}` || '/');

  // The hooks written in a route's options.
  const hooksIn = (obj) => {
    for (const p of obj.properties) if (ts.isPropertyAssignment(p) && HOOKS.includes(nameOf(p.name))) for (const f of functionsOf(cx, p.initializer)) add(f, 'fastify', null, null, `the Fastify ${nameOf(p.name)} hook`);
  };

  // The functions an auth library is given: it runs them while it answers a
  // request, through a handler that is its own.
  const givenTo = (e, how, depth = 0) => {
    e = unwrap(e);
    if (!e || depth > 8) return;
    if (isFunction(e)) return void add(e, 'auth', null, null, how);
    if (ts.isObjectLiteralExpression(e)) for (const p of e.properties) { if (ts.isMethodDeclaration(p)) add(p, 'auth', null, null, how); else givenTo(ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? cx.checker.getShorthandAssignmentValueSymbol(p)?.valueDeclaration?.initializer : p.expression, how, depth + 1); }
    if (ts.isArrayLiteralExpression(e)) for (const x of e.elements) givenTo(ts.isSpreadElement(x) ? x.expression : x, how, depth + 1);
    if (ts.isConditionalExpression(e)) for (const x of [e.whenTrue, e.whenFalse]) givenTo(x, how, depth + 1);
    if (ts.isCallExpression(e) && AUTH_LIB.test(origin(cx, e.expression).module ?? '')) for (const a of e.arguments) givenTo(a, how, depth + 1);
    if (ts.isIdentifier(e)) { const d = declOf(cx, e)?.decl; if (d && ts.isFunctionDeclaration(d)) add(d, 'auth', null, null, how); else if (d && ts.isVariableDeclaration(d)) givenTo(d.initializer, how, depth + 1); }
  };

  for (const c of calls) {
    const callee = unwrap(c.expression);
    const lib = ts.isIdentifier(callee) ? origin(cx, callee) : null;
    if (lib?.k === 'import' && (lib.module === 'better-auth' && lib.path.at(-1) === 'betterAuth' || lib.module === 'next-auth')) for (const a of c.arguments) givenTo(a, `a callback of ${lib.module}`);
    if (!ts.isPropertyAccessExpression(callee)) continue;
    const name = callee.name.text;
    if (name === 'serve' && ts.isIdentifier(unwrap(callee.expression)) && ['Bun', 'Deno'].includes(unwrap(callee.expression).text)) {
      for (const a of c.arguments) {
        const obj = unwrap(a);
        if (!ts.isObjectLiteralExpression(obj)) { add(functionOf(cx, a), 'fetch', null, null, 'the server\'s fetch handler'); continue; }
        for (const p of obj.properties) if (nameOf(p.name) === 'fetch') add(ts.isMethodDeclaration(p) ? p : functionOf(cx, p.initializer ?? p.name), 'fetch', null, null, 'the server\'s fetch handler');
      }
      continue;
    }
    if (name === 'addHook' && c.arguments[0] && HOOKS.includes(unwrap(c.arguments[0]).text) && routedApp(callee.expression)?.kind === 'fastify') {
      for (const f of functionsOf(cx, c.arguments[1])) add(f, 'fastify', null, null, `the Fastify ${unwrap(c.arguments[0]).text} hook`);
      continue;
    }
    if (name === 'use' && c.arguments.length) {
      const app = routedApp(callee.expression);
      if (app?.kind === 'express' || app?.kind === 'hono') for (const a of c.arguments) if (!appOf(a) && answering.push(a)) for (const f of functionsOf(cx, a)) if (f.parameters.length < 4) add(f, app.kind, null, null, `${app.kind === 'hono' ? 'a Hono' : 'an Express'} middleware`);
      continue;
    }
    if (name === 'on' && c.arguments.length > 2 && routedApp(callee.expression)?.kind === 'hono') {
      const app = routedApp(callee.expression);
      const texts = (e) => (ts.isArrayLiteralExpression(unwrap(e)) ? [...unwrap(e).elements] : [e]).map(unwrap).filter(ts.isStringLiteralLike).map((t) => t.text);
      for (const a of c.arguments.slice(2)) for (const f of functionsOf(cx, a)) for (const m of texts(c.arguments[0])) for (const p of texts(c.arguments[1])) add(f, 'hono', m.toUpperCase(), join(app.prefix, p), null);
      continue;
    }
    if (name === 'openapi' && routedApp(callee.expression)?.kind === 'hono') {
      const app = routedApp(callee.expression);
      let def = unwrap(c.arguments[0]);
      if (def && ts.isIdentifier(def)) { const d = declOf(cx, def)?.decl; def = d && ts.isVariableDeclaration(d) ? unwrap(d.initializer) : null; }
      if (def && ts.isCallExpression(def)) def = unwrap(def.arguments[0]);
      const text = (k) => { const v = def && ts.isObjectLiteralExpression(def) ? unwrap(def.properties.find((p) => ts.isPropertyAssignment(p) && nameOf(p.name) === k)?.initializer) : null; return v && ts.isStringLiteralLike(v) ? v.text : null; };
      const [m, path] = [text('method'), text('path')];
      for (const f of functionsOf(cx, c.arguments[1])) add(f, 'hono', m?.toUpperCase() ?? null, path ? join(app.prefix, path.replace(/\{(\w+)\}/g, ':$1')) : null, 'a Hono route');
      continue;
    }
    // http.createServer(fn), https.createServer(opts, fn)
    if (name === 'createServer') {
      const o = origin(cx, callee);
      if (o.k === 'import' && ['http', 'https', 'node:http', 'node:https', 'http2', 'node:http2'].includes(o.module)) {
        add(functionOf(cx, c.arguments.at(-1)), 'node:http', null, null, `the ${o.module.replace(/^node:/, '')} request handler`);
      }
      continue;
    }
    // app.route({ method, url, handler }) (Fastify)
    if (name === 'route' && c.arguments.length === 1 && ts.isObjectLiteralExpression(unwrap(c.arguments[0]))) {
      const app = routedApp(callee.expression);
      if (app?.kind !== 'fastify') continue;
      const obj = unwrap(c.arguments[0]);
      const prop = (k) => obj.properties.find((p) => ts.isPropertyAssignment(p) && nameOf(p.name) === k)?.initializer;
      const url = unwrap(prop('url') ?? prop('path'));
      const methods = unwrap(prop('method'));
      const list = methods && ts.isStringLiteralLike(methods) ? [methods.text] : methods && ts.isArrayLiteralExpression(methods) ? methods.elements.map(unwrap).filter(ts.isStringLiteralLike).map((m) => m.text) : [];
      const fn = functionOf(cx, prop('handler'));
      hooksIn(obj);
      for (const m of list.length ? list : [null]) add(fn, 'fastify', m?.toUpperCase() ?? null, url && ts.isStringLiteralLike(url) ? join(app.prefix, url.text) : null, 'a Fastify route');
      continue;
    }
    if (!VERBS.has(name)) continue;
    // router.route('/path').get(fn) (Express)
    const recv = unwrap(callee.expression);
    let app, path, fns;
    if (ts.isCallExpression(recv) && ts.isPropertyAccessExpression(unwrap(recv.expression)) && unwrap(recv.expression).name.text === 'route' && recv.arguments[0] && ts.isStringLiteralLike(unwrap(recv.arguments[0]))) {
      app = routedApp(unwrap(recv.expression).expression);
      path = unwrap(recv.arguments[0]).text;
      fns = c.arguments;
    } else {
      const first = unwrap(c.arguments[0]);
      const known = pathOf(first);
      const bare = first && known === null ? routedApp(recv) : null;
      if (bare?.kind === 'hono' && !(c.arguments.length > 1 && !functionsOf(cx, first).length)) { for (const a of c.arguments) for (const f of functionsOf(cx, a)) add(f, 'hono', name === 'all' ? null : name.toUpperCase(), bare.prefix || '/', 'a Hono route'); continue; }
      if (!first || known === null && c.arguments.length < 2 || known !== null && !/^[/*]/.test(known)) continue;
      app = routedApp(recv);
      path = known ?? `/:${first.getText().replace(/\W+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'path'}`;
      fns = c.arguments.slice(1);
    }
    if (!app) continue;
    const method = name === 'all' ? null : name.toUpperCase();
    const route = join(app.prefix, path);
    if (app.kind === 'fastify') {
      // app.get(path, [options,] handler); the options may carry the handler.
      const last = fns.at(-1);
      let fn = functionOf(cx, last);
      if (!fn && last && ts.isObjectLiteralExpression(unwrap(last))) fn = functionOf(cx, unwrap(last).properties.find((p) => ts.isPropertyAssignment(p) && nameOf(p.name) === 'handler')?.initializer);
      for (const a of fns) if (ts.isObjectLiteralExpression(unwrap(a))) hooksIn(unwrap(a));
      add(fn ?? functionsOf(cx, last)[0], 'fastify', method, route, `a Fastify route for ${route}`);
    } else {
      answering.push(...fns);
      for (const a of fns) for (const f of functionsOf(cx, a)) add(f, app.kind, method, route, `${app.kind === 'hono' ? 'a Hono' : 'an Express'} route for ${route}`);
    }
  }

  // A Worker: export default { fetch(request, env, ctx) { ... } }.
  for (const rel of rels) {
    perFile(gaps, rel, () => {
      for (const st of cx.sourceFile(rel).statements) {
        if (!ts.isExportAssignment(st) || st.isExportEquals) continue;
        let obj = unwrap(st.expression);
        if (ts.isIdentifier(obj)) { const d = declOf(cx, obj)?.decl; obj = d && ts.isVariableDeclaration(d) ? unwrap(d.initializer) : null; }
        if (!obj || !ts.isObjectLiteralExpression(obj)) continue;
        for (const p of obj.properties) if (p.name && nameOf(p.name) === 'fetch') add(ts.isMethodDeclaration(p) ? p : functionOf(cx, p.initializer ?? p.name), 'fetch', null, null, "the Worker's fetch handler");
      }
    });
  }

  // Next.js route files and pages API routes.
  for (const rel of rels) {
    const appRoute = rel.match(/(?:^|\/)app\/(.*?)\/?route\.[cm]?[jt]sx?$/);
    const pagesApi = rel.match(/(?:^|\/)pages\/(api(?:\/.*)?)\.[cm]?[jt]sx?$/);
    if (!appRoute && !pagesApi) continue;
    perFile(gaps, rel, () => {
      const sf = cx.sourceFile(rel);
      const route = appRoute ? nextRoute(appRoute[1]) : nextRoute(pagesApi[1].replace(/\/index$/, ''));
      for (const st of sf.statements) {
        const exported = ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        const isDefault = ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
        if (appRoute && exported && ts.isFunctionDeclaration(st) && st.name && NEXT_VERBS.has(st.name.text)) add(st, 'next', st.name.text, route, null);
        if (appRoute && exported && ts.isVariableStatement(st)) {
          const verb = (n) => (ts.isIdentifier(n) ? NEXT_VERBS.has(n.text) : n.elements.some((x) => ts.isBindingElement(x) && verb(x.name)));
          for (const d of st.declarationList.declarations) if (d.initializer && verb(d.name)) answering.push(d.initializer);
          for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && NEXT_VERBS.has(d.name.text)) for (const f of functionsOf(cx, d.initializer)) add(f, 'next', d.name.text, route, null);
        }
        // export { handler as GET }
        if (appRoute && ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
          for (const x of st.exportClause.elements) {
            if (!NEXT_VERBS.has(x.name.text)) continue;
            const s = cx.checker.getExportSpecifierLocalTargetSymbol(x);
            const d = (s && s.flags & ts.SymbolFlags.Alias ? cx.checker.getAliasedSymbol(s) : s)?.valueDeclaration;
            for (const f of !d ? [] : isFunction(d) ? [d] : ts.isVariableDeclaration(d) ? functionsOf(cx, d.initializer) : []) add(f, 'next', x.name.text, route, null);
          }
        }
        if (pagesApi && isDefault && ts.isFunctionDeclaration(st)) add(st, 'next', null, null, `the Next.js API route ${route}`);
        if (pagesApi && ts.isExportAssignment(st) && !st.isExportEquals) answering.push(st.expression);
        if (pagesApi && ts.isExportAssignment(st) && !st.isExportEquals) for (const f of functionsOf(cx, st.expression)) add(f, 'next', null, null, `the Next.js API route ${route}`);
      }
    });
  }

  // What Next.js renders on the server for a visit, and its server actions.
  const rendered = new Set();
  for (const rel of rels) {
    perFile(gaps, rel, () => {
      for (const { fn, label } of nextStarts(cx, rel)) {
        const before = handlers.length;
        add(fn, 'next', null, null, label);
        if (handlers.length > before) rendered.add(handlers.at(-1));
      }
    });
  }

  // The brief: handlers named in erlang.config.json.
  const notes = [];
  for (const b of brief) {
    const sf = rels.includes(b.file) ? cx.sourceFile(b.file) : null;
    let fn = null;
    if (sf) {
      const visit = (n) => {
        if (fn) return;
        if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name && nameOf(n.name) === b.function) fn = n;
        else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === b.function && isFunction(unwrap(n.initializer))) fn = unwrap(n.initializer);
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    if (!fn) { notes.push(`erlang.config.json: handler ${b.function} in ${b.file} matches nothing`); continue; }
    add(fn, 'brief', b.method ?? null, b.route ?? null, `${b.function} (erlang.config.json)`);
  }

  const reached = reachFrom(cx, handlers.filter((h) => !rendered.has(h)).map((h) => [h.fn, h]));
  // A component of the browser's is no part of what a page costs the server.
  for (const [fn, by] of reachFrom(cx, [...rendered].map((h) => [h.fn, h]), (fn) => !isClient(fn.getSourceFile()))) reached.set(fn, new Set([...(reached.get(fn) ?? []), ...by]));
  const reach = (node) => runBy(node, reached);
  const runBy = (node, runs) => {
    const out = new Set();
    for (let n = node; n; n = n.parent) {
      if (runs.has(n)) for (const h of runs.get(n)) out.add(h);
      const by = ts.isFunctionLike(n) && n.parent;
      if (by && (ts.isCallExpression(by) || ts.isNewExpression(by)) && ON_A_CLOCK.test(by.expression.getText())) break;
    }
    return [...out];
  };
  const requestParam = (decl) => ts.isParameter(decl) && handlers.some((h) => h.fn.parameters?.[0] === decl);
  // Hono's one parameter holds more than the request: the bindings and what
  // middleware set are the app's own.
  const requestPart = (decl, name) => !handlers.some((h) => h.framework === 'hono' && h.fn.parameters?.[0] === decl) || name === 'req';
  let handed = null;
  const handedOver = (node) => {
    handed ??= reachFrom(cx, handedTo(cx, handlers, answering).map((fn) => [fn, fn]));
    return runBy(node, handed).length > 0;
  };
  return { handlers, reach, handedOver, requestParam, requestPart, notes };
}

// The functions the app hands to code outside it that is given a request, or
// that answers a route by itself: that code runs them while the request waits.
// Code that is never given one, such as a queue's worker, is not among them.
function handedTo(cx, handlers, answering) {
  const out = new Set();
  const seen = new Set();
  const given = (e) => {
    e = unwrap(e);
    if (!e || seen.has(e)) return;
    seen.add(e);
    if (isFunction(e)) { out.add(e); return; }
    if (ts.isObjectLiteralExpression(e)) {
      for (const p of e.properties) {
        if (isFunction(p)) out.add(p);
        else if (ts.isShorthandPropertyAssignment(p)) named(p.name, cx.checker.getShorthandAssignmentValueSymbol(p)?.valueDeclaration);
        else given(p.initializer ?? p.expression);
      }
    } else if (ts.isArrayLiteralExpression(e)) e.elements.forEach(given);
    else if (ts.isSpreadElement(e) || ts.isAwaitExpression(e) || ts.isPropertyAccessExpression(e)) given(e.expression);
    else if (ts.isConditionalExpression(e)) { given(e.whenTrue); given(e.whenFalse); }
    else if (ts.isBinaryExpression(e)) { given(e.left); given(e.right); }
    else if (ts.isIdentifier(e)) named(e);
    else if ((ts.isCallExpression(e) || ts.isNewExpression(e)) && !ON_A_CLOCK.test(e.expression.getText())) {
      const own = functionOf(cx, e.expression);
      if (own) returned(own).forEach(given);
      else given(e.expression);
      (e.arguments ?? []).forEach(given);
    }
  };
  const named = (name, decl = declOf(cx, name)?.decl) => {
    if (!decl) return;
    if (isFunction(decl)) out.add(decl);
    else if (ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name)) given(decl.initializer);
  };
  answering.filter((e) => !functionOf(cx, e)).forEach(given);
  for (const { fn } of handlers) {
    const request = fn.parameters?.[0];
    if (!fn.body || !request || !ts.isIdentifier(request.name)) continue;
    const visit = (n) => {
      if (ts.isCallExpression(n) && !functionOf(cx, n.expression) && n.arguments.some((a) => ts.isIdentifier(unwrap(a)) && declOf(cx, unwrap(a))?.decl === request)) given(n);
      ts.forEachChild(n, visit);
    };
    visit(fn.body);
  }
  return [...out];
}

export const isClient = (sf) => sf.statements.some((st) => ts.isExpressionStatement(st) && ts.isStringLiteralLike(st.expression) && st.expression.text === 'use client');

// The functions of a file that Next.js runs for a visit: the page or layout,
// its metadata, getServerSideProps, and every export of a 'use server' file.
function nextStarts(cx, rel) {
  const app = /(?:^|\/)app\/(?:.*\/)?(?:page|layout|template|default|not-found)\.[jt]sx?$/.test(rel);
  const pages = /(?:^|\/)pages\/(?!api\/).*\.[jt]sx?$/.test(rel);
  const sf = cx.sourceFile(rel);
  const actions = sf.statements.some((st) => ts.isExpressionStatement(st) && ts.isStringLiteralLike(st.expression) && st.expression.text === 'use server');
  if (!app && !pages && !actions || isClient(sf)) return [];
  const page = `the page ${nextRoute(rel.replace(/^.*?(?:^|\/)(?:app|pages)\//, '').replace(/(?:^|\/)[^/]*$/, pages ? `/${rel.split('/').at(-1).replace(/\.[jt]sx?$/, '').replace(/^index$/, '')}` : ''))}`;
  const out = [];
  const has = (st, kind) => ts.canHaveModifiers(st) && !!ts.getModifiers(st)?.some((m) => m.kind === kind);
  const named = (n) => actions || app && n === 'generateMetadata' || pages && n === 'getServerSideProps';
  const labelOf = (n) => (actions ? `the server action ${n}` : page);
  for (const st of sf.statements) {
    if (ts.isExportAssignment(st)) { if (app) for (const fn of functionsOf(cx, st.expression)) out.push({ fn, label: page }); continue; }
    if (!has(st, ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isFunctionDeclaration(st)) { if (app && has(st, ts.SyntaxKind.DefaultKeyword) || named(st.name?.text)) out.push({ fn: st, label: labelOf(st.name?.text ?? 'default') }); } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && named(d.name.text)) for (const fn of functionsOf(cx, d.initializer)) out.push({ fn, label: labelOf(d.name.text) });
    }
  }
  return out;
}

const ON_A_CLOCK = /^(?:setInterval|(?:cron|nodeCron|schedule|scheduler)\.(?:schedule|scheduleJob|every)|CronJob|(?:new )?Cron|scheduleJob)$/;
// The functions some code can run: a Map of each to the starts that reach it.
// starts: [[fn, what it stands for]]; enters(fn) may keep a function out.
export function reachFrom(cx, starts, enters = () => true) {
  const reached = new Map();
  const queue = starts.map(([fn, h]) => [fn, h, 0]);
  const mark = (fn, h, depth) => {
    if (!enters(fn)) return;
    if (!reached.has(fn)) reached.set(fn, new Set());
    const set = reached.get(fn);
    if (set.has(h)) return;
    set.add(h);
    if (depth < MAX_REACH) queue.push([fn, h, depth]);
  };
  for (const [fn, h] of starts) { if (!reached.has(fn)) reached.set(fn, new Set()); reached.get(fn).add(h); }
  while (queue.length) {
    const [fn, h, depth] = queue.shift();
    const visit = (n) => {
      // A clock runs what it is given, and not the request that sets it.
      if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && ON_A_CLOCK.test(n.expression.getText())) return;
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
        const callee = functionOf(cx, n.expression);
        if (callee) mark(callee, h, depth + 1);
        for (const a of n.arguments ?? []) { const f = ts.isIdentifier(unwrap(a)) ? functionOf(cx, a) : null; if (f) mark(f, h, depth + 1); }
      }
      if (ts.isJsxOpeningLikeElement(n)) { const f = functionOf(cx, n.tagName); if (f) mark(f, h, depth + 1); }
      ts.forEachChild(n, visit);
    };
    if (fn.body) visit(fn.body);
  }
  return reached;
}

// app/(shop)/orders/[id]/ -> /orders/:id; [...slug] and [[...slug]] -> :slug*
function nextRoute(dir) {
  const parts = dir.split('/').filter((p) => p && !/^\(.*\)$/.test(p) && !p.startsWith('@'));
  return `/${parts.map((p) => p.replace(/^\[\[?\.\.\.(.+?)\]\]?$/, ':$1*').replace(/^\[(.+)\]$/, ':$1')).join('/')}`;
}
