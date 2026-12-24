import type { ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeServer, type FakeServer, json, sse } from '../test/fake-server.js';
import { BrainError, hint, type StreamPart } from './brain.js';
import { OpenAICompatibleBrain } from './openai-compatible.js';
import { apiBrain, localBrain, provider } from './providers.js';
import { ResponsesBrain } from './responses.js';

const KEY = 'xai-test-SECRET-0123456789abcdef';
const servers: FakeServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});
const serve = async (routes: Parameters<typeof fakeServer>[0]) => {
  const s = await fakeServer(routes);
  servers.push(s);
  return s;
};

const xai = (url: string, apiKey: string | (() => Promise<string>) = KEY) =>
  new ResponsesBrain({ provider: 'xai', model: 'grok-4.7', baseURL: `${url}/v1`, apiKey, maxRetries: 0 });

async function parts(brain: ResponsesBrain, signal = new AbortController().signal) {
  const out: StreamPart[] = [];
  for await (const part of brain.stream('Be brief.', [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }, { role: 'user', content: 'and?' }], signal)) out.push(part);
  return out;
}

async function failure(promise: Promise<unknown>, seen?: StreamPart[]): Promise<BrainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BrainError) return error;
    throw error;
  }
  throw new Error(`expected a BrainError${seen ? `, got ${JSON.stringify(seen)}` : ''}`);
}

async function streamFailure(brain: ResponsesBrain) {
  const seen: StreamPart[] = [];
  const error = await failure(
    (async () => {
      for await (const part of brain.stream('s', [{ role: 'user', content: 'hi' }], new AbortController().signal)) seen.push(part);
    })(),
    seen,
  );
  return { error, seen };
}

// The event stream as xAI sends it: an event line, then the data repeating its type (docs.grok.com, streaming).
const ev = (type: string, rest: Record<string, unknown> = {}) => ({ event: type, data: { type, sequence_number: 0, ...rest } });
const created = ev('response.created', { response: { id: 'resp_1', status: 'in_progress', output: [] } });
const completed = ev('response.completed', { response: { id: 'resp_1', status: 'completed', output: [], usage: { input_tokens: 1, output_tokens: 2 } } });
const text = (delta: string) => ev('response.output_text.delta', { delta, item_id: 'msg_1', output_index: 1, content_index: 0, logprobs: [] });
const summary = (delta: string) => ev('response.reasoning_summary_text.delta', { delta, item_id: 'rs_1', output_index: 0, summary_index: 0 });

describe('the Responses brain, with xAI', () => {
  it('streams the reply, keeps the reasoning summary apart, and stores nothing with the provider', async () => {
    const s = await serve({ 'POST /v1/responses': (_req, res) => sse(res, [created, summary('The user asked'), summary(' for more.'), text('Neural'), text(' nets.'), completed]) });
    expect(await parts(xai(s.url))).toEqual([
      { type: 'thinking', text: 'The user asked' },
      { type: 'thinking', text: ' for more.' },
      { type: 'text', text: 'Neural' },
      { type: 'text', text: ' nets.' },
      { type: 'usage', input: 1, output: 2 },
    ]);
    const req = s.requests[0]!;
    expect(req.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(req.body)).toEqual({
      model: 'grok-4.7',
      instructions: 'Be brief.',
      input: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
        { role: 'user', content: 'and?' },
      ],
      stream: true,
      store: false,
    });
  });

  it('turns the wrong key, which xAI answers with 400 invalid-argument, into an auth error without the key', async () => {
    const wrong = (_req: unknown, res: ServerResponse) => json(res, 400, { code: 'invalid-argument', error: `Incorrect API key provided: ${KEY}. You can obtain an API key from https://console.x.ai.` });
    const s = await serve({ 'POST /v1/responses': wrong, 'GET /v1/models': wrong });
    for (const error of [(await streamFailure(xai(s.url))).error, await failure(xai(s.url).listModels())]) {
      expect(error.kind).toBe('auth');
      expect(error.message).toMatch(/^Incorrect API key provided: \[key\]\. You can obtain/);
      expect(error.message).not.toContain(KEY);
    }
  });

  it('turns a 429 into a rate error and an unknown model into not-found', async () => {
    const s = await serve({
      'POST /v1/responses': (req, res) =>
        JSON.parse(req.body).model === 'grok-nope' ? json(res, 404, { code: 'not-found', error: 'The model grok-nope does not exist.' }) : json(res, 429, { code: 'resource-exhausted', error: 'Too many requests.' }),
    });
    expect((await streamFailure(xai(s.url))).error).toMatchObject({ kind: 'rate', message: 'Too many requests.' });
    expect((await streamFailure(xai(s.url).withModel('grok-nope') as ResponsesBrain)).error).toMatchObject({ kind: 'not-found', message: 'The model grok-nope does not exist.' });
  });

  it('keeps what streamed before a failure, then fails with what the provider said', async () => {
    const s = await serve({ 'POST /v1/responses': (_req, res) => sse(res, [created, text('Half'), ev('response.failed', { response: { id: 'resp_1', status: 'failed', error: { code: 'server_error', message: 'The model crashed.' } } })]) });
    const { error, seen } = await streamFailure(xai(s.url));
    expect(seen).toEqual([{ type: 'text', text: 'Half' }]);
    expect(error).toMatchObject({ kind: 'other', message: 'The model crashed.' });
  });

  it('fails on an error event, on a reply cut short, and on a stream that ends without completing', async () => {
    const s = await serve({
      'POST /v1/responses': (req, res) => {
        const n = s.requests.length;
        if (n === 1) return sse(res, [created, ev('error', { code: 'rate_limit_exceeded', message: 'Slow down.', param: null })]);
        if (n === 2) return sse(res, [created, text('So'), ev('response.incomplete', { response: { id: 'resp_1', status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } })]);
        return sse(res, [created, text('So')]);
      },
    });
    expect((await streamFailure(xai(s.url))).error).toMatchObject({ kind: 'rate', message: 'Slow down.' });
    expect((await streamFailure(xai(s.url))).error).toMatchObject({ kind: 'other', message: 'The reply stopped before it finished (max_output_tokens).' });
    expect((await streamFailure(xai(s.url))).error).toMatchObject({ kind: 'network', message: 'The connection closed before the reply finished.' });
  });

  it('ends quietly when the user stops it', async () => {
    const s = await serve({
      'POST /v1/responses': (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Partial', sequence_number: 1 })}\n\n`);
      },
    });
    const stop = new AbortController();
    const seen: StreamPart[] = [];
    const run = (async () => {
      for await (const part of xai(s.url).stream('s', [{ role: 'user', content: 'hi' }], stop.signal)) {
        seen.push(part);
        stop.abort();
      }
    })();
    const error = await run.then(() => undefined, (e: unknown) => e);
    expect(seen).toEqual([{ type: 'text', text: 'Partial' }]);
    expect(error === undefined || error instanceof BrainError).toBe(true);
  });

  it('says it cannot reach a provider that is not there', async () => {
    const s = await serve({});
    const url = s.url;
    await s.close();
    servers.splice(servers.indexOf(s), 1);
    expect((await failure(xai(url).listModels())).kind).toBe('network');
  });

  it('lists the models, sorted', async () => {
    const s = await serve({ 'GET /v1/models': (_req, res) => json(res, 200, { object: 'list', data: [{ id: 'grok-4.7', object: 'model' }, { id: 'grok-4.3', object: 'model' }] }) });
    expect(await xai(s.url).listModels()).toEqual(['grok-4.3', 'grok-4.7']);
  });
});

