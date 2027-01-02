import type { BrainChoice, UserConfig } from '../config/store.js';
import type { ClaudeCodeStatus } from '../brain/claude-code.js';
import { MemorySessionStore } from '../config/sessions.js';
import { MemoryConfigStore } from '../config/store.js';
import { MemoryKeyStore } from '../keys/keys.js';
import type { LocalServices, Services } from '../services.js';
import { FakeBrain, type FakeBrainScript } from './fake-brain.js';
import { NO_BUNDLE } from './fake-inspectors.js';

export const FOLDER = '/Users/someone/projects/shop';
export const CONNECTED: Extract<BrainChoice, { kind: 'api' }> = { kind: 'api', provider: 'anthropic', model: 'claude-opus-5-5' };

export type TestServices = Services & { config: MemoryConfigStore; sessions: MemorySessionStore; keys: MemoryKeyStore; brains: FakeBrain[]; keysSeen: string[]; copied: string[] };

export const NO_LOCAL: LocalServices = {
  detect: async () => [],
  detectAt: async () => undefined,
  scanDisk: () => [],
  llamaServer: undefined,
  start: () => Promise.reject(new Error('no llama-server in this test')),
  totalMemory: 24 * 1024 ** 3,
};

// By default the folder is trusted and an Anthropic brain is connected through ANTHROPIC_API_KEY,
// so a test lands in the chat unless it says otherwise.
export function services(
  config: Partial<UserConfig> = {},
  // claudeCode: what the fake Claude Code says of itself, each time it is asked; left out, running on it is off.
  options: { env?: NodeJS.ProcessEnv; script?: FakeBrainScript; local?: Partial<LocalServices>; clipboard?: (text: string) => Promise<void>; chatgpt?: Services['chatgpt']; home?: string; claudeCode?: () => ClaudeCodeStatus } = {},
): TestServices {
  const brains: FakeBrain[] = [];
  const keysSeen: string[] = [];
  const copied: string[] = [];
  const brain = (provider: string, model: string) => {
    const b = new FakeBrain(provider, model, options.script);
    brains.push(b);
    return b;
  };
  return {
    config: new MemoryConfigStore({ trustedFolders: [FOLDER], brain: CONNECTED, ...config }),
    sessions: new MemorySessionStore(),
    keys: new MemoryKeyStore(),
    env: options.env ?? { ANTHROPIC_API_KEY: 'sk-ant-test' },
    home: options.home ?? '/Users/someone',
    trimatesHome: `${options.home ?? '/Users/someone'}/.trimates`,
    apiBrain: (id, model, key) => {
      keysSeen.push(key);
      return brain(id, model);
    },
    localBrain: (kind, _url, model) => brain(kind, model),
    local: { ...NO_LOCAL, ...options.local },
    clipboard: options.clipboard ?? (async (text) => void copied.push(text)),
    ...(options.claudeCode ? { claudeCode: { status: async () => options.claudeCode!(), brain: (model: string) => brain('claude-code', model) } } : {}),
    // Nowhere: a test that signs in brings its own fake ChatGPT.
    chatgpt: options.chatgpt ?? { endpoints: { issuer: 'http://127.0.0.1:9', authorize: 'http://127.0.0.1:9/authorize', token: 'http://127.0.0.1:9/token', revoke: 'http://127.0.0.1:9/revoke', jwks: 'http://127.0.0.1:9/jwks', api: 'http://127.0.0.1:9/v1' }, openBrowser: async () => {} },
    lookBudgetMs: 5000,
    bundledInspectors: NO_BUNDLE,
    brains,
    keysSeen,
    copied,
  };
}
