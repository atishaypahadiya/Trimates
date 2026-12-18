import { afterEach, describe, expect, it } from 'vitest';
import { BrainError } from '../brain/brain.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { panel, renderAt, tick, unmountAll, until } from '../test/render.js';
import { CONNECTED, FOLDER, services } from '../test/services.js';
import { App } from './app.js';

afterEach(unmountAll);

const ANTHROPIC_MODELS = ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5'];
const body = panel;

function chat(script: FakeBrainScript = { models: ANTHROPIC_MODELS }, config = {}, env: NodeJS.ProcessEnv = { ANTHROPIC_API_KEY: 'sk-ant-test' }) {
  const s = services(config, { script, env });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
  return { s, r, sent: () => s.brains[0]!.sent };
}

async function type(r: ReturnType<typeof renderAt>, ...keys: string[]) {
  for (const key of keys) {
    await tick();
    r.stdin.write(key);
  }
  await tick();
}

describe('/model', () => {
  it('lists the provider\'s models, the current one first', async () => {
    const { r } = chat();
    await type(r, '/model', '\r');
    expect(body(r.lastFrame())).toMatchSnapshot();
  });

  it('switches, saves the choice, keeps the conversation, and the hint line follows', async () => {
    const { s, r, sent } = chat({ models: ANTHROPIC_MODELS, replies: [['first'], ['second']] });
    await type(r, 'hello', '\r');
    await type(r, '/model', '\r');
    await type(r, '\x1b[B', '\x1b[B', '\r');
    await expect.poll(() => r.lastFrame()).toContain('Now talking to claude-sonnet-5-5.');
    await expect.poll(() => r.lastFrame()).toMatch(/claude-sonnet-5-5 · no agent$/m);
    expect(s.config.read().brain).toEqual({ ...CONNECTED, model: 'claude-sonnet-5-5' });
    await type(r, 'and now?', '\r');
    expect(sent()[1]).toMatchObject({ model: 'claude-sonnet-5-5', messages: [{ content: 'hello' }, { content: 'first' }, { content: 'and now?' }] });
  });

  it('narrows the list as the user types, digits included', async () => {
    // The list comes late, as from a provider on a slow day: the filter takes keys only once it shows.
    const { r } = chat({ models: ANTHROPIC_MODELS, modelsDelayMs: 100 });
    await type(r, '/model', '\r');
    await until(r, (frame) => frame.includes('Which model?'));
    await type(r, '5-5');
    const frame = await until(r, (f) => !f.includes('claude-fable-5-2'));
    expect(frame).toContain('claude-sonnet-5-5');
    expect(frame).not.toContain('claude-fable-5-2');
    expect(frame).not.toContain('claude-opus-5 ');
    await type(r, 'zzz');
    expect(await until(r, (f) => f.includes('No model matches.'))).toContain('No model matches.');
  });

  it('leaves out models that cannot chat, and scrolls a long list', async () => {
    const models = ['gpt-6.2-sol', 'text-embedding-4-large', 'gpt-6-tts', 'whisper-2', 'dall-e-4', ...Array.from({ length: 14 }, (_, i) => `gpt-model-${i}`)];
    const { r } = chat({ models }, { brain: { kind: 'api', provider: 'openai', model: 'gpt-6.2-sol' } }, { OPENAI_API_KEY: 'sk-test' });
    await type(r, '/model', '\r');
    const frame = r.lastFrame();
    expect(frame).not.toMatch(/embedding|tts|whisper|dall-e/);
    expect(frame).toContain('1–10 of 15');
    expect(frame).toContain('gpt-6.2-sol  current');
  });

  it('keeps the current model on Esc', async () => {
    const { s, r } = chat();
    await type(r, '/model', '\r', '\x1b');
    await tick();
    await expect.poll(() => r.lastFrame()).toMatch(/claude-opus-5-5 · no agent$/m);
    expect(s.config.read().brain).toEqual(CONNECTED);
  });

  it('says what went wrong when the provider will not list its models', async () => {
    const { r } = chat({ failWith: new BrainError('network', 'Connection error.') });
    await type(r, '/model', '\r');
    await expect.poll(() => r.lastFrame()).toContain('✗ Connection error.');
    await expect.poll(() => r.lastFrame()).toContain('Trimates could not reach the provider.');
  });

  it('keeps the server and address of a local brain when switching its model', async () => {
    const local = { kind: 'local' as const, server: 'ollama', url: 'http://127.0.0.1:11434', model: 'qwen3:8b' };
    const { s, r } = chat({ models: ['qwen3:8b', 'llama3.2:3b', 'nomic-embed-text:latest'] }, { brain: local });
    await type(r, '/model', '\r');
    expect(r.lastFrame()).not.toContain('nomic-embed-text');
    await type(r, '\x1b[B', '\r');
    expect(s.config.read().brain).toEqual({ ...local, model: 'llama3.2:3b' });
  });
});
