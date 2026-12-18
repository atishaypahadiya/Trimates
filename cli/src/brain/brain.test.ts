import { afterEach, describe, expect, it } from 'vitest';
import { fakeServer, type FakeServer, json, sse } from '../test/fake-server.js';
import { AnthropicBrain } from './anthropic.js';
import { BrainError, type Brain, type StreamPart, type TextPart } from './brain.js';
import { GoogleBrain } from './google.js';
import { OpenAICompatibleBrain } from './openai-compatible.js';

const KEY = 'sk-test-SECRET-0123456789';
const servers: FakeServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});
const serve = async (routes: Parameters<typeof fakeServer>[0]) => {
  const s = await fakeServer(routes);
  servers.push(s);
  return s;
};

// Every part, including which model answered.
async function all(brain: Brain) {
  const out: StreamPart[] = [];
  for await (const part of brain.stream('Be brief.', [{ role: 'user', content: 'hi' }], new AbortController().signal)) out.push(part);
  return out;
}

// What is written: the reply and the thinking.
const parts = async (brain: Brain) => (await all(brain)).filter((p): p is TextPart => p.type === 'text' || p.type === 'thinking');

async function collect(brain: Brain) {
  return (await parts(brain)).filter((p) => p.type === 'text').map((p) => p.text).join('');
}

async function failure(promise: Promise<unknown>): Promise<BrainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BrainError) return error;
    throw error;
  }
  throw new Error('expected a BrainError');
}

const openaiDelta = (delta: Record<string, string>) =>
  JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta, finish_reason: null }] });
const openaiChunk = (content: string) => openaiDelta({ content });

const anthropicEvents = (texts: string[], stop = 'end_turn', thinking?: string) => [
  { event: 'message_start', data: { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } } },
  ...(thinking
    ? [
        { event: 'content_block_start', data: { type: 'content_block_start', index: 1, content_block: { type: 'thinking', thinking: '', signature: '' } } },
        { event: 'content_block_delta', data: { type: 'content_block_delta', index: 1, delta: { type: 'thinking_delta', thinking } } },
        { event: 'content_block_stop', data: { type: 'content_block_stop', index: 1 } },
      ]
    : []),
  { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
  ...texts.map((text) => ({ event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })),
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
  { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 2 } } },
  { event: 'message_stop', data: { type: 'message_stop' } },
];

