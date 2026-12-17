import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { detectAt } from './detect.js';
import { findLlamaServer, StartError, startLlamaServer } from './start.js';

const dir = mkdtempSync(join(tmpdir(), 'trimates-start-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Stand-ins for llama-server: one that loads and serves, one that runs out of memory.
function fake(name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/usr/bin/env node\nconst args = process.argv.slice(2);\nconst arg = (f) => args[args.indexOf(f) + 1];\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}
const serving = fake(
  'llama-server',
  `const http = require('node:http');
let loading = true;
setTimeout(() => (loading = false), 300);
http.createServer((req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.url === '/health') return loading ? send(503, { error: { code: 503, message: 'Loading model' } }) : send(200, { status: 'ok' });
  if (req.url === '/props') return send(200, { build_info: 'b1-test', total_slots: 1 });
  if (req.url === '/v1/models') return send(200, { object: 'list', data: [{ id: arg('-m'), owned_by: 'llamacpp' }] });
  send(404, {});
}).listen(Number(arg('--port')), arg('--host'));`,
);
const failing = fake('llama-server-oom', `console.error('load_tensors: loading model tensors');\nconsole.error('ggml_metal_buffer_init: error: failed to allocate buffer, size = 18000.00 MiB');\nprocess.exit(1);`);

describe('starting llama-server for a file on disk', () => {
  it('waits through loading, then serves the file on a local port', async () => {
    const started = await startLlamaServer(serving, '/models/My Model Q4.gguf');
    try {
      await started.ready;
      expect(started.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(await detectAt(started.url, ['llama-server'])).toMatchObject({ models: [{ name: 'My Model Q4' }] });
    } finally {
      started.stop();
    }
  });

  it('reports the last lines when it stops, and knows an out-of-memory stop', async () => {
    const started = await startLlamaServer(failing, '/models/huge.gguf');
    const error = await started.ready.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StartError);
    expect((error as StartError).message).toBe('llama-server stopped with exit code 1');
    expect((error as StartError).log.at(-1)).toContain('failed to allocate buffer');
    expect((error as StartError).outOfMemory).toBe(true);
    expect((error as StartError).reason).toEqual(['ggml_metal_buffer_init: error: failed to allocate buffer, size = 18000.00 MiB']);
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

  it('finds llama-server on the PATH', () => {
    expect(findLlamaServer({ PATH: `/nonexistent:${dir}` })).toBe(serving);
    expect(findLlamaServer({ PATH: '/nonexistent' })).toBeUndefined();
  });
});
