import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrainError } from '../brain/brain.js';
import { FileSessionStore } from '../config/sessions.js';
import { MemoryConfigStore } from '../config/store.js';
import { MemoryKeyStore } from '../keys/keys.js';
import { writeLog } from '../term/errors.js';
import { fakeChatGPT, type FakeChatGPT, type FakeChatGPTOptions, ISSUED_CLIENT } from '../test/fake-chatgpt.js';
import { ChatGPTSession, type Credential, SignInError, savedCredential, startSignIn } from './chatgpt.js';
import { signInPage, type SignInPage } from './sign-in-page.js';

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

describe('the page the browser lands on', () => {
  async function land(options: FakeChatGPTOptions, pages = 1) {
    const chatgpt = await fakeChatGPT(options);
    fakes.push(chatgpt);
    const signIn = await startSignIn({ endpoints: chatgpt.endpoints, config: new MemoryConfigStore({ trustedFolders: [] }), signal: new AbortController().signal });
    const outcome = signIn.done.then(
      () => 'signed in',
      () => 'not signed in',
    );
    await chatgpt.openBrowser(signIn.url);
    const result = await outcome;
    await vi.waitFor(() => expect(chatgpt.landed).toHaveLength(pages));
    return { result, landed: chatgpt.landed };
  }

  it('says you are signed in only once the tokens have been checked', async () => {
    const good = await land({});
    expect(good.result).toBe('signed in');
    expect(good.landed[0]).toMatchObject({ status: 200, html: signInPage('done') });
    // ChatGPT sent a code, but the identity token that came for it is for someone else's app.
    const bad = await land({ idTokenAudience: 'another-app' });
    expect(bad.result).toBe('not signed in');
    expect(bad.landed[0]).toMatchObject({ status: 502, html: signInPage('failed') });
  });

  it('says when the sign-in was stopped, was unusable, or is not the one it waits for', async () => {
    const stopped = await land({ answer: 'deny' });
    expect(stopped.result).toBe('not signed in');
    expect(stopped.landed[0]?.html).toBe(signInPage('stopped'));
    const unusable = await land({ answer: 'no-code' });
    expect(unusable.result).toBe('not signed in');
    expect(unusable.landed[0]?.html).toBe(signInPage('unusable'));
    const other = await land({ answer: 'wrong-state-then-allow' }, 2);
    expect(other.result).toBe('signed in');
    expect(other.landed.map((l) => l.html)).toEqual([signInPage('mismatch'), signInPage('done')]);
  });

  it('loads nothing: its address still holds the one-time code', async () => {
    const { landed } = await land({});
    expect(landed[0]?.headers.get('content-security-policy')).toMatch(/^default-src 'none'; style-src 'sha256-/);
    expect(landed[0]?.headers.get('referrer-policy')).toBe('no-referrer');
    for (const kind of ['done', 'stopped', 'failed', 'unusable', 'mismatch', 'missing'] satisfies SignInPage[]) {
      const html = signInPage(kind).replaceAll('http://www.w3.org/2000/svg', '').replaceAll(encodeURIComponent('http://www.w3.org/2000/svg'), '');
      expect(html).not.toMatch(/https?:|<script|<form|url\(|@import| style=/);
    }
  });
});

// A token endpoint that answers only when let go, and a browser played by hand, to end a sign-in in the middle.
describe('a sign-in ended in the middle', () => {
  const holds: Server[] = [];
  afterEach(() => {
    for (const s of holds.splice(0)) s.closeAllConnections(), s.close();
  });

  async function midway() {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let arrived!: () => void;
    const exchanging = new Promise<void>((resolve) => (arrived = resolve));
    const token = createServer(async (_req, res) => {
      arrived();
      await gate;
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_grant' }));
    });
    holds.push(token);
    await new Promise<void>((resolve) => token.listen(0, '127.0.0.1', resolve));
    const nowhere = 'http://127.0.0.1:9';
    const endpoints = { issuer: nowhere, authorize: `${nowhere}/authorize`, token: `http://127.0.0.1:${(token.address() as AddressInfo).port}/token`, revoke: `${nowhere}/revoke`, jwks: `${nowhere}/jwks`, api: nowhere };
    const controller = new AbortController();
    const signIn = await startSignIn({ endpoints, config: new MemoryConfigStore({ trustedFolders: [] }), signal: controller.signal });
    const q = new URL(signIn.url).searchParams;
    const back = `${q.get('redirect_uri')}?${new URLSearchParams({ code: 'c', state: q.get('state')!, client_id: ISSUED_CLIENT })}`;
    const ended = signIn.done.then(
      () => 'signed in',
      (error: SignInError) => error.reason,
    );
    // Settled within a second of what ends it, or it hangs.
    const settles = () => Promise.race([ended, new Promise((resolve) => setTimeout(() => resolve('still waiting'), 1000))]);
    const open = (signal?: AbortSignal) => fetch(back, signal ? { signal } : {}).then(async (r) => ({ status: r.status, html: await r.text() }));
    return { release, exchanging, controller, back, settles, open };
  }

  it('ends when the tab was closed while ChatGPT was being asked, and closes the port', async () => {
    const m = midway();
    const { release, exchanging, settles, open, back } = await m;
    const tab = new AbortController();
    const page = open(tab.signal).catch(() => 'closed');
    await exchanging;
    tab.abort();
    await page;
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    expect(await settles()).toBe('refused');
    await expect(fetch(back)).rejects.toThrow();
  });

  it('shows a tab reloaded while ChatGPT was being asked how it ended, as the first', async () => {
    const { release, exchanging, settles, open } = await midway();
    const first = open();
    await exchanging;
    const reloaded = open();
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    expect(await settles()).toBe('refused');
    expect(await first).toEqual({ status: 502, html: signInPage('failed') });
    expect(await reloaded).toEqual({ status: 502, html: signInPage('failed') });
  });

  it('stops at once on Esc while ChatGPT is being asked, says so in the tab, signs no one in, and closes the port', async () => {
    const { release, exchanging, controller, settles, open, back } = await midway();
    const tab = open();
    await exchanging;
    controller.abort();
    expect(await settles()).toBe('cancelled');
    expect(await tab).toEqual({ status: 200, html: signInPage('stopped') });
    await expect(fetch(back)).rejects.toThrow();
    release();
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
