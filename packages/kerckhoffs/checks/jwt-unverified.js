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
// the one that must verify.
//
// Not seen: a decode wrapped in a helper in another module, and a verify
// of a copy of the token under another name (which suppresses nothing, so
// it is reported: a known false positive shape).

import { jsFiles, readJs, routesIn } from '../lib/routes.js';
import { closing, parts, isName, isPunct, flat } from '../lib/js.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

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

// import { decode as read } from 'hono/jwt': the name it goes by, or null.
function honos(tokens) {
  const from = tokens.findIndex((t, i) => t.type === 'str' && /^hono\/(?:utils\/)?jwt(?:\/jwt)?$/.test(t.value) && isName(tokens[i - 1], 'from'));
  if (from < 0) return null;
  for (let i = from - 1; i >= 0 && !isName(tokens[i], 'import'); i--) if (isName(tokens[i], 'decode')) return isName(tokens[i + 1], 'as') ? tokens[i + 2].value : 'decode';
  return null;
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
  const push = (file, kind, n, locations, message, note) => findings.push(finding({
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
  }));
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const vs = verifies(tokens);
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
        'Verify with an allow-list of the one algorithm your key uses, never none, and leave the exp and nbf checks on.');
    }
    const ds = decodes(tokens);
    if (!ds.length) return;
    const handles = routesIn(file, text, tokens).routes.length > 0 || /\b(?:req|request)\.headers\b|\w\.req\.header\(|\bheaders\.get\(\s*['"`]authorization/i.test(text);
    if (!handles) { notes.push(`${file}: decodes a token but handles no requests (client code): not judged`); return; }
    for (const d of ds) {
      judged++;
      if (d.token && vs.some((v) => v.token === d.token)) continue;
      counts.decode = (counts.decode ?? 0) + 1;
      const locations = [{ file, line: d.line, column: d.column }];
      push(file, 'decode', counts.decode, locations,
        `${file}:${d.line} reads a token's claims with ${d.kind}, which never checks the signature: the claims (the user id, the role) are whatever the client wrote, and anyone can sign in as anyone. Verify the token first, against your key and with an allow-list of algorithms (jwt.verify(token, key, { algorithms: ['HS256'] }), or jose's jwtVerify), and read the claims from what it returns.`,
        'Replace the decode with a verify against the key from your configuration, with an allow-list of algorithms that excludes none, and read the claims from the verified result. Expired and not-yet-valid tokens are then refused too.');
    }
  });
  return { findings, run: { judged, notes }, incomplete: gaps };
}
