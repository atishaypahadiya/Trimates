// deny-by-default (AUZ-04): authentication applied by a list of protected
// path prefixes, so every route outside the list, including the next one
// anyone adds, starts open.
//
// Two shapes, per server file:
//   - auth middleware mounted on path prefixes (app.use('/api/orders',
//     requireUser), app.use('/api/account', requireUser)) with none
//     mounted on every path;
//   - an array of paths named as the protected ones (PROTECTED,
//     privateRoutes, securePaths, authPaths) tested in middleware
//     (.some, .includes, .find, .startsWith).
// Reported when at least one route in the file falls outside the list and
// has no auth of its own (middleware or a guard in its handler); the
// finding names the list and the routes that start open. The inverse, a
// short list of public paths in front of auth for everything else, is deny
// by default and not reported.
//
// Not seen: lists kept in another module, and routers mounted from other
// files.

import { notReadFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn, middlewareOf, authMiddleware, guardAt } from '../lib/routes.js';
import { closing, parts, isName, isPunct } from '../lib/js.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { joinsStaff, adds, shownBy, ownWrites, judgeApps, accesses, authAt, authIn, answers, dataOp, find, hasInput, signUp, signsIn, writes, PEOPLE, refusals, refusedAt } from '../lib/app/judge.js';
import { refusedIn } from '../lib/refusal.js';
import { alts, isStr, meetAll } from '../lib/app/values.js';
import { apps } from '../lib/app/index.js';
import { asked } from '../lib/app/left.js';
import { kept, quiet } from '../lib/app/quiet.js';
import { plain as plainPath } from '../lib/app/paths.js';
import { checked } from '../lib/extension.js';
import { saidPublic } from '../lib/word.js';
import { weigh } from '../lib/app/weigh.js';
import { byHand } from '../lib/by-hand.js';
import { proved } from '../lib/quiet.js';
import { follower } from '../lib/follow.js';
import { isRouter } from '../lib/guards.js';
import { acts, callerFor, everyPlace } from '../lib/proofs.js';
import { mountedFirst, servedBy } from '../lib/served.js';
import { means } from '../lib/said.js';
import { answersWith } from '../lib/sentences.js';

export const CHECK = 'deny-by-default';
const PROTECTED_NAME = /protect|private|secure|guarded|restricted|members|authed|auth(?:enticated)?(?:Routes|Paths|Prefixes)|requiresAuth|loginRequired/i;
const under = (path, prefix) => path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);

// const NAME = ['/a', '/b'] with a protected-sounding name, used in a test.
function protectedLists(tokens) {
  const out = [];
  for (let i = 0; i + 3 < tokens.length; i++) {
    if (!isName(tokens[i], ['const', 'let', 'var']) || tokens[i + 1]?.type !== 'name' || !isPunct(tokens[i + 2], '=') || !isPunct(tokens[i + 3], '[')) continue;
    const name = tokens[i + 1].value;
    if (!PROTECTED_NAME.test(name)) continue;
    const close = closing(tokens, i + 3);
    if (close < 0) continue;
    const items = parts(tokens, i + 3, close).map(([a, b]) => (a === b && tokens[a].type === 'str' ? tokens[a].value : null));
    if (!items.length || items.some((v) => v === null || !v.startsWith('/'))) continue;
    const tested = tokens.some((t, k) => isName(t, name) && isPunct(tokens[k + 1], '.') && isName(tokens[k + 2], ['some', 'includes', 'find', 'filter', 'indexOf']));
    if (tested) out.push({ name, prefixes: items, line: tokens[i].line, column: tokens[i].column });
  }
  return out;
}

