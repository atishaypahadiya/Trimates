import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { diskRoots, scanDisk } from './disk.js';

const home = mkdtempSync(join(tmpdir(), 'trimates-disk-'));
afterAll(() => rmSync(home, { recursive: true, force: true }));
const file = (path: string, bytes = 1000, content?: string) => {
  mkdirSync(dirname(join(home, path)), { recursive: true });
  writeFileSync(join(home, path), content ?? Buffer.alloc(bytes));
  return join(home, path);
};
const digest = (c: string) => `sha256:${c.repeat(64)}`;
const blob = (d: string) => `.ollama/models/blobs/${d.replace(':', '-')}`;
const manifest = (path: string, model: string, config: string) =>
  file(path, 0, JSON.stringify({ config: { digest: config }, layers: [{ mediaType: 'application/vnd.ollama.image.model', digest: model }, { mediaType: 'application/vnd.ollama.image.license', digest: digest('f') }] }));

// LM Studio: publisher/model/file, with a projector and a split file beside the model.
file('.lmstudio/models/qwen/Qwen3-8B-GGUF/Qwen3-8B-Q4_K_M.gguf', 5000);
file('.lmstudio/models/qwen/Qwen3-8B-GGUF/mmproj-Qwen3-8B-F16.gguf');
file('.lmstudio/models/big/Big-GGUF/Big-Q4-00001-of-00002.gguf', 7000);
file('.lmstudio/models/big/Big-GGUF/Big-Q4-00002-of-00002.gguf');
file('.lmstudio/models/nomic/embed/nomic-embed-text-v1.5.Q8_0.gguf');
file('.lmstudio/models/qwen/Qwen3-8B-GGUF/README.md');
// Ollama: a chat model in the older folder, one in manifests-v2, and an embedding model.
file(blob(digest('a')), 3000);
file(blob(digest('1')), 0, '{"model_family":"qwen3"}');
manifest('.ollama/models/manifests/registry.ollama.ai/library/qwen3/8b', digest('a'), digest('1'));
file(blob(digest('b')), 4000);
file(blob(digest('2')), 0, '{"model_family":"llama"}');
manifest('.ollama/models/manifests-v2/ollama.com/someone/tuned/latest', digest('b'), digest('2'));
file(blob(digest('c')), 2000);
file(blob(digest('3')), 0, '{"model_family":"nomic-bert"}');
manifest('.ollama/models/manifests/registry.ollama.ai/library/nomic-text/latest', digest('c'), digest('3'));
// Hugging Face: snapshot files link to blobs; one link is broken; the shared blobs/ store is skipped.
const hub = '.cache/huggingface/hub';
file(`${hub}/models--unsloth--Qwen3-4B-GGUF/blobs/abc`, 6000);
mkdirSync(join(home, hub, 'models--unsloth--Qwen3-4B-GGUF/snapshots/rev1'), { recursive: true });
symlinkSync('../../blobs/abc', join(home, hub, 'models--unsloth--Qwen3-4B-GGUF/snapshots/rev1/Qwen3-4B-Q8_0.gguf'));
symlinkSync('../../blobs/missing', join(home, hub, 'models--unsloth--Qwen3-4B-GGUF/snapshots/rev1/Qwen3-4B-F16.gguf'));
file(`${hub}/blobs/ab/cdef.gguf`);
// Outside the three folders: never looked at.
file('Downloads/Elsewhere-Q4.gguf');

describe('models on disk', () => {
  it('finds chat models in LM Studio, Ollama and the Hugging Face cache, and nowhere else', () => {
    const found = scanDisk(diskRoots({}, home)).map((m) => [m.source, m.name, m.bytes]);
    expect(found).toEqual([
      ['LM Studio', 'Big-Q4-00001-of-00002', 7000],
      ['LM Studio', 'Qwen3-8B-Q4_K_M', 5000],
      ['Ollama', 'someone/tuned:latest', 4000],
      ['Ollama', 'qwen3:8b', 3000],
      ['Hugging Face', 'Qwen3-4B-Q8_0', 6000],
    ]);
  });

  it('follows HF_HUB_CACHE and HF_HOME, and still looks in the default cache', () => {
    expect(diskRoots({ HF_HUB_CACHE: '/x/hub' }, '/h').huggingface).toEqual(['/x/hub', '/h/.cache/huggingface/hub']);
    expect(diskRoots({ HF_HOME: '/Volumes/T9/hf' }, '/h').huggingface).toEqual(['/Volumes/T9/hf/hub', '/h/.cache/huggingface/hub']);
    expect(diskRoots({}, '/h').huggingface).toEqual(['/h/.cache/huggingface/hub']);
  });

  it('finds nothing when none of the folders exist', () => {
    expect(scanDisk(diskRoots({}, join(home, 'nobody')))).toEqual([]);
  });
});
