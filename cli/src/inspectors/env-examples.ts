import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The example env files an inspector that reads them may read: by suffix, at the top of the folder it
// inspects, where Erlang looks for them. What it reports may name a key and the file, never a value, so
// Trimates reads the same files itself, lets the inspector read those very files and no other, hides every
// value in all that comes back, and keeps nothing if a file changed while it ran (cli/CONTRACT.md).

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

// Everything in one file that is to be hidden. Assignments are read as Erlang reads them, and as other
// grammars do (KEY: value, a key with a dot or a dash, an inline comment, a commented-out line); and since an
// inspector may say a line back however it read it, every other run of 8 or more characters on any line,
// comments and the lines of a value that spans several included, is hidden too. Only in that free text is
// what a finding may name left: an env file's name, and a key this file assigns on a line of its own, not
// commented out and not inside a value. A value is never left for looking like one.
function secretsIn(text: string): string[] {
  const secrets: string[] = [];
  const keys = new Set<string>();
  let open: string | undefined;
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    // A line inside a value is read like any other, and hidden whole; it only never names a key. So a wrong
    // guess that a value goes on can hide more, never less.
    const inside = open !== undefined;
    if (inside) {
      if (line.trim().length >= 8) secrets.push(line.trim());
      if (line.includes(open!)) open = undefined;
    }
    const m = /^\s*(#?)\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*[=:]\s*(.*)$/.exec(line);
    if (!m) continue;
    if (!m[1] && !inside) keys.add(m[2]!);
    const raw = m[3]!.trim();
    const quote = /^["'`]/.exec(raw)?.[0];
    // It goes on to the next lines only when its opening quote is not closed on this one, comment or not.
    if (!inside && quote && raw.indexOf(quote, 1) === -1) open = quote;
    for (const value of [raw, raw.replace(/\s+#.*$/, '')]) secrets.push(...partsOf(value.replace(/^(["'`])(.*)\1$/, '$2')));
  }
  for (const line of lines)
    for (const token of line.split(/[\s=:"'`#,;()[\]{}<>]+/)) {
      const t = token.replace(/[.,;!?]+$/, '');
      if (!ordinary(t) && !keys.has(t) && !/^\.env\b/i.test(t)) secrets.push(t);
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
    for (const part of secretsIn(bytes.toString('utf8'))) values.add(part);
  }
  return { values: [...values].sort((a, b) => b.length - a.length), files };
}

// Whether the folder's example files are still those read before the run, byte for byte, and no other.
export function unchanged(folder: string, files: ExampleFile[]): boolean {
  const now = exampleValues(folder);
  return 'files' in now && JSON.stringify(now.files) === JSON.stringify(files);
}

export function hiding(values: string[]): (text: string) => string {
  if (!values.length) return (text) => text;
  return (text) => {
    let out = text;
    for (const v of values) if (out.includes(v)) out = out.split(v).join(HIDDEN);
    return out;
  };
}
