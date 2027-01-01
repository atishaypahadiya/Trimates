// An app that allows so many requests in a time (inspector/patience.js): a
// page is measured only when nothing of it was turned away, the reading waits
// as the app says, and a page that stays turned away is told once and brings
// no finding. Each case has its twin: an answer of the app's own stays what it was.
// Usage: node scripts/patience-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { pages } from '../inspector/pages.js';
import { app } from '../inspector/app.js';
import { inspect } from '../inspector/inspect.js';
import { patience, told } from '../inspector/patience.js';
import { findingsOf } from '../inspector/finding.js';
import { readArgs } from '../inspector/usage.js';

const html = (body, head = '') => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Shop</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/site.css">${head}</head><body>${body}</body></html>`;
const field = (n) => `<label for="f">${n}</label><input id="f" class="field">`;
const CSS = 'body { font: 16px sans-serif; margin: 16px; }\n.field { font-size: 14px; padding: 8px; }\n.wide { width: 2400px; }\n';
const PAGES = {
  '/': html(`<nav><a href="/about">About</a> <a href="/orders">Orders</a></nav>${field('Find')}`),
  '/about': html(field('Name')), '/orders': html(field('Order')), '/wide': html('<p class="wide">This line runs far beyond the edge of every screen.</p>'),
};

// limit: how many requests in `window` ms. says: the headers of an answer. turn(path, n): turns the n-th request for it away, or answers it otherwise.
function serve({ limit = Infinity, window = 2000, says = () => ({}), turn = () => null, more = {} } = {}) {
  const got = { asked: 0, turned: 0, of: {} }, seen = new Map(), open = new Set();
  let began = 0, used = 0;
  const server = createServer((req, res) => {
    const now = Date.now();
    got.asked++;
    got.of[req.url] = (got.of[req.url] ?? 0) + 1;
    if (now - began >= window) { began = now; used = 0; }
    used++;
    const left = Math.max(0, limit - used), reset = Math.max(1, Math.ceil((began + window - now) / 1000)), n = (seen.get(req.url) ?? 0) + 1;
    seen.set(req.url, n);
    const head = { ...says({ limit, left, reset, refused: used > limit }), connection: 'close', 'cache-control': 'no-cache' };
    const own = turn(req.url, n);
    if (own || used > limit) {
      const [status, extra] = own ?? [429, {}];
      got.turned++;
      return res.writeHead(status, { ...head, ...extra, 'content-type': 'application/json' }).end('{"statusCode":429,"message":"Rate limit exceeded"}');
    }
    if (req.url === '/site.css') return res.writeHead(200, { ...head, 'content-type': 'text/css' }).end(CSS);
    const page = more[req.url] ?? PAGES[req.url];
    if (Array.isArray(page)) return res.writeHead(page[0], { ...head, 'content-type': page[1], ...page[3] }).end(page[2]);
    res.writeHead(page ? 200 : 404, { ...head, 'content-type': 'text/html' }).end(page ?? html('<p>No such page</p>'));
  });
  server.on('connection', (s) => { open.add(s); s.on('close', () => open.delete(s)); });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ got, url: `http://127.0.0.1:${server.address().port}/`, close: () => { for (const s of open) s.destroy(); server.close(); } })));
}
const SAYS = ({ limit, left, reset, refused }) => ({ 'x-ratelimit-limit': String(limit), 'x-ratelimit-remaining': String(left), 'x-ratelimit-reset': String(reset), ...(refused ? { 'retry-after': String(reset) } : {}) });
// The fixed waits, short, for a test that does not wait a minute.
const SHORT = { blind: [300, 800, 2200] };
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9"/></svg>';
const TURNED = /our own requests for a while \(HTTP (429|503)\)/g;

