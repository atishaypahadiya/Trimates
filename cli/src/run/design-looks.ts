import type { Finding, PlaceNamed } from '../inspectors/types.js';

// Whether a design edit made a page worse, from two looks at a copy without it and two at a copy with it
// (packages/itten/inspector/look.js). What the two looks at one copy do not share is the page's own unrest.

// What an element is known by. Its place in the page is left out, since an edit may move it.
// What it is known by when an edit rightly changed that. field: the kind and name a field sends its value under. place: where
// it stands and the words in it, in small letters. named: its words are a label of its own, which no reader sees.
export type Who = { tag: string; classes: string; words: string; field?: string; place?: string; named?: true };
export const FAULTS = ['cut', 'sticks-out', 'overlap', 'scroll', 'faint', 'edge', 'small'] as const;
// by: how far past its floor it is; 0 where the fault has no measure.
export type Fault = { check: (typeof FAULTS)[number]; who: Who; by: number };
export type SeenPage = {
  page: string;
  width: number;
  landed: string;
  status: number;
  faults: Fault[];
  // boxed: it has a ground or an outline of its own. look: how it is set, as one word to compare.
  controls: { who: Who; w: number; h: number; focus: boolean; boxed?: boolean; look?: string }[];
  // Two controls side by side, and the difference of their heights.
  rows: { a: Who; b: Who; by: number }[];
  lines: { who: Who; chars: number }[];
  // Every text a reader can see, by its own words; left out where there are more than a look may hold.
  texts?: { who: Who; look: string }[];
  // How far each text, or each edge of a field, stands out from its ground, and what it needs.
  ratios?: { of: 'text' | 'edge'; words: string; field?: string; has: number; least: number }[];
};
// found: the findings about the whole app, each with what causes it. places: the words of each place one is on, and stays:
// of those its ready edit leaves, where its check can say them. own: the words of what a finding without an edit is about.
// on: each place by its page and its words.
// turnedAway: the pages the app refused to give for a while, so nothing is known of them.
export type Look = { seen: SeenPage[]; found: { check: string; cause: string; file?: string; head: string; pages: string[]; places?: string[]; stays?: string[]; own?: string[]; on?: PlaceNamed[] }[]; turnedAway?: string[] };
export type Looks = readonly [Look, Look];

// Every string in it, as the pages and the code wrote them. The same words come many times, and hiding is slow.
// port: the one it was looked at through, which is another for every copy, so a page that shows its address is not another page by it.
export function cleanLooks(looks: Looks, clean: (text: string) => string, port?: number): Looks {
  const known = new Map<string, string>();
  const own = port === undefined ? undefined : new RegExp(`(?<!\\d)${port}(?!\\d)`, 'g');
  const portless = (s: string) => (own ? s.replace(own, 'port') : s);
  // What no reader sees goes first, since a key with such a character inside it is not known for one.
  const once = (s: string) => known.get(s) ?? (known.set(s, portless(clean(s.replace(/[\p{Cf}\p{Zl}\p{Zp}]/gu, '')))), known.get(s)!);
  return JSON.parse(JSON.stringify(looks), (_key, v: unknown) => (typeof v === 'string' ? once(v) : v)) as Looks;
}
// blind: the pages where nothing could tell whether a text was lost.
// plain: each of worse without a word of the page, for a model that is to try again.
export type LooksCompared = { worse: string[]; plain: string[]; told: string[]; pages: string[]; widths: number[]; blind: string[]; away?: string[] };

export const awayIn = (...looks: readonly Look[]): string[] => [...new Set(looks.flatMap((l) => l.turnedAway ?? []))];
export const awaySaid = (pages: string[], how: string) => `the app turned away Trimates' requests for a while, so ${pages.length > 1 ? `${pages.slice(0, -1).join(', ')} and ${pages.at(-1)}` : pages[0]} could not be measured ${how}`;
// Why the looks before say nothing of a finding, where that is the app's refusal.
export function awayBefore(finding: Pick<Finding, 'design'>, before: Looks): string | undefined {
  const away = awayIn(...before);
  const on = finding.design?.pages ?? [];
  const known = on.length > 0 && on.every((page) => !away.includes(page) && before.every((l) => l.seen.some((p) => p.page === page)));
  return away.length && !known ? awaySaid(away, 'without it') : undefined;
}

