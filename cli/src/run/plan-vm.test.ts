import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error the VM's own program, plain JavaScript
import { bcrypt } from '../../vmrun/guest/hashes.mjs';
// @ts-expect-error the VM's own program, plain JavaScript
import { build, checkPlan, copyOf, peopleOf, runPlans, send, socketOf } from '../../vmrun/guest/plan.mjs';

type Step = Record<string, unknown>;
type Part = { kind: string; steps: Step[]; ask: Record<string, unknown> };
type Seen = { state: string; kind?: string; why?: string; facts?: Record<string, unknown>; sent: { send: string; status: number }[] };

const open: Server[] = [];
afterAll(() => open.forEach((s) => s.close()));
// The app stopped, where it still runs, and started on the port it had.
const again = (server: Server, forget = () => {}) => {
  const { port } = server.address() as { port: number };
  return async () => {
    if (server.listening) await new Promise<void>((done) => (server.close(() => done()), server.closeAllConnections()));
    forget();
    await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
    return { state: 'up' };
  };
};
async function listen(answer: (q: IncomingMessage, s: ServerResponse, body: Record<string, unknown>) => void) {
  const got: { method: string; url: string; headers: IncomingMessage['headers']; body: string }[] = [];
  const server = createServer((q, s) => {
    let text = '';
    q.on('data', (d) => (text += d));
    q.on('end', () => {
      got.push({ method: q.method!, url: q.url!, headers: q.headers, body: text });
      let body = {};
      try {
        body = JSON.parse(text);
      } catch {}
      answer(q, s, body);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  open.push(server);
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, got, server };
}

const ROUTES = ['POST /login', 'POST /register', 'POST /notes', 'GET /notes', 'GET /notes/:id', 'PATCH /notes/:id', 'DELETE /notes/:id', 'GET /notes/:id/export', 'GET /me', 'PATCH /me', 'PUT /password', 'POST /leave', 'GET /admin', 'GET /seller'];
const PEOPLE = { signUp: { send: 'POST /register', json: { email: '{me.email}', password: '{me.password}' } }, signIn: { send: 'POST /login', json: { email: '{me.email}', password: '{me.password}' } } };

// Notes with accounts. Each switch turns off one thing a safe app does.
type Holes = { read?: boolean; change?: boolean; shared?: boolean; tells?: boolean; noLimit?: boolean; crash?: boolean; hash?: boolean; field?: boolean; address?: boolean; broken?: boolean; open?: boolean; under?: boolean; again?: boolean; stack?: boolean; roles?: boolean };
async function notes(holes: Holes = {}) {
  const users = new Map<string, string>();
  const rows: { id: number; by: string; text: string }[] = [];
  const wrong = new Map<string, number>();
  const roles = new Map<string, string>();
  const app = await listen((q, s, b) => {
    const say = (status: number, json: unknown = {}, more = {}) => s.writeHead(status, { 'content-type': 'application/json', ...more }).end(JSON.stringify(json));
    const [path] = q.url!.split('?');
    const me = /sid=(\S+)/.exec(q.headers.cookie ?? '')?.[1];
    if (path === '/register') return users.set(String(b.email), String(b.password)), say(201);
    if (path === '/login') {
      const who = String(b.email);
      const key = holes.address ? 'all' : who;
      if (!holes.noLimit && (wrong.get(key) ?? 0) >= 10) return say(429);
      if (users.get(who) === b.password) return say(200, {}, { 'set-cookie': `sid=${who}; Path=/` });
      wrong.set(key, (wrong.get(key) ?? 0) + 1);
      return holes.tells && !users.has(who) ? say(401, { error: 'no such account' }) : say(401, { error: 'wrong mail or password' });
    }
    if (path === '/') return say(200);
    if (holes.open && q.method === 'GET' && path!.startsWith('/notes/')) return say(200, rows.find((r) => String(r.id) === path!.split('/')[2]));
    if (!me) return say(401);
    if (path === '/password') return users.set(me, String(b.password)), say(200);
    if (path === '/leave') return users.delete(me), say(200);
    if (path === '/me' && q.method === 'PATCH') return roles.set(me, String(b.role)), say(200);
    if (path === '/seller' || path === '/admin') return say(roles.get(me) === path.slice(1) ? 200 : 403);
    if (path === '/me' && holes.roles) return say(200, { role: roles.get(me) });
    if (path === '/me' && holes.stack) return say(500, { error: 'Error: x\n    at run (/srv/app/server.js:3:9)' });
    if (path === '/me') return say(200, { email: me, ...(holes.hash ? { password: bcrypt(users.get(me), `$2b$04$${'a'.repeat(21)}e`) } : {}) });
    if (path === '/notes' && q.method === 'POST') {
      if (typeof b.text !== 'string') return holes.crash ? (app.server.close(), app.server.closeAllConnections()) : say(400);
      rows.push({ id: rows.length + 1, by: me, text: holes.field ? '' : b.text });
      return say(201, { id: rows.length });
    }
    if (path === '/notes') return say(200, rows.filter((r) => holes.shared || r.by === me));
    const row = rows.find((r) => String(r.id) === path!.split('/')[2]);
    if (row && path!.endsWith('/export')) return row.by === me || holes.under ? say(200, row) : say(403);
    if (!row || holes.broken) return say(holes.broken && row?.by !== me ? 500 : row ? 200 : 404, row);
    const reads = q.method === 'GET';
    if (row.by !== me && !holes.shared && !(reads ? holes.read : holes.change)) return say(404);
    if (q.method === 'PATCH') row.text = String(b.text);
    if (q.method === 'DELETE') rows.splice(rows.indexOf(row), 1);
    return say(200, row);
  });
  return app;
}

const plan = (...parts: Part[]) => ({ id: 'c1', claim: 'a claim', people: PEOPLE, parts });
const made = { id: 'made', by: 'A', send: 'POST /notes', json: { text: '{mark}' }, keep: { note: '/id' } };
const own = { id: 'own', by: 'A', send: 'GET /notes/{note}' };
const list = { id: 'list', by: 'B', send: 'GET /notes' };
const READS: Part = { kind: 'reaches', steps: [made, own, { id: 'other', by: 'B', send: 'GET /notes/{note}' }, list], ask: { own: 'own', other: 'other', line: 'list' } };
const CHANGES: Part = { kind: 'reaches', steps: [made, own, { id: 'other', by: 'B', send: 'PATCH /notes/{note}', json: { text: '{mark2}' } }, list], ask: { own: 'own', other: 'other', line: 'list' } };
const signIn = (id: string, email: string, password: string) => ({ id, by: 'nobody', send: 'POST /login', json: { email, password } });
const TELLS: Part = { kind: 'tells', steps: [signIn('known', '{A.email}', '{wrong}'), signIn('unknown', '{none.email}', '{wrong}'), signIn('right', '{A.email}', '{A.password}')], ask: { known: 'known', unknown: 'unknown', right: 'right' } };
const LIMIT: Part = { kind: 'limit', steps: [signIn('wrong', '{A.email}', '{wrong}'), signIn('right', '{A.email}', '{A.password}')], ask: { wrong: 'wrong', right: 'right', want: 'none' } };
const UNDER: Part = { kind: 'reaches', steps: [made, own, { id: 'other', by: 'B', send: 'GET /notes/{note}/export' }], ask: { own: 'own', other: 'other' } };
const LOCKS: Part = { kind: 'limit', steps: [...LIMIT.steps, signIn('second', '{B.email}', '{B.password}')], ask: { ...LIMIT.ask, want: 'locks', other: 'second' } };
const BREAKS: Part = { kind: 'breaks', steps: [{ ...made, id: 'plain' }, { id: 'odd', by: 'A', send: 'POST /notes', json: { text: { a: 1 } } }, { id: 'still', by: 'nobody', send: 'GET /' }], ask: { plain: 'plain', odd: 'odd', still: 'still' } };
const SHOWS: Part = { kind: 'shows', steps: [{ id: 'me', by: 'A', send: 'GET /me' }], ask: { step: 'me', field: '/password' } };
const KEEPS: Part = { kind: 'keeps', steps: [made, own], ask: { read: 'own', at: '/text', want: '' } };

async function tried(part: Part, holes?: Holes, copy = {}, who = {}): Promise<Seen> {
  const app = await notes(holes);
  const p = plan(part);
  expect(checkPlan(p, ROUTES)).toBeUndefined();
  const people = await peopleOf(app.url, PEOPLE);
  return (await runPlans([p], copyOf({ url: app.url, people: { ...people, ...who }, watchMs: 300, downMs: 300, laterMs: 30, procs: () => ['1:1'], second: '127.0.0.1', apart: () => true, restart: again(app.server), ...copy })))[0].parts[0];
}

describe('an app that stopped answering', () => {
  // Shut to everybody, or as one that bans whoever sent it: from one address alone the two look the same.
  const hung = async (copy: object) => {
    let shut = false;
    const app = await listen((q, s, b) => {
      if (shut) return void q.socket.destroy();
      if (typeof b.text === 'string' && b.text.length > 100) { shut = true; return void s.writeHead(413).end('{}'); }
      s.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
    const part = { kind: 'breaks', steps: [{ id: 'plain', by: 'nobody', send: 'POST /notes', json: { text: 'a' } }, { id: 'odd', by: 'nobody', send: 'POST /notes', json: { text: '{big:5000}' } }, { id: 'still', by: 'nobody', send: 'GET /notes' }], ask: { plain: 'plain', odd: 'odd', still: 'still' } };
    return (await runPlans([plan(part as Part)], copyOf({ url: app.url, watchMs: 200, downMs: 200, procs: () => ['1:1'], restart: again(app.server, () => void (shut = false)), ...copy })))[0].parts[0];
  };
  it('is proved only when another address, that was answered before, is answered no more', async () => {
    expect(await hung({ second: '127.0.0.1', apart: () => true })).toMatchObject({ state: 'held', facts: { silent: true } });
  });
  it('is no proof where the second address is the first one again, or is not there', async () => {
    expect(await hung({ second: '127.0.0.1' })).toMatchObject({ state: 'seen', facts: { silent: true } });
    expect(await hung({ second: '192.0.2.1' })).toMatchObject({ state: 'seen', facts: { silent: true } });
  });
  it('is no proof where the app can not be started anew, or stands then', async () => {
    const also = { second: '127.0.0.1', apart: () => true };
    expect(await hung({ ...also, restart: undefined })).toMatchObject({ state: 'seen', facts: { silent: true, untied: true } });
    expect(await hung({ ...also, restart: async () => ({ state: 'exited' }) })).toMatchObject({ state: 'seen', facts: { untied: true } });
    // One that stays shut, whatever it is sent, was not shut by the odd one.
    expect(await hung({ ...also, restart: async () => ({ state: 'up' }) })).toMatchObject({ state: 'seen', facts: { untied: true } });
  });
});

describe('a value kept from an answer', () => {
  const pass = async (token: string) => {
    const app = await listen((q, s, b) => s.writeHead(q.url === '/login' || b.token === token ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(q.url === '/login' ? { token } : {})));
    const part = { kind: 'shows', steps: [{ id: 'login', by: 'nobody', send: 'POST /login', json: {}, keep: { rt: '/token' } }, { id: 'uses', by: 'nobody', send: 'POST /notes', json: { token: '{rt}' } }], ask: { step: 'uses', status: 200 } };
    expect(checkPlan(plan(part), ROUTES)).toBeUndefined();
    return (await runPlans([plan(part)], copyOf({ url: app.url, people: {}, watchMs: 100, downMs: 100, procs: () => ['1:1'] })))[0].parts[0] as Seen;
  };

  it('may be a signed token, which is long', async () => {
    expect(await pass(`eyJh.${'x'.repeat(900)}.sig`)).toMatchObject({ state: 'seen' });
  });

  it('and one too long to be a token is said to be that', async () => {
    expect(await pass('x'.repeat(9000))).toMatchObject({ state: 'none', why: expect.stringContaining('too long') });
  });
});

describe('an address written in an unusual way', () => {
  it('two slashes alone may end an app that reads them as an address, and go to no other host', async () => {
    const part = { kind: 'breaks', steps: [{ id: 'plain', by: 'nobody', send: 'GET /' }, { id: 'odd', by: 'nobody', send: 'GET //' }, { id: 'still', by: 'nobody', send: 'GET /' }], ask: { plain: 'plain', odd: 'odd', still: 'still' } };
    expect(checkPlan(plan(part), ROUTES)).toBeUndefined();
    const asked: string[] = [];
    const run = async (falls: boolean) => {
      const app = await listen((q, s) => { asked.push(`${q.headers.host} ${q.url}`); if (falls && q.url === '//') { app.server.close(); app.server.closeAllConnections(); return; } s.writeHead(q.url === '//' ? 404 : 200).end(); });
      const [{ parts }] = await runPlans([plan(part)], copyOf({ url: app.url, people: {}, watchMs: 100, downMs: 100, procs: () => ['1:1'], restart: again(app.server) }));
      return [parts[0].state, app.url.slice(7)];
    };
    const [held, host] = await run(true);
    expect(held).toBe('held');
    expect(asked).toContain(`${host} //`);
    expect((await run(false))[0]).toBe('refuted');
  });

  it('a letter may be encoded, for a guard that compares the address as it came, and nothing that leaves the route', () => {
    const at = (send: string) => checkPlan(plan({ kind: 'shows', steps: [{ id: 'x', by: 'nobody', send, json: {} }], ask: { step: 'x', status: 401 } }), ROUTES);
    expect(at('POST /%6eotes')).toBeUndefined();
    for (const send of ['POST /notes%2f1', 'POST /%2e%2e/notes', 'POST /n%5cotes', 'POST /%6eope', 'POST /%256eotes']) expect(at(send), send).toEqual(expect.any(String));
  });
});

describe('a claim that changes an account', () => {
  const by = (send: string, json?: object): Part => ({ kind: 'shows', steps: [{ id: 'x', by: 'A', send, ...(json ? { json } : {}) }], ask: { step: 'x', status: 500 } });
  it.each([
    ['its password', by('PUT /password', { password: 'Other-123456' })],
    ['whether it is there', by('POST /leave', { account: 'mine' })],
  ])('%s: comes after those that do not, and those that follow get somebody new', async (_, part) => {
    const app = await notes({ noLimit: true });
    const p = plan(part, LIMIT, READS);
    expect(checkPlan(p, ROUTES)).toBeUndefined();
    const people = await peopleOf(app.url, PEOPLE);
    const first = people.A.is.email;
    const [{ parts }] = await runPlans([p], copyOf({ url: app.url, people, laterMs: 30, second: '127.0.0.1', apart: () => true }));
    expect(parts.map((x: Seen) => x.state)).toEqual(['refuted', 'seen', 'refuted']);
    expect(people.A.is.email).not.toBe(first);
  });
});

describe('a plan a model wrote', () => {
  const bad = (step: Step, part: Part = SHOWS) => checkPlan(plan({ ...part, steps: [{ ...part.steps[0], ...step }, ...part.steps.slice(1)] }), ROUTES);
  it.each([
    ['another host', { send: 'GET http://example.com/me' }],
    ['a host after two slashes', { send: 'GET //example.com/me' }],
    ['two slashes, but for the odd request that may end the app', { send: 'GET //' }],
    ['two slashes and a question', { send: 'GET //?x=1' }],
    ['a file address', { send: 'GET file:///etc/passwd' }],
    ['a backslash', { send: 'GET /\\example.com' }],
    ['an address in the path', { send: 'GET /me?next=http://evil.com' }],
    ['a way up', { send: 'GET /a/../../me' }],
    ['a way up, encoded', { send: 'GET /a/%2e%2e/me' }],
    ['a line break', { send: 'GET /me\r\nHost: evil.com' }],
    ['a line break, encoded', { send: 'GET /me%0d%0aHost:evil.com' }],
    ['a header', { headers: { host: 'evil.com' } }],
    ['a cookie', { cookie: 'sid=1' }],
    ['another method', { send: 'CONNECT /me' }],
    ['a sender of its own', { by: 'admin' }],
    ['a word nobody gave', { send: 'GET /me/{secret}' }],
    ['a body on a GET', { json: {} }],
  ])('is refused with %s', (_, step) => expect(bad(step)).toEqual(expect.any(String)));

  it.each([
    ['another host in a value', { json: { text: '{mark}', url: 'http://169.254.169.254/latest' } }],
    ['a file address in a value', { json: { text: '{mark}', url: 'file:///etc/passwd' } }],
    ['a mark of its own', { json: { text: 'tmk123{mark}' } }],
    ['no route of the app', { send: 'POST /admin/reset' }],
    ['a hash of its own', { json: { text: '{mark}', more: `$2b$10$${'a'.repeat(53)}` } }],
    ['a hash of its own, encoded', { send: `POST /notes?q=%242b%2410%24${'a'.repeat(53)}` }],
    ['no route of the app, by a method it has not', { send: 'DELETE /notes' }],
  ])('is refused with %s', (_, step) => expect(bad(step, READS)).toEqual(expect.any(String)));
  it('is refused with a value over the limit', () => expect(bad({ json: { text: '{mark}', more: '{big:9999999}' } }, READS)).toMatch(/asks for more/));

  it('is refused with a list that is not the one the thing comes from', () => {
    expect(checkPlan(plan({ ...READS, steps: [...READS.steps.slice(0, 3), { id: 'list', by: 'B', send: 'GET /me' }] }), ROUTES)).toMatch(/\/notes/);
    expect(checkPlan(plan({ ...READS, steps: READS.steps.map((s) => ({ ...s, by: s.by === 'A' ? 'B' : 'A' })) }), ROUTES)).toMatch(/B or nobody/);
  });

  it('may hold a text too long to write out', () => {
    expect(bad({ json: { text: '{mark}', more: '{big:90000}' } }, READS)).toBeUndefined();
  });

  it('is refused when it asks nothing that could be answered', () => {
    const without = (steps: Step[], ask = READS.ask) => checkPlan(plan({ ...READS, steps, ask }), ROUTES);
    expect(without([own, READS.steps[2]!, list])).toEqual(expect.any(String));
    expect(without([{ ...made, json: { text: 'hello' } }, ...READS.steps.slice(1)])).toMatch(/\{mark\}/);
    expect(without([...READS.steps.slice(0, 2), { id: 'other', by: 'A', send: 'GET /notes/{note}' }, list])).toMatch(/somebody else/);
  });

  it('goes to this machine alone, with no header of its own, after its words are filled too', () => {
    const step = { id: 'x', by: 'A', send: 'GET /notes/{note}' };
    expect(build(step, new Map([['note', 'a/../b?c']])).path).toBe('/notes/a%2F..%2Fb%3Fc');
    expect(() => build(step, new Map([['note', 'x\r\nHost: evil']]))).toThrow('line break');
    expect(() => build(step, new Map([['note', '..']]))).toThrow('up a folder');
  });

  it('is not sent to an address off this machine', () => {
    expect(() => send('http://example.com:80', { method: 'GET', path: '/' })).toThrow('not on this machine');
    expect(() => send('http://10.0.0.1:80', { method: 'GET', path: '/' })).toThrow('not on this machine');
  });

  it('follows no redirect', async () => {
    const away = await listen((_, s) => s.end('there'));
    const app = await listen((_, s) => s.writeHead(302, { location: `${away.url}/x` }).end());
    expect(await send(app.url, { method: 'GET', path: '/' })).toMatchObject({ status: 302 });
    expect(away.got).toEqual([]);
  });
});

describe('a claim tried on the copy', () => {
  it('that another reads it: held where the app shuts the thing and not what lies under it, refuted where it is closed', async () => {
    expect(await tried(UNDER, { under: true })).toMatchObject({ state: 'held', facts: { how: 'read', line: true } });
    expect(await tried(UNDER)).toMatchObject({ state: 'refuted' });
    expect(await tried(READS, { read: true })).toMatchObject({ state: 'seen', facts: { line: false, list: true } });
    expect(await tried(READS)).toMatchObject({ state: 'refuted' });
  });
  it('is no proof where everyone may read it', async () => {
    expect(await tried(READS, { shared: true })).toMatchObject({ state: 'seen' });
  });
  it('is no answer where the other gets an error of the app’s', async () => {
    expect(await tried(READS, { broken: true })).toMatchObject({ state: 'none', kind: 'control-failed' });
  });
  it('that another changes it', async () => {
    expect(await tried(CHANGES, { change: true })).toMatchObject({ state: 'held', facts: { how: 'change' } });
    expect(await tried(CHANGES)).toMatchObject({ state: 'refuted' });
  });
  it('that sign-in tells who has an account', async () => {
    expect(await tried(TELLS, { tells: true })).toMatchObject({ state: 'held', facts: { words: true } });
    expect(await tried(TELLS, { noLimit: true })).toMatchObject({ state: 'refuted' });
    // Only an account there is can be locked.
    expect(await tried(TELLS)).toMatchObject({ state: 'seen', facts: { after: expect.any(Number) } });
  });
  it('that nothing stopped forty wrong passwords: never a proof, since the next might be', async () => {
    expect(await tried(LIMIT, { noLimit: true })).toMatchObject({ state: 'seen', facts: { times: 40 } });
    expect(await tried(LIMIT)).toMatchObject({ state: 'refuted', facts: { at: 11 } });
  });
  it('that anyone can lock an account, for how long nobody can say, and not that the address was stopped', async () => {
    expect(await tried(LOCKS)).toMatchObject({ state: 'seen', facts: { watched: 300 } });
    expect(await tried(LOCKS, { address: true })).toMatchObject({ state: 'none', kind: 'control-failed' });
  });
  it('that anyone can lock the owner out, whose password is a setting', async () => {
    const app = await notes();
    await send(app.url, { method: 'POST', path: '/register', type: 'application/json', body: JSON.stringify({ email: 'root', password: 'made-up' }) });
    const owner = { send: 'POST /login', json: { email: 'root', password: '{setting:ADMIN_PASSWORD}' } };
    const part: Part = { ...LOCKS, steps: [signIn('wrong', 'root', '{wrong}'), signIn('right', 'root', '{owner.password}'), LOCKS.steps[2]!] };
    const p = { ...plan(part), people: { ...PEOPLE, owner } };
    expect(checkPlan(p, ROUTES)).toBeUndefined();
    const people = await peopleOf(app.url, p.people, undefined, { ADMIN_PASSWORD: 'made-up' });
    expect((await runPlans([p], copyOf({ url: app.url, people, downMs: 300, second: '127.0.0.1', apart: () => true })))[0].parts[0]).toMatchObject({ state: 'seen', facts: { watched: 300 } });
  });
  it('that one request ends the app', { timeout: 30_000 }, async () => {
    expect(await tried(BREAKS, { crash: true })).toMatchObject({ state: 'held', facts: { down: true, up: false } });
    expect(await tried(BREAKS, { crash: true }, { restart: undefined })).toMatchObject({ state: 'seen', facts: { down: true, untied: true } });
    expect(await tried(BREAKS)).toMatchObject({ state: 'refuted' });
  });
  it('that an answer holds the password', async () => {
    expect(await tried(SHOWS, { hash: true })).toMatchObject({ state: 'held' });
    expect(await tried({ ...SHOWS, ask: { step: 'me', pattern: 'hash' } }, { hash: true })).toMatchObject({ state: 'held' });
    expect(await tried(SHOWS)).toMatchObject({ state: 'refuted' });
  });
  it('that an answer has a status, or a header', async () => {
    const step = { id: 'x', by: 'A', send: 'POST /notes', broken: true };
    expect(await tried({ kind: 'shows', steps: [step], ask: { step: 'x', status: 400 } })).toMatchObject({ state: 'seen', facts: { status: 400 } });
    expect(await tried({ kind: 'shows', steps: [step], ask: { step: 'x', status: 500 } })).toMatchObject({ state: 'refuted' });
    expect(await tried({ kind: 'shows', steps: [step], ask: { step: 'x', header: 'content-type', has: 'JSON' } })).toMatchObject({ state: 'seen' });
    expect(await tried({ kind: 'shows', steps: [step], ask: { step: 'x', header: 'x-powered-by', has: 'express', status: 400 } })).toMatchObject({ state: 'refuted' });
    expect(await tried({ kind: 'shows', steps: [step], ask: { step: 'x', header: 'x-powered-by', has: 'express' } })).toMatchObject({ state: 'none' });
  });
  it('that a field is thrown away: seen, for a person', async () => {
    expect(await tried(KEEPS, { field: true })).toMatchObject({ state: 'seen' });
    expect(await tried(KEEPS)).toMatchObject({ state: 'refuted' });
  });
  it('is no proof where people without an account may read it', async () => {
    expect(await tried(READS, { open: true })).toMatchObject({ state: 'seen', facts: { open: true, line: false } });
  });
  it('that an error says where it came from: shown only where the copy runs as production does, and never a proof', async () => {
    const part: Part = { ...SHOWS, ask: { step: 'me', pattern: 'stack' } };
    expect(await tried(part, { stack: true })).toMatchObject({ state: 'seen' });
    expect(await tried(part, { stack: true }, { production: true })).not.toMatchObject({ facts: { shown: true } });
    expect(await tried(part, { stack: true }, { production: true, has: (f: string) => f === '/srv/app/server.js' })).toMatchObject({ state: 'seen', facts: { shown: true } });
  });
  it('that doors open to a role one chose: no proof while it shows nothing of anybody else’s', async () => {
    const role = (to: string): Part => ({ kind: 'keeps', steps: [{ id: 'set', by: 'A', send: 'PATCH /me', json: { role: to } }, { id: 'me', by: 'A', send: 'GET /me' }, { id: 'door', by: 'A', send: `GET /${to}` }], ask: { read: 'me', at: '/role', want: to, opens: 'door' } });
    expect(await tried(role('admin'), { roles: true })).toMatchObject({ state: 'seen', facts: { opened: true } });
    expect(await tried(role('seller'), { roles: true })).toMatchObject({ state: 'seen', facts: { opened: true } });
  });
  it('that one request ends an app something starts again', async () => {
    // Asked for its processes before and after the ordinary request, and once more just before the odd one.
    let asked = 0;
    let n = 0;
    const fast = { procs: () => void asked++, socket: () => String(asked < 3 ? 0 : ++n) };
    expect(await tried(BREAKS, {}, fast)).toMatchObject({ state: 'seen', facts: { status: 400, down: true, up: true } });
    const table = '  sl  local_address rem_address st tx rx tr tm->when retrnsmt uid timeout inode\n 0: 0100007F:0BB8 00000000:0000 0A 0:0 0:0 0 1000 0 4242 1\n 1: 0100007F:0BB8 0100007F:9999 01 0:0 0:0 0 1000 0 77 1\n';
    expect(socketOf('http://127.0.0.1:3000', () => table)).toBe('4242,4242');
  });
  it('signs up two people an app holds to a rule of its own', async () => {
    const here = new Set<string>();
    const app = await listen((q, s, b) => {
      const fits = ['1234', '5678'].includes(String(b.ine)) && /^\d{10}$/.test(String(b.phone));
      if (q.url === '/register') return fits && here.add(String(b.phone)), s.writeHead(fits ? 201 : 400).end();
      if (!here.has(String(b.phone))) return s.writeHead(401).end();
      return s.writeHead(200, { 'set-cookie': `sid=${String(b.phone)}` }).end();
    });
    const how = { signUp: { send: 'POST /register', json: { ine: '{two:1234|5678}', phone: '{me.digits}' } }, signIn: { send: 'POST /login', json: { phone: '{me.digits}' } } };
    expect(checkPlan({ ...plan(READS), people: how }, ROUTES)).toBeUndefined();
    const people = await peopleOf(app.url, how);
    expect(people.A.session.cookie).not.toBe(people.B.session.cookie);
    expect(app.got.filter((g) => g.url === '/register').map((g) => JSON.parse(g.body).ine)).toEqual(['1234', '5678']);
  });
  it('says by which routes its people came to be when it found them itself', async () => {
    const app = await listen((q, s, b) => {
      if (q.url === '/register') return s.writeHead(b.email ? 201 : 400).end();
      if (q.url === '/login') return s.writeHead(200, { 'set-cookie': 'sid=1' }).end();
      return s.writeHead(q.headers.cookie ? 200 : 401).end();
    });
    const people = await peopleOf(app.url, undefined, { signUp: ['/register'], signIn: ['/login'], asks: ['/me'], seeds: [] });
    expect(people.B.session).toBeDefined();
    expect(people.entered).toEqual(['POST /register', 'POST /login']);
  });
  it('is no answer with nobody signed in', async () => {
    const app = await notes();
    const got = await runPlans([plan(READS)], copyOf({ url: app.url }));
    expect(got[0].parts[0]).toMatchObject({ state: 'none', kind: 'no-sign-in' });
    expect(app.got).toEqual([]);
  });
});
