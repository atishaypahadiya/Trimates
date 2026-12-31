import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { shortId } from '../run/ids.js';
import type { Plan, PlanResult } from '../run/plan.js';
import type { VmRequest } from '../run/vm.js';
import { type Proving, tryPlans } from '../tools/on-copy.js';
import type { ToolContext } from '../tools/types.js';
import type { Note, Problem } from './looks.js';
import type { Written } from './plans.js';
import { takeSnapshot } from './snapshot.js';
import { tryAll } from './try-plans.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const PART = { kind: 'shows', steps: [{ id: 'a', by: 'nobody', send: 'GET /notes' }], ask: { step: 'a', has: 'secret' } };
const note = (n: number, file = 'server.js'): Note => ({ n, look: 1, title: `Problem ${n}`, wrong: 'w', follows: 'f', fix: 'x', sure: true, where: [{ file, from: 1, to: 1 }] });
const written = (problem: number, fault = 1): Written => ({ problem, plan: { id: `p${problem}.${fault}`, claim: `Fault ${fault} of ${problem}`, parts: [PART] } });
const ONE = { skipped: [], routes: [], routesIn: async () => undefined };
const seen = (p: Plan): PlanResult => ({ id: p.id, claim: p.claim, state: 'seen', parts: [{ state: 'seen', said: 'it was there', routes: ['GET /notes'] }] });
const proving = (dir?: string) => ({ start: 'node server.js', ...(dir === undefined ? {} : { app: { dir, key: dir || 'top' } }) }) as unknown as Proving;

