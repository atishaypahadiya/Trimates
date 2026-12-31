import { describe, expect, it } from 'vitest';
import { type Held, heldBack } from './full-strength.js';
import { checkedPlans, type Plan, readPlans } from './plan.js';

const ROUTES = ['POST /notes', 'GET /notes', 'GET /notes/:id', 'POST /login'];
const READS: Plan = {
  id: 'c7', claim: 'Everybody can read\neverything "ever"',
  parts: [{
    kind: 'reaches',
    steps: [
      { id: 'made', by: 'A', send: 'POST /notes', json: { text: '{mark}' }, keep: { note: '/id' } },
      { id: 'own', by: 'A', send: 'GET /notes/{note}' },
      { id: 'other', by: 'B', send: 'GET /notes/{note}' },
      { id: 'list', by: 'B', send: 'GET /notes' },
    ],
    ask: { own: 'own', other: 'other', line: 'list' },
  }],
};
const login = (id: string, password: string) => ({ id, by: 'nobody' as const, send: 'POST /login', json: { email: '{A.email}', password } });
const LIMIT: Plan = { id: 'c8', claim: 'x', parts: [{ kind: 'limit', steps: [login('wrong', '{wrong}'), login('right', '{A.password}')], ask: { wrong: 'wrong', right: 'right', want: 'none' } }] };
const files = (all: Record<string, string>) => ({ files: Object.keys(all), read: (f: string) => all[f] });
const free: Held = () => undefined;
const vm = (id: string, ...parts: object[]) => JSON.stringify({ format: 'trimates-plans/1', plans: [{ id, parts: parts.map((p) => ({ sent: READS.parts[0]!.steps.map((s) => ({ id: s.id })), ...p })) }] });
const read = (plan: Plan, part: object, more: Partial<Parameters<typeof readPlans>[1]> = {}) => readPlans(vm(plan.id, part), { plans: [plan], routes: ROUTES, held: free, files: files({ 'server.js': 'app.listen(1)' }), say: (s) => s, ...more }).then((r) => r[0]!);

const HELD = { state: 'held', facts: { how: 'read', line: true, status: 200, open: false } };
const ONLY_LIST = { state: 'seen', facts: { how: 'read', line: false, list: true, status: 200, open: false } };

