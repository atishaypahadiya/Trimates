// What nobody can see is not a flaw: text its box cuts off, a sheet parked
// beyond the edge of the screen, and a motion that is over in 0.01 ms, the
// usual way to turn one off (fixtures/seen.html). The page also holds the
// real thing beside each, which must still be reported.
// Usage: node scripts/seen-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve.js';
import { inspect } from '../inspector/inspect.js';
import { findingsOf } from '../inspector/finding.js';
import { DOWN } from '../inspector/turned-down.js';
import { readArgs } from '../inspector/usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function run({ quiet = true } = {}) {
  const fails = [];
  const port = 5275 + Math.floor(Math.random() * 500);
  const server = await start(port);
  try {
    const report = await inspect(`http://127.0.0.1:${port}/fixtures/seen.html`, { quiet, out: join(ROOT, 'dist', 'fixtures', 'seen'), widths: [320, 1280], keyWidths: [320, 1280], engines: [], engineWidths: [], workers: 1, timings: false, aroundBreakpoints: false });
    // What only the numbers show is a note until the project declares a system.
    const list = findingsOf(report);
    const strong = list.filter((f) => f.check in DOWN && f.severity !== 'info');
    for (const f of strong) fails.push(`${f.check} is said as a problem with no system declared: ${f.message}`);
    if (!list.some((f) => f.check in DOWN && /Look for yourself: .* was wrong in \d+ of \d+/.test(f.message))) fails.push('no lowered report says how often its check was wrong');
    const all = list.filter((f) => f.severity !== 'info');
    const at = (check, id) => all.filter((f) => f.check === check && f.elements.some((e) => new RegExp(`#${id}\\b`).test(e.sel)));
    for (const [check, id, why] of [
      ['overlap', 'cut', 'the end of a line its box cuts off is not drawn over the word beside it'],
      ['overlap', 'scroll', 'a row further down a list that scrolls is not drawn over the words below it'],
      ['overlap', 'one', 'two sheets parked beyond the edge are not shown'],
      ['target-size', 'one', 'nobody can press what is parked beyond the edge'],
      ['reduced-motion', 'reset', 'a motion of 0.01 ms is an instant change'],
    ]) for (const f of at(check, id)) fails.push(`${why}: ${f.message}`);
    for (const [check, id, why] of [
      ['overlap', 'pile', 'two lines on each other'],
      ['clipping', 'cut', 'a line its box cuts off'],
      ['reduced-motion', 'kept', 'a motion that goes on under Reduce Motion'],
    ]) if (!at(check, id).length) fails.push(`${why} is not reported (${check})`);
    const once = async (page) => findingsOf(await inspect(`http://127.0.0.1:${port}/fixtures/${page}.html`, { quiet, out: join(ROOT, 'dist', 'fixtures', page), widths: [390], keyWidths: [390], engines: [], engineWidths: [], workers: 1, timings: false, aroundBreakpoints: false }));
    for (const f of (await once('policy')).filter((x) => x.check === 'contrast')) fails.push(`text on a page that forbids inline styles is measured against itself: ${f.message}`);
    const lines = (await once('heading-line')).filter((x) => x.check === 'heading-divider');
    for (const id of ['bad', 'tight', 'hr']) if (!lines.some((f) => f.elements.some((e) => new RegExp(`#${id}\\b`).test(e.sel)))) fails.push(`a heading against the line above it is not reported (#${id})`);
    for (const f of lines) if (f.elements.some((e) => /#(good|card)\b/.test(e.sel))) fails.push(`a heading with room, or in a box, is reported: ${f.elements[0].sel}`);
  } finally {
    server.close();
  }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'seen-test.js', usage: 'node scripts/seen-test.js' });
  const fails = await run({ quiet: true });
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'What nobody can see is not reported: passes.');
  process.exit(fails.length ? 1 : 0);
}
