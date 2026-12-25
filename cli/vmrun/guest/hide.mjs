// Hides the project's secrets in what leaves the VM, inside the VM, before any of it is in a file the launcher
// copies out:
//   node hide.mjs collect <checkout> <recipe> <values>   the project's own secret values, kept in the VM as root's
//   node hide.mjs lines <values>                         standard input to standard output, line by line
//   node hide.mjs json <values> <in> <out>               a report, with every value hidden in the text it holds
//   node hide.mjs listener <values>                      the record of what listens, its command lines hidden in
// The values are those the Mac hides (src/inspectors/env-examples.ts, which hide.test.ts holds this to): every
// env file's, those at each place the scan on the Mac located one, and keys of a known shape. The Mac hides them
// again in what it reads.
import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

export const HIDDEN = '[hidden]';
const ENV_FILE = /^\.env(\..*)?$|.\.env$|^\.envrc$/i;
const SKIP = new Set(['node_modules', '.git']);
const MAX_DIRS = 5000;
const MAX_FILES = 500;
const MAX_ENV_BYTES = 1024 * 1024;
const MAX_LOCATED_BYTES = 8 * 1024 * 1024;
const MAX_LINE_READ = 64 * 1024;
const MAX_LOCATED = 200;

const decoded = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const ordinary = (s) => s.length < 8 || /^[a-z]+$/.test(s);

function partsOf(value) {
  const parts = value.length >= 8 ? [value] : [];
  let u;
  try {
    u = new URL(value);
  } catch {
    return parts;
  }
  return [...parts, ...[u.password, decoded(u.password)].filter((s) => s.length >= 4), ...[u.username, decoded(u.username), u.hostname, ...u.searchParams.values()].filter((s) => !ordinary(s))];
}

function closed(raw) {
  const v = raw.replace(/\s+#.*$/, '');
  if (v.length < 2 || !v.endsWith(v[0])) return false;
  return /\\*$/.exec(v.slice(0, -1))[0].length % 2 === 0;
}

function secretsIn(text, isPath) {
  const secrets = [];
  const keys = new Set();
  let unsure = false;
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (line.trim().length >= 8 && !isPath(line.trim())) secrets.push(line.trim());
    const m = /^\s*(#?)\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*[=:]\s*(.*)$/.exec(line);
    if (!m) continue;
    if (!m[1] && !unsure) keys.add(m[2]);
    const raw = m[3].trim();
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

function head(path, max) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return undefined;
    const buf = Buffer.alloc(Math.min(st.size, max));
    return buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)).toString('utf8');
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

const git = (dir, args) => spawnSync('git', ['--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd: dir, encoding: 'utf8', timeout: 20_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

function trackedPaths(dir) {
  const listed = git(dir, ['ls-files', '-z']);
  if (listed.status !== 0) return () => false;
  const paths = new Set();
  for (const file of listed.stdout.split('\0').filter(Boolean)) {
    const parts = file.split('/');
    for (let n = 1; n <= parts.length; n++) paths.add(parts.slice(0, n).join('/'));
  }
  return (s) => paths.has(s.replace(/\/$/, ''));
}

// Read from the checkout before its env files are taken away and its history is gone. located: where the Mac's scan
// found a secret, never the secret; at: the commit it scanned, since a fix may have moved the line since.
export function secretValues(dir, located = [], at = undefined) {
  const values = new Set();
  const isPath = trackedPaths(dir);
  const root = realpathSync(dir);
  const queue = [dir];
  let dirs = 0;
  let files = 0;
  while (queue.length && dirs < MAX_DIRS) {
    const d = queue.shift();
    dirs++;
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isDirectory() && !SKIP.has(e.name)) queue.push(join(d, e.name));
      else if (e.isFile() && ENV_FILE.test(e.name) && files < MAX_FILES) {
        files++;
        const text = head(join(d, e.name), MAX_ENV_BYTES);
        if (text !== undefined) for (const part of secretsIn(text, isPath)) values.add(part);
      }
    }
  }
  const textOf = (file) => {
    if (at !== undefined && /^[0-9a-f]{40}$/.test(at)) {
      const shown = git(dir, ['cat-file', 'blob', `${at}:${file}`]);
      if (shown.status === 0) return shown.stdout.slice(0, MAX_LOCATED_BYTES);
    }
    try {
      const real = realpathSync(join(root, file));
      return real.startsWith(root + sep) ? head(real, MAX_LOCATED_BYTES) : undefined;
    } catch {
      return undefined;
    }
  };
  for (const l of located.slice(0, MAX_LOCATED)) {
    if (!l || typeof l.file !== 'string' || isAbsolute(l.file) || l.file.split(/[\\/]/).includes('..') || !Number.isInteger(l.line)) continue;
    const line = textOf(l.file)?.split(/\r?\n/)[l.line - 1];
    if (line === undefined) continue;
    const span = l.column && l.length ? line.slice(l.column - 1, l.column - 1 + l.length) : undefined;
    if (span && span.length === l.length && (!l.prefix || span.startsWith(l.prefix))) for (const part of partsOf(span)) values.add(part);
    else for (const part of secretsIn(line.slice(0, MAX_LINE_READ), isPath)) values.add(part);
  }
  // As a log line shows them once made printable, too.
  for (const v of [...values]) for (const p of [v.replace(/[^\x20-\x7e]/g, ''), v.replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim()]) if (p.length >= 8) values.add(p);
  return [...values].sort((a, b) => b.length - a.length);
}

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
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:)\S*@/gi;

