import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { type AddressInfo, connect, createServer } from 'node:net';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { type Plan, type PlanPart, checkedPlans, readPlans } from './plan.js';
// @ts-expect-error the VM's own program, plain JavaScript
import { copyOf, peopleOf, runPlans, standsClear } from '../../vmrun/guest/plan.mjs';

// Small apps that once got a wrong answer out of a plan, and true holes beside the same app with the hole closed.
// safe: the claim is false of it, so it is never held. hole: the claim is true of it, so it is never refuted. Where the
// answer is certain, it stands in place of true. Each says what is so of the app, whatever a plan makes of it today.
type Trap = {
  safe?: true | 'refuted' | 'shown' | 'seen';
  hole?: true | 'held' | 'seen' | 'shown';
  closed?: true | 'refuted';
  // Words the sentence has to hold, where a shorter one was once untrue.
  says?: string;
  // The plan itself is one that must not be tried.
  refused?: true;
  // The program still says what is not so, and the test fails once it no longer does: then this goes.
  wrong?: true;
  // That the part's own file was refused is so; the claim speaks of more, and has no answer by it.
  narrow?: true;
  // Rightly no answer, since nobody could be signed in.
  nobody?: true;
  workers?: number;
  second?: string;
  people?: Plan['people'];
  parts: PlanPart[];
  app: (c: object) => object;
};
const START = fileURLToPath(new URL('./traps/start.mjs', import.meta.url));
const { PEOPLE, routesOf } = (await import(new URL('./traps/frame.mjs', import.meta.url).href)) as { PEOPLE: Plan['people']; routesOf: (t: Trap) => { routes: object } };

