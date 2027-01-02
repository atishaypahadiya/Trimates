// An app may allow so many requests in a time. What it turned away tells
// nothing of a route, so the probe stays under what the answers' headers say
// is left, and waits before the app has to refuse. The limit is never raised.

import { limitHeaders } from './live.js';

// The longest single wait, in ms: a limit that is counted by the minute.
const EACH = 65_000;
// All the waits of one run together, in ms.
const ALL = 120_000;
// Where the app refused and named no time.
const MINUTE = 61_000;
// A time in whole seconds can end a little before the app lets go.
const SPARE = 300;
// A reset of more seconds than a day is the second of the clock it ends at.
const DAY = 86_400;

// In milliseconds from now: a number of seconds, or the second of the clock it ends at.
function until(reset, now) {
  if (reset === null) return null;
  return reset <= DAY ? reset * 1000 : Math.max(0, (reset > now / 10 ? reset : reset * 1000) - now);
}

// may: whether the run has time for a wait of so many milliseconds. say: told each wait.
export function pace({ may = () => true, say = () => {}, now = Date.now, sleep = (ms) => new Promise((over) => setTimeout(over, ms)) } = {}) {
  // By name and number allowed, since a route may have a limit of its own beside the app's.
  const limits = new Map();
  let used = 0;
  let most = ALL;
  const wait = async (ms) => {
    if (used + ms > most || !may(ms)) return;
    used += ms;
    say(Math.ceil(ms / 1000));
    await sleep(ms);
  };
  const hear = (key, at, next) => {
    const had = limits.get(key) ?? { on: new Map(), last: null, all: false };
    // Only a count that goes on falling from one route to the next is the app's. Two routes may have a limit alike.
    if (had.last && had.last.at !== at && had.last.until > now() && (next.left < had.last.left || key === '429')) had.all = true;
    had.last = { ...next, at };
    had.on.set(at, next);
    limits.set(key, had);
  };
  return {
    // at: the method and path that was asked.
    heard(at, status, headers) {
      const { counters, retryAfter } = limitHeaders(headers);
      for (const [name, { remaining, limit, reset }] of Object.entries(counters)) {
        const wait = until(reset, now());
        if (remaining !== null && wait !== null) hear(`${name}:${limit}`, at, { left: remaining, until: now() + wait });
      }
      if (status !== 429) return;
      const wait = retryAfter === null ? null : /^\s*\d+\s*$/.test(retryAfter) ? Number(retryAfter) * 1000 : Math.max(0, Date.parse(retryAfter) - now());
      if (wait !== null && !Number.isNaN(wait)) hear('429', at, { left: 0, until: now() + wait });
    },
    async room(at) {
      const waits = [...limits.values()].flatMap((l) => [l.on.get(at), l.all ? l.last : null])
        .filter((l) => l && l.left < 1 && l.until > now()).map((l) => l.until - now() + SPARE)
        // One that lasts longer is not waited for, and is no reason to run into the others.
        .filter((ms) => ms <= EACH);
      if (!waits.length) return;
      await wait(Math.max(...waits));
    },
    // Before what is asked last, which the waits of the rest must not cost its answer: one wait more may be used.
    // refused: the app was just turning requests away.
    async last(refused) {
      most = ALL + EACH;
      if (refused && ![...limits.values()].some((l) => l.last.left < 1 && l.last.until > now())) await wait(MINUTE);
    },
  };
}
