import { afterEach, describe, expect, it } from 'vitest';
import { BrainError } from '../brain/brain.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { at, panel, renderAt, SCREEN_TEST_MS, shows, unmountAll } from '../test/render.js';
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

const DOWN = '\x1b[B';
const PICKER = 'Which model?';
async function say(r: ReturnType<typeof renderAt>, text: string) {
  await at(r, 'no agent', text);
  await at(r, text, '\r');
}

describe('/model', () => {
  it('lists the provider\'s models, the current one first', async () => {
    const { r } = chat();
    await say(r, '/model');
    expect(body(await shows(r, PICKER))).toMatchSnapshot();
  }, SCREEN_TEST_MS);

  it('switches, saves the choice, keeps the conversation, and the hint line follows', async () => {
    const { s, r, sent } = chat({ models: ANTHROPIC_MODELS, replies: [['first'], ['second']] });
    await say(r, 'hello');
    await shows(r, 'first');
    await say(r, '/model');
    await at(r, (f) => f.includes(PICKER) && /❯ claude-opus-5-5/.test(f), DOWN);
    await at(r, /❯ claude-fable-5-2/, DOWN);
    await at(r, /❯ claude-sonnet-5-5/, '\r');
    await shows(r, (f) => f.includes('Now talking to claude-sonnet-5-5.') && /claude-sonnet-5-5 · no agent$/m.test(f));
    expect(s.config.read().brain).toEqual({ ...CONNECTED, model: 'claude-sonnet-5-5' });
    await say(r, 'and now?');
    await shows(r, 'second');
    expect(sent()[1]).toMatchObject({ model: 'claude-sonnet-5-5', messages: [{ content: 'hello' }, { content: 'first' }, { content: 'and now?' }] });
  }, SCREEN_TEST_MS);

  it('narrows the list as the user types, digits included', async () => {
    // The list comes late, as from a provider on a slow day: the filter takes keys only once it shows.
    const { r } = chat({ models: ANTHROPIC_MODELS, modelsDelayMs: 100 });
    await say(r, '/model');
    await at(r, PICKER, '5-5');
    const frame = await at(r, (f) => !f.includes('claude-fable-5-2'), 'zzz');
    expect(frame).toContain('claude-sonnet-5-5');
    expect(frame).not.toContain('claude-fable-5-2');
    expect(frame).not.toContain('claude-opus-5 ');
    await shows(r, 'No model matches.');
  }, SCREEN_TEST_MS);

  it('leaves out models that cannot chat, and scrolls a long list', async () => {
    const models = ['gpt-6.2-sol', 'text-embedding-4-large', 'gpt-6-tts', 'whisper-2', 'dall-e-4', ...Array.from({ length: 14 }, (_, i) => `gpt-model-${i}`)];
    const { r } = chat({ models }, { brain: { kind: 'api', provider: 'openai', model: 'gpt-6.2-sol' } }, { OPENAI_API_KEY: 'sk-test' });
    await say(r, '/model');
    const frame = await shows(r, PICKER);
    expect(frame).not.toMatch(/embedding|tts|whisper|dall-e/);
    expect(frame).toContain('1–10 of 15');
    expect(frame).toContain('gpt-6.2-sol  current');
  }, SCREEN_TEST_MS);

  it('keeps the current model on Esc', async () => {
    const { s, r } = chat();
    await say(r, '/model');
    await at(r, PICKER, '\x1b');
    expect(await shows(r, (f) => !f.includes(PICKER))).toMatch(/claude-opus-5-5 · no agent$/m);
    expect(s.config.read().brain).toEqual(CONNECTED);
  }, SCREEN_TEST_MS);

  it('says what went wrong when the provider will not list its models', async () => {
    const { r } = chat({ failWith: new BrainError('network', 'Connection error.') });
    await say(r, '/model');
    expect(await shows(r, '✗ Connection error.')).toContain('Trimates could not reach the provider.');
  }, SCREEN_TEST_MS);

  it('keeps the server and address of a local brain when switching its model', async () => {
    const local = { kind: 'local' as const, server: 'ollama', url: 'http://127.0.0.1:11434', model: 'qwen3:8b' };
    const { s, r } = chat({ models: ['qwen3:8b', 'llama3.2:3b', 'nomic-embed-text:latest'] }, { brain: local });
    await say(r, '/model');
    expect(await at(r, (f) => f.includes(PICKER) && /❯ qwen3:8b/.test(f), DOWN)).not.toContain('nomic-embed-text');
    await at(r, /❯ llama3\.2:3b/, '\r');
    await shows(r, () => s.config.read().brain?.model === 'llama3.2:3b');
    expect(s.config.read().brain).toEqual({ ...local, model: 'llama3.2:3b' });
  }, SCREEN_TEST_MS);
});
