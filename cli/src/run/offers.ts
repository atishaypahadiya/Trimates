import { editsOf, only, textsOf } from '../inspectors/ready.js';
import { type Finding, type Offer, SEVERITIES, SORTS } from '../inspectors/types.js';
import { asData } from '../tools/paths.js';
import type { Inspector } from '../ui/theme.js';
import { isBeside } from './control.js';
import { ASKS_FIRST } from './unasked.js';

// An offer is a change to what the app's users see or can do, so it goes in only on the person's word, one by one. It
// comes from a check that says so of its own edits, or from the list in unasked.ts.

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
export const offerTexts = (o: Offer): string[] => [o.changes, ...(o.why !== undefined ? [o.why] : []), ...o.may.map((b) => b.route), ...textsOf(o.edits)];

// What no copy in a VM can try: it has nobody of the real app who could lose their access.
const UNTRIED = new Set(['firebase-rules-permissive', 'public-key-open-table', 'rls-disabled', 'rls-permissive']);
export const untriedSaid = (rule: string): string | undefined => (UNTRIED.has(rule) ? 'a copy in a VM cannot show who would lose access' : undefined);

// Done as a report is read, so that edits which change what somebody gets back are never seen among those of a fix.
export function setApart<F extends Finding>(inspector: Inspector, f: F): F {
  const changes = ASKS_FIRST[inspector]?.[f.rule];
  if (!f.ready || !changes) return f;
  const { ready, ...rest } = f;
  return { ...rest, offer: { changes, may: [], edits: ready } } as unknown as F;
}

// The reason of an offer that brings none. A value cut in two is no longer known for a secret, so hide goes first.
export const whyOf = (f: { rule: string; message: string }, hide: (s: string) => string): string => asData(hide(f.message).replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').trim(), MAX_SAID) || f.rule;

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
