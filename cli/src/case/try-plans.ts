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
  send: (plans: Plan[], proving: Proving, name: string) => Promise<PlanResult[]>;
  signal?: AbortSignal;
};

export async function tryAll(o: TryInput): Promise<{ tried: Tried[]; untried: Left[] }> {
  const by = new Map(o.notes.map((x) => [x.n, x]));
  const rank = (w: Written) => { const h = o.groups[w.problem - 1]?.harm; return h ? HARMS.indexOf(h) : HARMS.length; };
  const tried: Tried[] = [];
  const untried: Left[] = [];
  const leave = (w: Written, why: string) => untried.push({ problem: w.problem, claim: w.plan.claim, why });
  const appOf = (w: Written): Proving | undefined => {
    if (o.provings.length === 1) return o.provings[0];
    const files = (o.groups[w.problem - 1]?.notes ?? []).flatMap((n) => by.get(n)?.where.map((x) => posix.join(o.rel, x.file)) ?? []);
    const of = (f: string) => o.provings.filter((p) => !p.app!.dir || f.startsWith(`${p.app!.dir}/`)).sort((a, b) => b.app!.dir.length - a.app!.dir.length)[0];
    const apps = new Set(files.map(of));
    return apps.size === 1 ? [...apps][0] : undefined;
  };
  const of = new Map<Proving, Written[]>();
  for (const w of [...o.written].sort((a, b) => rank(a) - rank(b))) {
    const p = appOf(w);
    if (p) of.set(p, [...(of.get(p) ?? []), w]);
    else leave(w, 'which app it is in is not known');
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
