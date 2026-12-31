import { describe, expect, it } from 'vitest';
import { type Lock, lockedPlan, lockText, readLock } from './lock.js';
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
  it('is written in one order whatever order its locks came in, and read back whole', async () => {
    const text = lockText(undefined, LOCK);
    expect(JSON.parse(text)).toEqual({ format: 'trimates-lock/1', ...LOCK });
    expect(text.endsWith('}\n')).toBe(true);
    expect(await readLock(text)).toEqual({ lock: LOCK });
    const more = { read: [{ by: 'kerckhoffs' as const, check: 'csp-missing', file: 'server.js' }, { by: 'erlang' as const, check: 'no-timeout', file: 'a.js' }], tries: [] };
    expect(lockText(LOCK, more)).toBe(lockText({ ...more, tries: LOCK.tries }, { read: LOCK.read, tries: [] }));
    // A lock that is there already is not written twice.
    expect(lockText(LOCK, LOCK)).toBe(text);
  });

  it.each([
    ['is no JSON', '{'],
    ['has another format', { format: 'trimates-lock/2' }],
    ['holds something else besides', { note: 'x' }],
    ['lacks a list', { tries: undefined }],
    ['names a tool that reads no code', { read: [{ by: 'itten', check: 'gap', file: 'a.css' }] }],
    ['names a file outside the project', { read: [{ by: 'erlang', check: 'no-timeout', file: '../a.js' }] }],
    ['says more of a lock than it holds', { read: [{ by: 'erlang', check: 'no-timeout', file: 'a.js', line: 3 }] }],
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

  it.each([
    ['a person of somewhere', at({ json: { note: '{mark}', to: 'maria@shop.io' } })],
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

  it('may say what a header should have held, which is no answer of the app', async () => {
    const p: Plan = { id: 'x', claim: '', parts: [{ kind: 'shows', steps: [{ id: 'page', by: 'nobody', send: 'GET /' }], ask: { step: 'page', header: 'x-content-type-options', lacks: 'nosniff' } }] };
    expect(await lockedPlan(p, 'x')).toHaveProperty('plan');
  });
});
