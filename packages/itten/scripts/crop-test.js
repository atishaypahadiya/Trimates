// A finding is cropped at a width where its elements are in view.
// fixtures/crop-offscreen.html has two boxes with a radius outside the
// system, each in a drawer at left: -300px: one drawer comes into view from
// 900 px, the other never does. Inspected at 320 and 1024 px, the first
// finding must have its crop at 1024 px, and the second no crop and a
// notCropped note. elementsInView is tested on its own too.
// Usage: node scripts/crop-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve.js';
import { inspect, loadSystem, elementsInView } from '../inspector/inspect.js';
import { findingsOf } from '../inspector/finding.js';
import { readArgs } from '../inspector/usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export function unitTests() {
  const fails = [];
  const at = (rect) => [{ rect }];
  for (const [name, els, w, want] of [
    ['a box inside the width', at([10, 10, 50, 20]), 320, true],
    ['a box off the left edge', at([-300, 10, 260, 20]), 320, false],
    ['a box off the right edge', at([400, 10, 50, 20]), 320, false],
    ['a box above the top', at([10, -60, 50, 20]), 320, false],
    ['a box of no size', at([10, 10, 0, 0]), 320, false],
    ['a box partly in view', at([-20, 10, 50, 20]), 320, true],
    ['one of two boxes in view', [{ rect: [-300, 0, 10, 10] }, { rect: [5, 5, 10, 10] }], 320, true],
    ['no boxes at all', [], 320, true],
  ]) if (elementsInView(els, w) !== want) fails.push(`elementsInView: ${name} gives ${!want}, not ${want}`);
  return fails;
}

export async function run({ quiet = true } = {}) {
  const fails = unitTests();
  const { system } = loadSystem(join(ROOT, 'fixtures', 'itten.system.json'));
  const port = 4675 + Math.floor(Math.random() * 500);
  const server = await start(port);
  try {
    const r = await inspect(`http://127.0.0.1:${port}/fixtures/crop-offscreen.html`, {
      system, systemPath: 'fixtures/itten.system.json', quiet, out: join(ROOT, 'dist', 'fixtures', 'crop-offscreen'),
      widths: [320, 1024], keyWidths: [320, 1024], engines: [], engineWidths: [], workers: 1, timings: false, aroundBreakpoints: false,
    });
    const radius = (px) => findingsOf(r).find((i) => i.check === 'radius' && i.message.startsWith(`Radius ${px} px`));
    const opens = radius(5), never = radius(9);
    if (!opens) fails.push('no radius finding for the 5 px box');
    else {
      const at = (opens.crops ?? []).map((c) => c.at);
      if (!at.length) fails.push(`the 5 px box, in view at 1024 px, has no crop${opens.notCropped ? ` (${opens.notCropped})` : ''}`);
      else if (!at.every((a) => a.startsWith('1024 px'))) fails.push(`the 5 px box is cropped at ${at.join(', ')}; it is in view only at 1024 px`);
    }
    if (!never) fails.push('no radius finding for the 9 px box');
    else {
      if (never.crops?.length) fails.push(`the 9 px box, never in view, has crops at ${never.crops.map((c) => c.at).join(', ')}`);
      if (!never.notCropped) fails.push('the 9 px box, never in view, does not say why it has no crop');
    }
  } finally {
    server.close();
  }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'crop-test.js', usage: 'node scripts/crop-test.js' });
  const fails = await run({ quiet: false });
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'Crops in view: passes.');
  process.exit(fails.length ? 1 : 0);
}
