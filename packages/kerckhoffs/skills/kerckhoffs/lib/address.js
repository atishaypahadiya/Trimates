// What becomes of an address that a secret is written into, and what the secret
// is there: read from tokens (lib/js.js), in the function that writes it.

import { isName, isPunct, closing, parts } from './js.js';
import { around } from './runs-when.js';

const CLIENT = /^(?:fetch|\$fetch|ofetch|axios|ky|got|request)$/i;
const VERB = /^(?:get|delete|head|options|post|put|patch|request|fetch)$/i;
const WRITES = /^(?:post|put|patch)$/i;
const GOES = /^(?:redirect|permanentRedirect|navigate|assign|replace|push|open)$/;
const MAKES = /random|uuid|nanoid/i;

const inner = (tokens, i) => around(tokens, i).find((b) => 'fn' in b);
const has = (toks, test, k0 = 0, k1 = toks.length - 1) => { for (let k = k0; k <= k1; k++) if (test(toks[k], k, toks) || toks[k]?.type === 'tpl' && toks[k].holes.some((h) => has(h, test))) return true; return false; };

// The end of the statement at k: its ;, or the last token of its line that leaves no bracket open.
function endOf(tokens, k) {
  for (let j = k, depth = 0; j < tokens.length; j++) {
    const t = tokens[j];
    if (t.type === 'punct' && t.value && '([{'.includes(t.value)) depth++;
    else if (t.type === 'punct' && t.value && ')]}'.includes(t.value) && --depth < 0) return j - 1;
    if (!depth && (isPunct(tokens[j + 1], ';') || tokens[j + 1]?.line > t.line && (tokens[j + 1].type === 'name' || isPunct(tokens[j + 1], '}')))) return j;
  }
  return tokens.length - 1;
}

// The end of the value at k. What follows one in braces or quotes may be the rest of a page's markup, which no ; ends.
function valueEnd(tokens, k) {
  if (isPunct(tokens[k], '{')) return closing(tokens, k);
  return tokens[k]?.type === 'str' && ['>', '/', '/>'].some((p) => isPunct(tokens[k + 1], p)) || tokens[k]?.type === 'str' && tokens[k + 1]?.type === 'name' ? k : endOf(tokens, k);
}

// Who is handed the address that token i is part of, as far as its own function
// shows: { to: 'call', line, writes } for an HTTP request, { to: 'browser', line }
// for a page that the visitor is sent to, or null.
export function handedTo(tokens, i) {
  const open = inner(tokens, i)?.open ?? -1;
  const end = open < 0 ? tokens.length - 1 : closing(tokens, open);
  const names = new Set();
  if (isName(tokens[i], 'searchParams') && tokens[i - 2]?.type === 'name') names.add(tokens[i - 2].value);
  const named = (t, k, all) => t?.type === 'name' && names.has(t.value) && !isPunct(all[k - 1], '.');
  for (let k = open + 1; k <= end; k++) {
    if (!isPunct(tokens[k], '=') || tokens[k - 1]?.type !== 'name') continue;
    const stop = Math.min(valueEnd(tokens, k + 1), end);
    if (!(k < i && i <= stop) && !has(tokens, named, k + 1, stop)) continue;
    if (isName(tokens[k - 1], ['href', 'location'])) return { to: 'browser', line: tokens[k].line };
    if (!isName(tokens[k + 1], 'await')) names.add(tokens[k - 1].value);
  }
  for (let k = open + 1; k <= end; k++) {
    const t = tokens[k];
    if (t.type !== 'name') continue;
    let p = k + 1;
    if (isPunct(tokens[p], '<')) for (let n = 0; n < 40 && !isPunct(tokens[p], '('); n++) p++;
    if (!isPunct(tokens[p], '(')) continue;
    const sends = CLIENT.test(t.value) || VERB.test(t.value) && isPunct(tokens[k - 1], '.');
    if (!sends && !GOES.test(t.value)) continue;
    const args = parts(tokens, p, closing(tokens, p));
    const mine = ([a, b]) => a <= i && i <= b || has(tokens, named, a, b);
    if (!sends) { if (args.some(mine)) return { to: 'browser', line: t.line }; continue; }
    const at = args.findIndex(mine);
    if (at < 0 || at > 0 && !(args[at][0] <= i && i <= args[at][1])) continue;
    const method = has(tokens, (x, n, all) => isName(x, 'method') && isPunct(all[n + 1], ':') && /^(?:post|put|patch)$/i.test(all[n + 2]?.value ?? ''), p, closing(tokens, p));
    return { to: 'call', line: t.line, writes: WRITES.test(t.value) || method };
  }
  return null;
}

// The text that the address at token i begins with, over the + that join it.
export function beginning(tokens, i) {
  let head = tokens[i];
  for (let j = i - 1, depth = 0; j >= 0; j--) {
    const t = tokens[j];
    if (t.type === 'punct' && t.value && ')]}'.includes(t.value)) depth++;
    else if (t.type === 'punct' && t.value && '([{'.includes(t.value)) { if (--depth < 0) break; } else if (!depth && t.type === 'punct' && t.value !== '+' && t.value !== '.') break;
    else if (!depth && (t.type === 'str' || t.type === 'tpl')) head = t;
    else if (!depth && t.type === 'name' && !['+', '.', '('].includes(tokens[j + 1]?.value)) break;
  }
  return head?.type === 'str' || head?.type === 'tpl' ? head.value : '';
}

