// Where a value starts (lib/flow.js) and what the injection checks say of it.
// Each safe case stands beside a near twin that must still be reported.
//
// Usage: node scripts/flow-test.js      exit 0 only when everything passes

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from '../checks/injection.js';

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

rmSync(base, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
