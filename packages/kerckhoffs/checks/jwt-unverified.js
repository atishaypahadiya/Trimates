// jwt-unverified (AUZ-09): server code that trusts a token's claims
// without verifying it. A decode function is not a verify function: the
// claims are whatever the client wrote.
//
// Reported, in JavaScript that handles requests (it registers routes, or
// reads req.headers, request.headers.get('authorization') or c.req.header()):
//   - a decode: jwt.decode(t) (jsonwebtoken), jwtDecode(t) or jwt_decode(t)
//     (jwt-decode), decodeJwt(t) (jose), decode(t) (hono/jwt), or the payload parsed by hand
//     (JSON.parse of atob or Buffer.from of t.split('.')[1]), when no
//     verify call in the file (verify, jwtVerify, verifyIdToken,
//     verifyJwt, verifyToken) is given the same token;
// and anywhere: a verify told to skip the expiry check
// (ignoreExpiration: true) or allowing the none algorithm.
// Client code decoding a token to show a name is not judged: the server is
// the one that must verify. Client code is a file marked 'use client', one
// that handles no requests, or a token read from the device's own storage. A
// token this code has just been answered with, by a fetch of its own, is not
// the caller's either. Tests are not judged.
//
// To check by hand: a skipped expiry check in a sign-out, and code that
// nothing that was read loads.
//
// Not seen: a decode wrapped in a helper in another module, and a verify
// of a copy of the token under another name (which suppresses nothing, so
// it is reported: a known false positive shape).

import { jsFiles, readJs, routesIn } from '../lib/routes.js';
import { closing, parts, isName, isPunct, flat } from '../lib/js.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { aside, proved } from '../lib/quiet.js';
import { MAY_BE_TEST, onlyTests, UNDER_TEST } from '../lib/only-tests.js';
import { unloaded } from '../lib/loaded.js';

export const CHECK = 'jwt-unverified';
const DECODERS = new Set(['jwtDecode', 'jwt_decode', 'decodeJwt']);
const VERIFIERS = new Set(['verify', 'jwtVerify', 'verifyIdToken', 'verifyJwt', 'verifyToken', 'verifyAccessToken']);

// The first argument of the call whose '(' is at open, as a name, or null.
function firstArg(tokens, open) {
  const close = closing(tokens, open);
  if (close < 0) return null;
  const a = parts(tokens, open, close)[0];
  if (!a) return null;
  // token, req.cookies.token, auth.split(' ')[1]: its first name, the same
  // on both sides of a decode and a verify of one value.
  return tokens.slice(a[0], a[1] + 1).find((t) => t.type === 'name')?.value ?? null;
}

// The name decode of hono/jwt is imported under (decode as read), or null.
function honos(tokens) {
  const from = tokens.findIndex((t, i) => t.type === 'str' && /^hono\/(?:utils\/)?jwt(?:\/jwt)?$/.test(t.value) && isName(tokens[i - 1], 'from'));
  if (from < 0) return null;
  for (let i = from - 1; i >= 0 && !isName(tokens[i], 'import'); i--) if (isName(tokens[i], 'decode')) return isName(tokens[i + 1], 'as') ? tokens[i + 2].value : 'decode';
  return null;
}

