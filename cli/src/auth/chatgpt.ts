// Sign in with ChatGPT, OpenAI's program for apps that use a person's ChatGPT plan
// (developers.openai.com/siwc/token-sharing-open-source, read 2026-12-18). Trimates is open source and
// runs locally, which the program admits without an application. The flow is OAuth 2.0 with PKCE on a
// loopback address; the first sign-in registers this install as its own client. Trimates has its own
// client and its own tokens: it never reads another app's sign-in, such as Codex's.
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BrainError } from '../brain/brain.js';
import { ResponsesBrain } from '../brain/responses.js';
import type { ConfigStore } from '../config/store.js';
import type { KeyStore } from '../keys/keys.js';
import { keepSecret } from '../term/errors.js';
import { SIGN_IN_HEADERS, signInPage, type SignInPage } from './sign-in-page.js';

export type ChatGPTEndpoints = { issuer: string; authorize: string; token: string; revoke: string; jwks: string; api: string };

// From https://auth.openai.com/.well-known/openid-configuration and the inference page.
export const CHATGPT: ChatGPTEndpoints = {
  issuer: 'https://auth.openai.com',
  authorize: 'https://auth.openai.com/api/accounts/authorize',
  token: 'https://auth.openai.com/api/accounts/oauth/token',
  revoke: 'https://auth.openai.com/api/accounts/oauth/revoke',
  jwks: 'https://auth.openai.com/.well-known/jwks.json',
  api: 'https://api.openai.com/v1',
};

export const MANAGE_USAGE = 'https://chatgpt.com/settings/usage';
const RESOURCE = 'https://api.openai.com/v1';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
// Only for the first sign-in: the callback names the client this install becomes, and that is used from then on.
const FIRST_SIGN_IN = 'dynamic_agent_client';
const CALLBACK = '/auth/callback';
// The program asks for at least ten minutes before a sign-in is given up.
const SIGN_IN_MS = 10 * 60_000;
// Renewed this long before it runs out, so a request never leaves with a token about to expire.
const RENEW_EARLY_MS = 2 * 60_000;
// The refresh errors after which only a new sign-in helps (the program's errors-and-recovery page).
const SIGNED_OUT = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused', 'invalid_client']);

export type Credential = { clientId: string; accessToken: string; refreshToken: string; idToken: string; expiresAt: number; scope: string; subject: string; email?: string };

export class SignInError extends Error {
  constructor(
    readonly reason: 'denied' | 'timeout' | 'cancelled' | 'refused' | 'network',
    message: string,
  ) {
    super(message);
    this.name = 'SignInError';
  }
}

// This install's identity with ChatGPT: a host ID made once, and the client the first sign-in registered.
export function registration(config: ConfigStore): { hostId: string; clientId?: string } {
  const now = config.read();
  if (now.chatgpt?.hostId) return now.chatgpt;
  const chatgpt = { hostId: `urn:uuid:${randomUUID()}` };
  config.write({ ...now, chatgpt });
  return chatgpt;
}

export function savedCredential(keys: KeyStore): Credential | undefined {
  const raw = keys.get('chatgpt');
  if (!raw) return undefined;
  try {
    const c = JSON.parse(raw) as Credential;
    if (typeof c.accessToken !== 'string' || typeof c.refreshToken !== 'string' || typeof c.clientId !== 'string') return undefined;
    keepSecrets(c);
    return c;
  } catch {
    return undefined;
  }
}

function keepSecrets(c: Credential) {
  for (const s of [c.accessToken, c.refreshToken, c.idToken]) keepSecret(s);
}

const base64url = (bytes: Buffer) => bytes.toString('base64url');

export type SignIn = { url: string; done: Promise<Credential> };

