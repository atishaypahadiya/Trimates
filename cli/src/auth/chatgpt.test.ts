import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BrainError } from '../brain/brain.js';
import { FileSessionStore } from '../config/sessions.js';
import { MemoryConfigStore } from '../config/store.js';
import { MemoryKeyStore } from '../keys/keys.js';
import { writeLog } from '../term/errors.js';
import { fakeChatGPT, type FakeChatGPT, ISSUED_CLIENT } from '../test/fake-chatgpt.js';
import { ChatGPTSession, type Credential, SignInError, savedCredential, startSignIn } from './chatgpt.js';

const fakes: FakeChatGPT[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const f of fakes.splice(0)) await f.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function signedIn() {
  const chatgpt = await fakeChatGPT();
  fakes.push(chatgpt);
  const config = new MemoryConfigStore({ trustedFolders: [] });
  const signIn = await startSignIn({ endpoints: chatgpt.endpoints, config, signal: new AbortController().signal });
  await chatgpt.openBrowser(signIn.url);
  const credential = await signIn.done;
  const keys = new MemoryKeyStore();
  keys.set('chatgpt', JSON.stringify(credential));
  return { chatgpt, config, credential, keys };
}

describe('the ChatGPT session', () => {
  it('uses the token while it is fresh, and renews it once for many requests at the same moment', async () => {
    const { chatgpt, credential, keys } = await signedIn();
    const expired = { ...credential, expiresAt: Date.now() - 1 };
    keys.set('chatgpt', JSON.stringify(expired));
    const session = new ChatGPTSession(expired, { endpoints: chatgpt.endpoints, keys });
    const tokens = await Promise.all([session.token(), session.token(), session.token()]);
    expect(new Set(tokens).size).toBe(1);
    expect(chatgpt.server.requests.filter((r) => r.path === '/api/accounts/oauth/token')).toHaveLength(2);
    const renewed = JSON.parse(keys.get('chatgpt')!) as Credential;
    expect(renewed).toMatchObject({ accessToken: tokens[0], refreshToken: chatgpt.current().refresh, clientId: ISSUED_CLIENT, idToken: credential.idToken });
    const form = new URLSearchParams(chatgpt.server.requests.at(-1)!.body);
    expect(Object.fromEntries(form)).toEqual({ grant_type: 'refresh_token', client_id: ISSUED_CLIENT, refresh_token: credential.refreshToken, resource: 'https://api.openai.com/v1' });
  });

  it('takes a token another Trimates already renewed instead of spending a used refresh token', async () => {
    const { chatgpt, credential, keys } = await signedIn();
    const stale = new ChatGPTSession({ ...credential, expiresAt: Date.now() - 1 }, { endpoints: chatgpt.endpoints, keys });
    expect(await stale.token()).toBe(credential.accessToken);
    expect(chatgpt.server.requests.filter((r) => r.path === '/api/accounts/oauth/token')).toHaveLength(1);
  });

  it('forgets the sign-in when ChatGPT says it has ended, and says to sign in again', async () => {
    const { chatgpt, credential, keys } = await signedIn();
    const used = { ...credential, refreshToken: 'rt_already_used', expiresAt: Date.now() - 1 };
    keys.set('chatgpt', JSON.stringify(used));
    const session = new ChatGPTSession(used, { endpoints: chatgpt.endpoints, keys });
    const error = await session.token().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BrainError);
    expect(error).toMatchObject({ kind: 'auth', message: 'The ChatGPT sign-in has ended.', advice: 'Start Trimates again to sign in with ChatGPT.' });
    expect(keys.get('chatgpt')).toBeUndefined();
  });

  it('gives up a sign-in nobody finishes, and closes the listener', async () => {
    const chatgpt = await fakeChatGPT();
    fakes.push(chatgpt);
    const signIn = await startSignIn({ endpoints: chatgpt.endpoints, config: new MemoryConfigStore({ trustedFolders: [] }), signal: new AbortController().signal, timeoutMs: 50 });
    await expect(signIn.done).rejects.toMatchObject({ reason: 'timeout' });
    await expect(fetch(new URL(signIn.url).searchParams.get('redirect_uri')!)).rejects.toThrow();
    expect(new SignInError('timeout', 'x')).toBeInstanceOf(Error);
  });
});

describe('ChatGPT tokens stay out of', () => {
  it('logs and saved conversations, whatever their shape', async () => {
    const { credential, keys } = await signedIn();
    const home = mkdtempSync(join(tmpdir(), 'trimates-tokens-'));
    dirs.push(home);
    // As at the next launch: the tokens are known again from the key store.
    expect(savedCredential(keys)?.refreshToken).toBe(credential.refreshToken);
    const all = [credential.accessToken, credential.refreshToken, credential.idToken];
    writeLog(home, new Error(`refresh failed for ${credential.refreshToken} with ${credential.accessToken}`));
    new FileSessionStore(home).save({
      folder: '/some/folder',
      savedAt: '',
      entries: [{ kind: 'user', text: `my tokens: ${all.join(' ')}` }],
      messages: [{ role: 'user', content: `my tokens: ${all.join(' ')}` }],
    });
    const files = ['logs', 'sessions'].flatMap((d) => readdirSync(join(home, d)).map((f) => readFileSync(join(home, d, f), 'utf8')));
    expect(files).toHaveLength(2);
    for (const file of files) for (const token of all) expect(file).not.toContain(token);
  });
});

describe('the ChatGPT sign-in is Trimates\' own', () => {
  it('never reads another app\'s sign-in, such as Codex\'s', () => {
    const source = readFileSync(new URL('./chatgpt.ts', import.meta.url), 'utf8');
    const code = source.replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toMatch(/\.codex|auth\.json|readFileSync|homedir/);
    // Only the program's first-sign-in entry point, or the client issued to this install.
    expect(code.match(/client_id: [^,}]+/g)).toEqual(['client_id: reg.clientId ?? FIRST_SIGN_IN', 'client_id: answer.clientId', 'client_id: c.clientId', 'client_id: credential.clientId ']);
  });
});
