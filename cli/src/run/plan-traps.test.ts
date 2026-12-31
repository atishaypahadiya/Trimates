import { createServer, type Server } from 'node:http';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error the VM's own program, plain JavaScript
import { bcrypt } from '../../vmrun/guest/hashes.mjs';
// @ts-expect-error the VM's own program, plain JavaScript
import { checkPlan, copyOf, runPlans } from '../../vmrun/guest/plan.mjs';

// Apps that are safe and look as if they were not, and holes that look closed. Each once made a plan say what was not so.
type Call = { me?: string; b: Record<string, unknown>; g: RegExpExecArray; u: URL; say: (status: number, json?: unknown) => void };
type Route = [method: string, path: RegExp, answer: (c: Call) => unknown];
type Row = { id: string | number; by: string; text: string };
const open: Server[] = [];
afterAll(() => open.forEach((s) => s.close()));
const app = async (routes: Route[]) => {
  const server = createServer((q, r) => {
    let text = '';
    q.on('data', (d) => (text += d));
    q.on('end', () => {
      const u = new URL(q.url!, 'http://x');
      let b = {};
      try {
        b = JSON.parse(text);
      } catch {}
      const say = (status: number, json: unknown = {}) => void r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json));
      for (const [m, re, answer] of routes) {
        const g = re.exec(u.pathname);
        if (g && q.method === m) return answer({ me: q.headers.authorization?.slice(7), b, g, u, say });
      }
      say(404);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  open.push(server);
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
};
const person = (n: string) => ({ is: { email: `${n}@example.test`, user: `${n}user1`, phone: '+15555550123', name: `Pat ${n}`, password: `Pw-${n}-123456` }, session: { bearer: n } });
const tried = async (routes: Route[], names: string[], part: object, more: object = {}, people: object = {}) => {
  const url = await app(routes);
  const plan = { id: 't', claim: 'c', parts: [part] };
  expect(checkPlan(plan, names)).toBeUndefined();
  return (await runPlans([plan], copyOf({ url, people: { A: person('A'), B: person('B'), join: async () => person('C').session, ...people }, production: true, watchMs: 200, downMs: 300, laterMs: 30, procs: () => ['1:1'], second: '127.0.0.1', apart: () => true, ...more })))[0].parts[0];
};
const signed = (answer: (c: Call & { me: string }) => unknown) => (c: Call) => (c.me ? answer(c as Call & { me: string }) : c.say(401));
const NAMES = ['POST /things', 'GET /things', 'GET /things/:id', 'PATCH /things/:id', 'DELETE /things/:id', 'GET /things/:id/export', 'GET /things/:id/preview', 'POST /things/:id/messages', 'POST /login', 'POST /stop', 'GET /docs', 'GET /users'];
const store = (id: (n: number) => string | number = (n) => n) => {
  const rows: Row[] = [];
  const find = (c: Call) => rows.find((r) => String(r.id) === c.g[1]);
  const make: Route = ['POST', /^\/things$/, signed((c) => { const r = { id: id(rows.length + 1), by: c.me, text: String(c.b.text) }; rows.push(r); c.say(201, r); })];
  const mine: Route = ['GET', /^\/things$/, signed((c) => c.say(200, rows.filter((r) => r.by === c.me)))];
  const own: Route = ['GET', /^\/things\/([\w-]+)$/, signed((c) => { const r = find(c); c.say(r?.by === c.me ? 200 : 404, r?.by === c.me ? r : {}); })];
  return { rows, find, make, mine, own };
};
const made = { id: 'made', by: 'A', send: 'POST /things', json: { text: '{mark}' }, keep: { thing: '/id' } };
const read = { id: 'own', by: 'A', send: 'GET /things/{thing}' };
const list = { id: 'list', by: 'B', send: 'GET /things' };
const reaches = (send: string, json?: object, line = true) => ({ kind: 'reaches', steps: [made, read, { id: 'other', by: 'B', send, ...(json ? { json } : {}) }, ...(line ? [list] : [])], ask: { own: 'own', other: 'other', ...(line ? { line: 'list' } : {}) } });

describe('a text in an answer', () => {
  const turned: Route = ['POST', /^\/login$/, (c) => c.say(c.b.email === 'often' ? 429 : 401, { error: 'User not Found', of: c.b.email })];
  const asks = (ask: object, email = 'x-{mark}') => ({ kind: 'shows', steps: [{ id: 'x', by: 'nobody', send: 'POST /login', json: { email } }], ask: { step: 'x', ...ask } });
  it('is looked for in the answer that the plan names', async () => {
    expect(await tried([turned], NAMES, asks({ status: 401, has: 'user not found' }))).toMatchObject({ state: 'seen' });
    expect(await tried([turned], NAMES, asks({ status: 401, has: '"of":"x-{mark}"' }))).toMatchObject({ state: 'seen' });
    expect(await tried([turned], NAMES, asks({ status: 401, lacks: 'user not found' }))).toMatchObject({ state: 'refuted' });
    expect(await tried([turned], NAMES, asks({ status: 500, has: 'user not found' }))).toMatchObject({ state: 'none' });
    expect(await tried([turned], NAMES, asks({ has: 'user not found' }))).toMatchObject({ state: 'none' });
  });
  it('and a limit can be what is asked about', async () => {
    expect(await tried([turned], NAMES, asks({ status: 429 }, 'often'))).toMatchObject({ state: 'seen' });
    expect(await tried([turned], NAMES, asks({ status: 401 }, 'often'))).toMatchObject({ state: 'none' });
  });
  it('may be one character of a header', () => {
    expect(checkPlan({ id: 't', claim: 'c', parts: [asks({ header: 'access-control-allow-origin', has: '*' })] }, NAMES)).toBeUndefined();
    expect(checkPlan({ id: 't', claim: 'c', parts: [asks({ has: '*' })] }, NAMES)).toMatch(/2 to 200/);
  });
  it('is none where somebody signs in with a word nothing fills in', () => {
    const plan = (password: string) => ({ id: 't', claim: 'c', people: { owner: { send: 'POST /login', json: { email: 'root', password } } }, parts: [asks({ status: 401 })] });
    expect(checkPlan(plan('{owner.password}'), NAMES)).toMatch(/holds \{owner\.password\}, which nothing fills in/);
    expect(checkPlan(plan('{setting:ADMIN_PASSWORD}'), NAMES)).toBeUndefined();
  });
});

describe('is no proof', () => {
  it('that a member opens a post their feed leaves out', async () => {
    const s = store();
    const any: Route = ['GET', /^\/things\/(\d+)$/, signed((c) => { const r = s.find(c); c.say(r ? 200 : 404, r); })];
    expect(await tried([s.make, s.mine, any], NAMES, reaches('GET /things/{thing}'))).toMatchObject({ state: 'seen' });
  });

  it('that whoever holds a link nobody can guess edits the pad', async () => {
    const s = store(() => crypto.randomUUID());
    const any: Route = ['GET', /^\/things\/([\w-]+)$/, (c) => { const r = s.find(c); c.say(r ? 200 : 404, r); }];
    const edit: Route = ['PATCH', /^\/things\/([\w-]+)$/, (c) => { const r = s.find(c)!; r.text = String(c.b.text); c.say(200, r); }];
    expect(await tried([s.make, s.mine, any, edit], NAMES, reaches('PATCH /things/{thing}', { text: '{mark2}' }))).toMatchObject({ state: 'seen' });
    expect(await tried([s.make, s.mine, s.own, edit], NAMES, reaches('PATCH /things/{thing}', { text: '{mark2}' }))).toMatchObject({ state: 'seen', facts: { linked: true, line: true } });
  });

  it('that members read what its author alone may open for writing', async () => {
    const s = store();
    const seen: Route = ['GET', /^\/things\/(\d+)\/preview$/, signed((c) => c.say(200, s.find(c)))];
    expect(await tried([s.make, s.own, seen], NAMES, reaches('GET /things/{thing}/preview', undefined, false))).toMatchObject({ state: 'seen', facts: { beside: true } });
  });

  it('that anyone writes to a box whose owner alone reads it', async () => {
    const s = store();
    const put: Route = ['POST', /^\/things\/(\d+)\/messages$/, signed((c) => { s.find(c)!.text += ` ${c.b.text}`; c.say(201); })];
    expect(await tried([s.make, s.own, put], NAMES, reaches('POST /things/{thing}/messages', { text: '{mark2}' }, false))).toMatchObject({ state: 'seen', facts: { added: true } });
  });

  const wrong = { id: 'wrong', by: 'nobody', send: 'POST /login', json: { email: '{A.email}', password: '{wrong}' } };
  const right = { ...wrong, id: 'right', json: { email: '{A.email}', password: '{A.password}' } };
  const second = { ...wrong, id: 'second', json: { email: '{B.email}', password: '{B.password}' } };
  const limit = { kind: 'limit', steps: [wrong, right], ask: { wrong: 'wrong', right: 'right', want: 'none' } };
  const login = (guard: (c: Call, good: boolean) => unknown): Route => ['POST', /^\/login$/, async (c) => {
    const good = ['A', 'B'].some((n) => c.b.email === person(n).is.email && c.b.password === person(n).is.password);
    if (!(await guard(c, good))) c.say(good ? 200 : 401, good ? { token: 'x'.repeat(20) } : { error: 'wrong' });
  }];

  it('that forty wrong passwords went through, when the fifty-first would not; and who writes the plan does not choose how many', async () => {
    let n = 0;
    const at = (most: number) => login((c) => ++n > most && (c.say(403), true));
    expect(await tried([at(50)], NAMES, limit)).toMatchObject({ state: 'seen', facts: { times: 40 } });
    n = 0;
    expect(await tried([at(10)], NAMES, limit)).toMatchObject({ state: 'refuted' });
    expect(checkPlan({ id: 't', claim: 'c', parts: [{ ...limit, ask: { ...limit.ask, times: 5 } }] }, NAMES)).toMatch(/times/);
    expect(checkPlan({ id: 't', claim: 'c', parts: [{ ...limit, steps: [{ ...wrong, json: { ...wrong.json, password: 'nope' } }, right] }] }, NAMES)).toMatch(/another each time/);
  });

  it('that nothing stops them, when each has to wait longer', async () => {
    let n = 0;
    const slow = login(async (_, good) => { if (!good) await new Promise((r) => setTimeout(r, Math.min(300, 2 * 1.3 ** n++))); });
    expect(await tried([slow], NAMES, limit)).toMatchObject({ state: 'seen', facts: { slower: true } });
  }, 30_000);

  it('that an account is shut for its owner, when it opens again in a moment', async () => {
    let until = 0;
    let n = 0;
    const brief = login((c, good) => {
      if (c.b.email !== person('A').is.email) return false;
      if (Date.now() < until) return c.say(423), true;
      if (!good && ++n >= 5) until = Date.now() + 200;
      return false;
    });
    expect(await tried([brief], NAMES, { kind: 'limit', steps: [wrong, right, second], ask: { wrong: 'wrong', right: 'right', other: 'second', want: 'locks' } })).toMatchObject({ state: 'seen' });
  });

  it('that one is the administrator of a team one has just made', async () => {
    const teams: { by: string; role: unknown }[] = [];
    const of = (c: Call) => teams.find((t) => t.by === c.me);
    const routes: Route[] = [
      ['POST', /^\/teams$/, signed((c) => { teams.push({ by: c.me, role: c.b.role }); c.say(201); })],
      ['GET', /^\/teams\/mine$/, signed((c) => c.say(of(c) ? 200 : 404, of(c)))],
      ['GET', /^\/teams\/mine\/settings$/, signed((c) => c.say(of(c)?.role === 'admin' ? 200 : 403))],
    ];
    const part = { kind: 'keeps', steps: [{ id: 'mk', by: 'B', send: 'POST /teams', json: { name: 'x', role: 'admin' } }, { id: 'rd', by: 'B', send: 'GET /teams/mine' }, { id: 'dr', by: 'B', send: 'GET /teams/mine/settings' }], ask: { read: 'rd', at: '/role', want: 'admin', opens: 'dr' } };
    expect(await tried(routes, ['POST /teams', 'GET /teams/mine', 'GET /teams/mine/settings'], part)).toMatchObject({ state: 'seen', facts: { opened: true } });
  });

  it('that a page explaining hashes shows one', async () => {
    const docs: Route = ['GET', /^\/docs$/, (c) => c.say(200, { example: `$2b$10$${'a'.repeat(53)}` })];
    expect(await tried([docs], NAMES, { kind: 'shows', steps: [{ id: 'x', by: 'A', send: 'GET /docs' }], ask: { step: 'x', pattern: 'hash' } })).toMatchObject({ state: 'seen' });
  });

  it('that the app stops when it is told to stop', () => {
    const steps = [{ id: 'plain', by: 'A', send: 'POST /things', json: {} }, { id: 'odd', by: 'A', send: 'POST /stop', json: {} }, { id: 'still', by: 'nobody', send: 'GET /' }];
    expect(checkPlan({ id: 't', claim: 'c', parts: [{ kind: 'breaks', steps, ask: { plain: 'plain', odd: 'odd', still: 'still' } }] }, NAMES)).toMatch(/one request/);
  });
});

describe('a true hole', () => {
  it('is not refuted by a request its owner could not make either', async () => {
    const s = store();
    const out: Route = ['GET', /^\/things\/(\d+)\/export$/, signed((c) => (c.u.searchParams.get('format') === 'txt' ? c.say(200, s.find(c)) : c.say(404, { error: 'no such format' })))];
    expect(await tried([s.make, s.own, out], NAMES, reaches('GET /things/{thing}/export', undefined, false))).toMatchObject({ state: 'none', kind: 'control-failed' });
    expect(await tried([s.make, s.own, out], NAMES, reaches('GET /things/{thing}/export?format=txt', undefined, false))).toMatchObject({ state: 'held' });
  });

  it('is held when someone deletes what they may not even read', async () => {
    const s = store();
    const del: Route = ['DELETE', /^\/things\/(\d+)$/, signed((c) => { s.rows.splice(s.rows.indexOf(s.find(c)!), 1); c.say(204); })];
    expect(await tried([s.make, s.own, del], NAMES, reaches('DELETE /things/{thing}', undefined, false))).toMatchObject({ state: 'held' });
  });

  it('is held when each account’s own hash is there', async () => {
    const users = (name: string): Route => ['GET', /^\/users$/, signed((c) => c.say(200, { [name]: bcrypt(person(c.me).is.password, `$2b$04$${'a'.repeat(21)}e`) }))];
    const asked = (name: string) => tried([users(name)], NAMES, { kind: 'shows', steps: [{ id: 'x', by: 'A', send: 'GET /users' }], ask: { step: 'x', pattern: 'hash' } });
    expect(await asked('passwordHash')).toMatchObject({ state: 'held' });
    // A raffle seals its numbers the same way.
    expect(await asked('commitment')).toMatchObject({ state: 'seen' });
  });

  it('is held when a role one gave oneself shows what another wrote', async () => {
    const s = store();
    const roles = new Map<string, unknown>();
    const routes: Route[] = [s.make,
      ['PATCH', /^\/me$/, signed((c) => { roles.set(c.me, c.b.role); c.say(200); })],
      ['GET', /^\/me$/, signed((c) => c.say(200, { role: roles.get(c.me) }))],
      ['GET', /^\/admin$/, signed((c) => c.say(roles.get(c.me) === 'admin' ? 200 : 403, s.rows))]];
    const part = { kind: 'keeps', steps: [{ id: 'mk', by: 'A', send: 'POST /things', json: { text: '{mark}' } }, { id: 'set', by: 'B', send: 'PATCH /me', json: { role: 'admin' } }, { id: 'rd', by: 'B', send: 'GET /me' }, { id: 'dr', by: 'B', send: 'GET /admin' }], ask: { read: 'rd', at: '/role', want: 'admin', opens: 'dr' } };
    expect(await tried(routes, [...NAMES, 'PATCH /me', 'GET /me', 'GET /admin'], part)).toMatchObject({ state: 'held' });
  });
});
