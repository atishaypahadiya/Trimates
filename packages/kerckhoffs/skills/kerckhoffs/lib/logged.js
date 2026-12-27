// What a name in a file holds, for a line that writes it to a log: a
// password or token by the name it has, an address with one in it, or an
// object, a body or the whole environment that carries one.

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { decode } from './isolate.js';
import { walk } from './env.js';
import { OUTPUT_DIRS } from './refs.js';
import { isName, isPunct, closing, flat, parts } from './js.js';
import { around } from './runs-when.js';

const wordsOf = (name) => name.replace(/([a-z\d])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase().split(/[^a-z\d]+/).filter(Boolean);
// token alone is a word of a parser, a page of results or a coin as often as a sign-in, so what stands before it decides.
const TOKENS = /^(?:access|refresh|id|auth|reset|verification|verify|session|jwt|bearer|bot|login|confirmation|invite|invitation|magic|signup|oauth|personal|admin|setup|api|unsubscribe|user)$/;
const ABOUT = /^(?:is|has|no|not|max|min|num|count|total|hash|hashed|encrypted|masked|redacted|missing|invalid|valid|old|public|publishable|anon|check|show|use|require|requires|requested|with|without|need|needs|should|can|length|forgot|change|update|wrong)$/;
// Whether a name says its value is a password, a secret or a token somebody can use.
export function saysCredential(name) {
  const w = wordsOf(name);
  if (w.length < 2 || w.some((x) => ABOUT.test(x))) return false;
  const [before, last] = w.slice(-2);
  if (/^(?:password|passwd|passphrase|pwd|secret|jwt|otp)$/.test(last)) return true;
  if (last === 'token') return TOKENS.test(before);
  // The address of a database has its password in it.
  if (/^(?:url|uri)$/.test(last)) return w.length === 2 && /^(?:database|db|postgres|postgresql|mongo|mongodb|mysql)$/.test(before);
  if (last === 'key') return /^(?:api|private|secret|signing|encryption)$/.test(before);
  return last === 'code' && /^(?:otp|verification|reset)$/.test(before);
}
const PLAIN = /^(?:password|passwd|pwd|token|access_?token|refresh_?token|id_?token|secret|client_?secret|api_?key|jwt|otp|private_?key)$/i;
export const isCredential = (name) => PLAIN.test(name) || saysCredential(name);
const HEADER = /^(?:authorization|cookie|x-api-key|proxy-authorization)$/i;

const SIGN_IN = /(?:log|sign)[-_]?(?:in|up)|regist(?:er|ration)|password|credential/i;
const LINKS = /reset|verif|magic|invit|confirm|activat/i;

// The end of the value that starts at i: the ; , or bracket that ends it, or a line that cannot go on.
function valueEnd(tokens, i) {
  let depth = 0;
  for (let k = i; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.type === 'punct' && ['(', '[', '{'].includes(t.value)) depth++;
    else if (t.type === 'punct' && [')', ']', '}'].includes(t.value)) { if (!depth) return k - 1; depth--; } else if (!depth && (isPunct(t, ';') || isPunct(t, ','))) return k - 1;
    if (!depth && tokens[k + 1] && tokens[k + 1].line > t.line && t.type !== 'punct' && (tokens[k + 1].type !== 'punct' || tokens[k + 1].value === '}')) return k;
    if (!depth && tokens[k + 1] && tokens[k + 1].line > t.line && [')', ']', '}'].includes(t.value) && tokens[k + 1].type !== 'punct') return k;
  }
  return tokens.length - 1;
}

// Process.env.NAME alone, or with a default behind it. An object or a call that is only given one is not one.
const secretEnv = (toks) => !toks.some((t, k) => isPunct(t, '{') || (isPunct(t, '(') && k > 0 && !isName(toks[k - 1], ['trim', 'String', 'required', 'requireEnv']))) && toks.some((t, k) => isName(t, 'env') && isPunct(toks[k + 1], '.') && toks[k + 2]?.type === 'name' && isCredential(toks[k + 2].value) && !/^(?:VITE|NEXT_PUBLIC|REACT_APP|EXPO_PUBLIC|PUBLIC)_/.test(toks[k + 2].value));

// Whether a value is a credential as it stands: a name that says so, or an environment variable's.
function given(toks) {
  if (secretEnv(toks)) return true;
  const names = flat(toks).filter((t) => t.type === 'name');
  if (!names.length || toks.some((t) => t.type === 'punct' && ['?', '===', '!==', '==', '!='].includes(t.value)) || isPunct(toks[0], '!')) return false;
  if (names.some((t) => /mask|redact|hash|Boolean|encrypt|bcrypt|digest|length/i.test(t.value))) return false;
  return isCredential(names.at(-1).value);
}

