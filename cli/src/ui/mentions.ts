import { readdirSync, statSync } from 'node:fs';
import { isSecret, oneLine, resolvePath, tidy } from '../tools/paths.js';
import { type Found, walk } from '../tools/walk.js';

// The @word the cursor is in: start is the @, end is where the word ends, query what is typed before the cursor.
export type Mention = { start: number; end: number; query: string };
export type Suggestion = { path: string; dir: boolean };

// Enough of a project to find any file in it by a few letters, and quick to list.
const MAX_FILES = 20_000;
const MAX_SUGGESTIONS = 50;
// A tree read this recently is still good enough to suggest from.
const FRESH_MS = 15_000;

// An @ at the start or after a space opens the menu; one inside a word, as in an email address, does not.
export function mentionAt(value: string, cursor: number): Mention | undefined {
  let start = cursor;
  while (start > 0 && !/\s/.test(value[start - 1]!)) start--;
  // In a ! command the word can start right after the !.
  if (start === 0 && value.startsWith('!')) start = 1;
  if (value[start] !== '@') return undefined;
  let end = cursor;
  while (end < value.length && !/\s/.test(value[end]!)) end++;
  const query = value.slice(start + 1, cursor);
  if (query.startsWith('"')) return undefined;
  return { start, end, query };
}

// Where a query names a folder outside the working directory to list instead of searching the tree.
const rooted = (query: string) => /^(~\/|\.\.\/|\/)/.test(query) || query === '~' || query === '..';

