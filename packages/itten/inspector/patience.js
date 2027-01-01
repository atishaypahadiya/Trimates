// An app may allow so many requests in a time and turn the rest away. What it
// turned away is no answer about the page, and a page without its stylesheet
// is not the page. So nothing of such a look is kept: it waits as long as the
// app says and the page is opened anew. Where the app says that little is
// left, the wait comes before, since a person may be using the app too.

import { AsyncLocalStorage } from 'node:async_hooks';

// The longest single wait, and all of one run together: two limits of a minute. Opens: how often one page is opened at most.
const EACH = 65_000, ALL = 120_000, OPENS = 4;
// Where the app names no time. Together they outlast a limit of a minute.
const BLIND = [5_000, 20_000, 40_000];
// A time in whole seconds can end a little before the app lets go.
const SPARE = 300, DAY = 86_400;
// What is asked of the app next waits no longer than this for its allowance.
const WHOLE = 120;

// 503 only with a time to come back at: without one it is the app's own trouble, and so are 500, 408 and 425.
const turnedAway = (status, headers) => status === 429 || (status === 503 && Boolean(headers['retry-after']));

const and = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs.join(''));
const said = (status) => `the app turned away our own requests for a while (HTTP ${status})`;
export class TurnedAway extends Error { constructor(status) { super(said(status)); this.status = status; } }
// list: { at, status } of what was not measured, in one sentence for each status.
export const turnedAwaySaid = (list) => [...new Set(list.map((x) => x.status))].map((s) => {
  const at = [...new Set(list.filter((x) => x.status === s).map((x) => x.at))];
  return `${said(s).replace(/^t/, 'T')}, so ${and(at)} ${at.length > 1 ? 'were' : 'was'} not measured.`;
});

// What an answer's headers say: how long to wait and until all is allowed again, in ms, how many requests are left, and of which limit. null: not said, or not plainly.
export function told(headers, now = Date.now()) {
  const num = (v) => (/^\s*\d+(\.\d+)?\s*$/.test(v ?? '') ? Number(v) : null);
  const clock = Date.parse(headers.date ?? '') || now;
  const first = (name) => ['ratelimit-', 'x-ratelimit-', 'x-rate-limit-'].map((p) => headers[p + name]).find((v) => v !== undefined);
  const all = headers.ratelimit ?? '', part = (re) => num(re.exec(all)?.[1]);
  const reset = (n) => {
    if (n === null) return null;
    if (n <= DAY) return n * 1000;
    const ms = [n * 1000, n].find((at) => Math.abs(at - clock) <= DAY * 1000);
    return ms === undefined ? null : Math.max(0, ms - clock);
  };
  const after = headers['retry-after'], secs = num(after), at = secs === null && /:\d\d/.test(after ?? '') ? Date.parse(after) : NaN;
  const back = secs !== null ? secs * 1000 : Number.isFinite(at) ? Math.max(0, at - clock) : null, again = reset(num(first('reset')) ?? part(/\b(?:t|reset)=(\d+)/));
  return {
    wait: back ?? again,
    // It can let go of one request before it allows as many as at first.
    whole: back === null && again === null ? null : Math.max(back ?? 0, again ?? 0),
    left: num(first('remaining')) ?? part(/\b(?:r|remaining)=(\d+)/),
    limit: num(first('limit')) ?? part(/\blimit=(\d+)/),
    name: first('limit') ?? /^\s*"([^"]*)"/.exec(all)?.[1] ?? '',
  };
}

const looking = new AsyncLocalStorage();
// Every browser context a look opens is given here, as soon as it is open.
export function watch(ctx) { looking.getStore()?.watch(ctx); return ctx; }

// One for a run, shared by all its looks. say: told each wait.
export function patience({ now = Date.now, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), blind = BLIND, say = () => {} } = {}) {
  const limits = new Map(), open = new Set();
  let whole = 0, shut = 0, used = 0, missed = 0, status = 429;

  const hold = (ms) => {
    const at = now(), until = at + ms + SPARE, more = Math.max(0, until - Math.max(at, shut));
    if (ms > EACH || used + more > ALL) return false;
    if (more) say(`The app asks for fewer requests: waiting ${Math.ceil((until - at) / 1000)} s`);
    used += more;
    shut = Math.max(shut, until);
    return true;
  };
  // Until when too little is left for one more page, and whether that is only for the looks still open.
  const short = () => {
    for (const [name, l] of limits) {
      if (l.until <= now() || (l.limit !== null && l.limit < l.cost)) continue;
      // One page more is left over for the person, where the limit has room for that.
      const room = l.cost + Math.min(l.cost, Math.floor((l.limit ?? Infinity) / 4));
      const coming = [...open].reduce((n, look) => n + Math.max(0, l.cost - (look.asked.get(name) ?? 0)), 0);
      if (l.left < room + coming) return { until: l.until, others: l.left >= room };
    }
    return null;
  };
  const ready = async () => {
    for (;;) {
      if (missed > 1) throw new TurnedAway(status);
      if (shut > now()) { await sleep(shut - now()); continue; }
      const s = short();
      if (s?.others) { await sleep(Math.min(250, s.until - now())); continue; }
      if (!s || !hold(s.until - now())) return;
    }
  };
  const heard = (look, code, headers) => {
    const t = told(headers, now());
    if (t.left !== null && t.wait !== null) {
      const l = limits.get(t.name) ?? { cost: 0 };
      look.asked.set(t.name, (look.asked.get(t.name) ?? 0) + 1);
      limits.set(t.name, { cost: Math.max(l.cost, look.asked.get(t.name)), left: t.left, limit: t.limit, until: now() + t.wait });
    }
    if (t.whole !== null && (turnedAway(code, headers) || (t.left !== null && t.limit !== null && t.left < t.limit / 2))) whole = Math.max(whole, now() + t.whole);
    if (look.away || !turnedAway(code, headers)) return;
    look.away = { status: code, wait: t.wait };
    // Nothing more is asked of the app for a look that is not kept.
    for (const c of look.contexts) c.close().catch(() => {});
  };

  return {
    waited: () => used,
    // For a report: how long from now until the app allows as much as before this run, where its answers said so.
    allowance: () => { const s = Math.ceil((whole - now()) / 1000); return s > 0 ? { allowance: { seconds: Math.min(s, WHOLE) } } : {}; },
    turned: (code, headers) => heard(looking.getStore(), code, headers),
    // work opens the page at url, whole, and measures it. What it gives is kept only when nothing of it was turned away.
    // again: whether work can still be done anew. Throws TurnedAway when the app does not let go in time.
    async whole(url, work, { again = () => true } = {}) {
      const { origin } = new URL(url);
      for (let n = 1; ; n++) {
        await ready();
        const look = { asked: new Map(), contexts: [], away: null };
        look.watch = (ctx) => {
          look.contexts.push(ctx);
          ctx.on('response', (r) => { if (r.url().startsWith(`${origin}/`)) heard(look, r.status(), r.headers()); });
        };
        open.add(look);
        let got, failed = null;
        try { got = await looking.run(look, work); } catch (e) { failed = { e }; } finally { open.delete(look); }
        if (!look.away) {
          missed = 0;
          if (failed) throw failed.e;
          return got;
        }
        status = look.away.status;
        if (n < OPENS && again() && hold(look.away.wait ?? blind[n - 1])) continue;
        missed++;
        throw new TurnedAway(status);
      }
    },
  };
}
