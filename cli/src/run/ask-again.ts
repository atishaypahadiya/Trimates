import { PLAIN_VALUE } from './env-check.js';
import type { ProbeRow } from './live-proof.js';
import { asksOf, wordsAsked } from './setting-reads.js';
import type { Files } from './shipped-settings.js';
import { strongValue, weakens } from './weakens.js';

// What was seen on a copy goes to a person when a setting nobody vouches for may have decided it. Here the copy is
// asked: started once more with that setting the other way, and sent the same requests. Seen again, it holds whatever
// the setting is. Only what was seen is asked again: two copies that both show nothing prove little.

export const MAX_AGAIN = 4;
const YES_NO: Record<string, string> = { true: 'false', false: 'true', yes: 'no', no: 'yes', on: 'off', off: 'on', enabled: 'disabled', disabled: 'enabled' };
const MAX_WAYS = 3;
// The other values of a setting that, with its own, cover what the code can do with it: each word it asks for, one it
// does not ask for, and none at all, which is null. Undefined when that is not known (setting-reads.ts).
export function otherWay(files: Files, name: string, value: string | undefined): (string | null)[] | undefined {
  // A copy weaker than the app is what all this is there to avoid.
  if (!value || strongValue(name)) return undefined;
  const asked = wordsAsked(files, name);
  if (!asked) return undefined;
  const low = value.toLowerCase();
  const flip = Object.hasOwn(YES_NO, low) ? (value === low ? YES_NO[low]! : value === value.toUpperCase() ? YES_NO[low]!.toUpperCase() : undefined) : undefined;
  const ways = [...[...asked].filter((a) => a !== value), flip && !asked.has(flip) ? flip : 'trimates-other', null];
  return ways.length > MAX_WAYS || ways.some((w) => w !== null && weakens(name, w)) ? undefined : ways;
}

// Where many settings are in doubt at once, every mix is too many. Then each gets one value for each other thing that the
// code can do with it: one word that it asks for, none of those words, or not there. Of a switch that only "true" turns
// on, any made-up word is the off of it, and "true" the one other. Undefined where that is not known, or takes more
// copies than there are.
const TOGETHER = 2;
export function otherKinds(files: Files, name: string, value: string | undefined): (string | null)[] | undefined {
  if (!value || strongValue(name)) return undefined;
  const asks = asksOf(files, name);
  if (!asks) return undefined;
  const { words, truth, missing } = asks;
  const kind = (v: string | null) => (v === null ? (truth || missing ? 'not there' : 'none of them') : words.has(v) ? `the word ${v}` : 'none of them');
  const ways: (string | null)[] = [];
  for (const v of [...words, 'trimates-other', null]) if (![value, ...ways].some((w) => kind(w) === kind(v))) ways.push(v);
  return ways.length > TOGETHER || ways.some((w) => w !== null && weakens(name, w)) ? undefined : ways;
}
// A redirect that leads away was seen to, so it is asked only whether it still does: on every one of these copies.
export const askedTogether = (rule: string): boolean => rule === 'unsafe-url-scheme' || rule === 'redirect-filter';

// What a copy asked again says of a finding seen on the first: seen on every route it was, not seen on one of them, or no
// answer, as when the probe did not judge one.
export function sameAgain(rows: ProbeRow[], rule: string, where: string[]): 'same' | 'other' | 'unsure' {
  const of = rows.filter((r) => r.rule === rule);
  const said = (where.length ? where : [...new Set(of.map((r) => r.route))].slice(0, 1)).map((route) => {
    const mine = of.filter((r) => r.route === route);
    return mine.some((r) => r.outcome === 'seen') ? 'same' : mine.length && mine.every((r) => r.outcome === 'not-seen') ? 'other' : 'unsure';
  });
  if (!where.length && of.some((r) => r.outcome === 'seen')) return 'same';
  return !said.length || said.includes('unsure') ? 'unsure' : said.includes('other') ? 'other' : 'same';
}

export type Turn = Record<string, string | null>;
type Asked = { rule: string; where: string[]; names: string[]; together?: Map<string, (string | null)[]> };
type Values = Record<string, string | null>;
// Every mix of what these settings may be, but the one the first copy had. Two turned together can hide each other: a
// limit of 1 says nothing on a copy that switches limits off.
function mixesOf(names: string[], ways: Map<string, (string | null)[]>, was: Turn): Values[] {
  let mixes: Values[] = [{}];
  for (const n of names) {
    mixes = mixes.flatMap((m) => [...ways.get(n) ?? [], was[n] ?? null].map((v) => ({ ...m, [n]: v })));
    if (mixes.length > MAX_AGAIN + 1) return [];
  }
  return mixes.filter((m) => names.some((n) => m[n] !== (was[n] ?? null)));
}