const LONG = 90;
const SHORT = 30;
// Two heights further apart than this were chosen, and are no row that misses by a hair (STEP in app.js).
const UNEVEN = 4;
const LEVEL = 1;

const tenth = (n: number) => Math.round(n * 10) / 10;
const exact = (w: Who) => JSON.stringify([w.tag, w.words, w.classes]);
// An edit often changes the classes of the very element it mends.
const loose = (w: Who) => JSON.stringify([w.tag, w.words]);
const sent = (w: Who) => (w.field === undefined ? undefined : JSON.stringify([w.tag, w.field]));
const worded = (w: Who) => w.words || undefined;
// One that had a label of its own and has another now may be another thing.
const placed = (w: Who, had: boolean) => (had && w.named ? undefined : w.place);

type Known = { who: Who; by: number };
function paired<A extends Known, B extends Known>(as: A[], bs: B[]): { pairs: [A, B][]; onlyA: A[]; onlyB: B[] } {
  const pairs: [A, B][] = [];
  let [onlyA, onlyB] = [[...as], [...bs]];
  for (const key of [exact, loose, sent, worded, placed] as ((w: Who, had: boolean) => string | undefined)[]) {
    const waiting = new Map<string, B[]>();
    const nameless: B[] = [];
    for (const b of [...onlyB].sort((x, y) => x.by - y.by)) {
      const k = key(b.who, false);
      const same = k === undefined ? nameless : waiting.get(k);
      if (same) same.push(b);
      else waiting.set(k!, [b]);
    }
    const left: A[] = [];
    for (const a of [...onlyA].sort((x, y) => x.by - y.by)) {
      const k = key(a.who, true);
      const b = k === undefined ? undefined : waiting.get(k)?.shift();
      if (b) pairs.push([a, b]);
      else left.push(a);
    }
    onlyA = left;
    onlyB = [nameless, ...waiting.values()].flat();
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

const FAULT_PLAIN: Record<Fault['check'], string> = {
  cut: 'a text was cut off',
  'sticks-out': 'something stuck out of its box',
  overlap: 'a text overlapped another',
  scroll: 'a page scrolled sideways',
  faint: 'a text was harder to read',
  edge: 'the edge of a field was harder to see',
  small: 'a control was smaller, and under 24 px',
};

// An empty list is as little to hold an edit against as none: a page with no text at all looks the same as one whose texts
// were not seen.
const holdsTexts = (p: SeenPage | undefined): p is SeenPage & { texts: NonNullable<SeenPage['texts']> } => Boolean(p?.texts?.length);

const at = (looks: Looks, side: 0 | 1, p: Pick<SeenPage, 'page' | 'width'>) => looks[side].seen.find((x) => x.page === p.page && x.width === p.width);

function comparePage(before: [SeenPage, SeenPage], after: [SeenPage, SeenPage], where: string): Pick<LooksCompared, 'worse' | 'plain' | 'told'> {
  const worse: string[] = [];
  const plain: string[] = [];
  const bad = (said: string, as: string) => void (worse.push(said), plain.push(as));
  const told: string[] = [];
  const sides = <T, K extends Known>(list: (p: SeenPage) => T[], known: (x: T) => K) => [before, after].map(([one, two]) => both(list(one).map(known), list(two).map(known))) as [Both<K>[], Both<K>[]];

  for (const check of FAULTS) {
    const [was, now] = sides((p) => p.faults.filter((f) => f.check === check), (f) => f);
    const { pairs, onlyB } = paired(was, steady(now));
    const grew = pairs.filter(([b, a]) => a.lo - b.hi > spread(b));
    for (const x of [...onlyB, ...grew.map(([, a]) => a)]) bad(`${FAULT_SAID[check](x.who)} ${where}`, FAULT_PLAIN[check]);
  }

  const [had, have] = sides((p) => p.controls, (c) => ({ ...c, by: c.h }));
  const controls = paired(steady(had), have);
  for (const x of controls.onlyA) bad(`${named(x.who)} no longer shows ${where}`, 'a control no longer showed');
  for (const [b, a] of controls.pairs) if (b.of.every((c) => c.focus) && !a.once && a.of.every((c) => !c.focus)) bad(`${named(b.who)} no longer takes focus ${where}`, 'a control no longer took focus');
  for (const [b, a] of controls.pairs) if (b.of.every((c) => c.boxed) && !a.once && a.of.every((c) => c.boxed === false)) bad(`${named(b.who)} lost the box it had ${where}`, 'a control lost its ground and its outline');

  // A control that is gone is told once, by its name, and not again by the words in it.
  const gone = new Set(controls.onlyA.map((x) => x.who.words));
  if ([...before, ...after].every((p) => p.texts)) {
    const [textsWere, textsAre] = sides((p) => p.texts!, (t) => ({ who: t.who, by: 0 }));
    const words = (w: Who) => JSON.stringify(w.words);
    const left = counted(textsAre.map((t) => words(t.who)));
    for (const x of steady(textsWere)) {
      const n = left.get(words(x.who)) ?? 0;
      left.set(words(x.who), n - 1);
      if (n <= 0 && !gone.has(x.who.words)) bad(`${named(x.who)} no longer shows ${where}`, 'a text no longer showed');
    }
  }

  const pairOf = (r: SeenPage['rows'][number]) => ({ ...r, who: { tag: `${r.a.tag} ${r.b.tag}`, classes: JSON.stringify([r.a.classes, r.b.classes]), words: JSON.stringify([r.a.words, r.b.words]), ...(r.a.field ?? r.b.field ? { field: JSON.stringify([sent(r.a) ?? loose(r.a), sent(r.b) ?? loose(r.b)]) } : {}) } });
  const [rowsWere, rowsAre] = sides((p) => p.rows, pairOf);
  for (const [b, a] of paired(steady(rowsWere), steady(rowsAre)).pairs) {
    if (b.hi > UNEVEN || a.lo - b.hi <= spread(b)) continue;
    const [r] = a.of;
    const said = `${named(r!.a)} and ${named(r!.b)} now differ by ${tenth(a.lo)} px in height ${where}`;
    if (tenth(a.lo) > LEVEL) bad(said, 'two controls side by side that stood at one height no longer did');
    else told.push(said);
  }

  const [linesWere, linesAre] = sides((p) => p.lines, (l) => ({ who: l.who, by: l.chars }));
  const lines = paired(steady(linesWere), steady(linesAre));
  const unsure = new Set(linesWere.filter((b) => b.once).map((b) => loose(b.who)));
  for (const x of lines.onlyB) if (x.lo > LONG && !unsure.has(loose(x.who))) bad(`a line of ${named(x.who)} has ${x.lo} characters ${where}`, `a line was longer than ${LONG} characters`);
  for (const [b, a] of lines.pairs) {
    const moved = Math.max(a.lo - b.hi, b.lo - a.hi);
    if (moved <= spread(b) || moved <= 0) continue;
    const said = `the lines of ${named(b.who)} went from ${b.lo} to ${a.lo} characters ${where}`;
    if ((a.lo > LONG && b.hi <= LONG) || (a.hi < SHORT && b.lo >= SHORT)) bad(said, a.lo > LONG ? `a line was longer than ${LONG} characters` : `a line was shorter than ${SHORT} characters`);
    else told.push(said);
  }
  return { worse, plain, told };
}

export function compareLooks(before: Looks, after: Looks): LooksCompared {
  const out: LooksCompared = { worse: [], plain: [], told: [], pages: [], widths: [], blind: [] };
  const away = awayIn(...after);
  if (away.length) out.away = away;
  for (const one of before[0].seen) {
    const two = at(before, 1, one);
    if (!two || two.status !== one.status || two.landed !== one.landed) continue;
    const { page, width } = one;
    const now = [at(after, 0, one), at(after, 1, one)];
    const other = now.find((p) => p && (p.status !== one.status || p.landed !== one.landed));
    if (!other && now.some((p) => !p) && away.includes(page)) continue;
    if (other || now.some((p) => !p)) out.plain.push(other ? 'a page answered differently' : 'a page could not be read any more');
    if (now.some((p) => !p)) out.worse.push(`${page} could not be read at ${width} px any more`);
    else if (other) out.worse.push(other.status !== one.status ? `${page} answers ${other.status} at ${width} px, and answered ${one.status} before` : `${page} leads to ${other.landed} at ${width} px, and led to ${one.landed} before`);
    else {
      const { worse, plain, told } = comparePage([one, two], now as [SeenPage, SeenPage], `on ${page} at ${width} px`);
      out.worse.push(...worse);
      out.plain.push(...plain);
      out.told.push(...told);
      if (!out.pages.includes(page)) out.pages.push(page);
      if (![one, two, ...now].every(holdsTexts) && !out.blind.includes(page)) out.blind.push(page);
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
export const mendsPart = (f: Pick<Finding, 'design'>): boolean => (f.design?.mends ? Boolean(f.design.leaves?.length) : Boolean(f.design?.rest || f.design?.offered));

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

// An edit beside it may give a field another label, and never another name to send its value under.
const isOne = (a: Pick<PlaceNamed, 'words' | 'field'>, b: Pick<PlaceNamed, 'words' | 'field'>) => (a.field !== undefined || b.field !== undefined ? a.field === b.field : a.words === b.words);
const placeKey = (p: PlaceNamed) => JSON.stringify(p.field === undefined ? [p.page, p.words] : [p.page, '', p.field]);
// The least that any of these places stands out in one look, and whether each has what it needs there. undefined: one was not measured.
function standing(rule: string, places: PlaceNamed[], look: Look): { by: Map<string, number>; enough: boolean } | undefined {
  const by = new Map<string, number>();
  let enough = true;
  for (const p of places) {
    const mine = look.seen.filter((s) => s.landed === p.page).flatMap((s) => (s.ratios ?? []).filter((r) => isOne(r, p) && (r.of === 'edge') === (rule === 'field-outline')));
    if (!mine.length) return undefined;
    by.set(placeKey(p), Math.min(...mine.map((r) => r.has)));
    enough &&= mine.every((r) => r.has >= r.least - 0.05);
  }
  return { by, enough };
}

// An offer that names its places is held to them: each it mends measures better and is no longer told, and what is still
// open is what it said it leaves, no place more and none fewer.
function offerOf(rule: string, { mends, leaves }: { mends: PlaceNamed[]; leaves: PlaceNamed[] }, had: [Look['found'][number], Look['found'][number]][], before: Looks, after: Looks): 'gone' | 'there' | 'unseen' {
  const same = (a: PlaceNamed[], b: PlaceNamed[]) => JSON.stringify(a.map(placeKey).sort()) === JSON.stringify(b.map(placeKey).sort());
  // Another of its kind in the same file is told apart by its places; two with the very same places are not.
  const holds = (pairs: typeof had) => ([0, 1] as const).every((i) => same(pairs.flatMap((pair) => pair[i].on ?? []), [...mends, ...leaves]));
  if (!holds(had) && had.filter((pair) => holds([pair])).length !== 1) return 'unseen';
  const known = new Set(before.flatMap((l) => l.found.filter((f) => f.check === rule).flatMap((f) => (f.on ?? []).map(placeKey))));
  const own = new Set([...mends, ...leaves].map(placeKey));
  for (const look of after) {
    const found = look.found.filter((f) => f.check === rule);
    if (found.some((f) => !f.on)) return 'there';
    const open = found.flatMap((f) => f.on!);
    if (open.some((p) => !known.has(placeKey(p))) || !same(open.filter((p) => own.has(placeKey(p))), leaves)) return 'there';
  }
  const [was, now] = [before, after].map((looks) => looks.map((l) => standing(rule, mends, l)));
  if ([...was!, ...now!].some((s) => !s)) return 'unseen';
  return now!.every((s) => s!.enough && [...s!.by].every(([k, n]) => was!.every((w) => n > w!.by.get(k)!))) ? 'gone' : 'there';
}

// How far the places an offer mends stood out at least before it, and with it.
export function ratiosOf(finding: Pick<Finding, 'rule' | 'design'>, before: Looks, after: Looks): { was: number; now: number } | undefined {
  const mends = finding.design?.mends;
  if (!mends?.length) return undefined;
  const [was, now] = [before, after].map((looks) => looks.map((l) => standing(finding.rule, mends, l)));
  if ([...was!, ...now!].some((s) => !s)) return undefined;
  const least = (of: typeof was) => Math.min(...of!.flatMap((s) => [...s!.by.values()]));
  return { was: least(was), now: least(now) };
}

// Whether what an edit was made for is gone. Fewer places is not gone, and what the copy never showed cannot be told.
export function pointOf(finding: Pick<Finding, 'rule' | 'cause' | 'design'>, before: Looks, after: Looks): 'gone' | 'there' | 'unseen' {
  const [one, two] = before.map((l) => l.found.filter((f) => f.check === finding.rule && (!finding.cause || !f.file || f.file === finding.cause.file)));
  const pairs = one!.flatMap((f) => two!.filter((g) => g.cause === f.cause).map((g): [typeof f, typeof g] => [f, g]));
  const had = pairs.map(([f, g]) => ({ cause: f.cause, pages: new Set([...f.pages, ...g.pages]) }));
  if (!had.length) return 'unseen';
  const still = after.some((l) => l.found.some((f) => f.check === finding.rule && had.some((h) => h.cause === f.cause && f.pages.some((p) => h.pages.has(p)))));
  // A page of it that was turned away can hold it still.
  if (awayIn(...after).some((p) => had.some((h) => h.pages.has(p)))) return still && !mendsPart(finding) ? 'there' : 'unseen';
  const { mends, leaves = [] } = finding.design ?? {};
  if (mends) return offerOf(finding.rule, { mends, leaves }, pairs, before, after);
  const part = mendsPart(finding) ? partOf(pairs, finding.rule, before, after) : undefined;
  if (part) return part;
  return still ? 'there' : 'gone';
}

// How many texts and controls are set otherwise than before, beside those the point is about: one on a page counts once,
// whatever the widths. undefined where the looks do not hold them, so that nobody takes silence for none.
export function changedElsewhere(before: Looks, after: Looks, own: Set<string>): number | undefined {
  const setOn = (p: SeenPage): { who: Who; look?: string }[] => [...p.texts!, ...p.controls];
  const looksOf = (p: SeenPage) => {
    const by = new Map<string, string[]>();
    for (const x of setOn(p)) by.set(loose(x.who), [...(by.get(loose(x.who)) ?? []), x.look ?? '']);
    return by;
  };
  const most = new Map<string, number>();
  const away = awayIn(...before, ...after);
  for (const one of before[0].seen) {
    const sides = [one, at(before, 1, one), at(after, 0, one), at(after, 1, one)];
    if (away.includes(one.page) && sides.some((p) => !p)) continue;
    if (sides.some((p) => !holdsTexts(p) || p.controls.some((c) => c.look === undefined))) return undefined;
    const [b1, b2, a1, a2] = sides.map((p) => looksOf(p!));
    for (const [key, was] of b1!) {
      if (own.has((JSON.parse(key) as string[])[1]!)) continue;
      const [same, now, again] = [b2!, a1!, a2!].map((m) => [...(m.get(key) ?? [])].sort().join('\n'));
      if (!now || now !== again || [...was].sort().join('\n') !== same || now === same) continue;
      const left = counted(was);
      const n = a1!.get(key)!.filter((l) => ((k) => (left.set(l, k - 1), k <= 0))(left.get(l) ?? 0)).length;
      const on = JSON.stringify([one.page, key]);
      most.set(on, Math.max(n, most.get(on) ?? 0));
    }
  }
  return [...most.values()].reduce((a, b) => a + b, 0);
}

// The same point can be told of another cause once an edit has moved it: a model's edit must leave none of that check
// that was not there before.
export function movedTo(finding: Pick<Finding, 'rule'>, before: Looks, after: Looks): boolean {
  const causes = new Set(before.flatMap((l) => l.found.filter((f) => f.check === finding.rule).map((f) => f.cause)));
  return after.some((l) => l.found.some((f) => f.check === finding.rule && !causes.has(f.cause)));
}
export const ownWords = (finding: Pick<Finding, 'rule'>, looks: Looks): Set<string> => new Set(looks.flatMap((l) => l.found.filter((f) => f.check === finding.rule).flatMap((f) => f.own ?? [])));
