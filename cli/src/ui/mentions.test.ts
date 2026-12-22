import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accept, describeReferences, forShell, MentionIndex, mentionAt, references, score } from './mentions.js';

// home holds shop, the project, and a credentials folder; shop has a .gitignore and the usual noise.
let home: string;
let shop: string;
beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-mentions-')));
  shop = join(home, 'shop');
  for (const d of ['src/components', 'node_modules/react', '.git', 'dist', 'logs', 'my docs']) mkdirSync(join(shop, d), { recursive: true });
  mkdirSync(join(home, '.ssh'));
  mkdirSync(join(home, 'notes'));
  for (const f of ['package.json', 'README.md', '.env', 'src/app.ts', 'src/components/Button.tsx', 'src/components/Cart.tsx', 'logs/today.log', 'my docs/plan.md', 'node_modules/react/index.js', 'dist/app.js']) writeFileSync(join(shop, f), 'x');
  writeFileSync(join(shop, '.gitignore'), 'logs/\n');
  writeFileSync(join(home, '.ssh', 'id_rsa'), 'x');
  writeFileSync(join(home, 'notes', 'todo.md'), 'x');
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

// The index reads in the background: ask, wait until it has read everything, ask again.
async function suggest(query: string, cwd = shop) {
  let read = 0;
  const index = new MentionIndex(home, () => read++);
  // A folder named outright is listed at once; a search waits for the tree.
  if (index.suggest(query, cwd).length) return index.suggest(query, cwd).map((s) => s.path);
  for (let i = 0; i < 100 && !read; i++) await new Promise((r) => setTimeout(r, 10));
  return index.suggest(query, cwd).map((s) => s.path);
}

describe('finding the @ word', () => {
  it('opens at the start or after a space, never inside a word', () => {
    expect(mentionAt('@sr', 3)).toEqual({ start: 0, end: 3, query: 'sr' });
    expect(mentionAt('look at @src/ap now', 15)).toEqual({ start: 8, end: 15, query: 'src/ap' });
    expect(mentionAt('mail me@example.com', 19)).toBeUndefined();
    expect(mentionAt('!cat @sr', 8)).toEqual({ start: 5, end: 8, query: 'sr' });
    expect(mentionAt('!@sr', 4)).toEqual({ start: 1, end: 4, query: 'sr' });
    expect(mentionAt('@"my docs/', 10)).toBeUndefined();
  });

  it('reads only what is before the cursor as the query', () => {
    expect(mentionAt('@srcXYZ', 4)).toEqual({ start: 0, end: 7, query: 'src' });
  });
});

describe('suggestions', () => {
  it('shows the top level first, folders and files, nothing ignored, noisy or secret', async () => {
    expect(await suggest('')).toEqual(['my docs/', 'src/', 'package.json', 'README.md', '.gitignore']);
  });

  it('finds a file at any depth by a few letters, best match first', async () => {
    expect((await suggest('cart'))[0]).toBe('src/components/Cart.tsx');
    expect(await suggest('btn')).toEqual(['src/components/Button.tsx']);
    expect(await suggest('react')).toEqual([]);
    expect(await suggest('today')).toEqual([]);
    expect(await suggest('env')).toEqual([]);
  });

  it('lists a folder named in full, the way the menu walks down into it', async () => {
    expect(await suggest('src/')).toEqual(['src/components/', 'src/app.ts']);
  });

  it('lists folders from ~ and .. as well, never a credential', async () => {
    expect(await suggest('~/')).toEqual(['~/notes/', '~/shop/']);
    expect(await suggest('~/.s')).toEqual([]);
    expect(await suggest('../no')).toEqual(['../notes/']);
    expect(await suggest('~/.ssh/')).toEqual([]);
  });

  it('ranks a name that starts with the query above one that only holds it', () => {
    expect(score('src/app.ts', 'app')! > score('src/myapp.ts', 'app')!).toBe(true);
    expect(score('src/myapp.ts', 'app')! > score('apps/x.ts', 'xts')!).toBe(true);
    expect(score('src/app.ts', 'zz')).toBeUndefined();
  });
});

describe('accepting a suggestion', () => {
  const take = (value: string, cursor: number, path: string, dir: boolean, shell = false) => {
    const r = accept(value, mentionAt(value, cursor)!, { path, dir }, shell);
    return value.slice(0, r.from) + r.text + value.slice(r.to);
  };

  it('keeps going into a folder, and ends a file with one space', () => {
    expect(take('see @sr', 7, 'src/', true)).toBe('see @src/');
    expect(take('see @src/ap', 11, 'src/app.ts', false)).toBe('see @src/app.ts ');
    expect(take('see @src/ap and', 11, 'src/app.ts', false)).toBe('see @src/app.ts and');
  });

  it('quotes a name with a space, and gives a ! command the path itself', () => {
    expect(take('@my', 3, 'my docs/', true)).toBe('@"my docs/" ');
    expect(take('!cat @ap', 8, 'src/app.ts', false, true)).toBe('!cat src/app.ts ');
    expect(take('!cat @my', 8, 'my docs/plan.md', false, true)).toBe("!cat 'my docs/plan.md' ");
    expect(take('!ls @sr', 7, 'src/', true, true)).toBe('!ls @src/');
  });

  it('quotes in a ! command any name the shell would read as more than a name', () => {
    expect(forShell('src/app.ts')).toBe('src/app.ts');
    expect(forShell('$(touch x).txt')).toBe("'$(touch x).txt'");
    expect(forShell('a;rm b')).toBe("'a;rm b'");
    expect(forShell("it's")).toBe("'it'\\''s'");
    expect(forShell('~/my notes/a.md')).toBe("~/'my notes/a.md'");
    expect(forShell('-rf')).toBe('./-rf');
    expect(take('!cat @a', 7, 'a`id`.txt', false, true)).toBe("!cat 'a`id`.txt' ");
    expect(take('!ls @d', 6, 'd$(x)/', true, true)).toBe("!ls 'd$(x)/' ");
  });
});

describe('@ references in a message', () => {
  it('resolves each path and tells the model what it is', () => {
    const { refs, error } = references('compare @src/app.ts with @"my docs/plan.md", and @src.', shop, home);
    expect(error).toBeUndefined();
    expect(describeReferences(refs, home)).toBe(
      ['The user pointed at these with @:', '@src/app.ts is the file ~/shop/src/app.ts', '@"my docs/plan.md" is the file ~/shop/my docs/plan.md', '@src is the folder ~/shop/src'].join('\n'),
    );
  });

  it('leaves words that are not paths alone', () => {
    expect(references('ask @maria about it', shop, home)).toEqual({ refs: [] });
  });

  it('leaves a word that leads nowhere as text, and stops a message with a credential', () => {
    expect(references('read @src/nope.ts and @grosher/web, and @"no such file"', shop, home)).toEqual({ refs: [] });
    expect(references('read @.env', shop, home).error).toBe('@.env holds credentials, which Trimates does not read');
    expect(references('read @~/.ssh/id_rsa', shop, home).error).toBe('@~/.ssh/id_rsa holds credentials, which Trimates does not read');
  });
});
