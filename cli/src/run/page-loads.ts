import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

// What an app's own shipped code loads from other origins, read on this Mac from the run's checkout, so a fix
// that adds or tightens a Content-Security-Policy can be checked against all of it in the VM. A page's HTML
// names only some of it: a script added when a form is focused shows only in the code.

export type LoadKind = 'script' | 'style' | 'worker' | 'frame' | 'connect' | 'img' | 'font';
// url is absent when the code builds the address in a way that cannot be read.
export type Load = { kind: LoadKind; url?: string; file: string; line: number };
export type Unread = { kind: LoadKind; file: string; line: number };

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.output', '.next', '.nuxt', '.svelte-kit', '.vercel', '.wrangler', '.turbo', 'coverage', 'test', 'tests', '__tests__', '__mocks__', 'e2e', 'cypress', 'playwright']);
// At the app's top, scripts/ holds tooling run by Node, which no browser loads.
const SKIP_TOP = new Set(['scripts']);
const SKIP_FILE = /\.(?:test|spec|stories)\.[cm]?[jt]sx?$|\.d\.ts$/;
const CODE = /\.(?:[cm]?js|[cm]?ts|jsx|tsx|vue|svelte|astro)$/;
const MAX_FILES = 3000;
const MAX_BYTES = 1024 * 1024;
export const MAX_LOADS = 100;
const MAX_PAGES = 20;
const OUTSIDE = /^(?:https?|wss?):\/\/[a-z0-9.-]+(?::\d{1,5})?(?:[/?#][\x21-\x7e]*)?$/;
const PAGE_PATH = /^\/[\x21-\x7e]{0,200}$/;

// The app's files by path from its folder, sorted, never following a link and never into dependencies, build
// output or tests.
function filesOf(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let names: string[];
    try {
      names = readdirSync(join(root, rel)).sort();
    } catch {
      return;
    }
    for (const n of names) {
      if (out.length >= MAX_FILES) return;
      const p = rel ? `${rel}/${n}` : n;
      let st;
      try {
        st = lstatSync(join(root, p));
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(n) && !(rel === '' && SKIP_TOP.has(n))) walk(p);
      } else if (st.isFile() && st.size <= MAX_BYTES && !SKIP_FILE.test(n)) out.push(p);
    }
  };
  walk('');
  return out;
}

