import { opendir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { isSecret } from './paths.js';

// Folders that are almost never what anyone means, and can hold hundreds of thousands of files.
export const NOISE = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', '.next', '.turbo', '.cache', 'build', '.DS_Store']);

export type Found = { path: string; rel: string; dir: boolean };

// A glob as a regular expression: ** across folders, * and ? within a name, {a,b} and [abc].
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end === -1) re += '\\{';
      else {
        re += `(?:${glob
          .slice(i + 1, end)
          .split(',')
          .map((p) => globToRegExp(p).source.slice(1, -1))
          .join('|')})`;
        i = end;
      }
    } else if (c === '[') {
      const end = glob.indexOf(']', i);
      if (end === -1) re += '\\[';
      else {
        re += `[${glob.slice(i + 1, end).replace(/^!/, '^')}]`;
        i = end;
      }
    } else re += c.replace(/[.+^$()|\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

// A glob without a slash matches a name anywhere, as rg and .gitignore read one.
export function globMatcher(glob: string): (rel: string) => boolean {
  const re = globToRegExp(glob.replace(/^\.\//, ''));
  return glob.includes('/') ? (rel) => re.test(rel) : (rel) => re.test(rel.slice(rel.lastIndexOf('/') + 1));
}

type Rule = { re: (rel: string) => boolean; negate: boolean; dirOnly: boolean };

// The lines of one .gitignore, relative to its folder. Last match wins, as in git.
function parseIgnore(text: string): Rule[] {
  const rules: Rule[] = [];
  for (let line of text.split('\n')) {
    line = line.replace(/\s+$/, '');
    if (!line || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    if (negate) line = line.slice(1);
    const dirOnly = line.endsWith('/');
    if (dirOnly) line = line.slice(0, -1);
    const anchored = line.includes('/');
    const re = globToRegExp(line.replace(/^\//, ''));
    rules.push({ negate, dirOnly, re: anchored ? (rel) => re.test(rel) : (rel) => re.test(rel.slice(rel.lastIndexOf('/') + 1)) });
  }
  return rules;
}

export type WalkOptions = { signal?: AbortSignal; gitignore?: boolean; noise?: boolean; maxEntries?: number; maxDepth?: number; home?: string; onSecret?: (rel: string, dir: boolean) => void };

// Every file and folder under root, breadth first, skipping credentials always, noise folders and what
// .gitignore lists unless told not to, and stopping after maxEntries so a huge tree stays quick.
export async function* walk(root: string, options: WalkOptions = {}): AsyncGenerator<Found> {
  const { signal, gitignore = true, noise = true, maxEntries = 50_000, maxDepth = 64 } = options;
  const queue: { dir: string; depth: number; rules: { base: string; rules: Rule[] }[] }[] = [{ dir: root, depth: 0, rules: [] }];
  let seen = 0;
  while (queue.length) {
    const { dir, depth, rules: inherited } = queue.shift()!;
    if (signal?.aborted) return;
    let rules = inherited;
    if (gitignore) {
      try {
        rules = [...inherited, { base: dir, rules: parseIgnore(await readFile(join(dir, '.gitignore'), 'utf8')) }];
      } catch {}
    }
    let handle;
    try {
      handle = await opendir(dir);
    } catch {
      continue;
    }
    const entries: { name: string; isDir: boolean }[] = [];
    for await (const e of handle) entries.push({ name: e.name, isDir: e.isDirectory() });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (++seen > maxEntries) return;
      const path = join(dir, e.name);
      if (isSecret(path, options.home)) {
        options.onSecret?.(relative(root, path).split(sep).join('/'), e.isDir);
        continue;
      }
      if (e.isDir && noise && NOISE.has(e.name)) continue;
      if (e.name === '.git') continue;
      // From the home folder, ~/Library holds every app's data and would use up the walk before anything else.
      if (e.isDir && e.name === 'Library' && options.home && dir === options.home) continue;
      if (gitignore && ignored(path, e.isDir, rules)) continue;
      const rel = relative(root, path).split(sep).join('/');
      yield { path, rel, dir: e.isDir };
      if (e.isDir && depth + 1 < maxDepth) queue.push({ dir: path, depth: depth + 1, rules });
    }
  }
}

function ignored(path: string, dir: boolean, sets: { base: string; rules: Rule[] }[]): boolean {
  let out = false;
  for (const { base, rules } of sets) {
    const rel = relative(base, path).split(sep).join('/');
    for (const r of rules) if ((!r.dirOnly || dir) && r.re(rel)) out = !r.negate;
  }
  return out;
}