const TEST_NAME = /[._-](?:test|spec)\.[cm]?[jt]sx?$/i;
const TEST_PLACE = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|cypress)\//i;
const RUNNER = /['"](?:vitest|@?jest(?:\/globals)?|@playwright\/test|node:test|mocha|chai|cypress|ava|tap|supertest)['"]/;
// A directory named test alone may be a route that is served.
const isTest = (file, text) => TEST_NAME.test(file) || (TEST_PLACE.test(file) && RUNNER.test(text));

const STORES = ['localStorage', 'sessionStorage', 'SecureStore', 'AsyncStorage'];
const REQUESTS = ['fetch', '$fetch', 'ofetch', 'axios', 'ky', 'got'];
const CONTROL = ['if', 'while', 'for', 'switch', 'catch'];

// The index of the bracket that opens what tokens[i] closes, or -1.
function opening(tokens, i) {
  const from = { ')': '(', ']': '[', '}': '{' }[tokens[i].value];
  let depth = 0;
  for (let j = i; j >= 0; j--) {
    if (isPunct(tokens[j], tokens[i].value)) depth++;
    else if (isPunct(tokens[j], from) && --depth === 0) return j;
  }
  return -1;
}

// What stands before the block opened at i: async function refresh(req, res),
// or const refresh = async (req, res) =>. Empty for a condition.
function header(tokens, i) {
  if (isPunct(tokens[i - 1], ')') && isName(tokens[opening(tokens, i - 1) - 1], CONTROL)) return [];
  let j = i - 1;
  for (; j >= 0; j--) {
    const t = tokens[j];
    if (t.type !== 'punct') continue;
    if (t.value === ')' || t.value === ']') { const o = opening(tokens, j); if (o < 0) break; j = o; continue; }
    if (['(', '[', '{', '}', ';'].includes(t.value)) break;
  }
  return tokens.slice(j + 1, i);
}

// Whether the value read into a name comes from this device's own storage or
// from the answer to a request this code made: true or false.
function ownExpression(tokens, from, depth) {
  let i = from;
  let around = 0;
  while (isName(tokens[i], 'await') || isPunct(tokens[i], '(')) { if (isPunct(tokens[i], '(')) around++; i++; }
  const head = tokens[i];
  if (head?.type !== 'name') return false;
  const asked = REQUESTS.includes(head.value);
  if (asked ? !isPunct(tokens[i + 1], '(') && !isPunct(tokens[i + 1], '.') : !['.', '?.', '['].some((p) => isPunct(tokens[i + 1], p)) && tokens[i + 1] && !isPunct(tokens[i + 1], ';') && tokens[i + 1].line === head.line) return false;
  if (!asked && !isOwn(tokens, i, head.value, depth + 1)) return false;
  // localStorage.getItem('token') ?? req.query.token is not only its own.
  for (let k = i + 1, open = around, least = around; k < tokens.length && tokens[k].line - head.line < 4; k++) {
    if (isPunct(tokens[k], '(')) open++;
    else if (isPunct(tokens[k], ')')) { if (--open < 0) break; least = Math.min(least, open); }
    else if (isPunct(tokens[k], ';')) break;
    else if (open === 0 && tokens[k].line !== tokens[k - 1].line && tokens[k].type === 'name') break;
    else if (['??', '||', '?', ':'].some((p) => isPunct(tokens[k], p)) && open === least && tokens[k + 1]?.type === 'name' && !['null', 'undefined'].includes(tokens[k + 1].value)) return false;
  }
  return true;
}

// Follows a name back from tokens[at] to the last value it was given in a
// block around it. A parameter, or anything not understood, is not its own.
function isOwn(tokens, at, name, depth = 0) {
  if (STORES.includes(name)) return true;
  if (depth > 4) return false;
  let closed = 0;
  for (let i = at - 1; i >= 0; i--) {
    const t = tokens[i];
    if (isPunct(t, '}')) {
      const o = isPunct(tokens[i + 1], '=') ? opening(tokens, i) : -1;
      if (o >= 0) {
        if (tokens.slice(o, i).some((x) => isName(x, name))) return closed === 0 && ownExpression(tokens, i + 2, depth);
        i = o;
      } else closed++;
    } else if (isPunct(t, '{')) {
      if (closed) closed--;
      else if (header(tokens, i).some((x) => isName(x, name))) return false;
    } else if (closed === 0 && isPunct(t, '=>')) {
      const params = isPunct(tokens[i - 1], ')') ? tokens.slice(opening(tokens, i - 1), i) : [tokens[i - 1]];
      if (params.some((x) => isName(x, name))) return false;
    } else if (isName(t, name) && isPunct(tokens[i + 1], '=') && !isPunct(tokens[i - 1], '.')) {
      const own = ownExpression(tokens, i + 2, depth);
      if (closed === 0 || !own) return own;
    }
  }
  return false;
}

// Whether tokens[at] stands in a function or a route for signing out.
function signsOut(tokens, at) {
  let closed = 0;
  for (let i = at - 1; i >= 0; i--) {
    if (isPunct(tokens[i], '}')) closed++;
    else if (isPunct(tokens[i], '{') && closed) closed--;
    else if (isPunct(tokens[i], '{')) {
      const named = [...header(tokens, i), ...(isPunct(tokens[i - 1], '=>') ? tokens.slice(Math.max(0, i - 14), i) : [])];
      if (named.some((x) => (x.type === 'name' || x.type === 'str') && /^\/?(?:[\w/-]*\/)?(?:handle|do|user)?_?(?:log|sign)[-_]?out(?:User|Handler|Action|Controller)?$/i.test(x.value))) return true;
    }
  }
  return false;
}

// Decodes in a file: { at, line, column, kind, token }.
function decodes(tokens) {
  const out = [];
  const own = honos(tokens);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'name') continue;
    if (t.value === 'decode' && isPunct(tokens[i - 1], '.') && isName(tokens[i - 2], ['jwt', 'jsonwebtoken', 'JWT']) && isPunct(tokens[i + 1], '(')) {
      out.push({ at: i - 2, line: tokens[i - 2].line, column: tokens[i - 2].column, kind: `${tokens[i - 2].value}.decode`, token: firstArg(tokens, i + 1) });
    } else if ((DECODERS.has(t.value) || t.value === own) && isPunct(tokens[i + 1], '(') && !isPunct(tokens[i - 1], '.')) {
      out.push({ at: i, line: t.line, column: t.column, kind: t.value, token: firstArg(tokens, i + 1) });
    } else if (t.value === 'split' && isPunct(tokens[i - 1], '.') && isPunct(tokens[i + 1], '(') && tokens[i + 2]?.type === 'str' && tokens[i + 2].value === '.' && isPunct(tokens[i + 3], ')') && isPunct(tokens[i + 4], '[') && tokens[i + 5]?.value === '1') {
      // The statement around it: JSON.parse of atob or Buffer.from.
      let a = i;
      while (a > 0 && !isPunct(tokens[a - 1], ';') && !isPunct(tokens[a - 1], '{') && !isPunct(tokens[a - 1], '}')) a--;
      let b = i;
      while (b < tokens.length - 1 && !isPunct(tokens[b + 1], ';') && tokens[b + 1].line - tokens[i].line < 3) b++;
      const near = tokens.slice(a, b + 1);
      const parses = near.some((x, k) => isName(x, 'JSON') && isName(near[k + 2], 'parse'));
      const base64 = near.some((x, k) => isName(x, 'atob') || (isName(x, 'Buffer') && isName(near[k + 2], 'from')));
      if (parses && base64) out.push({ at: a, line: tokens[a].line, column: tokens[a].column, kind: 'a hand-rolled base64 decode of the payload', token: tokens[i - 2]?.type === 'name' ? tokens[i - 2].value : null });
    }
  }
  return out;
}