// The HTML pages a policy for the whole app would be sent with: / and every page in its public folder.
export function pagesOf(root: string): string[] {
  const pages = new Set(['GET /']);
  for (const f of filesOf(root)) {
    const m = /^(?:public|static)\/(.+\.html?)$/.exec(f);
    if (!m) continue;
    const path = `/${m[1]!.replace(/(?:^|\/)index\.html?$/, (x) => (x.startsWith('/') ? '/' : ''))}`;
    if (PAGE_PATH.test(path) && !/[\s:*?#]/.test(path)) pages.add(`GET ${path}`);
    if (pages.size >= MAX_PAGES) break;
  }
  return [...pages].sort((a, b) => (a === 'GET /' ? -1 : b === 'GET /' ? 1 : a.localeCompare(b)));
}

type Value = { url: string } | { same: true } | { unread: true };

// A string literal or template at i, with what it says up to the first part filled at run time.
function literalAt(text: string, i: number): { prefix: string; whole: boolean; end: number } | undefined {
  const q = text[i];
  if (q !== '"' && q !== "'" && q !== '`') return undefined;
  let s = '';
  for (let j = i + 1; j < text.length && j - i < 2000; j++) {
    const c = text[j]!;
    if (c === '\\') {
      s += text[j + 1] ?? '';
      j++;
    } else if (c === q) return { prefix: s, whole: true, end: j + 1 };
    else if (q === '`' && c === '$' && text[j + 1] === '{') {
      let depth = 0;
      let k = j + 1;
      for (; k < text.length; k++) {
        if (text[k] === '{') depth++;
        else if (text[k] === '}' && --depth === 0) break;
      }
      const close = text.indexOf('`', k);
      return { prefix: s, whole: false, end: close < 0 ? text.length : close + 1 };
    } else if (q !== '`' && c === '\n') return undefined;
    else s += c;
  }
  return undefined;
}

// What an address with a known start says: an outside URL, the app's own origin, or nothing that can be read.
function valueOf(prefix: string, whole: boolean): Value {
  const p = prefix.trim();
  if (/^\/\//.test(p)) return valueOf(`https:${p}`, whole);
  if (/^(?:https?|wss?):\/\//i.test(p)) {
    const m = /^((?:https?|wss?):\/\/[^/?#]*)([/?#].*)?$/i.exec(p);
    if (!m || (!whole && !m[2])) return { unread: true };
    const url = `${m[1]!.toLowerCase()}${m[2] ?? ''}`.slice(0, 300);
    return OUTSIDE.test(url) ? { url } : { unread: true };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(p)) return /^(?:data|blob):/i.test(p) ? { same: true } : { unread: true };
  if (p === '' && !whole) return { unread: true };
  return { same: true };
}

// The address an expression at i gives, resolving a name to a literal the same file assigns it once.
function expressionAt(text: string, i: number, depth = 0): Value {
  while (/\s/.test(text[i] ?? '')) i++;
  const lit = literalAt(text, i);
  if (lit) {
    const v = valueOf(lit.prefix, lit.whole && !/^\s*\+/.test(text.slice(lit.end)));
    return v;
  }
  if (/^new\s+URL\(/.test(text.slice(i))) {
    const inner = i + text.slice(i).indexOf('(') + 1;
    const rest = text.slice(inner, inner + 400);
    if (/^\s*(['"`])[^'"`]*\1\s*,\s*import\.meta\.url\s*\)/.test(rest) && !/^\s*['"`](?:https?:|wss?:)?\/\//.test(rest)) return { same: true };
    return depth < 2 ? expressionAt(text, inner, depth + 1) : { unread: true };
  }
  const name = /^[A-Za-z_$][\w$]*/.exec(text.slice(i))?.[0];
  if (!name || depth >= 2) return { unread: true };
  const after = text.slice(i + name.length);
  if (/^\s*[.([]/.test(after)) return { unread: true };
  const defs = [...text.matchAll(new RegExp(`\\b(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\s*=\\s*`, 'g'))];
  if (defs.length !== 1) return { unread: true };
  const at = defs[0]!.index! + defs[0]![0].length;
  const v = expressionAt(text, at, depth + 1);
  // A name joined to more text keeps its known start; one whose own value is cut short cannot be read.
  if ('url' in v && /^\s*\+/.test(after)) return literalAt(text, at)?.whole ? v : { unread: true };
  return v;
}

type Hit = { kind: LoadKind; at: number; value: Value };

const lineAt = (text: string, i: number) => text.slice(0, i).split('\n').length;

function codeHits(text: string, base = 0): Hit[] {
  const hits: Hit[] = [];
  const add = (kind: LoadKind, re: RegExp) => {
    for (const m of text.matchAll(re)) hits.push({ kind, at: base + m.index!, value: expressionAt(text, m.index! + m[0].length) });
  };
  add('script', /(?<![\w$.])import\(\s*/g);
  add('script', /(?<![\w$.])importScripts\(\s*/g);
  add('worker', /\bnew\s+(?:Shared)?Worker\(\s*/g);
  add('worker', /\bserviceWorker\.register\(\s*/g);
  add('connect', /(?:(?<![\w$.])|\b(?:window|self|globalThis)\.)fetch\(\s*/g);
  add('connect', /\bnew\s+(?:WebSocket|EventSource)\(\s*/g);
  add('connect', /\bsendBeacon\(\s*/g);
  add('connect', /\.open\(\s*["'](?:GET|POST|PUT|PATCH|DELETE|HEAD)["']\s*,\s*/g);
  for (const m of text.matchAll(/^\s*import\s+(?:[^'";]+?\s+from\s+)?(?=["'](?:https?:)?\/\/)/gm)) hits.push({ kind: 'script', at: base + m.index! + m[0].length, value: expressionAt(text, m.index! + m[0].length) });
  // An element the code makes, then the address it gives that element.
  const ELEMENT: Record<string, LoadKind> = { script: 'script', iframe: 'frame', img: 'img', link: 'style' };
  for (const m of text.matchAll(/\b([A-Za-z_$][\w$]*)\s*=\s*document\.createElement\(\s*["'`](script|iframe|img|link)["'`]\s*\)/g)) {
    const v = m[1]!.replace(/\$/g, '\\$');
    const kind = ELEMENT[m[2]!]!;
    const prop = m[2] === 'link' ? 'href' : 'src';
    for (const s of text.matchAll(new RegExp(`\\b${v}\\.${prop}\\s*=(?!=)\\s*|\\b${v}\\.setAttribute\\(\\s*["']${prop}["']\\s*,\\s*`, 'g'))) hits.push({ kind, at: base + s.index!, value: expressionAt(text, s.index! + s[0].length) });
  }
  return hits;
}

function htmlHits(text: string): Hit[] {
  const hits: Hit[] = [];
  const attr = (tag: string, name: string) => {
    const m = new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+)`, 'i').exec(tag);
    return m ? m[1]!.replace(/^["']|["']$/g, '') : undefined;
  };
  for (const m of text.matchAll(/<(script|link|iframe|img)\b[^>]*>/gi)) {
    const name = m[1]!.toLowerCase();
    const tag = m[0];
    let kind: LoadKind | undefined;
    let url: string | undefined;
    if (name === 'script') [kind, url] = ['script', attr(tag, 'src')];
    else if (name === 'iframe') [kind, url] = ['frame', attr(tag, 'src')];
    else if (name === 'img') [kind, url] = ['img', attr(tag, 'src')];
    else if (/(?:^|\s)stylesheet(?:\s|$)/i.test(attr(tag, 'rel') ?? '')) [kind, url] = ['style', attr(tag, 'href')];
    if (kind && url !== undefined) hits.push({ kind, at: m.index!, value: valueOf(url, true) });
  }
  for (const m of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) hits.push(...codeHits(m[1]!, m.index! + m[0].indexOf('>') + 1));
  return hits;
}

function cssHits(text: string): Hit[] {
  const hits: Hit[] = [];
  const fonts = [...text.matchAll(/@font-face\s*\{[^}]*\}/gi)].map((m) => [m.index!, m.index! + m[0].length] as const);
  for (const m of text.matchAll(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1/gi)) hits.push({ kind: 'style', at: m.index!, value: valueOf(m[2]!, true) });
  for (const m of text.matchAll(/(?<!@import\s{0,4})\burl\(\s*(["']?)([^"')]+)\1\s*\)/gi)) {
    const inFont = fonts.some(([a, b]) => m.index! > a && m.index! < b);
    hits.push({ kind: inFont ? 'font' : 'img', at: m.index!, value: valueOf(m[2]!, true) });
  }
  return hits;
}

// Every load from another origin the app's shipped files name, each kind and address once, in file order; and
// each file that loads from an address it builds in a way that cannot be read, once a kind.
export function loadsOf(root: string): { loads: Load[]; unread: Unread[] } {
  const loads: Load[] = [];
  const unread: Unread[] = [];
  for (const file of filesOf(root)) {
    const name = posix.basename(file);
    const hits = /\.html?$/i.test(name) ? htmlHits : /\.css$/i.test(name) ? cssHits : CODE.test(name) ? codeHits : undefined;
    if (!hits) continue;
    let text: string;
    try {
      text = readFileSync(join(root, file), 'utf8');
    } catch {
      continue;
    }
    for (const h of hits(text).sort((a, b) => a.at - b.at)) {
      if ('url' in h.value) {
        const url = h.value.url;
        if (!loads.some((l) => l.kind === h.kind && l.url === url) && loads.length < MAX_LOADS) loads.push({ kind: h.kind, url, file, line: lineAt(text, h.at) });
      } else if ('unread' in h.value && !unread.some((u) => u.kind === h.kind && u.file === file) && unread.length < MAX_LOADS) unread.push({ kind: h.kind, file, line: lineAt(text, h.at) });
    }
  }
  return { loads, unread };
}
