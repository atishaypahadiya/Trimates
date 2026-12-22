import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import type { ChatGPTEndpoints } from '../auth/chatgpt.js';
import { fakeServer, type FakeServer, json, sse } from './fake-server.js';

export const ISSUED_CLIENT = 'oaiapp_trimates_test';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';

// What the fake browser does once it is given the sign-in address.
export type BrowserAnswer = 'allow' | 'deny' | 'no-code' | 'wrong-state-then-allow';

// The parts a test can bend to see a sign-in fail.
export type FakeChatGPTOptions = {
  answer?: BrowserAnswer;
  scope?: string;
  idTokenAudience?: string;
  models?: { slug: string; display_name?: string; visibility: string }[];
  modelsError?: { status: number; body: unknown };
  replies?: string[];
};

// OpenAI's sign-in and the plan's Responses endpoint, on one local port, keeping to the rules the
// real one states: PKCE with S256, a loopback redirect, a client issued on first sign-in, rotating
// refresh tokens, RS256 identity tokens, and store off and streaming on for every request.
export type FakeChatGPT = {
  endpoints: ChatGPTEndpoints;
  server: FakeServer;
  // The sign-in addresses the fake browser was given, parsed.
  opened: URLSearchParams[];
  openBrowser: (url: string) => Promise<void>;
  // The pages the fake browser ended up on, in order, each once it had loaded.
  landed: { status: number; headers: Headers; html: string }[];
  // Every token handed out, to check none of them leaks.
  issued: string[];
  current: () => { access: string; refresh: string };
  expireAccess: () => void;
  close: () => Promise<void>;
};

