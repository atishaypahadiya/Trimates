// What a report would mean for the app if it is right, in plain kinds, for
// whoever puts reports in order: down, it stops answering; slower, it takes
// longer; practice, it is good practice. It goes by the check, never by the sentence.
export const KINDS = ['down', 'slower', 'practice'];

const HARM = {
  down: ['blocking-work', 'deadline-order', 'memory-growth', 'no-load-shedding', 'no-timeout', 'pool-exhaustion', 'pool-sizing', 'retry-budget'],
  slower: ['client-load', 'cold-start', 'dynamic-page', 'missing-index', 'n-plus-one', 'no-cache', 'oversized-payload', 'per-row-writes', 'retry-policy', 'rls-cost', 'unbounded-query'],
};
const byCheck = new Map(Object.entries(HARM).flatMap(([kind, checks]) => checks.map((c) => [c, kind])));

export const harmOf = (f) => (f.erlang?.goodPractice ? 'practice' : byCheck.get(f.check) ?? null);
