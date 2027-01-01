import type { Finding } from '../inspectors/types.js';
import type { Inspector } from '../ui/theme.js';
import type { Baselines, Carried, Changes } from './control.js';

// The checks whose own edits a run may put in without a question of their own: with them the app gives everybody the same
// answers as before, or a VM has to prove the change first. A check that is not here has its finding told and its edits
// left alone, so an edit nobody has judged yet stays out.
const UNASKED: Partial<Record<Inspector, readonly string[]>> = {
  erlang: ['blocking-work', 'missing-index', 'n-plus-one', 'pool-exhaustion', 'rls-cost'],
  kerckhoffs: ['csp-missing'],
};

// Their edits rewrite the code that makes the answer, so one goes in only where the app gave that answer in the VM first:
// a route that was not asked, or that refused, would look the same after any change, and so would a list with no rows.
const SAME_ANSWER = new Set(['blocking-work', 'n-plus-one']);
const EACH_ROW = new Set(['n-plus-one']);
export function answerUnseen(f: Finding, before: Baselines | undefined): string | undefined {
  if (!SAME_ANSWER.has(f.rule)) return undefined;
  const seen = (f.routes ?? []).map((route) => ({ route, was: before?.[route] }));
  if (!seen.length || seen.some(({ was }) => !was || 'none' in was || was.status >= 400)) return 'no answer of its own route was seen in the VM before the fix, so nothing could show that it stays the same';
  for (const { route, was } of seen) {
    if (!was || 'none' in was) continue;
    if (was.values === undefined) return `two answers of ${route} before the fix already differed, so nothing could show that a later one stays the same`;
    if (EACH_ROW.has(f.rule) && (was.rows ?? 0) < 2) return `no answer of ${route} with two rows or more was seen in the VM before the fix, so nothing could show that each row stays the same`;
  }
  return undefined;
}

// The routes to ask of the code before a change and after it on one database, since an app that makes up ids as it starts
// says other things in each copy with no fault. Only a GET: another request writes, and the second asked finds it done.
export const askedOnOne = (findings: Finding[]) => [...new Set(findings.filter((f) => SAME_ANSWER.has(f.rule)).flatMap((f) => (f.routes ?? []).filter((r) => r.startsWith('GET '))))];

// Why a VM with the change does not bear out that the answers stayed as they were. Other values from two copies may be each
// copy's own: only those asked on one database tell. The same from two is good only where the old code never ran on the
// new one's database, since it can have kept its answer there.
export function answerOther(f: Finding, changes: Changes | undefined, carried: Carried | undefined): { state: 'broken' | 'unsure'; reason: string } | undefined {
  if (!SAME_ANSWER.has(f.rule)) return undefined;
  for (const route of f.routes ?? []) {
    const other = { state: 'broken' as const, reason: `the values ${route} answers with, or their order, are no longer those of before the fix` };
    const one = carried?.ready ? carried.answers[route] : undefined;
    const seen = one && one.status[0] === one.status[1] && one.status[0] < 400 && (!EACH_ROW.has(f.rule) || (one.rows ?? 0) >= 2);
    if (one?.values === 'other') return other;
    if (one && seen) continue;
    const c = changes?.[route];
    if (!c || 'unreachable' in c || !c.values) return { state: carried ? 'unsure' : 'broken', reason: `nothing showed whether ${route} still answers with the same values` };
    if (!carried && c.values === 'other') return other;
    const get = route.startsWith('GET ');
    const why = !carried || carried.ready ? (get ? 'it gave no answer there that could tell' : 'asking it writes') : carried.needs;
    if (c.values === 'same') {
      if (!carried || (carried.ready ? !get : !carried.ran)) continue;
      return { state: 'unsure', reason: `nothing showed that the values ${route} answers with stay the same: the code of before the fix ran on the same database, where an answer of its own could be kept, and the two were not compared there, since ${why}` };
    }
    return { state: 'unsure', reason: `the values ${route} answers with were not shown to stay the same: another copy of the app gave others, which it may make up as it starts, and Trimates could not ask the code of before and after the fix on one database, since ${why}` };
  }
  return undefined;
}

export const seenOnOne = (f: Finding, carried: Carried | undefined): boolean => SAME_ANSWER.has(f.rule) && carried?.ready === true;

// The edits that change what somebody gets back, and what. Each is the owner's to decide, so a run offers it with these words.
export const ASKS_FIRST: Partial<Record<Inspector, Readonly<Record<string, string>>>> = {
  erlang: {
    'memory-growth': 'the oldest entries are dropped once there are many',
    'no-timeout': 'an answer that takes longer than the limit becomes an error',
    'oversized-payload': 'long answers go out compressed; one with a secret beside what a visitor typed can then leak it',
    'per-row-writes': 'a write to a row that is not there no longer fails',
    'pool-sizing': 'when many ask at once, some wait for a connection and may get an error',
    'retry-policy': 'a call that would have come through late ends in an error',
    'unbounded-query': 'a list ends at a number of rows',
  },
  kerckhoffs: {
    'firebase-rules-permissive': 'people lose access that the rules gave them',
    'public-key-open-table': 'people lose access that the table gave them',
    'rls-disabled': 'nobody reaches the table until it has policies',
    'rls-permissive': 'people lose access that the policies gave them',
    'secret-public-prefix': 'a setting gets another name',
    'source-map-sources': 'source maps are no longer built',
  },
};

// Itten's edits pull a stray onto the app's own measure, which is a fix.
export const goesInUnasked = (inspector: Inspector, rule: string) => inspector === 'itten' || !!UNASKED[inspector]?.includes(rule);

export function withoutAsked<F extends Finding>(inspector: Inspector, f: F): F {
  if (!f.ready || goesInUnasked(inspector, f.rule)) return f;
  const { ready: _, ...told } = f;
  return told as F;
}
