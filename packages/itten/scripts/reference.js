// The reference in docs/reference/, generated from the code.
//
//   node scripts/reference.js          check: exit 1 when docs/reference/ differs from what the code gives
//   node scripts/reference.js --write  write docs/reference/
//
// Facts come from the code: the inspector's exported tables and constants, its
// private tables and thresholds (read from the source through the anchors
// below), each command's flag table, the exit codes in inspector/usage.js, and
// the JSON schemas. Descriptions of flags, checks and exit codes come from the
// tables in docs/CONTRACT.md and protocol/04-inspect.md, with sentences that
// instruct (they begin with a verb such as "Use" or "Add") left out, so the
// reference describes and does not advise. The script fails, rather than write,
// when the code and those tables disagree: a flag or check in the code with no
// row, a row with no flag or check in the code, or an anchor that no longer
// matches. The files follow the code's own order: the inspector, its checks,
// fix.js, packets.js, lock.js, usage.js, the schemas, then serve.js. They hold
// no date or commit, so the same code always gives the same bytes.
// Adapted from the 0.5.0 contract bundle's generator (checks.json, the engines
// field), which read the same tables at the tag.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readArgs } from '../inspector/usage.js';

const args = readArgs(process.argv.slice(2), { name: 'reference.js', usage: 'node scripts/reference.js [--write]', flags: { write: 'flag' } });
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs', 'reference');
const src = (p) => readFileSync(join(ROOT, p), 'utf8');
const json = (p) => JSON.parse(src(p));
const problems = [];
const fail = (m) => problems.push(m);

const insp = await import(pathToFileURL(join(ROOT, 'inspector/inspect.js')).href);
const fixMod = await import(pathToFileURL(join(ROOT, 'inspector/fix.js')).href);
const lockMod = await import(pathToFileURL(join(ROOT, 'inspector/lock.js')).href);
const usage = await import(pathToFileURL(join(ROOT, 'inspector/usage.js')).href);
const pkg = json('package.json');
const INSPECT = src('inspector/inspect.js');

