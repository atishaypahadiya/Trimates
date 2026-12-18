import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { renderAt, screen, tick, unmountAll, until } from '../test/render.js';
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
const below = (r: ReturnType<typeof renderAt>) => screen(r.lastFrame()).below.join('\n');
const box = (r: ReturnType<typeof renderAt>) => screen(r.lastFrame()).box[1]!;
async function type(r: ReturnType<typeof renderAt>, ...keys: string[]) {
  for (const key of keys) {
    await tick();
    r.stdin.write(key);
  }
  await tick();
}

describe('@ in the input', () => {
  for (const columns of [80, 120])
    it(`opens a menu of the folder's files at ${columns} columns, as / opens one of commands`, async () => {
      const { r } = app(columns);
      await type(r, 'look at @');
      await until(r, () => below(r).includes('src/'));
      expect(below(r)).toMatchSnapshot();
      await type(r, 'cart');
      await until(r, () => below(r).includes('Cart.tsx'));
      expect(below(r)).toMatchSnapshot();
    });

  it('walks into a folder with Tab, takes a file with Enter, and closes with Escape', async () => {
    const { r } = app(80);
    await type(r, '@sr');
    await until(r, () => below(r).includes('❯ src/'));
    await type(r, '\t');
    await until(r, () => box(r).includes('@src/') && below(r).includes('src/components/'));
    expect(below(r).split('\n').slice(0, 2)).toEqual(['  ❯ src/components/', '    src/app.ts']);
    await type(r, '\x1b[B', '\r');
    await until(r, () => box(r).includes('@src/app.ts '));
    expect(below(r)).toContain('/ for commands');
    await type(r, '@PL');
    await until(r, () => below(r).includes('PLAN.md'));
    await type(r, '\x1b');
    await until(r, () => below(r).includes('/ for commands'));
    expect(box(r)).toContain('@src/app.ts @PL');
  });

  it('never offers credentials or what is ignored', async () => {
    const { r } = app(80);
    await type(r, '@');
    await until(r, () => below(r).includes('src/'));
    expect(below(r)).not.toMatch(/\.env|node_modules/);
    await type(r, 'env');
    await until(r, () => !below(r).includes('src/'));
    expect(below(r)).not.toContain('.env');
  });

  it('tells the model what each @ points at, and stops a message whose path leads nowhere', async () => {
    const { s, r } = app(80, { replies: [['Read it.']] });
    await type(r, 'check @src/nope.ts', '\r');
    await until(r, () => below(r).includes('Nothing at'));
    expect(below(r)).toContain('✗ Nothing at @src/nope.ts in ~/shop');
    expect(box(r)).toContain('check @src/nope.ts');
    await type(r, '\x7f'.repeat('nope.ts'.length), 'app.ts', '\x1b', '\r');
    await until(r, () => r.lastFrame().includes('Read it.'));
    const sent = s.brains.flatMap((b) => b.sent)[0]!.messages.at(-1)!;
    expect(sent.role === 'user' && sent.content).toBe('The user pointed at these with @:\n@src/app.ts is the file ~/shop/src/app.ts\n\ncheck @src/app.ts');
  });
});
