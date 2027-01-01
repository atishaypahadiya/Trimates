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
