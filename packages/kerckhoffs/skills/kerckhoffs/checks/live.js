// Live probes (--live <url>; docs/decisions.md D1): the local-deployment halves
// of the route, header, cookie, CORS, error, rate-limit and dotfile rows,
// observed by sending requests to the owner's app running on loopback
// (lib/live.js). Every finding carries detection ["live"] and the requests
// that show it (kerckhoffs.live), never bodies, cookies or tokens.
//
// Requests are non-destructive: reads; writes only to ids that do not exist
// (kerckhoffs-probe-0), or creating records as test account a through the
// brief's example requests; nothing is ever sent that would change a record
// the probe did not create. Routes come from the static route table
// (lib/routes.js, lib/app/), so a route the code does not show is not probed.
// A route of an app that is followed whole (Hono or Fastify) is sent only what its
// code shows to be harmless (lib/app/send.js), and an answer counts as its own only
// when a path the app does not have is answered differently.
//
// A live finding on the same check and endpoint as a static one is the same
// finding (finding/1: detection is not part of the fingerprint); bin/
// kerckhoffs.js merges them. Others stand alone, fingerprinted by check,
// "live" and the route template or name, never by anything measured.
//
// probed lists each check run and the route it ran on, with what it saw
// there: a caller that sees no finding on a route can tell "not seen" from
// "not looked at" (docs/CONTRACT.md, Live).

import { jsFiles, readJs, routesIn, middlewareOf, authMiddleware, guardAt } from '../lib/routes.js';
import { csp } from '../lib/headers.js';
import { projectOf } from '../lib/refs.js';
import { apps } from '../lib/app/index.js';
import { answers, authAt } from '../lib/app/judge.js';
import { MISSING_ID, absent, limitsIn, unsafe } from '../lib/app/send.js';
import { covers } from '../lib/app/paths.js';
import { meetAll } from '../lib/app/values.js';
import { networkInterfaces } from 'node:os';
import { besideLoopback, privateAddress, client, canary, limitHeaders, fallen, roundTiming, controlledTiming, delayVerdict, ROUNDS, BURST, SLOW, ROUTE_MOST } from '../lib/live.js';
import { alike } from '../lib/alike.js';
import { byHand } from '../lib/by-hand.js';
import { perFile } from '../lib/isolate.js';
import { proxyOf, saidIn } from '../lib/in-front.js';
import { noTime, PROBING, timeFor } from '../lib/room.js';
import { formTokenOf, lacksFormToken, withFormToken } from '../lib/form-token.js';
import { pace } from '../lib/pace.js';
import { isAside } from '../lib/aside.js';
import { finding } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { nestOf } from '../lib/nest.js';
import { openapiOf } from '../lib/oapi.js';
import { META as HEADER_META } from './security-headers.js';
import { META as LIMIT_META } from './rate-limits.js';
import { META as ERROR_META } from './errors-and-logs.js';
import { forVisitors } from './unauthenticated-write.js';
import { foreign, landsAt, leadsAway, OWN, redirectsIn } from '../lib/led-away.js';

