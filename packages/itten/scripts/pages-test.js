// Which pages of a running app are opened (inspector/pages.js): a small app
// whose server writes down every address it is asked for, so one that may
// change something is known never to have been opened.
// Usage: node scripts/pages-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { choose, mayAct, pages } from '../inspector/pages.js';
import { inspect } from '../inspector/inspect.js';
import { openSource } from '../inspector/source.js';
import { readArgs } from '../inspector/usage.js';

const LEFT = [['/logout'], ['/log-out'], ['/users/signOut'], ['/account', 'Log out'], ['/x', 'Sign out of all devices'], ['/orders/4/delete'], ['/posts/remove/4'], ['/newsletter/unsubscribe'], ['/plan', 'Cancel'], ['/orders/4/cancel'],
  ['/konto', 'Abmelden'], ['/a', '退出登录'], ['/cart/add/3'], ['/api/orders'], ['/auth/callback'], ['/jobs/run'], ['/invoices/7/pay'], ['/orders?page=2'], ['/log%6Fut'], ['/%E0%A4%A']];
const OPENED = [['/orders', 'Orders'], ['/orders/new', 'New order'], ['/login', 'Log in'], ['/auth/login', 'Sign in'], ['/signup', 'Sign up'], ['/blog/how-to-cancelation-proof-your-plan', 'Read'], ['/blog/why-we-start-every-day-with-a-list', 'Read'], ['/signage', 'Signage'], ['/deli', 'Deli'], ['/cancellation-policy', 'Terms']];

const html = (body) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Shop</title><link rel="stylesheet" href="/site.css"></head><body>${body}</body></html>`;
const CSS = 'body { font: 16px sans-serif; margin: 16px; }\n.field { font-size: 14px; padding: 8px; }\n';
const NAV = '<nav><a href="/">Home</a> <a href="/orders">Orders</a> <a href="/orders/1">One</a> <a href="/orders/2">Two</a> <a href="/team">Team</a> <a href="/inside">Inside</a> <a href="/quiet">Quiet</a> <a href="/gone">Gone</a> <a href="/home">Start page</a> <a href="/login">Log in</a> <a href="/logout">Bye</a> <a href="/bye">Log out</a> <a href="/orders/1/delete">x</a> <a href="/wipe" data-method="delete">Wipe</a> <a href="/list.pdf">List</a> <a href="http://127.0.0.1:1/">Elsewhere</a></nav>';
const DOOR = '<form><label for="e">Email</label><input id="e" class="field"><label for="p">Password</label><input id="p" type="password" class="field"></form>';

function shop(extra = {}) {
  const asked = [], wrote = [];
  const on = {
    '/': html(`${NAV}<label for="q">Find</label><input id="q" class="field">`), '/orders': html('<label for="o">Order</label><input id="o" class="field">'), '/orders/1': html('<p>One</p>'), '/orders/2': html('<p>Two</p>'),
    '/team': html('<p>Team</p>'), '/login': html(DOOR), '/quiet': html(DOOR), '/about': html('<p>About</p>'), ...extra,
  };
  const server = createServer((req, res) => {
    asked.push(req.url);
    if (req.method !== 'GET') wrote.push(`${req.method} ${req.url}`);
    const to = { '/inside': '/login', '/home': '/' }[req.url];
    if (to) return res.writeHead(302, { location: to }).end();
    if (req.url === '/site.css') return res.writeHead(200, { 'content-type': 'text/css' }).end(CSS);
    const answer = typeof on[req.url] === 'function' ? on[req.url]() : on[req.url];
    if (Array.isArray(answer)) return res.writeHead(answer[0], { 'content-type': 'text/javascript' }).end(answer[1] ?? '');
    res.writeHead(answer ? 200 : 404, { 'content-type': 'text/html' }).end(answer ?? html('<p>No such page</p>'));
  });
  // A socket that greets, and writes down each message a page sends over it (a close is none).
  server.on('upgrade', (req, socket) => {
    asked.push(req.url);
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`);
    socket.write(Buffer.from([0x81, 2, 0x68, 0x69]));
    socket.on('error', () => {}).on('data', (d) => { if ([1, 2].includes(d[0] & 15)) wrote.push(`message ${req.url}`); });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ asked, wrote, url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() })));
}

