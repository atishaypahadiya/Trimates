import type { ServerResponse } from 'node:http';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runTurn, type LoopEvents } from '../agent/loop.js';
import { fakeServer, type FakeServer, json, sse } from '../test/fake-server.js';
import { AnthropicBrain } from './anthropic.js';
import type { Brain } from './brain.js';
import { GoogleBrain } from './google.js';
import { OpenAICompatibleBrain } from './openai-compatible.js';
import { ResponsesBrain } from './responses.js';

// One round trip through each provider's own wire format: the model asks to read a file, Trimates reads it,
// and the result goes back in the shape that provider expects.
const KEY = 'test-key-0123456789';
let dir: string;
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-adapters-')));
  writeFileSync(join(dir, 'a.txt'), 'hello from a file\n');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const servers: FakeServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});

// Answers the first request with first, and every later one with then.
async function twice(path: string, first: (res: ServerResponse) => void, then: (res: ServerResponse) => void) {
  let n = 0;
  const s = await fakeServer({ [`POST ${path}`]: (_req, res) => (n++ === 0 ? first(res) : then(res)) });
  servers.push(s);
  return s;
}

const quiet: LoopEvents = { part: () => {}, served: () => {}, notice: () => {}, round: () => {}, toolStart: () => {}, toolEnd: () => {} };

async function turn(brain: Brain, events: Partial<LoopEvents> = {}) {
  return runTurn({
    brain,
    system: () => 'Be brief.',
    messages: [{ role: 'user', content: 'what is in a.txt?' }],
    workspace: { cwd: () => dir, setCwd: () => {}, home: '/nowhere', env: {} },
    signal: new AbortController().signal,
    events: { ...quiet, ...events },
  });
}
const body = (s: FakeServer, i: number) => JSON.parse(s.requests[i]!.body);

