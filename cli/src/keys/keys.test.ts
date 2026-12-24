import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { describeSource, findKey, KeychainStore, MemoryKeyStore } from './keys.js';

describe('finding a key', () => {
  it('prefers the environment, and says so', () => {
    const store = new MemoryKeyStore();
    store.set('openai', 'sk-stored');
    const found = findKey('openai', store, { OPENAI_API_KEY: 'sk-env' });
    expect(found).toEqual({ key: 'sk-env', from: 'env', variable: 'OPENAI_API_KEY' });
    expect(describeSource(found!)).toBe('key from OPENAI_API_KEY');
  });

  it('falls back to the Keychain', () => {
    const store = new MemoryKeyStore();
    store.set('xai', 'xai-stored');
    expect(findKey('xai', store, { OPENAI_API_KEY: 'other' })).toEqual({ key: 'xai-stored', from: 'keychain' });
  });

  it('reads each provider from its own variable', () => {
    const env = { ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o', XAI_API_KEY: 'x', GEMINI_API_KEY: 'g' };
    const store = new MemoryKeyStore();
    expect(['anthropic', 'openai', 'xai', 'google'].map((p) => findKey(p as never, store, env)?.key)).toEqual(['a', 'o', 'x', 'g']);
  });

  it('ignores an empty variable', () => {
    expect(findKey('google', new MemoryKeyStore(), { GEMINI_API_KEY: '  ' })).toBeUndefined();
  });
});

// Writes to the real login Keychain, so it runs only when asked: TRIMATES_KEYCHAIN_TEST=1.
describe.runIf(process.env.TRIMATES_KEYCHAIN_TEST === '1')('the Keychain', () => {
  it('stores, reads and deletes a key under its own service', () => {
    const store = new KeychainStore(`trimates-test-${randomUUID()}`);
    store.set('openai', 'sk-keychain-test');
    expect(store.get('openai')).toBe('sk-keychain-test');
    store.delete('openai');
    expect(store.get('openai')).toBeUndefined();
  });
});

describe('a Keychain that cannot be reached', () => {
  const gone = () => {
    throw new Error('Platform failure: A default keychain could not be found.');
  };
  const unreachable = { getPassword: gone, setPassword: gone, deletePassword: gone };

  it('holds a key for this session alone and says why, instead of failing', () => {
    const store = new KeychainStore('trimates-test', () => unreachable);
    expect(store.get('anthropic')).toBeUndefined();
    expect(store.unreachable()).toBe("the macOS Keychain can't be reached");
    store.set('anthropic', 'sk-session-only');
    expect(store.get('anthropic')).toBe('sk-session-only');
    store.delete('anthropic');
    expect(store.get('anthropic')).toBeUndefined();
  });

  it('is reachable while the Keychain answers, a missing key included', () => {
    const store = new KeychainStore('trimates-test', () => ({ getPassword: () => null, setPassword: () => {}, deletePassword: () => {} }));
    expect(store.get('openai')).toBeUndefined();
    expect(store.unreachable()).toBeUndefined();
  });
});
