import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { join, posix } from 'node:path';
import { readGit } from '../tools/shell.js';
import { briefExamples, KEY } from './control.js';

// Example bodies for an app's write routes, read from its own tests and schemas, so the control can compare
// routes no person wrote an example for. The repository is someone else's code: only tracked files are read,
// never through a link, within fixed bounds, and nothing in them is run. typescript is only a devDependency,
// so the CLI cannot parse with it; the code is read as tokens, and only object literals of plain JSON values
// are ever taken as bodies.

export type CodeExample = { body: Record<string, unknown>; from: string };

const MAX_FILES = 2000;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_BODY = 16_384;
const MAX_FILL = 2_000;
const MAX_SCHEMA_STEPS = 20_000;
// Templates nest no deeper than this in code worth reading; deeper, the rest of the file is not read.
const MAX_HOLES = 64;
const MAX_ROUTES = 50;
const MAX_DEPTH = 32;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.next', 'coverage']);
const JS = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:test|tests|__tests__)\//;
const EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

const EMAIL = 'trimates@example.invalid';
const URL_EXAMPLE = 'https://example.invalid/';
const UUID = '00000000-0000-4000-8000-000000000000';
const TEXT = 'trimates-example';
const FILLED = { email: EMAIL, url: URL_EXAMPLE, uuid: UUID, datetime: '2024-01-01T00:00:00Z', date: '2024-01-01' };

type Tok = { t: 'name' | 'num' | 'str' | 'tpl' | 'regex' | 'punct' | 'bad'; v: string; line: number; parts?: string[] };
type Src = { file: string; text: string; toks: Tok[]; match: Int32Array; block: Int32Array };

const PUNCT = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**'];
const BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const NAME_START = /[A-Za-z_$\u0080-\uffff]/;
const NAME_PART = /[A-Za-z0-9_$\u0080-\uffff]/;
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };

// One escape in a string at text[j] === '\\': its value and the index after it.
function escaped(text: string, j: number): [string, number] {
  const n = text[j + 1] ?? '';
  if (n === 'x' && /^[0-9a-fA-F]{2}$/.test(text.slice(j + 2, j + 4))) return [String.fromCharCode(parseInt(text.slice(j + 2, j + 4), 16)), j + 4];
  if (n === 'u') {
    const braced = /^\{([0-9a-fA-F]{1,6})\}/.exec(text.slice(j + 2, j + 10));
    if (braced && parseInt(braced[1]!, 16) <= 0x10ffff) return [String.fromCodePoint(parseInt(braced[1]!, 16)), j + 2 + braced[0].length];
    if (/^[0-9a-fA-F]{4}$/.test(text.slice(j + 2, j + 6))) return [String.fromCharCode(parseInt(text.slice(j + 2, j + 6), 16)), j + 6];
  }
  if (n === '\r' && text[j + 2] === '\n') return ['', j + 3];
  if (n === '\n' || n === '\r') return ['', j + 2];
  return [ESCAPES[n] ?? n, j + 2];
}

// Tokens of JavaScript or TypeScript, comments dropped. Text it cannot read (JSX text, a string never closed)
// becomes a bad token and reading goes on: a pattern is only ever taken from tokens that read cleanly.
function lex(text: string): Tok[] {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineOf = (at: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= at) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const run = (from: number, inHole: boolean, out: Tok[], holes = 0): number => {
    let i = from;
    let depth = 0;
    const push = (t: Tok['t'], v: string, at: number, parts?: string[]) => out.push({ t, v, line: lineOf(at), ...(parts ? { parts } : {}) });
    const regexAllowed = () => {
      const p = out[out.length - 1];
      if (!p) return true;
      if (p.t === 'name') return BEFORE_REGEX.has(p.v);
      return p.t === 'punct' && ![')', ']', '}'].includes(p.v);
    };
    while (i < text.length) {
      const c = text[i]!;
      const d = text[i + 1];
      if (/\s/.test(c) || c === '\ufeff') {
        i++;
        continue;
      }
      if (c === '/' && d === '/') {
        const e = text.indexOf('\n', i);
        i = e === -1 ? text.length : e;
        continue;
      }
      if (c === '/' && d === '*') {
        const e = text.indexOf('*/', i + 2);
        i = e === -1 ? text.length : e + 2;
        continue;
      }
      if (c === '"' || c === "'") {
        let v = '';
        let j = i + 1;
        while (j < text.length && text[j] !== c && text[j] !== '\n') {
          if (text[j] === '\\') {
            const [s, next] = escaped(text, j);
            v += s;
            j = next;
          } else v += text[j++];
        }
        if (text[j] !== c) {
          push('bad', c, i);
          i++;
          continue;
        }
        push('str', v, i);
        i = j + 1;
        continue;
      }
      if (c === '`') {
        const parts: string[] = [];
        let part = '';
        let j = i + 1;
        while (j < text.length && text[j] !== '`') {
          if (text[j] === '\\') {
            const [s, next] = escaped(text, j);
            part += s;
            j = next;
          } else if (text[j] === '$' && text[j + 1] === '{') {
            if (holes >= MAX_HOLES) {
              push('bad', '`', i);
              return text.length;
            }
            j = run(j + 2, true, [], holes + 1) + 1;
            parts.push(part);
            part = '';
          } else part += text[j++];
        }
        parts.push(part);
        push('tpl', '`', i, parts);
        i = j + 1;
        continue;
      }
      if (c === '/' && regexAllowed()) {
        let j = i + 1;
        let cls = false;
        while (j < text.length && text[j] !== '\n' && (text[j] !== '/' || cls)) {
          if (text[j] === '\\') j++;
          else if (text[j] === '[') cls = true;
          else if (text[j] === ']') cls = false;
          j++;
        }
        if (text[j] !== '/') {
          push('bad', c, i);
          i++;
          continue;
        }
        j++;
        while (j < text.length && /[a-z]/.test(text[j]!)) j++;
        push('regex', text.slice(i, j), i);
        i = j;
        continue;
      }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(d ?? ''))) {
        const m = /^(?:0[xXoObB][0-9a-fA-F_]+n?|(?:[0-9][0-9_]*)?\.?[0-9_]*(?:[eE][+-]?[0-9_]+)?n?)/.exec(text.slice(i, i + 64));
        const len = Math.max(1, m![0].length);
        push('num', text.slice(i, i + len), i);
        i += len;
        continue;
      }
      if (NAME_START.test(c)) {
        let j = i + 1;
        while (j < text.length && NAME_PART.test(text[j]!)) j++;
        push('name', text.slice(i, j), i);
        i = j;
        continue;
      }
      if (inHole) {
        if (c === '{') depth++;
        if (c === '}') {
          if (depth === 0) return i;
          depth--;
        }
      }
      const p = PUNCT.find((x) => text.startsWith(x, i)) ?? c;
      push('punct', p, i);
      i += p.length;
    }
    return i;
  };
  const out: Tok[] = [];
  run(0, false, out);
  return out;
}

const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const CLOSE = new Set([')', ']', '}']);