export const hider = (values) => (text) => {
  let out = text;
  for (const v of values) if (out.includes(v)) out = out.split(v).join(HIDDEN);
  out = out.replace(URL_PASSWORD, `$1${HIDDEN}@`);
  for (const shape of KEY_SHAPES) out = out.replace(shape, HIDDEN);
  return out;
};

// One line of the app's own log, sent only so a person can see why it did not start: past the values above, a word
// goes out only when it is plainly one, as a word, a setting's or an error's name, a file's place or an address of
// numbers. Anything else could be a secret no one has placed, and what follows a word like password is one.
const PART = /^(?:[A-Z]?[a-z]+(?:[A-Z][a-z]+)*|[A-Z]{1,16}|\d{1,5}|base64|utf8|sha(?:1|256|512))$/;
const SETTING = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
const ADDRESS = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?$/;
const isWord = (w) => w.length < 8 || SETTING.test(w) || ADDRESS.test(w) || w.split(/[/._:@+-]+/).filter(Boolean).every((p) => PART.test(p));
const LABELLED = /((?:pass(?:word|wd|phrase)?|pwd|secret|token|credentials?|api[_ -]?key|auth(?:orization)?)["'`]?\s*(?:[:=]|\bis\b)\s*["'`]?(?:(?:bearer|basic)\s+)?)([^\s"'`,;]+)/gi;
// Not a value but what a check says of one.
const SAID = /^(?:not|required|missing|undefined|null|invalid|empty|too|a|an|the|must|unset|\[hidden\])$/i;
export const plainWords = (line) =>
  line
    .replace(LABELLED, (all, label, value) => (SAID.test(value.replace(/[.!?]+$/, '')) ? all : `${label}${HIDDEN}`))
    .replace(/[^\s"'`,;(){}[\]<>=|]+/g, (w) => (isWord(w.replace(/^[^\w]+|[^\w]+$/g, '')) ? w : HIDDEN));

// What names a finding or is only a fixed word keeps its text: the Mac matches findings by them.
const NAMES = new Set(['check', 'rule', 'endpoint', 'method', 'route', 'severity', 'detection', 'file', 'format', 'version', 'docs']);
export function hideIn(x, hide, key = '') {
  if (typeof x === 'string') return NAMES.has(key) ? x : hide(x);
  if (Array.isArray(x)) return x.map((v) => hideIn(v, hide, key));
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, hideIn(v, hide, k)]));
  return x;
}

// A command line is in base64, where no search would find a value.
export const hideArgv = (listener, hide) => ({
  ...listener,
  procs: (listener.procs ?? []).map((p) => ({ ...p, argv: Buffer.from(Buffer.from(String(p.argv ?? ''), 'base64').toString('utf8').split('\0').map(hide).join('\0'), 'utf8').toString('base64') })),
});

// Never read as none: a list that is there but cannot be read stops what would have gone out unhidden.
export const valuesIn = (path) => {
  const v = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(v) || !v.every((s) => typeof s === 'string' && s.length >= 4)) throw new Error('the values to hide could not be read');
  return v;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === 'collect') {
    const recipe = JSON.parse(readFileSync(args[1], 'utf8'));
    writeFileSync(args[2], JSON.stringify(secretValues(args[0], recipe.secrets?.located ?? [], recipe.secrets?.at)), { mode: 0o600 });
  } else if (mode === 'json') {
    writeFileSync(`${args[2]}.hiding`, JSON.stringify(hideIn(JSON.parse(readFileSync(args[1], 'utf8')), hider(valuesIn(args[0])))));
    renameSync(`${args[2]}.hiding`, args[2]);
  } else if (mode === 'listener') process.stdout.write(JSON.stringify(hideArgv(JSON.parse(readFileSync(0, 'utf8')), hider(valuesIn(args[0])))));
  else if (mode === 'lines') {
    // The install stage starts before its values are read, and no project code runs until they are.
    let hide;
    const ready = () => {
      try {
        hide ??= hider(valuesIn(args[0]));
      } catch (e) {
        if (e?.code !== 'ENOENT') throw e;
      }
      return hide ?? hider([]);
    };
    createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (l) => process.stdout.write(`${ready()(l)}\n`));
  } else process.exit(2);
}
