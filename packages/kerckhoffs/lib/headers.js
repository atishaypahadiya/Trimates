// The response headers a project's own configuration sets, read from the
// places agent-built apps set them (no request is sent; live mode,
// --live, shows what is actually served):
//   - vercel.json headers, firebase.json hosting headers;
//   - netlify.toml [[headers]] blocks, and _headers files (Netlify,
//     Cloudflare Pages);
//   - next.config.{js,mjs,cjs,ts} headers(): { key: '...', value: '...' };
//   - server code: helmet() (with its defaults, less any option set to
//     false), res.setHeader / res.set / res.header / res.writeHead with
//     literal names, and Express's X-Powered-By unless disabled;
//   - <meta http-equiv="Content-Security-Policy"> in HTML files.
// Per project (the directory holding package.json):
//   { project, headers: [{ name, value, file, line, column, via, scope }],
//     anchors: [{ file, line, via }] (where a header would be added: the
//     catch-all rule of each table, or the server's creation),
//     html, server, express: { file, line } | null, poweredByOff, notes,
//     pages (the files of code that answer with a page), page (its first HTML
//     file), off (what helmet() was told to leave out, and where), partly }.
// value is null when the configuration builds it at run time. Names are
// lower case. A header that is named with a value somewhere else, in code
// that may answer one route or every one, or in a web server's own
// configuration (nginx, Caddy), is in partly: [{ name, file, line }].
//
// Tests, their fixtures and the tools a repository carries (lib/aside.js)
// set no header an app sends. tested says a project had a server only there.
// An anchor that listens on this machine alone is local.

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk } from './env.js';
import { OUTPUT_DIRS, projectOf } from './refs.js';
import { tokenize, isName, isPunct, closing, parts } from './js.js';
import { decode } from './isolate.js';
import { isTest, isTool } from './aside.js';

export const CATCH_ALL = /^(?:\/\(\.\*\)\??|\/\*\*?|\*\*?|\/:path\*|\/:path\(\.\*\)|\/|\/\(\.\*\)\*)$/;
const HELMET_DEFAULTS = {
  contentSecurityPolicy: ['content-security-policy', "default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline';upgrade-insecure-requests"],
  strictTransportSecurity: ['strict-transport-security', 'max-age=31536000; includeSubDomains'],
  xContentTypeOptions: ['x-content-type-options', 'nosniff'],
  referrerPolicy: ['referrer-policy', 'no-referrer'],
  xFrameOptions: ['x-frame-options', 'SAMEORIGIN'],
};
const outside = (f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p));
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

function project(map, proj) {
  if (!map.has(proj)) map.set(proj, { project: proj, headers: [], anchors: [], html: false, server: false, express: null, poweredByOff: false, notes: [], pages: [], page: null, off: new Map(), partly: [], tested: false });
  return map.get(proj);
}

// A JSON header table: [{ source, headers: [{ key, value }] }].
function jsonTable(p, file, text, rules, via) {
  let from = 0;
  for (const rule of Array.isArray(rules) ? rules : []) {
    const scope = rule?.source ?? rule?.glob ?? rule?.regex ?? '';
    const at = text.indexOf(JSON.stringify(scope), from);
    const scopeLine = at >= 0 ? lineOf(text, at) : 1;
    if (at >= 0) from = at;
    p.anchors.push({ file, line: scopeLine, via, scope });
    for (const h of Array.isArray(rule?.headers) ? rule.headers : []) {
      if (typeof h?.key !== 'string') continue;
      const k = text.indexOf(JSON.stringify(h.key), from);
      p.headers.push({ name: h.key.toLowerCase(), value: typeof h.value === 'string' ? h.value : null, file, line: k >= 0 ? lineOf(text, k) : scopeLine, via, scope });
    }
  }
}

