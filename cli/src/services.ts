import type { Brain } from './brain/brain.js';
import type { ProviderId } from './brain/providers.js';
import type { ConfigStore } from './config/store.js';
import type { KeyStore } from './keys/keys.js';

// What the app reaches outside itself through, so tests can stand in for each piece.
export type Services = {
  config: ConfigStore;
  keys: KeyStore;
  env: NodeJS.ProcessEnv;
  apiBrain: (id: ProviderId, model: string, key: string) => Brain;
};
