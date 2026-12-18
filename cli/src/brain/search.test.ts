import type { ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { type LoopEvents, runTurn } from '../agent/loop.js';
import { fakeServer, type FakeServer, json, sse } from '../test/fake-server.js';
import { AnthropicBrain } from './anthropic.js';
import type { Brain, SearchPart } from './brain.js';

const KEY = 'test-key-0123456789';
const servers: FakeServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});

// Answers each request with the next handler, and the last one again after that.
async function inTurn(path: string, ...handlers: ((res: ServerResponse) => void)[]) {
  let n = 0;
  const s = await fakeServer({ [`POST ${path}`]: (_req, res) => handlers[Math.min(n++, handlers.length - 1)]!(res) });
  servers.push(s);
  return s;
}
const body = (s: FakeServer, i: number) => JSON.parse(s.requests[i]!.body);

// What the screen would show, in order: text as it came, and each search.
async function turn(brain: Brain) {
  const seen: (string | SearchPart)[] = [];
  const notices: string[] = [];
  const events: LoopEvents = {
    part: (p) => (typeof seen.at(-1) === 'string' ? (seen[seen.length - 1] += p.text) : seen.push(p.text)),
    served: () => {},
    notice: (t) => notices.push(t),
    round: () => {},
    toolStart: () => {},
    toolEnd: () => {},
    search: (p) => seen.push(p),
  };
  const end = await runTurn({
    brain,
    system: () => 'Be brief.',
    messages: [{ role: 'user', content: 'what does tea cost?' }],
    workspace: { cwd: () => '/', setCwd: () => {}, home: '/nowhere', env: {} },
    signal: new AbortController().signal,
    events,
  });
  return { end, seen, notices };
}

const start = { event: 'message_start', data: { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } } };
const end = (stop: string) => [
  { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 2 } } },
  { event: 'message_stop', data: { type: 'message_stop' } },
];
const text = (index: number, t: string) => [
  { event: 'content_block_start', data: { type: 'content_block_start', index, content_block: { type: 'text', text: '' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index, delta: { type: 'text_delta', text: t } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index } },
];
const searched = (index: number, id: string, query: string, content: unknown) => [
  { event: 'content_block_start', data: { type: 'content_block_start', index, content_block: { type: 'server_tool_use', id, name: 'web_search', input: {} } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ query }) } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index } },
  { event: 'content_block_start', data: { type: 'content_block_start', index: index + 1, content_block: { type: 'web_search_tool_result', tool_use_id: id, content } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: index + 1 } },
];
const RESULTS = [
  { type: 'web_search_result', url: 'https://tea.example/prices', title: 'Tea prices', encrypted_content: 'enc-1', page_age: null },
  { type: 'web_search_result', url: 'https://cups.example/', title: 'Cups', encrypted_content: 'enc-2', page_age: null },
];

describe('Anthropic web search', () => {
  it('shows each search where it happened, offers no second web_search, and sends the results back as they came', async () => {
    const s = await inTurn('/v1/messages', (res) => sse(res, [start, ...text(0, 'Looking. '), ...searched(1, 'srvtoolu_1', 'tea prices 2026', RESULTS), ...text(3, 'About $5.'), ...end('end_turn')]));
    const brain = new AnthropicBrain('claude-opus-5-5', KEY, s.url);
    const { end: done, seen } = await turn(brain);
    expect(seen).toEqual([
      'Looking. ',
      { type: 'search', query: 'tea prices 2026', results: [{ title: 'Tea prices', url: 'https://tea.example/prices' }, { title: 'Cups', url: 'https://cups.example/' }] },
      'About $5.',
    ]);
    const tools = body(s, 0).tools as { name: string; type?: string; allowed_callers?: string[] }[];
    expect(tools.filter((t) => t.name === 'web_search')).toEqual([{ type: 'web_search_20260318', name: 'web_search', max_uses: 5, allowed_callers: ['direct'] }]);
    const native = done.history.at(-1)!;
    expect(native.role === 'assistant' && native.native?.data).toContainEqual(expect.objectContaining({ type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1' }));
  });

  it('says when a search failed', async () => {
    const s = await inTurn('/v1/messages', (res) => sse(res, [start, ...searched(0, 'srvtoolu_1', 'tea', { type: 'web_search_tool_result_error', error_code: 'too_many_requests' }), ...text(2, 'Could not search.'), ...end('end_turn')]));
    const { seen } = await turn(new AnthropicBrain('claude-opus-5-5', KEY, s.url));
    expect(seen[0]).toEqual({ type: 'search', query: 'tea', results: [], error: 'search failed: too many requests' });
  });

  it('goes on after a paused turn, sending back what came so far', async () => {
    const s = await inTurn(
      '/v1/messages',
      (res) => sse(res, [start, ...searched(0, 'srvtoolu_1', 'tea', RESULTS), ...end('pause_turn')]),
      (res) => sse(res, [start, ...text(0, 'Done.'), ...end('end_turn')]),
    );
    const { end: done, seen } = await turn(new AnthropicBrain('claude-opus-5-5', KEY, s.url));
    expect(done.text).toBe('Done.');
    expect(seen.map((x) => (typeof x === 'string' ? x : 'search'))).toEqual(['search', 'Done.']);
    const second = body(s, 1).messages;
    expect(second.at(-1).role).toBe('assistant');
    expect(second.at(-1).content.map((b: { type: string }) => b.type)).toEqual(['server_tool_use', 'web_search_tool_result']);
  });

  it('turns its own search off when the account refuses it, and Trimates offers its own', async () => {
    const s = await inTurn(
      '/v1/messages',
      (res) => json(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: 'Web search is not enabled for this organization.' } }),
      (res) => sse(res, [start, ...text(0, 'Fine.'), ...end('end_turn')]),
    );
    const brain = new AnthropicBrain('claude-opus-5-5', KEY, s.url);
    expect(brain.nativeSearch).toBe(true);
    const { end: done, notices } = await turn(brain);
    expect(done.text).toBe('Fine.');
    expect(notices).toEqual(['Web search through Anthropic is off for this account, so Trimates searches by itself.']);
    expect(brain.nativeSearch).toBe(false);
    expect((body(s, 1).tools as { name: string }[]).filter((t) => t.name === 'web_search')).toEqual([]);
    // From the next request on, the model has Trimates' own search instead.
    await turn(brain);
    expect((body(s, 2).tools as { name: string }[]).filter((t) => t.name === 'web_search')).toEqual([expect.objectContaining({ input_schema: expect.anything() })]);
  });

  it('gives older models the first version of the search', async () => {
    const s = await inTurn('/v1/messages', (res) => sse(res, [start, ...text(0, 'Hi.'), ...end('end_turn')]));
    await turn(new AnthropicBrain('claude-haiku-4-5', KEY, s.url));
    expect((body(s, 0).tools as { name: string }[]).find((t) => t.name === 'web_search')).toEqual({ type: 'web_search_20250305', name: 'web_search', max_uses: 5 });
  });
});