export async function fakeChatGPT(options: FakeChatGPTOptions = {}): Promise<FakeChatGPT> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };
  const issued: string[] = [];
  const pending = new Map<string, { challenge: string; redirect: string; nonce: string; client: string }>();
  let access = '';
  let refresh = '';
  const replies = [...(options.replies ?? ['Hello from your plan.'])];
  let url = '';

  const jwt = (claims: Record<string, unknown>) => {
    const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const body = `${part({ alg: 'RS256', kid: 'test-key', typ: 'JWT' })}.${part(claims)}`;
    return `${body}.${sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}`;
  };
  const tokens = (client: string, nonce?: string) => {
    const now = Math.floor(Date.now() / 1000);
    access = jwt({ sub: 'user-1', aud: 'https://api.openai.com/v1', client_id: client, scope: options.scope ?? SCOPES, iss: url, iat: now, exp: now + 3600 });
    refresh = `rt_${randomBytes(24).toString('hex')}`;
    const idToken = jwt({ iss: url, aud: options.idTokenAudience ?? client, sub: 'user-1', email: 'someone@example.com', iat: now, exp: now + 3600, ...(nonce ? { nonce } : {}) });
    issued.push(access, refresh, idToken);
    return { access_token: access, refresh_token: refresh, id_token: idToken, token_type: 'Bearer', expires_in: 3600, scope: options.scope ?? SCOPES };
  };
  const bearer = (headers: Record<string, unknown>) => headers.authorization === `Bearer ${access}` && access !== '';

  const server = await fakeServer({
    'GET /.well-known/jwks.json': (_req, res) => json(res, 200, { keys: [jwk] }),
    // Ends the sign-in: neither token works after.
    'POST /api/accounts/oauth/revoke': (req, res) => {
      const form = new URLSearchParams(req.body);
      if (form.get('client_id') !== ISSUED_CLIENT) return json(res, 401, { error: 'invalid_client' });
      if (form.get('token') === refresh) {
        refresh = '';
        access = '';
      }
      return json(res, 200, {});
    },
    'POST /api/accounts/oauth/token': (req, res) => {
      const form = new URLSearchParams(req.body);
      if (form.get('resource') !== 'https://api.openai.com/v1') return json(res, 400, { error: 'invalid_target' });
      if (form.get('grant_type') === 'authorization_code') {
        const p = pending.get(form.get('code') ?? '');
        pending.delete(form.get('code') ?? '');
        const verifier = form.get('code_verifier') ?? '';
        if (!p || p.client !== form.get('client_id') || p.redirect !== form.get('redirect_uri') || createHash('sha256').update(verifier).digest('base64url') !== p.challenge)
          return json(res, 400, { error: 'invalid_grant', error_description: 'The code, client, redirect or verifier does not match.' });
        return json(res, 200, tokens(p.client, p.nonce));
      }
      if (form.get('grant_type') === 'refresh_token') {
        if (form.get('client_id') !== ISSUED_CLIENT) return json(res, 401, { error: 'invalid_client' });
        if (form.get('refresh_token') !== refresh) return json(res, 400, { error: 'refresh_token_reused', error_description: 'This refresh token was already used.' });
        const { id_token: _unchanged, ...rest } = tokens(ISSUED_CLIENT);
        return json(res, 200, rest);
      }
      return json(res, 400, { error: 'unsupported_grant_type' });
    },
    'GET /v1/models': (req, res) => {
      if (!bearer(req.headers)) return json(res, 401, { detail: 'The signed identity was not accepted.' });
      if (options.modelsError) return json(res, options.modelsError.status, options.modelsError.body);
      return json(res, 200, { models: options.models ?? [{ slug: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol', visibility: 'list' }, { slug: 'gpt-internal', visibility: 'hide' }, { slug: 'gpt-6.1-sol', display_name: 'GPT-6.1 Sol', visibility: 'list' }] });
    },
    'POST /v1/responses': (req, res) => {
      if (!bearer(req.headers)) return json(res, 401, { detail: 'The signed identity was not accepted.' });
      const body = JSON.parse(req.body) as { store?: unknown; stream?: unknown; input?: { role?: string }[] };
      if (body.store !== false || body.stream !== true) return json(res, 400, { error: { code: 'subscription_sharing_unsupported_capability', message: 'Set store to false and stream to true.' } });
      if (body.input?.some((m) => m.role === 'system')) return json(res, 400, { error: { code: 'subscription_sharing_unsupported_capability', message: 'System messages are not accepted.' } });
      const text = replies.shift() ?? 'ok';
      const ev = (type: string, rest: Record<string, unknown> = {}) => ({ event: type, data: { type, ...rest } });
      sse(res, [ev('response.created', { response: { id: 'resp_1', status: 'in_progress' } }), ev('response.output_text.delta', { delta: text }), ev('response.completed', { response: { id: 'resp_1', status: 'completed' } })]);
    },
  });
  url = server.url;

  const opened: URLSearchParams[] = [];
  const landed: FakeChatGPT['landed'] = [];
  const openBrowser = async (address: string) => {
    const at = new URL(address);
    const q = at.searchParams;
    opened.push(q);
    const redirect = q.get('redirect_uri')!;
    const first = q.get('client_id') === 'dynamic_agent_client';
    const client = first ? ISSUED_CLIENT : q.get('client_id')!;
    const back = (params: Record<string, string>) => fetch(`${redirect}?${new URLSearchParams(params)}`).then(async (r) => void landed.push({ status: r.status, headers: r.headers, html: await r.text() }));
    // The browser is the person's: Trimates waits without blocking on it.
    setTimeout(async () => {
      if (options.answer === 'deny') return void (await back({ error: 'access_denied', error_description: 'The user declined.', state: q.get('state')! }));
      if (options.answer === 'no-code') return void (await back({ state: q.get('state')! }));
      if (options.answer === 'wrong-state-then-allow') await back({ code: 'stray', state: 'not-the-one' });
      const code = `code_${randomBytes(8).toString('hex')}`;
      pending.set(code, { challenge: q.get('code_challenge')!, redirect, nonce: q.get('nonce')!, client });
      await back({ code, state: q.get('state')!, scope: SCOPES, ...(first ? { client_id: ISSUED_CLIENT } : {}) });
    }, 10);
  };

  return {
    endpoints: { issuer: url, authorize: `${url}/api/accounts/authorize`, token: `${url}/api/accounts/oauth/token`, revoke: `${url}/api/accounts/oauth/revoke`, jwks: `${url}/.well-known/jwks.json`, api: `${url}/v1` },
    server,
    opened,
    openBrowser,
    landed,
    issued,
    current: () => ({ access, refresh }),
    expireAccess: () => {
      access = `expired-${access}`;
    },
    close: () => server.close(),
  };
}
