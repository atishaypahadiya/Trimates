import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Inspector } from '../ui/theme.js';
import { branchName, fixBranch, isSafeRef, planFor, shortId } from './ids.js';
import { PHASES } from './types.js';

const bytes = (...b: number[]) => () => Uint8Array.from(b);

describe('shortId', () => {
  it('is 8 lowercase base32 characters', () => {
    for (let i = 0; i < 50; i++) expect(shortId()).toMatch(/^[a-z2-7]{8}$/);
  });

  it('is the same for the same random bytes', () => {
    expect(shortId(bytes(0, 0, 0, 0, 0))).toBe('aaaaaaaa');
    expect(shortId(bytes(255, 255, 255, 255, 255))).toBe('77777777');
    expect(shortId(bytes(0x01, 0x23, 0x45, 0x67, 0x89))).toBe(shortId(bytes(0x01, 0x23, 0x45, 0x67, 0x89)));
    // RFC 4648 base32 of "hello", lowercased
    expect(shortId(() => new TextEncoder().encode('hello'))).toBe('nbswy3dp');
  });

  it('uses every bit of the five bytes it reads', () => {
    const ids = new Set<string>();
    for (let byte = 0; byte < 5; byte++)
      for (let bit = 0; bit < 8; bit++) {
        const b = [0, 0, 0, 0, 0];
        b[byte] = 1 << bit;
        ids.add(shortId(bytes(...b)));
      }
    expect(ids.size).toBe(40);
  });

  it('refuses a random source that gives too few bytes', () => {
    expect(() => shortId(bytes(1, 2, 3, 4))).toThrow();
  });

  it('gives distinct ids across many draws', () => {
    const ids = new Set(Array.from({ length: 10_000 }, () => shortId()));
    expect(ids.size).toBe(10_000);
  });
});

describe('fixBranch', () => {
  it('is one branch for a run, whichever inspectors found what it fixes', () => {
    expect(fixBranch('abcd2345')).toBe('trimates/abcd2345');
    for (const id of ['', 'main', 'ABCD2345', '../abcd2', 'abcd2345/x']) expect(() => fixBranch(id)).toThrow();
  });
});

describe('branchName', () => {
  it('names each inspector’s branch', () => {
    expect(branchName('itten', 'abcd2345')).toBe('trimates/itten/abcd2345');
    expect(branchName('kerckhoffs', 'abcd2345')).toBe('trimates/kerckhoffs/abcd2345');
    expect(branchName('erlang', 'abcd2345')).toBe('trimates/erlang/abcd2345');
  });

  it('takes the ids shortId makes', () => {
    for (let i = 0; i < 50; i++) expect(isSafeRef(branchName('itten', shortId()))).toBe(true);
  });

  it.each([
    '../x',
    'a b',
    'x.lock',
    '@{',
    '-x',
    'ABCD2345',
    'abcD2345',
    '',
    'abcd234',
    'abcd23456',
    'abcd0189',
    'abcd/234',
    'abc..234',
    'abcd234\n',
    ' abcd234',
  ])('rejects the id %j', (id) => {
    expect(() => branchName('itten', id)).toThrow();
  });

  it('rejects an inspector that is not one of the three', () => {
    expect(() => branchName('../main' as Inspector, 'abcd2345')).toThrow();
    expect(() => branchName('toString' as Inspector, 'abcd2345')).toThrow();
  });
});

describe('isSafeRef agrees with git check-ref-format --branch', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-refs-')));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const git = (name: string) => {
    try {
      execFileSync('git', ['check-ref-format', '--branch', name], { cwd: dir, stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };

  const cases: [string, boolean][] = [
    ['a', true],
    ['a/b', true],
    ['a/b/c/d', true],
    ['trimates/itten/abcd2345', true],
    ['refs/heads/x', true],
    ['a.b', true],
    ['a./b', true],
    ['a-', true],
    ['a/-x', true],
    ['a/HEAD', true],
    ['HEAD/a', true],
    ['@', true],
    ['@@', true],
    ['a@', true],
    ['a@b', true],
    ['@/a', true],
    ['a/@', true],
    ['a{', true],
    ['a]', true],
    ['a#b', true],
    ['lock', true],
    ['a.LOCK', true],
    ['é', true],
    ['a\u0085b', true],
    ['', false],
    ['-x', false],
    ['-', false],
    ['-/a', false],
    ['HEAD', false],
    ['.', false],
    ['..', false],
    ['.a', false],
    ['a/.b', false],
    ['a/.', false],
    ['a/..', false],
    ['.lock', false],
    ['a/.lock', false],
    ['a.lock', false],
    ['a/b.lock', false],
    ['a.lock/b', false],
    ['a..b', false],
    ['a.', false],
    ['a/b.', false],
    ['a/lock.', false],
    ['/a', false],
    ['a/', false],
    ['a//b', false],
    ['@{', false],
    ['a/@{', false],
    ['x/y@{z', false],
    ['@{-1}', false],
    ['a@{-1}', false],
    ['a b', false],
    [' a', false],
    ['a~', false],
    ['a^', false],
    ['a:b', false],
    ['a?', false],
    ['a*', false],
    ['a[', false],
    ['a\\b', false],
    ['a\tb', false],
    ['a\nb', false],
    ['a\x00b', false],
    ['a\x1fb', false],
    ['a\x7f', false],
  ];

  it.each(cases)('%j: %s', (name, safe) => {
    if (name.includes('\x00')) {
      // argv cannot carry a NUL, so git cannot be asked; a NUL is a control character like the rest.
      expect(isSafeRef(name)).toBe(false);
      return;
    }
    expect(git(name)).toBe(safe);
    expect(isSafeRef(name)).toBe(safe);
  });
});

describe('planFor', () => {
  it('gives each inspector a part on its own branch, with the report-only phases', () => {
    expect(planFor(['itten', 'erlang'], 'src/', 'abcd2345')).toEqual({
      id: 'abcd2345',
      scope: 'src/',
      parts: [
        { inspector: 'itten', branch: 'trimates/itten/abcd2345' },
        { inspector: 'erlang', branch: 'trimates/erlang/abcd2345' },
      ],
      phases: PHASES,
    });
  });

  it('keeps the order given and drops repeats', () => {
    const plan = planFor(['erlang', 'itten', 'erlang', 'kerckhoffs', 'itten'], '.', 'abcd2345');
    expect(plan.parts.map((p) => p.inspector)).toEqual(['erlang', 'itten', 'kerckhoffs']);
  });

  it('draws a fresh id when none is given', () => {
    const a = planFor(['itten'], '.');
    const b = planFor(['itten'], '.');
    expect(a.id).toMatch(/^[a-z2-7]{8}$/);
    expect(a.id).not.toBe(b.id);
    expect(a.parts[0]?.branch).toBe(`trimates/itten/${a.id}`);
  });

  it('refuses an empty list of inspectors', () => {
    expect(() => planFor([], '.', 'abcd2345')).toThrow();
  });

  it('refuses an id that could not name a branch', () => {
    expect(() => planFor(['itten'], '.', '../main')).toThrow();
  });
});