describe('tool calls through each provider', () => {
  it('the Responses API: function tools, then function_call and function_call_output items', async () => {
    const ev = (type: string, rest: Record<string, unknown> = {}) => ({ event: type, data: { type, sequence_number: 0, ...rest } });
    const created = ev('response.created', { response: { id: 'r', status: 'in_progress', output: [] } });
    const completed = ev('response.completed', { response: { id: 'r', status: 'completed', output: [] } });
    const call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'read_file', arguments: '{"path":"a.txt"}', status: 'completed' };
    const s = await twice(
      '/v1/responses',
      (res) => sse(res, [created, ev('response.output_item.added', { output_index: 0, item: { ...call, arguments: '' } }), ev('response.output_item.done', { output_index: 0, item: call }), completed]),
      (res) => sse(res, [created, ev('response.output_text.delta', { delta: 'It says hello.', item_id: 'm', output_index: 0, content_index: 0, logprobs: [] }), completed]),
    );
    const end = await turn(new ResponsesBrain({ provider: 'openai', model: 'gpt-5.5', baseURL: `${s.url}/v1`, apiKey: KEY, maxRetries: 0 }));
    expect(end.text).toBe('It says hello.');
    const first = body(s, 0);
    expect(first.tools.map((t: { type: string; name: string }) => `${t.type}:${t.name}`)).toContain('function:read_file');
    const input = body(s, 1).input;
    expect(input).toContainEqual({ type: 'function_call', call_id: 'call_1', name: 'read_file', arguments: '{"path":"a.txt"}' });
    const output = input.find((i: { type?: string }) => i.type === 'function_call_output');
    expect(output.call_id).toBe('call_1');
    expect(output.output).toContain('hello from a file');
  });

  it('Anthropic: tool_use blocks back as they came, and tool_result in the next user turn', async () => {
    const start = { event: 'message_start', data: { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } } };
    const end = (stop: string) => [
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 2 } } },
      { event: 'message_stop', data: { type: 'message_stop' } },
    ];
    const s = await twice(
      '/v1/messages',
      (res) =>
        sse(res, [
          start,
          { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
          { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Reading it.' } } },
          { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
          { event: 'content_block_start', data: { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: {} } } },
          { event: 'content_block_delta', data: { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"path":' } } },
          { event: 'content_block_delta', data: { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"a.txt"}' } } },
          { event: 'content_block_stop', data: { type: 'content_block_stop', index: 1 } },
          ...end('tool_use'),
        ]),
      (res) =>
        sse(res, [
          start,
          { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
          { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'It says hello.' } } },
          { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
          ...end('end_turn'),
        ]),
    );
    const finished = await turn(new AnthropicBrain('claude-opus-5-5', KEY, s.url));
    expect(finished.text).toBe('It says hello.');
    const first = body(s, 0);
    expect(first.tools[0]).toMatchObject({ name: 'list_dir', input_schema: { type: 'object' } });
    expect(first.output_config).toEqual({ effort: 'medium' });
    expect(first.fallbacks).toBeDefined();
    const [, assistant, results] = body(s, 1).messages;
    expect(assistant).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'Reading it.' }, { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: { path: 'a.txt' } }] });
    expect(results.role).toBe('user');
    expect(results.content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'toolu_1' });
    expect(JSON.stringify(results.content[0].content)).toContain('hello from a file');
  });

  it('Gemini: functionCall parts back with their thought signatures, and functionResponse parts', async () => {
    const chunk = (parts: unknown[]) => JSON.stringify({ candidates: [{ content: { parts, role: 'model' }, index: 0 }] });
    const s = await twice(
      '/v1/models/gemini-test:streamGenerateContent',
      (res) => sse(res, [chunk([{ functionCall: { name: 'read_file', args: { path: 'a.txt' } }, thoughtSignature: 'c2lnbmF0dXJl' }])]),
      (res) => sse(res, [chunk([{ text: 'It says hello.' }])]),
    );
    const end = await turn(new GoogleBrain('gemini-test', KEY, s.url));
    expect(end.text).toBe('It says hello.');
    expect(body(s, 0).tools[0].functionDeclarations.map((d: { name: string }) => d.name)).toContain('read_file');
    const [, model, user] = body(s, 1).contents;
    expect(model).toEqual({ role: 'model', parts: [{ functionCall: { id: 'call_0', name: 'read_file', args: { path: 'a.txt' } }, thoughtSignature: 'c2lnbmF0dXJl' }] });
    expect(user.parts[0].functionResponse).toMatchObject({ id: 'call_0', name: 'read_file' });
    expect(user.parts[0].functionResponse.response.output).toContain('hello from a file');
  });

  it('Chat Completions: tool calls put together from their pieces, and tool messages back', async () => {
    const delta = (d: Record<string, unknown>, finish: string | null = null) => JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta: d, finish_reason: finish }] });
    const s = await twice(
      '/v1/chat/completions',
      (res) =>
        sse(res, [
          delta({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"pa' } }] }),
          delta({ tool_calls: [{ index: 0, function: { arguments: 'th":"a.txt"}' } }] }),
          delta({}, 'tool_calls'),
          '[DONE]',
        ]),
      (res) => sse(res, [delta({ content: 'It says hello.' }), '[DONE]']),
    );
    const end = await turn(new OpenAICompatibleBrain({ provider: 'ollama', model: 'qwen3:4b', baseURL: `${s.url}/v1`, apiKey: 'local' }));
    expect(end.text).toBe('It says hello.');
    expect(body(s, 0).tools[0]).toMatchObject({ type: 'function', function: { name: 'list_dir' } });
    const messages = body(s, 1).messages;
    expect(messages[2]).toEqual({ role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }] });
    expect(messages[3]).toMatchObject({ role: 'tool', tool_call_id: 'call_1' });
    expect(messages[3].content).toContain('hello from a file');
  });

  it('a local model without tools answers anyway, says so once, and is not offered them again', async () => {
    const delta = (content: string) => JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta: { content }, finish_reason: null }] });
    const s = await twice(
      '/v1/chat/completions',
      (res) => json(res, 400, { error: { message: 'registry.ollama.ai/library/gemma3:4b does not support tools', type: 'api_error' } }),
      (res) => sse(res, [delta('No tools here.'), '[DONE]']),
    );
    const brain = new OpenAICompatibleBrain({ provider: 'ollama', model: 'gemma3:4b', baseURL: `${s.url}/v1`, apiKey: 'local' });
    const notices: string[] = [];
    const end = await turn(brain, { notice: (t) => notices.push(t) });
    expect(end.text).toBe('No tools here.');
    expect(notices).toEqual(['gemma3:4b does not support tools; answering without local access']);
    await turn(brain, { notice: (t) => notices.push(t) });
    expect(notices).toHaveLength(1);
    expect(body(s, 1).tools).toBeUndefined();
    expect(body(s, 2).tools).toBeUndefined();
  });
});
