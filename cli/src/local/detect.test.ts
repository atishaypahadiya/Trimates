import type { ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeServer, fakeServer, json } from '../test/fake-server.js';
import { detectAt, detectDefaults, parseAddress } from './detect.js';

const servers: FakeServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});
const serve = async (routes: Parameters<typeof fakeServer>[0]) => {
  const s = await fakeServer(routes);
  servers.push(s);
  return s;
};
const reply = (body: unknown) => (_: unknown, res: ServerResponse) => json(res, 200, body);

// Shapes as llama-server b12359, Ollama 0.12.3 and LM Studio's REST docs give them (checked 2026-12-17).
const MODEL_PATH = '/Users/someone/models/Qwen3-8B-Q4_K_M.gguf';
const LLAMA = {
  'GET /props': reply({ build_info: 'b12359-b1b770d90', total_slots: 4, model_path: MODEL_PATH }),
  'GET /v1/models': reply({ object: 'list', data: [{ id: MODEL_PATH, object: 'model', owned_by: 'llamacpp', meta: { n_ctx_train: 40960 } }] }),
};
const OLLAMA = {
  'GET /api/version': reply({ version: '0.12.3' }),
  'GET /api/tags': reply({ models: [{ name: 'qwen3:8b', details: { quantization_level: 'Q4_K_M' } }, { name: 'nomic-embed-text:latest', details: {} }, { name: 'llama3.2:3b', details: {} }] }),
  'GET /api/ps': reply({ models: [{ name: 'llama3.2:3b' }] }),
  'POST /api/show': (req: { body: string }, res: ServerResponse) =>
    json(res, 200, { capabilities: JSON.parse(req.body).model.startsWith('nomic') ? ['embedding'] : ['completion', 'tools'] }),
};
const LMSTUDIO = {
  'GET /api/v1/models': reply({
    models: [
      { type: 'llm', publisher: 'qwen', key: 'qwen/qwen3-8b', loaded_instances: [{ id: 'qwen/qwen3-8b', config: { context_length: 8192 } }] },
      { type: 'llm', publisher: 'google', key: 'google/gemma-3-12b', loaded_instances: [] },
      { type: 'embedding', publisher: 'nomic', key: 'text-embedding-nomic', loaded_instances: [] },
    ],
  }),
};

describe('finding a local server by its own API', () => {
  it('knows llama-server by /props and its models list, and names the model by its file', async () => {
    const s = await serve(LLAMA);
    expect(await detectAt(s.url, ['llama-server'])).toEqual({ kind: 'llama-server', url: s.url, models: [{ id: MODEL_PATH, name: 'Qwen3-8B-Q4_K_M', loaded: true }] });
  });

  it('knows Ollama, leaves out embedding models and marks the loaded one', async () => {
    const s = await serve(OLLAMA);
    expect(await detectAt(s.url, ['ollama'])).toEqual({
      kind: 'ollama',
      url: s.url,
      models: [
        { id: 'qwen3:8b', name: 'qwen3:8b', loaded: false },
        { id: 'llama3.2:3b', name: 'llama3.2:3b', loaded: true },
      ],
    });
  });

  it('knows LM Studio by its native API, and falls back to the older one', async () => {
    const s = await serve(LMSTUDIO);
    expect((await detectAt(s.url, ['lmstudio']))?.models).toEqual([
      { id: 'qwen/qwen3-8b', name: 'qwen/qwen3-8b', loaded: true },
      { id: 'google/gemma-3-12b', name: 'google/gemma-3-12b', loaded: false },
    ]);
    const old = await serve({ 'GET /api/v0/models': reply({ object: 'list', data: [{ id: 'qwen3-8b', type: 'llm', state: 'not-loaded' }, { id: 'nomic', type: 'embeddings', state: 'loaded' }] }) });
    expect((await detectAt(old.url, ['lmstudio']))?.models).toEqual([{ id: 'qwen3-8b', name: 'qwen3-8b', loaded: false }]);
  });

  it('claims nothing for an open port, a page that answers every path, or the wrong server', async () => {
    const open = await serve({});
    const html = await serve(Object.fromEntries(['/props', '/v1/models', '/api/version', '/api/tags', '/api/v1/models', '/api/v0/models'].map((p) => [`GET ${p}`, reply('<html>ok</html>')])));
    for (const s of [open, html]) expect(await detectAt(s.url)).toBeUndefined();
    const ollamaOnly = await serve(OLLAMA);
    expect(await detectAt(ollamaOnly.url, ['llama-server', 'lmstudio'])).toBeUndefined();
    // llama-server also answers /v1/models with an Ollama-style "models" list.
    const llama = await serve({ ...LLAMA, 'GET /api/tags': reply({ models: [] }) });
    expect((await detectAt(llama.url))?.kind).toBe('llama-server');
  });

  it('takes a plain OpenAI-compatible server only at an address the user gives', async () => {
    const s = await serve({ 'GET /v1/models': reply({ object: 'list', data: [{ id: 'mistral-small' }] }) });
    expect(await detectAt(s.url, ['llama-server', 'lmstudio', 'ollama'])).toBeUndefined();
    expect(await detectAt(s.url)).toEqual({ kind: 'openai-compatible', url: s.url, models: [{ id: 'mistral-small', name: 'mistral-small', loaded: true }] });
  });

  it('probes each default port for its own server only', async () => {
    const llama = await serve(LLAMA);
    const ollama = await serve(OLLAMA);
    const found = await detectDefaults('127.0.0.1', [
      { kind: 'llama-server', port: llama.port },
      { kind: 'lmstudio', port: ollama.port },
      { kind: 'ollama', port: ollama.port },
    ]);
    expect(found.map((f) => f.kind)).toEqual(['llama-server', 'ollama']);
  });
});

describe('reading a server address', () => {
  it.each([
    ['localhost:8081', 'http://localhost:8081'],
    ['http://10.0.0.5:8080/v1', 'http://10.0.0.5:8080'],
    ['https://models.lan/llm/v1/', 'https://models.lan/llm'],
    ['  127.0.0.1:9931/ ', 'http://127.0.0.1:9931'],
  ])('%s', (input, url) => expect(parseAddress(input)).toBe(url));

  it.each(['', 'file:///etc/passwd', 'javascript:alert(1)', 'http://user:pw@host:1', 'not a url at all'])('refuses %j', (input) => expect(parseAddress(input)).toBeUndefined());
});
