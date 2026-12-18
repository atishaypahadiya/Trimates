import type { ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { type LoopEvents, runTurn } from '../agent/loop.js';
import { fakeServer, type FakeServer, json, sse } from '../test/fake-server.js';
import { AnthropicBrain } from './anthropic.js';
import { GoogleBrain } from './google.js';
import { ResponsesBrain } from './responses.js';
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

describe('Responses web search', () => {
  const ev = (type: string, rest: Record<string, unknown> = {}) => ({ event: type, data: { type, sequence_number: 0, ...rest } });
  const created = ev('response.created', { response: { id: 'r', status: 'in_progress', output: [] } });
  const completed = ev('response.completed', { response: { id: 'r', status: 'completed', output: [] } });
  const said = (t: string) => ev('response.output_text.delta', { item_id: 'm', output_index: 0, content_index: 0, delta: t });
  const searchedItem = (action: unknown, status = 'completed') => ev('response.output_item.done', { output_index: 1, item: { type: 'web_search_call', id: 'ws_1', status, action } });
  const brain = (s: FakeServer, provider = 'openai') => new ResponsesBrain({ provider, model: 'gpt-5.5', baseURL: `${s.url}/v1`, apiKey: KEY, maxRetries: 0 });

  it('asks for the built-in search, and shows each search with its sources when given', async () => {
    const s = await inTurn('/v1/responses', (res) =>
      sse(res, [
        created,
        said('Looking. '),
        searchedItem({ type: 'search', query: 'tea prices 2026', sources: [{ type: 'url', url: 'https://tea.example/prices' }] }),
        searchedItem({ type: 'open_page', url: 'https://tea.example/prices' }),
        said('About $5.'),
        completed,
      ]),
    );
    const { seen } = await turn(brain(s));
    expect(seen).toEqual(['Looking. ', { type: 'search', query: 'tea prices 2026', results: [{ title: 'https://tea.example/prices', url: 'https://tea.example/prices' }] }, 'About $5.']);
    const tools = body(s, 0).tools as { type: string; name?: string }[];
    expect(tools).toContainEqual({ type: 'web_search' });
    expect(tools.filter((t) => t.name === 'web_search')).toEqual([]);
  });

  it('leaves the results unknown when the provider gives no sources, and says when a search failed', async () => {
    const s = await inTurn('/v1/responses', (res) => sse(res, [created, searchedItem({ type: 'search', query: 'tea' }), searchedItem({ type: 'search', query: 'cups' }, 'failed'), said('Done.'), completed]));
    const { seen } = await turn(brain(s));
    expect(seen.slice(0, 2)).toEqual([
      { type: 'search', query: 'tea' },
      { type: 'search', query: 'cups', error: 'search failed' },
    ]);
  });

  it('asks again without it when the provider refuses the tool, and offers its own from then on', async () => {
    const s = await inTurn(
      '/v1/responses',
      (res) => json(res, 400, { error: { message: "Unsupported tool type: 'web_search'", type: 'invalid_request_error', code: null } }),
      (res) => sse(res, [created, said('Fine.'), completed]),
    );
    const b = brain(s, 'chatgpt');
    const { end: done, notices } = await turn(b);
    expect(done.text).toBe('Fine.');
    expect(notices).toEqual(['Web search through ChatGPT is not available here, so Trimates searches by itself.']);
    expect(b.nativeSearch).toBe(false);
    expect((body(s, 1).tools as { type: string }[]).some((t) => t.type === 'web_search')).toBe(false);
  });
});

describe('Gemini web search', () => {
  const chunk = (parts: unknown[], grounding?: unknown) => JSON.stringify({ candidates: [{ content: { parts, role: 'model' }, index: 0, ...(grounding ? { groundingMetadata: grounding } : {}) }] });

  it('asks for Google Search and shows the queries it ran with the pages it drew on', async () => {
    const s = await inTurn('/v1/models/gemini-test:streamGenerateContent', (res) =>
      sse(res, [
        chunk([{ text: 'About $5.' }]),
        chunk([], {
          webSearchQueries: ['tea prices 2026'],
          groundingChunks: [{ web: { uri: 'https://grounding.example/redirect/1', title: 'tea.example' } }, { web: { uri: 'https://grounding.example/redirect/2', title: 'cups.example' } }],
        }),
      ]),
    );
    const { seen } = await turn(new GoogleBrain('gemini-test', KEY, s.url));
    expect(seen).toEqual([
      'About $5.',
      { type: 'search', query: 'tea prices 2026', results: [{ title: 'tea.example', url: 'https://grounding.example/redirect/1' }, { title: 'cups.example', url: 'https://grounding.example/redirect/2' }] },
    ]);
    expect(body(s, 0).tools).toContainEqual({ googleSearch: {} });
  });

  it('asks again without it when the model will not search alongside function calls', async () => {
    const s = await inTurn(
      '/v1/models/gemini-test:streamGenerateContent',
      (res) => json(res, 400, { error: { code: 400, message: 'Tool use with function calling is unsupported for google_search', status: 'INVALID_ARGUMENT' } }),
      (res) => sse(res, [chunk([{ text: 'Fine.' }])]),
    );
    const b = new GoogleBrain('gemini-test', KEY, s.url);
    const { end: done, notices } = await turn(b);
    expect(done.text).toBe('Fine.');
    expect(notices).toEqual(["gemini-test cannot use Google Search alongside Trimates' tools, so Trimates searches by itself."]);
    expect(b.nativeSearch).toBe(false);
    expect(body(s, 1).tools).not.toContainEqual({ googleSearch: {} });
  });
});
