// secret-in-url (SEC-07): an API key or session token put in a URL. URLs
// are written to server and proxy logs and browser history. A fragment (#access_token=...) is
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
//     new URLSearchParams({ api_key: ... }) when it reaches a URL: in a
//     template or string after ?, assigned to url.search, passed to new URL,
//     or turned into a string that is. Sent as a body, as Cloudflare
//     documents for Turnstile, it is not reported; where the code does not
//     show where it goes, it is a warning, not an error;
//   - axios's params option ({ params: { api_key: ... } }), which axios
//     writes into the URL.
// The value must be a secret: a secret key literal, an environment
// variable whose name says secret, key or token, or a name that holds one
// (apiKey, accessToken, sessionId, secret, password, jwt). Not reported:
// a variable with a prefix the framework inlines into client code (its
// value is public already: SEC-02 covers a secret under one), a
// publishable or anon key, and a one-time token in a link sent by email
// (reset, verify, invite, magic link), which the flow needs in the URL.
// Left to a person: a plain token in a link whose path says it is one of
// those or signed for a single file, a form of an OAuth token request the code does not follow, a link
// that opens an app and not a site, the id of a session that may be a
// record's, and a params object that no HTTP call is seen to take. A line
// that runs only in development is not reported.
//
// Also said: a key in an address that a failed request writes into its error,
// where a route sends that error's text to the caller (lib/key-in-error.js).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { tokenize, isName, isPunct, closing, parts } from '../lib/js.js';
import { findKeys, keyPhrase } from '../lib/keys.js';
import { resolver } from '../lib/issuers.js';
import { perFile, decode } from '../lib/isolate.js';
import { keysInErrors } from '../lib/key-in-error.js';
import { hiding, MADE_UP, saysFake } from '../lib/made-up.js';
import { around, onlyInDevelopment } from '../lib/runs-when.js';
import { SESSION, fromSignIn, MAY_BE_A_RECORD } from '../lib/session-id.js';
import { byHand } from '../lib/by-hand.js';
import { aside, proved } from '../lib/quiet.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { ASIDE, isAside, outsideRoutes } from '../lib/aside.js';
import { alsoInHeader, beginning, fromAddress, handedTo, linkOfAny, madeFresh, ofMessage, ofPicture } from '../lib/address.js';
import { MAY_BE_TEST, onlyTests } from '../lib/only-tests.js';

export const CHECK = 'secret-in-url';
export const CODE = /\.(?:[cm]?js|[cm]?ts|jsx|tsx|vue|svelte)$/;
export const TESTY = outsideRoutes(/(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$|\.d\.ts$/i);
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
  return HOLDS.test(last) ? { once: ONE_TIME.test(names.map((n) => n.value).join('.')), what: `the secret in ${names.map((n) => n.value).join('.')}`, name: last, plain: names.length === 1 } : null;
}

