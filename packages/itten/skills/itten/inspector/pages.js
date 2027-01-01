#!/usr/bin/env node
// A person's own running app, read from one address on: which of its pages
// may be opened, and then the whole-app list (app.js) over those. Pages are
// only opened. Nothing is clicked or typed, nobody signs in, and of what a
// page sends only what reads goes through: `held` names the pages that tried
// to send more, which may then look half empty.
//
// Usage: node inspector/pages.js <url> --out <dir> [--src <project folder> [--files <list>]] [--also <path>]... [--seconds <n>]
// Writes report.json (report/1), with `pages`: what was read and what was left out.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app, DESK, filesIn, pathOf, readOpen, short, unreadSaid } from './app.js';
import { NO_WORKER, readOnly, refusedReport } from './inspect.js';
import { patience, turnedAwaySaid, TurnedAway, watch } from './patience.js';
import { shared } from './shared.js';
import { readArgs, inputFolder, outputPath, startedAsCommand, failureText, exitCode, bad, EXIT } from './usage.js';

export const MOST = 10;
// How long reading a page takes beside opening it once: each width that is still to read is opened, scrolled and measured.
const READ_MS = 1000;

// ------------------------------------------- which addresses may be opened
// Opening a page is a GET, and some apps act on one. A page left out costs a few findings; one that signs a
// person out or deletes something costs more, so a word that may mean either is enough to leave it out.
const ENDS = /(?<!\p{L})(sign(ed|ing)? ?(out|off)|log(ged|ging)? ?(out|off)|signout|logout|logoff|delet\w*|remov\w*|unsubscri\w*|cancel(s|l?ed|l?ing)?|destroy\w*|deactivat\w*|disconnect\w*|revok\w*|eras\w*|purg\w*|terminat\w*|abmelden|ausloggen|löschen|entfernen|kündigen|déconnexion|(se )?déconnecter|supprimer|cerrar sesión|salir|eliminar|borrar|sair|excluir|esci|disconnetti|elimina|uitloggen|afmelden|verwijderen|logga ut|ta bort|log ud|slet|wyloguj|usuń|выйти|удалить)(?!\p{L})|退出|登出|注销|删除|刪除|ログアウト|サインアウト|削除|로그아웃|삭제/iu;
const ACTS = new Set('api trpc graphql rpc oauth callback webhook webhooks hook hooks cron trigger run start stop restart retry sync refresh import export download upload send resend submit save apply add create update set unset reset clear confirm verify activate enable disable toggle approve reject accept decline connect link unlink restore archive unarchive publish unpublish subscribe follow unfollow like vote mark claim redeem refund pay checkout buy purchase order join leave switch impersonate invite quit exit end close'.split(' '));
const OPEN_DOOR = /^(log ?in|sign ?in|sign ?up|register|forgot( password)?|join|start)$/;
const FILE = /\.(pdf|zip|gz|tar|dmg|pkg|exe|png|jpe?g|gif|svg|webp|avif|ico|mp[34]|webm|mov|csv|xlsx?|docx?|pptx?|txt|xml|json|js|css|ics|rss|atom|woff2?|ttf|otf)$/i;
const words = (s) => s.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
const decoded = (s) => { try { return decodeURIComponent(s); } catch { return null; } };

export function mayAct({ path, text = '', method = false }) {
  const plain = decoded(path);
  if (method || plain === null || path.includes('?') || ENDS.test(words(plain)) || ENDS.test(words(text))) return true;
  const parts = plain.split('/').filter(Boolean).map(words);
  if (parts[0] === 'auth' && !OPEN_DOOR.test(parts.at(-1))) return true;
  // A long segment is a title, where such a word is only talked about.
  return parts.some((p, i) => { const w = p.split(' '); return w.length <= 3 && w.some((x) => ACTS.has(x)) && !(i === parts.length - 1 && OPEN_DOOR.test(p)); });
}

const DOOR = /(^|\/)(log[-_]?in|sign[-_]?in|sso|auth|sessions?\/new)(\/|$)/i;
const WANTS_PASSWORD = /(sign|log|regist|password|account|profile|security|settings|join|start)/i;
const same = (path) => path.replace(/\/+$/, '') || '/';
// Ten orders are one page ten times over.
const kind = (path) => same(path).split('/').map((s) => (/^\d+$|^[0-9a-f]{8}-[0-9a-f-]{27}$|^(?=.*\d)[\w]{8,}$/i.test(s) ? '#' : s)).join('/');

