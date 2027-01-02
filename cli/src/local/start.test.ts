import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { type FakeServer, fakeServer, json } from '../test/fake-server.js';
import { instructionTokens, windowNote } from '../ui/window.js';
import { CONTEXT, findLlamaServer, isOurServer, StartError, startLlamaServer } from './start.js';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-start-')));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const servers: FakeServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

// Stand-ins for llama-server: one that loads and serves behind its key file, as the real one
// does (b12359: /health is open, /props and /v1/models answer 401 without the key), and one that runs out of memory.
function fake(name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/usr/bin/env node\nconst args = process.argv.slice(2);\nconst arg = (f) => args[args.indexOf(f) + 1];\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}
const ARGV = join(dir, 'argv.json');
const serving = fake(
  'llama-server',
  `const http = require('node:http');
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(ARGV)}, JSON.stringify({ args, keyFile: arg('--api-key-file'), room: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('LLAMA_ARG_'))) }));
const key = fs.readFileSync(arg('--api-key-file'), 'utf8').trim();
let loading = true;
setTimeout(() => (loading = false), 300);
http.createServer((req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.url === '/health') return loading ? send(503, { error: { code: 503, message: 'Loading model' } }) : send(200, { status: 'ok' });
  if (req.headers.authorization !== 'Bearer ' + key) return send(401, { error: { code: 401, message: 'Invalid API Key' } });
  if (req.url === '/props') return send(200, { build_info: 'b1-test', total_slots: 1, model_path: arg('-m') });
  if (req.url === '/v1/models') return send(200, { object: 'list', data: [{ id: arg('--alias') ?? arg('-m'), owned_by: 'llamacpp' }] });
  send(404, {});
}).listen(Number(arg('--port')), arg('--host'));`,
);
const failing = fake('llama-server-oom', `console.error('load_tensors: loading model tensors');\nconsole.error('ggml_metal_buffer_init: error: failed to allocate buffer, size = 18000.00 MiB');\nprocess.exit(1);`);

