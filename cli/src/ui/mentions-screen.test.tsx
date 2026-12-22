import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll, READY } from '../test/render.js';
import { services } from '../test/services.js';
import { App } from './app.js';

// A real folder for @ to find things in; the home folder is its parent, so it shows as ~/shop.
let home: string;
let folder: string;
beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-ui-mentions-')));
  folder = join(home, 'shop');
  mkdirSync(join(folder, 'src', 'components'), { recursive: true });
  mkdirSync(join(folder, 'node_modules', 'react'), { recursive: true });
  for (const f of ['PLAN.md', 'package.json', '.env', 'src/app.ts', 'src/components/Cart.tsx', 'node_modules/react/index.js']) writeFileSync(join(folder, f), 'x\n');
});
afterAll(() => rmSync(home, { recursive: true, force: true }));
afterEach(() => unmountAll());

function app(columns: number, script: FakeBrainScript = {}) {
  const s = services({ trustedFolders: [folder] }, { script, home });
  const r = renderAt(<App version="0.0.1" folder={folder} services={s} />, columns, 30);
  return { s, r };
}
// What is under the input box: the menu, or the hint line.
const below = (frame: string) => screen(frame).below.join('\n');
const box = (frame: string) => screen(frame).box[1]!;

describe('@ in the input', () => {
  for (const columns of [80, 120])
    it(`opens a menu of the folder's files at ${columns} columns, as / opens one of commands`, async () => {
      const { r } = app(columns);
      await at(r, READY, 'look at @');
      expect(below(await at(r, (f) => below(f).includes('src/'), 'cart'))).toMatchSnapshot();
      expect(below(await shows(r, (f) => below(f).includes('Cart.tsx')))).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  it('walks into a folder with Tab, takes a file with Enter, and closes with Escape', async () => {
    const { r } = app(80);
    await at(r, READY, '@sr');
    await at(r, (f) => below(f).includes('❯ src/'), '\t');
    const inside = await at(r, (f) => box(f).includes('@src/') && below(f).includes('src/components/'), '\x1b[B');
    expect(below(inside).split('\n').slice(0, 2)).toEqual(['  ❯ src/components/', '    src/app.ts']);
    await at(r, (f) => below(f).includes('❯ src/app.ts'), '\r');
    // The space a taken file is followed by ends the line, where the screen drops it: the check after @PL shows it.
    expect(below(await at(r, (f) => /> @src\/app\.ts$/.test(box(f).trimEnd()), '@PL'))).toContain('/ for commands');
    await at(r, (f) => below(f).includes('PLAN.md'), '\x1b');
    expect(box(await shows(r, (f) => below(f).includes('/ for commands')))).toContain('@src/app.ts @PL');
  }, SCREEN_TEST_MS);

  it('never offers credentials or what is ignored', async () => {
    const { r } = app(80);
    await at(r, READY, '@');
    expect(below(await at(r, (f) => below(f).includes('src/'), 'env'))).not.toMatch(/\.env|node_modules/);
    expect(below(await shows(r, (f) => !below(f).includes('src/')))).not.toContain('.env');
  }, SCREEN_TEST_MS);

  it('sends an @ word that leads nowhere as it is, as text', async () => {
    const { s, r } = app(80, { replies: [['Which one?']] });
    await at(r, READY, 'check @grosher/web');
    await at(r, (f) => box(f).includes('check @grosher/web'), '\x1b');
    await at(r, (f) => below(f).includes('/ for commands'), '\r');
    const shown = await shows(r, 'Which one?');
    expect(shown).not.toContain('Nothing at');
    const sent = s.brains.flatMap((b) => b.sent)[0]!.messages.at(-1)!;
    expect(sent.role === 'user' && sent.content).toBe('check @grosher/web');
  }, SCREEN_TEST_MS);

  it('tells the model what each @ points at', async () => {
    const { s, r } = app(80, { replies: [['Read it.']] });
    await at(r, READY, 'check @src/');
    await at(r, (f) => box(f).trimEnd().endsWith('check @src/'), 'app.ts');
    await at(r, (f) => box(f).includes('check @src/app.ts'), '\x1b');
    await at(r, (f) => below(f).includes('/ for commands'), '\r');
    await shows(r, 'Read it.');
    const sent = s.brains.flatMap((b) => b.sent)[0]!.messages.at(-1)!;
    expect(sent.role === 'user' && sent.content).toBe('The user pointed at these with @:\n@src/app.ts is the file ~/shop/src/app.ts\n\ncheck @src/app.ts');
  }, SCREEN_TEST_MS);
});
