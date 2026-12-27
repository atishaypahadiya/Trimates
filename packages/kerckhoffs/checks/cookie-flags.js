// cookie-flags (HDR-10, HDR-11, HDR-12), static half: the attributes the
// code gives the cookies it sets, with each library's defaults.
//   - res.cookie / reply.setCookie (Express, Fastify): nothing by default;
//   - cookies().set, response.cookies.set, cookieStore.set (Next.js and
//     the Cookie Store API): nothing by default; the object form too;
//   - cookie's serialize(): nothing by default;
//   - express-session: HttpOnly by default, not Secure, no SameSite,
//     named connect.sid unless `name` says otherwise;
//   - cookie-session: HttpOnly by default, not Secure, no SameSite,
//     named session;
//   - iron-session: Secure, HttpOnly and SameSite=Lax by default; the
//     name is cookieName;
//   - a literal Set-Cookie header (res.setHeader, headers.set/append,
//     a 'Set-Cookie' key): its own attributes.
// A cookie carries a credential when its name says so (session, sid,
// auth, token, jwt, login, remember, refresh, access), or it is a session
// library's cookie; an anti-forgery cookie (csrf, xsrf) does not, since
// the page's script reads it by design. Credential cookies need Secure and
// a __Host- or __Secure- prefix (HDR-10) and HttpOnly (HDR-11): errors.
// Every cookie needs SameSite, and SameSite=None needs Secure (HDR-12): a
// warning when that is all that is missing. An attribute set to anything
// but a literal false (secure: process.env.NODE_ENV === 'production')
// counts as set; live mode (--live) shows what is sent. Options the code builds elsewhere (a spread, a variable not
// declared in the file as an object) leave the cookie unjudged, with a
// note. A cookie being cleared (maxAge: 0, clearCookie) is not judged, nor
// one put on a request that is passed on, in a map or in a client's own jar:
// no browser gets it. What @fastify/cookie is registered with as parseOptions
// holds for every cookie of its project. A session cookie with all of Secure,
// HttpOnly and SameSite and a plain name is to be checked by hand: the prefix
// only stops a sibling subdomain, and __Host- rules out a Domain or a Path.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS, projectOf } from '../lib/refs.js';
import { tokenize, isName, isPunct, closing, parts } from '../lib/js.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { isTool } from '../lib/aside.js';

export const CHECK = 'cookie-flags';
const CODE = /\.(?:[cm]?js|ts|jsx|tsx)$/;
const TESTY = /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$|\.d\.ts$/i;
const CREDENTIAL = /sess|(?:^|[^a-z])sid(?:$|[^a-z])|auth|token|jwt|login|remember|refresh|access|identity/i;
const NOT_CREDENTIAL = /csrf|xsrf/i;
const PREFIXED = /^__(?:Host|Secure)-/;

const literal = (t) => (t?.type === 'str' ? t.value : t?.type === 'tpl' && !t.holes.length ? t.value : null);

// The keys of an object literal: Map(key → { value: true | false |
// string | 'expr', at }), or null when a spread hides some of them.
function objectAt(tokens, open, consts) {
  const close = closing(tokens, open);
  if (close < 0) return null;
  const out = new Map();
  for (const [a, b] of parts(tokens, open, close)) {
    if (isPunct(tokens[a], '...')) {
      const inner = tokens[a + 1]?.type === 'name' && a + 1 === b ? consts.get(tokens[a + 1].value) : null;
      const spread = inner !== undefined && inner !== null ? objectAt(tokens, inner, consts) : null;
      if (!spread) return null;
      for (const [k, v] of spread) out.set(k, v);
      continue;
    }
    const key = tokens[a].type === 'name' ? tokens[a].value : literal(tokens[a]);
    if (!key) continue;
    if (!isPunct(tokens[a + 1], ':')) { out.set(key, { value: 'expr', at: a }); continue; }
    const v = tokens[a + 2];
    let value = 'expr';
    if (a + 2 === b && isName(v, 'false')) value = false;
    else if (a + 2 === b && isName(v, 'true')) value = true;
    else if (a + 2 === b && literal(v) !== null) value = literal(v);
    else if (a + 2 === b && v.type === 'num') value = Number(v.value);
    else if (isPunct(v, '{')) value = { object: a + 2 };
    out.set(key, { value, at: a });
  }
  return out;
}

