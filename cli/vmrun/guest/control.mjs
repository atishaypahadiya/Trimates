// Trimates' positive control, run inside the VM as the probe's user against the app on loopback. A fix
// holds only when the routes it touched still answer an ordinary request as they did before it, so this
// sends each route of the recipe's control an ordinary request and reduces each answer to its shape.
//
//   node control.mjs baseline <recipe> <out>           each request twice, before the probe
//   node control.mjs more <recipe> <report> <out>      then the plain pages the probe's findings name, twice
//   node control.mjs compare <recipe> <out>            each request once, against the recipe's baseline
//
// A page's own scripts and stylesheets, those it loads from its own origin, are requested too: after a fix
// each must answer 200 with a script's or a stylesheet's type, unless it already failed before.
//
// What the app sends never leaves the VM as text: a baseline keeps statuses, counts and salted digests,
// and a comparison says only which feature changed, the statuses, the kind of item a new
// Content-Security-Policy blocks with the directive that blocks it, and the kind, status and whether the
// type was right of a page's own file that fails.

import { request } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const MAX_BODY = 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REQUESTS = 60;
const MAX_ITEMS = 400;
const MAX_FILES_PER_PAGE = 20;
let fileBudget = 120;

const [mode, recipeFile, a, b] = process.argv.slice(2);
const recipe = JSON.parse(readFileSync(recipeFile, 'utf8'));
const control = recipe.control ?? {};
const port = recipe.port;
const salt = typeof control.salt === 'string' ? control.salt : '';
const digest = (v) => createHash('sha256').update(`${salt}\u0000${v}`).digest('hex').slice(0, 16);
const keyOf = (r) => `${r.method} ${r.path}`;

function send(r) {
  return new Promise((done) => {
    const body = r.body === undefined ? null : Buffer.from(JSON.stringify(r.body));
    const headers = { host: `127.0.0.1:${port}`, 'user-agent': 'trimates-control', accept: 'application/json, text/html;q=0.9, */*;q=0.1' };
    if (body) Object.assign(headers, { 'content-type': 'application/json', 'content-length': String(body.length) });
    const req = request({ host: '127.0.0.1', port, method: r.method, path: r.path, headers, agent: false, timeout: TIMEOUT_MS }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        if (size >= MAX_BODY) return;
        chunks.push(c.subarray(0, MAX_BODY - size));
        size += c.length;
      });
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', () => done(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => done(null));
    if (body) req.write(body);
    req.end();
  });
}

const mediaType = (h) => String(h['content-type'] ?? '').split(';')[0].trim().toLowerCase();
const isHtml = (h) => mediaType(h) === 'text/html';

// Comments hold no element, so they are blanked to spaces of the same length, keeping every index.
const uncommented = (html) => html.replace(/<!--[\s\S]*?(?:-->|$)/g, (c) => ' '.repeat(c.length));