const free = () => new Promise<number>((done) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
const listens = (port: number) => new Promise<boolean>((done) => { const c = connect(port, '127.0.0.1', () => { c.destroy(); done(true); }).on('error', () => done(false)); });
// A Mac has no /proc, where plan.mjs looks for the app's processes.
const workersOf = (pid: number) => execFileSync('ps', ['-axo', 'ppid=,pid='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().split(/\s+/)).filter(([parent]) => parent === String(pid)).map(([, child]) => child);

async function said(file: string, name: string, trap: Trap, closed: boolean, env: Record<string, string> = {}, waits: { watchMs?: number; downMs?: number; besideMs?: number; unrest?: () => () => number } = {}) {
  const routes = Object.keys(routesOf(trap).routes);
  const { good, refused } = await checkedPlans([{ id: 't', claim: name, people: trap.people ?? PEOPLE, parts: trap.parts }], routes);
  if (refused.length) return { refused: refused[0]!.why };
  const port = await free();
  const run = () => spawn(process.execPath, [START, file, name, closed ? 'closed' : 'open'], { env: { PATH: process.env.PATH, PORT: String(port), NODE_ENV: 'production', ...env }, stdio: 'ignore' });
  // Not expect.poll: it belongs to one test, and these run side by side.
  const until = async (up: boolean) => { for (const end = Date.now() + 15_000; (await listens(port)) !== up && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50)); };
  let child = run();
  const restart = async () => { child.kill(); await until(false); child = run(); await until(true); return { state: 'up' }; };
  try {
    await until(true);
    const url = `http://127.0.0.1:${port}`;
    const people = await peopleOf(url, good[0]!.people);
    const inApp = (f: string) => f.startsWith(dirname(START)) && existsSync(f);
    const plans = await runPlans(good, copyOf({ url, people, production: true, watchMs: 600, downMs: 500, unrest: () => () => 0, ...waits, restart, laterMs: 100, sockets: { openMs: 1500, ackMs: 500, settleMs: 40, hearMs: 250 }, routes, has: inApp, second: trap.second, ...(trap.second ? { apart: () => true } : {}), procs: () => [String(child.pid), ...workersOf(child.pid!)] }));
    const [result] = await readPlans(JSON.stringify({ format: 'trimates-plans/1', plans }), { plans: good, routes, held: () => undefined, files: { files: ['server.mjs'], read: () => String(trap.app) }, say: (s) => s });
    return result!;
  } finally {
    child.kill();
  }
}

vi.setConfig({ maxConcurrency: 4 });
for (const kind of ['access', 'signin', 'answers', 'sockets', 'shown']) {
  const file = fileURLToPath(new URL(`./traps/${kind}.mjs`, import.meta.url));
  const { traps } = (await import(file)) as { traps: Record<string, Trap> };
  const apps = Object.entries(traps).flatMap(([name, trap]) => [
    { name: `${trap.safe ? 'safe' : 'a hole'}: ${name}`, key: name, trap, closed: false, never: trap.safe ? 'held' : 'refuted', sure: trap.safe ?? trap.hole },
    ...(trap.closed ? [{ name: `closed: ${name}`, key: name, trap, closed: true, never: 'held', sure: trap.closed }] : []),
  ]);
  describe.concurrent(kind, () => {
    for (const { name, key, trap, closed, never, sure } of apps) {
      (trap.wrong && !closed ? it.fails : it)(name, async () => {
        const got = await said(file, key, trap, closed);
        if ('refused' in got) return expect(trap.refused, got.refused).toBe(true);
        const why = got.parts.map((p) => `${p.state}: ${p.said}`).join('\n');
        // An answer that never came to the question would pass for a careful one.
        if (!trap.nobody) for (const p of got.parts) expect(p.kind ?? 'control-failed', why).toBe('control-failed');
        if (trap.says) expect(why).toContain(trap.says);
        expect(got.state, why).not.toBe(never);
        // By its parts: a refuted shows is said as such, and leaves the whole claim without an answer.
        for (const p of got.parts) {
          if (!trap.narrow) expect(p.state, why).not.toBe(never);
          if (typeof sure === 'string') expect(p.state, why).toBe(sure);
        }
      });
    }
  });
}

// GitHub's slower machine once had the ordinary request's mail end the app just as the odd one was on its way.
describe.concurrent('on a slow machine, what the ordinary request set going', () => {
  const file = fileURLToPath(new URL('./traps/answers.mjs', import.meta.url));
  const times = Array.from({ length: 50 }, (_, i) => 160 + 14 * i);
  it.each(times.map((ms, i) => [ms, [0, 40, 120][i % 3]!]))('ends the app after %i ms, with answers up to %i ms late, and is not laid at the odd one’s door', async (ms, slow) => {
    const { traps } = (await import(file)) as { traps: Record<string, Trap> };
    const key = ms % 4 ? 'the odd one is refused, and the mail of the ordinary one ends the app meanwhile' : 'the third try to send a receipt ends the app, whatever was ordered';
    const got = await said(file, key, traps[key]!, false, { LATE: String(ms), SLOW: String(slow) }, { watchMs: 150, downMs: 400 });
    if ('refused' in got) throw new Error(got.refused);
    expect(got.state, got.parts.map((p) => p.said).join()).not.toBe('held');
  });
});

// GitHub's slower machine once took an ordinary answer for so long that a second's wait beside it was called none.
describe.concurrent('an app that answers nobody else for three seconds', () => {
  const file = fileURLToPath(new URL('./traps/answers.mjs', import.meta.url));
  const key = 'everybody waits for more than a second while one long comment is looked at';
  it.each([[0, 'seen'], [110, 'seen'], [400, 'none']])('is not said to have gone on answering when each answer takes %i ms anyway', async (steady, state) => {
    const { traps } = (await import(file)) as { traps: Record<string, Trap> };
    const got = await said(file, key, traps[key]!, false, { STEADY: String(steady) });
    if ('refused' in got) throw new Error(got.refused);
    expect(got.state, got.parts.map((p) => p.said).join()).toBe(state);
  });
});

describe.concurrent('what a slow machine can hide is never said to be refuted', () => {
  const answers = fileURLToPath(new URL('./traps/answers.mjs', import.meta.url));
  const on = async (file: string, key: string, closed: boolean, env: Record<string, string>, waits: Parameters<typeof said>[5]) => {
    const { traps } = (await import(file)) as { traps: Record<string, Trap> };
    const got = await said(file, key, traps[key]!, closed, env, waits);
    if ('refused' in got) throw new Error(got.refused);
    return got;
  };
  const LONG = 'everybody waits for more than a second while one long comment is looked at';
  it('says nothing where the others asked too late to have to wait for long', async () => {
    expect((await on(answers, LONG, false, {}, { besideMs: 2700 })).state).toBe('none');
    expect((await on(answers, LONG, false, {}, { besideMs: 5000 })).state).toBe('none');
    expect((await on(answers, LONG, true, {}, {})).state).toBe('refuted');
  });
  it('watches for longer where the app takes long to answer, and still sees it end', async () => {
    const got = await on(answers, 'a message is held back for a moment, and only then ends the app', false, { STEADY: '280' }, { watchMs: 100 });
    expect(['seen', 'held'], got.parts.map((p) => p.said).join()).toContain(got.state);
  });
  it('says nothing where the machine itself stood still meanwhile', async () => {
    const got = await on(answers, LONG, true, {}, { unrest: () => () => 1200 });
    expect([got.state, got.parts[0]!.said]).toEqual(['none', expect.stringContaining('the machine stood still')]);
  });
});

// GitHub's slower machine once drowned an 18 ms hash in its own answers, and the two were called the same.
describe.concurrent('a hash made only for an account that exists, on a slow machine', () => {
  const file = fileURLToPath(new URL('./traps/signin.mjs', import.meta.url));
  const key = 'a quick hash is made only for an account that exists';
  const slow = [0, 6, 12, 20, 35, 80, 150].flatMap((steady) => [0, 10, 25, 60, 120].map((late) => [steady, late] as const));
  it.each(slow)('is not said to be no difference when an answer takes %i ms and up to %i more', async (steady, late) => {
    const { traps } = (await import(file)) as { traps: Record<string, Trap> };
    const got = await said(file, key, traps[key]!, false, { STEADY: String(steady), SLOW: String(late) });
    if ('refused' in got) throw new Error(got.refused);
    expect(['seen', 'none'], got.parts.map((p) => p.said).join()).toContain(got.state);
  });
});

// GitHub's busy machine once had an app say who has an account, by time alone, when it says nothing of the kind.
describe.concurrent('a time that is the machine’s own', () => {
  const file = fileURLToPath(new URL('./traps/signin.mjs', import.meta.url));
  const salt = 'the salt of an account stays, and one is made up anew for an address nobody has';
  const on = async (key: string, closed: boolean, env: Record<string, string>) => {
    const { traps } = (await import(file)) as { traps: Record<string, Trap> };
    const got = await said(file, key, traps[key]!, closed, env);
    if ('refused' in got) throw new Error(got.refused);
    return { state: got.state, why: got.parts.map((p) => p.said).join() };
  };
  // Four requests first, then two a round, and the one with an account is asked first and last by turns.
  const busy = (ms: number) => [0, 0, 0, 0, ...Array.from({ length: 12 }, (_, i) => (i % 2 ? [0, ms] : [ms, 0])).flat()].join();
  it.each([30, 60, 200])('is not laid at the app’s door when it came on the turns of one address, by %i ms', async (ms) => {
    const { state, why } = await on(salt, true, { TURNS: `/prelogin ${busy(ms)}` });
    expect(['refuted', 'none'], why).toContain(state);
  });
  const load = [0, 20, 80].flatMap((steady) => [40, 120, 250].flatMap((late) => [1, 2, 3].map(() => [steady, late] as const)));
  it.each(load)('is not laid at the app’s door when an answer takes %i ms and up to %i more', async (steady, late) => {
    const { state, why } = await on(salt, true, { STEADY: String(steady), SLOW: String(late) });
    expect(['refuted', 'none'], why).toContain(state);
  });
});

describe('whether one of four took longer', () => {
  // Numbers by chance, the same ones in each run of the test.
  const chance = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const rounds = (next: () => number, own: number, late: (r: number) => number) => [own, 0, 0, 0].map((more) => Array.from({ length: 12 }, () => 4 + more + late(next())));
  const busy = (r: number) => (r < 0.5 ? r * 10 : r * 200);
  it('is said where the one stands clear of the three, either way', () => {
    const next = chance(7);
    expect(standsClear(rounds(next, 30, (r) => r * 6))).toBe(true);
    expect(standsClear([[2, 2, 2, 2], [80, 82, 81, 80], [81, 80, 83, 82], [82, 81, 80, 80]])).toBe(true);
    expect(standsClear(rounds(next, 0, (r) => r * 6))).toBe(false);
  });
  it('is not said of a busy machine, over two thousand tries', () => {
    const next = chance(11);
    expect(Array.from({ length: 2000 }, () => standsClear(rounds(next, 0, busy))).filter(Boolean)).toHaveLength(0);
  });
  it('is not said where the three are as far apart themselves', () => {
    const at = (ms: number) => Array.from({ length: 12 }, () => ms);
    expect(standsClear([at(90), at(4), at(8), at(45)])).toBe(false);
    expect(standsClear([at(90), at(4), at(8), at(12)])).toBe(true);
  });
});
