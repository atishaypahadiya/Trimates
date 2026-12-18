import { AnthropicBrain } from './anthropic.js';
import type { Brain } from './brain.js';
import { GoogleBrain } from './google.js';
import { OpenAICompatibleBrain } from './openai-compatible.js';
import { ResponsesBrain } from './responses.js';
import type { ServerKind } from '../local/detect.js';

export type ProviderId = 'anthropic' | 'openai' | 'xai' | 'google';

export type Provider = { id: ProviderId; name: string; envVar: string; model: string; baseURL?: string };

// Trimates' model per provider, checked on 2026-12-17 against each provider's own models page:
// - Anthropic: "start with Claude Opus 5.5 for most workloads" (platform.claude.com/docs/en/models/overview).
// - OpenAI: GPT-6.2 Sol, "our go-to model for everyday work" (developers.openai.com/api/docs/models).
// - xAI: "for everything else, including code, use Grok 4.7" (docs.grok.com/docs/models).
// - Google: "for any new projects, use Gemini 4 Hydrogen or 3.5 Flash-Lite" (aistudio.google.com/docs/models).
// xAI's own docs now use api.grok.com; api.x.ai answers the same way (checked 2026-12-18).
export const PROVIDERS: readonly Provider[] = [
  { id: 'anthropic', name: 'Anthropic', envVar: 'ANTHROPIC_API_KEY', model: 'claude-opus-5-5' },
  { id: 'openai', name: 'OpenAI', envVar: 'OPENAI_API_KEY', model: 'gpt-6.2-sol', baseURL: 'https://api.openai.com/v1' },
  { id: 'xai', name: 'xAI', envVar: 'XAI_API_KEY', model: 'grok-4.7', baseURL: 'https://api.grok.com/v1' },
  { id: 'google', name: 'Google', envVar: 'GEMINI_API_KEY', model: 'gemini-4-hydrogen' },
];

export function provider(id: string): Provider {
  const found = PROVIDERS.find((p) => p.id === id);
  if (!found) throw new Error(`unknown provider ${id}`);
  return found;
}

export function apiBrain(id: ProviderId, model: string, key: string): Brain {
  const p = provider(id);
  switch (id) {
    case 'anthropic':
      return new AnthropicBrain(model, key);
    case 'google':
      return new GoogleBrain(model, key);
    case 'openai':
    case 'xai':
      return new ResponsesBrain({ provider: id, model, baseURL: p.baseURL!, apiKey: key });
  }
}

// A server the user runs takes no key, but the SDK requires one: the placeholder is all it sees.
// A llama-server Trimates started has its own key.
export function localBrain(kind: ServerKind, url: string, model: string, apiKey = 'local'): Brain {
  return new OpenAICompatibleBrain({ provider: kind, model, baseURL: `${url}/v1`, apiKey, ...(kind === 'ollama' ? { startsInThought: ollamaStartsInThought(url) } : {}) });
}

// Ollama's OpenAI endpoint leaves a thinking model's reasoning in the reply, and its chat template
// opens <think> in the prompt, so only </think> arrives. Its own /api/show says which models do this.
export function ollamaStartsInThought(url: string) {
  const known = new Map<string, boolean>();
  return async (model: string, signal: AbortSignal): Promise<boolean> => {
    const cached = known.get(model);
    if (cached !== undefined) return cached;
    try {
      const res = await fetch(`${url}/api/show`, { method: 'POST', body: JSON.stringify({ model }), headers: { 'content-type': 'application/json' }, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
      const show = (await res.json()) as { capabilities?: unknown; template?: unknown };
      const thinks = Array.isArray(show.capabilities) && show.capabilities.includes('thinking') && typeof show.template === 'string' && show.template.includes('</think>');
      known.set(model, thinks);
      return thinks;
    } catch {
      // Without the answer the reply streams as it comes; a leading <think> is still caught.
      return false;
    }
  };
}