describe('starting llama-server for a file on disk', () => {
  it('waits through loading, then serves the file behind a key that never goes on the command line', async () => {
    const started = await startLlamaServer(serving, '/Users/someone/.ollama/models/blobs/sha256-9f1e', 'qwen3:4b');
    try {
      await started.ready;
      expect(started.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      const { args, keyFile } = JSON.parse(readFileSync(ARGV, 'utf8')) as { args: string[]; keyFile: string };
      expect(args.join(' ')).not.toContain(started.apiKey);
      expect(started.apiKey.length).toBeGreaterThanOrEqual(32);
      expect(existsSync(keyFile), 'the key file is removed once the server has read it').toBe(false);
      const models = await fetch(`${started.url}/v1/models`, { headers: { authorization: `Bearer ${started.apiKey}` } }).then((r) => r.json());
      expect(models).toMatchObject({ data: [{ id: 'qwen3:4b' }] });
      expect((await fetch(`${started.url}/v1/models`)).status).toBe(401);
    } finally {
      started.stop();
    }
  });

  it('asks for the room a conversation needs, and not for all the model could take', async () => {
    const room = async () => {
      const started = await startLlamaServer(serving, '/models/long.gguf', 'long');
      await started.ready.finally(started.stop);
      return (JSON.parse(readFileSync(ARGV, 'utf8')) as { room: Record<string, string> }).room;
    };
    expect(await room()).toMatchObject({ LLAMA_ARG_CTX_SIZE: String(CONTEXT), LLAMA_ARG_N_PARALLEL: '1', LLAMA_ARG_CACHE_RAM: '0' });
    vi.stubEnv('LLAMA_ARG_CTX_SIZE', '40960');
    try {
      expect(await room(), 'what the person has set stays').toMatchObject({ LLAMA_ARG_CTX_SIZE: '40960', LLAMA_ARG_N_PARALLEL: '1' });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(windowNote('llama-server', 'long', CONTEXT, instructionTokens('/some/folder', '/Users/someone')), 'the room is enough by the rule for servers a person starts').toBeUndefined();
  });

  it('reports the last lines when it stops, and knows an out-of-memory stop', async () => {
    const started = await startLlamaServer(failing, '/models/huge.gguf', 'huge');
    const error = await started.ready.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StartError);
    expect((error as StartError).message).toBe('llama-server stopped with exit code 1');
    expect((error as StartError).log.at(-1)).toContain('failed to allocate buffer');
    expect((error as StartError).outOfMemory).toBe(true);
    expect((error as StartError).reason).toEqual(['ggml_metal_buffer_init: error: failed to allocate buffer, size = 18000.00 MiB']);
  });

  it('does not take another process on the port for the server it started', async () => {
    const impostor = await fakeServer({
      'GET /health': (_, res) => json(res, 200, { status: 'ok' }),
      'GET /props': (_, res) => json(res, 200, { build_info: 'b1', total_slots: 1, model_path: '/models/other.gguf' }),
    });
    servers.push(impostor);
    expect(await isOurServer(impostor.url, 'the-key', '/models/mine.gguf')).toBe(false);
    const keyless = await fakeServer({ 'GET /props': (req, res) => (req.headers.authorization === 'Bearer the-key' ? json(res, 200, { model_path: '/models/mine.gguf' }) : json(res, 401, {})) });
    servers.push(keyless);
    expect(await isOurServer(keyless.url, 'the-key', '/models/mine.gguf')).toBe(true);
    expect(await isOurServer(keyless.url, 'a-guess', '/models/mine.gguf')).toBe(false);
  });

  it('picks the cause out of llama-server\'s log, without timestamps', () => {
    const log = [
      '0.00.060.100 I main: loading model',
      "0.00.060.899 E gguf_init_from_file: failed to open GGUF file '/m.gguf' (No such file or directory)",
      '0.00.061.016 E llama_model_load_from_file_impl: failed to load model',
      "0.00.061.061 E gguf_init_from_file: failed to open GGUF file '/m.gguf' (No such file or directory)",
      '0.00.061.274 I srv    operator(): cleaning up before exit...',
    ];
    expect(new StartError('stopped', log).reason).toEqual([
      "gguf_init_from_file: failed to open GGUF file '/m.gguf' (No such file or directory)",
      'llama_model_load_from_file_impl: failed to load model',
    ]);
    expect(new StartError('stopped', ['a', 'b']).reason).toEqual(['a', 'b']);
  });
});

describe('finding llama-server', () => {
  const project = join(dir, 'project');
  const inProject = join(project, 'node_modules', '.bin');
  mkdirSync(inProject, { recursive: true });
  symlinkSync(serving, join(inProject, 'llama-server'));
  const linked = join(dir, 'bin');
  mkdirSync(linked);
  symlinkSync(serving, join(linked, 'llama-server'));
  const planted = join(project, 'tools', 'llama-server');
  mkdirSync(join(project, 'tools'));
  writeFileSync(planted, '#!/bin/sh\n');
  chmodSync(planted, 0o755);
  const leadsIn = join(dir, 'leads-in');
  mkdirSync(leadsIn);
  symlinkSync(planted, join(leadsIn, 'llama-server'));

  it('takes the first one on the PATH, by its real path', () => {
    expect(findLlamaServer({ PATH: `/nonexistent:${linked}` }, project)).toBe(serving);
    expect(findLlamaServer({ PATH: '/nonexistent' }, project)).toBeUndefined();
  });

  it('counts a folder whose name starts with two dots as inside the project', () => {
    const dotted = join(project, '..tools');
    mkdirSync(dotted);
    symlinkSync(serving, join(dotted, 'llama-server'));
    expect(findLlamaServer({ PATH: dotted }, project)).toBeUndefined();
  });

  it('skips relative PATH entries and anything inside the project folder', () => {
    expect(findLlamaServer({ PATH: `node_modules/.bin:.:${inProject}` }, project)).toBeUndefined();
    expect(findLlamaServer({ PATH: `${inProject}:${linked}` }, project)).toBe(serving);
    expect(findLlamaServer({ PATH: leadsIn }, project), 'a link outside that leads into the project').toBeUndefined();
    expect(findLlamaServer({ PATH: leadsIn }, join(dir, 'elsewhere'))).toBe(planted);
  });
});