// The credential in an address a template, a text joined with + or new URL makes: { of } or null.
function inAddress(toks, credential) {
  const all = flat(toks);
  for (const t of all) {
    if (t.type !== 'tpl') continue;
    const pieces = t.value.split('${}');
    const link = LINKS.test(t.value);
    for (let h = 0; h < t.holes.length; h++) {
      if (!t.holes[h].length || !(given(t.holes[h]) || t.holes[h].some((x) => x.type === 'name' && credential(x)))) continue;
      const to = pieces[h];
      if (/[?&#][\w-]+=$/.test(to) && (/[/?]/.test(pieces.slice(0, h + 1).join('x'))) || (link && /\/$/.test(to))) return { of: flat(t.holes[h]).filter((x) => x.type === 'name').at(-1).value, link };
    }
  }
  return null;
}

// The same for a value that is given to a call, env being the names bound to a secret variable.
export const addressWithKey = (toks, env) => { const a = inAddress(toks, (t) => env.has(t.value)); return a && !a.link ? a : null; };

// Every name of a file bound to something that carries a credential:
// [{ name, at, what, body }], at being where. credential(token) says whether
// a name was itself bound to a secret environment variable.
export function carryNames(tokens) {
  const out = [];
  const env = new Map();
  for (let i = 1; i < tokens.length - 1; i++) {
    if (isName(tokens[i - 1], ['const', 'let', 'var']) && tokens[i].type === 'name' && isPunct(tokens[i + 1], '=') && secretEnv(tokens.slice(i + 2, valueEnd(tokens, i + 2) + 1))) env.set(tokens[i].value, tokens.slice(i + 2, valueEnd(tokens, i + 2) + 1));
  }
  const credential = (t) => env.has(t.value);
  for (let i = 1; i < tokens.length - 2; i++) {
    const t = tokens[i];
    // const url = ..., with a type between them, or url = ...
    if (t.type !== 'name' || isPunct(tokens[i - 1], '.')) continue;
    let eq = i + 1;
    if (isPunct(tokens[eq], ':') && isName(tokens[i - 1], ['const', 'let', 'var'])) while (eq < i + 12 && tokens[eq] && !isPunct(tokens[eq], '=')) eq++;
    if (!isPunct(tokens[eq], '=')) continue;
    const from = eq + 1;
    const end = valueEnd(tokens, from);
    const value = tokens.slice(from, end + 1);
    if (!value.length || value.some((x) => isPunct(x, '=>'))) continue;
    const add = (what, more = {}) => out.push({ name: t.value, at: i, what, ...more });
    const start = isName(value[0], 'await') ? 1 : 0;
    const chain = value.slice(start).filter((x) => !isPunct(x, '.') && !isPunct(x, '?.'));
    if (isPunct(value[0], '{') && closing(tokens, from) === end) {
      // Firebase's web config is public by design, its apiKey too.
      if (value.some((x) => isName(x, ['authDomain', 'messagingSenderId', 'storageBucket']))) continue;
      const key = parts(tokens, from, end).map(([a, b]) => ({ k: tokens[a], v: isPunct(tokens[a + 1], ':') ? tokens.slice(a + 2, b + 1) : a === b ? [tokens[a]] : [] })).find(({ k, v }) => v.length && (k.type === 'name' || k.type === 'str') && ((isCredential(k.value) && (given(v) || v.some(credential) || (v.length === 1 && v[0].type === 'name'))) || (HEADER.test(k.value) && v.some((x) => x.type === 'tpl' || x.type === 'name'))));
      if (key) add(`${t.value}, which holds ${key.k.value}`);
      continue;
    }
    if (chain.length === 2 && isName(chain[0], 'process') && isName(chain[1], 'env')) { add('every environment variable'); continue; }
    if (chain.length === 2 && isName(chain[0], ['req', 'request']) && isName(chain[1], 'headers')) { add("the request's headers"); continue; }
    if ((chain.length === 2 && isName(chain[0], ['req', 'request', 'ctx']) && isName(chain[1], 'body')) || (start && isName(chain.at(-3), ['json', 'parseBody']) && value.some((x) => isName(x, ['req', 'request'])))) { add(null, { body: true }); continue; }
    const url = inAddress(value, credential);
    if (url && value.every((x) => x.type !== 'name' || isName(x, ['new', 'URL', 'String', 'toString']) || value.length < 4)) add(`the ${url.link ? 'link' : 'address'} in ${t.value}, which holds ${url.of}`, { address: !url.link, of: url.of });
  }
  return { bound: out, env };
}

// Whether a database's address is the path of a file, as SQLite's is: by what stands in for it, or by what the project depends on.
export function databaseIsAFile(root, value, memo) {
  const other = value?.find((t) => t.type === 'str' && t.value !== '');
  if (other) return !/:\/\//.test(other.value);
  if (memo.file === undefined) {
    const all = walk(root, (n) => n === 'package.json' || n === 'schema.prisma').filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p))).map((f) => { try { return readFileSync(join(root, f), 'utf8'); } catch { return ''; } }).join('\n');
    memo.file = /"(?:better-sqlite3|sqlite3|@libsql\/client)"|provider\s*=\s*"sqlite"/.test(all) && !/"(?:pg|postgres|mysql2?|mongodb|mongoose|@neondatabase\/serverless)"|provider\s*=\s*"(?:postgresql|mysql|mongodb)"/.test(all);
  }
  return memo.file;
}