// const NAME = { ... } and const NAME = '...' declared in the file.
function constsOf(tokens) {
  const objects = new Map();
  const strings = new Map();
  for (let i = 0; i + 3 < tokens.length; i++) {
    if (!isName(tokens[i], ['const', 'let', 'var']) || tokens[i + 1]?.type !== 'name') continue;
    let eq = i + 2;
    if (isPunct(tokens[eq], ':')) while (eq < tokens.length && !isPunct(tokens[eq], '=') && !isPunct(tokens[eq], ';')) eq++;
    if (!isPunct(tokens[eq], '=')) continue;
    if (isPunct(tokens[eq + 1], '{')) objects.set(tokens[i + 1].value, eq + 1);
    else if (literal(tokens[eq + 1]) !== null) strings.set(tokens[i + 1].value, literal(tokens[eq + 1]));
  }
  return { objects, strings };
}

// An options argument [a, b]: Map, or null when not readable.
function optionsOf(tokens, arg, consts) {
  if (!arg) return new Map();
  const [a, b] = arg;
  if (isPunct(tokens[a], '{')) return objectAt(tokens, a, consts.objects);
  if (a === b && tokens[a].type === 'name' && consts.objects.has(tokens[a].value)) return objectAt(tokens, consts.objects.get(tokens[a].value), consts.objects);
  return null;
}

const nameOf = (tokens, arg, consts) => {
  if (!arg) return null;
  const [a, b] = arg;
  if (a === b && literal(tokens[a]) !== null) return literal(tokens[a]);
  if (a === b && tokens[a].type === 'name' && consts.strings.has(tokens[a].value)) return consts.strings.get(tokens[a].value);
  return null;
};

// A Set-Cookie string: { name, attrs: Map(lower name → value | true) }.
function parseSetCookie(text) {
  const [pair, ...attrs] = text.split(';');
  const name = pair.includes('=') ? pair.slice(0, pair.indexOf('=')).trim() : null;
  const map = new Map();
  for (const a of attrs) {
    const [k, ...v] = a.split('=');
    if (k.trim()) map.set(k.trim().toLowerCase(), v.length ? v.join('=').trim() : true);
  }
  return { name: name && !name.includes('${}') ? name : null, attrs: map };
}

const get = (opts, ...keys) => { for (const k of keys) if (opts.has(k)) return opts.get(k).value; return undefined; };
const on = (v) => v !== undefined && v !== false && v !== 'false';

