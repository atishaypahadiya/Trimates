import { afterEach, describe, expect, it } from 'vitest';
import { BrainError } from '../../brain/brain.js';
import { panel, renderAt, tick, unmountAll } from '../../test/render.js';
import { FOLDER, services } from '../../test/services.js';
import { App } from '../app.js';

afterEach(unmountAll);

const KEY = 'sk-test-0123456789abcdefghijklmnop';
const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;
// The screen below the header.
const body = panel;

function start(options: Parameters<typeof services>[1] = {}) {
  const s = services({ brain: undefined }, { env: {}, ...options });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
  return { s, r };
}

async function press(r: ReturnType<typeof renderAt>, ...keys: string[]) {
  for (const key of keys) {
    await tick();
    r.stdin.write(key);
  }
  await tick();
}

describe('connecting with an API key', () => {
  it('asks how to connect when no brain is set up', () => {
    const { r } = start();
    expect(body(r.lastFrame())).toMatchSnapshot();
  });

  it('lists the four providers, and names a key found in the environment', async () => {
    const { r } = start({ env: { XAI_API_KEY: 'xai-from-env' } });
    await press(r, '2');
    expect(body(r.lastFrame())).toMatchSnapshot();
    await expect.poll(() => r.lastFrame()).toContain('key from XAI_API_KEY');
    expect(r.allFrames()).not.toContain('xai-from-env');
  });

  it('masks a pasted key, checks it, keeps it in the key store and saves the choice', async () => {
    const { s, r } = start();
    await press(r, '2', '2');
    expect(body(r.lastFrame())).toMatchSnapshot('paste');
    await press(r, paste(KEY));
    expect(body(r.lastFrame())).toMatchSnapshot('pasted');
    await press(r, '\r');
    expect(body(r.lastFrame())).toMatchSnapshot('connected');
    expect(s.keys.get('openai')).toBe(KEY);
    expect(s.config.read().brain).toEqual({ kind: 'api', provider: 'openai', model: 'gpt-6.2-sol' });
    await press(r, '\r');
    await expect.poll(() => r.lastFrame()).toMatch(/gpt-6\.2-sol · no agent$/m);
  });

  it('uses a key from the environment without asking for one, and never stores it', async () => {
    const { s, r } = start({ env: { ANTHROPIC_API_KEY: KEY } });
    await press(r, '2', '\r');
    await expect.poll(() => r.lastFrame()).toContain('Connected to Anthropic · claude-opus-5-5 · key from ANTHROPIC_API_KEY');
    expect(s.keysSeen).toEqual([KEY]);
    expect(s.keys.get('anthropic')).toBeUndefined();
  });

  it('says what happened and what to try when the provider refuses a key', async () => {
    const { s, r } = start({ script: { failWith: new BrainError('auth', `401 Incorrect API key provided: ${KEY}`) } });
    await press(r, '2', '4');
    await press(r, paste(KEY));
    await press(r, '\r');
    expect(body(r.lastFrame())).toMatchSnapshot();
    expect(s.keys.get('google')).toBeUndefined();
    expect(s.config.read().brain).toBeUndefined();
  });

  it('tells the user to fix the variable when a key from the environment is refused', async () => {
    const { r } = start({ env: { OPENAI_API_KEY: KEY }, script: { failWith: new BrainError('auth', '401') } });
    await press(r, '2', '2');
    await expect.poll(() => r.lastFrame()).toContain('OpenAI refused the key in OPENAI_API_KEY.');
    await expect.poll(() => r.lastFrame()).toContain('Fix or unset OPENAI_API_KEY; Trimates reads it but never changes it.');
    expect(r.lastFrame()).not.toContain('Paste another key');
  });

  it('goes back on Esc', async () => {
    const { r } = start();
    await press(r, '2');
    await press(r, '\x1b');
    await expect.poll(() => r.lastFrame()).toContain('How should Trimates connect to a model?');
  });
});
