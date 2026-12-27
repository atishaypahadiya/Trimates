// One rehearsal of one app: start, climb, blame, stop.

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './app.js';
import { bySite, fullest, settle, verdictOf, whoseLine } from './blame.js';
import { climb, judge } from './climb.js';
import { startDatabase } from './database.js';
import { standIn } from './stand-in.js';
import { step } from './step.js';

const WIDER = 4;

export class Escaped extends Error {}

export async function rehearse(root, { onStep = null, ...limits } = {}) {
  const spec = JSON.parse(readFileSync(join(root, 'rehearse.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'erlang-run-'));
  const loads = [loadavg()[0]];
  let db = null;
  let out = null;
  let now = null;
  let sent = 0;
  const beside = new Set();
  const start = async (poolTimes = 1) => {
    await now?.stop();
    now = await startApp({ root, entry: spec.entry, standIn: out, database: db?.port ?? null, poolTimes, args: spec.args, env: { ...spec.env, ...(db ? { DATABASE_URL: db.url } : {}) } });
    // The first requests pay for connections and compiling: not the app's rate.
    await step({ app: now.app, request: spec.request, rate: 5, seconds: 2, first: sent += 10, dir });
  };
  const run = async (rate, { seconds, fresh, poolTimes }) => {
    if (fresh || !now) await start(poolTimes);
    await now.ask('start');
    // It may have died of the step before, just after that one was over.
    const gone = now.child.exitCode !== null || now.child.signalCode !== null;
    const s = gone ? { died: true, answered: 0, errors: 0, unsent: 0, p95Ms: null, medMs: null } : await step({ app: now.app, request: spec.request, rate, seconds, first: sent, dir });
    sent += Math.ceil(rate * seconds);
    const seen = s.died ? null : await now.ask('stop');
    // Its last words may still be on their way.
    if (s.died) await Promise.race([now.gone, new Promise((ok) => setTimeout(ok, 5000).unref())]);
    for (const p of now.programs()) beside.add(p);
    const left = now.escapes();
    if (left.length) throw new Escaped(`stopped: the app tried to reach ${[...new Set(left.map((e) => e.what))].join(', ')}, which has no stand-in`);
    loads.push(loadavg()[0]);
    const one = { ...s, seen: seen?.failed ? null : seen, ...(s.died ? { output: now.output(), heap: now.heap(), served: now.served() } : { output: null }) };
    onStep?.(rate, one);
    return one;
  };
  try {
    out = await standIn(spec.outside);
    if (spec.seed) db = await startDatabase({ seed: readFileSync(join(root, spec.seed), 'utf8') });
    const c = await climb(run, limits);
    const good = c.steps.findLast((s) => !s.bent && s.kind !== 'after' && s.seen && s !== c.wall) ?? null;
    let { verdict, step: at } = c.wall ? verdictOf(c.steps, c.wall, good) : { verdict: null, step: null };
    if (verdict?.ask === 'pool') {
      const wide = await run(at.rate, { seconds: at.seconds, fresh: true, poolTimes: WIDER });
      verdict = settle(verdict, { bent: judge(wide) }, WIDER);
    }
    const line = verdict ? whoseLine(root, verdict, at, good) : null;
    // Where no wall was met the busiest query is asked about too: what is read
    // from end to end is fast while the table is small.
    const busy = good && !verdict ? bySite(good.seen.sites, 'query').sort((a, b) => b.totalMs - a.totalMs)[0] : null;
    const asked = verdict?.resource === 'database' ? line.line : busy ? `${busy.file}:${busy.line}` : null;
    const plan = asked ? { at: asked, ...(await now.ask('plan', { at: asked, ms: 30_000 }) ?? { why: 'the app did not answer' }) } : null;
    const busiest = Math.max(...loads);
    return {
      holds: c.holds, bendsAt: c.bendsAt, overTime: c.overTime, heldFor: c.heldFor, holdUnsure: c.holdUnsure, lasts: c.lasts, sender: c.sender, recovered: c.recovered,
      wall: verdict && { ...verdict, how: c.wall.bent, ...line },
      plan,
      fullest: verdict || !good ? null : fullest(good, root),
      // Their own calls were not seen, only refused by the fence.
      ranBeside: [...beside],
      machine: { cpus: cpus().length, load: Number(busiest.toFixed(1)), quiet: busiest < cpus().length / 4, note: 'measured on this machine at this moment; it is no promise about the live server' },
      steps: c.steps.map(({ output, heap, ...s }) => s),
    };
  } finally {
    await now?.stop();
    await db?.stop();
    await out?.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}
