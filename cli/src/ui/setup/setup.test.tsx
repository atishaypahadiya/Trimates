import { afterEach, describe, expect, it } from 'vitest';
import { BrainError } from '../../brain/brain.js';
import { at, panel, renderAt, SCREEN_TEST_MS, shows, unmountAll } from '../../test/render.js';
import { FOLDER, services } from '../../test/services.js';
import { KeychainStore } from '../../keys/keys.js';
import { App } from '../app.js';

afterEach(unmountAll);

const KEY = 'sk-test-0123456789abcdefghijklmnop';
const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;
// The screen below the header.
const body = panel;
const HOW = 'What should Trimates run on?';
const WHICH = 'Which provider?';

function start(options: Parameters<typeof services>[1] = {}) {
  const s = services({ brain: undefined }, { env: {}, ...options });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
  return { s, r };
}

describe('connecting with an API key', () => {
  it('asks how to connect when no brain is set up', () => {
    const { r } = start();
    expect(body(r.lastFrame())).toMatchSnapshot();
  });

  it('lists the four providers, and names a key found in the environment', async () => {
    const { r } = start({ env: { XAI_API_KEY: 'xai-from-env' } });
    await at(r, HOW, '2');
    const frame = await shows(r, WHICH);
    expect(body(frame)).toMatchSnapshot();
    expect(frame).toContain('key from XAI_API_KEY');
    expect(r.allFrames()).not.toContain('xai-from-env');
  }, SCREEN_TEST_MS);

  it('masks a pasted key, checks it, keeps it in the key store and saves the choice', async () => {
    const { s, r } = start();
    await at(r, HOW, '2');
    await at(r, WHICH, '2');
    expect(body(await at(r, 'Paste your OpenAI API key', paste(KEY)))).toMatchSnapshot('paste');
    expect(body(await at(r, '34 characters', '\r'))).toMatchSnapshot('pasted');
    expect(body(await at(r, '✓ Connected to OpenAI', '\r'))).toMatchSnapshot('connected');
    expect(s.keys.get('openai')).toBe(KEY);
    expect(s.config.read().brain).toEqual({ kind: 'api', provider: 'openai', model: 'gpt-6.2-sol' });
    await shows(r, /gpt-6\.2-sol$/m);
  }, SCREEN_TEST_MS);

  it('uses a key from the environment without asking for one, and never stores it', async () => {
    const { s, r } = start({ env: { ANTHROPIC_API_KEY: KEY } });
    await at(r, HOW, '2');
    await at(r, WHICH, '\r');
    expect(await shows(r, 'Connected to Anthropic')).toContain('Connected to Anthropic · claude-opus-5-5 · key from ANTHROPIC_API_KEY');
    expect(s.keysSeen).toEqual([KEY]);
    expect(s.keys.get('anthropic')).toBeUndefined();
  }, SCREEN_TEST_MS);

  it('says what happened and what to try when the provider refuses a key', async () => {
    const { s, r } = start({ script: { failWith: new BrainError('auth', `401 Incorrect API key provided: ${KEY}`) } });
    await at(r, HOW, '2');
    await at(r, WHICH, '4');
    await at(r, 'Paste your Google API key', paste(KEY));
    await at(r, '34 characters', '\r');
    expect(body(await shows(r, 'Google refused the key.'))).toMatchSnapshot();
    expect(s.keys.get('google')).toBeUndefined();
    expect(s.config.read().brain).toBeUndefined();
  }, SCREEN_TEST_MS);

  it('tells the user to fix the variable when a key from the environment is refused', async () => {
    const { r } = start({ env: { OPENAI_API_KEY: KEY }, script: { failWith: new BrainError('auth', '401') } });
    await at(r, HOW, '2');
    await at(r, WHICH, '2');
    const frame = await shows(r, 'OpenAI refused the key');
    expect(frame).toContain('OpenAI refused the key in OPENAI_API_KEY.');
    expect(frame).toContain('Fix or unset OPENAI_API_KEY; Trimates reads it but never changes it.');
    expect(frame).not.toContain('Paste another key');
  }, SCREEN_TEST_MS);

  it('goes back on Esc', async () => {
    const { r } = start();
    await at(r, HOW, '2');
    await at(r, WHICH, '\x1b');
    expect(body(await shows(r, HOW))).toContain(HOW);
  }, SCREEN_TEST_MS);
});

describe('a Keychain that cannot be reached', () => {
  const gone = () => {
    throw new Error('Platform failure: A default keychain could not be found.');
  };

  it('says so, and offers an API key held for this session or a local model, never an internal error', async () => {
    const s = services({ brain: { kind: 'chatgpt', model: 'gpt-5' } }, { env: {} });
    const keys = new KeychainStore('trimates-test', () => ({ getPassword: gone, setPassword: gone, deletePassword: gone }));
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={{ ...s, keys }} />, 80);
    const frame = await shows(r, HOW);
    expect(frame).toContain("The macOS Keychain can't be reached, so no sign-in can be read or kept.");
    expect(frame).toContain('1. API key');
    expect(frame).toContain('2. Local model');
    expect(frame).not.toContain('ChatGPT');
    expect(r.allFrames()).not.toContain('internal error');
    await at(r, HOW, '1');
    await at(r, WHICH, '1');
    expect(await shows(r, 'Paste your')).toContain('Trimates holds it for this session only');
  }, SCREEN_TEST_MS);
});
