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
// A name that says its value is a secret: what is given to it is hidden from 4 characters.
const SECRET_NAME = /pass(?:word|wd|phrase|code)|pwd|secret|token|credential|(?:^|[^a-z])(?:pass|pin)s?(?:$|[^a-z])|keys?(?:$|[^a-z])/i;
const saysSecret = (name) => SECRET_NAME.test(name.replace(/([a-z\d])([A-Z])/g, '$1_$2'));
const SWITCH = /^(?:true|false|null|none|undefined)$/i;
// What a setting that is no secret commonly holds: hidden everywhere, words like these make a report unreadable.
const PLAIN = /^(?:development|production|staging|testing|preview|test|local|localhost|enabled|disabled|true|false|verbose|debug|info|warning|postgres|postgresql)$/i;
const GIVEN = /(?<![\w.-])([A-Za-z_][\w.-]*)["'`]?\s{0,8}[=:]\s{0,8}(?=(?:(["'`])((?:(?!\2).){4,4096})\2|([^\s"'`,;]{4,4096})))/g;

// What a line gives to such a name, wherever on the line it is: in code, in JSON, beside others.
function givenToSecrets(line) {
  const out = [];
  const comment = /^\s*(?:#|\/\/)/.test(line);
  for (const m of line.matchAll(GIVEN)) {
    if (!saysSecret(m[1])) continue;
    const value = m[3] ?? m[4] ?? '';
    // "# token: same as above" is a sentence.
    if (comment && m[4] && /^[a-z]+$/.test(value) && /^\s+\w/.test(line.slice(m.index + m[0].length + value.length))) continue;
    for (const v of [value, value.replace(/[)\]}]+$/, ''), value.split('&')[0] ?? '']) if (v.length >= 4 && !SWITCH.test(v)) out.push(v);
  }
  return out;
}

const ordinary = (s) => s.length < 8 || /^[a-z]+$/.test(s) || PLAIN.test(s);

function partsOf(value, least = 8) {
  const parts = value.length >= least ? [value] : [];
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
    secrets.push(...givenToSecrets(line));
    const m = /^\s*(#?)\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*[=:]\s*(.*)$/.exec(line);
    const plain = m && !m[1] && !unsure && !saysSecret(m[2]) && PLAIN.test(m[3].replace(/\s+#.*$/, '').trim().replace(/^(["'`])(.*)\1$/, '$2'));
    if (!plain && line.trim().length >= 8 && !isPath(line.trim())) secrets.push(line.trim());
    if (!m || plain) {
      if (plain) keys.add(m[2]);
      continue;
    }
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
    if (span && span.length === l.length && (!l.prefix || span.startsWith(l.prefix))) for (const part of partsOf(span, 4)) values.add(part);
    else for (const part of secretsIn(line.slice(0, MAX_LINE_READ), isPath)) values.add(part);
  }
  // As a log line shows them once made printable, too.
  for (const v of [...values]) for (const p of [v.replace(/[^\x20-\x7e]/g, ''), v.replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim()]) if (p.length >= 4) values.add(p);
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
const URL_LOGIN = /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:@/]*:/i;
const withoutUrlPasswords = (text) =>
  text.replace(/\S+/g, (run) => {
    const end = run.lastIndexOf('@');
    const login = end > 0 ? URL_LOGIN.exec(run.slice(0, end)) : null;
    return login ? `${run.slice(0, login.index)}${login[0]}${HIDDEN}${run.slice(end)}` : run;
  });

// What follows Basic is a name and a password in base64, whether or not a file Trimates read holds them.
const BASIC = /\b(basic(?:\s+|%20))([A-Za-z0-9+/_-]{4,}={0,2})/gi;
const withoutBasic = (text) => text.replace(BASIC, (all, label, value) => (/^[\x20-\x7e]*:[\x20-\x7e]*$/.test(Buffer.from(value, 'base64').toString('latin1')) ? `${label}${HIDDEN}` : all));

