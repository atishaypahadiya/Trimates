// Which pages of a running app are opened (inspector/pages.js): a small app
// whose server writes down every address it is asked for, so one that may
// change something is known never to have been opened.
// Usage: node scripts/pages-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { createServer } from 'node:http';
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { choose, mayAct, pages } from '../inspector/pages.js';
import { readArgs } from '../inspector/usage.js';

const LEFT = [['/logout'], ['/log-out'], ['/users/signOut'], ['/account', 'Log out'], ['/x', 'Sign out of all devices'], ['/orders/4/delete'], ['/posts/remove/4'], ['/newsletter/unsubscribe'], ['/plan', 'Cancel'], ['/orders/4/cancel'],
  ['/konto', 'Abmelden'], ['/a', '退出登录'], ['/cart/add/3'], ['/api/orders'], ['/auth/callback'], ['/jobs/run'], ['/invoices/7/pay'], ['/orders?page=2'], ['/log%6Fut'], ['/%E0%A4%A']];
const OPENED = [['/orders', 'Orders'], ['/orders/new', 'New order'], ['/login', 'Log in'], ['/auth/login', 'Sign in'], ['/signup', 'Sign up'], ['/blog/how-to-cancelation-proof-your-plan', 'Read'], ['/blog/why-we-start-every-day-with-a-list', 'Read'], ['/signage', 'Signage'], ['/deli', 'Deli'], ['/cancellation-policy', 'Terms']];

const html = (body) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Shop</title><link rel="stylesheet" href="/site.css"></head><body>${body}</body></html>`;
const CSS = 'body { font: 16px sans-serif; margin: 16px; }\n.field { font-size: 14px; padding: 8px; }\n';
const NAV = '<nav><a href="/">Home</a> <a href="/orders">Orders</a> <a href="/orders/1">One</a> <a href="/orders/2">Two</a> <a href="/team">Team</a> <a href="/inside">Inside</a> <a href="/quiet">Quiet</a> <a href="/gone">Gone</a> <a href="/home">Start page</a> <a href="/login">Log in</a> <a href="/logout">Bye</a> <a href="/bye">Log out</a> <a href="/orders/1/delete">x</a> <a href="/wipe" data-method="delete">Wipe</a> <a href="/list.pdf">List</a> <a href="http://127.0.0.1:1/">Elsewhere</a></nav>';
const DOOR = '<form><label for="e">Email</label><input id="e" class="field"><label for="p">Password</label><input id="p" type="password" class="field"></form>';

function shop(extra = {}) {
  const asked = [];
  const on = {
    '/': html(`${NAV}<label for="q">Find</label><input id="q" class="field">`), '/orders': html('<label for="o">Order</label><input id="o" class="field">'), '/orders/1': html('<p>One</p>'), '/orders/2': html('<p>Two</p>'),
    '/team': html('<p>Team</p>'), '/login': html(DOOR), '/quiet': html(DOOR), '/about': html('<p>About</p>'), ...extra,
  };
  const server = createServer((req, res) => {
    asked.push(req.url);
    const to = { '/inside': '/login', '/home': '/' }[req.url];
    if (to) return res.writeHead(302, { location: to }).end();
    if (req.url === '/site.css') return res.writeHead(200, { 'content-type': 'text/css' }).end(CSS);
    res.writeHead(on[req.url] ? 200 : 404, { 'content-type': 'text/html' }).end(on[req.url] ?? html('<p>No such page</p>'));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ asked, url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() })));
}

export async function run({ quiet = true } = {}) {
  const fails = [], is = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); };
  for (const [path, text] of LEFT) is(`${path} ${text ?? ''} may change something`, mayAct({ path, text }), true);
  for (const [path, text] of OPENED) is(`${path} ${text} only shows a page`, mayAct({ path, text }), false);
  is('one address linked twice, once with a word that says what it does', choose('/', [{ path: '/door', text: 'Door' }, { path: '/door', text: 'Sign out' }, { path: '/b' }]), { go: ['/b'], acts: 1, alike: 0 });

  const dir = mkdtempSync(join(tmpdir(), 'itten-pages-'));
  try {
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src/site.css'), CSS);
    writeFileSync(join(dir, 'src/secret.js'), "export const a = 'x'\n");
    chmodSync(join(dir, 'src/secret.js'), 0o000);
    const small = await shop();
    const r = await pages(small.url, { src: join(dir, 'src'), also: ['/about', '/session/destroy', '/orders'], out: dir, quiet }).finally(small.close);
    is('the pages read', r.pages.read, ['/', '/orders', '/orders/1', '/team', '/login', '/about']);
    is('the pages behind a sign-in', r.pages.door, ['/inside', '/quiet']);
    is('the page that is gone', r.pages.failed, ['/gone answered 404']);
    is('what was left out', r.pages.left, { acts: 5, more: 1, time: 0 });
    is('addresses that were never to be opened', small.asked.filter((u) => /logout|bye|delete|wipe|destroy|pdf|orders\/2/.test(u)), []);
    is('a run that could not read all', r.status, 'partial');
    const edit = r.findings.find((f) => f.check === 'field-text-phone')?.itten.fix?.edits[0];
    is('an edit, though one file beside it may not be read', [edit?.file, edit?.line], ['site.css', 3]);

    const big = await shop(Object.fromEntries([['/', html(Array.from({ length: 14 }, (_, i) => `<a href="/${'abcdefghijklmn'[i]}-page">${i}</a>`).join(' '))], ...Array.from({ length: 14 }, (_, i) => [`/${'abcdefghijklmn'[i]}-page`, html(`<p>${i}</p>`)])]));
    const few = await pages(big.url, { out: dir, quiet, seconds: 12 });
    is('a list ended by its time says so', [few.pages.left.time > 0, few.pages.read.length + few.pages.left.time + few.pages.left.more], [true, 15]);
    big.asked.length = 0;
    const ten = await pages(big.url, { out: dir, quiet }).finally(big.close);
    is('at most ten', [ten.pages.read.length, ten.pages.left], [10, { acts: 0, more: 5, time: 0 }]);
    is('no address past the ten is asked for', new Set(big.asked.filter((u) => /page|^\/$/.test(u))).size, 10);

    const shut = await shop({ '/': html(DOOR) });
    const d = await pages(shut.url, { out: dir, quiet }).finally(shut.close);
    is('an app that shows its sign-in first', [d.pages.read, d.pages.door], [['/'], ['/']]);
    const none = await pages('http://127.0.0.1:9/', { out: dir, quiet });
    is('no server', [none.status, none.findings], ['refused', []]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'pages-test.js', usage: 'node scripts/pages-test.js' });
  const fails = await run();
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'Which pages of an app are opened: passes.');
  process.exit(fails.length ? 1 : 0);
}
