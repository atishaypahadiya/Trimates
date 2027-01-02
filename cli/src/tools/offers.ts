import { causeKey } from '../run/change.js';
import { type Beside, besideList } from '../run/control.js';
import { againSaid, MAX_ASKED, MAX_SAID, offersFirst } from '../run/offers.js';
import type { OfferSaid, RecordChange } from '../run/record.js';
import { holdsCredentials } from '../run/ready.js';
import type { ProvedFinding } from '../run/types.js';
import type { Offer, ReadyEdit } from '../inspectors/types.js';
import { INSPECTORS, tradeNamed } from '../ui/theme.js';
import { names } from './on-copy.js';
import { asData } from './paths.js';
import { type DiffFile, filesOfPatch, MAX_LINES } from './runs.js';
import type { ToolContext } from './types.js';

// One change to what the app's users get, which waits for the person's word: the findings it mends, and how the record keeps it.
// unprobed: why no security check on the copy can tell what the change opens.
export type Offered = { findings: ProvedFinding[]; offer: Offer; change: RecordChange & { offer: OfferSaid }; unprobed?: string };

// The findings that go with each offer: those that bring the same one, and those of one cause with them that bring no edits
// of their own, since a model asked to fix that cause could make the same change with nobody asked.
export function offeredIn(findings: ProvedFinding[]): ProvedFinding[][] {
  const groups = new Map<string, ProvedFinding[]>();
  for (const f of findings) if (f.offer) groups.set(JSON.stringify(f.offer), [...(groups.get(JSON.stringify(f.offer)) ?? []), f]);
  for (const f of findings.filter((x) => !x.offer && !x.ready)) [...groups.values()].find((g) => g.some((x) => causeKey(x) === causeKey(f)))?.push(f);
  return [...groups.values()];
}

// The finding as the loop takes it, with the edits the person took where those of a fix go.
export function asTaken<F extends { offer?: Offer; ready?: ReadyEdit[] }>({ offer, ...f }: F): Omit<F, 'offer'> {
  return offer ? { ...f, ready: offer.edits } : f;
}

const at = (c: RecordChange) => {
  const [first, ...more] = c.mends;
  return `${asData(first!.rule)} at ${asData(first!.file)}${first!.line ? `:${first!.line}` : ''}${more.length ? ` and ${more.length} more ${more.length === 1 ? 'place' : 'places'}` : ''}`;
};

// Why nobody can be asked now. Only the mode that asks before it writes has a person's word for each step.
export const nobody = (ctx: ToolContext): string | undefined =>
  ctx.signal.aborted ? 'the run was stopped' : !ctx.permit?.offer ? 'nobody was here to ask' : ctx.permit.rules.mode !== 'ask' ? 'offers are asked about only in the mode that asks before it writes' : undefined;

// Of the places that were measured: how many the offer mends, and each that stays open.
function placesFacts(findings: ProvedFinding[], said: (text: string, most?: number) => string): [string, string][] {
  const { mends = [], leaves = [] } = findings.find((f) => f.design?.mends)?.design ?? {};
  if (!mends.length) return [];
  const all = mends.length + leaves.length;
  return [
    ['Mends', leaves.length ? `${mends.length} of the ${all} places measured` : all === 1 ? 'the one place measured' : all === 2 ? 'both places measured' : `all ${all} places measured`],
    ...(leaves.length ? [['Leaves open', said(leaves.map((p) => `'${p.words}' on ${p.page}`).join(', '), Infinity)] as [string, string]] : []),
  ];
}

function factsOf(o: Offered, diff: DiffFile[], hide: (s: string) => string): [string, string][] {
  const { changes, why, check } = o.change.offer;
  // Hidden before it is cut: half a secret is no longer known for one.
  const said = (text: string, most?: number) => asData(hide(text), most);
  const files = diff.map((d) => said(d.path));
  const cut = diff.reduce((n, d) => n + d.hunks.reduce((m, h) => m + h.lines.length, 0), 0) >= MAX_LINES;
  return [
    ['Changes', said(changes, MAX_SAID)],
    ...placesFacts(o.findings, said),
    ['Why', said(why, MAX_SAID)],
    ['Files', names(files.length > 5 ? [...files.slice(0, 5), `${files.length - 5} more`] : files)],
    ...(o.offer.may.length ? [['May alter', said(besideList(o.offer.may), 300)] as [string, string]] : []),
    check ? ['Said by', `check ${check}`] : ['Edits by', `Trimates, for ${tradeNamed(o.findings[0]!.inspector)}`],
    ...(o.unprobed === undefined ? [] : [['Not checked', `security: ${said(o.unprobed, 300)}. A fix you take stays marked as not checked for security`] as [string, string]]),
    // What was only found by reading has nothing a copy could show gone.
    ['Tried', o.findings.some((f) => f.counted) ? 'not yet. Once you take it, a fresh copy is asked the same with as many rows in its tables, and it stays only if the count shows it mended and the app still answers as before' : o.change.before.how === 'pages' ? 'not yet. Once you take it, the pages are measured in a fresh copy with it, and it stays only if nothing on them gets worse' : o.change.before.how === 'probe' ? 'not yet. A fresh copy tries it once you take it' : 'not yet. Once you take it, a fresh copy shows whether the app still answers as before. The copy cannot show that the problem is gone: that is only read in the code'],
    ...(cut ? [['Diff', `only its first ${MAX_LINES} lines are shown`] as [string, string]] : []),
  ];
}