// Whether a name declared at token k is the one meant at token i: its block is still open there.
function seenFrom(tokens, k, i) {
  let depth = 0;
  const [from, to] = k < i ? [k, i] : [0, k];
  for (let j = from; j < to; j++) { if (['{', '('].some((p) => isPunct(tokens[j], p))) depth++; else if (['}', ')'].some((p) => isPunct(tokens[j], p)) && --depth < 0) return false; }
  return k < i || depth === 0;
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

// Text that ends inside the query of an address: a ? and no space after it.
const QUERY_END = /\?[^\s#]*$/;

// An address of an app on the device, as in shop://callback, which no server or proxy sees.
const NOT_APPS = /^(?:https?|wss?|ftps?|file|blob|data|postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|sqlserver|libsql)$/i;
const schemeOf = (text) => { const m = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text ?? ''); return m && !NOT_APPS.test(m[1]) ? m[1].toLowerCase() : null; };
const queryOf = (before) => (QUERY_END.test(before) ? (schemeOf(before) ? 'app' : 'url') : 'unknown');

const SENDS = /^(?:get|delete|head|options|post|put|patch|request|axios|fetch|\$fetch|ofetch|ky|got|http)$/i;
const SENDS_BODY = /^(?:post|put|patch|request|axios|fetch|\$fetch|ofetch|ky|got)$/i;
// The innermost bracket still open before s: { open, args }, args being how many commas come before s in it.
function bracket(toks, s) {
  let depth = 0;
  let args = 0;
  for (let k = s - 1; k >= 0; k--) {
    const t = toks[k];
    if (t.type !== 'punct' || !t.value) continue;
    if (')]}'.includes(t.value)) depth++;
    else if ('([{'.includes(t.value)) { if (!depth) return { open: k, args }; depth--; } else if (!depth && t.value === ',') args++;
  }
  return null;
}
// The name called with the ( at open, past a type argument: post in api.post<T>(.
function calleeAt(toks, open) {
  let k = open - 1;
  if (isPunct(toks[k], '>')) {
    let depth = 0;
    for (; k >= 0; k--) { if (isPunct(toks[k], '>')) depth++; else if (isPunct(toks[k], '<') && !--depth) { k--; break; } }
  }
  return toks[k]?.type === 'name' ? { name: toks[k].value, at: k } : null;
}
// Who is given the object holding the key at i: the name of the call, or null.
function givenTo(toks, i) {
  for (let b = bracket(toks, i); b; b = bracket(toks, b.open)) {
    if (isPunct(toks[b.open], '(')) return calleeAt(toks, b.open);
    if (!isPunct(toks[b.open], '{') || !(isPunct(toks[b.open - 1], '(') || isPunct(toks[b.open - 1], ',') || isPunct(toks[b.open - 1], ':'))) return null;
  }
  return null;
}

// How the URLSearchParams expression at toks[a..b] is used: 'url', 'app'
// (the address of an app), 'fragment', 'body', 'unknown', or { name } when it is given to a name, whose uses decide.
function useAt(toks, a, b) {
  let s = a;
  let e = b;
  if (isPunct(toks[e + 1], '.') && isName(toks[e + 2], 'toString') && isPunct(toks[e + 3], '(') && isPunct(toks[e + 4], ')')) e += 4;
  if (isPunct(toks[s - 1], '(') && isName(toks[s - 2], 'String') && isPunct(toks[e + 1], ')')) { s -= 2; e += 1; }
  const one = toks[s - 1];
  const two = toks[s - 2];
  if (isPunct(one, '+') && (two?.type === 'str' || two?.type === 'tpl') && QUERY_END.test(two.value)) return queryOf(two.value);
  if (isPunct(one, '=') && isName(two, 'search') && isPunct(toks[s - 3], '.')) return 'url';
  if (isPunct(one, '=') && isName(two, 'hash') && isPunct(toks[s - 3], '.')) return 'fragment';
  if (isPunct(one, ':') && isName(two, 'data') && SENDS_BODY.test(givenTo(toks, s - 2)?.name ?? '')) return 'body';
  if (isPunct(one, ':') && isName(two, 'body') && (isPunct(toks[s - 3], '{') || isPunct(toks[s - 3], ','))) return 'body';
  // fetch(url, { method: 'POST', body })
  if (s === e && isName(toks[s], 'body') && (isPunct(toks[e + 1], ',') || isPunct(toks[e + 1], '}'))) {
    const around = bracket(toks, s);
    if (around && isPunct(toks[around.open], '{') && (isPunct(one, ',') || around.open === s - 1)) return 'body';
  }
  if (isPunct(one, '=') && two?.type === 'name' && !isPunct(toks[s - 3], '.')) return { name: two.value, ...(isName(toks[s - 3], ['const', 'let']) ? { made: two } : {}) };
  // axios.post(url, form) and req.write(form).
  const b0 = bracket(toks, s);
  const by = b0 && isPunct(toks[b0.open], '(') ? calleeAt(toks, b0.open) : null;
  if (by && isPunct(toks[by.at - 1], '.') && (isPunct(toks[e + 1], ')') || isPunct(toks[e + 1], ','))) {
    if (b0.args === 1 && /^(?:post|put|patch)$/.test(by.name)) return 'body';
    if (b0.args === 0 && /^(?:write|end)$/.test(by.name) && /^(?:req|request)$/i.test(toks[by.at - 2]?.value ?? '')) return 'body';
  }
  // An argument of new URL(...): the nearest unclosed bracket before it.
  let depth = 0;
  for (let k = s - 1; k >= 0; k--) {
    const t = toks[k];
    if (t.type !== 'punct') continue;
    if (')]}'.includes(t.value)) depth++;
    else if ('([{'.includes(t.value)) {
      if (depth) { depth--; continue; }
      return t.value === '(' && isName(toks[k - 1], 'URL') && isName(toks[k - 2], 'new') ? 'url' : 'unknown';
    } else if (!depth && t.value === ';') break;
  }
  return 'unknown';
}

// Whether a hole of a template is the expression alone, or its toString() or String().
const whole = (h, name) => (h.length === 1 && isName(h[0], name))
  || (h.length === 5 && isName(h[0], name) && isPunct(h[1], '.') && isName(h[2], 'toString'))
  || (h.length === 4 && isName(h[0], 'String') && isName(h[2], name));

// URLSearchParams' own methods. A call to one that changes it, or reads only its keys, sends nothing anywhere;
// one that reads its values sends nothing only when what it returns is thrown away. forEach hands every value
// to a callback, so it is never one of these.
const CHANGES = new Set(['set', 'append', 'delete', 'has', 'sort', 'keys']);
const READS = new Set(['get', 'getAll', 'values', 'entries']);
// Where a statement starts, and where one ends: only a ; or the end of the file ends one, since a brace may hold
// an expression, as JSX's do. The edges of a template's hole are neither.
const startsStatement = (t, inHole) => (t ? t.type === 'punct' && ';{}'.includes(t.value) : !inHole);
const endsStatement = (t, inHole) => (t ? isPunct(t, ';') : !inHole);

// The uses of a name in a token list, template holes included.
function* usesOf(toks, name, inHole = false) {
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.type === 'tpl') {
      const pieces = t.value.split('${}');
      let before = '';
      for (let k = 0; k < t.holes.length; k++) {
        before += pieces[k];
        if (whole(t.holes[k], name)) yield queryOf(before);
        else yield* usesOf(t.holes[k], name, true);
      }
      continue;
    }
    if (!isName(t, name) || isPunct(toks[i - 1], '.')) continue;
    // Its declaration, or a key of an object, is not a use of it.
    if (isPunct(toks[i + 1], '=') || (isPunct(toks[i + 1], ':') && (isPunct(toks[i - 1], '{') || isPunct(toks[i - 1], ',')))) continue;
    if (isPunct(toks[i + 1], '.') && toks[i + 2]?.type === 'name' && toks[i + 2].value !== 'toString' && isPunct(toks[i + 3], '(')) {
      const m = toks[i + 2].value;
      if (CHANGES.has(m)) continue;
      const end = closing(toks, i + 3);
      if (READS.has(m) && end > 0 && startsStatement(toks[i - 1], inHole) && endsStatement(toks[end + 1], inHole)) continue;
      // What any other method returns is not the form, so where it goes says nothing of where the form goes.
      yield 'unknown';
      continue;
    }
    // Its length says nothing of where it goes.
    if (isPunct(toks[i + 1], '.') && isName(toks[i + 2], ['length', 'size'])) continue;
    if (isPunct(toks[i - 1], '(') && isName(toks[i - 2], 'byteLength')) continue;
    yield useAt(toks, i, i);
  }
}

