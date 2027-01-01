// What a blind reader called wrong because nobody sees it: text scrolled out
// of its box, a dot that only decorates, a message over the page, a font the
// machine puts in for a script. Each stands beside the fault it was mistaken
// for; an element whose id begins with ok- may not be told by these checks.
// Usage: node scripts/unseen-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve.js';
import { drawnBy, inspect } from '../inspector/inspect.js';
import { findingsOf } from '../inspector/finding.js';
import { readArgs } from '../inspector/usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHECKS = ['contrast', 'overlap', 'spacing-unit', 'typefaces', 'font-fallback', 'focus-visible', 'near-miss-edge', 'overflow'];
// A family every visitor has, as Linux draws it, and its twin: a family that is missing there and maybe for them too.
const DRAWN = [
  ['Arial', 'Arial', true], ['Arial', 'Liberation Sans', true], ['Helvetica', 'Nimbus Sans', true], ['Courier New', 'Liberation Mono', true], ['Times New Roman', 'Liberation Serif', true],
  ['Arial', 'DejaVu Sans', false], ['Arial', 'Liberation Serif', false], ['Arial Narrow', 'Liberation Sans', false], ['Calibri', 'Carlito', false], ['Inter', 'Liberation Sans', false],
];
const PLANTED = {
  unseen: [['contrast', '#faint'], ['spacing-unit', '#grows'], ['font-fallback', '#plain'], ['font-fallback', '#absent'], ['overlap', '#two'], ['focus-visible', '#lost']],
  'unseen-wide': [['overflow', '#long'], ['focus-visible', '#no-ring']],
};

export async function run({ quiet = true } = {}) {
  const fails = DRAWN.filter(([family, name, yes]) => drawnBy(family, { name, ps: name.replace(/ /g, '') }) !== yes).map(([family, name, yes]) => `${family} drawn in ${name} is ${yes ? 'told as missing' : 'taken for installed'}`);
  const port = 5175 + Math.floor(Math.random() * 500);
  const server = await start(port);
  try {
    for (const [name, planted] of Object.entries(PLANTED)) {
      const found = findingsOf(await inspect(`http://127.0.0.1:${port}/fixtures/${name}.html`, {
        quiet, out: join(ROOT, 'dist', 'fixtures', name),
        widths: [390, 768, 1280], keyWidths: [390, 1280], engines: [], engineWidths: [], workers: 1, timings: false, aroundBreakpoints: false,
      })).filter((f) => CHECKS.includes(f.check));
      for (const [check, sel] of planted) if (!found.some((f) => f.check === check && f.elements.some((e) => e.sel.includes(sel)))) fails.push(`${name}: ${check} is not reported at ${sel}`);
      for (const f of found) {
        const ok = f.elements.find((e) => /#ok-/.test(e.sel));
        if (ok || f.check === 'typefaces') fails.push(`${name}: ${f.check} at ${ok?.sel ?? 'the page'}: ${f.message}`);
      }
    }
    // An address that answers data is no page: the browser draws a viewer of its own round it.
    const data = await inspect(`http://127.0.0.1:${port}/package.json`, { quiet, out: join(ROOT, 'dist', 'fixtures', 'unseen-data'), widths: [1280], keyWidths: [1280], engines: [], engineWidths: [], workers: 1, timings: false, aroundBreakpoints: false });
    if (data.status !== 'refused' || !/application\/json/.test(data.reason ?? '')) fails.push(`an address that answers JSON: ${data.status}, ${data.reason ?? 'no reason'}`);
  } finally {
    server.close();
  }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'unseen-test.js', usage: 'node scripts/unseen-test.js' });
  const fails = await run();
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'What nobody sees: passes.');
  process.exit(fails.length ? 1 : 0);
}
