// The documentation's checked numbers. Fails when a number marked in the
// README or a page of docs/ no longer matches its source in the repository.
//
//   node scripts/readme-numbers.js [file.md ...] [--list]
//
// Without files it reads README.md, docs/tutorial.md, docs/evidence.md and
// docs/explanation/*.md.
//
// A checked number is written <!--n:key-->value<!--/n-->. Every key must
// have a source, and the value must be what the source gives; a comma between
// thousands is allowed (3,818 for 3818). Sources are tracked files only, so
// the test gives the same answer on any machine:
// - a key below reads the inspector's exported tables, the fixtures' lists,
//   package.json and the like;
// - a key that starts with "results." is a path into research/results/0.5.0.json,
//   the measured results the README cites (results.check.seconds is that
//   file's check.seconds). That file records each measurement's own source,
//   date and machine; this test holds the README to it, not the file to a
//   new run.
// --list prints every key with its value and where it comes from.
//
// Run from the repository's root (npm test does). Exit codes: 0, every
// marked number matches; 1, one does not, or has no source; 64, bad usage.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readArgs } from '../inspector/usage.js';

const ROOT = process.cwd();
const args = process.argv.slice(2);
readArgs(args, { name: 'readme-numbers.js', usage: 'node scripts/readme-numbers.js [file.md ...] [--list]', flags: { list: 'flag' }, positional: [0, Infinity] });
const named = args.filter((a) => !a.startsWith('--'));
const FILES = named.length ? named : ['README.md', 'docs/tutorial.md', 'docs/evidence.md', ...readdirSync(join(ROOT, 'docs/explanation')).filter((n) => n.endsWith('.md')).sort().map((n) => `docs/explanation/${n}`)];
const LIST = args.includes('--list');

