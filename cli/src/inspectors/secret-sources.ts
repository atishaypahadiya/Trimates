import { closeSync, constants, type Dirent, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { secretName } from '../tools/paths.js';
import { titleOf } from '../ui/titles.js';
import { countOf, type Finding, type InspectorResult } from './types.js';

// Source files closed to an inspector for nothing but the word "secret" in their name or a folder's: rotate-secret.ts,
// migrations/0007_secrets.sql. Trimates reads each first, by what is in it and not by its ending, and opens those very
// files alone, for a run of their own. No list of the values in them can be whole, and an inspector quotes, joins and
// shortens what it reads, so none of its words of that run are passed on: only which check, in which file, on which line.
const SOURCE = /\.(?:[cm]?[jt]sx?|sql|prisma)$/i;
const SKIP = new Set(['node_modules', '.git']);
const MAX_DIRS = 5000;
const MAX_FILES = 200;
const MAX_BYTES = 256 * 1024;

// folders: those on the way to them that the word closed as well, for their names to be listed.
export type SecretSources = { files: string[]; folders: string[] };

// Closed by that word alone: .env.secret.ts and secret-credentials.json have another reason.
const onlySaysSecret = (part: string) => secretName(part) && !part.startsWith('.') && !secretName(part.replace(/secret/gi, 'x'));

const KEY = /-----BEGIN [A-Z0-9 ]*(?:KEY|CERTIFICATE|MESSAGE)|PuTTY-User-Key-File|b3BlbnNzaC1rZXktdjE|"private_key"/;
const STATEMENT = {
  code: /^\s*(?:import\b|export\s+(?:default|const|let|var|function|async|class|abstract|type|interface|enum|declare|namespace|\{|\*|=)|(?:const|let|var)\s+[\w${[]|(?:async\s+)?function\b|(?:abstract\s+)?class\s|(?:declare|type|interface|enum|namespace)\s+\w|module\.exports|exports\.\w)/m,
  sql: /^\s*(?:create|alter|insert\s+into|update|delete\s+from|drop|grant|revoke|select|begin|do|comment\s+on|with|truncate)\b/im,
  prisma: /^\s*(?:model|enum|datasource|generator|type|view)\s+\w+\s*\{/m,
};
// The code without its strings and comments. Undefined where one never ends: then nothing after it is known to be a
// string or not.
function codeOf(text: string, sql: boolean): string | undefined {
  let code = '';
  // How deep in braces each open ${ is.
  const holes: number[] = [];
  let depth = 0;
  let i = 0;
  const until = (end: string): boolean => {
    for (; i < text.length; i++) {
      if (!sql && text[i] === '\\') i++;
      else if (end === '`' && text.startsWith('${', i)) {
        holes.push(depth);
        i += 2;
        return true;
      } else if (text.startsWith(end, i)) {
        if (sql && end === "'" && text[i + 1] === "'") {
          i++;
          continue;
        }
        i += end.length;
        return true;
      } else if (!sql && end !== '`' && text[i] === '\n') {
        // A quote inside a regular expression: it was no string.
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
  return holes.length ? undefined : code;
}

// Whether it is a program, and no key, list of settings or anything else under the name of one.
export function isProgram(name: string, text: string): boolean {
  if (KEY.test(text) || text.includes('\0') || text.includes('\ufffd')) return false;
  const kind = /\.sql$/i.test(name) ? 'sql' : /\.prisma$/i.test(name) ? 'prisma' : 'code';
  const code = codeOf(text, kind === 'sql');
  return code !== undefined && STATEMENT[kind].test(code);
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

export function secretSources(folder: string): SecretSources {
  const files: string[] = [];
  const folders = new Set<string>();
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
      if (!bytes || !isProgram(e.name, bytes.toString('utf8'))) continue;
      files.push(at);
      for (let up = dirname(at); up !== '.' && up.split('/').some((p) => secretName(p)); up = dirname(up)) folders.add(up);
    }
  }
  return { files, folders: [...folders] };
}

const sameOne = (f: Finding) => JSON.stringify([f.rule, f.severity, f.file, f.line]);
// A line past the end is none, and a number out of the file could stand there.
const isPlace = (folder: string, { file, line }: Finding) => {
  try {
    if (file.startsWith('/') || file.split('/').includes('..') || !lstatSync(join(folder, file)).isFile()) return false;
    return line === undefined || line <= readFileSync(join(folder, file), 'utf8').split('\n').length;
  } catch {
    return false;
  }
};

// shut: the run with those files closed, whose words may be passed on. open: the run with them open, which saw more, so
// what is a problem is its to say and how it is put is not.
export function withSecretSources({ folder, name, checks, shut, open }: { folder: string; name: string; checks: readonly string[]; shut: InspectorResult; open: InspectorResult }): InspectorResult {
  const { notRead, ...known } = shut;
  const unread = (why: string) => ({ ...known, partial: [shut.partial, `the source files with "secret" in their path were not judged: ${why}`].filter(Boolean).join('; ') });
  if (open.status === 'error') return unread(open.ended === 'timedOut' ? `${name} did not finish with them` : `${name} failed on them`);
  const said = new Map<string, Finding[]>();
  for (const f of shut.findings) said.set(sameOne(f), [...(said.get(sameOne(f)) ?? []), f]);
  let left = 0;
  const added: Finding[] = [];
  // Which findings it told as one, by a number and not by its own name for them.
  const groups: string[] = [];
  const group = (joined: string) => `open ${groups.includes(joined) ? groups.indexOf(joined) : groups.push(joined) - 1}`;
  const findings = open.findings.flatMap((f): Finding[] => {
    const had = said.get(sameOne(f))?.shift();
    if (had) return [had];
    // A finding on no file is on a route or a table, whose name can be out of such a file.
    if (!checks.includes(f.rule) || !isPlace(folder, f)) {
      left++;
      return [];
    }
    const title = titleOf(f.rule);
    const own = { rule: f.rule, severity: f.severity, ...(f.harm ? { harm: f.harm } : {}), file: f.file, ...(f.line ? { line: f.line } : {}), message: `${title}. It shows once the files with "secret" in their path are read, so ${name}'s own words are left out: they could quote one.`, ...(f.look ? { look: f.look } : {}), ...(f.joined !== undefined ? { joined: group(f.joined) } : {}) };
    added.push(own);
    return [own];
  });
  // A check that stopped there may have found it with them closed.
  if (open.partial) findings.push(...[...said.values()].flat());
  // What the run with them closed could not read is mostly these files; what the other could not read may be named after what is in them.
  const partial = [
    ...(open.partial ? [shut.partial ?? `${name} could not judge everything once it read the files with "secret" in their path`] : []),
    ...(left ? [`${left} more finding${left === 1 ? '' : 's'} at no place in a file, left out since a name in ${left === 1 ? 'it' : 'them'} could be out of a file with "secret" in its path`] : []),
  ].join('; ');
  const { partial: _, ...rest } = known;
  const same = !left && open.partial && open.notRead && JSON.stringify(open.notRead) === JSON.stringify(notRead);
  return {
    ...rest,
    status: open.partial && shut.status === 'findings' ? 'findings' : open.status,
    counts: countOf(findings),
    findings,
    ...(partial ? { partial } : {}),
    ...(same ? { notRead } : {}),
    ms: shut.ms + open.ms,
    raw: [...shut.raw, ...added.map((f) => `${f.severity} ${f.rule} ${f.file}${f.line ? `:${f.line}` : ''}`)],
  };
}