// links: on the start page, as the page has them; also: paths the code names. start: the path it opened at.
export function choose(start, links, also = []) {
  const acts = new Set(), go = [], alike = [], kinds = new Set([kind(start)]), seen = new Set([same(start)]);
  // One address can be linked in two ways, and one of them saying what it does is enough.
  for (const l of links) if (!l.download && !FILE.test(l.path) && mayAct(l)) acts.add(same(l.path.split('?')[0]) + (l.path.includes('?') ? `?${l.path.split('?')[1]}` : ''));
  for (const l of [...links, ...also.map((path) => ({ path }))]) {
    const at = same(l.path);
    if (l.download || FILE.test(l.path) || seen.has(at) || acts.has(at)) continue;
    if (mayAct(l)) { acts.add(at); continue; }
    seen.add(at);
    if (kinds.has(kind(at))) { alike.push(l.path); continue; }
    kinds.add(kind(at));
    go.push(l.path);
  }
  acts.delete(same(start));
  return { go, acts: acts.size, alike: alike.length };
}

// ----------------------------------------------------- one look at a page
// wanted: whether this page is to be read. It then is, as it stands open here, so that it is not opened again for this width.
async function visit(browser, url, { held, share, wanted }) {
  const began = Date.now(), { origin } = new URL(url), asked = pathOf(url);
  const ctx = await browser.newContext({ ...NO_WORKER, viewport: { width: DESK, height: 900 }, colorScheme: 'light', acceptDownloads: false });
  watch(ctx);
  let last = url, status = null, answer = null, loads = 0, building = false;
  try {
    await readOnly(ctx, held);
    share.take(ctx);
    await share.give(ctx);
    const page = await ctx.newPage();
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) { last = r.url(); loads += r.url().split('#')[0] === url.split('#')[0]; } });
    page.on('response', (r) => { if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) { status = r.status(); answer = r; } else if (r.status() >= 500 && /^(script|stylesheet)$/.test(r.request().resourceType())) building = true; });
    const failed = await page.goto(url, { waitUntil: 'load', timeout: 30000 }).then(() => null, (e) => String(e.message).split('\n')[0].replace(/^page\.goto: /, '').slice(0, 120));
    if (!failed) {
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(300);
    }
    if (new URL(last).origin !== origin) return { asked, away: true, ms: Date.now() - began };
    if (failed) return { asked, failed, ms: Date.now() - began };
    const facts = await page.evaluate(() => ({
      passwords: [...document.querySelectorAll('input[type=password]')].filter((i) => i.getClientRects().length).length,
      links: [...document.querySelectorAll('a[href]')].filter((a) => a.origin === location.origin).slice(0, 2000).map((a) => ({
        path: a.pathname + a.search + (/^#!?\/./.test(a.hash) ? a.hash : ''),
        text: [a.innerText, a.getAttribute('aria-label'), a.title, ...[...a.querySelectorAll('img[alt], svg title')].map((i) => i.alt ?? i.textContent)].filter(Boolean).join(' ').slice(0, 300),
        method: ['data-method', 'data-turbo-method', 'data-confirm', 'data-turbo-confirm', 'hx-post', 'hx-delete'].some((n) => a.hasAttribute(n)),
        download: a.hasAttribute('download'),
      })),
    }));
    const path = pathOf(page.url()).split('?')[0], moved = same(path) !== same(asked);
    // The sign-in page itself can be read by anyone; a page that turns into it was not seen.
    const door = status === 401 || status === 403 || (moved && DOOR.test(path) && !DOOR.test(asked)) || (facts.passwords === 1 && !WANTS_PASSWORD.test(asked));
    const v = { asked, path, status, door, links: facts.links, ready: !building && loads < 2, ms: Date.now() - began };
    if (v.ready && wanted(v)) v.desk = await readOpen(page, url, DESK, answer, { share, fresh: true }).catch(() => null);
    return v;
  } catch (e) {
    return { asked, failed: String(e.message).split('\n')[0].slice(0, 120), ms: Date.now() - began };
  } finally { await ctx.close().catch(() => {}); }
}

