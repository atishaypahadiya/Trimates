import { createHash } from 'node:crypto';
import { closeSync, constants, type Dirent, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { readGit } from '../tools/shell.js';
import type { Located } from './types.js';

// What an inspector may say about a value it read is the key and the file, never the value (cli/CONTRACT.md).
// Erlang may read the example env files at the top of the folder it inspects, by suffix: Trimates reads the
// same files itself, lets it read those very files and no other, hides every value in all that comes back, and
// keeps nothing if a file changed while it ran. Kerckhoffs reads every credential: Trimates hides the values of
// every env file in the folder, those at each place its findings give, and keys of a known shape.

export const ENV_EXAMPLE = /^\.env(\.[^/]*)?\.(example|sample|template)$/i;
export const isEnvExample = (name: string) => ENV_EXAMPLE.test(name);

// Far more than any example file holds; a bigger one is not read whole, and is not let through.
const MAX_BYTES = 256 * 1024;
const HIDDEN = '[hidden]';

export type ExampleFile = { name: string; sha256: string };
export type Examples = { values: string[]; files: ExampleFile[] } | { unsafe: string };

const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
// What cannot be told from ordinary text: a plain lowercase word (postgres, password), anything shorter than
// 8 characters (a port, a flag). Its shape alone never makes text a key: an AWS key ID is all capitals too.
const ordinary = (s: string) => s.length < 8 || /^[a-z]+$/.test(s);

// The value whole, and the parts of a URL that can carry what is private: its password (from 4 characters),
// user, host and query values.
function partsOf(value: string): string[] {
  const parts = value.length >= 8 ? [value] : [];
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return parts;
  }
  return [...parts, ...[u.password, decoded(u.password)].filter((s) => s.length >= 4), ...[u.username, decoded(u.username), u.hostname, ...u.searchParams.values()].filter((s) => !ordinary(s))];
}

