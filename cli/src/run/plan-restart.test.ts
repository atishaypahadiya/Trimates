import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Held } from './full-strength.js';
import { checkedPlans, type Plan, readPlans } from './plan.js';
// @ts-expect-error the VM's own program, plain JavaScript
import { checkPlan, copyOf, runPlans } from '../../vmrun/guest/plan.mjs';
// @ts-expect-error the VM's own program, plain JavaScript
import { givenAnyway, mayChange, restarter, serve, turnedFor } from '../../vmrun/guest/restart.mjs';

type Env = Record<string, string | undefined>;
type Turned = { state: string; given?: boolean; changed?: boolean; named?: boolean };
type App = { rows: { text: string }[]; env: Env; on: (path: string, method: string, b: Record<string, unknown>) => [number, unknown] };
const open: Server[] = [];
afterAll(() => open.forEach((s) => s.close()));

// An app and what starts it: start gives false where the app would have ended.
async function copy(env: Env, start: (a: App) => boolean | 'dies later', more: { on?: (a: App) => App['on']; change?: Env; turned?: Partial<Turned>; first?: false } = {}) {
  const a: App = { rows: [], env, on: () => [200, {}] };
  if (more.on) a.on = more.on(a);
  const asked: string[] = [];
  let server: Server | undefined;
  let port = 0;
  const stop = () => new Promise<void>((done) => (server?.listening ? (server.close(() => done()), server.closeAllConnections()) : done()));
  const up = async (): Promise<boolean> => {
    await stop();
    const goes = start(a);
    if (!goes) return false;
    server = createServer((q, r) => {
      let text = '';
      q.on('data', (d) => (text += d));
      q.on('end', () => {
        const [status, body] = a.on(q.url!, q.method!, text ? JSON.parse(text) : {});
        r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      });
    });
    open.push(server);
    await new Promise<void>((done) => server!.listen(port, '127.0.0.1', done));
    port = (server.address() as { port: number }).port;
    if (goes === 'dies later') setTimeout(() => void stop(), 60);
    return true;
  };
  await up();
  const url = `http://127.0.0.1:${port}`;
  if (more.first === false) await stop();
  const restart = async ({ as }: { as: string }): Promise<Turned & { url?: string; ms: number }> => {
    asked.push(as);
    a.env = as === 'with' ? { ...env, ...more.change } : env;
    const is = await up();
    return { state: is ? 'up' : 'exited', ms: 5, ...(is ? { url } : {}), changed: true, ...(as === 'with' ? more.turned : {}) };
  };
  return { url, restart, asked, a };
}

const START = (change: Record<string, unknown>, want: string) => ({ kind: 'starts', with: change, steps: [{ id: 'up', by: 'nobody', send: 'GET /' }], ask: { still: 'up', want } });
const AGAIN = (add = true) => ({ kind: 'again', steps: [...(add ? [{ id: 'add', by: 'nobody', send: 'POST /notes', json: { text: '{mark}' } }] : []), { id: 'list', by: 'nobody', send: 'GET /notes' }], ask: { list: 'list', has: 'first', ...(add ? { add: 'add' } : {}) } });
const ROUTES = ['GET /', 'GET /notes', 'POST /notes'];
const plan = (part: object) => ({ id: 'r1', claim: 'c', parts: [part] }) as unknown as Plan;
const run = async (part: object, c: Awaited<ReturnType<typeof copy>>) => {
  expect(checkPlan(plan(part), ROUTES)).toBeUndefined();
  return (await runPlans([plan(part)], copyOf({ url: c.url, restart: c.restart, settleMs: 150 })))[0].parts[0];
};
const needs = (name: string) => (a: App) => a.env[name] !== undefined;

