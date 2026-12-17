import { basename } from 'node:path';

export type ServerKind = 'llama-server' | 'lmstudio' | 'ollama' | 'openai-compatible';

export const SERVER_NAMES: Record<ServerKind, string> = {
  'llama-server': 'llama-server',
  lmstudio: 'LM Studio',
  ollama: 'Ollama',
  'openai-compatible': 'OpenAI-compatible server',
};

export type LocalModel = { id: string; name: string; loaded: boolean };
export type FoundServer = { kind: ServerKind; url: string; models: LocalModel[] };

// Checked 2026-12-17: llama-server's default port moved from 8080 to 9931 (llama.cpp #30159,
// 2026-10-09; `llama-server --help` here says 9931). Older builds and many setups still use 8080.
export const DEFAULT_PORTS: readonly { kind: ServerKind; port: number }[] = [
  { kind: 'llama-server', port: 9931 },
  { kind: 'llama-server', port: 8080 },
  { kind: 'lmstudio', port: 1234 },
  { kind: 'ollama', port: 11434 },
];

const TIMEOUT_MS = 1500;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const objects = (v: unknown): Json[] | undefined => (Array.isArray(v) && v.every(isObject) ? v : undefined);

async function getJson(url: string, init?: RequestInit): Promise<unknown> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
    if (!res.ok) return undefined;
    return await res.json();
  } catch {
    return undefined;
  }
}

// llama-server names a model by the path it was started with; show the file.
export function modelName(id: string): string {
  return id.startsWith('/') ? basename(id).replace(/\.gguf$/i, '') : id;
}

async function llamaServer(url: string): Promise<FoundServer | undefined> {
  const [props, list] = await Promise.all([getJson(`${url}/props`), getJson(`${url}/v1/models`)]);
  const data = isObject(list) ? objects(list.data) : undefined;
  const byProps = isObject(props) && typeof props.build_info === 'string' && typeof props.total_slots === 'number';
  const byModels = !!data?.length && data.every((m) => m.owned_by === 'llamacpp' && typeof m.id === 'string');
  if (!byProps && !byModels) return undefined;
  const models = (data ?? []).filter((m) => typeof m.id === 'string').map((m) => ({ id: m.id as string, name: modelName(m.id as string), loaded: true }));
  return { kind: 'llama-server', url, models };
}

async function lmStudio(url: string): Promise<FoundServer | undefined> {
  const v1 = await getJson(`${url}/api/v1/models`);
  const items = isObject(v1) ? objects(v1.models) : undefined;
  if (items && items.every((m) => typeof m.key === 'string' && Array.isArray(m.loaded_instances))) {
    const models = items
      .filter((m) => m.type === 'llm')
      .map((m) => {
        const instances = objects(m.loaded_instances) ?? [];
        const id = typeof instances[0]?.id === 'string' ? (instances[0].id as string) : (m.key as string);
        return { id, name: id, loaded: instances.length > 0 };
      });
    return { kind: 'lmstudio', url, models };
  }
  const v0 = await getJson(`${url}/api/v0/models`);
  const data = isObject(v0) ? objects(v0.data) : undefined;
  if (!data || !data.every((m) => typeof m.id === 'string' && typeof m.state === 'string')) return undefined;
  const models = data.filter((m) => m.type === 'llm' || m.type === 'vlm').map((m) => ({ id: m.id as string, name: m.id as string, loaded: m.state === 'loaded' }));
  return { kind: 'lmstudio', url, models };
}

async function ollama(url: string): Promise<FoundServer | undefined> {
  const [version, tags, ps] = await Promise.all([getJson(`${url}/api/version`), getJson(`${url}/api/tags`), getJson(`${url}/api/ps`)]);
  const items = isObject(tags) ? objects(tags.models) : undefined;
  if (!isObject(version) || typeof version.version !== 'string' || !items || !items.every((m) => typeof m.name === 'string')) return undefined;
  const running = new Set((isObject(ps) ? (objects(ps.models) ?? []) : []).map((m) => m.name));
  // Ollama also serves embedding models, which cannot chat; its own /api/show says which can.
  const chats = await Promise.all(
    items.map(async (m) => {
      const show = await getJson(`${url}/api/show`, { method: 'POST', body: JSON.stringify({ model: m.name }), headers: { 'content-type': 'application/json' } });
      const caps = isObject(show) && Array.isArray(show.capabilities) ? show.capabilities : undefined;
      return !caps || caps.includes('completion');
    }),
  );
  const models = items.filter((_, i) => chats[i]).map((m) => ({ id: m.name as string, name: m.name as string, loaded: running.has(m.name) }));
  return { kind: 'ollama', url, models };
}

async function openAICompatible(url: string): Promise<FoundServer | undefined> {
  const list = await getJson(`${url}/v1/models`);
  const data = isObject(list) ? objects(list.data) : undefined;
  if (!data || !data.every((m) => typeof m.id === 'string')) return undefined;
  return { kind: 'openai-compatible', url, models: data.map((m) => ({ id: m.id as string, name: modelName(m.id as string), loaded: true })) };
}

const DETECTORS: Record<ServerKind, (url: string) => Promise<FoundServer | undefined>> = {
  'llama-server': llamaServer,
  lmstudio: lmStudio,
  ollama,
  'openai-compatible': openAICompatible,
};

// A server counts only when its own API answers in its own shape: an open port, or a page
// that answers every path, is not a model server.
export async function detectAt(url: string, kinds: readonly ServerKind[] = ['llama-server', 'lmstudio', 'ollama', 'openai-compatible']): Promise<FoundServer | undefined> {
  for (const kind of kinds) {
    const found = await DETECTORS[kind](url);
    if (found) return found;
  }
  return undefined;
}

export async function detectDefaults(host = '127.0.0.1', ports = DEFAULT_PORTS): Promise<FoundServer[]> {
  const found = await Promise.all(ports.map(({ kind, port }) => detectAt(`http://${host}:${port}`, [kind])));
  return found.filter((f): f is FoundServer => f !== undefined);
}

// What the user types for a server elsewhere: "localhost:8081", "http://10.0.0.5:8080/v1".
export function parseAddress(input: string): string | undefined {
  const text = input.trim();
  if (!text) return undefined;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (url.username || url.password) return undefined;
    const path = url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '');
    return `${url.origin}${path}`;
  } catch {
    return undefined;
  }
}
