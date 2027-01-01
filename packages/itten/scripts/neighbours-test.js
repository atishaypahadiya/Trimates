// What blind readers of three apps called wrong, each beside the fault it was
// mistaken for: fixtures/neighbours.html plants the faults, and its twin holds
// what only looks like them. Neither has a system file, as in a first run.
// Usage: node scripts/neighbours-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve.js';
import { inspect } from '../inspector/inspect.js';
import { findingsOf } from '../inspector/finding.js';
import { readArgs } from '../inspector/usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHECKS = ['near-miss-edge', 'overflow', 'clipping', 'measure', 'line-start', 'widow'];
const PLANTED = [
  ['near-miss-edge', /^Left edges 2 px apart/, 'the label 2 px off the rows under it'],
  ['near-miss-edge', /^Top edges 2 px apart/, 'the button 2 px under the field beside it'],
  ['overflow', /^Text spills/, 'the text that runs out of its chip'],
  ['clipping', /^Text is cut off/, 'the name its box cuts'],
  ['measure', /^Full lines of this text average/, 'the thin column on a wide screen'],
];

export async function run({ quiet = true } = {}) {
  const fails = [];
  const port = 5175 + Math.floor(Math.random() * 500);
  const server = await start(port);
  try {
    const go = async (name) => findingsOf(await inspect(`http://127.0.0.1:${port}/fixtures/${name}.html`, {
      quiet, out: join(ROOT, 'dist', 'fixtures', name),
      widths: [320, 768, 1440], keyWidths: [320, 768, 1440], engines: [], engineWidths: [], workers: 1, timings: false, aroundBreakpoints: false,
    }));
    const page = await go('neighbours');
    for (const [check, said, why] of PLANTED) if (!page.some((f) => f.check === check && said.test(f.message))) fails.push(`${check}: ${why} is not reported`);
    for (const f of await go('neighbours-clean')) {
      if (!CHECKS.includes(f.check) || /truncated with an ellipsis/.test(f.message)) continue;
      fails.push(`the twin reports ${f.check} at ${f.elements[0]?.sel}: ${f.message}`);
    }
  } finally {
    server.close();
  }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'neighbours-test.js', usage: 'node scripts/neighbours-test.js' });
  const fails = await run();
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'Chance neighbours: passes.');
  process.exit(fails.length ? 1 : 0);
}