describe('a copy started with a setting left out', () => {
  const without = (want: string, start: Parameters<typeof copy>[1], turned: Partial<Turned> = {}, more: Parameters<typeof copy>[2] = {}) =>
    copy({ DB_USER: 'app' }, start, { change: { DB_USER: undefined }, turned, ...more }).then(async (c) => ({ r: await run(START({ DB_USER: null }, want), c), c }));

  it('shows an app that ends without it, and refutes that where it starts all the same', async () => {
    const { r, c } = await without('stops', needs('DB_USER'));
    expect(r).toMatchObject({ state: 'seen', facts: { stopped: true } });
    expect(c.asked).toEqual(['with', 'was']);
    expect((await without('stops', () => true)).r).toMatchObject({ state: 'refuted', facts: { stopped: false } });
  });

  it('shows an app that says nothing of it, and refutes that only where the app names it as it ends', async () => {
    expect((await without('starts', () => true)).r).toMatchObject({ state: 'seen' });
    expect((await without('starts', needs('DB_USER'), { named: true })).r).toMatchObject({ state: 'refuted' });
    expect((await without('starts', needs('DB_USER'))).r).toMatchObject({ state: 'none', kind: 'control-failed' });
  });

  it('counts an app that ends a while after its first answer as one that ends', async () => {
    const late = (a: App) => (a.env.DB_USER ? true : 'dies later' as const);
    expect((await without('stops', late)).r).toMatchObject({ state: 'seen', facts: { stopped: true } });
  });

  it('is no answer when the app does not start again as it was either', async () => {
    let n = 0;
    expect((await without('stops', () => ++n === 1)).r).toMatchObject({ state: 'none', kind: 'control-failed' });
  });

  it('is no answer when a file gives the setting after all, or when nothing was changed and it ended', async () => {
    expect((await without('stops', () => true, { given: true })).r).toMatchObject({ state: 'none', kind: 'setting' });
    expect((await without('stops', needs('DB_USER'), { changed: false })).r).toMatchObject({ state: 'none' });
  });

  it('is no answer when it answers otherwise than before, or neither answers nor ends', async () => {
    const on = (a: App): App['on'] => () => [a.env.DB_USER ? 200 : 500, {}];
    expect((await without('stops', () => true, {}, { on })).r).toMatchObject({ state: 'none' });
    expect((await without('stops', () => true, { state: 'not-listening' })).r).toMatchObject({ state: 'none' });
  });

  it('is no answer when something else starts the app again as it ends', async () => {
    const c = await copy({ DB_USER: 'app' }, () => true, { change: { DB_USER: undefined } });
    let n = 0;
    const p = plan(START({ DB_USER: null }, 'stops'));
    const got = await runPlans([p], copyOf({ url: c.url, restart: c.restart, settleMs: 10, socket: () => String(n++) }));
    expect(got[0].parts[0]).toMatchObject({ state: 'none', kind: 'control-failed' });
  });

  it('starts an app that an earlier plan had ended, and is no answer where nothing can start one', async () => {
    const c = await copy({ DB_USER: 'app' }, needs('DB_USER'), { change: { DB_USER: undefined }, first: false });
    expect(await run(START({ DB_USER: null }, 'stops'), c)).toMatchObject({ state: 'seen' });
    expect(c.asked).toEqual(['was', 'with', 'was']);
    const up = await copy({}, () => true);
    expect(await run(START({ DB_USER: null }, 'stops'), { ...up, restart: undefined as never })).toMatchObject({ state: 'none', kind: 'not-expressible' });
  });

  it('comes after every other plan, which may need who is signed in', async () => {
    const c = await copy({}, () => true, { on: () => () => [200, []] });
    const shows = { kind: 'shows', steps: [{ id: 'x', by: 'nobody', send: 'GET /' }], ask: { step: 'x', status: 200 } };
    const at: number[] = [];
    const restart = (x: { as: string }) => (at.push(c.asked.length), c.restart(x));
    const p = { ...plan(START({ DB_USER: null }, 'starts')), parts: [START({ DB_USER: null }, 'starts'), shows] };
    const copied = copyOf({ url: c.url, restart, settleMs: 10 });
    const got = await runPlans([p], copied);
    expect(got[0].parts.map((x: { state: string }) => x.state)).toEqual(['seen', 'seen']);
    expect(at).toHaveLength(2);
  });
});

