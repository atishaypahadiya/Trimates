// How near the scan is to the memory it may use. Running out ends the process,
// and with it every finding made so far, so what a large project needs most
// memory for asks here first and stops while there is room to say so.

import { getHeapStatistics, setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { NoRoom } from './isolate.js';

export { NoRoom };

// Following the routes stops first: every check after it needs room too.
export const FOLLOWING = 0.8;
export const CHECKING = 0.9;

// The time a run was given (--time), in the same way: following the routes may
// take so much of it, the probe's requests and the checks the rest. What is
// left after the checks is for writing the report.
export const PROBING = 0.65;
const SHARES = { [FOLLOWING]: 0.45, [PROBING]: PROBING, [CHECKING]: 0.92 };
// With --requests-only no check comes after the requests, so they may have its time.
const REQUESTS_ONLY = { [FOLLOWING]: 0.85, [PROBING]: 0.95, [CHECKING]: 1 };
let given = null;
export const giveTime = (seconds, from = performance.now(), requestsOnly = false) => { given = seconds === null ? null : { from, ms: seconds * 1000, shares: requestsOnly ? REQUESTS_ONLY : SHARES }; };
export const noTime = (share) => given !== null && performance.now() - given.from >= given.shares[share] * given.ms;
// Whether waiting this long leaves that share its time.
export const timeFor = (share, ms) => given === null || performance.now() - given.from + ms < given.shares[share] * given.ms;
// A check is stopped for time, and what joins the findings afterwards is not.
let checking = false;
export const inCheck = (fn) => { checking = true; try { return fn(); } finally { checking = false; } };
export const checkIsLate = () => checking && noTime(CHECKING);

// In megabytes, for the report: a run that had to leave something is judged by it.
export const memory = () => { const { heap_size_limit: limit, used_heap_size: used } = getHeapStatistics(); return { limit: Math.round(limit / 2 ** 20), used: Math.round(used / 2 ** 20) }; };

const YOUNG = 96 * 2 ** 20;
let collect = null;
let after = 0;
// Much of what is in use may be garbage, and only a collection tells. One is
// asked for again only when half of what it left free is used.
export function noRoom(share, forget) {
  const { heap_size_limit: all, used_heap_size: used } = getHeapStatistics();
  // Part of it is room for new things alone: what lasts runs out before.
  const limit = Math.max(all - YOUNG, all / 2);
  if (used < share * limit || used < after + (limit - after) / 2 && after < share * limit) return false;
  if (!collect) { setFlagsFromString('--expose-gc'); collect = runInNewContext('gc'); }
  const live = () => { collect(); after = getHeapStatistics().used_heap_size; return after >= share * limit; };
  if (!live()) return false;
  forget();
  return live();
}
