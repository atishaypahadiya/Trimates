// The checks against what the project declared (0.6): fixtures/structure.html
// plants one defect for each of measure, heading-order, group-ratio, grid,
// undeclared-colour, accent-share and typefaces, and a radius that only a
// phone context shows ((hover: none) at 320 px). Its twin,
// structure-clean.html, has none of them and must report none of those
// checks. Both are inspected at 320, 768 and 1440 px in Chromium, against
// fixtures/itten.system.json. The rules brief is tested on its own.
// Usage: node scripts/structure-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve.js';
import { inspect, loadSystem } from '../inspector/inspect.js';
import { findingsOf } from '../inspector/finding.js';
import { brief, craftRules } from '../inspector/brief.js';
import { readArgs } from '../inspector/usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const NEW = ['measure', 'heading-order', 'group-ratio', 'grid', 'undeclared-colour', 'accent-share', 'typefaces'];

// Each planted defect: its check, the severity, and where it must be.
const PLANTED = [
  { check: 'measure', severity: 'info', sel: /> p$/, why: 'the 16em paragraph' },
  { check: 'heading-order', severity: 'warning', sel: /h3$/, why: 'the h3 set larger than its h2' },
  { check: 'group-ratio', severity: 'warning', sel: /div(:nth-of-type\(\d+\))?$/, why: 'the two groups 8 px apart' },
  { check: 'grid', severity: 'warning', sel: /p$/, why: 'the line 4 px from the edge', message: /box starts .* from the screen's left edge/ },
  { check: 'grid', severity: 'warning', sel: /div/, why: 'two columns where the grid has one', message: /2 columns/ },
  { check: 'undeclared-colour', severity: 'warning', sel: /p/, why: '#2E2E2E', message: /^#2E2E2E/ },
  { check: 'accent-share', severity: 'warning', sel: /div/, why: 'the 40rem accent panel', message: /^The role accent/ },
  { check: 'typefaces', severity: 'warning', sel: /span/, why: 'a serif and a monospace beside the text face' },
];

export function unitTests() {
  const fails = [];
  const { system } = loadSystem(join(ROOT, 'fixtures', 'itten.system.json'));
  const text = brief(system, { overrides: [{ rule: 'LAY-10', check: 'near-miss-edge', selector: '.hero h1', value: 'left edge at 24 px', instead: '22 px', reason: 'Optical alignment.', date: '2026-11-15', itten: '0.5.4' }] });
  for (const want of ['4, 8, 12, 16, 24, 32, 40, 48, 64, 96 px', 'at least 2×', 'margin 16 px', 'accent: #2B5CB8', 'at most 10% of the screen', 'standard (cubic-bezier(0.2, 0, 0, 1))', 'LAY-10 (`near-miss-edge`, `.hero h1`): 22 px instead of left edge at 24 px. Optical alignment.', 'CRF-02 Groups sit further apart than their contents (`group-ratio`, `heading-divider`, and by hand).']) {
    if (!text.includes(want)) fails.push(`the brief does not say "${want}"`);
  }
  const rules = craftRules();
  if (rules.some((r) => !/^CRF-\d{2}$/.test(r.id))) fails.push('craftRules: an id that is not a craft rule');
  if (!rules.find((r) => r.id === 'CRF-15')?.manual || rules.find((r) => r.id === 'CRF-15')?.checks.length) fails.push('craftRules: CRF-15, checked by hand only, is not read as manual with no check');
  if (rules.find((r) => r.id === 'CRF-21')) fails.push('craftRules: CRF-21, a SHOULD rule, is in the brief');
  const bare = brief({ name: 'Bare', version: '1', source: { teardown: 't' }, spacing: { scale: [4, 8] }, type: { families: [], scale: [] } });
  if (/## (Grid|Colour|Motion|Overrides)/.test(bare)) fails.push('the brief prints a section the system does not declare');
  return fails;
}

export async function run({ quiet = true } = {}) {
  const fails = unitTests();
  const { system } = loadSystem(join(ROOT, 'fixtures', 'itten.system.json'));
  const port = 4675 + Math.floor(Math.random() * 500);
  const server = await start(port);
  try {
    const go = (name) => inspect(`http://127.0.0.1:${port}/fixtures/${name}.html`, {
      system, systemPath: 'fixtures/itten.system.json', quiet, out: join(ROOT, 'dist', 'fixtures', name),
      widths: [320, 768, 1440], keyWidths: [320, 768, 1440], engines: [], engineWidths: [], workers: 1, timings: false, aroundBreakpoints: false,
    });
    const page = findingsOf(await go('structure')), twin = findingsOf(await go('structure-clean'));
    for (const p of PLANTED) {
      const hits = page.filter((f) => f.check === p.check && (!p.message || p.message.test(f.message)) && f.elements.some((e) => p.sel.test(e.sel)));
      if (!hits.length) fails.push(`${p.check}: ${p.why} is not reported`);
      else if (!hits.some((f) => f.severity === p.severity)) fails.push(`${p.check}: ${p.why} is reported as ${[...new Set(hits.map((f) => f.severity))].join(' and ')}, not ${p.severity}`);
    }
    for (const f of twin.filter((x) => NEW.includes(x.check))) fails.push(`the twin reports ${f.check} (${f.severity}): ${f.message}`);
    // (hover: none) holds in a phone context only: the 9 px radius is seen at 320 px and nowhere else.
    const touch = page.find((f) => f.check === 'radius' && f.message.startsWith('Radius 9 px'));
    if (!touch) fails.push('phone context: the radius set under (hover: none) is not reported at 320 px');
    else {
      const at = Object.values(touch.seen ?? {}).flat();
      if (!at.length || !at.every((a) => /^320\b/.test(a))) fails.push(`phone context: the radius set under (hover: none) is seen at ${at.join(', ')}; only a phone width (320 px) has no hover`);
    }
  } finally {
    server.close();
  }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'structure-test.js', usage: 'node scripts/structure-test.js' });
  const fails = await run({ quiet: false });
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'Structure against the system: passes.');
  process.exit(fails.length ? 1 : 0);
}