// How long until the app's allowance is whole again, for whoever asks it something next.
export async function allowanceTest({ quiet = true } = {}) {
  const fails = [];
  const is = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); };
  const now = Date.parse('2026-05-01T10:00:00Z'), date = new Date(now).toUTCString();
  for (const [what, want, answers, later = 0] of [
    ['nothing named', undefined, [[200, {}], [429, {}]]],
    ['more than half is left', undefined, [[200, { 'x-ratelimit-limit': '100', 'x-ratelimit-remaining': '50', 'x-ratelimit-reset': '40' }]]],
    ['less than half is left', { seconds: 40 }, [[200, { 'x-ratelimit-limit': '100', 'x-ratelimit-remaining': '49', 'x-ratelimit-reset': '40' }]]],
    ['the same, as a time', { seconds: 40 }, [[200, { 'ratelimit-limit': '100', 'ratelimit-remaining': '3', 'ratelimit-reset': String(now / 1000 + 40), date }]]],
    ['less than half, and no time', undefined, [[200, { 'ratelimit-limit': '100', 'ratelimit-remaining': '3' }]]],
    ['turned away', { seconds: 30 }, [[429, { 'retry-after': '30' }]]],
    ['turned away, and whole only later', { seconds: 50 }, [[429, { 'retry-after': '3', 'ratelimit-reset': '50' }]]],
    ['the largest of several', { seconds: 50 }, [[429, { 'retry-after': '50' }], [429, { 'retry-after': '9' }]]],
    ['an hour', { seconds: 120 }, [[429, { 'retry-after': '3600' }]]],
    ['part of it has passed', { seconds: 30 }, [[429, { 'retry-after': '50' }]], 20000],
    ['all of it has passed', undefined, [[429, { 'retry-after': '5' }]], 20000],
  ]) {
    let t = now;
    const care = patience({ now: () => t, sleep: async (ms) => { t += ms; } });
    await care.whole('http://a.test/', () => { for (const a of answers) care.turned(...a); }, { again: () => false }).catch(() => {});
    t += later;
    is(`the allowance, ${what}`, care.allowance().allowance, want);
  }
  for (const [what, limit, window, low, high] of [['is told', 5, 100_000, 60, 100], ['is told as 120 s at most', 5, 300_000, 120, 120], ['is whole enough', 100, 100_000]]) {
    const s = await serve({ limit, window, says: SAYS });
    try {
      const r = await pages(`${s.url}wide`, { quiet }), got = r.allowance?.seconds;
      is(`the allowance of an app ${what}: the reading`, [r.status, s.got.asked], ['complete', 3]);
      if (low ? !(got >= low && got <= high) : got !== undefined) fails.push(`the allowance of an app ${what}: ${got}`);
    } finally { s.close(); }
  }
  return fails;
}

