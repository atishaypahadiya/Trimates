import { Entry } from '@napi-rs/keyring';
import { provider, type ProviderId } from '../brain/providers.js';

// A provider's API key, or the ChatGPT sign-in's tokens as one JSON record.
export type KeyName = ProviderId | 'chatgpt';

export interface KeyStore {
  get(name: KeyName): string | undefined;
  set(name: KeyName, key: string): void;
  delete(name: KeyName): void;
  // Why keys are held for this session alone, when they are.
  unreachable?(): string | undefined;
}

type KeychainEntry = { getPassword(): string | null | undefined; setPassword(key: string): void; deletePassword(): unknown };

// No keychain at all, as with HOME moved, or one locked where nothing can unlock it, as over ssh. Any other
// failure is an error still: a key that cannot be read for another reason is not quietly forgotten.
const NO_KEYCHAIN = /default keychain could not be found|specified keychain could not be found/i;
const UNREACHABLE = new RegExp(`${NO_KEYCHAIN.source}|user interaction is not allowed`, 'i');
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

// The Keychain through a native binding, in this process: a key never goes on a command line,
// where ps would show it, as it would with the macOS security tool's -w option. When it cannot be reached,
// keys are held in memory until Trimates exits, and the person is told so, rather than Trimates stopping on
// the error.
export class KeychainStore implements KeyStore {
  private memory: MemoryKeyStore | undefined;
  constructor(
    private readonly service = 'trimates',
    private readonly entry: (service: string, name: string) => KeychainEntry = (service, name) => new Entry(service, name),
  ) {}
  private use<T>(name: KeyName, keychain: (e: KeychainEntry) => T, memory: (m: MemoryKeyStore) => T): T {
    if (!this.memory) {
      try {
        return keychain(this.entry(this.service, name));
      } catch (e) {
        if (!UNREACHABLE.test(said(e))) throw e;
        this.memory = new MemoryKeyStore();
      }
    }
    return memory(this.memory);
  }
  get(name: KeyName): string | undefined {
    return this.use(name, (e) => e.getPassword() ?? undefined, (m) => m.get(name));
  }
  set(name: KeyName, key: string): void {
    this.use(name, (e) => e.setPassword(key), (m) => m.set(name, key));
  }
  // Tried in the Keychain even when keys are held in memory: a locked Keychain can still hold a key from before,
  // and a sign-out must not say it is gone when it is not. With no keychain at all, nothing was kept in one.
  delete(name: KeyName): void {
    this.memory?.delete(name);
    try {
      this.entry(this.service, name).deletePassword();
    } catch (e) {
      if (!NO_KEYCHAIN.test(said(e))) throw e;
    }
  }
  unreachable(): string | undefined {
    return this.memory ? "the macOS Keychain can't be reached" : undefined;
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