function netlifyToml(p, file, text) {
  const lines = text.split('\n');
  let inBlock = false;
  let inValues = false;
  let scope = '';
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (/^\[\[headers\]\]$/.test(line)) { inBlock = true; inValues = false; return; }
    if (/^\[headers\.values\]$/.test(line)) { inValues = inBlock; return; }
    if (/^\[/.test(line)) { inBlock = false; inValues = false; return; }
    const m = line.match(/^("?)([A-Za-z0-9-]+)\1\s*=\s*(["'])(.*)\3\s*$/);
    if (!m || !inBlock) return;
    if (!inValues && m[2] === 'for') {
      scope = m[4];
      p.anchors.push({ file, line: i + 1, via: 'netlify.toml', scope });
      return;
    }
    if (inValues) p.headers.push({ name: m[2].toLowerCase(), value: m[4], file, line: i + 1, via: 'netlify.toml', scope });
  });
}

function headersFile(p, file, text) {
  let scope = null;
  text.split('\n').forEach((raw, i) => {
    if (!raw.trim() || raw.trim().startsWith('#')) return;
    if (!/^\s/.test(raw)) {
      scope = raw.trim();
      p.anchors.push({ file, line: i + 1, via: '_headers', scope });
      return;
    }
    const m = raw.trim().match(/^([A-Za-z0-9-]+)\s*:\s*(.*)$/);
    if (m && scope !== null) p.headers.push({ name: m[1].toLowerCase(), value: m[2].trim(), file, line: i + 1, via: '_headers', scope });
  });
}

const anyOf = (t, marks) => t?.type === 'punct' && t.value.length === 1 && marks.includes(t.value);
const literal = (t) => (t?.type === 'str' ? t.value : t?.type === 'tpl' && !t.holes.length ? t.value : null);

// A value from token k to the end of its argument: a text, or texts joined by +.
// null where a part of it is not written out, but for what a nonce is made of.
function written(tokens, k) {
  let out = '';
  for (let j = k; ; j++) {
    const text = literal(tokens[j]);
    if (text !== null) out += text;
    else if (/'nonce-$/.test(out)) {
      out += 'made';
      if (isPunct(tokens[j], '(')) j = closing(tokens, j);
      while (j > 0 && isPunct(tokens[j + 1], '.') && tokens[j + 2]?.type === 'name') j += 2;
      if (j < 0) return null;
    } else return null;
    if (!isPunct(tokens[j + 1], '+')) return [',', ')', '}'].some((e) => isPunct(tokens[j + 1], e)) ? out : null;
    j++;
  }
}

// The value at token k where it is a name for a text, or a list of texts that
// join() puts together, in the same file; otherwise as written() reads it.
function valueAt(tokens, k) {
  const plain = written(tokens, k);
  if (plain !== null) return plain;
  let from = k;
  if (tokens[k]?.type === 'name' && [',', ')', '}'].some((e) => isPunct(tokens[k + 1], e))) {
    const made = tokens.flatMap((t, i) => (t.type === 'name' && t.value === tokens[k].value && isPunct(tokens[i + 1], '=') ? [i] : []));
    if (made.length !== 1 || !isName(tokens[made[0] - 1], 'const')) return null;
    from = made[0] + 2;
  }
  if (!isPunct(tokens[from], '[')) {
    let out = '';
    for (let j = from; ; j += 2) {
      const text = literal(tokens[j]);
      if (text === null || from === k) return null;
      out += text;
      if (!isPunct(tokens[j + 1], '+')) return !tokens[j + 1] || isPunct(tokens[j + 1], ';') || tokens[j + 1].line > tokens[j].line && tokens[j + 1].type === 'name' ? out : null;
    }
  }
  const close = closing(tokens, from);
  if (close < 0 || !isPunct(tokens[close + 1], '.') || !isName(tokens[close + 2], 'join') || literal(tokens[close + 4]) === null || !isPunct(tokens[close + 5], ')')) return null;
  const list = parts(tokens, from, close).map(([a, b]) => (a === b ? literal(tokens[a]) : null));
  return list.includes(null) ? null : list.join(literal(tokens[close + 4]));
}

// The object that a source is written in: a rule of headers() has headers
// beside it, one of rewrites() or redirects() a destination.
function ruleOf(tokens, i) {
  let d = 0;
  for (let k = i - 1; k >= 0; k--) {
    if (anyOf(tokens[k], '})]')) d++;
    else if (anyOf(tokens[k], '{([')) {
      if (d) { d--; continue; }
      if (!isPunct(tokens[k], '{')) return 'other';
      const keys = parts(tokens, k, closing(tokens, k)).map(([a]) => tokens[a]);
      return keys.some((t) => isName(t, 'destination')) ? 'other' : 'headers';
    }
  }
  return 'other';
}

function nextConfig(p, file, tokens) {
  let moved = null;
  for (let i = 0; i < tokens.length; i++) {
    // const name = enforce ? 'Content-Security-Policy' : '...-Report-Only'
    if (literal(tokens[i])?.toLowerCase() === 'content-security-policy' && (isPunct(tokens[i - 1], '?') || isPunct(tokens[i - 1], ':') && !isName(tokens[i - 2], 'key'))) p.partly.push({ name: 'content-security-policy', file, line: tokens[i].line });
    if (isName(tokens[i], 'source') && isPunct(tokens[i + 1], ':') && literal(tokens[i + 2]) !== null) {
      const scope = literal(tokens[i + 2]);
      if (ruleOf(tokens, i) === 'headers') p.anchors.push({ file, line: tokens[i].line, via: 'next.config headers()', scope });
      else moved ??= tokens[i];
    }
    if (!isName(tokens[i], 'key') || !isPunct(tokens[i + 1], ':') || literal(tokens[i + 2]) === null) continue;
    const name = literal(tokens[i + 2]).toLowerCase();
    let value = null;
    for (let k = i + 3; k < i + 8; k++) if (isName(tokens[k], 'value') && isPunct(tokens[k + 1], ':')) { value = valueAt(tokens, k + 2); break; }
    p.headers.push({ name, value, file, line: tokens[i].line, via: 'next.config headers()', scope: '' });
  }
  if (!moved || p.anchors.some((a) => a.file === file)) return;
  const own = tokens.find((t) => isName(t, 'headers'));
  const start = tokens.find((t, i) => isName(t, 'export') && isName(tokens[i + 1], 'default') || isName(t, 'module') && isPunct(tokens[i + 1], '.') && isName(tokens[i + 2], 'exports'));
  p.anchors.push({ file, line: (own ?? start ?? moved).line, via: own ? 'next.config headers()' : 'next.config', elsewhere: !!own });
}

// helmet({ contentSecurityPolicy: { directives: { baseUri: ["'none'"] } } }),
// over its own defaults unless told otherwise. A directive whose values are
// not written there is present, with none known.
function helmetPolicy(tokens, open) {
  const entries = (at) => new Map(parts(tokens, at, closing(tokens, at)).filter(([a]) => isPunct(tokens[a + 1], ':')).map(([a, b]) => [tokens[a].value, [a + 2, b]]));
  const spread = (at) => parts(tokens, at, closing(tokens, at)).some(([a]) => isPunct(tokens[a], '...'));
  if (!isPunct(tokens[open], '{')) return null;
  const opts = entries(open);
  const [at] = opts.get('directives') ?? [];
  if (at === undefined) return spread(open) || opts.has('directives') ? null : HELMET_DEFAULTS.contentSecurityPolicy[1];
  if (!isPunct(tokens[at], '{') || spread(at)) return null;
  const own = opts.get('useDefaults');
  const out = own && isName(tokens[own[0]], 'false') ? Object.create(null) : csp(HELMET_DEFAULTS.contentSecurityPolicy[1]);
  for (const [k, [a, b]] of entries(at)) out[k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)] = tokens.slice(a, b + 1).map(literal).filter((v) => v !== null);
  return Object.entries(out).map(([k, v]) => [k, ...v].join(' ')).join(';');
}

