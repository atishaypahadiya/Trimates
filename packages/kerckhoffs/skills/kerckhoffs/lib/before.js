// What stands before a route: each middleware, hook, guard and helper on the
// way that can turn a caller away, with its place. It is for the words of a
// report alone. What keeps a report back is a proof, in lib/proofs.js and
// lib/app/judge.js, and nothing here is one: that a guard stands there does
// not show that it holds, or for which record.

import { closing, isName, isPunct, parts, source } from './js.js';
import { callsIn, follower } from './follow.js';
import { expressRoutes } from './handlers.js';
import { LIMIT_NAME } from './limits.js';
import { authMiddleware, jsFiles, readJs, routesIn } from './routes.js';
import { refusals, refusedAt } from './app/judge.js';
import { apps } from './app/index.js';
import { nestOf } from './nest.js';
import { currentScan } from './scope.js';
import { OwnThrows, runsThere, settledError } from './own-throws.js';
import { comesFrom, forgetRead, HIDDEN, holdsOwn, letsThrough } from './lets-through.js';

const AWAY = [401, 403, 429];
const HARMLESS = new Set(['cors', 'helmet', 'logger', 'secureHeaders', 'prettyJSON', 'compress', 'etag', 'timing', 'requestId']);
const GUARDISH = /auth|guard|admin|moderator|\bmod\b|isMod|role|permission|require|ensure|protect|verify|signed|logged_?in|session|owner|access|allow/i;
const NAMES_CALLER = /^[\w.?!]*\b(?:user|session|caller|viewer|actor|current_?user|user_?id|account)\b[\w.?!]*$/i;
const NO_GUARD = /error|cors|helmet|json|urlencoded|static|morgan|logger|compress|cookie_?parser|body|csrf|validate|schema|upload|multer|(?:^|\.|express_?)session(?:Type|Options|Store|Config)?$|initialize/i;
const COUNTERS = /^(?:express-rate-limit|express-slow-down|rate-limiter-flexible|hono-rate-limiter|@fastify\/rate-limit|@nestjs\/throttler|@upstash\/ratelimit)$/;
const SIGN_INS = /^(?:express-jwt|express-oauth2-jwt-bearer|express-openid-connect|express-basic-auth|passport|@clerk\/.+|connect-ensure-login|hono\/(?:jwt|bearer-auth|basic-auth)|@fastify\/(?:jwt|auth|bearer-auth|basic-auth))$/;

const shown = (text) => { const one = text.replace(/\s+/g, ' ').replace(/ as [\w.<>]+$/, '').trim(); return one.length <= 60 && !/=>|\bfunction\b/.test(one) ? one : null; };

// app.use('*', authThrottle()): what the line itself calls it, where it puts one thing there.
function writtenAs(node) {
  const put = (node?.arguments ?? []).filter((a) => !/Literal$/.test(a.type));
  const at = put.length === 1 ? put[0].type === 'CallExpression' ? put[0].callee : put[0] : null;
  const dotted = (n) => (n?.type === 'Identifier' ? n.name : n?.type === 'MemberExpression' && !n.computed && dotted(n.object) ? `${dotted(n.object)}.${n.property.name}` : null);
  return dotted(at);
}

// A Hono or Fastify route: what the trace saw answer 401, 403 or 429, laid to
// the middleware it is in.
function inApp(r) {
  const { trace } = r;
  const inside = (fn, { file, line }) => fn?.k === 'fn' && (fn.mod?.file ?? fn.file) === file && fn.node.loc.start.line <= line && line <= fn.node.loc.end.line;
  const fns = (h) => (h?.k === 'any' ? h.alts.flatMap((a) => fns(a.v)) : [h]);
  const seen = new Map();
  for (const q of refusals(trace)) if ((AWAY.includes(q.status) || q.status === 404) && q.e.file) seen.set(`${q.e.file}:${q.e.line}:${q.status}`, { file: q.e.file, line: q.e.line, status: q.status });
  const out = [];
  for (const { e, own } of trace.chain ?? []) {
    if (own) break;
    const mine = [...seen].filter(([, p]) => fns(e.handler).some((h) => inside(h, p)));
    for (const [k] of mine) seen.delete(k);
    const name = e.handler?.name && e.handler.name !== 'null' && !/^\W/.test(e.handler.name) ? e.handler.name : writtenAs(e.node);
    const known = e.handler?.mw ?? null;
    if (mine.length) out.push({ name, file: e.file, line: e.line, answers: [...new Set(mine.map(([, p]) => p.status))], at: mine[0][1] });
    else if (!known && name && GUARDISH.test(name) && !NO_GUARD.test(name)) out.push({ name, file: e.file, line: e.line, answers: [] });
  }
  for (const p of new Map([...seen.values()].filter((q) => q.status !== 404).map((q) => [`${q.file} ${q.status}`, q])).values()) out.push({ name: 'a refusal', own: true, file: p.file, line: p.line, answers: [p.status], at: p });
  // A middleware of the project's own may say who is calling for an app that this one is mounted in by a way not seen
  // here, so only a way with none at all is known to turn nobody away.
  const bare = !trace.spent && !trace.opaque && !trace.cut && !trace.lost?.length && !r.unplaced && (trace.chain ?? []).every(({ e, own }) => own || HARMLESS.has(e.handler?.mw));
  return { list: out, bare };
}

