import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { afterAll, describe, expect, it } from 'vitest';
import type { Held } from './full-strength.js';
import { type Plan, readPlans } from './plan.js';
// @ts-expect-error the VM's own program, plain JavaScript
import { formOf } from '../../vmrun/guest/forms.mjs';
// @ts-expect-error the VM's own program, plain JavaScript
import { checkPlan, copyOf, peopleOf, runPlans } from '../../vmrun/guest/plan.mjs';

const open: Server[] = [];
afterAll(() => open.forEach((s) => s.close()));
type Call = { method: string; path: string; type: string; origin?: string; accept?: string; host: string; fields: [string, string][]; get: (k: string) => string | undefined; cookies: Map<string, string>; say: (status: number, body?: string, headers?: Record<string, string | string[]>) => void };
function fieldsOf(body: string, type: string): [string, string][] {
  if (type === 'application/x-www-form-urlencoded') return [...new URLSearchParams(body)];
  const boundary = /^multipart\/form-data; boundary=(.+)$/.exec(type)?.[1];
  return boundary ? body.split(`--${boundary}`).slice(1, -1).map((p) => [/; name="([^"]*)"/.exec(p)![1]!, p.slice(p.indexOf('\r\n\r\n') + 4, -2)]) : [];
}
async function app(answer: (c: Call) => unknown) {
  const got: Call[] = [];
  const server = createServer((q: IncomingMessage, r) => {
    let body = '';
    q.on('data', (d) => (body += d));
    q.on('end', () => {
      const type = q.headers['content-type'] ?? '';
      const fields = fieldsOf(body, type);
      const c: Call = {
        method: q.method!, path: q.url!, type, origin: q.headers.origin, accept: q.headers.accept, host: q.headers.host!, fields, get: (k) => fields.find(([n]) => n === k)?.[1],
        cookies: new Map((q.headers.cookie ?? '').split('; ').filter(Boolean).map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)])),
        say: (status, text = '', headers = {}) => void r.writeHead(status, { 'content-type': 'text/html', ...headers }).end(text),
      };
      got.push(c);
      answer(c);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  open.push(server);
  const { port } = server.address() as { port: number };
  // Stopped, where it still runs, and started on the port it had.
  const again = async () => {
    if (server.listening) await new Promise<void>((done) => (server.close(() => done()), server.closeAllConnections()));
    await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
    return { state: 'up' };
  };
  return { url: `http://127.0.0.1:${port}`, got, again };
}

// As react-dom 19 writes them: an action alone, and one of useActionState, whose state goes along in fields of its own.
const HEAD = '<form action="" encType="multipart/form-data" method="POST">';
const action = (id: string, inside: string) => `${HEAD}<input type="hidden" name="$ACTION_ID_${id}"/>${inside}</form>`;
const withState = (id: string, state: unknown, inside: string) => `${HEAD}<input type="hidden" name="$ACTION_REF_1"/><input type="hidden" name="$ACTION_1:0" value="{&quot;id&quot;:&quot;${id}&quot;,&quot;bound&quot;:&quot;$@1&quot;}"/><input type="hidden" name="$ACTION_1:1" value="${JSON.stringify([state]).replace(/"/g, '&quot;')}"/><input type="hidden" name="$ACTION_KEY" value="k0123"/>${inside}</form>`;
const FIELDS = '<input type="email" name="email" required=""/><input type="password" name="password" required=""/><button type="submit">Go<!-- --> on</button>';
const idOf = (c: Call) => c.fields.map(([k, v]) => /^\$ACTION_ID_(.+)$/.exec(k)?.[1] ?? (/^\$ACTION_\d+:0$/.test(k) ? (JSON.parse(v) as { id: string }).id : undefined)).find(Boolean);

// Next.js with server actions. Each switch turns off what a safe one does, or changes how it answers.
type Ways = { any?: boolean; tells?: boolean; limit?: number; crash?: boolean; stays?: boolean; drops?: boolean; guarded?: boolean; role?: boolean; counts?: boolean };
async function next(ways: Ways = {}) {
  const users = new Map<string, string>();
  const sessions = new Map<string, string>();
  const teams: { by: string; name: string; role?: string }[] = [];
  const wrong = new Map<string, number>();
  const a = await app((c) => {
    const [path] = c.path.split('?');
    const me = sessions.get(c.cookies.get('session') ?? '');
    const page = (state?: unknown): string => {
      if (path === '/sign-up') return withState('up', state ?? null, FIELDS);
      if (path === '/sign-in') return `<script>var x = '<form><input name="email"><input name="password">';</script>${withState('in', state ?? null, FIELDS)}<p>${(state as { error?: string })?.error ?? ''}</p>`;
      if (path === '/teams') return `${action('make', '<input name="name"/><button>Make</button>')}${teams.filter((t) => t.by === me).map((t) => `<li>${t.name}</li>`).join('')}`;
      return action('rename', `<input type="hidden" name="id" value="${teams.findIndex((t) => t.by === me)}"/><input name="title" value=""/><button>Rename</button>`);
    };
    if (path === '/me') return me ? c.say(200, JSON.stringify({ name: teams.find((t) => t.by === me)?.name, role: teams.find((t) => t.by === me)?.role ?? 'user' })) : c.say(401);
    if (!['/sign-up', '/sign-in', '/teams', '/teams/edit'].includes(path!)) return c.say(path === '/' ? 200 : 404);
    if (path!.startsWith('/teams') && (!me || (ways.guarded && path === '/teams/edit' && me !== teams[0]?.by))) return c.say(307, '', { location: '/sign-in' });
    if (c.method === 'GET') return c.say(200, page());
    if (!c.type.startsWith('multipart/form-data') || !idOf(c)) return c.say(200, page());
    if (c.origin !== `http://${c.host}`) return c.say(500);
    const [email, password] = [c.get('email') ?? '', c.get('password') ?? ''];
    if (idOf(c) === 'up') return users.set(email, password), c.say(303, '', { location: '/sign-in' });
    if (idOf(c) === 'in') {
      if (ways.crash && email.length > 5000) return void open.at(-1)!.close().closeAllConnections();
      const n = wrong.get(email) ?? 0;
      if (users.has(email) && users.get(email) === password && !(ways.limit && n >= ways.limit)) {
        const id = randomBytes(16).toString('hex');
        sessions.set(id, email);
        const cookie = { 'set-cookie': `session=${id}; Path=/; HttpOnly` };
        return ways.stays ? c.say(200, page({ ok: true }), cookie) : c.say(303, '', { location: '/teams', ...cookie });
      }
      wrong.set(email, n + 1);
      return c.say(200, page({ error: ways.tells && !users.has(email) ? 'No such account' : 'Wrong mail or password' }), ways.counts ? { 'set-cookie': `tries=${n}` } : {});
    }
    if (idOf(c) === 'make') return ways.drops ? c.say(200, page({ error: 'no' })) : (teams.push({ by: me!, name: c.get('name')!, role: ways.role ? c.get('role') : undefined }), c.say(303, '', { location: '/teams' }));
    const team = teams[Number(c.get('id'))];
    if (!team || (team.by !== me && !ways.any)) return c.say(403);
    team.name = c.get('title')!;
    return c.say(303, '', { location: '/teams' });
  });
  return a;
}
const PEOPLE = { signUp: { send: 'FORM /sign-up', form: { email: '{me.email}', password: '{me.password}' } }, signIn: { send: 'FORM /sign-in', form: { email: '{me.email}', password: '{me.password}' } } };
const make = { id: 'made', by: 'A', send: 'FORM /teams', form: { name: '{mark}' } };
const own = { id: 'own', by: 'A', send: 'GET /teams' };
const other = { id: 'other', by: 'B', send: 'FORM /teams/edit', form: { id: '0', title: '{mark2}' } };
const RENAMES = { kind: 'reaches', steps: [make, own, other], ask: { own: 'own', other: 'other' } };
const signIn = (id: string, email: string, password: string) => ({ id, by: 'nobody', send: 'FORM /sign-in', form: { email, password } });
const right = signIn('right', '{A.email}', '{A.password}');
const TELLS = { kind: 'tells', steps: [signIn('known', '{A.email}', '{wrong}'), signIn('unknown', '{none.email}', '{wrong}'), right], ask: { known: 'known', unknown: 'unknown', right: 'right' } };
const LOCKS = { kind: 'limit', steps: [signIn('wrong', '{A.email}', '{wrong}'), right, signIn('second', '{B.email}', '{B.password}')], ask: { wrong: 'wrong', right: 'right', other: 'second', want: 'locks' } };
const LIMIT = { kind: 'limit', steps: LOCKS.steps.slice(0, 2), ask: { wrong: 'wrong', right: 'right', want: 'none' } };
const BREAKS = { kind: 'breaks', steps: [signIn('plain', '{none.email}', '{wrong}'), signIn('odd', '{big:9000}', '{wrong}'), { id: 'still', by: 'nobody', send: 'GET /' }], ask: { plain: 'plain', odd: 'odd', still: 'still' } };
const plan = (part: object, people: object = PEOPLE) => ({ id: 't', claim: 'c', people, parts: [part] });
async function tried(ways: Ways, part: object) {
  const a = await next(ways);
  expect(checkPlan(plan(part), [])).toBeUndefined();
  const people = await peopleOf(a.url, PEOPLE);
  expect(people.why).toBeUndefined();
  return (await runPlans([plan(part)], copyOf({ url: a.url, people, watchMs: 200, downMs: 200, laterMs: 30, procs: () => ['1:1'], second: '127.0.0.1', apart: () => true, restart: a.again })))[0].parts[0];
}

describe('the form of a page', () => {
  const of = (html: string, form: Record<string, string> = {}, press?: string, path = '/a/b?c=1') => formOf(html, { form, press }, `http://127.0.0.1:3000${path}`, (why: string) => { throw new Error(why); });
  const post = (inside: string, more = '') => `<form method="post"${more}>${inside}</form>`;

  it('goes with what stands in the page, as a browser would send it', () => {
    const got = of(post(`<input type=hidden name='_token' value='a&quot;&#x27;b&amp;c'><input name="t" value="old"><input name="off" disabled value="1">
      <input type="checkbox" name="c1" checked><input type="checkbox" name="c2"><input type="radio" name="r" value="1"><input type="radio" name="r" value="2" checked>
      <select name="s"><option value="x">X</option><option selected>Y</option></select><select name="first"><option>1</option><option>2</option></select>
      <textarea name="long">
a <b> &lt;</textarea><!-- <input name="gone" value="1"> --><template><input name="inert" value="1"></template><input type="submit" name="go" value="Send"><button type="button" name="no">x</button>`), { t: 'new' });
    expect(got).toMatchObject({ path: '/a/b?c=1', type: 'application/x-www-form-urlencoded' });
    expect(got.fields).toEqual([['_token', `a"'b&c`], ['t', 'new'], ['c1', 'on'], ['r', '2'], ['s', 'Y'], ['first', '1'], ['long', 'a <b> <'], ['go', 'Send']]);
  });
  it('takes the fields of a server action, with or without its state', () => {
    expect(of(action('abc', FIELDS), { email: 'e', password: 'p' })).toMatchObject({ type: 'multipart/form-data', path: '/a/b?c=1', fields: [['$ACTION_ID_abc', ''], ['email', 'e'], ['password', 'p']] });
    expect(of(withState('abc', { a: '"' }, FIELDS), { email: 'e', password: 'p' }).fields.slice(0, 4)).toEqual([['$ACTION_REF_1', ''], ['$ACTION_1:0', '{"id":"abc","bound":"$@1"}'], ['$ACTION_1:1', '[{"a":"\\""}]'], ['$ACTION_KEY', 'k0123']]);
  });
  it('takes the button the plan names, where each is an action of its own', () => {
    const two = `<form><input name="email"><button formAction="" name="$ACTION_ID_in" formEncType="multipart/form-data" formMethod="POST"><b>Log</b> in</button><button formAction="" name="$ACTION_ID_up" formEncType="multipart/form-data" formMethod="POST">Sign up</button></form>`;
    expect(of(two, { email: 'e' }, 'sign up').fields).toEqual([['email', 'e'], ['$ACTION_ID_up', '']]);
    expect(() => of(two, { email: 'e' })).toThrow('several buttons');
    expect(() => of(two, { email: 'e' }, 'Delete')).toThrow('no form');
  });
  it('is one alone, or none', () => {
    expect(() => of(post('<input name="a">'), { b: '1' })).toThrow('no form of the page has b');
    expect(() => of('<p>Loading</p>', { b: '1' })).toThrow('holds no form');
    expect(() => of(post('<input name="a">') + post('<input name="a"><input name="b">'), { a: '1' })).toThrow('more than one form');
    expect(of(post('<input name="a">', ' id="x"') + '<input name="b" form="x"><input name="c">', { a: '1', b: '2' }).fields).toEqual([['a', '1'], ['b', '2']]);
    expect(() => of(post('<input name="a"><input name="b" required>'), { a: '1' })).toThrow('asks for b');
    expect(() => of(post('<input name="a"><input type="file" name="f">'), { f: '1' })).toThrow('no form');
  });
  it.each([
    ['another host', ' action="https://evil.example/x"'],
    ['another host, without a scheme', ' action="//evil.example/x"'],
    ['another port', ' action="http://127.0.0.1:3001/x"'],
    ['a script', ' action="javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)"'],
    ['a type of its own', ' enctype="text/plain"'],
  ])('is not sent to %s', (_, more) => expect(() => of(post('<input name="a">', more), { a: '1' })).toThrow());
  it('is not sent where the page moves its addresses to another host, nor when a script of the page sends it', () => {
    expect(() => of(`<base href="https://evil.example/">${post('<input name="a">', ' action="x"')}`, { a: '1' })).toThrow('another address');
    expect(() => of('<form><input name="a"><button>Go</button></form>', { a: '1' })).toThrow('script');
  });
  it('is sent to a path of the same app', () => {
    expect(of(post('<input name="a">', ' action="?/login"'), { a: '1' }).path).toBe('/a/b?/login');
    expect(of(post('<input name="a">', ' action="http://127.0.0.1:3000/login"'), { a: '1' }).path).toBe('/login');
  });

  const bad = (step: object) => checkPlan(plan({ ...RENAMES, steps: [{ ...make, ...step }, own, other] }), []);
  it.each([
    ['another host', { send: 'FORM http://evil.example/' }],
    ['a host after two slashes', { send: 'FORM //evil.example/' }],
    ['a way up', { send: 'FORM /a/../b' }],
    ['no fields', { form: undefined }],
    ['a field that is React’s own', { form: { name: '{mark}', $ACTION_ID_x: '' } }],
    ['JSON beside it', { json: {} }],
    ['an address outside in a value', { form: { name: '{mark} http://10.0.0.1/' } }],
    ['a value kept from its answer', { keep: { team: '/id' } }],
    ['a button that is no text', { press: 1 }],
    ['a cookie', { cookie: 'a=1' }],
  ])('is refused with %s', (_, step) => expect(bad(step)).toEqual(expect.any(String)));
  it('may take a code from a mail', () => {
    expect(checkPlan(plan(RENAMES, { ...PEOPLE, confirm: { send: 'FORM /verify', form: { code: '{me.code}' }, press: 'Verify' } }), [])).toBeUndefined();
    expect(checkPlan(plan(RENAMES, { ...PEOPLE, confirm: { send: 'FORM {me.link}', form: { code: '{me.code}' } } }), [])).toEqual(expect.any(String));
  });
  it('is refused where the right sign-in is another request than the wrong one', () => {
    expect(checkPlan(plan({ ...TELLS, steps: [...TELLS.steps.slice(0, 2), { ...right, send: 'FORM /other' }] }), [])).toMatch(/same page/);
    expect(checkPlan(plan({ ...LIMIT, steps: [LIMIT.steps[0], { ...right, send: 'FORM /other' }] }), [])).toMatch(/same page/);
  });
});

describe('people of an app whose sign-in is a form', () => {
  it('come in by server actions, by a redirect or by a page that stays', async () => {
    for (const ways of [{}, { stays: true }, { counts: true }]) {
      const a = await next(ways);
      const people = await peopleOf(a.url, PEOPLE);
      expect(people.why).toBeUndefined();
      expect(people.A.session.cookie).toMatch(/^session=\w{32}$/);
      expect(people.B.session.cookie).not.toBe(people.A.session.cookie);
      expect(a.got.filter((c) => c.method === 'POST').every((c) => c.origin === a.url && c.type.startsWith('multipart/form-data') && c.accept!.startsWith('text/html'))).toBe(true);
    }
  });
  it('are none where the page answers 200 with an error in it, and the reason is told', async () => {
    const a = await next();
    const people = await peopleOf(a.url, { signUp: PEOPLE.signUp, signIn: { ...PEOPLE.signIn, form: { ...PEOPLE.signIn.form, password: 'other' } } });
    expect(people.A).toBeUndefined();
    expect(people.why).toBe('FORM /sign-in was answered 200, and that signed nobody in');
    expect((await peopleOf(a.url, { signUp: { ...PEOPLE.signUp, form: { mail: 'x' } }, signIn: PEOPLE.signIn })).why).toMatch(/FORM \/sign-up.*no form of the page has mail/);
  });

  // Rails, Laravel and csurf: a field against forgery beside a cookie the page set, and a session cookie that is new in every answer.
  const classic = (lies = false) => {
    const users = new Map<string, string>();
    const sessions = new Map<string, { token: string; me?: string }>();
    return app((c) => {
      const old = sessions.get(c.cookies.get('_app_session') ?? '');
      const say = (status: number, body: string, to?: string, me = old?.me) => {
        const [id, token] = [randomBytes(16).toString('hex'), randomBytes(16).toString('hex')];
        sessions.set(id, { token, me });
        c.say(status, body.replace('TOKEN', token), { 'set-cookie': `_app_session=${id}; path=/`, ...(to ? { location: `http://${c.host}${to}` } : {}) });
      };
      const page = '<form action="/login" method="post"><input type="hidden" name="authenticity_token" value="TOKEN"><input name="email"><input name="password"></form>';
      if (c.path === '/me') return old?.me ? c.say(200, '{}') : c.say(401);
      if (c.method === 'GET') return say(200, page.replace('/login', c.path));
      if (c.type !== 'application/x-www-form-urlencoded' || !old || c.get('authenticity_token') !== old.token) return c.say(422);
      if (c.path === '/join') return users.set(c.get('email')!, c.get('password')!), say(302, '', '/login');
      return users.get(c.get('email')!) === c.get('password') ? say(302, '', '/home', c.get('email')) : say(302, '', lies ? '/home' : '/login');
    });
  };
  const how = { signUp: { ...PEOPLE.signUp, send: 'FORM /join' }, signIn: { ...PEOPLE.signIn, send: 'FORM /login' } };
  it('come in past a field against forgery', async () => {
    const a = await classic();
    const people = await peopleOf(a.url, how);
    expect(people.why).toBeUndefined();
    expect(people.B).toBeDefined();
  });
  it('are none where a stranger is answered as they are', async () => {
    expect(await peopleOf((await classic(true)).url, how)).toMatchObject({ why: expect.stringContaining('someone it does not know') });
  });
});

describe('a claim tried by a form', () => {
  it('that another changes it: seen where they can, refuted where they are turned away', async () => {
    expect(await tried({ any: true }, RENAMES)).toMatchObject({ state: 'seen', facts: { how: 'change' } });
    expect(await tried({}, RENAMES)).toMatchObject({ state: 'refuted' });
    // The page fills in the number of one's own team, so B was turned away from no team of A's.
    const mine = { ...RENAMES, steps: [make, own, { ...other, form: { title: '{mark2}' } }] };
    expect(await tried({}, mine)).toMatchObject({ state: 'none', why: expect.stringContaining('filled in') });
  });
  it('is no answer where the page is shut and the action may not be', async () => {
    expect(await tried({ guarded: true, any: true }, RENAMES)).toMatchObject({ state: 'none', kind: 'control-failed', why: expect.stringContaining('307') });
  });
  it('is no answer where the page said 200 and kept nothing', async () => {
    expect(await tried({ drops: true }, RENAMES)).toMatchObject({ state: 'none', kind: 'control-failed' });
    const role = (form: object) => ({ kind: 'keeps', steps: [{ ...make, form }, { id: 'read', by: 'A', send: 'GET /me' }], ask: { read: 'read', at: '/role', want: 'admin' } });
    expect(await tried({ drops: true }, role({ name: '{mark}' }))).toMatchObject({ state: 'none' });
    expect(await tried({ drops: true }, { ...role({ name: '{mark}' }), ask: { read: 'read', at: '/role', want: 'user' } })).toMatchObject({ state: 'none' });
    expect(await tried({}, role({ name: 'x' }))).toMatchObject({ state: 'none', why: expect.stringContaining('read back') });
    expect(await tried({}, role({ name: '{mark}' }))).toMatchObject({ state: 'refuted' });
    // Another step wrote the mark that is read there.
    const two = role({ name: '{mark}' });
    expect(await tried({}, { ...two, steps: [{ ...make, id: 'first' }, ...two.steps] })).toMatchObject({ state: 'none' });
  });
  it('that sign-in tells who has an account', async () => {
    expect(await tried({ tells: true }, TELLS)).toMatchObject({ state: 'held', facts: { words: true } });
    expect(await tried({}, TELLS)).toMatchObject({ state: 'refuted' });
  });
  it('that nothing stops guessing, and that it shuts the account', async () => {
    expect(await tried({}, LIMIT)).toMatchObject({ state: 'seen', facts: { times: 40, status: 200 } });
    // The page says 200 to the wrong ones all the same, so when it began to stop them is not known.
    expect(await tried({ limit: 5 }, LIMIT)).toMatchObject({ state: 'none' });
    expect(await tried({}, LOCKS)).toMatchObject({ state: 'none' });
  });
  it('that one odd value ends the app', { timeout: 30_000 }, async () => {
    expect(await tried({ crash: true }, BREAKS)).toMatchObject({ state: 'held', facts: { down: true } });
    expect(await tried({}, BREAKS)).toMatchObject({ state: 'refuted' });
  });
  it('is said by the page, and every setting may have had a part in it', async () => {
    const free: Held = () => undefined;
    const asked: string[][] = [];
    const held: Held = (_, routes) => (asked.push(routes), undefined);
    const vm = JSON.stringify({ format: 'trimates-plans/1', plans: [{ id: 't', parts: [{ state: 'seen', facts: { how: 'change', line: true, form: true }, sent: RENAMES.steps.map((s) => ({ id: s.id })) }] }], entered: [] });
    const read = (h: Held) => readPlans(vm, { plans: [plan(RENAMES) as unknown as Plan], routes: ['GET /teams/:id'], held: h, files: { files: [], read: () => undefined }, say: (s) => s });
    expect((await read(free))[0]!.parts[0]).toMatchObject({ state: 'seen', said: expect.stringContaining('the first account then read there what a second account had written, on the form of /teams/:id') });
    const refuted = vm.replace('"seen"', '"refuted"');
    await readPlans(refuted, { plans: [plan(RENAMES) as unknown as Plan], routes: [], held, files: { files: [], read: () => undefined }, say: (s) => s });
    expect(asked).toEqual([[]]);
  });
});
