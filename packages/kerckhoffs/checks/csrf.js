// csrf (HDR-13): a cookie-authenticated app whose state-changing routes
// accept a request from any site. A page elsewhere can post a form to
// them, and the browser sends the user's cookie along.
//
// Per project (the directory with package.json): the app authenticates by
// cookie when its code reads one (req.cookies, req.session, the Cookie
// header, express-session, cookie-session, iron-session) or sets one. An
// app that authenticates by a bearer token in a header only is not
// exposed, and not judged.
// Per route, in such an app, two findings:
//   - POST, PUT, PATCH and DELETE routes that authenticate the caller
//     (lib/routes.js) with no forgery check before them. One that is only
//     named for one (csrf, csurf, xsrf, doubleCsrf, lusca, sameOrigin,
//     checkOrigin, fetchSite) is left to a person. One finding per file, naming every such
//     route, since one middleware fixes them all;
//   - a GET route that writes (an insert, update or delete, as
//     unauthenticated-write reads them), which no forgery check can
//     protect: a link sends it, with the cookie unless that is Strict. Not one
//     that only notes when a session was last seen or puts off its end, or adds
//     a row that was missing and is the same whoever asks. One finding per route.
// A route is left out where the code shows that another site cannot use it:
// nothing it runs knows the caller by a cookie, a layer before its router
// compares the Origin, or a Next.js handler refuses all but JSON. Where its
// method or its JSON body makes a browser ask first and no answer in the code
// says yes, it is left to a person.
// SameSite cookies are a second layer, not the control (HDR-13): where the
// code sets Lax or Strict, the finding is left to a person.
// On Hono and Fastify, a SameSite=Strict cookie is taken for enough, and a Lax
// one for a form and a WebSocket, where the code sets it on the cookie that
// knows the user, or on every cookie it sets (lib/cookie-site.js), and shows no
// page of someone else's on the same site. A link brings a Lax cookie along, so
// a GET that changes something is still reported. The browser still
// sends it along from another subdomain and from another port of the host:
// where someone else's pages run there, compare the Origin header as well.
// Next.js: route handlers are judged, and middleware.ts counts as the
// forgery check for the paths it matches when it refuses a request whose
// Sec-Fetch-Site or Origin it tests; server actions are not judged (Next.js
// checks their Origin) while the project's next.config leaves
// experimental.serverActions.allowedOrigins out or lists specific hosts.
// An entry with a wildcard (* stands for one label of the host, ** for one
// or more [S67]) lets every host it matches call the actions with the
// visitor's cookie. In a cookie-authenticated project with server actions,
// one finding per wildcard entry, naming the setting:
//   warning  the wildcard sits directly under a public suffix the Public
//            Suffix List names, either section (*.vercel.app, **.co.uk,
//            *.com); or two wildcard labels or ** sit over a suffix the
//            list covers with a wildcard rule (**.ck); or the entry has no
//            fixed label at all (*.*, **.*), so it matches every name of
//            that many labels: anyone can create a host there (lib/psl.js);
//   info     it sits under an ordinary domain (*.staging.example.com):
//            anyone who can create a subdomain there is trusted;
//   info     it matches no host: Next.js never lets a wildcard stand for a
//            whole domain (a bare * or **), compares a label with * inside
//            it (app-*) literally, and takes ** only first [S68].
// Entries that are not string literals are not read, and a note says so.

import { notReadFindings } from '../lib/route-frameworks.js';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { existsSync } from 'node:fs';
import { jsFiles, readJs, routesIn, middlewareOf, authenticatedAt } from '../lib/routes.js';
import { projectOf } from '../lib/refs.js';
import { closing, isPunct, isName, tokenize } from '../lib/js.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { accesses, dataOp, hasInput, namesCaller, judgeApps, operations, ownWrites, answers, authAt, authsIn, found, place as placeOf, find, shownBy, signsIn, refusals } from '../lib/app/judge.js';
import { kept, quiet, restsOn } from '../lib/app/quiet.js';
import { specOf } from '../lib/app/known.js';
import { loosely, namesSite, openHost, whole } from '../lib/app/origin.js';
import { needs } from '../lib/app/schema.js';
import { alts, chain, isStr, keepEither, reaches, settled, SIGN_IN } from '../lib/app/values.js';
import { outsideRoutes } from '../lib/aside.js';
import { TEST as TESTS, apps } from '../lib/app/index.js';
import { cookieSite, hostPerCustomer, sharesDomain } from '../lib/cookie-site.js';
import { checked } from '../lib/extension.js';
import { section as suffixSection, wildcardRuleOver } from '../lib/psl.js';
import { weigh } from '../lib/app/weigh.js';
import { byHand as leftToPerson } from '../lib/by-hand.js';
import { PLAIN } from '../lib/plain.js';
import { refusedBefore, refusedIn } from '../lib/refusal.js';
import { keepReason } from '../lib/reasons.js';
import { follower } from '../lib/follow.js';
import { expressRoutes } from '../lib/handlers.js';
import { sentNames } from '../lib/standing.js';
import { behind, keepsNothing, knownByCookie, layersOn, letsEverySite, opensSession, overridesMethod, provedByProgram, readsOnlyJson, sameSiteOf, textsOf, turnsOthersAway, wantsJson } from '../lib/guards.js';
import { Quiet } from '../lib/quiet.js';
import { callerFor, eachFrom, everyPlace, bestOf, programFor, sitesFor } from '../lib/proofs.js';
import { writesOnGet } from '../lib/sentences.js';