// Starts the loopback listener first, then gives the address to open; done settles once ChatGPT
// sends the browser back, or the sign-in is given up.
export async function startSignIn(options: {
  endpoints: ChatGPTEndpoints;
  config: ConfigStore;
  signal: AbortSignal;
  now?: () => number;
  timeoutMs?: number;
}): Promise<SignIn> {
  const { endpoints, config, signal, now = Date.now, timeoutMs = SIGN_IN_MS } = options;
  const reg = registration(config);
  const verifier = base64url(randomBytes(32));
  const state = base64url(randomBytes(16));
  const nonce = base64url(randomBytes(16));

  // Says in the browser how the sign-in ended, and resolves once that page has been sent.
  type Reply = (kind: SignInPage) => Promise<void>;
  type Answer = { ok: true; code: string; clientId: string; reply: Reply } | { ok: false; error: SignInError; sent?: Promise<void> };
  let finish!: (result: Answer) => void;
  const callback = new Promise<Answer>((resolve) => (finish = resolve));
  // How the sign-in ended in the browser, once known: a tab reloaded while it was being decided is shown
  // the same page, and every page sent is waited for before the port closes.
  let answered = false;
  let ended!: (page: [number, SignInPage]) => void;
  const final = new Promise<[number, SignInPage]>((resolve) => (ended = resolve));
  const sends: Promise<void>[] = [];

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    // Also resolves if the browser has gone, so a closed tab never holds up the sign-in.
    const page = (status: number, kind: SignInPage) => {
      const sent = new Promise<void>((resolve) => {
        if (res.destroyed) return resolve();
        res.once('close', resolve);
        res.writeHead(status, { ...SIGN_IN_HEADERS, connection: 'close' });
        res.end(signInPage(kind));
      });
      sends.push(sent);
      return sent;
    };
    const decided = (status: number, kind: SignInPage) => (ended([status, kind]), page(status, kind));
    if (url.pathname !== CALLBACK) return void page(404, 'missing');
    // Anything else on this machine could call the port: only the answer to this sign-in counts.
    if (url.searchParams.get('state') !== state) return void page(400, 'mismatch');
    if (answered) return void final.then(([status, kind]) => page(status, kind));
    answered = true;
    const error = url.searchParams.get('error');
    if (error) {
      const sent = decided(200, 'stopped');
      return finish({ ok: false, error: new SignInError(error === 'access_denied' ? 'denied' : 'refused', url.searchParams.get('error_description') ?? error), sent });
    }
    const code = url.searchParams.get('code');
    const issued = url.searchParams.get('client_id');
    // A sign-in for a saved client must come back for that client, never another.
    const clientId = reg.clientId ?? issued;
    if (!code || !clientId || clientId === FIRST_SIGN_IN || (reg.clientId && issued && issued !== reg.clientId)) {
      const sent = decided(400, 'unusable');
      return finish({ ok: false, error: new SignInError('refused', 'ChatGPT sent back an answer without a usable code or client.'), sent });
    }
    // The browser waits: only the exchange below decides whether anyone is signed in.
    finish({ ok: true, code, clientId, reply: (kind) => decided(kind === 'done' ? 200 : kind === 'stopped' ? 200 : 502, kind) });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  // The program's redirect is the loopback address with a port of our choosing, never localhost.
  const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}${CALLBACK}`;

  const params = new URLSearchParams({
    client_id: reg.clientId ?? FIRST_SIGN_IN,
    ...(reg.clientId ? {} : { agent_name_hint: 'Trimates' }),
    ext_agent_host_id: reg.hostId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: SCOPES,
    resource: RESOURCE,
    state,
    nonce,
    code_challenge: base64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
  });

  const done = (async () => {
    const timer = setTimeout(() => finish({ ok: false, error: new SignInError('timeout', 'The sign-in was not finished in ten minutes.') }), timeoutMs);
    const cancelled = () => new SignInError('cancelled', 'The sign-in was cancelled.');
    const stop = () => finish({ ok: false, error: cancelled() });
    signal.addEventListener('abort', stop);
    // Esc after the browser came back ends the exchange too, so no one is signed in after saying stop.
    const unlessStopped = <T>(work: Promise<T>) =>
      Promise.race([work, new Promise<never>((_, reject) => (signal.aborted ? reject(cancelled()) : signal.addEventListener('abort', () => reject(cancelled()), { once: true })))]);
    try {
      const answer = await callback;
      if (!answer.ok) {
        await answer.sent;
        throw answer.error;
      }
      // Saved before the exchange: the code can fail after the registration has succeeded.
      if (!reg.clientId) config.write({ ...config.read(), chatgpt: { ...reg, clientId: answer.clientId } });
      try {
        const tokens = await unlessStopped(tokenRequest(endpoints, { grant_type: 'authorization_code', client_id: answer.clientId, code: answer.code, code_verifier: verifier, redirect_uri: redirectUri, resource: RESOURCE }, signal));
        const credential = await unlessStopped(credentialFrom(tokens, answer.clientId, { endpoints, nonce, now }));
        await answer.reply('done');
        return credential;
      } catch (error) {
        await answer.reply(signal.aborted ? 'stopped' : 'failed');
        throw signal.aborted ? cancelled() : error;
      }
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      server.close();
      // A page still on its way gets a moment to arrive; then nothing holds the port.
      await Promise.race([Promise.all(sends), new Promise((resolve) => setTimeout(resolve, 2000).unref())]);
      server.closeAllConnections();
    }
  })();
  return { url: `${endpoints.authorize}?${params}`, done };
}

type TokenAnswer = { access_token?: unknown; refresh_token?: unknown; id_token?: unknown; expires_in?: unknown; scope?: unknown };

async function tokenRequest(endpoints: ChatGPTEndpoints, form: Record<string, string>, stop?: AbortSignal): Promise<TokenAnswer> {
  let res: Response;
  try {
    res = await fetch(endpoints.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(form), signal: stop ? AbortSignal.any([stop, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) });
  } catch (error) {
    throw new SignInError('network', `Trimates could not reach ChatGPT: ${(error as Error).message}`);
  }
  const body = (await res.json().catch(() => ({}))) as TokenAnswer & { error?: unknown; error_description?: unknown };
  if (!res.ok) {
    const code = typeof body.error === 'string' ? body.error : `HTTP ${res.status}`;
    const error = new SignInError(res.status >= 500 ? 'network' : 'refused', typeof body.error_description === 'string' ? body.error_description : code);
    throw Object.assign(error, { code });
  }
  return body;
}

async function credentialFrom(tokens: TokenAnswer, clientId: string, check: { endpoints: ChatGPTEndpoints; nonce?: string; now: () => number; previous?: Credential }): Promise<Credential> {
  const { access_token, refresh_token, id_token, expires_in, scope } = tokens;
  const idToken = typeof id_token === 'string' ? id_token : check.previous?.idToken;
  if (typeof access_token !== 'string' || !idToken) throw new SignInError('refused', 'ChatGPT did not send the tokens Trimates asked for.');
  const granted = typeof scope === 'string' ? scope : (check.previous?.scope ?? '');
  // An identity alone is not leave to use the plan: the grant itself must include plan use.
  if (!granted.split(' ').includes(PLAN_SCOPE)) throw new SignInError('refused', 'ChatGPT signed you in but did not allow Trimates to use your plan.');
  const claims = typeof id_token === 'string' ? await verifyIdToken(id_token, { ...check.endpoints, clientId, now: check.now(), ...(check.nonce ? { nonce: check.nonce } : {}) }) : { sub: check.previous!.subject, email: check.previous?.email };
  const credential: Credential = {
    clientId,
    accessToken: access_token,
    // Each refresh hands back a new refresh token and the old one stops working.
    refreshToken: typeof refresh_token === 'string' ? refresh_token : (check.previous?.refreshToken ?? ''),
    idToken,
    expiresAt: check.now() + (typeof expires_in === 'number' ? expires_in : 3600) * 1000,
    scope: granted,
    subject: claims.sub,
    ...(claims.email ? { email: claims.email } : {}),
  };
  if (!credential.refreshToken) throw new SignInError('refused', 'ChatGPT did not send a refresh token, so the sign-in would end within the hour.');
  keepSecrets(credential);
  return credential;
}

// The ID token says who signed in; its signature, issuer, audience, expiry and nonce are all checked.
async function verifyIdToken(token: string, check: { issuer: string; jwks: string; clientId: string; now: number; nonce?: string }): Promise<{ sub: string; email?: string }> {
  const fail = (why: string) => new SignInError('refused', `ChatGPT's identity token did not check out: ${why}.`);
  const [head, body, signature] = token.split('.');
  if (!head || !body || !signature) throw fail('not a token');
  const header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8')) as { alg?: string; kid?: string };
  if (header.alg !== 'RS256') throw fail(`unexpected algorithm ${String(header.alg)}`);
  let keys: { kid?: string }[];
  try {
    const res = await fetch(check.jwks, { signal: AbortSignal.timeout(30_000) });
    keys = ((await res.json()) as { keys?: { kid?: string }[] }).keys ?? [];
  } catch (error) {
    throw new SignInError('network', `Trimates could not fetch ChatGPT's signing keys: ${(error as Error).message}`);
  }
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw fail('signed with an unknown key');
  const valid = verify('RSA-SHA256', Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk as never, format: 'jwk' }), Buffer.from(signature, 'base64url'));
  if (!valid) throw fail('the signature is wrong');
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { iss?: string; aud?: string | string[]; exp?: number; nonce?: string; sub?: string; email?: string };
  if (claims.iss !== check.issuer) throw fail('issued by someone else');
  if (!(Array.isArray(claims.aud) ? claims.aud : [claims.aud]).includes(check.clientId)) throw fail('issued for another app');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= check.now) throw fail('expired');
  if (check.nonce !== undefined && claims.nonce !== check.nonce) throw fail('from another sign-in');
  if (typeof claims.sub !== 'string') throw fail('no account in it');
  return { sub: claims.sub, ...(typeof claims.email === 'string' ? { email: claims.email } : {}) };
}

