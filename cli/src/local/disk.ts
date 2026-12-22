import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type DiskSource = 'LM Studio' | 'Ollama' | 'Hugging Face';
export type DiskModel = { source: DiskSource; name: string; path: string; bytes: number };
export type DiskRoots = { lmstudio: string; ollama: string; huggingface: string[] };

// Only these three places, never a wider search of the disk.
export function diskRoots(env: NodeJS.ProcessEnv = process.env, home = homedir()): DiskRoots {
  const fallback = join(home, '.cache', 'huggingface', 'hub');
  const hfHome = env.HF_HOME ?? (env.XDG_CACHE_HOME ? join(env.XDG_CACHE_HOME, 'huggingface') : undefined);
  const configured = env.HF_HUB_CACHE ?? (hfHome ? join(hfHome, 'hub') : fallback);
  // HF_HOME can name a drive that is not mounted; the default cache may still hold models.
  return { lmstudio: join(home, '.lmstudio', 'models'), ollama: join(home, '.ollama', 'models'), huggingface: [...new Set([configured, fallback])] };
}

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

const size = (path: string): number | undefined => {
  try {
    const s = statSync(path);
    return s.isFile() ? s.size : undefined;
  } catch {
    return undefined;
  }
};

// Vision projectors and the later parts of a split file cannot be loaded on their own;
// embedding models cannot chat.
function chatFile(file: string): boolean {
  if (!/\.gguf$/i.test(file) || /^mmproj/i.test(file)) return false;
  const split = /-(\d{5})-of-\d{5}\.gguf$/i.exec(file);
  if (split && split[1] !== '00001') return false;
  return !/embed|rerank|bert/i.test(file);
}

function lmStudio(root: string): DiskModel[] {
  return list(root).flatMap((publisher) =>
    list(join(root, publisher)).flatMap((model) =>
      list(join(root, publisher, model))
        .filter(chatFile)
        .flatMap((file) => {
          const path = join(root, publisher, model, file);
          const bytes = size(path);
          return bytes === undefined ? [] : [{ source: 'LM Studio' as const, name: file.replace(/\.gguf$/i, ''), path, bytes }];
        }),
    ),
  );
}

type Manifest = { config?: { digest?: unknown }; layers?: { mediaType?: unknown; digest?: unknown }[] };

function ollama(root: string): DiskModel[] {
  const blob = (digest: string) => join(root, 'blobs', digest.replace(':', '-'));
  const out: DiskModel[] = [];
  // Newer Ollama writes manifests-v2/ beside the older manifests/ and reads v2 first.
  for (const folder of ['manifests-v2', 'manifests']) {
    for (const host of list(join(root, folder)))
      for (const namespace of list(join(root, folder, host)))
        for (const model of list(join(root, folder, host, namespace)))
          for (const tag of list(join(root, folder, host, namespace, model))) {
            let manifest: Manifest;
            try {
              manifest = JSON.parse(readFileSync(join(root, folder, host, namespace, model, tag), 'utf8')) as Manifest;
            } catch {
              continue;
            }
            const layer = manifest.layers?.find((l) => l.mediaType === 'application/vnd.ollama.image.model');
            if (typeof layer?.digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(layer.digest)) continue;
            const path = blob(layer.digest);
            if (out.some((m) => m.path === path)) continue;
            if (typeof manifest.config?.digest === 'string' && /bert|embed/i.test(readText(blob(manifest.config.digest)))) continue;
            const bytes = size(path);
            const name = `${namespace === 'library' ? '' : `${namespace}/`}${model}:${tag}`;
            if (bytes !== undefined && !/embed|rerank/i.test(name)) out.push({ source: 'Ollama', name, path, bytes });
          }
  }
  return out;
}

function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8').slice(0, 4096);
  } catch {
    return '';
  }
}

function huggingFace(cache: string): DiskModel[] {
  // The cache's top-level blobs/ is a shared store, not a model.
  return list(cache)
    .filter((d) => d.startsWith('models--'))
    .flatMap((repo) => {
      const snapshots = join(cache, repo, 'snapshots');
      return list(snapshots).flatMap((rev) => walk(join(snapshots, rev), 2).filter((p) => chatFile(p.split('/').at(-1) ?? '')));
    })
    .flatMap((path) => {
      const bytes = size(path);
      return bytes === undefined ? [] : [{ source: 'Hugging Face' as const, name: (path.split('/').at(-1) ?? path).replace(/\.gguf$/i, ''), path, bytes }];
    });
}

function walk(dir: string, depth: number): string[] {
  return list(dir).flatMap((name) => {
    const path = join(dir, name);
    let isDir = false;
    try {
      isDir = statSync(path).isDirectory();
    } catch {
      return [];
    }
    return isDir ? (depth > 0 ? walk(path, depth - 1) : []) : [path];
  });
}

export function scanDisk(roots: DiskRoots = diskRoots()): DiskModel[] {
  const found = [...lmStudio(roots.lmstudio), ...ollama(roots.ollama), ...roots.huggingface.flatMap(huggingFace)];
  const seen = new Set<string>();
  return found.filter((m) => {
    let real = m.path;
    try {
      real = realpathSync.native(m.path);
    } catch {}
    if (seen.has(real)) return false;
    seen.add(real);
    return true;
  });
}
