import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { pagesOf } from './page-loads.js';

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});
function app(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'trimates-pages-'));
  roots.push(root);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  return root;
}

describe('the pages a policy for the whole app covers', () => {
  it('lists / and every page in the public folder, as Grosher has its project page', () => {
    expect(pagesOf(app({ 'index.html': '', 'public/project/index.html': '', 'public/about.html': '', 'public/p.js': '', 'dist/index.html': '' }))).toEqual({ pages: ['GET /', 'GET /about.html', 'GET /project/'], past: false });
  });

  it('says when there were more pages than a comparison asks', () => {
    const many = Object.fromEntries(Array.from({ length: 45 }, (_, i) => [`public/p${i}.html`, '']));
    const { pages, past } = pagesOf(app(many));
    expect([pages.length, past]).toEqual([40, true]);
  });

  it('never follows a public folder that is a link out of the checkout', () => {
    const outside = app({ 'secret/index.html': '' });
    const root = app({ 'index.html': '' });
    symlinkSync(outside, join(root, 'public'));
    expect(pagesOf(root)).toEqual({ pages: ['GET /'], past: false });
  });
});
