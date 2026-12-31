import { createHash } from 'node:crypto';
import { closeSync, constants, type Dirent, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { secretName } from '../tools/paths.js';
import { givenToSecrets, partsOf } from './env-examples.js';

// Source files closed to an inspector for nothing but the word "secret" in their name or a folder's: rotate-secret.ts,
// migrations/0007_secrets.sql. Trimates reads each first, by what is in it and not by its ending, and opens those very
// files alone. What any of them has written out is hidden in all that comes back, and no line of theirs is passed on.
const SOURCE = /\.(?:[cm]?[jt]sx?|sql|prisma)$/i;
const SKIP = new Set(['node_modules', '.git']);
const MAX_DIRS = 5000;
const MAX_FILES = 200;
const MAX_BYTES = 256 * 1024;

export type SecretSource = { file: string; sha256: string };
// folders: those on the way to them that the word closed as well, for their names to be listed.
export type SecretSources = { files: SecretSource[]; folders: string[]; values: string[] };

// Closed by that word alone: .env.secret.ts and secret-credentials.json have another reason.
const onlySaysSecret = (part: string) => secretName(part) && !part.startsWith('.') && !secretName(part.replace(/secret/gi, 'x'));

const KEY = /-----BEGIN [A-Z0-9 ]*(?:KEY|CERTIFICATE|MESSAGE)|PuTTY-User-Key-File|b3BlbnNzaC1rZXktdjE|"private_key"/;
const STATEMENT = {
  code: /^\s*(?:import\b|export\s+(?:default|const|let|var|function|async|class|abstract|type|interface|enum|declare|namespace|\{|\*|=)|(?:const|let|var)\s+[\w${[]|(?:async\s+)?function\b|(?:abstract\s+)?class\s|(?:declare|type|interface|enum|namespace)\s+\w|module\.exports|exports\.\w)/m,
  sql: /^\s*(?:create|alter|insert\s+into|update|delete\s+from|drop|grant|revoke|select|begin|do|comment\s+on|with|truncate)\b/im,
  prisma: /^\s*(?:model|enum|datasource|generator|type|view)\s+\w+\s*\{/m,
};
// What a file of nothing but values may hold besides them.
const WRAPS = /\b(?:Object\.freeze|defineConfig|new\s+(?:Set|Map))\s*\(/g;
const DOES = /[\w$\])]\s*\(|=>|\b(?:function|class|process|import\.meta|if|return)\b/;

// The code without its strings and comments, and the strings. Undefined where one never ends: then nothing after it is
// known to be a string or not.
function apart(text: string, sql: boolean): { code: string; strings: string[] } | undefined {
  const strings: string[] = [];
  let code = '';
  // How deep in braces each open ${ is.
  const holes: number[] = [];
  let depth = 0;
  let i = 0;
  const until = (end: string): boolean => {
    const from = i;
    for (; i < text.length; i++) {
      if (!sql && text[i] === '\\') i++;
      else if (end === '`' && text.startsWith('${', i)) {
        strings.push(text.slice(from, i));
        holes.push(depth);
        i += 2;
        return true;
      } else if (text.startsWith(end, i)) {
        if (sql && end === "'" && text[i + 1] === "'") {
          i++;
          continue;
        }
        strings.push(text.slice(from, i));
        i += end.length;
        return true;
      } else if (!sql && end !== '`' && text[i] === '\n') {
        // A quote inside a regular expression: it was no string, and what it took in is kept as one all the same.
        strings.push(text.slice(from, i));
        return true;
      }
    }
    return false;
  };
  while (i < text.length) {
    const c = text[i]!;
    const two = text.slice(i, i + 2);
    if (two === (sql ? '--' : '//')) {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (two === '/*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) return undefined;
      i = end + 2;
    } else if (c === "'" || (!sql && (c === '"' || c === '`'))) {
      i++;
      code += ' ';
      if (!until(c)) return undefined;
    } else if (!sql && c === '}' && holes.length && holes.at(-1) === depth) {
      holes.pop();
      i++;
      if (!until('`')) return undefined;
    } else {
      if (c === '{') depth++;
      else if (c === '}') depth--;
      code += c;
      i++;
    }
  }
  return holes.length ? undefined : { code, strings };
}

const unescaped = (s: string) => s.replace(/\\(?:x([\da-f]{2})|u\{?([\da-f]{4,6})\}?|(.))/gis, (all, x, u, c) => (x || u ? (Number.parseInt(x ?? u, 16) <= 0x10ffff ? String.fromCodePoint(Number.parseInt(x ?? u, 16)) : all) : c));
// Long, with letters and digits and no space: a key by its look, whatever it is called.
const LOOKS_MADE = /^(?=.*[a-z])(?=.*\d)[\w+/=.:~-]{16,}$/i;

// What is to be hidden of a source file, or undefined where it is none: a key, a list of settings or anything else under
// the name of one.
export function valuesOfSource(name: string, text: string): string[] | undefined {
  if (KEY.test(text) || text.includes('\0') || text.includes('\ufffd')) return undefined;
  const kind = /\.sql$/i.test(name) ? 'sql' : /\.prisma$/i.test(name) ? 'prisma' : 'code';
  const read = apart(text, kind === 'sql');
  if (!read || !STATEMENT[kind].test(read.code)) return undefined;
  // One that does nothing holds nothing but what is written out in it, and a migration's words are often rows.
  const all = kind === 'sql' || !DOES.test(read.code.replace(WRAPS, ' '));
  const strings = read.strings.flatMap((s) => [s, unescaped(s)]);
  const numbers = all ? (read.code.match(/\b\d[\d_]{5,}\b/g) ?? []) : [];
  const words = (s: string) => /^[a-z]+$/.test(s) && kind === 'sql';
  return [
    ...text.split(/\r?\n/).flatMap(givenToSecrets),
    ...numbers,
    ...strings.flatMap((s) => (all ? (words(s) ? [] : [...(s.length >= 4 ? [s] : []), ...partsOf(s, 4), ...s.split(/\s+/).filter((w) => w.length >= 8 && !words(w))]) : LOOKS_MADE.test(s) ? partsOf(s) : [])),
  ];
}

// The whole of a plain file of no more than MAX_BYTES, never through a link.
function whole(path: string): Buffer | undefined {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const st = fstatSync(fd);
    // A second name for the file may be another kind of file's.
    if (!st.isFile() || st.nlink > 1 || st.size > MAX_BYTES) return undefined;
    const buf = Buffer.alloc(st.size);
    return readSync(fd, buf, 0, buf.length, 0) === st.size ? buf : undefined;
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export function secretSources(folder: string): SecretSources {
  const files: SecretSource[] = [];
  const folders = new Set<string>();
  const values = new Set<string>();
  const queue: { dir: string; closed: boolean }[] = [{ dir: '', closed: false }];
  for (let dirs = 0; queue.length && dirs < MAX_DIRS && files.length < MAX_FILES; dirs++) {
    const { dir, closed } = queue.shift()!;
    let entries: Dirent[];
    try {
      entries = readdirSync(join(folder, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    // A Dirent of a link is neither a folder nor a file, so no link is followed.
    for (const e of entries) {
      const at = dir ? `${dir}/${e.name}` : e.name;
      const says = onlySaysSecret(e.name);
      if (secretName(e.name) && !says) continue;
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) queue.push({ dir: at, closed: closed || says });
        continue;
      }
      if (!e.isFile() || !(closed || says) || !SOURCE.test(e.name) || files.length >= MAX_FILES) continue;
      const bytes = whole(join(folder, at));
      const found = bytes && valuesOfSource(e.name, bytes.toString('utf8'));
      if (!found) continue;
      files.push({ file: at, sha256: digest(bytes) });
      found.forEach((v) => values.add(v));
      for (let up = dirname(at); up !== '.' && up.split('/').some((p) => secretName(p)); up = dirname(up)) folders.add(up);
    }
  }
  return { files, folders: [...folders], values: [...values] };
}

// Whether those files are still what was read before the run.
export const sameSources = (folder: string, files: SecretSource[]) =>
  files.every((f) => {
    const bytes = whole(join(folder, f.file));
    return bytes !== undefined && digest(bytes) === f.sha256;
  });

// Whether a place is in one of them, however its path is written.
export const inSources = (files: SecretSource[], file: string) => files.some((f) => f.file === file.replace(/^\.\//, ''));
