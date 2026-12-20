// Reading .env files: where they are, and the variables they define.

import { readdirSync, readFileSync, lstatSync, realpathSync } from 'node:fs';
import { join, relative, sep, isAbsolute } from 'node:path';
import { decode } from './isolate.js';
import { excluded } from './scope.js';

// .env, .env.local, .env.production, .env.production.local, .env.example ...
// but not .envrc.
export const isEnvFile = (name) => /^\.env(\.[A-Za-z0-9_-]+)*$/.test(name);

// Directories never walked: dependencies and version control. Symbolic links
// are never followed, so a walk cannot leave the subject.
const SKIP = new Set(['node_modules', '.git']);

// Whether path p, under root, is really inside it: root is resolved with
// realpath first, so a symlink at or above the root is fine; below it,
// no component of p may be a symlink, and the last must be of the kind asked
// for. For paths a scanned file names, such as a sourceMappingURL, which
// must never lead a read outside the tree being checked.
export function within(root, p, kind = 'file') {
  const rel = relative(root, p);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || excluded(p)) return false;
  try {
    let at = realpathSync(root);
    let st;
    for (const part of rel.split(sep)) {
      at = join(at, part);
      st = lstatSync(at);
      if (st.isSymbolicLink()) return false;
    }
    return kind === 'dir' ? st.isDirectory() : st.isFile();
  } catch {
    return false;
  }
}

// Every file under root, as paths relative to root with / separators. root
// is resolved with realpath first; below it, symlinks are never followed.
// Paths the scan excludes (lib/scope.js) are not walked.
export function walk(root, keep = () => true, links = null) {
  const out = [];
  let real;
  const visit = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(dir, e.name);
      if (excluded(p)) continue;
      if (e.isSymbolicLink()) { links?.push(relative(real, p).split(sep).join('/')); continue; }
      if (e.isDirectory()) { if (!SKIP.has(e.name)) visit(p); continue; }
      if (e.isFile() && keep(e.name)) out.push(relative(real, p).split(sep).join('/'));
    }
  };
  try { real = realpathSync(root); } catch { return out; }
  if (lstatSync(real).isDirectory() && !excluded(real)) visit(real);
  return out;
}

// The variables a dotenv file defines, in order: { name, value, line,
// quote }, quote being the quote character the value was written in, or ''.
// Follows the common dotenv syntax: an optional "export ", NAME=value, single
// or double quotes, # comments on their own line or after an unquoted value
// (with a space before the #). Commented-out definitions are not variables.
export function parse(text) {
  const out = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const m = raw.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/);
    if (!m) return;
    let value = m[2].trim();
    const q = value[0];
    let quote = '';
    if ((q === '"' || q === "'" || q === '`') && value.indexOf(q, 1) > 0) { value = value.slice(1, value.indexOf(q, 1)); quote = q; } else value = value.replace(/\s+#.*$/, '').trim();
    out.push({ name: m[1], value, line: i + 1, quote });
  });
  return out;
}

// Throws on a file that cannot be read or is binary; callers record
// it as unread or skipped (lib/isolate.js).
export const read = (root, file) => parse(decode(readFileSync(join(root, file)), true));

// The text a value holds as written, once the variables filled in when it is
// loaded are taken out; null when nothing is written. Two syntaxes:
//   compose [S100]: $NAME, ${NAME} and ${NAME:?error} are filled in; $$ is
//     a literal $.
//   dotenv, as dotenv-expand reads it for Next.js and Vite [S101]-[S103]:
//     $NAME and ${NAME} are filled in; \$ is a literal $.
// In both, a default or alternative (${NAME:-default}, ${NAME:+alt}) is
// text written in the file, read the same way, nested up to 16 levels; a
// value in single quotes (or backticks, which neither documents as
// interpolated) is kept as it is [S100][S104].
export function written(value, { dialect = 'dotenv', quote = '' } = {}, depth = 0) {
  if (value === null || value === undefined) return null;
  if (quote === "'" || quote === '`') return value === '' ? null : value;
  const escape = dialect === 'compose' ? '$' : '\\';
  const ops = dialect === 'compose' ? /^[A-Za-z_]\w*(?:(:?[-+?])([\s\S]*))?$/ : /^[A-Za-z_]\w*(?:(:?[-+])([\s\S]*))?$/;
  let out = '';
  let i = 0;
  while (i < value.length) {
    if (value[i] === escape && value[i + 1] === '$') { out += '$'; i += 2; continue; }
    if (value[i] !== '$' || depth > 16) { out += value[i++]; continue; }
    // A bare $name is a variable only to some loaders (python-dotenv
    // expands ${NAME} alone), and a random secret can start with $, so only
    // an environment-style name in capitals counts as filled in.
    const bare = value.slice(i + 1).match(/^[A-Z_][A-Z0-9_]*/);
    if (bare && !/[a-z]/.test(value[i + 1 + bare[0].length] ?? '')) { i += 1 + bare[0].length; continue; }
    if (value[i + 1] !== '{') { out += value[i++]; continue; }
    let open = 0;
    let j = i + 1;
    for (; j < value.length; j++) {
      if (value[j] === '{') open++;
      else if (value[j] === '}' && --open === 0) break;
    }
    const m = j < value.length ? value.slice(i + 2, j).match(ops) : null;
    if (!m) { out += value.slice(i, j + 1); i = j + 1; continue; }
    if (m[1] && !m[1].endsWith('?')) out += written(m[2], { dialect }, depth + 1) ?? '';
    i = j + 1;
  }
  return out === '' ? null : out;
}

// Database URL schemes, whose one path segment names a database, not a
// secret [S77].
const DB_SCHEMES = new Set(['postgres', 'postgresql', 'mysql', 'mariadb', 'mongodb', 'mongodb+srv', 'redis', 'rediss', 'amqp']);

// Whether written text is only URL punctuation and host names: what is left
// of a URL whose user, password and the rest were filled in [S77][S105]. Allowed:
// a scheme, punctuation (: / @ . -), host names in the host position (or a
// bracketed IPv6 address), a port, and for a database URL one path segment
// of letters, digits, _ and - up to 63 characters. A user name, a password,
// any other path text and any query or fragment are written text; so is a
// bare word, which is no host name without a URL around it.
export function urlOnly(text) {
  if (text === null) return true;
  if (/^[:/@.-]*$/.test(text)) return true;
  if (/[?#]/.test(text)) return false;
  const m = text.match(/^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/]*)(\/.*)?$/);
  let scheme = null;
  let authority;
  let path;
  if (m) [, scheme, authority, path = ''] = m;
  else if (text.includes('@')) { const slash = text.indexOf('/'); authority = slash < 0 ? text : text.slice(0, slash); path = slash < 0 ? '' : text.slice(slash); } else return false;
  const at = authority.lastIndexOf('@');
  if (!/^:?$/.test(at < 0 ? '' : authority.slice(0, at))) return false;
  const host = authority.slice(at + 1).match(/^(\[[0-9A-Fa-f.]*:[0-9A-Fa-f:.]*\]|[A-Za-z0-9.-]*)(?::\d{0,5})?$/);
  if (!host) return false;
  if (!host[1].startsWith('[') && host[1].split('.').some((l) => l.length > 63 || /^-|-$/.test(l))) return false;
  if (/^\/*$/.test(path)) return true;
  return scheme !== null && DB_SCHEMES.has(scheme.toLowerCase()) && /^\/[A-Za-z0-9_-]{1,63}$/.test(path);
}