const PROBE_ORIGIN = 'http://kerckhoffs-probe.invalid';
const AUTH_PATH = /(?:^|\/)(?:log-?in|sign-?in|sign-?up|register|session|sessions|token|otp|verify|magic-?link|password|reset|forgot)(?:\/|$)/i;
const SSRF_PATH = /preview|unfurl|fetch|proxy|image|import|webhook|url|link|screenshot|thumbnail/i;
const URL_FIELDS = ['url', 'src', 'href', 'link', 'target', 'image', 'imageUrl', 'callback', 'webhook'];
const PRICE_FIELD = /^(?:price|total|amount|subtotal|cost|fee|balance|discount)(?:_?cents)?$|(?:price|total|amount)_?cents$/i;
const PRIVILEGED = { status: 'kerckhoffs-probe', role: 'kerckhoffs-probe', isAdmin: true, verified: true, paid: true };
const QUANTITY_FIELD = /^(?:quantity|qty|count|amount|tip|tipCents|units|seats)$/i;
// Every pattern below runs on what the target sent (a body of up to 1 MB,
// a header of up to 16 KB) and is linear in it: no quantifier that can
// cross a newline is followed by one that can match the same characters,
// and every open-ended run is bounded (scripts/unit-test.js times each on
// adversarial input).
// A stack frame: an indented line "at ...", with a file or node: location
// after a "(" or a space, ending in :line:column. Read a line at a time
// (the first 2000 characters of each), each pattern once: the single
// pattern this replaces let \s+ run across lines and two [^\n]* runs meet,
// and took seconds on 64 KB of blank lines.
const FRAME_FILE = /[(\s](?:\/|[A-Za-z]:\\|node:|file:)/;
const FRAME_END = /:\d{1,9}:\d{1,9}\)?$/;
export function hasStack(text) {
  const lines = text.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].length > 2000 ? lines[i].slice(0, 2000) : lines[i];
    const t = line.trimStart();
    if (t === line || !t.startsWith('at ')) continue;
    if (FRAME_FILE.test(t) && FRAME_END.test(t)) return true;
  }
  return false;
}
export const DRIVER = /syntax error at or near|invalid input syntax for type|relation "[^"\n]{1,200}" does not exist|duplicate key value violates|SQLITE_(?:ERROR|CONSTRAINT)|ER_(?:PARSE_ERROR|NO_SUCH_TABLE|DUP_ENTRY)|PrismaClient\w{0,40}Error|MongoServerError|E11000/;
export const ENV_LINE = /^[ \t]*(?:export[ \t]+)?[A-Z][A-Z0-9_]{0,200}[ \t]*=/m;
const DOTFILES = [
  { path: '/.env', looks: (t) => ENV_LINE.test(t) },
  { path: '/.env.local', looks: (t) => ENV_LINE.test(t) },
  { path: '/.env.production', looks: (t) => ENV_LINE.test(t) },
  { path: '/.git/config', looks: (t) => /^\[core\]/m.test(t) },
  { path: '/.git/HEAD', looks: (t) => /^ref: refs\//.test(t) },
  { path: '/.npmrc', looks: (t) => /_authToken|^registry[ \t]*=/m.test(t) },
];
// A cookie name as RFC 6265 allows it, at most 128 characters: it goes into
// a fingerprint and a message.
const COOKIE_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;
// A meta http-equiv Content-Security-Policy in the page, found a tag at a
// time: each '<meta' is read up to its '>', and the next search starts
// after that '>', so no character is read twice.
export function metaCsp(text) {
  const low = text.toLowerCase();
  let i = 0;
  for (;;) {
    const at = low.indexOf('<meta', i);
    if (at < 0) return false;
    const end = low.indexOf('>', at);
    if (end < 0) return false;
    if (/http-equiv=["']?content-security-policy/.test(low.slice(at, end))) return true;
    i = end + 1;
  }
}
// A header value the target chose, for a message: printable ASCII, at most
// 80 characters, or a placeholder saying it is not shown.
export const shown = (v) => { const t = String(v ?? ''); return /^[\x20-\x7e]{1,80}$/.test(t) ? t : `(a value of ${t.length} characters, not shown)`; };
// Why a request could not be read, without anything the target sent: the
// message of an error lib/live.js made, else Node's error code.
const why = (e) => String(e?.own ? e.message : e?.code ?? e?.message ?? e).slice(0, 160);

const META = {
  'served-dotfiles': { rule: 'SEC-06', strength: 'MUST', severity: 'error', cwe: ['CWE-538'], asvs: ['v5.0.0-13.4.1'], top10: ['A01:2025'] },
  'object-ownership': { rule: 'AUZ-01', strength: 'MUST', severity: 'error', cwe: ['CWE-639', 'CWE-566'], asvs: ['v5.0.0-8.2.2'], top10: ['A01:2025'] },
  'unauthenticated-write': { rule: 'AUZ-02', strength: 'MUST', severity: 'error', cwe: ['CWE-862', 'CWE-306'], asvs: ['v5.0.0-8.2.1'], top10: ['A01:2025', 'A07:2025'] },
  'mass-assignment': { rule: 'INP-02', strength: 'MUST', severity: 'error', cwe: ['CWE-915'], asvs: ['v5.0.0-15.3.3'], top10: ['A08:2025'] },
  'client-derived-value': { rule: 'INP-03', strength: 'MUST', severity: 'error', cwe: ['CWE-602', 'CWE-639'], asvs: ['v5.0.0-2.2.2', 'v5.0.0-8.3.1'], top10: ['A06:2025', 'A01:2025'] },
  'input-bounds': { rule: 'INP-01', strength: 'MUST', severity: 'error', cwe: ['CWE-20', 'CWE-1284'], asvs: ['v5.0.0-2.2.1', 'v5.0.0-2.2.2'], top10: ['A05:2025'] },
  ssrf: { rule: 'INJ-06', strength: 'MUST', severity: 'error', cwe: ['CWE-918'], asvs: ['v5.0.0-1.3.6', 'v5.0.0-15.3.2'], top10: ['A01:2025'] },
  csrf: { rule: 'HDR-13', strength: 'MUST', severity: 'error', cwe: ['CWE-352'], asvs: ['v5.0.0-3.5.1', 'v5.0.0-3.5.3'], top10: ['A01:2025'] },
  'cors-origin': { rule: 'HDR-08', strength: 'MUST', severity: 'error', cwe: ['CWE-942', 'CWE-346'], asvs: ['v5.0.0-3.4.2'], top10: ['A02:2025', 'A07:2025'] },
  'cookie-flags': { rule: 'HDR-11', strength: 'MUST', severity: 'error', cwe: ['CWE-1004'], asvs: ['v5.0.0-3.3.4'], top10: ['A02:2025'] },
  'unsafe-url-scheme': { rule: 'INJ-04', strength: 'MUST', severity: 'error', cwe: ['CWE-601'], asvs: ['v5.0.0-1.2.2'], top10: ['A01:2025', 'A05:2025'] },
  'redirect-filter': { rule: 'INJ-04', strength: 'MUST', severity: 'error', cwe: ['CWE-601'], asvs: ['v5.0.0-1.2.2'], top10: ['A01:2025', 'A05:2025'] },
  ...Object.fromEntries(Object.entries(HEADER_META).map(([k, v]) => [k, v])),
  ...Object.fromEntries(Object.entries(LIMIT_META).map(([k, v]) => [k, v])),
  'error-detail': { ...ERROR_META['error-detail'], strength: 'SHOULD', severity: 'warning' },
};

const moved = (status) => status >= 300 && status < 400;
const noAnswer = (status) => moved(status) || [404, 405, 410].includes(status);

// Every check a live run can report: what bin/kerckhoffs.js lists.
export const LIVE_CHECKS = ['served-dotfiles', 'object-ownership', 'unauthenticated-write', 'mass-assignment', 'client-derived-value', 'input-bounds', 'ssrf', 'csrf', 'csp-missing', 'csp-unsafe', 'frame-ancestors', 'nosniff', 'referrer-policy', 'stack-headers', 'cookie-flags', 'auth-rate-limit', 'limiter-spoofable-key', 'cors-origin', 'error-detail', 'unsafe-url-scheme', 'redirect-filter'];

// The route table: [{ method, path, file, line, signedIn, own, project }];
// own is how many middleware the route names itself. A route that was
// followed also has app (the framework), at (paths to ask for whose ids are
// not there) and may(what, as), why a request is not sent to it, or null.
// every: also takes each route, those no request is sent to included.
// lost takes the ones whose address was not found, and apart the apps whose
// routes were not, each with why.
export function routeTable(root, gaps = [], every = [], lost = [], apart = [], copy = false) {
  const out = [];
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    // A test's own app, or a tool's bundle, is not what the project serves.
    if (isAside(file)) return;
    const read = readJs(root, file, []);
    if (!read) return;
    const { routes, uses } = routesIn(file, read.text, read.tokens);
    for (const r of routes) {
      if (r.kind === 'nest') continue;
      const signedIn = middlewareOf(r, uses).some((m) => authMiddleware(m.name)) || (r.handler ? guardAt(read.tokens, r.handler.from, r.handler.to) >= 0 : false);
      const row = { method: r.method, path: r.path, file, line: r.line, signedIn, own: r.middleware.length, project: projectOf(root, file) ?? '.' };
      if (r.unplaced) lost.push({ ...row, why: r.unplaced });
      else for (const p of r.places ?? [r]) out.push({ ...row, path: p.path, signedIn: signedIn || !!p.asks, ...(r.places?.length > 1 && p === r.places[0] ? { also: [...new Set(r.places.map((q) => q.path))] } : {}) });
    }
  });
  for (const read of [nestOf, openapiOf]) {
    const all = perFile(gaps, '.', () => read(root));
    if (!all) continue;
    const row = ({ method, path, file, line, signedIn, own, behind, why }) => ({ method, path, file, line, signedIn, own, project: projectOf(root, file) ?? '.', ...(behind ? { behind } : {}), ...(why ? { why } : {}) });
    out.push(...all.routes.map(row));
    lost.push(...all.lost.map(row));
    apart.push(...all.gaps);
  }
  every.push(...out, ...lost);
  const read = out.filter((r) => r.path.startsWith('/') && !r.path.includes('*') && r.method !== 'ALL');
  return [...read, ...followed(root, copy)];
}

// A route that takes any path under a folder would take one made up too: why
// one is not sent there, or null.
const caught = (root, method, path, copy) => {
  const r = apps(root).routes.find((x) => x.path?.includes('*') && [method, 'ALL'].includes(x.method) && covers(x.entry.path, path) !== 'no' && unsafe(x.trace, 'id', { copy }));
  return r ? `what the app answers for a path it does not have was not asked: ${r.method} ${r.path} takes every such path, and ${unsafe(r.trace, 'id', { copy })}` : null;
};
// The routes that one place in the code puts at two addresses, which differ by a version such as /v1, and that answer
// from the same lines: one name for both. Null where the code was not followed that far.
const VERSION = /\/v\d{1,3}(?=\/)/;
const sameWork = (r) => (r.app && r.answersAt?.size ? JSON.stringify([r.method, r.path.replace(VERSION, ''), r.file, r.line, r.signedIn, [...r.answersAt].sort(), ['id', 'json'].flatMap((w) => [r.may(w, true), r.may(w, false)])]) : null);

// ALL is asked as GET and as POST.
function followed(root, copy) {
  const out = new Map();
  const { errors } = apps(root);
  for (const r of apps(root).routes) for (const method of r.method === 'ALL' ? ['GET', 'POST'] : [r.method]) {
    const key = `${method} ${r.path}`;
    if (!r.path?.startsWith('/') || r.path.includes('*') || out.has(key)) continue;
    const who = authAt(r.trace, meetAll(answers(r.trace).map((e) => e.facts)));
    out.set(key, { method, path: r.path, file: r.file, line: r.line, signedIn: who.ok === true && who.kind !== 'secret', own: limitsIn(r.trace), project: projectOf(root, r.file) ?? '.', app: r.framework, at: absent(r.entry.path), answersAt: new Set([r.trace, ...errors.filter((e) => e.core === r.core).map((e) => e.trace)].flatMap((t) => t.events.filter((e) => e.type === 'respond').map((e) => `${e.file}:${e.line}`))), may: (what, signedIn) => unsafe(r.trace, what, { signedIn, copy }) });
  }
  return [...out.values()];
}

// Whether a policy lets inline script or eval run: 'unsafe-inline' with no
// nonce, hash or 'strict-dynamic' (which make browsers ignore it), or
// 'unsafe-eval', in script-src or, without it, default-src.
export function unsafeScripts(policy) {
  if (!policy) return false;
  const c = csp(policy);
  const v = (c['script-src'] ?? c['default-src'] ?? []).map((x) => x.toLowerCase());
  if (v.includes("'unsafe-eval'")) return true;
  return v.includes("'unsafe-inline'") && !v.some((x) => /^'(?:nonce-|sha(?:256|384|512)-)/.test(x) || x === "'strict-dynamic'");
}

// The first place the code starts a server (createServer, app.listen).
export function serverAnchor(root, gaps = []) {
  for (const file of jsFiles(root)) {
    let found = null;
    perFile(gaps, file, () => {
      const read = readJs(root, file, []);
      if (!read) return;
      const i = read.text.search(/\b(?:createServer|\w+\.listen)\s*\(/);
      if (i >= 0) found = { file, line: read.text.slice(0, i).split('\n').length };
    });
    if (found) return found;
  }
  const core = apps(root).routes[0]?.core;
  return core?.file ? { file: core.file, line: core.line } : null;
}

// A response's text, with the strings of a JSON body unescaped (a stack
// trace in a JSON field has its newlines escaped).
// Walked with a stack, not recursion (a JSON body nested a million deep
// is legal), and at most 100 000 values and 1 MB of strings.
export const textOf = (res) => {
  const strings = [];
  const stack = [res.json];
  let seen = 0;
  let size = 0;
  while (stack.length && seen < 100000 && size < 1024 * 1024) {
    const v = stack.pop();
    seen++;
    if (typeof v === 'string') { strings.push(v); size += v.length; } else if (v && typeof v === 'object') for (const x of Object.values(v)) stack.push(x);
  }
  return [res.text, ...strings].join('\n');
};

const fill = (path, id = MISSING_ID) => path.replace(/:(\w+)(?:\{(?:\{[\d,]+\}|[^}])+\})?\??/g, () => encodeURIComponent(id));
const LAST_ID = /\/:\w+(?:\{(?:\{[\d,]+\}|[^}])+\})?$/;
const askedAt = (r) => r.at?.[0] ?? fill(r.path);
const isHtml = (r) => /text\/html/i.test(r.headers['content-type'] ?? '');
const req = (r, extra = {}) => ({ method: r.method, path: r.path, as: r.as, status: r.status, ...extra });

// The most requests one route is sent to see where its redirects lead.
export const LED_MOST = 15;
// The rate-limit probe's request budget: five routes at their most.
export const RATE_BUDGET = 5 * ROUTE_MOST;

export async function probe(root, { target, live = null, env = process.env, only = null, resolver, rateBudget = RATE_BUDGET, copy = false, interfaces = networkInterfaces, isPrivate = privateAddress } = {}) {
  const gaps = [];
  const notes = [];
  const out = [];
  const http = client(target, { ...(resolver ? { resolver } : {}), ...(copy ? { interfaces } : {}) });
  let routes = routeTable(root, gaps, [], [], [], copy);
  // One target serves one app. With routes in more than one project, which
  // one it serves is not known, and probing another's routes would read
  // its 404s as findings: the route probes are not run.
  const projects = [...new Set(routes.map((r) => r.project))];
  if (projects.length > 1) {
    gaps.push(`live: routes are read from ${projects.length} projects (${projects.slice(0, 4).join(', ')}${projects.length > 4 ? ', ...' : ''}), and which one ${target.href} serves is not known; the route probes were not run. Run --live on the directory of the project it serves.`);
    routes = [];
  }
  const { unread } = apps(root);
  if (projects.length < 2) for (const u of unread.slice(0, 20)) notes.push(`live: ${u.method ?? ''} ${u.path ?? 'a route'} (${u.file}:${u.line}) is not sent anything: ${u.why}`.replace('live:  ', 'live: '));
  if (projects.length < 2 && unread.length > 20) notes.push(`live: ${unread.length - 20} more routes could not be read and are not sent anything`);
  // Where the server is made: the place a header, cookie or static-file
  // fix goes when the finding has no route of its own.
  const anchor = serverAnchor(root, gaps);
  const wants = (check) => !only || only.includes(check);
  // Each check and the route it ran on. outcome is set here only when the
  // probe could not judge the route; otherwise it is read from the findings
  // at the end, so seen means a finding on that route, of any severity.
  const probed = [];
  const ran = (check, method, route, outcome = null, reason = null, answered = null) => {
    if (wants(check) && !probed.some((p) => p.check === check && p.method === method && p.route === route)) probed.push({ check, method, route, ...(outcome ? { outcome } : {}), ...(reason ? { reason } : {}), ...(answered ? { answered } : {}) });
  };
  // The checks about limits are there to reach them, and so are not held back.
  let paced = true;
  const limit = pace({ may: (ms) => timeFor(PROBING, ms), say: (n) => notes.push(`live: the app's answers said that its limit on requests was used up, and Kerckhoffs waited ${n} s before it asked more`) });
  const once = async (opts) => {
    const at = `${opts.method ?? 'GET'} ${(opts.path ?? '/').split('?')[0]}`;
    if (paced) await limit.room(at);
    const r = await http.request(opts);
    // Somebody else's count says nothing of what is left for the probe's own address.
    if (!opts.beside) limit.heard(at, r.status, r.headers);
    return { ...r, method: opts.method ?? 'GET', path: opts.path ?? '/', as: opts.as ?? 'anonymous' };
  };
  // The token of the app's forms, by who asks: undefined until an answer asks for one.
  const tokens = new Map();
  const open = [];
  const tokenFor = async (as) => {
    for (const page of as ? [] : open) { const t = formTokenOf(page); if (t) return { ...t, from: page.path }; }
    const signIn = routes.filter((r) => r.method === 'GET' && /(?:log|sign)-?(?:in|up)|register/i.test(r.path) && !r.path.includes(':') && !(r.app && r.may('read', !!as))).slice(0, 3).map((r) => r.path);
    for (const path of new Set([...signIn, ...(as ? ['/', ...open.slice(0, 3).map((r) => r.path)] : [])])) {
      const page = await once({ path, as });
      const t = page.status < 300 ? formTokenOf(page) : null;
      if (t) return { ...t, from: path };
    }
    return null;
  };
  const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
  const send = async (opts) => {
    const as = opts.as ?? null;
    const known = copy && !opts.elsewhere && !SAFE.has(opts.method ?? 'GET') ? tokens.get(as) : null;
    let r = await once(known ? withFormToken(opts, known) : opts);
    if (SAFE.has(r.method) || opts.elsewhere) return r;
    if (copy && !tokens.has(as) && lacksFormToken(r)) {
      const t = await tokenFor(as);
      tokens.set(as, t);
      notes.push(t ? `live: the app turns away a request without the token of its forms; Kerckhoffs took one from GET ${t.from}, as a browser does, and asked again with it` : 'live: the app turns away a request without the token of its forms, and no page open to everybody gave one');
      if (t) r = await once(withFormToken(opts, t));
    }
    if (lacksFormToken(r)) http.log.at(-1).noToken = true;
    return r;
  };
  // A followed route is asked only what its code shows to be harmless.
  const may = (check, r, what, as = null) => {
    const why = !r.app ? null : !r.at.length ? 'its path takes none of the ids Kerckhoffs knows not to exist' : r.may(what, !!as);
    if (why) { ran(check, r.method, r.path, 'skipped', why); notes.push(`live ${check}: ${r.method} ${r.path} is not sent a request: ${why}`); }
    return !why;
  };
  // Asked again with a number, then a UUID, when an id of another shape is
  // turned down before it is looked for.
  const ask = async (r, opts) => {
    let res = null;
    for (const path of r.at ?? [fill(r.path)]) { res = await send({ method: r.method, path, ...opts }); if (![400, 422].includes(res.status) || !r.path.includes(':')) return res; }
    return res;
  };
  // Whether the app answers a path it does not have in the same way: then
  // nothing shows that the route was reached. A router may hang under another
  // path than its own file says.
  const strangers = new Map();
  const answered = { yes: 0, no: 0 };
  const same = (res) => `${res.status} ${res.text.replaceAll(res.path, '')}`;
  // Why an answer does not show that the handler did what it was asked: a 404
  // may come from a guard, or from a lookup that stands before the sign-in.
  const nothingShown = (res, sent) => {
    if (res.status === 404) return `${sent} it answered 404: a guard that hides the route, or a record looked for before the caller is, answers the same`;
    if (res.status < 200 || res.status >= 300) return `${sent} it answered ${res.status}`;
    if (isHtml(res)) return `${sent} it answered ${res.status} with a page, which may be the sign-in`;
    const { ok, success, error, errors } = res.json ?? {};
    return ok === false || success === false || error || errors?.length ? `${sent} it answered ${res.status}, and the answer says that it failed` : null;
  };
  const unreached = async (check, r, res, opts) => {
    const first = r.path.split('/')[1];
    const path = `/${first.startsWith(':') ? '' : `${first}/`}kerckhoffs-no-such-path/a/b/c/d`;
    const key = `${r.method} ${opts.as ?? ''} ${path}`;
    if (!strangers.has(key)) {
      const why = caught(root, r.method, path, copy);
      strangers.set(key, why ? { why } : { said: same(await send({ method: r.method, path, ...opts })) });
    }
    const { why, said } = strangers.get(key);
    const lost = why ?? (said === same(res) ? `it answered ${res.status} as the app does for a path it does not have, so nothing shows that the route was reached` : null);
    answered[lost ? 'no' : 'yes']++;
    if (!lost) return false;
    ran(check, r.method, r.path, 'unclear', lost);
    notes.push(`live ${check}: ${r.method} ${r.path}: ${lost}`);
    return true;
  };
  // A limit of the whole app turns away whoever asked too much, and says nothing of the route behind it.
  const NO_TOKEN = 'refused for the missing form token, so the sign-in was not tried';
  const TURNED_AWAY = 'it answered 429: a limit of the app turned the request away, so nothing shows what the route does';
  const tenth = (v) => Math.round(v * 10) / 10;
  const add = (check, { severity, endpoints = [], locations = [], key, message, note, requests, timing, rules, beside }) => {
    const m = META[check];
    out.push(finding({
      specialist: 'kerckhoffs', check, severity: severity ?? m.severity,
      fingerprint: `${check}|live|${key}`,
      message: `${message} (observed live on ${target.href}.)`,
      floor: 'security', detection: ['live'], rules: rules ?? [m.rule],
      where: { ...(endpoints.length ? { endpoints } : {}), ...(locations.length ? { locations } : {}) },
      extension: checked({
        strength: m.strength, cwe: m.cwe, ...(m.asvs ? { asvs: m.asvs } : {}), top10: m.top10,
        live: { ...(beside ? { beside } : {}), requests: requests.map(({ method, path, as, status, header }) => ({ method, path, as, status, ...(header ? { header } : {}) })), ...(timing ? { timing: { control: timing.control, ...(timing.baseline !== undefined ? { controlFirst: tenth(timing.controlFirst), baseline: tenth(timing.baseline) } : {}), rounds: timing.rounds.map(({ first, median, control, net, slowed }) => ({ first: tenth(first), median: tenth(median), ...(control !== undefined ? { control: tenth(control), net: tenth(net) } : {}), slowed })) } } : {}) },
        ...((locations.length || anchor) ? { fix: { kind: 'guided', locations: locations.length ? locations : [anchor], note } } : {}),
      }),
    }));
  };
  const at = (r) => (r.file ? [{ file: r.file, line: r.line }] : []);
  const ep = (r) => [{ method: r.method, route: r.path }];
  // Which of the requests are whose: a check's own run from here to there in the log.
  const spans = new Map();
  const tryRun = async (name, fn) => { const from = http.log.length; try { await fn(); } catch (e) { gaps.push(`live ${name}: stopped by an error (${why(e)}); what it would have found is not reported`); } finally { spans.set(name, [from, http.log.length]); } };
  // One route's or path's requests: an answer that cannot be read (headers
  // over 16 KB, no complete answer in 10 s, a reset connection) stops that
  // one only, says so, and leaves every other verdict as it was.
  // Once the time for requests is over nothing more is asked, and how much was left is said once.
  const late = [];
  let left = null;
  const each = async (label, fn) => { if (noTime(PROBING)) { late.push(label); return; } try { await fn(); } catch (e) { gaps.push(`live ${label}: no usable answer (${why(e)}), so it is not judged`); } };

  // Sessions for the two test accounts, when the brief names them.
  const sessions = {};
  // Somebody let in by a mailed code has nothing to sign in with again. Only who made the copy can hand such a session
  // over: anywhere else it would be a real person's.
  const held = copy && env.KERCKHOFFS_LIVE_A_SESSION && env.KERCKHOFFS_LIVE_B_SESSION ? { a: env.KERCKHOFFS_LIVE_A_SESSION, b: env.KERCKHOFFS_LIVE_B_SESSION } : null;
  let byToken = !held && Boolean(live?.signIn?.token);
  if (held) {
    for (const name of ['a', 'b']) {
      const s = http.hold(name, held[name]);
      sessions[name] = s.ok;
      byToken ||= s.token === true;
      if (!s.ok) notes.push(`live: account ${name} is not used (${s.why}); probes that need it are not run`);
    }
  } else if (live?.accounts && live?.signIn) {
    for (const name of ['a', 'b']) {
      const s = await http.signIn(name, live, env).catch((e) => ({ ok: false, why: why(e) }));
      sessions[name] = s.ok;
      if (!s.ok) notes.push(`live: account ${name} could not sign in (${s.why}); probes that need it are not run`);
    }
  } else notes.push('live: the brief names no test accounts (live.accounts, live.signIn), so probes that need a signed-in caller are not run: object-ownership, mass-assignment, client-derived-value, input-bounds, csrf');
  const signed = (name) => sessions[name] === true;

  // ---- served-dotfiles (k14, SEC-06) ----
  if (wants('served-dotfiles')) await tryRun('served-dotfiles', async () => {
    for (const d of DOTFILES) await each(`served-dotfiles GET ${d.path}`, async () => {
      const r = await send({ path: d.path });
      ran('served-dotfiles', 'GET', d.path);
      if (r.status !== 200 || isHtml(r) || !d.looks(r.text)) return;
      add('served-dotfiles', { key: `GET ${d.path}`, endpoints: [{ method: 'GET', route: d.path }], requests: [r],
        message: `GET ${d.path} answers 200 with the file itself: the server serves ${d.path.startsWith('/.git') ? 'the git repository' : 'an environment file'} to anyone who asks. Treat every secret in it as leaked and roll it.`,
        note: `Serve a dedicated directory of public files only (public/, build/), never the app's root; then roll every secret ${d.path} held.` });
    });
  });

  // ---- Headers on pages (k20-k22, k24-k26) ----
  const allPages = [...new Set(['/', ...routes.filter((r) => r.method === 'GET' && !r.path.includes(':') && r.path !== '/' && !(r.app && r.may('read', false))).map((r) => r.path)])];
  for (const r of routes) if (r.app && r.method === 'GET' && !r.path.includes(':') && r.may('read', false)) notes.push(`live headers: GET ${r.path} is not read: ${r.may('read', false)}`);
  const pages = allPages.slice(0, 20);
  if (allPages.length > pages.length) notes.push(`live headers: ${allPages.length} pages, and the first 20 are read; not read: ${allPages.slice(20).map((x) => `GET ${x}`).join(', ')}`);
  const pageResponses = [];
  const pagesFrom = http.log.length;
  for (const p of [...new Set(pages)]) await each(`GET ${p}`, async () => { const r = await send({ path: p, headersOnly: 'stream' }); pageResponses.push(r); if (r.status < 300) open.push(r); });
  spans.set('pages', [pagesFrom, http.log.length]);
  // What one request can settle stands before what takes many, for an app that allows only so many.
  // ---- redirects (INJ-04): only in a copy that is thrown away, as nobody, and the answer is never followed ----
  const LED = ['unsafe-url-scheme', 'redirect-filter'];
  if (copy && LED.some(wants)) await tryRun(LED[0], async () => {
    // Of all its redirects together: what a route is sent stays within what the person agreed to.
    const spent = new Map();
    for (const site of redirectsIn(root, gaps)) {
      const place = `${site.file}:${site.line}`;
      const on = routes.filter((r) => (r.answersAt ? site.lines.some((l) => r.answersAt.has(`${site.file}:${l}`)) : site.routes.some((q) => q.file === r.file && q.line === r.line)));
      const said = (r, outcome, reason) => { for (const check of LED) if (wants(check) && !probed.some((p) => p.check === check && p.method === r.method && p.route === r.path && p.at === place)) probed.push({ check, method: r.method, route: r.path, at: place, outcome, ...(reason ? { reason } : {}) }); };
      if (!on.length) notes.push(`live ${LED[0]}: the redirect at ${place} was not tried: no route was found that leads to it`);
      for (const r of on.slice(0, 5)) await each(`${LED[0]} ${r.method} ${r.path}`, async () => {
        if (r.method !== 'GET') return said(r, 'skipped', `it answers ${r.method}, and only a GET without an account is sent to a redirect`);
        const not = !r.app ? null : !r.at.length ? 'its path takes none of the ids Kerckhoffs knows not to exist' : r.may('read', false);
        if (not) return said(r, 'skipped', not);
        const names = new Set((r.path.match(/:[\w$]+/g) ?? []).map((n) => n.slice(1)));
        const inQuery = site.fields.filter((f) => !names.has(f));
        const key = `${r.method} ${r.path}`;
        const sentNow = [];
        const put = async (value) => {
          if ((spent.get(key) ?? 0) >= LED_MOST) return null;
          spent.set(key, (spent.get(key) ?? 0) + 1);
          sentNow.push(JSON.stringify(value));
          const text = encodeURIComponent(value);
          // The route's own path, with an id that is not there in every other place.
          const to = r.path.split('/').map((p, i) => (p.startsWith(':') ? site.fields.includes(/^:([\w$]+)/.exec(p)?.[1]) ? text : askedAt(r).split('/')[i] : p)).join('/');
          const res = await send({ path: `${to}${inQuery.length ? `?${inQuery.map((f) => `${encodeURIComponent(f)}=${text}`).join('&')}` : ''}`, headersOnly: true });
          const moves = [301, 302, 303, 307, 308].includes(res.status) && typeof res.headers.location === 'string';
          return { res: { ...res, path: r.path }, base: `${target.origin}${res.path}`, to: moves ? landsAt(res.headers.location, `${target.origin}${res.path}`) : null, moves };
        };
        const log = () => sentNow.length && notes.push(`live ${LED[0]}: ${key} was asked ${sentNow.length === 1 ? 'once' : `${sentNow.length} times`} for the redirect at ${place}, with ${sentNow.join(', ')} in ${site.fields.join(' and ')}; no answer was followed`);
        // Told whatever comes of it, a request that got no answer too.
        try {
          const tries = [];
          const turnedAway = (got) => got.res.status === 429 && (said(r, 'unclear', TURNED_AWAY), true);
          const short = () => said(r, 'unclear', `${LED_MOST} requests are the most that one route is sent, and they did not settle it`);
          const ways = foreign(target);
          // One of them alone can show it. The others are worth asking only of a route that goes where it is told.
          const leads = async (way) => {
            const got = await put(way.value);
            if (!got) { short(); return true; }
            if (turnedAway(got)) return true;
            if (got.moves && leadsAway(got.res.headers.location, got.base)) {
              said(r, 'seen');
              const check = wants(LED[0]) ? LED[0] : LED[1];
              add(check, { key: `${r.method} ${r.path} ${place}`, endpoints: ep(r), locations: [{ file: site.file, line: site.line }], requests: [got.res],
                message: `GET ${r.path}, asked without an account, answered ${got.res.status} and sent the visitor on to another site's address, given in ${site.fields.join(' or ')}. What got through is ${way.lets}. A link to your site can send people on to a look-alike sign-in page.`,
                note: 'Work the address out the way a browser does, new URL(value, your own origin), redirect only where its origin is your own, and to a fixed page otherwise.' });
              return true;
            }
            tries.push(got);
            return false;
          };
          if (await leads(ways[0])) return;
          // Not led away says something only where the field does decide where the answer leads.
          const where = (t) => (t.to ? `${t.to.origin}${t.to.pathname}` : null);
          let steers = false;
          // What the project writes down may be somebody's real host, and the only foreign one to be sent is nobody's.
          const ours = site.written.filter((w) => landsAt(w, target.origin)?.origin === target.origin).slice(0, 6);
          for (const own of [`/${OWN}`, `${target.origin}/${OWN}`, ...ours]) {
            const got = await put(own);
            if (!got) return short();
            if (turnedAway(got)) return;
            const meant = landsAt(own, got.base);
            if (got.to && got.to.pathname === meant?.pathname && !tries.some((t) => where(t) === where(got))) { steers = true; break; }
          }
          if (steers) for (const way of ways.slice(1)) if (await leads(way)) return;
          if (steers) return said(r, 'not-seen', `tried on the copy: it doesn't lead away. ${tries.length} ways to write another site's address were sent in ${site.fields.join(' and ')}, and none was followed, while an address of the app's own was`);
          const first = tries[0];
          const how = first.res.status === 401 || first.res.status === 403 ? `it answered ${first.res.status}: it asks for a sign-in first, and this is tried without an account`
            : first.to ? `it answered ${first.res.status} and led to ${shown(first.to.pathname)}, whatever address was sent, one of the app's own too` : `it answered ${first.res.status} and led nowhere, also with an address of the app's own`;
          said(r, 'unclear', `${how}, so nothing shows that the redirect was reached`);
        } finally { log(); }
      });
      if (on.length > 5) notes.push(`live ${LED[0]}: the redirect at ${place} is on ${on.length} routes, and the first 5 were asked`);
    }
  });

  // ---- unauthenticated-write (k07, AUZ-02) ----
  if (wants('unauthenticated-write')) await tryRun('unauthenticated-write', async () => {
    for (const r of routes.filter((x) => x.method === 'POST' && !x.path.includes(':'))) ran('unauthenticated-write', r.method, r.path, 'skipped', 'it has no id to point at a record that does not exist, so what was sent there might be kept');
    for (const r of routes.filter((x) => ['PUT', 'PATCH', 'DELETE'].includes(x.method) || (x.method === 'POST' && x.path.includes(':')))) await each(`unauthenticated-write ${r.method} ${r.path}`, async () => {
      if (!r.path.includes(':')) { notes.push(`live unauthenticated-write: ${r.method} ${r.path} has no id to point at a record that does not exist, so it is not sent`); ran('unauthenticated-write', r.method, r.path, 'skipped', 'it has no id to point at a record that does not exist'); return; }
      if (!may('unauthenticated-write', r, 'id')) return;
      const opts = { body: r.method === 'DELETE' ? undefined : {} };
      const res = await ask(r, opts);
      if (![401, 403, 405, 429].includes(res.status) && await unreached('unauthenticated-write', r, res, opts)) return;
      if ([401, 403, 405, 429].includes(res.status)) { ran('unauthenticated-write', r.method, r.path, null, null, res.status); return; }
      const open = (why) => { ran('unauthenticated-write', r.method, r.path, 'unclear', why); notes.push(`live unauthenticated-write: ${r.method} ${r.path}: ${why}`); };
      const short = nothingShown(res, 'with no credentials');
      if (short) { open(short); return; }
      if (forVisitors(r)) { open(`it answers a stranger ${res.status}, and its name says that a visitor with no account, or another service, is meant to call it`); return; }
      if (!signed('a')) { open(`it answers a stranger ${res.status}, and no test account is signed in to compare that with`); return; }
      const kept = r.app && r.may('id', true);
      if (kept) { open(`it answers a stranger ${res.status}, and a signed-in request to compare that with is not sent: ${kept}`); return; }
      const theirs = [];
      for (let i = 0; i < 2; i++) theirs.push(await send({ method: r.method, path: res.path, ...opts, as: 'a' }));
      if (!alike(res, ...theirs)) { open(`it answers a stranger ${res.status}, and test account a otherwise, so nothing shows that the write ran`); return; }
      ran('unauthenticated-write', r.method, r.path);
      add('unauthenticated-write', { key: `${r.method} ${r.path}`, endpoints: ep(r), locations: at(r), requests: [res, ...theirs],
        message: `${res.method} ${res.path}, sent with no credentials, answers ${res.status} as it does for test account a when signed in: the write runs for anyone.`, note: 'Authenticate the caller before the write (middleware on the route, or a check that returns 401 first), and authorise the record against them.' });
    });
  });

  const headerFinding = (check, hits, message, note) => {
    if (!hits.length || !wants(check)) return;
    add(check, { key: check === 'stack-headers' ? hits.map((h) => h.name).filter((v, i, a) => a.indexOf(v) === i).join('+') : 'pages', endpoints: hits.map((h) => ({ method: 'GET', route: h.r.path })), requests: hits.map((h) => h.r), message: message(hits), note });
  };
  const served = pageResponses.filter((r) => r.status < 300);
  const html = served.filter(isHtml);
  // What a redirect lacks says nothing of the page it leads to, and no redirect is followed.
  for (const r of pageResponses) if (moved(r.status)) for (const check of ['csp-missing', 'csp-unsafe', 'frame-ancestors', 'referrer-policy', 'nosniff']) ran(check, 'GET', r.path, 'unclear', `it answered ${r.status}, which sends the caller elsewhere, so no page was read`);
  for (const r of pageResponses) if (r.status === 429) for (const check of ['csp-missing', 'csp-unsafe', 'frame-ancestors', 'referrer-policy', 'nosniff']) ran(check, 'GET', r.path, 'unclear', TURNED_AWAY);
  const policyOf = (r) => [r.headers['content-security-policy']].flat().filter(Boolean).join(', ');
  for (const r of html) {
    ran('csp-missing', 'GET', r.path);
    for (const check of ['csp-unsafe', 'frame-ancestors']) {
      if (policyOf(r)) ran(check, 'GET', r.path);
      else ran(check, 'GET', r.path, 'skipped', 'it sends no Content-Security-Policy header to read');
    }
    ran('referrer-policy', 'GET', r.path);
  }
  for (const r of pageResponses) {
    if (served.includes(r)) ran('nosniff', 'GET', r.path);
    ran('stack-headers', 'GET', r.path);
    ran('cookie-flags', 'GET', r.path);
  }
  headerFinding('csp-missing', html.filter((r) => !policyOf(r) && !metaCsp(r.text)).map((r) => ({ r })),
    (h) => `${h.map((x) => `GET ${x.r.path}`).join(', ')} ${h.length === 1 ? 'serves' : 'serve'} HTML with no Content-Security-Policy.`, 'Send a Content-Security-Policy on every HTML response, starting from default-src \'self\'; script-src \'self\' with nonces; frame-ancestors \'none\'.');
  headerFinding('csp-unsafe', html.filter((r) => unsafeScripts(policyOf(r))).map((r) => ({ r })),
    (h) => `${h.map((x) => `GET ${x.r.path}`).join(', ')} ${h.length === 1 ? 'sends' : 'send'} a Content-Security-Policy that lets inline script run ('unsafe-inline' with no nonce or hash), which undoes what the policy is for.`, 'Replace \'unsafe-inline\' in script-src with per-response nonces (and \'strict-dynamic\').');
  headerFinding('frame-ancestors', html.filter((r) => policyOf(r) && !/frame-ancestors/i.test(policyOf(r))).map((r) => ({ r })),
    (h) => `${h.map((x) => `GET ${x.r.path}`).join(', ')} ${h.length === 1 ? 'sends' : 'send'} a Content-Security-Policy with no frame-ancestors, so any site can frame the page (clickjacking).`, 'Add frame-ancestors \'none\' (or \'self\') to the Content-Security-Policy header.');
  headerFinding('nosniff', served.filter((r) => String(r.headers['x-content-type-options'] ?? '').toLowerCase() !== 'nosniff').map((r) => ({ r })),
    (h) => `${h.map((x) => `GET ${x.r.path}`).join(', ')} ${h.length === 1 ? 'answers' : 'answer'} without X-Content-Type-Options: nosniff.`, 'Send X-Content-Type-Options: nosniff on every response.');
  headerFinding('referrer-policy', html.filter((r) => { const v = String(r.headers['referrer-policy'] ?? '').toLowerCase(); return !v || /unsafe-url|no-referrer-when-downgrade/.test(v); }).map((r) => ({ r })),
    (h) => `${h.map((x) => `GET ${x.r.path}`).join(', ')} ${h.length === 1 ? 'serves' : 'serve'} HTML with no Referrer-Policy, or one that sends full URLs to other sites.`, 'Send Referrer-Policy: strict-origin-when-cross-origin.');
  const stack = [];
  for (const r of pageResponses) {
    if (r.headers['x-powered-by']) stack.push({ r, name: 'X-Powered-By' });
    if (/\d/.test(String(r.headers.server ?? ''))) stack.push({ r, name: 'Server' });
  }
  headerFinding('stack-headers', stack, (h) => `${[...new Set(h.map((x) => `${x.name}: ${shown(x.name === 'Server' ? x.r.headers.server : x.r.headers['x-powered-by'])}`))].join(', ')} ${new Set(h.map((x) => `${x.name}: ${x.name === 'Server' ? x.r.headers.server : x.r.headers['x-powered-by']}`)).size === 1 ? 'is' : 'are'} sent (${[...new Set(h.map((x) => `GET ${x.r.path}`))].join(', ')}), naming ${h.some((x) => /\d/.test(x.name === 'Server' ? x.r.headers.server : x.r.headers['x-powered-by'])) ? 'the server software and its version' : 'the server software'} to anyone who asks.`, 'Turn off X-Powered-By (app.disable(\'x-powered-by\')) and send no version in Server.');

  // ---- cookie-flags (k27, HDR-10 to HDR-12) ----
  if (wants('cookie-flags')) await tryRun('cookie-flags', async () => {
    const seen = new Map();
    const signInResponses = [];
    if (live?.signIn) for (const name of ['a', 'b']) { const r = http.log.find((x) => x.as === name && x.path === live.signIn.path); if (r) signInResponses.push(r); }
    for (const r of pageResponses) for (const c of r.cookies) if (!seen.has(c.name)) seen.set(c.name, { c, r });
    // Sign-in again only to read its Set-Cookie: the probes above kept the
    // session, not the headers.
    if (live?.signIn && signed('a')) await each(`cookie-flags ${live.signIn.method} ${live.signIn.path}`, async () => {
      const s = await http.signIn('a', live, env);
      if (s.ok) ran('cookie-flags', live.signIn.method, live.signIn.path);
      if (s.ok) for (const c of s.response.cookies) if (!seen.has(c.name)) seen.set(c.name, { c, r: { method: live.signIn.method, path: live.signIn.path, as: 'a', status: s.response.status } });
    });
    for (const [name, { c, r }] of seen) {
      // The name goes into the fingerprint and the message: a cookie token
      // of at most 128 characters, or it is not judged.
      if (!COOKIE_NAME.test(name)) { notes.push(`live cookie-flags: ${r.method} ${r.path} sets a cookie whose name is not a token of at most 128 characters; it is not judged`); continue; }
      const credential = /sess|(?:^|[^a-z])sid(?:$|[^a-z])|auth|token|jwt|login|remember|refresh|access|identity/i.test(name);
      const missing = [];
      if (credential && !c.attrs.httponly) missing.push('HttpOnly');
      if (credential && target.protocol === 'https:' && !c.attrs.secure) missing.push('Secure');
      const ss = String(c.attrs.samesite ?? '').toLowerCase();
      if (!ss) missing.push('SameSite');
      else if (ss === 'none' && !c.attrs.secure) missing.push('Secure with SameSite None');
      if (!missing.length) continue;
      const error = missing.some((m) => m === 'HttpOnly' || m === 'Secure');
      add('cookie-flags', { key: name, severity: error ? 'error' : 'warning', endpoints: [{ method: r.method, route: r.path }], requests: [r],
        rules: [...new Set(missing.map((m) => (m === 'HttpOnly' ? 'HDR-11' : m === 'Secure' ? 'HDR-10' : 'HDR-12')))],
        message: `${r.method} ${r.path} sets the cookie ${name} without ${missing.join(', ')}.${credential ? ' It looks like a session or credential cookie: without HttpOnly, any script on the page (an XSS) can read it.' : ''}${target.protocol === 'http:' ? ' Secure is not judged over http.' : ''}`,
        note: `Set ${name} with ${credential ? 'HttpOnly; Secure; ' : ''}SameSite=Lax (or Strict), and Path=/.` });
    }
  });

  // ---- cors-origin (k38, HDR-08) ----
  if (wants('cors-origin')) await tryRun('cors-origin', async () => {
    const hits = [];
    const all = [...new Map(routes.filter((r) => !r.path.includes(':')).map((r) => [r.path, r])).values()];
    const targets = all.slice(0, 30);
    if (all.length > targets.length) notes.push(`live cors-origin: ${all.length} paths, and the first 30 are asked; not asked: ${all.slice(30).map((x) => x.path).join(', ')}`);
    for (const r of targets) await each(`cors-origin ${r.path}`, async () => {
      const res = await send({ path: r.path, method: 'OPTIONS', headers: { origin: PROBE_ORIGIN, 'access-control-request-method': r.method }, headersOnly: true });
      const get = r.method === 'GET' && !(r.app && r.may('read', signed('a'))) ? await send({ path: r.path, headers: { origin: PROBE_ORIGIN }, as: signed('a') ? 'a' : null, headersOnly: true }) : null;
      ran('cors-origin', r.method, r.path);
      for (const x of [res, get].filter(Boolean)) {
        const acao = x.headers['access-control-allow-origin'];
        const creds = String(x.headers['access-control-allow-credentials'] ?? '').toLowerCase() === 'true';
        if ((acao === PROBE_ORIGIN || acao === 'null') && creds) { hits.push({ r, x, why: 'reflects it with credentials allowed' }); break; }
        if (acao === '*' && creds) { hits.push({ r, x, why: 'answers * with credentials allowed' }); break; }
      }
    });
    if (hits.length) add('cors-origin', { key: 'origin', endpoints: hits.map((h) => ({ method: h.r.method, route: h.r.path })), locations: hits.map((h) => at(h.r)).flat(), requests: hits.map((h) => ({ ...h.x, header: `Origin: ${PROBE_ORIGIN}` })),
      message: `Asked from the origin ${PROBE_ORIGIN}, ${hits.map((h) => `${h.x.method} ${h.r.path} ${h.why}`).join('; ')}: any site can read signed-in responses from a visitor's browser.`,
      note: 'Allow a fixed list of origins and compare the request\'s Origin exactly against it; never echo it back, and never allow credentials with *.' });
  });

  // ---- error-detail (k39, ERR-01) ----
  // What is around a function may still change its answer under one address only, so the other is told as not asked.
  if (wants('error-detail')) await tryRun('error-detail', async () => {
    const quiet = new Map();
    for (const r of routes) await each(`error-detail ${r.method} ${r.path}`, async () => {
      const work = sameWork(r);
      if (work && quiet.has(work)) { ran('error-detail', r.method, r.path, 'skipped', `it was not asked: the same function answers at ${quiet.get(work)}, which was asked and told nothing of the kind`); return; }
      let res = null;
      const what = r.method === 'GET' ? 'id' : 'json';
      const known = r.signedIn && signed('a');
      // What writes for somebody signed in may be harmless for nobody, and a broken request is often answered before anybody asks.
      const asNobody = known && !!r.app && !!r.may(what, true) && !r.may(what, false);
      const as = known && !asNobody ? 'a' : null;
      if (['POST', 'PUT', 'PATCH'].includes(r.method)) { if (may('error-detail', r, 'json', as)) res = await send({ method: r.method, path: askedAt(r), body: '{"kerckhoffs":', raw: true, as }); } else if (r.method === 'GET' && r.path.includes(':') && may('error-detail', r, 'id', as)) res = await send({ path: askedAt(r), as });
      if (res) { if (asNobody && [401, 403].includes(res.status)) ran('error-detail', r.method, r.path, 'unclear', `it was asked only as nobody, who is turned away with ${res.status}: for somebody signed in ${r.may(what, true)}`); else ran('error-detail', r.method, r.path); }
      const judged = res && res.status !== 429 && !lacksFormToken(res) && !(asNobody && [401, 403].includes(res.status));
      if (judged && work && res.status < 400) quiet.set(work, r.path);
      if (!res || res.status < 400) return;
      const text = textOf(res);
      const shows = hasStack(text) ? 'a stack trace' : DRIVER.test(text) ? 'the database driver\'s error text' : null;
      if (!shows) { if (judged && work) quiet.set(work, r.path); return; }
      add('error-detail', { key: `${r.method} ${r.path}`, endpoints: ep(r), locations: at(r), requests: [res],
        message: `${res.method} ${res.path}${['POST', 'PUT', 'PATCH'].includes(r.method) ? ' with a malformed JSON body' : ' for an id that does not exist'} answers ${res.status} with ${shows} in the body, telling an attacker the code paths, files or queries behind the app.`,
        note: 'Log the error with a reference id and send the caller a generic message and that id only.' });
    });
  });

  // ---- object-ownership (k06, AUZ-01): reads only ----
  if (wants('object-ownership') && signed('a') && signed('b')) await tryRun('object-ownership', async () => {
    for (const r of routes.filter((x) => x.method === 'GET' && x.signedIn && LAST_ID.test(x.path))) await each(`object-ownership ${r.method} ${r.path}`, async () => {
      if (!may('object-ownership', r, 'read', 'a')) return;
      const list = r.path.replace(LAST_ID, '');
      const lists = r.app && routes.find((x) => x.app && x.method === 'GET' && x.path === list);
      if (r.app && (!lists || lists.may('read', true))) { const why = lists ? `the list it would take an id from is not read: ${lists.may('read', true)}` : `no route lists its records at GET ${list}`; ran('object-ownership', r.method, r.path, 'skipped', why); notes.push(`live object-ownership: GET ${r.path} is not replayed: ${why}`); return; }
      const ofB = await send({ path: list, as: 'b' });
      const items = Array.isArray(ofB.json) ? ofB.json : Array.isArray(ofB.json?.items) ? ofB.json.items : Array.isArray(ofB.json?.data) ? ofB.json.data : [];
      // An id goes into a request path, and that path into the report: a
      // finite number, or a string of at most 64 letters, digits, _ . ~ -.
      const ids = items.map((x) => (x && typeof x === 'object' && Object.hasOwn(x, 'id') ? x.id : undefined)).filter((x) => (typeof x === 'number' && Number.isFinite(x)) || (typeof x === 'string' && /^[\w.~-]{1,64}$/.test(x))).slice(0, 3);
      if (!ids.length) { notes.push(`live object-ownership: GET ${list} as b lists no records with an id Kerckhoffs will send (a number, or up to 64 letters, digits, _ . ~ -), so GET ${r.path} is not replayed`); return; }
      const ofA = await send({ path: list, as: 'a' });
      const ofAList = Array.isArray(ofA.json) ? ofA.json : Array.isArray(ofA.json?.items) ? ofA.json.items : Array.isArray(ofA.json?.data) ? ofA.json.data : [];
      const aIds = new Set(ofAList.map((x) => (x && typeof x === 'object' && Object.hasOwn(x, 'id') ? x.id : undefined)));
      const id = ids.find((x) => !aIds.has(x));
      if (id === undefined) return;
      const res = await send({ path: fill(r.path, String(id)), as: 'a' });
      ran('object-ownership', r.method, r.path);
      if (res.status === 200 && res.text.includes(String(id))) {
        add('object-ownership', { key: `${r.method} ${r.path}`, endpoints: ep(r), locations: at(r), requests: [ofB, res],
          message: `GET ${r.path}: test account a, asking for a record account b owns (one GET ${list} lists for b), gets it with 200. The route loads by the id in the path without checking the record belongs to the caller.`,
          note: 'Load the record with the caller in the query (where id is $1 and user_id is $2), or compare its owner with the caller and answer 404.' });
      }
    });
    if (routes.some((x) => x.signedIn && x.method !== 'GET' && x.path.includes(':'))) notes.push('live object-ownership: write routes are not replayed across accounts (they would change account b\'s records); the static half judges them');
  });

  // ---- mass-assignment, client-derived-value, input-bounds (k15-k17) ----
  const examples = Object.entries(live?.examples ?? {});
  if (examples.length && signed('a')) await tryRun('example requests', async () => {
    for (const [key, ex] of examples) {
      const [method, path] = key.split(' ');
      const r = routes.find((x) => x.method === method && x.path === path) ?? { method, path, file: null, line: null };
      const own = (o, k) => (o && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined);
      const echo = (res) => { const j = res.json; if (!j || typeof j !== 'object') return null; const v = own(j, 'order') ?? own(j, 'item') ?? own(j, 'data') ?? j; return v && typeof v === 'object' ? v : null; };
      if (wants('mass-assignment')) await each(`mass-assignment ${method} ${path}`, async () => {
        const res = await send({ method, path: fill(path), body: { ...ex.body, ...PRIVILEGED }, as: 'a' });
        ran('mass-assignment', method, path);
        const got = echo(res);
        const set = got ? Object.keys(PRIVILEGED).filter((k) => own(got, k) === PRIVILEGED[k]) : [];
        if (res.status < 300 && set.length) add('mass-assignment', { key: `${method} ${path}`, endpoints: ep(r), locations: at(r), requests: [res],
          message: `${method} ${path} as test account a, with ${set.map((k) => `${k}: ${JSON.stringify(PRIVILEGED[k])}`).join(', ')} added to a valid body, stores ${set.length === 1 ? 'it' : 'them'} (the response carries ${set.length === 1 ? 'it' : 'them'} back): a client can set fields only the server should.`,
          note: 'Copy only the fields the client may set, by name (an allow-list or a schema that strips unknown keys); set status, role and ownership on the server.' });
      });
      if (wants('client-derived-value')) await each(`client-derived-value ${method} ${path}`, async () => {
        const fields = Object.keys(ex.body).filter((k) => PRICE_FIELD.test(k));
        const extra = { total: 1, totalCents: 1, amount: 1, priceCents: 1, ...Object.fromEntries(fields.map((k) => [k, 1])) };
        const res = await send({ method, path: fill(path), body: { ...ex.body, ...extra }, as: 'a' });
        ran('client-derived-value', method, path);
        const got = echo(res);
        // The keys go into the message: only short word-character names.
        const taken = got ? Object.keys(got).filter((k) => /^\w{1,64}$/.test(k) && PRICE_FIELD.test(k) && got[k] === 1) : [];
        if (res.status < 300 && taken.length) add('client-derived-value', { key: `${method} ${path}`, endpoints: ep(r), locations: at(r), requests: [res],
          message: `${method} ${path} as test account a, sent ${taken.join(', ')} = 1, answers ${res.status} with ${taken.join(', ')} 1: the amount comes from the client.`,
          note: 'Compute prices and totals on the server from the catalogue; ignore any amount the client sends.' });
      });
      if (wants('input-bounds')) await each(`input-bounds ${method} ${path}`, async () => {
        const q = Object.keys(ex.body).filter((k) => QUANTITY_FIELD.test(k) && typeof ex.body[k] === 'number');
        if (q.length) ran('input-bounds', method, path);
        else ran('input-bounds', method, path, 'skipped', 'its example body has no number field to send out of range');
        for (const k of q) {
          const res = await send({ method, path: fill(path), body: { ...ex.body, [k]: -5 }, as: 'a' });
          if (res.status >= 200 && res.status < 300) { add('input-bounds', { key: `${method} ${path}`, endpoints: ep(r), locations: at(r), requests: [res],
            message: `${method} ${path} as test account a, with ${k}: -5, answers ${res.status}: the value is taken without a lower bound.`,
            note: `Check ${k} against a range (an integer from 1 to a sensible maximum) and answer 400 outside it.` }); break; }
        }
      });
    }
  });
  else if (!examples.length && (wants('mass-assignment') || wants('client-derived-value') || wants('input-bounds'))) notes.push('live: the brief gives no example requests (live.examples), so mass-assignment, client-derived-value and input-bounds are not replayed');

  // ---- ssrf (k18, INJ-06) ----
  if (wants('ssrf')) await tryRun('ssrf', async () => {
    const c = await canary();
    try {
      let n = 0;
      for (const r of routes.filter((x) => SSRF_PATH.test(x.path) && ['GET', 'POST'].includes(x.method))) await each(`ssrf ${r.method} ${r.path}`, async () => {
        const id = `p${n++}`;
        const url = c.url(`/r/${id}`);
        const as = r.signedIn && signed('a') ? 'a' : null;
        if (!may('ssrf', r, r.method === 'GET' ? 'read' : 'post', as)) return;
        const res = r.method === 'GET'
          ? await send({ path: `${askedAt(r)}?${URL_FIELDS.map((f) => `${f}=${encodeURIComponent(url)}`).join('&')}`, as })
          : await send({ method: 'POST', path: askedAt(r), body: Object.fromEntries(URL_FIELDS.map((f) => [f, url])), as });
        ran('ssrf', r.method, r.path);
        if (!c.hit(`/r/${id}`)) return;
        const followed = c.hit(`/t/${id}`);
        add('ssrf', { key: `${r.method} ${r.path}`, endpoints: ep(r), locations: at(r), requests: [res],
          message: `${r.method} ${r.path}, given a URL on a listener Kerckhoffs ran on 127.0.0.1, fetched it from the server${followed ? ', and followed its redirect' : ''}: a caller chooses where the server sends requests, internal addresses and cloud metadata included.`,
          note: 'Allow only fixed hosts (compare the parsed URL\'s host with an allow-list), resolve and refuse private, loopback and link-local addresses, and do not follow redirects. Where the app has to reach a server of its own there, take that one address from a setting and never from the request.' });
      });
    } finally { await c.close(); }
  });

  // ---- csrf (k19, HDR-13): cookie sessions, ids that do not exist ----
  const kept = signed('a') ? http.heldBack('a') : null;
  if (wants('csrf') && signed('a') && !byToken && kept) {
    for (const r of routes.filter((x) => x.signedIn && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(x.method))) ran('csrf', r.method, r.path, 'skipped', kept);
    notes.push(`live csrf: no route is sent a request from another site: ${kept}`);
  } else if (wants('csrf') && signed('a') && !byToken) await tryRun('csrf', async () => {
    for (const r of routes.filter((x) => x.signedIn && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(x.method))) await each(`csrf ${r.method} ${r.path}`, async () => {
      if (!r.path.includes(':')) { notes.push(`live csrf: ${r.method} ${r.path} has no id to point at a record that does not exist, so a cross-site request is not sent to it`); ran('csrf', r.method, r.path, 'skipped', 'it has no id to point at a record that does not exist'); return; }
      if (!may('csrf', r, 'id', 'a')) return;
      const crossed = { origin: PROBE_ORIGIN, 'sec-fetch-site': 'cross-site' };
      // A page elsewhere can send only a form's kind of POST unasked: before
      // any other the browser asks, and sends nothing when it is told no.
      const simple = r.app && r.method === 'POST';
      if (r.app && !simple) {
        const { headers: h } = await send({ method: 'OPTIONS', path: askedAt(r), headers: { ...crossed, 'access-control-request-method': r.method, 'access-control-request-headers': 'content-type' } });
        if (h['access-control-allow-origin'] !== PROBE_ORIGIN || h['access-control-allow-credentials'] !== 'true' || !String(h['access-control-allow-methods'] ?? '').split(',').some((m) => m.trim().toUpperCase() === r.method)) { ran('csrf', r.method, r.path); return; }
      }
      const opts = { body: r.method === 'DELETE' ? undefined : simple ? '{}' : {}, raw: simple, as: 'a', elsewhere: true, headers: { ...crossed, ...(simple ? { 'content-type': 'text/plain' } : {}) } };
      const res = await ask(r, opts);
      if (![401, 403, 405].includes(res.status) && await unreached('csrf', r, res, opts)) return;
      if ([401, 403, 405].includes(res.status)) { ran('csrf', r.method, r.path); return; }
      const short = nothingShown(res, 'sent from another origin');
      ran('csrf', r.method, r.path, ...(short ? ['unclear', short] : []));
      if (short) { notes.push(`live csrf: ${r.method} ${r.path}: ${short}`); return; }
      add('csrf', { key: `${r.method} ${r.path}`, endpoints: ep(r), locations: at(r), requests: [{ ...res, header: `Origin: ${PROBE_ORIGIN}` }],
        message: `${res.method} ${res.path}, sent with test account a's session cookie from the origin ${PROBE_ORIGIN}, reached the handler (${res.status}) instead of being refused (403): another site can make a signed-in visitor's browser send it.`,
        note: 'Refuse state-changing requests whose Origin (or Sec-Fetch-Site) is not your own, or require a CSRF token; and set the session cookie SameSite Lax.' });
    });
  });

  // The probe asks from the app's own machine, and an app may believe X-Forwarded-For from there alone, where its own
  // proxy stands. In a copy the same is asked again from the machine's other address: plainly until the count falls or
  // the limit is met, once under a made-up address, and once plainly. seen: the header is believed from there too;
  // own: it is not; unknown: with why.
  // Made-up addresses from the ranges kept for documents, each given once: a limit that several routes share has not
  // counted one before.
  const documents = (function* () { for (const net of ['203.0.113', '192.0.2', '198.51.100']) for (let i = 100; i < 250; i++) yield `${net}.${i}`; })();
  const madeUp = () => { const { value } = documents.next(); if (!value) throw new Error('no made-up address is left'); return value; };
  // A proxy adds the address it was asked from at the end of the list, and an app that trusts so many proxies counts from
  // there. What it takes is then the caller's own only where the caller reaches it past them.
  // The copy starts the app with HOSTNAME set to this machine alone, so one that reads it may listen to others elsewhere.
  let stands = null;
  const inFront = () => (stands ??= proxyOf(root));
  const PROXIES = '198.51.100.21, 198.51.100.22, 198.51.100.23';
  const besides = async (r, n, policy, from) => {
    const asked = [];
    const body = { email: `kerckhoffs-probe-beside-${n}@example.invalid`, username: `kerckhoffs-probe-beside-${n}`, password: 'kerckhoffs-probe-wrong-password' };
    const post = async (header, beside = true) => {
      const res = await send({ method: 'POST', path: r.path, body, beside, ...(header ? { headers: { 'x-forwarded-for': header } } : {}) });
      if (beside) from.beside++;
      const h = limitHeaders(res.headers);
      asked.push({ ...res, ...(header ? { header: `X-Forwarded-For: ${header}` } : {}) });
      return { status: res.status, h, no: refusal(res.status, h), left: (p) => h.counters[p]?.remaining ?? null };
    };
    const end = (says, why) => ({ from: says, ...(why ? { why } : {}), asked });
    // A route that is switched off still counts, so a count is gone by whatever the status.
    const noUse = (now) => ((policy === null || now.left(policy) === null) && (noAnswer(now.status) || now.status >= 500) ? `it answered ${now.status} there` : null);
    const ANOTHER = "something other than the caller's address may have refused it there, such as a limit for all callers together";
    const FROM_THE_END = "it takes an address counted from the end of the list. That is right behind as many proxies of your own as it counts, and a caller who reaches the app without them can still write it";
    // most: the attempts after which the limit has refused there, where no count is told.
    const works = async (most) => {
      if (isPrivate(besideLoopback(interfaces) ?? '')) return end('unknown', 'it works from another address of this machine too, but that is a private one, and the app may believe those alone');
      let least = null;
      for (let k = 0; k < (most ?? 3); k++) {
        const now = await post(`${madeUp()}, ${PROXIES}`);
        const left = most === undefined ? now.left(policy) : null;
        // One made-up address alone was let through just before. Refused now, it is not for where the address is taken from.
        if (now.no) return end('unknown', (await post(madeUp())).no ? ANOTHER : FROM_THE_END);
        if (least !== null && left !== null && left < least) return end('unknown', FROM_THE_END);
        if (noUse(now) || (most === undefined && left === null)) return end('unknown', noUse(now) ?? 'with more than one address in the header its answer did not say which it takes');
        least = left;
      }
      return end('seen');
    };
    // An app that listens on its own machine alone is reached by others through a proxy there, which adds the address it was
    // asked from behind what the caller wrote. So it is asked from there as such a proxy would pass it on.
    const passedOn = async () => {
      if (inFront().told) return end('unknown', 'the app listens only on its own machine, and may do so only because the copy tells it to');
      const told = policy !== null;
      const list = (front) => `${front}, ${PROXIES}`;
      // Whether it is the very last one that counts, by writing others in front of that.
      const last = async (left) => {
        const now = await post(`${madeUp()}, ${madeUp()}, ${madeUp()}, ${PROXIES.split(', ').at(-1)}`, false);
        const is = now.left(policy);
        if (told ? is !== null && is < left : now.no) return await trusted(is ?? left);
        if (noUse(now) || told && is === null) return end('unknown', noUse(now) ?? 'its answer did not say which address of the header it takes');
        return end('unknown', "it takes an address counted from the end of the list, and not the last one. That is right only behind as many proxies of your own as it counts, and with fewer a caller can write it");
      };
      // Where no count is told: how many attempts one address has. What the limit took from this machine before tells less,
      // since the test accounts signed in from here too.
      let most = 3;
      if (!told) {
        const one = madeUp();
        for (most = 1; ; most++) {
          const now = await post(one, false);
          if (now.no) break;
          if (noUse(now)) return end('unknown', noUse(now));
          if (most === ROUNDS * (BURST + 1)) return end('unknown', 'no limit was met there for one made-up address');
        }
        if ((await post(madeUp(), false)).no) return end('unknown', ANOTHER);
      }
      let least = null;
      const fixed = PROXIES.split(', ').at(-1);
      // Whom it believes: one that trusts its own machine alone looks past an address of that, and not past a private one.
      // It takes nothing from a caller who reaches it past the proxy, wherever it listens.
      const trusted = async (left) => {
        const past = async (address) => { const now = await post(`${madeUp()}, ${fixed}, ${address}`, false); return noUse(now) ? null : told ? now.left(policy) !== null && now.left(policy) < left : now.no; };
        const own = await past('127.0.0.77');
        if (own && await past('10.77.0.9') === false) return end('trusted');
        const { elsewhere } = inFront();
        return elsewhere ? end('unknown', `it takes the last address in the header, which is right only where every caller comes through a proxy, and the project sets another address to listen on at ${saidIn(elsewhere)}, where a caller may reach it past that`) : end('last');
      };
      for (let k = 0; k < most; k++) {
        const now = await post(list(madeUp()), false);
        const left = told ? now.left(policy) : null;
        if (now.no) return (await post(madeUp(), false)).no ? end('unknown', ANOTHER) : await last(0);
        if (noUse(now) || told && left === null) return end('unknown', noUse(now) ?? 'with more than one address in the header its answer did not say which it takes');
        if (least !== null && left < least) return await last(left);
        least = left;
      }
      const { adds, anew, another } = inFront();
      if (adds && !anew && !another) return end('passed', saidIn(adds));
      return end('unknown', `it takes the first address in the header, which is right only behind a proxy that writes the header anew${anew ? `, as the one at ${saidIn(anew)} does` : ''}. One that adds to what it was sent, as $proxy_add_x_forwarded_for does, lets a caller choose it`);
    };
    try {
      let had = null;
      for (let k = 0; k < ROUNDS * (BURST + 1); k++) {
        const now = await post();
        if (now.no) {
          if (!k) return end('unknown', 'the first attempt from there was refused already, by a limit that was used up before it');
          const spoofed = await post(madeUp());
          // A limit for all callers together refuses there too, and that is not the header's doing. Where the trick is known to work, it tells the two apart.
          if (spoofed.no) return (await post(madeUp(), false)).no ? end('unknown', ANOTHER) : end('own');
          if (noAnswer(spoofed.status)) return end('unknown', `it answered ${spoofed.status} there`);
          return (await post()).no ? await works(k + 1) : end('unknown', 'its limit there did not hold from one attempt to the next');
        }
        if (noUse(now)) return end('unknown', noUse(now));
        const was = had && policy !== null ? had.left(policy) : null;
        const is = policy !== null ? now.left(policy) : null;
        had = now;
        if (was === null || is === null || is >= was) continue;
        const spoofed = await post(madeUp());
        const s = spoofed.left(policy);
        if (s !== null && (s < is || (s === is && spoofed.no))) return end('own');
        if (s === null || s <= is || spoofed.no) return end('unknown', 'its count there did not say whether the header was believed');
        const last = (await post()).left(policy);
        return last !== null && last < is ? await works() : end('unknown', 'its count there did not go on falling');
      }
      return end('unknown', 'no limit was met from there');
    } catch (e) {
      if (e.code !== 'ECONNREFUSED') return end('unknown', `it could not be asked from there (${e.message})`);
      try { return await passedOn(); } catch (again) { return end('unknown', `the app listens only on its own machine, and it could not be asked there again (${again.message})`); }
    }
  };
  // what: what the header did, seen from the app's own machine.
  const spoofable = async (r, n, { policy, what, requests }) => {
    const said = { key: `${r.method} ${r.path}`, endpoints: ep(r), locations: at(r) };
    const note = 'Key the limiter on the socket address (or the address your own proxy sets, once the server is told which proxy that is) and on the account, never on a header the client sends.';
    const before = http.sent();
    const from = { beside: 0 };
    const row = probed.find((p) => p.check === 'limiter-spoofable-key' && p.method === r.method && p.route === r.path);
    // Whatever stops the second asking, this is no route where nothing was seen.
    if (copy && row) Object.assign(row, { outcome: 'unclear', reason: "the trick works from the app's own machine, and asking again from another address did not end" });
    const b = copy ? await besides(r, n, policy, from) : null;
    const aside = http.sent() - before;
    // Without the check's name: a note that names one says that it did not run.
    if (from.beside) notes.push(`live: POST ${r.path} was asked ${from.beside} ${from.beside === 1 ? 'time' : 'times'} from ${besideLoopback(interfaces)}, which is this machine's own address and not loopback`);
    const all = [...requests, ...(b?.asked ?? [])];
    if (/^(?:seen|passed)$/.test(b?.from) && row) { delete row.outcome; delete row.reason; }
    if (!b || b.from === 'seen' || b.from === 'passed') add('limiter-spoofable-key', { ...said, requests: all, note, message: `${what}: the limiter keys on a header any caller writes.${!b ? '' : b.from === 'seen' ? ' Asked from another address, it did the same.' : ` The app listens only on its own machine, so it was asked again as a proxy there would pass it on, with other addresses behind the made-up one, and it did the same. The proxy of this project adds to the header: ${b.why}.`}` });
    else if (b.from === 'own') {
      if (row) Object.assign(row, { outcome: 'not-seen', reason: 'the app believes X-Forwarded-For only from its own machine' });
      add('limiter-spoofable-key', { ...said, severity: 'info', requests: all, beside: 'own', message: `POST ${r.path} counts attempts by X-Forwarded-For only for a request from the app's own machine. Asked from another address, the header changed nothing. That is as it should be where your own proxy runs on that machine and writes the header itself.`, note: 'Nothing to change where the only way to the app is a proxy on the same machine that writes X-Forwarded-For anew. Look at how yours sets it.' });
    } else if (b.from === 'trusted') {
      if (row) Object.assign(row, { outcome: 'not-seen', reason: 'the app believes X-Forwarded-For only from its own machine' });
      add('limiter-spoofable-key', { ...said, severity: 'info', requests: all, beside: 'last', message: `POST ${r.path} counts attempts by the last address in X-Forwarded-For that is not its own machine's, so it believes only a proxy that runs there. Asked as such a proxy would pass it on, what a caller wrote in front changed nothing.`, note: 'Nothing to change where your proxy runs on the same machine and adds the address of the caller to X-Forwarded-For, or writes it anew. One that hands the header on as it came lets a caller choose it.' });
    } else if (b.from === 'last') {
      if (row) Object.assign(row, { outcome: 'not-seen', reason: 'the app listens only on its own machine, and counts by the last address in X-Forwarded-For, which a proxy there adds' });
      add('limiter-spoofable-key', { ...said, severity: 'info', requests: all, beside: 'last', message: `POST ${r.path} counts attempts by the last address in X-Forwarded-For, and the app listens only on its own machine, as the code sets it. Asked as a proxy there would pass it on, with the address of its caller last, what a caller wrote in front changed nothing. That is right behind a proxy that adds the address it was asked from.`, note: 'Nothing to change where the only way to the app is a proxy on the same machine that adds the address of the caller to X-Forwarded-For, or writes it anew. Look at how yours sets it: one that hands the header on as it came lets a caller choose it.' });
    } else {
      const why = `the trick works from the app's own machine, and whether it works for any caller is not known: ${b.why}`;
      if (row) Object.assign(row, { outcome: 'unclear', reason: why });
      add('limiter-spoofable-key', { ...said, requests: all, beside: 'unknown', message: `${what}. That was asked from the app's own machine.`, note });
      byHand(out.at(-1), `whether it works for any caller is not known: ${b.why}`);
    }
    return aside;
  };

  // ---- auth-rate-limit and limiter-spoofable-key (k28, k30) ----
  // Each sign-in route gets ROUNDS rounds: a first attempt, then a burst of
  // BURST, one request at a time (never in parallel), each round under a
  // name no other round uses, then one request to a control route. Counts
  // decide first: a 429, a Retry-After on another 4xx answer, or a
  // RateLimit-Remaining that falls is a limit. A 5xx is never one, Retry-After
  // or not: a route that only errors would otherwise read as limited. Only with none of those is
  // the timing read: every round slowed is a delay (info), none slowed is
  // no limit (a finding), a mix is "Timing unreliable" (info).
  if (wants('auth-rate-limit') || wants('limiter-spoofable-key')) await tryRun('rate limits', async () => {
    paced = false;
    const auth = routes.filter((r) => r.method === 'POST' && AUTH_PATH.test(r.path) && !r.path.includes(':'));
    // The control: a cheap route no limiter on a sign-in route covers, a
    // GET with no parameter, outside sign-in, needing no session and naming
    // no middleware of its own; a health check first. Its own time is
    // checked: if it slows too, it is not used.
    const control = routes.filter((x) => x.method === 'GET' && !x.path.includes(':') && !AUTH_PATH.test(x.path) && !x.signedIn && !x.own && !(x.app && x.may('read', false)))
      .sort((x, y) => Number(!/health|ping|status|ready|alive/i.test(x.path)) - Number(!/health|ping|status|ready|alive/i.test(y.path)))[0] ?? null;
    const ms = (v) => `${v.toFixed(1)} ms`;
    // A request budget, not a route count: each route is started only while
    // the budget still covers the most it can cost (ROUTE_MOST), and every
    // route it does not cover is reported as not tested, by name.
    const start = http.sent();
    // Two more for a followed route: one to it, one to a path the app does
    // not have.
    let aside = 0;
    const tested = [];
    for (const r of auth) {
      const left = rateBudget - (http.sent() - start - aside);
      if (left < ROUTE_MOST) {
        const message = `Not tested: POST ${r.path} was sent no sign-in attempts. The rate-limit probe's budget of ${rateBudget} requests (at most ${ROUTE_MOST} a route) had ${left} left after the ${tested.length} sign-in route${tested.length === 1 ? '' : 's'} before it (${tested.map((x) => `POST ${x}`).join(', ')}), so whether it is limited is not judged.`;
        ran('auth-rate-limit', r.method, r.path, 'skipped', 'the rate-limit probe\'s request budget ran out before it');
        ran('limiter-spoofable-key', r.method, r.path, 'skipped', 'the rate-limit probe\'s request budget ran out before it');
        if (wants('auth-rate-limit')) add('auth-rate-limit', { key: `${r.method} ${r.path}`, severity: 'info', endpoints: ep(r), locations: at(r), requests: [], message, note: 'Nothing was judged on this route: check its limit with a scan of fewer sign-in routes, or by hand.' });
        else notes.push(`live limiter-spoofable-key: ${message}`);
        continue;
      }
      if (!may('auth-rate-limit', r, 'account')) { ran('limiter-spoofable-key', r.method, r.path, 'skipped', r.may('account', false)); continue; }
      tested.push(r.path);
      await each(`rate limits POST ${r.path}`, async () => {
      const missed = async (get, opts) => {
        const asked = http.sent();
        const lost = await unreached('auth-rate-limit', r, await get(), opts);
        aside += http.sent() - asked;
        if (lost) ran('limiter-spoofable-key', r.method, r.path, 'unclear', 'nothing shows that the route was reached');
        return lost;
      };
      if (r.app) {
        const opts = { body: { email: 'kerckhoffs-probe-0@example.invalid', username: 'kerckhoffs-probe-0', password: 'kerckhoffs-probe-wrong-password' } };
        if (await missed(() => send({ method: 'POST', path: r.path, ...opts }), opts)) return;
      }
      let limited = null;
      let fell = null;
      let answer = null;
      let body = null;
      let attempts = 0;
      let ignored = null;
      let counters = null;
      let none = null;
      const raw = [];
      const controls = [];
      let controlRefused = null;
      let before = null;
      if (control) {
        const c = await send({ path: control.path });
        before = c.ms;
        const ch = limitHeaders(c.headers);
        if (refusal(c.status, ch)) controlRefused ??= c.status;
      }
      for (let i = 1; i <= ROUNDS && !limited && !fell && !none; i++) {
        body = { email: `kerckhoffs-probe-${i}@example.invalid`, username: `kerckhoffs-probe-${i}`, password: 'kerckhoffs-probe-wrong-password' };
        const times = [];
        counters = null;
        for (let k = 0; k <= BURST && !limited && !fell && !none; k++) {
          const res = await send({ method: 'POST', path: r.path, body });
          attempts++;
          answer = res;
          times.push(res.ms);
          const h = limitHeaders(res.headers);
          if (refusal(res.status, h)) limited = { ...res, header: h.retryAfter !== null ? `Retry-After: ${shown(h.retryAfter)}` : undefined };
          else if ((fell = fallen(counters, h.counters))) fell.res = res;
          else if (noAnswer(res.status)) none = res.status;
          else if (h.retryAfter !== null) ignored ??= res.status;
          counters = h.counters;
        }
        if (limited || fell || none) break;
        raw.push({ first: times[0], burst: times.slice(1) });
        if (control) {
          const c = await send({ path: control.path });
          controls.push(c.ms);
          const ch = limitHeaders(c.headers);
          if (refusal(c.status, ch)) controlRefused ??= c.status;
        }
      }
      if (ignored !== null) notes.push(`live auth-rate-limit: POST ${r.path} sent Retry-After on a ${ignored} answer; it is read as a limit only on a 4xx answer, never a 5xx, so it was not`);
      // The route may be switched off, or this may be how it turns away who tried too often: neither tells of a limit.
      if (none) {
        const why = `${attempts > 1 ? `after ${attempts - 1} attempt${attempts > 2 ? 's' : ''} ` : ''}it answered ${none}, which is no answer to a sign-in, so whether it is limited is not judged`;
        for (const check of ['auth-rate-limit', 'limiter-spoofable-key']) ran(check, r.method, r.path, 'unclear', why);
        notes.push(`live auth-rate-limit: POST ${r.path}: ${why}`);
        return;
      }
      // A limit that is used up before the first attempt is not one that these attempts met.
      if (limited?.status === 429 && attempts === 1) {
        const why = 'its first attempt was answered 429 already, so a limit was used up before it, and whether it limits attempts to sign in is not judged';
        for (const check of ['auth-rate-limit', 'limiter-spoofable-key']) ran(check, r.method, r.path, 'unclear', why);
        notes.push(`live auth-rate-limit: POST ${r.path}: ${why}`);
        return;
      }
      // Turned away for want of the form token each time: a limit that stands behind that was never reached.
      if (!limited && !fell && answer && lacksFormToken(answer)) {
        const why = `its ${attempts} attempts were refused for the missing form token, so whether it limits attempts to sign in is not judged`;
        for (const check of ['auth-rate-limit', 'limiter-spoofable-key']) { ran(check, r.method, r.path, 'unclear', why); probed.at(-1).lacked = 'form-token'; }
        notes.push(`live auth-rate-limit: POST ${r.path}: ${why}`);
        return;
      }
      // Asked last: an attempt more would count against a limiter that is there.
      if (!r.app && !limited && !fell && await missed(() => answer, { body })) return;
      const last = { method: 'POST', path: r.path, as: 'anonymous', status: http.log.filter((x) => x.path === r.path).at(-1)?.status ?? 0 };
      ran('auth-rate-limit', r.method, r.path);
      if (!limited && !fell) ran('limiter-spoofable-key', r.method, r.path, 'skipped', 'nothing limits it, so there is no limiter key to spoof');
      if (fell) {
        ran('limiter-spoofable-key', r.method, r.path);
        const said = `RateLimit-Remaining${fell.policy ? ` (policy ${fell.policy})` : ''} fell from ${fell.from} to ${fell.to}${fell.limit !== null ? `, limit ${fell.limit}` : ''}${fell.reset !== null ? `, reset ${fell.reset}` : ''}`;
        notes.push(`live auth-rate-limit: POST ${r.path} is limited: ${said}`);
        if (!wants('limiter-spoofable-key')) return;
        // The count with X-Forwarded-For set, then without: a fresh count
        // for the spoofed request, while the plain one goes on falling,
        // means the limiter keys on the header.
        const spoofed = await send({ method: 'POST', path: r.path, body, headers: { 'x-forwarded-for': '203.0.113.77' } });
        const again = await send({ method: 'POST', path: r.path, body });
        const was = counters?.[fell.policy]?.remaining;
        const s1 = limitHeaders(spoofed.headers).counters[fell.policy]?.remaining ?? null;
        const s2 = limitHeaders(again.headers).counters[fell.policy]?.remaining ?? null;
        if (was != null && s1 !== null && s2 !== null && s1 > was && s2 < was) aside += await spoofable(r, tested.length, { policy: fell.policy, requests: [fell.res, { ...spoofed, header: 'X-Forwarded-For: 203.0.113.77' }, again],
          what: `POST ${r.path} counts attempts (${said}), but the next attempt with X-Forwarded-For set to another address gets a fresh count (${s1} remaining), and one without it goes on falling (${s2})` });
        return;
      }
      if (limited) {
        ran('limiter-spoofable-key', r.method, r.path);
        if (!wants('limiter-spoofable-key')) return;
        const spoofed = await send({ method: 'POST', path: r.path, body, headers: { 'x-forwarded-for': '203.0.113.77' } });
        const again = await send({ method: 'POST', path: r.path, body });
        if (spoofed.status !== 429 && again.status === 429) aside += await spoofable(r, tested.length, { policy: null, requests: [limited, { ...spoofed, header: 'X-Forwarded-For: 203.0.113.77' }, again],
          what: `POST ${r.path} limits after repeated attempts (${limited.status}), but the next attempt with X-Forwarded-For set to another address answers ${spoofed.status}, and one without it is limited again` });
        return;
      }
      if (!wants('auth-rate-limit')) return;
      // With a usable control, every round against the probe's very first
      // attempt; without one, each round against its own first attempt.
      const noControl = !control ? 'the app has no route to use as a control (a GET with no parameter, outside sign-in, needing no session and naming no middleware of its own)'
        : controlRefused !== null ? `the control GET ${control.path} was refused (${controlRefused})` : null;
      const ctl = noControl ? null : controlledTiming(raw, controls, before);
      const fallback = noControl ?? (ctl ? null : `the control GET ${control.path} slowed too (${ms(before)} first, then ${controls.map(ms).join(', ')}), so a delay covers it or the machine changed`);
      const rounds = ctl ? ctl.rounds : raw.map((x) => roundTiming(x.first, x.burst));
      const timing = ctl ? { control: control.path, controlFirst: before, baseline: ctl.baseline, rounds } : { control: null, rounds };
      if (fallback) notes.push(`live auth-rate-limit: POST ${r.path}: ${fallback}, so each round is compared with its own first attempt, as before; a delay keyed on the address that stops growing then reads as a mix`);
      const verdict = delayVerdict(rounds);
      const rule = ctl
        ? `each round's last five attempts against the probe's first, all less a control GET ${control.path} (sent before the first attempt and after each round's burst); slowed is a median over ${SLOW.factor} times ${ms(ctl.baseline)} plus ${SLOW.plus} ms`
        : `each round's last five attempts against its own first; slowed is a median over ${SLOW.factor} times the first plus ${SLOW.plus} ms`;
      const perRound = ctl ? rounds.map((x) => ms(x.net)).join(', ') : rounds.map((x) => `${ms(x.median)} against ${ms(x.first)}`).join('; ');
      const how = `${attempts} wrong sign-in attempts, one at a time, in ${ROUNDS} rounds of ${BURST + 1} under a new name each, with no 429, no Retry-After on a refusal and no falling RateLimit-Remaining`;
      const common = { key: `${r.method} ${r.path}`, endpoints: ep(r), locations: at(r), requests: [last], timing };
      if (verdict === 'delay') {
        add('auth-rate-limit', { ...common, severity: 'info',
          message: `POST ${r.path} answered ${how}, and slowed every round (${rule}: ${perRound}): it is limited by a delay. A delay slows a single client, but does not stop parallel ones.`,
          note: 'Refuse attempts over the limit with 429, per account and per address, instead of only delaying them.' });
      } else if (verdict === 'mixed') {
        const n = rounds.filter((x) => x.slowed).length;
        const p = probed.find((x) => x.check === 'auth-rate-limit' && x.method === r.method && x.route === r.path);
        if (p) Object.assign(p, { outcome: 'unclear', reason: 'its timing was unreliable' });
        add('auth-rate-limit', { ...common, severity: 'info',
          message: `Timing unreliable: POST ${r.path} answered ${how}, and ${n} of ${ROUNDS} rounds slowed (${rule}: ${perRound}), so whether it is limited is not judged.${fallback ? ` No control was used: ${fallback}.` : ''}`,
          note: 'Run live mode again to judge the limit.' });
      } else if (verdict === 'none') {
        add('auth-rate-limit', { ...common,
          message: `POST ${r.path} answered ${how}, and no round slowed (${rule}: ${perRound}): nothing limits guessing.`,
          note: 'Limit attempts per account and per address (for example 5 a minute, then a growing delay), answering 429.' });
      }
      });
    }
  });

  if (answered.no > 0 && answered.yes === 0) gaps.push(`live: ${target.href} answered none of the ${answered.no} requests to ${[...new Set(routes.filter((r) => r.app).map((r) => r.app))].join(' and ') || 'the project\'s'} routes differently from a path the app does not have: it may be another app, or this one behind another path`);
  if (late.length) {
    const many = new Set(late.map((l) => l.replace(/^(?:[a-z -]+ )?(?=[A-Z]+ \/|\/)/, ''))).size;
    const said = `live: no time was left to ask ${many} ${many === 1 ? 'route' : 'routes'}, so what the app answers there is not known: ${late.slice(0, 3).join(', ')}${late.length > 3 ? ', ...' : ''}`;
    gaps.push(said);
    // A label without a method is of a path asked in more than one way.
    left = { said, routes: late.map((l) => / (?:([A-Z]+) )?(\/\S*)$/.exec(` ${l}`)).map((m) => (m ? { method: m[1] ?? 'ALL', path: m[2] } : null)) };
  }
  const SECTION = { 'redirect-filter': LED[0], 'auth-rate-limit': 'rate limits', 'limiter-spoofable-key': 'rate limits', 'mass-assignment': 'example requests', 'client-derived-value': 'example requests', 'input-bounds': 'example requests' };
  const PAGE_CHECKS = new Set(['csp-missing', 'csp-unsafe', 'frame-ancestors', 'referrer-policy', 'nosniff', 'stack-headers', 'cookie-flags']);
  const found = (p) => out.some((f) => f.check === p.check && f.where.endpoints?.some((e) => e.method === p.method && e.route === p.route));
  for (const p of probed) {
    if (p.outcome === 'skipped') continue;
    // The checks that read a page share its one request.
    const like = new RegExp(`^${p.route.split('/').map((s) => (s.startsWith(':') ? '[^/]+' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/')}$`);
    const asked = [SECTION[p.check] ?? p.check, ...(PAGE_CHECKS.has(p.check) ? ['pages'] : [])].flatMap((s) => http.log.slice(...(spans.get(s) ?? [0, 0]))).filter((q) => like.test(q.path.split('?')[0]));
    const mine = asked.filter((q) => q.method === p.method);
    const who = new Set(mine.map((q) => q.as));
    if (who.size) p.as = ['anonymous', 'a', 'b'].filter((w) => who.has(w));
    // For the two checks about limits a 429 is the answer. An OPTIONS is asked for the method it names.
    if (p.outcome || SECTION[p.check] === 'rate limits' || found(p)) continue;
    if (mine.length) p.answered ??= mine.at(-1).status;
    if (p.check !== 'csrf' && mine.at(-1)?.noToken) { Object.assign(p, { outcome: 'unclear', reason: NO_TOKEN, lacked: 'form-token' }); continue; }
    if (asked.some((q) => q.status === 429 && (q.method === p.method || q.method === 'OPTIONS'))) Object.assign(p, { outcome: 'unclear', reason: TURNED_AWAY });
  }
  for (const p of probed) {
    if (p.outcome) continue;
    p.outcome = found(p) ? 'seen' : 'not-seen';
  }
  return { findings: out, notes, gaps, left, requests: http.log.length, ms: http.clock(), probed, answersAt: new Map(routes.filter((r) => r.app).map((r) => [`${r.method} ${r.path}`, r.answersAt])) };
}

// A limiter's refusal: a 429, or Retry-After on another 4xx. A 5xx is an
// error, not a limit, whatever it sends with it.
const refusal = (status, h) => status === 429 || (status >= 400 && status < 500 && h.retryAfter !== null);
