// cors-origin (HDR-08, HDR-09), static and configuration half: which
// origins the code and the header tables let read responses, and whether
// credentials go with them.
//   - the cors package (cors({...})): origin true, a function that answers
//     true or the origin it was given for any origin, a regular expression
//     not anchored at both ends, a test of the origin by includes,
//     startsWith, endsWith (without a leading dot), indexOf or match, or
//     'null' in the list. With credentials: true, each is HDR-09 too;
//     origin '*' with credentials is reported on its own;
//   - Access-Control-Allow-Origin set in code (res.setHeader, res.set,
//     res.header, headers.set) to the request's Origin with no exact
//     allow-list check in the same function (a list's includes or has of
//     the origin, or === against a string), or with no Vary: Origin;
//   - header tables (lib/headers.js: vercel.json, netlify.toml, _headers,
//     firebase.json hosting, next.config headers()): '*' or 'null' with
//     Access-Control-Allow-Credentials: true in the same table.
// The options are read in cors({...}), app.register(fastifyCors, {...}),
// app.enableCors({...}) and a name of the file that is handed to one of them.
// An Origin echoed to anyone with no credentials gives no more than '*' does,
// '*' with credentials: true is a pair browsers refuse, and where the caller is
// told by its Authorization header alone another site has nothing to send:
// each is to be checked by hand. So is one where the code sets its cookies to
// SameSite=Lax or Strict, which another site's fetch does not carry.
// cors() with no options sends '*' without credentials: browsers send no
// cookies with it, so it is not judged (HDR-08 asks that '*' cover only
// public responses, which only a reading of every route's data could say).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jsFiles, readJs } from '../lib/routes.js';
import { headersOf, valuesOf } from '../lib/headers.js';
import { isName, isPunct, closing, parts, flat } from '../lib/js.js';
import { decode, perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { PLAIN } from '../lib/plain.js';
import { keepReason } from '../lib/reasons.js';
import { aside, proved } from '../lib/quiet.js';
import { ASIDE } from '../lib/aside.js';
import { isAside } from '../lib/aside.js';
import { echoed } from '../lib/origin-read.js';
import { holdsOrigin } from '../lib/origin-pattern.js';
import { parseText } from '../lib/parse.js';
import { projectOf } from '../lib/refs.js';
import { follower } from '../lib/follow.js';
import { cookieSite, sharesDomain } from '../lib/cookie-site.js';
import { sameSiteOf } from '../lib/guards.js';

export const CHECK = 'cors-origin';
// 'http://localhost:' ends the host, so nothing longer can follow it.
const wholeHost = (tokens, k) => isName(tokens[k], 'startsWith') && tokens[k + 2]?.type === 'str' && /^[a-z][\w+.-]*:\/\/[^/:]+[:/]$/i.test(tokens[k + 2].value);
const LOOSE = new Set(['includes', 'startsWith', 'endsWith', 'indexOf', 'match', 'search']);
const ACAO = 'access-control-allow-origin';

// The body of the function that encloses index i, [open, close], climbing
// past if, for, while, try and object braces; the whole file outside any.
function enclosing(tokens, i) {
  let depth = 0;
  for (let k = i; k >= 0; k--) {
    if (isPunct(tokens[k], '}')) { depth++; continue; }
    if (!isPunct(tokens[k], '{')) continue;
    if (depth > 0) { depth--; continue; }
    let fn = isPunct(tokens[k - 1], '=>');
    if (!fn && isPunct(tokens[k - 1], ')')) {
      let d = 0;
      let open = -1;
      for (let q = k - 1; q >= 0; q--) {
        if (isPunct(tokens[q], ')')) d++;
        else if (isPunct(tokens[q], '(')) { d--; if (d === 0) { open = q; break; } }
      }
      fn = open > 0 && !isName(tokens[open - 1], ['if', 'for', 'while', 'switch', 'catch', 'with']);
    }
    if (fn) { const c = closing(tokens, k); return [k, c < 0 ? tokens.length - 1 : c]; }
  }
  return [0, tokens.length - 1];
}

// Whether tokens a..b read the request's Origin header.
const readsOrigin = (tokens, a, b) => {
  for (let k = a; k <= b; k++) {
    const t = tokens[k];
    if (isName(t, 'origin') && isPunct(tokens[k - 1], '.') && isName(tokens[k - 2], 'headers')) return true;
    if (isName(t, 'headers') && isPunct(tokens[k + 1], '[') && tokens[k + 2]?.type === 'str' && tokens[k + 2].value.toLowerCase() === 'origin') return true;
    if (isName(t, ['get', 'header']) && isPunct(tokens[k + 1], '(') && tokens[k + 2]?.type === 'str' && tokens[k + 2].value.toLowerCase() === 'origin') return true;
  }
  return false;
};

const fixedOrigin = (t) => t?.type === 'str' && !['*', 'null', ''].includes(t.value);

// How a cors origin option admits origins: 'any', 'loose', 'null', or null when exact.
function originOption(tokens, a, b) {
  const v = tokens[a];
  if (a === b && isName(v, 'true')) return { how: 'any', why: 'origin: true reflects every origin' };
  if (a === b && v.type === 'str' && v.value === '*') return { how: 'star', why: "origin: '*'" };
  if (a === b && v.type === 'str' && v.value === 'null') return { how: 'null', why: "origin: 'null' admits sandboxed frames and local files" };
  if (a === b && v.type === 'regex') {
    const body = v.value.replace(/^\/|\/[a-z]*$/g, '');
    if (!body.startsWith('^') || !body.endsWith('$')) return { how: 'loose', why: `the pattern ${v.value} is not anchored at both ends, so any origin containing it matches` };
    return byPattern(v.value);
  }
  const range = flat(tokens, a, b);
  if (range.some((t) => t.type === 'str' && t.value === 'null')) return { how: 'null', why: "the list admits 'null' (sandboxed frames and local files)" };
  // A function: (origin, cb) => cb(null, ...).
  const isFn = range.some((t) => isPunct(t, '=>')) || isName(v, 'function');
  const param = !isFn ? null : range[0]?.type === 'name' && !isName(range[0], ['function', 'async']) ? range[0].value : isPunct(range[0], '(') ? range[1]?.value : isName(range[0], 'function') ? range[2]?.value : null;
  const known = learnNames(range, 0, range.length - 1, new Map(param ? [[param, 'direct']] : []));
  // FRONTEND_URL.replace(/\/+$/, ''): a pattern that tidies one fixed origin.
  const tidies = (k) => isPunct(range[k - 1], '(') && isName(range[k - 2], ['replace', 'replaceAll', 'split']) && isDot(range[k - 3]) && !ofOrigin(range, chainStart(range, k - 3, 0), k - 4, known);
  if (range.some((t, k) => t.type === 'regex' && !tidies(k) && (!t.value.replace(/^\/|\/[a-z]*$/g, '').startsWith('^') || !t.value.replace(/^\/|\/[a-z]*$/g, '').endsWith('$')))) return { how: 'loose', why: 'a pattern in the list is not anchored at both ends' };
  // One of a list of origins, or asked of the origin: re.test(origin), origin.match(re).
  let unsure = null;
  for (let k = 0; k < range.length; k++) {
    if (range[k].type !== 'regex' || tidies(k)) continue;
    const asked = isDot(range[k + 1]) && isName(range[k + 2], ['test', 'exec']) && isPunct(range[k + 3], '(') && ofOrigin(range, k + 4, closing(range, k + 3) - 1, known)
      || isPunct(range[k - 1], '(') && isName(range[k - 2], ['match', 'search']) && isDot(range[k - 3]) && ofOrigin(range, chainStart(range, k - 3, 0), k - 4, known)
      || !isFn && (isPunct(range[k - 1], '[') || isPunct(range[k - 1], ','));
    const by = asked ? byPattern(range[k].value) : null;
    if (by && !by.doubt) return by;
    unsure ??= by;
  }
  // NODE_ENV === 'production' ? false : true is open where it is developed, and only there.
  const asks = range.findIndex((t) => isPunct(t, '?'));
  const test = range.slice(0, Math.max(0, asks)).map((t) => (t.type === 'str' ? `'${t.value}'` : t.value)).join('');
  const inProduction = range.slice(asks + 1, -2);
  const closed = inProduction.length === 1 && (isName(inProduction[0], 'false') || fixedOrigin(inProduction[0]))
    || isPunct(inProduction[0], '[') && closing(inProduction, 0) === inProduction.length - 1 && inProduction.slice(1, -1).every((t) => fixedOrigin(t) || isPunct(t, ','));
  if (!isFn && isName(range.at(-1), 'true') && isPunct(range.at(-2), ':') && closed && /^(?:process\.env\.)?NODE_ENV===?'production'$/.test(test)) return null;
  if (!isFn && a !== b && isName(range.at(-1), 'true') && ['||', '??', ':'].some((p) => isPunct(range.at(-2), p))) return { how: 'any', why: 'origin falls back to true, which reflects every origin', doubt: 'it reflects every origin only where what stands before that does not hold, and how it is where this runs was not seen' };
  if (!isFn) return unsure;
  let suffix = null;
  for (let k = 0; k < range.length; k++) {
    const t = range[k];
    if (t.type === 'name' && LOOSE.has(t.value) && isDot(range[k - 1]) && isPunct(range[k + 1], '(') && ofOrigin(range, chainStart(range, k - 1, 0), k - 2, known)) {
      const arg = range[k + 2];
      if (t.value === 'endsWith' && arg?.type === 'str' && arg.value.startsWith('.')) continue;
      if (wholeHost(range, k)) continue;
      if (arg?.type === 'regex' && t.value === 'match') continue;
      if (arg?.type === 'regex' && t.value === 'search') {
        const [is, sign, one] = range.slice(k + 4, k + 7);
        if (['===', '==', '>='].some((p) => isPunct(is, p)) && sign?.value === '0' || ['!==', '!='].some((p) => isPunct(is, p)) && isPunct(sign, '-') && one?.value === '1') continue;
        return { how: 'loose', why: 'the origin is tested with search, which gives 0 where the pattern matches and -1, which counts as true, where it does not', ...(['===', '==', '<', '>', '!==', '!='].some((p) => isPunct(is, p)) ? { doubt: 'the origin is tested with search, and which of its answers lets an origin through was not worked out' } : {}) };
      }
      // origin.endsWith(suffix): whether it starts at a dot is a setting's to say.
      if (t.value === 'endsWith' && arg?.type === 'name') { suffix = arg.value; continue; }
      return { how: 'loose', why: `the origin is tested with ${t.value}, so a look-alike such as https://evil-${arg?.type === 'str' ? arg.value.replace(/^https?:\/\//, '') : 'yoursite'} or one with your name in its path passes` };
    }
  }
  if (suffix) return { how: 'loose', why: `the origin is tested with endsWith(${suffix})`, doubt: `what ${suffix} holds was not seen: with no dot in front it lets a look-alike pass` };
  // const RE = /example\.com/, asked as RE.test(origin)
  for (let k = 0; k < range.length; k++) {
    if (range[k].type !== 'name' || !isDot(range[k + 1]) || !isName(range[k + 2], 'test') || !isPunct(range[k + 3], '(') || !ofOrigin(range, k + 4, closing(range, k + 3) - 1, known)) continue;
    const re = tokens.find((t, q) => t.type === 'regex' && isPunct(tokens[q - 1], '=') && isName(tokens[q - 2], range[k].value));
    const by = re && /^\/\^.*\$\/[a-z]*$/.test(re.value) ? byPattern(re.value) : null;
    if (by && !by.doubt) return by;
    unsure ??= by;
    if (re && !/^\/\^.*\$\/[a-z]*$/.test(re.value)) return { how: 'loose', why: `the pattern ${re.value} is not anchored at both ends, so any origin containing it matches` };
  }
  // cb(null, true) or cb(null, origin) with no test before it.
  const tests = range.some((t, k) => (t.type === 'name' && ['includes', 'has', 'test'].includes(t.value) && isDot(range[k - 1])) || (isName(t, ['match', 'search']) && isDot(range[k - 1]) && isPunct(range[k + 1], '(') && ofOrigin(range, chainStart(range, k - 1, 0), k - 2, known)) || (t.type === 'punct' && ['===', '!=='].includes(t.value)));
  const answersAll = range.some((t, k) => t.type === 'name' && isPunct(range[k + 1], '(') && isName(range[k + 2], 'null') && isPunct(range[k + 3], ',') && (isName(range[k + 4], 'true') || (param && isName(range[k + 4], param))) && isPunct(range[k + 5], ')'));
  if (answersAll && !tests) return { how: 'any', why: 'the origin function admits every origin' };
  return unsure;
}

// What a pattern closed at both ends still lets through (lib/origin-pattern.js).
function byPattern(literal) {
  const how = holdsOrigin(literal.replace(/^\/|\/[a-z]*$/g, ''));
  if (how === 'exact') return null;
  return { how: 'loose', why: `the pattern ${literal} lets through hosts that are not under one domain`, ...(how === 'unsure' ? { doubt: `which origins the pattern ${literal} lets through was not worked out` } : {}) };
}

const isDot = (t) => isPunct(t, '.') || isPunct(t, '?.');
// Where the chain that ends before token `dot` starts: new URL(o).hostname
// for new URL(o).hostname.endsWith.
function chainStart(tokens, dot, from) {
  let k = dot - 1;
  for (;;) {
    while (k > from && isPunct(tokens[k], '!')) k--;
    if (isPunct(tokens[k], ')') || isPunct(tokens[k], ']')) {
      const [open, shut] = isPunct(tokens[k], ')') ? ['(', ')'] : ['[', ']'];
      let d = 0;
      while (k > from) { if (isPunct(tokens[k], shut)) d++; else if (isPunct(tokens[k], open) && --d === 0) break; k--; }
      if (tokens[k - 1]?.type === 'name' && !isName(tokens[k - 1], ['return', 'if', 'await', 'typeof']) || isPunct(tokens[k - 1], ')')) { k--; continue; }
    }
    if (isDot(tokens[k - 1]) && k - 2 >= from) { k -= 2; continue; }
    return isName(tokens[k - 1], 'new') ? k - 1 : k;
  }
}

// What a, on its own, is of the request's Origin: 'direct' where it is all of
// it, 'derived' where it is a part or a rewriting, or null.
function ofOrigin(tokens, a, b, known) {
  let k = a;
  while (k <= b && (isPunct(tokens[k], '(') || isName(tokens[k], ['new', 'await']) || isName(tokens[k], ['URL', 'String', 'decodeURIComponent']) && isPunct(tokens[k + 1], '('))) k++;
  if (k > b || tokens[k].type !== 'name') return null;
  let end = k;
  let kind = known.get(tokens[k].value) ?? null;
  if (!kind) {
    while (end < b && !readsOrigin(tokens, k, end) && (isDot(tokens[end + 1]) || tokens[end + 1].type === 'name' && isDot(tokens[end]) || isPunct(tokens[end + 1], '(') || isPunct(tokens[end + 1], '[') || tokens[end + 1].type === 'str' && !isDot(tokens[end]))) end++;
    if (!readsOrigin(tokens, k, end)) return null;
    kind = 'direct';
    if (isPunct(tokens[end + 1], ')') || isPunct(tokens[end + 1], ']')) end++;
    else if (isPunct(tokens[end], '(') || isPunct(tokens[end], '[')) end = Math.min(b, end + 2);
  }
  // origin ?? '', origin as string: still all of it.
  let rest = end + 1;
  if (k === a) while (rest <= b && (isPunct(tokens[rest], '!') || isPunct(tokens[rest], '??') || isPunct(tokens[rest], '||') || isName(tokens[rest], ['as', 'string', 'undefined', 'null']) || tokens[rest].type === 'str' && !tokens[rest].value)) rest++;
  return kind === 'direct' && k === a && rest > b ? 'direct' : 'derived';
}

// The names in a..b that hold the Origin or a part of it, added to those known.
function learnNames(tokens, a, b, known) {
  for (let k = a; k < b; k++) {
    if (!isName(tokens[k], ['const', 'let', 'var'])) continue;
    const open = isPunct(tokens[k + 1], '{') ? closing(tokens, k + 1) : -1;
    let eq = open > 0 ? open + 1 : k + 2;
    while (eq < b && !isPunct(tokens[eq], '=') && !isPunct(tokens[eq], ';') && tokens[eq].line === tokens[k].line) eq++;
    if (!isPunct(tokens[eq], '=')) continue;
    const kind = ofOrigin(tokens, eq + 1, endOf(tokens, eq + 1, b), known);
    if (!kind) continue;
    if (open > 0) for (const t of tokens.slice(k + 2, open)) { if (t.type === 'name') known.set(t.value, 'derived'); }
    else known.set(tokens[k + 1].value, kind);
  }
  return known;
}
// The last token of the expression that starts at a, over as many lines as it takes.
function endOf(tokens, a, b) {
  const goesOn = (t) => t?.type === 'punct' && !['}', ')', ']', ';', '{', '!', '++', '--'].includes(t.value);
  for (let k = a; k <= b; k++) {
    if (isPunct(tokens[k], '(') || isPunct(tokens[k], '[') || isPunct(tokens[k], '{')) { const c = closing(tokens, k); if (c < 0 || c > b) return b; k = c; }
    const next = tokens[k + 1];
    if (!next || k === b || isPunct(next, ';') || isPunct(next, ',') || isPunct(next, ')') || isPunct(next, '}') || isPunct(next, ']')) return k;
    if (next.line > tokens[k].line && !goesOn(next) && (!goesOn(tokens[k]) || isPunct(tokens[k], ')'))) return k;
  }
  return b;
}

const SIGNS_IN = /cookie|session/i;
const KEEPS = /cookie|session|passport|next-auth|better-auth|^@auth\/|^@clerk\/|^@supabase\/ssr$|lucia|csurf|csrf|keycloak/i;
const holds = (tokens, re) => flat(tokens).some((t) => ['name', 'str', 'tpl', 'regex'].includes(t.type) && re.test(t.value));
// Whether callers are told by their Authorization header alone: this file reads
// it, and nothing in the project keeps or reads a cookie.
function byToken(root, file, tokens) {
  if (!tokens.some((t, i) => isName(t, 'authorization') && isDot(tokens[i - 1]) || t.type === 'str' && /^authorization$/i.test(t.value) && (isPunct(tokens[i - 1], '(') || isPunct(tokens[i - 1], '[')))) return false;
  if (holds(tokens, SIGNS_IN)) return false;
  return !mayKeepCookies(root, file, file);
}

// Whether any code of the project says cookie, or brings in what keeps a
// session by one. What is there and cannot be read may do either.
function mayKeepCookies(root, file, but = null) {
  const project = projectOf(root, file);
  try {
    const pkg = JSON.parse(decode(readFileSync(join(root, project ?? '.', 'package.json'))));
    if (Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((d) => KEEPS.test(d))) return true;
  } catch (e) { if (e.code !== 'ENOENT') return true; }
  return jsFiles(root).some((f) => {
    if (f === but || isAside(f) || projectOf(root, f) !== project) return false;
    try { if (!/cookie/i.test(decode(readFileSync(join(root, f))))) return false; const read = readJs(root, f, []); return !read || holds(read.tokens, /cookie/i); } catch { return true; }
  });
}

// Whether the options of cors send credentials: true, false, or null where that
// is not written there. The last of two that say it is the one that holds.
function sendsCredentials(tokens, opts) {
  let said = false;
  for (const [a, b] of opts) {
    if (isPunct(tokens[a], '...') || isPunct(tokens[a], '[')) said = null;
    if (!isKey(tokens[a], 'credentials')) continue;
    said = a + 2 !== b || !isPunct(tokens[a + 1], ':') ? null : isName(tokens[b], 'true') ? true : isName(tokens[b], 'false') ? false : null;
  }
  return said;
}
const isKey = (t, name) => isName(t, name) || t?.type === 'str' && t.value === name;

// The options a file hands to cors where they do not stand in cors({ ... }):
//   app.register(fastifyCors, { ... }), app.enableCors({ ... }), and a name,
//   const corsOptions = { ... } with cors(corsOptions).
// As the index of the brace each opens with.
const PLUGIN = /^(?:@fastify\/cors|fastify-cors)$/;
function handed(tokens) {
  const out = new Set();
  const plugin = new Set(['fastifyCors']);
  for (let i = 0; i < tokens.length; i++) if (tokens[i].type === 'str' && PLUGIN.test(tokens[i].value)) {
    if (isName(tokens[i - 1], 'from') && tokens[i - 2]?.type === 'name') plugin.add(tokens[i - 2].value);
    if (isPunct(tokens[i - 1], '(') && isName(tokens[i - 2], 'require') && isPunct(tokens[i - 3], '=')) plugin.add(tokens[i - 4]?.value);
  }
  const named = new Set();
  const take = (a, b) => { if (isPunct(tokens[a], '{')) out.add(a); else if (a === b && tokens[a]?.type === 'name') named.add(tokens[a].value); };
  for (let i = 0; i < tokens.length; i++) {
    if (!isPunct(tokens[i + 1], '(') || tokens[i].type !== 'name') continue;
    const at = isName(tokens[i], 'register') && isDot(tokens[i - 1]) ? 1 : isName(tokens[i], 'enableCors') && isDot(tokens[i - 1]) || isName(tokens[i], 'cors') && !isDot(tokens[i - 1]) ? 0 : -1;
    const close = at < 0 ? -1 : closing(tokens, i + 1);
    const args = close < 0 ? [] : parts(tokens, i + 1, close);
    if (!args[at] || at === 1 && !flat(tokens, ...args[0]).some((t) => t.type === 'str' && PLUGIN.test(t.value) || t.type === 'name' && plugin.has(t.value))) continue;
    if (at === 0 && isName(tokens[i], 'cors') && isPunct(tokens[args[0][0]], '{')) continue;
    take(...args[at]);
  }
  for (let i = 3; i < tokens.length; i++) {
    if (!isPunct(tokens[i], '{')) continue;
    let k = i - 1;
    if (!isPunct(tokens[k], '=')) continue;
    while (k > 0 && !isName(tokens[k], ['const', 'let', 'var']) && !isPunct(tokens[k], ';') && i - k < 8) k--;
    if (isName(tokens[k], ['const', 'let', 'var']) && named.has(tokens[k + 1]?.value)) out.add(i);
  }
  return out;
}

const READS = ' With credentials: true, a page of any such site can call this API from the browser of a signed-in user and read the answers, where the cookie that knows them goes along: one that is SameSite Lax or Strict does not.';

const extension = (locations, note, rules) => checked({ strength: 'MUST', cwe: ['CWE-942', 'CWE-346'], asvs: ['v5.0.0-3.4.2'], top10: ['A02:2025', 'A07:2025'], fix: { kind: 'guided', locations, note } });

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const counts = {};
  const push = (file, loc, rules, message, note, doubt = null) => {
    const key = `${file}`;
    counts[key] = (counts[key] ?? 0) + 1;
    const locations = [{ file, line: loc.line, ...(loc.column ? { column: loc.column } : {}) }];
    const f = finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'error',
      fingerprint: fingerprint(CHECK, file, String(counts[key])),
      message, floor: 'security', detection: [loc.config ? 'config' : 'static'], rules,
      where: { locations }, extension: extension(locations, note, rules),
    });
    findings.push(isAside(file) ? aside(f, ASIDE) : doubt ? byHand(f, doubt) : keepReason(f, PLAIN[CHECK]));
  };
  const FIX = "Allow an exact list of origins: cors({ origin: ['https://app.example'], credentials: true }), or compare the request's Origin with a Set of full origins and set Access-Control-Allow-Origin only on a match, with Vary: Origin. Never echo the Origin unchecked, never allow 'null', never match by prefix, suffix or substring.";
  // A page of another site cannot fetch with a cookie that is Lax or Strict:
  // said only where each cookie the code sets is, one that signs in is among them,
  // and no page of someone else's is the same site.
  const heldBack = (file) => {
    const [follow, project] = [follower(root), projectOf(root, file) ?? '.'];
    const set = cookieSite(follow, project);
    return /^(?:lax|strict)$/.test(set?.site) && sameSiteOf(follow, project) === set.site && !sharesDomain(follow, project) ? `the code sets its cookies to SameSite ${set.site === 'lax' ? 'Lax' : 'Strict'} (${set.file}:${set.line}), and what another site fetches does not carry such a cookie` : null;
  };
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    let program = null;
    const options = /cors/i.test(text) ? handed(tokens) : new Set();
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      // cors({ ... })
      const apart = options.has(i);
      if (apart || isName(t, 'cors') && isPunct(tokens[i + 1], '(') && !isPunct(tokens[i - 1], '.')) {
        const close = apart ? i : closing(tokens, i + 1);
        const obj = apart ? [i] : close > 0 ? parts(tokens, i + 1, close).find(([a]) => isPunct(tokens[a], '{')) : null;
        if (!obj) continue;
        const opts = parts(tokens, obj[0], closing(tokens, obj[0]));
        const sends = sendsCredentials(tokens, opts);
        const credentials = sends || sends === null && opts.some(([a]) => isKey(tokens[a], 'credentials'));
        const o = opts.find(([a]) => isKey(tokens[a], 'origin') && isPunct(tokens[a + 1], ':'));
        if (!o) continue;
        const how = originOption(tokens, o[0] + 2, o[1]);
        if (!how || (how.how === 'star' && !credentials)) continue;
        const rules = credentials || how.how === 'star' ? ['HDR-08', 'HDR-09'] : ['HDR-08'];
        push(file, { line: tokens[o[0]].line, column: tokens[o[0]].column }, rules,
          how.how === 'star'
            ? `${file}:${tokens[o[0]].line}: cors() is given origin '*' with credentials: true. Browsers refuse that pair, so the usual next step is to reflect the Origin instead, which lets any site read signed-in users' responses. Name the origins that may call this API.`
            : `${file}:${tokens[o[0]].line}: cors() lets in more than a fixed list of origins: ${how.why}.${credentials ? READS : " Any site can read these answers from a visitor's browser: that matters where they are not meant for everyone."} Name the origins that may call this API.`, FIX, how.how === 'star' ? 'browsers refuse that pair, so no signed-in answer is read by another site while it stands' : how.doubt ?? (how.how !== 'any' ? null
              : sends === null ? 'whether credentials go with it was not seen, and with none it gives another site no more than * would'
                : sends === false ? 'with no credentials it gives another site no more than * would, and whether these answers are public was not seen'
                : apart && !mayKeepCookies(root, file) ? 'nothing in the project was seen to use a cookie, and another site has nothing else to send for a visitor' : heldBack(file)));
        continue;
      }
      // Access-Control-Allow-Origin set in code.
      if (!(t.type === 'name' && ['setHeader', 'set', 'header', 'append'].includes(t.value) && isPunct(tokens[i - 1], '.') && isPunct(tokens[i + 1], '('))) continue;
      const name = tokens[i + 2];
      if (!(name?.type === 'str' && name.value.toLowerCase() === ACAO && isPunct(tokens[i + 3], ','))) continue;
      const close = closing(tokens, i + 1);
      if (close < 0) continue;
      const [, vb] = parts(tokens, i + 1, close)[1] ?? [];
      if (vb === undefined) continue;
      const va = i + 4;
      const [from, to] = enclosing(tokens, i);
      const block = flat(tokens, from, to);
      const credentials = block.some((x, k) => x.type === 'str' && x.value.toLowerCase() === 'access-control-allow-credentials' && block.slice(k + 1, k + 4).some((y) => (y.type === 'str' && y.value === 'true') || isName(y, 'true')));
      const value = flat(tokens, va, vb);
      if (va === vb && tokens[va].type === 'str') {
        const v = tokens[va].value;
        if (v === 'null' || (v === '*' && credentials)) push(file, { line: t.line, column: t.column }, ['HDR-08', 'HDR-09'].slice(0, v === '*' ? 2 : credentials ? 2 : 1),
          `${file}:${t.line} sets Access-Control-Allow-Origin to '${v}'${credentials ? ' with Access-Control-Allow-Credentials: true' : ''}. ${v === 'null' ? "'null' is the origin of sandboxed frames and local files, which any attacker can produce." : 'Browsers refuse that pair, so the usual next step is to reflect the Origin, which lets any site read signed-in users\' responses.'} Name the exact origins instead.`, FIX, v === '*' ? 'browsers refuse that pair, so no signed-in answer is read by another site while it stands' : null);
        continue;
      }
      // A value from the request's Origin (directly, or a name bound from it in the block).
      const bound = new Set();
      for (let k = from; k < to; k++) if (isName(tokens[k], ['const', 'let', 'var']) && tokens[k + 1]?.type === 'name' && isPunct(tokens[k + 2], '=')) {
        let end = k + 3;
        while (end < to && !isPunct(tokens[end], ';') && tokens[end].line === tokens[k + 3].line) end++;
        if (readsOrigin(tokens, k + 3, end - 1)) bound.add(tokens[k + 1].value);
      }
      const fromOrigin = readsOrigin(tokens, va, vb) || value.some((x) => x.type === 'name' && bound.has(x.value));
      if (!fromOrigin) continue;
      let said = { said: 'unread' };
      try { program ??= parseText(file, text); said = echoed(program, t.start); } catch {}
      const vary = block.some((x, k) => ['str', 'name'].includes(x.type) && x.value.toLowerCase() === 'vary' && block.slice(k + 1, k + 4).some((y) => y.type === 'str' && /\borigin\b/i.test(y.value)));
      const exact = said.said === 'exact';
      if (exact && vary && proved({ check: CHECK, file, line: t.line }, 'the Origin is one of a fixed list where it is sent back, and caches are told so', { file, line: t.line })) continue;
      const rules = credentials ? ['HDR-08', 'HDR-09'] : ['HDR-08'];
      const why = exact ? "and compares it with fixed ones, but sends no Vary: Origin, so a cache can serve one origin's answer to another"
        : said.said === 'loose' ? `and tests it with ${said.how}, which a look-alike origin passes`
          : said.said === 'unread' ? `${said.asks ? `as ${said.asks}() gives it` : 'after something was asked about it'}, and which origins that lets through was not followed` : 'and no check of it against a list was found';
      const doubt = exact || said.said === 'loose' ? null
        : said.said === 'unread' ? 'a fixed list may well be what is asked there, and then nothing is wrong'
          : !credentials && holds(tokens, /^access-control-allow-credentials$/i) ? 'whether Access-Control-Allow-Credentials goes with it was not seen'
          : !credentials ? 'with no Access-Control-Allow-Credentials it gives another site no more than * would, and whether these answers are public was not seen'
            : byToken(root, file, tokens) ? 'this file knows its callers by the Authorization header and nothing in the project reads a cookie, and another site has no such header to send for a visitor' : heldBack(file);
      push(file, { line: t.line, column: t.column }, exact ? ['HDR-08'] : rules,
        `${file}:${t.line} sends the request's Origin back as Access-Control-Allow-Origin, ${why}.${credentials && !exact ? READS.replace('credentials: true', 'Access-Control-Allow-Credentials: true').replace('any such site', said.said === 'unread' ? 'a site it lets through' : 'any such site') : ''} ${said.said === 'unread' ? 'See that it compares the whole Origin with a fixed list, and that Vary: Origin is sent' : exact ? 'Send Vary: Origin too' : 'Compare the Origin with an exact list of full origins, set the header only on a match, and send Vary: Origin'}.`, FIX, doubt);
    }
  });
  // Header tables.
  for (const p of headersOf(root, gaps, perFile)) {
    for (const h of valuesOf(p, ACAO)) {
      if (h.via === 'meta' || h.value === null || h.file.endsWith('.js') && !/next\.config/.test(h.file)) continue;
      const cred = valuesOf(p, 'access-control-allow-credentials').some((c) => c.file === h.file && c.scope === h.scope && /^true$/i.test(c.value ?? ''));
      const v = h.value.trim();
      if (!(v === 'null' || (v === '*' && cred))) continue;
      push(h.file, { line: h.line, config: true }, cred ? ['HDR-08', 'HDR-09'] : ['HDR-08'],
        `${h.file}:${h.line} (${h.via}${h.scope ? `, ${h.scope}` : ''}) sends Access-Control-Allow-Origin: ${v}${cred ? ' with Access-Control-Allow-Credentials: true' : ''}. ${v === 'null' ? "'null' is the origin of sandboxed frames and local files, which any attacker can produce." : 'Browsers refuse that pair; the usual next step, reflecting the Origin, lets any site read signed-in users\' responses.'} Set the exact origin that calls this API, or drop credentials if the responses are public.`, FIX);
    }
  }
  return { findings, run: { notes }, incomplete: gaps };
}
