// The edits an app's findings bring (inspector/ready.js), each put into a copy
// of its fixture and measured by the same finding: gone after, nothing new told,
// and every element the finding does not name where it was, to the pixel.
// Usage: node scripts/app-fix-test.js [check ...]
// Exports run() for scripts/check.js; it returns the failures.

import { cpSync, mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFree } from './serve.js';
import { app } from '../inspector/app.js';
import { headRow } from '../inspector/ready.js';
import { apply } from '../inspector/edits.js';
import { readArgs } from '../inspector/usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// The app, the check, the elements its finding names, the lines it edits, and whether what stands under them may slide.
const FIXED = [
  ['app', 'field-text-phone', '.field', ['style.css:36'], false],
  ['app-ready', 'field-text-phone', '.border-line', ['site.css:38'], false],
  ['app', 'button-height', '.btn-odd', ['style.css:21'], true],
  ['app-ready', 'button-height', '.h-\\[43px\\]', ['team.html:20'], true],
  ['app', 'row-height', '.lang, select.field', ['style.css:30', 'style.css:16'], true],
  ['app-ready', 'filter-width', '.max-w-md, .max-w-sm', ['account.html:13'], false],
  ['app-ready', 'label-style', '[for=a3]', ['account.html:17'], true],
  ['app-ready', 'button-border', '.act-line', ['site.css:27', 'site.css:28'], true],
  ['app-ready', 'button-words', '[data-wide] *', ['Button.jsx:2'], false],
  ['app-ready', 'head-wrap', '[data-head]', ['Head.jsx:2'], true],
  ['app', 'head-wrap', '.head', ['style.css:36'], true],
  ['app', 'row-offset', '.pair', ['style.css:24'], true],
  ['app-ready', 'checkbox-blue', '[type=checkbox]', ['site.css:8'], false],
  ['app', 'checkbox-blue', '[type=checkbox]', ['style.css:2'], false],
  ['app', 'label-loose', 'label', ['settings.html:17'], false],
  ['app', 'label-style', '[for=s3]', ['settings.html:20'], true],
  ['app', 'faint-text', '.faint, .fainter, .out', ['style.css:35', 'style.css:2', 'style.css:9'], false],
];
// Findings that must bring no edit, or only an offer, and what the reason must say and who can go on from it.
const HELD = [
  ['app-ready', 'faint-text', 'offer', /^it sets 3 places, and 1 of them is not/],
  ['app', 'faint-colour', 'reason', /not set in a line of your own/, 'choice'],
  ['app', 'button-border', 'reason', /padding of their own/, 'work'],
  ['app', 'button-words', 'reason', /by one name/, 'work'],
  ['app', 'nested-control', 'reason', /choice/, 'choice'],
  ['app', 'filter-width', 'reason', /style attribute/, 'work'],
];

const pagesOf = (dir) => ['', 'lists/'].flatMap((d) => { try { return readdirSync(join(dir, d)).filter((f) => f.endsWith('.html') && f !== 'admin.html').map((f) => d + f); } catch { return []; } });

