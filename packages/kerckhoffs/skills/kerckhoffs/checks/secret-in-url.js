// secret-in-url (SEC-07): an API key or session token put in a URL. URLs
// are written to server and proxy logs and browser history, and leak to
// third parties in the Referer header. A fragment (#access_token=...) is
// not sent to the server, but it stays in history and every script on the
// page can read it, which is why OAuth no longer returns tokens there
// [S83].
//
// Read in JavaScript and TypeScript outside tests (lib/js.js tokens), three
// shapes:
//   - a query or fragment parameter in a string or template:
//     ?api_key=${...}, &token=${...}, #access_token=${...},
//     ?key=<a secret key>;
//   - url.searchParams.set('key', ...) or .append, and
//     new URLSearchParams({ api_key: ... });
//   - axios's params option ({ params: { api_key: ... } }), which axios
//     writes into the URL.
// The value must be a secret: a secret key literal, an environment
// variable whose name says secret, key or token, or a name that holds one
// (apiKey, accessToken, sessionId, secret, password, jwt). Not reported:
// a variable with a prefix the framework inlines into client code (its
// value is public already: SEC-02 covers a secret under one), a
// publishable or anon key, and a one-time token in a link sent by email
// (reset, verify, invite, magic link), which the flow needs in the URL.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { tokenize, isName, isPunct, closing, parts } from '../lib/js.js';
import { findKeys, keyPhrase } from '../lib/keys.js';
import { resolver } from '../lib/issuers.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'secret-in-url';
export const CODE = /\.(?:[cm]?js|[cm]?ts|jsx|tsx|vue|svelte)$/;
export const TESTY = /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$|\.d\.ts$/i;
const PARAM = /^(?:api[_-]?key|apikey|key|access[_-]?token|id[_-]?token|refresh[_-]?token|token|auth|auth[_-]?token|secret|client[_-]?secret|password|passwd|pwd|session|session[_-]?id|sid|jwt|appid|app[_-]?key)$/i;
const PUBLIC_PREFIX = /^(?:VITE_|NEXT_PUBLIC_|REACT_APP_|EXPO_PUBLIC_|PUBLIC_|VUE_APP_|NUXT_PUBLIC_|GATSBY_)/;
const SECRET_ENV = /SECRET|KEY|TOKEN|PASSWORD|PASSWD|PRIVATE|SESSION/i;
const SAFE_ENV = /PUBLISHABLE|ANON|PUBLIC|_URL$|_ID$/i;
const HOLDS = /^(?:api_?key|apikey|secret|client_?secret|password|passwd|access_?token|auth_?token|token|session_?id|session_?token|jwt|bearer)$/i;
export const ONE_TIME = /reset|verif|invite|confirm|magic|unsubscribe|csrf|state|nonce|otp|code/i;
const MAX = 1024 * 1024;

// A query value, percent-decoded where it can be (a malformed escape is
// kept as it is, not thrown).
export const unescape = (v) => { try { return decodeURIComponent(v); } catch { return v; } };

// What a value expression (a token list) is, when it is a secret: a
// description, or null. resolve and at decide a key of a shared shape
// (lib/issuers.js).
function secretValue(toks, resolve = (k) => k, at = {}) {
  const flat = toks.filter((t) => t.type !== 'punct' || t.value === '.');
  for (const t of toks) {
    if (t.type === 'str') {
      const k = findKeys(t.value).map((x) => ({ ...x, key: resolve(x.key, at) })).find((x) => !x.key.public);
      if (k) return { what: keyPhrase(k.key), value: k.value };
    }
  }
  // process.env.NAME, import.meta.env.NAME
  for (let i = 0; i < toks.length; i++) {
    if (isName(toks[i], 'env') && isPunct(toks[i + 1], '.') && toks[i + 2]?.type === 'name') {
      const name = toks[i + 2].value;
      if (PUBLIC_PREFIX.test(name) || SAFE_ENV.test(name) || !SECRET_ENV.test(name)) return null;
      return { what: `the environment variable ${name}`, name };
    }
  }
  // A name, or the last name of a member chain: apiKey, session.token.
  const names = flat.filter((t) => t.type === 'name');
  if (!names.length || toks.some((t) => isPunct(t, '('))) return null;
  const last = names[names.length - 1].value;
  if (ONE_TIME.test(names.map((n) => n.value).join('.'))) return null;
  return HOLDS.test(last) ? { what: `the secret in ${names.map((n) => n.value).join('.')}`, name: last } : null;
}

