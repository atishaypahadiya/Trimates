// Trimates' positive control, run inside the VM as the probe's user against the app on loopback. A fix
// holds only when the routes it touched still answer an ordinary request as they did before it, so this
// sends each route of the recipe's control an ordinary request and reduces each answer to its shape.
//
//   node control.mjs baseline <recipe> <out>           each request twice, before the probe
//   node control.mjs more <recipe> <report> <out>      then the plain pages the probe's findings name, twice
//   node control.mjs compare <recipe> <out>            each request once, against the recipe's baseline
//   node control.mjs sizes <recipe> <out>              then what the start page's files weigh, asked compressed
//
// A page's own scripts and stylesheets, those it loads from its own origin, are requested too, each once a
// pass however many pages load it: after a fix each must answer 200 with a script's or a stylesheet's type,
// unless it already failed before. Files the limit or the time left unasked are counted apart.
//
// Every request has a total deadline, and every pass one well inside guest.sh's 300 seconds. Results are
// written as they come, so a control stopped from outside keeps what it saw: a baseline counts the routes it
// did not reach, and a comparison leaves them out, which the host reads as not checked.
//
// What the app sends never leaves the VM as text: a baseline keeps statuses, counts and salted digests,
// and a comparison says only which feature changed, the statuses, the kind of item a new
// Content-Security-Policy blocks with the directive that blocks it, and the kind, status and whether the
// type was right of a page's own file that fails.
//
// The recipe's control may list what the app's own code loads from other origins, read on the Mac: a script
// added when a form is focused never shows in the page. Each page's policy is checked against every one of
// them, and a comparison names a newly blocked one only by its position in that list.

import { request } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';

const MAX_BODY = 1024 * 1024;
const MAX_REQUESTS = 60;
const MAX_ITEMS = 400;
const MAX_FILES_PER_PAGE = 20;
let fileBudget = 120;
// The tests shorten these; nothing can lengthen them.
const shorter = (name, max) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : max;
};
const REQUEST_MS = shorter('TRIMATES_CONTROL_REQUEST_MS', 10_000);
const PASS_MS = shorter('TRIMATES_CONTROL_PASS_MS', 200_000);
const started = Date.now();
const timeLeft = () => Date.now() - started < PASS_MS;

const [mode, recipeFile, a, b] = process.argv.slice(2);
const recipe = JSON.parse(readFileSync(recipeFile, 'utf8'));
const control = recipe.control ?? {};
// Where the app answered, which start.mjs found; the recipe's port when an older guest wrote no url.
const at = typeof recipe.url === 'string' && recipe.url ? new URL(recipe.url) : undefined;
const port = at ? Number(at.port) : recipe.port;
const host = at ? at.hostname.replace(/^\[|\]$/g, '') : '127.0.0.1';
const salt = typeof control.salt === 'string' ? control.salt : '';
const digest = (v) => createHash('sha256').update(`${salt}\u0000${v}`).digest('hex').slice(0, 16);
const keyOf = (r) => `${r.method} ${r.path}`;

