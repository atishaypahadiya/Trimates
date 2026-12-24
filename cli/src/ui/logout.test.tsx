import { afterEach, describe, expect, it } from 'vitest';
import { startSignIn } from '../auth/chatgpt.js';
import type { UserConfig } from '../config/store.js';
import { MemoryConfigStore } from '../config/store.js';
import { fakeChatGPT, type FakeChatGPT, ISSUED_CLIENT } from '../test/fake-chatgpt.js';
import { at, renderAt, SCREEN_TEST_MS, shows, unmountAll, READY } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';

const fakes: FakeChatGPT[] = [];
afterEach(async () => {
  unmountAll();
  for (const f of fakes.splice(0)) await f.close();
});

const SETUP = 'What should Trimates run on';

async function logout(r: ReturnType<typeof renderAt>) {
  await at(r, READY, '/logout');
  await at(r, '/logout', '\r');
  return shows(r, SETUP);
}

// Signed in already, as at a later launch: the tokens in the key store, ChatGPT chosen in the config.
async function signedIn(revokeAt?: string) {
  const chatgpt = await fakeChatGPT();
  fakes.push(chatgpt);
  const registration = new MemoryConfigStore({ trustedFolders: [] });
  const signIn = await startSignIn({ endpoints: chatgpt.endpoints, config: registration, signal: new AbortController().signal });
  await chatgpt.openBrowser(signIn.url);
  const credential = await signIn.done;
  const endpoints = { ...chatgpt.endpoints, ...(revokeAt ? { revoke: revokeAt } : {}) };
  const s = services({ brain: { kind: 'chatgpt', model: 'gpt-6.2-sol' }, chatgpt: registration.read().chatgpt! }, { env: {}, chatgpt: { endpoints, openBrowser: chatgpt.openBrowser } });
  s.keys.set('chatgpt', JSON.stringify(credential));
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
  await shows(r, 'Using ChatGPT plan');
  return { chatgpt, credential, s, r };
}

const tokensIn = (text: string, c: { accessToken: string; refreshToken: string; idToken: string }) => [c.accessToken, c.refreshToken, c.idToken].filter((t) => text.includes(t));

describe('/logout', () => {
  it('says when the saved sign-in could not be removed from the Keychain, rather than that it is gone', async () => {
    const { s, r } = await signedIn();
    s.keys.delete = () => {
      throw new Error('Platform failure: User interaction is not allowed.');
    };
    const frame = await logout(r);
    const said = r.allFrames().replace(/\s+/g, ' ');
    expect(said).toContain("ChatGPT's saved sign-in could not be removed from the Keychain: Platform failure: User interaction is not allowed. Remove it in Keychain Access, under the name trimates.");
    expect(frame).toContain(SETUP);
  }, SCREEN_TEST_MS);

  it('ends a ChatGPT sign-in at OpenAI, removes it from the key store and goes back to choosing a model', async () => {
    const { chatgpt, credential, s, r } = await signedIn();
    const frame = await logout(r);
    expect(frame).toContain('Signed out of ChatGPT');
    expect(s.keys.get('chatgpt')).toBeUndefined();
    const config: UserConfig = s.config.read();
    expect(config.brain).toBeUndefined();
    // The registration is not a secret and the next sign-in reuses it.
    expect(config.chatgpt?.clientId).toBe(ISSUED_CLIENT);
    // A revoke that worked adds nothing to the screen, so what it must not show is looked for once OpenAI has
    // ended the sign-in, which it does before it answers, and the screen has been quiet since.
    const after = await shows(r, () => chatgpt.current().access === '' && chatgpt.server.requests.some((q) => q.path === '/api/accounts/oauth/revoke'));
    const sent = chatgpt.server.requests.find((q) => q.path === '/api/accounts/oauth/revoke')!;
    expect(Object.fromEntries(new URLSearchParams(sent.body))).toEqual({ token: credential.refreshToken, token_type_hint: 'refresh_token', client_id: ISSUED_CLIENT });
    expect(chatgpt.current()).toEqual({ access: '', refresh: '' });
    expect(after).not.toContain('could not be reached');
    expect(tokensIn(r.allFrames(), credential)).toEqual([]);
  }, SCREEN_TEST_MS);

  it('still signs out when OpenAI cannot be reached, says so, and shows no token', async () => {
    const { credential, s, r } = await signedIn('http://127.0.0.1:9/api/accounts/oauth/revoke');
    await logout(r);
    expect(s.keys.get('chatgpt')).toBeUndefined();
    expect(s.config.read().brain).toBeUndefined();
    const frame = await shows(r, 'could not be reached');
    expect(frame).toMatch(/^ {2}OpenAI could not be reached, so the sign-in was removed from this Mac only\.$/m);
    expect(tokensIn(r.allFrames(), credential)).toEqual([]);
  }, SCREEN_TEST_MS);

  it('removes a saved API key from the key store', async () => {
    const s = services({ brain: { kind: 'api', provider: 'xai', model: 'grok-4.7' } }, { env: {} });
    s.keys.set('xai', 'xai-saved-key-for-test');
    s.keys.set('anthropic', 'another-provider-key');
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    const frame = await logout(r);
    expect(frame).toContain('Signed out of xAI');
    expect(frame).not.toContain('cannot remove');
    expect(s.keys.get('xai')).toBeUndefined();
    expect(s.keys.get('anthropic')).toBe('another-provider-key');
    expect(s.config.read().brain).toBeUndefined();
  }, SCREEN_TEST_MS);

  it('says a key from the environment is not its to remove', async () => {
    const s = services();
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    const frame = await logout(r);
    expect(frame).toContain('Signed out of Anthropic');
    expect(frame).toMatch(/^ {2}The key comes from ANTHROPIC_API_KEY; Trimates cannot remove it\.$/m);
    expect(s.config.read().brain).toBeUndefined();
  }, SCREEN_TEST_MS);

  it('forgets the chosen local server', async () => {
    const s = services({ brain: { kind: 'local', server: 'ollama', url: 'http://127.0.0.1:11434', model: 'qwen3:4b' } });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
    const frame = await logout(r);
    expect(frame).toContain('Disconnected from Ollama');
    expect(s.config.read().brain).toBeUndefined();
  }, SCREEN_TEST_MS);
});