export async function pages(url, { src = null, only = null, also = [], seconds = 120, quiet = false, patience: care = patience({ say: quiet ? undefined : (m) => process.stderr.write(`${m}\n`) }) } = {}) {
  const began = Date.now(), { origin, pathname } = new URL(url);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ channel: 'chromium' }).catch(() => chromium.launch());
  const read = [], door = [], failed = [], turned = [];
  const left = { acts: 0, more: 0, time: 0 };
  let first, spent = 0;
  const share = shared(url), opened = new Map();
  const landed = new Set(), sent = new Set();
  // By the page it was sent from, as the page was called then.
  const held = (at) => { const u = new URL(at); if (u.origin === origin) sent.add(same(pathOf(at).split('?')[0])); };
  const wanted = (v) => !v.door && !(v.status >= 400) && !landed.has(same(v.path));
  const look = (at) => care.whole(at, () => visit(browser, at, { held, share, wanted })).catch((e) => {
    if (!(e instanceof TurnedAway)) throw e;
    turned.push({ at: short(pathOf(at)), page: pathOf(at), status: e.status });
    return { turned: true };
  });
  const cost = (at, v) => { if (v.desk) opened.set(at, v.desk); return (v.ms + READ_MS) * (v.desk ? 1 : 2); };
  // A dev server builds a page when it is first asked for, and turns away a script or loads the page again until it has.
  const ready = async (at) => { let v; for (let i = 0; i < 3 && !v?.ready; i++) { v = await look(at); if (v.ready === undefined) break; } return v; };
  try {
    first = await ready(url);
    if (!first.turned) read.push(url);
    if (first.path) landed.add(same(first.path));
    if (first.door) door.push(pathname);
    spent = cost(url, first);
    const drawn = (first.links ?? []).find((l) => /#!?\//.test(l.path))?.path.split(/(?<=#!?)\//)[0];
    const { go, acts, alike } = choose(first.path ?? pathname, first.links ?? [], drawn ? also.map((p) => drawn + p) : also);
    left.acts = acts;
    left.more = alike + Math.max(0, go.length - (MOST - 1));
    const list = first.failed || first.away || first.turned ? [] : go.slice(0, MOST - 1);
    for (const [i, path] of list.entries()) {
      // What is still to be read counts too, so the list ends short and says so instead of being stopped. What the app
      // made us wait is counted apart, with a limit of its own (patience.js).
      if (Date.now() - began - care.waited() + spent > seconds * 1000) { left.time = list.length - i; break; }
      const v = await ready(origin + path);
      if (v.turned) continue;
      if (v.door || v.away) door.push(path);
      else if (v.failed || v.status >= 400) failed.push(`${short(path)} ${v.failed ? `did not open (${v.failed})` : `answered ${v.status}`}`);
      else if (!landed.has(same(v.path))) { landed.add(same(v.path)); read.push(origin + path); spent += cost(origin + path, v); }
    }
  } finally { await browser.close().catch(() => {}); }
  const report = read.length ? await app(read, { src, only, quiet, held, patience: care, turned, share, opened })
    : { ...refusedReport(origin, turnedAwaySaid(turned).join(' ').replace(/\.$/, '')), blocked: true, missed: turnedAwaySaid(turned), turnedAway: turned.map((t) => t.page), ...care.allowance() };
  const why = [...(report.missed ?? []), ...failed];
  return {
    ...report,
    ...(report.status !== 'refused' && why.length ? { status: 'partial', reason: [...why, ...(report.unread ? [unreadSaid(report.unread)] : [])].join('; ') } : {}),
    pages: { read: (report.read ?? []).map(short), door: [...new Set(door.map(short))], failed: why, held: (report.read ?? []).filter((p) => sent.has(same(p.split('?')[0]))).map(short), left },
  };
}

const CLI = {
  name: 'pages.js',
  usage: 'node itten/inspector/pages.js <url> --out <dir> [--src <project folder> [--files <list>]] [--also <path>]... [--seconds <n>]',
  positional: [1, 1],
  flags: { out: 'value', src: 'value', files: 'value', also: 'list', seconds: 'value' },
};
if (startedAsCommand(import.meta.url)) {
  const args = readArgs(process.argv.slice(2), CLI), [url] = args._;
  if (!/^https?:\/\//.test(url) || !URL.canParse(url)) bad(CLI, `"${url}" is not an http or https address`);
  if (args.seconds !== undefined && !(Number(args.seconds) > 0)) bad(CLI, '--seconds is a number above 0');
  const wrong = (args.also ?? []).find((p) => !/^\/(?!\/)[\x21-\x7e]*$/.test(p));
  if (wrong !== undefined) bad(CLI, `--also ${wrong} is not a path of the app`);
  const out = resolve(args.out ?? 'itten-app');
  outputPath(CLI, '--out', out);
  if (args.src) inputFolder(CLI, '--src', args.src);
  mkdirSync(out, { recursive: true });
  const report = await pages(url, { src: args.src, only: filesIn(CLI, args.files), also: args.also, ...(args.seconds ? { seconds: Number(args.seconds) } : {}) }).catch((e) => { console.error(failureText(CLI, e)); process.exit(EXIT.internal); });
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  if (report.status === 'refused') { console.error(`Nothing was judged: ${report.reason}.`); process.exit(EXIT.blocked); }
  console.log(`${report.pages.read.length} pages read, ${report.findings.length} findings. Report: ${join(out, 'report.json')}`);
  process.exit(exitCode(report.status, report.findings.filter((f) => f.severity !== 'info').length));
}