describe('the Responses brain, with a token that is renewed', () => {
  it('asks for the token before every request', async () => {
    const s = await serve({ 'POST /v1/responses': (_req, res) => sse(res, [created, text('ok'), completed]) });
    let n = 0;
    const brain = xai(s.url, async () => `token-${++n}`);
    await parts(brain);
    await parts(brain);
    expect(s.requests.map((r) => r.headers.authorization)).toEqual(['Bearer token-1', 'Bearer token-2']);
  });

  it('keeps the words of an error sent as { detail }', async () => {
    const s = await serve({ 'POST /v1/responses': (_req, res) => json(res, 403, { detail: 'The permitted-region check failed.' }) });
    expect((await streamFailure(xai(s.url))).error).toMatchObject({ kind: 'auth', message: 'The permitted-region check failed.' });
  });

  it('gives the ChatGPT plan errors their own advice', async () => {
    const s = await serve({
      'POST /v1/responses': (_req, res) => sse(res, [created, text('So'), ev('response.failed', { response: { status: 'failed', error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'Usage limit reached.' } } })]),
    });
    const { error } = await streamFailure(xai(s.url));
    expect(error.kind).toBe('rate');
    expect(hint(error)).toBe("Your ChatGPT plan's usage limit is reached for now. Manage usage at https://chatgpt.com/settings/usage");
    // No retry can change it, and the answer gives no time it resets, so none is said.
    expect(error.stop).toBe('Your ChatGPT plan hit its usage limit');
    const t = await serve({ 'POST /v1/responses': (_req, res) => json(res, 429, { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'Usage limit reached.' } }) });
    expect((await streamFailure(xai(t.url))).error.stop).toBe('Your ChatGPT plan hit its usage limit');
    const u = await serve({ 'POST /v1/responses': (_req, res) => json(res, 429, { error: { code: 'rate_limit_exceeded', message: 'Slow down.' } }) });
    expect((await streamFailure(xai(u.url))).error.stop).toBeUndefined();
  });
});

describe('which API each provider is called through', () => {
  it('uses the Responses API for OpenAI and xAI, at xAI on its documented host, and Chat Completions only for local servers', () => {
    expect(apiBrain('xai', 'grok-4.7', KEY)).toBeInstanceOf(ResponsesBrain);
    expect(apiBrain('openai', 'gpt-6.2-sol', 'sk-test')).toBeInstanceOf(ResponsesBrain);
    expect(provider('xai').baseURL).toBe('https://api.grok.com/v1');
    for (const kind of ['llama-server', 'lmstudio', 'ollama'] as const) expect(localBrain(kind, 'http://127.0.0.1:1', 'm')).toBeInstanceOf(OpenAICompatibleBrain);
  });
});