describe('the plans, sent to copies of their own', () => {
  const many = Array.from({ length: 30 }, (_, i) => i + 1);
  const notes = many.map((n) => note(n));
  const groups: Problem[] = many.map((n) => ({ notes: [n], harm: n === 30 ? 'exposed' : 'rough' }));

  it('go twelve to a copy, the worst problems first, and what no copy had room for is named', async () => {
    const sent: string[][] = [];
    const r = await tryAll({ written: many.map((n) => written(n)), notes, groups, provings: [proving()], rel: '', ...ONE, send: async (plans) => (sent.push(plans.map((p) => p.id)), plans.map(seen)) });
    expect(sent.map((s) => s.length)).toEqual([12, 12]);
    expect(sent[0]![0]).toBe('p30.1');
    expect(r.tried).toHaveLength(24);
    expect(r.tried[0]).toEqual({ problem: 30, claim: 'Fault 1 of 30', state: 'seen', parts: [{ state: 'seen', said: 'it was there' }] });
    expect(r.untried).toHaveLength(6);
    expect(r.untried[0]).toMatchObject({ problem: 24, claim: 'Fault 1 of 24' });
  });

  it('go to the app the problem is in, and to none when that is not known', async () => {
    const at: string[] = [];
    const r = await tryAll({ written: [written(1), written(2), written(3)], notes: [note(1, 'api/a.js'), note(2, 'web/a.js'), note(3, 'jobs/a.js')], groups: [{ notes: [1] }, { notes: [2] }, { notes: [3] }], provings: [proving('api'), proving('web')], rel: '', ...ONE, send: async (plans, p) => (at.push(`${p.app!.dir} ${plans.map((x) => x.id)}`), plans.map(seen)) });
    expect(at).toEqual(['api p1.1', 'web p2.1']);
    expect(r.untried).toEqual([{ problem: 3, claim: 'Fault 1 of 3', why: 'which app it is in is not known' }]);
  });

  describe('in a project of several apps', () => {
    const OWN: Record<string, string[]> = { api: ['GET /notes', 'POST /notes'], web: ['GET /feed'], jobs: ['GET /jobs'], '': ['GET /notes', 'GET /home'] };
    const asks = (...sends: string[]): Written => ({ problem: 1, plan: { id: 'p1.1', claim: 'It is so', parts: [{ ...PART, steps: sends.map((send, i) => ({ id: `s${i}`, by: 'nobody', send })) }] } });
    const goes = async (w: Written, file: string, dirs: string[], more: { skipped?: string[]; beside?: string[] } = {}) => {
      const at: string[] = [];
      const provings = dirs.map((d) => { const p = proving(d); if (more.beside) p.app!.beside = more.beside; return p; });
      const r = await tryAll({ written: [w], notes: [note(1, file)], groups: [{ notes: [1] }], provings, rel: '', skipped: more.skipped ?? [], routes: Object.values(OWN).flat(), routesIn: async (d) => OWN[d], send: async (plans, p) => (at.push(p.app!.dir), plans.map(seen)) });
      return at[0] ?? r.untried[0]!.why;
    };

    it('go to the app that has the route, wherever the problem is written', async () => {
      expect(await goes(asks('GET /notes'), 'web/a.js', ['web', 'api'])).toBe('api');
      expect(await goes(asks('GET /notes'), 'shared/a.js', ['web', 'api'])).toBe('api');
    });

    it('go by the place of the problem where no app has the route, as with a page or one that is missing', async () => {
      expect(await goes(asks('GET /health'), 'api/a.js', ['web', 'api'])).toBe('api');
      expect(await goes(asks('GET /notes', 'GET /health'), 'api/a.js', ['web', 'api'])).toBe('api');
      expect(await goes(asks('GET /health'), 'shared/a.js', ['web', 'api'])).toBe('which app it is in is not known');
    });

    it('are left untried when they ask more than one app', async () => {
      const why = 'its requests are for more than one app, and a copy runs one';
      expect(await goes(asks('GET /notes', 'GET /feed'), 'api/a.js', ['web', 'api'])).toBe(why);
      expect(await goes(asks('GET /notes', 'GET /health'), 'web/a.js', ['web', 'api'])).toBe(why);
    });

    it('are left untried when they are for an app that is not started, though only one is', async () => {
      const why = 'it is about an app that was not started for this';
      expect(await goes(asks('GET /jobs'), 'web/a.js', ['web'], { beside: ['web', 'jobs'] })).toBe(why);
      expect(await goes(asks('GET /health'), 'jobs/a.js', ['web'], { skipped: ['jobs'] })).toBe(why);
      expect(await goes(asks('GET /feed'), 'jobs/a.js', ['web'], { skipped: ['jobs'] })).toBe('web');
    });

    it('are left untried where the routes of an app could not be read', async () => {
      expect(await goes(asks('GET /notes'), 'other/a.js', ['web', 'other'])).toBe('which app it is in is not known');
    });

    it('are not given to the app at the top when one below it has the route too', async () => {
      expect(await goes(asks('GET /notes'), 'a.js', ['', 'api'])).toBe('which app it is in is not known');
      expect(await goes(asks('GET /notes'), 'api/a.js', ['', 'api'])).toBe('api');
      expect(await goes(asks('GET /home'), 'a.js', ['', 'api'])).toBe('');
    });
  });

  it('that a copy broke off is no answer, and stops nothing else', async () => {
    const r = await tryAll({ written: many.slice(0, 13).map((n) => written(n)), notes, groups, provings: [proving()], rel: '', ...ONE, send: async (plans) => { if (plans.length === 12) throw new Error('gone'); return plans.map(seen); } });
    expect(r.tried).toHaveLength(1);
    expect(r.untried[0]!.why).toBe('the copy broke off: gone');
  });
});

