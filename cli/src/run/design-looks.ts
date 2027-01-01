import type { Finding } from '../inspectors/types.js';

// Whether a design edit made a page worse, from two looks at a copy without it and two at a copy with it
// (packages/itten/inspector/look.js). What the two looks at one copy do not share is the page's own unrest.

// What an element is known by. Its place in the page is left out, since an edit may move it.
export type Who = { tag: string; classes: string; words: string };
export const FAULTS = ['cut', 'sticks-out', 'overlap', 'scroll', 'faint', 'edge', 'small'] as const;
// by: how far past its floor it is; 0 where the fault has no measure.
export type Fault = { check: (typeof FAULTS)[number]; who: Who; by: number };
export type SeenPage = {
  page: string;
  width: number;
  landed: string;
  status: number;
  faults: Fault[];
  controls: { who: Who; w: number; h: number; focus: boolean }[];
  // Two controls side by side, and the difference of their heights.
  rows: { a: Who; b: Who; by: number }[];
  lines: { who: Who; chars: number }[];
};
// found: the findings about the whole app, each with what causes it. places: the words of each place one is on, and stays:
// of those its ready edit leaves, where its check can say them.
export type Look = { seen: SeenPage[]; found: { check: string; cause: string; file?: string; head: string; pages: string[]; places?: string[]; stays?: string[] }[] };
export type Looks = readonly [Look, Look];

// Every string in it, as the pages and the code wrote them. The same words come many times, and hiding is slow.
export function cleanLooks(looks: Looks, clean: (text: string) => string): Looks {
  const known = new Map<string, string>();
  // What no reader sees goes first, since a key with such a character inside it is not known for one.
  const once = (s: string) => known.get(s) ?? (known.set(s, clean(s.replace(/[\p{Cf}\p{Zl}\p{Zp}]/gu, ''))), known.get(s)!);
  return JSON.parse(JSON.stringify(looks), (_key, v: unknown) => (typeof v === 'string' ? once(v) : v)) as Looks;
}
export type LooksCompared = { worse: string[]; told: string[]; pages: string[]; widths: number[] };

const LONG = 90;
const SHORT = 30;
// Two heights further apart than this were chosen, and are no row that misses by a hair (STEP in app.js).
const UNEVEN = 4;
const LEVEL = 1;

const tenth = (n: number) => Math.round(n * 10) / 10;
const exact = (w: Who) => JSON.stringify([w.tag, w.words, w.classes]);
// An edit often changes the classes of the very element it mends.
const loose = (w: Who) => JSON.stringify([w.tag, w.words]);

type Known = { who: Who; by: number };
function paired<A extends Known, B extends Known>(as: A[], bs: B[]): { pairs: [A, B][]; onlyA: A[]; onlyB: B[] } {
  const pairs: [A, B][] = [];
  let [onlyA, onlyB] = [[...as], [...bs]];
  for (const key of [exact, loose]) {
    const waiting = new Map<string, B[]>();
    for (const b of [...onlyB].sort((x, y) => x.by - y.by)) {
      const same = waiting.get(key(b.who));
      if (same) same.push(b);
      else waiting.set(key(b.who), [b]);
    }
    const left: A[] = [];
    for (const a of [...onlyA].sort((x, y) => x.by - y.by)) {
      const b = waiting.get(key(a.who))?.shift();
      if (b) pairs.push([a, b]);
      else left.push(a);
    }
    onlyA = left;
    onlyB = [...waiting.values()].flat();
  }
  return { pairs, onlyA, onlyB };
}

// One thing as the two looks at one side have it. once: only one of them had it.
type Both<T> = Known & { lo: number; hi: number; once?: true; of: T[] };
function both<T extends Known>(one: T[], two: T[]): Both<T>[] {
  const { pairs, onlyA, onlyB } = paired(one, two);
  const lone = [...onlyA, ...onlyB].map((x): Both<T> => ({ who: x.who, by: x.by, lo: 0, hi: x.by, once: true, of: [x] }));
  return [...pairs.map(([a, b]): Both<T> => ({ who: a.who, by: Math.min(a.by, b.by), lo: Math.min(a.by, b.by), hi: Math.max(a.by, b.by), of: [a, b] })), ...lone];
}
const steady = <T>(list: Both<T>[]) => list.filter((x) => !x.once);
const spread = (x: { lo: number; hi: number }) => x.hi - x.lo;

