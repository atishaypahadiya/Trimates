import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error the VM's own program, plain JavaScript
import { accounts, fieldsIn, pairOf, person, seeded, send, tokenIn, valuesFor } from '../../vmrun/guest/accounts.mjs';

const open: Server[] = [];
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-seed-')));
afterAll(() => {
  open.forEach((s) => s.close());
  rmSync(dir, { recursive: true, force: true });
});

type Body = Record<string, unknown>;
type Said = { status: number; after?: string; json?: unknown; cookie?: string };
// An app with one shut route, whose sign-up and sign-in are given. sent: every request it got.
async function app(on: { at?: string; up?: (b: Body, users: Map<string, Body>) => Said; in?: (b: Body, users: Map<string, Body>) => Said; lets?: (q: IncomingMessage) => boolean }) {
  const users = new Map<string, Body>();
  const sent: string[] = [];
  const server = createServer((q, s) => {
    let text = '';
    q.on('data', (d) => (text += d));
    q.on('end', () => {
      sent.push(`${q.method} ${q.url} ${text}`);
      if (q.headers.origin) sent.push(`from ${q.headers.origin}`);
      const body = (text ? JSON.parse(text) : {}) as Body;
      const lets = on.lets ?? ((r) => r.headers.cookie === 'sid=good');
      const r: Said = q.url === `${on.at ?? ''}/ok` && on.at ? { status: 200, json: { ok: true } } : q.url === (on.at ? `${on.at}/sign-up/email` : '/register') && on.up ? on.up(body, users) : q.url === (on.at ? `${on.at}/sign-in/email` : '/login') && on.in ? on.in(body, users) : q.url === '/mine' ? { status: lets(q) ? 200 : 401 } : q.url === '/open' ? { status: 200 } : { status: 404 };
      s.writeHead(r.status, { 'content-type': 'application/json', ...(r.after ? { 'x-retry-after': r.after } : {}), ...(r.cookie ? { 'set-cookie': `${r.cookie}; Path=/; HttpOnly` } : {}) }).end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  open.push(server);
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, sent, users };
}
const keep = (b: Body, users: Map<string, Body>): Said => (users.set(String(b.email), b), { status: 201 });
const check = (b: Body, users: Map<string, Body>): Said => (users.get(String(b.email))?.password === b.password && b.password ? { status: 200, cookie: 'sid=good' } : { status: 401 });
const mounted = (at: string, on: Omit<Parameters<typeof app>[0], 'at'>) => app({ ...on, at });
const DOORS = { dir, signUp: ['/register'], signIn: ['/login'], asks: ['/open', '/mine'] };

describe('two accounts made in the copy', () => {
  it('are made through the app’s own sign-up, and say how Kerckhoffs signs in without a value', async () => {
    const a = await app({ up: keep, in: check });
    const got = await accounts({ url: a.url, ...DOORS });
    expect(got.said).toEqual({ format: 'trimates-accounts/1', shut: 1, people: 2, given: [], way: 'sign-up', probe: true });
    expect(got.live).toEqual({ signIn: { method: 'POST', path: '/login', body: { email: '{username}', password: '{password}' } }, accounts: { a: { username: 'KERCKHOFFS_LIVE_A_NAME', password: 'KERCKHOFFS_LIVE_A_PASSWORD' }, b: { username: 'KERCKHOFFS_LIVE_B_NAME', password: 'KERCKHOFFS_LIVE_B_PASSWORD' } } });
    expect([...a.users.keys()].sort()).toEqual([got.env.KERCKHOFFS_LIVE_A_NAME, got.env.KERCKHOFFS_LIVE_B_NAME].sort());
    expect([...a.users.keys()].every((e) => e.endsWith('@example.com'))).toBe(true);
    for (const v of Object.values(got.env)) expect(JSON.stringify([got.said, got.live])).not.toContain(v);
    expect(got.session).toEqual({ cookie: 'sid=good' });
    // An app holds an origin it is sent against its own address, often localhost in its settings.
    expect(a.sent.filter((s) => s.startsWith('from'))).toEqual([]);
  });

  it('are kept as a pair for the requests that write, without a second one who runs the place', () => {
    const two = [{ session: { cookie: 'sid=a' } }, { session: { cookie: 'sid=b' } }];
    expect(pairOf({ said: {}, two })).toEqual([{ cookie: 'sid=a' }, { cookie: 'sid=b' }]);
    expect(pairOf({ said: { rights: ['a'] }, two })).toHaveLength(2);
    for (const rights of [['b'], ['a', 'b']]) expect(pairOf({ said: { rights }, two })).toEqual([{ cookie: 'sid=a' }]);
    for (const none of [undefined, [], two.slice(0, 1)]) expect(pairOf({ said: {}, two: none })).toBeUndefined();
  });

  it('are given the fields the app asks for, and none it does not take', async () => {
    const wants = (b: Body): Said | undefined => {
      if ('name' in b) return { status: 400, json: { issues: [{ code: 'unrecognized_keys', keys: ['name'], path: [], message: 'Unrecognized key' }] } };
      const no = ['fullName', 'phone', 'confirmPassword', 'terms'].filter((f) => !(f in b));
      if (no.length) return { status: 422, json: { error: { fieldErrors: Object.fromEntries(no.map((f) => [f, ['Required']])) } } };
      return b.phone !== '5555550123' ? { status: 400, json: { errors: [{ path: ['body', 'phone'], message: 'Invalid' }] } } : b.confirmPassword !== b.password ? { status: 400 } : undefined;
    };
    const a = await app({ up: (b, u) => wants(b) ?? keep(b, u), in: check });
    expect((await accounts({ url: a.url, ...DOORS })).said).toMatchObject({ way: 'sign-up', people: 2 });
  });

  it('are tried with less, then with more, when the app says no and not to what', async () => {
    const only = (fields: string[]) => (b: Body, u: Map<string, Body>) => (Object.keys(b).sort().join() === fields.sort().join() ? keep(b, u) : { status: 400, json: { error: 'Nope' } });
    const less = await app({ up: only(['email', 'password']), in: check });
    expect((await accounts({ url: less.url, ...DOORS })).said).toMatchObject({ people: 2 });
    const more = await app({ up: (b, u) => ('username' in b && 'firstName' in b ? keep(b, u) : { status: 400 }), in: check });
    expect((await accounts({ url: more.url, ...DOORS })).said).toMatchObject({ people: 2 });
    const never = await app({ up: () => ({ status: 400 }), in: check });
    expect((await accounts({ url: never.url, ...DOORS })).said).toMatchObject({ people: 0, why: 'signing up at /register: it answered 400' });
    expect(never.sent.filter((s) => s.startsWith('POST')).length).toBeLessThanOrEqual(6);
  });

  describe('with a field the app looks up in a table of its own', () => {
    // Stands in for the copy's Postgres: one table, whose only row is there once the page was opened.
    const at = async (makes: boolean) => {
      const has = join(dir, `row-${String(Math.random()).slice(2)}`);
      const psql = `${has}.cjs`;
      writeFileSync(psql, `#!${process.execPath}
const q = require('fs').readFileSync(0, 'utf8');
const say = (x) => process.stdout.write(typeof x === 'string' ? x : JSON.stringify(x));
if (/current_setting/.test(q)) say('${'c'.repeat(32)}|127.0.0.1');
else if (/as schema, c\\.relname as table/.test(q)) say([{ schema: 'public', table: 'clients' }]);
else if (/c\\.oid::int/.test(q)) say([{ oid: 7 }]);
else if (/pg_attribute/.test(q)) say([{ name: 'id', type: 'integer', n: 1 }, { name: 'application_url', type: 'text', n: 2 }]);
else if (/"application_url"::text as v/.test(q)) say(require('fs').existsSync('${has}') ? [{ v: 'https://page.test' }] : []);
else say([]);
`, { mode: 0o755 });
      const users = new Map<string, Body>();
      const opened: string[] = [];
      const server = createServer((q, s) => {
        let text = '';
        q.on('data', (d) => (text += d));
        q.on('end', () => {
          const b = (text ? JSON.parse(text) : {}) as Body;
          const end = (status: number, json: object = {}, cookie?: string) => s.writeHead(status, { 'content-type': 'application/json', ...(cookie ? { 'set-cookie': cookie } : {}) }).end(JSON.stringify(json));
          if (q.url === '/') { opened.push('/'); if (makes) writeFileSync(has, ''); return end(200); }
          if (q.url === '/register') return b.client !== 'https://page.test' ? end(400, { error: 'This client does not exist' }) : (users.set(String(b.email), b), end(200));
          if (q.url === '/login') return users.get(String(b.email))?.password === b.password && b.password ? end(200, {}, `sid=${String(b.email)}`) : end(401);
          return end(q.url === '/open' || /^sid=/.test(q.headers.cookie ?? '') ? 200 : 401);
        });
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      open.push(server);
      const looked = [{ field: 'client', table: 'client', column: 'applicationUrl' }, { field: 'email', table: 'user', column: 'email' }];
      const database = 'postgresql://app:app@127.0.0.1:5432/app';
      return { users, opened, got: await accounts({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, ...DOORS, looked, database, env: {}, mark: 'c'.repeat(32), psql }) };
    };

    it('take its value from a row there, once the page was opened, and say which field it was', async () => {
      const { users, opened, got } = await at(true);
      expect(got.said).toMatchObject({ people: 2, way: 'sign-up', took: ['client'] });
      expect(opened).toEqual(['/']);
      expect([...users.values()].map((u) => u.client)).toEqual(['https://page.test', 'https://page.test']);
      expect(JSON.stringify(got.said)).not.toContain('page.test');
      expect(await got.join({ email: 'trimates-c@example.com', user: 'c', password: 'x' })).toEqual({ cookie: 'sid=trimates-c@example.com' });
    });

    it('say so where no row is there, and make no value up', async () => {
      const { users, got } = await at(false);
      expect(got.said).toMatchObject({ people: 0, why: 'signing up at /register: it answered 400, and its code looks client up in the table clients, where this copy has no row' });
      expect(got.said.took).toBeUndefined();
      expect(users.size).toBe(0);
    });
  });

  it('use a token where that is the session, and say to a brief only what a brief can say', async () => {
    const lets = (q: IncomingMessage) => q.headers.authorization === `Bearer ${'t'.repeat(30)}`;
    const at = (json: unknown) => app({ up: keep, in: (b, u) => ({ ...check(b, u), cookie: undefined, json }) as Said, lets });
    const top = await accounts({ url: (await at({ refreshToken: 'r'.repeat(30), accessToken: 't'.repeat(30) })).url, ...DOORS });
    expect([top.said.probe, top.live.signIn.token]).toEqual([true, 'accessToken']);
    const deep = await accounts({ url: (await at({ data: { token: 't'.repeat(30) } })).url, ...DOORS });
    expect([deep.said, deep.live, deep.session]).toEqual([expect.objectContaining({ people: 2, probe: true }), undefined, { bearer: 't'.repeat(30) }]);
    expect(Object.keys(deep.held)).toEqual(['KERCKHOFFS_LIVE_A_SESSION', 'KERCKHOFFS_LIVE_B_SESSION']);
  });

  it('are none when the app wants something from outside, or something nobody can make up, and it says which', async () => {
    const mail = await app({ up: keep, in: () => ({ status: 403, json: { message: 'Please verify your email first' } }) });
    expect((await accounts({ url: mail.url, ...DOORS })).said).toMatchObject({ people: 0, shut: 1, why: 'the app wants the account confirmed by a mail or a code first, and Trimates could not do that' });
    const code = await app({ up: () => ({ status: 400, json: { message: ["body must have required property 'inviteCode'"] } }), in: check });
    expect((await accounts({ url: code.url, ...DOORS })).said).toMatchObject({ people: 0, why: 'signing up at /register: it wants inviteCode, which Trimates does not make up' });
    // A sign-in that says yes and opens nothing is no sign-in.
    const hollow = await app({ up: keep, in: () => ({ status: 200, cookie: 'sid=bad' }) });
    expect((await accounts({ url: hollow.url, ...DOORS })).said).toMatchObject({ people: 0, why: expect.stringContaining('opened no route that wants a sign-in') });
    const free = await app({ up: keep, in: check });
    expect((await accounts({ url: free.url, ...DOORS, asks: ['/open'] })).said).toMatchObject({ shut: 0, people: 0 });
    expect(free.sent).toEqual(['GET /open ']);
  });

  it('are made where the sign-up keeps the person and then fails, as when its mail cannot go out', async () => {
    const a = await app({ up: (b, u) => (u.has(String(b.email)) ? { status: 400, json: { message: 'exists' } } : (keep(b, u), { status: 400, json: { message: 'the mail could not be sent' } })), in: check });
    expect((await accounts({ url: a.url, ...DOORS })).said).toMatchObject({ way: 'sign-up', people: 2, probe: true });
  });

  it('wait where the app says how long, and not for longer than a minute', async () => {
    let calls = 0;
    const soon = await app({ up: keep, in: (b, u) => (++calls === 2 ? { status: 429, after: '1' } : check(b, u)) });
    expect((await accounts({ url: soon.url, ...DOORS })).said).toMatchObject({ people: 2 });
    const late = await app({ up: keep, in: () => ({ status: 429, after: '900' }) });
    expect((await accounts({ url: late.url, ...DOORS })).said).toMatchObject({ people: 0, why: expect.stringContaining('it answered 429') });
  });

  it('use better-auth’s own routes, at the path where the running app has it', async () => {
    const at = (on: Parameters<typeof mounted>[1]) => mounted('/v1/auth', on);
    const got = await accounts({ url: (await at({ up: keep, in: check })).url, dir, asks: ['/mine'], betterAuth: ['/api/auth', '/v1/auth'], rest: 0 });
    expect(got.said).toMatchObject({ way: 'sign-up', people: 2, probe: true });
    expect(got.live.signIn).toEqual({ method: 'POST', path: '/v1/auth/sign-in/email', body: { email: '{username}', password: '{password}' } });
    const off = await at({ up: () => ({ status: 400, json: { code: 'EMAIL_PASSWORD_SIGN_UP_DISABLED', message: 'Email and password sign up is not enabled' } }), in: () => ({ status: 400, json: { code: 'EMAIL_PASSWORD_DISABLED', message: 'Email and password is not enabled' } }) });
    expect((await accounts({ url: off.url, dir, asks: ['/mine'], betterAuth: ['/v1/auth'], rest: 0 })).said).toMatchObject({ people: 0, why: "better-auth's sign-up with a mail and a password is off in this project" });
    const none = await app({});
    expect((await accounts({ url: none.url, dir, asks: ['/mine'], betterAuth: ['/api/auth'] })).said).toMatchObject({ people: 0 });
    expect(none.sent.filter((s) => s.startsWith('POST'))).toEqual([]);
  });

  it('are the seed’s where there is no sign-up, read from the project alone', async () => {
    writeFileSync(join(dir, 'seed.ts'), "const passwordHash = await hash('123456', 1);\nconst list = [{ email: 'admin@example.com' }, { email: 'one@example.com' }, { email: 'two@example.com' }];\n");
    const a = await app({ in: (b) => (['one@example.com', 'two@example.com', 'admin@example.com'].includes(String(b.email)) && b.password === '123456' ? { status: 200, cookie: 'sid=good' } : { status: 401 }) });
    const got = await accounts({ url: a.url, ...DOORS, signUp: [], seeds: ['seed.ts'] });
    expect(got.said).toMatchObject({ way: 'seed', people: 2, probe: true });
    expect(got.env).toMatchObject({ KERCKHOFFS_LIVE_A_NAME: 'one@example.com', KERCKHOFFS_LIVE_B_NAME: 'two@example.com' });
    expect(JSON.stringify([got.said, got.live])).not.toMatch(/123456|@example/);
    for (const seeds of [['../seed.ts'], [join(dir, 'seed.ts')], ['a/../../seed.ts'], ['gone.ts']]) expect((await accounts({ url: a.url, ...DOORS, signUp: [], seeds })).said).toMatchObject({ people: 0, why: 'the app has no route that signs up, as far as Trimates read' });
  });

  it('are asked for at no address but this machine’s, whatever a path says', async () => {
    for (const url of ['http://example.com', 'http://localhost:1', 'http://10.0.0.1:80']) await expect(send(url, { path: '/' })).rejects.toThrow('the app is not on this machine');
    const a = await app({});
    expect((await send(a.url, { path: '//example.com/x' })).status).toBe(404);
    expect(a.sent).toEqual(['GET //example.com/x ']);
  });
});

describe('what an answer says', () => {
  it('names the fields of the common ways to refuse a body', () => {
    expect(fieldsIn({ message: "body must have required property 'email'" }).need).toEqual(['email']);
    expect(fieldsIn({ message: ['password must be longer than or equal to 8 characters', 'property age should not exist'] })).toEqual({ need: ['password'], extra: ['age'] });
    expect(fieldsIn({ message: '[{"code":"invalid_type","path":["user_name"],"message":"Required"}]' }).need).toEqual(['user_name']);
    expect(fieldsIn({ error: { fieldErrors: { cpf: ['x'] } } }).need).toEqual(['cpf']);
    expect(fieldsIn({ error: { details: [{ path: '', message: 'Unrecognized key: "name"' }] } }).extra).toEqual(['name']);
    expect(fieldsIn({ message: "Unrecognized key(s) in object: 'name', 'nick'" }).extra).toEqual(['name', 'nick']);
    expect(fieldsIn('no').need).toEqual([]);
  });
  it('makes up no field it does not know, and no two people alike', () => {
    expect([valuesFor('inviteCode', person('a')), valuesFor('passport', person('a')), valuesFor('role', person('a'))]).toEqual([undefined, undefined, undefined]);
    expect(person('a')).not.toEqual(person('a'));
  });
  it('finds a session’s token and no other', () => {
    expect(tokenIn({ csrfToken: 'x'.repeat(30), refresh_token: 'x'.repeat(30), token: 'y'.repeat(30) })).toEqual({ field: 'token', value: 'y'.repeat(30) });
    expect([tokenIn({ token: 'short' }), tokenIn(undefined)]).toEqual([undefined, undefined]);
  });
  it('reads a sign-in from a seed only where both halves are written', () => {
    expect(seeded("email: 'a@example.com', password: await bcrypt.hash('pass word', 10)")).toEqual([]);
    expect(seeded("{ email: 'a@example.com', password: 'secret1' }")).toEqual([{ email: 'a@example.com', user: 'a@example.com', password: 'secret1' }]);
    expect(seeded("password: process.env.SEED_PASSWORD, email: 'a@example.com'")).toEqual([]);
  });
});

// A server of a few routes: each takes the body, the caller and the headers, and says what is answered.
type Route = (q: { body: Body; who: string | undefined; origin: string | undefined }) => Said;
async function serve(routes: Record<string, Route>) {
  const sent: string[] = [];
  const server = createServer((q, s) => {
    let text = '';
    q.on('data', (d) => (text += d));
    q.on('end', () => {
      sent.push(`${q.method} ${q.url}`);
      const who = /sid=([^;]+)/.exec(q.headers.cookie ?? '')?.[1] ?? /^Bearer (.+)$/.exec(q.headers.authorization ?? '')?.[1];
      const r = routes[`${q.method} ${q.url}`]?.({ body: (text ? JSON.parse(text) : {}) as Body, who, origin: q.headers.origin }) ?? { status: 404 };
      s.writeHead(r.status, { 'content-type': 'application/json', ...(r.cookie ? { 'set-cookie': `${r.cookie}; Path=/` } : {}) }).end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  open.push(server);
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, sent };
}
const mine = (on: Set<string | undefined>): Route => ({ who }) => (on.has(who) ? { status: 200, json: [] } : { status: 401 });

describe('two accounts, where the app has no plain sign-up', () => {
  it("are made at the sign-up a better-auth plugin adds, with the app's own origin where it asks for one", async () => {
    const users = new Map<string, unknown>();
    const on = new Set<string | undefined>();
    const wants = 'http://localhost:9999';
    const app = await serve({
      'GET /api/auth/ok': () => ({ status: 200, json: { ok: true } }),
      'POST /api/auth/sign-up/email': () => ({ status: 400, json: { code: 'EMAIL_PASSWORD_SIGN_UP_DISABLED' } }),
      'POST /api/auth/house/register': ({ body, origin }) => (origin !== wants ? { status: 403, json: { code: 'BAD_ORIGIN' } } : (users.set(String(body.email), body.password), { status: 200, json: { ok: true } })),
      'POST /api/auth/sign-in/email': ({ body }) => (users.has(String(body.email)) && users.get(String(body.email)) === body.password ? (on.add(`s${body.email}`), { status: 200, cookie: `sid=s${body.email}` }) : { status: 401 }),
      'GET /mine': mine(on),
    });
    const o = { url: app.url, dir, asks: ['/mine'], betterAuth: ['/api/auth'], authSignUps: ['/house/register'], rest: 0 };
    const got = await accounts({ ...o, origins: ['http://127.0.0.1:1', wants] });
    expect(got.said).toMatchObject({ people: 2, way: 'sign-up', probe: true });
    expect((await accounts({ ...o, origins: [] })).said).toMatchObject({ people: 0 });
  });

  const house = async (made: (b: Body) => Said | undefined = () => undefined) => {
    const users = new Map<string, unknown>([['trimates@example.invalid', 'first-password-1']]);
    const on = new Set<string | undefined>();
    const who = (s: string | undefined) => s?.slice(1);
    const app = await serve({
      'POST /api/login': ({ body }) => (users.has(String(body.email)) && users.get(String(body.email)) === body.password ? (on.add(`s${body.email}`), { status: 200, cookie: `sid=s${body.email}` }) : { status: 401 }),
      'POST /api/users': ({ body, who: w }) => (who(w) !== 'trimates@example.invalid' ? { status: 401 } : made(body) ?? (users.set(String(body.email), body.password), { status: 201, json: { id: users.size } })),
      'GET /mine': mine(on),
    });
    return { app, users, o: { url: app.url, dir, signUp: ['/api/users'], signIn: ['/api/login'], asks: ['/mine'], makes: ['/api/users'], admin: { email: 'FIRST_EMAIL', password: 'FIRST_PASSWORD' }, env: { FIRST_EMAIL: 'trimates@example.invalid', FIRST_PASSWORD: 'first-password-1' } } };
  };

  it('are made by the first administrator, who is neither of the two, and so is one more', async () => {
    const { users, o } = await house();
    const got = await accounts(o);
    expect(got.said).toEqual({ format: 'trimates-accounts/1', shut: 1, people: 2, given: [], way: 'admin', probe: true });
    expect(got.two.map((x: { p: { email: string } }) => x.p.email)).not.toContain('trimates@example.invalid');
    expect(users.size).toBe(3);
    const more = await got.join(person('c'));
    expect(more?.cookie).toMatch(/^sid=strimates-c/);
    expect(JSON.stringify(got.said)).not.toContain('first-password');
  });

  it("are made by the administrator of the project's own command, run once, whose end is told and who is asked only for counting", async () => {
    const { o } = await house();
    const by = { dir: '', run: 'node make.js', said: 'node make.js' };
    const ran = (exit: number) => accounts({ ...o, admin: { ...o.admin, by, ran: exit } });
    const got = await ran(0);
    expect(got.said).toMatchObject({ people: 2, way: 'admin', own: { exit: 0, in: true } });
    expect(got.chief).toEqual({ cookie: 'sid=strimates@example.invalid' });
    expect(got.two.map((x: { session: object }) => x.session)).not.toContainEqual(got.chief);
    const not = await ran(1);
    expect(not.said).toMatchObject({ people: 0, own: { exit: 1, in: false } });
    expect(not).not.toHaveProperty('chief');
    expect(JSON.stringify(got.live)).not.toContain('sid=');
  });

  it('are the administrator alone where that one can make nobody, which is said and gives Kerckhoffs no pair', async () => {
    const { o } = await house(() => ({ status: 400, json: { errors: { department: ['is required'] } } }));
    const got = await accounts(o);
    expect(got.said).toMatchObject({ people: 1, way: 'admin', rights: ['a'], probe: false });
    expect(got.live).toBeUndefined();
    expect(got.join).toBeUndefined();
    expect((await accounts({ ...o, env: {} })).said).toMatchObject({ people: 0 });
  });

  it('are strangers the app gives a token to at once, each one of their own', async () => {
    const on = new Set<string | undefined>();
    let n = 0;
    const app = await serve({
      'POST /api/user': () => { const t = `opens-the-door-${++n}`; on.add(t); return { status: 201, json: { accessToken: `is-a-password-${n}`, authToken: t } }; },
      'GET /mine': mine(on),
    });
    const got = await accounts({ url: app.url, dir, signUp: ['/api/user'], asks: ['/mine'] });
    expect(got.said).toMatchObject({ people: 2, way: 'sign-up', probe: true });
    expect(got.two[0].session).not.toEqual(got.two[1].session);
    expect(got.live.signIn).toEqual({ method: 'POST', path: '/api/user', body: {}, token: 'authToken' });
    // The same one twice is no two people.
    const one = await serve({ 'POST /api/user': () => ({ status: 200, json: { token: 'the-only-session-there-is' } }), 'GET /mine': mine(new Set(['the-only-session-there-is'])) });
    expect((await accounts({ url: one.url, dir, signUp: ['/api/user'], asks: ['/mine'] })).said).toMatchObject({ people: 1, probe: false });
  });

  it('are not the first one, whom the app lets run the place, where it makes a third', async () => {
    const on = new Set<string | undefined>();
    let n = 0;
    const strangers = (most: number) => ({
      'POST /api/user': ({ body }: { body: Body }) => { if (Object.keys(body).length) return { status: 400 }; if (n >= most) return { status: 403 }; const t = `opens-the-door-${++n}`; on.add(t); return { status: 201, json: { role: n === 1 ? 'ADMIN' : 'USER', authToken: t } }; },
      'GET /mine': mine(on),
    });
    const o = { dir, signUp: ['/api/user'], asks: ['/mine'] };
    const got = await accounts({ url: (await serve(strangers(3))).url, ...o });
    expect(got.said).toEqual({ format: 'trimates-accounts/1', shut: 1, people: 2, given: [], way: 'sign-up', probe: true });
    expect(got.two.map((t: { session: { bearer: string } }) => t.session.bearer)).toEqual(['opens-the-door-2', 'opens-the-door-3']);
    n = 0;
    expect((await accounts({ url: (await serve(strangers(2))).url, ...o })).said).toMatchObject({ people: 2, rights: ['a'], probe: false });

    const users = new Map<string, unknown>();
    const app = await serve({
      'POST /register': ({ body }) => (users.set(String(body.email), body.password), { status: 201 }),
      'POST /login': ({ body }) => (users.get(String(body.email)) === body.password && body.password ? (on.add(`s${body.email}`), { status: 200, cookie: `sid=s${body.email}`, json: { user: { isAdmin: [...users.keys()][0] === body.email } } }) : { status: 401 }),
      'GET /mine': mine(on),
    });
    const two = await accounts({ url: app.url, ...DOORS, asks: ['/mine'] });
    expect(two.said.rights).toBeUndefined();
    expect(two.two.map((t: { p: { email: string } }) => t.p.email)).not.toContain([...users.keys()][0]);
    expect(users.size).toBe(3);
  });

  it('are the seed’s where its addresses are in one file and the password in another, and no words are mixed otherwise', async () => {
    writeFileSync(join(dir, 'users.ts'), "export const users = [{ email: 'admin@house.example', password: '' }, { email: 'one@house.example', password: '' }, { email: 'two@house.example', password: '' }];\n");
    writeFileSync(join(dir, 'main.ts'), 'for (const u of users) u.password = await hashPassword("test1234");\n');
    writeFileSync(join(dir, 'both.ts'), "const own = { email: 'own@house.example', password: 'own-word-1' };\n");
    const tried: string[] = [];
    const app = await serve({
      'POST /login': ({ body }) => (body.email && tried.push(`${body.email} ${body.password}`), body.password === 'test1234' ? { status: 200, cookie: `sid=${body.email}` } : { status: 401 }),
      'GET /mine': mine(new Set(['admin@house.example', 'one@house.example', 'two@house.example'])),
    });
    const o = { url: app.url, dir, signIn: ['/login'], asks: ['/mine'] };
    expect((await accounts({ ...o, seeds: ['users.ts', 'main.ts'] })).said).toMatchObject({ people: 2, way: 'seed' });
    expect(tried.join()).not.toContain('admin@');
    tried.length = 0;
    expect((await accounts({ ...o, seeds: ['users.ts', 'main.ts', 'both.ts'] })).said).toMatchObject({ people: 0 });
    expect(new Set(tried)).toEqual(new Set(['own@house.example own-word-1']));
  });
});