describe('one copy that tries plans', { timeout: 30_000 }, () => {
  const LIVE = JSON.stringify({ schema: 'report/1', status: 'complete', findings: [], kerckhoffs: { live: { target: 'http://127.0.0.1:3000', requests: 4, notes: [] } } });
  const ask = async (result: object, more: Partial<Proving> = {}) => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'try-plans-')));
    dirs.push(home);
    const at = join(home, 'shop');
    execFileSync('mkdir', ['-p', at]);
    writeFileSync(join(at, 'package.json'), JSON.stringify({ name: 'shop', scripts: { start: 'node server.js' } }));
    writeFileSync(join(at, 'server.js'), "require('http').createServer().listen(process.env.PORT)\n");
    const ctx = { cwd: at, home, signal: new AbortController().signal, env: { PATH: '/usr/bin:/bin' } } as unknown as ToolContext;
    const snapshot = await takeSnapshot(at, shortId(), { home, signal: ctx.signal });
    if ('error' in snapshot) throw new Error(snapshot.error);
    const made = await snapshot.commit!();
    if ('error' in made) throw new Error(made.error);
    const asked: VmRequest[] = [];
    const p = { prover: { unavailable: () => undefined, tool: () => undefined, run: async (r: VmRequest) => (asked.push(r), { appStarted: true, probeExit: 0, report: LIVE, ...result }) }, start: 'npm start', save: false, tool: { dir: '/opt/k', script: 'k.js' }, avoid: [], hosts: [], ...more } as unknown as Proving;
    try {
      const { results: got, ...how } = await tryPlans([written(1).plan as unknown as Plan], ['GET /notes'], [], p, made.wt, join(made.wt.path, made.rel), made.rel, 'plans-1', ctx);
      return { asked, got, how, p };
    } finally {
      await snapshot.remove();
    }
  };
  const vm = (state: string) => ({ plans: JSON.stringify({ format: 'trimates-plans/1', plans: [{ id: 'p1.1', parts: [{ state, facts: { status: 200, has: true }, sent: [{ id: 'a' }] }] }] }) });

  it('is given the plans and nothing that fills tables or makes people', async () => {
    const { asked, got } = await ask(vm('seen'));
    expect(asked).toHaveLength(1);
    expect(asked[0]!.plans).toMatchObject({ plans: [{ id: 'p1.1' }], routes: ['GET /notes'] });
    expect([asked[0]!.count, asked[0]!.accounts, asked[0]!.mark, asked[0]!.control]).toEqual([undefined, undefined, undefined, undefined]);
    expect(got[0]).toMatchObject({ id: 'p1.1', state: 'seen' });
  });

  it('refutes nothing when the app answered without all it needs', async () => {
    const { got } = await ask({ ...vm('refuted'), start: { needs: ['its database did not start'] } });
    expect(got[0]!.state).toBe('none');
    expect(got[0]!.parts[0]!.said).toContain('its database did not start');
  });

  it('refutes nothing on a copy a model got running, and names what it changed beside what was seen', async () => {
    const changed = 'it ran with a recipe Model M worked out: started with node server.js; given API_URL';
    const [no, yes] = [await ask(vm('refuted'), { changed }), await ask(vm('seen'), { changed })];
    expect(no.got[0]).toMatchObject({ state: 'none' });
    expect(no.got[0]!.parts[0]!.said).toContain(`but ${changed}, so that proves nothing`);
    expect(yes.got[0]!.state).toBe('seen');
    expect(yes.got[0]!.parts[0]!.said).toContain(`(${changed})`);
  });

  it('looks for how the app starts when no copy did before, and asks when it does not', async () => {
    const { how, p, got } = await ask({ appStarted: false, probeExit: null, report: undefined, start: { needs: ['it needs dist/main.js'] } });
    expect(how.started).toBe(false);
    expect(how.ask).toContain('Ask the user how the app starts');
    expect([p.notUp, got[0]!.parts[0]!.said].every((s) => s?.includes('it needs dist/main.js'))).toBe(true);
  });

  it('is not started for an app that did not start before', async () => {
    const { asked, got } = await ask({}, { notUp: 'it did not answer' });
    expect(asked).toEqual([]);
    expect(got[0]!.parts[0]).toMatchObject({ state: 'none', kind: 'not-started', said: 'it did not answer' });
  });
});