// register(cookie, { parseOptions: { httpOnly: true, secure: true } }): what
// setCookie() starts from, or null.
function fastifyDefaults(tokens, text) {
  const name = text.match(/(?:import\s+|(?:const|let|var)\s+)([\w$]+)\s*(?:from\s*|=\s*require\(\s*)['"]@fastify\/cookie['"]/)?.[1];
  if (!name) return null;
  const consts = constsOf(tokens);
  for (let i = 0; i + 4 < tokens.length; i++) {
    if (!isName(tokens[i], 'register') || !isPunct(tokens[i + 1], '(') || !isName(tokens[i + 2], name)) continue;
    const close = closing(tokens, i + 1);
    const opts = close < 0 ? null : optionsOf(tokens, parts(tokens, i + 1, close)[1], consts);
    const of = opts?.get('parseOptions');
    const own = of?.value?.object !== undefined ? objectAt(tokens, of.value.object, consts.objects) : null;
    if (own) return own;
  }
  return null;
}
const RESPONSE = /^(?:res|response|reply|resp|ctx|c)$/;

// The cookies the file sets: [{ at, name, lib, secure, httpOnly, sameSite, credential, unreadable }].
function cookiesIn(tokens, text, base = null) {
  const consts = constsOf(tokens);
  const out = [];
  const imported = (pkg) => {
    const names = new Set();
    const re = new RegExp(`import\\s+(?:\\*\\s+as\\s+)?([A-Za-z_$][\\w$]*)[^;]*?from\\s+['"]${pkg}['"]|(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*require\\(\\s*['"]${pkg}['"]\\s*\\)`, 'g');
    for (const m of text.matchAll(re)) names.add(m[1] ?? m[2]);
    return names;
  };
  const expressSession = imported('express-session');
  const cookieSession = imported('cookie-session');
  const cookiePkg = imported('cookie');
  const serializeNamed = /import\s*\{[^}]*\bserialize\b[^}]*\}\s*from\s*['"]cookie['"]/.test(text);
  const iron = /['"]iron-session(?:\/[a-z]+)?['"]/.test(text);
  const fromOpts = (at, name, lib, opts, defaults, credential = null) => {
    if (!opts) { out.push({ at, name, lib, unreadable: true }); return; }
    const maxAge = get(opts, 'maxAge', 'max-age');
    if (maxAge === 0) return;
    const secure = get(opts, 'secure');
    const httpOnly = get(opts, 'httpOnly', 'httponly');
    const sameSite = get(opts, 'sameSite', 'samesite');
    out.push({
      at, name, lib,
      secure: secure === undefined ? defaults.secure : on(secure),
      httpOnly: httpOnly === undefined ? defaults.httpOnly : on(httpOnly),
      sameSite: sameSite === undefined ? defaults.sameSite : sameSite === false ? null : sameSite === true ? 'strict' : sameSite,
      credential: credential ?? (name !== null && CREDENTIAL.test(name) && !NOT_CREDENTIAL.test(name)),
    });
  };
  const start = { secure: on(base?.get('secure')?.value), httpOnly: on(base?.get('httpOnly')?.value), sameSite: ((v) => (v === true ? 'strict' : v || null))(base?.get('sameSite')?.value) };
  // The declaration of a name that token i sees, the innermost one: whether it
  // is a Map there. cookies.set() of a Map sends nothing.
  const isMap = (i) => {
    const name = tokens[i].value;
    let best = -1;
    let map = false;
    for (let d = 0; d < tokens.length; d++) {
      if (!isName(tokens[d], name)) continue;
      const kept = isName(tokens[d - 1], ['const', 'let', 'var']);
      let open = d - 1;
      for (let deep = 0; open >= 0; open--) { if (['}', ')', ']'].some((c) => isPunct(tokens[open], c))) deep++; else if (['{', '(', '['].some((c) => isPunct(tokens[open], c)) && deep-- === 0) break; }
      let [a, b] = [open, open < 0 ? tokens.length : closing(tokens, open)];
      if (!kept) {
        // A parameter: seen in the body that follows its brackets.
        if (!isPunct(tokens[open], '(') || !(isPunct(tokens[d - 1], '(') || isPunct(tokens[d - 1], ',')) || isPunct(tokens[d + 1], '.') || b < 0) continue;
        let k = b + 1;
        if (!isPunct(tokens[k], '{') && !isPunct(tokens[k], '=>') && !isPunct(tokens[k], ':') || isName(tokens[open - 1], ['if', 'for', 'while', 'switch'])) continue;
        while (k < tokens.length && !isPunct(tokens[k], '{') && !isPunct(tokens[k], ';')) k++;
        [a, b] = [k, isPunct(tokens[k], '{') ? closing(tokens, k) : -1];
      }
      if (!(a < i && i < b) || a < best) continue;
      best = a;
      let k = d + 1;
      if (isPunct(tokens[k], ':')) { map = isName(tokens[k + 1], 'Map'); if (map) continue; while (k < b && !isPunct(tokens[k], '=') && !isPunct(tokens[k], ';')) k++; }
      map = isPunct(tokens[k], '=') && isName(tokens[k + 1], 'new') && isName(tokens[k + 2], 'Map');
    }
    return map;
  };
  // request.cookies.set(name, value): the request handed on to the page.
  const sent = (at) => isPunct(tokens[at - 1], '.') && isName(tokens[at - 2], ['req', 'request']);
  const NONE = { secure: false, httpOnly: false, sameSite: null };
  // const store = await cookies(); store.set(...)
  const stores = [...text.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?cookies\(\s*\)/g)].map((m) => m[1]);
  // (await cookies()).set(...), cookies().set(...): the group before .set calls cookies().
  const callsCookies = (end) => {
    if (!isPunct(tokens[end], ')')) return false;
    let depth = 0;
    for (let k = end; k >= 0 && k > end - 12; k--) {
      if (isPunct(tokens[k], ')')) depth++;
      else if (isPunct(tokens[k], '(')) { depth--; if (depth === 0) return isName(tokens[k - 1], 'cookies') || (isName(tokens[k + 1], 'await') && isName(tokens[k + 2], 'cookies')); }
    }
    return false;
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    const args = parts(tokens, i + 1, close);
    const dotted = isPunct(tokens[i - 1], '.') || isPunct(tokens[i - 1], '?.');
    // res.cookie(name, value, opts), reply.setCookie(...)
    if (dotted && ['cookie', 'setCookie'].includes(t.value) && args.length >= 2) {
      // sessions.setCookie(res, token): a helper, judged where it sets it.
      if (args[0][0] === args[0][1] && tokens[args[0][0]].type === 'name' && RESPONSE.test(tokens[args[0][0]].value) || /jar$/i.test(tokens[i - 2]?.value ?? '')) continue;
      fromOpts(i, nameOf(tokens, args[0], consts), `${t.value}()`, optionsOf(tokens, args[2], consts), t.value === 'setCookie' ? start : NONE);
      continue;
    }
    // cookies().set(...), response.cookies.set(...), cookieStore.set(...)
    if (dotted && t.value === 'set' && (isName(tokens[i - 2], ['cookies', 'cookieStore', 'jar', ...stores]) || callsCookies(i - 2))) {
      if (sent(i - 2) || tokens[i - 2].type === 'name' && !isPunct(tokens[i - 3], '.') && !isPunct(tokens[i - 3], '?.') && isMap(i - 2)) continue;
      if (args.length === 1 && isPunct(tokens[args[0][0]], '{')) {
        const opts = optionsOf(tokens, args[0], consts);
        const n = opts?.get('name')?.value;
        fromOpts(i, typeof n === 'string' ? n : null, 'cookies.set()', opts, NONE);
      } else if (args.length >= 2) fromOpts(i, nameOf(tokens, args[0], consts), 'cookies.set()', optionsOf(tokens, args[2], consts), NONE);
      continue;
    }
    // serialize(name, value, opts) from the cookie package
    if (t.value === 'serialize' && args.length >= 2 && ((dotted && cookiePkg.has(tokens[i - 2]?.value)) || (!dotted && serializeNamed))) {
      fromOpts(i, nameOf(tokens, args[0], consts), 'serialize()', optionsOf(tokens, args[2], consts), NONE);
      continue;
    }
    // session({ name, cookie: {...} }) from express-session
    if (!dotted && expressSession.has(t.value) && args.length >= 1) {
      const opts = optionsOf(tokens, args[0], consts);
      const n = opts?.get('name')?.value;
      const cookie = opts?.get('cookie')?.value;
      const inner = !opts ? null : cookie === undefined ? new Map() : cookie?.object !== undefined ? objectAt(tokens, cookie.object, consts.objects) : optionsOf(tokens, [opts.get('cookie').at + 2, opts.get('cookie').at + 2], consts);
      fromOpts(i, opts ? (typeof n === 'string' ? n : n === undefined ? 'connect.sid' : null) : null, 'express-session', inner, { secure: false, httpOnly: true, sameSite: null }, true);
      continue;
    }
    // cookieSession({ name, secure, httpOnly, sameSite })
    if (!dotted && cookieSession.has(t.value) && args.length >= 1) {
      const opts = optionsOf(tokens, args[0], consts);
      const n = opts?.get('name')?.value;
      fromOpts(i, opts ? (typeof n === 'string' ? n : n === undefined ? 'session' : null) : null, 'cookie-session', opts, { secure: false, httpOnly: true, sameSite: null }, true);
      continue;
    }
    // A literal Set-Cookie header.
    if (dotted && ['setHeader', 'set', 'append', 'header'].includes(t.value) && args.length >= 2 && literal(tokens[args[0][0]])?.toLowerCase() === 'set-cookie') {
      const [a, b] = args[1];
      const strings = isPunct(tokens[a], '[') ? parts(tokens, a, closing(tokens, a)).map(([x]) => tokens[x]) : a === b ? [tokens[a]] : [];
      for (const s of strings) {
        if (s.type !== 'str' && s.type !== 'tpl') continue;
        const { name, attrs } = parseSetCookie(s.value);
        if (attrs.get('max-age') === '0') continue;
        out.push({ at: i, name, lib: 'Set-Cookie', secure: attrs.has('secure'), httpOnly: attrs.has('httponly'), sameSite: typeof attrs.get('samesite') === 'string' ? attrs.get('samesite') : null, credential: name !== null && CREDENTIAL.test(name) && !NOT_CREDENTIAL.test(name) });
      }
    }
  }
  // iron-session: an object with cookieName, in a file that imports it.
  if (iron) for (let i = 0; i + 2 < tokens.length; i++) {
    if (!isName(tokens[i], 'cookieName') || !isPunct(tokens[i + 1], ':')) continue;
    const name = literal(tokens[i + 2]) ?? (tokens[i + 2].type === 'name' ? consts.strings.get(tokens[i + 2].value) ?? null : null);
    let opts = new Map();
    for (let k = i + 3; k < Math.min(tokens.length, i + 40); k++) if (isName(tokens[k], 'cookieOptions') && isPunct(tokens[k + 1], ':')) { opts = optionsOf(tokens, [k + 2, isPunct(tokens[k + 2], '{') ? closing(tokens, k + 2) : k + 2], consts); break; }
    fromOpts(i, name, 'iron-session', opts, { secure: true, httpOnly: true, sameSite: 'lax' }, true);
  }
  return out;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let cookies = 0;
  const files = walk(root, (n) => CODE.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)) && !isTool(f));
  const starts = new Map();
  for (const file of files) if (!TESTY.test(file)) try {
    const text = decode(readFileSync(join(root, file)));
    const own = text.includes('@fastify/cookie') && text.includes('parseOptions') ? fastifyDefaults(tokenize(text), text) : null;
    if (own) starts.set(projectOf(root, file), own);
  } catch {}
  for (const file of files) perFile(gaps, file, () => {
    if (TESTY.test(file)) return;
    const text = decode(readFileSync(join(root, file)));
    if (!/cookie|session/i.test(text)) return;
    let tokens;
    try { tokens = tokenize(text, { jsx: /\.[jt]sx$/.test(file) }); } catch (e) { notes.push(`${file}: not read as JavaScript (${e.message})`); return; }
    const counts = {};
    for (const c of cookiesIn(tokens, text, starts.size ? starts.get(projectOf(root, file)) : null)) {
      cookies++;
      const t = tokens[c.at];
      const label = c.name ?? 'a cookie';
      if (c.unreadable) { notes.push(`${file}:${t.line}: the options of ${label} (${c.lib}) are built where Kerckhoffs does not read them; not judged`); continue; }
      const missing = [];
      const rules = new Set();
      if (c.credential && !c.secure) { missing.push('Secure'); rules.add('HDR-10'); }
      if (c.credential && c.name !== null && !PREFIXED.test(c.name)) { missing.push('a __Host- (or __Secure-) name prefix'); rules.add('HDR-10'); }
      if (c.credential && !c.httpOnly) { missing.push('HttpOnly'); rules.add('HDR-11'); }
      const same = typeof c.sameSite === 'string' ? c.sameSite.toLowerCase() : null;
      if (!same) { missing.push('SameSite'); rules.add('HDR-12'); } else if (same === 'none' && !c.secure) { missing.push('Secure, which SameSite=None needs'); rules.add('HDR-12'); }
      if (!missing.length) continue;
      const lone = c.credential && c.secure && c.httpOnly && !PREFIXED.test(c.name ?? '__Host-');
      const must = c.credential && !(c.secure && c.httpOnly) || lone && missing.length === 1;
      const key = c.name ?? 'cookie';
      counts[key] = (counts[key] ?? 0) + 1;
      const locations = [{ file, line: t.line, column: t.column }];
      const ordered = ['HDR-10', 'HDR-11', 'HDR-12'].filter((r) => rules.has(r));
      const why = c.credential
        ? `It carries the session${c.lib === 'express-session' || c.lib === 'cookie-session' || c.lib === 'iron-session' ? ` (${c.lib}'s cookie)` : ''}: ${[!c.secure && 'without Secure it is sent over plain HTTP to anyone on the network', c.name !== null && !PREFIXED.test(c.name) && 'without a __Host- prefix a sibling subdomain can set or shadow it', !c.httpOnly && 'without HttpOnly any injected script reads it', !same && 'without SameSite, older browsers send it with requests from any site'].filter(Boolean).join('; ')}.`
        : 'Without SameSite, older browsers send it with requests from any site.';
      const f = finding({
        specialist: 'kerckhoffs', check: CHECK, severity: must ? 'error' : 'warning',
        fingerprint: fingerprint(CHECK, file, key, String(counts[key])),
        message: `${file}:${t.line} sets ${c.name ? `the cookie ${c.name}` : 'a cookie'} (${c.lib}) without ${missing.join(', ')}. ${why} Set ${c.credential ? "Secure, HttpOnly, SameSite=Lax and Path=/, and name it __Host-" + (c.name && !PREFIXED.test(c.name) ? c.name.replace(/^[^A-Za-z0-9]+/, '') : 'session') : 'SameSite=Lax (or Strict)'}.`,
        floor: 'security', detection: ['static'], rules: ordered,
        where: { locations },
        extension: checked({
          strength: must ? 'MUST' : 'SHOULD',
          cwe: [rules.has('HDR-10') && 'CWE-614', rules.has('HDR-11') && 'CWE-1004', rules.has('HDR-12') && 'CWE-1275'].filter(Boolean),
          asvs: [rules.has('HDR-10') && 'v5.0.0-3.3.1', rules.has('HDR-11') && 'v5.0.0-3.3.4', rules.has('HDR-12') && 'v5.0.0-3.3.2'].filter(Boolean),
          top10: [must ? 'A02:2025' : 'A01:2025'],
          fix: { kind: 'guided', locations, note: c.credential ? `Set { secure: true, httpOnly: true, sameSite: 'lax', path: '/' } and rename the cookie with the __Host- prefix (no Domain attribute), reading it under the new name everywhere. Signed-in users sign in again once.` : "Add sameSite: 'lax' (or 'strict'); use 'none' only for a cookie a cross-site request needs, and then with secure: true." },
        }, file),
      });
      findings.push(lone && missing.length === 1 ? byHand(f, 'it is Secure, HttpOnly and has a SameSite, and the name matters only where a sibling subdomain is not trusted') : f);
    }
  });
  return { findings, run: { cookies, notes }, incomplete: gaps };
}