// Each tag once, attributes read from it: linear in the page. A script's or style's content is skipped,
// so markup inside a script's strings is not taken for the page's own.
function tags(html) {
  const out = [];
  const lower = html.toLowerCase();
  const re = /<([a-zA-Z][a-zA-Z0-9-]{0,40})((?:[^>"']|"[^"]*"|'[^']*'){0,4000})>/g;
  let m;
  while ((m = re.exec(html)) && out.length < 20_000) {
    const attrs = Object.create(null);
    const ar = /([^\s=/>"']{1,80})(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>"']+))?/g;
    let x;
    while ((x = ar.exec(m[2]))) {
      const name = x[1].toLowerCase();
      if (!(name in attrs)) attrs[name] = x[2] === undefined ? '' : x[2].replace(/^["']|["']$/g, '');
    }
    const name = m[1].toLowerCase();
    const end = re.lastIndex;
    let close = end;
    if (name === 'script' || name === 'style') {
      close = lower.indexOf(`</${name}`, end);
      if (close < 0) close = html.length;
      re.lastIndex = close;
    }
    out.push({ name, attrs, end, content: html.slice(end, close) });
  }
  return out;
}

const JS_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript', 'application/ecmascript', 'text/ecmascript']);

// What a page uses that a Content-Security-Policy governs: inline scripts and styles, inline event
// handlers and style attributes, and the scripts and stylesheets it loads.
function pageItems(html, base) {
  const items = [];
  const all = tags(uncommented(html));
  const resolve = (u) => {
    try { return new URL(u, base); } catch { return null; }
  };
  for (const t of all) {
    if (items.length >= MAX_ITEMS) break;
    for (const [name, value] of Object.entries(t.attrs)) {
      if (/^on[a-z]+$/.test(name)) items.push({ kind: 'event handler', text: value });
      else if (name === 'style') items.push({ kind: 'style attribute', text: value });
    }
    if (t.name === 'script') {
      const type = (t.attrs.type ?? '').trim().toLowerCase();
      if (!JS_TYPES.has(type)) continue;
      if ('src' in t.attrs) {
        const url = resolve(t.attrs.src);
        if (url) items.push({ kind: 'script', url, nonce: t.attrs.nonce });
      } else items.push({ kind: 'inline script', text: t.content, nonce: t.attrs.nonce });
    } else if (t.name === 'style') items.push({ kind: 'inline style', text: t.content, nonce: t.attrs.nonce });
    else if (t.name === 'link' && /(^|\s)stylesheet(\s|$)/i.test(t.attrs.rel ?? '') && t.attrs.href) {
      const url = resolve(t.attrs.href);
      if (url) items.push({ kind: 'stylesheet', url, nonce: t.attrs.nonce });
    }
  }
  return items;
}

// Every policy that applies: each header field, each comma-separated policy in it, and any meta tag.
function policies(headers, html) {
  const fields = [headers['content-security-policy']].flat().filter(Boolean).flatMap((v) => String(v).split(','));
  for (const t of tags(uncommented(html))) if (t.name === 'meta' && (t.attrs['http-equiv'] ?? '').toLowerCase() === 'content-security-policy' && t.attrs.content) fields.push(t.attrs.content);
  return fields.map((p) => {
    const d = new Map();
    for (const part of p.split(';')) {
      const [name, ...sources] = part.trim().split(/\s+/);
      if (name && !d.has(name.toLowerCase())) d.set(name.toLowerCase(), sources);
    }
    return d;
  }).filter((d) => d.size);
}

const FALLBACK = {
  'inline script': ['script-src-elem', 'script-src', 'default-src'],
  script: ['script-src-elem', 'script-src', 'default-src'],
  'event handler': ['script-src-attr', 'script-src', 'default-src'],
  'inline style': ['style-src-elem', 'style-src', 'default-src'],
  stylesheet: ['style-src-elem', 'style-src', 'default-src'],
  'style attribute': ['style-src-attr', 'style-src', 'default-src'],
};
const SCRIPT_KINDS = new Set(['inline script', 'script', 'event handler']);
const hashes = (text) => ['sha256', 'sha384', 'sha512'].map((alg) => `'${alg}-${createHash(alg).update(text, 'utf8').digest('base64')}'`);

const DEFAULT_PORT = { 'http:': '80', 'https:': '443', 'ws:': '80', 'wss:': '443' };
function urlMatches(source, url, page) {
  const s = source.toLowerCase();
  if (s === "'self'") return url.origin === page.origin || (page.protocol === 'http:' && url.protocol === 'https:' && url.host === page.host);
  if (s === '*') return ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) || url.protocol === page.protocol;
  if (/^[a-z][a-z0-9+.-]*:$/.test(s)) return url.protocol === s || (s === 'http:' && url.protocol === 'https:');
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*|(?:\*\.)?[a-z0-9.-]+)(?::(\*|\d+))?(\/[^?#]*)?$/.exec(s);
  if (!m) return false;
  const [, scheme, host, srcPort, path] = m;
  if (scheme ? !(url.protocol === `${scheme}:` || (scheme === 'http' && url.protocol === 'https:')) : !(url.protocol === page.protocol || (page.protocol === 'http:' && url.protocol === 'https:'))) return false;
  const hn = url.hostname.toLowerCase();
  if (host === '*') {
    // A lone * host with a scheme matches any host.
  } else if (host.startsWith('*.')) {
    if (!hn.endsWith(host.slice(1))) return false;
  } else if (hn !== host) return false;
  const wanted = srcPort ?? DEFAULT_PORT[scheme ? `${scheme}:` : url.protocol];
  if (wanted !== '*' && (url.port || DEFAULT_PORT[url.protocol]) !== wanted) return false;
  if (path) return path.endsWith('/') ? url.pathname.startsWith(path) : url.pathname === path;
  return true;
}

// Whether one policy lets one item run: the directive that governs it, or none when nothing does.
function blockedBy(policy, item, page) {
  const directive = FALLBACK[item.kind].find((d) => policy.has(d));
  if (!directive) return null;
  const sources = policy.get(directive);
  const lower = sources.map((s) => s.toLowerCase());
  const nonces = sources.filter((s) => /^'nonce-/i.test(s)).map((s) => s.slice(7, -1));
  const hashList = lower.filter((s) => /^'sha(256|384|512)-/.test(s));
  const dynamic = SCRIPT_KINDS.has(item.kind) && lower.includes("'strict-dynamic'");
  // 'unsafe-inline' is ignored when a nonce or a hash is listed, and for scripts under 'strict-dynamic'.
  const inline = lower.includes("'unsafe-inline'") && !nonces.length && !hashList.length && !dynamic;
  const nonceOk = item.nonce !== undefined && item.nonce !== '' && nonces.includes(item.nonce);
  const hashOk = item.text !== undefined && hashes(item.text).some((h) => sources.includes(h));
  let ok;
  if (item.kind === 'inline script' || item.kind === 'inline style') ok = nonceOk || hashOk || inline;
  else if (item.kind === 'event handler' || item.kind === 'style attribute') ok = inline || (lower.includes("'unsafe-hashes'") && hashOk);
  else ok = nonceOk || (!dynamic && sources.some((s) => urlMatches(s, item.url, page)));
  return ok ? null : directive;
}

const itemDigest = (item) => digest(`${item.kind}\u0000${item.url ? item.url.href : item.text}`);

function blockedItems(res, page) {
  const html = res.text;
  const ps = policies(res.headers, html);
  if (!ps.length) return [];
  const out = [];
  for (const item of pageItems(html, page)) {
    const directive = ps.map((p) => blockedBy(p, item, page)).find(Boolean);
    if (directive) out.push({ kind: item.kind, directive, digest: itemDigest(item) });
  }
  return out;
}

const SCRIPT_TYPES = new Set(['text/javascript', 'application/javascript', 'application/x-javascript', 'text/ecmascript', 'application/ecmascript']);
const fileOk = (kind, res) => !!res && res.status === 200 && (kind === 'script' ? SCRIPT_TYPES.has(mediaType(res.headers)) : mediaType(res.headers) === 'text/css');
const ORIGINS = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

// The scripts and stylesheets a page loads from its own origin, each once, as the path the browser asks for.
function ownFiles(res, path) {
  const out = new Map();
  const origins = ORIGINS();
  for (const x of pageItems(res.text, new URL(`http://127.0.0.1:${port}${path}`))) {
    if ((x.kind !== 'script' && x.kind !== 'stylesheet') || x.url.protocol !== 'http:' || !origins.has(x.url.host)) continue;
    const p = `${x.url.pathname}${x.url.search}`;
    if (!/^\/[\x21-\x7e]{0,400}$/.test(p)) continue;
    out.set(`${x.kind} ${p}`, { kind: x.kind, path: p });
    if (out.size >= MAX_FILES_PER_PAGE) break;
  }
  return [...out.values()];
}
const fetchFile = (f) => (fileBudget-- > 0 ? send({ method: 'GET', path: f.path }) : Promise.resolve(undefined));

// One answer reduced to what can be compared without its text.
function shape(r, res) {
  const f = { status: res.status, type: digest(mediaType(res.headers)), body: res.text.trim().length > 0 };
  if (res.status >= 300 && res.status < 400 && res.headers.location) {
    try { f.location = digest(new URL(res.headers.location, `http://127.0.0.1:${port}${r.path}`).pathname); } catch { f.location = digest(''); }
  }
  if (/json/.test(mediaType(res.headers))) {
    try {
      const j = JSON.parse(res.text);
      f.keys = digest(Array.isArray(j) ? '[array]' : j && typeof j === 'object' ? Object.keys(j).sort().join('\u0000') : `[${typeof j}]`);
    } catch { f.keys = digest('[not json]'); }
  }
  if (isHtml(res.headers)) {
    const all = tags(uncommented(res.text));
    const t = /<title\b[^>]{0,400}>([^<]{0,2000})<\/title/i.exec(res.text);
    f.title = digest(t ? t[1].replace(/\s+/g, ' ').trim() : '');
    f.forms = all.filter((x) => x.name === 'form').length;
    f.scripts = all.filter((x) => x.name === 'script').length;
    f.links = all.filter((x) => x.name === 'a' && 'href' in x.attrs).length;
    f.blocked = blockedItems(res, new URL(`http://127.0.0.1:${port}${r.path}`)).map((x) => x.digest).sort();
  }
  const names = [res.headers['set-cookie'] ?? []].flat().map((c) => String(c).split('=')[0].trim()).filter(Boolean);
  if (names.length) f.cookies = [...new Set(names.map(digest))].sort();
  return f;
}

const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
// An ordinary answer that shows nothing works: missing, refused for load, or an error.
const unusable = (s) => s === 404 || s === 405 || s === 429 || s >= 500;

async function baseline(requests) {
  const out = {};
  for (const r of requests.slice(0, MAX_REQUESTS)) {
    const one = await send(r);
    const two = await send(r);
    if (!one || !two) { out[keyOf(r)] = { none: 'unreachable' }; continue; }
    if (one.status !== two.status) { out[keyOf(r)] = { none: 'unsteady', status: [one.status, two.status] }; continue; }
    if (unusable(one.status)) { out[keyOf(r)] = { none: 'status', status: [one.status] }; continue; }
    const x = shape(r, one);
    const y = shape(r, two);
    const kept = {};
    // Only what was the same both times, so content that changes on its own never fails a fix.
    for (const k of Object.keys(x)) if (k === 'blocked' ? Array.isArray(y.blocked) : same(x[k], y[k])) kept[k] = k === 'blocked' ? [...new Set([...x.blocked, ...y.blocked])].sort() : x[k];
    // The page's own files, each asked twice; one that failed either time is excused after a fix. A file
    // the budget left unasked is excused too, since nothing showed it worked.
    if (isHtml(one.headers) && isHtml(two.headers)) {
      const failing = [];
      const files = new Map([...ownFiles(one, r.path), ...ownFiles(two, r.path)].map((f) => [`${f.kind} ${f.path}`, f]));
      for (const [key, f] of files) {
        const a1 = await fetchFile(f);
        const a2 = a1 === undefined ? undefined : await fetchFile(f);
        if (!fileOk(f.kind, a1) || !fileOk(f.kind, a2)) failing.push(digest(key));
      }
      kept.failing = failing.sort();
    }
    out[keyOf(r)] = kept;
  }
  return out;
}

async function compare(requests, base) {
  const out = {};
  for (const r of requests.slice(0, MAX_REQUESTS)) {
    const was = base?.[keyOf(r)];
    if (!was || typeof was !== 'object' || 'none' in was) continue;
    const res = await send(r);
    if (!res) { out[keyOf(r)] = { unreachable: true }; continue; }
    const now = shape(r, res);
    const changed = [];
    if (now.status !== was.status) changed.push('status');
    for (const k of ['type', 'location', 'keys', 'title', 'forms', 'scripts', 'links', 'body']) if (k in was && !same(was[k], now[k])) changed.push(k);
    if (was.cookies && !was.cookies.every((c) => (now.cookies ?? []).includes(c))) changed.push('cookies');
    const blocked = [];
    if (Array.isArray(was.blocked) && isHtml(res.headers)) {
      const before = new Set(was.blocked);
      for (const x of blockedItems(res, new URL(`http://127.0.0.1:${port}${r.path}`))) {
        if (before.has(x.digest) || blocked.some((y) => y.kind === x.kind && y.directive === x.directive)) continue;
        blocked.push({ kind: x.kind, directive: x.directive });
      }
    }
    const files = [];
    if (Array.isArray(was.failing) && isHtml(res.headers)) {
      const excused = new Set(was.failing);
      for (const f of ownFiles(res, r.path)) {
        if (excused.has(digest(`${f.kind} ${f.path}`))) continue;
        const a = await fetchFile(f);
        if (a === undefined) break;
        if (fileOk(f.kind, a)) continue;
        const bad = { kind: f.kind, status: a ? a.status : 0, type: !!a && fileOk(f.kind, { ...a, status: 200 }) };
        if (!files.some((y) => same(y, bad))) files.push(bad);
        if (files.length >= 10) break;
      }
    }
    out[keyOf(r)] = { status: [was.status, now.status], changed, ...(blocked.length ? { blocked } : {}), ...(files.length ? { files } : {}) };
  }
  return out;
}

// GET pages with no parameter that the probe's own findings name, for the headers it reads on them; not the
// files a served-dotfiles finding names, which its fix is meant to stop serving.
function pagesIn(reportFile, have) {
  if (!existsSync(reportFile)) return [];
  let report;
  try { report = JSON.parse(readFileSync(reportFile, 'utf8')); } catch { return []; }
  const out = [];
  for (const f of Array.isArray(report?.findings) ? report.findings : []) {
    if (f?.check === 'served-dotfiles') continue;
    for (const e of Array.isArray(f?.where?.endpoints) ? f.where.endpoints : []) {
      if (e?.method !== 'GET' || typeof e.route !== 'string' || !/^\/[\x21-\x7e]{0,200}$/.test(e.route) || /[:*?#]/.test(e.route)) continue;
      const r = { method: 'GET', path: e.route };
      if (!have.has(keyOf(r)) && !out.some((x) => keyOf(x) === keyOf(r))) out.push(r);
    }
  }
  return out;
}

const requests = Array.isArray(control.requests) ? control.requests : [];
let result;
if (mode === 'baseline') result = { format: 'trimates-control/1', mode, answers: await baseline(requests) };
else if (mode === 'more') {
  const had = JSON.parse(readFileSync(b, 'utf8'));
  const more = await baseline(pagesIn(a, new Set(Object.keys(had.answers))).slice(0, Math.max(0, MAX_REQUESTS - Object.keys(had.answers).length)));
  result = { ...had, answers: { ...had.answers, ...more } };
} else if (mode === 'compare') result = { format: 'trimates-control/1', mode, answers: await compare(requests, control.baseline) };
else {
  console.error('control: unknown mode');
  process.exit(2);
}
writeFileSync(mode === 'more' ? b : a, JSON.stringify(result));
