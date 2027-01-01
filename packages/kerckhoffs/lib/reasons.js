// Why a finding may be no problem, kept beside it: a check that is sure enough
// to report one still knows what it did not see, and where the finding is later
// left to a person, this is the reason that is true of it.
const reasons = new WeakMap();
export const keepReason = (f, why) => { if (why) reasons.set(f, why); return f; };
export const reasonOf = (f) => reasons.get(f) ?? null;