const named = (w: Who) => (w.words ? `"${w.words}"` : `a ${w.tag} without words`);
const FAULT_SAID: Record<Fault['check'], (w: Who) => string> = {
  cut: (w) => `${named(w)} is cut off`,
  'sticks-out': (w) => `${named(w)} sticks out`,
  overlap: (w) => `${named(w)} overlaps other text`,
  scroll: () => 'the page scrolls sideways',
  faint: (w) => `${named(w)} is harder to read`,
  edge: (w) => `the edge of ${named(w)} is harder to see`,
  small: (w) => `${named(w)} is smaller, and under 24 px`,
};

const at = (looks: Looks, side: 0 | 1, p: Pick<SeenPage, 'page' | 'width'>) => looks[side].seen.find((x) => x.page === p.page && x.width === p.width);

function comparePage(before: [SeenPage, SeenPage], after: [SeenPage, SeenPage], where: string): Pick<LooksCompared, 'worse' | 'told'> {
  const worse: string[] = [];
  const told: string[] = [];
  const sides = <T, K extends Known>(list: (p: SeenPage) => T[], known: (x: T) => K) => [before, after].map(([one, two]) => both(list(one).map(known), list(two).map(known))) as [Both<K>[], Both<K>[]];

  for (const check of FAULTS) {
    const [was, now] = sides((p) => p.faults.filter((f) => f.check === check), (f) => f);
    const { pairs, onlyB } = paired(was, steady(now));
    const grew = pairs.filter(([b, a]) => a.lo - b.hi > spread(b));
    for (const x of [...onlyB, ...grew.map(([, a]) => a)]) worse.push(`${FAULT_SAID[check](x.who)} ${where}`);
  }

  const [had, have] = sides((p) => p.controls, (c) => ({ ...c, by: c.h }));
  const controls = paired(steady(had), have);
  for (const x of controls.onlyA) worse.push(`${named(x.who)} no longer shows ${where}`);
  for (const [b, a] of controls.pairs) if (b.of.every((c) => c.focus) && !a.once && a.of.every((c) => !c.focus)) worse.push(`${named(b.who)} no longer takes focus ${where}`);

  const pairOf = (r: SeenPage['rows'][number]) => ({ ...r, who: { tag: `${r.a.tag} ${r.b.tag}`, classes: JSON.stringify([r.a.classes, r.b.classes]), words: JSON.stringify([r.a.words, r.b.words]) } });
  const [rowsWere, rowsAre] = sides((p) => p.rows, pairOf);
  for (const [b, a] of paired(steady(rowsWere), steady(rowsAre)).pairs) {
    if (b.hi > UNEVEN || a.lo - b.hi <= spread(b)) continue;
    const [r] = a.of;
    (tenth(a.lo) > LEVEL ? worse : told).push(`${named(r!.a)} and ${named(r!.b)} now differ by ${tenth(a.lo)} px in height ${where}`);
  }

  const [linesWere, linesAre] = sides((p) => p.lines, (l) => ({ who: l.who, by: l.chars }));
  const lines = paired(steady(linesWere), steady(linesAre));
  const unsure = new Set(linesWere.filter((b) => b.once).map((b) => loose(b.who)));
  for (const x of lines.onlyB) if (x.lo > LONG && !unsure.has(loose(x.who))) worse.push(`a line of ${named(x.who)} has ${x.lo} characters ${where}`);
  for (const [b, a] of lines.pairs) {
    const moved = Math.max(a.lo - b.hi, b.lo - a.hi);
    if (moved <= spread(b) || moved <= 0) continue;
    const said = `the lines of ${named(b.who)} went from ${b.lo} to ${a.lo} characters ${where}`;
    (a.lo > LONG && b.hi <= LONG) || (a.hi < SHORT && b.lo >= SHORT) ? worse.push(said) : told.push(said);
  }
  return { worse, told };
}

