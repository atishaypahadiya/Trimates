import type { ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeServer, type FakeServer, json, sse } from '../test/fake-server.js';
import { AnthropicBrain } from './anthropic.js';
import type { Brain, StreamPart } from './brain.js';
import { GoogleBrain } from './google.js';
import { localBrain } from './providers.js';

const KEY = 'test-key-0123456789';
const servers: FakeServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});
async function serve(routes: Record<string, (res: ServerResponse) => void>) {
  const s = await fakeServer(Object.fromEntries(Object.entries(routes).map(([k, h]) => [k, (_req: unknown, res: ServerResponse) => h(res)])));
  servers.push(s);
  return s;
}
// One handler per request, in turn.
const inTurn = (...handlers: ((res: ServerResponse) => void)[]) => {
  let n = 0;
  return (res: ServerResponse) => handlers[Math.min(n++, handlers.length - 1)]!(res);
};
async function usage(brain: Brain): Promise<StreamPart[]> {
  const out: StreamPart[] = [];
  for await (const part of brain.stream('s', [{ role: 'user', content: 'hi' }], new AbortController().signal)) if (part.type === 'usage') out.push(part);
  return out;
}

const start = (usage: Record<string, number>) => ({ event: 'message_start', data: { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage } } });
const text = (t: string) => [
  { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
];
const end = (stop: string, output: number) => [
  { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: output } } },
  { event: 'message_stop', data: { type: 'message_stop' } },
];

describe('token usage from each provider', () => {
  it('Anthropic: input with what was cached, at the start; output as it grows', async () => {
    const s = await serve({ 'POST /v1/messages': (res) => sse(res, [start({ input_tokens: 10, cache_read_input_tokens: 90, cache_creation_input_tokens: 5, output_tokens: 1 }), ...text('Hi.'), ...end('end_turn', 42)]) });
    expect(await usage(new AnthropicBrain('claude-opus-5-5', KEY, s.url))).toEqual([
      { type: 'usage', input: 105, output: 1 },
      { type: 'usage', output: 42 },
    ]);
  });

  it('Anthropic: output adds up across the requests a paused turn takes', async () => {
    const s = await serve({
      'POST /v1/messages': inTurn(
        (res) => sse(res, [start({ input_tokens: 10, output_tokens: 1 }), ...text('Part'), ...end('pause_turn', 30)]),
        (res) => sse(res, [start({ input_tokens: 50, output_tokens: 1 }), ...text(' two.'), ...end('end_turn', 12)]),
      ),
    });
    expect((await usage(new AnthropicBrain('claude-opus-5-5', KEY, s.url))).at(-1)).toEqual({ type: 'usage', output: 42 });
  });

  it('Anthropic: the context window from the model list, asked once', async () => {
    const s = await serve({ 'GET /v1/models/claude-opus-5-5': (res) => json(res, 200, { id: 'claude-opus-5-5', type: 'model', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z', max_input_tokens: 1_000_000 }) });
    const brain = new AnthropicBrain('claude-opus-5-5', KEY, s.url);
    expect(await brain.contextWindow()).toBe(1_000_000);
    expect(await brain.contextWindow()).toBe(1_000_000);
    expect(s.requests).toHaveLength(1);
  });

  it('Gemini: thinking counts as output, and the window comes from the model', async () => {
    const chunk = (parts: unknown[], usageMetadata?: unknown) => JSON.stringify({ candidates: [{ content: { parts, role: 'model' }, index: 0 }], ...(usageMetadata ? { usageMetadata } : {}) });
    const s = await serve({ 'POST /v1/models/gemini-test:streamGenerateContent': (res) => sse(res, [chunk([{ text: 'Hi.' }], { promptTokenCount: 50, candidatesTokenCount: 20, thoughtsTokenCount: 5 })]) });
    const brain = new GoogleBrain('gemini-test', KEY, s.url);
    expect(await usage(brain)).toEqual([{ type: 'usage', input: 50, output: 25 }]);
    const asked = await serve({});
    const window = new GoogleBrain('gemini-test', KEY, asked.url);
    expect(await window.contextWindow()).toBeUndefined();
    const path = asked.requests[0]!.path;
    const known = await serve({ [`GET ${path}`]: (res) => json(res, 200, { name: 'models/gemini-test', inputTokenLimit: 1_048_576 }) });
    expect(await new GoogleBrain('gemini-test', KEY, known.url).contextWindow()).toBe(1_048_576);
  });

  it("local servers: asked for usage, read from the last chunk, and asked again without it when it is refused", async () => {
    const chunk = (body: Record<string, unknown>) => ({ data: { id: 'c', object: 'chat.completion.chunk', created: 0, model: 'm', ...body } });
    const reply = (res: ServerResponse) =>
      sse(res, [chunk({ choices: [{ index: 0, delta: { content: 'Hi.' }, finish_reason: 'stop' }] }), chunk({ choices: [], usage: { prompt_tokens: 30, completion_tokens: 4, total_tokens: 34 } }), '[DONE]']);
    const s = await serve({ 'POST /v1/chat/completions': reply });
    expect(await usage(localBrain('llama-server', s.url, 'm'))).toEqual([{ type: 'usage', input: 30, output: 4 }]);
    expect(JSON.parse(s.requests[0]!.body).stream_options).toEqual({ include_usage: true });
    const strict = await serve({ 'POST /v1/chat/completions': inTurn((res) => json(res, 400, { error: { message: "Unknown field 'stream_options'" } }), reply) });
    const brain = localBrain('openai-compatible', strict.url, 'm');
    expect(await usage(brain)).toEqual([{ type: 'usage', input: 30, output: 4 }]);
    expect(JSON.parse(strict.requests[1]!.body).stream_options).toBeUndefined();
    await usage(brain);
    expect(JSON.parse(strict.requests[2]!.body).stream_options).toBeUndefined();
  });

  it('local servers: the context each runs the model with', async () => {
    const s = await serve({
      'GET /api/ps': (res) => json(res, 200, { models: [{ name: 'qwen3:8b', model: 'qwen3:8b', context_length: 8192 }] }),
      'GET /api/v0/models/qwen%2Fqwen3-8b': (res) => json(res, 200, { id: 'qwen/qwen3-8b', loaded_context_length: 16384, max_context_length: 40960 }),
      'GET /props': (res) => json(res, 200, { default_generation_settings: { n_ctx: 4096 } }),
    });
    expect(await localBrain('ollama', s.url, 'qwen3:8b').contextWindow!()).toBe(8192);
    expect(await localBrain('ollama', s.url, 'llama3.2:3b').contextWindow!()).toBeUndefined();
    expect(await localBrain('lmstudio', s.url, 'qwen/qwen3-8b').contextWindow!()).toBe(16384);
    expect(await localBrain('llama-server', s.url, 'any').contextWindow!()).toBe(4096);
    expect(await localBrain('openai-compatible', s.url, 'any').contextWindow!()).toBeUndefined();
  });
});