describe('a copy started again as it was', () => {
  const notes = (each: (a: App) => void, list = (a: App): unknown => a.rows) =>
    copy({}, (a) => (each(a), true), { on: (a) => (path, method, b) => (path !== '/notes' ? [200, {}] : method === 'POST' ? (a.rows.push({ text: String(b.text) }), [201, {}]) : [200, list(a)]) });
  const first = (a: App) => void a.rows.push({ text: 'first' });
  const once = (a: App) => void (a.rows.some((r) => r.text === 'first') || first(a));

  it('shows one that adds a thing at every start, and refutes that where it adds it once', async () => {
    expect(await run(AGAIN(), await notes(first))).toMatchObject({ state: 'seen', facts: { more: 1 } });
    expect(await run(AGAIN(false), await notes(first))).toMatchObject({ state: 'seen' });
    expect(await run(AGAIN(), await notes(once))).toMatchObject({ state: 'refuted' });
  });

  it('is no answer from a list that is full, that keeps nothing, that grows by itself or does not show the thing', async () => {
    let n = 0;
    const full = await notes(first, (a) => a.rows.slice(0, 2));
    expect(await run(AGAIN(), full)).toMatchObject({ state: 'none' });
    expect(await run(AGAIN(), await notes((a) => { a.rows.length = 0; first(a); }))).toMatchObject({ state: 'none' });
    expect(await run(AGAIN(), await notes(once, (a) => [...a.rows, ...Array.from({ length: n++ }, () => ({ text: 'first' }))]))).toMatchObject({ state: 'none' });
    expect(await run(AGAIN(), await notes(() => {}))).toMatchObject({ state: 'none' });
    expect(await run(AGAIN(false), await notes(once))).toMatchObject({ state: 'none' });
  });
});

describe('what a plan may start the app with', () => {
  const refuses = (part: object) => checkPlan(plan(part), ROUTES);
  it('is one setting, for this kind alone', () => {
    expect(refuses(START({ A_B: null, C_D: null }, 'stops'))).toMatch(/one setting/);
    expect(refuses(START({}, 'stops'))).toMatch(/one setting/);
    expect(refuses(START({ A_B: 3 }, 'stops'))).toMatch(/A_B/);
    expect(refuses(START({ A_B: 'a\nb' }, 'stops'))).toMatch(/A_B/);
    expect(refuses(START({ A_B: null }, 'dies'))).toMatch(/want/);
    expect(refuses({ ...AGAIN(), with: { A_B: null } })).toMatch(/with/);
    expect(refuses({ ...AGAIN(), ask: { ...AGAIN().ask, has: '{mark}' } })).toMatch(/has/);
    expect(refuses({ ...START({ A_B: null }, 'stops'), steps: [{ id: 'up', by: 'A', send: 'GET /' }] })).toMatch(/nobody/);
  });

  it('never turns a protection off, nor changes how the program itself runs', () => {
    for (const [n, v] of [['NODE_ENV', null], ['NODE_ENV', 'development'], ['ALLOW_DEV_DEFAULTS', 'true'], ['RATE_LIMIT_ENABLED', null], ['CSRF_TOKEN_CHECK', null], ['DISABLE_AUTH', 'true'], ['NODE_OPTIONS', 'x'], ['LD_PRELOAD', 'x'], ['BASH_ENV', 'x'], ['PATH', null], ['PORT', null], ['NEXT_PUBLIC_API', null]] as const) {
      expect([n, mayChange(n, v)]).toEqual([n, expect.any(String)]);
    }
    for (const [n, v] of [['MONGO_USER', null], ['JWT_SECRET', null], ['ADMIN_INITIAL_PASSWORD', 'RODO2026'], ['MINIO_USE_SSL', null]] as const) expect([n, mayChange(n, v)]).toEqual([n, undefined]);
  });

  it('is named by the code, value and all', async () => {
    const all: Record<string, string> = { 'env.ts': "const BAD = 'RODO2026';\nexport const p = process.env.ADMIN_PASS ?? BAD;", 'b.ts': "const x = 'elsewhere';" };
    const files = { files: Object.keys(all), read: (f: string) => all[f] };
    const why = async (change: Record<string, unknown>, f: typeof files | undefined = files) => (await checkedPlans([plan(START(change, 'stops'))], ROUTES, f)).refused[0]?.why;
    expect(await why({ ADMIN_PASS: null })).toBeUndefined();
    expect(await why({ ADMIN_PASS: 'RODO2026' })).toBeUndefined();
    expect(await why({ ADMIN_PASS: 'elsewhere' })).toMatch(/names no such value/);
    expect(await why({ OTHER: null })).toMatch(/names OTHER/);
    expect((await checkedPlans([plan(START({ ADMIN_PASS: null }, 'stops'))], ROUTES)).refused).toHaveLength(1);
  });
});