// The most copies that asking with these settings can take.
export function mostAgain(ways: Map<string, (string | null)[]>): number {
  return ways.size > 1 ? MAX_AGAIN : Math.min(MAX_AGAIN, [...ways.values()][0]?.length ?? 0);
}

export const mostTogether = (ways: Record<string, (string | null)[]>): number => Math.max(0, ...Object.values(ways).map((w) => w.length));

export type Settled = { held: true; said: string } | { held: false; said: string } | undefined;
// The value may be a word of the project's code, and what is said here reaches a model: shown only when it is plain.
const valued = (n: string, v: string | null | undefined) => (v === null || v === undefined ? `${n} not set` : v === '' ? `${n} empty` : PLAIN_VALUE.test(v) ? `${n}=${v}` : `${n} set to another value its code names`);
const shown = (t: Turn, names: string[]) => names.map((n) => valued(n, t[n])).join(', ');

// Each finding asked again, and what came of it: undefined where the copies gave no answer or it takes too many. run
// starts one copy with these settings and gives the probe's rows, or undefined when it did not start as the first did.
export async function askAgain(findings: Asked[], ways: Map<string, (string | null)[]>, was: Turn, run: (t: Turn) => Promise<ProbeRow[] | undefined>): Promise<Settled[]> {
  // One copy answers for findings that hang on different settings, and for the same mix of the same ones.
  let copies: Values[] = [];
  // All of them changed in each copy. One that has no third value stays at its second.
  const joint = (f: Asked): Values[] => Array.from({ length: Math.max(0, ...f.names.map((n) => f.together!.get(n)?.length ?? 0)) }, (_, k) => Object.fromEntries(f.names.map((n) => { const w = f.together!.get(n)!; return [n, w.length ? w[Math.min(k, w.length - 1)]! : was[n] ?? null]; })));
  const needs = findings.map((f) => (f.together ? joint(f) : mixesOf(f.names, ways, was)));
  const taken = new Set<number>();
  for (const i of findings.map((_, k) => k).sort((a, b) => needs[a]!.length - needs[b]!.length)) {
    if (!needs[i]!.length) continue;
    const next = copies.map((c) => ({ ...c }));
    const used = new Set<Values>();
    for (const mix of needs[i]!) {
      const fits = next.find((c) => !used.has(c) && Object.entries(mix).every(([n, v]) => !Object.hasOwn(c, n) || c[n] === v));
      const copy = fits ?? {};
      if (!fits) next.push(copy);
      Object.assign(copy, mix);
      used.add(copy);
    }
    if (next.length > MAX_AGAIN) continue;
    copies = next;
    taken.add(i);
  }
  const answers = (i: number, c: Values) => needs[i]!.some((m) => findings[i]!.names.every((n) => Object.hasOwn(c, n) && c[n] === m[n]));
  const rows = new Map<Values, ProbeRow[] | undefined>();
  const out: Settled[] = findings.map(() => undefined);
  const said = (i: number, c: Values) => {
    const r = rows.get(c);
    return r ? sameAgain(r, findings[i]!.rule, findings[i]!.where) : 'unsure';
  };
  for (const c of copies) rows.set(c, await run(Object.fromEntries(Object.entries(c).filter(([n, v]) => v !== (was[n] ?? null)))));
  for (const i of taken) {
    const { names } = findings[i]!;
    const mine = copies.filter((c) => answers(i, c));
    const other = mine.filter((c) => said(i, c) === 'other');
    if (other.length) {
      const turned = (c: Values) => names.filter((n) => c[n] !== (was[n] ?? null));
      const by = [...other].sort((a, b) => turned(a).length - turned(b).length)[0]!;
      const which = turned(by);
      out[i] = { held: false, said: `seen on the copy with ${shown(was, which)}, but not with ${shown(by, which)}; check it by hand, by what your live app has` };
    } else if (mine.every((c) => said(i, c) === 'same')) {
      out[i] = { held: true, said: `seen on ${mine.length + 1} copies, with ${[was, ...mine].map((t) => shown(t, names)).join('; with ')}${findings[i]!.together ? '. These were changed together, and no other mix of them was tried' : ''}` };
    }
  }
  return out;
}
