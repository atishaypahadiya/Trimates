import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FoundServer } from '../../local/detect.js';
import type { DiskModel } from '../../local/disk.js';
import type { LocalServices } from '../../services.js';
import { StartError, type Starting } from '../../local/start.js';
import { at, panel, renderAt, SCREEN_TEST_MS, shows, unmountAll } from '../../test/render.js';
import { FOLDER, services } from '../../test/services.js';
import { App } from '../app.js';

afterEach(unmountAll);

const body = panel;
const GB = 1024 ** 3;

const OLLAMA: FoundServer = {
  kind: 'ollama',
  url: 'http://127.0.0.1:11434',
  models: [
    { id: 'qwen3:8b', name: 'qwen3:8b', loaded: true },
    { id: 'llama3.2:3b', name: 'llama3.2:3b', loaded: false },
  ],
};
const ON_DISK: DiskModel = { source: 'Hugging Face', name: 'Qwen3-14B-Q4_K_M', path: '/Users/someone/.cache/huggingface/hub/models--x--y/snapshots/r/Qwen3-14B-Q4_K_M.gguf', bytes: 9.3 * GB };

// A llama-server that the test finishes or fails by hand.
function startable() {
  const stop = vi.fn();
  let finish!: () => void;
  let fail!: (e: StartError) => void;
  const ready = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const start = vi.fn(async (): Promise<Starting> => ({ url: 'http://127.0.0.1:50123', apiKey: 'k', ready, stop }));
  return { start, stop, finish: () => finish(), fail: (e: StartError) => fail(e) };
}

const SETUP = 'How should Trimates connect';
const ADDRESS = 'Address of a server that speaks the OpenAI API';
const STARTING = 'Starting llama-server';

// The list is drawn only once detect() resolves; a key sent before then lands on "Looking…" and is lost.
async function scanned(r: ReturnType<typeof renderAt>, ...keys: string[]) {
  await at(r, SETUP, '3');
  return at(r, 'Look again', ...keys);
}
function open(local: Partial<LocalServices>, config = {}) {
  const s = services({ brain: undefined, ...config }, { env: {}, local });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
  return { s, r };
}