// A value as it goes out in another form: in a URL, in JSON, in JSON with its slashes escaped.
function formsOf(v) {
  const json = JSON.stringify(v).slice(1, -1);
  const out = [v, json, json.replace(/\//g, '\\/')];
  try {
    for (const u of [encodeURIComponent(v), encodeURIComponent(v).replace(/%2F/g, '/'), encodeURI(v), new URLSearchParams({ v }).toString().slice(2)]) out.push(u, u.replace(/%../g, (h) => h.toLowerCase()));
  } catch {
    // Half of a character cut in two has no form in a URL.
  }
  return out;
}

// What base64 makes of a value inside a longer text, for each of the three places it can start in a group of three
// bytes: only the characters it alone decides.
function base64Of(v) {
  const bytes = Buffer.from(v, 'utf8');
  return [0, 1, 2].flatMap((before) => {
    const all = Buffer.concat([Buffer.alloc(before), bytes]);
    const core = all.toString('base64').slice(Math.ceil((before * 8) / 6), Math.floor((all.length * 8) / 6));
    return [core, core.replace(/\+/g, '-').replace(/\//g, '_')];
  });
}

// The whole run a piece of base64 stands in, since its ends hold part of the value too. A letter right after a
// backslash is an escape's, and stays, so JSON is still JSON.
const RUN = /[A-Za-z0-9+/_-]/;
function withoutRuns(text, core) {
  let out = '';
  let done = 0;
  for (let at = text.indexOf(core); at >= 0; at = text.indexOf(core, done)) {
    let from = at;
    let to = at + core.length;
    while (from > done && RUN.test(text[from - 1])) from--;
    if (text[from - 1] === '\\') from = Math.min(at, from + (text[from] === 'u' ? 5 : 1));
    while (to < text.length && (RUN.test(text[to]) || text[to] === '=')) to++;
    out += text.slice(done, from) + HIDDEN;
    done = to;
  }
  return out + text.slice(done);
}

// A terminal's colour codes, as they are or as JSON writes them, can stand inside a value and keep it from being
// found. A text they hide nothing in keeps them.
const COLOUR = /(?:\x1b|(?<!\\)\\u001b)(?:\[[0-9;?]*[ -/]*[@-~]|[@-Z^_])/gi;
const throughColours = (hide) => (text) => {
  const plain = hide(text);
  const bare = plain.replace(COLOUR, '');
  if (bare === plain) return plain;
  const out = hide(bare);
  return out === bare ? plain : out;
};

const longest = (values) => [...new Set(values)].sort((a, b) => b.length - a.length);
const ESCAPED = /%([0-7][0-9a-f])/gi;

function hidingValues(values) {
  // A short password that is only a word is not looked for inside other words or in a path.
  const words = values.filter((v) => /^[a-z]{4,7}$/.test(v));
  const word = words.length ? new RegExp(`(?:(?<![A-Za-z0-9/])|(?<=\\\\[nrt]))(?:${words.join('|')})(?![A-Za-z0-9/])`, 'g') : undefined;
  const plain = longest(values.filter((v) => !words.includes(v)).flatMap(formsOf));
  const cores = longest(values.flatMap(base64Of));
  const direct = (text) => {
    let out = text;
    for (const v of plain) if (out.includes(v)) out = out.split(v).join(HIDDEN);
    return word ? out.replace(word, HIDDEN) : out;
  };
  return (text) => {
    let out = direct(text);
    for (const core of cores) if (out.includes(core)) out = withoutRuns(out, core);
    // One encoded only in part, or in a way of its own.
    return out.replace(/[^\s"'<>\\]+/g, (run) => {
      const read = run.replace(ESCAPED, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      return read === run || direct(read) === read ? run : HIDDEN;
    });
  };
}

const hidingShapes = throughColours((text) => {
  let out = withoutBasic(withoutUrlPasswords(text));
  for (const shape of KEY_SHAPES) out = out.replace(shape, HIDDEN);
  return out;
});

export const hider = (values) => {
  const hide = throughColours(hidingValues(values));
  return (text) => hidingShapes(hide(text));
};

// One line of the app's own log, sent only so a person can see why it did not start: past the values above, a word
// goes out only when it is plainly one, as a word, a setting's or an error's name, a file's place or an address of
// numbers. Anything else could be a secret no one has placed, and what follows a word like password is one.
const PART = /^(?:[A-Z]?[a-z]+|[A-Z]{1,16}|\d{1,5}|base64|utf8|sha(?:1|256|512))$/;
const SETTING = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
const ADDRESS = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?$/;
// Capitals inside a word are as likely a random value's as a name's, so such a name is known or is an error's own.
const ERROR_NAME = /^(?:(?:[A-Z][a-z]{2,}){1,6}(?:Error|Exception|Warning)|(?:unhandled|uncaught)(?:Rejection|Exception))$/;
// Joined by - or _, a name's parts are all of one case, or each is a capitalised word.
const ONE_CASE = /^(?:[^A-Z]*|[^a-z]*|(?:[A-Z][a-z]+[-_+]?)+)$/;
const isWord = (w, names) => w.length < 8 || SETTING.test(w) || ADDRESS.test(w) || w.split(/[/.:@]+/).every((s) => !/[-_+]/.test(s) || ONE_CASE.test(s)) && w.split(/[/._:@+-]+/).filter(Boolean).every((p) => PART.test(p) || ERROR_NAME.test(p) || names.has(p));
// Whoever or whatever a sign-in failed for is hidden, however plain.
const SIGN_IN = /\b(?:log(?:ging)?[ -]?in|sign(?:ing)?[ -]?in|authenticat\w*|access denied|unauthori[sz]ed|password|credentials?)\b/i;
const SIGNED_AS = /\b((?:(?:for|as|user|key|with)\s+)+["'`]?)([^\s"'`,;]+)/gi;
const NAMED = /^(?:for|as|user|key|with|the|a|an|this|password|\[hidden\])$/i;
const withoutWho = (line) => (SIGN_IN.test(line) ? line.replace(SIGNED_AS, (all, label, who) => (NAMED.test(who) ? all : `${label}${HIDDEN}`)) : line);
const LABELLED = /((?:pass(?:word|wd|phrase)?|pwd|secret|token|credentials?|api[_ -]?key|auth(?:orization)?)["'`]?\s*(?:[:=]|\bis\b)\s*["'`]?(?:(?:bearer|basic)\s+)?)([^\s"'`,;]+)/gi;
// Not a value but what a check says of one.
const SAID = /^(?:not|required|missing|undefined|null|invalid|empty|too|a|an|the|must|unset|\[hidden\])$/i;
export const plainWords = (line, names = new Set()) =>
  withoutWho(line)
    .replace(LABELLED, (all, label, value) => (SAID.test(value.replace(/[.!?]+$/, '')) ? all : `${label}${HIDDEN}`))
    .replace(/[^\s"'`,;(){}[\]<>=|]+/g, (w) => (isWord(w.replace(/^[^\w]+|[^\w]+$/g, ''), names) ? w : HIDDEN));

// The names with capitals inside that the project's own code uses, its strings and comments left out: a secret written
// in one would vouch for itself.
export function codeNames(dir) {
  const names = new Set();
  const listed = git(dir, ['ls-files', '-z']);
  if (listed.status !== 0) return names;
  const files = listed.stdout.split('\0').filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !/\.min\./.test(f)).slice(0, 2000);
  for (const f of files) {
    const code = (head(join(dir, f), 256 * 1024) ?? '').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\[\s\S])*`/g, ' ');
    for (const m of code.matchAll(/\b[A-Za-z][a-z]+(?:[A-Z][a-z]+)+\b/g)) if (names.size < 20_000 && m[0].length <= 60) names.add(m[0]);
  }
  return names;
}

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
    writeFileSync(`${args[2]}.names`, JSON.stringify([...codeNames(args[0])]), { mode: 0o600 });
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
