import { describe, expect, it } from 'vitest';
import { keepsAll, type Lock, lockedPlan, lockText, readLock, WHO_NEEDS } from './lock.js';
import { version } from '../version.js';
import type { Plan } from './plan.js';

const plan: Plan = {
  id: 'orders',
  claim: 'B reads the order of A, as I saw in src/orders.js',
  parts: [
    {
      kind: 'reaches',
      steps: [
        { id: 'make', by: 'A', send: 'POST /api/orders', json: { note: '{mark}' }, keep: { order: '/id' } },
        { id: 'own', by: 'A', send: 'GET /api/orders/{order}' },
        { id: 'other', by: 'B', send: 'GET /api/orders/{order}' },
      ],
      ask: { own: 'own', other: 'other' },
    },
  ],
};
const at = (step: object, i = 0): Plan => ({ ...plan, parts: [{ ...plan.parts[0]!, steps: plan.parts[0]!.steps.map((s, n) => (n === i ? { ...s, ...step } : s)) }] });
const { claim: _, ...bare } = plan;
const LOCK: Lock = {
  read: [{ by: 'erlang', check: 'no-timeout', file: 'api/pay.js' }],
  tries: [{ by: 'kerckhoffs', check: 'object-ownership', plan: bare }],
};

describe('trimates.lock.json', () => {
  it('takes a design lock of a check that the code can tell, and of no other, nor one that is tried', async () => {
    const LABEL = { by: 'itten' as const, check: 'label-loose', file: 'login.ejs' };
    expect(await readLock(lockText(undefined, { read: [LABEL], tries: [] }))).toEqual({ lock: { read: [LABEL], tries: [] } });
    const wrong = async (o: object) => 'wrong' in (await readLock(JSON.stringify({ format: 'trimates-lock/1', read: [], tries: [], ...o })));
    expect(await wrong({ read: [{ ...LABEL, check: 'faint-text' }] })).toBe(true);
    expect(await wrong({ tries: [{ by: 'itten', check: 'label-loose', plan: bare }] })).toBe(true);
  });

  it('is written in one order whatever order its locks came in, and read back whole', async () => {
    const text = lockText(undefined, LOCK);
    expect(JSON.parse(text)).toEqual({ format: 'trimates-lock/1', ...LOCK });
    expect(text.endsWith('}\n')).toBe(true);
    expect(await readLock(text)).toEqual({ lock: LOCK });
    const more = { read: [{ by: 'kerckhoffs' as const, check: 'csp-missing', file: 'server.js' }, { by: 'erlang' as const, check: 'no-timeout', file: 'a.js' }], tries: [] };
    expect(lockText(LOCK, more)).toBe(lockText({ ...more, tries: LOCK.tries }, { read: LOCK.read, tries: [] }));
    const partly: Lock = { read: [{ ...LOCK.read[0]!, unread: ["the old commits weren't there"] }], tries: [] };
    expect(await readLock(lockText(undefined, partly))).toEqual({ lock: partly });
    // Read whole later, nothing is left to say.
    expect(JSON.parse(lockText(partly, { read: LOCK.read, tries: [] })).read).toEqual(LOCK.read);
    // A lock that is there already is not written twice.
    expect(lockText(LOCK, LOCK)).toBe(text);
  });

  it('is known to have lost an entry, of either list', () => {
    const more: Lock = { read: [...LOCK.read, { by: 'erlang', check: 'no-timeout', file: 'b.js' }], tries: LOCK.tries };
    expect(keepsAll(LOCK, more)).toBe(true);
    expect(keepsAll(undefined, LOCK)).toBe(true);
    expect(keepsAll(more, LOCK)).toBe(false);
    expect(keepsAll(LOCK, { ...LOCK, tries: [] })).toBe(false);
    expect(keepsAll(LOCK, { ...LOCK, tries: [{ ...LOCK.tries[0]!, check: 'other' }] })).toBe(false);
  });

  it.each([
    ['is no JSON', '{'],
    ['has another format', { format: 'trimates-lock/2' }],
    ['holds something else besides', { note: 'x' }],
    ['lacks a list', { tries: undefined }],
    ['names a tool that reads no code', { read: [{ by: 'itten', check: 'gap', file: 'a.css' }] }],
    ['names a file outside the project', { read: [{ by: 'erlang', check: 'no-timeout', file: '../a.js' }] }],
    ['says more of a lock than it holds', { read: [{ by: 'erlang', check: 'no-timeout', file: 'a.js', line: 3 }] }],
    ['says what was not read in anything but words', { read: [{ ...LOCK.read[0], unread: [3] }] }],
    ['says what was not read on more than one line', { read: [{ ...LOCK.read[0], unread: ['a\nb'] }] }],
    ['says that something was not read, and not what', { read: [{ ...LOCK.read[0], unread: [] }] }],
    ['has a check that is no name', { read: [{ by: 'erlang', check: 'No timeout!', file: 'a.js' }] }],
    ['holds one lock twice', { read: [LOCK.read[0], LOCK.read[0]] }],
    ['holds a plan with words in it', { tries: [{ ...LOCK.tries[0], plan }] }],
    ['holds a plan the checker refuses', { tries: [{ ...LOCK.tries[0], plan: { ...bare, parts: [] } }] }],
    ['holds two tries of one name', { tries: [LOCK.tries[0], LOCK.tries[0]] }],
  ])('that %s is wrong as a whole, and never half read', async (_what, change) => {
    const text = typeof change === 'string' ? change : JSON.stringify({ format: 'trimates-lock/1', ...LOCK, ...change });
    const r = await readLock(text);
    expect(r).toEqual({ wrong: expect.any(String) });
  });
});

