// An app may allow so many requests in a time. What it turned away tells
// nothing of a route, so the probe stays under what the answers' headers say
// is left, and waits before the app has to refuse. The limit is never raised.

import { limitHeaders } from './live.js';

// The longest single wait, in ms: a limit that is counted by the minute.
const EACH = 65_000;
// All the waits of one run together, in ms.
const ALL = 120_000;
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
  const limits = new Map();
  let used = 0;
  return {
    heard(status, headers) {
      const { counters, retryAfter } = limitHeaders(headers);
      // A route may have a limit of its own beside the app's: told apart by the number allowed.
      for (const [name, { remaining, limit, reset }] of Object.entries(counters)) {
        const wait = until(reset, now());
        if (remaining !== null && wait !== null) limits.set(`${name}:${limit}`, { left: remaining, until: now() + wait });
      }
      if (status !== 429) return;
      const wait = retryAfter === null ? null : /^\s*\d+\s*$/.test(retryAfter) ? Number(retryAfter) * 1000 : Math.max(0, Date.parse(retryAfter) - now());
      if (wait !== null && !Number.isNaN(wait)) limits.set('429', { left: 0, until: now() + wait });
    },
    async room() {
      const shut = [...limits.values()].filter((l) => l.left < 1 && l.until > now());
      if (!shut.length) return;
      const ms = Math.max(...shut.map((l) => l.until)) - now() + SPARE;
      if (ms > EACH || used + ms > ALL || !may(ms)) return;
      used += ms;
      say(Math.ceil(ms / 1000));
      await sleep(ms);
    },
  };
}