function source(file: string, text: string): Src {
  const toks = lex(text);
  const match = new Int32Array(toks.length).fill(-1);
  // The innermost { around each token, or -1 at the top of the file: a const is seen only inside its block.
  const block = new Int32Array(toks.length).fill(-1);
  const stack: number[] = [];
  const braces: number[] = [];
  toks.forEach((k, i) => {
    block[i] = braces.at(-1) ?? -1;
    if (k.t !== 'punct') return;
    if (OPEN[k.v]) {
      stack.push(i);
      if (k.v === '{') braces.push(i);
    } else if (CLOSE.has(k.v)) {
      const o = stack.pop();
      if (o === undefined || OPEN[toks[o]!.v] !== k.v) {
        stack.length = 0;
        braces.length = 0;
        return;
      }
      match[o] = i;
      match[i] = o;
      if (k.v === '}') braces.pop();
      block[i] = braces.at(-1) ?? -1;
    }
  });
  return { file, text, toks, match, block };
}

const pair = (s: Src, i: number) => s.match[i] ?? -1;
const is = (k: Tok | undefined, v: string) => !!k && (k.t === 'punct' || k.t === 'name') && k.v === v;
const isName = (k: Tok | undefined): k is Tok => k?.t === 'name';
// A string the code spells out whole: a quoted string or a template with nothing interpolated.
const plainString = (k: Tok | undefined) => (k?.t === 'str' ? k.v : k?.t === 'tpl' && k.parts!.length === 1 ? k.parts![0]! : undefined);
const record = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

