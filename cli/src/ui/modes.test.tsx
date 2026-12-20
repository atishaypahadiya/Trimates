import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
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
  return { s, r };
}
const footer = (frame: string) => screen(frame).below.at(-1) ?? '';
const input = (frame: string) => screen(frame).box[1] ?? '';
const READY = 'no agent';
async function say(r: ReturnType<typeof renderAt>, text: string) {
  await at(r, READY, text);
  await at(r, text, '\r');
}

describe('shift+tab', () => {
  for (const [name, key] of [
    ['as most terminals send it', SHIFT_TAB],
    ['as the kitty keyboard protocol sends it', KITTY_SHIFT_TAB],
  ] as const)
    it(`cycles ask, auto and read-only, ${name}`, async () => {
      const { r } = app();
      expect(footer(await at(r, READY, key))).toMatch(/^ {2}▸ ask on writes \(shift\+tab to cycle\) · \/ for commands +claude-opus-5-5 · no agent$/);
      await at(r, (f) => /^ {2}▸▸ auto mode on \(shift\+tab to cycle\)/.test(footer(f)), key);
      await at(r, (f) => /^ {2}▸ read-only \(shift\+tab to cycle\)/.test(footer(f)), key);
      expect(input(await shows(r, (f) => /^ {2}▸ ask on writes/.test(footer(f))))).toMatch(/^ {2}> Ask Trimates/);
    }, SCREEN_TEST_MS);

  it('does not complete a command in the slash menu', async () => {
    const { r } = app();
    await at(r, READY, '/st');
    await at(r, (f) => /^ {2}> \/st *$/.test(input(f)), SHIFT_TAB);
    expect(input(await shows(r, '/st'))).toMatch(/^ {2}> \/st *$/);
  }, SCREEN_TEST_MS);
});

describe('the mode the footer shows is the one commands meet', () => {
  it('auto runs a command a rule could allow, with no question', async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'touch auto.txt' } }], ['Made it.']] });
    await at(r, READY, SHIFT_TAB);
    await shows(r, 'auto mode on');
    await say(r, 'make it');
    await shows(r, 'Made it.');
    expect(r.allFrames()).not.toContain('Run this command?');
    expect(existsSync(join(folder, 'auto.txt'))).toBe(true);
  }, SCREEN_TEST_MS);

  it('auto still asks before deleting files recursively', async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'rm -rf src' } }], ['Gone.']] });
    await at(r, READY, SHIFT_TAB);
    await shows(r, 'auto mode on');
    await say(r, 'clean up');
    await shows(r, 'Run this command?');
    expect(existsSync(join(folder, 'src'))).toBe(true);
  }, SCREEN_TEST_MS);

  it('read-only refuses a write without asking, and the reply goes on', async () => {
    const { r } = app({ replies: [[{ tool: 'run_shell', input: { command: 'touch ro.txt' } }], ['I would have made ro.txt.']] });
    await at(r, READY, SHIFT_TAB);
    await at(r, 'auto mode on', SHIFT_TAB);
    await shows(r, '▸ read-only (');
    await say(r, 'make it');
    const done = await shows(r, 'I would have made ro.txt.');
    expect(r.allFrames()).not.toContain('Run this command?');
    expect(done).toContain('read-only mode');
    expect(existsSync(join(folder, 'ro.txt'))).toBe(false);
  }, SCREEN_TEST_MS);
});

describe('the jobs badge', () => {
  it('counts what runs in the background, and ← in an empty box goes to the rows', async () => {
    const { r } = app({ replies: [[{ tool: 'start_background_shell', input: { command: 'sleep 30', label: 'watcher' } }], ['Started.']] });
    await say(r, 'watch');
    await at(r, (f) => f.includes('Started.') && /· ← 1 job +claude-opus-5-5/.test(footer(f)), 'x');
    await at(r, (f) => /^ {2}> x *$/.test(input(f)), LEFT);
    // With text in the box, ← only moves the cursor.
    expect(await at(r, (f) => /^ {2}> x *$/.test(input(f)), '\x1b[C', '\x7f')).not.toContain('enter to see output');
    await at(r, (f) => /^ {2}> *$/.test(input(f)), LEFT);
    await at(r, (f) => f.includes('❯ ') && f.includes('enter to see output'), 'x');
    await shows(r, (f) => /Shell · watcher · stopped/.test(f) && !footer(f).includes('←'));
  }, SCREEN_TEST_MS);
});