// How well a path answers what was typed: the name starting with it, then holding it, then the path holding
// it, then its letters in order; nearer the top and shorter first. Undefined when the letters are not there.
export function score(path: string, query: string): number | undefined {
  const p = path.toLowerCase();
  const q = query.toLowerCase();
  const trimmed = p.endsWith('/') ? p.slice(0, -1) : p;
  const name = trimmed.slice(trimmed.lastIndexOf('/') + 1);
  const depth = (trimmed.match(/\//g) ?? []).length;
  const tie = depth * 2 + p.length / 100;
  if (!q) return 0;
  if (name.startsWith(q)) return 400 - tie;
  if (name.includes(q)) return 300 - tie;
  if (p.includes(q)) return 200 - tie;
  let i = 0;
  for (const c of p) if (c === q[i]) i++;
  return i === q.length ? 100 - tie : undefined;
}

// Best first; among equals, folders, then names without a dot in front, then by name.
const hidden = (path: string) => Number(/(^|\/)\.[^/]+\/?$/.test(path));
const byRank = (a: Suggestion & { rank: number }, b: Suggestion & { rank: number }) =>
  b.rank - a.rank || Number(b.dir) - Number(a.dir) || hidden(a.path) - hidden(b.path) || a.path.localeCompare(b.path);

function listFolder(query: string, cwd: string, home: string): Suggestion[] {
  const slash = query.lastIndexOf('/');
  const folderPart = query === '~' || query === '..' ? `${query}/` : query.slice(0, slash + 1);
  const name = query === '~' || query === '..' ? '' : query.slice(slash + 1);
  const folder = resolvePath(folderPart, { cwd, home });
  if (isSecret(folder, home)) return [];
  let entries: { name: string; dir: boolean }[];
  try {
    entries = readdirSync(folder, { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory() || (e.isSymbolicLink() && isFolder(`${folder}/${e.name}`)) }));
  } catch {
    return [];
  }
  return entries
    .filter((e) => (name.startsWith('.') || !e.name.startsWith('.')) && !isSecret(`${folder}/${e.name}`, home))
    .map((e) => ({ path: `${folderPart}${e.name}${e.dir ? '/' : ''}`, dir: e.dir, rank: score(`${e.name}${e.dir ? '/' : ''}`, name) }))
    .filter((e): e is Suggestion & { rank: number } => e.rank !== undefined)
    .sort(byRank)
    .slice(0, MAX_SUGGESTIONS)
    .map(({ path, dir }) => ({ path, dir }));
}

const isFolder = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

// The files under each working directory, read once in the background and again when stale.
export class MentionIndex {
  private trees = new Map<string, { at: number; files: Found[]; done: boolean }>();

  constructor(
    private readonly home: string,
    private readonly changed: () => void,
  ) {}

  private tree(cwd: string): Found[] {
    const known = this.trees.get(cwd);
    if (known && (Date.now() - known.at < FRESH_MS || !known.done)) return known.files;
    const next = { at: Date.now(), files: known?.files ?? [], done: false };
    this.trees.set(cwd, next);
    void (async () => {
      const files: Found[] = [];
      // Breadth first, so the top of the project is there first and shows while the rest is read.
      for await (const f of walk(cwd, { home: this.home, maxEntries: MAX_FILES })) {
        files.push(f);
        if (files.length % 2000 === 0) {
          next.files = [...files];
          this.changed();
        }
      }
      next.files = files;
      next.done = true;
      this.changed();
    })();
    return next.files;
  }

  suggest(query: string, cwd: string): Suggestion[] {
    if (rooted(query)) return listFolder(query, cwd, this.home);
    // A folder the query names exactly lists what is in it, the way the menu walks down into folders.
    if (query.endsWith('/') && isFolder(resolvePath(query, { cwd, home: this.home }))) return listFolder(query, cwd, this.home);
    const ranked: (Suggestion & { rank: number })[] = [];
    for (const f of this.tree(cwd)) {
      // An empty query shows the top level; anything typed searches every depth.
      if (!query && f.rel.includes('/')) continue;
      const path = f.dir ? `${f.rel}/` : f.rel;
      const rank = score(path, query);
      if (rank !== undefined) ranked.push({ path, dir: f.dir, rank });
    }
    return ranked
      .sort(byRank)
      .slice(0, MAX_SUGGESTIONS)
      .map(({ path, dir }) => ({ path, dir }));
  }
}

// Characters a shell reads as themselves in a word; any other name is quoted, since a file can be called
// $(anything) or a;b, and ~ stays outside the quotes so the shell still expands it.
const SHELL_SAFE = /^[A-Za-z0-9_./+,:=%@-]*$/;
export function forShell(path: string): string {
  const [lead, rest] = path.startsWith('~/') ? ['~/', path.slice(2)] : ['', path];
  // A name starting with - would read as an option.
  const named = !lead && rest.startsWith('-') ? `./${rest}` : rest;
  return lead + (SHELL_SAFE.test(named) ? named : `'${named.replace(/'/g, `'\\''`)}'`);
}

// What accepting a suggestion puts in place of the word: text replaces from..to, and the cursor goes after it.
// A folder keeps the menu open on what is in it; a file ends the word with a space, the one already there if
// there is one. In a ! command the shell gets the path itself, without the @. A name with a space goes in
// quotes, which ends the word too.
export function accept(value: string, at: Mention, s: Suggestion, shell: boolean): { from: number; to: number; text: string } {
  const spaced = /\s/.test(s.path);
  const word = shell && (!s.dir || spaced || !SHELL_SAFE.test(s.path)) ? forShell(s.path) : spaced ? `@"${s.path}"` : `@${s.path}`;
  if (s.dir && !spaced && !(shell && word !== `@${s.path}`)) return { from: at.start, to: at.end, text: word };
  return { from: at.start, to: value[at.end] === ' ' ? at.end + 1 : at.end, text: `${word} ` };
}

export type Reference = { word: string; path: string; dir: boolean };

// Every @path in a message, read as the person meant it: a path from the working directory, ~ or /.
// Words that are not paths, such as @someone, are left alone; one that looks like a path but leads
// nowhere, or to a credential, is an error to fix before sending.
export function references(text: string, cwd: string, home: string): { refs: Reference[]; error?: string } {
  const refs: Reference[] = [];
  for (const m of text.matchAll(/(?:^|\s)@(?:"([^"]+)"|(\S+))/g)) {
    const raw = (m[1] ?? m[2]!).replace(/[,.;:!?)]+$/, '');
    if (!raw) continue;
    const word = m[1] !== undefined ? `@"${m[1]}"` : `@${raw}`;
    const path = resolvePath(raw, { cwd, home });
    if (isSecret(path, home)) return { refs, error: `${word} holds credentials, which Trimates does not read` };
    let dir: boolean;
    try {
      dir = statSync(path).isDirectory();
    } catch {
      if (m[1] !== undefined || /[/.~]/.test(raw)) return { refs, error: `Nothing at ${word} in ${tidy(cwd, home)}` };
      continue;
    }
    refs.push({ word, path, dir });
  }
  return { refs };
}

// What the model is told alongside the message, so it need not guess what each @ means.
export function describeReferences(refs: Reference[], home: string): string | undefined {
  if (!refs.length) return undefined;
  const lines = refs.map((r) => oneLine(`${r.word} is the ${r.dir ? 'folder' : 'file'} ${tidy(r.path, home)}`));
  return `The user pointed at these with @:\n${[...new Set(lines)].join('\n')}`;
}