// The signed-in account's access token, renewed before it runs out. Renewals are one at a time, and
// the Keychain is read first: another Trimates may already have renewed it, and a refresh token works once.
export class ChatGPTSession {
  private renewing: Promise<Credential> | undefined;

  constructor(
    private credential: Credential,
    private readonly deps: { endpoints: ChatGPTEndpoints; keys: KeyStore; now?: () => number },
  ) {}

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  async token(): Promise<string> {
    if (this.credential.expiresAt - RENEW_EARLY_MS > this.now()) return this.credential.accessToken;
    const stored = savedCredential(this.deps.keys);
    if (stored && stored.expiresAt > this.credential.expiresAt) this.credential = stored;
    if (this.credential.expiresAt - RENEW_EARLY_MS > this.now()) return this.credential.accessToken;
    this.renewing ??= this.renew().finally(() => (this.renewing = undefined));
    this.credential = await this.renewing;
    return this.credential.accessToken;
  }

  private async renew(): Promise<Credential> {
    const c = this.credential;
    try {
      const tokens = await tokenRequest(this.deps.endpoints, { grant_type: 'refresh_token', client_id: c.clientId, refresh_token: c.refreshToken, resource: RESOURCE });
      const next = await credentialFrom(tokens, c.clientId, { endpoints: this.deps.endpoints, now: () => this.now(), previous: c });
      this.deps.keys.set('chatgpt', JSON.stringify(next));
      return next;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code && SIGNED_OUT.has(code)) {
        this.deps.keys.delete('chatgpt');
        throw new BrainError('auth', 'The ChatGPT sign-in has ended.', 'Start Trimates again to sign in with ChatGPT.');
      }
      throw new BrainError('network', (error as Error).message);
    }
  }
}

// Sign-out wait for the revocation at most this long: offline, the sign-in is still removed here.
export const REVOKE_MS = 5000;

// Asks OpenAI to end the sign-in (RFC 7009): revoking the refresh token ends the access tokens made from it.
// Best effort: true when OpenAI said yes. It never throws, and nothing it says can carry a token.
export async function revoke(credential: Credential, endpoints: ChatGPTEndpoints, timeoutMs = REVOKE_MS): Promise<boolean> {
  try {
    const res = await fetch(endpoints.revoke, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ token: credential.refreshToken, token_type_hint: 'refresh_token', client_id: credential.clientId }).toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

export function chatgptBrain(model: string, session: ChatGPTSession, endpoints: ChatGPTEndpoints): ResponsesBrain {
  // No retries of its own: the program's examples turn them off, and its errors say when to retry.
  return new ResponsesBrain({ provider: 'chatgpt', model, baseURL: endpoints.api, apiKey: () => session.token(), modelList: 'chatgpt', maxRetries: 0 });
}