const json = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const text = (p) => readFileSync(join(ROOT, p), 'utf8');
const walk = (dir) => readdirSync(join(ROOT, dir)).flatMap((n) => (statSync(join(ROOT, dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));

const inspect = await import(join(ROOT, 'inspector/inspect.js'));
const fix = await import(join(ROOT, 'inspector/fix.js'));
const usage = await import(join(ROOT, 'inspector/usage.js'));
const defects = json('fixtures/defects.json');
const RESULTS = 'research/results/0.5.0.json';
const planted = [...defects.defects, ...defects.distinct.defects];

// key: [where it comes from, the value]
const SOURCES = {
  version: ['package.json, version', () => json('package.json').version],
  playwright: ['package-lock.json, node_modules/playwright', () => json('package-lock.json').packages['node_modules/playwright'].version],
  checks: ['inspector/inspect.js, CHECKS', () => Object.keys(inspect.CHECKS).length],
  'checks-planted': ['fixtures/defects.json, distinct checks of its rows', () => new Set(planted.map((d) => d.check)).size],
  defects: ['fixtures/defects.json, defects and distinct.defects', () => planted.length],
  'defects-system': ['fixtures/defects.json, defects', () => defects.defects.length],
  'defects-distinct': ['fixtures/defects.json, distinct.defects', () => defects.distinct.defects.length],
  'fast-checks': ['inspector/inspect.js, FAST_CHECKS', () => [...inspect.FAST_CHECKS].length],
  'full-widths': ['inspector/inspect.js, FULL_WIDTHS', () => inspect.FULL_WIDTHS.length],
  frames: ['inspector/inspect.js, FRAMES.count', () => inspect.FRAMES.count],
  'frame-gap': ['inspector/inspect.js, FRAMES.every', () => inspect.FRAMES.every],
  'flash-seconds': ['inspector/inspect.js, FLASH_CLOCK.seconds', () => inspect.FLASH_CLOCK.seconds],
  'reference-index': ['inspector/inspect.js, REFERENCE_INDEX', () => inspect.REFERENCE_INDEX],
  'limit-load': ['inspector/inspect.js, TIMEOUTS.load', () => inspect.TIMEOUTS.load],
  'limit-check': ['inspector/inspect.js, TIMEOUTS.check', () => inspect.TIMEOUTS.check],
  'limit-width': ['inspector/inspect.js, TIMEOUTS.width', () => inspect.TIMEOUTS.width],
  'limit-motion': ['inspector/inspect.js, TIMEOUTS.motion', () => inspect.TIMEOUTS.motion],
  'limit-frame': ['inspector/inspect.js, TIMEOUTS.frame', () => inspect.TIMEOUTS.frame],
  'crops-max': ['inspector/inspect.js, the maxCrops default', () => { const m = [...text('inspector/inspect.js').matchAll(/maxCrops \?\? (\d+)/g)].map((x) => x[1]); if (!m.length || new Set(m).size !== 1) throw new Error('the maxCrops default is not written once'); return m[0]; }],
  'fix-classes': ['inspector/fix.js, AUTO', () => fix.AUTO.length],
  allowance: ['inspector/fix.js, ALLOWANCE', () => fix.ALLOWANCE],
  tolerance: ['inspector/fix.js, TOLERANCE', () => fix.TOLERANCE],
  'exit-refused': ['inspector/usage.js, EXIT.refused', () => usage.EXIT.refused],
  'exit-partial': ['inspector/usage.js, EXIT.partial', () => usage.EXIT.partial],
  'exit-usage': ['inspector/usage.js, EXIT.usage', () => usage.EXIT.usage],
  'exit-internal': ['inspector/usage.js, EXIT.internal', () => usage.EXIT.internal],
  'exit-blocked': ['inspector/usage.js, EXIT.blocked', () => usage.EXIT.blocked],
  'craft-rules': ['protocol/03-craft.md, headings "### CRF-nn"', () => new Set(text('protocol/03-craft.md').match(/^### CRF-\d+/gm)).size],
  'reference-rules': ['reference/, headings that begin with a rule ID', () => new Set(walk('reference').filter((f) => f.endsWith('.md')).flatMap((f) => text(f).match(/^#{2,4} [A-Z]{3}-\d{2}/gm) ?? []).map((h) => h.replace(/^#+ /, ''))).size],
  'mutation-operators': ['fixtures/mutation/floors.json, floors', () => Object.keys(json('fixtures/mutation/floors.json').floors).length],
  'test-scripts': ['scripts/, files named *-test.js', () => readdirSync(join(ROOT, 'scripts')).filter((n) => n.endsWith('-test.js')).length],
};

const bodies = Object.fromEntries(FILES.map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]));
const marks = FILES.flatMap((file) => [...bodies[file].matchAll(/<!--n:([A-Za-z0-9.-]+)-->([\s\S]*?)<!--\/n-->/g)].map((m) => ({ file, key: m[1], value: m[2] })));
// results.<path>: the value at that path in the results file.
let results = null;
for (const key of new Set(marks.map((m) => m.key))) {
  if (!key.startsWith('results.') || SOURCES[key]) continue;
  SOURCES[key] = [`${RESULTS}, ${key.slice(8)}`, () => {
    results ??= json(RESULTS);
    const v = key.slice(8).split('.').reduce((o, k) => (o != null && Object.hasOwn(Object(o), k) ? o[k] : undefined), results);
    if (v === undefined || v === null || typeof v === 'object') throw new Error(`${RESULTS} has no number or text at ${key.slice(8)}`);
    return v;
  }];
}
const same = (shown, source) => shown === source || (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(shown) && shown.replace(/,/g, '') === source);
const fails = [];
const values = {};
for (const key of new Set(marks.map((m) => m.key))) {
  if (!SOURCES[key]) { fails.push(`${key}: marked in ${[...new Set(marks.filter((m) => m.key === key).map((m) => m.file))].join(', ')} and has no source`); continue; }
  try { values[key] = String(SOURCES[key][1]()); } catch (e) { fails.push(`${key}: its source could not be read: ${e.message.split('\n')[0]}`); }
}
for (const m of marks) if (m.key in values && !same(m.value, values[m.key])) fails.push(`${m.key}: ${m.file} says ${JSON.stringify(m.value)}, ${SOURCES[m.key][0]} gives ${values[m.key]}`);
// A marker left open or closed twice is a number nobody checks.
for (const file of FILES) {
  const whole = marks.filter((m) => m.file === file).length;
  const opens = (bodies[file].match(/<!--n:/g) ?? []).length;
  const closes = (bodies[file].match(/<!--\/n-->/g) ?? []).length;
  if (opens !== whole || closes !== whole) fails.push(`${file} has ${opens} opening and ${closes} closing markers for ${whole} whole ones`);
}

if (LIST) for (const key of Object.keys(values)) console.log(`| \`${key}\` | ${values[key]} | ${SOURCES[key][0]} | ${marks.filter((m) => m.key === key).length} |`);
for (const f of fails) console.error(f);
console.log(fails.length ? `${fails.length} failure(s).` : `Numbers: ${marks.length} marked numbers in ${FILES.length} files, under ${Object.keys(values).length} keys, match their sources.`);
process.exit(fails.length ? 1 : 0);