// ------------------------------------------------------------------ helpers
const cell = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
const code = (s) => `\`${String(s).replace(/`/g, "'")}\``;
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
const list = (xs) => xs.map(code).join(', ');
// Sentences that instruct begin with one of these verbs; the reference leaves them out.
const IMPERATIVE = /^(Use|Add|Put|Give|Inspect|Run|Build|Set|Name|See|Read|Fix|Write|Keep|Mark|Check|Compare|Combine|Commit|Log|Make|Try|Avoid|Prefer|Do|Don't)\b/;
// A flag's or a check's first sentence says what it is or does, whatever its mood, so it is kept.
const describe = (text) => (text ?? '').split(/(?<=[.!?])\s+(?=[A-Z`(])/).filter((s, i) => i === 0 || !IMPERATIVE.test(s.trim())).join(' ').trim();
// The rows of the first markdown table after a heading, as arrays of cells.
const tableAfter = (doc, heading) => {
  const i = doc.indexOf(heading);
  if (i < 0) { fail(`no heading "${heading}"`); return []; }
  const lines = doc.slice(i).split('\n');
  const start = lines.findIndex((l) => l.startsWith('|'));
  const rows = [];
  for (const l of lines.slice(start)) {
    if (!l.startsWith('|')) break;
    rows.push(l.slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim()));
  }
  return rows.slice(2);
};
const flagsOf = (spec) => Object.entries(spec);
// A command's flag table: `flags: { ... }` in its source, after the given marker.
const flagTable = (file, marker) => {
  const s = src(file);
  const i = s.indexOf(marker);
  const m = i < 0 ? null : /flags: \{([\s\S]*?)\}/.exec(s.slice(i));
  if (!m) { fail(`${file}: no flag table after ${marker}`); return {}; }
  return Object.fromEntries([...m[1].matchAll(/'?([a-z][a-z-]*)'?: '(flag|value|optional)'/g)].map((x) => [x[1], x[2]]));
};
const KIND = { flag: 'switch', value: 'takes a value', optional: 'takes an optional value', 1: 'takes a value', 0: 'switch' };

// --------------------------------------------------------- descriptions
const CONTRACT = src('docs/CONTRACT.md');
const PROTOCOL = src('protocol/04-inspect.md');
const flagDocs = new Map();
const addFlagDocs = (rows, from, col) => {
  for (const r of rows) [...r[0].matchAll(/--([a-z][a-z-]*)/g)].forEach((m, i) => { if (!flagDocs.has(m[1])) flagDocs.set(m[1], { text: describe(r[col]), default: col === 2 && i === 0 ? r[1] : '', from }); });
};
addFlagDocs(tableAfter(CONTRACT, '## Invocation'), 'docs/CONTRACT.md, Invocation', 2);
addFlagDocs(tableAfter(PROTOCOL, '## Run it'), 'protocol/04-inspect.md, Run it', 1);
const checkDocs = new Map(tableAfter(PROTOCOL, '## The checks').map((r) => [r[0].replace(/`/g, ''), { severity: r[1], text: describe(r[2]), rule: r[3] }]));
const exitDocs = new Map(tableAfter(CONTRACT, '## Exit codes').map((r) => [Number(r[0]), describe(r[1])]));
const packetDocs = new Map(tableAfter(CONTRACT, '## Work packets').map((r) => [r[0].replace(/`|--| <[^>]+>/g, ''), { default: r[1], text: describe(r[2]) }]));

// ------------------------------------------------------- code anchors
// A value read from the source: the file, a pattern with capture groups, and
// what each captured number is. The first match is used; no match fails.
const anchored = (file, re, what) => {
  const m = re.exec(src(file));
  if (!m) { fail(`${file}: the anchor ${re} no longer matches (${what.join('; ')})`); return []; }
  return what.map((w, i) => ({ value: m[i + 1], what: w, file }));
};
const T = (file, re, ...what) => anchored(file, re, what);
const SETTLE_AT = (/const scale = Math\.min\((\d+), Math\.max\(1, (\d+) \/ index\)\);/.exec(INSPECT) ?? [])[2] ?? (fail('inspect.js: the settle scale was not found'), '');
const SETTLE_MAX = (/const scale = Math\.min\((\d+), Math\.max\(1, (\d+) \/ index\)\);/.exec(INSPECT) ?? [])[1];
const C = 'inspector/collect.js', Y = 'inspector/typography.js', I = 'inspector/inspect.js', M = 'inspector/motion.js', S = 'inspector/structure.js', N = 'inspector/content.js';
const THRESHOLDS = {
  'page-load': [
    ...T(I, /waitForLoadState\('networkidle', \{ timeout: (\d+) \}\)/, 'ms for the network to go quiet after the load event; longer is a warning'),
    ...T(I, /window: Math\.round\((\d+) \* scale\), horizon: Math\.round\((\d+) \* scale\), ceiling: (\d+) \}/, `ms of stillness that make the page still, at a benchmark index of ${SETTLE_AT} or more; multiplied by ${SETTLE_AT} / index, at most ${SETTLE_MAX} times, on a slower machine`, 'ms after the load event the watch load watches for late content (scaled)', 'ms, the most the page is waited on to go still; longer is a warning'),
  ],
  'timed-out': Object.entries(insp.TIMEOUTS).map(([k, v]) => ({ value: String(v), what: `s, the limit of the step "${k}" (TIMEOUTS.${k}) at a benchmark index of ${SETTLE_AT} or more, multiplied by the settle scale on a slower machine`, file: I })),
  contrast: [
    ...T(I, /min: large \? ([\d.]+) : ([\d.]+) \}/, ':1, the floor for large text', ':1, the floor for other text'),
    ...T(I, /const large = t\.size >= (\d+) \|\| \(t\.size >= ([\d.]+) && t\.weight >= (\d+)\)/, 'px and up is large text', 'px and up is large text at a weight of', 'or more'),
    ...T(I, /p10 = samples\[Math\.floor\(samples\.length \* ([\d.]+)\)\]/, 'the share of samples that is the worst tenth; under the floor there is a warning, at the median an error'),
    { value: String(insp.FRAMES.count), what: 'frames judged over a moving background (FRAMES.count)', file: I },
    { value: String(insp.FRAMES.every), what: 'animation frames between two of them (FRAMES.every)', file: I },
  ],
  'font-fallback': [],
  overflow: [],
  clipping: [],
  overlap: [],
  'broken-word': [],
  'heading-divider': [
    ...T(C, /if \(top - at > (\d+) \|\| top < at\) return null;/, 'px, the most between the line and the top of the heading\'s text'),
    ...T(C, /rule\.r\.width < (\d+)\) continue;/, 'px, the shortest line judged'),
  ],
  'target-size': T(C, /targets\?\.minimum \?\? (\d+), comf = system\?\.targets\?\.comfortable \?\? (\d+)/, 'px, the minimum without a system value (targets.minimum); below it and outside the WCAG 2.5.8 exceptions is an error', 'px, the comfortable size without a system value (targets.comfortable); below it is info'),
  'spacing-scale': [
    ...T(I, /const spOn = \(v\) => !sp \|\| sp\.some\(\(s\) => Math\.abs\(s - v\) < ([\d.]+)\)/, 'px, how close a value must be to a step of the spacing scale'),
    ...T(I, /const FLUID_TOLERANCE = ([\d.]+);/, 'px, how close a fluid value must be to its declared range'),
  ],
  'type-scale': T(I, /const tyOn = \(v\) => !steps \|\| steps\.some\(\(x\) => x\.size && Math\.abs\(x\.size - v\) < ([\d.]+)\)/, 'px, how close a font size must be to a step of the type scale'),
  'text-resize': T(I, /sizes\.doubled\[k\] <= sizes\.base\[k\] \* ([\d.]+)\)/, 'times its size, the most a font size may reach when the default text size is doubled and still be reported'),
  'spacing-unit': T(I, /if \(v < (\d+) \|\| !at2\.has\(w\)/, 'px, the smallest margin, padding or gap judged'),
  'near-miss-edge': T(C, /NEAR_MIN = ([\d.]+), NEAR_MAX = ([\d.]+), NEAR_REACH = (\d+)/, 'px, the smallest difference between two edges reported', 'px, the largest', 'px, the farthest apart two edges may be'),
  'sibling-gaps': [
    ...T(C, /if \(run\.length >= (\d+)\) gapsFor/, 'siblings of one kind, the fewest compared'),
    ...T(C, /Math\.abs\(x\.g - usual\) > ([\d.]+)\)/, 'px, how far a gap may differ from the usual gap'),
  ],
  radius: T(C, /if \(vs\.length > (\d+) \|\| close\)/, 'radii, the most a page without a system may use'),
  'radius-concentric': [],
  'hairline-subpixel': T(C, /if \(!\(w > 0 && w <= ([\d.]+)\)/, 'px, the thickest border judged'),
  widow: T(Y, /const narrow = chars < (\d+);/, 'characters, the average full line below which a block is not judged'),
  orphan: [],
  rag: [
    ...T(Y, /if \(worst\.d > ([\d.]+)\)/, 'of the measure, how short a line must stop'),
    ...T(Y, /if \(d2 === null \|\| worst\.d - d2 >= ([\d.]+)\)/, 'of the measure, how much hyphens: auto must close the deepest hole'),
  ],
  hyphenation: T(Y, /if \(worst\.r > ([\d.]+)\)/, 'times their natural width, the most word spaces may stretch'),
  'text-wrap-balance': [
    ...T(Y, /if \(ratio\(now\) < ([\d.]+)\)/, 'the shortest line over the longest, below which a heading is judged'),
    ...T(Y, /ratio\(after\) - ratio\(now\) >= ([\d.]+)\)/, 'how much text-wrap: balance must raise that ratio'),
  ],
  'text-wrap-pretty': [
    ...T(Y, /\(oneWord\(L\) \|\| fill\(last\) < (1 \/ 3)\)/, 'of the measure, the fill below which a last line is short'),
    ...T(Y, /fill\(pretty\.at\(-1\)\) - fill\(last\) >= ([\d.]+)\)\);/, 'of the measure, how much text-wrap: pretty must fill the line'),
  ],
  'line-start': [],
  'hanging-punctuation': T(Y, /if \(out < q\.width \* ([\d.]+)\)/, 'of the mark\'s width, the least that must sit outside the text edge'),
  'optical-margin': [
    ...T(Y, /want\.has\('optical-margin'\) && fs >= (\d+)/, 'px, the smallest display type judged'),
    ...T(I, /severity: d >= (\d+) \? 'warning' : 'info'/, 'px of offset and up is a warning; 1 px is info'),
  ],
  measure: [
    ...T(Y, /L\.length >= (\d+) && !\/center\//, 'lines, the fewest in a block judged'),
    ...T(Y, /declared\?\.min \?\? \(declared \? null : (\d+)\), hi = declared\?\.max \?\? \(declared \? null : (\d+)\)/, 'characters per line, the least without type.measure (TYP-04)', 'characters per line, the most without type.measure (TYP-04)'),
    ...T(Y, /m\.width < vw \* ([\d.]+)/, 'of the screen\'s width, the widest column whose short measure is judged'),
  ],
  typefaces: T(I, /const limit = Math\.max\((\d+), system/, 'typefaces, the most without a system that declares more (TYP-08)'),
  'heading-order': T(S, /h\.size > above\.size \+ ([\d.]+)/, 'px, how much larger a heading must be than the one above it'),
  'group-ratio': T(S, /if \(within < (\d+)\) continue;/, 'px, the smallest gap inside a group that is compared'),
  grid: T(S, /q\.width >= Math\.max\((\d+), bw \* ([\d.]+)\)/, 'px, the narrowest block counted as a column', 'of its row, the narrowest block counted as a column'),
  'undeclared-colour': T(S, /Math\.abs\(x - v\[i\]\) <= (\d+)/, 'in each channel, how far a colour may be from a role\'s and match it'),
  'accent-share': [
    ...T(S, /share <= r\.share \+ ([\d.]+)/, 'of the screen over the declared share before it is reported'),
    ...T(S, /Math\.max\(16, Math\.round\(vw \/ (\d+)\)\)/, 'points across the screen, about, read for the share'),
    ...T(S, /top < vh \* (\d+); top \+= vh/, 'screens, the most read'),
  ],
  'section-density': [],
  'repeated-copy': [
    ...T(N, /if \(words\.length < (\d+)\) continue;/, 'words, the shortest sentence compared'),
    ...T(N, /shared \/ \(x\.runs\.size \+ y\.runs\.size - shared\) >= ([\d.]+);/, 'of their three-word runs shared, above which two sentences are the same'),
    ...T(N, /if \(sents\.length >= (\d+)\) break;/, 'sentences, the most compared'),
  ],
  'placeholder-text': [],
  'writing-pattern': [
    ...T(N, /if \(cased < (\d+) \|\| cased < letters \/ (\d+) \|\| !live\(b, check\)\) continue;/, 'letters with two cases, the fewest in a block in capitals that is judged', 'as the divisor of all its letters: the fewest that must have two cases'),
    ...T(N, /if \(lines\(b\) < (\d+)\) continue;/, 'lines, the fewest in a block in capitals that is reported'),
  ],
  'image-broken': [],
  'image-scale': T(N, /if \(scale > ([\d.]+)\) report\('image-scale'/, 'times its pixels, the most an image may be drawn across in device pixels'),
  'image-aspect': T(N, /if \(Math\.abs\(drift - 1\) > ([\d.]+)\) report\('image-aspect'/, 'of its proportions, the most an image may be stretched along one axis'),
  'focus-visible': [
    ...T(I, /const FOCUS_STOPS = (\d+), FOCUS_PAD = (\d+), FOCUS_CONTRAST = (\d+), FOCUS_FAINT = ([\d.]+), FOCUS_SEEN = ([\d.]+);/, 'Tab stops, the most judged', 'px around the element in which focus must change a pixel', ':1, the change of contrast at which a pixel counts as changed (WCAG 2.4.13)', ':1, the change at which it counts as faint', 'of a 1 px line around the element, the least change that counts as visible'),
    ...T(N, /q\.left - p\.left > (\d+)/, 'px, the farthest a wrapper may stand from the element on any side and still be read with it'),
  ],
  flash: [
    ...T(I, /const FLASH_AREA = (\d+);/, 'px², the smallest area counted'),
    ...T(I, /if \(Math\.abs\(x - y\) >= ([\d.]+) && Math\.min\(x, y\) < ([\d.]+)\) n\+\+;/, 'the least change in relative luminance that counts', 'the relative luminance the darker state must be under'),
    ...T(I, /if \(best \/ 2 > (\d+)\) out\.push\(\{ check: 'flash'/, 'flashes in one second, the most allowed'),
    { value: String(insp.FLASH_CLOCK.seconds), what: 's of page time counted on the controlled clock (FLASH_CLOCK.seconds)', file: I },
  ],
  'reduced-motion': [],
  'motion-timing': [],
  'motion-layout': [],
  'frame-timing': [
    ...T(M, /every frame the browser took more than (\d+) ms to/, 'ms, the length of a long animation frame as the browser reports it'),
    ...T(I, /if \(g\.ls\.length < (\d+)\) continue;\n {4}const st = loafStats/, 'long frames for one element, interaction and speed, the fewest reported'),
    { value: String(insp.REFERENCE_INDEX), what: 'the benchmark index of the reference device the CPU is slowed to (REFERENCE_INDEX)', file: I },
  ],
};

// ------------------------------------------------------- private tables
const listConst = (name) => { const m = INSPECT.match(new RegExp(`^const ${name} = \\[([^\\]]*)\\];`, 'm')); if (!m) { fail(`inspect.js: no ${name} table`); return []; } return m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean); };
const setConst = (name) => { const m = INSPECT.match(new RegExp(`^const ${name} = new Set\\(\\[([^\\]]*)\\]\\);`, 'm')); if (!m) { fail(`inspect.js: no ${name} set`); return []; } return m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean); };
const LAYOUT = listConst('LAYOUT'), ENGINE_CHECKS = listConst('ENGINE_CHECKS'), TEXT200 = listConst('TEXT200'), TYPO = listConst('TYPO'), STRUCT = listConst('STRUCT'), CONTENT = listConst('CONTENT');
const MOTION = setConst('MOTION_CHECKS');
const VIEW_H = Number((/^const VIEW_H = (\d+);/m.exec(INSPECT) ?? [])[1]);
const MAX_CROPS = [...new Set([...INSPECT.matchAll(/maxCrops \?\? (\d+)/g)].map((m) => m[1]))];
if (MAX_CROPS.length !== 1) fail('inspect.js: the maxCrops default is not written once');
const TEMPORARY = /const TEMPORARY = \(status\) => status >= (\d+) \|\| \[([\d, ]+)\]\.includes\(status\);/.exec(INSPECT);
if (!TEMPORARY) fail('inspect.js: no TEMPORARY rule');
const LAYOUT_PROPS = /^const LAYOUT_PROPS = \/(.*)\/;$/m.exec(INSPECT)?.[1];
const passesOf = (id) => {
  const p = [];
  if (id === 'page-load') p.push('watch load, and every load');
  if (id === 'timed-out') p.push('any pass');
  if (LAYOUT.includes(id)) p.push('layout sweep');
  if (TYPO.includes(id)) p.push('layout sweep (line checks)');
  if (STRUCT.includes(id)) p.push('layout sweep (structure checks)');
  if (CONTENT.includes(id)) p.push('layout sweep (text and images)');
  if (id === 'focus-visible') p.push('layout sweep (keyboard focus)');
  if (id === 'contrast' || id === 'font-fallback' || id === 'typefaces') p.push('contrast and fonts (light and dark)');
  if (id === 'optical-margin') p.push('contrast and fonts (light)');
  if (TEXT200.includes(id) || id === 'text-resize' || id === 'spacing-unit') p.push('text doubled');
  if (LAYOUT.includes(id)) p.push('resize');
  if (id === 'hairline-subpixel') p.push('device pixels (2x)');
  if (ENGINE_CHECKS.includes(id)) p.push('other engines', ...(id === 'hairline-subpixel' ? [] : ['other engines, resize']));
  if (MOTION.includes(id)) p.push('motion');
  return p;
};

// ----------------------------------------------------------- schemas
const resolveRef = (root, ref) => ref.startsWith('#/') ? ref.slice(2).split('/').reduce((o, k) => o?.[k], root) : null;
const typeOf = (s) => {
  if (!s) return '';
  if (s.const !== undefined) return `const ${JSON.stringify(s.const)}`;
  if (s.enum) return s.enum.map((e) => JSON.stringify(e)).join(' or ');
  if (s.$ref && !s.$ref.startsWith('#/')) return `see ${s.$ref}`;
  const t = Array.isArray(s.type) ? s.type.join(' or ') : s.type ?? (s.oneOf || s.anyOf ? (s.oneOf || s.anyOf).map(typeOf).filter(Boolean).join(' or ') : '');
  return s.type === 'array' && s.items ? `array of ${typeOf(s.items) || 'items'}` : t;
};
const bounds = (s) => [s.minimum !== undefined && `minimum ${s.minimum}`, s.exclusiveMinimum !== undefined && `above ${s.exclusiveMinimum}`, s.maximum !== undefined && `maximum ${s.maximum}`, s.minItems !== undefined && `minItems ${s.minItems}`, s.maxItems !== undefined && `maxItems ${s.maxItems}`, s.pattern && `pattern ${code(s.pattern)}`, s.default !== undefined && `default ${code(JSON.stringify(s.default))}`].filter(Boolean).join('; ');
const schemaRows = (root) => {
  const rows = [];
  const seen = new Set();
  const walk = (s, path, required) => {
    if (!s || typeof s !== 'object') return;
    if (s.$ref?.startsWith('#/')) { const r = resolveRef(root, s.$ref); if (r && !seen.has(s.$ref)) { seen.add(s.$ref); walk({ ...r, description: s.description ?? r.description }, path, required); seen.delete(s.$ref); } return; }
    for (const [k, v0] of Object.entries(s.properties ?? {})) {
      const v = v0.$ref?.startsWith('#/') ? { ...resolveRef(root, v0.$ref), description: v0.description ?? resolveRef(root, v0.$ref)?.description } : v0;
      const p = path ? `${path}.${k}` : k;
      rows.push([code(p), typeOf(v), (s.required ?? []).includes(k) ? 'yes' : '', bounds(v), describe(v.description)]);
      walk(v, p, false);
      if (v.type === 'array' && v.items) walk(v.items, `${p}[]`, false);
      for (const alt of [...(v.oneOf ?? []), ...(v.anyOf ?? [])]) if (alt.properties) walk(alt, p, false);
    }
    if (s.additionalProperties && typeof s.additionalProperties === 'object' && s.additionalProperties.properties) walk(s.additionalProperties, `${path}.<key>`, false);
  };
  walk(root, '', true);
  return rows;
};
const schemaPage = (file) => {
  const s = json(file);
  return [`## ${code(file)}`, '', [s.title ? `Title: ${s.title}.` : '', describe(s.description)].filter(Boolean).join(' '), '', table(['Key', 'Type', 'Required', 'Limits', 'Description'], schemaRows(s))].filter((x, i, a) => !(x === '' && a[i - 1] === '')).join('\n');
};

// ---------------------------------------------------------------- pages
const files = {};
const HEAD = (title, from) => `# ${title}\n\nGenerated by \`scripts/reference.js\` from ${from}, for Itten ${pkg.version}. Do not edit; run \`node scripts/reference.js --write\`.\n`;

// The inspector: inspector/inspect.js
const inspectFlags = flagTable('inspector/inspect.js', 'const CLI = {');
for (const f of Object.keys(inspectFlags)) if (!flagDocs.has(f)) flagDocs.set(f, null);
const usageLine = (/usage: '([^']+)'/.exec(INSPECT.slice(INSPECT.indexOf('const CLI = {'))) ?? [])[1];
files['inspect.md'] = [
  HEAD('The inspector', '`inspector/inspect.js`'),
  '## Usage', '', '```text', usageLine, '```', '',
  'An unknown flag, or a flag without its value, exits 64 and runs nothing. `--help` prints the usage and the flags and exits 0.', '',
  '## Flags', '',
  table(['Flag', 'Kind', 'Default', 'Description', 'Described in'], Object.entries(inspectFlags).map(([f, k]) => {
    const d = flagDocs.get(f);
    return [code(`--${f}`), KIND[k], d?.default ?? '', d?.text || 'Not described in docs/CONTRACT.md or protocol/04-inspect.md.', d?.from ?? ''];
  })), '',
  '## Widths', '',
  table(['Name', 'Value'], [
    ['Quick mode (no mode flag), `DEFAULT_WIDTHS`', `${insp.DEFAULT_WIDTHS.join(', ')} px, and the widths either side of each breakpoint between them`],
    ['`--full`, `FULL_WIDTHS`', `${insp.FULL_WIDTHS.length} widths, ${insp.FULL_WIDTHS[0]} to ${insp.FULL_WIDTHS.at(-1)} px every ${insp.FULL_WIDTHS[1] - insp.FULL_WIDTHS[0]} px, and every width quick mode measures`],
    ['`--fast`, `FAST_WIDTHS`', `${insp.FAST_WIDTHS.join(', ')} px`],
    ['Viewport height, `VIEW_H`', `${VIEW_H} px`],
  ]), '',
  '## Passes', '',
  `The passes, in the order of \`PASSES\`: ${list(insp.PASSES)}. The fast tier runs ${list(insp.FAST_PASSES)}.`, '',
  `Phases timed alone, \`TIMING_PHASES\`: ${list(insp.TIMING_PHASES)}.`, '',
  '## Limits', '',
  table(['Name', 'Value'], [
    ...Object.entries(insp.TIMEOUTS).map(([k, v]) => [`\`TIMEOUTS.${k}\``, `${v} s at a benchmark index of ${SETTLE_AT} or more; multiplied by the settle scale, at most ${SETTLE_MAX} times, on a slower machine`]),
    ['Crops in one run, the `maxCrops` default', MAX_CROPS[0]],
    ['Frames judged over a moving background, `FRAMES.count`', insp.FRAMES.count],
    ['Animation frames between two of them, `FRAMES.every`', insp.FRAMES.every],
    ['Page time counted for a script\'s flashes, `FLASH_CLOCK.seconds`', `${insp.FLASH_CLOCK.seconds} s, after up to ${insp.FLASH_CLOCK.load} s of page time to load, at ${insp.FLASH_CLOCK.fps} frames a second`],
    ['Benchmark index of the reference device, `REFERENCE_INDEX`', insp.REFERENCE_INDEX],
    ['HTTP statuses treated as temporary, `TEMPORARY`', TEMPORARY ? `${TEMPORARY[1]} and up, and ${TEMPORARY[2]}` : ''],
  ]), '',
  '## Environment', '',
  table(['Variable', 'Read in', 'Effect'], [['`ITTEN_TIMINGS`', '`inspector/timings.js`', 'The path of the timings file, in place of `dist/timings.json` in Itten\'s folder.']]),
].join('\n');

// The checks: CHECKS in inspector/inspect.js, measured in collect.js, typography.js and motion.js
const ids = Object.keys(insp.CHECKS);
for (const id of ids) { if (!checkDocs.has(id)) fail(`${id} is in CHECKS and has no row in protocol/04-inspect.md, The checks`); if (!(id in THRESHOLDS)) fail(`${id} has no entry in this script's THRESHOLDS`); }
for (const id of checkDocs.keys()) if (!insp.CHECKS[id]) fail(`protocol/04-inspect.md names ${id}, which is not in CHECKS`);
const fast = new Set(insp.FAST_CHECKS);
const needs = { 'section-density': 'a system file with `density`', 'hanging-punctuation': 'a system file that sets `type.hangingPunctuation`', 'motion-timing': 'a system file with `motion.durations` or `motion.easings`' };
files['checks.md'] = [
  HEAD('Checks', '`CHECKS` in `inspector/inspect.js` and the thresholds in `inspector/`'),
  `Itten ${pkg.version} has ${ids.length} checks, in the order of \`CHECKS\`. A threshold is the value written in the code; the file it is read from is named beside it. A timed finding can be lowered to \`info\` ("timing unreliable") on a loaded machine or a software renderer.`, '',
  ...ids.flatMap((id) => {
    const d = checkDocs.get(id) ?? {};
    const th = THRESHOLDS[id] ?? [];
    return [
      `## ${code(id)}`, '',
      `${insp.CHECKS[id].title}. ${d.text ?? ''}`.trim(), '',
      table(['Property', 'Value'], [
        ['Severity', d.severity ?? ''],
        ['Rules', insp.CHECKS[id].rule],
        ['Passes', passesOf(id).join('; ')],
        ['Engines', ENGINE_CHECKS.includes(id) ? 'Chromium, WebKit, Firefox' : 'Chromium'],
        ['Modes', [...(fast.has(id) || id === 'timed-out' ? ['fast'] : []), 'quick', 'full'].join(', ')],
        ...(needs[id] ? [['Needs', needs[id]]] : []),
        ...(id === 'motion-layout' && LAYOUT_PROPS ? [['Properties', `matching ${code(LAYOUT_PROPS)}`]] : []),
      ]), '',
      th.length ? table(['Threshold', 'What it is', 'Read from'], th.map((t) => [code(t.value), t.what, code(t.file)])) : 'No numeric threshold in the code.', '',
    ];
  }),
].join('\n').replace(/\n+$/, '\n');

// itten fix: inspector/fix.js
const FIX = src('inspector/fix.js');
const fixFlags = Object.fromEntries([...(/const known = \{([^}]*)\}/.exec(FIX)?.[1] ?? '').matchAll(/'?([a-z][a-z-]*)'?: ([01])/g)].map((m) => [m[1], m[2]]));
if (!Object.keys(fixFlags).length) fail('fix.js: no flag table');
const fixUsage = (/const usage = '([^']+)'/.exec(FIX) ?? [])[1];
const BUILD = /^const BUILD_DIRS = new Set\(\[((?:'[^']+', )+'[^']+')\]\);/m.exec(src('inspector/locate.js'));
files['fix.md'] = [
  HEAD('itten fix', '`inspector/fix.js`'),
  '## Usage', '', '```text', fixUsage, '```', '',
  'An unknown flag, a missing URL or `--root`, or a `--root` that is not a folder exits 64. `--help` prints the usage and the flags and exits 0.', '',
  '## Flags', '',
  table(['Flag', 'Kind'], Object.entries(fixFlags).map(([f, k]) => [code(`--${f}`), KIND[k]])), '',
  '## Exit codes', '',
  'As written in the code: 0 when no fix was reverted; 1 when a fix was reverted; 2 when the inspection was refused; 75 when it was refused as blocked; 64 for bad usage or a system file that is not valid; 70 for a failure inside the tool.', '',
  '## Values', '',
  table(['Name', 'Value'], [
    ['Classes of auto fix, `AUTO`', list(fixMod.AUTO)],
    ['Tolerance for a step of a scale without a system value, `TOLERANCE`', `${fixMod.TOLERANCE} px`],
    ['Elements without the finding an edit may change, `ALLOWANCE`', fixMod.ALLOWANCE],
    ['Separators for the no-break space fix', code((/const SEPARATORS = '([^']+)'/.exec(FIX) ?? [])[1])],
    ...(BUILD ? [['Build output folders never edited, `BUILD_DIRS` in `inspector/locate.js`', BUILD[1].replace(/'/g, '`')]] : []),
  ]),
].join('\n');
if (!BUILD) fail('locate.js: BUILD_DIRS was not found');

// Work packets: inspector/packets.js
const PACKETS = src('inspector/packets.js');
const packetFlags = flagTable('inspector/packets.js', 'const CLI = {');
for (const f of Object.keys(packetFlags)) if (!packetDocs.has(f) && !flagDocs.has(f)) fail(`packets.js --${f} has no row in docs/CONTRACT.md, Work packets`);
files['packets.md'] = [
  HEAD('Work packets', '`inspector/packets.js`'),
  '## Usage', '', '```text', (/usage: '([^']+)'/.exec(PACKETS.slice(PACKETS.indexOf('const CLI = {'))) ?? [])[1], '```', '',
  `It writes \`packets.json\` in the format ${code((/export const SCHEMA = '([^']+)'/.exec(PACKETS) ?? [])[1])}.`, '',
  '## Flags', '',
  table(['Flag', 'Kind', 'Default', 'Description'], Object.entries(packetFlags).map(([f, k]) => { const d = packetDocs.get(f); return [code(`--${f}`), KIND[k], d?.default ?? '', d?.text ?? flagDocs.get(f)?.text ?? '']; })),
].join('\n');

// The timing lock: inspector/lock.js
const LOCK = src('inspector/lock.js');
const lockConst = /const SLACK = (\d+), MAX = (\d+) \* (\d+), RENEW = (\d+);/.exec(LOCK);
if (!lockConst) fail('lock.js: SLACK, MAX and RENEW were not found');
files['lock.md'] = [
  HEAD('The timing lock', '`inspector/lock.js`'),
  table(['Name', 'Value'], [
    ['Format, `FORMAT`', code(lockMod.FORMAT)],
    ['Phases, `PHASES`', list(lockMod.PHASES)],
    ['File name', '`timing-<pid>.json`'],
    ['Directory', 'the first of `$ITTEN_LOCK_DIR`, `$XDG_STATE_HOME/itten/locks`, `$HOME/.local/state/itten/locks`'],
    ...(lockConst ? [
      ['Added to a phase\'s expected length, `SLACK`', `${lockConst[1] / 1000} s`],
      ['Longest a lock may last after it is taken, `MAX`', `${(lockConst[2] * lockConst[3]) / 60000} min`],
      ['Shortest time between two renewals, `RENEW`', `${lockConst[4] / 1000} s`],
    ] : []),
  ]),
].join('\n');

// Exit codes: inspector/usage.js
const EXIT = usage.EXIT;
const codes = [...new Set([...Object.values(EXIT), 124])].sort((a, b) => a - b);
for (const c of codes) if (!exitDocs.has(c)) fail(`exit code ${c} has no row in docs/CONTRACT.md, Exit codes`);
for (const c of exitDocs.keys()) if (!codes.includes(c)) fail(`docs/CONTRACT.md lists exit code ${c}, which the code does not use`);
files['exit-codes.md'] = [
  HEAD('Exit codes', '`EXIT` in `inspector/usage.js` and the watchdog in `inspector/inspect.js`'),
  table(['Code', 'Names in `EXIT`', 'Meaning'], codes.map((c) => [String(c), Object.entries(EXIT).filter(([, v]) => v === c).map(([k]) => code(k)).join(', ') || 'the watchdog', exitDocs.get(c) ?? ''])),
].join('\n');

// Output: schema/report, finding, finding-itten
files['output.md'] = [
  HEAD('Output format', 'the JSON schemas in `schema/`'),
  'A run writes `report.json` (report/1), `report.html`, and `crops/<finding id>-<n>.png`.', '',
  ...['schema/report.schema.json', 'schema/finding.schema.json', 'schema/finding-itten.schema.json'].flatMap((f) => [schemaPage(f), '']),
].join('\n').replace(/\n+$/, '\n');

// Configuration: schema/system, overrides
files['config.md'] = [
  HEAD('Configuration', '`schema/system.schema.json` and `schema/overrides.schema.json`'),
  ...['schema/system.schema.json', 'schema/overrides.schema.json'].flatMap((f) => [schemaPage(f), '']),
].join('\n').replace(/\n+$/, '\n');

// The fixture server: scripts/serve.js
const SERVE = src('scripts/serve.js');
files['serve.md'] = [
  HEAD('The static server', '`scripts/serve.js`'),
  '```text', (/usage: '([^']+)'/.exec(SERVE) ?? [])[1], '```', '',
  table(['Name', 'Value'], [
    ['Default port', (/process\.env\.PORT \?\? (\d+)/.exec(SERVE) ?? [])[1]],
    ['Address', (/server\.listen\(port, '([^']+)'/.exec(SERVE) ?? [])[1]],
    ['Environment', '`PORT` sets the port when no port is given'],
  ]),
].join('\n');

const { SPEC: BRIEF } = await import('../inspector/brief.js');
files['brief.md'] = [
  HEAD('The rules brief', '`inspector/brief.js`'),
  '```text', BRIEF.usage, '```', '',
  'It prints, or writes to `--out`, one Markdown page for an agent to read before it writes UI: every value of the system file, the overrides with their reasons, and the MUST rules of `protocol/03-craft.md` with the checks that verify them. Without `--overrides` it reads `itten.overrides.json` in the working directory when there is one. Every value in it is the project\'s or a rule\'s.', '',
  table(['Flag', 'Kind'], Object.entries(BRIEF.flags).map(([f, k]) => [code(`--${f}`), KIND[k]])),
].join('\n');

files['README.md'] = [
  `# Reference\n\nGenerated by \`scripts/reference.js\` from the code of Itten ${pkg.version}. CI fails when these files differ from what the code gives. The pages follow the code's order.\n`,
  table(['Page', 'From'], [
    ['[The inspector](inspect.md)', '`inspector/inspect.js`'],
    ['[Checks](checks.md)', '`inspector/inspect.js`, `collect.js`, `typography.js`, `structure.js`, `motion.js`'],
    ['[itten fix](fix.md)', '`inspector/fix.js`'],
    ['[Work packets](packets.md)', '`inspector/packets.js`'],
    ['[The rules brief](brief.md)', '`inspector/brief.js`'],
    ['[The timing lock](lock.md)', '`inspector/lock.js`'],
    ['[Exit codes](exit-codes.md)', '`inspector/usage.js`'],
    ['[Output format](output.md)', '`schema/report.schema.json`, `finding.schema.json`, `finding-itten.schema.json`'],
    ['[Configuration](config.md)', '`schema/system.schema.json`, `overrides.schema.json`'],
    ['[The static server](serve.md)', '`scripts/serve.js`'],
  ]),
].join('\n');

if (problems.length) { for (const p of problems) console.error(p); console.error(`${problems.length} problem(s): the code and the documents it is read with disagree; nothing written.`); process.exit(1); }
const want = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.replace(/\n*$/, '\n')]));
if (args.write) {
  if (existsSync(OUT)) for (const f of readdirSync(OUT)) if (!(f in want)) rmSync(join(OUT, f));
  mkdirSync(OUT, { recursive: true });
  for (const [f, t] of Object.entries(want)) writeFileSync(join(OUT, f), t);
  console.log(`docs/reference/: ${Object.keys(want).length} files written.`);
} else {
  const have = existsSync(OUT) ? readdirSync(OUT) : [];
  const differ = [...Object.keys(want).filter((f) => !have.includes(f) || readFileSync(join(OUT, f), 'utf8') !== want[f]), ...have.filter((f) => !(f in want))];
  if (differ.length) { console.error(`docs/reference/ differs from the code: ${differ.join(', ')}. Run node scripts/reference.js --write and commit the result.`); process.exit(1); }
  console.log(`docs/reference/ matches the code (${Object.keys(want).length} files).`);
}
