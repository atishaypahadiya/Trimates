// Raises the rate until the app bends, then closes in on where. Every step
// after a bend runs on an app started afresh: one that has just been
// overrun may still be paying for it, and would make a lower rate look bad.

import { CAPS } from './guard.js';

const FILLS = 1.25;
export const BENDS = { p95Ms: 500, errors: 0.01 };

export function judge(s) {
  if (s.died) return 'it died';
  const asked = s.answered + s.errors + s.unsent;
  if (!asked) return 'it answered nothing';
  // Requests k6 could not send count against the app only where its answers
  // were slow, since then all of k6's callers were waiting for it.
  if (s.unsent / asked > BENDS.errors && !(s.p95Ms > BENDS.p95Ms)) return { invalid: 'the load could not be sent at this rate' };
  if (s.errors / asked > BENDS.errors) return 'errors';
  if (s.unsent / asked > BENDS.errors || s.p95Ms > BENDS.p95Ms) return 'slow';
  return null;
}

const round = (r) => (r >= 20 ? Math.round(r) : Math.round(r * 10) / 10);

// run(rate, { seconds, fresh }) does one step and gives its measurements.
export async function climb(run, { from = 5, cap = CAPS.rate, seconds = 8, within = 1.1, hold = 40, holdStep = 20 } = {}) {
  const steps = [];
  let fresh = true;
  const one = async (rate, kind, secs = seconds) => {
    let s = await run(rate, { seconds: secs, fresh });
    // A moment in which the machine could not send says nothing of the app.
    if (judge(s)?.invalid) s = await run(rate, { seconds: secs, fresh: true });
    const why = judge(s);
    if (why?.invalid && kind === 'up' && lo) { fresh = true; return null; }
    if (why?.invalid) throw new Error(`${why.invalid} (${rate} a second)`);
    fresh = why !== null;
    steps.push({ rate, seconds: secs, kind, bent: why, ...s });
    return steps.at(-1);
  };
  // One bad step can be the machine's doing; two in a row are the app's.
  const bends = async (rate, kind) => {
    const first = await one(rate, kind);
    if (!first) return { sender: true };
    if (!first.bent) return null;
    let after = null;
    if (!steps.some((s) => s.kind === 'after') && !first.died && lo) { fresh = false; after = await one(round(lo / 2), 'after'); fresh = true; }
    const again = await one(rate, 'again');
    if (!again.bent) return null;
    return { step: again, after };
  };

  let lo = 0;
  let hi = null;
  let wall = null;
  let recovered = null;
  // The rate this machine could not send, where the app had not bent yet.
  let sender = null;
  const note = (b, rate) => { hi = rate; wall = b.step; if (b.after) recovered = !b.after.bent; };
  for (let rate = from; ; rate = Math.min(cap, rate * 2)) {
    const b = await bends(rate, 'up');
    if (b?.sender) { sender = rate; break; }
    if (b) { note(b, rate); break; }
    lo = rate;
    if (rate >= cap) break;
  }
  while (hi && lo && hi / lo > within) {
    const rate = round(Math.sqrt(lo * hi));
    if (rate <= lo || rate >= hi) break;
    const b = await bends(rate, 'between');
    if (b) note(b, rate); else lo = rate;
  }
  // What only shows with time, such as memory that is never given back, needs
  // the same rate for longer.
  let heldFor = null;
  if (lo) {
    fresh = true;
    heldFor = 0;
    while (heldFor < hold) {
      const s = await one(lo, 'hold', Math.min(holdStep, hold - heldFor));
      if (s.bent) { wall = s; break; }
      heldFor += s.seconds;
    }
  }
  // Dead after as many requests each time, however fast they came: it fills up.
  const deaths = steps.filter((s) => s.died && s.served).map((s) => s.served).sort((a, b) => a - b);
  const lasts = deaths.length > 1 && deaths.at(-1) <= FILLS * deaths[0] ? deaths[Math.floor(deaths.length / 2)] : null;
  const lasted = heldFor === null || heldFor >= hold;
  return { holds: lo, bendsAt: hi, overTime: !lasted, heldFor, lasts, sender, recovered, wall, steps };
}
