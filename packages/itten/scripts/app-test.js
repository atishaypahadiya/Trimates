// An app's own measures, joined over its pages (inspector/app.js): the app in
// fixtures/app plants one of each cause, and its twin holds what only looks
// like it. The causes are looked for in the fixtures' own files.
// Usage: node scripts/app-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFree } from './serve.js';
import { app, judge, sizes, short } from '../inspector/app.js';
import { openSource } from '../inspector/source.js';
import { validate, register } from './lib/schema.js';
import { readArgs } from '../inspector/usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
// The check, its count, what its words must say, and the text of the line its cause must name.
const PLANTED = [
  ['raw-answer', 1, /\/apps\.map answers with raw JSON/, null],
  ['field-text-phone', 12, /^12 of 13 fields.*14 px, on 4 pages/, 'font-size: 14px'],
  ['label-loose', 1, /"Email address/, null],
  ['nested-control', 2, /^A button inside a link, 2 times on 3 pages.*"See groups"/, null],
  ['faint-text', 15, /#9AA3B5.* 6 texts on 3 pages, 12 px: 2\.5\d:1 on #FFFFFF.*#C4C9D4 \(1, on \/settings\.html, 1\.\d+:1\) and #B9BEC9 \(8, on \/groups\.html/, '--faint: #9aa3b5'],
  ['faint-colour', 1, /#FFFFFF on #D97706 is in 1 text on \/settings\.html/, 'btn on-amber">Confirm address'],
  ['button-border', 2, /36 and 38 px.*1 size shows as 2/, 'padding: 8px 16px'],
  ['button-height', 1, /34 "Reset", next to your 36/, 'padding: 7px 16px'],
  ['row-height', 2, /^A select of 34 px beside a button of 36, on 3 pages.*a select of 36 px beside a field of 38, on \/lists\/…/, '.lang { height: 34px'],
  ['row-offset', 1, /stand 24 px apart.*"Group name" and "Note"/, 'align-items: end'],
  ['button-words', 1, /"Create group".*"Save changes"/, 'btn full">Create group'],
  ['checkbox-blue', 1, /#6D28D9/, null],
  ['head-wrap', 1, /"Invite" under "Invitations"/, '.head { display: flex; flex-wrap: wrap'],
  ['filter-width', 1, /384 px wide on 2 pages and 448 px on \/settings\.html/, null],
  ['label-style', 1, /"Time zone" in 13 px Georgia/, 'text-serif" for="s3"'],
  ['button-twins', 1, /"Import" is (36 px on \/index\.html and 28|28 px on \/settings\.html and 36)/, 'padding: '],
  ['field-outline', 1, /^The edge of 1 field has 1\.\d+:1 .*on \/settings\.html/, null],
  ['table-inset', 1, /12 px further in/, null],
];

export async function run({ quiet = true, twin = true } = {}) {
  const fails = [];
  const values = (xs) => sizes(xs.flatMap(([size, n]) => Array.from({ length: n }, () => ({ size })))).filter((g) => g.stray).map((g) => `${g.value}>${g.stray}`).join();
  for (const [xs, want, why] of [
    [[[36, 20], [32, 9], [40, 8]], '', 'three sizes, all used often, are a system'],
    [[[36, 20], [28, 1], [52, 1]], '', 'a size of its own is no stray'],
    [[[36, 20], [38, 9]], '38>36', 'two sizes 2 px apart are one'],
    [[[36, 20], [32, 1]], '32>36', 'a size used once beside one used often'],
  ]) if (values(xs) !== want) fails.push(`sizes: ${why}, but the strays are "${values(xs)}"`);
  for (const [path, want] of [['/app/lists/373c8b98-1f58-4252-a323-89f4fe6ec812/edit', '/app/lists/…/edit'], ['/o?id=cm4x8k2p90000abcd1234efgh', '/o?id=…'], ['/orders/2026/42', '/orders/2026/42'], ['/posts/ten-things-we-learned-in-2026', '/posts/ten-things-we-learned-in-2026']]) {
    if (short(path) !== want) fails.push(`${path} is told as ${short(path)}, not ${want}`);
  }
  fails.push(...sourceTest());

  register(json('schema/finding.schema.json'));
  const report1 = json('schema/report.schema.json'), extension = json('schema/finding-itten.schema.json');
  const go = async (name, data, ...others) => {
    const { server, port } = await startFree(5700, 250, join(ROOT, 'fixtures', name));
    try { return await app(['index.html', 'groups.html', 'settings.html', data, ...others].map((p) => `http://127.0.0.1:${port}/${p}`), { quiet, src: join(ROOT, 'fixtures', name), out: join(ROOT, 'dist', 'fixtures', name) }); } finally { server.close(); }
  };
  const report = await go('app', 'apps.map', 'lists/373c8b98-1f58-4252-a323-89f4fe6ec812');
  if (report.status !== 'complete') fails.push(`the app with strays: ${report.status}, ${report.reason}`);
  for (const e of [...validate(report1, report), ...report.findings.flatMap((f) => validate(extension, f.itten).map((x) => `${f.check}${x}`))]) fails.push(`app.json breaks its schema: ${e}`);
  for (const [check, count, words, line] of PLANTED) {
    const got = report.findings.filter((f) => f.check === check);
    if (got.length !== 1) { fails.push(`${check}: told ${got.length} times, not once${got.map((f) => `\n    ${f.message}`).join('')}`); continue; }
    const [f] = got, { cause } = f.itten;
    if (f.itten.count !== count || !words.test(f.message.slice(f.itten.head?.length + 1))) fails.push(`${check}: ${f.itten.count} counted, not ${count}, or other words: ${f.message}`);
    if (line && !(cause?.file && readFileSync(join(ROOT, 'fixtures/app', cause.file), 'utf8').split('\n')[cause.line - 1].includes(line))) fails.push(`${check}: the cause is not the line with "${line}": ${JSON.stringify(cause)}`);
  }
  for (const f of report.findings) if (!PLANTED.some(([c]) => c === f.check)) fails.push(`the app with strays also reports ${f.check}: ${f.message}`);
  for (const { itten: { head, cause }, check, message } of report.findings) {
    const n = head?.split(/\s+/).length;
    if (!(n <= 12) || !message.startsWith(`${head} `) || !/^[^.!?]*[.]$/.test(head.replace(/"[^"]*"|\/\S+(?=\s)/g, ''))) fails.push(`${check}: the head is not one sentence of at most 12 words (${n}): ${head}`);
    if (/\b(rule|class|places?)\b/i.test(message)) fails.push(`${check}: the words speak of rules, classes or places: ${message}`);
    if (cause?.file && !message.includes(`${cause.file}:${cause.line}`)) fails.push(`${check}: the words do not name ${cause.file}:${cause.line}`);
  }
  const order = report.findings.map((f) => f.check).filter((c) => ['raw-answer', 'field-text-phone', 'faint-text', 'button-height', 'filter-width'].includes(c)).join();
  if (order !== 'raw-answer,field-text-phone,faint-text,button-height,filter-width') fails.push(`what a person feels first does not come first: ${order}`);
  const none = Object.fromEntries(['controls', 'rows', 'offsets', 'labels', 'nested', 'heads', 'tables', 'texts', 'links'].map((k) => [k, []]));
  const faint = (widget) => ({ sel: 'p', classes: '', text: 'Mon', size: 12, colour: [200, 200, 200, 1], under: [255, 255, 255], contrast: 1.7, why: null, region: 'main', widget });
  const first = (widget) => judge([{ path: '/', width: 1280, facts: { ...none, texts: [faint(widget)], tables: [{ sel: 't', by: 12, box: false, heading: 'All' }] } }]).found[0].check;
  if (first(false) !== 'faint-text' || first(true) !== 'table-inset') fails.push(`faint text comes ${first(false) === 'faint-text' ? 'first in a widget too' : 'late on the page'}`);
  const below = report.findings.filter((f) => f.itten.below), told = readFileSync(join(ROOT, 'dist/fixtures/app/app.md'), 'utf8');
  if (below.length !== PLANTED.length - 10 || report.findings.slice(0, 10).some((f) => f.itten.below)) fails.push(`${below.length} findings are marked below the ten, not ${PLANTED.length - 10}`);
  for (const f of below) if (!told.split('\n').some((l) => l === `- ${f.itten.head}`)) fails.push(`app.md does not name ${f.check} among the smaller ones`);
  if (/373c8b98/.test(told) || !JSON.stringify(report).includes('/lists/373c8b98')) fails.push('an id stands in app.md, or its page is not whole in app.json');
  if (report.measures.buttonHeights.some((x) => x.value === 35)) fails.push('the days of a calendar count as buttons');
  if (twin) for (const f of (await go('app-clean', 'apps.json')).findings) fails.push(`the clean twin reports ${f.check}: ${f.message}`);
  return fails;
}

// A class list in a project: told apart when a component holds it, when it is written out again and again, and when
// only a build output has the rule.
function sourceTest() {
  const fails = [], dir = mkdtempSync(join(tmpdir(), 'itten-source-'));
  try {
    mkdirSync(join(dir, 'src'));
    const put = (p, t) => writeFileSync(join(dir, p), t);
    put('src/Button.tsx', "// it's here\nexport const Button = ({ small, className }) => (\n  <button className={cx('inline-flex rounded', small ? 'h-9 px-4 text-sm' : 'h-12 px-6', className)} title=\"\" />\n)\n");
    put('src/a.html', '<input class="h-8 border text-sm">\n<input class="h-8 border text-sm <%= x %>">\n');
    put('src/app.css', '/*! tailwindcss v3.4.0 */\n.h-8{height:2rem}\n');
    put('src/site.scss', ':root { --faint: #aaa; }\n@media print { :root { --other: 1; } }\n.theme { --twice: 1; }\n:root { --twice: var(--faint); }\n.card { .btn { height: 34px; // as high as the map control beside it\n } &:hover { color: red; } }\n');
    const code = openSource(dir);
    const is = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`source: ${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); };
    code.see('/a', ['h-8 border text-sm wide'], []);
    const at = (c) => c && [c.file, c.line, ...(c.places ? [c.places] : [])];
    is('a size in a component', at(code.classes('inline-flex rounded h-9 px-4 text-sm mt-2', 'h-9')), ['src/Button.tsx', 3, 1]);
    is('a class list written out twice', at(code.classes('h-8 border text-sm', 'h-8')), ['src/a.html', 1, 2]);
    put('src/0.html', '<i class="h-7 border">');
    put('src/z.html', '<i class="h-7 border"><b class="only here">');
    put('src/1.html', '<i class="only here h-9">');
    const two = openSource(dir);
    is('a class list no page has shown yet', at(two.classes('h-7 border', 'h-7')), ['src/0.html', 1, 2]);
    two.see('/z', ['only here'], []);
    is('the place on a page that was read', at(two.classes('h-7 border', 'h-7', '/z')), ['src/z.html', 1, 1]);
    is('a shorter list on a page that was read, before a longer one elsewhere', at(two.classes('only here h-9', 'only', '/z')), ['src/z.html', 1, 1]);
    // One page in two languages: no list is in one file only, so nothing says which file the page was made from.
    put('src/home.html', '<i class="only home">a</i><p class="small gray">Note</p>');
    for (const l of ['de', 'en']) { mkdirSync(join(dir, 'src', l)); put(`src/${l}/help.html`, '<p class="small gray mt-3">No phone</p>'); }
    const twins = openSource(dir);
    twins.see('/', ['only home'], []);
    is('the same list in two languages, and not a shorter one of another page', at(twins.classes('small gray mt-3', 'gray', '/help')), ['src/de/help.html', 1, 2]);
    put('src/sizes.tsx', "const S = { sm: 'h-6 px-2', md: 'h-7 px-3' }\nconst parts = { save: 'h-10 px-1', cancel: 'h-11 px-1' }\nconst b = <i><a className=\"h-14 px-1\"/><a className=\"h-16 px-1\"/></i>\nconst c = cx(a && 'h-1 px-1', !a && 'h-2 px-1')\n");
    const three = openSource(dir), alike = (...xs) => three.option(...xs.map((x) => ({ classes: x, token: x.split(' ')[0] })));
    is('two sizes of one component, by a question', alike('h-9 px-4 text-sm', 'h-12 px-6'), true);
    is('two sizes of one component, by name', alike('h-6 px-2', 'h-7 px-3'), true);
    is('two sizes of one component, by two conditions', alike('h-1 px-1', 'h-2 px-1'), true);
    is('two parts in one list', alike('h-10 px-1', 'h-11 px-1'), false);
    is('two buttons in one file', alike('h-14 px-1', 'h-16 px-1'), false);
    is('a size in another file', alike('h-8 border text-sm', 'h-12 px-6'), false);
    is('a rule only the build has', code.rule('.h-8', ['height']), null);
    is('a nested rule', at(code.rule('.card .btn', ['height'])), ['src/site.scss', 5]);
    is('its reason', code.rule('.card .btn', ['height'])?.reason, true);
    is('a nested state', at(code.rule('.card:hover', ['color'])), ['src/site.scss', 6]);
    is('a token through another', [code.token('--twice')?.name, code.token('--twice')?.line], ['--faint', 1]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'app-test.js', usage: 'node scripts/app-test.js' });
  const fails = await run({ quiet: false });
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'An app\'s own measures: passes.');
  process.exit(fails.length ? 1 : 0);
}
