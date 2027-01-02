// Where a value starts (lib/flow.js) and what the injection checks say of it.
// Each safe case stands beside a near twin that must still be reported.
//
// Usage: node scripts/flow-test.js      exit 0 only when everything passes

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';
import { run } from '../checks/injection.js';
import { Flow } from '../lib/flow.js';
import { turnDown } from '../lib/turned-down.js';

let failed = 0;
const base = mkdtempSync(join(tmpdir(), 'kerckhoffs-flow-'));
let count = 0;
function said(files) {
  const root = join(base, String(++count));
  for (const [f, text] of Object.entries({ 'package.json': '{"name":"t","dependencies":{"react":"18.3.1"}}', ...files })) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
  return run(root).findings.map((f) => `${f.check} ${f.severity === 'info' ? 'hand' : 'problem'} ${f.where.locations[0].file}:${f.where.locations[0].line}`).sort();
}
function is(name, files, want) {
  const got = said(files);
  const good = JSON.stringify(got) === JSON.stringify([want].flat().sort());
  if (!good) failed++;
  console.log(`${good ? 'PASS' : 'FAIL'}  ${name}${good ? '' : `  (${got.join(', ') || 'nothing'})`}`);
}

const LINKS = "export const HOME_URL = 'https://example.com';\nexport const make = (id) => `/orders/${encodeURIComponent(id)}`;\n";
is('url: a constant from another file', { 'src/links.ts': LINKS, 'src/A.tsx': "import { HOME_URL as homeUrl } from './links';\nexport const A = () => <a href={homeUrl}>x</a>;" }, []);
is('url: a path a helper builds', { 'src/links.ts': LINKS, 'src/A.tsx': "import { make } from './links';\nexport function A({ id }) { const url = make(id);\n return <a href={url}>x</a>; }" }, []);
is('url: an object URL the page made', { 'src/a.ts': "export function save(blob) { const url = URL.createObjectURL(blob); const a = document.createElement('a');\n a.href = url; a.click(); }" }, []);
is('url: a prop every caller fills with a constant', { 'src/A.tsx': "const Row = ({ url }) => (\n <a href={url}>x</a>);\nexport const A = () => <Row url=\"https://example.com\" />;" }, []);
is('url: a field of a list written in the code', { 'src/A.tsx': "const items = [{ url: '/a' }, { url: '/b' }];\nexport const A = () => items.map((item) =>\n <a href={item.url}>x</a>);" }, []);
is('url: a profile\'s website', { 'src/A.tsx': 'export const A = ({ profile }) => <a href={profile.website}>x</a>;' }, 'unsafe-url-scheme problem src/A.tsx:1');
is('url: React 19 never renders a javascript: address', { 'package.json': '{"dependencies":{"react":"^19.1.0"}}', 'src/A.tsx': 'export const A = ({ profile }) => <a href={profile.website}>x</a>;' }, []);
is('url: the page\'s own address, followed', { 'package.json': '{"dependencies":{"react":"^19.1.0"}}', 'src/a.ts': "const next = new URLSearchParams(location.search).get('next');\nlocation.href = next;" }, 'unsafe-url-scheme problem src/a.ts:2');
is('url: what the app\'s own API answers is for a person to look at', { 'src/a.ts': "export async function pay() { const data = await (await fetch('/api/pay')).json();\n window.location.href = data.url; }" }, 'unsafe-url-scheme hand src/a.ts:2');
is('url: a scheme checked before the link', { 'src/A.tsx': "export function A({ p }) { const website = /^https?:\\/\\//.test(p.website) ? p.website : null;\n return <a href={website}>x</a>; }" }, []);

const ROUTE = (to) => `import { redirect } from 'next/navigation';\nexport async function GET(request) {\n  const { searchParams } = new URL(request.url);\n  const next = searchParams.get('next') ?? '/';\n  ${to}\n}`;
is('redirect: a Next.js route sends the visitor where the address says', { 'app/auth/confirm/route.ts': ROUTE('redirect(next);') }, 'unsafe-url-scheme problem app/auth/confirm/route.ts:5');
is('redirect: glued to the origin with no slash between', { 'app/auth/confirm/route.ts': ROUTE('return NextResponse.redirect(`${new URL(request.url).origin}${next}`);') }, 'unsafe-url-scheme problem app/auth/confirm/route.ts:5');
is('redirect: the origin, a slash, then the value', { 'app/auth/confirm/route.ts': ROUTE('return NextResponse.redirect(`${new URL(request.url).origin}/${next}`);') }, []);
is('redirect: this address again, with another path', { 'proxy.ts': "import { NextResponse } from 'next/server';\nexport function proxy(request) { const url = request.nextUrl.clone(); url.pathname = '/login'; url.searchParams.set('from', request.nextUrl.pathname);\n return NextResponse.redirect(url); }" }, []);
is('redirect: where a sign-in service says, asked with the code from the request', { 'app/api/callback/route.ts': "import { provider } from '@acme/sign-in';\nexport async function GET(request) { const code = request.nextUrl.searchParams.get('code');\n const result = await provider.finish(code);\n return NextResponse.redirect(result.url); }" }, 'unsafe-url-scheme hand app/api/callback/route.ts:4');
is('redirect: a fixed address that carries the value', { 'app/api/callback/route.ts': "export async function GET(request) { const to = new URL('/sign-in', request.url);\n to.searchParams.set('next', request.nextUrl.searchParams.get('next'));\n return NextResponse.redirect(to); }" }, []);
is('url: this page again, with its own path and query', { 'src/a.ts': "const url = new URL(location.href); url.searchParams.delete('x');\nlocation.replace(`${url.pathname}${url.search}`);" }, []);
is('html: the text of an error', { 'src/a.js': "export async function go(box) { try { await start(); } catch (err) {\n box.innerHTML = `<p>${err.message}</p>`; } }" }, 'html-sink hand src/a.js:2');
is('redirect: held back by a check this reader cannot work out', { 'app/api/go/route.ts': "import { isRegistered } from '@acme/clients';\nexport async function GET(request) { const to = request.nextUrl.searchParams.get('to');\n if (!(await isRegistered(to))) return new Response('no', { status: 400 });\n return NextResponse.redirect(to); }" }, 'unsafe-url-scheme hand app/api/go/route.ts:4');
is('redirect: a check that asks only whether it is text', { 'app/api/go/route.ts': "import { isString } from '@acme/clients';\nexport async function GET(request) { const to = request.nextUrl.searchParams.get('to');\n if (!isString(to)) return new Response('no', { status: 400 });\n return NextResponse.redirect(to); }" }, 'unsafe-url-scheme problem app/api/go/route.ts:4');
is('redirect: this address over https', { 'src/a.ts': "app.use((req, res) => { const host = req.headers['x-forwarded-host'] || req.headers.host;\n res.redirect(`https://${host}${req.url}`); });" }, []);
is('redirect: the host compared with this one', { 'src/a.ts': "const to = new URL(new URLSearchParams(location.search).get('to')); const host = to.hostname.toLowerCase();\nconst ok = host === 'localhost' || host === location.hostname; if (ok)\n location.replace(to.toString());" }, []);
is('redirect: a host that only begins like this one', { 'src/a.ts': "const to = new URL(new URLSearchParams(location.search).get('to')); const host = to.hostname;\nconst ok = host.startsWith('acme'); if (ok)\n location.replace(to.toString());" }, 'unsafe-url-scheme problem src/a.ts:3');
is('redirect: a row the token names', { 'src/a.ts': "app.get('/c/:token', async (req, res) => { const [row] = await sql`SELECT url FROM links WHERE token = ${req.params.token}`;\n res.redirect(row.url); });" }, 'unsafe-url-scheme hand src/a.ts:2');
is('redirect: a helper that means to make it safe', { 'lib/safe.ts': "export function safePath(req, raw) { const u = parse(raw, req); if (u && known(u)) return raw; return raw ? raw : '/'; }", 'app/api/go/route.ts': "import { safePath } from '../../../lib/safe';\nexport async function GET(request) { const to = safePath(request, request.nextUrl.searchParams.get('to'));\n return NextResponse.redirect(new URL(to, request.nextUrl.origin)); }" }, 'unsafe-url-scheme hand app/api/go/route.ts:3');
const FILTER = 'redirect-filter problem app/auth/confirm/route.ts:5';
const OWN = (body) => ({ 'app/auth/confirm/route.ts': `${ROUTE('redirect(safeRedirect(next));')}\nfunction safeRedirect(to) { ${body} }` });
is('redirect: a filter that lets a backslash through', { 'app/auth/confirm/route.ts': ROUTE("redirect(next.startsWith('/') && !next.startsWith('//') ? next : '/');") }, FILTER);
is('redirect: the same in a helper named for safety', OWN("if (!to || !to.startsWith('/') || to.startsWith('//')) return '/'; return to;"), FILTER);
is('redirect: a filter that lets // through too', OWN("return to.startsWith('/') ? to : '/';"), FILTER);
is('redirect: a pattern that lets a backslash through', OWN("return /^\\/(?!\\/)/.test(to) ? to : '/';"), FILTER);
is('redirect: both kept out', OWN("if (!to.startsWith('/') || to.startsWith('//') || to.startsWith('/\\\\')) return '/'; return to;"), []);
is('redirect: any backslash kept out', OWN("if (!to.startsWith('/') || to.startsWith('//') || to.includes('\\\\')) return '/'; return to;"), []);
is('redirect: both kept out by a pattern', OWN("return /^\\/(?![\\/\\\\])/.test(to) ? to : '/';"), []);
is('redirect: the address it makes has this origin', OWN("if (!to.startsWith('/')) return '/'; return new URL(to, SITE).origin === SITE ? to : '/'; } const SITE = 'https://acme.example'; function unused() {"), []);
is('redirect: a filtered path behind the origin', { 'app/auth/confirm/route.ts': ROUTE("return NextResponse.redirect(`${new URL(request.url).origin}${next.startsWith('/') ? next : '/'}`);") }, []);
is('redirect: a filtered path resolved against the origin', { 'app/auth/confirm/route.ts': ROUTE("return NextResponse.redirect(new URL(next.startsWith('/') && !next.startsWith('//') ? next : '/', request.url));") }, FILTER);
is('redirect: a filtered path in the page', { 'src/a.ts': "const next = new URLSearchParams(location.search).get('next');\nif (next.startsWith('/') && !next.startsWith('//')) location.href = next;" }, 'redirect-filter problem src/a.ts:2');
const EXPRESS = (v, filter) => ({ 'package.json': `{"dependencies":{"express":"${v}"}}`, 'src/a.js': `app.get('/go', (req, res) => { const next = req.query.next;\n res.redirect(${filter} ? next : '/'); });` });
const SLASHES = "next.startsWith('/') && !next.startsWith('//')";
is('redirect: Express 5 sends a backslash as it is', EXPRESS('^5.1.0', SLASHES), 'redirect-filter problem src/a.js:2');
{
  const root = join(base, 'one-fix');
  mkdirSync(root, { recursive: true });
  const notes = [SLASHES, 'true'].map((test) => { for (const [f, text] of Object.entries(EXPRESS('^5.1.0', test))) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); } return run(root).findings[0]?.kerckhoffs.fix.note; });
  const good = !!notes[0] && notes[0] === notes[1];
  if (!good) failed++;
  console.log(`${good ? 'PASS' : 'FAIL'}  redirect: a filter that is not enough is given the same fix as none, which control-test runs${good ? '' : `  (${notes.join(' / ')})`}`);
}
is('redirect: Express before 4.20 writes a backslash as %5C', EXPRESS('4.18.3', SLASHES), []);
is('redirect: no Express writes // as anything else', EXPRESS('4.18.3', "next.startsWith('/')"), 'redirect-filter problem src/a.js:2');
is('redirect: a helper that keeps to this site', { 'lib/next.ts': "export function sitePath(next) { if (!next.startsWith('/') || next.startsWith('//')) return '/'; return next; }", 'app/auth/confirm/route.ts': `import { sitePath } from '../../../lib/next';\n${ROUTE('redirect(sitePath(next));')}` }, 'redirect-filter problem app/auth/confirm/route.ts:6');

is('html: a constant from another file', { 'src/theme.ts': "export const SCRIPT = `document.body.dataset.theme = 'dark'`;", 'src/A.tsx': "import { SCRIPT as script } from './theme';\nexport const A = () => <script dangerouslySetInnerHTML={{ __html: script }} />;" }, []);
is('html: cleaned some lines above', { 'src/A.tsx': "import DOMPurify from 'dompurify';\nexport function A({ text }) { const html = DOMPurify.sanitize(text);\n return <div dangerouslySetInnerHTML={{ __html: html }} />; }" }, []);
is('html: a helper of the app that escapes', { 'src/a.js': "const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');\nexport function show(el, review) {\n el.innerHTML = `<li>${esc(review.text)}</li>`; }" }, []);
is('html: a helper named for escaping that does not', { 'src/a.js': "const escapeIt = (s) => String(s).trim();\nexport function show(el, review) {\n el.innerHTML = `<li>${escapeIt(review.text)}</li>`; }" }, 'html-sink problem src/a.js:3');
is('html: a number of things', { 'src/a.js': "export function show(el, list) {\n el.innerHTML = '<b>' + list.length + '</b>'; }" }, []);
is('html: a review', { 'src/a.js': 'export function show(el, review) {\n el.innerHTML = `<li>${review.text}</li>`; }' }, 'html-sink problem src/a.js:2');
is('html: what comes over a socket', { 'src/a.js': "socket.on('message', (m) => {\n box.innerHTML += '<img src=\"' + m.url + '\">'; });" }, 'html-sink problem src/a.js:2');
is('html: markup a prop holds, and nobody says who wrote it', { 'src/A.tsx': 'export const A = ({ markup }) => <div dangerouslySetInnerHTML={{ __html: markup }} />;' }, 'html-sink hand src/A.tsx:1');
is('html: script tags taken out with a pattern of its own, which misses the rest', { 'src/A.jsx': "const tidy = (svg) => svg.replace(/<script[\\s\\S]*?<\\/script>/gi, '');\nexport const A = ({ markup }) => <div dangerouslySetInnerHTML={{ __html: tidy(markup) }} />;" }, 'html-sink problem src/A.jsx:2');
is('html: what a highlighter hands back under the name html', { 'src/A.tsx': 'export const A = ({ current }) => <div dangerouslySetInnerHTML={{ __html: current.html }} />;' }, 'html-sink hand src/A.tsx:1');
is('html: a Vue template and its script', { 'src/A.vue': "<script setup lang=\"ts\">\nimport { icons } from './icons';\nconst picture = icons.star;\n</script>\n<template><div v-html=\"picture\" /></template>", 'src/icons.ts': "export const icons = { star: '<svg></svg>' };" }, []);
is('html: a Svelte page that shows a comment', { 'src/A.svelte': '<script>\nlet { comment } = $props();\n</script>\n{@html comment.body}' }, 'html-sink problem src/A.svelte:4');