// The block a const or let is seen in: another function's body is not this one.
function whereSeen(root, made) {
  const at = made ? root.indexOf(made) : -1;
  let open = at;
  for (let depth = 0; open >= 0 && depth <= 0; open--) {
    if (isPunct(root[open], '}')) depth--;
    else if (isPunct(root[open], '{') && ++depth > 0) break;
  }
  const close = open > 0 ? closing(root, open) : -1;
  return close > at ? root.slice(open, close + 1) : root;
}

// Where new URLSearchParams(...) at toks[i] goes: 'url' when any use puts
// it in a URL, 'body', 'app' or 'fragment' when every use the file shows is
// that, and 'unknown' otherwise. root is the whole file, for the names it is given to.
function reachOf(toks, i, root, afterQuery) {
  const a = isName(toks[i - 1], 'new') ? i - 1 : i;
  const close = closing(toks, i + 1);
  if (close < 0) return 'unknown';
  // The whole of a template's hole, after a ?: ${new URLSearchParams({ ... })}, or its toString().
  const end = isPunct(toks[close + 1], '.') && isName(toks[close + 2], 'toString') ? close + 4 : close;
  if (afterQuery && a === 0 && end === toks.length - 1) return afterQuery;
  const followed = new Set();
  const follow = (use) => {
    if (typeof use === 'string') return [use];
    if (followed.has(use.made ?? use.name)) return [];
    followed.add(use.made ?? use.name);
    const here = [...usesOf(whereSeen(root, use.made), use.name)];
    return (here.length ? here : [...usesOf(root, use.name)]).flatMap(follow);
  };
  const uses = follow(useAt(toks, a, close));
  if (uses.includes('url')) return 'url';
  return uses.length && uses.every((u) => u === uses[0]) ? uses[0] : 'unknown';
}

