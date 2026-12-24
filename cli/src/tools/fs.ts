import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { delimiter, join, relative, resolve } from 'node:path';
import { BLOCKED, holdsSecrets, isSecret, oneLine, resolvePath, SECRET_GLOBS, tidy } from './paths.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';
import { globMatcher, NOISE, walk } from './walk.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const int = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : undefined);
const lines = (n: number, one = 'line', many = 'lines') => `${n} ${n === 1 ? one : many}`;

export const blocked = (_verb: string, path: string, home: string): ToolOutcome => ({
  output: `${BLOCKED}: ${tidy(path, home)}. Trimates never reads credentials such as keys, tokens and .env files.`,
  isError: true,
  blocked: true,
  verb: 'Blocked',
  target: tidy(path, home),
  summary: 'Sensitive credential path',
  detail: [],
});

export const failed = (verb: string, target: string, message: string): ToolOutcome => ({ output: message, isError: true, verb, target, summary: message, detail: [], failed: true });

export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

const listDir: Tool = {
  spec: {
    name: 'list_dir',
    description:
      "List a folder's files and folders, with sizes. Works on any folder on this computer, not only the project: use ~ for the home folder. Skips .git, node_modules, .venv, __pycache__, dist and .next unless you list one of them directly.",
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Folder to list; relative paths are from the working directory. Default: the working directory.' },
        depth: { type: 'integer', description: 'How many levels down to go, 1 to 4. Default 1.' },
      },
    },
  },
  label: (input, ctx) => ({ verb: 'Listed', target: tidy(resolvePath(str(input.path) ?? '.', ctx), ctx.home) }),
  async run(input, ctx) {
    const dir = resolvePath(str(input.path) ?? '.', ctx);
    const target = tidy(dir, ctx.home);
    if (isSecret(dir, ctx.home)) return blocked('List', dir, ctx.home);
    const depth = int(input.depth, 1, 4) ?? 1;
    let info;
    try {
      info = await stat(dir);
    } catch {
      return failed('Listed', target, `No such folder: ${target}`);
    }
    if (!info.isDirectory()) return failed('Listed', target, `${target} is a file; use read_file to read it.`);
    const out: string[] = [];
    const MAX = 400;
    let more = 0;
    const visit = async (folder: string, level: number) => {
      let entries;
      try {
        entries = await readdir(folder, { withFileTypes: true });
      } catch {
        out.push(`${'  '.repeat(level)}(cannot read this folder)`);
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (e.name === '.git' || (e.isDirectory() && NOISE.has(e.name)) || e.name === '.DS_Store') continue;
        if (out.length >= MAX) {
          more++;
          continue;
        }
        const path = join(folder, e.name);
        const secret = isSecret(path, ctx.home);
        if (e.isDirectory()) {
          out.push(`${'  '.repeat(level)}${e.name}/${secret ? '  (credentials, not opened)' : ''}`);
          if (!secret && level + 1 < depth) await visit(path, level + 1);
        } else {
          let s = '';
          try {
            s = `  ${size((await stat(path)).size)}`;
          } catch {}
          out.push(`${'  '.repeat(level)}${e.name}${e.isSymbolicLink() ? ' (link)' : ''}${secret ? '' : s}`);
        }
      }
    };
    await visit(dir, 0);
    if (more) out.push(`[${more} more entries not shown]`);
    const n = out.length - (more ? 1 : 0);
    return { output: out.length ? `${target}\n${out.join('\n')}` : `${target} is empty.`, verb: 'Listed', target, summary: lines(n, 'entry', 'entries'), detail: out };
  },
};

// The first bytes of common binary files, so the model hears what a file is rather than its bytes.
const MAGIC: [RegExp, string][] = [
  [/^\x89PNG/, 'PNG image'],
  [/^\xff\xd8\xff/, 'JPEG image'],
  [/^GIF8/, 'GIF image'],
  [/^%PDF/, 'PDF document'],
  [/^PK\x03\x04/, 'ZIP archive (also .docx, .xlsx, .jar)'],
  [/^\x1f\x8b/, 'gzip archive'],
  [/^\xcf\xfa\xed\xfe|^\xca\xfe\xba\xbe/, 'Mach-O executable'],
  [/^\x7fELF/, 'ELF executable'],
  [/^SQLite format 3/, 'SQLite database'],
  [/^RIFF....WEBP/s, 'WebP image'],
  [/^\0asm/, 'WebAssembly module'],
];
const READ_LINES = 250;
const READ_BYTES = 10 * 1024 ** 2;

