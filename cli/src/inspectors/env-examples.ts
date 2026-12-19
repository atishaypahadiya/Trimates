import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ENV_EXAMPLE_PART } from '../sandbox/fence.js';

// The example env files an inspector that reads them may read: by suffix, at the top of the folder it
// inspects, where Erlang looks for them. What it reports may name a key and the file, never a value, so
// Trimates reads the same files itself and hides every value in all that comes back (CONTRACT.md).

const EXAMPLE = new RegExp(`^${ENV_EXAMPLE_PART}$`, 'i');
export const isEnvExample = (name: string) => EXAMPLE.test(name);

// Far more than any example file holds; a bigger one is not read whole, and is not let through.
const MAX_BYTES = 256 * 1024;
const HIDDEN = '[hidden]';

// The value whole, and the parts of a URL that can carry what is private: its password, user, host and query
// values. A part shorter than 8 characters (a port, a flag) or a plain lowercase word (postgres) cannot be
// told from ordinary text and is left; a password is hidden from 4.
function partsOf(value: string): string[] {
  const parts = value.length >= 8 ? [value] : [];
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return parts;
  }
  const decoded = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const fragment = (s: string) => s.length >= 8 && !/^[a-z]+$/.test(s);
  return [
    ...parts,
    ...[u.password, decoded(u.password)].filter((s) => s.length >= 4),
    ...[u.username, decoded(u.username), u.hostname, ...u.searchParams.values()].filter(fragment),
  ];
}

// Every value in the folder's example files, longest first so a whole value goes before its parts. unsafe
// names one that cannot be read whole here, whose values could then not be hidden: the run does without them.
export function exampleValues(folder: string): { values: string[] } | { unsafe: string } {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return { values: [] };
  }
  const values = new Set<string>();
  for (const name of names.filter(isEnvExample).sort()) {
    let text: string;
    try {
      // A link is followed, as the inspector's read would be.
      const st = statSync(join(folder, name));
      if (!st.isFile()) return { unsafe: `${name} is not a file` };
      if (st.size > MAX_BYTES) return { unsafe: `${name} is larger than ${MAX_BYTES / 1024} KB` };
      text = readFileSync(join(folder, name), 'utf8');
    } catch (error) {
      return { unsafe: `${name} could not be read (${(error as NodeJS.ErrnoException).code ?? 'error'})` };
    }
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?[A-Za-z_]\w*\s*=\s*(.*)$/.exec(line);
      if (!m) continue;
      const value = m[1]!.trim().replace(/^(["'])(.*)\1$/, '$2');
      for (const part of partsOf(value)) values.add(part);
    }
  }
  return { values: [...values].sort((a, b) => b.length - a.length) };
}

export function hiding(values: string[]): (text: string) => string {
  if (!values.length) return (text) => text;
  return (text) => {
    let out = text;
    for (const v of values) if (out.includes(v)) out = out.split(v).join(HIDDEN);
    return out;
  };
}
