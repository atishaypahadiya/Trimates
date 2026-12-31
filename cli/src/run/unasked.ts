import type { Finding } from '../inspectors/types.js';
import type { Inspector } from '../ui/theme.js';

// The checks whose own edits a run may put in without a question of their own: with them the app gives everybody the same
// answers as before, or a VM has to prove the change first. A check that is not here has its finding told and its edits
// left alone, so an edit nobody has judged yet stays out.
const UNASKED: Partial<Record<Inspector, readonly string[]>> = {
  erlang: ['blocking-work', 'missing-index', 'n-plus-one', 'pool-exhaustion', 'rls-cost'],
  kerckhoffs: ['csp-missing'],
};

// Their edits rewrite the code that makes the answer, so one goes in only where the app gave that answer in the VM first:
// a route that was not asked, or that refused, would look the same after any change.
const SAME_ANSWER = new Set(['blocking-work', 'n-plus-one']);
export const answerUnseen = (f: Finding, answers: { route: string; status: number }[]): string | undefined =>
  !SAME_ANSWER.has(f.rule) || (f.routes?.length && f.routes.every((r) => answers.some((a) => a.route === r && a.status < 400)))
    ? undefined
    : 'no answer of its own route was seen in the VM before the fix, so nothing could show that it stays the same';

// The edits that change what somebody gets back, and what. Each is the owner's to decide, so a run offers it with these words.
export const ASKS_FIRST: Partial<Record<Inspector, Readonly<Record<string, string>>>> = {
  erlang: {
    'memory-growth': 'the oldest entries are dropped once there are many',
    'no-timeout': 'an answer that takes longer than the limit becomes an error',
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
    'secret-in-bundle': 'source maps are no longer built',
    'secret-public-prefix': 'a setting gets another name',
  },
};

// Itten's edits pull a stray onto the app's own measure, which is a fix.
export const goesInUnasked = (inspector: Inspector, rule: string) => inspector === 'itten' || !!UNASKED[inspector]?.includes(rule);

export function withoutAsked<F extends Finding>(inspector: Inspector, f: F): F {
  if (!f.ready || goesInUnasked(inspector, f.rule)) return f;
  const { ready: _, ...told } = f;
  return told as F;
}