const NO_COOKIE = 'whoever calls is known by a header that a browser never sends by itself';
const NOBODY = 'nothing on the way to it reads a cookie, so what another site sends carries the rights of nobody';
const SIGNS_IN = 'it reads no cookie, and it hands one to whoever sends the request: a page on another site can sign a visitor in to an account that is not theirs';
// Why no other site can use the caller's rights here: proved, or the reason to ask a person.
const forged = (follow, way, w) => {
  if (knownByCookie(follow, way.home, way.r, way.uses, way.ctx) !== 'no') return {};
  if (everyPlace(way.ctx, w, (k) => callerFor(follow, way, k))?.proof) return { proof: NO_COOKIE };
  return opensSession(follow.reach(way.ctx, [way.r.handler.from, way.r.handler.to])) ? { why: SIGNS_IN } : { proof: NOBODY };
};
const TEST = outsideRoutes(TESTS);
export const CHECK = 'csrf';
// What another site can still do where the cookie is not sent along with a
// form of its own: nothing the code can settle.
const ASKED_FIRST = 'no form can send this method, and a script on another site has the browser ask the server first; nothing in the code answers yes, and whether something in front of it does is not here';
const PASSED_ON = 'the handler written here calls next() and changes nothing itself, and what answers after it was not found';
// What is refused after the change holds no change back.
const firstWrite = (trace) => { const own = new Set(ownWrites(trace).map((w) => w.e)); const i = trace.events.findIndex((e) => own.has(e)); return i < 0 ? Infinity : i; };
const HELD_BACK = {
  lax: 'the code sets a cookie SameSite Lax, and a browser does not send that with a form on another site; it still does from another subdomain of this one, and whether anyone else has pages there is not in the code',
  strict: 'the code sets a cookie SameSite Strict, and a browser does not send that from another site; it still does from another subdomain of this one, and whether anyone else has pages there is not in the code',
  unclear: 'the code sets cookies with a SameSite of their own, and which of them says who is signed in could not be told',
  near: 'whether anyone else has pages on another subdomain of this one is not in the code',
  library: 'the session library sets its cookie SameSite Lax unless it is told otherwise, and no other setting was found; a page on another subdomain of this one could still send it',
};
// Next.js: cookies() from next/headers, request.cookies, and the session
// libraries that keep the session in a cookie (next-auth, Auth.js, Clerk,
// Supabase's SSR client).
// A file without the imports whose names it never uses: a package that is only taken in reads no cookie.
const used = (text) => text.replace(/^[ \t]*import\s+([\w$]+)\s+from\s+['"][^'"\n]+['"];?|(?<=;[ \t]*)import\s+([\w$]+)\s+from\s+['"][^'"\n]+['"];?/gm, (whole, a, b, at) => (new RegExp(`(?<![\\w$])${(a ?? b).replace(/\$/g, '\\$')}(?![\\w$])`).test(text.slice(0, at) + text.slice(at + whole.length)) ? whole : ''));
const COOKIE_MADE = /\bres(?:ponse)?\.cookie\s*\(|\bcookieSession\s*\(|\bsession\s*\(\s*\{|\bset_?[cC]ookie\s*\(|\bcookies(?:\(\))?\.set\s*\(/;
const COOKIE_AUTH = /\bcookies\s*\(\s*\)|\.cookies\.(?:get|set|has)\s*\(|['"`](?:next-auth|@auth\/[\w-]+|@clerk\/nextjs[\w/-]*|@supabase\/ssr)['"`]|\breq\.cookies\b|\breq\.session\b|headers\.cookie\b|['"`]cookie['"`]|express-session|cookie-session|cookieSession|iron-session|getIronSession|\bres\.cookie\s*\(|['"`]set-cookie['"`]/i;
const GUARD_NAME = /csrf|xsrf|csurf|lusca|sameOrigin|sameSite|checkOrigin|verifyOrigin|originCheck|fetchSite|secFetch/i;
const GUARD_TEXT = /sec-fetch-site|x-csrf-token|x-xsrf-token|csrf|\bheaders\.origin\b|\[['"`]origin['"`]\]|\.get\(\s*['"`]origin['"`]\s*\)/i;
const WRITE_SQL = /^\s*(?:with\b[\s\S]*?\b)?(?:insert|update|delete)\b/i;
const WRITE_CALL = /^(?:insert|insertOne|insertMany|update|updateOne|updateMany|upsert|delete|deleteOne|deleteMany|remove|destroy|create|save)$/;

const ENTRY = /(?:^|\/)(?:(?:log|sign)-?(?:in|up|out|off)(?:-(?:options|verify|challenge))?|2fa\/verify|register|refresh(?:-?token)?|forgot-?password|reset-?password)$/i;
const AT_THE_DOOR = 'it signs a visitor in or out or renews the session, and how much it matters that another site can start that is for whoever runs the app to say';
const DOES = /(?:^|[/_-])(?:un\w+|delete|remove|disconnect|cancel|approve|reject|revoke|reset|toggle|enable|disable|activate|deactivate|leave|join|accept|decline|archive|restore|clear|add|set|update|change|transfer|purge|destroy|subscribe|follow|like|vote|publish|promote|demote|ban|mark)(?:[/_:-]|$)/i;
// Why a GET that changes something may be nothing another site gains by, or
// null where the request picks what is changed or the path says what it does.
function mild(ctx, r) {
  const { tokens } = ctx;
  const { from, to, req } = r.handler;
  if (/(?:log|sign)-?(?:out|off)/i.test(r.path)) return 'it signs the visitor out, and how much that matters is for whoever runs the app to say';
  const sent = req ? [...sentNames(ctx, from, to, ['params', 'query'].map((p) => [req, p])).values()] : [];
  const named = [...r.path.matchAll(/:(\w+)/g)].map((m) => m[1]);
  if ([...sent, ...named].some((f) => /token|code|state|signature|sig$|hash|key|nonce|ticket/i.test(f))) return 'the request carries a token or a code, which another site would have to know';
  if (named.length || sent.length || DOES.test(r.path)) return null;
  return 'nothing in the request picks what it changes, so a visit from elsewhere may do no more than one of their own';
}

function writesIn(ctx, from, to) {
  const { tokens } = ctx;
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(') || !isPunct(tokens[i - 1], '.')) continue;
    if (WRITE_CALL.test(t.value) && !keepsNothing(ctx, from, i)) return i;
    if (['query', 'execute', 'exec', 'run', 'none', 'any', 'one'].includes(t.value) && closing(tokens, i + 1) > 0) {
      const first = tokens[i + 2];
      if (first && (first.type === 'str' || first.type === 'tpl') && WRITE_SQL.test(first.value)) return i;
    }
  }
  return -1;
}

const extension = (locations, note) => checked({ strength: 'MUST', cwe: ['CWE-352'], asvs: ['v5.0.0-3.5.1', 'v5.0.0-3.5.3'], top10: ['A01:2025'], fix: { kind: 'guided', locations, note } });

const NEXT_CONFIGS = ['next.config.js', 'next.config.mjs', 'next.config.cjs', 'next.config.ts', 'next.config.mts'];

// The entries of serverActions.allowedOrigins in a project's next.config:
// { file, entries: [{ value, line, column }] }, or null with no such
// setting. A non-literal entry (a variable, a spread) is noted, not read.
function allowedOrigins(root, project, notes) {
  const dir = project === '.' ? '' : project;
  for (const name of NEXT_CONFIGS) {
    const file = dir ? posix.join(dir, name) : name;
    if (!existsSync(join(root, file))) continue;
    let tokens;
    try { tokens = tokenize(decode(readFileSync(join(root, file)))); } catch (e) { notes.push(`${file}: not read as JavaScript (${e.message}); serverActions.allowedOrigins not judged`); return null; }
    for (let i = 0; i < tokens.length; i++) {
      if (!isName(tokens[i], 'allowedOrigins') || !isPunct(tokens[i + 1], ':') || !isPunct(tokens[i + 2], '[')) continue;
      // The object holding it must be the value of serverActions.
      let d = 0;
      let open = -1;
      for (let k = i - 1; k >= 0; k--) {
        if (isPunct(tokens[k], '}')) d++;
        else if (isPunct(tokens[k], '{')) { if (d === 0) { open = k; break; } d--; }
      }
      if (open < 2 || !isPunct(tokens[open - 1], ':') || !isName(tokens[open - 2], 'serverActions')) continue;
      const end = closing(tokens, i + 2);
      const entries = [];
      for (let k = i + 3; k < end; k++) {
        const t = tokens[k];
        if (isPunct(t, ',')) continue;
        if (t.type === 'str') entries.push({ value: t.value, line: t.line, column: t.column });
        else { notes.push(`${file}:${t.line}: an entry of serverActions.allowedOrigins that is not a string literal is not read`); while (k < end && !isPunct(tokens[k + 1], ',')) k++; }
      }
      return { file, entries };
    }
    return null;
  }
  return null;
}

// How Next.js reads a wildcard entry [S67, S68]: { kind, suffix } with
// kind 'none' (it matches no host), 'public' (the hosts it admits are
// under a public suffix: anyone can create one) or 'domain' (under an
// ordinary domain); suffix is what follows the last wildcard label, port
// aside, and pslSection the list's section for a public one.
export function wildcardReach(entry) {
  const host = entry.toLowerCase().replace(/:\d+$/, '');
  const labels = host.split('.');
  if (labels.length < 2 || labels.some((l) => l === '') || labels.some((l) => l.includes('*') && l !== '*' && l !== '**') || labels.slice(1).includes('**')) return { kind: 'none', suffix: null };
  let last = -1;
  labels.forEach((l, k) => { if (l === '*' || l === '**') last = k; });
  const suffix = labels.slice(last + 1).join('.');
  // All wildcards and at least two labels (*.*, **.*): Next.js's guard
  // stops only a one-label pattern, so this matches every name of that
  // many labels, example.com included: anyone's.
  if (!suffix) return { kind: 'public', suffix: '', pslSection: null };
  const pslSection = suffixSection(suffix);
  if (pslSection) return { kind: 'public', suffix, pslSection, via: 'rule' };
  // Two labels or more of wildcard over a suffix the list covers with a
  // wildcard rule (**.ck, *.*.ck): the names they admit include ones
  // anyone can register.
  const deep = labels[0] === '**' || last >= 1;
  const over = deep ? wildcardRuleOver(suffix) : null;
  if (over) return { kind: 'public', suffix, pslSection: over, via: 'wildcard' };
  return { kind: 'domain', suffix, pslSection: null };
}

// Which hosts a wildcard entry admits, in words.
function admits(entry, suffix) {
  const lead = entry.toLowerCase().replace(/:\d+$/, '').split('.');
  return lead[0] === '**' && lead.filter((l) => l === '*' || l === '**').length === 1 ? `any host under ${suffix}` : `hosts ${lead.slice(0, lead.length - suffix.split('.').length).length === 1 ? 'one label' : 'some labels'} under ${suffix}`;
}

const inHeader = (w) => {
  const list = w.name === 'authenticateRequest' && settled(w.args?.[1] ?? { k: 'c' }).props?.get('acceptsToken');
  const all = !list ? [] : settled(list).k === 'arr' ? settled(list).items : [settled(list)];
  return all.length > 0 && all.every((q) => isStr(q) && !/^(?:session_token|any)$/.test(q.v));
};
const SESSION_CALL = /session|getAuth|getUser|currentUser|authenticate|validateRequest|^auth$|^handler$/i;
// Whether what proves the caller travels by itself: a cookie, or all the
// request's headers handed to a session library.
function byCookie(auth) {
  if (auth.cookie) return true;
  // Clerk looks for these in the Authorization header alone.
  if (!auth.by || find(auth.by, inHeader)) return false;
  return !!find(auth.by, (w) => w.src?.in === 'cookie' || (w.src?.in === 'header' && w.src.path[0] === 'cookie') || w.session || (w.k === 'x' && w.call && SESSION_CALL.test(w.name ?? '') && (w.args ?? []).some((a) => find(a, (q) => !!q.cred || q.k === 'ctx' || q.k === 'hreq'))));
}
// Whether a request another site makes a browser send is taken for the
// user's: everything asked of the caller comes along by itself, as a cookie
// and an address do. A token the page itself has to add does not.
function rides(facts) {
  const all = authsIn(facts).filter((a) => !a.place && !(a.how === 'a shared secret' && SEEN.test(a.by?.name ?? '')));
  // body.userId !== sub: that they are the same is nothing a browser keeps back.
  return all.some(byCookie) && all.every((a) => byCookie(a) || a.how === 'a check of the caller' && SEEN.test(a.by?.name ?? '') || a.by && find(a.by, (w) => w.src?.in === 'cookie'));
}

// The SameSite a cookie is set with, every way the code may set it: 'none',
// 'absent' (Safari and Firefox send such a cookie from any site), 'lax',
// 'strict', or 'unknown'.
function sitesOf(e) {
  const args = (e.args ?? []).slice(3);
  if (!args.length) return ['absent'];
  return alts(settled(args.at(-1))).flatMap(({ v }) => {
    const o = settled(v);
    if (o.k === 'c' && (o.v === undefined || o.v === null)) return ['absent'];
    if (o.k !== 'obj') return ['unknown'];
    const same = o.props.get('sameSite');
    if (!same) return [o.spread.length ? 'unknown' : 'absent'];
    return alts(settled(same)).map((a) => { const w = settled(a.v); return isStr(w) && /^(?:none|lax|strict)$/i.test(w.v) ? w.v.toLowerCase() : w.k !== 'c' ? 'unknown' : w.v === true ? 'strict' : w.v ? 'unknown' : 'absent'; });
  });
}
const NO_NAME = { k: 'c', v: null };
// domain: '.example.com': sent to every host under it.
const widened = (e) => alts(settled((e.args ?? []).slice(3).at(-1) ?? NO_NAME)).some(({ v }) => { const d = settled(v).k === 'obj' && settled(v).props.get('domain'); return !!d && alts(settled(d)).some((a) => a.v.k !== 'c' || !!a.v.v); });
// { sameSite: production ? 'none' : 'lax' }, given to a library or a plugin that
// sets the cookie itself.
function wideIn(tokens) {
  for (let i = 0; i + 2 < tokens.length; i++) {
    if (!(isName(tokens[i], 'sameSite') || tokens[i].type === 'str' && tokens[i].value === 'sameSite') || !isPunct(tokens[i + 1], ':')) continue;
    for (let k = i + 2; k < tokens.length && !isPunct(tokens[k], [',', '}', ';']); k++) if (tokens[k].type === 'str' && /^none$/i.test(tokens[k].value)) return tokens[k];
  }
  return null;
}
const inCookie = (w) => w.src?.in === 'cookie' && !!w.src.path[0] && w.src.path[0] !== '*';
const namesOf = (facts) => authsIn(facts).filter(byCookie).map((a) => a.by && find(a.by, inCookie)?.src.path[0]);

const NOTHING = (v) => v.k === 'c' && (v.v === undefined || v.v === null || v.v === '');
const fromBrowser = (h) => (v) => v.k === 'x' && v.src?.in === 'header' && h.test(v.src.path[0] ?? '');
const ORIGIN = /^(?:origin|referer)$/;
const holds = { origin: reaches(fromBrowser(ORIGIN)), site: reaches(fromBrowser(/^sec-fetch-site$/)), type: reaches(fromBrowser(/^content-type$/)), host: reaches((v) => ['url'].includes(v.src?.in) || fromBrowser(/^(?:x-forwarded-)?host$/)(v)) };
const field = reaches((v) => ['body', 'query', 'header'].includes(v.src?.in) && !!v.src.path.length);
const unguessed = reaches((v) => v.src?.in === 'cookie' || !!v.session || !!v.verified || v.k === 'x' && !!v.call && !v.pure);
const ONLY_PARTLY = /^(?:includes|startsWith|endsWith|indexOf|search|length|typeof|test|match)$/;
// v itself, through trim(), split()[0] and ?? ''.
function plainly(v) {
  const been = new Set();
  while (v?.k === 'x' && !v.src && !been.has(v)) { been.add(v); v = v.k === 'x' && (v.pure || v.conv || /^\d+$/.test(v.name ?? '')) ? v.recv ?? v.deps?.[0] : v.deps?.length === 2 && v.deps[1].k === 'c' ? v.deps[0] : null; }
  return v ?? null;
}
const nullListed = (v) => v.k === 'arr' && v.items.some((i) => isStr(i) && i.v === 'null');

// What a request from another site would fail here: 'origin' (what the
// browser itself says of the page), 'header' (one that only a script the
// app's CORS policy lets in can add), 'token' (one it cannot know), or null.
// Only what a header is held against counts: another site sends an Origin too.
export function stops(f) {
  // One way or the other was taken, and which is not known: no better than
  // the weaker. csrf() lets a request in when either of its tests does.
  if (f.is === 'csrf') {
    if (f.how !== 'either') return f.tests && !f.tests.every((t) => t.some(stops)) ? null : 'origin';
    const each = f.ways.filter((w) => !w.empty).map((w) => stops(w.fact ?? w));
    return !each.length || each.includes(null) ? null : each.find((s) => s !== 'origin') ?? each[0];
  }
  const pairs = f.eq ? [f.eq, [f.eq[1], f.eq[0]]] : [];
  const place = found(f);
  if (place?.recv && (place.args ?? []).some(holds.origin) && !holds.origin(place.recv) && !nullListed(place.recv)) return 'origin';
  if (!f.t) return pairs.some(([p, q]) => holds.site(p) && isStr(q) && q.v === 'cross-site') ? 'origin' : null;
  for (const [p, q] of pairs) {
    if (NOTHING(q) || ONLY_PARTLY.test(p.name ?? '')) continue;
    if (holds.origin(p) && !holds.origin(q) && !(isStr(q) && q.v === 'null') && (q.k === 'c' || !field(q) || holds.host(q))) return 'origin';
    if (holds.site(p) && isStr(q) && /^(?:same-origin|same-site|none)$/.test(q.v)) return 'origin';
    if (holds.type(p) && isStr(q) && /json/.test(q.v)) return 'header';
    if (secretPair(p, q)) return 'token';
    // header !== query: with neither sent, nothing differs from nothing.
    if (plainly(p)?.src?.in === 'header' && CUSTOM.test(plainly(p).src.path[0] ?? '') && !['body', 'query', 'header', 'param'].includes(plainly(q)?.src?.in)) return 'header';
  }
  if (!f.v) return null;
  const { v } = f;
  if (loosely(v)) return null;
  if (v.holding && [...v.holding].some(stops) || /^\d+$/.test(v.name ?? '') && v.recv?.holding && [...v.recv.holding].some(stops)) return 'origin';
  const [a] = v.args ?? [];
  if (v.k === 'x' && v.recv && (v.pure || v.recv.store || /^(?:starts|ends)With$/.test(v.name ?? ''))) {
    if (['includes', 'has', 'some'].includes(v.name) && a && (holds.origin(a) || holds.site(a)) && !holds.origin(v.recv) && !nullListed(v.recv)) return v.recv.k === 'arr' && v.recv.items.some((i) => i.v === 'cross-site') ? null : 'origin';
    // text/plain and the two a form sends are what another site may send unasked.
    if (['includes', 'has'].includes(v.name) && a && holds.type(a) && !holds.type(v.recv)) return find(v.recv, (w) => isStr(w) && /^(?:text\/plain|multipart\/form-data|application\/x-www-form-urlencoded)/i.test(w.v)) ? null : 'header';
    if (v.name === 'test' && a && v.re) return holds.origin(a) ? (whole(v.re.v) ? 'origin' : null) : holds.type(a) && /^\^application\\?\/(?:[^|]*)json/.test(v.re.v) ? 'header' : null;
    if (isStr(a) && holds.origin(v.recv)) return v.name === 'endsWith' && /^(?:\.|https?:\/\/)/.test(a.v) && !(a.v[0] === '.' && openHost(a.v)) || v.name === 'startsWith' && /^https?:\/\/[^/]+(?:\/|:)$/.test(a.v) ? 'origin' : null;
    // `.${domain}`, whatever the domain is: only names under it end so.
    if (a?.k === 'tpl' && v.name === 'endsWith' && holds.origin(v.recv) && typeof a.parts[0] === 'string' && /^(?:\.|https?:\/\/)/.test(a.parts[0])) return 'origin';
    if (isStr(a) && holds.type(v.recv)) return v.name === 'startsWith' && /json/.test(a.v) ? 'header' : null;
  }
  if (v.k === 'x' && v.call && !v.pure) {
    const args = [...(v.args ?? []), ...(v.recv && !v.recv.ext ? [v.recv] : [])].flatMap((q) => (q.k === 'arr' ? q.items : q.k === 'obj' ? [...q.props.values()] : [q]));
    if (args.some((p) => args.some((q) => p !== q && secretPair(p, q)))) return 'token';
    if (args.some(holds.origin)) return 'origin';
    if (args.some((q) => saysCsrf(q) && field(q)) || /csrf|xsrf/i.test(v.name ?? '') && args.some((q) => q.cred || q.k === 'ctx' || q.k === 'hreq')) return 'token';
  }
  const bare = plainly(v);
  if (bare?.src?.in === 'header' && (v === bare || v.pure || v.conv) && CUSTOM.test(bare.src.path[0] ?? '')) return 'header';
  return null;
}
const CUSTOM = /csrf|xsrf|^authorization$|^hx-|^turbo-frame$|^x-(?!forwarded|real-ip|client-ip|request-|vercel|cloud|amz|b3-|envoy|azure|trace|correlation|original|scheme|country|nf-|render|railway|fly)/;
const saysCsrf = reaches((w) => /csrf|xsrf/i.test(w.name ?? ''));
// Type your username to confirm: anyone can read it.
const SEEN = /^(?:user_?name|name|slug|title|email|handle|u?id|sub|domain|(?:user|org(?:ani[sz]ation)?|account|team|tenant|owner|member|author|customer|workspace|profile)_?id)$/i;
// note.version, read from a table: a count or a date is no secret, and nothing
// but what the column is called says that it is one.
const TOKEN = /csrf|xsrf|token|nonce|secret/i;
const ofRow = (q) => { let at = q; while (at?.k === 'x' && !(at.call && dataOp(at)) && (at.recv || at.deps?.length)) at = at.recv ?? at.deps[0]; return at?.k === 'x' && !!at.call && !!dataOp(at); };
const plainRow = (q) => { const named = q.conv || q.pure ? settled(q.recv ?? q.args?.[0] ?? q.deps?.[0] ?? q) : q; return ofRow(q) && !TOKEN.test(named.name ?? ''); };
// A field the page sent, equal to something another site cannot read.
const secretPair = (p, q) => p.k !== 'c' && q.k !== 'c' && ['body', 'query', 'header'].includes(plainly(p)?.src?.in) && !holds.origin(p) && !holds.type(p) && plainly(q) !== plainly(p) && unguessed(q) && !plainRow(q) && !SEEN.test(q.name ?? '');
// A browser that sends no Origin is an old one, but a page can ask that no
// Referer be sent: the way of a request
// without it is no hole beside a check of the header.
const absent = (f) => {
  if (f.is === 'csrf') return !!f.empty;
  const v = plainly(f.v ?? f.eq?.find((q) => q.k !== 'c'));
  return !!v && v.src?.in === 'header' && /^(?:origin|sec-fetch-site)$/.test(v.src.path[0] ?? '') && (f.v ? !f.t && f.v === v : f.t && f.eq.some(NOTHING));
};
keepEither('csrf', (f) => (stops(f) ? { key: f.key, fact: f } : absent(f) ? { key: f.key, empty: true } : null), true);
// The origin that asks, written back by hand with credentials allowed.
const said = (trace, name) => trace.events.filter((e) => e.type === 'header' && e.name?.v?.toLowerCase?.() === name);
const echoes = (trace) => said(trace, 'access-control-allow-credentials').length > 0 && said(trace, 'access-control-allow-origin').some((e) => ![...e.facts].some(namesSite) && alts(settled(e.v)).some((a) => { const v = plainly(a.v); return v?.src?.in === 'header' && v.src.path[0] === 'origin' && ![...a.facts].some(namesSite); }));
const letsAny = (facts, trace) => facts.some((f) => f.is === 'cors' && f.reflects) || echoes(trace);
// The fact or the event that shows it, or null.
function refusesOthers(facts, trace, framework, jsonOnly = false) {
  // An app that answers any site's preflight lets it add what header it likes,
  // and with credentials allowed, read the token it is to send back.
  const open = letsAny(facts, trace);
  const held = facts.find((f) => { const s = stops(f); return s && !(open && (s !== 'origin' || f.how === 'csrfProtection')); });
  if (held) return held;
  // A JSON body that must hold something: hono/validator reads it only from
  // a request sent as JSON, which another site cannot send unasked.
  const filled = (w) => w.src?.in === 'body' && w.src.valid && !w.src.unsure && (w.src.header || jsonOnly) && !w.src.form && !w.src.path.length && needs(w.schema);
  // Fastify holds the body against the route's schema before the handler runs.
  const sent = !open && framework === 'Fastify' && [...trace.bodies ?? []].map(settled).find(filled);
  if (sent) return sent;
  const read = !open && trace.events.find((e) => find(e.v, (w) => trace.bodies?.has(w) && filled(w)));
  if (read) return read;
  // Fastify reads JSON and plain text unless it is given another parser, and
  // plain text has no fields: what another site sends leaves each one unset.
  const field = (v) => !!find(v, (w) => w.src?.in === 'body' && w.src.json && w.src.path.length, (w) => w.k === 'any' && w.alts.some((a) => a.v.k === 'c' && a.v.v !== undefined));
  const writes = ownWrites(trace);
  return !open && !trace.forms && (facts.some((f) => f.t && f.v && field(f.v)) || writes.length > 0 && writes.every(({ e }) => field(e.v))) ? { type: 'json' } : null;
}
// Kept for the sign-in itself, whichever route it happens on; and the GETs
// that OAuth itself sends the browser to.
const BOOKKEEPING = /^(?:user_?|auth_?|login_?)?sessions?$|^(?:auth_?|login_?|sso_?|session_?|oauth_?)?(?:handoffs?|nonces?|(?:email_?)?verifications?|verification_?(?:tokens?|codes?))$|(?:oauth|auth|login)_?states?|cache/i;
// A table of sessions with nothing of a sign-in in it: a coach's, a class's.
const lessons = (op) => /sessions?$/i.test(op.table) && !!op.columns && !op.columns.some((c) => /expir|token|hash|user_?agent|\bip\b/i.test(c));
// An answer kept for a while under a key: nothing of the user's changes.
const EXPIRES = /^(?:expirationTtl|expiration|ex|px|EX|PX)$/;
// UPDATE devices SET last_seen_at = ?: a request noted, and nothing changed
// that whoever sends it could want.
const SEEN_AT = /^["`]?(?:last_?(?:seen|used|active|activity|login|access(?:ed)?|visit(?:ed)?)\w*|updated_?at|seen_?at|(?:usage|use|request|access|view|hit)_?counts?)["`]?$/i;
// Put off together with the time a session was last seen: it stays open while it is used.
const ENDS_AT = /^["`]?(?:idle_?)?expir(?:y|es)(?:_?at)?["`]?$/i;
// What only a visit is noted in: a vote and a plan have an updated_at as well.
const VISIT = /last_?(?:seen|used|active|activity|login|access|visit)|seen_?at/i;
const named = (list) => list.split(',').map((c) => c.split('=')[0].trim());
const touch = (op) => {
  let cols = null;
  let wants = SEEN_AT;
  if (op.sql) {
    const upsert = op.sql.match(/^\s*insert\s+into\s+[\w."`]+\s*\(([^)]*)\)[\s\S]*\bdo\s+update\s+set\b([\s\S]*?)(?:\bwhere\b|\breturning\b|$)/i);
    if (upsert) wants = VISIT;
    cols = upsert ? [...named(upsert[1]).filter((c) => !/_?id["`]?$/i.test(c)), ...named(upsert[2])] : named(op.sql.match(/^\s*update\b[\s\S]*?\bset\b([\s\S]*?)(?:\bwhere\b|$)/i)?.[1] ?? '').filter(Boolean);
  } else if (/^update/i.test(op.verb ?? '')) cols = op.rows.filter((v) => v !== op.declares).flatMap((v) => (v.k === 'obj' && !v.spread.length ? [...v.props.keys()] : ['']));
  return !!cols?.length && cols.some((c) => (cols.some((q) => ENDS_AT.test(q)) ? VISIT : wants).test(c)) && cols.every((c) => SEEN_AT.test(c) || ENDS_AT.test(c));
};
// INSERT ... WHERE NOT EXISTS, or ON CONFLICT DO NOTHING, with nothing in it of
// the request or of who sends it: whoever comes first makes the same row.
const onlyMissing = (op) => /^insert/i.test(op.verb ?? '') && (op.sql ? /\bon\s+conflict\b[\s\S]*\bdo\s+nothing\b|\binsert\s+(?:or\s+)?ignore\b|\bwhere\s+not\s+exists\b/i.test(op.sql) : op.links.some((l) => l.name === 'onConflictDoNothing')) && ![...op.given, ...op.rows].some((v) => hasInput(v) || namesCaller(v));
// Libraries that set the cookie themselves, SameSite=Lax unless told otherwise.
const KEEPS_COOKIE = /^(?:better-auth|next-auth|@auth\/|iron-session|lucia|@supabase\/ssr|@workos-inc\/authkit)/;
const opensSocket = (r) => !!r.trace.socket || r.entry?.handler?.mw === 'upgradeWebSocket';
const cached = (op) => op.keyed && (op.call === 'setex' || op.given.some((a) => isStr(a) && EXPIRES.test(a.v) || a.k === 'obj' && [...a.props.keys()].some((k) => EXPIRES.test(k))));
// Hono's csrf() lets every GET by, and an ALL route takes one.
const getsBy = (r, e) => r.method === 'ALL' && !e.facts.some((f) => f.eq?.some((v) => v.name === 'method'));
// A route that only reads: a search sent as a POST.
const looksOnly = (trace) => !trace.opaque && accesses(trace).length > 0 && operations(trace).every(({ e, op }) => (op ? !op.write : !e.own || /^drizzle-orm(?:\/|$)/.test(specOf(e.v) ?? '')));
// (c) => c.json('create a book', 201): a stub changes nothing whoever sends it.
// Read off the handler itself, since a change made in memory leaves no event.
function stub(r) {
  const f = r.entry?.handler?.node;
  if (!f?.params || r.trace.opaque || ownWrites(r.trace).length) return false;
  const given = new Set(f.params.map((p) => p.name));
  const still = (n) => {
    if (!n || typeof n.type !== 'string') return true;
    if (/^(?:AssignmentExpression|UpdateExpression|NewExpression|TaggedTemplateExpression|YieldExpression)$/.test(n.type) || n.type === 'UnaryExpression' && n.operator === 'delete') return false;
    if (/CallExpression$/.test(n.type)) {
      let at = n.callee;
      // c.env.DB.prepare(sql).run() begins at c as well, and is no answer.
      while (at?.object || at?.callee) { if (at.property?.name === 'env') return false; at = at.object ?? at.callee; }
      if (!given.has(at?.name) && n.callee.property?.name !== 'getSession') return false;
    }
    return Object.entries(n).every(([k, v]) => k === 'loc' || (Array.isArray(v) ? v.every((w) => typeof w !== 'object' || still(w)) : !v || typeof v !== 'object' || still(v)));
  };
  return still(f.body);
}
const PROTOCOL = /\/(?:(?:oauth2?|oidc|sso|saml|auth|login|sign-?in|google|github|gitlab|discord|apple|microsoft|facebook|twitter|x|slack|spotify)[-_])?callback(?:\/|$)|\/(?!device\/)[\w-]*(?:oauth2?|oidc|connect|auth|sso)\/(?:[^/]+\/)?authorize\/?$|^\/authorize\/?$|\/(?:oauth2?|oidc|saml|sso)(?:\/[:{][^/]*)?\/?$/i;

const shownIn = (trace, fact) => (restsOn(fact) ? fact : refusals(trace).find((q) => [400, 403, 415].includes(q.status))?.e);
const REASONS = quiet(CHECK, {
  'changes-nothing': { says: 'it changes nothing, whoever sends it', nothing: true },
  'nobody-known': { says: 'it asks nobody who they are, so there is no visitor to act for: whether it should is for unauthenticated-write', nothing: true },
  'no-cookie': { says: 'the caller is known by something a browser does not send along', unbroken: 'a caller known by a header is not known by a cookie, and there is no guard to take away' },
  'only-missing': { says: 'it only adds a row that was not there yet, the same one whoever asks', unbroken: 'what it writes is the reason' },
  'only-noted': { says: 'it only notes a time or a count, or keeps an answer for a while', unbroken: 'what it writes is the reason' },
  'refuses-others': { says: 'a request from another site is refused', breaks: ['no-csrf'] },
  'read-as-json': { says: 'what it uses is read only from a body sent as JSON, which another site cannot send unasked', breaks: ['as-form'] },
  'asked-for-first': { says: 'a browser asks before it sends one from another site, and is not told yes', unbroken: 'the method and what cors() answers are the whole of it' },
  'strict-cookie': { says: 'the cookie is SameSite Strict, and no other site shares its domain', breaks: ['loose-cookie'] },
  'lax-cookie': { says: 'the cookie is SameSite Lax, which a browser sends from another site only with a link, and no other site shares its domain', breaks: ['loose-cookie'] },
  'signs-in': { says: 'what it changes is a part of signing in', unbroken: 'the session it makes is the reason, and unauthenticated-write breaks its proof' },
  'answered-by-the-library': { says: 'the sign-in library answers it, and checks the origin itself', unbroken: 'the code that answers is the package itself' },
});

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const follow = follower(root);
  const reads = (r, at, locations) => {
    const note = r.socket ? 'Compare the Origin header with the app\'s own before the WebSocket is opened, and refuse any other.' : 'Where the user would mind what it writes: change the route to POST (a form or fetch from the app) and put it behind the forgery check. Where a link has to open it, as from a mail, let the GET show a page that asks for confirmation. Where it only renews the sign-in of whoever asks, or keeps a time or a count, change nothing.';
    const said = weigh(r.framework, finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'error',
      fingerprint: fingerprint(CHECK, r.file, `GET ${r.path}`),
      message: r.socket
        ? `GET ${r.path} opens a WebSocket that writes something (${at.file}:${at.line}) and knows the user by a cookie, and no comparison of the Origin header was found before that. A page on another site may open a WebSocket, and the browser adds the cookie unless its SameSite holds it back. Compare the Origin header with the app's own before anything else.`
        : `GET ${r.path} ${writesOnGet(at.file, at.line)} A link on another site opens it, and the browser adds the cookie to that unless the cookie is SameSite Strict. It is a problem where the write is one a user would mind, such as something deleted, sent or approved: make it a POST (or PUT, PATCH, DELETE) that refuses other sites. A default row, a time or a count kept while reading does little harm.`,
      floor: 'security', detection: ['static'], rules: ['HDR-13'],
      where: { endpoints: [{ method: 'GET', route: r.path }], locations },
      extension: extension(locations, note),
    }), r.socket ? null : PLAIN['csrf/opened']);
    keepReason(said, r.socket ? PLAIN.csrf : PLAIN['csrf/opened']);
    findings.push(said);
    return said;
  };
  // seen: a check stands in front, and what it refuses was not settled.
  const unguarded = (file, open, { cookie = null, certain = false, doubt = null, held = null, seen = false } = {}) => {
    const locations = open.map((r) => ({ file: r.file ?? file, line: r.line }));
    const listed = open.slice(0, 6).map((r) => `${r.method} ${r.path}`).join(', ') + (open.length > 6 ? `, and ${open.length - 6} more` : '');
    const [these, them] = open.length === 1 ? ['this route', 'it'] : [`these ${open.length} routes`, 'them'];
    const forms = open.some((r) => ['POST', 'ALL'].includes(r.method));
    const at = cookie ? `${cookie.file}:${cookie.line}` : null;
    const named = cookie && { lax: 'Lax', strict: 'Strict' }[cookie.site.replace('says ', '')];
    const tries = `A page on another site can try to send ${them} a request, ${forms ? 'with a form, or ' : ''}with a script where the app's CORS settings let it`;
    const sent = ['none', 'absent'].includes(cookie?.site) ? `${cookie.mixed ? 'The code sets the cookie in more than one place, and one of them sets it' : 'The cookie is set'} ${cookie.site === 'none' ? 'with SameSite None' : 'without SameSite'} (${at}), so ${forms ? `a form on another site can send ${them} a request` : `a script on another site can send ${them} a request, where the app's CORS settings let it,`} with the cookie along${cookie.site === 'none' ? '' : ', in the browsers that do not take a missing one for Lax'}${cookie.mixed ? ', for whoever got theirs there' : ''}.`
      : !named ? `${tries}, and whether the browser adds the cookie turns on the cookie's SameSite.${cookiePlace(file)}`
      : cookie.site.startsWith('says') ? `Every SameSite the code sets is ${named} (${at}), and a browser does not add such a cookie to a form on another site. That the cookie that knows the user is one of them was not settled.`
      : `The cookie is SameSite ${named} (${at}), so a browser does not add it to a form on another site, and still does on another subdomain of this one.`;
    const refusedBy = open.map((r) => [r, r.trace ? refusedBefore(r.trace, firstWrite(r.trace), [403, 415]) : r.ctx && refusedIn(follow, r.ctx, [r.handler.from, r.handler.to], [403, 415])]);
    // Of all of them, or the others have none.
    const turned = refusedBy.every(([, q]) => q) ? refusedBy[0][1].says.replace(/ before that$/, '') + (open.length > 1 ? ` on ${open[0].method} ${open[0].path}` : '') : null;
    // The code itself lets the cookie go along: nothing is left in doubt.
    const said = weigh(open[0].framework, finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'error',
      fingerprint: fingerprint(CHECK, file, certain ? 'sent from any site' : 'unguarded'),
      message: `${file}: the app knows its users by a cookie, and ${seen ? `whether ${these} ${open.length === 1 ? 'refuses' : 'refuse'} what another site sends was not settled` : turned ? `something turns requests away from ${these}, and whether that is for what another site sends was not judged` : `no check that a request comes from the app's own pages was found in front of ${these}`}: ${listed}.${turned && !seen ? ` ${turned}.` : ''} ${sent} Refuse a request whose Sec-Fetch-Site is present and not same-origin (or whose Origin is not yours), or ask for a header or a token of your own, before the routes.`,
      floor: 'security', detection: ['static'], rules: ['HDR-13'],
      where: { endpoints: open.map((r) => ({ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path })), locations },
      extension: extension(locations, "Add one middleware before the routes that refuses POST, PUT, PATCH and DELETE requests whose Sec-Fetch-Site is present and not 'same-origin' (falling back to an Origin check), or that lack a custom header such as X-Requested-With, or an anti-forgery token. Keep SameSite Lax on the session cookie as a second layer."),
    }), certain ? false : doubt ?? (named ? null : PLAIN[cookie ? 'csrf/sent' : 'csrf']));
    if (cookie?.mixed && said.severity === 'error') said.severity = 'warning';
    if (!cookie) keepReason(said, PLAIN.csrf);
    findings.push(held ? leftToPerson(said, held) : said);
  };
  // Where to look for the SameSite that was not seen.
  const cookiePlace = (file) => {
    const at = cookieProjects.get(projectOf(root, file) ?? '.');
    return at ? ` ${at.made ? 'A cookie is set' : 'The code works with a cookie'} at ${at.file}:${at.line}: see what SameSite it is given there${at.made ? '' : ', or where it is set'}.` : '';
  };
  const files = jsFiles(root);
  // Which projects authenticate by cookie.
  const cookieProjects = new Map();
  // Server actions per project, for the allowedOrigins check.
  const actions = new Map();
  for (const file of files) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    if (!COOKIE_AUTH.test(used(text))) return;
    const proj = projectOf(root, file) ?? '.';
    const lines = text.split('\n');
    const line = [COOKIE_MADE, COOKIE_AUTH].map((re) => lines.findIndex((l) => re.test(l) && !/^\s*(?:\/\/|\*|import\b)/.test(l))).map((n, k) => (n < 0 ? null : { file, line: n + 1, made: k === 0 }));
    const best = /(?:^|\/)(?:tests?|__tests__|e2e|spec)\/|\.(?:test|spec)\./.test(file) ? null : line[0] ?? line[1];
    if (!cookieProjects.get(proj)?.made && (best?.made || !cookieProjects.get(proj))) cookieProjects.set(proj, best ?? cookieProjects.get(proj) ?? null);
  });
  for (const file of files) perFile(gaps, file, () => {
    if (!cookieProjects.has(projectOf(root, file) ?? '.')) return;
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const home = follow.own(file, text, tokens);
    const proj = projectOf(root, file) ?? '.';
    const { routes, uses } = routesIn(file, text, tokens);
    for (const r of routes) if (r.kind === 'action') {
      if (!actions.has(proj)) actions.set(proj, []);
      actions.get(proj).push(r);
    }
    const open = [];
    const later = [];
    const signs = [];
    for (const { r, ctx } of expressRoutes(follow, home, routes)) {
      // Whether a guard of NestJS knows the caller by a cookie is not read yet.
      if (!r.handler || r.kind === 'nest') continue;
      const { tokens, text } = ctx;
      // A Next.js server action accepts only POST, and Next.js aborts one
      // whose Origin is not the Host [S64]: the forgery check is the
      // framework's, unless allowedOrigins widens it (below). Route
      // handlers get no such check.
      if (r.kind === 'action') continue;
      const { from, to } = r.handler;
      const guarded = middlewareOf(r, uses).some((m) => m.name && GUARD_NAME.test(m.name)) || GUARD_TEXT.test(text.slice(tokens[from].start, tokens[to].end));
      if (r.method === 'GET') {
        const w = writesIn(ctx, from, to);
        if (w < 0 || !authenticatedAt(r, uses, tokens, w)) continue;
        const quiet = new Quiet({ check: 'csrf', file, line: r.line, route: `${r.method} ${r.path}` });
        const each = eachFrom(from, to, (k) => writesIn(ctx, k, to));
        const other = forged(follow, { r, ctx, home, uses }, each);
        if (quiet.weigh(everyPlace(ctx, each, (k) => programFor(follow, ctx, from, k))) || quiet.proof(!!other.proof, other.proof, { file: ctx.file, line: tokens[from].line })) continue;
        const locations = [{ file, line: r.line }, ...(ctx !== home || tokens[w].line !== r.line ? [{ file: ctx.file, line: tokens[w].line }] : [])];
        const said = reads({ path: r.path, file }, { file: ctx.file, line: tokens[w].line }, locations);
        const little = mild(ctx, r);
        if (sameSiteOf(follow, proj) === 'strict') leftToPerson(said, HELD_BACK.strict);
        else if (other.why ?? little) leftToPerson(said, other.why ?? little);
        quiet.tell(said);
        continue;
      }
      if (!['POST', 'PUT', 'PATCH', 'DELETE', 'ALL'].includes(r.method)) continue;
      if (!authenticatedAt(r, uses, tokens, to)) continue;
      const reach = follow.reach(ctx, [from, to]);
      const wrote = writesIn(ctx, from, to);
      const quiet = new Quiet({ check: 'csrf', file, line: r.line, route: `${r.method} ${r.path}` });
      const each = wrote < 0 ? [to] : eachFrom(from, to, (k) => writesIn(ctx, k, to));
      const other = forged(follow, { r, ctx, home, uses }, each);
      if (quiet.weigh(everyPlace(ctx, each, (k) => bestOf(sitesFor(follow, { r, ctx, home, uses }, k), programFor(follow, ctx, from, k)))) || quiet.proof(!!other.proof, other.proof, { file: ctx.file, line: tokens[from].line })) continue;
      if (other.why) { signs.push([{ ...r, ctx }, other.why]); continue; }
      if (guarded || quiet.seen) { signs.push([{ ...r, ctx }, quiet.seen ?? 'a guard against forged requests is named in it, and that it refuses one was not followed']); continue; }
      const asked = !letsEverySite(follow, proj);
      if (asked && !['POST', 'ALL'].includes(r.method) && !overridesMethod(follow, proj)) { later.push(r); continue; }
      if (asked && r.kind && wantsJson(ctx, from, to) && quiet.proof(true, 'it takes only a request sent as JSON, which a page on another site has to ask for first', { file: ctx.file, line: tokens[from].line })) continue;
      if (asked && !r.kind && readsOnlyJson(follow, proj) && [reach, ...layersOn(follow, home, r)].some(({ bodies }) => bodies.some(({ ctx: at, range }) => at.tokens.slice(range[0], range[1] + 1).some((t, k, all) => isName(t, 'body') && isPunct(all[k - 1], '.'))))) { signs.push([{ ...r, ctx }, 'only a body sent as JSON is read, which a page on another site has to ask for first, and whether it does anything without one was not followed']); continue; }
      open.push({ ...r, ctx });
    }
    for (const [why, list] of Map.groupBy(signs, ([, why]) => why)) unguarded(file, list.map(([r]) => r), { held: why, seen: true });
    if (!open.length) { if (later.length) unguarded(file, later, { held: ASKED_FIRST }); return; }
    const passes = (r) => { const { from, to } = r.handler; return !r.kind && writesIn(r.ctx, from, to) < 0 && r.ctx.tokens.slice(from, to + 1).some((t, k, all) => isName(t, 'next') && isPunct(all[k + 1], '(') && isPunct(all[k + 2], ')')); };
    const does = open.filter((r) => !passes(r));
    const held = HELD_BACK[sameSiteOf(follow, proj)] ?? null;
    if (does.length) unguarded(file, does, { held: held ?? (does.every((r) => ENTRY.test(r.path)) ? AT_THE_DOOR : null) });
    else unguarded(file, open, { held: held ?? PASSED_ON });
  });
  // A wildcard in serverActions.allowedOrigins hands Next.js's Origin check
  // to every host it matches: one finding per wildcard entry.
  for (const [proj, acts] of actions) perFile(gaps, proj === '.' ? 'next.config' : `${proj}/next.config`, () => {
    const cfg = allowedOrigins(root, proj, notes);
    if (!cfg) return;
    const names = acts.map((r) => r.handler?.name ?? r.path).filter((n, k, a) => a.indexOf(n) === k);
    const listed = names.slice(0, 6).join(', ') + (names.length > 6 ? `, and ${names.length - 6} more` : '');
    const endpoints = acts.map((r) => ({ method: 'POST', route: r.path }));
    for (const e of cfg.entries.filter((x) => x.value.includes('*'))) {
      const reach = wildcardReach(e.value);
      const locations = [{ file: cfg.file, line: e.line, column: e.column }];
      const at = `${cfg.file}:${e.line} lists '${e.value}' in experimental.serverActions.allowedOrigins`;
      let severity;
      let message;
      let note;
      if (reach.kind === 'public') {
        severity = 'warning';
        const lead = e.value.toLowerCase().replace(/:\d+$/, '').split('.');
        const why = reach.suffix
          ? `${reach.via === 'wildcard' ? `the Public Suffix List's rule *.${reach.suffix} makes every name one label under ${reach.suffix} a public suffix (${reach.pslSection === 'private' ? 'private' : 'ICANN'} section), so the names this entry admits include ones anyone can register` : `${reach.suffix} is a public suffix (Public Suffix List, ${reach.pslSection === 'private' ? 'private' : 'ICANN'} section): anyone can create a host under it`}, and Next.js accepts a server action from ${admits(e.value, reach.suffix)}`
          : `it has no fixed label, so Next.js matches it to every host of ${lead[0] === '**' ? `${lead.length} labels or more` : `exactly ${lead.length} labels`}, names anyone can register (example.com) included`;
        message = `${at}. ${why[0].toUpperCase()}${why.slice(1)}. A page on any of those hosts, run by anyone, can call this app's server actions with the visitor's cookie: ${listed}. List the specific hosts the app is served from, or have the proxy forward the public host in x-forwarded-host and drop the entry.`;
        note = "Replace the wildcard with the exact hosts the app is served from (allowedOrigins: ['shop.example.com']), or drop the setting when the proxy forwards x-forwarded-host.";
      } else if (reach.kind === 'domain') {
        severity = 'info';
        message = `${at}: Next.js accepts a server action from ${admits(e.value, reach.suffix)}, so anyone who can create a subdomain there is trusted to call this app's server actions with the visitor's cookie: ${listed}. If only you can create them (no user content, no preview deployments run by others, no dangling DNS), this is as intended; otherwise list the hosts.`;
        note = 'Keep the wildcard only while no one else can create a host under it; otherwise list the hosts the app is served from.';
      } else {
        severity = 'info';
        message = `${at}, and it matches no host: Next.js never lets a wildcard stand for a whole domain, compares a label with * inside it literally, and takes ** only as the first label. The entry does nothing. If it was meant to admit a proxy or a preview host, list that host, or have the proxy forward the public host in x-forwarded-host.`;
        note = 'Remove the entry, or replace it with the host it was meant to admit.';
      }
      findings.push(finding({
        specialist: 'kerckhoffs', check: CHECK, severity,
        fingerprint: fingerprint(CHECK, cfg.file, 'serverActions.allowedOrigins', e.value),
        message, floor: 'security', detection: ['static'], rules: ['HDR-13'],
        where: { endpoints, locations },
        extension: extension(locations, note),
      }));
    }
  });

  const meta = { rule: 'HDR-13', strength: 'MUST', cwe: ['CWE-352'], asvs: ['v5.0.0-3.5.1', 'v5.0.0-3.5.3'], top10: ['A01:2025'] };
  const byApp = new Map();
  const sure = new Set();
  const set = new Map();
  for (const { trace } of apps(root).routes) for (const e of trace.events) if (e.type === 'cookie' && !e.gone) { const name = e.name && isStr(settled(e.name)) ? settled(e.name).v : null; set.set(name, [...(set.get(name) ?? []), ...sitesOf(e)]); }
  const cookieAt = (facts, site = null) => { const names = namesOf(facts); return apps(root).routes.flatMap(({ trace }) => trace.events).find((e) => e.type === 'cookie' && !e.gone && names.includes(isStr(settled(e.name ?? NO_NAME)) ? settled(e.name).v : null) && (!site || sitesOf(e).includes(site))); };
  const wide = new Map();
  // A header written by hand sets a cookie with no call to read SameSite from.
  let byHand = false;
  // A subdomain for each customer: another customer's page is the same site,
  // and Strict lets it send the cookie.
  let shared = false;
  for (const file of files) if (!TEST.test(file)) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    if (/['"`]set-cookie['"`]/i.test(text)) byHand = true;
    if (hostPerCustomer(text)) shared = true;
    const read = /sameSite/.test(text) && readJs(root, file, notes);
    const at = read && wideIn(read.tokens);
    if (at && !wide.has(projectOf(root, file) ?? '.')) wide.set(projectOf(root, file) ?? '.', { file, line: at.line });
  });
  // The SameSite of what proves the caller, where the code says it.
  const parent = new Set(apps(root).routes.flatMap(({ trace }) => trace.events.filter((e) => e.type === 'cookie' && !e.gone && widened(e)).map((e) => (isStr(settled(e.name ?? NO_NAME)) ? settled(e.name).v : null))));
  const acrossHosts = (project) => textsOf(follow, project).some(({ text }) => /crossSubDomainCookies|same_?site/i.test(text));
  // @fastify/multipart leaves the body empty unless it is told to fill it, and
  // an empty one does not pass a schema that asks for something.
  const filesApart = (r) => { const all = textsOf(follow, projectOf(root, r.file) ?? '.'); return r.framework === 'Fastify' && all.some(({ text }) => text.includes('@fastify/multipart')) && !all.some(({ text }) => /attachFieldsToBody|addContentTypeParser|formbody|urlencoded/i.test(text)); };
  const oneSite = (project, facts) => shared || sharesDomain(follow, project) || parent.has(null) || namesOf(facts).some((name) => parent.has(name));
  const cookies = new Map();
  // { site, at }: 'none', 'absent', 'lax' or 'strict', and where the
  // code says so; says: what every SameSite in the code is, where that the
  // user's cookie has one was not settled.
  const siteOf = (r, facts) => {
    const project = projectOf(root, r.file) ?? '.';
    const told = cookieSite(follow, project);
    const all = authsIn(facts).filter(byCookie).map((a) => {
      const name = a.by && find(a.by, inCookie)?.src.path[0];
      const ways = name ? set.get(name) : null;
      const library = !ways && !!a.by && !!find(a.by, (w) => !!w.session || KEEPS_COOKIE.test(specOf(w) ?? ''));
      for (const loose of ['none', 'absent']) if (ways?.includes(loose)) return { site: loose, at: cookieAt(facts, loose), mixed: ways.some((w) => w === 'lax' || w === 'strict') };
      if (!ways && library && wide.has(project)) return { site: 'none', at: wide.get(project), library };
      if (ways?.every((w) => w === 'strict' || w === 'lax') && (told || !set.has(null) && !wide.size && !byHand)) return { site: ways.includes('lax') ? 'lax' : 'strict', at: cookieAt(facts) };
      if (ways) return null;
      if (told && !told.site.startsWith('says') && name && told.names.has(name)) return { site: told.site, at: told };
      return library && !told && sameSiteOf(follow, project) === 'library' && !acrossHosts(project) ? { site: 'lax', at: a.by.file ? a.by : null, library } : null;
    });
    if (all.length && all[0] && all.every((w) => w?.site === all[0].site)) return all[0];
    return { site: null, says: told ? { site: told.site.replace('says ', ''), at: told } : null };
  };
  findings.push(...judgeApps(root, CHECK, meta, 'whether a request from another site can change data with the visitor\'s cookie', (r, unknown, on) => {
    const { trace } = r;
    const known = (auth) => (!auth.ok ? on.safe('nobody-known', r) : on.safe('no-cookie', shownBy(trace, auth)));
    if (r.method === 'GET') {
      const writes = ownWrites(trace);
      for (const { e, i, op } of on.each(writes)) {
        const auth = authAt(trace, e.facts, i);
        if (auth.maybe) { on.unsure(auth.maybe); continue; }
        if (!auth.ok || !rides(e.facts)) { known(auth); continue; }
        if (cached(op) || touch(op)) { on.safe('only-noted', e); continue; }
        if (onlyMissing(op)) { on.safe('only-missing', e); continue; }
        const refused = opensSocket(r) && refusesOthers(e.facts, trace, r.framework, filesApart(r));
        if (refused) { on.safe('refuses-others', shownIn(trace, refused)); continue; }
        // A link brings a Lax cookie along, and a socket opened from another site does not.
        const { site, at } = siteOf(r, e.facts);
        if ((site === 'strict' || site === 'lax' && opensSocket(r)) && !oneSite(projectOf(root, r.file) ?? '.', e.facts)) { on.safe(`${site}-cookie`, at); continue; }
        if (PROTOCOL.test(r.path) || BOOKKEEPING.test(op.table ?? '') && !lessons(op)) {
          if (signsIn(trace.events)) on.safe('signs-in', e); else on.unsure(`it changes ${op.table ?? 'something'} on a GET (${e.file}:${e.line}): whether that is a part of signing in could not be told`);
          continue;
        }
        on.hit(e);
        reads({ framework: r.framework, path: r.path, file: r.file, socket: opensSocket(r) }, e, [{ file: r.file, line: r.line }, ...(e.line !== r.line || e.file !== r.file ? [placeOf(e)] : [])]);
        return true;
      }
      if (!writes.length) on.safe('changes-nothing', r);
      return false;
    }
    if (!['POST', 'PUT', 'PATCH', 'DELETE', 'ALL'].includes(r.method)) { on.safe('changes-nothing', r); return false; }
    if (looksOnly(trace) || stub(r)) { on.safe('changes-nothing', r); return false; }
    const all = answers(trace);
    // if (session) await change(): what is changed for a visitor who is known, whatever is answered.
    for (const e of on.each([...all, ...ownWrites(trace).map((w) => w.e)])) {
      // better-auth and Auth.js check the origin, or a token, themselves.
      // Asked from the server, without the request, better-auth checks none.
      // Its answer read as text and sent on is its answer still.
      // Supabase and Firebase are databases as well, and those ask no one's origin.
      const theirs = (v) => SIGN_IN.test(specOf(v) ?? '') && !chain(v).some((l) => l.name === 'api') && !(/^(?:@supabase\/|firebase|@firebase\/)/.test(specOf(v)) && !chain(v).some((l) => l.name === 'auth'));
      const read = (v) => /^(?:text|json|body|arrayBuffer|blob)$/.test(v.name ?? '') && !!v.recv && theirs(v.recv);
      if (theirs(e.v) || !!e.v.body && alts(e.v.body).every((a) => read(a.v) || a.v.k === 'c' && !a.v.v) && alts(e.v.body).some((a) => read(a.v)) && !ownWrites(trace).length) { on.safe('answered-by-the-library', e); continue; }
      const auth = authAt(trace, e.facts);
      if (auth.maybe) { on.unsure(auth.maybe); continue; }
      if (!auth.ok || !rides(e.facts)) { known(auth); continue; }
      // A browser asks first before it sends one of these from another site.
      if (!['POST', 'ALL'].includes(r.method) && !letsAny(e.facts, trace) && !e.facts.some((f) => f.is === 'override')) { on.safe('asked-for-first', r); continue; }
      const refused = refusesOthers(getsBy(r, e) && ownWrites(trace).length ? e.facts.filter((f) => f.is !== 'csrf') : e.facts, trace, r.framework, filesApart(r));
      if (refused) { if (refused.type) on.safe('read-as-json', restsOn(refused) ? refused : r); else on.safe('refuses-others', shownIn(trace, refused)); continue; }
      const { site, at, says, mixed = false } = siteOf(r, e.facts);
      // A route for every method answers a link as well, and a link brings a Lax cookie along.
      if (site === 'strict' || site === 'lax' && r.method !== 'ALL') { if (!oneSite(projectOf(root, r.file) ?? '.', e.facts)) { on.safe(`${site}-cookie`, at); continue; } }
      if (at || says) cookies.set(r, { site: site ?? `says ${says.site}`, ...placeOf(at ?? says.at), mixed });
      if ((site === 'none' || site === 'absent') && r.method === 'POST' && ownWrites(trace).some(({ op }) => !touch(op) && !cached(op))) sure.add(r);
      if (!byApp.has(r.core)) byApp.set(r.core, []);
      byApp.get(r.core).push(r);
      return !!on.hit(r);
    }
    if (!all.length) { if (ownWrites(trace).length) on.unsure('it changes something, and no answer of it was found in the code'); else on.safe('changes-nothing', r); }
    return false;
  }, null, REASONS));
  // One middleware on the app guards them all, wherever they are written.
  for (const [core, open] of byApp) for (const list of [open.filter((r) => sure.has(r)), open.filter((r) => !sure.has(r))]) if (list.length) {
    const all = list.map((r) => cookies.get(r));
    const same = all.every((k) => k?.site === all[0]?.site) ? all[0] ?? null : null;
    unguarded(core.file ?? list[0].file, list, { cookie: same, certain: sure.has(list[0]), doubt: same && /^(?:lax|strict)$/.test(same.site) ? HELD_BACK.near : null, held: list.every((r) => ENTRY.test(r.path)) ? AT_THE_DOOR : null });
  }
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its cookie-authenticated routes that change data refuse cross-site requests'));
  return { findings, run: { cookieProjects: cookieProjects.size, notes, quiet: kept(apps(root), CHECK) }, incomplete: gaps };
}
