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
import { app, sizes } from '../inspector/app.js';
import { openSource } from '../inspector/source.js';
import { validate, register } from './lib/schema.js';
import { readArgs } from '../inspector/usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
// The check, its count, what its words must say, and the text of the line its cause must name.
const PLANTED = [
  ['raw-answer', 1, /"Export" opens \/apps\.map/, null],
  ['field-text-phone', 12, /^All 12 fields.*14 px, on 3 pages/, 'font-size: 14px'],
  ['label-loose', 1, /"Email"/, null],
  ['nested-control', 1, /^A button inside a link.*"See groups"/, null],
  ['faint-text', 4, /#9AA3B5.*4 times on 3 pages, 12 px: 2\.5\d:1 on #FFFFFF.*--faint/, '--faint: #9aa3b5'],
  ['button-border', 2, /36 and 38 px.*1 size shows as 2/, 'padding: 8px 16px'],
  ['button-height', 1, /34 "Reset", next to your 36/, 'padding: 7px 16px'],
  ['row-height', 1, /select of 36 px beside a field of 38/, 'height: 36px'],
  ['row-offset', 1, /stand 24 px apart.*"Group name" and "Note"/, 'align-items: end'],
  ['button-words', 1, /"Create group".*"Save changes"/, 'btn full">Create group'],
  ['checkbox-blue', 1, /#6D28D9/, null],
  ['head-wrap', 1, /"Invite" under "Invitations"/, 'class="head"'],
  ['filter-width', 1, /384 px wide on 2 pages and 448 px on \/settings\.html/, null],
  ['label-style', 1, /"Time zone" in 13 px Georgia/, 'font: 13px/20px Georgia'],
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
  fails.push(...sourceTest());

  register(json('schema/finding.schema.json'));
  const report1 = json('schema/report.schema.json'), extension = json('schema/finding-itten.schema.json');
  const go = async (name, data, most) => {
    const { server, port } = await startFree(5700, 250, join(ROOT, 'fixtures', name));
    try { return await app(['index.html', 'groups.html', 'settings.html', data].map((p) => `http://127.0.0.1:${port}/${p}`), { quiet, most, src: join(ROOT, 'fixtures', name), out: join(ROOT, 'dist', 'fixtures', name) }); } finally { server.close(); }
  };
  const report = await go('app', 'apps.map', 40);
  if (report.status !== 'complete') fails.push(`the app with strays: ${report.status}, ${report.reason}`);
  for (const e of [...validate(report1, report), ...report.findings.flatMap((f) => validate(extension, f.itten).map((x) => `${f.check}${x}`))]) fails.push(`app.json breaks its schema: ${e}`);
  for (const [check, count, words, line] of PLANTED) {
    const got = report.findings.filter((f) => f.check === check);
    if (got.length !== 1) { fails.push(`${check}: told ${got.length} times, not once${got.map((f) => `\n    ${f.message}`).join('')}`); continue; }
    const [f] = got, { cause } = f.itten;
    if (f.itten.count !== count || !words.test(f.message)) fails.push(`${check}: ${f.itten.count} counted, not ${count}, or other words: ${f.message}`);
    if (line && !(cause?.file && readFileSync(join(ROOT, 'fixtures/app', cause.file), 'utf8').split('\n')[cause.line - 1].includes(line))) fails.push(`${check}: the cause is not the line with "${line}": ${JSON.stringify(cause)}`);
  }
  for (const f of report.findings) if (!PLANTED.some(([c]) => c === f.check)) fails.push(`the app with strays also reports ${f.check}: ${f.message}`);
  if (twin) for (const f of (await go('app-clean', 'apps.json', 40)).findings) fails.push(`the clean twin reports ${f.check}: ${f.message}`);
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
    const at = (c) => c && [c.file, c.line, ...(c.places ? [c.places] : [])];
    is('a size in a component', at(code.classes('inline-flex rounded h-9 px-4 text-sm mt-2', 'h-9')), ['src/Button.tsx', 3, 1]);
    is('a class list written out twice', at(code.classes('h-8 border text-sm', 'h-8')), ['src/a.html', 1, 2]);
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