// A project with a file and a folder that may not be read, and files git ignores.
const PLANTED = 'planted-7c1f';
function project(dir) {
  mkdirSync(join(dir, 'shut'), { recursive: true });
  for (const [name, text] of [['site.css', CSS], ['secret.js', "export const a = 'one two'\n"], ['shut/in.css', '.a { height: 1px; }\n'], ['.gitignore', 'keys.txt\nlocal.js\n'], ['keys.txt', `${PLANTED}\n`], ['local.js', `export const k = '${PLANTED} field'\n`]]) writeFileSync(join(dir, name), text);
  execFileSync('git', ['init', '-q', dir]);
  chmodSync(join(dir, 'secret.js'), 0o000);
  chmodSync(join(dir, 'shut'), 0o000);
}
const under = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));

// What may not be read, or is ignored, is passed over, and the first is counted.
function sourceTest(is) {
  const dir = mkdtempSync(join(tmpdir(), 'itten-source-'));
  try {
    project(dir);
    const names = (code) => code.all.map((f) => f.file).sort();
    const path = process.env.PATH;
    const code = openSource(dir);
    is('the files read', [names(code), code.unread], [['site.css'], 2]);
    const listed = openSource(dir, { only: ['site.css', 'secret.js', 'gone.css'] });
    is('the files of a list', [names(listed), listed.unread], [['site.css'], 2]);
    try {
      process.env.PATH = '/nonexistent';
      is('no git to say what is ignored, so nothing is read', names(openSource(dir)), []);
      is('no git, and a list', names(openSource(dir, { only: ['site.css'] })), ['site.css']);
    } finally { process.env.PATH = path; }
    rmSync(join(dir, '.git'), { recursive: true });
    is('a folder in no repository ignores nothing', names(openSource(dir)), ['local.js', 'site.css']);
  } finally { chmodSync(join(dir, 'shut'), 0o700); rmSync(dir, { recursive: true, force: true }); }
}