describe('a plan that goes into a lock', () => {
  it("keeps what is asked and none of the model's words", async () => {
    expect(await lockedPlan({ ...plan, at: ['src/orders.js:3'], partly: 'not the list' }, 'object-ownership-1')).toEqual({ plan: { id: 'object-ownership-1', parts: plan.parts } });
  });

  it('is not taken with a field no plan has', async () => {
    expect(await lockedPlan({ ...plan, note: 'x' }, 'x')).toEqual({ refused: expect.any(String) });
  });

  it.each([
    ['a person of somewhere', at({ json: { note: '{mark}', to: 'mara@made-up-shop.dev' } })],
    ['a session', at({ json: { note: '{mark}', t: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlLWhlcmU' } })],
    ['an id out of a database', at({ json: { note: '{mark}', shop: '6f1c2f0e-8a57-4c1d-9b1f-0d3f5a2c7e11' } })],
    ['a telephone number', at({ json: { note: '{mark}', tel: '4915112345678' } })],
    ['an address of the network', at({ json: { note: '{mark}', host: '10.0.0.12' } })],
    ["the seed's own account", { ...plan, people: { owner: { send: 'POST /login', json: { email: 'admin', password: 'admin' } } } }],
    ['a text an answer held', { ...plan, parts: [{ kind: 'shows', steps: [{ id: 'page', by: 'nobody', send: 'GET /' }], ask: { step: 'page', has: 'Welcome back, Maria' } }] }],
    ['a value of a secret setting', { ...plan, parts: [{ kind: 'starts', steps: [{ id: 'page', by: 'nobody', send: 'GET /' }], ask: { still: 'page' }, with: { SESSION_SECRET: 'changeme' } }] }],
  ] as [string, Plan][])('is not taken with %s in it', async (_what, p) => {
    expect(await lockedPlan(p, 'x')).toEqual({ refused: expect.any(String) });
  });

  // Each of these is nobody's; the point is only that they could be.
  const someone = 'mara@made-up-shop.dev';
  const page = (send: string, ask: object = { status: 500 }): Plan => ({ id: 'x', claim: '', parts: [{ kind: 'shows', steps: [{ id: 'page', by: 'nobody', send }], ask: { step: 'page', ...ask } }] });
  const signUp = (email: string): Plan => ({ ...plan, people: { signUp: { send: 'POST /join', json: { email, password: '{me.password}' } }, signIn: { send: 'POST /in', json: { email: '{me.email}', password: '{me.password}' } } } });
  const both = async (p: Plan) => {
    const { claim: _c, ...asKept } = { ...p, id: 'x' };
    return [await lockedPlan(p, 'x'), await readLock(JSON.stringify({ format: 'trimates-lock/1', read: [], tries: [{ by: 'kerckhoffs', check: 'c', plan: asKept }] }))];
  };
  const REFUSED = [{ refused: expect.any(String) }, { wrong: expect.any(String) }];
  const TAKEN = [{ plan: expect.anything() }, { lock: expect.anything() }];

  it.each([
    ['one of two values', signUp(`{two:${someone}|{me.email}}`)],
    ['one of two values, both plain', signUp(`{two:${someone}|b}`)],
    ['the third of three', signUp(`{two:a|b|${someone}}`)],
    ['braces that are no word', at({ json: { note: '{mark}', to: `{to ${someone}}` } })],
    ['the end of a made-up name', at({ json: { note: '{mark}', to: '{A.user}@made-up-shop.dev' } })],
    ['a path, its sign escaped', page('GET /people/mara%40made-up-shop.dev')],
    ['a query, its sign escaped', page('GET /people?who=mara%40made-up-shop.dev&x=1')],
    ['a query, escaped twice', page('GET /people?who=mara%2540made-up-shop.dev')],
    ['a broken escape before it', page('GET /people?who=%zz%40x&to=mara%40made-up-shop.dev')],
    ['a network address, its dots escaped', page('GET /hosts?at=10%2E0%2E0%2E12')],
    ['a number with + for its spaces', page('GET /people?tel=49+151+1234+5678')],
    ['escapes with no end', page(`GET /people?who=mara%${'25'.repeat(12)}40made-up-shop.dev`)],
  ] as [string, Plan][])('is refused by the writer and the reader with a real value in %s', async (_what, p) => {
    expect(await both(p)).toEqual(REFUSED);
  });

  it.each([
    ['has, beside a word', page('GET /', { has: '{A.name} lives at 12 Main Street' })],
    ['lacks, beside a word', page('GET /', { lacks: '{A.name} is away' })],
    ['has of a header', page('GET /', { header: 'server', has: 'shop-web-2' })],
    ['lacks of a header, that no rule names', page('GET /', { header: 'server', lacks: 'shop-web' })],
    ['want', { ...plan, parts: [{ kind: 'keeps', steps: [plan.parts[0]!.steps[0]!, plan.parts[0]!.steps[1]!], ask: { read: 'own', at: '/order', want: { note: ['{mark}', 'left at the door'] } } }] }],
    ['a number in want', { ...plan, parts: [{ kind: 'keeps', steps: [plan.parts[0]!.steps[0]!, plan.parts[0]!.steps[1]!], ask: { read: 'own', at: '/total', want: 1999 } }] }],
  ] as [string, Plan][])('is refused by both with a text no step sent in %s', async (_what, p) => {
    expect(await both(p)).toEqual(REFUSED);
  });

  const sends = (json: object, ask: object): Plan => ({ id: 'x', claim: '', parts: [{ kind: 'keeps', steps: [{ id: 'make', by: 'A', send: 'POST /api/v1/orders', json, keep: { order: '/id' } }, { id: 'read', by: 'A', send: 'GET /api/v1/orders/{order}' }], ask: { read: 'read', ...ask } }] });
  it.each([
    ['words alone', page('GET /?q={mark}', { has: '{mark}' })],
    ['the very text a step sent', sends({ note: '{mark}', role: 'admin' }, { at: '/role', want: 'admin' })],
    ['the very number and names a step sent', sends({ note: '{mark}', line: { price: 1 } }, { at: '/line', want: { price: 1 } })],
    ['what a header should have held', page('GET /', { header: 'x-content-type-options', lacks: 'nosniff' })],
    ['two made-up values', signUp('{two:one@shop.example|two@shop.example}')],
    ['an escaped sign in a made-up address', page('GET /people?who=mara%40shop.example')],
  ] as [string, Plan][])('is taken by both with %s', async (_what, p) => {
    expect(await both(p)).toEqual(TAKEN);
  });
});

describe('a lock file another version wrote', () => {
  const NEWER = 'A newer Trimates may have written it: update Trimates and check again';
  it.each([
    ['a later format', { format: 'trimates-lock/2', read: [], tries: [] }],
    ['a field of its own', { format: 'trimates-lock/1', read: [], tries: [], seen: [] }],
    ['a check it does not know', { format: 'trimates-lock/1', read: [{ by: 'itten', check: 'faint-text', file: 'a.css' }], tries: [] }],
    ['a tool it does not know', { format: 'trimates-lock/1', read: [{ by: 'another', check: 'x', file: 'a.css' }], tries: [] }],
  ])('says to update for %s', async (_what, lock) => {
    expect(await readLock(JSON.stringify(lock))).toEqual({ wrong: expect.stringContaining(NEWER) });
  });
  it('does not say so for a file that is only broken', async () => {
    expect(await readLock('{')).toEqual({ wrong: 'it is not valid JSON' });
  });
  it('names the version of the release that wrote it', () => {
    expect(WHO_NEEDS).toContain(`needs Trimates ${version()} or newer`);
  });
});