describe('what the copy showed of a claim', () => {
  it('is said in Trimates’ own words, by the app’s own routes', async () => {
    const r = await read(READS, HELD);
    expect(r).toMatchObject({ id: 'c7', state: 'held' });
    expect(r.parts[0]).toEqual({ state: 'held', said: 'a second account read what the first account had written, on GET /notes/:id; GET /notes/:id is shut to them', routes: ['POST /notes', 'GET /notes/:id', 'GET /notes'] });
    expect((await read(READS, ONLY_LIST)).parts[0]!.said).toMatch(/GET \/notes does not show it to them, and nothing else says that they should not$/);
    expect(r.claim).not.toContain('\n');
  });

  it('neither proves nor refutes where a setting Trimates made up may be why', async () => {
    const held: Held = () => 'its MODE is made up';
    expect((await read(READS, HELD, { held })).parts[0]).toMatchObject({ state: 'seen', said: expect.stringContaining('its MODE is made up') });
    expect((await read(READS, { state: 'refuted', facts: { status: 404 } }, { held })).parts[0]).toMatchObject({ state: 'none', kind: 'setting' });
  });

  it('asks of the settings on the way of how its people came to be too', async () => {
    const held: Held = (_, routes) => (!routes.length || routes.includes('POST /register') ? 'its ROLE is made up' : undefined);
    const by = async (entered: unknown, plans: Plan[] = [READS]) => {
      const text = JSON.stringify({ ...JSON.parse(vm('c7', HELD)), ...(entered === undefined ? {} : { entered }) });
      return (await readPlans(text, { plans, routes: [...ROUTES, 'POST /register', 'POST /api/auth/*'], held, files: files({}), say: (s) => s }))[0]!.state;
    };
    expect(await by(['POST /register', 'POST /login'])).toBe('seen');
    expect(await by(['POST /login'])).toBe('held');
    // A VM that does not say it leaves every route open.
    expect(await by(undefined)).toBe('seen');
    expect(await by('x')).toBe('seen');
    const other: Plan = { ...READS, id: 'c9', people: { signUp: { send: 'POST /register' }, signIn: { send: 'POST /login' } } };
    expect(await by([], [{ ...READS, people: { owner: { send: 'POST /login' } } }, other])).toBe('seen');
  });

  it('does not say nothing stops guessing where the code speaks of a limit', async () => {
    const part = { state: 'seen', facts: { times: 40, ms: 4000, status: 401 } };
    expect((await read(LIMIT, part)).parts[0]).toMatchObject({ state: 'seen', said: '40 wrong sign-ins in 4 s were each answered 401, and the right one then worked, on POST /login; whether more would be stopped is not known' });
    expect((await read(LIMIT, part, { files: files({ 'a.js': 'x\nif (process.env.LIMIT) app.use(rateLimit())' }) })).parts[0]).toMatchObject({ state: 'seen', said: expect.stringContaining('a.js:2') });
  });

  it('says what became of a file, by its kind and never by the plan’s words', async () => {
    const up = (id: string, file: 'png' | 'html' | { kind: 'png'; size: number }) => ({ id, by: 'A' as const, send: 'POST /notes', files: { photo: file } });
    const of = (odd: Parameters<typeof up>[1]): Plan => ({ id: 'c9', claim: 'x', parts: [{ kind: 'takes', steps: [up('plain', 'png'), up('odd', odd)], ask: { plain: 'plain', odd: 'odd' } }] });
    const said = async (plan: Plan, part: object) => (await read(plan, part)).parts[0]!.said;
    expect(await said(of('html'), { state: 'refuted', facts: { status: 415, plain: 201, tried: true } })).toBe('an HTML page with a script was answered 415, under another type and name too, and a PNG was answered 201, on POST /notes');
    expect(await said(of('html'), { state: 'seen', facts: { status: 201, plain: 201, disguised: true } })).toBe('an HTML page with a script was answered 201 under another type or name, on POST /notes; whether the app kept it is not known, and whether it should take it is for a person');
    expect(await said(of({ kind: 'png', size: 900_000 }), { state: 'refuted', facts: { status: 413, plain: 201 } })).toBe('a PNG of 900000 bytes was answered 413, and a PNG of an ordinary size was answered 201, on POST /notes');
    const page = (by: 'A' | 'B'): Plan => ({ id: 'c10', claim: 'x', parts: [{ kind: 'shows', steps: [up('up', 'html'), { id: 'x', by, send: 'GET /notes/1' }], ask: { step: 'x', page: true } }] });
    expect(await said(page('B'), { state: 'seen', facts: { status: 200, page: true } })).toBe('a second account got the uploaded file back as a page whose script a browser would run, on GET /notes/:id');
    expect(await said(page('A'), { state: 'refuted', facts: { status: 200 } })).toBe('the first account, who had sent it, got the uploaded file back in a way in which a browser runs no script of it, on GET /notes/:id');
  });

  it('is whole only when every part of the claim is', async () => {
    const two = { ...READS, parts: [READS.parts[0]!, READS.parts[0]!] };
    const both = async (b: object) => (await readPlans(vm('c7', { state: 'refuted', facts: { status: 404 } }, b), { plans: [two], routes: ROUTES, held: free, files: files({}), say: (s) => s }))[0]!.state;
    expect(await both({ state: 'refuted', facts: { status: 403 } })).toBe('refuted');
    expect(await both({ state: 'none', kind: 'control-failed', why: 'x' })).toBe('none');
    expect(await both(HELD)).toBe('seen');
  });

  it('neither goes nor stands for a part of it, when the rest was not tried', async () => {
    const some = { ...READS, partly: 'whether B can delete it' };
    expect(await read(some, { state: 'refuted', facts: { status: 404 } })).toMatchObject({ state: 'none', partly: 'whether B can delete it', parts: [{ state: 'refuted' }] });
    expect(await read(some, HELD)).toMatchObject({ state: 'seen', parts: [{ state: 'held' }] });
  });

  it('does not go because one answer lacks one thing', async () => {
    const shows: Plan = { id: 'c7', claim: 'x', parts: [{ kind: 'shows', steps: [{ id: 'list', by: 'B', send: 'GET /notes' }], ask: { step: 'list', header: 'x-powered-by', has: 'express' } }] };
    expect(await read(shows, { state: 'refuted', facts: { status: 200 } })).toMatchObject({ state: 'none', parts: [{ state: 'refuted' }] });
  });

  it('is no answer when the VM said nothing, or something else', async () => {
    for (const text of [undefined, 'null', '{', '[]', vm('other', HELD), vm('c7', { state: 'proved' })]) {
      expect((await readPlans(text, { plans: [READS], routes: ROUTES, held: free, files: files({}), say: (s) => s }))[0]).toMatchObject({ state: 'none', parts: [{ kind: 'stopped' }] });
    }
  });

  it('is asked only by plans the VM would take', async () => {
    const { good, refused } = await checkedPlans([READS, { ...LIMIT, id: 'c7' }, { ...LIMIT, headers: {} }, 'x'], ROUTES);
    expect(good).toEqual([READS]);
    expect(refused).toEqual([{ id: 'c7', why: 'another plan has the same id' }, { id: 'c8', why: expect.stringContaining('headers') }, { why: expect.any(String) }]);
  });
  it('takes what a page says for shown, but not from a developer’s server, nor where the code asks for the mode', async () => {
    const page: Plan = { id: 'p9', claim: 'a page', parts: [{ kind: 'shows', steps: [{ id: 'x', by: 'nobody', send: 'GET /notes' }], ask: { step: 'x', lacks: 'deny', header: 'x-frame-options' } }] };
    const said = async (code: string, dev: boolean, status = 200) => {
      const app = files({ 'server.js': code });
      const text = vm('p9', { state: 'seen', facts: { status, by: 'nobody', shown: true, twice: true }, sent: [{ id: 'x' }] });
      return (await readPlans(text, { plans: [page], routes: ['GET /notes'], held: heldBack(app, [], false, dev), files: app, say: (x) => x }))[0]!.state;
    };
    const plain = "const app = require('express')(); app.get('/notes', (q, s) => s.json([])); app.listen(1);";
    expect(await said(plain, false)).toBe('shown');
    expect(await said(plain, true)).toBe('seen');
    expect(await said(plain, false, 500)).toBe('seen');
    expect(await said(`${plain} if (process.env.NODE_ENV === 'production') app.use((q, s, next) => next());`, false)).toBe('seen');
  });
});