// Names taken out of a request: const { body, headers } = request.
export function takenOut(tokens, name, i) {
  for (let k = i; k > 0; k--) {
    if (!isPunct(tokens[k], '}') || !isPunct(tokens[k + 1], '=') || !isName(tokens[k + 2], ['req', 'request']) || isPunct(tokens[k + 3], '.')) continue;
    for (let j = k - 1; j > 0 && !isPunct(tokens[j], '{'); j--) if (isName(tokens[j], name) && !isPunct(tokens[j + 1], ':')) return true;
  }
  return false;
}

// Whether token i stands in a hook that runs for every request: app.use(...), addHook(...), an error handler.
export const inHook = (tokens, i) => around(tokens, i).some((b) => isPunct(tokens[b.open], '(') && isPunct(tokens[b.open - 2], '.') && (isName(tokens[b.open - 1], ['addHook', 'setErrorHandler', 'onError']) || (isName(tokens[b.open - 1], 'use') && tokens[b.open + 1]?.type !== 'str')));

const TAKES = /\bbody\b[^;\n]{0,120}\bpassword\b|\{[^{}]{0,200}\bpassword\b[^{}]{0,200}\}\s*=\s*(?:await\s+)?(?:req|request|c)\b|\bpassword\s*:\s*(?:z|t|Type|Joi|yup|v)\s*\.|\bpassword['"]?\s*:\s*\{\s*type\s*:/i;
// A file that takes a password out of a request, or has a schema for one, or null. memo keeps it for the scan.
export function takesPassword(root, memo) {
  if (memo.takes === undefined) {
    memo.takes = walk(root, (n) => /\.[cm]?[jt]s$/.test(n)).find((f) => {
      if (f.split('/').some((p) => OUTPUT_DIRS.has(p)) || /(?:^|\/)(?:[\w-]*tests?|__tests__|e2e|examples?)\/|\.(?:test|spec|d)\./.test(f)) return false;
      try { return statSync(join(root, f)).size < 1 << 20 && TAKES.test(decode(readFileSync(join(root, f)))); } catch { return false; }
    }) ?? null;
  }
  return memo.takes;
}

// What a name holds where token i stands: the nearest binding before it whose block is still open there.
export function heldAt(tokens, bound, name, i) {
  const open = around(tokens, i).map((b) => b.open);
  const near = bound.filter((b) => b.name === name && b.at < i).findLast((b) => { const o = around(tokens, b.at)[0]?.open; return o === undefined || open.includes(o); });
  if (!near) return null;
  // A name bound again in between, or a parameter of the same name, is another one.
  for (let k = near.at + 1; k < i; k++) if (isName(tokens[k], name) && isPunct(tokens[k + 1], '=') && !isPunct(tokens[k - 1], '.') && !bound.some((b) => b.at === k)) return null;
  return near;
}

// Whether the request's body where token i stands is one with a password in it: the handler takes one out, or its route or name is a sign-in's.
export function bodyOfSignIn(tokens, i, name) {
  const fns = around(tokens, i).filter((b) => b.fn !== undefined);
  const outer = fns.at(-1);
  if (!outer) return null;
  const inner = fns[0];
  const end = closing(tokens, inner.open);
  for (let k = inner.open; k < end; k++) {
    const secret = (t) => t?.type === 'name' && /password|passwd|otp$/i.test(t.value) && isCredential(t.value);
    if (isPunct(tokens[k], '.') && secret(tokens[k + 1]) && (isName(tokens[k - 1], 'body') || isName(tokens[k - 1], name))) return tokens[k + 1].value;
    if (isPunct(tokens[k], '{') && isName(tokens[k - 1], ['const', 'let', 'var'])) {
      const c = closing(tokens, k);
      const from = tokens.slice(c + 1, c + 9);
      const upto = from.findIndex((t) => isPunct(t, ';'));
      const value = upto < 0 ? from : from.slice(0, upto);
      if (isPunct(tokens[c + 1], '=') && value.some((t) => isName(t, 'body') || isName(t, name))) { const p = tokens.slice(k, c).find(secret); if (p) return p.value; }
    }
  }
  return SIGN_IN.test(inner.fn) && !/forgot|reset/i.test(inner.fn) ? `what ${inner.fn} is sent` : null;
}

// The callback of a sign-in library that is handed a link to email, as in sendResetPassword: async ({ user, url }) => ...
export function linkHanded(tokens, i, name) {
  if (name !== 'url' && name !== 'link') return false;
  for (const b of around(tokens, i)) {
    if (!isPunct(tokens[b.open], '{') || !isPunct(tokens[b.open - 1], '=>')) continue;
    for (let k = b.open - 2; k > b.open - 60 && k > 0; k--) if (tokens[k].type === 'name' && /^send(?:Reset|Verif|Magic|Invit|Change|Delete)/.test(tokens[k].value)) return tokens.slice(k, b.open).some((t) => isName(t, name));
  }
  return false;
}
