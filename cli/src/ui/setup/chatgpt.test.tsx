import { afterEach, describe, expect, it } from 'vitest';
import { fakeChatGPT, type FakeChatGPT, type FakeChatGPTOptions, ISSUED_CLIENT } from '../../test/fake-chatgpt.js';
import { panel, renderAt, tick, unmountAll, until } from '../../test/render.js';
import { FOLDER, services } from '../../test/services.js';
import { App } from '../app.js';

const fakes: FakeChatGPT[] = [];
afterEach(async () => {
  unmountAll();
  for (const f of fakes.splice(0)) await f.close();
});

// noBrowser: the browser never comes back, as when none opened.
async function start(options: FakeChatGPTOptions = {}, config = {}, noBrowser = false) {
  const chatgpt = await fakeChatGPT(options);
  fakes.push(chatgpt);
  const s = services({ brain: undefined, ...config }, { env: {}, chatgpt: { endpoints: chatgpt.endpoints, openBrowser: noBrowser ? async () => {} : chatgpt.openBrowser } });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80);
  return { s, r, chatgpt };
}

async function press(r: ReturnType<typeof renderAt>, ...keys: string[]) {
  for (const key of keys) {
    await tick();
    r.stdin.write(key);
  }
  await tick();
}

const leaks = (text: string, secrets: string[]) => secrets.filter((s) => text.includes(s));

