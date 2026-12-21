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
//     html, server, express: { file, line } | null, poweredByOff, notes }.
// value is null when the configuration builds it at run time. Names are
// lower case.

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk } from './env.js';
import { OUTPUT_DIRS, projectOf } from './refs.js';
import { tokenize, isName, isPunct, closing, parts } from './js.js';
import { decode } from './isolate.js';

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
  if (!map.has(proj)) map.set(proj, { project: proj, headers: [], anchors: [], html: false, server: false, express: null, poweredByOff: false, notes: [] });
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

const literal = (t) => (t?.type === 'str' ? t.value : t?.type === 'tpl' && !t.holes.length ? t.value : null);

function nextConfig(p, file, tokens) {
  for (let i = 0; i < tokens.length; i++) {
    if (isName(tokens[i], 'source') && isPunct(tokens[i + 1], ':') && literal(tokens[i + 2]) !== null) {
      const scope = literal(tokens[i + 2]);
      p.anchors.push({ file, line: tokens[i].line, via: 'next.config headers()', scope });
    }
    if (!isName(tokens[i], 'key') || !isPunct(tokens[i + 1], ':') || literal(tokens[i + 2]) === null) continue;
    const name = literal(tokens[i + 2]).toLowerCase();
    let value = null;
    for (let k = i + 3; k < i + 8; k++) if (isName(tokens[k], 'value') && isPunct(tokens[k + 1], ':')) { value = literal(tokens[k + 2]); break; }
    p.headers.push({ name, value, file, line: tokens[i].line, via: 'next.config headers()', scope: '' });
  }
}

const HEADER_NAME = /^(?:x-[a-z0-9-]+|content-security-policy(?:-report-only)?|strict-transport-security|referrer-policy|server|permissions-policy|cross-origin-[a-z-]+|access-control-[a-z-]+|cache-control)$/;

function serverCode(p, file, tokens, nodeHttp) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
    // express() / createServer(): a server, and where headers would go.
    if ((t.value === 'express' && !isPunct(tokens[i - 1], '.')) || (t.value === 'createServer' && nodeHttp)) {
      p.server = true;
      if (t.value === 'express') p.express = p.express ?? { file, line: t.line, column: t.column };
      if (!p.anchors.some((a) => a.via === 'server')) p.anchors.push({ file, line: t.line, via: 'server' });
    }
    if (t.value === 'helmet' && !isPunct(tokens[i - 1], '.')) {
      const close = closing(tokens, i + 1);
      const off = new Set();
      if (close > 0 && isPunct(tokens[i + 2], '{')) for (let k = i + 3; k < close; k++) if (tokens[k].type === 'name' && isPunct(tokens[k + 1], ':') && isName(tokens[k + 2], 'false')) off.add(tokens[k].value);
      for (const [opt, [name, value]] of Object.entries(HELMET_DEFAULTS)) if (!off.has(opt)) p.headers.push({ name, value, file, line: t.line, via: 'helmet()', scope: '' });
      if (!off.has('xPoweredBy') && !off.has('hidePoweredBy')) p.poweredByOff = true;
      continue;
    }
    if (!isPunct(tokens[i - 1], '.')) continue;
    // app.disable('x-powered-by'), app.set('x-powered-by', false)
    if ((t.value === 'disable' && literal(tokens[i + 2])?.toLowerCase() === 'x-powered-by') || (t.value === 'set' && literal(tokens[i + 2])?.toLowerCase() === 'x-powered-by' && isName(tokens[i + 4], 'false'))) { p.poweredByOff = true; continue; }
    // res.setHeader('Name', 'value'), res.set(...), res.header(...)
    if (['setHeader', 'set', 'header', 'append'].includes(t.value) && literal(tokens[i + 2]) !== null && isPunct(tokens[i + 3], ',')) {
      const name = literal(tokens[i + 2]).toLowerCase();
      if (!HEADER_NAME.test(name)) continue;
      p.headers.push({ name, value: literal(tokens[i + 4]), file, line: t.line, via: `res.${t.value}()`, scope: '' });
      continue;
    }
    // res.writeHead(status, { 'Name': 'value' })
    if (t.value === 'writeHead') {
      const close = closing(tokens, i + 1);
      const obj = close > 0 ? parts(tokens, i + 1, close).find(([a]) => isPunct(tokens[a], '{')) : null;
      if (!obj) continue;
      for (const [a] of parts(tokens, obj[0], closing(tokens, obj[0]))) {
        const k = literal(tokens[a]) ?? (tokens[a]?.type === 'name' ? tokens[a].value : null);
        if (k && isPunct(tokens[a + 1], ':') && HEADER_NAME.test(k.toLowerCase())) p.headers.push({ name: k.toLowerCase(), value: literal(tokens[a + 2]), file, line: tokens[a].line, via: 'res.writeHead()', scope: '' });
      }
    }
    if (['render', 'sendFile'].includes(t.value) || (t.value === 'static' && isName(tokens[i - 2], 'express'))) p.html = true;
  }
}

export function headersOf(root, gaps, perFile) {
  const map = new Map();
  const files = walk(root, (n) => /^(?:vercel\.json|firebase\.json|netlify\.toml|_headers|next\.config\.(?:[cm]?js|ts))$|\.(?:html?|[cm]?js|ts)$/.test(n)).filter(outside);
  for (const file of files) perFile(gaps, file, () => {
    const proj = projectOf(root, file);
    if (proj === null) return;
    const name = posix.basename(file);
    const p = project(map, proj);
    if (/\.html?$/.test(name)) {
      const text = decode(readFileSync(join(root, file)));
      p.html = true;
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
    else if (/\b(?:express|createServer|helmet|setHeader|writeHead|disable)\b/.test(text)) {
      let tokens;
      try { tokens = tokenize(text); } catch (e) { p.notes.push(`${file}: not read as JavaScript (${e.message})`); return; }
      serverCode(p, file, tokens, /from\s+['"](?:node:)?https?['"]|require\(\s*['"](?:node:)?https?['"]\s*\)/.test(text));
    }
  });
  return [...map.values()];
}

// The value of the last header named n in a project, or undefined.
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
export const anchorOf = (p) => p.anchors.find((a) => CATCH_ALL.test(a.scope ?? '')) ?? p.anchors.find((a) => a.via !== 'server') ?? p.anchors[0] ?? null;