export async function run({ quiet = true } = {}) {
  const fails = await allowanceTest({ quiet });
  const is = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); };
  const on = async (spec, work) => { const s = await serve(spec); try { return await work(s); } catch (e) { fails.push(`it threw: ${String(e.stack).slice(0, 400)}`); return null; } finally { s.close(); } };
  const checks = (r) => (r.findings ?? []).map((f) => `${f.check} ${f.itten.head}`);

  // What the headers say.
  const now = Date.parse('2026-05-01T10:00:00Z'), date = new Date(now).toUTCString();
  for (const [what, headers, wait, left] of [
    ['Retry-After in seconds', { 'retry-after': '30' }, 30000, null],
    ['Retry-After as a date', { 'retry-after': new Date(now + 20000).toUTCString(), date }, 20000, null],
    ['a date by the clock of a server that runs ahead', { 'retry-after': new Date(now + 620000).toUTCString(), date: new Date(now + 600000).toUTCString() }, 20000, null],
    ['Retry-After before a reset', { 'retry-after': '3', 'ratelimit-reset': '50' }, 3000, null],
    ['seconds to the reset', { 'ratelimit-remaining': '4', 'ratelimit-reset': '50' }, 50000, 4],
    ['the second of the reset', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(now / 1000 + 12), date }, 12000, 0],
    ['the same in milliseconds', { 'x-ratelimit-reset': String(now + 12000), date }, 12000, null],
    ['one header for all', { ratelimit: '"default";r=7;t=40' }, 40000, 7],
    ['one header for all, as it was written before', { ratelimit: 'limit=100, remaining=7, reset=40' }, 40000, 7],
    ['a reset nobody can read', { 'x-ratelimit-reset': 'soon' }, null, null],
    ['a number that is no time', { 'x-ratelimit-reset': '123456789' }, null, null],
    ['nothing said', {}, null, null],
  ]) { const t = told(headers, now); is(what, [t.wait, t.left], [wait, left]); }

  const plain = await on({}, ({ url }) => pages(url, { quiet }));
  is('no limit: the pages', [plain?.status, plain?.pages.read], ['complete', ['/', '/about', '/orders']]);
  const want = plain && checks(plain);
  if (!want?.some((c) => c.startsWith('field-text-phone'))) fails.push(`no limit: the planted field is not found: ${want}`);

  await on({ limit: 4, window: 6000, says: SAYS }, async ({ url, got }) => {
    const care = patience(), r = await pages(url, { quiet, patience: care });
    if (!care.waited()) fails.push('a limit that is said: nothing had to wait, so the case shows nothing');
    is('a limit that is said: the pages', [r.status, r.pages.read, checks(r)], ['complete', ['/', '/about', '/orders'], want]);
    is('a limit that is said: requests turned away', got.turned, 0);
  });
  await on({ limit: 4, window: 6000 }, async ({ url, got }) => {
    const r = await pages(url, { quiet, patience: patience({ blind: [500, 2500, 5000] }) });
    is('a limit nobody says: the pages', [r.status, r.pages.read, checks(r)], ['complete', ['/', '/about', '/orders'], want]);
    if (!got.turned) fails.push('a limit nobody says: nothing was turned away, so the case shows nothing');
  });
  // Lets go never again, from the first reading on: the looks at the pages went through.
  await on({ turn: (_p, n) => (n > 1 ? [429, {}] : null) }, async ({ url }) => {
    const r = await pages(url, { quiet, patience: patience(SHORT) });
    is('turned away for good: no finding', checks(r).filter((c) => /raw-answer/.test(c)), []);
    is('turned away for good: said once', `${r.reason}`.match(TURNED)?.length, 1);
    if (!/\/about/.test(r.reason) || !/\/orders/.test(r.reason)) fails.push(`turned away for good: the pages are not named: ${r.reason}`);
  });
  await on({ turn: () => [429, { 'retry-after': '3600' }] }, async ({ url, got }) => {
    const began = Date.now(), r = await pages(url, { quiet });
    is('turned away for an hour: nothing judged', [r.status, r.blocked, r.findings.length, r.pages.read], ['refused', true, 0, []]);
    is('turned away for an hour: said once', `${r.reason}`.match(TURNED)?.length, 1);
    if (got.asked > 2 || Date.now() - began > 8000) fails.push(`turned away for an hour: asked ${got.asked} times in ${Date.now() - began} ms`);
  });
  // The page comes, its stylesheet does not.
  for (const [what, status, extra] of [['429', 429, {}], ['503 with Retry-After', 503, { 'retry-after': '1' }]]) {
    const more = { '/about': html(field('Name')).replace('/site.css', '/about.css'), '/about.css': [200, 'text/css', CSS] };
    await on({ more, turn: (p) => (p === '/about.css' ? [status, extra] : null) }, async ({ url }) => {
      const r = await pages(url, { quiet, patience: patience(SHORT) });
      is(`a stylesheet answered ${what}: the pages`, [r.status, r.pages.read, r.turnedAway], ['partial', ['/', '/orders'], ['/about']]);
      is(`a stylesheet answered ${what}: said once`, r.pages.failed, [`The app turned away our own requests for a while (HTTP ${status}), so /about was not measured.`]);
      if (r.findings.some((f) => JSON.stringify(f).includes('/about'))) fails.push(`a stylesheet answered ${what}: a finding is from the page without it`);
    });
    await on({ more, turn: (p, n) => (p === '/about.css' && n === 1 ? [status, extra] : null) }, async ({ url }) => {
      const r = await pages(url, { quiet, patience: patience(SHORT) });
      is(`a stylesheet answered ${what} once: the pages`, [r.status, r.pages.read, checks(r)], ['complete', ['/', '/about', '/orders'], want]);
    });
  }

  // Twins: the app's own answers, and another server's.
  const own = { '/': html(`<a href="/broken">Broken</a> <a href="/none">None</a> <a href="/shut">Shut</a>${field('Find')}`), '/broken': [500, 'application/json', '{"error":"no"}'], '/none': [404, 'application/json', '{"error":"none"}'], '/shut': [503, 'text/html', html('<p>Closed</p>')] };
  await on({ more: own, limit: 100, says: SAYS }, async ({ url, got }) => {
    const r = await app([url, `${url}broken`, `${url}none`, `${url}shut`], { quiet });
    const raw = r.findings.filter((f) => f.check === 'raw-answer').map((f) => JSON.stringify(f));
    if (!raw.some((f) => f.includes('/broken')) || !raw.some((f) => f.includes('/none'))) fails.push(`raw data with an error of its own is no longer told: ${checks(r)}`);
    is('a 503 that names no time', r.missed, ['/shut answered 503']);
    is('a 503 that names no time: asked once', got.turned, 0);
  });
  await on({ turn: () => [429, {}] }, (other) => on({ more: { '/about': html(`${field('Name')}<img alt="" width="9" height="9" src="${other.url}p.png">`) } }, async ({ url }) => {
    const r = await pages(url, { quiet });
    is('another server turns a picture away: the pages', [r.status, r.pages.read], ['complete', ['/', '/about', '/orders']]);
  }));

  // The closer look.
  const close = { quiet, widths: [320, 1440], keyWidths: [1440], passes: ['light', 'scan'], timings: false, lock: false, getOnly: true, aroundBreakpoints: false };
  const marks = (r) => findingsOf(r).map((f) => `${f.fingerprint} ${JSON.stringify(f.seen)}`).sort();
  const free = await on({}, ({ url }) => inspect(`${url}wide`, { ...close, workers: 2 }));
  if (!free || free.status !== 'complete' || !marks(free).some((m) => m.startsWith('overflow'))) fails.push(`the closer look, no limit: ${free?.status}, ${free && marks(free)}`);
  for (const [what, spec] of [['a limit that is said', { limit: 5, says: SAYS }], ['a limit nobody says', { limit: 3 }]]) await on(spec, async ({ url }) => {
    const r = await inspect(`${url}wide`, { ...close, workers: 2, patience: patience(SHORT) });
    is(`the closer look, ${what}`, [r.status, r.reason, marks(r)], ['complete', undefined, free && marks(free)]);
  });
  await on({ turn: (p, n) => (p === '/wide' && n > 1 ? [429, {}] : null) }, async ({ url }) => {
    const r = await inspect(`${url}wide`, { ...close, workers: 1, patience: patience(SHORT) });
    is('the closer look, turned away after the first load', [r.status, r.blocked, marks(r).filter((m) => !m.startsWith('page-load')), `${r.reason}`.match(TURNED)?.length], ['partial', true, [], 1]);
  });
  await on({ turn: () => [429, { 'retry-after': '3600' }] }, async ({ url }) => {
    const r = await inspect(`${url}wide`, close);
    is('the closer look, turned away at once', [r.status, r.blocked, r.findings.length, /HTTP 429/.test(r.reason)], ['refused', true, 0, true]);
  });

  // A reading asks for no more than it needs: a page once for each width, and what pages share once in a run.
  const parts = (cache) => ({ '/': html(`<a href="/about">About</a>${field('Find')}<img alt="" width="9" height="9" src="/p.svg"><img alt="" width="9" height="9" src="/live.svg">`, '<script src="/a.js"></script>'), '/about': html(`${field('Name')}<img alt="" width="9" height="9" src="/p.svg">`),
    '/a.js': [200, 'text/javascript', 'fetch("/data")', cache], '/p.svg': [200, 'image/svg+xml', SVG], '/live.svg': [200, 'image/svg+xml', SVG, { 'cache-control': 'no-store' }], '/data': [200, 'application/json', '{}'] });
  await on({ more: parts({}) }, async ({ url, got }) => {
    await pages(url, { quiet });
    is('the requests of a reading', Object.entries(got.of).map((x) => x.join(' ')).sort(), ['/ 2', '/a.js 1', '/about 2', '/data 2', '/live.svg 2', '/p.svg 1', '/site.css 1']);
    await pages(url, { quiet });
    is('a second reading is a fresh one', [got.of['/'], got.of['/site.css']], [4, 2]);
  });
  await on({ more: parts({ vary: 'cookie' }) }, async ({ url, got }) => {
    await pages(url, { quiet });
    is('a script that depends on who asks', got.of['/a.js'], 2);
  });
  await on({}, async ({ url, got }) => {
    await inspect(`${url}wide`, { ...close, passes: ['light', 'contrast'] });
    is('the closer look: its stylesheet', got.of['/site.css'], 1);
  });
  await on({}, async ({ url, got }) => {
    await inspect(`${url}wide`, { ...close, getOnly: false });
    if (got.of['/site.css'] !== got.of['/wide']) fails.push(`the closer look by itself no longer loads everything fresh: ${JSON.stringify(got.of)}`);
  });

  // The waits are bounded, one and all together, and two that wait at once wait once.
  await on({}, async () => {
    let t = 1e12, slept = 0;
    const care = patience({ now: () => t, sleep: async (ms) => { t += ms; slept += ms; } });
    let opened = 0;
    for (const _ of [1, 2, 3, 4]) await care.whole('http://a.test/', () => { opened++; care.turned(429, { 'retry-after': '50' }); }).catch(() => {});
    if (slept > 125000 || opened > 6) fails.push(`the waits are not bounded: ${slept} ms, opened ${opened} times`);
    is('the waits are told', care.waited() > 90000 && care.waited() <= 120000, true);
  });
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'patience-test.js', usage: 'node scripts/patience-test.js' });
  const fails = await run({ quiet: true });
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'An app that turns requests away: passes.');
  process.exit(fails.length ? 1 : 0);
}