describe('signing in with ChatGPT', () => {
  it('registers this install, signs in through the browser, keeps the tokens in the key store and chats on the plan', async () => {
    const { s, r, chatgpt } = await start();
    await press(r, '1');
    const signedIn = await until(r, (f) => f.includes('Signed in with ChatGPT'));

    // The address the browser was sent to: a first sign-in, PKCE, the loopback redirect, the plan's scopes.
    const q = chatgpt.opened[0]!;
    expect(Object.fromEntries(q)).toMatchObject({
      client_id: 'dynamic_agent_client',
      agent_name_hint: 'Trimates',
      response_type: 'code',
      scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
      resource: 'https://api.openai.com/v1',
      code_challenge_method: 'S256',
    });
    expect(q.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    expect(q.get('ext_agent_host_id')).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    for (const name of ['state', 'nonce', 'code_challenge']) expect(q.get(name)).toMatch(/^[\w-]{20,}$/);

    expect(panel(signedIn)).toMatchSnapshot('signed in, first time');
    const config = s.config.read();
    expect(config.brain).toEqual({ kind: 'chatgpt', model: 'gpt-6.2-sol' });
    expect(config.chatgpt).toEqual({ hostId: q.get('ext_agent_host_id'), clientId: ISSUED_CLIENT, welcomed: true });
    const stored = JSON.parse(s.keys.get('chatgpt')!) as Record<string, unknown>;
    expect(stored).toMatchObject({ clientId: ISSUED_CLIENT, accessToken: chatgpt.current().access, refreshToken: chatgpt.current().refresh, subject: 'user-1' });
    expect(JSON.stringify(config)).not.toContain(chatgpt.current().refresh);

    await press(r, '\r');
    await expect.poll(() => r.lastFrame()).toMatch(/gpt-6\.2-sol · Using ChatGPT plan · no agent$/m);
    await press(r, 'hello', '\r');
    await until(r, (f) => f.includes('Hello from your plan.'));
    const sent = chatgpt.server.requests.find((x) => x.path === '/v1/responses')!;
    expect(sent.headers.authorization).toBe(`Bearer ${chatgpt.current().access}`);
    expect(JSON.parse(sent.body)).toMatchObject({ model: 'gpt-6.2-sol', store: false, stream: true, input: [{ role: 'user', content: 'hello' }] });
    expect(leaks(r.allFrames(), chatgpt.issued)).toEqual([]);
  });

  it('signs in again with the client it was given, and welcomes only the first time', async () => {
    const { s, r, chatgpt } = await start({}, { chatgpt: { hostId: 'urn:uuid:11111111-2222-4333-8444-555555555555', clientId: ISSUED_CLIENT, welcomed: true } });
    await press(r, '1');
    const frame = await until(r, (f) => f.includes('Signed in with ChatGPT'));
    const q = chatgpt.opened[0]!;
    expect(q.get('client_id')).toBe(ISSUED_CLIENT);
    expect(q.has('agent_name_hint')).toBe(false);
    expect(q.get('ext_agent_host_id')).toBe('urn:uuid:11111111-2222-4333-8444-555555555555');
    expect(frame).not.toContain("You're using your ChatGPT plan");
    expect(s.config.read().chatgpt?.clientId).toBe(ISSUED_CLIENT);
  });

  it('waits for the right answer when something else calls the loopback port', async () => {
    const { r } = await start({ answer: 'wrong-state-then-allow' });
    await press(r, '1');
    expect(await until(r, (f) => f.includes('Signed in with ChatGPT'))).toContain('Signed in with ChatGPT');
  });

  it('shows the waiting screen with its keys, and copies the sign-in link on c', async () => {
    const { s, r } = await start({}, {}, true);
    await press(r, '1');
    const waiting = await until(r, (f) => f.includes('c to copy the link'));
    expect(panel(waiting)).toMatchSnapshot('waiting');
    await press(r, 'c');
    expect(s.copied[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/accounts\/authorize\?client_id=dynamic_agent_client&/);
    expect(await until(r, (f) => f.includes('Copied the sign-in link.'))).toContain('Copied the sign-in link.');
    await press(r, '\x1b');
    expect(await until(r, (f) => f.includes('How should Trimates connect'))).toContain('How should Trimates connect');
    // The loopback listener is closed once the sign-in is left.
    const redirect = new URL(s.copied[0]!).searchParams.get('redirect_uri')!;
    await expect(fetch(redirect)).rejects.toThrow();
  });

  it('says the sign-in was declined, offers to try again, and stores nothing', async () => {
    const { s, r } = await start({ answer: 'deny' });
    await press(r, '1');
    const frame = await until(r, (f) => f.includes('✗'));
    expect(panel(frame)).toMatchSnapshot('declined');
    expect(s.keys.get('chatgpt')).toBeUndefined();
    expect(s.config.read().brain).toBeUndefined();
  });

  it('refuses a grant without plan use, and an identity token issued for another app', async () => {
    for (const [options, said] of [
      [{ scope: 'openid profile email offline_access' }, 'did not allow Trimates to use your plan'],
      [{ idTokenAudience: 'oaiapp_someone_else' }, 'issued for another app'],
    ] as const) {
      const { s, r } = await start(options);
      await press(r, '1');
      const frame = await until(r, (f) => f.includes('✗'));
      expect(frame).toContain('ChatGPT did not complete the sign-in.');
      expect(frame).toContain(said);
      expect(s.keys.get('chatgpt')).toBeUndefined();
      unmountAll();
    }
  });

  it("says when the account's plan cannot be used in other apps", async () => {
    const { s, r } = await start({ modelsError: { status: 403, body: { error: { code: 'subscription_sharing_user_not_eligible', message: 'Plan usage is not available for this account.' } } } });
    await press(r, '1');
    const frame = await until(r, (f) => f.includes('✗'));
    expect(frame).toContain('Signed in, but ChatGPT would not let Trimates use the plan.');
    expect(frame).toContain('Plan usage is not available for this account.');
    expect(frame).toContain('This ChatGPT account cannot use its plan in other apps.');
    expect(s.keys.get('chatgpt')).toBeUndefined();
  });
});

describe('a saved ChatGPT sign-in', () => {
  it('starts straight in the chat, and renews the token when it has run out', async () => {
    const first = await start();
    await press(first.r, '1');
    await until(first.r, (f) => f.includes('Signed in with ChatGPT'));
    unmountAll();

    // The next launch: the same key store and config, a token that has run out.
    const stored = JSON.parse(first.s.keys.get('chatgpt')!) as { expiresAt: number };
    first.s.keys.set('chatgpt', JSON.stringify({ ...stored, expiresAt: Date.now() - 1000 }));
    const before = first.chatgpt.current();
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={first.s} />, 80);
    await tick();
    await expect.poll(() => r.lastFrame()).toMatch(/gpt-6\.2-sol · Using ChatGPT plan · no agent$/m);
    await press(r, 'hi', '\r');
    await until(r, (f) => f.includes('Hello from your plan.'));
    const after = first.chatgpt.current();
    expect(after.refresh).not.toBe(before.refresh);
    expect(JSON.parse(first.s.keys.get('chatgpt')!)).toMatchObject({ accessToken: after.access, refreshToken: after.refresh });
  });
});
