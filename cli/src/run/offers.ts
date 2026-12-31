import { editsOf, only, textsOf } from '../inspectors/ready.js';
import { type Finding, type Offer, SEVERITIES, SORTS } from '../inspectors/types.js';
import { isBeside } from './control.js';

// An offer is a change to what the app's users see or can do, so it goes in only on the person's word, one by one. It
// comes from a check that says so of its own edits, or from the list below.

export const MAX_SAID = 160;
// More than this in one run would be pressed away unread, and each one taken costs a VM.
export const MAX_ASKED = 5;
const MAX_MAY = 40;

const LINE = /^[^\p{C}\p{Zl}\p{Zp}]+$/u;
const lineOf = (v: unknown, what: string): string | { refused: string } => {
  if (typeof v !== 'string' || !v.trim()) return { refused: `it does not say ${what}` };
  return v.length <= MAX_SAID && LINE.test(v) ? v : { refused: `it does not say ${what} in one short line` };
};

// Words of a check, which may be a model's: they are shown to the person as its words, and to no model as an instruction.
export function offerIn(v: unknown): { offer: Offer } | { refused: string } {
  const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  if (!Object.keys(o).length || !only(o, ['changes', 'why', 'may', 'edits'])) return { refused: 'it could not be read' };
  const changes = lineOf(o.changes, 'what changes for the users');
  if (typeof changes !== 'string') return changes;
  const why = lineOf(o.why, 'why');
  if (typeof why !== 'string') return why;
  if (!Array.isArray(o.may) || o.may.length > MAX_MAY || !o.may.every(isBeside)) return { refused: 'it does not say which answers it may alter' };
  const edits = editsOf(o.edits);
  if (!edits) return { refused: 'it brings no edits Trimates can read' };
  return { offer: { changes, why, may: o.may.map(({ route, part }) => ({ route, part })), edits } };
}

// Every word of an offer: a value hidden in any of them would make it another offer, so one that holds any is left out whole.
export const offerTexts = (o: Offer): string[] => [o.changes, o.why, ...o.may.map((b) => b.route), ...textsOf(o.edits)];

type Words = { changes: string; why: string };
const number = (s: string) => Number(s.replaceAll('_', '')).toLocaleString('en-US');

// Erlang's checks whose edits alter what users get. text: all its edits write. One that reads in a way not known here is
// still an offer where any edit of the check would be.
const LISTED: Record<string, (text: string) => Words | undefined> = {
  'unbounded-query': (text) => {
    const m = /\|\| (\d+), 1\), (\d+)\)$/.exec(text);
    return { changes: m ? `A list shows at most ${number(m[2]!)} rows, and ${number(m[1]!)} when no number is asked for.` : 'A list shows fewer rows than were asked for, past a limit.', why: 'One request can ask for the whole table, which is slow for everyone.' };
  },
  'memory-growth': (text) => {
    const m = /> ([\d_]+)\b/.exec(text);
    return { changes: `The app forgets the oldest of what it keeps in memory${m ? ` past ${number(m[1]!)} entries` : ', past a limit'}, so whoever that belongs to loses it.`, why: 'It grows with use until the app runs out of memory and stops.' };
  },
  'retry-policy': (text) => (/^\d$/.test(text) ? { changes: `When a service the app calls fails, users get an error after ${Number(text) + 1} attempts instead of waiting on.`, why: 'It is called again without end, which keeps people waiting and the app busy.' } : undefined),
  'per-row-writes': (text) => (/\.(?:updateMany|deleteMany)\(/.test(text) ? { changes: 'Changing or deleting something that is already gone no longer gives an error.', why: 'One statement takes the place of one for every row, so it stays fast as the rows grow.' } : undefined),
};

// Done as Erlang's report is read, so that what is on the list is never seen among the edits of a fix.
export function setApart<F extends Finding>(f: F): F {
  if (!f.ready || !Object.hasOwn(LISTED, f.rule)) return f;
  const { ready, ...rest } = f;
  const words = LISTED[f.rule]!(ready.map((e) => ('file' in e ? e.replace : textsOf([e]).join('\n'))).join('\n'));
  return words ? ({ ...rest, offer: { ...words, may: [], edits: ready } } as unknown as F) : f;
}

// What a user feels first is the order the sorts stand in; one of no sort comes last.
export const offersFirst = (a: Finding, b: Finding): number => {
  const feels = (f: Finding) => (f.sort ? SORTS.indexOf(f.sort) : SORTS.length);
  return SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || feels(a) - feels(b);
};

// How to be asked again. What a check handed over stands only for the commit that check read.
export function againSaid(check: string | undefined, moved: boolean): string {
  if (!check) return 'To be asked again, ask for the fixes again.';
  return moved ? `The last commit is no longer the one check ${check} read, so being asked again takes a new check.` : `To be asked again, ask for the fixes of check ${check} again.`;
}