function number(v: string): number | undefined {
  if (/n$/.test(v)) return undefined;
  const n = Number(v.replace(/_/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

const NO = Symbol('no');
type Lit = { value: unknown; next: number };

// A literal of plain JSON values at i: strings, numbers, booleans, null, arrays and objects with plain keys.
// Anything else in it (a name, a call, a spread, a computed key, an interpolated template) and it is not one.
function literal(s: Src, i: number, depth = 0): Lit | undefined {
  const T = s.toks;
  const k = T[i];
  if (!k || depth > MAX_DEPTH) return undefined;
  const after = (value: unknown, next: number): Lit => (is(T[next], 'as') && is(T[next + 1], 'const') ? { value, next: next + 2 } : { value, next });
  const str = plainString(k);
  if (str !== undefined) return after(str, i + 1);
  if (k.t === 'num') {
    const n = number(k.v);
    return n === undefined ? undefined : after(n, i + 1);
  }
  if ((is(k, '-') || is(k, '+')) && T[i + 1]?.t === 'num') {
    const n = number(T[i + 1]!.v);
    return n === undefined ? undefined : after(k.v === '-' ? -n : n, i + 2);
  }
  if (k.t === 'name') {
    if (k.v === 'true' || k.v === 'false') return after(k.v === 'true', i + 1);
    if (k.v === 'null') return after(null, i + 1);
    return undefined;
  }
  if (is(k, '[')) {
    const end = pair(s, i);
    if (end < 0) return undefined;
    const out: unknown[] = [];
    let j = i + 1;
    while (j < end) {
      const v = literal(s, j, depth + 1);
      if (!v) return undefined;
      out.push(v.value);
      j = v.next;
      if (is(T[j], ',')) j++;
      else if (j !== end) return undefined;
    }
    return after(out, end + 1);
  }
  if (is(k, '{')) {
    const end = pair(s, i);
    if (end < 0) return undefined;
    const out: Record<string, unknown> = {};
    let j = i + 1;
    while (j < end) {
      const key = T[j]!;
      const n = key.t === 'num' ? number(key.v) : undefined;
      const name = key.t === 'name' || key.t === 'str' ? key.v : n === undefined ? undefined : String(n);
      if (name === undefined || name === '__proto__' || !is(T[j + 1], ':')) return undefined;
      const v = literal(s, j + 2, depth + 1);
      if (!v) return undefined;
      out[name] = v.value;
      j = v.next;
      if (is(T[j], ',')) j++;
      else if (j !== end) return undefined;
    }
    return after(out, end + 1);
  }
  return undefined;
}

// Whether the token at i ends the expression that started on the line before it, as an argument, property or
// declaration ends.
function ended(s: Src, i: number) {
  const k = s.toks[i];
  return !k || (k.t === 'punct' && [',', ')', '}', ']', ';'].includes(k.v)) || k.line > s.toks[i - 1]!.line;
}

// The end of the expression starting at i: the index of the first token after it.
function exprEnd(s: Src, i: number): number {
  const T = s.toks;
  let j = i;
  let prev: Tok | undefined;
  while (j < T.length) {
    const k = T[j]!;
    if (prev && k.line > prev.line && (prev.t !== 'punct' || CLOSE.has(prev.v)) && !(k.t === 'punct' && !OPEN[k.v] && !CLOSE.has(k.v) && k.v !== ';') && !['as', 'satisfies', 'instanceof', 'in'].includes(k.v)) return j;
    if (k.t === 'punct' && OPEN[k.v]) {
      const m = pair(s, j);
      if (m < 0) return T.length;
      prev = T[m];
      j = m + 1;
      continue;
    }
    if (k.t === 'punct' && (k.v === ';' || k.v === ',' || CLOSE.has(k.v))) return j;
    prev = k;
    j++;
  }
  return j;
}

// Where a top-level property of the object at open starts its value, by key. A shorthand property's value is
// its own name.
function props(s: Src, open: number): Map<string, number> {
  const out = new Map<string, number>();
  const T = s.toks;
  const end = pair(s, open);
  if (!is(T[open], '{') || end < 0) return out;
  let j = open + 1;
  while (j < end) {
    const key = T[j]!;
    let value = -1;
    if ((key.t === 'name' || key.t === 'str') && is(T[j + 1], ':')) value = j + 2;
    else if (key.t === 'name' && (is(T[j + 1], ',') || j + 1 === end)) value = j;
    if (value >= 0 && !out.has(key.v)) out.set(key.v, value);
    j = value >= 0 ? value : j;
    while (j < end && !is(T[j], ',')) j = T[j]!.t === 'punct' && OPEN[T[j]!.v] && pair(s, j) > 0 ? pair(s, j) + 1 : j + 1;
    j++;
  }
  return out;
}

// schemas: each named schema once per run, so a schema that names others many times over costs no more than
// their count; one still being worked out stands for itself as unusable, which ends a loop. steps bounds the
// whole run's schema work.
type Repo = { folder: string; root: string; tracked: string[]; set: Set<string>; cache: Map<string, Src | null>; files: number; bytes: number; schemas: Map<string, Z | null>; steps: number };

// A tracked file, read only when it is a plain file inside the folder, opened without following a link.
function load(repo: Repo, file: string): Src | undefined {
  const had = repo.cache.get(file);
  if (had !== undefined) return had ?? undefined;
  repo.cache.set(file, null);
  if (repo.files >= MAX_FILES || repo.bytes >= MAX_TOTAL_BYTES) return undefined;
  repo.files++;
  const full = join(repo.folder, file);
  try {
    const dir = realpathSync(posix.dirname(full));
    if (dir !== repo.root && !dir.startsWith(`${repo.root}/`)) return undefined;
  } catch {
    return undefined;
  }
  let fd: number;
  try {
    fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  let text: string;
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return undefined;
    const buf = Buffer.alloc(st.size);
    let at = 0;
    while (at < st.size) {
      const got = readSync(fd, buf, at, st.size - at, at);
      if (!got) break;
      at += got;
    }
    repo.bytes += at;
    text = buf.subarray(0, at).toString('utf8');
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
  const src = source(file, text);
  repo.cache.set(file, src);
  return src;
}

function openRepo(folder: string): Repo | undefined {
  const listed = readGit(['-c', 'core.quotePath=false', 'ls-files', '-z'], folder);
  if (listed === undefined) return undefined;
  let root: string;
  try {
    root = realpathSync(folder);
  } catch {
    return undefined;
  }
  const tracked = [
    ...new Set(
      listed
        .split('\0')
        .filter((f) => f && JS.test(f) && !/\.d\.[cm]?ts$/.test(f) && !f.startsWith('/') && !f.split('/').some((p) => p === '..' || SKIP_DIRS.has(p))),
    ),
  ]
    .sort()
    .slice(0, MAX_FILES);
  return { folder, root, tracked, set: new Set(tracked), cache: new Map(), files: 0, bytes: 0, schemas: new Map(), steps: 0 };
}

function importPath(repo: Repo, from: string, spec: string): string | undefined {
  if (!spec.startsWith('./') && !spec.startsWith('../')) return undefined;
  const base = posix.normalize(posix.join(posix.dirname(from), spec));
  if (base.startsWith('../')) return undefined;
  const bare = base.replace(/\.[cm]?jsx?$/, '');
  return [base, ...EXTS.map((e) => bare + e), ...EXTS.map((e) => `${base}/index${e}`)].find((f) => repo.set.has(f));
}

type Def = { src: Src; at: number; fn: boolean };

// Where name is given its value: the nearest const, let, var or function before `before` whose block holds
// it, or else one at the top of the file, or else the export of the file it is imported from.
function definition(repo: Repo, s: Src, name: string, before = s.toks.length, depth = 0): Def | undefined {
  const T = s.toks;
  let near: Def | undefined;
  let top: Def | undefined;
  for (let i = 0; i < T.length - 1; i++) {
    if (T[i + 1]!.v !== name || !isName(T[i + 1])) continue;
    let d: Def | undefined;
    const k = T[i]!;
    if (isName(k) && (k.v === 'const' || k.v === 'let' || k.v === 'var')) {
      let j = i + 2;
      if (is(T[j], ':')) {
        let n = 0;
        while (j < T.length && !is(T[j], '=') && n++ < 64) j = T[j]!.t === 'punct' && OPEN[T[j]!.v] && pair(s, j) > 0 ? pair(s, j) + 1 : j + 1;
      }
      if (is(T[j], '=')) d = { src: s, at: j + 1, fn: false };
    } else if (is(k, 'function')) d = { src: s, at: i, fn: true };
    if (!d) continue;
    const b = s.block[i]!;
    if (i < before && (b < 0 || (b < before && pair(s, b) > before))) near = d;
    if (b < 0 && !top) top = d;
  }
  if (near || top) return near ?? top;
  if (depth >= 3) return undefined;
  for (let i = 0; i < T.length; i++) {
    if (!(is(T[i], 'import') || is(T[i], 'export')) || !is(T[i + 1], '{')) continue;
    const end = pair(s, i + 1);
    if (end < 0 || !is(T[end + 1], 'from') || T[end + 2]?.t !== 'str') continue;
    for (let j = i + 2; j < end; j++) {
      if (!isName(T[j])) continue;
      const alias = is(T[j + 1], 'as') && isName(T[j + 2]);
      const local = alias ? T[j + 2]!.v : T[j]!.v;
      if (local === name) {
        const file = importPath(repo, s.file, T[end + 2]!.v);
        const other = file ? load(repo, file) : undefined;
        return other ? definition(repo, other, T[j]!.v, other.toks.length, depth + 1) : undefined;
      }
      if (alias) j += 2;
    }
  }
  return undefined;
}

// The tokens a definition spans: a function's body, or a value's expression.
function span(d: Def): [number, number] {
  const T = d.src.toks;
  if (!d.fn) return [d.at, exprEnd(d.src, d.at)];
  let j = d.at + 2;
  if (!is(T[j], '(') || pair(d.src, j) < 0) return [d.at, d.at];
  j = pair(d.src, j) + 1;
  let n = 0;
  while (j < T.length && !is(T[j], '{') && n++ < 64) j = T[j]!.t === 'punct' && OPEN[T[j]!.v] && pair(d.src, j) > 0 ? pair(d.src, j) + 1 : j + 1;
  return is(T[j], '{') && pair(d.src, j) > 0 ? [j, pair(d.src, j) + 1] : [d.at, d.at];
}

const plainBody = (v: unknown): Record<string, unknown> | undefined => {
  const r = record(v);
  return r && JSON.stringify(r).length <= MAX_BODY ? r : undefined;
};

// The object a test names at i: a literal, or a const holding one.
function objectAt(repo: Repo, s: Src, i: number, depth = 0): Record<string, unknown> | undefined {
  const k = s.toks[i];
  if (isName(k) && !['true', 'false', 'null'].includes(k.v) && ended(s, i + 1) && depth < 3) {
    const d = definition(repo, s, k.v, i);
    return d && d.src === s && !d.fn ? objectAt(repo, s, d.at, depth + 1) : undefined;
  }
  const lit = literal(s, i);
  return lit && ended(s, lit.next) ? plainBody(lit.value) : undefined;
}

// The body a test sends at i: JSON.stringify of an object, a string of JSON, or, where the call takes one
// (payload: and .send()), the object itself; each also through a const.
function bodyAt(repo: Repo, s: Src, i: number, raw: boolean, depth = 0): Record<string, unknown> | undefined {
  const T = s.toks;
  const k = T[i];
  if (is(k, 'JSON') && is(T[i + 1], '.') && is(T[i + 2], 'stringify') && is(T[i + 3], '(')) {
    const close = pair(s, i + 3);
    const inner = objectAt(repo, s, i + 4);
    return inner && close > 0 && ended(s, close + 1) ? inner : undefined;
  }
  const str = plainString(k);
  if (str !== undefined) {
    if (!ended(s, i + 1)) return undefined;
    try {
      return plainBody(JSON.parse(str));
    } catch {
      return undefined;
    }
  }
  if (isName(k) && ended(s, i + 1) && depth < 3) {
    const d = definition(repo, s, k.v, i);
    return d && d.src === s && !d.fn ? bodyAt(repo, s, d.at, raw, depth + 1) : undefined;
  }
  return raw ? objectAt(repo, s, i) : undefined;
}

// The path a test sends to: "/p", "http://localhost:3000/p", `${base}/p` or `http://localhost:${port}/p`.
function pathOf(k: Tok | undefined): string | undefined {
  if (!k) return undefined;
  let tail: string | undefined;
  const whole = plainString(k);
  if (whole !== undefined) tail = whole.replace(/^https?:\/\/[^/?#]*/, '');
  else if (k.t === 'tpl' && k.parts!.slice(0, -1).every((p) => /^(?:https?:\/\/[^/?#]*)?$/.test(p))) tail = k.parts!.at(-1);
  return tail && /^\/[\x21-\x7e]{0,200}$/.test(tail) && !/[?#]/.test(tail) ? tail : undefined;
}

const WRITES = new Set(['POST', 'PUT', 'PATCH']);
const NEGATIVE_NAME = /\b(?:reject|refuse|invalid|bad\b|malformed|missing|errors?\b|fail|too (?:large|long|big|many)|limits?\b|unauthori[sz]|forbidden|denied|wrong|not allowed)|\b[45]\d\d\b/i;
const ASSERTS = new Set(['status', 'statusCode', 'expect', 'toBe', 'toEqual', 'toStrictEqual']);

type Site = { route: string; body: Record<string, unknown>; start: number; end: number; bodyAt: [number, number]; line: number; assigned?: string };
type Candidate = { route: string; body: Record<string, unknown>; from: string; tier: number; size: number; file: string; line: number };

// The first token of the expression a call at i belongs to (app.request, request(app).post), the name it is
// assigned to if any, after an await.
function chainBack(s: Src, i: number): { start: number; assigned?: string } {
  const T = s.toks;
  let k = i;
  for (let n = 0; n < 16; n++) {
    if (!(is(T[k - 1], '.') || is(T[k - 1], '?.'))) break;
    const p = T[k - 2];
    if (isName(p)) k -= 2;
    else if (is(p, ')') && pair(s, k - 2) >= 0) {
      k = pair(s, k - 2);
      if (isName(T[k - 1])) k--;
    } else break;
  }
  if (is(T[k - 1], 'await')) k--;
  return { start: k, ...(is(T[k - 1], '=') && isName(T[k - 2]) ? { assigned: T[k - 2]!.v } : {}) };
}

// Every call in a test file that sends a JSON body to a literal path.
function sites(repo: Repo, s: Src, want: Set<string>): Site[] {
  const T = s.toks;
  const out: Site[] = [];
  const add = (method: string | undefined, path: string | undefined, at: number, end: number, bodyIdx: number, raw: boolean) => {
    if (!method || !path) return;
    const route = `${method.toUpperCase()} ${path}`;
    if (!want.has(route) || bodyIdx < 0) return;
    const body = bodyAt(repo, s, bodyIdx, raw);
    if (!body) return;
    const back = chainBack(s, at);
    out.push({ route, body, start: back.start, end, bodyAt: [bodyIdx, exprEnd(s, bodyIdx)], line: T[at]!.line, ...(back.assigned ? { assigned: back.assigned } : {}) });
  };
  for (let i = 0; i < T.length; i++) {
    const k = T[i]!;
    if (!isName(k) || !is(T[i + 1], '(')) continue;
    const close = pair(s, i + 1);
    if (close < 0) continue;
    if ((k.v === 'request' || k.v === 'fetch') && pathOf(T[i + 2]) && is(T[i + 3], ',') && is(T[i + 4], '{')) {
      const p = props(s, i + 4);
      const m = p.get('method');
      add(m === undefined ? 'GET' : plainString(T[m]), pathOf(T[i + 2]), i, close, p.get('body') ?? -1, false);
    } else if (k.v === 'inject' && (is(T[i + 2], '{') || (isName(T[i + 2]) && is(T[i + 3], ',') && is(T[i + 4], '{')))) {
      const p = props(s, is(T[i + 2], '{') ? i + 2 : i + 4);
      const m = p.get('method');
      const u = p.get('url') ?? p.get('path');
      add(m === undefined ? 'GET' : plainString(T[m]), u === undefined ? undefined : pathOf(T[u]), i, close, p.get('payload') ?? p.get('body') ?? -1, true);
    } else if (is(T[i - 1], '.') && ['post', 'put', 'patch'].includes(k.v) && pathOf(T[i + 2]) && close === i + 3) {
      let j = close + 1;
      let bodyIdx = -1;
      while ((is(T[j], '.') || is(T[j], '?.')) && isName(T[j + 1]) && is(T[j + 2], '(') && pair(s, j + 2) > 0) {
        if (['send', 'payload', 'body'].includes(T[j + 1]!.v) && bodyIdx < 0) bodyIdx = j + 3;
        j = pair(s, j + 2) + 1;
      }
      add(k.v, pathOf(T[i + 2]), i, j - 1, bodyIdx, true);
    }
  }
  return out;
}

// The names of the tests and suites around each token: it('…'), test('…'), describe('…'), with .only, .skip.
function testRanges(s: Src): { name: string; from: number; to: number }[] {
  const T = s.toks;
  const out: { name: string; from: number; to: number }[] = [];
  for (let i = 0; i < T.length; i++) {
    if (!isName(T[i]) || !['it', 'test', 'describe'].includes(T[i]!.v) || is(T[i - 1], '.')) continue;
    let j = i + 1;
    while (is(T[j], '.') && isName(T[j + 1])) j += 2;
    const name = plainString(T[j + 1]) ?? (T[j + 1]?.t === 'tpl' ? T[j + 1]!.parts!.join(' ') : undefined);
    if (!is(T[j], '(') || name === undefined || pair(s, j) < 0) continue;
    out.push({ name, from: j, to: pair(s, j) });
  }
  return out;
}

// Whether a test looks like it means the request to be refused: an empty body, a test named for a failure,
// or an assertion of a 4xx or 5xx on the answer before the next request.
function negative(s: Src, site: Site, next: number, tests: { name: string; from: number; to: number }[]): boolean {
  if (!Object.keys(site.body).length) return true;
  const around = tests.filter((t) => t.from < site.start && t.to > site.end);
  if (around.some((t) => NEGATIVE_NAME.test(t.name))) return true;
  const T = s.toks;
  const inner = around.reduce((m, t) => Math.min(m, t.to), T.length);
  const last = T[site.end]!.line + 6;
  const lines = new Map<number, { toks: Tok[]; inCall: boolean }>();
  for (let j = site.start; j < Math.min(next, inner) && T[j]!.line <= last; j++) {
    if (j >= site.bodyAt[0] && j < site.bodyAt[1]) continue;
    const line = lines.get(T[j]!.line) ?? { toks: [], inCall: false };
    lines.set(T[j]!.line, line);
    line.toks.push(T[j]!);
    if (j <= site.end) line.inCall = true;
  }
  for (const { toks, inCall } of lines.values()) {
    if (toks.some((k) => is(k, 'not'))) continue;
    // After the call, a line speaks of this answer only when it names it, if it was given a name.
    if (site.assigned && !inCall && !toks.some((k) => isName(k) && k.v === site.assigned)) continue;
    const code = toks.some((k) => k.t === 'num' && /^[45]\d\d$/.test(k.v)) && toks.some((k) => isName(k) && ASSERTS.has(k.v));
    const notOk = toks.some((k) => is(k, 'ok')) && toks.some((k) => is(k, 'false') || is(k, 'toBeFalsy'));
    if (code || notOk) return true;
  }
  return false;
}

function fromTests(repo: Repo, s: Src, want: Set<string>): Candidate[] {
  const found = sites(repo, s, want).sort((a, b) => a.start - b.start);
  if (!found.length) return [];
  const tests = testRanges(s);
  return found.map((site, n) => {
    const neg = negative(s, site, found[n + 1]?.start ?? s.toks.length, tests);
    const at = `${s.file}:${site.line}`;
    return { route: site.route, body: site.body, from: neg ? `${at}, a test that expects it refused` : at, tier: neg ? 2 : 0, size: JSON.stringify(site.body).length, file: s.file, line: site.line };
  });
}

// What a schema asks of one value, enough to fill it.
type Z = { opt?: boolean } & (
  | { k: 'string'; format?: 'email' | 'url' | 'uuid' | 'datetime' | 'date'; min: number; max: number }
  | { k: 'number'; int: boolean; lo?: [number, boolean]; hi?: [number, boolean]; step?: number }
  | { k: 'value'; v: unknown }
  | { k: 'array'; of: Z; min: number; max: number }
  | { k: 'object'; fields: [string, Z][] }
  | { k: 'union'; of: Z[] }
  | { k: 'any' }
  | { k: 'bad' }
);

const BAD = (): Z => ({ k: 'bad' });
const anyString = (): Z => ({ k: 'string', min: 0, max: Infinity });
const PARSE = new Set(['parse', 'safeParse', 'parseAsync', 'safeParseAsync']);

function fillString(z: Extract<Z, { k: 'string' }>): unknown {
  const base = z.format ? FILLED[z.format] : TEXT;
  if (base.length >= z.min && base.length <= z.max) return base;
  if (z.format || z.min > z.max || z.min > 1000) return NO;
  return TEXT.repeat(Math.ceil(z.min / TEXT.length) + 1).slice(0, base.length < z.min ? z.min : z.max);
}

function fillNumber(z: Extract<Z, { k: 'number' }>): unknown {
  let v = 1;
  if (z.lo && (v < z.lo[0] || (z.lo[1] && v === z.lo[0]))) v = z.lo[1] ? (z.int ? Math.floor(z.lo[0]) + 1 : z.lo[0] + 1) : z.lo[0];
  if (z.hi && (v > z.hi[0] || (z.hi[1] && v === z.hi[0]))) v = z.hi[1] ? (z.int ? Math.ceil(z.hi[0]) - 1 : z.hi[0] - 1) : z.hi[0];
  if (z.int) v = Math.ceil(v);
  const fits = (!z.lo || (z.lo[1] ? v > z.lo[0] : v >= z.lo[0])) && (!z.hi || (z.hi[1] ? v < z.hi[0] : v <= z.hi[0]));
  return fits && Number.isFinite(v) && (z.step === undefined || v % z.step === 0) ? v : NO;
}

// left counts the values still allowed: a schema whose parts are shared can name far more values than it holds,
// and a body is never larger than MAX_BODY anyway.
function fill(z: Z, depth = 0, left = { n: MAX_FILL }): unknown {
  if (depth > MAX_DEPTH || --left.n < 0) return NO;
  switch (z.k) {
    case 'string':
      return fillString(z);
    case 'number':
      return fillNumber(z);
    case 'value':
      return z.v;
    case 'array': {
      if (z.max < z.min || z.min > 10) return NO;
      if (z.max === 0) return [];
      // Each item filled on its own, so every one of them counts against left.
      const items: unknown[] = [];
      for (let k = 0; k < Math.max(1, z.min); k++) {
        const one = fill(z.of, depth + 1, left);
        if (one === NO) return z.min === 0 && k === 0 ? [] : NO;
        items.push(one);
      }
      return items;
    }
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const [key, f] of z.fields) {
        if (f.opt) continue;
        const v = fill(f, depth + 1, left);
        if (v === NO || key === '__proto__') return NO;
        out[key] = v;
      }
      return out;
    }
    case 'union':
      for (const o of z.of) {
        const v = fill(o, depth + 1, left);
        if (v !== NO) return v;
      }
      return NO;
    default:
      return NO;
  }
}

const numArg = (s: Src, open: number) => {
  const lit = literal(s, open + 1);
  return lit && typeof lit.value === 'number' ? lit.value : undefined;
};

// A zod schema at i: z.object({...}) and the like with their checks, or a name for one.
function zod(repo: Repo, s: Src, i: number, depth = 0): Z {
  const T = s.toks;
  if (depth > 12 || ++repo.steps > MAX_SCHEMA_STEPS) return BAD();
  let z: Z;
  let j: number;
  if (is(T[i], 'z') && is(T[i + 1], '.')) {
    let m = i + 2;
    if (is(T[m], 'coerce') && is(T[m + 1], '.')) m += 2;
    if (!isName(T[m]) || !is(T[m + 1], '(') || pair(s, m + 1) < 0) return BAD();
    z = zodBase(repo, s, T[m]!.v, m + 1, depth);
    j = pair(s, m + 1) + 1;
  } else if (isName(T[i]) && !is(T[i + 1], '(')) {
    const d = definition(repo, s, T[i]!.v, i);
    if (d && !d.fn) {
      const key = `${d.src.file}:${d.at}`;
      const had = repo.schemas.get(key);
      if (had === undefined) {
        repo.schemas.set(key, null);
        z = zod(repo, d.src, d.at, depth + 1);
        repo.schemas.set(key, z);
      } else z = had ?? BAD();
    } else z = BAD();
    j = i + 1;
  } else return BAD();
  while ((is(T[j], '.') || is(T[j], '?.')) && isName(T[j + 1]) && !PARSE.has(T[j + 1]!.v) && is(T[j + 2], '(') && pair(s, j + 2) > 0) {
    z = zodCheck(repo, s, z, T[j + 1]!.v, j + 2, depth);
    j = pair(s, j + 2) + 1;
  }
  return z;
}

function zodBase(repo: Repo, s: Src, name: string, open: number, depth: number): Z {
  const T = s.toks;
  const arg = open + 1;
  const items = (at: number) => {
    const out: number[] = [];
    if (!is(T[at], '[') || pair(s, at) < 0) return undefined;
    for (let j = at + 1; j < pair(s, at); j = exprEnd(s, j) + 1) out.push(j);
    return out;
  };
  switch (name) {
    case 'string':
      return anyString();
    case 'email':
    case 'url':
    case 'uuid':
      return { k: 'string', format: name, min: 0, max: Infinity };
    case 'number':
      return { k: 'number', int: false };
    case 'int':
      return { k: 'number', int: true };
    case 'boolean':
      return { k: 'value', v: true };
    case 'null':
      return { k: 'value', v: null };
    case 'any':
    case 'unknown':
      return { k: 'any', opt: true };
    case 'record':
      return { k: 'value', v: {} };
    case 'literal': {
      const lit = literal(s, arg);
      return lit && lit.next === pair(s, open) && (lit.value === null || typeof lit.value !== 'object') ? { k: 'value', v: lit.value } : BAD();
    }
    case 'enum': {
      let lit = literal(s, arg);
      if (!lit && isName(T[arg])) {
        const d = definition(repo, s, T[arg]!.v, arg);
        lit = d && !d.fn ? literal(d.src, d.at) : undefined;
      }
      const v = Array.isArray(lit?.value) ? lit.value[0] : undefined;
      return typeof v === 'string' ? { k: 'value', v } : BAD();
    }
    case 'array':
      return { k: 'array', of: zod(repo, s, arg, depth + 1), min: 0, max: Infinity };
    case 'optional':
      return { ...zod(repo, s, arg, depth + 1), opt: true };
    case 'nullable':
      return zod(repo, s, arg, depth + 1);
    case 'union':
    case 'discriminatedUnion': {
      const list = items(name === 'union' ? arg : exprEnd(s, arg) + 1);
      return list ? { k: 'union', of: list.map((j) => zod(repo, s, j, depth + 1)) } : BAD();
    }
    case 'object':
    case 'strictObject':
    case 'looseObject':
      return zodObject(repo, s, arg, depth);
    default:
      return BAD();
  }
}

function zodObject(repo: Repo, s: Src, open: number, depth: number): Z {
  const T = s.toks;
  if (!is(T[open], '{') || pair(s, open) < 0) return BAD();
  const fields: [string, Z][] = [];
  for (const [key, at] of props(s, open)) fields.push([key, is(T[at - 1], ':') ? zod(repo, s, at, depth + 1) : BAD()]);
  // A spread or a computed key leaves fields props() cannot see.
  for (let j = open + 1; j < pair(s, open); j = T[j]!.t === 'punct' && OPEN[T[j]!.v] && pair(s, j) > 0 ? pair(s, j) + 1 : j + 1) {
    if (is(T[j], '...') || (is(T[j], '[') && (is(T[j - 1], '{') || is(T[j - 1], ',')))) return BAD();
  }
  return { k: 'object', fields };
}

const NOOP = new Set(['describe', 'openapi', 'brand', 'readonly', 'transform', 'meta', 'trim', 'toLowerCase', 'toUpperCase', 'strict', 'passthrough', 'strip', 'finite', 'safe', 'nullable']);

function zodCheck(repo: Repo, s: Src, z: Z, name: string, open: number, depth: number): Z {
  const n = numArg(s, open);
  if (['optional', 'nullish', 'default', 'catch'].includes(name)) return { ...z, opt: true };
  if (NOOP.has(name)) return z;
  if (name === 'or') return { k: 'union', of: [z, zod(repo, s, open + 1, depth + 1)], ...(z.opt ? { opt: true } : {}) };
  if (name === 'array') return { k: 'array', of: z, min: 0, max: Infinity };
  const bad = { k: 'bad', ...(z.opt ? { opt: true } : {}) } as Z;
  if (z.k === 'string') {
    if (name === 'email' || name === 'url' || name === 'uuid' || name === 'datetime' || name === 'date') return z.format && z.format !== name ? bad : { ...z, format: name };
    if (name === 'nonempty') return { ...z, min: Math.max(z.min, 1) };
    if (n === undefined) return bad;
    if (name === 'min') return { ...z, min: Math.max(z.min, n) };
    if (name === 'max') return { ...z, max: Math.min(z.max, n) };
    if (name === 'length') return { ...z, min: n, max: n };
    return bad;
  }
  if (z.k === 'number') {
    if (name === 'int') return { ...z, int: true };
    const lo = (b: number, x: boolean): Z => ({ ...z, lo: !z.lo || b > z.lo[0] || (b === z.lo[0] && x) ? [b, x] : z.lo });
    const hi = (b: number, x: boolean): Z => ({ ...z, hi: !z.hi || b < z.hi[0] || (b === z.hi[0] && x) ? [b, x] : z.hi });
    if (name === 'positive') return lo(0, true);
    if (name === 'nonnegative') return lo(0, false);
    if (name === 'negative') return hi(0, true);
    if (name === 'nonpositive') return hi(0, false);
    if (n === undefined) return bad;
    if (name === 'min' || name === 'gte') return lo(n, false);
    if (name === 'gt') return lo(n, true);
    if (name === 'max' || name === 'lte') return hi(n, false);
    if (name === 'lt') return hi(n, true);
    if (name === 'multipleOf' || name === 'step') return { ...z, step: n };
    return bad;
  }
  if (z.k === 'array') {
    if (name === 'nonempty') return { ...z, min: Math.max(z.min, 1) };
    if (n === undefined) return bad;
    if (name === 'min') return { ...z, min: Math.max(z.min, n) };
    if (name === 'max') return { ...z, max: Math.min(z.max, n) };
    if (name === 'length') return { ...z, min: n, max: n };
    return bad;
  }
  if (z.k === 'object') {
    if (name === 'partial') return { ...z, fields: z.fields.map(([k, f]) => [k, { ...f, opt: true }]) };
    if (name === 'extend') {
      const more = zodObject(repo, s, open + 1, depth);
      return more.k === 'object' ? { ...z, fields: [...z.fields.filter(([k]) => !more.fields.some(([m]) => m === k)), ...more.fields] } : bad;
    }
  }
  return bad;
}

const FORMATS: Record<string, 'email' | 'url' | 'uuid' | 'datetime' | 'date'> = { email: 'email', 'idn-email': 'email', uri: 'url', url: 'url', iri: 'url', uuid: 'uuid', 'date-time': 'datetime', date: 'date' };

// A JSON Schema, as a Fastify route's schema.body gives one.
function jsonSchema(x: unknown, depth = 0): Z {
  const r = record(x);
  if (!r || depth > MAX_DEPTH) return BAD();
  if ('const' in r) return { k: 'value', v: r.const };
  if (Array.isArray(r.enum)) return r.enum.length ? { k: 'value', v: r.enum[0] } : BAD();
  for (const key of ['anyOf', 'oneOf'] as const) if (Array.isArray(r[key])) return { k: 'union', of: (r[key] as unknown[]).map((o) => jsonSchema(o, depth + 1)) };
  if (['allOf', '$ref', 'not', 'if', 'pattern', 'minProperties', 'patternProperties'].some((k) => k in r)) return BAD();
  const types = Array.isArray(r.type) ? r.type.filter((t) => t !== 'null') : [r.type];
  const type = types[0] ?? (r.properties ? 'object' : undefined);
  const num = (k: string) => (typeof r[k] === 'number' ? (r[k] as number) : undefined);
  switch (type) {
    case 'object': {
      const properties = record(r.properties) ?? {};
      const required = Array.isArray(r.required) ? r.required.filter((k): k is string => typeof k === 'string') : [];
      if (required.some((k) => !(k in properties))) return BAD();
      return { k: 'object', fields: Object.entries(properties).map(([k, v]) => [k, { ...jsonSchema(v, depth + 1), opt: !required.includes(k) }] as [string, Z]) };
    }
    case 'string': {
      const format = r.format === undefined ? undefined : FORMATS[String(r.format)];
      if (r.format !== undefined && !format) return BAD();
      return { k: 'string', ...(format ? { format } : {}), min: num('minLength') ?? 0, max: num('maxLength') ?? Infinity };
    }
    case 'integer':
    case 'number': {
      const z: Z = { k: 'number', int: type === 'integer' };
      const xmin = r.exclusiveMinimum;
      const xmax = r.exclusiveMaximum;
      if (typeof xmin === 'number') z.lo = [xmin, true];
      else if (num('minimum') !== undefined) z.lo = [num('minimum')!, xmin === true];
      if (typeof xmax === 'number') z.hi = [xmax, true];
      else if (num('maximum') !== undefined) z.hi = [num('maximum')!, xmax === true];
      if (num('multipleOf') !== undefined) z.step = num('multipleOf');
      return z;
    }
    case 'boolean':
      return { k: 'value', v: true };
    case 'null':
      return { k: 'value', v: null };
    case 'array':
      if (r.uniqueItems === true && (num('minItems') ?? 0) > 1) return BAD();
      return { k: 'array', of: jsonSchema(r.items, depth + 1), min: num('minItems') ?? 0, max: num('maxItems') ?? Infinity };
    default:
      return BAD();
  }
}

const SANITIZERS = new Set(['trim', 'escape', 'normalizeEmail', 'toLowerCase', 'toUpperCase', 'toInt', 'toFloat', 'toBoolean', 'withMessage', 'bail', 'stripLow']);

// express-validator's body('field') chains in one span of tokens, as one object schema.
function validators(s: Src, from: number, to: number): Z | undefined {
  const T = s.toks;
  const fields = new Map<string, { z?: Z; required: boolean; opt: boolean }>();
  for (let i = from; i < to; i++) {
    if (!is(T[i], 'body') || is(T[i - 1], '.') || !is(T[i + 1], '(') || T[i + 2]?.t !== 'str' || !(is(T[i + 3], ')') || is(T[i + 3], ','))) continue;
    const field = T[i + 2]!.v;
    const f = fields.get(field) ?? { required: false, opt: false };
    fields.set(field, f);
    // isString with isEmail is an email; two formats, or a string and a number, cannot both hold.
    const set = (z: Z) => {
      const was = f.z;
      if (!was) f.z = z;
      else if (was.k === 'string' && z.k === 'string' && (!was.format || !z.format || was.format === z.format)) f.z = { k: 'string', format: was.format ?? z.format, min: Math.max(was.min, z.min), max: Math.min(was.max, z.max) };
      else f.z = BAD();
    };
    let j = pair(s, i + 1) + 1;
    while (is(T[j], '.') && isName(T[j + 1]) && is(T[j + 2], '(') && pair(s, j + 2) > 0) {
      const m = T[j + 1]!.v;
      const arg = literal(s, j + 3)?.value;
      const opts = record(arg) ?? {};
      const n = (k: string) => (typeof opts[k] === 'number' ? (opts[k] as number) : undefined);
      j = pair(s, j + 2) + 1;
      if (SANITIZERS.has(m)) continue;
      if (m === 'optional') {
        f.opt = true;
        continue;
      }
      f.required = true;
      if (m === 'isEmail') set({ k: 'string', format: 'email', min: 0, max: Infinity });
      else if (m === 'isURL') set({ k: 'string', format: 'url', min: 0, max: Infinity });
      else if (m === 'isUUID') set({ k: 'string', format: 'uuid', min: 0, max: Infinity });
      else if (m === 'isISO8601') set({ k: 'string', format: 'datetime', min: 0, max: Infinity });
      else if (m === 'isString' || m === 'notEmpty' || m === 'exists') set({ k: 'string', min: m === 'notEmpty' ? 1 : 0, max: Infinity });
      else if (m === 'isLength') set({ k: 'string', min: n('min') ?? 0, max: n('max') ?? Infinity });
      else if (m === 'isInt' || m === 'isFloat' || m === 'isNumeric' || m === 'isDecimal') {
        const lo = n('min') ?? n('gt');
        const hi = n('max') ?? n('lt');
        set({ k: 'number', int: m === 'isInt' || m === 'isNumeric', ...(lo !== undefined ? { lo: [lo, n('min') === undefined] as [number, boolean] } : {}), ...(hi !== undefined ? { hi: [hi, n('max') === undefined] as [number, boolean] } : {}) });
      } else if (m === 'isBoolean') set({ k: 'value', v: true });
      else if (m === 'isIn') set(Array.isArray(arg) && arg.length ? { k: 'value', v: arg[0] } : BAD()); else if (m === 'isArray') set({ k: 'array', of: BAD(), min: n('min') ?? 0, max: n('max') ?? Infinity });
      else if (m === 'isObject') set({ k: 'value', v: {} });
      else f.z = BAD();
    }
  }
  if (!fields.size) return undefined;
  const root: Extract<Z, { k: 'object' }> = { k: 'object', fields: [] };
  for (const [field, f] of [...fields].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (f.opt || !f.required) continue;
    const path = field.split('.');
    if (path.some((p) => !p || p === '*' || p === '__proto__')) return BAD();
    let at = root;
    for (const p of path.slice(0, -1)) {
      let next = at.fields.find(([k]) => k === p)?.[1];
      if (!next) at.fields.push([p, (next = { k: 'object', fields: [] })]);
      if (next.k !== 'object') return BAD();
      at = next;
    }
    at.fields.push([path.at(-1)!, f.z ?? { k: 'string', min: 0, max: Infinity }]);
  }
  return root;
}

type Found = { z: Z; src: Src; what: string };

// The schema a route registration's arguments check its body against, the first of: a zValidator('json'),
// a Fastify schema.body, the one zod schema its handlers parse with, express-validator chains.
function schemaOf(repo: Repo, s: Src, open: number, options?: number): Found | undefined {
  const T = s.toks;
  const close = pair(s, open);
  const spans: [Src, number, number][] = [[s, open + 1, close]];
  for (let j = open + 1; j < close; j = exprEnd(s, j) + 1) {
    if (isName(T[j]) && (is(T[j + 1], ',') || j + 1 === close)) {
      const d = definition(repo, s, T[j]!.v, j);
      if (d) spans.push([d.src, ...span(d)]);
    }
  }
  for (const [src, from, to] of spans) {
    for (let i = from; i < to; i++) {
      if (is(src.toks[i], 'zValidator') && is(src.toks[i + 1], '(') && src.toks[i + 2]?.v === 'json' && is(src.toks[i + 3], ',')) return { z: zod(repo, src, i + 4), src: zodSrc(repo, src, i + 4), what: 'the zod schema' };
    }
  }
  const objects: number[] = [];
  if (options !== undefined) objects.push(options);
  else for (let j = open + 1; j < close; j = exprEnd(s, j) + 1) if (is(T[j], '{')) objects.push(j);
  for (const o of objects) {
    let at = props(s, o).get('schema');
    let src = s;
    if (at !== undefined && isName(T[at]) && !is(T[at + 1], '{')) {
      const d = definition(repo, s, T[at]!.v, at);
      if (!d || d.fn) continue;
      [src, at] = [d.src, d.at];
    }
    if (at === undefined || !is(src.toks[at], '{')) continue;
    let body = props(src, at).get('body');
    if (body === undefined) continue;
    if (isName(src.toks[body]) && src.toks[body]!.v !== 'true') {
      const d = definition(repo, src, src.toks[body]!.v, body);
      if (!d || d.fn) return { z: BAD(), src, what: 'the JSON schema' };
      [src, body] = [d.src, d.at];
    }
    const lit = literal(src, body);
    return { z: lit ? jsonSchema(lit.value) : BAD(), src, what: 'the JSON schema' };
  }
  // A handler may parse its query or params too: with more than one schema, the one given the body decides.
  const parsed = new Map<string, Found & { body: boolean }>();
  for (const [src, from, to] of spans) {
    const t = src.toks;
    for (let i = from; i < to; i++) {
      if (!PARSE.has(t[i]!.v) || !is(t[i - 1], '.') || !is(t[i + 1], '(') || pair(src, i + 1) < 0) continue;
      const start = receiver(src, i - 1);
      if (start < 0) continue;
      let key = `${src.file}:${start}`;
      let at = src;
      if (!is(t[start], 'z')) {
        const d = definition(repo, src, t[start]!.v, start);
        if (!d || d.fn || !is(d.src.toks[d.at], 'z')) continue;
        [key, at] = [`${d.src.file}:${d.at}`, d.src];
      }
      const body = t.slice(i + 2, pair(src, i + 1)).some((k) => isName(k) && (k.v === 'body' || k.v === 'json'));
      parsed.set(key, { z: zod(repo, src, start), src: at, what: 'the zod schema', body: body || !!parsed.get(key)?.body });
    }
  }
  const ofBody = [...parsed.values()].filter((p) => p.body);
  if (parsed.size === 1 || ofBody.length === 1) return parsed.size === 1 ? [...parsed.values()][0] : ofBody[0];
  if (parsed.size > 1) return undefined;
  for (const [src, from, to] of spans) {
    if (!src.text.includes('express-validator')) continue;
    const z = validators(src, from, to);
    if (z) return { z, src, what: 'the express-validator checks' };
  }
  return undefined;
}

// The file a zod schema named at i is written in.
function zodSrc(repo: Repo, s: Src, i: number): Src {
  if (isName(s.toks[i]) && s.toks[i]!.v !== 'z') {
    const d = definition(repo, s, s.toks[i]!.v, i);
    if (d) return d.src;
  }
  return s;
}

// The first token of what a method is called on, ending at the token before dot: a name, or z. and its calls;
// -1 for anything else.
function receiver(s: Src, dot: number): number {
  const T = s.toks;
  let k = dot - 1;
  for (let n = 0; n < 32; n++) {
    if (is(T[k], ')') && pair(s, k) >= 0) {
      k = pair(s, k) - 1;
      if (!isName(T[k])) return -1;
    }
    if (!isName(T[k])) return -1;
    if (!is(T[k - 1], '.')) return is(T[k + 1], '(') && T[k]!.v !== 'z' ? -1 : k;
    k -= 2;
  }
  return -1;
}

type Registration = { route: string; open: number; options?: number; line: number };

// Where a file registers a write route on a literal path: app.post('/p', ...), app.on('POST', '/p', ...),
// fastify.route({ method, url, schema }).
function registrations(s: Src, want: Set<string>): Registration[] {
  const T = s.toks;
  const out: Registration[] = [];
  for (let i = 1; i < T.length; i++) {
    if (!is(T[i - 1], '.') || !isName(T[i]) || !is(T[i + 1], '(') || pair(s, i + 1) < 0) continue;
    const open = i + 1;
    const m = T[i]!.v;
    if (['post', 'put', 'patch'].includes(m) && plainString(T[i + 2])?.startsWith('/') && is(T[i + 3], ',')) out.push({ route: `${m.toUpperCase()} ${plainString(T[i + 2])}`, open, line: T[i]!.line });
    else if (m === 'on' && T[i + 2]?.t === 'str' && is(T[i + 3], ',') && plainString(T[i + 4])?.startsWith('/') && is(T[i + 5], ',')) out.push({ route: `${T[i + 2]!.v.toUpperCase()} ${plainString(T[i + 4])}`, open, line: T[i]!.line });
    else if (m === 'route' && is(T[i + 2], '{')) {
      const p = props(s, i + 2);
      const u = p.get('url') ?? p.get('path');
      const path = u === undefined ? undefined : plainString(T[u]);
      const mv = p.get('method');
      const lit = mv === undefined ? undefined : literal(s, mv)?.value;
      for (const method of (Array.isArray(lit) ? lit : [lit]).filter((x): x is string => typeof x === 'string')) if (path?.startsWith('/')) out.push({ route: `${method.toUpperCase()} ${path}`, open, options: i + 2, line: T[i]!.line });
    }
  }
  return out.filter((r) => want.has(r.route));
}

function fromSchemas(repo: Repo, s: Src, want: Set<string>): Candidate[] {
  const out: Candidate[] = [];
  for (const r of registrations(s, want)) {
    const found = schemaOf(repo, s, r.open, r.options);
    if (!found || found.z.k !== 'object') continue;
    const body = plainBody(fill(found.z));
    if (body) out.push({ route: r.route, body, from: `${found.what} in ${found.src.file}`, tier: 1, size: JSON.stringify(body).length, file: s.file, line: r.line });
  }
  return out;
}

const better = (a: Candidate, b: Candidate) => a.tier - b.tier || a.size - b.size || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line;

// The routes that take a body: POST, PUT and PATCH with no parameter in the path, as control.ts's ordinary() reads them.
const takesBody = (r: string) => KEY.test(r) && WRITES.has(r.slice(0, r.indexOf(' '))) && !/[:*?#[\]{}]/.test(r.slice(r.indexOf(' ') + 1));

export function codeExamples(folder: string, routes: string[]): Map<string, CodeExample> {
  const out = new Map<string, CodeExample>();
  const wanted = [...new Set(routes.filter(takesBody))].slice(0, MAX_ROUTES);
  if (!wanted.length) return out;
  const repo = openRepo(folder);
  if (!repo) return out;
  const paths = [...new Set(wanted.map((r) => r.slice(r.indexOf(' ') + 1)))];
  const mentions = (s: Src) => paths.some((p) => s.text.includes(p));
  const best = new Map<string, Candidate>();
  const offer = (c: Candidate) => {
    const was = best.get(c.route);
    if (!was || better(c, was) < 0) best.set(c.route, c);
  };
  const tests = repo.tracked.filter((f) => TEST.test(f));
  const want = new Set(wanted);
  for (const f of tests) {
    const s = load(repo, f);
    if (s && mentions(s)) fromTests(repo, s, want).forEach(offer);
  }
  const left = new Set(wanted.filter((r) => best.get(r)?.tier !== 0));
  if (left.size) {
    for (const f of [...repo.tracked.filter((x) => !TEST.test(x)), ...tests]) {
      const s = load(repo, f);
      if (s && mentions(s)) fromSchemas(repo, s, left).forEach(offer);
    }
  }
  for (const r of wanted) {
    const c = best.get(r);
    if (c) out.set(r, { body: c.body, from: c.from });
  }
  return out;
}

export function examplesFor(folder: string, routes: string[]): Map<string, Record<string, unknown>> {
  const out = briefExamples(folder);
  for (const [route, ex] of codeExamples(folder, routes.filter((r) => !out.has(r)))) out.set(route, ex.body);
  return out;
}