// The same for a route that is read token by token.
const STATUS = { UNAUTHORIZED: 401, FORBIDDEN: 403, TOO_MANY_REQUESTS: 429, Unauthorized: 401, Forbidden: 403, UnauthorizedException: 401, ForbiddenException: 403, UnauthorizedError: 401, ForbiddenError: 403 };
function answersOf({ bodies }) {
  const out = new Set();
  for (const { ctx, range: [a, b] } of bodies) for (let k = a; k <= b; k++) {
    const t = ctx.tokens[k];
    const n = t.type === 'num' ? Number(t.value) : t.type === 'name' ? STATUS[t.value] : null;
    if (AWAY.includes(n)) out.add(n);
  }
  return [...out].sort();
}
// .unless({ path: [...] }): what is left out, as it is written there. Null where a part of it is not written out.
const A_KEY = /(['"`])(?=[^'"`\/]{12,}\1)(?=[^'"`]*\d)[^'"`]+\1/;
function leftOut({ ctx, range }) {
  const { tokens, text } = ctx;
  const calls = callsIn(tokens, ...range).filter((c) => c.name === 'unless' && c.args);
  if (calls.length !== 1) return null;
  const given = parts(tokens, ...calls[0].args);
  if (given.length !== 1 || !isPunct(tokens[given[0][0]], '{')) return null;
  const fields = parts(tokens, given[0][0], given[0][1]);
  const list = fields.find(([a]) => isName(tokens[a], 'path') && isPunct(tokens[a + 1], ':') && isPunct(tokens[a + 2], '['));
  if (!list || fields.length !== 1) return null;
  const said = parts(tokens, list[0] + 2, list[1]).map(([a, b]) => {
    const own = isPunct(tokens[a], '{') ? parts(tokens, a, b) : null;
    const url = own ? own.find(([k]) => isName(tokens[k], 'url') && isPunct(tokens[k + 1], ':')) : [a - 2, b];
    if (!url || own && own.some(([k]) => !isName(tokens[k], ['url', 'methods', 'method']))) return null;
    const at = url[0] + 2;
    // A name may hold anything, so only what is written out is told.
    if (tokens[at].type === 'name' || isPunct(tokens[at], '...')) return null;
    const ways = own?.find(([k]) => isName(tokens[k], ['methods', 'method']));
    const named = ways ? tokens.slice(ways[0] + 2, ways[1] + 1).filter((t) => t.type === 'str').map((t) => t.value) : [];
    return ways && !named.length ? null : `${named.length ? `${named.join(' and ')} ` : ''}${text.slice(tokens[at].start, tokens[url[1]].end)}`;
  });
  return said.length && said.every((q) => q && q.length <= 80 && !/\n/.test(q) && !A_KEY.test(q)) ? { file: ctx.file, line: tokens[list[0]].line, said } : null;
}
// Only a package that refuses each request without a token asks all the others: not one that is told to let them by,
// and not a function of the project that hands on by itself.
const ASKS_ALL = /^(?:express-jwt|express-oauth2-jwt-bearer)$/;
const holdsAll = (ctx, range, layer) => layer.packages.some((c) => ASKS_ALL.test(c.spec ?? '')) && ![{ ctx, range }, ...layer.bodies].some((q) => q.ctx.tokens.slice(q.range[0], q.range[1] + 1).some((t, k, all) => isName(t, ['credentialsRequired', 'authRequired', 'getToken']) || isName(t, 'next') && isPunct(all[k + 1], '(')));
// Where a layer answers 429, when that stands in one place.
function counted({ bodies }) {
  const at = bodies.flatMap(({ ctx, range: [a, b] }) => ctx.tokens.slice(a, b + 1).filter((t) => t.type === 'num' && Number(t.value) === 429).map((t) => ({ file: ctx.file, line: t.line })));
  return at.length === 1 ? at[0] : null;
}
const HOLDS = ', and a limit stands before it.';
const MORE_LIMIT = 'See whether the limit that stands there is few enough, and whether it counts for each account as well as for each address. Where it is, change nothing. Where it is not, tighten that one rather than adding another.';
function layerOf(follow, ctx, range) {
  const t = ctx.tokens[range[0]];
  // The path that the others are put on, and no middleware.
  if (t.type !== 'name' && !isPunct(t, '[') && !isPunct(t, '...')) return null;
  const layer = follow.layer(ctx, range);
  const name = shown(source(ctx.text, ctx.tokens, ...range));
  const at = { name, file: ctx.file, line: t.line };
  const head = name?.split('(')[0] ?? '';
  if (NO_GUARD.test(head)) return null;
  // express-unless, which the sign-ins for Express carry.
  const leaving = [{ ctx, range }, ...layer.bodies].filter((q) => callsIn(q.ctx.tokens, q.range[0], q.range[1]).some((c) => c.name === 'unless'));
  const some = leaving.length ? { some: true, out: leaving.length === 1 && holdsAll(ctx, range, layer) ? leftOut(leaving[0]) : null } : {};
  const pack = layer.packages.find((c) => c.spec && (COUNTERS.test(c.spec) || SIGN_INS.test(c.spec)));
  if (pack) return { ...at, ...some, answers: [COUNTERS.test(pack.spec) ? 429 : 401] };
  const answers = answersOf(layer);
  if (answers.length) return { ...at, ...some, answers, ...(answers.includes(429) ? { limit: counted(layer) } : {}) };
  return GUARDISH.test(head) || authMiddleware(head) || LIMIT_NAME.test(head) && !/size|body/i.test(head) ? { ...at, ...(layer.bodies.some((q) => callsIn(q.ctx.tokens, q.range[0], q.range[1]).some((c) => c.name === 'redirect')) ? { sends: true } : {}), answers: [] } : null;
}
// Nest answers 403 for a guard that gives back false.
function answersOfGuard(follow, found) {
  if (found?.length !== 1) return null;
  const [{ ctx, range: [a, b] }] = found;
  const body = ctx.tokens.slice(a, b + 1);
  if (!body.some((t) => isName(t, 'canActivate'))) return null;
  const got = new Set(answersOf(follow.reach(ctx, [a, b])));
  if (body.some((t, k) => isName(t, 'return') && isName(body[k + 1], 'false'))) got.add(403);
  return got.size ? [...got].sort() : null;
}
// @Authz('users:write') on a method of a controller: the right that its guards ask for, as it is written there.
const MARKS = /auth|perm|role|scope|access|polic|abilit|grant/i;
function decoratorsAt({ tokens }, r) {
  let k = tokens.findIndex((t) => t.line === r.line && isPunct(t, '@'));
  if (k < 0) return [];
  const one = (i) => (isPunct(tokens[i], '@') && tokens[i + 1]?.type === 'name' ? isPunct(tokens[i + 2], '(') ? [i, closing(tokens, i + 2)] : [i, i + 1] : null);
  const all = [];
  for (let d = one(k); d && d[1] > 0; d = one(d[1] + 1)) all.push(d);
  for (let i = k - 1; i > 0;) { let a = i; if (isPunct(tokens[i], ')')) { for (let n = 0; a > 0; a--) { if (isPunct(tokens[a], ')')) n++; else if (isPunct(tokens[a], '(') && !--n) break; } a--; } if (!isPunct(tokens[a - 1], '@')) break; all.unshift([a - 1, i]); i = a - 2; }
  return all;
}
function marksOn(follow, r) {
  const read = readJs(follow.root, r.file, []);
  if (!read) return [];
  const { tokens, text } = read;
  return decoratorsAt(read, r).filter(([a, b]) => MARKS.test(tokens[a + 1].value) && !/^Api/.test(tokens[a + 1].value) && tokens.slice(a + 3, b).some((t) => t.type === 'str') && tokens.slice(a + 3, b).every((t) => t.type === 'str' || isPunct(t, ',') || isPunct(t, '[') || isPunct(t, ']')))
    .map(([a, b]) => ({ text: shown(source(text, tokens, a, b)), line: tokens[a].line })).filter((m) => m.text && !A_KEY.test(m.text));
}
// The numbers @Throttle gives a route, as they are written, and whom it counts by. A guard that is not seen to be
// Nest's own, or made from it, may never read them.
function throttleOf(follow, r, g) {
  const read = readJs(follow.root, r.file, []);
  const at = read && decoratorsAt(read, r).find(([a]) => isName(read.tokens[a + 1], 'Throttle'));
  if (!at) return '';
  const { tokens, text } = read;
  const value = (key) => {
    const k = tokens.findIndex((t, i) => i > at[0] && i < at[1] && isName(t, key) && isPunct(tokens[i + 1], ':'));
    if (k < 0) return null;
    let end = k + 2;
    for (let depth = 0; end < at[1]; end++) { if (['(', '[', '{'].some((p) => isPunct(tokens[end], p))) depth++; else if ([')', ']', '}'].some((p) => isPunct(tokens[end], p)) && --depth < 0 || !depth && isPunct(tokens[end], ',')) break; }
    return source(text, tokens, k + 2, end - 1);
  };
  const [limit, ttl] = ['limit', 'ttl'].map((k) => { const v = value(k); return v && shown(v); });
  if (!limit || !ttl) return '';
  // Somebody else's code: a long one is not searched.
  const tracker = (value('getTracker') ?? '').trim();
  const by = tracker.length <= 300 ? /(?:\breturn|=>) ?([\w$.?!]+) ?;? ?\}?$/.exec(tracker.replace(/\s+/g, ' '))?.[1] : null;
  const made = g.name === 'ThrottlerGuard' || (r.classes?.get(g.name) ?? []).some(({ ctx, range: [a] }) => isName(ctx.tokens[a - 1], 'ThrottlerGuard') || ctx.tokens.slice(Math.max(0, a - 8), a).some((t, i, l) => isName(t, 'extends') && isName(l[i + 1], 'ThrottlerGuard')));
  const off = jsFiles(follow.root).flatMap((f) => { const q = readJs(follow.root, f, []); const k = q?.tokens.some((t) => isName(t, 'ThrottlerModule')) ? q.tokens.findIndex((t, i) => isName(t, 'skipIf') && (isPunct(q.tokens[i + 1], ':') || isPunct(q.tokens[i + 1], '('))) : -1; return k < 0 ? [] : [`${f}:${q.tokens[k].line}`]; })[0];
  return ` (@Throttle at line ${tokens[at[0]].line} gives the route \`limit: ${limit}\` and \`ttl: ${ttl}\`${by ? `, counted by \`${by}\`` : ''}${made ? '' : `, and ${g.name} was not seen to read that`}${off ? `; skipIf at ${off} can turn it off` : ''})`;
}
// Whether one of the guards before a route reads what the route is marked with: a mark that none reads holds nobody back.
const readsMarks = (follow, r) => (r.stands ?? []).some((g) => (r.classes?.get(g.name) ?? []).some(({ ctx, range: [a, b] }) => [...follow.reach(ctx, [a, b]).bodies, { ctx, range: [a, b] }].some((q) => q.ctx.tokens.slice(q.range[0], q.range[1] + 1).some((t) => isName(t, ['getAllAndOverride', 'getAllAndMerge', 'getMetadata', 'Reflector']) || isName(t, 'reflector')))));
function inTokens(follow, { r, ctx, home, uses }, before) {
  const out = [];
  if (r.kind === 'nest') for (const g of r.stands ?? []) out.push({ name: g.name, file: r.file, line: r.line, note: g.limit ? throttleOf(follow, r, g) : '', answers: g.limit ? [429] : answersOfGuard(follow, r.classes?.get(g.name)) ?? (g.is === 'caller' || g.is === 'key' ? [401] : []), guard: true });
  if (!r.kind) {
    const { tokens } = home;
    for (const u of uses.filter((q) => q.call < r.call && (q.path === null || r.path === q.path || r.path.startsWith(q.path.endsWith('/') ? q.path : `${q.path}/`)) && isName(tokens[r.call], tokens[q.call].value))) for (const range of parts(tokens, u.call + 3, callEnd(tokens, u.call + 3)).slice(u.path === null ? 0 : 1)) out.push(layerOf(follow, home, range));
    for (const range of (r.args ?? []).slice(0, -1)) out.push(layerOf(follow, home, range));
    const mounted = follow.mounts(home.file);
    // Mounted twice, only what stands before both is before the route.
    const fronts = mounted.map((m) => m.layers.map((range) => layerOf(follow, m.ctx, range)).filter(Boolean));
    if (fronts.length) out.unshift(...fronts[0].filter((g) => fronts.every((f) => f.some((q) => q.name === g.name))));
  }
  // userMayEdit(id, req.user): one of the project's own, handed the caller and something else, that throws or refuses.
  const h = r.handler;
  if (h?.from >= 0) for (const c of callsIn(ctx.tokens, h.from, h.to)) {
    const line = ctx.tokens[c.at].line;
    const given = c.args ? parts(ctx.tokens, ...c.args).map(([a, b]) => NAMES_CALLER.test(source(ctx.text, ctx.tokens, a, b))) : [];
    if (before !== null && line >= before || !given.includes(true) || !given.includes(false)) continue;
    const def = follow.target(ctx, c);
    if (!def?.range) continue;
    const answers = answersOf(follow.reach(def.ctx, def.range, def.within ?? null));
    if (answers.length) out.push({ name: `${c.chain.join('.')}()`, file: ctx.file, line, answers, helper: true });
  }
  return { list: out.filter(Boolean), bare: false, ...(r.kind === 'nest' ? { marks: marksOn(follow, r), file: r.file, asked: readsMarks(follow, r) } : {}) };
}
const callEnd = (tokens, open) => { let depth = 0; for (let k = open; k < tokens.length; k++) { if (['(', '[', '{'].some((p) => isPunct(tokens[k], p))) depth++; else if ([')', ']', '}'].some((p) => isPunct(tokens[k], p)) && --depth === 0) return k; } return tokens.length - 1; };

const byScan = new WeakMap();
function tokenRoutes(root) {
  const scan = currentScan();
  if (scan && byScan.has(scan)) return byScan.get(scan);
  const follow = follower(root);
  const all = [];
  const classes = new Map();
  for (const file of jsFiles(root)) {
    let read;
    try { read = readJs(root, file, []); } catch { continue; }
    if (!read) continue;
    const ctx = follow.at(file);
    if (!ctx) continue;
    ctx.tokens.forEach((t, k) => {
      if (!isName(t, 'class') || ctx.tokens[k + 1]?.type !== 'name' || isPunct(ctx.tokens[k - 1], '.')) return;
      const open = ctx.tokens.findIndex((q, i) => i > k && isPunct(q, '{'));
      if (open > 0) classes.set(ctx.tokens[k + 1].value, [...classes.get(ctx.tokens[k + 1].value) ?? [], { ctx, range: [open, callEnd(ctx.tokens, open)] }]);
    });
    const { routes, uses } = routesIn(file, ctx.text, ctx.tokens);
    for (const w of expressRoutes(follow, ctx, routes)) if (!w.other) all.push({ ...w, home: ctx, uses });
  }
  const out = { follow, all, classes };
  if (scan) byScan.set(scan, out);
  return out;
}

// What stands before the route of a finding: { list, bare }, or null where the
// route was not found. bare: nothing but middleware known to ask nobody who they are.
export function standsBefore(root, { method, route }, places) {
  const files = new Set(places.map((p) => p.file));
  const mine = (list, fileOf) => list.find((r) => fileOf(r).some((f) => files.has(f))) ?? (list.length === 1 ? list[0] : null);
  const like = (r) => r.path === route && (r.method === method || r.method === 'ALL');
  const followed = mine(apps(root).routes.filter((r) => like(r) && r.trace), (r) => [r.file]);
  if (followed) return inApp(followed);
  const { follow, all, classes } = tokenRoutes(root);
  // Its address has what other files mount it under, so the lines of its handler say which it is.
  const holds = ({ r, ctx }) => r.handler?.from >= 0 && (r.method === method || r.method === 'ALL') && places.some((p) => p.file === ctx.file && ctx.tokens[r.handler.from]?.line <= p.line && p.line <= ctx.tokens[r.handler.to]?.line);
  const nest = nestOf(root).routes;
  const guarded = [...nest.values?.() ?? nest].find((n) => n.path === route && n.method === method);
  if (guarded) return inTokens(follow, { r: { kind: 'nest', file: guarded.file, line: guarded.line, stands: guarded.stands, classes }, ctx: null, home: null, uses: [] }, null);
  const w = all.find(holds) ?? mine(all.filter(({ r }) => like(r)), (q) => [q.home.file, q.ctx.file]);
  return w ? inTokens(follow, w, places.find((p) => p.file === w.ctx.file && w.r.handler && p.line > w.ctx.tokens[w.r.handler.from]?.line)?.line ?? null) : null;
}

const WHO = new Set(['object-ownership', 'unauthenticated-write', 'unauthenticated-read', 'client-derived-value', 'mass-assignment', 'flow-order', 'route-callers']);
const HOW_OFTEN = new Set(['auth-rate-limit', 'costly-unlimited']);
const said = (g) => `${g.name ? `${g.guard || g.own ? g.name : g.name.replace(/^(\w[\w.]*)$/, '$1()')} (${g.file}:${g.line})` : `a middleware (${g.file}:${g.line})`}${g.answers.length ? `, which ${g.some ? 'leaves some requests out and ' : ''}can answer ${g.answers.join(' and ')}` : g.sends ? ', which can send a caller on to another page' : ''}${g.note ?? ''}`;
const ASIDE = ' This is not counted as a problem:';
const NO_LIMIT = / This is not counted as a problem: all that the app runs before it was read and holds no limit,.*$/;
const MAY_STAND = 'a check of who is calling may stand in front in a way this reader does not follow';
// One router in two apps, and only one of them asks who is calling: which of the two is open is the thing to look at.
function inTwoApps(root, f) {
  const ends = f.where.endpoints ?? [];
  if (!f.kerckhoffs?.byHand || f.detection.includes('live') || ends.length !== 1 || !(WHO.has(f.check) || f.check === 'csrf') || f.check === 'route-callers') return;
  const files = new Set((f.where.locations ?? []).map((p) => p.file));
  const all = apps(root).routes.filter((r) => r.path === ends[0].route && (r.method === ends[0].method || r.method === 'ALL') && r.trace);
  const r = all.find((q) => files.has(q.file)) ?? (all.length === 1 ? all[0] : null);
  if (!r?.also?.length) return;
  const each = [...new Map([r, ...r.also].filter((q) => q.core?.file).map((q) => [`${q.core.file}:${q.core.line}`, refusedAt(q.trace)])).entries()];
  const open = each.find(([, at]) => !at);
  const shut = each.find(([, at]) => at);
  if (!open || !shut) return;
  const i = f.message.indexOf(ASIDE);
  const text = ` The route hangs in more than one app: in the one at ${shut[0]} ${shut[1]}, and in the one at ${open[0]} nothing was seen to refuse a request. See what stands in front of that one.`;
  f.message = i < 0 ? `${f.message}${text}` : `${f.message.slice(0, i)}${text}${f.message.slice(i)}`;
  const { fix } = f.kerckhoffs;
  if (/^unauthenticated-/.test(f.check) && fix?.note && /(?:^|: )Authenticate first/.test(fix.note)) fix.note = `See who can send a request to the app at ${open[0]}. Where a stranger can, put the same check there that the app at ${shut[0]} has. Where none can, change nothing.`;
  return true;
}
const REFUSES = /([^\s(]+\.\w+):(\d+)\)? (?:can answer|answers) 40[13]\b/;
const ASKS = { csrf: 'see whether that asks where the request comes from', 'client-derived-value': 'see whether that asks who may choose the value' };
const lines = (ways) => `${ways.length > 1 ? 'lines' : 'line'} ${ways.map((w) => w.line).join(' and ').replace(/ and (?=.* and )/g, ', ')}`;
// The ways on that come after the refusal are held by it, and what is left to look at is the others, or where the
// name it turns on is filled.
function pastIt({ ways, from }, asks, source = '') {
  const held = ways.filter((w) => w.after);
  const past = ways.filter((w) => !w.after);
  const first = `${past.length ? `what goes on at ${lines(held)} comes` : ways.length > 1 ? `every way on (${lines(held)}) comes` : `the only way on (${lines(held)}) comes`} after that`;
  if (past.length) return { says: `${first}. It also lets a request on at ${past.slice(0, 3).map((w) => `line ${w.line}${w.where ? `, where ${w.where}` : ''}`).join(', and at ')}${past.length > 3 ? ` and ${past.length - 3} other places` : ''}, without that question: ${asks ?? 'see that no stranger gets there'}`, open: 'who gets on without that question was not judged' };
  return { says: `${first}${from ? source ? `.${source.slice(0, -1)}` : `. \`${from.name}\` is filled at line ${from.line}` : ''}: ${asks ?? (from ? 'see that a stranger cannot fill it' : 'see that a stranger cannot pass that')}`, open: from ? source ? `whether a stranger can fill \`${from.name}\` was not judged` : `where \`${from.name}\` comes from was not followed to its start` : 'what a request has to have to pass it was not judged' };
}
function whatItTurnsOn(root, f) {
  if (!f.kerckhoffs?.byHand || f.detection.includes('live') || !(WHO.has(f.check) || f.check === 'csrf') || f.check === 'route-callers') return;
  const i = f.message.indexOf(ASIDE);
  const m = REFUSES.exec(i < 0 ? f.message : f.message.slice(0, i));
  const it = m && letsThrough(root, m[1], Number(m[2]));
  if (!it || !it.cond && !it.on.length && !it.hidden) return;
  const where = it.on.length ? `it lets a request on at ${it.on.length > 3 ? `line ${it.on[0]} and ${it.on.length - 1} other places` : it.on.map((l) => `line ${l}`).join(' and ')}` : null;
  const placed = it.cond && it.ways.some((w) => w.after) ? pastIt(it, ASKS[f.check], it.from ? comesFrom(root, m[1], Number(m[2]), it.from.name) : '') : null;
  const text = placed ? ` At ${m[1]}:${m[2]} a request is refused where \`${it.cond}\`, and ${placed.says}.` : ` At ${m[1]}:${m[2]} a request is refused ${it.cond ? `where \`${it.cond}\`${where ? `, and ${where}` : ''}` : `, and ${where}`}: ${ASKS[f.check] ?? 'see that no stranger gets past that'}.`.replace('refused ,', 'refused,').replace('refused, and null', 'refused').concat(it.hidden ? ` Of what it asks there, ${HIDDEN}.` : '');
  f.message = (i < 0 ? `${f.message}${text}` : `${f.message.slice(0, i)}${text}${f.message.slice(i)}`).replace(' See that nobody gets to the change without it.', '');
  if (placed) f.message = f.message.replace(', and whether it keeps every stranger from the change was not settled', '').replace('the check that stands before it was not judged', placed.open);
  // A check is there: to ask for another would send its reader the wrong way.
  const { fix } = f.kerckhoffs;
  if (/^unauthenticated-/.test(f.check) && fix?.note && /(?:^|: )Authenticate first/.test(fix.note)) fix.note = `Look at ${m[1]}:${m[2]}${it.on.length ? ` and at ${it.on.length > 3 ? 'every line there that lets a request on' : it.on.map((l) => `line ${l}`).join(' and ')}` : ''}. Where a stranger gets past, close that way in the check itself. Where none does, change nothing.`;
}
export function nameGuards(root, findings) {
  forgetRead();
  for (const f of findings) if (!inTwoApps(root, f)) whatItTurnsOn(root, f);
  // What the function that may throw does with an error itself: what gets past that is what is left to see.
  const own = new OwnThrows(root, jsFiles(root));
  for (const f of findings) if (f.check === 'error-detail' && f.kerckhoffs?.byHand) {
    const settled = settledError(own, f);
    if (settled) {
      f.message = `${f.message.slice(0, f.message.indexOf(ASIDE))}${ASIDE} ${settled}. Nothing is to be changed for it.`;
      if (f.kerckhoffs.fix?.note) f.kerckhoffs.fix.note = 'Change nothing here as long as those texts are ones a caller may read. Where a call of a database or a library is added there, answer with a message of your own.';
      continue;
    }
    f.message = f.message.replace(/(the error may come from (?:[\w$]+\.)*([\w$]+)\(\) \(line (\d+)\)(.*?))(, and what it says then was not followed)/, (all, head, name, line, rest, tail) => {
      const other = / of (\S+)$/.exec(rest)?.[1];
      const runs = runsThere(own, other ?? f.where.locations[0].file, Number(line), name);
      const held = runs === false ? '' : holdsOwn(root, jsFiles(root), name);
      return `${head}${tail}${held && runs === null ? held.replace(' (', ' (one function of this project has that name: ') : held}`;
    });
  }
  for (const f of findings) {
    const kind = WHO.has(f.check) ? 'who' : HOW_OFTEN.has(f.check) ? 'often' : null;
    const ends = f.where.endpoints ?? [];
    if (!kind || !ends.length || f.detection.includes('live')) continue;
    const places = f.where.locations ?? [];
    const found = ends.slice(0, 60).map((e, k) => standsBefore(root, e, ends.length > 1 && places.length === ends.length ? [places[k]] : places));
    // A list of many routes names what stands before those that were found again.
    const here = found.filter(Boolean);
    if (!here.length) continue;
    const of = (w) => w.list.filter((g) => (kind === 'often' ? g.answers.includes(429) || !g.answers.length && LIMIT_NAME.test(g.name ?? '') : g.answers.some((s) => s !== 429) || !g.answers.length && !LIMIT_NAME.test(g.name ?? '')))
      .map((g) => (kind === 'often' ? { ...g, answers: g.answers.filter((s) => s === 429) } : { ...g, answers: g.answers.filter((s) => s !== 429) }));
    const key = (g) => `${g.name}|${g.file}:${g.line}`;
    const all = here.map(of);
    const times = new Map();
    for (const l of all) for (const g of new Map(l.map((q) => [key(q), q])).values()) times.set(key(g), { ...g, times: (times.get(key(g))?.times ?? 0) + 1 });
    // Of many routes, what stands before most of them.
    const common = [...times.values()].filter((g) => g.times * 2 > ends.length);
    // What stands nearest to the handler says most of this route, and what was seen to refuse more than a name.
    const fresh = common.toReversed().sort((a, b) => !b.helper - !a.helper && (b.helper ? 1 : -1) || !a.answers.length - !b.answers.length).filter((g) => !f.message.includes(g.name && !g.own ? g.name.split('(')[0] : `${g.file}:${g.line}`) && !(g.at && f.message.includes(`${g.at.file}:${g.at.line}`)));
    const put = (text) => { const i = f.message.indexOf(ASIDE); f.message = i < 0 ? `${f.message}${text}` : `${f.message.slice(0, i)}${text}${f.message.slice(i)}`; };
    if (fresh.length) {
      if (kind === 'often' && fresh.some((g) => g.answers.includes(429))) {
        const was = f.message;
        f.message = f.message.replace(/, and no rate limit was found (?:in front of it or in what it runs|before that)\. With none,.*?(?:say what the limits are|in a day)\./s, HOLDS);
        if (f.message !== was && f.kerckhoffs.fix?.note) f.kerckhoffs.fix.note = MORE_LIMIT;
      }
      if (kind === 'often') f.message = f.message.replace(/ and no rate limit was found (?:in front of it or in what it runs|before that)\. With none,/, ' and whether what limits it is enough was not settled. Without a limit,').replace(NO_LIMIT, ' This is not counted as a problem: how many requests the limit lets by, and whom it counts them for, was not judged.');
      f.message = f.message.replace(/ and never compares what it reaches at (\S+) with the signed-in caller: if it belongs/, (_, at) => `, and no check that what it reaches at ${at} is the caller's own was recognised. If it belongs`);
      // Shutting out whoever a role lets in is no mend.
      if (kind === 'who' && /^\S.*reaches it\. Scope the query to the caller/s.test(f.message)) f.message = f.message.replace('reaches it. Scope the query to the caller', 'reaches it: then scope the query to the caller').replace(/(and answer 404 when nothing matches\.)(?! If it is there for a role)/, '$1 If it is there for a role, or for everyone who is signed in, nothing is to be changed.');
      // An owner in the query would shut out the staff that the route is for.
      if (kind === 'who' && f.check === 'object-ownership' && f.message.includes('If it is there for a role') && /^Add the owner to the query/.test(f.kerckhoffs.fix?.note ?? '')) f.kerckhoffs.fix.note = `Where the record is there for a role, or for everyone who is signed in, change nothing. Where it belongs to one user: a${f.kerckhoffs.fix.note.slice(1)}`;
      const more = fresh.length - 3;
      const [only] = fresh;
      if (fresh.length === 1 && only.out) {
        const { file, line, said: each } = only.out;
        const some = ends.length > 1;
        put(` Before ${some ? (only.times === ends.length ? 'all of them' : `${only.times} of them`) : 'it'} stands ${said({ ...only, some: false })}. It leaves out ${each.length > 8 ? `${each.slice(0, 8).join(', ')} and ${each.length - 8} more` : each.join(', ')} (${file}:${line}), and asks every other request for a sign-in: see whether ${some ? 'one of these routes' : 'this route'} is among them and is not meant for everyone.`);
        if (some) f.message = f.message.replace(/^(Check by hand: )?For (\d+ routes?) it could not be told whether a stranger is turned away:/, (_, c) => `${c ?? ''}${only.times === ends.length ? 'These' : 'Most of these'} ${ends.length} routes ask for a sign-in, save for what a list leaves out:`);
        continue;
      }
      put(` Before ${ends.length === 1 ? 'it' : (([least, most]) => (least === most ? `${most === ends.length ? 'all' : most} of them` : 'most of them'))([Math.min(...fresh.map((g) => g.times)), Math.max(...fresh.map((g) => g.times))])} ${fresh.length > 1 ? 'stand' : 'stands'} ${fresh.slice(0, 3).map(said).join('; ')}${more > 0 ? `; and ${more} more` : ''}: see ${kind === 'often' ? 'how many requests it lets by and whom it counts them for' : `whom ${fresh.length > 1 ? 'each of them' : 'it'} turns away`}.`);
      const held = kind === 'often' ? fresh.find((g) => g.note && !g.note.includes('was not seen to read that')) : null;
      if (held && f.kerckhoffs.fix?.note) {
        const off = /skipIf at (\S+) can turn it off/.exec(held.note)?.[1];
        f.kerckhoffs.fix.note = `The route has a limit of its own. ${off ? `See at ${off} that it is on where this is hosted. ` : ''}Where its numbers are meant, change nothing. Where they are not, change them in @Throttle rather than adding another limit.`;
      }
      const g429 = kind === 'often' ? fresh.find((g) => g.answers.includes(429)) : null;
      const where = g429 && (g429.limit ?? g429.at ?? (g429.own ? g429 : null));
      const turnsOn = where ? letsThrough(root, where.file, where.line) : null;
      if (turnsOn?.hidden) put(` Of what is asked at ${where.file}:${where.line}, ${HIDDEN}.`);
      if (turnsOn?.cond) {
        const { set } = turnsOn;
        const open = [!turnsOn.ends && 'it does not leave there, so what comes after it runs all the same', set?.alone && `nothing else in that file is called on \`${set.name}\`: see that a wrong try is added to it`, set?.header && `a client can write ${set.header} itself, and each new value has a fresh allowance where no proxy writes over it`].filter(Boolean);
        put(` It answers 429 where \`${turnsOn.cond}\` (${where.file}:${where.line})${set ? `. It goes by ${set.said.join(', ')} (line ${set.line})${set.by ? `, and is asked with ${set.by}` : ''}` : ''}.${open.length ? ` ${open.map((q) => q[0].toUpperCase() + q.slice(1)).join('. ')}.` : ''}`);
        if (set) {
          f.message = f.message.replace(/: see how many requests it lets by and whom it counts them for\./, '.').replace('how many requests the limit lets by, and whom it counts them for, was not judged', open.length ? 'whether the limit holds was not settled' : 'whether these numbers are meant is not said in the code');
          if (f.kerckhoffs.fix?.note === MORE_LIMIT) f.kerckhoffs.fix.note = `${open.length ? 'Mend first what is said of the limit that stands there. ' : ''}Where its numbers are meant, change nothing. Where they are not, change them at ${where.file}:${set.line} rather than adding another limit.`;
        }
      }
      const marks = kind === 'who' && ends.length === 1 ? here[0].marks ?? [] : [];
      if (marks.length) put(` The route is marked ${marks.map((m) => `${m.text} (${here[0].file}:${m.line})`).join(' and ')}${here[0].asked ? ': see who is given that' : ', and no guard before it was seen to read that: see what does, since a mark by itself holds nobody back'}.`);
    } else if (f.check === 'unauthenticated-write' && !common.length && here.every((w) => w.bare && !w.list.length) && f.message.includes(MAY_STAND)) {
      f.message = f.message.replace(MAY_STAND, 'nothing in the code that was read stands before it and asks who is calling, and whether it is meant for everyone is not said there');
    }
  }
}