describe('connecting a local model', () => {
  it('lists the models of running servers, then models on disk with their size', async () => {
    const { r } = open({ detect: async () => [OLLAMA], scanDisk: () => [ON_DISK], llamaServer: '/opt/homebrew/bin/llama-server' });
    expect(body(await scanned(r))).toMatchSnapshot();
  }, SCREEN_TEST_MS);

  it('connects to a running server, saves the choice and names the model in the hint line', async () => {
    const { s, r } = open({ detect: async () => [OLLAMA] });
    await scanned(r, '2');
    // Connecting is asynchronous; a slow runner can still be on the list.
    expect(body(await shows(r, '✓ Connected to Ollama'))).toMatchSnapshot();
    expect(s.config.read().brain).toEqual({ kind: 'local', server: 'ollama', url: 'http://127.0.0.1:11434', model: 'llama3.2:3b' });
    r.stdin.write('\r');
    await shows(r, /llama3\.2:3b · no agent$/m);
  }, SCREEN_TEST_MS);

  it('starts llama-server for a file on disk, then is ready without stopping it', async () => {
    const server = startable();
    const { s, r } = open({
      scanDisk: () => [ON_DISK],
      llamaServer: '/opt/homebrew/bin/llama-server',
      start: server.start,
    });
    await scanned(r, '1');
    expect(body(await shows(r, STARTING))).toMatchSnapshot('starting');
    expect(server.start).toHaveBeenCalledWith('/opt/homebrew/bin/llama-server', ON_DISK.path, ON_DISK.name);
    server.finish();
    expect(body(await at(r, '✓ Connected to llama-server', '\r'))).toMatchSnapshot('ready');
    expect(s.config.read().brain).toEqual({ kind: 'local', server: 'llama-server', url: 'http://127.0.0.1:50123', model: ON_DISK.name, file: ON_DISK.path });
    await shows(r, /Qwen3-14B-Q4_K_M · no agent$/m);
    expect(server.stop).not.toHaveBeenCalled();
  }, SCREEN_TEST_MS);

  it('stops the server when the user leaves while it loads', async () => {
    const server = startable();
    const { r } = open({ scanDisk: () => [ON_DISK], llamaServer: '/usr/local/bin/llama-server', start: server.start });
    await scanned(r, '1');
    await at(r, STARTING, '\x1b');
    await shows(r, (f) => f.includes('Which model?') && !f.includes(STARTING));
    expect(server.stop).toHaveBeenCalled();
  }, SCREEN_TEST_MS);

  it('says why llama-server stopped, and what to try when memory ran out', async () => {
    const server = startable();
    const { r } = open({ scanDisk: () => [ON_DISK], llamaServer: '/opt/homebrew/bin/llama-server', start: server.start });
    await scanned(r, '1');
    // Failing before the screen awaits the server would leave the rejection unhandled.
    await shows(r, STARTING);
    server.fail(new StartError('llama-server stopped with exit code 1', ['load_tensors: loading model tensors', 'ggml_metal_buffer_init: error: failed to allocate buffer, size = 18000.00 MiB']));
    expect(body(await shows(r, 'stopped before'))).toMatchSnapshot();
  }, SCREEN_TEST_MS);

  it('says when nothing is found, and names a server that has no chat model', async () => {
    const { r } = open({ detect: async () => [{ ...OLLAMA, models: [] }] });
    expect(body(await scanned(r))).toMatchSnapshot();
  }, SCREEN_TEST_MS);

  it('cannot start a model on disk without llama-server, and says so', async () => {
    const { r } = open({ scanDisk: () => [ON_DISK] });
    expect(await scanned(r)).toContain('Qwen3-14B-Q4_K_M  Hugging Face · 9.3 GB · needs llama-server');
  }, SCREEN_TEST_MS);

  it('connects to a server at an address the user enters', async () => {
    const detectAt = vi.fn(async (url: string) => (url === 'http://localhost:8081' ? { kind: 'openai-compatible' as const, url, models: [{ id: 'mistral-small', name: 'mistral-small', loaded: true }] } : undefined));
    const { s, r } = open({ detectAt });
    await scanned(r, '1');
    await at(r, ADDRESS, 'nothing-here:1');
    await at(r, 'nothing-here:1', '\r');
    await at(r, 'Nothing at http://nothing-here:1 answered like a model server.', ...Array.from({ length: 'nothing-here:1'.length }, () => '\x7f'));
    // The address is gone from the input, a box with nothing in it, though the error above still names it.
    await at(r, /^ {2}│ +│$/m, 'localhost:8081/v1');
    await at(r, 'localhost:8081/v1', '\r');
    await at(r, 'mistral-small', '1');
    await shows(r, 'Connected to OpenAI-compatible server · mistral-small');
    expect(s.config.read().brain).toMatchObject({ server: 'openai-compatible', url: 'http://localhost:8081', model: 'mistral-small' });
  }, SCREEN_TEST_MS);

  it('names an Ollama model on disk by its name everywhere, never by its hashed file', async () => {
    const server = startable();
    const blob: DiskModel = { source: 'Ollama', name: 'qwen3:4b', path: '/Users/someone/.ollama/models/blobs/sha256-3f9a0c', bytes: 2.5 * GB };
    const { s, r } = open({ scanDisk: () => [blob], llamaServer: '/opt/homebrew/bin/llama-server', start: server.start });
    await scanned(r, '1');
    await shows(r, STARTING);
    expect(server.start).toHaveBeenCalledWith('/opt/homebrew/bin/llama-server', blob.path, 'qwen3:4b');
    server.finish();
    await at(r, '✓ Connected to llama-server', '\r');
    await shows(r, /qwen3:4b · no agent$/m);
    expect(r.allFrames()).not.toContain('sha256');
    expect(s.config.read().brain).toMatchObject({ model: 'qwen3:4b', file: blob.path });
  }, SCREEN_TEST_MS);

  it('leaves out models on disk that a running Ollama or LM Studio already serves', async () => {
    const blob: DiskModel = { source: 'Ollama', name: 'qwen3:8b', path: '/x/blobs/sha256-1', bytes: GB };
    const { r } = open({ detect: async () => [OLLAMA], scanDisk: () => [blob, ON_DISK], llamaServer: '/opt/homebrew/bin/llama-server' });
    const list = await scanned(r);
    expect(list.match(/qwen3:8b/g)).toHaveLength(1);
    expect(list).toContain('Qwen3-14B-Q4_K_M');
  }, SCREEN_TEST_MS);

  it('starts the same file again on the next launch', async () => {
    const server = startable();
    const { r } = open(
      { llamaServer: '/opt/homebrew/bin/llama-server', start: server.start },
      { brain: { kind: 'local', server: 'llama-server', url: 'http://127.0.0.1:40000', model: ON_DISK.path, file: ON_DISK.path } },
    );
    await shows(r, 'Starting llama-server with');
    expect(server.start).toHaveBeenCalledWith('/opt/homebrew/bin/llama-server', ON_DISK.path, 'Qwen3-14B-Q4_K_M');
  }, SCREEN_TEST_MS);
});
