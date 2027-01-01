import { type Finding, MUST, type ReadyEdit, type Shown } from '../inspectors/types.js';
import { mendsPart } from './design-looks.js';

// One change of a run: the findings one commit mends, and what is said of them to whoever makes it and reads it.

export const where = (f: Finding) => (/^[A-Z]+ \//.test(f.file) ? `on ${f.file}` : `in ${f.file}${f.line ? `:${f.line}` : ''}`);
const placeOf = (f: Finding) => (f.cause ? `in ${f.cause.file}:${f.cause.line}` : where(f));

const editsKey = (f: Finding) => f.ready && JSON.stringify(f.ready);
export const causeKey = (f: Finding) => JSON.stringify([f.rule, placeOf(f)]);

// The findings that go in one change, by their place in the list: those whose edits are the same, and those of one
// check with one cause. What names no cause is its own, so one check on one line is one change.
export function changesOf(findings: Finding[]): number[][] {
  const groups: { keys: Set<string>; at: number[] }[] = [];
  findings.forEach((f, i) => {
    const keys = [causeKey(f), editsKey(f)].filter((k): k is string => k !== undefined);
    const mine = groups.filter((g) => keys.some((k) => g.keys.has(k)));
    const into = mine[0] ?? { keys: new Set<string>(), at: [] };
    if (!mine.length) groups.push(into);
    for (const other of mine.slice(1)) {
      into.at.push(...other.at);
      for (const k of other.keys) into.keys.add(k);
      groups.splice(groups.indexOf(other), 1);
    }
    into.at.push(i);
    for (const k of keys) into.keys.add(k);
  });
  return groups.map((g) => g.at.sort((a, b) => a - b));
}

// Every edit the findings of one change bring, once each.
export function readyOf(findings: Finding[]): ReadyEdit[] | undefined {
  const edits = new Map(findings.flatMap((f) => (f.ready ?? []).map((e) => [JSON.stringify(e), e] as const)));
  return edits.size ? [...edits.values()] : undefined;
}

export const PART_SUBJECT = 'Mend part of ';
export function commitMessage(...findings: Finding[]): string {
  const rules = [...new Set(findings.map((f) => f.rule))];
  const more = new Set(findings.map(placeOf)).size - 1;
  const named = rules.length > 1 ? `${rules.slice(0, 3).join(', ')}${rules.length > 3 ? ` and ${rules.length - 3} more` : ''}` : rules[0];
  return `${findings.some(mendsPart) ? PART_SUBJECT : 'Fix '}${named} ${placeOf(findings[0]!)}${more > 0 ? ` and ${more} more ${more === 1 ? 'place' : 'places'}` : ''}`;
}

// Said by its subject too, so that the branch and the pull request tell an offer from a fix.
export const OFFER_SUBJECT = 'Take the offer for ';
export const offerMessage = (...findings: Finding[]): string => commitMessage(...findings).replace(/^Fix /, OFFER_SUBJECT);

const ASKED = { nobody: 'someone who is not signed in', A: 'a signed-in person', B: 'another signed-in person', owner: 'the signed-in owner' } as const;
const COUNT_SAID = { statements: 'database statement', writes: 'database write', calls: 'call' } as const;
const counted = (of: keyof typeof COUNT_SAID, n: number) => `${n} ${COUNT_SAID[of]}${n === 1 ? '' : 's'}`;
const rows = (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}`;

// What was seen, in sentences of Trimates' own: every word is from here, and the rest is numbers and the route.
export function shownSaid(s: Shown): string {
  if (s.kind === 'answer') {
    if (s.route === undefined) return `On a running copy, the app started with a setting missing. Once it is fixed, ${MUST[s.must.is]}.`;
    const came = s.came === 'none' ? 'got no answer' : `was answered ${s.came}`;
    return `On a running copy, ${s.route} asked by ${ASKED[s.who]} ${came}. Once it is fixed, ${'status' in s.must ? `the answer must be ${s.must.status}` : MUST[s.must.is]}.`;
  }
  if (s.kind === 'count') return `On a running copy, ${s.route} ${s.of === 'calls' ? 'made' : 'sent'} ${counted(s.of, s.one.number)} with ${rows(s.one.rows)} in the table and ${s.many.number} with ${rows(s.many.rows)}. Once it is fixed, the number must not grow with the rows, and the answer must hold the same rows as before.`;
  return `On the page, ${s.what} measured ${s.value}. Once it is fixed, it must be one of ${s.scale.join(', ')}.`;
}
