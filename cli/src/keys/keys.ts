import { Entry } from '@napi-rs/keyring';
import { provider, type ProviderId } from '../brain/providers.js';

export interface KeyStore {
  get(provider: ProviderId): string | undefined;
  set(provider: ProviderId, key: string): void;
  delete(provider: ProviderId): void;
}

// The Keychain through a native binding, in this process: a key never goes on a command line,
// where ps would show it, as it would with the macOS security tool's -w option.
export class KeychainStore implements KeyStore {
  constructor(private readonly service = 'trimates') {}
  get(id: ProviderId): string | undefined {
    return new Entry(this.service, id).getPassword() ?? undefined;
  }
  set(id: ProviderId, key: string): void {
    new Entry(this.service, id).setPassword(key);
  }
  delete(id: ProviderId): void {
    new Entry(this.service, id).deletePassword();
  }
}

export class MemoryKeyStore implements KeyStore {
  private readonly keys = new Map<ProviderId, string>();
  get(id: ProviderId) {
    return this.keys.get(id);
  }
  set(id: ProviderId, key: string) {
    this.keys.set(id, key);
  }
  delete(id: ProviderId) {
    this.keys.delete(id);
  }
}

export type FoundKey = { key: string; from: 'env'; variable: string } | { key: string; from: 'keychain' };

// The environment wins: a variable set for this run is the user's choice for this run. It is read, never written.
export function findKey(id: ProviderId, store: KeyStore, env: NodeJS.ProcessEnv): FoundKey | undefined {
  const variable = provider(id).envVar;
  const fromEnv = env[variable]?.trim();
  if (fromEnv) return { key: fromEnv, from: 'env', variable };
  const stored = store.get(id);
  return stored ? { key: stored, from: 'keychain' } : undefined;
}

export function describeSource(found: FoundKey): string {
  return found.from === 'env' ? `key from ${found.variable}` : 'key in the Keychain';
}
