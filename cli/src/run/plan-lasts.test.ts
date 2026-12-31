import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, describe, expect, it } from 'vitest';
import { type Plan, readPlans } from './plan.js';
// @ts-expect-error the VM's own program, plain JavaScript
import { checkPlan, copyOf, peopleOf, runPlans } from '../../vmrun/guest/plan.mjs';

const open: Server[] = [];
afterAll(() => open.forEach((s) => s.close()));
// Notes behind a session. Each switch is one way an app ends a session, or does not.
type Ways = { keeps?: boolean; jwt?: boolean; bearer?: boolean; both?: boolean; noop?: boolean; cached?: boolean; one?: boolean; flag?: boolean; oldWorks?: boolean; others?: boolean; self?: boolean; open?: boolean; error?: boolean; rotates?: boolean; every?: boolean };
async function notes(w: Ways = {}) {
  const users = new Map<string, string>();
  const sessions = new Map<string, string>();
  const cache = new Map<string, string>();
  const out = new Set<string>();
  const rows: { by: string; text: string }[] = [];
  const token = (who: string) => `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ who, n: randomBytes(4).toString('hex'), exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url')}.${'s'.repeat(43)}`;
  const server = createServer((q, r) => {
    let text = '';
    q.on('data', (d) => (text += d));
    q.on('end', () => {
      const b = text ? JSON.parse(text) as Record<string, string> : {};
      const say = (status: number, json: unknown = {}, headers = {}) => void r.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(json));
      const sid = /sid=([^;]+)/.exec(q.headers.cookie ?? '')?.[1];
      const bearer = q.headers.authorization?.slice(7);
      const whose = (t?: string) => (t?.startsWith('ey') ? (JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString()) as { who: string }).who : sessions.get(t ?? ''));
      const who = sid && w.both ? whose(sid) : (whose(sid) ?? whose(bearer));
      const me = who && w.flag && out.has(who) ? undefined : who;
      const mine = () => JSON.stringify(rows.filter((x) => x.by === me));
      if (q.url === '/register') return users.set(b.email!, b.password!), say(201);
      if (q.url === '/login') {
        if (users.get(b.email!) !== b.password && !(w.oldWorks && users.has(b.email!))) return say(401);
        out.delete(b.email!);
        if (w.one) for (const [k, v] of sessions) if (v === b.email) sessions.delete(k);
        const id = w.jwt ? token(b.email!) : randomBytes(16).toString('hex');
        if (!w.jwt) sessions.set(id, b.email!);
        return say(200, w.bearer ? { token: id } : w.both ? { token: token(b.email!) } : {}, w.bearer ? {} : { 'set-cookie': `sid=${id}; Path=/` });
      }
      if (q.url === '/notes' && q.method === 'GET') {
        if (w.open) return say(200, rows);
        if (!me && w.cached && cache.has(sid!)) return say(200, cache.get(sid!));
        if (!me) return say(w.error && sid ? 500 : 401);
        cache.set(sid!, mine());
        const next = randomBytes(16).toString('hex');
        if (w.rotates) return sessions.delete(sid!), sessions.set(next, me), say(200, mine(), { 'set-cookie': `sid=${next}` });
        return say(200, mine());
      }
      if (!me) return say(401);
      if (q.url === '/notes') return rows.push({ by: me, text: b.text! }), say(201);
      if (q.url === '/logout') {
        if (w.noop) return say(200);
        if (w.flag) out.add(me);
        if (!w.keeps) sessions.delete(sid ?? bearer!);
        if (w.every) for (const [k, v] of sessions) if (v === me) sessions.delete(k);
        return say(302, {}, { location: '/login', 'set-cookie': 'sid=; Path=/; Max-Age=0' });
      }
      if (q.url === '/password') {
        if (users.get(me) !== b.old) return say(400);
        users.set(me, b.new!);
        for (const [k, v] of sessions) if (v === me && !w.keeps && !((w.self && k === sid) || (w.others && k !== sid))) sessions.delete(k);
        return say(200);
      }
      return say(404);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  open.push(server);
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
const ROUTES = ['POST /register', 'POST /login', 'POST /logout', 'POST /password', 'POST /notes', 'GET /notes'];
const body = { email: '{me.email}', password: '{me.password}' };
const PEOPLE = { signUp: { send: 'POST /register', json: body }, signIn: { send: 'POST /login', json: body } };
const made = { id: 'made', by: 'A', send: 'POST /notes', json: { text: '{mark}' } };
const door = { id: 'door', by: 'A', send: 'GET /notes' };
const OUT = { kind: 'lasts', steps: [made, door, { id: 'out', by: 'A', send: 'POST /logout' }], ask: { door: 'door', ends: 'out' } };
const CHANGE = { ...OUT, steps: [made, door, { id: 'out', by: 'A', send: 'POST /password', json: { old: '{A.password}', new: '{new.password}' } }] };
const plan = (...parts: object[]) => ({ id: 't', claim: 'c', people: PEOPLE, parts });
async function all(w: Ways, ...parts: object[]) {
  const url = await notes(w);
  expect(checkPlan(plan(...parts), ROUTES)).toBeUndefined();
  return (await runPlans([plan(...parts)], copyOf({ url, people: await peopleOf(url, PEOPLE) })))[0].parts;
}
const tried = async (w: Ways, part: object) => (await all(w, part))[0];

describe('a session from before', () => {
  it('that the app ends with the sign-out is refuted, by cookie and by token', async () => {
    expect(await tried({}, OUT)).toMatchObject({ state: 'refuted', facts: { status: 401 } });
    expect(await tried({ bearer: true }, OUT)).toMatchObject({ state: 'refuted' });
    expect(await tried({ one: true }, OUT)).toMatchObject({ state: 'refuted' });
  });
  it('that still opens the door is seen and never held: an app may mean its tokens to run out by themselves', async () => {
    expect(await tried({ keeps: true }, OUT)).toMatchObject({ state: 'seen' });
    const jwt = await tried({ jwt: true }, OUT);
    expect(jwt).toMatchObject({ state: 'seen' });
    expect(jwt.facts.left).toBeGreaterThan(800);
    expect(await tried({ jwt: true, bearer: true }, OUT)).toMatchObject({ state: 'seen', facts: { dropped: true } });
  });
  it('counts every part of it: the cookie may be turned away and the token beside it not', async () => {
    expect(await tried({ both: true }, OUT)).toMatchObject({ state: 'seen' });
  });
  it('is not refuted when signing in once more brings it back', async () => {
    expect(await tried({ jwt: true, flag: true }, OUT)).toMatchObject({ state: 'seen', facts: { back: true } });
  });
  it.each([
    ['the sign-out does nothing for the browser either', { noop: true }],
    ['the answer came from a store beside the app', { cached: true }],
    ['anyone gets in without one', { open: true }],
    ['the old one gets an error', { error: true }],
  ] as [string, Ways][])('is no answer where %s', async (_, w) => expect(await tried(w, OUT)).toMatchObject({ state: 'none', kind: 'control-failed' }));

  it('is followed where it is new after every use', async () => {
    expect(await tried({ rotates: true }, OUT)).toMatchObject({ state: 'refuted' });
    expect(await tried({ rotates: true, keeps: true }, OUT)).toMatchObject({ state: 'seen' });
  });

  it('is every one of them where the claim is of a sign-out everywhere', async () => {
    const every = { ...OUT, ask: { ...OUT.ask, all: true } };
    expect(await tried({}, every)).toMatchObject({ state: 'seen' });
    expect(await tried({ every: true }, every)).toMatchObject({ state: 'refuted', facts: { all: true } });
    expect(checkPlan(plan({ ...OUT, ask: { ...OUT.ask, all: false } }), ROUTES)).toMatch(/all is true/);
  });

  it('after a new password: refuted where every one is ended, seen where another lives on', async () => {
    expect(await tried({}, CHANGE)).toMatchObject({ state: 'refuted' });
    expect(await tried({ keeps: true }, CHANGE)).toMatchObject({ state: 'seen', facts: { change: true } });
    expect(await tried({ others: true }, CHANGE)).toMatchObject({ state: 'seen' });
    const self = await tried({ self: true }, CHANGE);
    expect(self).toMatchObject({ state: 'seen', facts: { only: true } });
    expect(await tried({ oldWorks: true }, CHANGE)).toMatchObject({ state: 'none', why: expect.stringContaining('old password') });
    expect(await tried({ one: true }, CHANGE)).toMatchObject({ state: 'none' });
  });
  it('leaves the person signed in for what comes after it, with the password they have by then', async () => {
    const right = { id: 'x', by: 'nobody', send: 'POST /login', json: { email: '{A.email}', password: '{A.password}' } };
    const got = await all({}, CHANGE, OUT, { kind: 'shows', steps: [door], ask: { step: 'door', status: 401 } }, { kind: 'limit', steps: [{ ...right, id: 'w', json: { ...right.json, password: '{wrong}' } }, right], ask: { wrong: 'w', right: 'x', want: 'none' } });
    expect(got.map((p: { state: string }) => p.state)).toEqual(['refuted', 'refuted', 'refuted', 'seen']);
  });
  it('needs a way to sign in once more, and leaves the person as they were without one', async () => {
    const url = await notes();
    const { enter, ...people } = await peopleOf(url, PEOPLE);
    const was = people.A.session;
    expect((await runPlans([plan(OUT)], copyOf({ url, people })))[0].parts[0]).toMatchObject({ state: 'none', kind: 'no-sign-in' });
    expect(people.A.session).toBe(was);
  });

  const bad = (steps: object[], ask: object = OUT.ask) => checkPlan(plan({ ...OUT, steps, ask }), ROUTES);
  it('is refused where nothing would tell the door by', () => {
    expect(bad([door, OUT.steps[2]!])).toMatch(/\{mark\}/);
    expect(bad([made, { ...door, by: 'nobody' }, OUT.steps[2]!])).toMatch(/A or B/);
    expect(bad([made, door, { ...OUT.steps[2]!, by: 'B' }])).toMatch(/same/);
    expect(bad([{ ...made, json: { text: '{mark}{new.password}' } }, door, OUT.steps[2]!])).toMatch(/new\.password/);
    expect(bad([made, door], { door: 'door', ends: 'door' })).toMatch(/same|two/);
    expect(checkPlan(plan({ kind: 'shows', steps: [{ ...made, json: { text: '{new.password}' } }], ask: { step: 'made', status: 201 } }), ROUTES)).toMatch(/no word/);
  });

  it('is said in words of its own, and a held one is not believed', async () => {
    const said = async (state: string, facts: object, part = OUT) => {
      const vm = JSON.stringify({ format: 'trimates-plans/1', plans: [{ id: 't', parts: [{ state, facts, sent: [] }] }], entered: [] });
      return (await readPlans(vm, { plans: [plan(part) as unknown as Plan], routes: ROUTES, held: () => undefined, files: { files: [], read: () => undefined }, say: (s) => s }))[0]!.parts[0]!;
    };
    expect(await said('refuted', { status: 401 })).toMatchObject({ state: 'refuted', said: 'after POST /logout the session it was sent from was turned away (answered 401), on GET /notes, and a new sign-in got in' });
    expect(await said('held', { ms: 2000, left: 900 })).toMatchObject({ state: 'seen', said: 'after POST /logout the session it was sent from still opened GET /notes, 2 s later, which is shut to someone with no account; it is a token that names its own end, 15 min from then, and the app may mean it to last until then' });
    expect((await said('refuted', { status: 401, all: true, change: true }, CHANGE)).said).toMatch(/^after POST \/password both sessions from before it were turned away/);
    expect((await said('seen', { ms: 2000, all: true, change: true }, CHANGE)).said).toMatch(/^after POST \/password another session from before it still opened/);
    expect((await said('seen', { ms: 2000, all: true, change: true, only: true }, CHANGE)).said).toMatch(/only the session it was sent from/);
  });
});
