// Supabase projects in a tree, as the Supabase CLI lays them out: a
// supabase/ directory holding config.toml and migrations/.
//
// Migrations: supabase/migrations/<digits>_<name>.sql, applied in byte order
// of their names; a file not matching the pattern is skipped by the CLI, and
// so here, with a note [S57][S58].
// config.toml: api.schemas, default ["public", "storage", "graphql_public"],
// "public and storage are always included"; auth.enable_signup, default true
// [S59].
// A brief may name a migrations directory another tool applies
// (supabase.migrations in kerckhoffs.brief.json): every .sql file directly in
// it is read, in byte order, with the Supabase defaults for config.
// With no migrations in either place, SQL written for Supabase is looked for
// elsewhere (elsewhere(), below).

import { readFileSync, existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk, within } from './env.js';
import { describe, Plain } from './isolate.js';

export const MIGRATION = /^[0-9]+_.*\.sql$/;
const DEFAULT_SCHEMAS = ['public', 'storage', 'graphql_public'];
const ALWAYS_EXPOSED = ['public', 'storage'];

// Byte order of UTF-8 names, as the CLI sorts them.
const byBytes = (a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

// Every supabase/ directory under root that has a migrations/ directory or a
// config.toml, then every migrations directory a brief names, or failing
// both what elsewhere() finds: [{ dir, base,
// migrationsDir, migrations: [path], skipped: [path], config, notes, gaps }].
// dir is the supabase/ directory (for a brief's, the directory it names) and
// base its parent (the brief's directory), all relative to root ('' for the
// root itself).
export function projects(root) {
  const links = [];
  const files = walk(root, (name) => name === 'config.toml' || name === 'package.json' || name.endsWith('.sql') || name === BRIEF_FILE, links);
  const dirs = new Set();
  for (const f of files) {
    const m = f.match(/^(.*?(?:^|\/)supabase)\/(?:config\.toml|migrations\/[^/]+\.sql)$/);
    if (m) dirs.add(m[1]);
  }
  // Symlinks are never followed; one that could hold a Supabase project's
  // settings or migrations is a gap, not silence.
  const linked = new Map();
  for (const l of links) {
    const m = l.match(/^(.*?(?:^|\/)supabase)(?:\/(?:config\.toml|migrations(?:\/[^/]+\.sql)?))?$/);
    if (!m) continue;
    dirs.add(m[1]);
    if (!linked.has(m[1])) linked.set(m[1], []);
    linked.get(m[1]).push(l);
  }
  const found = [...dirs].sort(byBytes).map((dir) => {
    const base = posix.dirname(dir) === '.' ? '' : posix.dirname(dir);
    const all = files.filter((f) => posix.dirname(f) === posix.join(dir, 'migrations')).sort(byBytes);
    const notes = [];
    const gaps = (linked.get(dir) ?? []).map((l) => `${l}: a symlink, not followed; what it holds is not read`);
    const skipped = all.filter((f) => !MIGRATION.test(posix.basename(f)));
    for (const s of skipped) notes.push(`${s}: not named <digits>_<name>.sql, so the Supabase CLI does not apply it; not read`);
    let config = { schemas: DEFAULT_SCHEMAS, signup: true, found: false };
    const cfg = posix.join(dir, 'config.toml');
    if (existsSync(join(root, cfg))) {
      if (!within(root, join(root, cfg))) gaps.push(`${cfg}: not read, a symlink on the way`);
      else {
        try { config = { ...readConfig(readFileSync(join(root, cfg), 'utf8')), found: true }; } catch (e) { gaps.push(`${cfg}: not read (${describe(e)})`); }
      }
    } else notes.push(`${dir}: no config.toml; the Supabase defaults are assumed (schemas ${DEFAULT_SCHEMAS.join(', ')}; sign-ups on)`);
    return { dir, base, migrationsDir: posix.join(dir, 'migrations'), migrations: all.filter((f) => MIGRATION.test(posix.basename(f))), skipped, config, exposed: [...new Set([...config.schemas, ...ALWAYS_EXPOSED])], notes, gaps };
  });
  const named = [...found, ...declared(root, files, found)];
  return named.some((p) => p.migrations.length) ? named : [...named, ...elsewhere(root, files, named)];
}

// SQL kept outside supabase/ and applied by hand or by another tool: read
// where it uses names that only Supabase has and the code has its client.
// Without the client it may run on a plain Postgres, where nobody but the
// server reaches it.
const SUPABASE_SQL = /\bauth\.uid\s*\(|\breferences\s+"?auth"?\."?users\b|\bstorage\.objects\b|\bto\s+(?:anon|authenticated)\b/i;
const NOT_APPLIED = /(?:^|\/)(?:supabase|down|tests?|__tests__|specs?|e2e|fixtures?|mocks?|examples?|samples?|templates?|seeds?|docs?)\//i;
function elsewhere(root, files, named) {
  // What a comment names is not what the SQL does.
  const code = (f) => text(f).replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
  const text = (f) => { try { return within(root, join(root, f)) ? readFileSync(join(root, f), 'utf8') : ''; } catch { return ''; } };
  const packages = new Map(files.filter((f) => posix.basename(f) === 'package.json').map((f) => [posix.dirname(f), /"@supabase\/[\w-]+"\s*:/.test(text(f))]));
  if (![...packages.values()].some(Boolean)) return [];
  // The package the SQL is in must use the client; SQL that is in none but
  // the root's may be for any of them.
  const used = (dir) => { for (let d = dir; d !== '.'; d = posix.dirname(d)) if (packages.has(d)) return packages.get(d); return true; };
  const dirs = new Map();
  for (const f of files) {
    if (!f.endsWith('.sql') || f.endsWith('.down.sql') || NOT_APPLIED.test(f)) continue;
    dirs.set(posix.dirname(f), [...(dirs.get(posix.dirname(f)) ?? []), f]);
  }
  const numbered = new Map([...dirs].map(([dir, all]) => [dir, all.filter((f) => MIGRATION.test(posix.basename(f)))]).filter(([, all]) => all.length));
  const out = [];
  for (const [dir, all] of dirs) {
    if (dir === '.' || !used(dir) || named.some((p) => p.dir === dir || p.migrationsDir === dir)) continue;
    // A schema.sql above numbered files is most often what they add up to.
    const schema = [...numbered.keys()].some((d) => d === dir || d.startsWith(`${dir}/`)) ? [] : all.filter((f) => posix.basename(f) === 'schema.sql');
    const migrations = (numbered.get(dir) ?? schema).sort(byBytes);
    if (!migrations.some((f) => SUPABASE_SQL.test(code(f)))) continue;
    const base = posix.dirname(dir) === '.' ? '' : posix.dirname(dir);
    out.push({ dir, base, migrationsDir: dir, elsewhere: true, migrations, skipped: [], config: { schemas: DEFAULT_SCHEMAS, signup: true, found: false }, exposed: [...new Set([...DEFAULT_SCHEMAS, ...ALWAYS_EXPOSED])], notes: [`${dir}: SQL written for Supabase, read as if all of it were applied in the order of the names; no config.toml, so the Supabase defaults are assumed (schemas ${DEFAULT_SCHEMAS.join(', ')}; sign-ups on)`], gaps: [] });
  }
  return out.sort((a, b) => byBytes(a.dir, b.dir));
}

// Migrations directories that briefs name (supabase.migrations). A brief
// that cannot be read sets none; the checks report it as a gap when they
// look for the brief of a project it governs (lib/brief.js).
const BRIEF_FILE = 'kerckhoffs.brief.json';
function declared(root, files, found) {
  const out = [];
  for (const file of files.filter((f) => posix.basename(f) === BRIEF_FILE).sort(byBytes)) {
    let path;
    try { path = JSON.parse(readFileSync(join(root, file), 'utf8'))?.supabase?.migrations; } catch { continue; }
    if (typeof path !== 'string' || !path) continue;
    const base = posix.dirname(file) === '.' ? '' : posix.dirname(file);
    const dir = posix.normalize(posix.join(base || '.', path));
    const gaps = [];
    const notes = [];
    if (dir.startsWith('..') || !SAFE_PATH.test(path)) gaps.push(`${file}: supabase.migrations is not a directory at or below the brief; not read`);
    else if (found.some((p) => p.migrationsDir === dir) || out.some((p) => p.dir === dir)) continue;
    else if (!within(root, join(root, dir), 'dir')) gaps.push(`${file}: supabase.migrations names ${dir}, which is not a directory in the scan (or a symlink is on the way); its migrations are not read`);
    else notes.push(`${dir}: migrations named by ${file} (supabase.migrations): every .sql file in it, in byte order of names; no config.toml, so the Supabase defaults are assumed (schemas ${DEFAULT_SCHEMAS.join(', ')}; sign-ups on)`);
    const migrations = gaps.length ? [] : files.filter((f) => posix.dirname(f) === dir).sort(byBytes);
    out.push({ dir, base, migrationsDir: dir, declaredBy: file, migrations, skipped: [], config: { schemas: DEFAULT_SCHEMAS, signup: true, found: false }, exposed: [...new Set([...DEFAULT_SCHEMAS, ...ALWAYS_EXPOSED])], notes, gaps });
  }
  return out;
}
const SAFE_PATH = /^(?!\.\.?(?:\/|$))[A-Za-z0-9_.-]+(?:\/(?!\.\.?(?:\/|$))[A-Za-z0-9_.-]+)*$/;

// The settings read from config.toml, api.schemas and auth.enable_signup,
// and for checks/auth-config.js the auth settings in AUTH_KEYS, kept as
// written with their lines (auth); by a small TOML reader that scans the whole file:
// [table] and [[array]] headers; bare, quoted and dotted keys (escapes in
// quoted keys decoded); basic and literal strings, single- and multi-line,
// with escapes; arrays, nested and across lines; inline tables; and bare
// values (booleans, numbers, dates) as text. Comments are skipped outside
// strings. Anything it cannot read throws, and the caller records a gap
// rather than assume a default.
export const AUTH_KEYS = ['auth.site_url', 'auth.additional_redirect_urls', 'auth.jwt_expiry', 'auth.enable_refresh_token_rotation', 'auth.email.enable_signup', 'auth.email.enable_confirmations', 'auth.email.double_confirm_changes', 'auth.email.secure_password_change', 'auth.email.otp_expiry'];
const OURS = ['api.schemas', 'auth.enable_signup', ...AUTH_KEYS];
export function readConfig(text) {
  const lines = new Map();
  const values = tomlPaths(text, lines);
  const auth = new Map(AUTH_KEYS.filter((k) => values.has(k)).map((k) => [k, { value: values.get(k), line: lines.get(k) }]));
  if (values.has('auth.enable_signup')) auth.set('auth.enable_signup', { value: values.get('auth.enable_signup'), line: lines.get('auth.enable_signup') });
  const out = { schemas: DEFAULT_SCHEMAS, signup: true, auth };
  if (values.has('api.schemas')) {
    const v = values.get('api.schemas');
    if (!Array.isArray(v) || v.some((x) => typeof x?.s !== 'string')) throw new Plain('api.schemas is not an array of strings');
    out.schemas = v.map((x) => x.s);
  }
  if (values.has('auth.enable_signup')) {
    const v = values.get('auth.enable_signup');
    if (v !== 'true' && v !== 'false') throw new Plain('auth.enable_signup is not true or false');
    out.signup = v === 'true';
  }
  return out;
}

const SQ3 = "'''";
const DQ3 = '"""';

// The values of the keys in OURS, by dotted path: strings as { s }, arrays
// as arrays, bare values as text; lines gets the line each key is on.
function tomlPaths(text, lines = new Map()) {
  let i = 0;
  let line = 1;
  const n = text.length;
  const fail = (m) => { throw new Plain(`line ${line}: ${m}`); };
  const peek = (k = 0) => text[i + k];
  const at = (s) => text.startsWith(s, i);
  const step = (k = 1) => { for (let j = 0; j < k; j++) if (text[i + j] === '\n') line++; i += k; };
  const blank = (newlines) => {
    for (;;) {
      const c = peek();
      if (c === ' ' || c === '\t' || c === '\r' || (newlines && c === '\n')) step();
      else if (c === '#') { while (i < n && peek() !== '\n') step(); }
      else return;
    }
  };
  const SIMPLE = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\', e: '\x1b' };
  const escape = (multi) => {
    step();
    const c = peek();
    if (c in SIMPLE) { step(); return SIMPLE[c]; }
    if (c === 'u' || c === 'U' || c === 'x') {
      const len = c === 'u' ? 4 : c === 'U' ? 8 : 2;
      const hex = text.slice(i + 1, i + 1 + len);
      if (hex.length !== len || !/^[0-9A-Fa-f]+$/.test(hex)) fail('a bad escape');
      step(1 + len);
      return String.fromCodePoint(parseInt(hex, 16));
    }
    // A backslash at the end of a line in a multi-line string trims the
    // whitespace and newlines after it; # there is text, not a comment.
    if (multi && /[ \t\r\n]/.test(c)) {
      let k = i;
      while (k < n && /[ \t\r]/.test(text[k])) k++;
      if (text[k] !== '\n') fail('a backslash followed by spaces and then text');
      while (k < n && /[ \t\r\n]/.test(text[k])) k++;
      step(k - i);
      return '';
    }
    return fail('a bad escape');
  };
  const string = () => {
    if (at(DQ3) || at(SQ3)) {
      const q = text.slice(i, i + 3);
      step(3);
      if (peek() === '\n') step();
      let s = '';
      for (;;) {
        if (i >= n) fail('a multi-line string is never closed');
        if (q === DQ3 && peek() === '\\') { s += escape(true); continue; }
        if (at(q)) {
          // Up to two more quotes may come before the closing three.
          let k = 3;
          while (k < 5 && text[i + k] === q[0]) k++;
          s += q[0].repeat(k - 3);
          step(k);
          return { s };
        }
        s += peek();
        step();
      }
    }
    const q = peek();
    step();
    let s = '';
    for (;;) {
      if (i >= n || peek() === '\n') fail('a string is never closed');
      if (q === '"' && peek() === '\\') { s += escape(false); continue; }
      if (peek() === q) { step(); return { s }; }
      s += peek();
      step();
    }
  };
  const key = () => {
    const parts = [];
    for (;;) {
      blank(false);
      const c = peek();
      if (c === '"' || c === '\'') {
        if (at(DQ3) || at(SQ3)) fail('a multi-line key');
        parts.push(string().s);
      } else {
        const m = /^[A-Za-z0-9_-]+/.exec(text.slice(i, i + 256));
        if (!m) fail('a key that cannot be read');
        parts.push(m[0]);
        step(m[0].length);
      }
      blank(false);
      if (peek() !== '.') return parts;
      step();
    }
  };
  // Reads one value; emit(path, value) is called for it, or for each key of
  // an inline table with the key appended to path.
  const value = (path, emit) => {
    blank(false);
    const c = peek();
    if (c === '"' || c === '\'') return emit(path, string());
    if (c === '[') {
      step();
      const arr = [];
      for (;;) {
        blank(true);
        if (peek() === ']') { step(); break; }
        value(null, (_, v) => arr.push(v));
        blank(true);
        if (peek() === ',') { step(); continue; }
        if (peek() === ']') { step(); break; }
        fail('an array that cannot be read');
      }
      return emit(path, arr);
    }
    if (c === '{') {
      step();
      blank(false);
      if (peek() === '}') { step(); return emit(path, {}); }
      for (;;) {
        const k = key();
        if (peek() !== '=') fail('an inline table that cannot be read');
        step();
        value(path && [...path, ...k], emit);
        blank(false);
        if (peek() === ',') { step(); continue; }
        if (peek() === '}') { step(); return undefined; }
        fail('an inline table that cannot be read');
      }
    }
    const m = /^[A-Za-z0-9_+\-.:]+(?: [0-9][0-9:.+\-Z]*)?/.exec(text.slice(i, i + 256));
    if (!m) fail('a value that cannot be read');
    step(m[0].length);
    return emit(path, m[0]);
  };
  const found = new Map();
  const keep = (path, v) => {
    if (!path || !OURS.includes(path.join('.'))) return;
    // TOML forbids defining a key twice; a reader that kept either one
    // could disagree with the CLI's.
    if (found.has(path.join('.'))) fail(`${path.join('.')} is defined twice`);
    found.set(path.join('.'), v);
    lines.set(path.join('.'), keyLine);
  };
  let keyLine = 1;
  let table = [];
  for (;;) {
    blank(true);
    if (i >= n) break;
    if (peek() === '[') {
      const double = at('[[');
      step(double ? 2 : 1);
      table = key();
      if (!at(double ? ']]' : ']')) fail('a table header that cannot be read');
      step(double ? 2 : 1);
    } else {
      keyLine = line;
      const k = key();
      if (peek() !== '=') fail('a line that is neither a header nor key = value');
      step();
      value([...table, ...k], keep);
    }
    blank(false);
    if (i < n && peek() !== '\n') fail('more after a value on the same line');
  }
  return found;
}

// The nearest Supabase project for a path: the one whose base is the path's
// directory or its closest ancestor. null when none is.
export function nearest(list, path) {
  let best = null;
  for (const p of list) {
    if (p.base === '' || path === p.base || path.startsWith(p.base + '/')) {
      if (!best || p.base.length > best.base.length) best = p;
    }
  }
  return best;
}
