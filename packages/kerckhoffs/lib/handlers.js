// The code a route really runs, where lib/routes.js finds none beside it: a
// controller in another file, a function behind asyncHandler(fn), one with
// typed parameters, router.route(path).post(fn), and a server action made by
// a function (export const save = signedIn(schema, async (data, user) => ...)).
// Not Hono or Fastify: lib/app/ reads those.

import { closing, isName, isPunct, parts } from './js.js';
import { callsIn, expressionEnd } from './follow.js';
import { fnAt, paramName, usesServer } from './next.js';
import { textsOf } from './guards.js';
import { projectOf } from './refs.js';
import { functionAt } from './routes.js';

const METHODS = { get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE', del: 'DELETE', all: 'ALL' };
const DEEP = 4;
const EXPRESS = /['"](?:express|express-promise-router|polka|restify|router)['"]/;
const OTHERS = /['"](?:fastify|hono(?:\/[\w/-]+)?|koa|@koa\/router|@hapi\/hapi|supertest)['"]/;

// The function that tokens a..b of a file give, or null where it was not found.
export function functionFrom(follow, ctx, [a, b], depth = 0) {
  const { tokens } = ctx;
  if (depth > DEEP) return null;
  const fn = fnAt(tokens, a);
  if (fn && fn.to + 1 <= b) return { ctx, params: fn.params, from: fn.from, to: fn.to, line: fn.line };
  const short = functionAt(tokens, a);
  if (short) return { ctx, params: short.params, from: short.from, to: short.to ?? b, line: short.line };
  // What lib/follow.js gives for a function: its parameters to its last brace.
  if (isPunct(tokens[a], '(') && isPunct(tokens[b], '}')) {
    const pe = closing(tokens, a);
    for (let k = pe + 1; pe > 0 && k < b; k++) if (isPunct(tokens[k], '{') && closing(tokens, k) === b) return { ctx, params: [a, pe], from: k + 1, to: b - 1, line: tokens[a].line };
  }
  const chain = [];
  let k = a;
  while (tokens[k]?.type === 'name' && k <= b) { chain.push(tokens[k].value); if (!isPunct(tokens[k + 1], '.')) break; k += 2; }
  if (!chain.length) return null;
  if (k === b) {
    const def = follow.target(ctx, { chain });
    return def?.range && !def.cls ? functionFrom(follow, def.ctx, def.range, depth + 1) : null;
  }
  if (!isPunct(tokens[k + 1], '(') || closing(tokens, k + 1) !== b) return null;
  // controller.save.bind(controller)
  if (chain.at(-1) === 'bind') { const def = follow.target(ctx, { chain: chain.slice(0, -1) }); return def?.range ? functionFrom(follow, def.ctx, def.range, depth + 1) : null; }
  const given = parts(tokens, k + 1, b);
  return given.length ? functionFrom(follow, ctx, given.at(-1), depth + 1) : null;
}

const named = (fn, n) => { const ps = isPunct(fn.ctx.tokens[fn.params[0]], '(') ? parts(fn.ctx.tokens, ...fn.params) : [[fn.params[0] + 1, fn.params[0] + 1]]; return ps[n] ? paramName(fn.ctx.tokens, ps[n]) : null; };

// router.route('/orders').get(list).post(guard, add): each verb as a route.
function chained(ctx) {
  const { tokens, file } = ctx;
  const out = [];
  for (const c of callsIn(tokens, 0, tokens.length - 1)) {
    if (c.name !== 'route' || c.chain.length !== 2) continue;
    const [first] = parts(tokens, ...c.args);
    if (!first || first[0] !== first[1] || tokens[first[0]].type !== 'str') continue;
    for (let k = c.args[1] + 1; isPunct(tokens[k], '.') && tokens[k + 1]?.type === 'name' && isPunct(tokens[k + 2], '(');) {
      const close = closing(tokens, k + 2);
      if (close < 0) break;
      const args = parts(tokens, k + 2, close);
      const method = METHODS[tokens[k + 1].value];
      if (method && args.length) out.push({ method, path: tokens[first[0]].value, file, line: tokens[k + 1].line, call: c.start, args, handler: null });
      k = close + 1;
    }
  }
  return out;
}

const nameOf = (tokens, [a, b]) => { let k = a; while (k < b && isPunct(tokens[k + 1], '.')) k += 2; return tokens[k]?.type === 'name' && (k === b || isPunct(tokens[k + 1], '(')) ? tokens[k].value : null; };

// Every file of a project is searched for this, and every file of it asks.
const EXPRESS_IN = new WeakMap();
function usesExpress(follow, project) {
  if (!EXPRESS_IN.has(follow)) EXPRESS_IN.set(follow, new Map());
  const known = EXPRESS_IN.get(follow);
  if (!known.has(project)) known.set(project, textsOf(follow, project).some(({ text }) => EXPRESS.test(text)));
  return known.get(project);
}

// Every route of an Express file with its handler found: [{ r, ctx }], ctx
// the file the handler is in. A route whose handler was not found has none.
// A Fastify or Hono route that lib/app/ left unread is not read here either,
// and is marked other.
export function expressRoutes(follow, ctx, routes) {
  const { tokens } = ctx;
  if (!usesExpress(follow, projectOf(follow.root, ctx.file) ?? '.') || OTHERS.test(ctx.text)) return routes.map((r) => ({ r, ctx, other: !r.kind }));
  const all = [...routes, ...chained(ctx).map((r) => ({ ...r, middleware: r.args.slice(0, -1).map((p) => ({ name: nameOf(tokens, p), line: tokens[p[0]].line, text: '' })) }))];
  return all.map((r) => {
    if (r.kind) return { r, ctx };
    const args = r.args ?? parts(tokens, r.call + 3, closing(tokens, r.call + 3)).slice(1);
    const last = args.at(-1);
    const fn = last && functionFrom(follow, ctx, last);
    if (!fn) return { r: { ...r, args }, ctx };
    return { r: { ...r, args, handler: { from: fn.from, to: fn.to, line: fn.line, name: r.handler?.name ?? null, req: named(fn, 0), res: named(fn, 1) } }, ctx: fn.ctx };
  });
}

// Where a route takes in a file with multer and keeps it, or -1: a layer such
// as upload.single('image'), or a call in the handler, where upload is not one
// that only holds the file in memory.
const TAKES = ['single', 'array', 'fields', 'any'];
export function keepsUpload(follow, ctx, r) {
  if (r.kind || !r.args) return -1;
  const { tokens } = ctx;
  const layers = r.args.slice(0, -1).map(([a, b]) => callsIn(tokens, a, b).find((q) => q.start === a && q.args[1] === b)).filter((c) => c && TAKES.includes(c.name) && c.chain.length === 2);
  // upload(req, res, (err) => ...), called in the handler.
  const called = r.handler && r.handler.from < r.args.at(-1)[1] && r.handler.from > r.args.at(-1)[0] ? callsIn(tokens, r.handler.from, r.handler.to).filter((c) => c.chain.length === 1 && isName(tokens[c.args[0] + 1], r.handler.req)) : [];
  for (const c of [...layers, ...called]) {
    const a = c.start;
    const def = follow.define(ctx, c.chain[0]);
    if (!def?.range || !isName(def.ctx.tokens[def.range[0]], 'multer')) continue;
    if (called.includes(c) && !def.ctx.tokens.slice(def.range[0], def.range[1] + 1).some((t) => isName(t, TAKES))) continue;
    const said = def.ctx.tokens.slice(def.range[0], def.range[1] + 1);
    const named = said.flatMap((t) => (t.type === 'name' ? [follow.define(def.ctx, t.value)] : [])).filter((d) => d?.range).flatMap((d) => d.ctx.tokens.slice(d.range[0], d.range[1] + 1));
    // No storage and no dest: multer holds it in memory too.
    if ([...said, ...named].some((t) => isName(t, 'memoryStorage')) || !said.some((t) => isName(t, ['storage', 'dest']))) continue;
    return a;
  }
  return -1;
}

// The server actions of a file that a function makes, each with what that
// function runs first: [{ r, layer, given }], given the names it is handed.
export function madeActions(follow, ctx) {
  const { tokens, file } = ctx;
  if (!usesServer(tokens)) return [];
  const out = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (['(', '[', '{'].some((p) => isPunct(tokens[i], p))) depth++;
    else if ([')', ']', '}'].some((p) => isPunct(tokens[i], p))) depth--;
    if (depth || !isName(tokens[i], 'export') || !isName(tokens[i + 1], 'const') || tokens[i + 2]?.type !== 'name') continue;
    let k = i + 3;
    while (k < tokens.length && !isPunct(tokens[k], '=') && !isPunct(tokens[k], ';')) k++;
    if (!isPunct(tokens[k], '=') || tokens[k + 1]?.type !== 'name' || isName(tokens[k + 1], ['async', 'function'])) continue;
    const end = expressionEnd(tokens, k + 1);
    const call = callsIn(tokens, k + 1, end).find((c) => c.args[1] === end);
    const last = call && parts(tokens, ...call.args).at(-1);
    const fn = last && functionFrom(follow, ctx, last);
    if (!fn || fn.ctx !== ctx) continue;
    const name = tokens[i + 2].value;
    const given = isPunct(tokens[fn.params[0]], '(') ? parts(tokens, ...fn.params) : [];
    const maker = tokens[k + 1].value;
    out.push({
      r: { kind: 'action', method: 'POST', path: `server action ${name} (${file})`, file, line: tokens[i].line, call: i, middleware: [], handler: { from: fn.from, to: fn.to, line: fn.line, name, req: named(fn, 0), res: null } },
      maker, given,
      layer: call.chain[0] === null ? null : ((def) => (def?.range ? follow.reach(def.ctx, def.range, def.within ?? null) : null))(follow.target(ctx, call.chain.length > 1 ? { chain: [maker] } : call)),
    });
  }
  return out;
}
