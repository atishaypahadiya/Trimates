// The page's text, images and focus (0.7): fixtures/content.html plants one
// defect for each pattern of section-density, repeated-copy,
// placeholder-text, writing-pattern, image-broken, image-scale, image-aspect
// and focus-visible. Its twin, content-clean.html, does each job properly and
// must report none of those checks. Both are inspected at 320, 768 and
// 1440 px in Chromium, against fixtures/itten.system.json. The pattern lists
// are tested on their own: each pattern matches its examples, misses its
// near misses, and cites a source that reference/SOURCES.md lists.
// Usage: node scripts/content-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve.js';
import { inspect, loadSystem } from '../inspector/inspect.js';
import { findingsOf } from '../inspector/finding.js';
import { PLACEHOLDERS, WRITING } from '../inspector/patterns.js';
import { readArgs } from '../inspector/usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const NEW = ['section-density', 'repeated-copy', 'placeholder-text', 'writing-pattern', 'image-broken', 'image-scale', 'image-aspect', 'focus-visible'];

const PLANTED = [
  { check: 'section-density', severity: 'warning', sel: /section:nth-of-type\(1\) > h2$/, why: 'the 180-word section (its heading and paragraph)', message: /holds 180 words/ },
  { check: 'section-density', severity: 'warning', sel: /section:nth-of-type\(1\) > p$/, why: 'the paragraph of more than 16 lines', message: /runs to \d+ lines/ },
  { check: 'repeated-copy', severity: 'warning', sel: /section:nth-of-type\(3\) > p$/, why: 'the sentence said in two sections' },
  { check: 'placeholder-text', severity: 'warning', sel: /section:nth-of-type\(4\) > p:nth-of-type\(1\)$/, why: 'lorem ipsum', message: /^Lorem ipsum/ },
  { check: 'placeholder-text', severity: 'warning', sel: /section:nth-of-type\(4\) > p:nth-of-type\(2\)$/, why: '[Your name]', message: /^An unfilled template blank/ },
  { check: 'placeholder-text', severity: 'warning', sel: /button$/, why: 'the button labelled "Button"', message: /labelled "Button"/ },
  { check: 'writing-pattern', severity: 'info', sel: /p:nth-of-type\(1\)$/, why: '"In order to"', message: /^A metaphor or filler phrase/ },
  { check: 'writing-pattern', severity: 'info', sel: /p:nth-of-type\(2\)$/, why: '"facilitate"', message: /^A word plain English replaces/ },
  { check: 'writing-pattern', severity: 'info', sel: /p:nth-of-type\(3\)$/, why: '"I hope this helps"', message: /^A chatbot's reply/ },
  { check: 'writing-pattern', severity: 'info', sel: /p:nth-of-type\(4\)$/, why: '**on**', message: /^Markdown shown as text/ },
  { check: 'writing-pattern', severity: 'warning', sel: /p:nth-of-type\(5\)$/, why: '"seamless", on the system\'s voice list', message: /voice list avoids/ },
  { check: 'writing-pattern', severity: 'info', sel: /p:nth-of-type\(6\)$/, why: 'two lines in capitals', message: /^Text in capitals/ },
  { check: 'writing-pattern', severity: 'info', sel: /> a$/, why: 'the link "click here"', message: /^A link whose text names no destination/ },
  { check: 'image-broken', severity: 'error', sel: /img:nth-of-type\(1\)$/, why: 'the file that is not an image' },
  { check: 'image-scale', severity: 'warning', sel: /img:nth-of-type\(2\)$/, why: 'the 40 × 30 image drawn at 160 × 120' },
  { check: 'image-aspect', severity: 'warning', sel: /img:nth-of-type\(3\)$/, why: 'the 4:3 image drawn at 2:1' },
  { check: 'image-aspect', severity: 'warning', sel: /img:nth-of-type\(4\)$/, why: 'the 4:3 image drawn at 2:1 and turned', message: /stretched wide by 50%/ },
  { check: 'focus-visible', severity: 'error', sel: /p:nth-of-type\(1\) > button$/, why: 'the button whose focus outline is styled away', message: /^Focus not visible/ },
  { check: 'focus-visible', severity: 'info', sel: /p:nth-of-type\(2\) > button$/, why: 'the 1 px ring, visible but under WCAG 2.4.13', message: /under the 2 px perimeter/ },
  { check: 'focus-visible', severity: 'info', sel: /p:nth-of-type\(3\) > button$/, why: 'the 1 px ring open on one side, which still shows', message: /is visible/ },
  { check: 'focus-visible', severity: 'warning', sel: /p:nth-of-type\(4\) > button$/, why: 'the pale ring that two buttons share, as one finding', message: /^Focus is faint on 2 elements: .*2\.\d:1.*Without its transparency it has 4\.\d:1/ },
];

// Each pattern's examples (must match) and near misses (must not).
const EXAMPLES = {
  'lorem-ipsum': [['Lorem ipsum dolor sit amet.'], ['A lorem of its own.']],
  'unfilled-template': [['Written by [Your name].', '[insert date]', 'INSERT_SOURCE_URL', 'Updated 2026-XX-XX'], ['[Add] a row', 'See [1].', 'The ADD_ON field', 'Your name is kept.']],
  'type-as-label': [['Button'], ['Save draft', 'Button size']],
  'type-as-link': [['Link'], ['Links in the footer']],
  'type-as-heading': [['Heading', 'Title'], ['A title for the page']],
  'chatbot-reply': [['I hope this helps.', 'As an AI language model, I cannot.'], ['We hope the guide helps.']],
  'markdown-left': [['The setting is **on**.', '## Install'], ['2 ** 3 is 8', 'Issue #12 is fixed.']],
  'generic-link': [['click here', 'Read more', 'More'], ['Read more about pricing', 'More examples']],
  'formal-words': [['The form will facilitate sign-up.'], ['The form makes sign-up easier.']],
  'metaphor': [['In order to start, press Go.', 'Going forward, we test each release.'], ['To start, press Go.', 'The order arrived.']],
};

export function unitTests() {
  const fails = [];
  const sources = new Set([...readFileSync(join(ROOT, 'reference', 'SOURCES.md'), 'utf8').matchAll(/^\| (S\d+) \|/gm)].map((m) => m[1]));
  for (const p of [...PLACEHOLDERS, ...WRITING]) {
    const cited = [...p.why.matchAll(/\bS\d+\b/g)].map((m) => m[0]);
    if (!cited.length) fails.push(`${p.id}: cites no source`);
    for (const s of cited) if (!sources.has(s)) fails.push(`${p.id}: cites ${s}, which reference/SOURCES.md does not list`);
    if (p.caps) continue;
    const ex = EXAMPLES[p.id];
    if (!ex) { fails.push(`${p.id}: has no examples in this test`); continue; }
    const re = new RegExp(p.re, p.flags || 'iu');
    for (const t of ex[0]) if (!re.test(t)) fails.push(`${p.id}: misses "${t}"`);
    for (const t of ex[1]) if (re.test(t)) fails.push(`${p.id}: matches "${t}", a near miss`);
  }
  return fails;
}

// Returns the failures; with results, also fills it with one row a check:
// [check, planted found / planted, twin findings].
export async function run({ quiet = true, results = null } = {}) {
  const fails = unitTests();
  const { system } = loadSystem(join(ROOT, 'fixtures', 'itten.system.json'));
  const port = 4675 + Math.floor(Math.random() * 500);
  const server = await start(port);
  try {
    const go = (name) => inspect(`http://127.0.0.1:${port}/fixtures/${name}.html`, {
      system, systemPath: 'fixtures/itten.system.json', quiet, out: join(ROOT, 'dist', 'fixtures', name),
      widths: [320, 768, 1440], keyWidths: [320, 768, 1440], engines: [], engineWidths: [], workers: 1, timings: false, aroundBreakpoints: false,
    });
    const page = findingsOf(await go('content')), twin = findingsOf(await go('content-clean'));
    const found = new Map(NEW.map((c) => [c, 0]));
    for (const p of PLANTED) {
      const hits = page.filter((f) => f.check === p.check && (!p.message || p.message.test(f.message)) && f.elements.some((e) => p.sel.test(e.sel)));
      if (!hits.length) fails.push(`${p.check}: ${p.why} is not reported`);
      else if (!hits.some((f) => f.severity === p.severity)) fails.push(`${p.check}: ${p.why} is reported as ${[...new Set(hits.map((f) => f.severity))].join(' and ')}, not ${p.severity}`);
      else found.set(p.check, found.get(p.check) + 1);
    }
    const loud = twin.filter((x) => NEW.includes(x.check));
    for (const f of loud) fails.push(`the twin reports ${f.check} (${f.severity}): ${f.message}`);
    if (results) for (const c of NEW) results.push([c, `${found.get(c)} / ${PLANTED.filter((p) => p.check === c).length}`, loud.filter((f) => f.check === c).length]);
  } finally {
    server.close();
  }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'content-test.js', usage: 'node scripts/content-test.js' });
  const results = [];
  const fails = await run({ quiet: false, results });
  for (const [c, planted, clean] of results) console.log(`${c.padEnd(17)} planted ${planted} found; clean twin ${clean} finding(s)`);
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'Text, images and focus: passes.');
  process.exit(fails.length ? 1 : 0);
}
