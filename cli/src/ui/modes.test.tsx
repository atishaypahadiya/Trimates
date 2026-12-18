import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { renderAt, screen, tick, unmountAll, until } from '../test/render.js';
import { services } from '../test/services.js';
import { App } from './app.js';

let home: string;
let folder: string;
beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-ui-modes-')));
  folder = join(home, 'shop');
  mkdirSync(join(folder, 'src'), { recursive: true });
});
afterAll(() => rmSync(home, { recursive: true, force: true }));
afterEach(() => unmountAll());

const SHIFT_TAB = '\x1b[Z';
const KITTY_SHIFT_TAB = '\x1b[9;2u';
const LEFT = '\x1b[D';

function app(script: FakeBrainScript = {}, columns = 100) {
  const s = services({ trustedFolders: [folder] }, { script, home, env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: process.env.PATH, SHELL: '/bin/sh' } });
  const r = renderAt(<App version="0.0.1" folder={folder} services={s} />, columns, 40);
  return { s, r, footer: () => screen(r.lastFrame()).below.at(-1) ?? '' };
}
async function say(r: ReturnType<typeof renderAt>, text: string) {
  await tick();
  r.stdin.write(text);
  await tick();
  r.stdin.write('\r');
}
async function press(r: ReturnType<typeof renderAt>, key: string) {
  r.stdin.write(key);
  await tick();
}

describe('shift+tab', () => {
  for (const [name, key] of [
    ['as most terminals send it', SHIFT_TAB],
    ['as the kitty keyboard protocol sends it', KITTY_SHIFT_TAB],
  ] as const)
    it(`cycles ask, auto and read-only, ${name}`, async () => {
      const { r, footer } = app();
      await until(r, (f) => f.includes('no agent'));
      expect(footer()).toMatch(/^ {2}▸ ask on writes \(shift\+tab to cycle\) · \/ for commands +claude-opus-5-5 · no agent$/);
      await press(r, key);
      await expect.poll(footer).toMatch(/^ {2}▸▸ auto mode on \(shift\+tab to cycle\)/);
      await press(r, key);
      await expect.poll(footer).toMatch(/^ {2}▸ read-only \(shift\+tab to cycle\)/);
      await press(r, key);
      await expect.poll(footer).toMatch(/^ {2}▸ ask on writes/);
      expect(screen(r.lastFrame()).box[1]).toMatch(/^ {2}> Ask Trimates/);
    });

  it('does not complete a command in the slash menu', async () => {
    const { r } = app();
    await tick();
    await press(r, '/st');
    await press(r, SHIFT_TAB);
    expect(screen(r.lastFrame()).box[1]).toMatch(/^ {2}> \/st *$/);
  });
});

describe('the mode the footer shows is the one commands meet', () => {
  it('auto runs a command a rule could allow, with no question', async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'touch auto.txt' } }], ['Made it.']] });
    await tick();
    await press(r, SHIFT_TAB);
    await say(r, 'make it');
    await until(r, (f) => f.includes('Made it.'));
    expect(r.allFrames()).not.toContain('Run this command?');
    expect(existsSync(join(folder, 'auto.txt'))).toBe(true);
  });

  it('auto still asks before deleting files recursively', async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'rm -rf src' } }], ['Gone.']] });
    await tick();
    await press(r, SHIFT_TAB);
    await say(r, 'clean up');
    await until(r, (f) => f.includes('Run this command?'));
    expect(existsSync(join(folder, 'src'))).toBe(true);
  });

  it('read-only refuses a write without asking, and the reply goes on', async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'touch ro.txt' } }], ['I would have made ro.txt.']] });
    await tick();
    await press(r, SHIFT_TAB);
    await press(r, SHIFT_TAB);
    await say(r, 'make it');
    await until(r, (f) => f.includes('I would have made ro.txt.'));
    expect(r.allFrames()).not.toContain('Run this command?');
    expect(r.lastFrame()).toContain('read-only mode');
    expect(existsSync(join(folder, 'ro.txt'))).toBe(false);
  });
});

describe('the jobs badge', () => {
  it('counts what runs in the background, and ← in an empty box goes to the rows', async () => {
    const { r, footer } = app({ replies: [[{ tool: 'start_background_shell', input: { command: 'sleep 30', label: 'watcher' } }], ['Started.']] });
    await say(r, 'watch');
    await until(r, (f) => f.includes('Started.'));
    await expect.poll(footer).toMatch(/· ← 1 job +claude-opus-5-5/);
    await press(r, 'x');
    await press(r, LEFT);
    expect(r.lastFrame()).not.toContain('enter to see output');
    // With text in the box, ← only moves the cursor.
    await press(r, '\x1b[C');
    await press(r, '\x7f');
    await press(r, LEFT);
    await until(r, (f) => f.includes('❯ ') && f.includes('enter to see output'));
    await press(r, 'x');
    await until(r, (f) => /Shell · watcher · stopped/.test(f));
    await expect.poll(footer).not.toContain('←');
  });
});