// Asks about each offer, one after another, and answers with those that were taken. preview: its patch on the code as it
// now stands. hide takes secrets out of all that is shown. Each answer is in its change before the next question, and saved hears of it.
export async function askOffers(offered: Offered[], preview: (o: Offered) => Promise<{ patch: string } | { refused: string }>, ctx: ToolContext, hide: (s: string) => string, saved: () => void, most = MAX_ASKED): Promise<Offered[]> {
  const say = (o: Offered, answer: OfferSaid['answer'], reason?: string) => {
    const { reason: _, ...said } = o.change.offer;
    o.change.offer = { ...said, answer, ...(reason ? { reason } : {}) };
  };
  const waiting = [...offered].sort((a, b) => offersFirst(a.findings[0]!, b.findings[0]!));
  const none = nobody(ctx);
  for (const o of waiting) say(o, 'not-asked', none ?? `no more than ${MAX_ASKED} are asked about in one run`);
  saved();
  if (none) return [];
  const asked: { o: Offered; diff: DiffFile[] }[] = [];
  let tried = 0;
  for (const o of waiting) {
    if (asked.length >= most || nobody(ctx)) break;
    tried++;
    const p = await preview(o);
    if ('refused' in p) say(o, 'not-asked', p.refused);
    else asked.push({ o, diff: filesOfPatch(hide(p.patch)) });
  }
  const taken: Offered[] = [];
  for (const [i, { o, diff }] of asked.entries()) {
    const gone = nobody(ctx);
    const answer = gone ? 'none' : await ctx.permit!.offer!({ at: i + 1, of: asked.length, unasked: waiting.length - tried, facts: factsOf(o, diff, hide), diff });
    if (answer === 'take' && !nobody(ctx)) {
      say(o, 'taken');
      taken.push(o);
    } else if (answer === 'leave' || answer === 'leave-rest') {
      for (const x of answer === 'leave' ? [o] : asked.slice(i).map((a) => a.o)) say(x, 'left');
    } else for (const x of asked.slice(i)) say(x.o, 'not-asked', nobody(ctx) ?? 'nobody answered');
    saved();
    if (answer !== 'take' && answer !== 'leave') break;
  }
  return taken;
}

const SHIPPED = new Set(['secret-in-bundle', 'secret-public-prefix']);
// Why there is no offer for a key that went out to every visitor. Its own edit would be in a file whose values no diff may
// show, and a change to the code would read as if the key were safe again.
export function keySeenSaid(f: ProvedFinding, inCommit: boolean): string | undefined {
  if (f.inspector !== 'kerckhoffs' || !SHIPPED.has(f.rule) || f.look || f.notRun) return undefined;
  const file = asData(f.file);
  const why = !holdsCredentials(f.file) ? 'Trimates has no edits for it' : inCommit ? `Trimates changes no file named as one that holds credentials, such as ${file}` : `${file} is not in the commit, so a change to it cannot go on a branch`;
  return `nothing was offered for it, since ${why}. If its value is a key, that key has been seen: have its provider replace it. No change to the code does that`;
}

// Why the finding of an offer that is not in the code is still open.
export function openSaid({ answer, reason }: OfferSaid): string {
  if (answer === 'left') return 'its fix changes what the users of the app get, and it was left out';
  return answer === 'taken' ? `the offer to fix it was taken, and ${reason ?? 'it was not tried'}` : `its fix changes what the users of the app get, and was not asked about: ${reason ?? 'the run ended before'}`;
}

// What became of the offers of a run, each kind in a line.
export function offersSaid(changes: RecordChange[], moved: boolean): string[] {
  const all = changes.flatMap((c) => (c.offer ? [{ c, said: c.offer }] : []));
  const count = (n: number) => `${n} ${n === 1 ? 'offer' : 'offers'}`;
  const list = (of: typeof all) => of.map(({ c }) => at(c)).join('; ');
  const was = (n: number) => (n === 1 ? 'was' : 'were');
  const held = all.filter(({ c }) => c.held);
  const back = all.filter(({ c, said }) => !c.held && said.answer === 'taken');
  const left = all.filter(({ said }) => said.answer === 'left');
  const reasons = [...new Set(all.flatMap(({ said }) => (said.answer === 'not-asked' ? [said.reason ?? 'the run ended before'] : [])))];
  const out = [...back, ...left, ...all.filter(({ said }) => said.answer === 'not-asked')];
  return [
    ...(held.length ? [`${count(held.length)} you took ${held.length === 1 ? 'is' : 'are'} on the branch: ${list(held)}.`] : []),
    ...held.flatMap(({ c, said }) => (said.reason ? [`Offer ${at(c)}: ${said.reason}.`] : [])),
    ...back.map(({ c, said }) => `The offer you took for ${at(c)} is on no branch: ${said.reason ?? 'it was not tried'}.`),
    ...(left.length ? [`${count(left.length)} ${was(left.length)} left out and ${left.length === 1 ? 'is' : 'are'} on no branch: ${list(left)}.`] : []),
    ...reasons.map((r) => {
      const of = all.filter(({ said }) => said.answer === 'not-asked' && (said.reason ?? 'the run ended before') === r);
      return `${count(of.length)} ${was(of.length)} not asked about, since ${r}, and ${of.length === 1 ? 'is' : 'are'} on no branch: ${list(of)}.`;
    }),
    ...[...new Set(out.map(({ said }) => againSaid(said.check, moved)))],
  ];
}

export const alteredNothing = (may: Beside[], besides: Beside[]): string | undefined => (may.length && !besides.length ? 'it mends the problem, but no answer Trimates compared altered as it said it might' : undefined);