const LOCAL = /^(?:127\.0\.0\.1|localhost|::1)$/;
// Whether every server a file starts is told to listen on this machine alone:
// server.listen(port, '127.0.0.1'), serve({ hostname: '127.0.0.1' }).
export function onlyHere(tokens) {
  const fixed = new Set();
  for (let i = 0; i + 3 < tokens.length; i++) if (isName(tokens[i], 'const') && isPunct(tokens[i + 2], '=') && LOCAL.test(literal(tokens[i + 3]) ?? '') && !['||', '??', '+', '.'].includes(tokens[i + 4]?.value)) fixed.add(tokens[i + 1].value);
  const here = (t) => LOCAL.test(literal(t) ?? '') || t.type === 'name' && fixed.has(t.value);
  // A file's own function called serve starts no server by its name.
  const own = tokens.some((t, i) => isName(t, 'serve') && isName(tokens[i - 1], ['function', 'const']));
  let seen = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (!isName(tokens[i], own ? 'listen' : ['listen', 'serve']) || !isPunct(tokens[i + 1], '(')) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    const args = parts(tokens, i + 1, close);
    const options = args.filter(([a]) => isPunct(tokens[a], '{')).flatMap(([a]) => parts(tokens, a, closing(tokens, a)));
    const told = isName(tokens[i], 'listen') && args.length > 1 && here(tokens[args[1][0]]) && args[1][0] === args[1][1]
      || options.some(([a, b]) => isName(tokens[a], ['host', 'hostname']) && (a === b ? here(tokens[a]) : isPunct(tokens[a + 1], ':') && a + 2 === b && here(tokens[b])));
    if (!told) return false;
    seen++;
  }
  return seen > 0;
}