// Paths meant for a caller nobody knows yet: a word counts where it says
// what the route is, not wherever it stands. /api/docs is the documentation,
// /api/docs/:id somebody's document, and /auth/users not a way in.
const FILES = /^(?:robots\.txt|favicon\.ico|sitemap[\w.-]*|manifest(?:\.\w+)?|\.well-known|docs?|reference|scalar|swagger[\w.-]*|openapi[\w.-]*|ui|assets|static|public|images?|css|js|fonts|llms(?:-full)?\.txt|(?:humans|security|ads|app-ads)\.txt)$/i;
const STATE = /^_?(?:up|heartbeat|health(?:z|-?checks?)?|livez|readyz|ready|live|status|ping|version|info|metrics|error|not-?found|csrf(?:-?token)?)$/i;
// These say how somebody signs in only beside a word for signing in.
const METHOD = /^(?:google|github|gitlab|discord|apple|microsoft|facebook|twitter|email|password|start|refresh|token)$/i;
const ENTRY = /^(?:log-?in|log-?out|sign-?in|sign-?up|sign-?out|register|auth|oauth2?|sso|saml|oidc|callback|otp|magic-?link|forgot-?password|reset-?password|verify[\w-]*|refresh|token|contact|waitlist|newsletter|subscribe|unsubscribe|google|github|gitlab|discord|apple|microsoft|facebook|twitter|email|password|start|authorize)$/i;
// select id, name, price from products. One column that is not on this list,
// or a star, and a person is asked. A name alone may be a patient's.
const ON_SHOW = /^(?:id|name|title|slug|sku|description|summary|image(?:_?url)?|categor(?:y|ies)|currency|(?:unit_?)?price(?:_?cents)?|published_?at)$/i;
const FOR_ALL = /price|slug|sku|published/i;
const catalogue = (op) => {
  const names = /\b(?:join|union)\b|\bfrom\b[^;]*,/i.test(op.sql ?? '') ? null : op.sql?.match(/^\s*select\s+([\w\s,.]+?)\s+from\s/i)?.[1].split(',').map((n) => n.trim().split('.').at(-1));
  return !!names && !PEOPLE.test(op.table ?? '') && names.every((n) => ON_SHOW.test(n)) && names.some((n) => FOR_ALL.test(n));
};
const isPublic = (path, method = 'GET', data = false, changes = false) => {
  const all = path.split('/').filter(Boolean);
  const fixed = all.filter((p) => !/^[:{*]/.test(p));
  const base = fixed.filter((p) => !/^(?:api|v\d+|rest|public-api)$/i.test(p));
  if (!base.length) return !all.some((p) => /^[:{]/.test(p));
  // The clients an OAuth server knows, the way a company signs in: settings,
  // where nothing of a sign-in is around them.
  const last = base.at(-1);
  if (/^(?:clients?|connections?|providers?|grants?|applications?|apps?|tokens|keys)$/i.test(last) && base.length > 1 && (data || changes)) return false;
  if (/^(?:sso|saml|oidc|oauth2?|webhooks)$/i.test(last) && base.length > 1 && /^(?:settings|admin|account|accounts|orgs?|organi[sz]ations?|teams?|workspaces?|projects?|developers?|integrations?)$/i.test(base.at(-2)) && (data || changes)) return false;
  const hooks = base.some((p) => /^(?:webhooks?|hooks?)$/i.test(p));
  // Whoever sends an event posts it; the rest manages the hooks.
  if (hooks && ['PUT', 'PATCH', 'DELETE'].includes(method)) return false;
  // GET /customers/contact is a list of people, not the form.
  if (data && method === 'GET' && /^(?:contact|waitlist|newsletter)$/i.test(base.at(-1))) return false;
  if (/^authorize$/i.test(base.at(-1)) && base.length > 1 && !base.slice(0, -1).some((p) => ENTRY.test(p) || /auth|oidc|sso|saml|connect/i.test(p))) return false;
  // /assets/:id read from the database is a record, whatever its name.
  if ((data && fixed.length !== all.length || changes) && FILES.test(all[0])) return false;
  if (hooks && method === 'GET' && !base.some((p) => /^callback$/i.test(p))) return false;
  if (base.some((p) => /^(?:webhooks?|hooks?|callback|oauth2?|\.well-known)$/i.test(p)) && !/\/[:{][^/]*\/webhooks?/i.test(path)) return true;
  if (METHOD.test(base.at(-1)) && base.length > 1 && !base.slice(0, -1).some((p) => ENTRY.test(p) || /^(?:login|session|verification|password)s?$/i.test(p))) return false;
  if (ENTRY.test(base.at(-1)) && !/\/[:{][^/]*\/[^:{]*$/.test(path)) return true;
  if (/^(?:docs?|reference|ui)$/i.test(all[0]) && fixed.length !== all.length && !all.some((p) => p.includes('*'))) return false;
  if (FILES.test(all[0]) || FILES.test(base[0]) && fixed.length === all.length && base.length === 1) return true;
  return base.every((p) => STATE.test(p) || /^(?:db|database|cache|redis)$/i.test(p)) && fixed.length === all.length;
};
// A route that gives nothing away: it refuses everyone, sends them on, or
// answers with what is written in the code.
const told = (w) => (!!w.env || !!w.recv?.env) && /PUBLIC|PUBLISHABLE/.test(w.name ?? '');
// The app's own files: Cloudflare's assets, or one read by a fixed name.
const files = (w) => w.k === 'x' && (/^ASSETS?$/i.test(w.name ?? '') && !!(w.env || w.recv?.env) || w.name === 'fetch' && files(w.recv ?? {}) || /^readFile(?:Sync)?$/.test(w.name ?? '') && isStr(w.args?.[0]) || ['process.uptime', 'uptime'].includes(w.name) && !w.args?.length);
// The year in the footer, and what a page is put together from.
const plain = (w) => told(w) || files(w) || w.file === true || w.name === 'Date' && !!w.always && !w.deps?.length;
const put = (w) => !!w.jsx || !!w.pure || /^get(?:Full)?(?:Year|Month|Date)$/.test(w.name ?? '');
const written = (v) => !v || !find(v, (w) => (w.k === 'x' || w.k === 'any') && !plain(w) && !put(w), plain);
// Records of the database, answered as they are.
const data = (trace) => answers(trace).some((e) => e.v.k === 'resp' && e.v.type === 'json' && !!find(e.v.body, (w) => w.k === 'x' && !!w.call && !!dataOp(w)));
// A generated client is seldom in the repository, and the table is named all the same.
const asksPeople = (trace) => trace.events.some((e) => e.own && !!e.v?.call && !dataOp(e.v) && !!e.v.recv?.recv && PEOPLE.test(e.v.recv.name ?? '') && /^(?:find|get|count|select|query)/i.test(e.v.name ?? ''));
// What is wrong to leave open whoever wrote it: a change, or a list of
// people. The rest of what is read may be a catalogue, and code does not say; nor
// does it where the path itself says public.
// What a middleware writes on every request says nothing of the route behind
// it; one mounted on a path of its own is a part of what stands there.
// Nor does a try that it counts, before it has asked or after it refused.
const fromCaller = (w) => ['body', 'param', 'query', 'form'].includes(w.src?.in);
const counts = ({ e, op }) => /^(?:put|set|setex|incr|incrby|expire)$/i.test(op?.verb ?? e.v?.name ?? '') && !(e.v.args ?? []).some((a) => find(a, fromCaller));
const itsWrites = (trace) => writes(trace).filter((w) => w.e.own || (w.e.mine || !/^\/?\*$/.test(w.e.on ?? '')) && !counts(w));
const grave = ({ method, path, trace }) => { const all = accesses(trace); return !(['GET', 'POST'].includes(method) && /\/public\//i.test(`${path}/`) && !/admin|private|internal/i.test(path)) && (itsWrites(trace).length > 0 || method !== 'GET' && !all.length || asksPeople(trace) || all.some(({ e, op }) => (e.own || e.mine) && PEOPLE.test(op.table ?? ''))); };
// stream(c, async (s) => { await s.write(doc.body) }): the answer itself is
// bare, and what it carries is written to it later.
const streams = (trace) => trace.events.some((e) => e.type === 'call' && /^(?:write|writeln|writeSSE|pipe|enqueue)$/.test(e.v?.name ?? '') && (e.v.args ?? []).some((a) => !written(a)));
const empty = (trace) => !writes(trace).length && !streams(trace) && answers(trace).every((e) => (e.v.type === 'redirect' ? !hasInput(e.v.to) : e.v.k === 'resp' ? written(e.v.body) : files(e.v)));

// Sent to the sign-in page, or shown it: a refusal as good as a 401, beside
// what the others get. A write counts, however it is answered.
// c.json({ error }, err.status), from a middleware: whatever was thrown.
const thrown = (e) => !e.own && !!e.v.status && ((l) => l.some((a) => a.v.k !== 'c') && l.every((a) => (a.v.k === 'c' ? a.v.v >= 400 : /^status(?:Code)?$/.test(a.v.name ?? '') && !!a.v.recv)))(alts(e.v.status));
const refuses = (e) => thrown(e) || (e.v.type === 'redirect' ? !hasInput(e.v.to) : e.v.k === 'resp' && e.v.type === 'html' && !e.own && written(e.v.body));
const telling = (trace) => { const all = answers(trace); const rest = [...all.filter((e) => !refuses(e)), ...itsWrites(trace).map(({ e }) => e)]; return rest.length ? rest : all; };

const REASONS = quiet(CHECK, {
  'under-a-guard': { says: 'a guard on a group of paths turns away whoever is not signed in', breaks: ['narrow'] },
  'asks-by-itself': { says: 'the route itself turns away whoever is not signed in', breaks: ['drop', 'from-request'] },
  'a-change-and-no-guard': { says: 'the app has no guard that this route was left out of, and what it changes is judged by unauthenticated-write', unbroken: 'there is no guard to take away', leaves: 'unauthenticated-write' },
  'a-catalogue': { says: 'all it reads is named column by column, and is what a thing on sale or a page is shown with', breaks: ['one-more'] },
  'no-guard-for-more-than-one': { says: 'the app has no guard that this route was left out of, and it neither reads nor changes a record', nothing: true, idle: true },
  'gives-nothing-away': { says: 'it changes nothing and answers what is written in the code', nothing: true },
  'ordinary-account': { says: 'it makes an ordinary account, and nothing more', unbroken: 'what it writes is the reason, and signUp() reads every column of it' },
  'said-public': { says: 'kerckhoffs.config.json says it is public', unbroken: 'it is the word of the owner' },
  'signs-in': { says: 'it makes a session for a caller it has just proved', unbroken: 'the session it makes is the reason, and unauthenticated-write breaks its proof' },
  'closed-unless-listed': { says: 'a path nobody listed is turned away, so this one was let by on purpose', breaks: ['narrow'] },
});

const ASKS_DATA = /^(?:query|execute|find\w*|select|from|aggregate|count\w*|insert\w*|create\w*|update\w*|delete\w*|save|upsert|destroy|remove)$/;
// A route anyone may ask for, by its path and by what its handler does.
function forAll(tokens, r) {
  const { from, to } = r.handler;
  const asks = tokens.slice(from, to + 1).some((t, k, all) => t.type === 'name' && ASKS_DATA.test(t.value) && isPunct(all[k + 1], '(') && isPunct(all[k - 1], '.'));
  return !asks && ['GET', 'HEAD', 'ALL'].includes(r.method) && (isPublic(r.path.replace(/\*$/, ''), r.method) || /\*$|\.(?:css|js|html?|txt|ico|png|svg|xml|json|webmanifest)$/.test(r.path));
}

export function run(root) {
  const findings = [];
  const notes = [...apps(root).notes];
  const gaps = [];
  const follow = follower(root);
  // A 401 or 403 in the route's own code, which its reader could not tell the meaning of.
  const turnsAt = (r) => {
    if (r.trace) return refusedAt(r.trace);
    const q = r.from && refusedIn(follow, r.from, [r.handler.from, r.handler.to], [401, 403]);
    return q ? answersWith(q.file, q.line, q.status) : null;
  };
  const report = (file, key, how, open, locations, doubt = null) => {
    const turned = open.filter((r) => turnsAt(r));
    const turns = turned.length ? ` On ${turned.length === open.length ? turned.length === 1 ? 'it' : 'each of them' : `${turned.length} of them`} something does refuse some requests, and whether that is for want of a sign-in was not judged (${turned.slice(0, 3).map((r) => `${r.method} ${r.path}: ${turnsAt(r)}`).join(', ')}).` : '';
    const listed = open.slice(0, 5).map((r) => { const made = joinsStaff(r); return `${r.method} ${r.path} (${r.file === file ? 'line ' : `${r.file}:`}${r.line}${made ? `: ${adds(made)}` : ''})`; }).join(', ') + (open.length > 5 ? `, and ${open.length - 5} more` : '');
  findings.push(weigh(open[0].framework, finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fingerprint(CHECK, file, ...key),
    message: `${file}: ${how}, so every other route starts open, including the next one anyone adds. Open now, with no auth of their own found: ${listed}.${turns} Turn it round: authenticate every request, and list the few public paths (sign-in, sign-up, the public catalogue, webhooks with their own signature check) as the exceptions.`,
    floor: 'security',
    detection: ['config'],
    rules: ['AUZ-04'],
    where: { endpoints: open.map((r) => ({ method: r.method === 'ALL' ? 'GET' : r.method, route: r.path })), locations },
    extension: checked({
      strength: 'MUST',
      cwe: ['CWE-862'],
      asvs: ['v5.0.0-8.2.1'],
      top10: ['A01:2025'],
      fix: {
        kind: 'guided',
        locations,
        note: 'Mount the auth middleware on every path (' + mountedFirst(servedBy(root, file)) + 'a check that skips only a short list of public paths), so a route is closed unless it is listed as public. Then confirm each route named here is meant to be public, and add it to that list if it is.',
      },
    }, file),
  }), doubt));
  };
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes, uses } = routesIn(file, text, tokens);
    if (!routes.length) return;
    const lists = protectedLists(tokens);
    const ctx = follow.own(file, text, tokens);
    for (const r of routes) r.from = ctx;
    const authUses = uses.filter((u) => u.names.some((n) => authMiddleware(n) && !isRouter(follow, ctx, n)));
    const mounted = authUses.filter((u) => u.path !== null && u.path !== '/');
    let shape = null;
    if (lists.length) shape = { kind: 'list', prefixes: lists.flatMap((l) => l.prefixes), at: { file, line: lists[0].line, column: lists[0].column }, name: lists[0].name };
    else if (mounted.length && !authUses.some((u) => u.path === null || u.path === '/')) {
      const first = tokens[mounted[0].call];
      shape = { kind: 'mounts', prefixes: mounted.map((u) => u.path), at: { file, line: first.line, column: first.column }, name: null };
    }
    const about = { check: CHECK, file, line: routes[0].line };
    const none = !shape && uses.find((u) => u.path !== null && u.path !== '/' && u.names.some((n) => authMiddleware(n) && isRouter(follow, ctx, n)));
    if (none) proved(about, 'what is mounted on one path is a set of routes and no check of who is calling', { file, line: tokens[none.call].line });
    if (!shape) return;
    const outside = routes.filter((r) => r.handler && !shape.prefixes.some((p) => under(r.within ?? r.path, p)));
    const shut = new Map(outside.map((r) => [r, everyPlace(ctx, acts(ctx, r.handler.from, r.handler.to), (k) => callerFor(follow, { r, ctx, home: ctx, uses }, k))]));
    const left = outside.filter((r) => !shut.get(r)?.proof);
    if (!left.length && outside.length) proved(about, 'every route outside the guarded paths refuses a stranger by itself', shut.get(outside[0]).at);
    // Left open on purpose, by the project's own brief.
    const asks = left.filter((r) => !saidPublic(r.method, r.path, CHECK, r.places));
    const open = asks.filter((r) => !middlewareOf(r, uses).some((m) => authMiddleware(m.name)) && guardAt(tokens, r.handler.from, r.handler.to) < 0);
    if (!asks.length) return;
    const doubt = open.length ? null : 'something named like a check of who is calling stands before each, and that it refuses a stranger was not followed';
    if (doubt) open.push(...asks);
    const locations = [shape.at, ...open.map((r) => ({ file, line: r.line }))];
    const how = shape.kind === 'list'
      ? `the middleware asks for a session only on the paths in ${shape.name} (${shape.prefixes.join(', ')})`
      : `auth middleware is mounted on ${shape.prefixes.join(', ')} only`;
    report(file, [shape.kind, shape.name ?? shape.prefixes.join(',')], how, open, locations, doubt);
    if (open.every((r) => forAll(tokens, r))) byHand(findings.at(-1), 'every route that is open now answers what anyone may see, such as a health check, a page or a way to sign in, so only what is added later would start open');
  });
  const meta = { rule: 'AUZ-04', strength: 'MUST', cwe: ['CWE-862'], asvs: ['v5.0.0-8.2.1'], top10: ['A01:2025'] };
  const known = (trace) => authAt(trace, meetAll(telling(trace).map((e) => e.facts)));
  const states = new Map();
  const stateOf = (r) => {
    if (states.has(r)) return states.get(r);
    let at = known(r.trace);
    if (at.none && apps(root).spelled(r, (trace) => { const q = known(trace); return q.none ? true : q.maybe && !/ for this path /.test(q.maybe) ? undefined : false; }) === null) at = { maybe: 'what a check on the way makes of the address could not be followed for every spelling of it. The address as it is written is refused, and so are the other spellings tried; whether another gets by could not be told' };
    states.set(r, at);
    return at;
  };
  const cores = new Map();
  // An app as a whole: what guards it, and where a route nobody guards stands.
  const appOf = (core) => {
    if (cores.has(core)) return cores.get(core);
    const list = apps(root).routes.filter((r) => r.core === core).flatMap((r) => [r, ...(r.also ?? [])]).map((r) => ({ r, at: stateOf(r) }));
    const gates = new Map();
    for (const { r } of list) for (const [e, facts] of (r.trace.coded ? apps(root).plainly(r) : r.trace).gates) if ((e.kind === 'use' || e.path?.includes('*')) && authIn(facts)) gates.set(e, facts);
    const app = { gates, open: [], closed: null, list };
    cores.set(core, app);
    if (!gates.size) return app;
    const kinds = new Map(list.map(({ r }) => [r, signUp(r, list.map((q) => q.r))]));
    app.kinds = kinds;
    app.open = list.filter(({ r, at }) => at.none && !r.trace.onlyPasses && !empty(r.trace) && !isPublic(r.path, r.method, data(r.trace), writes(r.trace).length > 0) && kinds.get(r) !== 'ordinary' && !saidPublic(r.method, r.path, CHECK)).map(({ r }) => r);
    if (!app.open.length) return app;
    // A path nobody wrote: closed, unless the app starts open.
    // use('/api/*', guard) where every route there is stands under /api.
    const under = [...gates.keys()].map((e) => e.path?.match(/^((?:\/[\w.-]+)+)\/\*$/)?.[1]).find((p) => p && list.every(({ r }) => r.path?.startsWith(`${p}/`) || empty(r.trace) && isPublic(r.path, r.method))) ?? null;
    const methods = [...new Set(app.open.map((r) => (r.method === 'ALL' ? 'POST' : r.method)))];
    if (methods.every((m) => { const t = apps(root).unlisted(core, m, under); const a = authAt(t, meetAll(telling(t).map((e) => e.facts))); return !t.spent && answers(t).length > 0 && (a.ok || a.maybe || telling(t).length < answers(t).length && authIn(meetAll(telling(t).map((e) => e.facts)))); })) [app.closed] = gates.keys();
    return app;
  };
  findings.push(...judgeApps(root, CHECK, meta, 'whether they need a signed-in caller by default', (r, unknown, on) => {
    const at = stateOf(r);
    const app = appOf(r.core);
    if (at.maybe) { on.unsure(at.maybe); return false; }
    if (at.ok) { const gate = [...app.gates.keys()].find((e) => [...(r.trace.coded ? apps(root).plainly(r) : r.trace).gates].some(([g]) => g === e)); on.safe(gate ? 'under-a-guard' : 'asks-by-itself', gate ?? shownBy(r.trace, at)); return false; }
    // use('/api/*', requireUser), whose code is not here: it may be the guard this route stands outside of.
    const unread = app.gates.size ? null : app.list.map(({ at: a }) => a.maybe?.match(/^(.*) runs before it and is not known$/)?.[1]).find(Boolean);
    if (unread) { on.unsure(`${unread} stands before other routes of the app and is not known: whether this one was left out of a guard could not be told`); return false; }
    // A change is judged by unauthenticated-write; what is only read, by nobody else.
    if (!app.gates.size) {
      if (ownWrites(r.trace).length) { on.safe('a-change-and-no-guard', r); return false; }
      const given = answers(r.trace);
      // c.json(c.get('user')): read on the way, and handed out here.
      const reads = accesses(r.trace).filter(({ e, op }) => !op.write && (e.own || e.mine || given.some((a) => !!find(a.v, (w) => w === e.v))));
      const read = !saidPublic(r.method, r.path, CHECK) && (reads.find(({ e }) => given.some((a) => !!find(a.v, (w) => w === e.v))) ?? reads[0]);
      // One of its own stands there: that is not a route that nobody guards.
      const turned = read && refusals(r.trace).find((q) => q.status === 401 && q.i < r.trace.events.indexOf(read.e));
      const unguarded = turned ? `the check at ${answersWith(turned.e.file, turned.e.line, 401)}, and whether it turns away everyone who is not signed in was not followed to its end` : 'no guard stands before all routes of the app, and whether this one is for everyone could not be told';
      if (read && reads.every(({ op }) => catalogue(op))) { on.safe('a-catalogue', read.e); return false; }
      const wayIn = isPublic(r.path, r.method, data(r.trace), false);
      if (read && (!wayIn || r.method !== 'POST' && read.op.table)) on.unsure(`it answers with what it reads at ${read.e.file}:${read.e.line}, ${turned ? 'and ' : ''}${unguarded}`);
      else if (read && read.op.table) on.unsure(means('meant-open', `its path says that people come in here, and what they have to prove could not be found at ${read.e.file}:${read.e.line}`));
      else {
        const got = !wayIn && r.trace.events.find((e) => (e.own || e.mine) && asked(e) && answers(r.trace).some((a) => !!find(a.v, (w) => w === e.v)));
        if (got) on.unsure(`it answers with what ${asked(got)}() at ${got.file}:${got.line} gives, whose code is not here, and no guard stands before all routes of the app`); else on.safe('no-guard-for-more-than-one', r);
      }
      return false;
    }
    if (!r.trace.onlyPasses && !answers(r.trace).length && !r.trace.raised?.length) { on.unsure('no answer of it was found in the code'); return false; }
    // Its answer is fixed, and that is not all it does: a loop not followed to its end, or a request it sends on.
    if (!r.trace.onlyPasses && empty(r.trace)) {
      const sent = r.method !== 'GET' && r.trace.events.find((e) => (e.own || e.mine) && e.type === 'call' && e.v.name === 'fetch');
      const missed = r.trace.opaque || r.trace.cut || sent && `it sends a request on, at ${sent.file}:${sent.line}, for a caller nobody asked about`;
      if (missed) { on.unsure(missed); return false; }
    }
    if (r.trace.onlyPasses || empty(r.trace)) { on.safe('gives-nothing-away', r); return false; }
    if (app.kinds.get(r) === 'ordinary') { on.safe('ordinary-account', r); return false; }
    if (saidPublic(r.method, r.path, CHECK)) { on.safe('said-public', r); return false; }
    if (!app.open.includes(r)) {
      const session = signsIn(r.trace.events);
      if (session && authAt(r.trace, session.facts).ok) on.safe('signs-in', session); else on.unsure(means('meant-open', 'its path says anyone may come here, and nothing in the code says so'));
      return false;
    }
    if (app.closed) {
      // app.get(...) above app.use('*', guard): the guard never saw it.
      if ([...app.gates.keys()].some((g) => r.trace.gates.has(g))) { on.safe('closed-unless-listed', app.closed); return false; }
      on.unsure('it is added above the guard, which never sees it, and whether that is meant could not be told'); return false;
    }
    return !!on.hit(r);
  }, null, REASONS));
  for (const { gates, open, closed, kinds } of cores.values()) {
    const [first] = gates.keys();
    if (!open.length || closed) continue;
    const paths = [...new Set([...gates.keys()].map((e) => plainPath(e.path) ?? e.shown))];
    // on(['POST', 'DELETE'], '/terms/*', guard): GET /terms is on that path too.
    const some = !paths.some((p) => /^\/?\*$/.test(p ?? '')) && open.some((r) => paths.some((p) => p?.endsWith('/*') && !/[:{]/.test(p) && `${r.path}/`.startsWith(p.slice(0, -1))));
    const every = some || paths.some((p) => /^\/?\*$/.test(p ?? ''));
    report(first.file, [every ? 'list' : 'mounts', paths.join(',')], every ? `the middleware at ${first.file}:${first.line} asks for a signed-in caller on some ${some ? `requests to ${paths.slice(0, 6).join(', ')}` : 'paths'} and lets the rest by${open.some((r) => r.trace.coded) ? ' (it reads the path as the caller wrote it, and the router decodes it first: compare ' + (open[0].framework === 'Fastify' ? 'request.routeOptions.url' : 'c.req.path') + ')' : ''}` : `auth middleware is mounted on ${paths.slice(0, 6).join(', ')}${paths.length > 6 ? ` and ${paths.length - 6} more` : ''} only`, open, [{ file: first.file, line: first.line }, ...open.map((r) => ({ file: r.file, line: r.line }))], open.some((r) => kinds.get(r) === 'raised' || joinsStaff(r)?.power) ? false : open.some((r) => grave(r) && kinds.get(r) !== 'unclear') ? null : open.some((r) => kinds.get(r) === 'unclear') ? 'it looks like a sign-up, and what the new account may do could not be read from the code' : 'every route it leaves open only shows something or is called public, and what is meant for everyone is for whoever wrote it to say');
  }
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes need a signed-in caller by default'));
  return { findings, run: { notes, quiet: kept(apps(root), CHECK) }, incomplete: gaps };
}