// Whether a quoted value ends on its own line: its last character, before any comment, is the quote it
// opened with, not escaped.
function closed(raw: string): boolean {
  const v = raw.replace(/\s+#.*$/, '');
  if (v.length < 2 || !v.endsWith(v[0]!)) return false;
  const slashes = /\\*$/.exec(v.slice(0, -1))![0].length;
  return slashes % 2 === 0;
}

// The files and folders the repository around folder tracks, as written from its top and from folder: what a
// finding names, and no secret. Nothing outside a repository.
type IsPath = (s: string) => boolean;
const NO_PATHS: IsPath = () => false;
function trackedPaths(folder: string): IsPath {
  const paths = new Set<string>();
  for (const args of [['ls-files', '-z', '--full-name', '--', ':/'], ['ls-files', '-z']]) {
    const listed = readGit(['-c', 'core.quotePath=false', ...args], folder);
    if (listed === undefined) return NO_PATHS;
    for (const file of listed.split('\0').filter(Boolean)) {
      const parts = file.split('/');
      for (let n = 1; n <= parts.length; n++) paths.add(parts.slice(0, n).join('/'));
    }
  }
  return (s) => paths.has(s.replace(/\/$/, ''));
}

// Everything in one file that is to be hidden. Each line whole, as an inspector that says a line back says
// it. Assignments as Erlang reads them, and as other grammars do (KEY: value, a key with a dot or a dash, an
// inline comment, a commented-out line). And every other run of 8 or more characters on any line, except what
// a finding may name: an env file's name, a key the file assigns on a line of its own, not commented out, and
// a file or folder the repository tracks. A value given to a key is hidden whatever it looks like. From the
// first quoted value that does not plainly end on its line, no later line names a key: where a value ends is
// then a guess, and a wrong guess must hide more, never less.
function secretsIn(text: string, isPath: IsPath = NO_PATHS): string[] {
  const secrets: string[] = [];
  const keys = new Set<string>();
  let unsure = false;
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (line.trim().length >= 8 && !isPath(line.trim())) secrets.push(line.trim());
    const m = /^\s*(#?)\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*[=:]\s*(.*)$/.exec(line);
    if (!m) continue;
    if (!m[1] && !unsure) keys.add(m[2]!);
    const raw = m[3]!.trim();
    if (/^["'`]/.test(raw) && !closed(raw)) unsure = true;
    for (const value of [raw, raw.replace(/\s+#.*$/, '')]) secrets.push(...partsOf(value.replace(/^(["'`])(.*)\1$/, '$2')));
  }
  for (const line of lines)
    for (const token of line.split(/[\s=:"'`#,;()[\]{}<>]+/)) {
      const t = token.replace(/[.,;!?]+$/, '');
      if (!ordinary(t) && !keys.has(t) && !/^\.env\b/i.test(t) && !isPath(t)) secrets.push(t);
    }
  return secrets;
}

// Every example file at the top of the folder, with what is to be hidden in them, longest first so a whole
// value goes before its parts. unsafe names one that cannot be read whole here, or is a link: its values
// could not be hidden for certain, so the run does without the files.
export function exampleValues(folder: string): Examples {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return { values: [], files: [] };
  }
  const values = new Set<string>();
  const files: ExampleFile[] = [];
  const isPath = names.some(isEnvExample) ? trackedPaths(folder) : NO_PATHS;
  for (const name of names.filter(isEnvExample).sort()) {
    let bytes: Buffer;
    try {
      const st = lstatSync(join(folder, name));
      if (st.isSymbolicLink()) return { unsafe: `${name} is a link` };
      if (!st.isFile()) return { unsafe: `${name} is not a file` };
      if (st.size > MAX_BYTES) return { unsafe: `${name} is larger than ${MAX_BYTES / 1024} KB` };
      bytes = readFileSync(join(folder, name));
    } catch (error) {
      return { unsafe: `${name} could not be read (${(error as NodeJS.ErrnoException).code ?? 'error'})` };
    }
    files.push({ name, sha256: createHash('sha256').update(bytes).digest('hex') });
    for (const part of secretsIn(bytes.toString('utf8'), isPath)) values.add(part);
  }
  return { values: [...values].sort((a, b) => b.length - a.length), files };
}

// Env files as a security scanner reads them: .env and every .env.* in the folder and below, a name ending in
// .env (what a compose file's env_file often names) and .envrc, not under node_modules or .git, never through a
// link. Bounded, so a huge tree costs a moment, not minutes: what lies past the bounds is still covered for
// each finding by locatedValues, and by a key's shape.
const ENV_FILE = /^\.env(\..*)?$|.\.env$|^\.envrc$/i;
const SKIP = new Set(['node_modules', '.git']);
const MAX_DIRS = 5000;
const MAX_FILES = 500;
const MAX_ENV_BYTES = 1024 * 1024;
// A file a finding points into, such as a built bundle, is read up to this size, and a line in it with no span
// to trust is read whole up to the next.
const MAX_LOCATED_BYTES = 8 * 1024 * 1024;
const MAX_LINE_READ = 64 * 1024;
const MAX_LOCATED = 200;

// The start of a plain file, opened without following a link; undefined for anything else.
function head(path: string, max: number): string | undefined {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return undefined;
    const buf = Buffer.alloc(Math.min(st.size, max));
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).toString('utf8');
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

const longestFirst = (values: Set<string>) => [...values].sort((a, b) => b.length - a.length);

// Every value in every env file in the folder and below, read before an inspector that reads credentials
// runs, to be hidden in all it says.
export function envFileValues(folder: string): string[] {
  const values = new Set<string>();
  let isPath: IsPath | undefined;
  const queue = [folder];
  let dirs = 0;
  let files = 0;
  while (queue.length && dirs < MAX_DIRS) {
    const dir = queue.shift()!;
    dirs++;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      // A Dirent of a link is neither a directory nor a file, so no link is followed.
      if (e.isDirectory() && !SKIP.has(e.name)) queue.push(join(dir, e.name));
      else if (e.isFile() && ENV_FILE.test(e.name) && files < MAX_FILES) {
        files++;
        const text = head(join(dir, e.name), MAX_ENV_BYTES);
        isPath ??= trackedPaths(folder);
        if (text !== undefined) for (const part of secretsIn(text, isPath)) values.add(part);
      }
    }
  }
  return longestFirst(values);
}

// The value at each place a report gives, read there only to be hidden: the exact span when its column and
// length are known and it opens with its prefix, else every value on the line, read as an env file's line is.
// Only a plain file inside the folder, never through a link.
export function locatedValues(folder: string, located: Located[]): string[] {
  const values = new Set<string>();
  let isPath: IsPath | undefined;
  let root: string;
  try {
    root = realpathSync.native(folder);
  } catch {
    return [];
  }
  for (const at of located.slice(0, MAX_LOCATED)) {
    if (isAbsolute(at.file) || at.file.split(/[\\/]/).includes('..')) continue;
    let real: string;
    try {
      real = realpathSync.native(join(root, at.file));
    } catch {
      continue;
    }
    if (!real.startsWith(root + sep)) continue;
    const line = head(real, MAX_LOCATED_BYTES)?.split(/\r?\n/)[at.line - 1];
    if (line === undefined) continue;
    const span = at.column && at.length ? line.slice(at.column - 1, at.column - 1 + at.length) : undefined;
    if (span && span.length === at.length && (!at.prefix || span.startsWith(at.prefix))) for (const part of partsOf(span)) values.add(part);
    else for (const part of secretsIn(line.slice(0, MAX_LINE_READ), (isPath ??= trackedPaths(folder)))) values.add(part);
  }
  return longestFirst(values);
}

// Whether the folder's example files are still those read before the run, byte for byte, and no other.
export function unchanged(folder: string, files: ExampleFile[]): boolean {
  const now = exampleValues(folder);
  return 'files' in now && JSON.stringify(now.files) === JSON.stringify(files);
}

// Keys by their issuers' documented shapes, and the password in a URL: for an inspector that reads credentials,
// a value it says back from a file Trimates did not read and no finding places is hidden by its shape.
const KEY_SHAPES = [
  /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bwhsec_[A-Za-z0-9+/=]{16,}/g,
  /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA|AIPA)[A-Z0-9]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{22,}/g,
  /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{16,}/g,
  /\bsbp_[a-f0-9]{40}\b/g,
  /\bre_[A-Za-z0-9_]{16,}/g,
];
// A password runs to the last @ before the next space: one left unencoded can hold an @ or a / of its own, and
// hiding the host with it is the safe way to be wrong.
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:)\S*@/gi;

export function hidingShapes(text: string): string {
  let out = text.replace(URL_PASSWORD, `$1${HIDDEN}@`);
  for (const shape of KEY_SHAPES) out = out.replace(shape, HIDDEN);
  return out;
}

export function hiding(values: string[]): (text: string) => string {
  if (!values.length) return (text) => text;
  return (text) => {
    let out = text;
    for (const v of values) if (out.includes(v)) out = out.split(v).join(HIDDEN);
    return out;
  };
}
