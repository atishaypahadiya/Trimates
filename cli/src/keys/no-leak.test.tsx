import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrainError } from '../brain/brain.js';
import { FileConfigStore } from '../config/store.js';
import { renderAt, tick, unmountAll, until } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from '../ui/app.js';
import { KeychainStore } from './keys.js';

const spawned: unknown[][] = vi.hoisted(() => []);
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>();
  const record = (name: string) => (...args: unknown[]) => {
    spawned.push([name, ...args]);
    throw new Error('Trimates must not start a process here');
  };
  return { ...real, spawn: record('spawn'), spawnSync: record('spawnSync'), exec: record('exec'), execSync: record('execSync'), execFile: record('execFile'), execFileSync: record('execFileSync'), fork: record('fork') };
});

// The real KeychainStore, over an in-memory stand-in for the native binding.
const keychain = vi.hoisted(() => new Map<string, string>());
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    constructor(private service: string, private account: string) {}
    setPassword(p: string) { keychain.set(`${this.service}/${this.account}`, p); }
    getPassword() { return keychain.get(`${this.service}/${this.account}`) ?? null; }
    deletePassword() { return keychain.delete(`${this.service}/${this.account}`); }
  },
}));

const KEY = 'sk-leakcheck-7f3a9c2e1b8d4f6a0e5c';
const ENV_KEY = 'sk-leakcheck-env-5b1d9e7c3a2f8e4d';
const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;

// Any 8 characters in a row from a key would be a leak; the masked field shows none.
function leaks(text: string, key: string): boolean {
  for (let i = 0; i + 8 <= key.length; i++) if (text.includes(key.slice(i, i + 8))) return true;
  return false;
}

const home = mkdtempSync(join(tmpdir(), 'trimates-leak-'));
afterAll(() => rmSync(home, { recursive: true, force: true }));

let logged: string[];
beforeEach(() => {
  logged = [];
  spawned.length = 0;
  keychain.clear();
  const capture = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); };
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) vi.spyOn(console, method).mockImplementation(capture);
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => (capture(chunk), true));
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => (capture(chunk), true));
});
afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
});

async function press(r: ReturnType<typeof renderAt>, ...keys: string[]) {
  for (const key of keys) {
    await tick();
    r.stdin.write(key);
  }
  await tick();
}

// Keys for a screen once it is drawn: one typed before, while the last step is still checking or drawing, is
// lost, and the test then waits out its time on the screen before.
async function at(r: ReturnType<typeof renderAt>, shown: string | RegExp, ...keys: string[]) {
  await until(r, (f) => (typeof shown === 'string' ? f.includes(shown) : shown.test(f)), 3000);
  await press(r, ...keys);
}
const START = 'How should Trimates connect to a model?';
const PROVIDERS = 'Which provider?';

describe('a key never leaves the Keychain except to its provider', () => {
  it('through pasting, checking, connecting and chatting', { timeout: 15_000 }, async () => {
    const s = { ...services({ brain: undefined }, { env: {} }), config: new FileConfigStore(home), keys: new KeychainStore() };
    s.config.write({ trustedFolders: [FOLDER] });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    await at(r, START, '2');
    await at(r, PROVIDERS, '1');
    await at(r, 'Paste your Anthropic API key.', paste(KEY));
    await at(r, `${KEY.length} characters`, '\r');
    await at(r, 'enter to start', '\r');
    await at(r, /claude-opus-5-5 · no agent$/m, 'hello');
    await until(r, (f) => f.includes('hello'));

    expect(keychain.get('trimates/anthropic')).toBe(KEY);
    await expect.poll(() => r.lastFrame()).toMatch(/claude-opus-5-5 · no agent$/m);
    expect(leaks(r.allFrames(), KEY), 'drawn on screen').toBe(false);
    expect(leaks(logged.join('\n'), KEY), 'logged').toBe(false);
    expect(leaks(readFileSync(join(home, 'config.json'), 'utf8'), KEY), 'in config.json').toBe(false);
    // The quiet look at the folder runs git; nothing else may start, and nothing started may carry the key.
    expect(spawned.filter(([name, file]) => !(name === 'execFile' && file === 'git')), 'a process was started').toEqual([]);
    expect(leaks(JSON.stringify(spawned), KEY), 'given to a process').toBe(false);
    expect(leaks([...process.argv, ...process.execArgv].join(' '), KEY), 'in argv').toBe(false);
  });

  it('when a provider echoes the key back in its error', { timeout: 15_000 }, async () => {
    const s = services({ brain: undefined }, { env: {}, script: { failWith: new BrainError('auth', `Incorrect API key provided: ${KEY}.`) } });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    await at(r, START, '2');
    await at(r, PROVIDERS, '3');
    await at(r, 'Paste your xAI API key.', paste(KEY));
    await at(r, `${KEY.length} characters`, '\r');
    await expect.poll(() => r.lastFrame()).toContain('xAI refused the key.');
    expect(leaks(r.allFrames(), KEY)).toBe(false);
    expect(leaks(logged.join('\n'), KEY)).toBe(false);
  });

  it('from the environment: read, shown by name, never written', { timeout: 15_000 }, async () => {
    const s = { ...services({ brain: undefined }, { env: { GEMINI_API_KEY: ENV_KEY } }), keys: new KeychainStore() };
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    await at(r, START, '2');
    await at(r, PROVIDERS, '4');
    await expect.poll(() => r.lastFrame()).toContain('key from GEMINI_API_KEY');
    expect(keychain.size).toBe(0);
    expect(leaks(r.allFrames(), ENV_KEY)).toBe(false);
    expect(leaks(JSON.stringify(s.config.read()), ENV_KEY)).toBe(false);
  });
});

describe('the source and the snapshots', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : [path];
    });
  const src = join(import.meta.dirname, '..');

  it('never use the security command, which puts a key in ps', () => {
    for (const file of files(src).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('no-leak.test.tsx')))
      // An inspector's kind is the one other 'security' in the source, and names no command.
      expect(readFileSync(file, 'utf8').replace(/kind: 'security'|InspectorKind = 'security'/g, ''), file).not.toMatch(/(add|find)-generic-password|['"`]security['"`]/);
  });

  it('hold nothing shaped like a real key', () => {
    for (const file of files(src).filter((f) => f.endsWith('.snap')))
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/sk-(ant-|proj-)?[A-Za-z0-9_-]{20,}|xai-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}/);
  });
});