const DB = (body) => `import { db } from './db.js';\n${body}`;
// Beside each thing that is proved stands one that only carries its name.
const SHOW = (v, top = '') => ({ 'src/a.js': `${top}\nexport function show(el, review) {\n el.innerHTML = ${v}; }` });
is('sign: a sanitizer that no file defines', SHOW('sanitizeHtml(review.text)'), 'html-sink hand src/a.js:3');
is('sign: the same, from its package', SHOW('sanitizeHtml(review.text)', "import sanitizeHtml from 'sanitize-html';"), []);
is('sign: he.decode, from the package that also escapes', SHOW('he.decode(review.text)', "import he from 'he';"), 'html-sink hand src/a.js:3');
is('proof: he.encode', SHOW('he.encode(review.text)', "import he from 'he';"), []);
is('sign: a swap that puts back what it took', SHOW("review.text.replace(/[<>]/g, (m) => m)"), 'html-sink problem src/a.js:3');
is('proof: a swap that looks in a table of what to put', SHOW("review.text.replace(/[<>]/g, (m) => MAP[m])", "const MAP = { '<': '&lt;', '>': '&gt;' };"), []);
is('sign: a type that says number', { 'src/a.ts': "export async function go(el: HTMLElement) { const n: number = (await (await fetch('/n')).json()).n;\n el.innerHTML = `<b>${n}</b>`; }" }, 'html-sink hand src/a.ts:2');
is('proof: Number()', { 'src/a.ts': "export async function go(el: HTMLElement) { const n = Number((await (await fetch('/n')).json()).n);\n el.innerHTML = `<b>${n}</b>`; }" }, []);
is('sign: a max that is not the one of Math', SHOW("board.max(review.text)", "import board from './board.txt.js';"), 'html-sink hand src/a.js:3');
is('sign: a script by its path', { 'scripts/a.js': "import { execSync } from 'node:child_process';\nexport const go = (x) =>\n execSync(`zip ${x.name}`);" }, 'shell-exec hand scripts/a.js:3');
is('proof: a command built from this machine alone', { 'scripts/a.js': "import { execSync } from 'node:child_process';\nexport const go = () =>\n execSync(`zip ${process.argv[2]}`);" }, []);
is('sign: a schema of no known library', { 'src/a.ts': DB("import { z } from './mine';\nconst Body = z.object({ dir: z.enum(['asc', 'desc']) });\nexport const list = (req) => { const b = Body.parse(req.body);\n return db.query(`SELECT * FROM t ORDER BY a ${b.dir}`); };") }, 'sql-concat problem src/a.ts:5');
is('sql: a header that a proxy sets, which the caller can send', { 'src/a.ts': DB("export const log = (req) =>\n db.query(`INSERT INTO hits VALUES ('${req.headers['x-forwarded-for']}')`);") }, 'sql-concat problem src/a.ts:3');
is('sql: encodeURIComponent leaves a quote', { 'src/a.ts': DB("export const log = (req) =>\n db.query(`INSERT INTO hits VALUES ('${encodeURIComponent(req.query.a)}')`);") }, 'sql-concat problem src/a.ts:3');
is('sql: what a pattern found in the request', { 'src/a.ts': DB("export const log = (req) =>\n db.query(`SELECT * FROM t WHERE a = '${/a=(.*)/.exec(req.url)[1]}'`);") }, 'sql-concat problem src/a.ts:3');
is('redirect: held to an origin that the request names too', { 'app/api/go/route.ts': ROUTE("const u = new URL(next); if (u.origin !== searchParams.get('from')) return; return NextResponse.redirect(next);") }, 'unsafe-url-scheme problem app/api/go/route.ts:5');
is('redirect: only https is asked for', { 'app/api/go/route.ts': ROUTE("if (!next.startsWith('https://')) return; return NextResponse.redirect(next);") }, 'unsafe-url-scheme problem app/api/go/route.ts:5');
is('html: a size that a thing in a shop has', { 'src/a.js': "export async function go(el) { const item = await (await fetch('/i')).json();\n el.innerHTML = `<b>${item.size}</b>`; }" }, 'html-sink hand src/a.js:2');
is('html: packed code is said once', { 'public/x.min.js': "a.innerHTML=b;" }, 'html-sink hand public/x.min.js:1');
is('sql: conditions the code writes, values apart', { 'src/a.ts': DB("export async function GET(req) { const where = []; const params = []; if (req.query.reason) { where.push('reason = ?'); params.push(req.query.reason); }\n return db.query(`SELECT * FROM t WHERE ${where.join(' AND ')}`, params); }") }, []);
is('sql: conditions that hold the value', { 'src/a.ts': DB("export async function find(req) { const where = []; if (req.query.reason) where.push(`reason = '${req.query.reason}'`);\n return db.query(`SELECT * FROM t WHERE ${where.join(' AND ')}`); }") }, 'sql-concat problem src/a.ts:3');
is('sql: a table from a list in the code', { 'src/a.ts': DB("const tables = ['a', 'b'] as const;\nexport async function clear() { for (const table of tables)\n await db.query(`DELETE FROM ${table} WHERE old`); }") }, []);
is('sql: a helper whose callers write the name', { 'src/a.ts': DB("function drop(table) {\n return db.exec(`DROP TABLE ${table}`); }\ndrop('a'); drop('b');") }, []);
is('sql: a helper one caller gives the request to', { 'src/a.ts': DB("export function drop(table) {\n return db.exec(`DROP TABLE ${table}`); }"), 'src/b.ts': "import { drop } from './a';\napp.post('/drop', (req, res) => { drop('a'); drop(req.body.table); });" }, 'sql-concat problem src/a.ts:3');
is('sql: a name whose quotes are doubled', { 'src/a.ts': DB("const quote = (n) => `\"${n.replaceAll('\"', '\"\"')}\"`;\nexport const drop = (req) =>\n db.query(`DROP TABLE ${quote(req.body.t)}`);") }, []);
is('sql: a name held to a pattern', { 'src/a.ts': DB("function name(v) { if (!/^[a-z_]+$/.test(v)) throw new Error('no'); return v; }\nexport const drop = (req) =>\n db.query(`DROP TABLE ${name(req.body.t)}`);") }, []);
is('sql: a pattern that lets a quote through', { 'src/a.ts': DB("function name(v) { if (!/^[a-z].*$/.test(v)) throw new Error('no'); return v; }\nexport const drop = (req) =>\n db.query(`DROP TABLE ${name(req.body.t)}`);") }, 'sql-concat problem src/a.ts:4');
is('sql: a list that turns words away is no list of what is allowed', { 'src/a.ts': DB("export const drop = (req) => { const t = req.body.t; if (['users'].includes(t)) throw new Error('no');\n return db.query(`DROP TABLE ${t}`); };") }, 'sql-concat problem src/a.ts:3');
is('sql: a schema that allows two words', { 'src/a.ts': DB("import { z } from 'zod';\nconst Body = z.object({ dir: z.enum(['asc', 'desc']), q: z.string() });\nexport const list = (req) => { const b = Body.parse(req.body);\n return db.query(`SELECT * FROM t ORDER BY a ${b.dir}`); };") }, []);
is('sql: the same schema, the field that is any text', { 'src/a.ts': DB("import { z } from 'zod';\nconst Body = z.object({ dir: z.enum(['asc', 'desc']), q: z.string() });\nexport const list = (req) => { const b = Body.parse(req.body);\n return db.query(`SELECT * FROM t WHERE a = '${b.q}'`); };") }, 'sql-concat problem src/a.ts:5');
is('sql: a value nobody was seen to give', { 'src/a.ts': DB('export const drop = (table) =>\n db.query(`DROP TABLE ${table}`);') }, 'sql-concat hand src/a.ts:3');
is('sql: a query built one line up', { 'src/a.ts': DB("app.get('/x', (req, res) => { const text = `SELECT * FROM t WHERE a = '${req.query.a}'`;\n db.query(text); });") }, 'sql-concat problem src/a.ts:3');

is('sql: a method of the same name on something else', { 'src/a.ts': DB("export class Store { load(table) {\n return db.query(`SELECT * FROM ${table}`); } }\nexport class Other { load(x) { return x; } }"), 'src/b.ts': "app.get('/x', (req, res) => { cache.load(req.query.x); });" }, 'sql-concat hand src/a.ts:3');
is('sql: a table looked up before it is used', { 'src/a.ts': DB("app.get('/:table', async (req, res) => { const { table } = req.params; const schema = await load(); const def = schema.tables[table]; if (!def) return res.end();\n db.query(`SELECT * FROM ${table}`); });") }, []);
is('sql: something else looked up before it', { 'src/a.ts': DB("app.get('/:table', async (req, res) => { const { table, app: id } = req.params; const def = all[id]; if (!def) return res.end();\n db.query(`SELECT * FROM ${table}`); });") }, 'sql-concat problem src/a.ts:3');
is('sql: checked outside the function that uses it', { 'src/a.ts': DB("function safe(name) { if (!/^\\w+$/.test(name)) throw new Error('no'); }\nexport function watch(req) { const table = req.query.table; safe(table); const poll = async () =>\n db.query(`SELECT * FROM ${table}`); setInterval(poll, 5); }") }, []);
is('sql: put in another value after the check', { 'src/a.ts': DB("function safe(name) { if (!/^\\w+$/.test(name)) throw new Error('no'); }\nexport function watch(req) { let table = 'a'; safe(table); table = req.query.table; const poll = async () =>\n db.query(`SELECT * FROM ${table}`); setInterval(poll, 5); }") }, 'sql-concat problem src/a.ts:4');
is('html: a card made for each thing on a list in the code', { 'src/a.js': "const menu = [{ description: 'Soup' }];\nfunction card(item) { const el = document.createElement('div');\n el.innerHTML = `<p>${item.description}</p>`; return el; }\nlist.append(...menu.map(card));" }, []);
is('html: a card made for each review that came in', { 'src/a.js': "function card(item) { const el = document.createElement('div');\n el.innerHTML = `<p>${item.description}</p>`; return el; }\nexport async function go() { const all = await (await fetch('/api/reviews')).json(); list.append(...all.map(card)); }" }, 'html-sink problem src/a.js:2');
is('url: an event of a feed is no request', { 'src/A.tsx': "export const A = ({ events }) => events.map((event) =>\n <a href={event.url}>x</a>);" }, 'unsafe-url-scheme hand src/A.tsx:2');

is('html: the word message in an answer from the server', { 'src/a.js': "export async function go(el) { const out = await (await fetch('/send')).json();\n el.innerHTML = `<p>${out.message}</p>`; }" }, 'html-sink hand src/a.js:2');
is('html: a message somebody wrote in a chat', { 'src/a.js': "export async function go(el) { const chat = await (await fetch('/chat')).json();\n el.innerHTML = chat.messages.map((msg) => `<p>${msg.text}</p>`).join(''); }" }, 'html-sink problem src/a.js:2');
is('html: read in a template, which runs nothing', { 'src/a.js': "export function read(review) { const box = document.createElement('template');\n box.innerHTML = review.text; return box; }" }, 'html-sink hand src/a.js:2');
is('html: read in a div, which does', { 'src/a.js': "export function read(review) { const box = document.createElement('div');\n box.innerHTML = review.text; return box; }" }, 'html-sink problem src/a.js:2');
is('html: read in a document of its own', { 'src/a.js': "export function read(review) { const inert = document.implementation.createHTMLDocument('');\n inert.body.innerHTML = review.text; return inert; }" }, 'html-sink hand src/a.js:2');
is('html: the name of a visitor, by its id, over a socket', { 'src/a.js': "socket.on('users', (all) => {\n box.innerHTML = all.map((u) => `<b data-id=\"${u.id}\"></b>`).join(''); });" }, 'html-sink hand src/a.js:2');

is('html: how wide a part of the page is', { 'src/a.js': "function draw(el) { const w = Math.max(el.clientWidth, 5); const h = el.offsetHeight;\n el.innerHTML = '<svg width=\"' + w + '\" height=\"' + h + '\"></svg>'; }\ndraw(document.getElementById('chart'));" }, []);
is('html: what a part of the page says', { 'src/a.js': "function draw(el, from) {\n el.innerHTML = '<b>' + from.textContent + '</b>'; }\ndraw(document.getElementById('a'), document.getElementById('b'));" }, 'html-sink hand src/a.js:2');

is('sql: a helper that only turns away a few names', { 'src/a.ts': DB("import { isReserved } from './names';\napp.get('/:t', (req, res) => { const { t } = req.params; if (isReserved(t)) return res.end();\n db.query(`SELECT * FROM ${t}`); });"), 'src/names.ts': "const RESERVED = new Set(['a']); export const isReserved = (n) => { const low = n.toLowerCase(); return RESERVED.has(low); };" }, 'sql-concat problem src/a.ts:4');
is('sql: a helper that lets a name through, and is not one line', { 'src/a.ts': DB("import { isKnown } from './names';\napp.get('/:t', (req, res) => { const { t } = req.params; if (!isKnown(t)) return res.end();\n db.query(`SELECT * FROM ${t}`); });"), 'src/names.ts': "export const isKnown = (n) => { const low = n.toLowerCase(); return lookUp(low); };" }, 'sql-concat hand src/a.ts:4');
is('sql: a call named verify that stops nothing', { 'src/a.ts': DB("function verifyChallenges(req) { count(req.body.email); }\napp.post('/login', (req, res) => { verifyChallenges(req);\n db.query(`SELECT * FROM users WHERE email = '${req.body.email}'`); });") }, 'sql-concat problem src/a.ts:4');
is('sql: a call named verify that throws', { 'src/a.ts': DB("function verifyInput(req) { const e = req.body.email; if (bad(e)) { throw new Error('no'); } }\napp.post('/login', (req, res) => { verifyInput(req);\n db.query(`SELECT * FROM users WHERE email = '${req.body.email}'`); });") }, 'sql-concat hand src/a.ts:4');

const CP = "import { exec, execSync, spawn } from 'node:child_process';\n";
is('shell: a script a developer runs', { 'scripts/tag.mjs': `${CP}execSync(\`git log \${process.argv[2]}\`);` }, []);
is('shell: a number', { 'src/a.ts': `${CP}export const free = (req) =>\n execSync(\`lsof -i :\${Number(req.query.port)}\`);` }, []);
is('shell: a command a route takes a name into', { 'src/a.ts': `${CP}app.post('/x', (req, res) => {\n exec(\`zip \${req.body.name}.zip\`); });` }, 'shell-exec problem src/a.ts:3');
is('shell: a shell every caller leaves off', { 'src/a.ts': `${CP}function run(cmd, args, options = {}) {\n return spawn(cmd, args, { shell: options.shell ?? false }); }\nrun('zip', [process.env.A]);` }, []);

