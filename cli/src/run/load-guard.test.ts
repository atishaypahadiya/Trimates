import { describe, expect, it } from 'vitest';

const { CAPS, claim, mayLoad, Refused, stillOurs, urlOn } = (await import(new URL('../../vmrun/guest/load-guard.mjs', import.meta.url).href)) as {
  CAPS: { rate: number; stepSeconds: number; runSeconds: number; open: number };
  Refused: new (why: string) => Error;
  claim: (sys?: Partial<Sys>) => App;
  stillOurs: (app: unknown) => App;
  urlOn: (app: unknown, path: unknown) => string;
  mayLoad: (app: unknown, step: Record<string, unknown>) => void;
};
type App = { port: number; base: string };
type Sys = {
  platform: string;
  pass: () => { uid: number; mode: number; file: boolean; text: string } | undefined;
  boot: () => string | undefined;
  uidOf: (user: string) => number | undefined;
  tcp: () => string;
  outside: () => string;
  now: () => number;
};

const BOOT = '0f3f5e6a-9d0f-4f0e-8a57-0d1c5f0f4c11';
const APP = 1001;
const hex = (port: number) => port.toString(16).toUpperCase().padStart(4, '0');
const row = (address: string, port: number, uid: number, state = '0A') => `   0: ${address}:${hex(port)} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000  ${uid}        0 12345 1 0000000000000000 100 0 0 10 0`;
const HEAD = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode';
const PASS = { format: 'trimates-load/1', boot: BOOT, port: 3000, wall: { holds: true, probes: [{ result: 'blocked' }, { result: 'blocked' }] } };
const vm = (o: Partial<Sys> & { says?: unknown; at?: { uid?: number; mode?: number; file?: boolean } } = {}): Sys => ({
  platform: 'linux',
  pass: () => ({ uid: 0, mode: 0o644, file: true, text: JSON.stringify(o.says ?? PASS), ...o.at }),
  boot: () => BOOT,
  uidOf: () => APP,
  tcp: () => [HEAD, row('0100007F', 5432, 105), row('00000000', 3000, APP)].join('\n'),
  outside: () => 'blocked',
  now: () => 0,
  ...o,
});
const why = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof Refused ? e.message : `not a refusal: ${(e as Error).stack}`;
  }
  return 'let through';
};