const ASKED = /content-security-policy|x-content-type-options|referrer-policy/i;
const PAGE = /text\/html|<!doctype html|\.html['"`]\s*\)|\bsendFile\(|\.render\(|\bserveStatic\b|\bfastifyStatic\b|['"]@fastify\/static['"]|\bexpress\.static\b|['"](?:sirv|serve-static|koa-static)['"]/i;
// 'X-Content-Type-Options': 'nosniff' in an object, a pair or a call: named
// with a value, wherever it is sent from.
function named(p, file, tokens) {
  for (let i = 0; i < tokens.length; i++) {
    const name = literal(tokens[i])?.toLowerCase();
    if (!name || !ASKED.test(name) || !HEADER_NAME.test(name)) continue;
    const reads = isPunct(tokens[i - 1], '(') && isName(tokens[i - 2], ['get', 'has', 'delete', 'removeHeader', 'getHeader', 'toBe']);
    const set = isPunct(tokens[i + 1], ']') && isPunct(tokens[i + 2], '=');
    if (!reads && (set || isPunct(tokens[i + 1], ':') || isPunct(tokens[i + 1], ','))) p.partly.push({ name, file, line: tokens[i].line });
  }
}

const HEADER_NAME = /^(?:x-[a-z0-9-]+|content-security-policy(?:-report-only)?|strict-transport-security|referrer-policy|server|permissions-policy|cross-origin-[a-z-]+|access-control-[a-z-]+|cache-control)$/;

// The policy that a framework sends with the pages it makes, in its settings:
// kit: { csp: { directives } }, security: { csp: true }.
const FRAMEWORK = /^(?:svelte|vite|astro|nuxt)\.config\.[cm]?[jt]s$/;
function frameworkPolicy(p, file, tokens) {
  const at = tokens.find((t, i) => isName(t, ['csp', 'contentSecurityPolicy']) && isPunct(tokens[i + 1], ':') && (isPunct(tokens[i + 2], '{') || isName(tokens[i + 2], 'true')));
  if (at) p.partly.push({ name: 'content-security-policy', file, line: at.line });
}

// Where the function called at token i comes from, as far as the file's own
// imports say: 'node:net', or null.
function cameFrom(tokens, i) {
  const name = isPunct(tokens[i - 1], '.') ? tokens[i - 2]?.value : tokens[i].value;
  for (let k = 0; k < tokens.length; k++) {
    if (tokens[k].type !== 'str') continue;
    const required = isPunct(tokens[k - 1], '(') && isName(tokens[k - 2], 'require');
    if (!required && !isName(tokens[k - 1], 'from')) continue;
    let a = k - 1;
    while (a >= 0 && !isName(tokens[a], ['import', 'const', 'let', 'var'])) a--;
    if (tokens.slice(Math.max(a, 0), k).some((t) => isName(t, name))) return tokens[k].value;
  }
  return null;
}
const SOCKETS = /^(?:node:)?(?:net|tls)$/;

// Whether nobody but the test itself can reach the servers of a file: each
// listens on a port the system picks or on this machine alone, or none
// listens and nothing is exported.
export function onlyItsOwn(text) {
  let tokens;
  try { tokens = tokenize(text); } catch { return false; }
  const calls = tokens.flatMap((t, i) => (isName(t, 'listen') && isPunct(tokens[i - 1], '.') && isPunct(tokens[i + 1], '(') ? [i + 1] : []));
  if (!calls.length) return !tokens.some((t, i) => isName(t, ['export', 'serve']) || isName(t, 'exports') && isPunct(tokens[i + 1], '=') || isName(t, 'listen'));
  const zero = (t) => t?.type === 'num' && Number(t.value) === 0;
  return onlyHere(tokens) || calls.every((open) => zero(tokens[open + 1]) && [',', ')'].some((e) => isPunct(tokens[open + 2], e)) || isPunct(tokens[open + 1], '{') && parts(tokens, open + 1, closing(tokens, open + 1)).some(([a]) => isName(tokens[a], 'port') && isPunct(tokens[a + 1], ':') && zero(tokens[a + 2])));
}

// A server that sends JSON, or files out of a folder of uploads, and no page.
const UPLOADS = /upload|image|photo|avatar|attachment|thumbnail/i;
function onlyFiles(p, tokens) {
  const texts = tokens.map((t) => (t.type === 'str' || t.type === 'tpl' ? t.value : ''));
  const page = texts.some((t) => /text\/html|<!doctype html|\.html?$/i.test(t)) || tokens.some((t, i) => t.type === 'name' && isPunct(tokens[i + 1], '(') && ['render', 'sendFile', 'serveStatic', 'sirv'].includes(t.value));
  if (page) return {};
  const folders = tokens.flatMap((t, i) => (isName(t, 'static') && isName(tokens[i - 2], 'express') && isPunct(tokens[i + 1], '(') ? [tokens.slice(i + 2, closing(tokens, i + 1)).map((x) => String(x.value)).join(' ')] : []));
  if (folders.length) return folders.every((f) => UPLOADS.test(f)) ? { sends: 'hands out a folder of uploads' } : {};
  return texts.some((t) => /^application\/json/i.test(t)) && !tokens.some((t) => isName(t, 'express')) ? { sends: 'answers JSON' } : {};
}

// createServer() with nothing to answer by, made for sockets, beside the app that answers: the line of that app, where a
// header would go, or null.
function answersBeside(tokens, i) {
  if (tokens[i].value !== 'createServer' || !isPunct(tokens[i + 2], ')')) return null;
  const at = tokens.slice(0, i).findLastIndex((t) => isPunct(t, '='));
  const own = at > i - 4 && tokens[at - 1]?.type === 'name' ? tokens[at - 1].value : null;
  if (!own || tokens.some((t, k) => isName(t, own) && isPunct(tokens[k + 1], '.') && isName(tokens[k + 2], ['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']) && literal(tokens[k + 4]) === 'request')) return null;
  const served = tokens.flatMap((t, k) => (isName(t, 'fetch') && isPunct(tokens[k + 1], ':') && tokens[k + 2]?.type === 'name' && isPunct(tokens[k + 3], '.') && isName(tokens[k + 4], 'fetch') ? [tokens[k + 2].value]
    : isName(t, 'export') && isName(tokens[k + 1], 'default') && tokens[k + 2]?.type === 'name' ? [tokens[k + 2].value]
      : isName(t, 'listen') && isPunct(tokens[k - 1], '.') && tokens[k - 2]?.type === 'name' ? [tokens[k - 2].value] : []));
  const made = tokens.findIndex((t, k) => t.type === 'name' && served.includes(t.value) && isPunct(tokens[k + 1], '=') && (isName(tokens[k + 2], 'new') && isName(tokens[k + 3], 'Hono') || isName(tokens[k + 2], ['Fastify', 'fastify']) && isPunct(tokens[k + 3], '(')));
  return made < 0 ? null : tokens[made].line;
}

function serverCode(p, file, tokens, nodeHttp) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
    // express() / createServer(): a server, and where headers would go.
    if ((t.value === 'express' && !isPunct(tokens[i - 1], '.')) || (t.value === 'createServer' && nodeHttp && !SOCKETS.test(cameFrom(tokens, i) ?? ''))) {
      p.server = true;
      if (t.value === 'express') p.express = p.express ?? { file, line: t.line, column: t.column };
      if (!p.anchors.some((a) => a.via === 'server' && a.file === file)) p.anchors.push({ file, line: answersBeside(tokens, i) ?? t.line, via: 'server', local: onlyHere(tokens), ...onlyFiles(p, tokens) });
    }
    // app.use(helmet({ ... })), and Fastify's app.register(helmet, { ... })
    const registered = t.value === 'register' && isPunct(tokens[i - 1], '.') && /helmet/i.test(tokens[i + 2]?.value ?? '') && tokens[i + 2].type === 'name';
    if (registered || t.value === 'helmet' && !isPunct(tokens[i - 1], '.')) {
      const close = closing(tokens, i + 1);
      const off = new Set();
      const at = registered ? i + 4 : i + 2;
      if (close > 0 && isPunct(tokens[at], '{')) for (let k = at + 1; k < close; k++) if (tokens[k].type === 'name' && isPunct(tokens[k + 1], ':') && isName(tokens[k + 2], 'false')) off.add(tokens[k].value);
      const own = close > 0 && isPunct(tokens[at], '{') ? parts(tokens, at, closing(tokens, at)).find(([a]) => isName(tokens[a], 'contentSecurityPolicy') && isPunct(tokens[a + 1], ':')) : null;
      for (const [opt, [name, value]] of Object.entries(HELMET_DEFAULTS)) {
        if (off.has(opt)) { p.off.set(name, { file, line: t.line, via: 'helmet()' }); continue; }
        p.headers.push({ name, value: own && opt === 'contentSecurityPolicy' ? helmetPolicy(tokens, own[0] + 2) : value, file, line: t.line, via: 'helmet()', scope: '' });
      }
      if (!off.has('xPoweredBy') && !off.has('hidePoweredBy')) p.poweredByOff = true;
      continue;
    }
    // Hono's: every header helmet() sends but a policy, unless it is given one.
    if (t.value === 'secureHeaders' && !isPunct(tokens[i - 1], '.')) {
      const close = closing(tokens, i + 1);
      const said = (opt) => { for (let k = i + 2; k < close; k++) if (isName(tokens[k], opt) && isPunct(tokens[k + 1], ':')) return tokens[k + 2]; return null; };
      for (const [opt, name, value] of [['xContentTypeOptions', 'x-content-type-options', 'nosniff'], ['referrerPolicy', 'referrer-policy', 'no-referrer']]) if (!isName(said(opt), 'false')) p.headers.push({ name, value: said(opt) && !isName(said(opt), 'true') ? literal(said(opt)) : value, file, line: t.line, via: 'secureHeaders()', scope: '' });
      if (said('contentSecurityPolicy')) p.headers.push({ name: 'content-security-policy', value: isPunct(said('contentSecurityPolicy'), '{') && isPunct(tokens[tokens.indexOf(said('contentSecurityPolicy')) + 1], '}') ? '' : null, file, line: t.line, via: 'secureHeaders()', scope: '' });
      continue;
    }
    if (!isPunct(tokens[i - 1], '.')) continue;
    // app.disable('x-powered-by'), app.set('x-powered-by', false)
    if ((t.value === 'disable' && literal(tokens[i + 2])?.toLowerCase() === 'x-powered-by') || (t.value === 'set' && literal(tokens[i + 2])?.toLowerCase() === 'x-powered-by' && isName(tokens[i + 4], 'false'))) { p.poweredByOff = true; continue; }
    // res.setHeader('Name', 'value'), res.set(...), res.header(...)
    if (['setHeader', 'set', 'header', 'append'].includes(t.value) && literal(tokens[i + 2]) !== null && isPunct(tokens[i + 3], ',')) {
      const name = literal(tokens[i + 2]).toLowerCase();
      if (!HEADER_NAME.test(name)) continue;
      p.headers.push({ name, value: valueAt(tokens, i + 4), file, line: t.line, via: `res.${t.value}()`, scope: '', one: inOneRoute(tokens, i) });
      continue;
    }
    // res.writeHead(status, { 'Name': 'value' })
    if (t.value === 'writeHead') {
      const close = closing(tokens, i + 1);
      const obj = close > 0 ? parts(tokens, i + 1, close).find(([a]) => isPunct(tokens[a], '{')) : null;
      if (!obj) continue;
      for (const [a] of parts(tokens, obj[0], closing(tokens, obj[0]))) {
        const k = literal(tokens[a]) ?? (tokens[a]?.type === 'name' ? tokens[a].value : null);
        if (k && isPunct(tokens[a + 1], ':') && HEADER_NAME.test(k.toLowerCase())) p.headers.push({ name: k.toLowerCase(), value: valueAt(tokens, a + 2), file, line: tokens[a].line, via: 'res.writeHead()', scope: '', one: inOneRoute(tokens, i) });
      }
    }
    // this.render(path): which page, if any, is for whoever calls it to say.
    if (t.value === 'render' && isName(tokens[i - 2], 'this') && tokens[i + 2]?.type === 'name') { p.handsOn ??= { file, line: t.line }; p.html ||= 'handed on'; } else if (['render', 'sendFile'].includes(t.value) || (t.value === 'static' && isName(tokens[i - 2], 'express'))) p.html = true;
  }
}