// Query and fragment parameters set in a template or string token:
// [{ param, toks, fragment }]. fragment is true after a # in the same
// token. A # starts a fragment at the start of the text or after a path
// or query has begun (a / or ? before it), so #fff in a style is not one.
const inFragment = (text) => /^#|[/?][^#]*#/.test(text);
export function queryParams(t) {
  const out = [];
  if (t.type === 'str') {
    for (const m of t.value.matchAll(/[?&#]([A-Za-z_][\w-]*)=([^&#\s]*)/g)) {
      const fragment = inFragment(t.value.slice(0, m.index + 1));
      if (m[0][0] === '#' && !fragment) continue;
      out.push({ param: m[1], toks: [{ type: 'str', value: unescape(m[2]) }], fragment });
    }
    return out;
  }
  // A template: the text before each hole ends with ?name=, &name= or
  // #name=.
  const pieces = t.value.split('${}');
  let before = '';
  for (let h = 0; h < pieces.length; h++) {
    for (const m of pieces[h].matchAll(/[?&#]([A-Za-z_][\w-]*)=([^&#\s$]*)/g)) {
      const fragment = inFragment(before + pieces[h].slice(0, m.index + 1));
      if (m[0][0] === '#' && !fragment) continue;
      const atHole = m.index + m[0].length === pieces[h].length && h < t.holes.length;
      if (atHole) out.push({ param: m[1], toks: t.holes[h], fragment });
      else if (m[2]) out.push({ param: m[1], toks: [{ type: 'str', value: m[2] }], fragment });
    }
    before += pieces[h] + 'x';
  }
  return out;
}

// Every parameter a URL is given in a token list, in the shapes the header
// names: [{ at, param, toks, how, fragment, text }]. at is the token the
// finding points to; text is the string the parameter is written in, when
// it is one.
export function* paramsIn(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'str' || t.type === 'tpl') {
      for (const q of queryParams(t)) yield { at: t, param: q.param, toks: q.toks, how: q.fragment ? 'in its fragment' : 'in its query string', fragment: q.fragment, text: t.value };
      // '...?name=' + value: the operand after the +, up to the next + or
      // the end of the expression.
      const m = t.type === 'str' && t.value.match(/([?&#])([A-Za-z_][\w-]*)=$/);
      if (m && isPunct(tokens[i + 1], '+')) {
        const toks = [];
        let depth = 0;
        for (let j = i + 2; j < tokens.length; j++) {
          const u = tokens[j];
          if (u.type === 'punct' && '([{'.includes(u.value)) depth++;
          else if (u.type === 'punct' && ')]}'.includes(u.value)) { if (!depth) break; depth--; }
          else if (!depth && u.type === 'punct' && ['+', ',', ';', '?', ':', '&&', '||', '??'].includes(u.value)) break;
          toks.push(u);
        }
        const fragment = inFragment(t.value.slice(0, t.value.length - m[0].length + 1));
        if (toks.length && (m[1] !== '#' || fragment)) yield { at: t, param: m[2], toks, how: fragment ? 'in its fragment' : 'in its query string', fragment, text: t.value };
      }
    }
    // x.searchParams.set('key', value) / .append
    if (isName(t, 'searchParams') && isPunct(tokens[i + 1], '.') && isName(tokens[i + 2], ['set', 'append']) && isPunct(tokens[i + 3], '(')) {
      const close = closing(tokens, i + 3);
      const args = close > 0 ? parts(tokens, i + 3, close) : [];
      const key = args[0] && tokens[args[0][0]];
      if (args.length >= 2 && key?.type === 'str') yield { at: t, param: key.value, toks: tokens.slice(args[1][0], args[1][1] + 1), how: `set with searchParams.${tokens[i + 2].value}`, fragment: false };
    }
    // new URLSearchParams({ ... }) and axios's params: { ... }
    const objectAt = isName(t, 'URLSearchParams') && isPunct(tokens[i + 1], '(') && isPunct(tokens[i + 2], '{') ? i + 2
      : isName(t, 'params') && isPunct(tokens[i + 1], ':') && isPunct(tokens[i + 2], '{') ? i + 2 : -1;
    if (objectAt >= 0) {
      const close = closing(tokens, objectAt);
      for (const [a, b] of close > 0 ? parts(tokens, objectAt, close) : []) {
        const k = tokens[a];
        const name = k?.type === 'name' || k?.type === 'str' ? k.value : null;
        if (!name) continue;
        yield { at: t, param: name, toks: isPunct(tokens[a + 1], ':') ? tokens.slice(a + 2, b + 1) : [k], how: isName(t, 'params') ? 'in the params axios writes into the URL' : 'in URLSearchParams', fragment: false };
      }
    }
  }
}

export function run(root) {
  const resolve = resolver(root);
  const findings = [];
  const notes = [];
  const gaps = [];
  for (const file of walk(root, (n) => CODE.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)))) perFile(gaps, file, () => {
    if (TESTY.test(file)) return;
    const text = decode(readFileSync(join(root, file)));
    if (text.length > MAX) { notes.push(`${file}: over 1 MB, not read`); return; }
    let tokens;
    try { tokens = tokenize(text, { jsx: /\.[jt]sx$/.test(file) }); } catch (e) { notes.push(`${file}: not read as JavaScript (${e.message})`); return; }
    const counts = {};
    const report = (at, param, v, how, fragment = false) => {
      counts[param] = (counts[param] ?? 0) + 1;
      const locations = [{ file, line: at.line, column: at.column }];
      findings.push(finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'error',
        fingerprint: fingerprint(CHECK, file, param, String(counts[param])),
        message: fragment
          ? `${file}:${at.line} puts ${v.what} into a URL, as the ${param} parameter ${how}. A fragment is not sent to the server, but it stays in browser history and every script on the page can read it, so the secret leaks to any of them. Return it in the body of a POST, or set it as a cookie (HttpOnly, Secure, SameSite); for OAuth, use the authorization code flow with PKCE instead of a token in the fragment.`
          : `${file}:${at.line} puts ${v.what} into a URL, as the ${param} parameter ${how}. URLs are written to server and proxy logs and browser history, and are sent to other sites in the Referer header, so the secret leaks to anyone who reads them. Send it in a header instead (Authorization, or the header the API documents, such as x-api-key), or in the request body.`,
        floor: 'security',
        detection: ['static'],
        rules: ['SEC-07'],
        where: { locations },
        extension: checked({
          strength: 'MUST',
          cwe: ['CWE-598'],
          asvs: ['v5.0.0-14.2.1'],
          top10: ['A06:2025'],
          ...(v.name && /^[A-Z][A-Z0-9_]*$/.test(v.name) ? { variable: v.name } : {}),
          fix: { kind: 'guided', locations, note: 'Move the secret out of the URL: into the Authorization header or the header the API documents for keys, or into the body of a POST. For a session, use a cookie (HttpOnly, Secure, SameSite) instead of a token in a link. If the URL was ever logged, rotate the secret.' },
        }, file),
      }, { forbidden: v.value ? [v.value] : [] }));
    };
    for (const q of paramsIn(tokens)) {
      if (!PARAM.test(q.param)) continue;
      const v = secretValue(q.toks, resolve, { file, text });
      if (v) report(q.at, q.param, v, q.how, q.fragment);
    }
  });
  return { findings, run: { notes }, incomplete: gaps };
}