// Why nothing that a caller wrote is taken from a decode, or null: only the
// header is read, which names the key, or the token is the browser's own.
function harmless(tokens, at) {
  const open = tokens.findIndex((t, k) => k > at && isPunct(t, '('));
  const close = closing(tokens, open);
  if (open < 0 || close < 0) return null;
  const arg = tokens.slice(open + 1, close);
  if (isName(arg[0], ['localStorage', 'sessionStorage']) && isPunct(arg[1], '.') && isName(arg[2], 'getItem') && !tokens.some((t) => isName(t, ['localStorage', 'sessionStorage']) && isPunct(tokens[tokens.indexOf(t) + 1], '='))) return "the token is read from the browser's own storage, where only its own visitor's is";
  const only = isPunct(tokens[at - 1], '=') && isPunct(tokens[at - 2], '}') && isName(tokens[at - 3], 'header') && isPunct(tokens[at - 4], '{') && isName(tokens[at - 5], ['const', 'let', 'var']);
  const read = ['.', '?.'].some((p) => isPunct(tokens[close + 1], p)) && isName(tokens[close + 2], 'header');
  return only || read ? 'only the header is read, which says what key to verify with, and no claim' : null;
}

// Verify calls: { token, at, options: [from, to] | null }.
function verifies(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== 'name' || !VERIFIERS.has(tokens[i].value) || !isPunct(tokens[i + 1], '(')) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    // A declaration of a function by that name is not a call of it.
    if (isName(tokens[i - 1], 'function') || isPunct(tokens[close + 1], '{') || isPunct(tokens[close + 1], '=>')) continue;
    const args = parts(tokens, i + 1, close);
    const options = args.find(([a]) => isPunct(tokens[a], '{')) ?? null;
    out.push({ token: firstArg(tokens, i + 1), at: i, line: tokens[i].line, column: tokens[i].column, options });
  }
  return out;
}