const SERVER_CONFIG = /^Caddyfile|\.conf(?:\.template)?$/;
const SERVER = /\b(?:express|createServer|helmet|setHeader|writeHead|disable|secureHeaders)\b/;
// Next.js runs it before every page its matcher covers.
const MIDDLEWARE = /(?:^|\/)(?:middleware|proxy)\.[jt]s$/;

// all: tests and tools too, for a reader that says which of what it finds stands there.
export function headersOf(root, gaps, perFile, all = false) {
  const map = new Map();
  const files = walk(root, (n) => /^(?:vercel\.json|firebase\.json|netlify\.toml|_headers|next\.config\.(?:[cm]?js|ts))$|\.(?:html?|[cm]?[jt]s|[jt]sx)$/.test(n) || SERVER_CONFIG.test(n)).filter((f) => outside(f) && (all || !isTool(f)));
  const proxied = [];
  for (const file of files) perFile(gaps, file, () => {
    const name = posix.basename(file);
    // A proxy's folder often has no package.json over it.
    if (SERVER_CONFIG.test(name)) {
      if (!all && isTest(file)) return;
      decode(readFileSync(join(root, file))).split('\n').forEach((line, i) => {
        const m = line.match(/^\s*(?:add_header\s+|(?:header\s+)?[+?>]?)(Content-Security-Policy|X-Content-Type-Options|Referrer-Policy)\s+\S/i);
        if (m) proxied.push({ name: m[1].toLowerCase(), file, line: i + 1 });
      });
      return;
    }
    const proj = projectOf(root, file);
    if (proj === null) return;
    const p = project(map, proj);
    if (!all && isTest(file)) {
      const text = /\.[cm]?[jt]s$/.test(name) ? decode(readFileSync(join(root, file))) : '';
      if (/\b(?:express|createServer)\s*\(/.test(text)) p.tested = true;
      return;
    }
    if (/\.html?$/.test(name)) {
      const text = decode(readFileSync(join(root, file)));
      p.html = true;
      if (/<html[\s>]/i.test(text)) { p.page ??= { file, line: 1, via: 'a page' }; (p.documents ??= []).push(file); }
      for (const m of text.matchAll(/<meta\s+[^>]*http-equiv\s*=\s*["']content-security-policy["'][^>]*>/gi)) {
        const content = m[0].match(/content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i);
        p.headers.push({ name: 'content-security-policy', value: content ? (content[1] ?? content[2]) : null, file, line: lineOf(text, m.index), via: 'meta', scope: file });
      }
      return;
    }
    const text = decode(readFileSync(join(root, file)));
    if (name === 'vercel.json') jsonTable(p, file, text, JSON.parse(text).headers, 'vercel.json');
    else if (name === 'firebase.json') {
      const hosting = JSON.parse(text).hosting;
      for (const h of Array.isArray(hosting) ? hosting : hosting ? [hosting] : []) jsonTable(p, file, text, h.headers, 'firebase.json hosting');
    } else if (name === 'netlify.toml') netlifyToml(p, file, text);
    else if (name === '_headers') headersFile(p, file, text);
    else if (/^next\.config\./.test(name)) { p.html = true; nextConfig(p, file, tokenize(text)); }
    else {
      if (PAGE.test(text)) p.pages.push(file);
      if (FRAMEWORK.test(name)) { try { frameworkPolicy(p, file, tokenize(text)); } catch { /* its settings are not read, and nothing is said of them */ } }
      const serves = !/x$/.test(name) && (SERVER.test(text) || MIDDLEWARE.test(file) && ASKED.test(text));
      if (!serves && !ASKED.test(text)) return;
      let tokens;
      try { tokens = tokenize(text, { jsx: /x$/.test(name) }); } catch (e) { if (serves) p.notes.push(`${file}: not read as JavaScript (${e.message})`); return; }
      named(p, file, tokens);
      if (serves) serverCode(p, file, tokens, /from\s+['"](?:node:)?https?['"]|require\(\s*['"](?:node:)?https?['"]\s*\)/.test(text));
    }
  });
  // A workspace's root is tested for the packages in it.
  const above = (p) => [...map.values()].filter((q) => q !== p && q.tested && q.html && !q.page && (q.project === '.' || p.project.startsWith(`${q.project}/`)));
  for (const p of [...map.values()].filter((q) => above(q).length)) p.tested = true;
  for (const p of map.values()) p.partly.push(...proxied);
  return [...map.values()];
}

// The value of the last header named n in a project, or undefined.
// app.get('/file', (req, res) => { res.setHeader(...) }) and export function GET: what is set there is on one answer.
function inOneRoute(tokens, i) {
  for (let k = i, d = 0; k > 0; k--) {
    if (isPunct(tokens[k], ')') || isPunct(tokens[k], '}') || isPunct(tokens[k], ']')) d++;
    else if (isPunct(tokens[k], '(') || isPunct(tokens[k], '{') || isPunct(tokens[k], '[')) {
      if (d > 0) { d--; continue; }
      if (!isPunct(tokens[k], '(')) { if (d === 0 && isPunct(tokens[k], '{') && /^(?:GET|POST|PUT|PATCH|DELETE)$/.test(tokens.slice(Math.max(0, k - 30), k).findLast((t, n, all) => isName(all[n - 1], 'function'))?.value ?? '')) return true; continue; }
      if (isName(tokens[k - 1], ['get', 'post', 'put', 'patch', 'delete']) && isPunct(tokens[k - 2], '.') && tokens[k + 1]?.type === 'str' && !/^\/?\*+$/.test(tokens[k + 1].value)) return true;
    }
  }
  return false;
}
export const valuesOf = (p, n) => p.headers.filter((h) => h.name === n);

// A CSP as { directive: [values] }, lower-cased directive names.
export function csp(value) {
  // Directive names come from the policy: kept with no prototype.
  const out = Object.create(null);
  for (const part of (value ?? '').split(';')) {
    const [d, ...vals] = part.trim().split(/\s+/);
    if (d) out[d.toLowerCase()] = vals;
  }
  return out;
}

// Where a header the project lacks would go: its catch-all rule, else the
// first table, else the server.
export const anchorOf = (p) => p.anchors.find((a) => CATCH_ALL.test(a.scope ?? '')) ?? p.anchors.find((a) => a.via !== 'server') ?? p.anchors.find((a) => !a.local) ?? p.anchors[0] ?? null;
