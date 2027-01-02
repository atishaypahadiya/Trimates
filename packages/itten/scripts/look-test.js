// What a page measures before and after an edit (inspector/look.js): one small
// app in two states, each read twice.
// Usage: node scripts/look-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { looks } from '../inspector/look.js';
import { readArgs } from '../inspector/usage.js';

const CSS = (field) => `body { font: 16px/1.5 sans-serif; margin: 16px; background: #fff; }
.field { font-size: ${field}px; height: 36px; box-sizing: border-box; border: 1px solid #555; }
.bar { display: flex; gap: 8px; } .bar button { height: 36px; box-sizing: border-box; border: 1px solid #555; background: #eee; } .bar .tall { height: 37px; }
.faint { color: #999; } .forced { color: #999 !important; } .fine { width: 30px; height: 30px; } .tiny { width: 18px; height: 18px; padding: 0; }
.cut { width: 60px; overflow: hidden; white-space: nowrap; } .text { width: 320px; }
.wide { width: 1400px; } .off { display: none; }`;
const PROSE = 'Each event is sent to the endpoints you choose, in the order it came, and is tried again for a day when one of them does not answer.';
const html = (body) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Events</title><link rel="stylesheet" href="/site.css"></head><body><main>${body}</main></body></html>`;
const HIDDEN = { stays: '', gone: 'display:none', clear: 'opacity:0', away: 'position:absolute;left:-9999px', shut: 'height:0;overflow:hidden', small: 'font-size:0', none: 'color:transparent', rolled: 'height:20px;overflow:auto', olive: 'color:#550', see: 'color:oklch(0.4 0.1 120 / 0)' };
const pagesAt = (worse) => ({
  '/hidden': html(Object.entries(HIDDEN).map(([name, style]) => `<div style="${worse ? style : ''}"><p>Word ${name}</p></div>`).join('') + `<button class="fine" style="${worse ? 'background:none;border:0' : 'background:#eee'}">x</button>`),
  '/open': html('<div style="display:flex;gap:8px"><button style="height:36px;border:1px solid #555">Save</button><input aria-label="Name" name="title" style="height:38px;box-sizing:border-box;border:1px solid #555;font-size:16px"></div>'),
  // The page shares its arrays with what measures it, so its own script can hand back any number of lines.
  '/many': html('<p>Words enough on this page to be a line that is measured here</p><script>const { push } = Array.prototype; Array.prototype.push = function (...a) { if (a[0]?.chars && a[0].who) for (let i = 0; i < 2100; i++) push.call(this, { ...a[0], chars: i }); return push.apply(this, a); };</script>'),
  '/fades': html('<p><a href="/" style="color:#123;transition:color 5s,-webkit-text-fill-color 5s">A link that fades</a></p>'),
  '/part': html('<p class="faint">A first word</p><p class="faint">A second word</p><p class="forced">A third word</p>'),
  '/downloads': html('<p>Words</p><a id="a" href="/file" download>a</a><script>a.click()</script>'),
  '/': html(`<label for="q">Find</label> <input id="q" class="field"><div class="bar"><button>Save</button><button class="${worse ? 'tall' : ''}">Language</button><button ${worse ? 'tabindex="-1"' : ''}>Cancel</button></div>
    <p class="${worse ? 'faint' : ''}">A word about it</p><p class="text">${PROSE}</p>`),
  '/more': html(worse ? '<p class="cut">Invoices of the year</p><button class="tiny">x</button><div class="wide">A long way</div>' : '<p>Invoices of the year</p><button class="fine">x</button>'),
});

// shut: whether the app turns this request away for a while; n counts those for its address.
function app(worse, strict = false, shut = () => false) {
  const wrote = [], sent = [], asked = {}, on = pagesAt(worse);
  const server = createServer((req, res) => {
    const known = req.headers['x-known'] === 'abc' || /(?:^|; )x-known=abc(?:;|$)/.test(req.headers.cookie ?? '');
    sent.push(known);
    asked[req.url] = (asked[req.url] ?? 0) + 1;
    if (shut(req.url, asked[req.url])) return res.writeHead(429, { 'retry-after': '600' }).end();
    if (strict && !known) return res.writeHead(403).end();
    if (req.url === '/file') return res.writeHead(200, { 'content-disposition': 'attachment; filename=a' }).end('x'.repeat(1000));
    if (req.method !== 'GET') wrote.push(req.method);
    if (req.url === '/site.css') return res.writeHead(200, { 'content-type': 'text/css' }).end(CSS(worse ? 16 : 14));
    res.writeHead(on[req.url] ? 200 : 404, { 'content-type': 'text/html' }).end(on[req.url] ?? html('<p>None</p>'));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ wrote, sent, asked, url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() })));
}

export async function run() {
  const bad = [];
  const is = (name, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`look: ${name}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); };
  const dir = mkdtempSync(join(tmpdir(), 'itten-look-'));
  const servers = [];
  try {
    const read = async (worse) => { const s = await app(worse); servers.push(s); writeFileSync(join(dir, 'site.css'), CSS(worse ? 16 : 14)); const r = await looks(s.url, { paths: ['/', '/more'], src: dir, only: ['site.css'], quiet: true }); is('it only reads', s.wrote, []); return r; };
    const before = await read(false), after = await read(true);
    is('two looks', [before.looks.length, after.looks.length], [2, 2]);
    is('two looks at a page that stands still are alike', before.looks[0], before.looks[1]);
    const at = (r, page, width = 1280) => r.looks[0].seen.find((p) => p.page === page && p.width === width);
    // The ground under a text is read while the text is hidden: one that fades back is not gone, and keeps its colour.
    const fades = await looks(servers[0].url, { paths: ['/fades'], quiet: true });
    is('a text whose colour fades', fades.looks.flatMap((l) => l.seen.map((p) => p.texts.map((t) => [t.who.words, t.look.split('|')[0]]))), Array(4).fill([['A link that fades', 'rgb(17, 34, 51)']]));
    is('each page at each width', before.looks[0].seen.map((p) => [p.page, p.width, p.landed, p.status]), [['/', 390, '/', 200], ['/', 1280, '/', 200], ['/more', 390, '/more', 200], ['/more', 1280, '/more', 200]]);
    const seen = ({ tag, classes, words }) => ({ tag, classes, words });
    const checks = (p) => [...new Set(p.faults.map((f) => `${f.check} ${f.who.words}`))].sort();
    is('nothing wrong before', checks(at(before, '/more')), []);
    is('what is wrong after', checks(at(after, '/more')), ['cut Invoices of the year', 'scroll ', 'small x', 'sticks-out A long way']);
    is('the faint text', at(after, '/').faults.filter((f) => f.check === 'faint').map((f) => [seen(f.who), f.by > 1 && f.by < 2]), [[{ tag: 'p', classes: 'faint', words: 'A word about it' }, true]]);
    const row = (r) => at(r, '/').rows.find((x) => x.a.words === 'Save');
    is('the row, level and then not', [row(before).by, row(after).by, seen(row(after).b)], [0, 1, { tag: 'button', classes: 'tall', words: 'Language' }]);
    const focus = (r) => at(r, '/').controls.find((c) => c.who.words === 'Cancel')?.focus;
    is('the focus', [focus(before), focus(after)], [true, false]);
    const line = at(before, '/').lines.find((l) => l.who.words.startsWith('Each event'));
    is('the characters of a line', [line.chars > 35 && line.chars < 55, line.who.tag], [true, 'p']);
    const found = (r) => r.looks.map((l) => l.found.find((f) => f.check === 'field-text-phone')).map((f) => f && [f.cause, f.file, f.pages]);
    is('the point, and its going', [found(before), found(after)], [[['rule|.field', 'site.css', ['/']], ['rule|.field', 'site.css', ['/']]], [null, null]]);

    const out = join(dir, 'out');
    // The server answers from this process, so it must not wait here.
    await promisify(execFile)(process.execPath, [fileURLToPath(new URL('../inspector/look.js', import.meta.url)), servers[0].url, '--out', out, '--also', '/more'], { env: { ...process.env, ITTEN_SEND: 'x-known: abc' } });
    is('the one from the environment too', servers[0].sent.slice(-4), [true, true, true, true]);
    const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
    is('the report', [report.status, report.findings, report.looks.length, [...new Set(report.looks[0].seen.map((p) => p.page))]], ['complete', [], 2, ['/more']]);
    // The browser fetches a style sheet again by itself, to say where a rule is written, and no header of a page goes with that.
    const many = await looks(servers[0].url, { paths: ['/many', '/more'], quiet: true });
    is('a page with more than a look may hold is left out, not measured in part', [...new Set(many.looks[0].seen.map((p) => p.page))], ['/more']);

    const [part] = (await looks(servers[0].url, { paths: ['/part'], src: dir, only: ['site.css'], quiet: true })).looks[0].found.filter((f) => f.check === 'faint-text');
    is('the places of a finding, and those its edit leaves', [[...(part?.places ?? [])].sort(), part?.stays], [['A first word', 'A second word', 'A third word'], ['A third word']]);

    is('each place of a finding by its page', [...(part?.on ?? [])].map((p) => `${p.page} ${p.words}`).sort(), ['/part A first word', '/part A second word', '/part A third word']);
    const [held] = (await looks(servers[0].url, { paths: ['/part'], quiet: true })).looks[0].seen, [first] = held.ratios.filter((r) => r.words === 'A first word');
    is('how far a text stands out, and what it needs', [first?.of, first?.has, first?.least], ['text', 2.85, 4.5]);

    const hidden = async (i) => (await looks(servers[i].url, { paths: ['/hidden'], quiet: true })).looks[0].seen.find((p) => p.width === 1280);
    const [all, left] = [await hidden(0), await hidden(1)], words = (p) => p.texts.map((t) => t.who.words).filter((w) => /^Word/.test(w));
    is('every text a reader sees', words(all), Object.keys(HIDDEN).map((n) => `Word ${n}`));
    is('and none that is hidden, in any way', words(left), ['Word stays', 'Word rolled', 'Word olive']);
    is('how a text is set', all.texts[0]?.look.split('|').slice(0, 2), ['rgb(0, 0, 0)', '16px']);
    is('a button that lost its box', [all, left].map((p) => p.controls.map((c) => c.boxed)), [[true], [false]]);
    const [opened] = (await looks(servers[0].url, { paths: ['/open'], src: dir, only: ['site.css'], quiet: true })).looks;
    const [open] = opened.found.filter((f) => f.check === 'row-height');
    is('a field is known by what it sends too, and nothing else is', [...new Set(opened.seen.flatMap((p) => p.controls.map((c) => `${c.who.words} ${c.who.field} ${c.who.named} ${c.who.place.split('|')[1]}`)))].sort(), ['Name text|title true ', 'Save undefined undefined save']);
    is('what an open point is about', [...(open?.own ?? [])].sort(), ['Name', 'Save']);

    const shut = await app(false, true);
    servers.push(shut);
    writeFileSync(join(dir, 'site.css'), CSS(14));
    const known = await looks(shut.url, { paths: ['/'], src: dir, only: ['site.css'], quiet: true, send: { 'x-known': 'abc' } });
    is('what it was given goes with every request', [...new Set(shut.sent)], [true]);
    is('each look asks for the style sheet itself, and once', shut.asked['/site.css'], 2);
    is('and the cause is found as without it', found(known), [['rule|.field', 'site.css', ['/']], ['rule|.field', 'site.css', ['/']]]);

    for (const [what, turned, away, seen] of [
      ['a page turned away in the second look', (at, n) => at === '/more' && n > 2, [undefined, ['/more']], [['/', '/more'], ['/']]],
      ['every page turned away', () => true, [['/', '/more'], ['/', '/more']], [[], []]],
    ]) {
      const s = await app(false, false, turned);
      servers.push(s);
      const r = await looks(s.url, { paths: ['/', '/more'], quiet: true });
      is(what, [r.status, r.looks.map((l) => l.turnedAway), r.looks.map((l) => [...new Set(l.seen.map((p) => p.page))]), r.allowance], ['partial', away, seen, { seconds: 120 }]);
    }

    const { chromium } = await import('playwright');
    const launch = chromium.launch, saved = [];
    chromium.launch = async function (...a) {
      const browser = await launch.apply(this, a), { newContext } = browser;
      browser.newContext = async function (...b) {
        const ctx = await newContext.apply(this, b);
        ctx.on('page', (p) => p.on('download', (d) => saved.push(d.failure())));
        return ctx;
      };
      return browser;
    };
    try { await looks(servers[0].url, { paths: ['/downloads'], quiet: true }); } finally { chromium.launch = launch; }
    is('a file the page sends is not kept', [saved.length > 0, [...new Set((await Promise.all(saved)).map(Boolean))]], [true, [true]]);
  } finally {
    for (const s of servers) s.close();
    rmSync(dir, { recursive: true, force: true });
  }
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'look-test.js', usage: 'node scripts/look-test.js' });
  const bad = await run();
  for (const b of bad) console.error(b);
  console.log(bad.length ? `${bad.length} failures` : 'look: ok');
  process.exit(bad.length ? 1 : 0);
}