const readFileTool: Tool = {
  spec: {
    name: 'read_file',
    description: `Read a text file anywhere on this computer, with line numbers. Returns at most ${READ_LINES} lines per call and says how many the file has; ask for start_line and end_line to read further. Binary files come back as a short description.`,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The file; relative paths are from the working directory, ~ is the home folder.' },
        start_line: { type: 'integer', description: 'First line to read, from 1.' },
        end_line: { type: 'integer', description: `Last line to read; at most ${READ_LINES} lines are returned per call.` },
      },
      required: ['path'],
    },
  },
  label: (input, ctx) => ({ verb: 'Read', target: tidy(resolvePath(str(input.path) ?? '.', ctx), ctx.home) }),
  async run(input, ctx) {
    const given = str(input.path);
    if (!given) return failed('Read', '', 'read_file needs a path.');
    const file = resolvePath(given, ctx);
    const target = tidy(file, ctx.home);
    if (isSecret(file, ctx.home)) return blocked('Read', file, ctx.home);
    let info;
    try {
      info = await stat(file);
    } catch {
      return failed('Read', target, `No such file: ${target}`);
    }
    if (info.isDirectory()) return failed('Read', target, `${target} is a folder; use list_dir to see what is in it.`);
    const handle = await open(file, 'r');
    let buf: Buffer;
    try {
      buf = Buffer.alloc(Math.min(info.size, READ_BYTES));
      await handle.read(buf, 0, buf.length, 0);
    } finally {
      await handle.close();
    }
    const head = buf.subarray(0, 8000).toString('latin1');
    const kind = MAGIC.find(([re]) => re.test(head))?.[1];
    if (kind || buf.subarray(0, 8000).includes(0)) {
      const what = `${kind ?? 'Binary file'}, ${size(info.size)}`;
      return { output: `${target}: ${what}. Not text, so its contents are not shown.`, verb: 'Read', target, summary: what, detail: [] };
    }
    const all = buf.toString('utf8').split('\n');
    if (all.at(-1) === '') all.pop();
    const total = all.length;
    const start = Math.min(int(input.start_line, 1, Number.MAX_SAFE_INTEGER) ?? 1, Math.max(1, total));
    const end = Math.min(total, int(input.end_line, start, Number.MAX_SAFE_INTEGER) ?? start + READ_LINES - 1, start + READ_LINES - 1);
    const width = String(end).length;
    const shown = all.slice(start - 1, end).map((l, i) => `${String(start + i).padStart(width)}  ${l}`);
    const partial = start > 1 || end < total;
    const cut = info.size > READ_BYTES ? ` The file is ${size(info.size)}; only its first ${size(READ_BYTES)} were read.` : '';
    const note = partial ? `\n[lines ${start}-${end} of ${total}; ask for start_line ${end + 1} to read on]${cut}` : cut ? `\n[${cut.trim()}]` : '';
    return {
      output: total ? `${target}\n${shown.join('\n')}${note}` : `${target} is empty.`,
      verb: 'Read',
      target,
      summary: partial ? `lines ${start}–${end} of ${total}` : lines(total),
      detail: shown,
    };
  },
};

let rgPath: string | null | undefined;
// ripgrep on PATH, if it is there; looked for once.
export function ripgrep(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (rgPath === undefined) {
    rgPath = null;
    for (const dir of (env.PATH ?? '').split(delimiter)) {
      try {
        accessSync(join(dir, 'rg'), constants.X_OK);
        rgPath = join(dir, 'rg');
        break;
      } catch {}
    }
  }
  return rgPath ?? undefined;
}
// For tests: forget what was found, or pretend there is no rg.
export function setRipgrep(path: string | null | undefined) {
  rgPath = path;
}

// Runs rg and returns its first lines that keep accepts; stops it once it has given enough. --no-require-git:
// rg reads .gitignore only inside a git repository unless told, and the walk without rg reads it everywhere;
// the walk's noise folders are left out as it leaves them out.
// The model's glob is never passed as --glob, which would bring back files .gitignore leaves out: keep applies
// it, as the walk does.
function rgLines(rg: string, args: string[], cwd: string, max: number, signal: AbortSignal, keep: (line: string) => boolean = () => true): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(rg, ['--no-require-git', ...[...NOISE].map((n) => `--glob=!${n}`), ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    const out: string[] = [];
    let rest = '';
    let stderr = '';
    const stop = () => child.kill('SIGTERM');
    signal.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      const parts = (rest + chunk.toString('utf8')).split('\n');
      rest = parts.pop()!;
      for (const p of parts) if (out.length < max && keep(p)) out.push(p);
      if (out.length >= max) stop();
    });
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      signal.removeEventListener('abort', stop);
      if (rest && out.length < max && keep(rest)) out.push(rest);
      // rg exits 1 when nothing matched, and 2 when some file could not be read but others were.
      if (code === 2 && !out.length && stderr.trim()) reject(new Error(stderr.trim().split('\n')[0]));
      else resolve(out);
    });
  });
}