// Every parameter a URL is given in a token list, in the shapes the header
// names: [{ at, param, toks, how, fragment, text, reach }]. at is the token
// the finding points to; text is the string the parameter is written in,
// when it is one; reach, for URLSearchParams, is where it goes (reachOf).
// root and afterQuery are for the holes of a template, read in turn.
const TYPES = ['string', 'number', 'boolean', 'unknown', 'any', 'never', 'bigint'];
export function* paramsIn(tokens, root = tokens, afterQuery = false) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'tpl') {
      const pieces = t.value.split('${}');
      let before = '';
      for (let k = 0; k < t.holes.length; k++) {
        before += pieces[k];
        yield* paramsIn(t.holes[k], root, QUERY_END.test(before) && queryOf(before));
      }
    }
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
      const list = close > 0 ? parts(tokens, objectAt, close) : [];
      const axios = isName(t, 'params');
      const by = axios ? givenTo(tokens, i) : null;
      // A form that asks an OAuth server for a token names the kind of grant.
      const grant = list.some(([a]) => tokens[a]?.value === 'grant_type');
      for (const [a, b] of close > 0 ? parts(tokens, objectAt, close) : []) {
        const k = tokens[a];
        const name = k?.type === 'name' || k?.type === 'str' ? k.value : null;
        if (!name) continue;
        // params: { email: string; ... } is the type of a parameter, and sends nothing.
        if (axios && isPunct(tokens[a + 1], ':') && isName(tokens[a + 2], TYPES)) { yield { at: k, param: name, toks: [], type: true }; continue; }
        yield { at: t, param: name, toks: isPunct(tokens[a + 1], ':') ? tokens.slice(a + 2, b + 1) : [k], ...(axios ? { sent: by !== null && SENDS.test(by.name), by: by?.name } : { grant }), how: !axios ? 'in URLSearchParams' : by !== null && SENDS.test(by.name) ? 'in the params of a request, which the client writes into the URL' : 'in an object called params', fragment: false, ...(!axios ? { reach: reachOf(tokens, i, root, afterQuery) } : {}) };
      }
    }
  }
}

// The last token of a file at or before one that may stand in a template's hole.
export function indexOf(tokens, at) {
  let k = tokens.findLastIndex((t) => t.start <= at.start);
  return k < 0 ? 0 : k;
}
export const IN_TYPE = 'it stands in a type, which puts nothing anywhere';
export const notSeenSent = (by) => `no HTTP call was seen to take that object, ${by ? `which ${by}() is given, ` : ''}so whether it ends in an address was not seen`;
export const IN_MESSAGE = 'it is the params of a JSON-RPC message, which are no part of an address';

