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
// An Origin echoed to anyone with no credentials gives no more than '*' does,
// '*' with credentials: true is a pair browsers refuse, and where the caller is
// told by its Authorization header alone another site has nothing to send:
// each is to be checked by hand.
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
import { isAside } from '../lib/aside.js';
import { whole } from '../lib/app/origin.js';
import { projectOf } from '../lib/refs.js';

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

// How a cors origin option admits origins: 'any', 'loose', 'null', or null when exact.
function originOption(tokens, a, b) {
  const v = tokens[a];
  if (a === b && isName(v, 'true')) return { how: 'any', why: 'origin: true reflects every origin' };
  if (a === b && v.type === 'str' && v.value === '*') return { how: 'star', why: "origin: '*'" };
  if (a === b && v.type === 'str' && v.value === 'null') return { how: 'null', why: "origin: 'null' admits sandboxed frames and local files" };
  if (a === b && v.type === 'regex') {
    const body = v.value.replace(/^\/|\/[a-z]*$/g, '');
    if (!body.startsWith('^') || !body.endsWith('$')) return { how: 'loose', why: `the pattern ${v.value} is not anchored at both ends, so any origin containing it matches` };
    return null;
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
  if (!isFn) return null;
  let suffix = null;
  for (let k = 0; k < range.length; k++) {
    const t = range[k];
    if (t.type === 'name' && LOOSE.has(t.value) && isDot(range[k - 1]) && isPunct(range[k + 1], '(') && ofOrigin(range, chainStart(range, k - 1, 0), k - 2, known)) {
      const arg = range[k + 2];
      if (t.value === 'endsWith' && arg?.type === 'str' && arg.value.startsWith('.')) continue;
      if (wholeHost(range, k)) continue;
      // origin.endsWith(suffix): whether it starts at a dot is a setting's to say.
      if (t.value === 'endsWith' && arg?.type === 'name') { suffix = arg.value; continue; }
      return { how: 'loose', why: `the origin is tested with ${t.value}, so a look-alike such as https://evil-${arg?.type === 'str' ? arg.value.replace(/^https?:\/\//, '') : 'yoursite'} or one with your name in its path passes` };
    }
  }
  if (suffix) return { how: 'loose', why: `the origin is tested with endsWith(${suffix})`, doubt: `what ${suffix} holds was not seen: with no dot in front it lets a look-alike pass` };
  // cb(null, true) or cb(null, origin) with no test before it.
  const tests = range.some((t, k) => (t.type === 'name' && ['includes', 'has', 'test'].includes(t.value) && isDot(range[k - 1])) || (t.type === 'punct' && ['===', '!=='].includes(t.value)));
  const answersAll = range.some((t, k) => t.type === 'name' && isPunct(range[k + 1], '(') && isName(range[k + 2], 'null') && isPunct(range[k + 3], ',') && (isName(range[k + 4], 'true') || (param && isName(range[k + 4], param))) && isPunct(range[k + 5], ')'));
  if (answersAll && !tests) return { how: 'any', why: 'the origin function admits every origin' };
  return null;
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

// How a..b tests the Origin: exact where all of it is compared, loose (the
// token) where a look-alike passes, unread where a part of it is compared.
function testsOf(tokens, a, b, known) {
  const out = { exact: false, loose: null, unread: false };
  for (let k = a; k <= b; k++) {
    const t = tokens[k];
    if (t.type === 'punct' && ['===', '!=='].includes(t.value)) {
      const left = known.get(tokens[k - 1]?.type === 'name' && !isDot(tokens[k - 2]) && !isName(tokens[k - 2], 'typeof') ? tokens[k - 1].value : '') ?? null;
      const right = known.get(tokens[k + 1]?.type === 'name' && !isDot(tokens[k + 2]) && !isPunct(tokens[k + 2], '(') && !isPunct(tokens[k + 2], '[') ? tokens[k + 1].value : '') ?? null;
      const other = left ? tokens[k + 1] : right ? tokens[k - 1] : null;
      if (!other || left && right) continue;
      if (other.type === 'str' && other.value && other.value !== 'null') { if ((left ?? right) === 'direct') out.exact = true; else out.unread = true; }
      else if (other.type === 'name' && !isName(other, ['undefined', 'null', 'true', 'false'])) out.unread = true;
      continue;
    }
    // A pattern written where it is used: /^https:\/\/app\.example$/.test(origin).
    if (t.type === 'regex' && isDot(tokens[k + 1]) && isName(tokens[k + 2], ['test', 'exec']) && isPunct(tokens[k + 3], '(')) {
      const kind = ofOrigin(tokens, k + 4, closing(tokens, k + 3) - 1, known);
      if (!kind) continue;
      if (!whole(t.value.replace(/^\/|\/[a-z]*$/g, ''))) out.loose ??= tokens[k + 2]; else if (kind === 'direct') out.exact = true; else out.unread = true;
      continue;
    }
    if (t.type !== 'name' || !isDot(tokens[k - 1]) || !isPunct(tokens[k + 1], '(')) continue;
    const from = LOOSE.has(t.value) || t.value === 'has' || t.value === 'test' ? ofOrigin(tokens, chainStart(tokens, k - 1, a), k - 2, known) : null;
    if (from && LOOSE.has(t.value)) { if (from === 'direct' && wholeHost(tokens, k)) out.exact = true; else out.loose ??= t; continue; }
    if (!from && ['has', 'includes', 'indexOf', 'test', 'some', 'find', 'every'].includes(t.value)) {
      const close = closing(tokens, k + 1);
      const args = close > 0 ? parts(tokens, k + 1, close) : [];
      const kind = args.length === 1 ? ofOrigin(tokens, ...args[0], known) : null;
      if (kind === 'direct' && ['has', 'includes'].includes(t.value)) out.exact = true;
      else if (kind || tokens.slice(k + 2, close).some((x) => x.type === 'name' && known.has(x.value))) out.unread = true;
    }
  }
  return out;
}

// if (origin && !allowed(origin)) return: a function of the file's own that is
// asked about the Origin in a condition, and whether it compares it whole.
function guardOf(tokens, from, to, known) {
  for (let i = from; i <= to; i++) {
    if (tokens[i].type !== 'name' || !isPunct(tokens[i + 1], '(') || isDot(tokens[i - 1]) || isName(tokens[i], ['if', 'while', 'switch', 'String', 'URL', 'Boolean', 'Headers', 'Response'])) continue;
    const close = closing(tokens, i + 1);
    const args = close > 0 ? parts(tokens, i + 1, close) : [];
    const kind = args.length === 1 ? ofOrigin(tokens, ...args[0], known) : null;
    if (!kind) continue;
    let open = i;
    for (let d = 0; open > from; open--) { if (isPunct(tokens[open], ')')) d++; else if (isPunct(tokens[open], '(') && open !== i + 1 && d-- === 0) break; }
    const tested = isPunct(tokens[open], '(') && isName(tokens[open - 1], 'if') || isPunct(tokens[close + 1], '?');
    if (!tested) continue;
    const name = tokens[i].value;
    const at = tokens.findIndex((t, k) => t.type === 'name' && t.value === name && (isName(tokens[k - 1], 'function') || isName(tokens[k - 1], 'const') && isPunct(tokens[k + 1], '=')));
    if (at < 0) return { name, exact: false };
    let a = at + 1;
    while (a < tokens.length && !isPunct(tokens[a], '(') && !isPunct(tokens[a + 1], '=>')) a++;
    const lone = !isPunct(tokens[a], '(');
    const p = tokens[lone ? a : a + 1];
    let b = lone ? a + 1 : closing(tokens, a);
    if (p?.type !== 'name' || b < 0) return { name, exact: false };
    while (b < tokens.length && !isPunct(tokens[b], '{') && !isPunct(tokens[b], '=>')) b++;
    if (isPunct(tokens[b], '=>') && isPunct(tokens[b + 1], '{')) b++;
    const end = isPunct(tokens[b], '{') ? closing(tokens, b) : endOf(tokens, b + 1, tokens.length - 1);
    if (end < 0) return { name, exact: false };
    const body = flat(tokens, b, end);
    const said = testsOf(body, 0, body.length - 1, learnNames(body, 0, body.length - 1, new Map([[p.value, kind]])));
    // return true with no return false: what is asked before it decides nothing.
    const all = body.some((t, k) => isName(t, 'return') && isName(body[k + 1], 'true')) && !body.some((t, k) => isName(t, 'return') && !isName(body[k + 1], 'true'));
    return { name, exact: said.exact && !said.loose && !all, loose: !!said.loose };
  }
  return null;
}

const SIGNS_IN = /cookie|session/i;
const KEEPS = /cookie|session|passport|next-auth|better-auth|^@auth\/|^@clerk\/|^@supabase\/ssr$|lucia|csurf|csrf|keycloak/i;
const holds = (tokens, re) => flat(tokens).some((t) => ['name', 'str', 'tpl', 'regex'].includes(t.type) && re.test(t.value));
// Whether callers are told by their Authorization header alone: this file reads
// it, and nothing in the project keeps or reads a cookie.
function byToken(root, file, tokens) {
  if (!tokens.some((t, i) => isName(t, 'authorization') && isDot(tokens[i - 1]) || t.type === 'str' && /^authorization$/i.test(t.value) && (isPunct(tokens[i - 1], '(') || isPunct(tokens[i - 1], '[')))) return false;
  if (holds(tokens, SIGNS_IN)) return false;
  const project = projectOf(root, file);
  try {
    const pkg = JSON.parse(decode(readFileSync(join(root, project ?? '.', 'package.json'))));
    if (Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((d) => KEEPS.test(d))) return false;
  } catch (e) { if (e.code !== 'ENOENT') return false; }
  return jsFiles(root).filter((f) => f !== file && !isAside(f) && projectOf(root, f) === project).every((f) => {
    try { if (!/cookie/i.test(decode(readFileSync(join(root, f))))) return true; const read = readJs(root, f, []); return !!read && !holds(read.tokens, /cookie/i); } catch { return false; }
  });
}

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
    findings.push(doubt ? byHand(f, doubt) : f);
  };
  const FIX = "Allow an exact list of origins: cors({ origin: ['https://app.example'], credentials: true }), or compare the request's Origin with a Set of full origins and set Access-Control-Allow-Origin only on a match, with Vary: Origin. Never echo the Origin unchecked, never allow 'null', never match by prefix, suffix or substring.";
  for (const file of jsFiles(root).filter((f) => !isAside(f))) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { tokens } = read;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      // cors({ ... })
      if (isName(t, 'cors') && isPunct(tokens[i + 1], '(') && !isPunct(tokens[i - 1], '.')) {
        const close = closing(tokens, i + 1);
        const obj = close > 0 ? parts(tokens, i + 1, close).find(([a]) => isPunct(tokens[a], '{')) : null;
        if (!obj) continue;
        const opts = parts(tokens, obj[0], closing(tokens, obj[0]));
        const credentials = opts.some(([a]) => isName(tokens[a], 'credentials') && isPunct(tokens[a + 1], ':') && !isName(tokens[a + 2], 'false'));
        const o = opts.find(([a]) => isName(tokens[a], 'origin') && isPunct(tokens[a + 1], ':'));
        if (!o) continue;
        const how = originOption(tokens, o[0] + 2, o[1]);
        if (!how || (how.how === 'star' && !credentials)) continue;
        const rules = credentials || how.how === 'star' ? ['HDR-08', 'HDR-09'] : ['HDR-08'];
        push(file, { line: tokens[o[0]].line, column: tokens[o[0]].column }, rules,
          how.how === 'star'
            ? `${file}:${tokens[o[0]].line}: cors() is given origin '*' with credentials: true. Browsers refuse that pair, so the usual next step is to reflect the Origin instead, which lets any site read signed-in users' responses. Name the origins that may call this API.`
            : `${file}:${tokens[o[0]].line}: cors() admits more than a fixed list of origins: ${how.why}.${credentials ? ' With credentials: true, any site a signed-in user visits can call this API with their cookies and read the answers: their data, and any token in them.' : ' Any site can read these responses from a visitor\'s browser.'} Allow an exact list of origins instead.`, FIX, how.how === 'star' ? 'browsers refuse that pair, so no signed-in answer is read by another site while it stands' : how.doubt ?? null);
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
      const known = learnNames(block, 0, block.length - 1, new Map());
      const guard = guardOf(tokens, from, to, known);
      const said = testsOf(block, 0, block.length - 1, known);
      const exact = guard?.exact || said.exact;
      const { loose } = said;
      const vary = block.some((x, k) => ['str', 'name'].includes(x.type) && x.value.toLowerCase() === 'vary' && block.slice(k + 1, k + 4).some((y) => y.type === 'str' && /\borigin\b/i.test(y.value)));
      if (exact && !loose && !guard?.loose && vary) continue;
      const rules = credentials ? ['HDR-08', 'HDR-09'] : ['HDR-08'];
      const why = !exact || loose || guard?.loose ? (loose ? `matched with ${loose.value}, so a look-alike origin passes` : guard?.loose ? `tested only by ${guard.name}(), which lets a look-alike origin pass` : 'echoed with no check against a list') : 'checked, but sent without Vary: Origin, so a cache can serve one origin\'s answer to another';
      const echoed = !exact && !loose && !guard?.loose;
      const doubt = !echoed ? null
        : guard ? `${guard.name}() is given the Origin first, and what it lets through was not read`
          : said.unread ? 'a part of the Origin, or a name that was not followed, is compared first, and what that lets through was not read'
          : !credentials ? 'with no Access-Control-Allow-Credentials it gives another site no more than * would, and whether these answers are public was not seen'
            : byToken(root, file, tokens) ? 'this file knows its callers by the Authorization header and nothing in the project reads a cookie, and another site has no such header to send for a visitor' : null;
      push(file, { line: t.line, column: t.column }, exact && !loose && !guard?.loose ? ['HDR-08'] : rules,
        `${file}:${t.line} sets Access-Control-Allow-Origin from the request's Origin header, ${why}.${credentials && (!exact || loose || guard?.loose) ? ' With Access-Control-Allow-Credentials: true, any site a signed-in user visits can call this API with their cookies and read the answers.' : ''} Compare the Origin with an exact list of full origins, set the header only on a match, and send Vary: Origin.`, FIX, doubt);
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
