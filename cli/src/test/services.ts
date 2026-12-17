import type { BrainChoice, UserConfig } from '../config/store.js';
import { MemoryConfigStore } from '../config/store.js';
import { MemoryKeyStore } from '../keys/keys.js';
import type { Services } from '../services.js';
import { FakeBrain, type FakeBrainScript } from './fake-brain.js';

export const FOLDER = '/Users/someone/projects/shop';
export const CONNECTED: BrainChoice = { kind: 'api', provider: 'anthropic', model: 'claude-opus-5-5' };

export type TestServices = Services & { config: MemoryConfigStore; keys: MemoryKeyStore; brains: FakeBrain[]; keysSeen: string[] };

// By default the folder is trusted and an Anthropic brain is connected through ANTHROPIC_API_KEY,
// so a test lands in the chat unless it says otherwise.
export function services(config: Partial<UserConfig> = {}, options: { env?: NodeJS.ProcessEnv; script?: FakeBrainScript } = {}): TestServices {
  const brains: FakeBrain[] = [];
  const keysSeen: string[] = [];
  return {
    config: new MemoryConfigStore({ trustedFolders: [FOLDER], brain: CONNECTED, ...config }),
    keys: new MemoryKeyStore(),
    env: options.env ?? { ANTHROPIC_API_KEY: 'sk-ant-test' },
    apiBrain: (id, model, key) => {
      keysSeen.push(key);
      const brain = new FakeBrain(id, model, options.script);
      brains.push(brain);
      return brain;
    },
    brains,
    keysSeen,
  };
}
