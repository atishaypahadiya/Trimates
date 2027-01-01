// Why a finding may be no problem, kept beside it: a check that is sure enough
// to report one still knows what it did not see, and where the finding is later
// left to a person, this is the reason that is true of it. said: the words for
// a person, { seen, harm }, where those of a fault would claim too much.
const reasons = new WeakMap();
export const keepReason = (f, why, said = null) => { if (why) reasons.set(f, { why, ...said }); return f; };
export const reasonOf = (f) => reasons.get(f)?.why ?? null;
export const wordsOf = (f) => reasons.get(f) ?? null;

// A finding that the code itself settles, in a check that is turned down elsewhere.
const plain = new WeakSet();
export const settle = (f) => { plain.add(f); return f; };
export const isPlain = (f) => plain.has(f);