// What a verify's options turn off: 'exp', 'none', or null.
function weakened(tokens, options) {
  if (!options) return null;
  const all = flat(tokens, options[0], options[1]);
  for (let k = 0; k < all.length; k++) {
    if (isName(all[k], 'ignoreExpiration') && isPunct(all[k + 1], ':') && isName(all[k + 2], 'true')) return 'exp';
    if (isName(all[k], 'algorithms') && isPunct(all[k + 1], ':')) {
      for (let q = k + 2; q < all.length && !isPunct(all[q], ']'); q++) if (all[q].type === 'str' && all[q].value.toLowerCase() === 'none') return 'none';
    }
  }
  return null;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const neverLoaded = unloaded(root);
  const tested = onlyTests(root);
  const push = (file, kind, n, locations, message, note, doubt = null, sign = null) => {
    const f = finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fingerprint(CHECK, file, kind, String(n)),
    message,
    floor: 'security',
    detection: ['static'],
    rules: ['AUZ-09'],
    where: { locations },
    extension: checked({
      strength: 'MUST',
      cwe: ['CWE-347'],
      asvs: ['v5.0.0-9.1.1', 'v5.0.0-9.1.2', 'v5.0.0-9.2.1'],
      top10: ['A04:2025'],
      fix: { kind: 'guided', locations, note },
    }, file),
    });
    const why = doubt ?? (neverLoaded(file) ? 'nothing that was read loads this file, so it may be code that no longer runs' : null);
    findings.push(sign ? aside(f, sign) : why ? byHand(f, why) : f);
  };
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const vs = verifies(tokens);
    const test = isTest(file, text) ? 'it is a test by its path and by what it loads' : null;
    const counts = {};
    for (const v of vs) {
      const weak = weakened(tokens, v.options);
      if (!weak) continue;
      counts[weak] = (counts[weak] ?? 0) + 1;
      const locations = [{ file, line: v.line, column: v.column }];
      push(file, `verify-${weak}`, counts[weak], locations,
        weak === 'exp'
          ? `${file}:${v.line} verifies a token with ignoreExpiration: true, so a token that has expired, or was stolen long ago, is still accepted. Remove the option: the verify call checks exp (and nbf) by default.`
          : `${file}:${v.line} verifies a token with an algorithm list that allows none, so a token with no signature at all is accepted. List only the algorithm your keys use (such as ['HS256'] or ['RS256']).`,
        'Verify with an allow-list of the one algorithm your key uses, never none, and leave the exp and nbf checks on.',
        weak === 'exp' && signsOut(tokens, v.at) ? 'it stands in a sign-out, where a token that has expired may be taken only to end its own session' : null, test);
    }
    const ds = decodes(tokens);
    if (!ds.length) return;
    const handles = routesIn(file, text, tokens).routes.length > 0 || /\b(?:req|request)\.headers\b|\w\.req\.header\(|\bheaders\.get\(\s*['"`]authorization/i.test(text);
    const ofPage = tokens[0]?.type === 'str' && tokens[0].value === 'use client' || /\.[jt]sx$/.test(file) || tokens.some((t, k) => isName(t, ['window', 'document', ...STORES]) && isPunct(tokens[k + 1], '.') || isName(t, 'from') && /^(?:react|vue|svelte|pinia|zustand)$/.test(tokens[k + 1]?.value ?? ''));
    const client = handles && !(tokens[0]?.type === 'str' && tokens[0].value === 'use client') ? null
      : ofPage ? 'the file looks like code of the page, which has the token of its own visitor, and whether a server uses it too was not followed'
      : 'no request was seen to bring this token, and where it comes from was not followed';
    for (const d of ds) {
      judged++;
      const safe = harmless(tokens, d.at);
      if (safe && proved({ check: CHECK, file, line: d.line }, safe, { file, line: d.line })) continue;
      const runner = tested(file);
      if (runner?.sure && proved({ check: CHECK, file, line: d.line }, UNDER_TEST, runner)) continue;
      const sign = test
        ?? (runner ? MAY_BE_TEST(runner) : null)
        ?? (d.token && vs.some((v) => v.token === d.token) ? 'a token of the same name is verified in this file, and whether that is this one, and comes first, was not followed' : null)
        ?? (d.token && isOwn(tokens, d.at, d.token) ? "it seems to come from this device's own storage or from the answer to a request of its own, and not from a caller" : null)
        ?? client;
      counts.decode = (counts.decode ?? 0) + 1;
      const locations = [{ file, line: d.line, column: d.column }];
      push(file, 'decode', counts.decode, locations,
        `${file}:${d.line} reads a token's claims with ${d.kind}, which never checks the signature${sign || neverLoaded(file) ? '. Where nothing else has checked it, the claims (the user id, the role) are whatever the sender wrote, and code that trusts them lets anyone sign in as anyone. There, verify' : ': the claims (the user id, the role) are whatever the client wrote, and anyone can sign in as anyone. Verify'} the token first, against your key and with an allow-list of algorithms (jwt.verify(token, key, { algorithms: ['HS256'] }), or jose's jwtVerify), and read the claims from what it returns.`,
        'Replace the decode with a verify against the key from your configuration, with an allow-list of algorithms that excludes none, and read the claims from the verified result. Expired and not-yet-valid tokens are then refused too.', null, sign);
    }
  });
  return { findings, run: { judged, notes }, incomplete: gaps };
}
