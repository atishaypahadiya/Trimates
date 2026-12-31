import { posix } from 'node:path';
import type { Plan, PlanResult } from '../run/plan.js';
import type { Proving } from '../tools/on-copy.js';
import type { Note, Problem, Tried } from './looks.js';
import type { Left, Written } from './plans.js';
import { HARMS } from './stories.js';

// What the VM takes in one copy, and how many copies one check may start for them.
const IN_ONE = 12;
export const COPIES = 2;

export type TryInput = {
  written: readonly Written[];
  notes: readonly Note[];
  groups: readonly Problem[];
  provings: readonly Proving[];
  // The folder that was checked, from the top of the repository.
  rel: string;
  // The folders of apps that cannot be started, the routes of the whole project, and those of the app in one folder.
  skipped: readonly string[];
  routes: readonly string[];
  routesIn: (dir: string) => Promise<readonly string[] | undefined>;
  send: (plans: Plan[], proving: Proving, name: string) => Promise<PlanResult[]>;
  signal?: AbortSignal;
};

export async function tryAll(o: TryInput): Promise<{ tried: Tried[]; untried: Left[] }> {
  const by = new Map(o.notes.map((x) => [x.n, x]));
  const rank = (w: Written) => { const h = o.groups[w.problem - 1]?.harm; return h ? HARMS.indexOf(h) : HARMS.length; };
  const tried: Tried[] = [];
  const untried: Left[] = [];
  const leave = (w: Written, why: string) => untried.push({ problem: w.problem, claim: w.plan.claim, why });
  const appOf = await sorter(o, (w) => (o.groups[w.problem - 1]?.notes ?? []).flatMap((n) => by.get(n)?.where.map((x) => posix.join(o.rel, x.file)) ?? []));
  const of = new Map<Proving, Written[]>();
  for (const w of [...o.written].sort((a, b) => rank(a) - rank(b))) {
    const p = appOf(w);
    if (typeof p === 'string') leave(w, p);
    else of.set(p, [...(of.get(p) ?? []), w]);
  }
  // The app with the worst problem goes first, and each has one copy before any has two.
  const turns = Array.from({ length: COPIES }, (_, i) => [...of].map(([p, all]) => ({ p, some: all.slice(i * IN_ONE, (i + 1) * IN_ONE) }))).flat().filter((t) => t.some.length);
  let n = 0;
  for (const { p, some } of turns) {
    if (n >= COPIES || o.signal?.aborted) {
      some.forEach((w) => leave(w, o.signal?.aborted ? 'the check was stopped first' : `one check starts ${COPIES} copies for this`));
      continue;
    }
    try {
      const got = await o.send(some.map((w) => w.plan as unknown as Plan), p, `plans-${++n}`);
      for (const w of some) {
        const r = got.find((x) => x.id === w.plan.id);
        if (r) tried.push({ problem: w.problem, claim: w.plan.claim, state: r.state, parts: r.parts.map(({ state, said }) => ({ state, said })), ...(r.partly ? { partly: r.partly } : {}) });
        else leave(w, 'the copy said nothing of it');
      }
    } catch (error) {
      some.forEach((w) => leave(w, `the copy broke off: ${(error as Error).message}`));
    }
  }
  for (const all of of.values()) all.slice(COPIES * IN_ONE).forEach((w) => leave(w, `one check starts ${COPIES} copies for this`));
  return { tried, untried };
}

const sendsOf = (v: unknown): string[] => (v !== null && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => (k === 'send' && typeof x === 'string' ? [x] : sendsOf(x))) : []);

// Which app a plan goes to, or why to none. A copy runs one app, and what another one has would be missing there: the
// request would be taken for proof that nobody wrote it.
async function sorter(o: TryInput, filesOf: (w: Written) => string[]): Promise<(w: Written) => Proving | string> {
  const started = new Map(o.provings.map((p) => [p.app?.dir ?? '', p]));
  const dirs = [...new Set([...started.keys(), ...o.provings.flatMap((p) => p.app?.beside ?? []), ...o.skipped])];
  if (dirs.length < 2) return () => o.provings[0] ?? NOT_KNOWN;
  const { routeOf } = (await import(new URL('../../vmrun/guest/plan.mjs', import.meta.url).href)) as { routeOf: (send: string, routes: readonly string[]) => string | undefined };
  const own = new Map<string, readonly string[]>();
  let unread = false;
  for (const d of started.keys()) {
    const routes = await o.routesIn(d);
    unread ||= !routes;
    own.set(d, routes ?? []);
  }
  const under = (path: string, d: string) => !d || path === d || path.startsWith(`${d}/`);
  return (w) => {
    const places = new Set(filesOf(w).map((f) => dirs.filter((d) => under(f, d)).sort((a, b) => b.length - a.length)[0]));
    const place = places.size === 1 ? [...places][0] : undefined;
    const sends = sendsOf(w.plan);
    const having = sends.map((s) => [...own].filter(([, routes]) => routeOf(s, routes)).map(([d]) => d));
    if (sends.some((s, i) => !having[i]!.length && routeOf(s, o.routes))) return unread ? NOT_KNOWN : NOT_STARTED;
    const sure = new Set(having.filter((h) => h.length === 1).map((h) => h[0]!));
    if (sure.size > 1) return TWO;
    const [only] = sure;
    if (only !== undefined) return place === only || having.every((h) => h.includes(only)) ? started.get(only)! : TWO;
    if (place === undefined) return NOT_KNOWN;
    // The routes of the app at the top are read with those of the apps below it, so a route of both is not surely its own.
    if (having.some((h) => h.length && (!h.includes(place) || h.some((d) => d !== place && under(d, place))))) return NOT_KNOWN;
    return started.get(place) ?? NOT_STARTED;
  };
}
const NOT_KNOWN = 'which app it is in is not known';
const NOT_STARTED = 'it is about an app that was not started for this';
const TWO = 'its requests are for more than one app, and a copy runs one';
