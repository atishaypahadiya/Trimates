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
//     (lib/routes.js) with no forgery check before them: middleware named
//     for one (csrf, csurf, xsrf, doubleCsrf, lusca, sameOrigin,
//     checkOrigin, fetchSite) or a handler reading Sec-Fetch-Site, Origin,
//     or a CSRF header itself. One finding per file, naming every such
//     route, since one middleware fixes them all;
//   - a GET route that writes (an insert, update or delete, as
//     unauthenticated-write reads them), which no forgery check can
//     protect: a link or an image tag sends it. One finding per route.
// A route is left out where the code shows that another site cannot use it:
// nothing it runs knows the caller by a cookie, a layer before its router
// compares the Origin, or the app reads JSON bodies alone. Where its method
// makes a browser ask first and no answer in the code says yes, it is left
// to a person.
// SameSite cookies are a second layer, not the control (HDR-13): where the
// code sets Lax or Strict, the finding is left to a person.
// On Hono and Fastify, a SameSite=Strict cookie is taken for enough where the
// code shows no page of someone else's on the same site; a Lax one is named as
// what stands between, and the route is still to be looked at. The browser still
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
import { accesses, dataOp, judgeApps, operations, ownWrites, answers, authAt, authsIn, found, place as placeOf, find, shownBy, signsIn, refusals, isCaller } from '../lib/app/judge.js';
import { kept, quiet, restsOn } from '../lib/app/quiet.js';
import { specOf } from '../lib/app/known.js';
import { loosely, namesSite, openHost, whole } from '../lib/app/origin.js';
import { needs } from '../lib/app/schema.js';
import { alts, chain, isStr, keepEither, reaches, settled, SIGN_IN } from '../lib/app/values.js';
import { apps, TEST } from '../lib/app/index.js';
import { checked } from '../lib/extension.js';
import { section as suffixSection, wildcardRuleOver } from '../lib/psl.js';
import { weigh } from '../lib/app/weigh.js';
import { byHand as leftToPerson } from '../lib/by-hand.js';
import { follower } from '../lib/follow.js';
import { expressRoutes } from '../lib/handlers.js';
import { sentNames } from '../lib/standing.js';
import { behind, keepsNothing, knownByCookie, layersOn, letsEverySite, overridesMethod, provedByProgram, readsOnlyJson, sameSiteOf, turnsOthersAway, wantsJson } from '../lib/guards.js';