const searchRoot = (input: Record<string, unknown>, ctx: ToolContext) => resolvePath(str(input.path) ?? '.', ctx);

const globFiles: Tool = {
  spec: {
    name: 'glob_files',
    description: 'Find files by name with a glob such as "**/*.ts" or "PLAN.md", under a folder anywhere on this computer. Follows .gitignore.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'The glob. Without a slash it matches file names at any depth.' },
        path: { type: 'string', description: 'Folder to search under. Default: the working directory.' },
        max_results: { type: 'integer', description: 'At most this many, up to 500. Default 100.' },
      },
      required: ['pattern'],
    },
  },
  label: (input, ctx) => ({ verb: 'Found', target: `${str(input.pattern) ?? ''} in ${tidy(searchRoot(input, ctx), ctx.home)}` }),
  async run(input, ctx) {
    const pattern = str(input.pattern);
    const root = searchRoot(input, ctx);
    const target = `${pattern ?? ''} in ${tidy(root, ctx.home)}`;
    if (!pattern) return failed('Found', target, 'glob_files needs a pattern.');
    if (isSecret(root, ctx.home)) return blocked('Find', root, ctx.home);
    const max = int(input.max_results, 1, 500) ?? 100;
    const matches = globMatcher(pattern);
    const found: string[] = [];
    let more = false;
    try {
      // From a folder that holds credential folders, only the walk, which checks every path, is safe.
      const rg = holdsSecrets(root, ctx.home) ? undefined : ripgrep(ctx.env);
      if (rg) {
        const all = await rgLines(rg, ['--files', '--color', 'never', ...SECRET_GLOBS.map((g) => `--iglob=!${g}`), '.'], root, max + 1, ctx.signal, (l) => matches(l.replace(/^\.\//, '')));
        found.push(...all.map((l) => l.replace(/^\.\//, '')).filter((l) => !isSecret(join(root, l), ctx.home)));
      } else
        for await (const f of walk(root, { signal: ctx.signal, home: ctx.home })) {
          if (f.dir || !matches(f.rel)) continue;
          found.push(f.rel);
          if (found.length > max) break;
        }
    } catch (error) {
      return failed('Found', target, `The search failed: ${(error as Error).message}`);
    }
    if (found.length > max) {
      found.length = max;
      more = true;
    }
    found.sort();
    const summary = found.length ? `${lines(found.length, 'file', 'files')}${more ? ' (more not shown)' : ''}` : 'no files';
    return { output: found.length ? `${found.join('\n')}${more ? `\n[stopped at ${max}; narrow the pattern or folder for the rest]` : ''}` : `No files match ${pattern} under ${tidy(root, ctx.home)}.`, verb: 'Found', target, summary, detail: found };
  },
};

const grepText: Tool = {
  spec: {
    name: 'grep_text',
    description: 'Search the text of files under a folder anywhere on this computer and get file:line: matching line. Plain text by default; set regex for a regular expression. Follows .gitignore and skips binary files.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to look for.' },
        path: { type: 'string', description: 'Folder or file to search. Default: the working directory.' },
        glob: { type: 'string', description: 'Only files whose names match this glob, such as "*.py".' },
        regex: { type: 'boolean', description: 'Read query as a regular expression. Default false.' },
        max_matches: { type: 'integer', description: 'At most this many lines, up to 500. Default 100.' },
      },
      required: ['query'],
    },
  },
  label: (input, ctx) => ({ verb: 'Searched', target: `"${str(input.query) ?? ''}" in ${tidy(searchRoot(input, ctx), ctx.home)}` }),
  async run(input, ctx) {
    const query = typeof input.query === 'string' ? input.query : '';
    const root = searchRoot(input, ctx);
    const target = `"${query}" in ${tidy(root, ctx.home)}`;
    if (!query) return failed('Searched', target, 'grep_text needs a query.');
    if (isSecret(root, ctx.home)) return blocked('Search', root, ctx.home);
    const max = int(input.max_matches, 1, 500) ?? 100;
    const regex = input.regex === true;
    const glob = str(input.glob);
    let found: string[] = [];
    let info;
    try {
      info = await stat(root);
    } catch {
      return failed('Searched', target, `No such file or folder: ${tidy(root, ctx.home)}`);
    }
    try {
      const rg = holdsSecrets(root, ctx.home) ? undefined : ripgrep(ctx.env);
      if (rg) {
        // The exclusions are matched whatever the case, as APFS matches names. Every file rg names is checked
        // again all the same, as glob_files does.
        const args = ['--line-number', '--no-heading', '--with-filename', '--null', '--color', 'never', '--max-columns', '300', '--max-columns-preview'];
        args.push(...SECRET_GLOBS.map((g) => `--iglob=!${g}`));
        if (!regex) args.push('--fixed-strings');
        args.push('-e', query, '--', info.isDirectory() ? '.' : root);
        const base = info.isDirectory() ? root : ctx.cwd;
        const only = glob ? globMatcher(glob) : () => true;
        const inGlob = (l: string) => {
          const cut = l.indexOf('\0');
          return cut >= 0 && only(relative(base, resolve(base, l.slice(0, cut))));
        };
        found = (await rgLines(rg, args, base, max + 1, ctx.signal, inGlob)).flatMap((l) => {
          const cut = l.indexOf('\0');
          if (cut < 0) return [];
          const file = l.slice(0, cut);
          return isSecret(resolve(base, file), ctx.home) ? [] : [`${file.replace(/^\.\//, '')}:${l.slice(cut + 1)}`];
        });
      } else {
        let test: (line: string) => boolean;
        try {
          const re = regex ? new RegExp(query) : undefined;
          test = re ? (l) => re.test(l) : (l) => l.includes(query);
        } catch (error) {
          return failed('Searched', target, `Not a valid regular expression: ${(error as Error).message}`);
        }
        const only = glob ? globMatcher(glob) : () => true;
        const files = info.isDirectory() ? walk(root, { signal: ctx.signal, home: ctx.home }) : (async function* () {
          yield { path: root, rel: relative(ctx.cwd, root), dir: false };
        })();
        outer: for await (const f of files) {
          if (f.dir || !only(f.rel)) continue;
          let text: string;
          try {
            const s = await stat(f.path);
            if (s.size > 2 * 1024 ** 2) continue;
            const buf = await readFile(f.path);
            if (buf.subarray(0, 8000).includes(0)) continue;
            text = buf.toString('utf8');
          } catch {
            continue;
          }
          const rows = text.split('\n');
          for (let i = 0; i < rows.length; i++) {
            if (!test(rows[i]!)) continue;
            found.push(`${f.rel}:${i + 1}:${rows[i]!.slice(0, 300)}`);
            if (found.length > max) break outer;
          }
        }
      }
    } catch (error) {
      return failed('Searched', target, `The search failed: ${(error as Error).message}`);
    }
    const more = found.length > max;
    if (more) found.length = max;
    const files = new Set(found.map((l) => l.slice(0, l.indexOf(':')))).size;
    const summary = found.length ? `${lines(found.length, 'match', 'matches')} in ${lines(files, 'file', 'files')}${more ? ' (more not shown)' : ''}` : 'no matches';
    return {
      output: found.length ? `${found.join('\n')}${more ? `\n[stopped at ${max} matches; narrow the search for the rest]` : ''}` : `No matches for ${JSON.stringify(query)} under ${tidy(root, ctx.home)}.`,
      verb: 'Searched',
      target,
      summary,
      detail: found,
    };
  },
};

const setWorkdir: Tool = {
  spec: {
    name: 'set_workdir',
    description: 'Change the working directory, when the user wants to work in another project or folder. Relative paths in later calls start from it.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'The folder; ~ is the home folder.' } }, required: ['path'] },
  },
  label: (input, ctx) => ({ verb: 'Moved to', target: tidy(resolvePath(str(input.path) ?? '.', ctx), ctx.home) }),
  async run(input, ctx) {
    const dir = resolvePath(str(input.path) ?? '.', ctx);
    const target = tidy(dir, ctx.home);
    if (isSecret(dir, ctx.home)) return blocked('Move to', dir, ctx.home);
    try {
      if (!(await stat(dir)).isDirectory()) return failed('Moved to', target, `${target} is not a folder.`);
    } catch {
      return failed('Moved to', target, `No such folder: ${target}`);
    }
    ctx.setCwd(dir);
    return { output: `The working directory is now ${oneLine(target)}.`, verb: 'Moved to', target, summary: 'working directory', detail: [] };
  },
};

export const FS_TOOLS = [listDir, readFileTool, globFiles, grepText, setWorkdir];