async function boxes(urls, names) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ channel: 'chromium' }).catch(() => chromium.launch());
  const out = {};
  try {
    for (const width of [390, 768, 1280]) {
      const phone = width < 1000, ctx = await browser.newContext({ viewport: { width, height: 900 }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const page = await ctx.newPage();
      for (const url of urls) {
        await page.goto(url);
        out[`${new URL(url).pathname} at ${width}`] = await page.evaluate((sels) => [...document.body.querySelectorAll('*')].map((e) => {
          const r = e.getBoundingClientRect();
          return { is: `${e.localName}.${e.className}`, x: r.left, y: r.top + scrollY, w: r.width, h: r.height, named: sels.filter((s) => e.closest(s)), holds: sels.filter((s) => e.querySelector(s)) };
        }), names);
      }
      await ctx.close();
    }
  } finally { await browser.close(); }
  return out;
}

function moved(was, is, named, slides) {
  const fails = [], off = (a, b) => Math.abs(a - b) > 0.05;
  for (const [at, before] of Object.entries(was)) {
    const after = is[at];
    if (before.length !== after.length) { fails.push(`${at}: other elements`); continue; }
    before.forEach((b, i) => {
      const a = after[i];
      if (b.named.includes(named)) return;
      if (off(a.x, b.x) || off(a.w, b.w) || (off(a.y, b.y) && !slides) || (off(a.h, b.h) && !(b.holds.includes(named) && slides))) fails.push(`${at}: ${b.is} went from ${[b.x, b.y, b.w, b.h]} to ${[a.x, a.y, a.w, a.h]}`);
    });
  }
  return fails.slice(0, 4);
}

export async function run({ only = [] } = {}) {
  const fails = [], tmp = mkdtempSync(join(tmpdir(), 'itten-app-fix-'));
  const read = async (dir, name) => {
    const { server, port } = await startFree(5950, 40, dir), urls = pagesOf(dir).map((p) => `http://127.0.0.1:${port}/${p}`);
    try { return { report: await app(urls, { quiet: true, src: dir }), boxes: await boxes(urls, FIXED.filter(([n]) => n === name).map(([, , named]) => named)) }; } finally { server.close(); }
  };
  if (!/break in two/.test(headRow({}, 'head', [{ firm: false }]).none)) fails.push('a card head is kept in one row though its button would break');
  try {
    const first = {}, was = {};
    for (const name of new Set([...FIXED, ...HELD].map(([n]) => n))) { const r = await read(join(ROOT, 'fixtures', name), name); first[name] = r.report; was[name] = r.boxes; }
    for (const [name, { findings }] of Object.entries(first)) for (const f of findings) {
      if (!(f.itten.fix || f.itten.offer) === !f.itten.unready) fails.push(`${name}: ${f.check} says neither what to edit nor why not`);
      if (f.itten.unready ? !['work', 'choice'].includes(f.itten.open) : f.itten.open || f.itten.spots) fails.push(`${name}: ${f.check} does not say whether it is work or a choice: ${f.itten.open}`);
      if (f.itten.open === 'work' && !f.itten.spots?.every((s) => s.kind && s.page && typeof s.words === 'string')) fails.push(`${name}: ${f.check} does not say what it is about: ${JSON.stringify(f.itten.spots)}`);
      if (f.itten.fix && !FIXED.some(([n, c]) => n === name && c === f.check)) fails.push(`${name}: nothing tries the edit of ${f.check}`);
    }
    for (const [name, check, ...want] of HELD) {
      if (only.length && !only.includes(check)) continue;
      const f = first[name].findings.find((x) => x.check === check), [kind, words] = want;
      const { fix, offer, unready } = f?.itten ?? {};
      if (!f) fails.push(`${name}: ${check} is not told`);
      else if (fix || !words.test(kind === 'offer' ? offer?.note : unready)) fails.push(`${name}: ${check} brings ${JSON.stringify({ fix, offer, unready })}, not ${kind === 'offer' ? 'an offer' : 'a reason'} like ${words}`);
      else if (want[2] && f.itten.open !== want[2]) fails.push(`${name}: ${check} is ${f.itten.open}, not ${want[2]}`);
    }
    for (const [name, check, named, lines, slides] of FIXED) {
      if (only.length && !only.includes(check)) continue;
      const f = first[name].findings.find((x) => x.check === check), edits = f?.itten.fix?.edits;
      if (!edits) { fails.push(`${name}: ${check} brings no edit: ${f ? f.itten.unready ?? JSON.stringify(f.itten.offer) : 'it is not told'}`); continue; }
      const at = edits.map((e) => `${e.file}:${e.line}`).join();
      if (at !== lines.join()) fails.push(`${name}: ${check} edits ${at}, not ${lines}`);
      const dir = join(tmp, `${name}-${check}`);
      cpSync(join(ROOT, 'fixtures', name), dir, { recursive: true });
      apply(dir, edits);
      const { report, boxes: is } = await read(dir, name);
      if (report.status !== 'complete') fails.push(`${name}: after ${check}: ${report.status}, ${report.reason}`);
      for (const g of report.findings) {
        const b = first[name].findings.find((x) => x.fingerprint === g.fingerprint);
        if (g.check === check) fails.push(`${name}: ${check} is still told after its edit: ${g.message}`);
        else if (!b || g.itten.count > b.itten.count) fails.push(`${name}: the edit for ${check} brings ${g.check}: ${g.message}`);
      }
      fails.push(...moved(was[name], is, named, slides).map((m) => `${name}: ${check}: ${m}`));
      if (edits.some((e) => !readFileSync(join(dir, e.file), 'utf8').includes(e.replace.trim()))) fails.push(`${name}: ${check}: the edit is not in the file`);
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = readArgs(process.argv.slice(2), { name: 'app-fix-test.js', usage: 'node scripts/app-fix-test.js [check ...]', positional: [0, 20] });
  const fails = await run({ only: args._ });
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'The edits an app\'s findings bring: passes.');
  process.exit(fails.length ? 1 : 0);
}
