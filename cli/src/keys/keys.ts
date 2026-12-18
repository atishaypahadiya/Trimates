import { Entry } from '@napi-rs/keyring';
import { provider, type ProviderId } from '../brain/providers.js';

// A provider's API key, or the ChatGPT sign-in's tokens as one JSON record.
export type KeyName = ProviderId | 'chatgpt';

export interface KeyStore {
  get(name: KeyName): string | undefined;
  set(name: KeyName, key: string): void;
  delete(name: KeyName): void;
}

// The Keychain through a native binding, in this process: a key never goes on a command line,
// where ps would show it, as it would with the macOS security tool's -w option.
export class KeychainStore implements KeyStore {
  constructor(private readonly service = 'trimates') {}
  get(name: KeyName): string | undefined {
    return new Entry(this.service, name).getPassword() ?? undefined;
  }
  set(name: KeyName, key: string): void {
    new Entry(this.service, name).setPassword(key);
  }
  delete(name: KeyName): void {
    new Entry(this.service, name).deletePassword();
  }
}

export class MemoryKeyStore implements KeyStore {
  private readonly keys = new Map<KeyName, string>();
  get(name: KeyName) {
    return this.keys.get(name);
  }
  set(name: KeyName, key: string) {
    this.keys.set(name, key);
  }
  delete(name: KeyName) {
    this.keys.delete(name);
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