// The text an address was made from, for one whose parameter is set on it: const url = new URL('/verify', base).
function madeFrom(tokens, i) {
  if (!isName(tokens[i], 'searchParams') || tokens[i - 2]?.type !== 'name') return '';
  const name = tokens[i - 2].value;
  const d = tokens.findLastIndex((t, k) => k < i && isName(t, name) && isPunct(tokens[k + 1], '=') && isName(tokens[k + 2], 'new') && isName(tokens[k + 3], 'URL') && isPunct(tokens[k + 4], '('));
  const to = tokens[d + 5];
  return d >= 0 && (to?.type === 'str' || to?.type === 'tpl') ? to.value : '';
}

const LINK = /reset|recover|verif|invit|confirm|magic|unsubscribe|activat/i;
const SIGNS = /(?:\bs|S)ign(?:ed)?(?:Upload|Download)?(?:Url|URL|Link)/;
const ONE_FILE = /\/sign(?:ed)?\/|[?&]alt=media&token=/;
// config.client[0].api_key[0].current_key is how google-services.json holds the
// web key of a Firebase app, which every copy of the app carries.
const webKey = (tokens, i, name) => {
  const d = tokens.findLastIndex((t, k) => k < i && isName(t, name) && isPunct(tokens[k + 1], '=') && isName(tokens[k - 1], 'const'));
  if (d < 0 || !seenFrom(tokens, d, i)) return null;
  const end = tokens.findIndex((t, k) => k > d && isPunct(t, ';'));
  const read = tokens.slice(d + 2, end < 0 ? d + 24 : end).filter((t) => t.type === 'name').map((t) => t.value);
  return /^\w+ client api_key current_key$/.test(read.join(' ')) ? tokens[d].line : null;
};
// const KEY = process.env.NEXT_PUBLIC_KEY: the variable, where its prefix puts the value in what a browser gets.
function inThePage(tokens, i, name) {
  const d = tokens.findLastIndex((t, k) => k < i && isName(t, name) && isPunct(tokens[k + 1], '=') && isName(tokens[k - 1], 'const'));
  if (d < 0 || !seenFrom(tokens, d, i)) return null;
  // process.env.NAME or import.meta.env.NAME and nothing else: what stands beside it may be a secret.
  const chain = ['process', '.', 'env', '.'].every((w, k) => tokens[d + 2 + k]?.value === w) ? 4 : ['import', '.', 'meta', '.', 'env', '.'].every((w, k) => tokens[d + 2 + k]?.value === w) ? 6 : 0;
  const at = d + 2 + chain;
  const next = tokens[at + 1];
  const ends = !next || isPunct(next, ';') || isPunct(next, ',') || next.line > tokens[at].line && next.type === 'name' && !isName(next, ['as', 'satisfies', 'in', 'instanceof']);
  return chain && ends && tokens[at]?.type === 'name' && PUBLIC_PREFIX.test(tokens[at].value) ? tokens[at].value : null;
}
// A key that names the app to somebody else's service, which may take it no other way.
const SERVICE_KEY = /^(?:api[_-]?key|apikey|key|appid|app[_-]?key|access[_-]?token|secret|auth)$/i;
const OUTSIDE = /^https?:\/\/(?!localhost|127\.)[\w.-]+/i;
const MAPS = /^https:\/\/maps\.googleapis\.com\/maps\/api\/(?:js|staticmap|embed|streetview)\b/;
// Why a secret in an address is not known to do harm there: { safe }, { why } or {}.
function settled(q, v, tokens, text, file) {
  const i = indexOf(tokens, q.at);
  const starts = beginning(tokens, i) || (q.text ?? '');
  const dev = onlyInDevelopment(tokens, i);
  // A service that draws the code is sent the secret, and the ways to hand it one are many.
  if (schemeOf(starts) === 'otpauth') return { app: true, why: 'the address is for an authenticator app, and whether a service that draws its code is sent it too was not followed' };
  if (dev?.proof) return { safe: 'it runs in development alone', line: dev.line };
  if (dev) return { sign: 'a name in the condition around it says development, and where that name gets its value was not followed' };
  const web = v.name && v.plain ? webKey(tokens, i, v.name) : null;
  if (web) return { safe: 'it is the web key of a Firebase app, which is public', line: web };
  const open = v.name && v.plain ? inThePage(tokens, i, v.name) : null;
  if (open) return { why: `its variable ${open} has a prefix that builds it into the page, so every visitor can have it already, and what it opens was not seen` };
  if (MAPS.test(starts) && q.param === 'key') return { safe: "a map of Google's takes its key in the address, and in no other way", line: q.at.line };
  // username=a&password=b, with no address before it.
  if (/^[\w.-]+=/.test(starts) && !starts.includes('?')) {
    if (isPunct(tokens[i - 1], ':') && isName(tokens[i - 2], ['body', 'data']) && SENDS_BODY.test(givenTo(tokens, i - 2)?.name ?? '')) return { safe: 'it is written as a form and sent as the body of a request', line: q.at.line };
    return { why: 'it is written as a form, and whether that is sent as a body or joined to an address was not followed' };
  }
  const to = handedTo(tokens, i);
  const found = { to };
  if (v.once) return { sign: 'its name says that it is made to be used once, and whether it is used up was not seen' };
  if (v.name && v.plain && tokens.some((t, k) => isName(t, v.name) && seenFrom(tokens, k, i) && isPunct(tokens[k + 1], '=') && isName(tokens[k - 1], 'const') && tokens[k + 2]?.type === 'str' && saysFake(tokens[k + 2].value))) return { sign: MADE_UP };
  // `${APP_SCHEME}://...`: http would go by the name of a protocol.
  const scheme = /^\$\{\}:\/\//.test(starts) ? tokens[i].holes?.[0]?.findLast((t) => t.type === 'name')?.value : null;
  if (/scheme$/i.test(scheme ?? '') && !/http|url/i.test(scheme)) return { app: true, why: `the address begins with ${scheme}, by its name the scheme that opens the app on a device, and what else can open such an address was not seen` };
  if (q.reach === 'app' || schemeOf(starts)) return { app: true, why: 'where that address goes before the app opens it, and whether another app can take it, was not seen' };
  if (q.reach === 'unknown' && q.grant) return { why: 'it is a form that asks an OAuth server for a token, which is sent as a body, and where this one goes was not followed' };
  const read = v.name && v.plain ? fromAddress(tokens, i, v.name) : null;
  if (read) return { ...found, why: `line ${read} reads it from an address, so it was in one before, and how long it lasts and what it opens was not seen` };
  const picture = /^token$/i.test(q.param) ? ofPicture(tokens, i) : null;
  if (picture) return { ...found, why: `it is added to ${picture}, by its name the address of a picture, which a browser asks for with no header of the page's own, and whether the token opens more than pictures was not seen` };
  if (/(?:^|\/)(?:dev|dev-server|mock-server)\//.test(file)) return { why: 'the file is in a folder for development, and whether it is ever run on a server was not seen' };
  if (q.sent === false) return { why: notSeenSent(q.by) };
  if (/^token$/i.test(q.param)) {
    const inside = around(tokens, i).find((b) => b.fn)?.fn ?? '';
    if (LINK.test(q.text ?? '') || (tokens[i].holes ?? []).some((h) => h.some((t) => t.type === 'name' && LINK.test(t.value))) || LINK.test(inside) || LINK.test(madeFrom(tokens, i)) || v.plain && /invit/i.test(file.split('/').at(-1))) return { why: 'the link is one of a flow that sends a token to be used once, as by email, and whether this one is used up or runs out was not seen' };
    if (v.plain && SIGNS.test(inside) || ONE_FILE.test(q.text ?? '')) return { why: 'the link looks like one that is signed for a single file, where the token opens that file and nothing else, and how long it lasts was not seen' };
    const fresh = v.plain && madeFresh(tokens, i, v.name);
    if (fresh) return { why: `line ${fresh} makes the token anew each time, as is done for a link that is used once, and how long it lasts and whether it is used up was not followed` };
    if (v.plain && linkOfAny(tokens, i, v.name)) return { why: 'the function that makes the link is given both the path and the token, and which token that is was not followed' };
    if (q.reach === 'fragment') return { why: 'a fragment is not sent to any server, and whether the page takes it out of the address and what the token opens was not seen' };
  }
  if (SESSION.test(q.param) && SESSION.test((v.name ?? '')) && !fromSignIn(text, v.what.replace(/^the secret in /, ''))) return { why: MAY_BE_A_RECORD };
  // signInUrl() hands the token to whoever opens the link, and no service asked for it there.
  const entry = /^token$/i.test(q.param) && /sign_?in|log_?in|sso/i.test(around(tokens, i).find((b) => b.fn)?.fn ?? '');
  const named = !entry && (SERVICE_KEY.test(q.param) || /^token$/i.test(q.param) && OUTSIDE.test(starts));
  if (/^client_?secret$/i.test(q.param) && to?.to !== 'browser') return { ...found, oauth: true };
  if (to?.to !== 'browser' && q.reach !== 'unknown' && named && !starts.startsWith('/') && !alsoInHeader(tokens, v.name)) return { ...found, service: true, why: 'many services take a key in the address alone, and whether this one takes it another way cannot be read from the code' };
  return found;
}

export function run(root) {
  const resolve = resolver(root);
  const findings = [];
  const notes = [];
  const gaps = [];
  const sources = [];
  const tested = onlyTests(root);
  for (const file of walk(root, (n) => CODE.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)))) perFile(gaps, file, () => {
    if (TESTY.test(file)) return;
    const text = decode(readFileSync(join(root, file)));
    if (text.length > MAX) { notes.push(`${file}: over 1 MB, not read`); return; }
    let tokens;
    try { tokens = tokenize(text, { jsx: /\.[jt]sx$/.test(file) }); } catch (e) { notes.push(`${file}: not read as JavaScript (${e.message})`); return; }
    sources.push({ file, tokens });
    const counts = {};
    const report = (at, param, v, how, so, fragment = false, unsure = false) => {
      const { why = null, sign = null, to = null } = so;
      counts[param] = (counts[param] ?? 0) + 1;
      const locations = [{ file, line: at.line, column: at.column }];
      const spot = `${file}:${at.line}`;
      const loose = why || sign;
      const held = v.what.replace(/^the secret in /, 'the value of ');
      const message = so.service
        ? `${spot} puts ${v.what} into the URL of a request, as the ${param} parameter ${how}. Whoever runs the service it is sent to, and any proxy on the way, may write addresses to their logs, and the key with them. Where the service also takes the key in a header or in the body of a request, send it there.`
        : so.oauth && !fragment
        ? `${spot} puts ${v.what} into the URL of a request, as the ${param} parameter ${how}. The service it is sent to knows the secret already, but addresses are written to logs on the way out, by proxies and by tracing tools, and OAuth keeps a client's secret out of them (RFC 6749, 2.3.1). Send it in the body of the POST, or in the Authorization header as Basic.`
        : so.app && !fragment
        ? `${spot} puts ${held} into an address that opens an app, as the ${param} parameter ${how}. The app that the device opens it with gets the value.`
        : how === 'in an object called params'
        ? `${spot} puts ${held} in an object called params, as ${param}. An HTTP client that takes such an object writes it into the address, which servers and proxies write to their logs.`
        : loose && !unsure && !fragment
        ? `${spot} puts ${held} into a URL, as the ${param} parameter ${how}. Servers and proxies write addresses to their logs, and a browser keeps those it opens in its history, so whoever reads either has the value.`
        : unsure
        ? `${spot} puts ${v.what} in URLSearchParams, as the ${param} parameter, and the code here does not show where it goes. Sent as the body of a POST it stays out of URLs; joined to an address, it is written to server and proxy logs and browser history. Check where it goes, and keep the secret in a header or the request body.`
        : fragment
        ? `${spot} puts ${v.what} into a URL, as the ${param} parameter ${how}. A fragment is not sent to the server, but it stays in browser history and every script on the page can read it, so the secret leaks to any of them. Return it in the body of a POST, or set it as a cookie (HttpOnly, Secure, SameSite); for OAuth, use the authorization code flow with PKCE instead of a token in the fragment.`
        : to?.to === 'browser'
        ? `${spot} puts ${v.what} into a URL, as the ${param} parameter ${how}, and line ${to.line} sends the visitor's browser there. The browser keeps the address in its history, and servers and proxies write it to their logs, so whoever reads either has the secret. Where the page it goes to is yours to change, set a cookie (HttpOnly, Secure, SameSite), or send a code that works once and that the page exchanges for the token. Where it is not, let the token run out soon.`
        : to
        ? `${spot} puts ${v.what} into the URL of a request, as the ${param} parameter ${how}. The server that answers it, and any proxy on the way, may write addresses to their logs, and the secret with them. Send it in a header instead (Authorization, or the header the API documents, such as x-api-key), or in the request body.`
        : `${spot} puts ${v.what} into a URL, as the ${param} parameter ${how}. Servers and proxies write addresses to their logs, and a browser keeps those it opens in its history, so whoever reads either has the secret. Send it in a header instead (Authorization, or the header the API documents, such as x-api-key), or in the request body.`;
      const said = finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        ...(unsure || so.oauth ? { severity: 'warning' } : { severity: 'error' }),
        fingerprint: fingerprint(CHECK, file, param, String(counts[param])),
        message,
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
      }, { forbidden: hiding(v.value) });
      findings.push(sign || isAside(file) ? aside(said, sign || ASIDE) : why ? byHand(said, why) : said);
    };
    for (const q of paramsIn(tokens)) {
      if (!PARAM.test(q.param)) continue;
      if (q.type && proved({ check: CHECK, file, line: q.at.line }, IN_TYPE, { file, line: q.at.line })) continue;
      if (q.reach === 'body' && proved({ check: CHECK, file, line: q.at.line }, 'it is sent as the body of a request, and not in its address', { file, line: q.at.line })) continue;
      const v = secretValue(q.toks, resolve, { file, text });
      if (q.sent === false && ofMessage(tokens, indexOf(tokens, q.at)) && proved({ check: CHECK, file, line: q.at.line }, IN_MESSAGE, { file, line: q.at.line })) continue;
      const so = v && settled(q, v, tokens, text, file);
      if (!v || so.safe && proved({ check: CHECK, file, line: q.at.line }, so.safe, { file, line: so.line })) continue;
      const test = tested(file);
      report(q.at, q.param, v, q.how, test ? { ...so, sign: MAY_BE_TEST(test) } : so, q.fragment || q.reach === 'fragment', q.reach === 'unknown');
    }
  });
  const told = {};
  for (const k of keysInErrors(sources)) {
    told[k.file] = (told[k.file] ?? 0) + 1;
    const locations = [{ file: k.file, line: k.at.line, column: k.at.column }, ...(k.from.file === k.file && k.from.line === k.at.line ? [] : [{ file: k.from.file, line: k.from.line }])];
    const said = finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: 'error',
      fingerprint: fingerprint(CHECK, k.file, 'error-text', String(told[k.file])),
      message: `${k.file}:${k.at.line} answers with the text of an error that can hold ${k.of}. ${k.from.file}:${k.from.line} ${k.how}, so whoever calls this route when that happens is sent the key. Answer with words of your own, log the error with the address left out, and send the key in a header if the API takes one.`,
      floor: 'security',
      detection: ['static'],
      rules: ['SEC-07'],
      where: { locations },
      extension: checked({
        strength: 'MUST',
        cwe: ['CWE-209', 'CWE-598'],
        asvs: ['v5.0.0-14.2.1'],
        top10: ['A06:2025'],
        fix: { kind: 'guided', locations, note: "Answer with a message of your own and not the caught error's, and move the key out of the address into a header, where no error text repeats it. If the route was ever reached while the API was failing, make a new key." },
      }, k.file),
    });
    findings.push(k.sure ? said : byHand(said, 'the text is sent in one branch of the catch, and whether a failed request takes that branch was not followed'));
  }
  return { findings, run: { notes }, incomplete: gaps };
}