describe('load goes only to the app Trimates started, in Trimates’ own VM, with the wall seen to hold', () => {
  it('lets that one through, by the address of this machine alone', () => {
    const app = claim(vm());
    expect(urlOn(app, '/orders?page=2')).toBe('http://127.0.0.1:3000/orders?page=2');
  });

  it('never on a Mac, whatever else is there', () => {
    for (const platform of ['darwin', 'win32', 'freebsd', '']) expect(why(() => claim(vm({ platform })))).toMatch(/only in a VM Trimates made/);
    // This very machine, asked as it is: a test runner is no such VM either.
    expect(why(() => claim())).toMatch(/only in a VM Trimates made/);
  });

  it('not without the pass root leaves in the VM, or with one somebody else could have written', () => {
    expect(why(() => claim(vm({ pass: () => undefined })))).toMatch(/only in a VM Trimates made/);
    for (const at of [{ uid: APP }, { mode: 0o666 }, { mode: 0o664 }, { mode: 0o646 }, { file: false }]) expect([at, why(() => claim(vm({ at })))]).toEqual([at, expect.stringMatching(/not root’s alone/)]);
    for (const text of ['', 'null', '[]', '{', '{"format":"other"}']) expect(why(() => claim(vm({ pass: () => ({ uid: 0, mode: 0o644, file: true, text }) })))).toMatch(/cannot be read/);
  });

  it('not with a pass of another machine, or of this one before it was started again', () => {
    for (const boot of ['1f3f5e6a-9d0f-4f0e-8a57-0d1c5f0f4c11', '', undefined]) expect(why(() => claim(vm({ boot: () => boot })))).toMatch(/another machine/);
    expect(why(() => claim(vm({ says: { ...PASS, boot: undefined }, boot: () => undefined })))).toMatch(/another machine/);
  });

  it('not when the wall was not seen to hold, whole', () => {
    const walls = [undefined, null, {}, { holds: true }, { holds: true, probes: [] }, { holds: 'true', probes: PASS.wall.probes }, { ...PASS.wall, holds: false }, { holds: true, probes: [{ result: 'blocked' }, { result: 'reached' }] }];
    for (const wall of walls) expect([wall, why(() => claim(vm({ says: { ...PASS, wall } })))]).toEqual([wall, expect.stringMatching(/wall was not seen to hold/)]);
    for (const got of ['reached', 'no answer', '']) expect(why(() => claim(vm({ outside: () => got })))).toMatch(/wall does not hold now/);
  });

  it('not to a port nobody listens on, or that somebody else than the app does', () => {
    const on = (...rows: string[]) => vm({ tcp: () => [HEAD, ...rows].join('\n') });
    expect(why(() => claim(on()))).toMatch(/nobody listens/);
    expect(why(() => claim(on(row('0100007F', 3001, APP))))).toMatch(/nobody listens/);
    expect(why(() => claim(on(row('0100007F', 3000, APP, '01'))))).toMatch(/nobody listens/);
    for (const uid of [0, 105, 1002]) expect(why(() => claim(on(row('0100007F', 3000, uid))))).toMatch(/not the app’s/);
    // Both could answer, and which one does is not known.
    expect(why(() => claim(on(row('0100007F', 3000, APP), row('00000000', 3000, 105))))).toMatch(/not the app’s/);
    expect(why(() => claim(vm({ uidOf: () => undefined })))).toMatch(/not the app’s/);
    expect(why(() => claim({ ...on(row('0100007F', 3000, 0)), uidOf: () => 0 }))).toMatch(/not the app’s/);
    for (const port of [0, -1, 65536, '3000', 1.5, undefined, null]) expect(why(() => claim(vm({ says: { ...PASS, port } })))).toMatch(/not a port/);
  });

  it('takes no address from anywhere: a path leads nowhere else', () => {
    const app = claim(vm());
    for (const path of ['//evil.example/x', 'http://evil.example/x', '/\\evil.example/x', '\\\\evil.example', 'x', '', '@evil.example', '/\t/evil.example', '/x\r\nHost: evil.example', null, 7, {}]) expect([path, why(() => urlOn(app, path))]).toEqual([path, expect.stringMatching(/path/)]);
  });

  it('takes nothing for the app but what it let through itself', () => {
    const app = claim(vm());
    for (const fake of [{ ...app }, JSON.parse(JSON.stringify(app)), { port: 3000, base: 'http://evil.example' }, 'http://127.0.0.1:3000', null, undefined]) for (const f of [() => urlOn(fake, '/'), () => stillOurs(fake), () => mayLoad(fake, { method: 'GET', rate: 1, seconds: 1, open: 1 })]) expect(why(f)).toMatch(/only to the app/);
    expect(() => { app.base = 'http://evil.example'; }).toThrow(TypeError);
  });

  it('asks all of it again before every step', () => {
    let sys = vm();
    const live: Sys = { platform: 'linux', pass: () => sys.pass(), boot: () => sys.boot(), uidOf: () => APP, tcp: () => sys.tcp(), outside: () => sys.outside(), now: () => 0 };
    const app = claim(live);
    const step = { method: 'GET', rate: 5, seconds: 5, open: 10 };
    expect(why(() => mayLoad(app, step))).toBe('let through');
    for (const [now, said] of [[vm({ outside: () => 'reached' }), /wall/], [vm({ tcp: () => HEAD }), /nobody listens/], [vm({ tcp: () => [HEAD, row('0100007F', 3000, 105)].join('\n') }), /not the app’s/], [vm({ pass: () => undefined }), /only in a VM/], [vm({ says: { ...PASS, port: 3001 } }), /nobody listens/], [vm({ says: { ...PASS, port: 3001 }, tcp: () => [HEAD, row('0100007F', 3001, APP)].join('\n') }), /another port/]] as const) {
      sys = now;
      expect(why(() => mayLoad(app, step))).toMatch(said);
    }
  });

  it('only reads, and never more than the caps, in one step or in all', () => {
    const steps = { method: 'GET', rate: 5, seconds: 5, open: 10 };
    const one = (o: object) => why(() => mayLoad(claim(vm()), { ...steps, ...o }));
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'get', '', undefined]) expect(one({ method })).toMatch(/only reads/);
    for (const o of [{ rate: CAPS.rate + 1 }, { seconds: CAPS.stepSeconds + 1 }, { open: CAPS.open + 1 }]) expect(one(o)).toMatch(/over the cap/);
    for (const v of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '5', undefined, null]) for (const k of ['rate', 'seconds', 'open']) expect([k, v, one({ [k]: v })]).toEqual([k, v, expect.stringMatching(/over the cap|positive number/)]);
    let at = 0;
    const app = claim(vm({ now: () => at }));
    at = (CAPS.runSeconds - 5) * 1000;
    expect(why(() => mayLoad(app, steps))).toBe('let through');
    at += 1;
    expect(why(() => mayLoad(app, steps))).toMatch(/time for all steps/);
    expect(CAPS).toEqual({ rate: 200, stepSeconds: 20, runSeconds: 480, open: 400 });
    expect(() => { CAPS.rate = 1e6; }).toThrow(TypeError);
  });

  it('finds the app on either kind of address of this machine, and says which to ask', () => {
    const six = (tcp: string) => claim(vm({ tcp: () => [HEAD, tcp].join('\n') }));
    expect(six(row('00000000000000000000000000000000', 3000, APP)).base).toBe('http://127.0.0.1:3000');
    expect(six(row('00000000000000000000000001000000', 3000, APP)).base).toBe('http://[::1]:3000');
    expect(why(() => six(row('0501A8C0', 3000, APP)))).toMatch(/nobody listens/);
  });
});