// The line that makes a token of its own, as for one use: const token = randomBytes(24).
export function madeFresh(tokens, i, name) {
  const open = inner(tokens, i)?.open ?? -1;
  for (let k = open + 1; k < i; k++) {
    if (!isName(tokens[k], name) || !isPunct(tokens[k + 1], '=') || !isName(tokens[k - 1], ['const', 'let'])) continue;
    const from = isName(tokens[k + 2], 'await') ? k + 3 : k + 2;
    for (let j = from; j < from + 6 && !isPunct(tokens[j], ';') && !isPunct(tokens[j], '('); j++) if (tokens[j].type === 'name' && MAKES.test(tokens[j].value)) return tokens[k].line;
  }
  return null;
}

// Whether the function around token i is told both the path and the token: what it makes is another's link.
export function linkOfAny(tokens, i, name) {
  const b = inner(tokens, i);
  if (!b) return false;
  let close = b.open - 1;
  while (close > 0 && !isPunct(tokens[close], ')')) { if (isPunct(tokens[close], ';') || isPunct(tokens[close], '}')) return false; close--; }
  let open = close;
  for (let depth = 0; open >= 0; open--) { if (isPunct(tokens[open], ')')) depth++; else if (isPunct(tokens[open], '(') && !--depth) break; }
  const told = open < 0 ? [] : parts(tokens, open, close).map(([a]) => tokens[a]?.value);
  return told.includes(name) && told.some((n) => /^(?:path|pathname|route)$/i.test(n));
}

// { jsonrpc: '2.0', method: 'x', params: { ... } }: params of a message, and no part of an address.
export function ofMessage(tokens, i) {
  let open = i - 1;
  for (let depth = 0; open >= 0; open--) {
    const t = tokens[open];
    if (t.type !== 'punct' || !t.value) continue;
    if (')]}'.includes(t.value)) depth++;
    else if ('([{'.includes(t.value) && !depth--) break;
  }
  if (!isPunct(tokens[open], '{')) return false;
  const keys = parts(tokens, open, closing(tokens, open)).map(([a]) => a);
  return keys.some((a) => tokens[a]?.value === 'jsonrpc');
}

// Whether the same variable is sent in a header elsewhere in the file: the service takes it that way.
export function alsoInHeader(tokens, name) {
  return tokens.some((t, k) => isName(t, 'headers') && isPunct(tokens[k + 1], ':') && isPunct(tokens[k + 2], '{') && has(tokens, (x) => x?.type === 'name' && x.value === name, k + 3, closing(tokens, k + 2)));
}

// The line where a name is read from the query of the page's or the request's
// own address, as const token = useSearchParams().get('token'), or null.
export function fromAddress(tokens, i, name) {
  const madeBy = (n, k0) => { const d = tokens.findLastIndex((t, k) => k < k0 && isName(t, n) && (isPunct(tokens[k + 1], '=') || isPunct(tokens[k - 1], '[') && isPunct(tokens[k + 1], ']') && isPunct(tokens[k + 2], '=') || isPunct(tokens[k - 1], '[') && isPunct(tokens[k + 1], ','))); return d < 0 ? null : tokens.slice(d + 1, endOf(tokens, d + 3) + 1); };
  const d = tokens.findLastIndex((t, k) => k < i && isName(t, name) && isPunct(tokens[k + 1], '=') && isName(tokens[k - 1], ['const', 'let']));
  if (d < 0) return null;
  const end = endOf(tokens, d + 2);
  const g = tokens.findIndex((t, k) => k > d && k <= end && isName(t, 'get') && isPunct(tokens[k - 1], '.') && isPunct(tokens[k + 1], '('));
  // Nothing else may stand in its place: token = params.get('token') and no more.
  if (g < 0 || closing(tokens, g + 1) !== end) return null;
  const isQuery = (toks) => toks?.some((t) => isName(t, ['searchParams', 'useSearchParams', 'URLSearchParams']));
  const from = tokens.slice(d + 2, g - 1);
  return isQuery(from) || from.length === 1 && from[0].type === 'name' && isQuery(madeBy(from[0].value, d)) ? tokens[d].line : null;
}

// The name of a picture's address that token i sets a parameter of, or null.
// A browser asks for a picture with no header of the page's own.
const PICTURE = /^(?:img|image|thumb|thumbnail|avatar|poster|icon|cover)(?:_?(?:url|uri|src|link))$/i;
export function ofPicture(tokens, i) {
  const name = isName(tokens[i], 'searchParams') ? tokens[i - 2] : isPunct(tokens[i - 1], '=') || isPunct(tokens[i - 1], ':') ? tokens[i - 2] : null;
  return name?.type === 'name' && PICTURE.test(name.value) ? name.value : null;
}
