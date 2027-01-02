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
// counts as set; live mode (--live) shows what is sent. Options built
// elsewhere are followed to the object or the function that gives them; where
// that was not done, the text says so, and the cookie is to be checked by
// hand. A cookie being cleared (maxAge: 0, clearCookie) is not judged, nor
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
import { expressionEnd } from '../lib/follow.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { PLAIN } from '../lib/plain.js';
import { keepReason } from '../lib/reasons.js';
import { aside, proved } from '../lib/quiet.js';
import { boundAt } from '../lib/bindings.js';
import { parseText } from '../lib/parse.js';
import { ASIDE, isAside, outsideRoutes } from '../lib/aside.js';
import { callsIn, follower } from '../lib/follow.js';
import { means } from '../lib/said.js';

export const CHECK = 'cookie-flags';
const CODE = /\.(?:[cm]?js|ts|jsx|tsx)$/;
const TESTY = outsideRoutes(/(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$|\.d\.ts$/i);
const CREDENTIAL = /sess|(?:^|[^a-z])sid(?:$|[^a-z])|auth|token|jwt|login|remember|refresh|access|identity/i;
const NOT_CREDENTIAL = /csrf|xsrf/i;
const PREFIXED = /^__(?:Host|Secure)-/;

const literal = (t) => (t?.type === 'str' ? t.value : t?.type === 'tpl' && !t.holes.length ? t.value : null);

// The keys of an object literal: Map(key → { value: true | false |
// string | 'expr', at }), its partial the place of a spread that may hold more.
function objectAt(tokens, open, consts, read = () => null) {
  const close = closing(tokens, open);
  if (close < 0) return null;
  const out = new Map();
  for (const [a, b] of parts(tokens, open, close)) {
    if (isPunct(tokens[a], '...')) {
      const inner = tokens[a + 1]?.type === 'name' && a + 1 === b ? consts.get(tokens[a + 1].value) : null;
      const spread = inner !== undefined && inner !== null ? objectAt(tokens, inner, consts, read) : read([a + 1, b]);
      // What it holds goes over the keys before it.
      if (!spread) { if (out.size) return null; out.partial = a + 1; continue; }
      if (spread.partial !== undefined) out.partial = a + 1;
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
function ownOptions(tokens, arg, consts, read) {
  if (!arg) return new Map();
  const [a, b] = arg;
  if (isPunct(tokens[a], '{')) return objectAt(tokens, a, consts.objects, read);
  if (a === b && tokens[a].type === 'name' && consts.objects.has(tokens[a].value)) return objectAt(tokens, consts.objects.get(tokens[a].value), consts.objects);
  return null;
}

// What a function at tokens a..b gives back where that is one object literal: its open brace, or -1.
function givenBack(tokens, a, b) {
  const all = [];
  for (let i = a; i <= b; i++) {
    const at = isName(tokens[i], 'return') && !isPunct(tokens[i - 1], '.') ? i + 1 : isPunct(tokens[i], '=>') && !isPunct(tokens[i + 1], '{') ? i + (isPunct(tokens[i + 1], '(') ? 2 : 1) : -1;
    if (at > 0) all.push(at);
  }
  return all.length === 1 && isPunct(tokens[all[0]], '{') ? all[0] : -1;
}
// Options built somewhere else: the same Map, or null where that was not followed.
function builtElsewhere(follow, ctx, arg, depth = 0) {
  if (!ctx || !arg || depth > 3) return null;
  const { tokens } = ctx;
  const [a, b] = arg;
  const call = callsIn(tokens, a, b).find((c) => c.start === a);
  const def = a === b && tokens[a].type === 'name' ? follow.define(ctx, tokens[a].value) : call ? follow.target(ctx, call) : null;
  if (!def?.range) return null;
  const [x, y] = def.range;
  const at = def.ctx.tokens;
  const open = isPunct(at[x], '{') && a === b ? x : call ? givenBack(at, x, y) : -1;
  if (open < 0) return a === b && (x !== a || def.ctx !== ctx) ? builtElsewhere(follow, def.ctx, [x, y], depth + 1) : null;
  return objectAt(at, open, constsOf(at).objects);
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
// secure: NODE_ENV === 'production' is Secure there and nowhere else: what it hangs on, in the call itself or in the one object of its file that says it.
function secureWhere(tokens, text, at) {
  const said = (a, b) => { for (let k = a; k < b; k++) if (isName(tokens[k], 'secure') && isPunct(tokens[k + 1], ':')) { const e = expressionEnd(tokens, k + 2); return /^(?:true|false)$/.test(text.slice(tokens[k + 2].start, tokens[e].end)) ? null : text.slice(tokens[k + 2].start, tokens[e].end); } return undefined; };
  const open = tokens.findIndex((t, k) => k >= at && k < at + 6 && isPunct(t, '('));
  const here = open < 0 ? undefined : said(open, closing(tokens, open));
  if (here !== undefined) return here;
  const all = tokens.flatMap((t, k) => (isName(t, 'secure') && isPunct(tokens[k + 1], ':') ? [k] : []));
  return all.length === 1 ? said(all[0], all[0] + 1) : null;
}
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
    const opts = close < 0 ? null : ownOptions(tokens, parts(tokens, i + 1, close)[1], consts);
    const of = opts?.get('parseOptions');
    const own = of?.value?.object !== undefined ? objectAt(tokens, of.value.object, consts.objects) : null;
    if (own) return own;
  }
  return null;
}
const RESPONSE = /^(?:res|response|reply|resp|ctx|c)$/;

// A browser drops a __Host- cookie that is not Secure, and nobody could sign in there.
function hangs(f, where) {
  if (where) f.kerckhoffs.fix.note += ' A browser drops a cookie of that name where it is not Secure: keep the old name wherever the condition does not hold, as on a plain http address in development.';
  return f;
}
// The cookies the file sets: [{ at, name, lib, secure, httpOnly, sameSite, credential, unreadable }].
function cookiesIn(tokens, text, base = null, file = '', read = () => null) {
  const consts = constsOf(tokens);
  const optionsOf = (_, arg) => ownOptions(tokens, arg, consts, read) ?? read(arg);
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
  const fromOpts = (at, name, lib, opts, defaults, credential = null, from = null) => {
    if (!opts) { out.push({ at, name, lib, sign: doubt, unreadable: from ? text.slice(tokens[from[0]].start, tokens[from[1]].end) : 'options', secure: false, httpOnly: false, sameSite: null, credential: credential ?? (name !== null && CREDENTIAL.test(name) && !NOT_CREDENTIAL.test(name)) }); return; }
    const maxAge = get(opts, 'maxAge', 'max-age');
    if (maxAge === 0) return;
    const secure = get(opts, 'secure');
    const httpOnly = get(opts, 'httpOnly', 'httponly');
    const sameSite = get(opts, 'sameSite', 'samesite');
    out.push({
      at, name, lib, sign: doubt, partial: opts.partial !== undefined,
      secure: secure === undefined ? defaults.secure : on(secure),
      httpOnly: httpOnly === undefined ? defaults.httpOnly : on(httpOnly),
      sameSite: sameSite === undefined ? defaults.sameSite : sameSite === false ? null : sameSite === true ? 'strict' : sameSite,
      credential: credential ?? (name !== null && CREDENTIAL.test(name) && !NOT_CREDENTIAL.test(name)),
    });
  };
  const start = { secure: on(base?.get('secure')?.value), httpOnly: on(base?.get('httpOnly')?.value), sameSite: ((v) => (v === true ? 'strict' : v || null))(base?.get('sameSite')?.value) };
  // const cookies = new Map(), as the innermost scope of token i has it:
  // cookies.set() of a Map sends nothing. Told for certain, or the cookie is judged.
  let program = null;
  let doubt = null;
  const isMap = (i) => {
    try { program ??= parseText(file, text); } catch { return false; }
    const b = boundAt(program, tokens[i].start, tokens[i].value);
    if (b?.id.type !== 'Identifier') return false;
    const type = b.id.typeAnnotation?.typeAnnotation;
    if (b.kind === 'param') { if (type?.type === 'TSTypeReference' && type.typeName.name === 'Map') doubt = 'its type says that it is put in a map, which sends nothing, and what is really handed over was not followed'; return false; }
    return b.kind === 'const' && b.node.init?.type === 'NewExpression' && b.node.init.callee.name === 'Map'
      && proved({ check: CHECK, file, line: tokens[i].line }, 'it is put in a map, which sends nothing', { file, line: b.node.loc.start.line });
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
    doubt = null;
    const args = parts(tokens, i + 1, close);
    const dotted = isPunct(tokens[i - 1], '.') || isPunct(tokens[i - 1], '?.');
    // res.cookie(name, value, opts), reply.setCookie(...)
    if (dotted && ['cookie', 'setCookie'].includes(t.value) && args.length >= 2) {
      // sessions.setCookie(res, token): a helper, judged where it sets it.
      if (args[0][0] === args[0][1] && tokens[args[0][0]].type === 'name' && RESPONSE.test(tokens[args[0][0]].value) ) doubt = 'it is given a response, as a helper is that sets the cookie elsewhere, and that helper was not followed';
      else if (/jar$/i.test(tokens[i - 2]?.value ?? '')) doubt = "by its name it is a client's own store of cookies, which no browser gets";
      // setCookie(request, reply, NAME, value, { ... }): what it adds of its own was not read.
      if (args.length > 4) doubt = 'it is given more than a cookie is made of, as a helper is that sets the cookie elsewhere, and that helper was not followed';
      const given = args.length > 4 ? args.at(-1) : args[2];
      fromOpts(i, nameOf(tokens, args[0], consts), `${t.value}()`, optionsOf(tokens, given, consts), t.value === 'setCookie' ? start : NONE, null, given);
      continue;
    }
    // cookies().set(...), response.cookies.set(...), cookieStore.set(...)
    if (dotted && t.value === 'set' && (isName(tokens[i - 2], ['cookies', 'cookieStore', 'jar', ...stores]) || callsCookies(i - 2))) {
      if (sent(i - 2)) doubt = 'by its name it is the request that is passed on, and a cookie put there reaches no browser';
      else if (tokens[i - 2].type === 'name' && !isPunct(tokens[i - 3], '.') && !isPunct(tokens[i - 3], '?.') && isMap(i - 2)) continue;
      if (args.length === 1 && isPunct(tokens[args[0][0]], '{')) {
        const opts = optionsOf(tokens, args[0], consts);
        const n = opts?.get('name')?.value;
        fromOpts(i, typeof n === 'string' ? n : null, 'cookies.set()', opts, NONE, null, args[0]);
      } else if (args.length >= 2) fromOpts(i, nameOf(tokens, args[0], consts), 'cookies.set()', optionsOf(tokens, args[2], consts), NONE, null, args[2]);
      continue;
    }
    // serialize(name, value, opts) from the cookie package
    if (t.value === 'serialize' && args.length >= 2 && ((dotted && cookiePkg.has(tokens[i - 2]?.value)) || (!dotted && serializeNamed))) {
      fromOpts(i, nameOf(tokens, args[0], consts), 'serialize()', optionsOf(tokens, args[2], consts), NONE, null, args[2]);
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

// These leave a Secure cookie out where the request did not come over HTTPS as the app sees it.
const BEHIND = new Set(['express-session', 'cookie-session']);

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let cookies = 0;
  const files = walk(root, (n) => CODE.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)) );
  const starts = new Map();
  const follow = follower(root);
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
    for (const c of cookiesIn(tokens, text, starts.size ? starts.get(projectOf(root, file)) : null, file, (arg) => builtElsewhere(follow, follow.at(file), arg))) {
      cookies++;
      const t = tokens[c.at];
      const missing = [];
      const rules = new Set();
      if (c.credential && !c.secure) { missing.push('Secure'); rules.add('HDR-10'); }
      if (c.credential && c.name !== null && !PREFIXED.test(c.name)) { missing.push('a __Host- (or __Secure-) name prefix'); rules.add('HDR-10'); }
      if (c.credential && !c.httpOnly) { missing.push('HttpOnly'); rules.add('HDR-11'); }
      const same = typeof c.sameSite === 'string' ? c.sameSite.toLowerCase() : null;
      if (!same) { missing.push('SameSite'); rules.add('HDR-12'); } else if (same === 'none' && !c.secure) { missing.push('Secure, which SameSite None needs'); rules.add('HDR-12'); }
      if (!missing.length) continue;
      const lone = c.credential && c.secure && c.httpOnly && !PREFIXED.test(c.name ?? '__Host-');
      const must = c.credential && !(c.secure && c.httpOnly) || lone && missing.length === 1;
      const key = c.name ?? 'cookie';
      counts[key] = (counts[key] ?? 0) + 1;
      const locations = [{ file, line: t.line, column: t.column }];
      const ordered = ['HDR-10', 'HDR-11', 'HDR-12'].filter((r) => rules.has(r));
      const library = c.lib === 'express-session' || c.lib === 'cookie-session' || c.lib === 'iron-session';
      const risks = [c.credential && !c.secure && 'without Secure a browser sends it over plain HTTP too, where the network can read it', c.credential && c.name !== null && !PREFIXED.test(c.name) && 'without a __Host- prefix a sibling subdomain can set one of the same name', c.credential && !c.httpOnly && 'without HttpOnly any injected script reads it', !same && 'without SameSite some browsers send it with requests from other sites'].filter(Boolean).join('; ');
      const why = c.credential ? `${library ? `It is the cookie of ${c.lib}, which knows the user by it` : 'By its name it holds a credential, or a part of a sign-in'}: ${risks}.` : `${risks[0].toUpperCase()}${risks.slice(1)}.`;
      const named = `__Host-${c.name?.replace(/^[^A-Za-z0-9]+/, '') || 'session'}`;
      const set = [c.credential && !c.secure && 'Secure', c.credential && !c.httpOnly && 'HttpOnly', !same && (c.credential ? 'SameSite Lax' : 'SameSite Lax (or Strict)')].filter(Boolean);
      const fix = [set.length && `Set ${set.join(', ')}.`, c.credential && !PREFIXED.test(c.name ?? '__Host-') && `Name it ${named}, with Path / and no Domain.`, c.credential && !c.httpOnly && 'With HttpOnly no script in the browser can read it: see first that none of the project\'s own does.', c.credential && !c.secure && BEHIND.has(c.lib) && `Behind a proxy that ends HTTPS, ${c.lib} sends a Secure cookie only once the app trusts that proxy (app.set('trust proxy', 1)).`].filter(Boolean).join(' ');
      // Only what is missing: a stricter value that stands there is not to be loosened.
      const options = [!c.secure && 'secure: true', !c.httpOnly && 'httpOnly: true', !same && "sameSite: 'lax'"].filter(Boolean);
      const rename = !PREFIXED.test(c.name ?? '__Host-');
      // What a sign-in keeps while it is under way is held by nobody who is signed in.
      const passing = /(?:oauth|oidc|openid|saml|google|github)\w*state|nonce|verifier|pkce/i.test(c.name ?? '');
      const attributes = [!c.secure && 'Secure', !c.httpOnly && 'HttpOnly', !same && 'SameSite=Lax'].filter(Boolean);
      const what = c.name ? `the cookie ${c.name}` : 'a cookie';
      const lacks = missing.join(', ');
      const without = means('cookie-lacks', `without ${lacks}`, { secure: missing.some((m) => m.startsWith('Secure')), prefix: missing.some((m) => m.includes('__Host-')), sameSite: missing.some((m) => m.includes('SameSite')) });
      // Options that were not read are not said to lack anything.
      const unsure = c.unreadable || c.partial;
      const opens = c.unreadable ? `${file}:${t.line} sets ${what} (${c.lib}) with ${/^[\w$.]{1,40}(?:\(\w*\))?$/.test(c.unreadable) ? c.unreadable : 'options'}, and what that holds was not followed: see that it gives ${lacks}.`
        : c.partial ? `${file}:${t.line} sets ${what} (${c.lib}) and names no ${lacks} itself: see whether what it spreads into its options does.`
        : c.sign ? `${file}:${t.line} calls ${c.lib}${c.name ? ` for ${c.name}` : ''} ${without}.`
        : `${file}:${t.line} sets ${what} (${c.lib}) ${without}.`;
      const f = finding({
        specialist: 'kerckhoffs', check: CHECK, severity: must ? 'error' : 'warning',
        fingerprint: fingerprint(CHECK, file, key, String(counts[key])),
        message: `${opens} ${why}${unsure ? '' : ` ${fix}`}`,
        floor: 'security', detection: ['static'], rules: ordered,
        where: { locations },
        extension: checked({
          strength: must ? 'MUST' : 'SHOULD',
          cwe: [rules.has('HDR-10') && 'CWE-614', rules.has('HDR-11') && 'CWE-1004', rules.has('HDR-12') && 'CWE-1275'].filter(Boolean),
          asvs: [rules.has('HDR-10') && 'v5.0.0-3.3.1', rules.has('HDR-11') && 'v5.0.0-3.3.4', rules.has('HDR-12') && 'v5.0.0-3.3.2'].filter(Boolean),
          top10: [must ? 'A02:2025' : 'A01:2025'],
          fix: { kind: 'guided', locations, note: c.credential ? [options.length && (c.lib === 'Set-Cookie' ? `Add ${attributes.join(' and ')} to the header that is written here.` : `Set { ${options.join(', ')} }.`), rename && "Rename the cookie with the __Host- prefix (path: '/', no Domain attribute), reading it under the new name everywhere.", rename && (passing ? 'A sign-in that is under way when this goes live has to be started again.' : 'Signed-in users sign in again once.')].filter(Boolean).join(' ') || 'Set what is missing where the cookie is set.' : "Add sameSite: 'lax' (or 'strict'); use 'none' only for a cookie a cross-site request needs, and then with secure: true." },
        }, file),
      });
      const cond = lone && secureWhere(tokens, text, c.at)?.replace(/\s+/g, ' ').replaceAll('`', "'");
      const where = cond && cond.length <= 80 ? cond : cond ? 'a setting says so' : null;
      const sign = unsure ? 'its options are built where they were not read, and they may set all of this' : c.sign ?? (isAside(file) ? ASIDE : null);
      findings.push(sign ? aside(f, sign) : lone && missing.length === 1 ? byHand(hangs(f, where), `it is Secure${where ? ` where \`${where}\` holds` : ''}, HttpOnly and has a SameSite, and the name matters only where a sibling subdomain is not trusted`) : keepReason(f, PLAIN[c.credential ? 'cookie-flags' : 'cookie-flags/other']));
    }
  });
  return { findings, run: { cookies, notes }, incomplete: gaps };
}