export async function run({ quiet = true } = {}) {
  const fails = [], is = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); };
  for (const [path, text] of LEFT) is(`${path} ${text ?? ''} may change something`, mayAct({ path, text }), true);
  for (const [path, text] of OPENED) is(`${path} ${text} only shows a page`, mayAct({ path, text }), false);
  is('one address linked twice, once with a word that says what it does', choose('/', [{ path: '/door', text: 'Door' }, { path: '/door', text: 'Sign out' }, { path: '/b' }]), { go: ['/b'], acts: 1, alike: 0 });
  try { sourceTest(is); } catch (e) { fails.push(`the source could not be read: ${e.message}`); }

  const dir = mkdtempSync(join(tmpdir(), 'itten-pages-')), src = mkdtempSync(join(tmpdir(), 'itten-src-'));
  try {
    project(src);
    const small = await shop();
    const r = await pages(small.url, { src, also: ['/about', '/session/destroy', '/orders'], quiet }).finally(small.close);
    is('the pages read', r.pages.read, ['/', '/orders', '/orders/1', '/team', '/login', '/about']);
    is('the pages behind a sign-in', r.pages.door, ['/inside', '/quiet']);
    is('the page that is gone', r.pages.failed, ['/gone answered 404']);
    is('what was left out', r.pages.left, { acts: 5, more: 1, time: 0 });
    is('addresses that were never to be opened', small.asked.filter((u) => /logout|bye|delete|wipe|destroy|pdf|orders\/2/.test(u)), []);
    is('a run that could not read all', r.status, 'partial');
    const edit = r.findings.find((f) => f.check === 'field-text-phone')?.itten.fix?.edits[0];
    is('an edit, though one file beside it may not be read', [edit?.file, edit?.line], ['site.css', 3]);
    is('how many files could not be read', r.unread, 2);
    writeFileSync(join(dir, 'report.json'), JSON.stringify(r));
    is('what git ignores, anywhere under --out', under(dir).filter((f) => /^keys|^local/.test(f.split('/').at(-1)) || readFileSync(f, 'utf8').includes(PLANTED)), []);

    // A page that sends something as it opens: by script, by a beacon, by a form of its own, and as it is left.
    const sends = html(`<p>Board</p><iframe name="f"></iframe><form id="g" method="post" action="/form" target="f"></form><script>
      fetch('/visits', { method: 'POST', body: 'x' }).catch(() => {}); fetch('/rows/1', { method: 'DELETE' }).catch(() => {}); fetch('/about').then(() => {});
      navigator.sendBeacon('/seen', 'x'); document.getElementById('g').submit(); addEventListener('pagehide', () => navigator.sendBeacon('/left', 'x'));</script>`);
    const talks = (to, text) => html(`<p>Live</p><script>const s = new WebSocket('ws://' + location.host + '${to}'); s.onopen = () => s.send('${text}'); s.onmessage = () => fetch('/heard');</script>`);
    const busy = await shop({ '/': html('<a href="/board">Board</a> <a href="/team">Team</a> <a href="/live">Live</a> <a href="/dev">Dev</a>'), '/board': sends, '/live': talks('/room', '{"clear":"all"}'), '/dev': talks('/_next/webpack-hmr', '{"event":"ping"}') });
    const b = await pages(busy.url, { quiet });
    is('the pages that sent something are told, and no other', b.pages.held, ['/board', '/live']);
    is('nothing but reading reaches the app', busy.wrote, []);
    is('a page reads what it needs, over a socket too', ['/about', '/heard'].map((u) => busy.asked.includes(u)), [true, true]);
    const close = await inspect(`${busy.url}board`, { out: join(dir, 'close'), engines: [], motion: false, getOnly: true, quiet }).finally(busy.close);
    is('nor in the closer look', busy.wrote, []);
    is('what was refused is no fault of the page', close.findings.filter((f) => f.check === 'page-load').map((f) => f.message), []);

    // A dev server that has just started rebuilds its packages: it turns one script away, and the page loads itself again.
    let built = false;
    const rebuilt = (then) => () => html(`<p>Map</p><script src="/dep.js?v=${built ? 2 : 1}"${then}></script>`);
    const dev = await shop({ '/map': rebuilt(' onerror="location.reload()"'), '/stuck': html('<p>Map</p><script src="/gone.js?v=1"></script>'), '/dep.js?v=1': () => { built = true; return [504]; }, '/dep.js?v=2': [200], '/gone.js?v=1': [504] });
    const looked = async (path) => (await inspect(dev.url + path, { out: join(dir, path), engines: [], motion: false, getOnly: true, quiet })).findings.filter((f) => f.check === 'page-load').length;
    is('a script that was being rebuilt is no fault, one that never comes is', [await looked('map'), await looked('stuck')], [0, 1]);
    dev.close();

    // An app that draws its own pages after a #, and whose server is still building the script that draws them when it is first asked.
    let drawn = 0;
    const view = `const V = { '#/edit': '<label>Shelf <input class="field"></label>', '#/team': '<p>Team</p>' };
      document.body.innerHTML = V[location.hash] ?? '<a href="#/edit">Edit</a> <a href="#/team">Team</a> <a href="#/edit?id=3">Three</a> <a href="#/delete">Delete all</a> <a href="#top">Top</a>';`;
    const one = await shop({ '/': html('<script src="/draw.js"></script>'), '/draw.js': () => (drawn++ ? [200, view] : [504]) });
    const h = await pages(one.url, { quiet }).finally(one.close);
    is('pages after a #, of an app that was not ready at first', [h.pages.read, h.pages.left.acts], [['/', '/#/edit', '/#/team'], 2]);
    is('a finding of such a page names it', h.findings.find((f) => f.check === 'field-text-phone')?.itten.pages, ['/#/edit']);

    const big = await shop(Object.fromEntries([['/', html(Array.from({ length: 14 }, (_, i) => `<a href="/${'abcdefghijklmn'[i]}-page">${i}</a>`).join(' '))], ...Array.from({ length: 14 }, (_, i) => [`/${'abcdefghijklmn'[i]}-page`, html(`<p>${i}</p>`)])]));
    const few = await pages(big.url, { quiet, seconds: 12 });
    is('a list ended by its time says so', [few.pages.left.time > 0, few.pages.read.length + few.pages.left.time + few.pages.left.more], [true, 15]);
    big.asked.length = 0;
    const ten = await pages(big.url, { quiet }).finally(big.close);
    is('at most ten', [ten.pages.read.length, ten.pages.left], [10, { acts: 0, more: 5, time: 0 }]);
    is('no address past the ten is asked for', new Set(big.asked.filter((u) => /page|^\/$/.test(u))).size, 10);

    const shut = await shop({ '/': html(DOOR) });
    const d = await pages(shut.url, { quiet }).finally(shut.close);
    is('an app that shows its sign-in first', [d.pages.read, d.pages.door], [['/'], ['/']]);
    const none = await pages('http://127.0.0.1:9/', { quiet });
    is('no server', [none.status, none.findings], ['refused', []]);
  } finally { chmodSync(join(src, 'shut'), 0o700); for (const d of [dir, src]) rmSync(d, { recursive: true, force: true }); }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'pages-test.js', usage: 'node scripts/pages-test.js' });
  const fails = await run();
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'Which pages of an app are opened: passes.');
  process.exit(fails.length ? 1 : 0);
}
