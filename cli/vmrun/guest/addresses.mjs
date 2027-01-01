// Every outside address an app ships, read inside the VM after install, so a Content-Security-Policy a fix
// writes can be checked against all of it. Any address counts, whatever the code does with it: a reader that
// lists the ways code loads things calls every way it does not list safe.
//
//   node addresses.mjs <appDir> <out|-> [<buildDir or ''> [<built folder of an app it serves>...]]      - writes to stdout
//
// With a build folder, its HTML, JavaScript and CSS are read, npm packages already bundled in. Without one,
// the app's own source and the packages it depends on directly. Left out is only what can be shown never to
// load: XML namespaces, source map and licence comments, comment lines, the href of a plain link, and the
// app's build configuration. A file too big, past a limit or unreadable makes the answer not checked.
//
// What leaves the VM: each address's scheme, host and port, how it is used when that is known, and fixed words for
// why something was not read. Its path can hold a secret, as a webhook's does, so only digests of it leave, of the
// whole and of each folder on the way: enough to tell whether a policy that names a path covers it.

import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';

// The tests shorten these; nothing can lengthen them.
const shorter = (name, max) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : max;
};
const MAX_FILE = shorter('TRIMATES_ADDRESSES_MAX_FILE', 16 * 1024 * 1024);
const MAX_FILES = shorter('TRIMATES_ADDRESSES_MAX_FILES', 20_000);
const MAX_TOTAL = 256 * 1024 * 1024;
const MAX_ADDRESSES = shorter('TRIMATES_ADDRESSES_MAX', 2000);
const MAX_FOLDERS = 30;

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.output', '.next', '.nuxt', '.svelte-kit', '.vercel', '.wrangler', '.netlify', '.turbo', 'coverage', 'test', 'tests', '__tests__', '__mocks__', 'e2e', 'cypress', 'playwright']);
const SKIP_TOP = new Set(['scripts']);
const SKIP_FILE = /\.(?:test|spec|stories)\.[cm]?[jt]sx?$|\.d\.[cm]?ts$|\.map$|^(?:[\w-]+\.)?config\.[cm]?[jt]s$|\.config\.[cm]?[jt]s$/;
const SOURCE = /\.(?:html?|[cm]?js|[cm]?ts|jsx|tsx|vue|svelte|astro|css|scss|sass|less)$/i;
const SHIPPED = /\.(?:html?|[cm]?js|css)$/i;
const NAMESPACES = new Set(['http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xhtml', 'http://www.w3.org/1999/xlink', 'http://www.w3.org/xml/1998/namespace', 'http://www.w3.org/2000/xmlns/', 'http://www.w3.org/1998/math/mathml', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'http://purl.org/dc/elements/1.1/', 'http://creativecommons.org/ns#']);
const URL_RE = /(?:https?|wss?):\/\/[A-Za-z0-9][A-Za-z0-9.-]*(?::\d{1,5})?(?:[/?#][^\s"'`<>()\\{}|^]*)?|(?<=["'`(=]\s?)\/\/[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+(?::\d{1,5})?(?:\/[^\s"'`<>()\\{}|^]*)?/g;

const unchecked = new Set();
let files = 0;
let total = 0;

// The files under root a reader takes, never following a link; past a limit, said and not read.
function filesOf(root, take, skipDirs) {
  const out = [];
  const walk = (rel) => {
    let names;
    try { names = readdirSync(join(root, rel)).sort(); } catch { unchecked.add('a folder could not be read'); return; }
    for (const n of names) {
      const p = rel ? `${rel}/${n}` : n;
      let st;
      try { st = lstatSync(join(root, p)); } catch { unchecked.add('a file could not be read'); continue; }
      if (st.isDirectory()) { if (!skipDirs(n, rel)) walk(p); continue; }
      if (!st.isFile() || !take(n)) continue;
      if (++files > MAX_FILES) { unchecked.add(`more than ${MAX_FILES} files`); return; }
      if (st.size > MAX_FILE) { unchecked.add(`a file over ${Math.round(MAX_FILE / 1024 / 1024)} MB`); continue; }
      if ((total += st.size) > MAX_TOTAL) { unchecked.add(`more than ${MAX_TOTAL / 1024 / 1024} MB in all`); return; }
      out.push(join(root, p));
    }
  };
  walk('');
  return out;
}

// Comments that cannot load anything: block comments and comment lines that start a line, source map comments,
// and HTML comments in HTML. A comment started mid-line is kept: telling one from a string there takes a parser,
// and cutting real code out would drop what it loads.
function uncommented(text, html) {
  const t = text
    .replace(/^\s*\/\*[\s\S]*?\*\//gm, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ')
    .replace(/\/\/[#@]\s*source(?:Mapping)?URL=\S*/g, ' ');
  return html ? t.replace(/<!--[\s\S]*?-->/g, ' ') : t;
}

// How the text before an address uses it, when that can be told; null when it cannot; 'link' when it is only
// the href of a plain link, which loads nothing.
function useOf(before) {
  const b = before.slice(-160);
  if (/<a\b[^<>]*\bhref\s*=\s*\{?\s*["'`]?$/i.test(b)) return 'link';
  // Lowercase only: a capitalised <Script> is a component, which adds its script from code.
  if (/<script\b[^<>]*\bsrc\s*=\s*\{?\s*["'`]?$/.test(b)) return 'script-tag';
  if (/<script\b[^<>]*\bsrc\s*=\s*\{?\s*["'`]?$/i.test(b)) return 'script';
  if (/<iframe\b[^<>]*\bsrc\s*=\s*\{?\s*["'`]?$/i.test(b)) return 'frame';
  if (/<img\b[^<>]*\bsrc\s*=\s*\{?\s*["'`]?$/i.test(b)) return 'img';
  if (/<link\b[^<>]*\brel\s*=\s*["']?stylesheet["']?[^<>]*\bhref\s*=\s*["'`]?$/i.test(b)) return 'style';
  if (/@import\s+(?:url\(\s*)?["']?$/i.test(b)) return 'style';
  if (/@font-face\s*\{[^}]*url\(\s*["']?$/i.test(b)) return 'font';
  if (/url\(\s*["']?$/i.test(b)) return 'img';
  if (/(?:^|[^\w$.])import\(\s*["'`]$/.test(b)) return 'script';
  // A worker's own scripts, which its importScripts and import load, are scripts.
  if (/(?:^|[^\w$.])importScripts\(\s*["'`]$/.test(b)) return 'script';
  // An element the code makes and points at the address: el = document.createElement("script"), then
  // el.src = "…" or el.setAttribute("src", "…"), as Turnstile's loader in Grosher does.
  const set = /(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*(?:\.src\s*=|\.setAttribute\(\s*["'`]src["'`]\s*,)\s*["'`]$/.exec(b);
  if (set) {
    const name = set[1].replace(/\$/g, '\\$');
    const made = new RegExp(`(?:^|[^\\w$.])${name}\\s*=\\s*document\\.createElement\\(\\s*["'\`](script|iframe|img)["'\`]\\s*\\)`).exec(b)?.[1];
    if (made) return made === 'iframe' ? 'frame' : made;
  }
  if (/\bnew\s+(?:Shared)?Worker\(\s*["'`]$/.test(b)) return 'worker';
  if (/(?:^|[^\w$])fetch\(\s*["'`]$|\bnew\s+(?:WebSocket|EventSource)\(\s*["'`]$|\bsendBeacon\(\s*["'`]$/.test(b)) return 'connect';
  return null;
}

// Where an address is only words: part of a longer string or of a page's text, a value of an attribute that
// holds words, or inside a data block the browser does not run (JSON-LD). Such an address is still counted,
// as text, so a person can see it; it is not one the code hands to something that loads.
const WORDS_ATTR = /\b(?:content|placeholder|title|alt|aria-[\w-]+|value|label)\s*=\s*\{?\s*["'`]$/i;
const DATA_SCRIPT = /<script\b[^<>]*\btype\s*=\s*["']?application\/(?:ld\+)?json["']?[^<>]*>[^<]*$/i;
function wordsOnly(t, start, end, html) {
  const prev = t[start - 1] ?? '';
  const next = t[end] ?? '';
  if (WORDS_ATTR.test(t.slice(Math.max(0, start - 160), start))) return true;
  if (html && DATA_SCRIPT.test(t.slice(Math.max(0, start - 20000), start))) return true;
  // A whole value starts at a quote, a bracket or an equals sign; anything else before it is words around it,
  // and so is a space after it inside the same string.
  if (!/["'`(=]/.test(prev)) return true;
  return /\s/.test(next) && /["'`]/.test(prev) && new RegExp(`^[^${prev}\n]*${prev === '`' ? '`' : prev}`).test(t.slice(end, end + 400)) && /\S/.test(t.slice(end, end + 400).split(prev)[0]);
}

const found = new Map();
// A package's text is no word on how the app uses an address: one read there is of unknown use, so the fixing
// agent is never told to allow it as known, and a policy that blocks it goes to the person to check.
function addressesIn(text, html, packaged) {
  const t = uncommented(text, html);
  for (const m of t.matchAll(URL_RE)) {
    let raw = m[0].replace(/[.,;:]+$/, '');
    if (raw.startsWith('//')) raw = `https:${raw}`;
    let url;
    try { url = new URL(raw); } catch { continue; }
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') continue;
    const plain = `${url.protocol}//${url.host}${url.pathname.replace(/[^\x21-\x7e]/g, '')}`;
    const lower = plain.toLowerCase();
    if (NAMESPACES.has(lower) || NAMESPACES.has(lower.replace(/\/$/, ''))) continue;
    const use = packaged ? null : useOf(t.slice(Math.max(0, m.index - 200), m.index));
    if (use === 'link') continue;
    const at = found.get(plain) ?? { url: plain, uses: new Set() };
    at.uses.add(use ?? (wordsOnly(t, m.index, m.index + m[0].length, html) ? 'text' : 'any'));
    found.set(plain, at);
  }
}

// The packages the app depends on directly, found where npm, pnpm or yarn put them, up to the install folder.
function dependencyDirs(appDir) {
  let pkg;
  try { pkg = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')); } catch { return []; }
  const dirs = [];
  for (const name of Object.keys(pkg?.dependencies ?? {})) {
    if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name)) continue;
    let d = appDir;
    let hit;
    for (let i = 0; i < 6 && !hit; i++, d = dirname(d)) if (existsSync(join(d, 'node_modules', name, 'package.json'))) hit = join(d, 'node_modules', name);
    if (hit) dirs.push(hit);
    else unchecked.add('a package it depends on is not installed');
  }
  return dirs;
}

// What a policy forbids that has no address, by what the code does: code built from strings, inline handlers and
// javascript: links, style attributes, and workers made from a blob or data: address, which run under the
// page's own policy. Each file is named once for each, as the relay's Grosher close-ups needed: three's KTX2Loader
// runs the Basis transcoder in a blob worker, and the transcoder builds functions with newFunc(Function, args).
// For each kind, so many files with one never hide another; the Mac reads 100 in all.
const MAX_FILES_PER_USE = 12;
const uses = new Map();
const perUse = new Map();
// The fallback for engines without globalThis, which every browser a policy matters to has, so it never runs.
const GLOBAL_THIS = /(?:Function\s*\(\s*["'`]return this["'`]\s*\)|return\s+Function\s*\}\s*\(\s*\)\s*\(\s*["'`]return this["'`]\s*\)|\(\s*0\s*,\s*eval\s*\)\s*\(\s*["'`]this["'`]\s*\)|eval\s*\(\s*["'`]this["'`]\s*\))/g;
const CODE_USES = [
  ['eval', /(?<![\w$.])eval\s*\(|(?:window|self|globalThis)\.eval\s*\(|\(\s*0\s*,\s*eval\s*\)/],
  ['function', /\bnew\s+Function\s*\(|(?<![\w$.])Function\s*\(|[\w$]\s*\(\s*Function\s*,/],
  ['string-timer', /(?<![\w$])(?:(?:window|self|globalThis)\.)?set(?:Timeout|Interval)\s*\(\s*["'`]/],
  ['javascript-url', /(?:\bhref|\blocation(?:\.href)?)\s*=\s*\{?\s*["'`]\s*javascript:|setAttribute\(\s*["'`]href["'`]\s*,\s*["'`]\s*javascript:/i],
  ['style-attr', /\.setAttribute\(\s*["'`]style["'`]/],
];
const HTML_USES = [
  ['inline-handler', /<[a-z][\w-]*\b[^<>]*?\son[a-z]+\s*=\s*["']?[^\s>]/i],
  ['style-attr', /<[a-z][\w-]*\b[^<>]*?\sstyle\s*=\s*["']?[^\s>"']/i],
];
function usesIn(text, file, html) {
  const t = uncommented(text, html).replace(GLOBAL_THIS, ' ');
  const take = (what) => {
    const key = `${what} ${file}`;
    if (uses.has(key) || (perUse.get(what) ?? 0) >= MAX_FILES_PER_USE) return;
    perUse.set(what, (perUse.get(what) ?? 0) + 1);
    uses.set(key, { what, file });
  };
  for (const [what, re] of CODE_USES) if (re.test(t)) take(what);
  if (html) for (const [what, re] of HTML_USES) if (re.test(t)) take(what);
  // A worker made from a blob or a data: address runs under the page's policy.
  if (/\bnew\s+(?:Shared)?Worker\s*\(/.test(t)) {
    if (/\bcreateObjectURL\s*\(|\bnew\s+(?:Shared)?Worker\s*\(\s*["'`]blob:/.test(t)) take('blob-worker');
    if (/\bnew\s+(?:Shared)?Worker\s*\(\s*["'`]data:/.test(t)) take('data-worker');
  }
}
// A package's file by its place in node_modules, the same on any machine; the app's own by its place in what was read.
const nameOf = (f, root) => (f.includes('/node_modules/') ? f.slice(f.lastIndexOf('/node_modules/') + 1) : relative(root, f));

const [appDir, out, buildDir] = process.argv.slice(2).map((a, i) => (i === 1 ? a : a && resolve(a)));
let from = 'source';
const read = [];
if (buildDir && existsSync(buildDir) && lstatSync(buildDir).isDirectory()) {
  from = 'build';
  read.push(...filesOf(buildDir, (n) => SHIPPED.test(n) && !/\.map$/.test(n), () => false));
} else {
  read.push(...filesOf(appDir, (n) => SOURCE.test(n) && !SKIP_FILE.test(n), (n, rel) => SKIP_DIRS.has(n) || (rel === '' && SKIP_TOP.has(n))));
}
// The built pages of other apps this one serves.
const served = [];
for (const h of process.argv.slice(5)) {
  if (existsSync(h) && lstatSync(h).isDirectory()) served.push(...filesOf(h, (n) => SHIPPED.test(n) && !/\.map$/.test(n), () => false).map((f) => [f, h]));
  else unchecked.add('a folder could not be read');
}
const packaged = from === 'source' ? dependencyDirs(appDir).flatMap((d) => filesOf(d, (n) => /\.(?:[cm]?js|css)$/i.test(n) && !/\.map$/.test(n), (n) => n === 'node_modules')) : [];
const root = from === 'build' ? buildDir : appDir;
for (const [f, root] of [...read.map((f) => [f, from === 'build' ? buildDir : appDir]), ...served]) {
  try {
    const text = readFileSync(f, 'utf8');
    addressesIn(text, /\.html?$/i.test(f), false);
    usesIn(text, nameOf(f, root), /\.html?$/i.test(f));
  } catch { unchecked.add('a file could not be read'); }
}
for (const f of packaged) {
  try {
    const text = readFileSync(f, 'utf8');
    addressesIn(text, false, true);
    usesIn(text, nameOf(f, root), false);
  } catch { unchecked.add('a file could not be read'); }
}
// The same digest control.mjs makes of a policy's path. A path past the folders counted matches no folder deeper, so
// it is said to be blocked, never let through.
const pathDigest = (host, path) => createHash('sha256').update(`${host}${path}`).digest('hex').slice(0, 16);
function pathOf(u) {
  const ends = [...u.pathname.matchAll(/\//g)].map((m) => m.index + 1).slice(0, MAX_FOLDERS);
  return [...new Set([...ends.map((n) => u.pathname.slice(0, n)), u.pathname])].map((p) => pathDigest(u.host, p));
}
// Every address, since a policy can allow one path of an origin and not another; past the limit, said.
const addresses = [];
for (const a of [...found.values()].sort((x, y) => (x.url < y.url ? -1 : 1))) {
  // Seen as words in one place and used in another, it is the use that counts. A script written as a tag is
  // marked: 'strict-dynamic' lets a script that code adds through, never one in the page's markup.
  const tag = a.uses.has('script-tag');
  const used = [...new Set([...a.uses].filter((u) => u !== 'text').map((u) => (u === 'script-tag' ? 'script' : u)))];
  const u = new URL(a.url);
  const where = { url: `${u.protocol}//${u.host}/`, path: pathOf(u) };
  const one = used.length ? { ...where, kind: used.includes('any') || used.length > 1 ? 'any' : used[0], ...(tag && used.length === 1 && used[0] === 'script' ? { tag: true } : {}) } : { ...where, kind: 'any', text: true };
  if (addresses.length >= MAX_ADDRESSES) { unchecked.add(`more than ${MAX_ADDRESSES} addresses`); break; }
  addresses.push(one);
}
const result = { format: 'trimates-addresses/1', from, files: read.length + served.length, addresses, uses: [...uses.values()], unchecked: [...unchecked].sort() };
if (out === '-') process.stdout.write(JSON.stringify(result));
else {
  writeFileSync(`${out}.part`, JSON.stringify(result));
  renameSync(`${out}.part`, out);
}