is('eval: a timer that is only a name', { 'src/A.tsx': "import { useState } from 'react';\nexport function A({ data }) { const [interval, setInterval] = useState(1);\n setInterval(data.interval + 5); }" }, []);
is('eval: Redis runs Lua, and a type runs nothing', { 'src/a.ts': 'interface Client { eval(script: string, keys: number): Promise<unknown> }\nexport const go = (redis: Client, s: string) => redis.eval(s, 1);' }, 'dynamic-eval hand src/a.ts:2');
is('eval: a sum the code made', { 'src/a.ts': "const ops = ['+', '-'];\nexport const sum = () => { const a = Math.floor(Math.random() * 9); const text = a.toString() + ops[1] + '3';\n return eval(text); };" }, []);
is('eval: a rule from the request', { 'src/a.ts': "app.post('/x', (req, res) => {\n eval(req.body.rule); });" }, 'eval problem src/a.ts:2'.replace('eval', 'dynamic-eval'));
is('eval: a tool the project carries with it', { '.yarn/releases/yarn-4.0.2.cjs': "module.exports = (x) => new Function('a', x);" }, 'dynamic-eval hand .yarn/releases/yarn-4.0.2.cjs:1');

// Every kind of expression the parser knows gives at least one start, alone and beside a fixed part.
// 'open' holds something that nobody followed, and has to say so in both places.
const X = 'ext(1)';
const KINDS = {
  StringLiteral: ["'a'"], NumericLiteral: ['1'], BooleanLiteral: ['true'], NullLiteral: ['null'], BigIntLiteral: ['1n'], RegExpLiteral: ['/a/'], DecimalLiteral: null,
  UpdateExpression: ['n++'], UnaryExpression: ['-n'], ClassExpression: ['class {}'], ArrowFunctionExpression: ['() => 1'], FunctionExpression: ['function () {}'], MetaProperty: ['import.meta'],
  JSXElement: ['<b/>', 'a.jsx'], JSXFragment: ['<></>', 'a.jsx'], JSXEmptyExpression: null,
  ArrayExpression: [`[${X}]`, 'open'], ObjectExpression: [`({ a: ${X} })`, 'open'], AssignmentExpression: [`(n ||= ${X})`, 'open'], AwaitExpression: [`(await ${X})`, 'open'], BinaryExpression: [`('a' + ${X})`, 'open'],
  CallExpression: [X, 'open'], OptionalCallExpression: ['ext?.(1)', 'open'], NewExpression: ['new Ext(1)', 'open'], MemberExpression: [`${X}.a`, 'open'], OptionalMemberExpression: [`${X}?.a`, 'open'], ConditionalExpression: [`(n ? ${X} : 'a')`, 'open'],
  Identifier: ['unseen', 'open'], ImportExpression: null, LogicalExpression: [`(${X} || 'a')`, 'open'], ParenthesizedExpression: null, SequenceExpression: [`(1, ${X})`, 'open'], Super: null, ThisExpression: ['this.a', 'open', 'MemberExpression'],
  TaggedTemplateExpression: ['ext`a`', 'open'], TemplateLiteral: [`\`a\${${X}}\``, 'open'], YieldExpression: [`(yield ${X})`, 'open'],
  TSAsExpression: [`(${X} as string)`, 'open', 'a.ts'], TSSatisfiesExpression: [`(${X} satisfies string)`, 'open', 'a.ts'], TSNonNullExpression: [`${X}!`, 'open', 'a.ts'], TSTypeAssertion: [`(<string>${X})`, 'open', 'a.ts'], TSInstantiationExpression: ['(ext<string>)', 'open', 'a.ts'],
  ChainExpression: null, TypeCastExpression: null, DoExpression: null, ModuleExpression: null, RecordExpression: null, TupleExpression: null, BindExpression: null, V8IntrinsicIdentifier: null,
  ArgumentPlaceholder: null, PipelineBareFunction: null, PipelineTopicExpression: null, PipelinePrimaryTopicReference: null, TopicReference: null,
};
// Wrapped by another node, no value of its own, or behind an option that lib/parse.js leaves off.
const NOT_A_VALUE = /^(?:Expression|Literal|ExpressionStatement|JSXExpressionContainer|JSXMemberExpression|TSTypeCastExpression|TSEmptyBodyFunctionExpression|JSXSpreadChild|TSExpressionWithTypeArguments|TSInterfaceHeritage|TSClassImplements|DirectiveLiteral|InterpreterDirective|\w*TypeAnnotation|\w*Type|TSTypeLiteral|TS(?:Literal|TemplateLiteral)Type)$/;
const known = new Set([...readFileSync(new URL('../vendor/babel-parser/index.cjs', import.meta.url), 'utf8').matchAll(/["'](\w*(?:Expression|Literal)|Identifier|Super|MetaProperty|JSXElement|JSXFragment|TopicReference)["']/g)].map((m) => m[1]).filter((k) => !NOT_A_VALUE.test(k)));
const untold = [...known].filter((k) => !(k in KINDS));
const say = (good, name, got) => { if (!good) failed++; console.log(`${good ? 'PASS' : 'FAIL'}  ${name}${good ? '' : `  (${got})`}`); };
say(known.size > 20 && !untold.length, 'starts: the table below names every kind of expression in the parser', untold.join(', ') || known.size);
function startsOf(code, file = 'a.jsx') {
  const root = join(base, String(++count));
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, file), `import { ext, Ext } from 'some-package';\nlet n = 1;\nasync function* all() { const v = ${code}; }`);
  const flow = new Flow(root, [file]);
  const f = flow.open(file);
  if (!f) return null;
  return flow.starts(f.program.body[2].body.body[0].declarations[0].init, f);
}
for (const [kind, row] of Object.entries(KINDS)) {
  if (!row) continue;
  const open = row.includes('open');
  const file = row.find((x) => /^a\./.test(x));
  for (const code of [row[0], `(${row[0]} || 'a')`, `(n ? 'a' : ${row[0]})`, ...(open ? [`('a' + ${row[0]})`, `\`a\${${row[0]}}\``] : [])]) {
    const got = startsOf(code, file);
    say(!!got?.length && got.some((s) => s.k === 'unknown') === open, `starts: ${kind}, as ${code}`, got ? got.map((s) => s.k).join(', ') || 'no start' : 'not read');
  }
}
// A value that only leads back to itself, and one that a loop fills.
for (const [name, code, want] of [['a name set only from itself', "(() => { let a; a = a.next; return a || 'x'; })()", 'unknown'], ['a word that a loop makes longer', "(() => { let a = ''; for (;;) a = a.trim() + 'x'; return a; })()", 'fixed']]) {
  const got = startsOf(code)?.map((s) => s.k).join(', ');
  say(got.split(', ').includes('unknown') === (want === 'unknown') && got !== '', `starts: ${name}`, got);
}

// The same hole at each place where a value does harm, beside a value that is written in the code.
const BODY = (code) => `import express from 'express'; import pg from 'pg'; import { exec } from 'node:child_process'; import { Filter } from 'some-filter'; import { ext } from 'some-package';\nconst db = new pg.Pool(); const app = express();\nclass Kept { static limit = '10'; get word() { return 'a'; } }\napp.post('/a', async (req, res) => { ${code} });`;
const FILTERED = 'const q = new Filter(req.body.x).parse();';
const YEAR = 'const q = { v: new Date().getFullYear() };';
const PLACES = {
  'sql-concat': ['db.query(`SELECT * FROM t WHERE ${Q}`)', 'db.query("SELECT * FROM t WHERE " + Q)', 'db.query(`SELECT * FROM t WHERE ${Q || "true"}`)'],
  'shell-exec': ['exec("convert " + Q)', 'exec(`convert ${Q || "a"}`)'],
  'dynamic-eval': ['eval(Q || "1")'],
  'html-sink': ["document.body.innerHTML = Q || ''", 'document.body.innerHTML = `<b>${Q}</b>`'],
  'unsafe-url-scheme': ["res.redirect(Q || '/')", "location.href = Q || '/'", "res.redirect(ok ? Q : '/')"],
};
const quietOf = (code) => said({ 'src/a.js': BODY(code) });
for (const [check, list] of Object.entries(PLACES)) for (const place of list) {
  const got = quietOf(`${FILTERED} ${place.replace('Q', 'q.v')};`);
  say(got.some((x) => x.startsWith(`${check} hand`)), `${check}: ${place}, of a class from a package`, got.join(', ') || 'nothing');
  const twin = quietOf(`${YEAR} ${place.replace('Q', 'q.v')};`);
  say(!twin.length, `${check}: ${place}, of a year`, twin.join(', '));
}
// Parts that a call, a loop or an object adds: each with a twin that adds only words of the code.
const ADDED = {
  'what replace() puts in': ["'a'.replace(/a/, () => V)"], 'what catch() answers with': ["await Promise.resolve('a').catch(() => V)"], 'what Array.from() makes': ['Array.from({ length: 2 }, () => V)[0]'], 'what ||= puts in': ["(() => { let a = ''; return (a ||= V); })()"],
  'a getter': ['({ get v() { return V; } }).v'], 'a list taken apart into names': ["(() => { let a = 'a'; [a] = [V]; return a; })()"], 'a loop over a name that was there': ["(() => { let a = 'a'; for (a of [V]) {} return a; })()"], 'what splice() puts in': ["(() => { const a = ['a']; a.splice(0, 0, V); return a[0]; })()"],
  'what is put on a class': ["(() => { class K { static q = 'a'; } K.q = V; return K.q; })()"], 'the last of a long list': [`[${"'a',".repeat(210)}V].join('')`], 'what a reducer adds': ["['a'].reduce((all, x) => all + V, '')"],
  'a value out of Object.entries()': ["Object.entries({ a: { v: V } }).map(([, one]) => one.v).join('')"], 'a name out of Object.entries()': ["(() => { const o = {}; o[V] = 1; return Object.entries(o).map(([k]) => k).join(''); })()"], 'the names of an object that is filled': ["(() => { const o = {}; o[V] = 1; return Object.keys(o).join(''); })()"],
  'what Object.fromEntries() makes': ["Object.fromEntries([['a', { v: V }]]).a.v"], 'what a Map gives by a fixed name': ["(() => { const m = new Map(); m.set('a', { v: V }); return m.get('a').v; })()"], 'what a Map gives by any name': ["(() => { const m = new Map(); m.set('a', { v: V }); return m.get(app.name).v; })()"],
  'what a Map was made with': ["new Map([['a', { v: V }]]).get('a').v"], 'a loop over a Map': ["(() => { const m = new Map(); m.set('a', { v: V }); let all = ''; for (const [, one] of m) all += one.v; return all; })()"], 'the keys of a Map': ["(() => { const m = new Map(); m.set(V, 1); return [...m.keys()].join(''); })()"],
  'the values of a Map': ["(() => { const m = new Map(); m.set('a', { v: V }); return [...m.values()].map((one) => one.v).join(''); })()"], 'what Promise.allSettled() gives': ["(await Promise.allSettled([Promise.resolve(V)]))[0].value"], 'the entries of a list': ["[...[V].entries()].map(([, one]) => one).join('')"],
};
for (const [name, [code]] of Object.entries(ADDED)) for (const [value, want] of [['req.body.x', true], ["'b'", false]]) {
  const got = quietOf(`db.query("SELECT * FROM t WHERE " + ${code.replace(/\bV\b/, value)});`);
  say(got.some((x) => x.startsWith('sql-concat')) === want, `sql-concat: ${name}, ${want ? 'from the request' : 'a word of the code'}`, got.join(', ') || 'nothing');
}
// What fills a list, a Set, a Map or an object may stand at another place than the name that is read.
const RUN = (loop) => `${loop} { await db.query(\`select * from \${x}\`); }`;
const FILLS = [['a Set', 'new Set()', 'add(V)', 'for (const x of H)'], ['a Map', "new Map()", "set('a', V)", 'for (const x of H.values())'], ['the keys of a Map', 'new Map()', 'set(V, 1)', 'for (const x of H.keys())'], ['a list', '[]', 'push(V)', 'for (const x of H)']];
const SOMEWHERE = {
  'in a method, for a field of the class': (init, put, loop, v) => [`class C { held = ${init}; keep(t) { this.held.${put('t')}; } async run() { ${RUN(loop('this.held'))} } }\nconst c = new C(); app.post('/a', async (req, res) => { c.keep(${v}); await c.run(); res.end(); });`],
  'in a method, for a private field': (init, put, loop, v) => [`class C { #held = ${init}; keep(t) { this.#held.${put('t')}; } async run() { ${RUN(loop('this.#held'))} } }\nconst c = new C(); app.post('/a', async (req, res) => { c.keep(${v}); await c.run(); res.end(); });`],
  'in a method, for what the constructor made': (init, put, loop, v) => [`class C { constructor() { this.held = ${init}; } keep(t) { const h = this.held; h.${put('t')}; } async run() { ${RUN(loop('this.held'))} } }\nconst c = new C(); app.post('/a', async (req, res) => { c.keep(${v}); await c.run(); res.end(); });`],
  'in a function it is handed to': (init, put, loop, v) => [`function fill(h, t) { h.${put('t')}; } app.post('/a', async (req, res) => { const held = ${init}; fill(held, ${v}); ${RUN(loop('held'))} res.end(); });`],
  'through a second name': (init, put, loop, v) => [`app.post('/a', async (req, res) => { const held = ${init}; const other = held; other.${put(v)}; ${RUN(loop('held'))} res.end(); });`],
  'in a file that takes it in': (init, put, loop, v) => [`export const held = ${init}; app.post('/a', async (req, res) => { ${RUN(loop('held'))} res.end(); });`, `import express from 'express'; import { held } from './a.js'; const r = express.Router(); r.post('/b', (req, res) => { held.${put(v)}; res.end(); }); export default r;`],
  'in a method of the object that holds it': (init, put, loop, v) => [`const store = { held: ${init}, keep(t) { this.held.${put('t')}; } }; app.post('/a', async (req, res) => { store.keep(${v}); ${RUN(loop('store.held'))} res.end(); });`],
};
for (const [where, write] of Object.entries(SOMEWHERE)) for (const [what, init, put, loop] of FILLS) for (const [value, want] of [['req.body.t', true], ["'users'", false]]) {
  const [one, two] = write(init, (v) => put.replace('V', v), (h) => loop.replace('H', h), value);
  const got = said({ 'src/a.js': `import express from 'express'; import pg from 'pg'; const db = new pg.Pool(); const app = express(); app.use(express.json());\n${one}`, ...(two ? { 'src/b.js': two } : {}) });
  say(got.some((x) => x.startsWith('sql-concat')) === want, `sql-concat: ${what} filled ${where}, ${want ? 'from the request' : 'with a word of the code'}`, got.join(', ') || 'nothing');
}
for (const code of ["this.state = { t: {}, n: 0 }; } go() { this.state.n = 1; ext(this.state.n); }", "this.state = { t: {}, n: [] }; } go() { ext(this.state.n); }"]) {
  const got = quietOf(`class C { constructor() { ${code} async run() { await db.query(\`select * from \${this.state.t.v}\`); } }`);
  say(got.some((x) => x.startsWith('sql-concat')), 'sql-concat: a field of the state that nothing is seen to fill, beside one that is', got.join(', ') || 'nothing');
}
for (const [where, write] of Object.entries({
  'set on the instance': (v) => [`class C { t = 'users'; async run() { await db.query(\`select * from \${this.t}\`); } }\nconst c = new C(); app.post('/a', async (req, res) => { c.t = ${v}; await c.run(); res.end(); });`],
  'given by Object.assign() to the instance': (v) => [`class C { t = 'users'; async run() { await db.query(\`select * from \${this.t}\`); } }\nconst c = new C(); app.post('/a', async (req, res) => { Object.assign(c, { t: ${v} }); await c.run(); res.end(); });`],
  'put in a list of the instance': (v) => [`class C { t = ['users']; async run() { ${RUN('for (const x of this.t)')} } }\nconst c = new C(); app.post('/a', async (req, res) => { c.t.push(${v}); await c.run(); res.end(); });`],
  'set in another file': (v) => [`export class C { t = 'users'; async run() { await db.query(\`select * from \${this.t}\`); } }`, `import express from 'express'; import { C } from './a.js'; const c = new C(); const r = express.Router(); r.post('/b', async (req, res) => { c.t = ${v}; await c.run(); res.end(); }); export default r;`],
  'set on an instance that a function is given': (v) => [`class C { t = 'users'; async run() { await db.query(\`select * from \${this.t}\`); } }\nfunction prepare(one, t) { one.t = t; }\nconst c = new C(); app.post('/a', async (req, res) => { prepare(c, ${v}); await c.run(); res.end(); });`],
})) for (const [value, want] of [['req.body.t', true], ["'orders'", false]]) {
  const [one, two] = write(value);
  const got = said({ 'src/a.js': `import express from 'express'; import pg from 'pg'; const db = new pg.Pool(); const app = express(); app.use(express.json());\n${one}`, ...(two ? { 'src/b.js': two } : {}) });
  say(got.some((x) => x.startsWith('sql-concat')) === want, `sql-concat: a field ${where}, ${want ? 'from the request' : 'a word of the code'}`, got.join(', ') || 'nothing');
}
for (const [name, code, want] of [['a parameter that the address is asked to have', "new URL(req.url, 'http://a.example').searchParams.has(req.body.x)", false], ['has() of something that is not followed', 'req.app.known.has(req.body.x)', true]]) {
  const got = quietOf(`db.query("SELECT * FROM t WHERE " + ${code});`);
  say(got.some((x) => x.startsWith('sql-concat')) === want, `sql-concat: ${name}`, got.join(', ') || 'nothing');
}
// An object or a list of the code that is handed to what is not followed may be changed there; one that is only read may not.
const HANDED = {
  '[conf].map(({ s }) => { ext(s); return s; })[0]': { changed: ['ext(conf)'], read: ['for (const { s } of [conf]) ext(s)', 'const { s } = conf; ext(s)'] },
  'conf.s': { changed: ["ext.set(conf, 's', req.body.v)", 'ext.merge(conf, req.body)', 'ext(conf)', '[conf].forEach((c) => { c.s = req.body.v; })', 'for (const c of [conf]) c.s = req.body.v', "Object.defineProperty(conf, 's', { value: req.body.v })", 'Object.defineProperties(conf, { s: { value: req.body.v } })', "Reflect.set(conf, 's', req.body.v)", "conf.__defineGetter__('s', () => req.body.v)", 'Object.setPrototypeOf(conf, req.body)', 'function fill() { this.s = req.body.v; } fill.call(conf)', 'const held = { conf }; held.conf.s = req.body.v', 'const held = { conf }; ext(held)', 'const all = []; all.push(conf); all[0].s = req.body.v', 'const other = ok ? conf : null; other.s = req.body.v', 'const frozen = ext.same(conf); frozen.s = req.body.v', 'const give = () => conf; give().s = req.body.v', 'req.app.conf = conf', 'const { ...rest } = { conf }; rest.conf.s = req.body.v',
      "const all = new Map([['x', conf]]); all.get('x').s = req.body.v", "const all = new Map([['x', conf]]); for (const [, c] of all) c.s = req.body.v", 'const all = new Set([conf]); for (const c of all) c.s = req.body.v', '(req.body.z ? conf : {}).s = req.body.v', '(conf ?? {}).s = req.body.v', 'for (const [, c] of Object.entries({ conf })) c.s = req.body.v', 'Object.values({ conf }).forEach((c) => { c.s = req.body.v; })', 'function fill() { arguments[0].s = req.body.v; } fill(conf)', 'function fill(c) { arguments[0].s = req.body.v; } fill(conf)', 'const fill = (...all) => { all[0].s = req.body.v; }; fill(conf)', 'const give = () => conf; ext(give)', 'delete conf.s; Object.prototype.s = req.body.v', 'with_(conf)', 'new ext.Proxy(conf)', 'ext`${conf}`', 'const at = { get all() { return conf; } }; at.all.s = req.body.v', 'const held = [conf, 1].slice(); held[0].s = req.body.v', 'Promise.resolve(conf).then((c) => { c.s = req.body.v; })', 'const p = Promise.all([conf]); ext(p)', '({ conf }).conf.s = req.body.v', 'const it = [conf][Symbol.iterator](); it.next().value.s = req.body.v'],
    read: ['res.json(conf)', 'console.log(conf)', 'JSON.stringify(conf)', 'Object.keys(conf).length', 'const copy = { ...conf }; copy.s = req.body.v', 'Object.assign({}, conf, req.body)', 'ext(conf.s)', 'ext(`${conf.s}`)', 'const held = { conf }; res.json(held)', 'const show = (c) => c.s; show(conf)', 'if (conf) res.end()', "[conf].map((c) => c.s).join('')", 'structuredClone(conf).s = req.body.v', 'Object.prototype.hasOwnProperty.call(conf, req.body.v)', 'useEffect(() => { res.end(); }, [conf])', 'useMemo(() => 1, [conf, ok])'] },
  'conf.a.s': { changed: ["ext.set(conf.a, 's', req.body.v)", 'const copy = { ...conf }; copy.a.s = req.body.v'], read: ['ext(conf.b)', 'ext(conf.a.s)'] },
  'conf.join()': { changed: ['Array.prototype.push.call(conf, req.body.v)', 'Reflect.apply(conf.push, conf, [req.body.v])', 'ext(conf)'], read: ['conf.includes(req.body.v)', 'conf.map((x) => ext(x))', 'new Set(conf).add(req.body.v)', '[...conf].push(req.body.v)', 'conf.slice().push(req.body.v)'] },
};
const MADE = { '[conf].map(({ s }) => { ext(s); return s; })[0]': "{ s: 'id' }", 'conf.s': "{ s: 'id' }", 'conf.a.s': "{ a: { s: 'id' }, b: { s: 'x' } }", 'conf.join()': "['id']" };
for (const [asked, sides] of Object.entries(HANDED)) for (const [side, list] of Object.entries(sides)) for (const code of list) {
  const got = said({ 'src/a.js': `import express from 'express'; import pg from 'pg'; import { ext } from 'some-package'; const db = new pg.Pool(); const app = express(); app.use(express.json());\nconst conf = ${MADE[asked]};\napp.post('/c', (req, res) => { ${code}; res.end(); });\napp.get('/a', async (req, res) => { res.json(await db.query('select * from t order by ' + ${asked})); });` });
  say(got.some((x) => x.startsWith('sql-concat')) === (side === 'changed'), `sql-concat: ${asked} after ${code}, which ${side === 'changed' ? 'may change it' : 'only reads it'}`, got.join(', ') || 'nothing');
}
for (const [name, made, code, asked, want] of [
  ['its own method', "{ s: 'id', put(v) { this.s = v; } }", 'conf.put(req.body.v)', 'conf.s', true], ['its own method, given a word', "{ s: 'id', put(v) { this.s = v; } }", "conf.put('name')", 'conf.s', false],
  ['its own method, by a name that is worked out', "{ s: 'id', put(k, v) { this[k] = v; } }", "conf.put('s', req.body.v)", 'conf.s', true], ['Object.assign() to itself', "{ s: 'id', put(v) { Object.assign(this, v); } }", 'conf.put(req.body)', 'conf.s', true],
  ['a package that is given itself', "{ s: 'id', put(v) { ext.set(this, 's', v); } }", 'conf.put(req.body.v)', 'conf.s', true], ['a setter', "{ s: 'id', set v(x) { this.s = x; } }", 'conf.v = req.body.v', 'conf.s', true],
  ['a method of another object that is called on it', "{ s: 'id' }", 'const other = { put(v) { this.s = v; } }; other.put.call(conf, req.body.v)', 'conf.s', true], ['a method of another object that it is given', "{ s: 'id' }", 'const other = { put(v) { this.s = v; } }; conf.put = other.put; conf.put(req.body.v)', 'conf.s', true], ['a function of the file that is one of its own', "{ s: 'id', put }; function put(v) { this.s = v; }", 'conf.put(req.body.v)', 'conf.s', true], ['a method of an object that it is spread from', "{ s: 'id', ...{ put(v) { this.s = v; } } }", 'conf.put(req.body.v)', 'conf.s', true], ['a method that only reads', "{ s: 'id', get() { return this.s; } }", 'conf.get()', 'conf.s', false],
]) {
  const got = said({ 'src/a.js': `import express from 'express'; import pg from 'pg'; import { ext } from 'some-package'; const db = new pg.Pool(); const app = express(); app.use(express.json());\nconst conf = ${made};\napp.post('/c', (req, res) => { ${code}; res.end(); });\napp.get('/a', async (req, res) => { res.json(await db.query('select * from t order by ' + ${asked})); });` });
  say(got.some((x) => x.startsWith('sql-concat')) === want, `sql-concat: an object changed through ${name}`, got.join(', ') || 'nothing');
}
for (const [name, field, act, want] of [['a package that is given the instance', "s = 'id';", "ext.set(c, 's', req.body.v)", true], ['a package that its method gives itself', "s = 'id'; put(v) { ext.set(this, 's', v); }", 'c.put(req.body.v)', true], ['a method, by a name that is worked out', "s = 'id'; put(k, v) { this[k] = v; }", "c.put('s', req.body.v)", true], ['nothing', "s = 'id'; put(v) { return v; }", 'c.put(req.body.v)', false], ['a class made from it', "s = 'id'; }\nclass D extends C { put(v) { this.s = v; }", 'new D().put(req.body.v)', true]]) {
  const got = said({ 'src/a.js': `import express from 'express'; import pg from 'pg'; import { ext } from 'some-package'; const db = new pg.Pool(); const app = express(); app.use(express.json());\nclass C { run() { return db.query('select * from t order by ' + this.s); } ${field} }\nconst c = new C();\napp.post('/c', (req, res) => { ${act}; res.end(); });\napp.get('/a', async (req, res) => { res.json(await c.run()); });` });
  say(got.some((x) => x.startsWith('sql-concat')) === want, `sql-concat: a field changed through ${name}`, got.join(', ') || 'nothing');
}
for (const [name, sub, want] of [['from the request', "class D extends C { constructor(v) { super(v); } }\nnew D(req.body.v)", true], ['with no constructor of its own', "class D extends C {}\nnew D(req.body.v)", true], ['with a word of the code', "class D extends C { constructor() { super('name'); } }\nnew D()", false]]) {
  const [made, use] = sub.split('\n');
  const got = said({ 'src/c.js': "import pg from 'pg'; const db = new pg.Pool();\nexport class C { constructor(s) { this.s = s; } run() { return db.query('select * from t order by ' + this.s); } }", 'src/b.js': "import { C } from './c.js';\nexport const run = () => new C('id').run();", 'src/d.js': `import express from 'express'; import { C } from './c.js'; const app = express(); app.use(express.json());\n${made}\napp.post('/c', async (req, res) => { res.json(await (${use}).run()); });` });
  say(got.some((x) => x.startsWith('sql-concat')) === want, `sql-concat: what a class made from it hands on, ${name}`, got.join(', ') || 'nothing');
}
// What a function is called says nothing of what it does: the object it is on has to be known.
const NAMED = {
  changed: ['ext.run(conf)', 'ext.all(conf)', 'ext.query(conf)', 'ext.json(conf)', 'ext.has(conf)', 'ext.log(conf)', 'ext.info(conf)', 'req.app.jobs.run(conf)', 'watch(conf)', 'computed(conf)', '[].concat(conf)[0].s = req.body.v', 'ext.get(() => conf)', 'ext.then(() => conf)', 'Promise.resolve().then(() => conf).then((c) => { c.s = req.body.v; })', '[1].reduce(() => conf, 0).s = req.body.v'],
  read: ['res.json(conf)', 'res.status(200).json(conf)', 'res.render("a", conf)', 'db.query("select $1", [conf])', 'log.info(conf)', 'req.log.info(conf)', 'assert.deepEqual(conf, {})', 'console.log(conf)', 'new Set().has(conf)', '[].includes(conf)', 'document.body.append(document.createTextNode(conf))', 'app.get("/z", () => conf)'],
};
for (const [side, list] of Object.entries(NAMED)) for (const code of list) {
  const got = said({ 'src/a.js': `import express from 'express'; import pg from 'pg'; import pino from 'pino'; import assert from 'node:assert'; import { ext, watch, computed } from 'some-package'; const log = pino(); const db = new pg.Pool(); const app = express(); app.use(express.json());\nconst conf = { s: 'id' };\napp.post('/c', (req, res) => { ${code}; res.end(); });\napp.get('/a', async (req, res) => { res.json(await db.query('select * from t order by ' + conf.s)); });` });
  say(got.some((x) => x.startsWith('sql-concat')) === (side === 'changed'), `sql-concat: conf.s after ${code}, whose name ${side === 'changed' ? 'is all that is known' : 'is on something known'}`, got.join(', ') || 'nothing');
}
// A field of a class that another file makes a class from.
const BASE_CLASS = (field = "s = 'id';") => `import pg from 'pg'; const db = new pg.Pool();\nexport class C { run() { return db.query('select * from t order by ' + this.s); } ${field} }\nexport default C;`;
const SERVE = "import express from 'express'; const app = express(); app.use(express.json());\nconst c = new D();\napp.post('/c', (req, res) => { c.put(req.body.v); res.end(); });\napp.get('/a', async (req, res) => { res.json(await c.run()); });";
for (const [name, files, want] of [
  ['this.s = v', { 'src/d.js': `import { C } from './c.js'; ${SERVE}\nclass D extends C { put(v) { this.s = v; } }` }, true],
  ['the same under another name', { 'src/d.js': `import { C as Base } from './c.js'; ${SERVE}\nclass D extends Base { put(v) { this.s = v; } }` }, true],
  ['the same through the default export', { 'src/d.js': `import Store from './c.js'; ${SERVE}\nclass D extends Store { put(v) { this.s = v; } }` }, true],
  ['the same through the whole module', { 'src/d.js': `import * as all from './c.js'; ${SERVE}\nclass D extends all.C { put(v) { this.s = v; } }` }, true],
  ['a class made from that one', { 'src/m.js': "import { C } from './c.js';\nexport class M extends C {}", 'src/d.js': `import { M } from './m.js'; ${SERVE}\nclass D extends M { put(v) { this.s = v; } }` }, true],
  ['a name that is worked out', { 'src/d.js': `import { C } from './c.js'; ${SERVE}\nclass D extends C { put(v) { this['s'.trim()] = v; } }` }, true],
  ['Object.assign(this, v)', { 'src/d.js': `import { C } from './c.js'; ${SERVE}\nclass D extends C { put(v) { Object.assign(this, v); } }` }, true],
  ['a field of its own', { 'src/d.js': `import { C } from './c.js'; ${SERVE}\nclass D extends C { s = process.argv[2]; put() {} }` }, true],
  ['a function that makes the class', { 'src/d.js': `import { C } from './c.js'; import { mix } from 'some-package'; ${SERVE}\nclass D extends mix(C) { put(v) { this.s = v; } }` }, true],
  ['nothing', { 'src/d.js': `import { C } from './c.js'; ${SERVE}\nclass D extends C { put(v) { return v; } }` }, false],
  ['a word of the code', { 'src/d.js': `import { C } from './c.js'; ${SERVE}\nclass D extends C { put() { this.s = 'name'; } }` }, false],
  ['a field of another name', { 'src/d.js': `import { C } from './c.js'; ${SERVE}\nclass D extends C { put(v) { this.t = v; } }` }, false],
  ['a class of the same name made from something else', { 'src/d.js': "import { C } from 'some-package';\nexport class D extends C { put(v) { this.s = v; } }", 'src/e.js': "import { C } from './c.js';\nexport const run = () => new C().run();" }, false],
]) {
  const got = said({ 'src/c.js': BASE_CLASS(), ...files });
  say(got.some((x) => x.startsWith('sql-concat')) === want, `sql-concat: a field changed in a class of another file, by ${name}`, got.join(', ') || 'nothing');
}
// A sanitizer keeps harm out only with settings that are known to.
const CLEANED = (use, more = {}) => said({ 'package.json': '{ "name": "a", "dependencies": { "dompurify": "3", "sanitize-html": "2", "xss": "1" } }', 'src/view.js': `import DOMPurify from 'dompurify'; import sanitizeHtml from 'sanitize-html'; import xss from 'xss'; import katex from 'katex';\nconst mine = { defaults: { allowedTags: ['script'] }, whiteList: { a: ['onclick'] } }; const getDefaultWhiteList = () => mine.whiteList; const more = { ...sanitizeHtml.defaults, allowedTags: [...sanitizeHtml.defaults.allowedTags, 'h1'] }; const fine = { ALLOWED_TAGS: ['b', 'i'] }; const through = (h, c) => DOMPurify.sanitize(h, c); function changing(h, c) { c.ADD_TAGS = ['script']; return DOMPurify.sanitize(h, c); } function opened(h, c) { const d = c; d.ADD_TAGS = ['script']; return DOMPurify.sanitize(h, c); }\nexport function show(el, html, given) {\n  el.innerHTML = ${use};\n}`, ...more });
const SETTINGS = {
  hand: ["sanitizeHtml(html, { allowedTags: mine.defaults.allowedTags })", "sanitizeHtml(html, { ...mine.defaults })", "sanitizeHtml(html, { ...given })", "sanitizeHtml(html, { ...sanitizeHtml.defaults, allowedTags: ['script'] })", 'xss(html, { whiteList: mine.whiteList })', "xss(html, { whiteList: getDefaultWhiteList() })", "DOMPurify.sanitize(html, { ADD_TAGS: ['script'] })", "DOMPurify.sanitize(html, { ALLOWED_TAGS: ['b', 'SCRIPT'] })", "DOMPurify.sanitize(html, { ADD_ATTR: ['onclick'] })", "DOMPurify.sanitize(html, { ALLOWED_ATTR: ['srcdoc'] })", 'DOMPurify.sanitize(html, { ADD_ATTR: () => true })', 'DOMPurify.sanitize(html, { ALLOW_UNKNOWN_PROTOCOLS: true })', 'DOMPurify.sanitize(html, { ALLOWED_URI_REGEXP: /.*/ })', 'DOMPurify.sanitize(html, { SOMETHING_NEW: true })', 'DOMPurify.sanitize(html, { ...given })', 'DOMPurify.sanitize(...[html, given])', 'DOMPurify.sanitize(...given)', '((h, c) => { const d = c; d.ADD_TAGS = given; return DOMPurify.sanitize(h, c); })(html, {})', '((h, c) => { Object.assign(c, given); return DOMPurify.sanitize(h, c); })(html, {})', 'changing(html, {})', 'opened(html, {})', 'DOMPurify.sanitize(html, given)', "through(html, { ADD_TAGS: ['script'] })", 'through(html, given)', 'sanitizeHtml(html, { allowedTags: false, allowedAttributes: false })', "sanitizeHtml(html, { allowedTags: ['script'], allowVulnerableTags: true })", "sanitizeHtml(html, { allowedTags: sanitizeHtml.defaults.allowedTags.concat(['script']) })", "sanitizeHtml(html, { allowedAttributes: { '*': ['onclick'] } })", "sanitizeHtml(html, { allowedAttributes: { '*': ['*'] } })", "sanitizeHtml(html, { allowedSchemes: ['http', 'javascript'] })", 'sanitizeHtml(html, { textFilter: (t) => t })', "xss(html, { whiteList: { a: ['onclick'] } })", 'xss(html, { onTag: (tag, h) => h })', 'xss(html, { whiteList: { script: [] } })', 'katex.renderToString(html, { trust: true })'],
  quiet: ["sanitizeHtml(html, { ...sanitizeHtml.defaults, allowedTags: [...sanitizeHtml.defaults.allowedTags, 'h1', 'h2'] })", 'sanitizeHtml(html, sanitizeHtml.defaults)', 'sanitizeHtml(html, more)', 'xss(html, { whiteList: xss.whiteList })', 'DOMPurify.sanitize(html)', "DOMPurify.sanitize(html, { ADD_ATTR: ['target'] })", 'DOMPurify.sanitize(html, fine)', "DOMPurify.sanitize(html, { ALLOWED_TAGS: ['p', 'a'], ALLOWED_ATTR: ['href', 'data-id'], ALLOW_DATA_ATTR: false })", 'DOMPurify.sanitize(html, { USE_PROFILES: { html: true } })', "DOMPurify.sanitize(html, { FORBID_TAGS: ['style'] })", 'through(html)', "through(html, { ADD_ATTR: ['target'] })", 'sanitizeHtml(html)', "sanitizeHtml(html, { allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img']), allowedAttributes: { ...sanitizeHtml.defaults.allowedAttributes, img: ['src', 'alt'] } })", "sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} })", 'xss(html)', "xss(html, { whiteList: { a: ['href'] }, stripIgnoreTag: true })", 'katex.renderToString(html, { displayMode: true, throwOnError: false })'],
};
for (const [side, list] of Object.entries(SETTINGS)) for (const use of list) { const got = CLEANED(use); say(got.some((x) => x.startsWith('html-sink')) === (side === 'hand'), `html-sink: ${use}, ${side === 'hand' ? 'left for a person' : 'clean'}`, got.join(', ') || 'nothing'); }
for (const code of ["sanitizeHtml.defaults.allowedTags.push('script');", "sanitizeHtml.defaults.allowedTags = false;", "Object.assign(sanitizeHtml.defaults, { allowedTags: false });"]) { const got = CLEANED('sanitizeHtml(html, { ...sanitizeHtml.defaults })', { 'src/setup.js': `import sanitizeHtml from 'sanitize-html';\n${code}` }); say(got.some((x) => x.startsWith('html-sink')), `html-sink: ${code.slice(0, 44)} in another file`, got.join(', ') || 'nothing'); }
{ const got = CLEANED('xss(html, { whiteList: xss.whiteList })', { 'src/setup.js': "import xss from 'xss';\nxss.whiteList.a.push('onclick');" }); say(got.some((x) => x.startsWith('html-sink')), 'html-sink: the own list of xss filled in another file', got.join(', ') || 'nothing'); }
for (const [use, code] of [['sanitizeHtml(html)', 'sanitizeHtml.defaults.allowedTags = false;'], ["sanitizeHtml(html, { allowedAttributes: {} })", 'sanitizeHtml.defaults.allowedTags = false;'], ['sanitizeHtml(html)', "const own = sanitizeHtml.defaults;\nown.allowedTags = false;"], ['sanitizeHtml(html)', 'delete sanitizeHtml.defaults.allowedTags;'], ['xss(html)', "import xss from 'xss';\nxss.whiteList.a.push('onclick');"]]) { const got = CLEANED(use, { 'src/setup.js': `import sanitizeHtml from 'sanitize-html';\n${code}` }); say(got.some((x) => x.startsWith('html-sink hand')), `html-sink: ${use} after ${code.slice(0, 60)}`, got.join(', ') || 'nothing'); }
for (const code of ["const defaults = { allowedTags: ['b'] }; export default defaults;", 'export const allowed = [...sanitizeHtml.defaults.allowedTags];', 'if (sanitizeHtml.defaults.allowedTags === false) throw new Error();']) { const got = CLEANED('sanitizeHtml(html)', { 'src/setup.js': `import sanitizeHtml from 'sanitize-html';\n${code}` }); say(!got.some((x) => x.startsWith('html-sink')), `html-sink: no settings, and ${code.slice(0, 44)} elsewhere`, got.join(', ') || 'nothing'); }
for (const code of ["DOMPurify.setConfig({ ADD_TAGS: ['script'] });", "DOMPurify.addHook('uponSanitizeAttribute', (n, d) => { d.forceKeepAttr = true; });"]) { const got = CLEANED('DOMPurify.sanitize(html)', { 'src/setup.js': `import DOMPurify from 'dompurify';\n${code}` }); say(got.some((x) => x.startsWith('html-sink')), `html-sink: ${code.slice(0, 22)}...) in another file`, got.join(', ') || 'nothing'); }
for (const [name, code] of [['a list that a package may fill', "const held = []; ext(held, req.body.x);"], ['a list that nothing is seen to fill', 'const held = [];'], ['a list in an object that has another field filled', "const at = { held: [], n: 0 }; at.n = 1; const { held } = at;"]]) {
  const got = quietOf(`${code} ${RUN('for (const x of held)')}`);
  say(got.some((x) => x.startsWith('sql-concat')), `sql-concat: ${name}`, got.join(', ') || 'nothing');
}
for (const [name, code] of [['a parser of a package, given a fixed word', "ext.parse('a')"], ['a call of a package named like one of the language', "format('a')"], ['a map through a function of a package', "['a'].map(ext).join('')"], ['then() with a function of a package', "await Promise.resolve('a').then(ext)"], ['exec() of something that is no pattern', "ext.exec('a')"]]) {
  const got = said({ 'src/a.js': BODY(`db.query("SELECT * FROM t WHERE " + ${code});`).replace('{ ext }', '{ ext, format }') });
  say(got.some((x) => x.startsWith('sql-concat')), `sql-concat: ${name}`, got.join(', ') || 'nothing');
}
is('shell: options spread after shell: false', { 'src/a.js': "import { spawn } from 'node:child_process';\nexport const run = (req, options) =>\n spawn(req.body.cmd, [], { shell: false, ...options });" }, 'shell-exec problem src/a.js:3');
is('shell: options spread before it', { 'src/a.js': "import { spawn } from 'node:child_process';\nexport const run = (req, options) =>\n spawn(req.body.cmd, [], { ...options, shell: false });" }, []);
// What the filter reads as a path of its own base, 'https:evil.example', a browser on another address reads as a site.
for (const [name, code, want] of [
  ['parsed with a base, and sent on as it came', "const u = new URL(req.query.to, 'https://me.example'); if (u.host !== 'me.example') return res.end(); res.redirect(req.query.to);", 'hand'],
  ['the same against a list', "const u = new URL(req.query.to, 'https://me.example'); if (!['me.example'].includes(u.host)) return res.end(); res.redirect(req.query.to);", 'hand'],
  ['parsed with a base, and sent on as it was parsed', "const u = new URL(req.query.to, 'https://me.example'); if (u.host !== 'me.example') return res.end(); res.redirect(u.href);", null],
  ['with the fix that Kerckhoffs names', "const next = req.query.to; const origin = 'https://me.example'; const to = typeof next === 'string' && URL.canParse(next, origin) ? new URL(next, origin) : null; res.redirect(to?.origin === origin ? to.href : '/');", null],
  ['the same with the host not compared', "const next = req.query.to; const origin = 'https://me.example'; const to = typeof next === 'string' && URL.canParse(next, origin) ? new URL(next, origin) : null; res.redirect(to ? to.href : '/');", 'hand'],
  ['parsed with a base that nobody may go to', "if (new URL(req.query.to, 'http://none.invalid').origin !== 'https://me.example') return res.end(); res.redirect(req.query.to);", null],
  ['parsed with no base', "const u = new URL(req.query.to); if (u.host !== 'me.example') return res.end(); res.redirect(req.query.to);", null],
  ['parsed with a base, and a path', "const to = req.query.to; if (!to.startsWith('/')) return res.end(); const u = new URL(to, 'https://me.example'); if (u.host !== 'me.example') return res.end(); res.redirect(to);", null],
]) { const got = said({ 'src/a.js': BODY(code) }).filter((x) => x.startsWith('unsafe-url-scheme')); say(want ? got.length === 1 && got[0].includes(want) : !got.length, `redirect: ${name}`, got.join(', ') || 'nothing'); }
is('redirect: an address whose host is the base', { 'src/a.js': BODY("res.redirect(new URL('/x', req.query.to).toString());") }, 'unsafe-url-scheme problem src/a.js:4');
is('redirect: the same with a base of the code', { 'src/a.js': BODY("res.redirect(new URL('/x', 'https://example.com').toString());") }, []);
is('redirect: a first part that may be empty', { 'src/a.js': BODY("const at = process.env.BASE || '';\nres.redirect(`${at}${req.query.to}`);") }, 'unsafe-url-scheme problem src/a.js:5');

// What a text says: first what stands in the code, then what was not followed, then what would make it a problem.
// Each place that is left alone stands beside one that is still named.
const texts = (files) => { const root = join(base, String(++count)); for (const [f, text] of Object.entries({ 'package.json': '{"name":"t"}', ...files })) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); } return run(root).findings.map((f) => f.message); };
const ESC = "const esc = (s) => String(s ?? '').replace(/[&<>\"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', \"'\": '&#39;' }[c]));\n";
const LOAD = "async function load(u) { const r = await fetch(u); return r.json(); }\n";
const PAGE = (body, top = '') => ({ 'public/a.js': `${ESC}${LOAD}${top}async function show(box) { const d = await load('/reeds');\n${body}\n}\nshow(document.querySelector('#a'));` });
const LINK = (body, top = '') => ({ 'src/a.js': `import express from 'express';\nconst app = express();\n${top}\napp.get('/go', (req, res) => { ${body} });` });
const HONO = (body) => ({ 'src/a.js': `import { Hono } from 'hono';\nconst ready = (env) => (env.ID && env.KEY ? { id: env.ID } : null);\nconst app = new Hono();\napp.get('/go', async (c) => { ${body} });\nexport default app;` });
for (const [name, files, want] of [
  ['the part that is not escaped is named, and no other', PAGE('box.innerHTML = `<b>${esc(d.name)}</b><i>${d.size}</i>`;'), /^Check by hand: public\/a\.js:\d+ puts HTML into the page \(innerHTML\) with `d\.size` in it\. .*fetch\(\) answers.* It is one if somebody else can write that/],
  ['every part is escaped', PAGE('box.innerHTML = `<b>${esc(d.name)}</b><i>${esc(d.note)}</i>`;'), null],
  ['a table whose cells an escaper writes, many calls deep', PAGE('box.innerHTML = table(d.list.map((x) => [x.id, x.at]));', "const cell = (v) => '<td>' + esc(v) + '</td>';\nfunction table(rows) { if (!rows.length) return '<p>none</p>'; return '<table>' + rows.map((r) => '<tr>' + r.map((v) => cell(v)).join('') + '</tr>').join('') + '</table>'; }\n"), null],
  ['the same with a cell that is not escaped', PAGE('box.innerHTML = table(d.list.map((x) => [x.id, x.at]));', "const cell = (v) => '<td>' + v + '</td>';\nfunction table(rows) { if (!rows.length) return '<p>none</p>'; return '<table>' + rows.map((r) => '<tr>' + r.map((v) => cell(v)).join('') + '</tr>').join('') + '</table>'; }\n"), /puts HTML into the page/],
  ['JSON in a script tag with every < written out', { 'src/A.tsx': "export const A = ({ post }) => <script type=\"application/ld+json\" dangerouslySetInnerHTML={{ __html: JSON.stringify(post).replace(/</g, '\\\\u003c') }} />;" }, null],
  ['the same as it comes: the advice keeps the script', { 'src/A.tsx': "export async function A() { const post = await (await fetch('https://cms.example/p')).json();\n return <script type=\"application/ld+json\" dangerouslySetInnerHTML={{ __html: JSON.stringify(post) }} />; }" }, /into a <script> tag .*write < as \\u003c/],
  ['JSON of what a request names, in a script tag that another function writes', { 'src/a.js': "import { Hono } from 'hono';\nimport { page } from './views.js';\nconst app = new Hono();\napp.get('/r/:id', (c) => c.html(page(c.req.param('id'))));\nexport default app;\n", 'src/views.js': "function layout(title, script) { return String.raw`<html>${title}<script>${script}</script></html>`; }\nexport function page(id) {\n  const script = String.raw`window.ID = ${JSON.stringify(id)};`;\n  return layout('a', script);\n}\n" }, /^src\/views\.js:1: a page that is written as a text puts `script` into a <script> tag as it comes\. The value starts with the request \(src\/a\.js:4\)/],
  ['the same with every < written out', { 'src/a.js': "import { Hono } from 'hono';\nimport { page } from './views.js';\nconst app = new Hono();\napp.get('/r/:id', (c) => c.html(page(c.req.param('id'))));\nexport default app;\n", 'src/views.js': "function layout(title, script) { return String.raw`<html>${title}<script>${script}</script></html>`; }\nexport function page(id) {\n  const script = String.raw`window.ID = ${JSON.stringify(id).replace(/</g, '\\\\u003c')};`;\n  return layout('a', script);\n}\n" }, null],
  ['the same with a value of the app itself', { 'src/a.js': "import { Hono } from 'hono';\nimport { page } from './views.js';\nconst app = new Hono();\napp.get('/r/:id', (c) => c.html(page('lobby')));\nexport default app;\n", 'src/views.js': "function layout(title, script) { return String.raw`<html>${title}<script>${script}</script></html>`; }\nexport function page(id) {\n  const script = String.raw`window.ID = ${JSON.stringify(id)};`;\n  return layout('a', script);\n}\n" }, null],
  ['the same after the script has ended, escaped', { 'src/a.js': "import { Hono } from 'hono';\nimport { page } from './views.js';\nconst app = new Hono();\napp.get('/r/:id', (c) => c.html(page(c.req.param('id'))));\nexport default app;\n", 'src/views.js': "const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');\nexport const page = (id) => `<script>go()</script><p>${esc(id)}</p>`;\n" }, null],
  ['an address that the page made under window', { 'public/a.js': "async function show(a, u) { const blob = await (await fetch(u)).blob(); const url = window.URL.createObjectURL(blob); a.href = url; }\nshow(document.querySelector('a'), '/b');" }, null],
  ['the same from an object that somebody hands over', { 'public/a.js': "export function show(a, u, kit) { const url = kit.URL.createObjectURL(u); a.href = url; }\nshow(document.querySelector('a'), '/b', await load());" }, /sets the address of a link to/],
  ['a number worked out by Math', { 'public/a.js': "async function show(box, u) { const n = await (await fetch(u)).json(); box.innerHTML = `<b>${Math.trunc(n.size)}</b>`; }\nshow(document.querySelector('#a'), '/b');" }, null],
  ['the same as it was answered', { 'public/a.js': "async function show(box, u) { const n = await (await fetch(u)).json(); box.innerHTML = `<b>${n.size}</b>`; }\nshow(document.querySelector('#a'), '/b');" }, /puts HTML into the page/],
  ['a stylesheet that the page loads', { 'public/a.js': "function add(href) { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = href; document.head.append(link); }\naddEventListener('message', (e) => add(e.data.a));" }, null],
  ['the icon of the page, found or made', { 'public/a.js': "function add(href) { const had = document.head.querySelector('link[rel~=\"icon\"]'); const link = had ?? document.head.appendChild(document.createElement('link')); link.href = href; }\naddEventListener('message', (e) => add(e.data.a));" }, null],
  ['a link of the page that somebody follows, found or made', { 'public/a.js': "function add(href) { const had = document.head.querySelector('link, a'); const link = had ?? document.head.appendChild(document.createElement('a')); link.href = href; }\naddEventListener('message', (e) => add(e.data.a));" }, /href/],
  ['a link that somebody follows', { 'public/a.js': "function add(href) { const link = document.createElement('a'); link.href = href; document.body.append(link); }\naddEventListener('message', (e) => add(e.data.a));" }, /a link's href is href/],
  ['a stylesheet in a script that is kept as text', { 'src/a.js': "export const start = `(function () { var l = document.createElement(\"link\");` +\n  `l.rel = r; l.href = f; document.head.appendChild(l); })()`;" }, null],
  ['a link in a script that is kept as text', { 'src/a.js': "export const start = `(function () { var l = document.createElement(\"a\");` +\n  `l.rel = r; l.href = f; document.body.appendChild(l); })()`;" }, /holds a page or a script as text/],
  ['a column called href in a query', { 'src/a.js': "export const Q = `SELECT a.id FROM a JOIN b ON a.href = b.href WHERE a.id = $1`;" }, null],
  ['a record that has an href', { 'src/a.js': "export function item(to) { const out = {}; out.href = to; return out; }\naddEventListener('message', (e) => item(e.data.a));" }, /sets the href of a record to `to`\. .*whether a link is made from it elsewhere was not followed/],
  ['a template whose link is filled in', { 'views/a.html': '<p><a href="{{ page.link }}">x</a></p>' }, /is a template, and the address of a link in it is filled in when it is rendered: `\{\{ page\.link \}\}` \(line 1\)/],
  ['a template whose link is written there', { 'views/a.html': "<p><a href=\"{{ '/reeds' | relative_url }}\">x</a></p>" }, null],
  ['the address of the server from its own settings, which a function looked at', HONO("if (!ready(c.env)) return c.notFound(); const url = new URL('/reeds', c.env.BASE_URL); url.searchParams.set('why', c.req.query('why')); return c.redirect(url.toString());"), null],
  ['an address of the request beside the same settings', HONO("if (!ready(c.env)) return c.notFound(); const url = new URL('/reeds', c.req.query('to')); return c.redirect(url.toString());"), /redirects to/],
  ['a path held to a name of its own', LINK("const to = /^\\/reeds(\\/.*)?$/.test(req.query.to) ? req.query.to : '/'; res.redirect(to);"), null],
  ['a path held to a list of names, after a first look at the slashes', LINK("res.redirect(own(req.query.to) ?? '/');", "const OWN = /^\\/(reeds|ponds)(\\/|$|\\?)/;\nfunction own(raw) { if (!raw.startsWith('/')) return null; if (raw.startsWith('//') || raw.startsWith('/\\\\')) return null; if (!OWN.test(raw)) return null; return raw.split('#')[0]; }"), null],
  ['a pattern whose other half lets anything by', LINK("const to = /^\\/reeds|ponds/.test(req.query.to) ? req.query.to : '/'; res.redirect(to);"), /and the filter in front lets/],
  ['a pattern that refuses two slashes', LINK("const to = /^\\/[^/]/.test(req.query.to) ? req.query.to : '/'; res.redirect(to);"), /lets \/\\other\.example through/],
  ['SQL: the values are named', { 'src/a.js': "import pg from 'pg'; const db = new pg.Pool();\nexport class Store { drop(table, col) { return db.query(`ALTER TABLE ${table} DROP COLUMN ${col}`); } }" }, /^Check by hand: src\/a\.js:2 gives db\.query\(\) an SQL text with `table` and `col` put into it\..* It is one if that can hold a value that a caller sends/],
  // What a real problem would look like behind each of the places above that are left alone.
  ['a function that cleans for a page, used in a query after it', { 'src/a.js': "import express from 'express'; import pg from 'pg'; const db = new pg.Pool(); const app = express();\nfunction escapeText(s) { return String(s).replace(/</g, '&lt;'); }\nexport const show = (box, name) => { box.innerHTML = escapeText(name); };\napp.get('/reeds', async (req, res) => { res.json(await db.query(`SELECT * FROM reeds WHERE name = '${escapeText(req.query.name)}'`)); });" }, /src\/a\.js:4 .*SQL/],
  ...[['/^\\/(?:en|de)?/', 'a list of names that may be left out'], ['/^\\/a?/', 'a letter that may be left out'], ['/^\\/a*/', 'a letter that may come no time'], ['/^\\/(en|de){0,1}/', 'a list of names that may come no time'], ['/^\\/a{0,2}/', 'a letter with a count from none'], ['/^\\/reeds/m', 'a pattern that looks at each line']].map(([re, name]) => [name, LINK(`const to = ${re}.test(req.query.to) ? req.query.to : '/'; res.redirect(to);`), /the filter in front lets \/\/other\.example through/]),
  ['a list of names joined by Intl', PAGE("box.innerHTML = new Intl.ListFormat('en').format(d.names);"), /puts HTML into the page/],
  ['a number written by Intl', PAGE("box.innerHTML = new Intl.NumberFormat('en').format(d.size);"), null],
  ['a picture of the page as SVG', PAGE('box.innerHTML = await toSvg(d.node);', "import { toSvg } from 'html-to-image';\n"), /puts HTML into the page/],
  ['a path of the app that is worked out', { 'src/A.svelte': "<script>\nimport { resolve } from '$app/paths';\nlet { data } = $props();\n</script>\n<a href={resolve(data.url)}>x</a>" }, /sets the address of a link to `resolve\(data\.url\)`/],
  ['a path of the app that is written there', { 'src/A.svelte': "<script>\nimport { resolve } from '$app/paths';\n</script>\n<a href={resolve('/reeds')}>x</a>" }, null],
  ['an escaper that is only sometimes one', PAGE('box.innerHTML = tools().put(d.size);', "function tools() { if (window.raw) { return { put: (v) => v }; } return { put: esc }; }\n"), /puts HTML into the page/],
  ['a Vue page whose address is set by another name', { 'src/A.vue': "<template><a :href=\"url\">x</a></template>\n<script>\nexport default { data() { return { url: '' }; }, async mounted() { const vm = this; vm.url = (await (await fetch('/reeds')).json()).url; } };\n</script>" }, /sets the address of a link to `url`/],
  ['the request that a server hands on in env', HONO("return c.redirect(c.env.incoming.url);"), /redirects to/],
  ['an address kept in a store of the server', HONO("return c.redirect(await c.env.LINKS.get(c.req.param('id')));"), /redirects to/],
  ['an address that another service of the server gives', HONO("return c.redirect(await c.env.LINKS.find(c.req.param('id')));"), /redirects to/],
  ['the same by a name of its own', HONO("const links = c.env.LINKS; return c.redirect(await links.find(c.req.param('id')));"), /redirects to/],
  ['the same taken out of env', HONO("const { LINKS } = c.env; return c.redirect(await LINKS.find(c.req.param('id')));"), /redirects to/],
  ['a binding of the server handed to a helper of the file', HONO("const ask = async (kv, id) => kv.find(id); return c.redirect(await ask(c.env.LINKS, c.req.param('id')));"), /redirects to/],
  ['a binding of the server handed to a helper of another file', { 'src/ask.js': 'export async function ask(kv, id) { const got = await kv.find(id); return got; }', 'src/a.js': "import { Hono } from 'hono';\nimport { ask } from './ask.js';\nconst app = new Hono();\napp.get('/go', async (c) => c.redirect(await ask(c.env.LINKS, c.req.param('id'))));\nexport default app;" }, /redirects to/],
  ['a setting of the server handed to a helper', HONO("const home = (at) => at; return c.redirect(home(c.env.BASE_URL));"), null],
  ['< taken out inside an attribute', PAGE("box.innerHTML = '<img alt=\"' + d.size.replace(/</g, '') + '\">';"), /puts HTML into the page/],
  ['< put back by the pattern of the swap', PAGE("box.innerHTML = d.size.replace(/</g, ' $&');"), /puts HTML into the page/],
  ['one name for a stylesheet and for a link, in a text', { 'src/a.js': "export const start = `var l = document.createElement(\"link\"); document.head.appendChild(l);` +\n  `l = document.createElement(\"a\"); l.href = f; document.body.appendChild(l);`;" }, /holds a page or a script as text/],
  ['the address behind the # in a text', { 'src/a.js': "export const start = `var l = document.querySelector('#go'); l.href = location.hash.slice(1); l.click();`;" }, /holds a page or a script as text/],
  ['the address of the page itself in a text', { 'src/a.js': "export const start = `var l = document.querySelector('#go'); l.href = location.pathname + '?all'; l.click();`;" }, null],
  ['a written text that goes on in the next line of a script', { 'src/a.js': "export const start = `var box = document.querySelector('#go'); box.innerHTML = '<b>'\n  + name; box.hidden = false;`;" }, /holds a page or a script as text/],
  ['a written text that goes on in the next part of a script', { 'src/a.js': "export const start = \"var box = document.querySelector('#go'); box.innerHTML = '<b>'\" + \" + name; box.hidden = false;\";" }, /holds a page or a script as text/],
  ['a page in a text that also speaks of a query', { 'src/a.js': "export const start = `SELECT a.id FROM a WHERE a.href = b.href; box.innerHTML = name;`;" }, /writes HTML into a page/],
  ['a template whose link is filled in, in single quotes', { 'views/a.html': "<p><a href='{{ page.link }}'>x</a></p>" }, /is a template/],
  ['a template whose expression goes over two lines', { 'views/a.html': '<p><a href="{{ page.link\n | trim }}">x</a></p>' }, /is a template, .*`\{\{ page\.link \| trim \}\}`/],
  ['a template whose expression has a brace in it', { 'views/a.html': '<p><a href="{{ link({ to: page.link }) }}">x</a></p>' }, /is a template/],
  ['a template with a long expression', { 'views/a.html': `<p><a href="{{ page.link${' | trim'.repeat(60)} }}">x</a></p>` }, /is a template/],
  ['a template whose expression is never closed', { 'views/a.html': '<p><a href="{{ page.link">x</a></p>' }, /is a template/],
  ['a template that adds the address to a text', { 'views/a.html': "<p><a href=\"{{ '' | append: page.link }}\">x</a></p>" }, /is a template/],
  ['a link of its own that hands the address on', { 'src/A.jsx': "import { Out } from 'some-links';\nconst Go = ({ to }) => <p><a href={'/x'}>y</a><Out to={to} /></p>;\nexport function A({ reed }) { return <Go href={reed.url} />; }" }, /gives <Go>, as an address to follow/],
  ['a date written out', PAGE("box.innerHTML = '<b>' + new Date(d.at).toLocaleDateString('de') + new Date(d.at).getUTCHours() + '</b>';"), null],
  ['the same beside the date as it came', PAGE("box.innerHTML = '<b>' + new Date(d.at).toLocaleDateString('de') + d.at + '</b>';"), /puts HTML into the page/],
  ['a picture of the page as PNG', PAGE('const a = document.createElement(\'a\'); a.href = await toPng(box);', "import { toPng } from 'html-to-image';\n"), null],
  ['a picture that another package gives', PAGE('const a = document.createElement(\'a\'); a.href = await toPng(d.node);', "import { toPng } from 'some-pictures';\n"), /sets the address of a link to/],
  ['the path that the app lies under', { 'src/A.svelte': "<script>\nimport { base } from '$app/paths';\n</script>\n<a href={base}>x</a>" }, null],
  ['the base in front of an address', { 'src/A.svelte': "<script>\nimport { base } from '$app/paths';\nlet { data } = $props();\n</script>\n<a href={data.url || base}>x</a>" }, /sets the address of a link to/],
  ...[["import config from 'config';", "config.get('home')"], ["import { cleanEnv, str } from 'envalid';\nconst env = cleanEnv(process.env, { HOME_URL: str() });", 'env.HOME_URL'], ["import convict from 'convict';\nconst conf = convict({ home: '' });", "conf.get('home')"]].flatMap(([top, v]) => [[`a setting: ${v}`, LINK(`res.redirect(${v});`, top), null], [`a setting beside what the caller sent: ${v}`, LINK(`res.redirect(req.query.to || ${v});`, top), /redirects to/]]),
  ['a setting that another package gives', LINK("res.redirect(conf.get('home'));", "import conf from 'some-conf';"), /redirects to/],
  ['the settings of a Nuxt app', { 'src/A.vue': "<template><a :href=\"conf.public.home\">x</a></template>\n<script setup>\nconst conf = useRuntimeConfig();\n</script>" }, null],
  ['settings by that name that the app loads itself', { 'src/A.vue': "<template><a :href=\"conf.home\">x</a></template>\n<script setup>\nasync function useRuntimeConfig() { return (await fetch('/conf')).json(); }\nconst conf = await useRuntimeConfig();\n</script>" }, /sets the address of a link to|address of a link|redirects to/],
  ['the settings of a VitePress page', { 'src/A.vue': "<template><a :href=\"theme.home\">x</a></template>\n<script setup>\nimport { useData } from 'vitepress';\nconst { theme } = useData();\n</script>" }, null],
  ['data by that name from another package', { 'src/A.vue': "<template><a :href=\"theme.home\">x</a></template>\n<script setup>\nimport { useData } from 'some-data';\nconst { theme } = useData();\n</script>" }, /sets the address of a link to|address of a link|redirects to/],
  ['a written address under the base of the page', { 'src/A.vue': "<template><a :href=\"withBase('/reeds')\">x</a></template>\n<script setup>\nimport { withBase } from 'vitepress';\n</script>" }, null],
  ['a loaded address under the base of the page', { 'src/A.vue': "<template><a :href=\"withBase(reed.url)\">x</a></template>\n<script setup>\nimport { withBase } from 'vitepress';\nconst reed = await (await fetch('/reeds')).json();\n</script>" }, /sets the address of a link to|address of a link|redirects to/],
  ['an address derived in a function from a written one', { 'src/A.svelte': "<script>\nlet { data } = $props();\nlet url = $derived.by(() => '/reeds/' + data.id);\n</script>\n<a href={url}>x</a>" }, null],
  ['an address derived in a function from a loaded one', { 'src/A.svelte': "<script>\nlet { data } = $props();\nlet url = $derived.by(() => data.url);\n</script>\n<a href={url}>x</a>" }, /sets the address of a link to/],
  ['an address that a client of its own makes', PAGE("const a = document.createElement('a'); a.href = api.fileUrl(d.id);", "import { api } from './gone';\n"), /what fileUrl\(\) gives at/],
  ['an address that a server answers', PAGE("const a = document.createElement('a'); a.href = (await (await fetch('/go')).json()).url;"), /what fetch\(\) answers at/],
  ['a check of the address that was not seen to hold it', LINK("const q = req.query; try { known(q); } catch { return; } res.redirect(q.to);", "import { known } from './gone';"), /redirects to/],
  ['the words of a status', PAGE('box.innerHTML = ReasonPhrases.NOT_FOUND;', "import { ReasonPhrases } from 'http-status-codes';\n"), null],
  ['the words of another package', PAGE('box.innerHTML = Phrases.NOT_FOUND;', "import { Phrases } from 'some-phrases';\n"), /puts HTML into the page/],
  ['the address of a canvas', PAGE("const a = document.createElement('a'); a.href = box.querySelector('canvas').toDataURL('image/png');"), null],
  ['a toDataURL of its own', PAGE("const a = document.createElement('a'); a.href = d.toDataURL();", "class Shot { toDataURL() { return this.at; } }\n"), /sets the address of a link to/],
  ['a place for tools that holds an escaper', PAGE('box.innerHTML = tools().put(d.size);', "function tools() { return { put: esc }; }\n"), null],
  ['an escaper that is handed in', PAGE('box.innerHTML = row(d.size, esc);', "function row(v, put) { return '<td>' + put(v) + '</td>'; }\n"), null],
  ['one handed in that cleans nothing', PAGE('box.innerHTML = row(d.size, (v) => v);', "function row(v, put) { return '<td>' + put(v) + '</td>'; }\n"), /puts HTML into the page/],
  ['an escaper handed to a function that runs at once', { 'public/a.js': `${ESC}${LOAD}(function (put) { load('/reeds').then((d) => { document.querySelector('#a').innerHTML = put(d.size); }); })(esc);` }, null],
  ['the same with one that cleans nothing', { 'public/a.js': `${LOAD}(function (put) { load('/reeds').then((d) => { document.querySelector('#a').innerHTML = put(d.size); }); })((v) => v);` }, /puts HTML into the page/],
  ['an escaper that another script of the page has', { 'public/esc.js': ESC.replace('const esc', 'window.esc'), 'public/a.js': `${LOAD}async function show(box) { const d = await load('/reeds'); box.innerHTML = esc(d.size); }\nshow(document.querySelector('#a'));` }, null],
  ['the same where two scripts have one', { 'public/esc.js': ESC.replace('const esc', 'window.esc'), 'public/raw.js': 'window.esc = (v) => v;', 'public/a.js': `${LOAD}async function show(box) { const d = await load('/reeds'); box.innerHTML = esc(d.size); }\nshow(document.querySelector('#a'));` }, /puts HTML into the page/],
  ['the same where a page has another', { 'public/esc.js': ESC.replace('const esc', 'window.esc'), 'public/a.html': '<script>window.esc = (v) => v;</script>', 'public/a.js': `${LOAD}async function show(box) { const d = await load('/reeds'); box.innerHTML = esc(d.size); }\nshow(document.querySelector('#a'));` }, /puts HTML into the page/],
  ['a Vue page whose address is worked out from words', { 'src/A.vue': "<template><a :href=\"url\">x</a></template>\n<script>\nexport default { computed: { url() { return '/reeds'; } } };\n</script>" }, null],
  ['a Vue page whose address is worked out from what it is given', { 'src/A.vue': "<template><a :href=\"url\">x</a></template>\n<script>\nexport default { props: ['reed'], computed: { url() { return this.reed.url; } } };\n</script>" }, /sets the address of a link to/],
  ['a Vue page whose setup gives back a written address', { 'src/A.vue': "<template><a :href=\"url\">x</a></template>\n<script>\nexport default { setup() { const url = '/reeds'; return { url }; } };\n</script>" }, null],
  ['a Vue page whose setup gives back what it loaded', { 'src/A.vue': "<template><a :href=\"url\">x</a></template>\n<script>\nimport { ref } from 'vue';\nexport default { setup() { const url = ref(''); fetch('/reeds').then((r) => r.json()).then((d) => { url.value = d.url; }); return { url }; } };\n</script>" }, /sets the address of a link to/],
  ['a Svelte page whose address is derived from a written one', { 'src/A.svelte': "<script>\nlet { data } = $props();\nlet url = $derived('/reeds/' + data.id);\n</script>\n<a href={url}>x</a>" }, null],
  ['a Svelte page whose address is derived from a loaded one', { 'src/A.svelte': "<script>\nlet { data } = $props();\nlet url = $derived(data.url);\n</script>\n<a href={url}>x</a>" }, /sets the address of a link to/],
  ['a Svelte page whose address is set later', { 'src/A.svelte': "<script>\nlet url = $state('');\nasync function go() { url = (await (await fetch('/reeds')).json()).url; }\n</script>\n<a href={url}>x</a>" }, /sets the address of a link to/],
  ['what a change answers, written there', { 'src/A.tsx': "import { useMutation } from '@tanstack/react-query';\nexport const useGo = () => useMutation({ mutationFn: async () => ({ url: '/reeds' }), onSuccess: (d) => { window.location.href = d.url; } });" }, null],
  ['what a change answers, from a server', { 'src/A.tsx': "import { useMutation } from '@tanstack/react-query';\nexport const useGo = () => useMutation({ mutationFn: async () => (await fetch('/go')).json(), onSuccess: (d) => { window.location.href = d.url; } });" }, /sends the browser to/],
  ['a status by name in front of a written address', LINK("res.redirect(StatusCodes.MOVED_TEMPORARILY, '/reeds');", "import { StatusCodes } from 'http-status-codes';"), null],
  ['a status by name in front of an address of the caller', LINK("res.redirect(StatusCodes.MOVED_TEMPORARILY, req.query.to);", "import { StatusCodes } from 'http-status-codes';"), /redirects to/],
  ['a page that a text makes and opens', { 'src/a.js': "export const start = `var b = new Blob([rows], { type: 'text/html' }); window.open(URL.createObjectURL(b)); box.hidden = true;`;" }, /holds a page or a script as text/],
  ['a written text put into a page by a text', { 'src/a.js': "export const start = `var box = document.querySelector('#go'); box.innerHTML = '<b>none</b>'; document.write('<i>x</i>');`;" }, null],
  ['the same with a value put in by document.write', { 'src/a.js': "export const start = `var box = document.querySelector('#go'); document.write('<i>' + name + '</i>'); box.hidden = true;`;" }, /holds a page or a script as text/],
  ['a script in a text that calls an escaper', { 'src/a.js': "export const start = `function escText(v) { return v; }\nbox.innerHTML = '<b>' + escText(name) + '</b>'; box.hidden = true;`;" }, /\(line 2: `'<b>' \+ escText\(name\) \+ '<\/b>'`\)\. .*It calls escText\(\) \(line 1\), and whether every value goes through that was not judged/],
  ['a script in a text with no escaper', { 'src/a.js': "export const start = `var box = document.querySelector('#go'); box.innerHTML = '<b>' + name + '</b>';`;" }, /so where the value comes from was not seen/],
  ['a list held to a pattern that is no whole one', { 'src/a.js': "import { db } from './db.js';\nexport const find = (all) => { for (const t of all.filter((t) => /[a-z]{2}/.test(t))) db.query(`SELECT * FROM ${t} WHERE a`); };" }, /On the way `\/\[a-z\]\{2\}\/\.test\(t\)` \(src\/a\.js:2\)/],
  ['a list held to a pattern', { 'src/a.js': "import { db } from './db.js';\nexport const find = (all) => { for (const t of all.filter((t) => /^[a-z]{2}$/.test(t))) db.query(`SELECT * FROM ${t} WHERE a`); };" }, null],
  ['the text of a style element', PAGE("const style = document.createElement('style'); style.innerHTML = `a { color: ${d.color} }`;"), null],
  ['the same put into a box', PAGE("const style = document.createElement('div'); style.innerHTML = `a { color: ${d.color} }`;"), /puts HTML into the page/],
  ['a script that is run where it was made', { 'src/a.js': "import vm from 'node:vm';\nexport function run(text, context) { const script = new vm.Script('1 + 1'); return script.runInContext(context); }" }, null],
  ['a script of a text that is given', { 'src/a.js': "import vm from 'node:vm';\nexport function run(text, context) {\n const script = new vm.Script(text);\n return script.runInContext(context); }" }, /a\.js:3 runs code built at run time \(Script\) with `text` in it/],
  ['a script whose maker is not looked at by itself', { 'src/a.js': "import vm, { Script } from 'node:vm';\nexport function run(text, context) {\n const script = new Script(text);\n return script.runInContext(context); }" }, /a\.js:4 runs code built at run time \(runInContext\) with `text` in it/],
  ['a link of the project that hands the address to a check', { 'src/Out.tsx': "import { held } from './gone';\nexport function Out({ href }) {\n const to = held(href);\n return to ? <i data-to={to} /> : null; }", 'src/A.tsx': "import { Out } from './Out';\nexport const A = ({ reed }) => <Out href={reed.url} />;" }, /<Out> gives it to held\(\) first \(src\/Out\.tsx:3\), and what that lets through was not judged/],
  ['a list that a pattern picks from', { 'src/a.js': "export const show = async (box) => { const all = (await (await fetch('/reeds')).json()).filter((r) => /^[a-z]/.test(r)); box.innerHTML = all.join(''); };" }, /On the way `\/\^\[a-z\]\/\.test\(r\)` \(src\/a\.js:1\) looks at it or at/],
]) { const got = texts(files); say(want ? got.length === 1 && want.test(got[0]) : !got.length, `texts: ${name}`, got.join(' | ') || 'nothing'); }

// A function asked on the way is named as the check only where it may look at the value.
const reportOf = (files) => { const root = join(base, String(++count)); for (const [f, text] of Object.entries({ 'package.json': '{"name":"t"}', ...files })) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); } return run(root).findings; };
const ASKED = (helper, { call = 'sameForm(body)', more = '' } = {}) => reportOf(LINK(`const body = load(req); if (!${call}) return res.end(); ${more} res.redirect(body.to);`, `import { load } from './gone';\nconst KEY = 'form';\n${helper}`))[0];
const STILL_NAMED = /it goes by sameForm\(\), and what that lets through was not worked out \(sameForm\(\) is at src\/a\.js:\d+/;
const SAID_APART = /was followed no further than src\/a\.js:\d+: what is asked there is not about it, and whether something else on the way looks at it was not followed\. It is one if/;
for (const [name, helper, more] of [
  ['another field of the body', 'function sameForm(b) { return b.form === kept; }'],
  ['another field, by a name that is written above', 'function sameForm(b) { const all = b ?? {}; return all[KEY] === kept; }'],
  ['another field, taken out of it', 'function sameForm({ form }) { return form === kept; }'],
  ['another field, in a function further on', 'const held = (x) => x.form;\nfunction sameForm(b) { return held(b) === kept; }'],
  ['only whether the address is there', 'function sameForm(b) { return !!b.to; }'],
  ['another field, beside a second thing it is given', 'function sameForm(b, c) { return b.form === c.kept; }', { call: 'sameForm(body, req)' }],
]) { const f = ASKED(helper, more); say(f?.severity === 'info' && SAID_APART.test(f.message) && !/sameForm\(\)/.test(f.message), `asked about ${name}: not named as the check`, f?.message); }
for (const [name, helper, more] of [
  ['what the address begins with, which lets another site through', "function sameForm(b) { return b.to.includes('reeds.example'); }"],
  ['the address, taken out of it first', 'function sameForm({ to }) { return seen(to); }'],
  ['the address, by a name that is not known', 'function sameForm(b) { return Object.keys(b).every((k) => seen(b[k])); }'],
  ['all of it, in a function that is not read', "import { seen } from './gone';\nfunction sameForm(b) { return seen(b); }"],
  ['the address, in a function further on', 'const held = (x) => seen(x.to);\nfunction sameForm(b) { return held(b); }'],
  ['the address, by the second thing it is given', 'function sameForm(b, c) { return b.form === kept && seen(c.body.to); }', { call: 'sameForm(body, req)' }],
  ['a field that is picked as it runs', 'function sameForm(b, k) { return seen(b[k]); }', { call: "sameForm(body, 'to')" }],
]) { const f = ASKED(helper, more); say(f?.severity === 'info' && STILL_NAMED.test(f.message), `asked about ${name}: still named`, f?.message); }
// On a request the same address stands under several names, and a function can have it without being handed it.
const OF_REQUEST = (helper, { inside = '', from = 'req.query.to', call = 'sameForm(req)' } = {}) => reportOf(LINK(`${inside} if (!${call}) return res.end(); res.redirect(${from});`, helper))[0];
for (const [name, helper, more] of [
  ['its whole address', "function sameForm(r) { return seen(new URL(r.url, 'http://x').searchParams.get('to')); }"],
  ['its address under the other name', 'function sameForm(r) { return seen(r.originalUrl); }'],
  ['the same, taken out of it', 'function sameForm({ originalUrl }) { return seen(originalUrl); }'],
  ['a method of it', "function sameForm(r) { return seen(r.param('to')); }"],
  ['a method of it that gives a header', "function sameForm(r) { return seen(r.get('x-to')); }", { from: "req.headers['x-to']" }],
  ['its cookies, written in a header', 'function sameForm(r) { return seen(r.headers.cookie); }', { from: 'req.cookies.to' }],
  ['what it is handed, without the name', 'function sameForm(r) { return r.headers.form === kept && seen(arguments[0].query.to); }'],
  ['a name of the function around it', '', { inside: 'const b = req.body; const sameForm = (r) => r.headers.form === kept && seen(b.to);', from: 'b.to' }],
  ['a name that is written as the app runs', 'let last;\nfunction sameForm(r) { return r.headers.form === kept && seen(last); }', { inside: 'last = req.query.to;' }],
  ['what a call without a word gives', "import { current } from './gone';\nfunction sameForm(r) { return r.headers.form === kept && seen(current()); }"],
  ['the request that its answer knows', 'function sameForm(b, r) { return b.form === kept && seen(r.req.originalUrl); }', { inside: 'const b = req.query;', call: 'sameForm(b, res)', from: 'b.to' }],
  ['the host of it, parsed', 'function sameForm(u) { return u.hostname === kept; }', { inside: 'const u = new URL(req.query.to);', call: 'sameForm(u)', from: 'u.href' }],
  ['the host of one from the body', 'function sameForm(u) { return u.host === kept; }', { inside: 'const u = req.body.link;', call: 'sameForm(u)', from: 'u.href' }],
  ['what was put into its session before', 'function sameForm(r) { return seen(r.session.back); }', { inside: 'req.session.back = req.query.to;' }],
  ['the same, put there by a call', "function sameForm(r) { return seen(r.session.get('back')); }", { inside: "req.session.set('back', req.query.to);" }],
  ['a thing of the module that was filled before', 'const last = {};\nfunction sameForm(r) { return r.headers.form === kept && seen(last.back); }', { inside: 'keep(last, req.query.to);' }],
  ['a thing of another file', "import { last } from './last';\nfunction sameForm(r) { return r.headers.form === kept && seen(last.back); }"],
  ['the page before, which has the address in it', "function sameForm(r) { return seen(r.headers.referer); }"],
  ['the request, handed on beside it', "import { seen } from './gone';\nfunction sameForm(b, r) { return b.form === kept && seen(r); }", { inside: 'const b = req.query;', call: 'sameForm(b, req)', from: 'b.to' }],
]) { const f = OF_REQUEST(helper, more); say(!!f && !/is not about it/.test(f.message), `a request asked about ${name}: not said to be about something else`, f?.message); }
for (const [name, helper, more] of [
  ['a header', 'function sameForm(r) { return r.headers.form === kept; }'],
  ['a field of its body', 'function sameForm(r) { const b = r.body ?? {}; return b[KEY] === kept; }\nconst KEY = \'form\';'],
]) { const f = OF_REQUEST(helper, more); say(f?.severity === 'info' && SAID_APART.test(f.message), `a request asked about ${name}: not named as the check`, f?.message); }
{
  const f = ASKED('function sameForm(b) { return b.form === kept; }\nfunction knownPlace(b) { return seen(b.to); }', { more: 'if (!knownPlace(body)) return res.end();' });
  say(/it goes by knownPlace\(\)/.test(f?.message) && !/sameForm\(\)/.test(f.message), 'of two that are asked, the one that looks at the address is named', f?.message);
}
// asked on the way: end
// What is called a fault of SQL, a shell or eval though the check is turned down: a value from the request with nothing on the way.
const SHOP = (body, more = '', opts = '') => ({ 'src/a.js': `import { db } from './db.js';\n${more}\napp.get('/reeds/:id', ${opts}async (req, res) => {\n${body}\n});` });
const judged = (files) => { const root = join(base, String(++count)); for (const [f, text] of Object.entries({ 'package.json': '{"name":"t"}', ...files })) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); } return run(root).findings.map((f) => turnDown(f, root)); };
const Q = (v) => `await db.query(\`SELECT * FROM reeds WHERE days > '\${${v}}'\`);`;
for (const [name, files, want, why = null] of [
  ['a field of the query', SHOP(Q('req.query.days')), 'error'],
  ['a name taken out of the query, with a default', SHOP(`const { days = 30 } = req.query;\n${Q('days')}`), 'error'],
  ['a name that is only asked whether it is there', SHOP(`const { days } = req.query;\nif (!days) return res.end();\n${Q('days')}`), 'error'],
  ['other values in a query before it', SHOP(`const { days } = req.query;\nawait db.query('SELECT 1 FROM reeds WHERE id = $1', [req.params.id]);\n${Q('days')}`), 'error'],
  ['a function of the app that the route gives the value to', { ...SHOP('await since(req.query.days);', "import { since } from './since.js';"), 'src/since.js': `import { db } from './db.js';\nexport const since = async (days) => { ${Q('days')} };` }, 'error'],
  ['a middleware that reads nothing of what is sent', SHOP(Q('req.query.days'), 'const signed = (req, res, next) => (req.user ? next() : res.end());', 'signed, '), 'error'],
  ['a route of Next.js', { 'app/api/reeds/route.ts': `export async function GET(request) {\n  const { searchParams } = new URL(request.url);\n  const days = searchParams.get('days');\n  ${Q('days')} }` }, 'error'],
  ['a command', SHOP("exec(`ls ${req.query.dir}`);", "import { exec } from 'node:child_process';"), 'error'],
  ['a text for eval', SHOP('eval(req.query.sum);'), 'error'],
  ['a check by its name that is given what holds the value', SHOP(`const q = req.query;\ntry { checkReed(q); } catch { return res.end(); }\n${Q('q.days')}`, "import { checkReed } from './gone.js';"), 'info', /it starts with the request \(src\/a\.js:4\)\. On the way `checkReed\(q\)` \(src\/a\.js:5\) looks at it/],
  ['a second query built with the value', SHOP(`const { days } = req.query;\n${Q('days')}\n${Q('days')}`), 'error error'],
  ['a pattern that was not worked out', SHOP(`const { days } = req.query;\nif (!/\\d+/.test(days)) return res.end();\n${Q('days')}`), 'info', /On the way `!\/\\d\+\/\.test\(days\)` \(src\/a\.js:5\) looks at it or at what it comes with, and what that lets through was not judged/],
  ['a second reading that is looked at', SHOP(`const { days } = req.query;\nif (!/\\d+/.test(req.query.days)) return res.end();\n${Q('days')}`), 'info'],
  ['a function that is given the value first', SHOP(`const { days } = req.query;\nheld(days);\n${Q('days')}`, "import { held } from 'some-checks';"), 'info'],
  ['a function that is given the whole query first', SHOP(`held(req.query);\n${Q('req.query.days')}`, "import { held } from 'some-checks';"), 'info'],
  ['a schema on the route', SHOP(Q('req.query.days'), '', "{ schema: { querystring: { days: { type: 'integer' } } } }, "), 'info'],
  ['a middleware of a package', SHOP(Q('req.query.days'), "import { held } from 'some-checks';", "held('days'), "), 'info'],
  ['a middleware that reads the query', SHOP(Q('req.query.days'), 'const held = (req, res, next) => (Number(req.query.days) ? next() : res.end());', 'held, '), 'info'],
  ['a path that holds the value to figures', { 'src/a.js': `app.get('/reeds/:days(\\\\d+)', (req) => { ${Q('req.params.days')} });` }, 'info'],
  ['the body where a schema read it first', SHOP(`Reed.parse(req.body);\n${Q('req.body.days')}`, "import { Reed } from './gone.js';"), 'info'],
  ['a number made of it', SHOP(`const days = Number(req.query.days);\n${Q('days')}`), null],
  ['a value that the code writes', SHOP(`const days = req.query.long ? 90 : 30;\n${Q('days')}`), null],
  ['names that a schema allows', SHOP("const set = [];\nObject.entries(Reed.partial().parse(req.body)).forEach(([k, v]) => { set.push(`${k} = ?`); });\nawait db.query(`UPDATE reeds SET ${set.join(', ')}`);", "import { z } from 'zod';\nconst Reed = z.object({ size: z.number() });"), null],
  ['names that a schema lets through', SHOP("const set = [];\nObject.entries(Reed.partial().parse(req.body)).forEach(([k, v]) => { set.push(`${k} = ?`); });\nawait db.query(`UPDATE reeds SET ${set.join(', ')}`);", "import { z } from 'zod';\nconst Reed = z.object({ size: z.number() }).passthrough();"), 'info'],
]) { const got = judged(files); say(want ? got.map((f) => f.severity).join(' ') === want && (!why || why.test(got[0].message)) : !got.length, `straight: ${name}`, got.map((f) => `${f.severity} ${f.message}`).join(' | ') || 'nothing'); }

// A file written to keep an expression busy is read in about the time of any other.
const LONG = 200000;
for (const [name, files] of [
  ['words of a query', { 'src/a.js': `export const q = \`${'SELECT a '.repeat(LONG / 9)} ${'FROM b '.repeat(LONG / 7)} x.href = y <b>\`;` }],
  ['an address in braces that never close', { 'views/a.html': `<a href="{{${' '.repeat(LONG)}">x</a>` }],
  ['empty lines after a written text', { 'src/a.js': `export const q = \`box.innerHTML = 'a'${'\n'.repeat(LONG)}+ b\`;` }],
  ['addresses without end in a text', { 'src/a.js': `export const q = \`${'l.href = x; '.repeat(LONG / 12)}\`;` }],
  ['a name without end', { 'src/a.js': `export const q = \`${'l'.repeat(LONG)}.href = x; l.href = y\`;` }],
]) { const from = Date.now(); texts(files); const took = Date.now() - from; say(took < 4000, `texts: ${name} are read in time`, `${took} ms`); }

rmSync(base, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