export const CHECK = 'csrf';
// What another site can still do where the cookie is not sent along with a
// form of its own: nothing the code can settle.
const ASKED_FIRST = 'no form can send this method, and a script on another site has the browser ask the server first; nothing in the code answers yes, and whether something in front of it does is not here';
const PASSED_ON = 'the handler written here calls next() and changes nothing itself, and what answers after it was not found';
const HELD_BACK = {
  lax: 'the code sets a cookie SameSite=Lax, and a browser does not send that with a form on another site; it still does from another subdomain of this one, and whether anyone else has pages there is not in the code',
  strict: 'the code sets a cookie SameSite=Strict, and a browser does not send that from another site; it still does from another subdomain of this one, and whether anyone else has pages there is not in the code',
  unclear: 'the code sets cookies with a SameSite of their own, and which of them says who is signed in could not be told',
  library: 'the session library sets its cookie SameSite=Lax unless it is told otherwise, and no other setting was found; a page on another subdomain of this one could still send it',
};
// Next.js: cookies() from next/headers, request.cookies, and the session
// libraries that keep the session in a cookie (next-auth, Auth.js, Clerk,
// Supabase's SSR client).
const COOKIE_AUTH = /\bcookies\s*\(\s*\)|\.cookies\.(?:get|set|has)\s*\(|['"`](?:next-auth|@auth\/[\w-]+|@clerk\/nextjs[\w/-]*|@supabase\/ssr)['"`]|\breq\.cookies\b|\breq\.session\b|headers\.cookie\b|['"`]cookie['"`]|express-session|cookie-session|cookieSession|iron-session|getIronSession|\bres\.cookie\s*\(|['"`]set-cookie['"`]/i;
const GUARD_NAME = /csrf|xsrf|csurf|lusca|sameOrigin|sameSite|checkOrigin|verifyOrigin|originCheck|fetchSite|secFetch/i;
const GUARD_TEXT = /sec-fetch-site|x-csrf-token|x-xsrf-token|csrf|\bheaders\.origin\b|\[['"`]origin['"`]\]|\.get\(\s*['"`]origin['"`]\s*\)/i;
const WRITE_SQL = /^\s*(?:with\b[\s\S]*?\b)?(?:insert|update|delete)\b/i;
const WRITE_CALL = /^(?:insert|insertOne|insertMany|update|updateOne|updateMany|upsert|delete|deleteOne|deleteMany|remove|destroy|create|save)$/;

const ENTRY = /(?:^|\/)(?:(?:log|sign)-?(?:in|up|out|off)(?:-(?:options|verify|challenge))?|2fa\/verify|register|refresh(?:-?token)?|forgot-?password|reset-?password)$/i;
const AT_THE_DOOR = 'it signs a visitor in or out or renews the session, and how much it matters that another site can start that is for whoever runs the app to say';
// For Express and Next.js. DOES, below, is for followed routes: each list was measured with its own reader.
const ACTS = /(?:^|[/_-])(?:un\w+|delete|remove|disconnect|cancel|approve|reject|revoke|reset|toggle|enable|disable|activate|deactivate|leave|join|accept|decline|archive|restore|clear|add|set|update|change|transfer|purge|destroy|subscribe|follow|like|vote|publish|promote|demote|ban|mark)(?:[/_:-]|$)/i;
// Why a GET that changes something may be nothing another site gains by, or
// null where the request picks what is changed or the path says what it does.
function mild(ctx, r) {
  const { tokens } = ctx;
  const { from, to, req } = r.handler;
  if (/(?:log|sign)-?(?:out|off)/i.test(r.path)) return 'it signs the visitor out, and how much that matters is for whoever runs the app to say';
  const sent = req ? [...sentNames(ctx, from, to, ['params', 'query'].map((p) => [req, p])).values()] : [];
  const named = [...r.path.matchAll(/:(\w+)/g)].map((m) => m[1]);
  if ([...sent, ...named].some((f) => /token|code|state|signature|sig$|hash|key|nonce|ticket/i.test(f))) return 'the request carries a token or a code, which another site would have to know';
  if (named.length || sent.length || ACTS.test(r.path)) return null;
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

// The SameSite a cookie is set with, every way the code may set it: 'none' (no
// attribute as well: Safari and Firefox send such a cookie from any site),
// 'lax', 'strict', or 'unknown'.
function sitesOf(e) {
  const args = (e.args ?? []).slice(3);
  if (!args.length) return ['none'];
  return alts(settled(args.at(-1))).flatMap(({ v }) => {
    const o = settled(v);
    if (o.k === 'c' && (o.v === undefined || o.v === null)) return ['none'];
    if (o.k !== 'obj') return ['unknown'];
    const same = o.props.get('sameSite');
    if (!same) return [o.spread.length ? 'unknown' : 'none'];
    return alts(settled(same)).map((a) => { const w = settled(a.v); return isStr(w) && /^(?:none|lax|strict)$/i.test(w.v) ? w.v.toLowerCase() : w.k !== 'c' ? 'unknown' : w.v === true ? 'strict' : w.v ? 'unknown' : 'none'; });
  });
}
const HOST = /headers?\s*(?:\.\s*get\s*)?(?:\.|\(\s*['"`]|\[\s*['"`])(?:x-forwarded-)?host\b|\.hostname\b|\breq(?:uest)?\.host\b/i;
const TENANT = /\.split\(\s*['"`]\.['"`]\s*\)|sub_?domain|tenant|custom_?domain/i;
const NO_NAME = { k: 'c', v: null };
// domain: '.example.com': sent to every host under it.
const widened = (e) => alts(settled((e.args ?? []).slice(3).at(-1) ?? NO_NAME)).some(({ v }) => { const d = settled(v).k === 'obj' && settled(v).props.get('domain'); return !!d && alts(settled(d)).some((a) => a.v.k !== 'c' || !!a.v.v); });
// { sameSite: production ? 'none' : 'lax' }, given to a library or a plugin that
// sets the cookie itself.
function wideIn(tokens) {
  for (let i = 0; i + 2 < tokens.length; i++) {
    if (!(isName(tokens[i], 'sameSite') || tokens[i].type === 'str' && tokens[i].value === 'sameSite') || !isPunct(tokens[i + 1], ':')) continue;
    for (let k = i + 2; k < tokens.length && !isPunct(tokens[k], [',', '}', ';']); k++) if (tokens[k].type === 'str' && /^none$/i.test(tokens[k].value)) return true;
  }
  return false;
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
function refusesOthers(facts, trace) {
  // An app that answers any site's preflight lets it add what header it likes,
  // and with credentials allowed, read the token it is to send back.
  const open = letsAny(facts, trace);
  const held = facts.find((f) => { const s = stops(f); return s && !(open && (s !== 'origin' || f.how === 'csrfProtection')); });
  if (held) return held;
  // A JSON body that must hold something: hono/validator reads it only from
  // a request sent as JSON, which another site cannot send unasked.
  const read = !open && trace.events.find((e) => find(e.v, (w) => w.src?.in === 'body' && trace.bodies?.has(w) && w.src.valid && !w.src.unsure && w.src.header && !w.src.form && !w.src.path.length && needs(w.schema)));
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
const touch = (op) => {
  const cols = op.sql ? op.sql.match(/^\s*update\b[\s\S]*?\bset\b([\s\S]*?)(?:\bwhere\b|$)/i)?.[1].split(',').map((c) => c.split('=')[0].trim()) : /^update/i.test(op.verb ?? '') ? op.rows.flatMap((v) => (v.k === 'obj' && !v.spread.length ? [...v.props.keys()] : [''])) : null;
  return !!cols?.length && cols.every((c) => /^["`]?(?:last_?(?:seen|used|active|activity|login|access(?:ed)?|visit(?:ed)?)\w*|updated_?at|seen_?at|(?:usage|use|request|access|view|hit)_?counts?)["`]?$/i.test(c));
};
const cached = (op) => op.keyed && (op.call === 'setex' || op.given.some((a) => isStr(a) && EXPIRES.test(a.v) || a.k === 'obj' && [...a.props.keys()].some((k) => EXPIRES.test(k))));
// Hono's csrf() lets every GET by, and an ALL route takes one.
const getsBy = (r, e) => r.method === 'ALL' && !e.facts.some((f) => f.eq?.some((v) => v.name === 'method'));
// A route that only reads: a search sent as a POST.
const looksOnly = (trace) => !trace.opaque && accesses(trace).length > 0 && operations(trace).every(({ e, op }) => (op ? !op.write : !e.own || /^drizzle-orm(?:\/|$)/.test(specOf(e.v) ?? '')));
// GET /orders/:id that marks what has run out, renews a token or makes the
// tables on the first visit: whoever forges it decides nothing. What a path
// calls an action, what is written of the request, and what it picks to be
// deleted, are for a forger to decide.
const DOES = /(?:^|[/._-])(?:accept|activate|add|approve|archive|assign|ban|block|buy|cancel|change|charge|clear|clone|close|complete|confirm|connect|create|deactivate|decline|delete|demote|deny|destroy|disable|disconnect|dismiss|do|edit|enable|execute|finish|follow|generate|grant|import|insert|invite|join|kick|leave|like|link|lock|log-?out|mark|merge|move|mute|open|pause|pay|promote|publish|purchase|purge|read-?all|redeem|refund|regenerate|register|reject|release|remove|rename|reopen|reset|resolve|restart|restore|resume|revoke|rotate|run|save|send|set|share|sign-?out|skip|star|start|stop|submit|subscribe|switch|toggle|transfer|trigger|unban|unblock|unfollow|unlink|unlock|unpublish|unsubscribe|update|upgrade|use|verify|vote|withdraw)(?:$|[/._-])/i;
const sent = (v) => !!find(v, (w) => ['param', 'query', 'body', 'url'].includes(w.src?.in));
function decides(r, op) {
  if (DOES.test(r.path.replace(/\/:\w+/g, ''))) return true;
  if (/^(?:delete|remove|destroy|truncate|drop)/i.test(op.verb ?? '') || /^\s*delete\b/i.test(op.sql ?? '')) return [...op.given, ...op.rows, ...op.links.flatMap((l) => l.args ?? [])].some(sent);
  if (op.sql && /^\s*update\b/i.test(op.sql) && !/\$|\?/.test(op.sql.replace(/\bwhere\b[\s\S]*$/i, ''))) return false;
  return (op.sql ? op.given : op.rows).some(sent);
}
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
      if (!given.has(at?.name) && n.callee.property?.name !== 'getSession' && at?.name !== 'console') return false;
    }
    return Object.entries(n).every(([k, v]) => k === 'loc' || (Array.isArray(v) ? v.every((w) => typeof w !== 'object' || still(w)) : !v || typeof v !== 'object' || still(v)));
  };
  return still(f.body);
}
// if (!sid) return next(), before every route: a sign-in that is looked at and
// not asked for. Where the same is done for a visitor nobody knows, and no
// value of the caller's is used, whoever forges the request gains nothing by
// the cookie. A package that is handed the whole request may read it itself.
const anyones = new WeakMap();
function sameForAnyone(trace, e) {
  if (trace.opaque || trace.spent) return null;
  // Worked out once for a route: a long one has thousands of answers to ask it of.
  let of = anyones.get(trace);
  if (!of) {
    const at = new Map();
    const place = (q) => `${q.type} ${q.file}:${q.line} ${q.v?.name}`;
    for (const q of trace.events) { if (!at.has(place(q))) at.set(place(q), []); at.get(place(q)).push(q); }
    const known = new Map();
    const free = (q, how) => {
      if (!known.has(place(q))) known.set(place(q), { all: at.get(place(q)) ?? [], strictly: null, loosely: null });
      const k = known.get(place(q));
      return k[how] ??= k.all.some((o) => { const a = authAt(trace, o.facts); return !a.ok && (how === 'loosely' || !a.maybe); });
    };
    const ours = (v) => !!v && !!find(v, (w) => isCaller(w));
    const does = [...new Set([...ownWrites(trace).map((w) => w.e), ...trace.events.filter((q) => q.own)])];
    const whole = does.find((q) => q.type === 'call' && [q.v.recv, ...(q.v.args ?? [])].some((v) => v && find(v, (w) => !!w.cred || w.k === 'hreq'))) ?? null;
    let all = null;
    const alike = (q) => free(q, 'strictly') && ![q.v, q.v?.body, q.v?.recv, ...(q.v?.args ?? [])].some(ours);
    anyones.set(trace, of = { free, whole, alike, all: () => (all ??= does.every(alike)) });
  }
  const { whole } = of;
  if (whole) return of.free(e, 'loosely') ? { maybe: `what ${whole.v.name ?? 'a call'}() at ${whole.file}:${whole.line} does with the cookie of the request it is handed whole could not be told` } : null;
  return of.alike(e) && of.all() ? { ok: true } : null;
}
const PROTOCOL = /\/(?:(?:oauth2?|oidc|sso|saml|auth|login|sign-?in|google|github|gitlab|discord|apple|microsoft|facebook|twitter|x|slack|spotify)[-_])?callback(?:\/|$)|\/(?!device\/)[\w-]*(?:oauth2?|oidc|connect|auth|sso)\/(?:[^/]+\/)?authorize\/?$|^\/authorize\/?$|\/(?:oauth2?|oidc|saml|sso)(?:\/[:{][^/]*)?\/?$/i;

const shownIn = (trace, fact) => (restsOn(fact) ? fact : refusals(trace).find((q) => [400, 403, 415].includes(q.status))?.e);
const REASONS = quiet(CHECK, {
  'changes-nothing': { says: 'it changes nothing, whoever sends it', nothing: true },
  'nobody-known': { says: 'it asks nobody who they are, so there is no visitor to act for: whether it should is for unauthenticated-write', nothing: true },
  'no-cookie': { says: 'the caller is known by something a browser does not send along', unbroken: 'a caller known by a header is not known by a cookie, and there is no guard to take away' },
  'only-noted': { says: 'it only notes a time or a count, or keeps an answer for a while', unbroken: 'what it writes is the reason' },
  'refuses-others': { says: 'a request from another site is refused', breaks: ['no-csrf'] },
  'read-as-json': { says: 'what it uses is read only from a body sent as JSON, which another site cannot send unasked', breaks: ['as-form'] },
  'asked-for-first': { says: 'a browser asks before it sends one from another site, and is not told yes', unbroken: 'the method and what cors() answers are the whole of it' },
  'strict-cookie': { says: 'the cookie is SameSite=Strict, and no other site shares its domain', breaks: ['loose-cookie'] },
  'signs-in': { says: 'what it changes is a part of signing in', unbroken: 'the session it makes is the reason, and unauthenticated-write breaks its proof' },
  'answered-by-the-library': { says: 'the sign-in library answers it, and checks the origin itself', unbroken: 'the code that answers is the package itself' },
});

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const follow = follower(root);
  const reads = (r, at, locations, doubt = null) => {
    const said = weigh(r.framework, finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'error',
      fingerprint: fingerprint(CHECK, r.file, `GET ${r.path}`),
      message: `GET ${r.path} changes state (${at.file}:${at.line}) for the signed-in user, who is known by a cookie. ${r.trace?.socket ? 'It is a WebSocket, which any page may open, and the browser sends the cookie along: compare the Origin header with the app\'s own before anything else.' : 'Any page can trigger it with a link or an image tag, and the browser sends the cookie along; no forgery check can protect a GET. Make it a POST (or PUT, PATCH, DELETE) behind the app\'s forgery check, and keep GET for reads.'}`,
      floor: 'security', detection: ['static'], rules: ['HDR-13'],
      where: { endpoints: [{ method: 'GET', route: r.path }], locations },
      extension: extension(locations, 'Change the route to POST (a form or fetch from the app), put it behind the forgery check, and make the GET show a page that asks for confirmation.'),
    }), doubt);
    findings.push(said);
    return said;
  };
  const unguarded = (file, open, certain = false, doubt = null, held = null) => {
    const locations = open.map((r) => ({ file: r.file ?? file, line: r.line }));
    const listed = open.slice(0, 6).map((r) => `${r.method} ${r.path}`).join(', ') + (open.length > 6 ? `, and ${open.length - 6} more` : '');
    // The code itself lets the cookie go along: nothing is left in doubt.
    const said = weigh(open[0].framework, finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'error',
      fingerprint: fingerprint(CHECK, file, certain ? 'sent from any site' : 'unguarded'),
      message: `${file}: the app knows the user by a cookie, and ${open.length === 1 ? 'this state-changing route accepts' : `these ${open.length} state-changing routes accept`} a request from any site: ${listed}. A page ${doubt ? 'on another subdomain' : 'elsewhere'} can submit a form to ${open.length === 1 ? 'it' : 'them'}, and the browser sends the cookie along. Check every state-changing request before the routes: refuse when Sec-Fetch-Site is present and not same-origin (or the Origin is not yours), or require a custom header (forcing a CORS preflight) or an anti-forgery token. SameSite cookies are a second layer, not the check.`,
      floor: 'security', detection: ['static'], rules: ['HDR-13'],
      where: { endpoints: open.map((r) => ({ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path })), locations },
      extension: extension(locations, "Add one middleware before the routes that refuses POST, PUT, PATCH and DELETE requests whose Sec-Fetch-Site is present and not 'same-origin' (falling back to an Origin check), or that lack a custom header such as X-Requested-With, or an anti-forgery token. Keep SameSite=Lax on the session cookie as a second layer."),
    }), certain ? false : doubt);
    findings.push(held ? leftToPerson(said, held) : said);
  };
  const files = jsFiles(root);
  // Which projects authenticate by cookie.
  const cookieProjects = new Set();
  // Server actions per project, for the allowedOrigins check.
  const actions = new Map();
  for (const file of files) perFile(gaps, file, () => {
    if (COOKIE_AUTH.test(decode(readFileSync(join(root, file))))) cookieProjects.add(projectOf(root, file) ?? '.');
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
    for (const { r, ctx } of expressRoutes(follow, home, routes)) {
      if (!r.handler) continue;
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
        if (w < 0 || !authenticatedAt(r, uses, tokens, w) || provedByProgram(follow, ctx, from, w) || knownByCookie(follow, home, r, uses, ctx) === 'no') continue;
        const locations = [{ file, line: r.line }, ...(ctx !== home || tokens[w].line !== r.line ? [{ file: ctx.file, line: tokens[w].line }] : [])];
        const said = reads({ path: r.path, file }, { file: ctx.file, line: tokens[w].line }, locations);
        const little = mild(ctx, r);
        if (sameSiteOf(follow, proj) === 'strict') leftToPerson(said, HELD_BACK.strict);
        else if (little) leftToPerson(said, little);
        continue;
      }
      if (!['POST', 'PUT', 'PATCH', 'DELETE', 'ALL'].includes(r.method) || guarded) continue;
      if (!authenticatedAt(r, uses, tokens, to)) continue;
      const reach = follow.reach(ctx, [from, to]);
      const wrote = writesIn(ctx, from, to);
      if (turnsOthersAway(reach) || behind(follow, home, r, uses, turnsOthersAway) || provedByProgram(follow, ctx, from, wrote < 0 ? to : wrote) || knownByCookie(follow, home, r, uses, ctx) === 'no') continue;
      const asked = !letsEverySite(follow, proj);
      if (asked && !['POST', 'ALL'].includes(r.method) && !overridesMethod(follow, proj)) { later.push(r); continue; }
      if (asked && (r.kind ? wantsJson(ctx, from, to) : readsOnlyJson(follow, proj) && [reach, ...layersOn(follow, home, r)].some(({ bodies }) => bodies.some(({ ctx: at, range }) => at.tokens.slice(range[0], range[1] + 1).some((t, k, all) => isName(t, 'body') && isPunct(all[k - 1], '.')))))) continue;
      open.push({ ...r, ctx });
    }
    if (!open.length) { if (later.length) unguarded(file, later, false, null, ASKED_FIRST); return; }
    const passes = (r) => { const { from, to } = r.handler; return !r.kind && writesIn(r.ctx, from, to) < 0 && r.ctx.tokens.slice(from, to + 1).some((t, k, all) => isName(t, 'next') && isPunct(all[k + 1], '(') && isPunct(all[k + 2], ')')); };
    const does = open.filter((r) => !passes(r));
    const held = HELD_BACK[sameSiteOf(follow, proj)] ?? null;
    if (does.length) unguarded(file, does, false, null, held ?? (does.every((r) => ENTRY.test(r.path)) ? AT_THE_DOOR : null));
    else unguarded(file, open, false, null, held ?? PASSED_ON);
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
  const strictly = (facts) => { const names = namesOf(facts); return apps(root).routes.flatMap(({ trace }) => trace.events).find((e) => e.type === 'cookie' && !e.gone && names.includes(isStr(settled(e.name ?? NO_NAME)) ? settled(e.name).v : null)); };
  const wide = new Set();
  // A header written by hand sets a cookie with no call to read SameSite from.
  let byHand = false;
  // A subdomain for each customer: another customer's page is the same site,
  // and Strict lets it send the cookie.
  let shared = false;
  for (const file of files) if (!TEST.test(file)) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    if (/['"`]set-cookie['"`]/i.test(text)) byHand = true;
    if (HOST.test(text) && TENANT.test(text)) shared = true;
    const read = /sameSite/.test(text) && readJs(root, file, notes);
    if (read && wideIn(read.tokens)) wide.add(projectOf(root, file) ?? '.');
  });
  // The SameSite of what proves the caller, where the code says it.
  const parent = new Set(apps(root).routes.flatMap(({ trace }) => trace.events.filter((e) => e.type === 'cookie' && !e.gone && widened(e)).map((e) => (isStr(settled(e.name ?? NO_NAME)) ? settled(e.name).v : null))));
  const oneSite = (facts) => shared || parent.has(null) || namesOf(facts).some((name) => parent.has(name));
  const strict = new Set();
  const lax = new Set();
  const siteOf = (r, facts) => {
    const all = namesOf(facts).map((name) => {
      const ways = name ? set.get(name) : null;
      if (!ways) return wide.has(projectOf(root, r.file) ?? '.') ? 'none' : null;
      return ways.includes('none') ? 'none' : set.has(null) || wide.size || byHand ? null : ways.every((w) => w === 'strict') ? 'strict' : r.method === 'POST' && ways.every((w) => w === 'strict' || w === 'lax') ? 'lax' : null;
    });
    return all.length && all.every((w) => w === all[0]) ? all[0] : null;
  };
  findings.push(...judgeApps(root, CHECK, meta, 'whether a request from another site can change data with the visitor\'s cookie', (r, unknown, on) => {
    const { trace } = r;
    const known = (auth) => (!auth.ok ? on.safe('nobody-known', r) : on.safe('no-cookie', shownBy(trace, auth)));
    if (r.method === 'GET') {
      const writes = ownWrites(trace);
      let idle = null;
      for (const { e, i, op } of on.each(writes)) {
        const auth = authAt(trace, e.facts, i);
        if (auth.maybe) { on.unsure(auth.maybe); continue; }
        if (!auth.ok || !rides(e.facts)) { known(auth); continue; }
        if (cached(op) || touch(op)) { on.safe('only-noted', e); continue; }
        const refused = trace.socket && refusesOthers(e.facts, trace);
        if (refused) { on.safe('refuses-others', shownIn(trace, refused)); continue; }
        if (PROTOCOL.test(r.path) || BOOKKEEPING.test(op.table ?? '') && !lessons(op)) {
          if (signsIn(trace.events)) on.safe('signs-in', e); else on.unsure(`it changes ${op.table ?? 'something'} on a GET (${e.file}:${e.line}): whether that is a part of signing in could not be told`);
          continue;
        }
        if (!decides(r, op)) { idle ??= e; continue; }
        on.hit(e);
        reads(r, e, [{ file: r.file, line: r.line }, ...(e.line !== r.line || e.file !== r.file ? [placeOf(e)] : [])]);
        return true;
      }
      if (idle) { on.hit(idle); reads(r, idle, [{ file: r.file, line: r.line }, ...(idle.line !== r.line || idle.file !== r.file ? [placeOf(idle)] : [])], 'nothing the request sends is written and the path names no action, so it may only keep up with what was due anyway'); return true; }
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
      const anyone = sameForAnyone(trace, e);
      if (anyone) { if (anyone.maybe) on.unsure(anyone.maybe); else on.safe('nobody-known', r); continue; }
      // A browser asks first before it sends one of these from another site.
      if (!['POST', 'ALL'].includes(r.method) && !letsAny(e.facts, trace) && !e.facts.some((f) => f.is === 'override')) { on.safe('asked-for-first', r); continue; }
      const refused = refusesOthers(getsBy(r, e) && ownWrites(trace).length ? e.facts.filter((f) => f.is !== 'csrf') : e.facts, trace);
      if (refused) { if (refused.type) on.safe('read-as-json', restsOn(refused) ? refused : r); else on.safe('refuses-others', shownIn(trace, refused)); continue; }
      const site = siteOf(r, e.facts);
      if (site === 'strict') { if (!oneSite(e.facts)) { on.safe('strict-cookie', strictly(e.facts)); continue; } strict.add(r); }
      if (site === 'lax') lax.add(r);
      if (site === 'none' && r.method === 'POST' && ownWrites(trace).some(({ op }) => !touch(op) && !cached(op))) sure.add(r);
      if (!byApp.has(r.core)) byApp.set(r.core, []);
      byApp.get(r.core).push(r);
      return !!on.hit(r);
    }
    if (!all.length) { if (ownWrites(trace).length) on.unsure('it changes something, and no answer of it was found in the code'); else on.safe('changes-nothing', r); }
    return false;
  }, null, REASONS));
  // One middleware on the app guards them all, wherever they are written.
  for (const [core, open] of byApp) for (const list of [open.filter((r) => sure.has(r)), open.filter((r) => !sure.has(r))]) if (list.length) unguarded(core.file ?? list[0].file, list, sure.has(list[0]), list.every((r) => strict.has(r)) ? 'its cookie is SameSite=Strict, which stops other sites, and not a page on another subdomain of this one' : list.every((r) => strict.has(r) || lax.has(r)) ? 'its cookie is SameSite=Lax, which a browser keeps back on a POST from another site, and not on one from another subdomain of this one' : null);
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its cookie-authenticated routes that change data refuse cross-site requests'));
  return { findings, run: { cookieProjects: cookieProjects.size, notes, quiet: kept(apps(root), CHECK) }, incomplete: gaps };
}