describe('the one that starts the app again', () => {
  it('changes only what its own copy of the plan says', () => {
    const recipe = { env: { DB_USER: 'app', X: '1' }, plans: { plans: [plan(START({ DB_USER: null }, 'stops')), { ...plan(START({ NODE_ENV: 'development' }, 'stops')), id: 'r2' }] } };
    expect(turnedFor(recipe, { plan: 'r1', part: 0, as: 'with' })).toEqual({ env: { X: '1' }, name: 'DB_USER', value: null, changed: true });
    expect(turnedFor(recipe, { plan: 'r1', part: 0, as: 'was' })).toMatchObject({ env: recipe.env });
    for (const ask of [{ plan: 'r2', part: 0, as: 'with' }, { plan: 'r9', part: 0, as: 'with' }, { plan: 'r1', part: 4, as: 'with' }, { plan: 'r1', part: 0, as: 'x' }, null]) expect(turnedFor(recipe, ask)).toBeUndefined();
  });

  it('sees a setting the start command gives by itself', () => {
    expect(givenAnyway('A_B', null, ['X=1\0A_B=2\0'])).toBe(true);
    expect(givenAnyway('A_B', null, ['X=1\0OTHER_A_B=2\0'])).toBe(false);
    expect(givenAnyway('A_B', 'v', ['A_B=v\0'])).toBe(false);
    expect(givenAnyway('A_B', 'v', ['A_B=2\0'])).toBe(true);
  });

  it('is asked over a socket, and says nothing where there is none', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tm-again-'));
    try {
      const at = join(dir, 's');
      expect(restarter(at)).toBeUndefined();
      const server = await serve(at, async (q: { as: string }) => ({ state: 'up', url: 'http://127.0.0.1:1', as: q.as }));
      expect(await restarter(at)({ plan: 'r1', part: 0, as: 'was' })).toMatchObject({ state: 'up', as: 'was' });
      server.close();
      expect(await restarter(at, () => true)({ plan: 'r1', part: 0, as: 'was' })).toMatchObject({ state: 'none' });
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

describe('what is said of a copy started otherwise', () => {
  const said = async (part: object, r: object, held: Held = () => undefined) =>
    (await readPlans(JSON.stringify({ format: 'trimates-plans/1', plans: [{ id: 'r1', parts: [{ sent: [{ id: 'up' }, { id: 'list' }], ...r }] }] }), { plans: [plan(part)], routes: ROUTES, held, files: { files: [], read: () => undefined }, say: (s) => s }))[0]!.parts[0]!;
  const S = START({ DB_USER: null }, 'stops');

  it('names the setting and the control, and a secret’s value never', async () => {
    expect((await said(S, { state: 'seen', facts: { stopped: true, named: true } })).said).toBe('started with DB_USER left out, the app ended, and its log names that setting; started as it had been, it answered again, on GET /');
    expect((await said(S, { state: 'refuted', facts: { stopped: false } })).said).toBe('started with DB_USER left out, the app answered as it had before, on GET /');
    expect((await said(START({ ADMIN_PASS: 'RODO2026' }, 'stops'), { state: 'seen', facts: { stopped: true } })).said).toMatch(/^started with ADMIN_PASS set to a value its code names, the app ended; /);
    expect((await said(AGAIN(), { state: 'seen', facts: { more: 1 } })).said).toBe('GET /notes held 1 more of what the claim names after each of two starts, with nothing sent that adds one');
  });

  it('is never a proof, whatever the VM says', async () => {
    expect((await said(S, { state: 'held', facts: { stopped: true } })).state).toBe('seen');
  });

  it('refutes nothing where another setting may be why, wherever the code reads it', async () => {
    const asked: string[][] = [];
    const by = (...names: string[]): Held => Object.assign((_: string, routes: string[]) => (asked.push(routes), names.length ? `its ${names[0]} is made up` : undefined), { names: () => names });
    expect(await said(S, { state: 'refuted', facts: {} }, by('NODE_ENV', 'DB_USER'))).toMatchObject({ state: 'none', kind: 'setting' });
    expect(await said(S, { state: 'refuted', facts: {} }, by('DB_USER'))).toMatchObject({ state: 'refuted' });
    expect(asked[0]).toEqual([]);
  });
});