// One answer, or null when none came whole within the deadline. An event stream never ends, so its status
// and type are all that is read of it.
function send(r) {
  return new Promise((done) => {
    let over = false;
    const finish = (v) => {
      if (over) return;
      over = true;
      clearTimeout(deadline);
      done(v);
    };
    const body = r.body === undefined ? null : Buffer.from(JSON.stringify(r.body));
    const headers = { host: `${host === '::1' ? 'localhost' : host}:${port}`, 'user-agent': 'trimates-control', accept: 'application/json, text/html;q=0.9, */*;q=0.1' };
    if (body) Object.assign(headers, { 'content-type': 'application/json', 'content-length': String(body.length) });
    const req = request({ host, port, method: r.method, path: r.path, headers, agent: false, timeout: REQUEST_MS }, (res) => {
      if (mediaType(res.headers) === 'text/event-stream') {
        finish({ status: res.statusCode, headers: res.headers, text: '', stream: true });
        req.destroy();
        return;
      }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        if (size >= MAX_BODY) return;
        chunks.push(c.subarray(0, MAX_BODY - size));
        size += c.length;
      });
      res.on('end', () => finish({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', () => finish(null));
    });
    const deadline = setTimeout(() => {
      finish(null);
      req.destroy();
    }, REQUEST_MS);
    req.on('timeout', () => req.destroy());
    req.on('error', () => finish(null));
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
// path: for an address the reader gave without its path, the path's digests, of each folder on the way and, last, of
// the whole (addresses.mjs).
const pathDigest = (host, path) => createHash('sha256').update(`${host}${path}`).digest('hex').slice(0, 16);
function urlMatches(source, url, page, path) {
  const s = source.toLowerCase();
  if (s === "'self'") return url.origin === page.origin || (page.protocol === 'http:' && url.protocol === 'https:' && url.host === page.host);
  if (s === '*') return ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) || url.protocol === page.protocol;
  if (/^[a-z][a-z0-9+.-]*:$/.test(s)) return url.protocol === s || (s === 'http:' && url.protocol === 'https:');
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*|(?:\*\.)?[a-z0-9.-]+)(?::(\*|\d+))?(\/[^?#]*)?$/.exec(s);
  if (!m) return false;
  const [, scheme, host, srcPort] = m;
  // A path's case counts, unlike the rest.
  const named = m[4] && source.slice(-m[4].length);
  if (scheme ? !(url.protocol === `${scheme}:` || (scheme === 'http' && url.protocol === 'https:')) : !(url.protocol === page.protocol || (page.protocol === 'http:' && url.protocol === 'https:'))) return false;
  const hn = url.hostname.toLowerCase();
  if (host === '*') {
    // A lone * host with a scheme matches any host.
  } else if (host.startsWith('*.')) {
    if (!hn.endsWith(host.slice(1))) return false;
  } else if (hn !== host) return false;
  const wanted = srcPort ?? DEFAULT_PORT[scheme ? `${scheme}:` : url.protocol];
  if (wanted !== '*' && (url.port || DEFAULT_PORT[url.protocol]) !== wanted) return false;
  if (named && path) return named.endsWith('/') ? path.includes(pathDigest(url.host, named)) : path.at(-1) === pathDigest(url.host, named);
  if (named) return named.endsWith('/') ? url.pathname.startsWith(named) : url.pathname === named;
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

// The directives that govern each kind of load the app's code makes, most specific first.
const CODE_FALLBACK = {
  script: ['script-src-elem', 'script-src', 'default-src'],
  style: ['style-src-elem', 'style-src', 'default-src'],
  worker: ['worker-src', 'child-src', 'script-src', 'default-src'],
  frame: ['frame-src', 'child-src', 'default-src'],
  connect: ['connect-src', 'default-src'],
  img: ['img-src', 'default-src'],
  font: ['font-src', 'default-src'],
};
const MAX_LOADS = 2000;
// By position, kept even when unreadable, so an index means the same load on the Mac and here.
const codeLoads = (Array.isArray(control.loads) ? control.loads : []).slice(0, MAX_LOADS).map((l) => {
  const kind = Object.hasOwn(CODE_FALLBACK, l?.kind) || l?.kind === 'any' ? l.kind : null;
  const tag = kind === 'script' && l?.tag === true ? { tag: true } : {};
  if (typeof l?.url !== 'string') return { kind, ...tag };
  try {
    const url = new URL(l.url);
    const path = Array.isArray(l.path) && l.path.length && l.path.every((d) => typeof d === 'string') ? { path: l.path } : {};
    return ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) ? { kind, url, ...path, ...tag } : { kind: null };
  } catch {
    return { kind: null };
  }
});

// The directive that stops one of the code's loads under one policy, or none. A script the page's trusted
// code adds passes under 'strict-dynamic'; an address the code builds passes only where any address would.
// An address whose use is not known is stopped when the policy would stop it as any kind of load.
function loadBlockedBy(policy, load, page) {
  // A browser starts a worker only from the page's own origin, whatever the policy says, so an outside address
  // is never tried as one.
  if (load.kind === 'worker' && load.url && load.url.origin !== new URL(page).origin) return null;
  if (load.kind === 'any') {
    for (const kind of Object.keys(CODE_FALLBACK).filter((k) => k !== 'worker' || !load.url || load.url.origin === new URL(page).origin)) {
      const d = loadBlockedBy(policy, { ...load, kind }, page);
      if (d) return d;
    }
    return null;
  }
  const directive = CODE_FALLBACK[load.kind].find((d) => policy.has(d));
  if (!directive) return null;
  const sources = policy.get(directive);
  const lower = sources.map((s) => s.toLowerCase());
  // 'strict-dynamic' lets through what a trusted script adds, and blocks a tag in the markup that has no nonce or
  // hash, which Trimates cannot see from the code: so a tag is said to be blocked, for the person to check.
  if (load.kind === 'script' && lower.includes("'strict-dynamic'")) return load.tag ? directive : null;
  if (!load.url) return lower.includes('*') || lower.includes('https:') ? null : directive;
  return sources.some((s) => urlMatches(s, load.url, page, load.path)) ? null : directive;
}

// What the code does that a policy forbids with no address, by position as the Mac numbers them.
const USE_FALLBACK = {
  eval: ['script-src', 'default-src'],
  function: ['script-src', 'default-src'],
  'string-timer': ['script-src', 'default-src'],
  'inline-handler': ['script-src-attr', 'script-src', 'default-src'],
  'javascript-url': ['script-src-elem', 'script-src', 'default-src'],
  'style-attr': ['style-src-attr', 'style-src', 'default-src'],
  'blob-worker': ['worker-src', 'child-src', 'script-src', 'default-src'],
  'data-worker': ['worker-src', 'child-src', 'script-src', 'default-src'],
};
const MAX_USES = 100;
const codeUses = (Array.isArray(control.uses) ? control.uses : []).slice(0, MAX_USES).map((u) => (Object.hasOwn(USE_FALLBACK, u?.what) ? u.what : null));

// The directive of one policy that forbids one use, or none. Code from strings needs 'unsafe-eval'
// ('wasm-unsafe-eval' allows WebAssembly alone); an inline handler, a javascript: link or a style attribute needs
// 'unsafe-inline', which a nonce, a hash or 'strict-dynamic' turns off; a worker needs its scheme listed.
function useForbiddenBy(policy, what) {
  const directive = USE_FALLBACK[what].find((d) => policy.has(d));
  if (!directive) return null;
  const lower = policy.get(directive).map((s) => s.toLowerCase());
  if (what === 'eval' || what === 'function' || what === 'string-timer') return lower.includes("'unsafe-eval'") ? null : directive;
  if (what === 'blob-worker') return lower.includes('blob:') ? null : directive;
  if (what === 'data-worker') return lower.includes('data:') ? null : directive;
  const turnedOff = lower.some((s) => /^'(?:nonce-|sha(?:256|384|512)-)/.test(s)) || (what !== 'style-attr' && lower.includes("'strict-dynamic'"));
  return lower.includes("'unsafe-inline'") && !turnedOff ? null : directive;
}

function forbiddenUses(res) {
  const ps = policies(res.headers, res.text);
  if (!ps.length) return [];
  const out = [];
  codeUses.forEach((what, index) => {
    if (!what) return;
    const directive = ps.map((p) => useForbiddenBy(p, what)).find(Boolean);
    if (directive) out.push({ index, directive });
  });
  return out;
}

// A source that lets any host through: a lone *, a whole scheme, or a * host with any scheme, port or path.
const ANY_HOST = /^(?:\*|https?:|wss?:|(?:[a-z][a-z0-9+.-]*:\/\/)?\*(?::(?:\*|\d+))?(?:\/[^?#]*)?)$/;
// What a page's policies allow of scripts that a policy is meant to stop, each as a fixed word: code from strings,
// inline script, inline handlers, scripts from data:, from blob: or from any host, and a kind of script no
// directive governs. Each is read from the directive that governs it, as a browser reads it, and the policies are
// enforced together, so one is allowed only when every policy allows it; one that governs nothing allows all.
// Compared before and after a fix, so a fix that loosens what was there is said; with no policy before, all of
// what the new one allows is new.
function loosenings(res) {
  const ps = policies(res.headers, res.text);
  if (!ps.length) return [];
  const inline = (l) => l.includes("'unsafe-inline'") && !l.some((s) => /^'(?:nonce-|sha(?:256|384|512)-)/.test(s) || s === "'strict-dynamic'");
  const each = ps.map((p) => {
    const of = (chain) => { const d = chain.find((x) => p.has(x)); return d ? p.get(d).map((s) => s.toLowerCase()) : null; };
    const strings = of(['script-src', 'default-src']);
    const elem = of(FALLBACK.script);
    const attr = of(FALLBACK['event handler']);
    const allows = new Set();
    if (!strings || !elem || !attr) allows.add('no-script-src');
    if (!strings || strings.includes("'unsafe-eval'")) allows.add('unsafe-eval');
    if (!elem || inline(elem)) allows.add('unsafe-inline');
    if (!attr || inline(attr)) allows.add('unsafe-inline-attr');
    if (!elem || elem.includes('data:')) allows.add('data-script');
    if (!elem || elem.includes('blob:')) allows.add('blob-script');
    if (!elem || elem.some((s) => ANY_HOST.test(s))) allows.add('wildcard-script');
    return allows;
  });
  return [...each[0]].filter((x) => each.every((a) => a.has(x))).sort();
}

function blockedLoads(res, page) {
  const ps = policies(res.headers, res.text);
  if (!ps.length) return [];
  const out = [];
  codeLoads.forEach((load, index) => {
    if (!load.kind) return;
    const directive = ps.map((p) => loadBlockedBy(p, load, page)).find(Boolean);
    if (directive) out.push({ index, directive });
  });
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
    const key = `${x.kind} ${p}`;
    // Past the most a page has asked for, a file is still listed, so it is counted as not checked.
    if (!out.has(key)) out.set(key, { kind: x.kind, path: p, ...(out.size >= MAX_FILES_PER_PAGE ? { past: true } : {}) });
  }
  return [...out.values()];
}
// Each file's answers, asked once a pass and shared by every page that loads it: undefined when the limit or
// the time left it unasked. A file that gave no answer the first time is not asked again.
const fileAnswers = new Map();
function filesAt(path, times) {
  if (!fileAnswers.has(path)) {
    if (fileBudget <= 0 || !timeLeft()) return Promise.resolve(undefined);
    fileBudget--;
    fileAnswers.set(path, (async () => {
      const one = await send({ method: 'GET', path });
      return times === 2 && one ? [one, await send({ method: 'GET', path })] : [one];
    })());
  }
  return fileAnswers.get(path);
}

// The most items in one list anywhere in a JSON answer.
function rowsIn(j) {
  let most = 0;
  for (const left = [j]; left.length;) {
    const v = left.pop();
    if (!v || typeof v !== 'object') continue;
    if (Array.isArray(v)) most = Math.max(most, v.length);
    for (const x of Object.values(v)) left.push(x);
  }
  return most;
}

// What a page says to its reader: its words and where its links lead. A build names its files and scripts anew each time.
function saysOf(html) {
  const plain = uncommented(html);
  const words = plain.replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return JSON.stringify([words, tags(plain).filter((x) => x.name === 'a' && 'href' in x.attrs).map((x) => x.attrs.href)]);
}

// One answer reduced to what can be compared without its text.
function shape(r, res) {
  // whole: the body's digest, never compared, so two paths a dev server answers with the same page count once.
  const f = { status: res.status, type: digest(mediaType(res.headers)), ...(res.stream ? {} : { body: res.text.trim().length > 0, whole: digest(res.text), values: digest(isHtml(res.headers) ? saysOf(res.text) : res.text) }) };
  if (res.status >= 300 && res.status < 400 && res.headers.location) {
    try { f.location = digest(new URL(res.headers.location, `http://127.0.0.1:${port}${r.path}`).pathname); } catch { f.location = digest(''); }
  }
  if (/json/.test(mediaType(res.headers))) {
    try {
      const j = JSON.parse(res.text);
      f.rows = Math.min(rowsIn(j), 1000);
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
    if (codeLoads.length) f.loads = blockedLoads(res, new URL(`http://127.0.0.1:${port}${r.path}`)).map((x) => x.index);
    if (codeUses.length) f.uses = forbiddenUses(res).map((x) => x.index);
    f.loose = loosenings(res);
    f.policy = policies(res.headers, res.text).length > 0;
  }
  const names = [res.headers['set-cookie'] ?? []].flat().map((c) => String(c).split('=')[0].trim()).filter(Boolean);
  if (names.length) f.cookies = [...new Set(names.map(digest))].sort();
  return f;
}

const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
// An ordinary answer that shows nothing works: missing, refused for load, or an error.
const unusable = (s) => s === 404 || s === 405 || s === 429 || s >= 500;

// The routes in order, each written as soon as it is known; those the time did not reach stay unreached.
async function baseline(requests, out) {
  for (const r of requests) out[keyOf(r)] = { none: 'unreached' };
  save();
  for (const r of requests) {
    if (!timeLeft()) break;
    out[keyOf(r)] = await baselineOf(r);
    save();
  }
}

async function baselineOf(r) {
  const one = await send(r);
  const two = one ? await send(r) : null;
  if (!one || !two) return { none: 'unreachable' };
  if (one.status !== two.status) return { none: 'unsteady', status: [one.status, two.status] };
  if (unusable(one.status)) return { none: 'status', status: [one.status] };
  const x = shape(r, one);
  const y = shape(r, two);
  const kept = {};
  // Only what was the same both times, so content that changes on its own never fails a fix.
  const either = new Set(['blocked', 'loads', 'uses', 'loose']);
  for (const k of Object.keys(x)) if (either.has(k) ? Array.isArray(y[k]) : same(x[k], y[k])) kept[k] = either.has(k) ? [...new Set([...x[k], ...y[k]])].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0)) : x[k];
  // The page's own files, each asked twice; one that failed either time is excused after a fix. One the
  // limit or the time left unasked is listed apart: nothing showed it worked, so it cannot be checked.
  if (isHtml(one.headers) && isHtml(two.headers)) {
    const failing = [];
    const unchecked = [];
    const files = new Map([...ownFiles(one, r.path), ...ownFiles(two, r.path)].map((f) => [`${f.kind} ${f.path}`, f]));
    for (const [key, f] of files) {
      const got = f.past ? undefined : await filesAt(f.path, 2);
      if (got === undefined) unchecked.push(digest(key));
      else if (!got.every((x) => fileOk(f.kind, x)) || got.length < 2) failing.push(digest(key));
    }
    kept.failing = failing.sort();
    if (unchecked.length) kept.unchecked = unchecked.sort();
  }
  return kept;
}

// Each of a comparison's files in one count, however many pages load it: checked, failed before the fix,
// or never checked.
const fileCount = { checked: new Set(), before: new Set(), unchecked: new Set() };

// Whether the comparison reached every route it had a baseline for.
async function compare(requests, base, out) {
  save();
  for (const r of requests) {
    const was = base?.[keyOf(r)];
    if (!was || typeof was !== 'object' || 'none' in was) continue;
    if (!timeLeft()) return false;
    out[keyOf(r)] = await compareOf(r, was);
    save();
  }
  return true;
}

async function compareOf(r, was) {
  const res = await send(r);
  if (!res) return { unreachable: true };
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
  const loads = [];
  // A page with no record of the code's loads before the fix cannot be compared on them: said, never skipped.
  const unloaded = codeLoads.length > 0 && Array.isArray(was.blocked) && !Array.isArray(was.loads) && isHtml(res.headers);
  // The same for what the code does with no address.
  // A policy taken away from a page that had one, and a page whose baseline recorded none of this, are said too.
  const loosened = !isHtml(res.headers) ? [] : Array.isArray(was.loose) ? loosenings(res).filter((x) => !was.loose.includes(x)) : Array.isArray(was.blocked) ? ['not-compared'] : [];
  if (was.policy === true && isHtml(res.headers) && !policies(res.headers, res.text).length) loosened.push('no-policy');
  const uses = [];
  const unused = codeUses.length > 0 && Array.isArray(was.blocked) && !Array.isArray(was.uses) && isHtml(res.headers);
  if (Array.isArray(was.uses) && isHtml(res.headers)) {
    const before = new Set(was.uses);
    for (const x of forbiddenUses(res)) if (!before.has(x.index) && uses.length < MAX_USES) uses.push(x);
  }
  if (Array.isArray(was.loads) && isHtml(res.headers)) {
    const before = new Set(was.loads);
    for (const x of blockedLoads(res, new URL(`http://127.0.0.1:${port}${r.path}`))) if (!before.has(x.index) && loads.length < MAX_LOADS) loads.push(x);
  }
  const files = [];
  if (Array.isArray(was.failing) && isHtml(res.headers)) {
    const excused = new Set(was.failing);
    const unknown = new Set(Array.isArray(was.unchecked) ? was.unchecked : []);
    for (const f of ownFiles(res, r.path)) {
      const key = `${f.kind} ${f.path}`;
      if (excused.has(digest(key))) { fileCount.before.add(key); continue; }
      if (unknown.has(digest(key))) { fileCount.unchecked.add(key); continue; }
      const got = f.past ? undefined : await filesAt(f.path, 1);
      if (got === undefined) { fileCount.unchecked.add(key); continue; }
      fileCount.checked.add(key);
      const [a] = got;
      if (fileOk(f.kind, a)) continue;
      const bad = { kind: f.kind, status: a ? a.status : 0, type: !!a && fileOk(f.kind, { ...a, status: 200 }) };
      if (files.length < 10 && !files.some((y) => same(y, bad))) files.push(bad);
    }
  }
  return { status: [was.status, now.status], changed, ...('values' in was ? { values: same(was.values, now.values) ? 'same' : 'other' } : {}), ...(blocked.length ? { blocked } : {}), ...(loads.length ? { loads } : {}), ...(unloaded ? { unloaded: true } : {}), ...(uses.length ? { uses } : {}), ...(unused ? { unused: true } : {}), ...(loosened.length ? { loosened } : {}), ...(files.length ? { files } : {}) };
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

const requests = (Array.isArray(control.requests) ? control.requests : []).slice(0, MAX_REQUESTS);
const outFile = mode === 'more' ? b : a;
let result;
// Whole or not at all: a reader never sees half a file, only the last whole one.
function save() {
  writeFileSync(`${outFile}.part`, JSON.stringify(result));
  renameSync(`${outFile}.part`, outFile);
}
if (mode === 'baseline') {
  result = { format: 'trimates-control/1', mode, answers: {} };
  await baseline(requests, result.answers);
} else if (mode === 'more') {
  result = JSON.parse(readFileSync(b, 'utf8'));
  await baseline(pagesIn(a, new Set(Object.keys(result.answers))).slice(0, Math.max(0, MAX_REQUESTS - Object.keys(result.answers).length)), result.answers);
} else if (mode === 'sizes') {
  // As a browser asks: the requests above take no compressed answer, since they compare what it says.
  result = JSON.parse(readFileSync(a, 'utf8'));
  const { pageFiles } = await import('./count.mjs');
  const { files, whole } = await pageFiles(`http://${host.includes(':') ? `[${host}]` : host}:${port}`, {}, Date.now() + Math.min(PASS_MS, 60_000), 100);
  // A file left out in both copies would leave two sums that look like the whole page.
  if (whole && files.every((f) => f.text)) {
    result.sizes = files.map((f) => ({ file: digest(f.path), bytes: f.bytes, packed: f.packed }));
    save();
  }
} else if (mode === 'compare') {
  result = { format: 'trimates-control/1', mode, answers: {} };
  // Counted only once every route was asked, so a comparison cut short claims nothing of the files.
  if (await compare(requests, control.baseline, result.answers)) {
    const { checked } = fileCount;
    const before = [...fileCount.before].filter((k) => !checked.has(k));
    const unchecked = [...fileCount.unchecked].filter((k) => !checked.has(k) && !fileCount.before.has(k));
    result.files = { checked: checked.size, before: before.length, unchecked: unchecked.length };
    save();
  }
} else {
  console.error('control: unknown mode');
  process.exit(2);
}