export function compareLooks(before: Looks, after: Looks): LooksCompared {
  const out: LooksCompared = { worse: [], told: [], pages: [], widths: [] };
  for (const one of before[0].seen) {
    const two = at(before, 1, one);
    if (!two || two.status !== one.status || two.landed !== one.landed) continue;
    const { page, width } = one;
    const now = [at(after, 0, one), at(after, 1, one)];
    const other = now.find((p) => p && (p.status !== one.status || p.landed !== one.landed));
    if (now.some((p) => !p)) out.worse.push(`${page} could not be read at ${width} px any more`);
    else if (other) out.worse.push(other.status !== one.status ? `${page} answers ${other.status} at ${width} px, and answered ${one.status} before` : `${page} leads to ${other.landed} at ${width} px, and led to ${one.landed} before`);
    else {
      const { worse, told } = comparePage([one, two], now as [SeenPage, SeenPage], `on ${page} at ${width} px`);
      out.worse.push(...worse);
      out.told.push(...told);
      if (!out.pages.includes(page)) out.pages.push(page);
      if (!out.widths.includes(width)) out.widths.push(width);
    }
  }
  out.widths.sort((a, b) => a - b);
  const key = (f: Look['found'][number]) => JSON.stringify([f.check, f.cause]);
  const had = new Set(before.flatMap((l) => l.found.map(key)));
  const again = new Set(after[1].found.map(key));
  // Pairs in a row are compared one by one above.
  if (out.pages.length) for (const f of after[0].found) if (f.check !== 'row-height' && !had.has(key(f)) && again.has(key(f))) out.told.push(`${f.head.replace(/\.$/, '')}, on ${f.pages.join(', ')}`);
  return out;
}

// An edit that leaves some of its point, or only offers to mend it: known from the finding, before anything is measured.
export const mendsPart = (f: Pick<Finding, 'design'>): boolean => Boolean(f.design?.rest || f.design?.offered);

const counted = (list: string[]) => list.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
// Whether every place such an edit is for is gone. What is on the pages with it in must be among what it leaves, so that
// a place whose words changed is taken for one that is still there. undefined: the looks do not say the places.
function partOf(had: [Look['found'][number], Look['found'][number]][], rule: string, before: Looks, after: Looks): 'gone' | 'there' | 'unseen' | undefined {
  const known = had.filter((pair) => pair.every((f) => f.places && f.stays));
  if (!known.length || known.length < had.length) return undefined;
  if (known.some((pair) => pair.some((f) => f.places!.length <= f.stays!.length))) return 'unseen';
  const [one, two] = ([0, 1] as const).map((i) => counted(known.flatMap((pair) => pair[i].stays!)));
  const all = after.every((l) => {
    const found = l.found.filter((f) => f.check === rule);
    if (found.some((f) => !f.places)) return false;
    if (before[0].seen.some((p) => !l.seen.some((q) => q.page === p.page && q.width === p.width))) return false;
    return [...counted(found.flatMap((f) => f.places!))].every(([words, n]) => n <= Math.min(one!.get(words) ?? 0, two!.get(words) ?? 0));
  });
  return all ? 'gone' : 'there';
}

// Whether what an edit was made for is gone. Fewer places is not gone, and what the copy never showed cannot be told.
export function pointOf(finding: Pick<Finding, 'rule' | 'cause' | 'design'>, before: Looks, after: Looks): 'gone' | 'there' | 'unseen' {
  const [one, two] = before.map((l) => l.found.filter((f) => f.check === finding.rule && (!finding.cause || !f.file || f.file === finding.cause.file)));
  const pairs = one!.flatMap((f) => two!.filter((g) => g.cause === f.cause).map((g): [typeof f, typeof g] => [f, g]));
  const had = pairs.map(([f, g]) => ({ cause: f.cause, pages: new Set([...f.pages, ...g.pages]) }));
  if (!had.length) return 'unseen';
  const part = mendsPart(finding) ? partOf(pairs, finding.rule, before, after) : undefined;
  if (part) return part;
  return after.some((l) => l.found.some((f) => f.check === finding.rule && had.some((h) => h.cause === f.cause && f.pages.some((p) => h.pages.has(p))))) ? 'there' : 'gone';
}