describe('the OpenAI-compatible brain', () => {
  it('keeps reasoning apart when the server sends it in reasoning_content or reasoning', async () => {
    const s = await serve({
      'POST /v1/chat/completions': (_req, res) =>
        sse(res, [openaiDelta({ reasoning_content: 'One field. ' }), openaiDelta({ reasoning: 'The other.' }), openaiChunk('Answer.'), '[DONE]']),
    });
    const brain = new OpenAICompatibleBrain({ provider: 'llama-server', model: 'qwen3:4b', baseURL: `${s.url}/v1`, apiKey: 'local' });
    expect(await parts(brain)).toEqual([
      { type: 'thinking', text: 'One field. ' },
      { type: 'thinking', text: 'The other.' },
      { type: 'text', text: 'Answer.' },
    ]);
  });

  it('takes a leading <think> block out of the reply, even split across chunks', async () => {
    const s = await serve({
      'POST /v1/chat/completions': (_req, res) => sse(res, [openaiChunk('<thi'), openaiChunk('nk>Let me see.</th'), openaiChunk('ink>\n\nIt is 4.'), '[DONE]']),
    });
    const brain = new OpenAICompatibleBrain({ provider: 'llama-server', model: 'qwen3:4b', baseURL: `${s.url}/v1`, apiKey: 'local' });
    const out = await parts(brain);
    expect(out.filter((p) => p.type === 'thinking').map((p) => p.text).join('')).toBe('Let me see.');
    expect(await collect(brain)).toBe('It is 4.');
  });

  it('streams a reply over Chat Completions with the system prompt first', async () => {
    const s = await serve({
      'POST /v1/chat/completions': (_req, res) => sse(res, [openaiChunk('Hel'), openaiChunk('lo'), '[DONE]']),
    });
    const brain = new OpenAICompatibleBrain({ provider: 'openai', model: 'gpt-test', baseURL: `${s.url}/v1`, apiKey: KEY });
    expect(await collect(brain)).toBe('Hello');
    const sent = JSON.parse(s.requests[0]!.body);
    expect(sent.model).toBe('gpt-test');
    expect(sent.stream).toBe(true);
    expect(sent.messages).toEqual([{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'hi' }]);
    expect(s.requests[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
  });

  it('lists models', async () => {
    const s = await serve({ 'GET /v1/models': (_req, res) => json(res, 200, { object: 'list', data: [{ id: 'b', object: 'model' }, { id: 'a', object: 'model' }] }) });
    const brain = new OpenAICompatibleBrain({ provider: 'openai', model: 'a', baseURL: `${s.url}/v1`, apiKey: KEY });
    expect(await brain.listModels()).toEqual(['a', 'b']);
  });

  it('turns a refused key into an auth error that does not repeat the key', async () => {
    const s = await serve({ 'GET /v1/models': (_req, res) => json(res, 401, { error: { message: `Incorrect API key provided: ${KEY}`, type: 'invalid_request_error' } }) });
    const error = await failure(new OpenAICompatibleBrain({ provider: 'openai', model: 'a', baseURL: `${s.url}/v1`, apiKey: KEY }).listModels());
    expect(error.kind).toBe('auth');
    expect(error.message).not.toContain(KEY);
    expect(error.message).toContain('[key]');
  });

  it('reports a server that is not there as a network error', async () => {
    const s = await serve({});
    const url = `${s.url}/v1`;
    await s.close();
    servers.length = 0;
    const error = await failure(new OpenAICompatibleBrain({ provider: 'local', model: 'a', baseURL: url, apiKey: 'local' }).listModels());
    expect(error.kind).toBe('network');
  });
});

describe('the Anthropic brain', () => {
  it('streams text deltas, with effort set and refusal fallbacks on for current models', async () => {
    const s = await serve({ 'POST /v1/messages': (_req, res) => sse(res, anthropicEvents(['Hel', 'lo'])) });
    const brain = new AnthropicBrain('claude-opus-5-5', KEY, s.url);
    expect(await collect(brain)).toBe('Hello');
    const sent = JSON.parse(s.requests[0]!.body);
    expect(sent).toMatchObject({ model: 'claude-opus-5-5', system: 'Be brief.', stream: true, output_config: { effort: 'medium' }, fallbacks: 'default', thinking: { type: 'adaptive', display: 'summarized' } });
    expect(sent.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]);
    expect(s.requests[0]!.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
    expect(s.requests[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
  });

  it('keeps summarized thinking apart from the reply', async () => {
    const s = await serve({ 'POST /v1/messages': (_req, res) => sse(res, anthropicEvents(['Yes.'], 'end_turn', 'Checked the question.')) });
    expect(await parts(new AnthropicBrain('claude-opus-5-5', KEY, s.url))).toEqual([
      { type: 'thinking', text: 'Checked the question.' },
      { type: 'text', text: 'Yes.' },
    ]);
  });

  it('sends neither effort nor fallbacks to a model that does not take them', async () => {
    const s = await serve({ 'POST /v1/messages': (_req, res) => sse(res, anthropicEvents(['ok'])) });
    await collect(new AnthropicBrain('claude-haiku-4-5', KEY, s.url));
    const sent = JSON.parse(s.requests[0]!.body);
    expect(sent.output_config).toBeUndefined();
    expect(sent.fallbacks).toBeUndefined();
  });

  it('turns a refusal into a refused error', async () => {
    const s = await serve({ 'POST /v1/messages': (_req, res) => sse(res, anthropicEvents([], 'refusal')) });
    const error = await failure(collect(new AnthropicBrain('claude-opus-5-5', KEY, s.url)));
    expect(error.kind).toBe('refused');
  });

  it('lists models', async () => {
    const s = await serve({
      'GET /v1/models': (_req, res) =>
        json(res, 200, { data: [{ type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z' }], has_more: false, first_id: 'claude-opus-5-5', last_id: 'claude-opus-5-5' }),
    });
    expect(await new AnthropicBrain('claude-opus-5-5', KEY, s.url).listModels()).toEqual(['claude-opus-5-5']);
  });

  it('turns a 429 into a rate error', async () => {
    const s = await serve({ 'GET /v1/models': (_req, res) => json(res, 429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }) });
    expect((await failure(new AnthropicBrain('claude-opus-5-5', KEY, s.url).listModels())).kind).toBe('rate');
  });
});

describe('the Google brain', () => {
  it('streams a reply, with the system prompt as the system instruction', async () => {
    const chunk = (text: string, thought = false) => JSON.stringify({ candidates: [{ content: { parts: [{ text, ...(thought ? { thought } : {}) }], role: 'model' }, index: 0 }] });
    const s = await serve({ 'POST /v1/models/gemini-test:streamGenerateContent': (_req, res) => sse(res, [chunk('Pondering.', true), chunk('Hel'), chunk('lo')]) });
    expect(await collect(new GoogleBrain('gemini-test', KEY, s.url))).toBe('Hello');
    expect((await parts(new GoogleBrain('gemini-test', KEY, s.url)))[0]).toEqual({ type: 'thinking', text: 'Pondering.' });
    const sent = JSON.parse(s.requests[0]!.body);
    expect(sent.contents).toEqual([{ role: 'user', parts: [{ text: 'hi' }] }]);
    expect(JSON.stringify(sent.systemInstruction)).toContain('Be brief.');
    expect(s.requests[0]!.headers['x-goog-api-key']).toBe(KEY);
  });

  it('lists the models that generate content', async () => {
    const s = await serve({
      'GET /v1/models': (_req, res) =>
        json(res, 200, { models: [{ name: 'models/gemini-a', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed-b', supportedGenerationMethods: ['embedContent'] }] }),
    });
    expect(await new GoogleBrain('gemini-a', KEY, s.url).listModels()).toEqual(['gemini-a']);
  });

  it('turns a refused key into an auth error that does not repeat the key', async () => {
    const s = await serve({ 'GET /v1/models': (_req, res) => json(res, 403, { error: { code: 403, message: `API key not valid: ${KEY}`, status: 'PERMISSION_DENIED' } }) });
    const error = await failure(new GoogleBrain('gemini-a', KEY, s.url).listModels());
    expect(error.kind).toBe('auth');
    expect(error.message).not.toContain(KEY);
  });
});
